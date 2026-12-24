//! rtstore 状态与连接守护（2026-10-14 数据层 Rust 化）：
//! RtStore = tauri manage 的单一数据源——WS live query 订阅表、订阅缓存
//! 读取、写路径（直发 / 断线入 WAL 队列）、连接 supervise（取票 → spawn →
//! 值守：鉴权错误/长时间 closed → 换票 respawn；端点热切换 → respawn）。
//!
//! 生命周期 = app setup 拉起、进程级常驻（托盘语义）——不随窗口 hide 暂停：
//! 主窗藏托盘 / quick 闲置销毁都不影响数据连接，任何窗口的写随时有通道。
//! webview 变纯展示：数据经 `rt-data` 事件推给窗口，窗口重挂载经 `rt_get`
//! 拿当前快照（key = 查询 JSON，由前端桥接层生成并保证稳定）。

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::mpsc;
use unified_realtime::{spawn as rt_spawn, RtConfig, RtError, RtHandle, RtStatus, TxOp};

use super::queue::{WalEntry, WalQueue};

/// supervise 通道指令（命令侧 / 状态回调 → 守护任务）。
pub enum Sup {
    /// 连接转 Open（drain 队列的触发源；重连也走这里——幂等，空队列零成本）
    OnOpen,
    /// 换票重启连接（鉴权被拒 / 手动唤醒 / 长时间连不上）
    Respawn(&'static str),
    /// 全量重置（2026-11-15 collector_8f00bf16「手动重连老样子」实锤）：rt_wake
    /// 轻唤醒只对活着的连接任务有意义——crate 任务僵死（握手挂死 panic 等）时
    /// wake 的 try_send 静默失败成 no-op。全量重置 = 清供票（逼重新换票）+
    /// 杀当前连接任务 + supervise 从头循环（重新取票 → 全新 spawn → 订阅批量
    /// 重挂）。阻塞在等票时同样被唤醒重流转（ext_ticket 已被命令侧清掉，
    /// 重新广播 rt-ticket-needed）。
    FullReset,
    /// 端点热切换（applyRelay → rt_set_url）
    SetUrl(String),
    /// 前端供票（Android 密码流；可能唤醒等票中的守护任务）
    Ticket(String),
    /// 登出清票（2026-10-27 collector_6a38a106 串账户收口）：signOut 只清
    /// JS 层凭据与 SDK 票缓存，Rust 侧 ext_ticket 不清会持旧票连到 TTL/
    /// 被拒——登出态数据流持续 + 换号窗口内旧身份视角仍在场。丢弃供票并
    /// 断开，obtain_ticket 落回等票阻塞（下次登录供票自愈）。幂等。
    DropTicket,
    /// 账号数据域重置（2026-10-27 collector_fa1ff936 切号串账户）：清旧账号
    /// 订阅缓存 + 票 + 连接，等前端供新票（状态变更在命令侧同步完成，这里
    /// 只负责把在跑的连接收掉）。
    Reset,
}

/// 一个具名订阅：q = InstaQL JSON，sid = 当前 handle 上的订阅号（respawn
/// 后重订会换），refs = 前端引用计数（多组件同 key 共享一条服务端订阅）。
struct Sub {
    q: Value,
    sid: u64,
    refs: u32,
}

/// 订阅级错误面（key → (code, error)）。crate 的 sid 级错误回调写入，
/// `rt_sub_error` 命令与 `rt-sub-error` 事件读取；该 key 的数据帧到达即清
/// （订阅恢复）。2026-11-24 collector_f095002a：订阅被拒（snapshot-too-large
/// 等）不再只能表现为永久空列表——消费端可显示「该查询拉取失败」。
type SubErrors = Arc<Mutex<HashMap<String, (String, String)>>>;

pub struct Inner {
    pub url: String,
    app: String,
    /// 当前连接句柄（None = 尚未 spawn）。
    handle: Option<RtHandle>,
    /// 当前使用的票（rt_ticket 直读——上传复用，免二次换票）。
    ticket: Option<String>,
    /// 当前登录账户的团队票。
    ext_ticket: Option<String>,
    subs: HashMap<String, Sub>,
    /// 当前 WAL 归属的账号 uid（rt_reset 写入；None = 从未切过号）。同一
    /// 次切号多窗都会调 rt_reset——同 scope 幂等，只有第一个窗真正重置。
    scope: Option<String>,
}

/// tauri manage 的状态外壳（Clone 自由传递，内部 Arc 共享）。
pub struct RtStore(pub Arc<Shared>);

pub struct Shared {
    app: OnceLock<AppHandle>,
    /// app_data_dir（rt_reset 换账号时在其中切换 WAL 文件）。
    data_dir: OnceLock<std::path::PathBuf>,
    /// 当前账号的离线写队列。未切过号的存量用户仍是 `rt-queue.jsonl`；
    /// 切号后按账号分文件（`rt-queue.<uid>.jsonl`，见 reset）。
    queue: Mutex<Option<WalQueue>>,
    sup: OnceLock<mpsc::UnboundedSender<Sup>>,
    /// 0=connecting 1=open 2=closed（crate 状态回调写入，命令侧直读）。
    status: AtomicU8,
    /// 未获供票（冷启动 / 票被拒后）——rt_status 透出，
    /// 前端据此主动补票（事件丢了的兜底通道）。
    needs_ticket: AtomicBool,
    /// drain 在跑（2026-11-24 collector_3597d64c：OnOpen 与 30s 周期兜底都可能
    /// 触发补发——同一时刻只许一轮，防两条 drain 并发重复补发同一批写）。
    draining: AtomicBool,
    /// drain 逐条超时记账：WAL mid → 连续超时轮数。单条反复拿不到 ack 先跳过
    /// （让积压里其余条目照常补发），连续多轮仍超时则判半死连接请求重建 / 隔离
    /// 到 .stuck 侧车（见 drain）。
    stuck: Mutex<HashMap<String, u32>>,
    /// 最近一次收到 DO 协议帧（crate trace_frames：init/update/hello/mutate-ok…）
    /// 的 epoch ms（2026-11-24 collector_3597d64c）。服务端 hello 心跳每 30s 一帧
    /// ——open 态超过阈值没有任何 DO 帧 = **出站能写、DO 回帧全丢**的半死链路
    /// （边缘 pong 喂得饱 crate 传输级看门狗，只有这里能判死），主动重建连接。
    /// ⚠️ 2026-11-24 collector_ef82dffb 已知盲区：这是 rtstore 单例，**任何一代**
    /// handle 的帧都刷它——旧连接死透时新连接的 hello 会持续刷新本值，DO 静默
    /// 判死对「旧 handle 上的 drain 卡条」永远不触发（见 conn_gen 打点）。
    last_do_frame: std::sync::atomic::AtomicU64,
    /// 连接代数（每次 spawn 递增；trace/drain 打点携带）。drain 闭包捕获 spawn
    /// 时刻的 handle——respawn 后它还打着旧连接发 mutate（collector_ef82dffb
    /// 排查：audit 无痕 + hello 持续刷活的形态下，旧 handle 半死是主嫌疑）。
    conn_gen: std::sync::atomic::AtomicU64,
    /// 当前活跃 handle 的代数（spawn 时写入；drain/mutate 打「我是第几代」与
    /// trace 流的 conn#N 对齐，旧 handle 上打转一眼可辨）。
    live_gen: std::sync::atomic::AtomicU64,
    /// 订阅级错误面（见 SubErrors 注释）。
    sub_errors: SubErrors,
    /// 主动续票请求节流（epoch ms，2026-12-09 collector_ba503044）：open 期间
    /// 票剩余 <2h 时向窗口发 rt-ticket-needed 让前端换新——长连接期间票到期，
    /// 之后断线重连才不会拿着过期票被服务端 401 反复拒（本次「WS 反复断连
    /// 重连」的根因）。节流防前端挂起/换票失败时每 30s ticker 一发。
    renew_asked_at: std::sync::atomic::AtomicU64,
    /// 毒条隔离事件的弹窗节流窗口起点（epoch ms，2026-12-10 collector_16295b73）：
    /// 半死链路期积压写会**逐条**走完 6 轮超时被隔离，每条 emit 一次
    /// rt-drain-stuck = 前端逐条弹 toast（实测 20 分钟 9 条、主窗+quick 各
    /// 一遍 = toast 风暴）。窗口内只有第一条走用户通知面，后续 emit 带
    /// muted:true（诊断照留、不弹窗）——毒条场景单条即止不受影响。
    stuck_emit_ms: std::sync::atomic::AtomicU64,
    inner: Mutex<Inner>,
}

impl RtStore {
    /// Builder.manage 阶段构造（此刻还没有 AppHandle / app_data_dir——
    /// setup 里 start() 补齐；这之前到达的命令也能安全返回）。
    pub fn new(app_id: &str, url: String) -> Self {
        let (tx, rx) = mpsc::unbounded_channel();
        let shared = Shared {
            app: OnceLock::new(),
            data_dir: OnceLock::new(),
            queue: Mutex::new(None),
            sup: OnceLock::new(),
            status: AtomicU8::new(0),
            needs_ticket: AtomicBool::new(false),
            draining: AtomicBool::new(false),
            stuck: Mutex::new(HashMap::new()),
            last_do_frame: std::sync::atomic::AtomicU64::new(0),
            conn_gen: std::sync::atomic::AtomicU64::new(0),
            live_gen: std::sync::atomic::AtomicU64::new(0),
            sub_errors: Arc::new(Mutex::new(HashMap::new())),
            renew_asked_at: std::sync::atomic::AtomicU64::new(0),
            stuck_emit_ms: std::sync::atomic::AtomicU64::new(0),
            inner: Mutex::new(Inner {
                url,
                app: app_id.to_string(),
                handle: None,
                ticket: None,
                ext_ticket: None,
                subs: HashMap::new(),
                scope: None,
            }),
        };
        let _ = shared.sup.set(tx);
        // Receiver 塞进 inner 之外的字段会破坏 Sync——挂在专用槽里，start() 取走
        let _ = RX_SLOT.set(Mutex::new(Some(rx)));
        RtStore(Arc::new(shared))
    }
}

/// supervise Receiver 暂存槽（RtStore 构造于 Builder.manage，start 于 setup）。
static RX_SLOT: OnceLock<Mutex<Option<mpsc::UnboundedReceiver<Sup>>>> = OnceLock::new();

/// 弃单 op 摘要（rt-write-failed 载荷）：op/entity/id/字段名——值不透传。
/// 该 op 是否业务行写（items entity）——pending_items 守门口径（见其注释）。
fn op_is_items(o: &TxOp) -> bool {
    let entity = match o {
        TxOp::Create { entity, .. }
        | TxOp::Update { entity, .. }
        | TxOp::Upsert { entity, .. }
        | TxOp::Delete { entity, .. }
        | TxOp::Link { entity, .. }
        | TxOp::Unlink { entity, .. } => entity,
    };
    entity == "items"
}

fn op_brief(o: &TxOp) -> serde_json::Value {
    let fields = |data: &serde_json::Value| {
        data.as_object()
            .map(|m| m.keys().cloned().collect::<Vec<_>>())
            .unwrap_or_default()
    };
    match o {
        TxOp::Create { entity, id, data } => {
            json!({"op": "create", "entity": entity, "id": id, "fields": fields(data)})
        }
        TxOp::Update { entity, id, data, .. } => {
            json!({"op": "update", "entity": entity, "id": id, "fields": fields(data)})
        }
        TxOp::Upsert { entity, lookup, .. } => {
            json!({"op": "upsert", "entity": entity, "lookup": lookup})
        }
        TxOp::Delete { entity, id } => json!({"op": "delete", "entity": entity, "id": id}),
        _ => json!({"op": "other"}),
    }
}

impl Shared {
    fn status_str(&self) -> &'static str {
        match self.status.load(Ordering::Relaxed) {
            1 => "open",
            2 => "closed",
            _ => "connecting",
        }
    }

    /// 当前账号的 WAL（未 setup / 未初始化 = None）。
    fn queue(&self) -> Option<WalQueue> {
        self.queue.lock().ok().and_then(|g| g.clone())
    }

    fn pending(&self) -> usize {
        self.queue().map(|q| q.len()).unwrap_or(0)
    }

    /// WAL 里待发的 **items 业务写**条数（含 items op 的队列条目数）。
    /// 2026-12-09 collector_f586df4f 第五次「标已完成又进收集箱」实锤：
    /// 条目态对齐（alignResolvedShape / alignReviewPending）的守门只看
    /// items 在途写——settings/遥测写（deviceLog、noticeSeen…）在连接 churn
    /// 期会长期滞留 WAL（实测 deviceLog 写被隔离进 .stuck、队列 pending
    /// 数分钟不归零），旧口径按总 pending 守门 = 对齐永久暂缓，陈旧的
    /// resolved:false 快照行永不收敛。
    fn pending_items(&self) -> usize {
        self.queue()
            .map(|q| {
                q.load()
                    .iter()
                    .filter(|e| e.ops.iter().any(op_is_items))
                    .count()
            })
            .unwrap_or(0)
    }

    /// 该 key 的订阅级错误（未出错/已恢复 = None）。命令侧 rt_sub_error 用。
    pub fn sub_error(&self, key: &str) -> Option<Value> {
        let m = self.sub_errors.lock().ok()?;
        m.get(key)
            .map(|(code, error)| json!({"code": code, "error": error}))
    }

    /// 状态 + 队列长度广播（状态变化、入队、drain 进度共用；needsTicket 供
    /// 前端冷启动主动补票判断）。
    pub fn emit_status(&self) {
        if let Some(app) = self.app.get() {
            // 队列统计一趟读（总条数 + items 在途条数；WAL 大时避免两次全量解析）
            let (pending, pending_items) = self.queue_stats();
            let _ = app.emit(
                "rt-status",
                json!({
                    "status": self.status_str(),
                    "pending": pending,
                    // items 业务写在途（对齐守门口径：遥测写滞留不算，
                    // 2026-12-09 collector_f586df4f——见 pending_items）
                    "pendingItems": pending_items,
                    "needsTicket": self.needs_ticket.load(Ordering::Relaxed),
                    // 供票剩余寿命（2026-12-09 collector_ba503044）：前端诊断
                    // 据此把「票临期/过期」写进事件日志（401 风暴现场特征）。
                    // null = 无供票/非 JWT 解析不出。
                    "ticketLeft": self.ticket_left_secs_pub(),
                }),
            );
        }
    }

    /// WAL 一趟读出的 `(总条数, 含 items op 的条数)`（emit_status 用）。
    fn queue_stats(&self) -> (usize, usize) {
        match self.queue() {
            Some(q) => {
                let rows = q.load();
                let items = rows.iter().filter(|e| e.ops.iter().any(op_is_items)).count();
                (rows.len(), items)
            }
            None => (0, 0),
        }
    }

    fn emit_write_failed(&self, mid: &str, code: &str, error: &str, ops: &[TxOp]) {
        if let Some(app) = self.app.get() {
            // ops 摘要（2026-10-28）：定位「哪个 op 打了哪条行」——validation 弃单
            // 只报缺列看不出毒 op 目标；字段名即可，值（body 等大字段）不透传。
            let _ = app.emit(
                "rt-write-failed",
                json!({"mid": mid, "code": code, "error": error, "ops": ops.iter().map(op_brief).collect::<Vec<_>>()}),
            );
        }
    }

    /// crate 状态回调（连接任务上下文执行，须快速返回——emit 天然满足）。
    fn on_status(&self, s: &str) {
        self.status.store(
            match s {
                "open" => 1,
                "closed" => 2,
                _ => 0,
            },
            Ordering::Relaxed,
        );
        self.emit_status();
        if s == "open" {
            if let Some(sup) = self.sup.get() {
                let _ = sup.send(Sup::OnOpen);
            }
        }
    }

    /// crate 协议错误回调：鉴权类（票被拒/过期）→ 换票 respawn；其余仅日志
    /// （订阅被拒如 snapshot-too-large 属配置问题，前端 useQuery 的 error
    /// 面暂不透传——日志可查）。
    fn on_error(&self, code: &str, error: &str) {
        println!("[rtstore] 协议错误 {code}: {error}");
        let hay = format!("{code} {error}").to_lowercase();
        let authish = ["unauthorized", "forbidden", "ticket", "401", "auth", "expire"]
            .iter()
            .any(|k| hay.contains(k));
        if authish {
            // 供票被拒：清掉让前端重供。
            self.inner.lock().unwrap().ext_ticket = None;
            if let Some(sup) = self.sup.get() {
                let _ = sup.send(Sup::Respawn("auth"));
            }
        }
    }

    /// 订阅（key = 前端生成的查询 JSON 串）。同 key 同 q = 引用 +1 返回缓存
    /// 快照；同 key 换 q（分页扩 limit）= 退订旧的再订新窗口。返回当前缓存
    /// （None = 首次订阅 / 换窗，数据走 rt-data 事件）。
    pub fn sub(&self, key: String, q: Value) -> Option<Value> {
        let mut g = self.inner.lock().unwrap();
        if let Some(handle) = g.handle.clone() {
            let app = self.app.get().cloned();
            if let Some(s) = g.subs.get_mut(&key) {
                if s.q == q {
                    s.refs += 1;
                    return handle.cached(s.sid);
                }
                // 同 key 换查询：换窗重订（服务端按新窗口 init 重推一次）
                handle.unsub(s.sid);
                s.q = q.clone();
                s.sid = subscribe_with(&handle, app, &key, &q, &self.sub_errors, None, None);
                return None;
            }
            let sid = subscribe_with(&handle, app, &key, &q, &self.sub_errors, None, None);
            g.subs.insert(key, Sub { q, sid, refs: 1 });
            return None;
        }
        // supervise 尚未拉起（webview 比想象更快）：只登记，spawn 后批量补订
        g.subs.insert(key, Sub { q, sid: 0, refs: 1 });
        None
    }

    pub fn unsub(&self, key: &str) {
        let mut g = self.inner.lock().unwrap();
        let Some(s) = g.subs.get_mut(key) else { return };
        s.refs = s.refs.saturating_sub(1);
        if s.refs > 0 {
            return;
        }
        let (sid, handle) = (s.sid, g.handle.clone());
        g.subs.remove(key);
        if let Some(mut m) = self.sub_errors.lock().ok() {
            // 退订清错误面：不留死后重挂载读到的过期错误
            m.remove(key);
        }
        if let Some(h) = handle {
            if sid > 0 {
                h.unsub(sid);
            }
        }
    }

    /// 当前缓存快照（窗口重挂载即取即用，不等网络）。
    pub fn get(&self, key: &str) -> Option<Value> {
        let g = self.inner.lock().unwrap();
        let sid = g.subs.get(key)?.sid;
        g.handle.as_ref().and_then(|h| h.cached(sid))
    }

    /// 写路径（rt_mutate）：**WAL-first**（2026-10-29 collector_4caf31ad「转移
    /// 分类后诈尸」根治）——写先落 WAL 再发送，ack 后删行；非 Open / 断线时
    /// 行留队，重连 drain 补发（本地提交语义，断网保存不被拒）；服务端拒绝
    /// → 删行弃单 + Err（前端 toast，重发同样被拒——与 drain 口径一致）。
    ///
    /// 为什么必须先落盘再发：旧实现的「Open → 直发等 ack」存在一个无持久化
    /// 中间态——半开连接（NAT 超时/网络切换后 TCP 已死但客户端未察觉，
    /// status 仍 open）上 mutate 帧写进内核缓冲返回 Ok，ack 永不回来，此刻
    /// 写只存在于 crate 的内存 pending 表 + 死缓冲里；此时进程死亡（ROM 杀
    /// WebView 宿主进程/升级覆盖安装）= 写**蒸发且无人知晓**（前端已乐观
    /// 显示、WAL 里没有、服务端永远没收到——用户在手机上转移分类后旧分类
    /// 「诈尸」回来的那笔词表写就是这么丢的，服务端词表 12h 未变、审计无痕
    /// 实锤）。落盘先行后任何时刻进程死都至少能重放：update 字段级 SET 幂
    /// 等、create unique-conflict ≈ 已完成（双写边界见 queue.rs 头注释）。
    /// JS SDK 路径（web/浮层）写本就先入 localStorage 队列，无此缺口——本
    /// 修法是把 Rust 桥拉平到同一语义。
    ///
    /// 在线写的代价 = 一次 append + 一次小文件重写（常态空队列），个人库写
    /// 频可忽略；push 后不广播 pending（ack 路径从未对外 +1，避免顶栏徽标
    /// 随每次在线写闪烁）。
    pub async fn mutate(
        &self,
        ops: Vec<unified_realtime::TxOp>,
        from: Option<String>,
    ) -> Result<Value, String> {
        let mid = uuid::Uuid::new_v4().simple().to_string();
        // 跨窗本地乐观广播（2026-11-09 collector_99c95f4b「quick 窗记的条目
        // 主窗要立即看到」）：主窗与 quick 窗共享本 Rust 进程，但订阅行集
        // （JS keyStore）是每窗一份——写方窗口自己 applyLocalPatch 了，兄弟
        // 窗此前只能等服务端广播回来才见新条目（离线则一直不见）。把原始
        // ops 广播出去，各窗用同款乐观合并立即生效；from = 写方窗口标识，
        // 写方自跳过（重复 apply 会误触发 opt-miss 探针）。
        if !ops.is_empty() {
            if let Some(app) = self.app.get() {
                let _ = app.emit("rt-local-write", json!({ "from": from, "ops": ops }));
            }
        }
        // WAL 落盘结果如实回传（2026-12-10 collector_f2dbdd13：见 WalQueue::push
        // 注释——不得在没落盘时假称 queued）。None = 队列未初始化（setup 前）也算没落。
        let persisted = self.queue().map(|q| q.push(&mid, &ops)).unwrap_or(false);
        // 同一 items 行已有更早的在途写（create 还没补发出去）时**不直发**：
        // 后到的 edit 作为 upsert 撞服务端「缺 createdAt 的 insert」校验会被
        // 直接弃单（2026-12-10 collector_3beb9e55 实锤丢过一次编辑——create
        // 卡在 WAL、用户随即编辑，edit 先到服务端被拒）。顺序交给 WAL drain：
        // items 前置 + 同 id 超时跳过后续写，保证 create 先于 edit。
        let same_row_pending = self
            .queue()
            .map(|q| {
                let ids: Vec<String> = ops
                    .iter()
                    .filter_map(|o| match o {
                        TxOp::Update { entity, id, .. } | TxOp::Create { entity, id, .. }
                            if entity == "items" =>
                        {
                            Some(id.clone())
                        }
                        TxOp::Delete { entity, id } if entity == "items" => Some(id.clone()),
                        _ => None,
                    })
                    .collect();
                if ids.is_empty() {
                    return false;
                }
                q.load().iter().any(|e| {
                    e.mid != mid
                        && e.ops.iter().any(|o| match o {
                            TxOp::Update { entity, id, .. } | TxOp::Create { entity, id, .. } => {
                                entity == "items" && ids.iter().any(|x| x == id)
                            }
                            TxOp::Delete { entity, id } => {
                                entity == "items" && ids.iter().any(|x| x == id)
                            }
                            _ => false,
                        })
                })
            })
            .unwrap_or(false);
        let open = self.status.load(Ordering::Relaxed) == 1 && !same_row_pending;
        let handle = self.inner.lock().unwrap().handle.clone();
        if open {
            if let Some(h) = handle {
                // collector_ef82dffb 排查打点：直发等 ack 的写也带 mid（对齐 trace
                // 流里的 mutate-ok 帧，定位「写落库但 ack 拿不到」的丢失环节）
                println!(
                    "[rtstore] tx：conn#{} mid={}（{} ops）",
                    self.live_gen.load(Ordering::Relaxed),
                    &mid[..8.min(mid.len())],
                    ops.len()
                );
                match h.transact(ops.clone()).await {
                    Ok(()) => {
                        if let Some(q) = self.queue() {
                            q.remove(&mid);
                        }
                        return Ok(json!({"queued": false}));
                    }
                    // 断线（发送瞬间掉线/半开被探死）：行已在 WAL，重连 drain 补发
                    Err(RtError::Disconnected) | Err(RtError::Closed) => {}
                    Err(RtError::Server { code, msg }) => {
                        if let Some(q) = self.queue() {
                            q.remove(&mid);
                        }
                        return Err(format!("{code}: {msg}"));
                    }
                }
            }
        }
        // 走到这里 = 没拿到 ack（断线 / 半开 / 队列未初始化）。只有确认落盘
        // 的才配「本地提交，稍后补发」；落盘都没成 = 这次写什么也没留下，
        // 必须让调用方/用户知道（前端 toast 走 rt-write-failed 同款文案）。
        if !persisted {
            self.emit_status();
            return Err("写未落盘（WAL 不可写）且连接不可用——本次改动未能保存，请重试".to_string());
        }
        self.emit_status();
        Ok(json!({"queued": true}))
    }

    /// respawn 时把订阅表整批挂上新 handle。**续传状态随换代保留**（2026-12-11）：
    /// 从旧 handle 读每个订阅的 (v, last) 种子进新订阅——服务端按持久化变更
    /// 日志只回增量（resume-batch），不必重拉全量 init。只有旧连接真收到过数据
    /// 才种子（两者必须成对：有 v 无 last 时服务端只回 v、不回调，webview 会
    /// 拿不到新数据——crate 侧对无基线不合并）。
    fn resubscribe_all(
        inner: &mut Inner,
        old: Option<&RtHandle>,
        handle: &RtHandle,
        app: Option<&AppHandle>,
        errors: &SubErrors,
    ) {
        for (key, s) in inner.subs.iter_mut() {
            let mut seed_v = None;
            let mut seed_last = None;
            if let Some(old) = old {
                if s.sid > 0 {
                    if let (Some(v), Some(last)) =
                        (old.cached_version(s.sid), old.cached(s.sid))
                    {
                        seed_v = Some(v);
                        seed_last = Some(last);
                    }
                }
            }
            s.sid = subscribe_with(
                handle,
                app.cloned(),
                key,
                &s.q,
                errors,
                seed_v,
                seed_last,
            );
        }
    }

    /// 数据域重置（2026-10-27 collector_fa1ff936「切号后分类还是旧账户的」；
    /// 2026-10-28 多租户扩到 app 维度）：Rust 进程级常驻，webview reload 换
    /// 不掉连接/订阅缓存——旧域的票与订阅帧会继续喂给新域。这里清订阅与票、
    /// 断开等新票，并把 WAL 切到本域的文件。scope=新域 tag（`<appId>/<uid>`，
    /// 多窗同一次切换幂等）；prev=离开的域 tag（旧队列归档给它，切回即续投；
    /// 空=不猜、留在原处）；app=新团队 app id（连出去用的 X-App-Id——切团队
    /// 时它是进程级常量 `unified-collector`，不换就会把默认团队的数据喂给
    /// 别的团队，数据事故级）。
    pub fn reset(&self, scope: &str, prev: &str, app: &str) -> bool {
        if scope.is_empty() {
            return false;
        }
        let dropped = {
            let mut g = self.inner.lock().unwrap();
            if g.scope.as_deref() == Some(scope) {
                return false; // 同一次切换的第二个窗：不重复清（否则清掉首窗的订阅）
            }
            g.scope = Some(scope.to_string());
            if !app.is_empty() {
                g.app = app.to_string();
            }
            g.ext_ticket = None;
            g.ticket = None;
            let n = g.subs.len();
            g.subs.clear(); // 旧域的订阅与缓存帧随旧 handle 一起丢弃
            if let Ok(mut m) = self.sub_errors.lock() {
                m.clear(); // 旧域的订阅错误面同清（防串域）
            }
            n
        };
        self.switch_queue(scope, prev);
        self.needs_ticket.store(true, Ordering::Relaxed);
        self.emit_status();
        if let Some(sup) = self.sup.get() {
            let _ = sup.send(Sup::Reset);
        }
        println!("[rtstore] 数据域切换重置（{app}）：清 {dropped} 个订阅与票，等新票（WAL → rt-queue.{scope}.jsonl）");
        true
    }

    /// WAL 换数据域文件：当前队列里的写都是**离开的域**（prev）留下的，归档
    /// 成 `rt-queue.<prev>.jsonl`——切回该域时按名字取回续投，不会被新域
    /// 以别的身份补发。归档=改名（一条不丢）；目标文件已存在时追加合并（两
    /// 份都属于 prev，合并语义正确）。prev 未知就不猜，原文件留在原处。
    /// scope/prev 是 `<appId>/<uid>` tag（含 `/`，不能直接进文件名）——
    /// 先过 `scope_file` 消毒（2026-10-28 多租户）。
    fn switch_queue(&self, scope: &str, prev: &str) {
        let Some(dir) = self.data_dir.get() else {
            return;
        };
        let target = dir.join(format!("rt-queue.{}.jsonl", scope_file(scope)));
        if let Some(q) = self.queue() {
            let src = q.path().to_path_buf();
            if src != target && !q.is_empty() && !prev.is_empty() {
                let archived = dir.join(format!("rt-queue.{}.jsonl", scope_file(prev)));
                if archived == src {
                    // 已经在 prev 自己的文件里（切回它的上次归档）：原地保留，
                    // 下次切回来按名字直接续投——别自己 append 自己
                } else if archived.exists() {
                    if let Err(e) = append_into(&src, &archived) {
                        println!("[rtstore] WAL 合并失败（保留原文件）：{e}");
                    }
                } else if let Err(e) = std::fs::rename(&src, &archived) {
                    println!("[rtstore] WAL 归档失败（保留原文件）：{e}");
                }
            }
        }
        if let Ok(mut g) = self.queue.lock() {
            *g = Some(WalQueue::new(target));
        }
    }

    // ── 命令侧（mod.rs）读取内部状态的窄接口 ──
    /// 活跃订阅 key 清单（rt_status 对账用，2026-12-11 盲测 🔴 根治）：
    /// 排除 `__keepalive__` 保活订阅——它是连接层实现细节，不是业务订阅。
    pub fn sub_keys_pub(&self) -> Vec<String> {
        self.inner
            .lock()
            .unwrap()
            .subs
            .keys()
            .filter(|k| k.as_str() != "__keepalive__")
            .cloned()
            .collect()
    }

    /// JS 无基线兜底（2026-12-18 collector_4fff2640）：前端收到 patch 帧但
    /// 本地无该 key 基线（webview 重挂载竞态 / 帧序错乱）时由前端调
    /// `rt_touch`——用当前缓存立即补发一帧全量 reset。补发数据与 emit 闭包
    /// 的 diff 基线同源（crate entry.last，两者每帧同步更新），帧路径单一
    /// （同走 emit），不引入第二条数据通路。
    pub fn touch(&self, key: &str) {
        let (sid, handle) = {
            let g = self.inner.lock().unwrap();
            let Some(s) = g.subs.get(key) else { return };
            (s.sid, g.handle.clone())
        };
        if sid == 0 {
            return;
        }
        let (Some(h), Some(app)) = (handle, self.app.get().cloned()) else {
            return;
        };
        if let Some(data) = h.cached(sid) {
            super::gate::emit_data(&app, json!({"key": key, "reset": true, "data": data}));
        }
    }

    pub fn status_str_pub(&self) -> &'static str {
        self.status_str()
    }
    pub fn pending_pub(&self) -> usize {
        self.pending()
    }
    /// WAL 里 items 业务写在途条数（rt_status 的 pendingItems，桥接层对齐
    /// 守门用；见 pending_items 注释）。
    pub fn pending_items_pub(&self) -> usize {
        self.pending_items()
    }
    pub fn needs_ticket_pub(&self) -> bool {
        self.needs_ticket.load(Ordering::Relaxed)
    }
    pub fn sup_pub(&self) -> Option<&mpsc::UnboundedSender<Sup>> {
        self.sup.get()
    }
    pub fn inner_pub(&self) -> &Mutex<Inner> {
        &self.inner
    }
    /// 当前连接句柄（rt_wake 轻唤醒直用；None = 等票中/未 spawn）。
    pub fn handle_pub(&self) -> Option<RtHandle> {
        self.inner.lock().unwrap().handle.clone()
    }
    pub fn current_ticket(&self) -> Option<String> {
        let g = self.inner.lock().unwrap();
        // 连接在用的票（g.ticket）是 spawn 时快照——长连接期间会过期；续票
        // 只更新 ext_ticket 不换连接（见 Sup::Ticket）。上传（rt_ticket）要
        // 的是「现在能用的票」：在用票过期就回退到最新供票，都过期返回
        // None（调用方走换票）。
        let usable =
            |t: Option<&str>| t.filter(|t| ticket_usable_at(t, epoch_secs())).map(String::from);
        usable(g.ticket.as_deref()).or_else(|| usable(g.ext_ticket.as_deref()))
    }
    /// 供票剩余秒数（`rt_status.ticketLeft` 诊断用，2026-12-09
    /// collector_ba503044）：None = 没有供票或非
    /// JWT 解析不出。前端诊断据此把「票已过期/临期」写进事件日志——本次
    /// 401 风暴排查的最大障碍就是日志里只有 closed/connecting 看不出原因。
    pub fn ticket_left_secs_pub(&self) -> Option<i64> {
        self.inner.lock().ok().and_then(|g| {
            g.ext_ticket
                .as_deref()
                .and_then(|t| ticket_left_secs_at(t, epoch_secs()))
        })
    }
    /// 清前端供票（rt_full_reset 命令侧——全量重置要先于 supervise 信号把
    /// 供票清掉，阻塞在等票的 supervise 收到信号后重查即走重新取票流转）。
    pub fn clear_ext_ticket(&self) {
        let mut g = self.inner.lock().unwrap();
        g.ext_ticket = None;
        g.ticket = None;
    }
}

// ── 订阅帧行级 diff（2026-12-18 collector_4fff2640：WebView 慢性内存增长根治）──
//
// 根因链：服务端对带 where/order/limit 的订阅只能发 update **全量帧**——
// items 表任何写入（夜间 router 巡检/MCP 会话也有 11-18 次/小时）都让每个
// 订阅整块重推（几千行 MB 级 JSON）。原先把完整快照 emit 给全部 webview，
// JS 每帧全量 parse + 归一 + 稳定化比对，WebKit JS 堆在这种持续 MB 级分配
// 下慢性扩张不还页（实测夜间零交互 45-52MB/h，一天爬回 1.4GB 触发内存守护
// 重启——6 天 11 次告警，每次都只是重启回收、从未根治）。
//
// 修法：emit 前 Rust 侧 diff 上一帧——行集序列未变、仅个别行内容变化时只
// emit KB 级 patch（put=变化行）；序列变化（插入/删除/排序/limit 窗口滑动）
// 或形状异常保守回退全量 reset 帧。Rust 侧 O(行数) 值比较（微秒级）替代
// MB 级 IPC 序列化 + JS 全量 parse，稳赚。
#[derive(Debug)]
enum FrameDiff {
    /// 整块未变——连 emit 都省（别的窗口的写入触发本订阅全量帧、但本窗口行
    /// 集零变化——多订阅并存时这是多数帧的形态）
    Unchanged,
    /// 行级增量：序列不变，仅个别行内容变化（put 按 entity 分组）
    Patch(Value),
    /// 保守全量（首帧 / 序列变化 / 形状异常）
    Full,
}

/// diff 两帧订阅快照。old/next 形如 `{items: [...], settings: [...]}`。
/// 可 patch 的条件（全部满足）：两侧同为 object 且 entity 集合相同；每个
/// entity 两侧同为数组且长度相等；每个元素是含 id 的 object 且 **id 逐位
/// 相同**（排序窗口语义不变）。行比较走 updated_at 快路径 + 整行值比较
/// 兜底（乐观写在途时 updated_at 未翻而内容已变，整行比较防漏稳定化语义）。
fn diff_snapshot(old: &Value, next: &Value) -> FrameDiff {
    let (Some(old_obj), Some(next_obj)) = (old.as_object(), next.as_object()) else {
        return FrameDiff::Full;
    };
    if old_obj.len() != next_obj.len() {
        return FrameDiff::Full;
    }
    let mut put = serde_json::Map::new();
    let mut any_change = false;
    for (entity, next_rows) in next_obj {
        let Some(old_rows) = old_obj.get(entity) else {
            return FrameDiff::Full;
        };
        let (Some(old_arr), Some(next_arr)) = (old_rows.as_array(), next_rows.as_array()) else {
            return FrameDiff::Full; // 非 rows 形状（$ 聚合等）不冒险
        };
        if old_arr.len() != next_arr.len() {
            return FrameDiff::Full; // 插入/删除/limit 窗口滑动 → 全量
        }
        let mut rows_put = Vec::new();
        for (o, n) in old_arr.iter().zip(next_arr.iter()) {
            let (Some(oo), Some(no)) = (o.as_object(), n.as_object()) else {
                return FrameDiff::Full;
            };
            // id 序列逐位一致才可按位 diff（不同 = 排序/换血，全量）
            if oo.get("id") != no.get("id") {
                return FrameDiff::Full;
            }
            let ua_changed = match (oo.get("updated_at"), no.get("updated_at")) {
                (Some(a), Some(b)) => a != b,
                _ => false,
            };
            if ua_changed || o != n {
                rows_put.push(n.clone());
            }
        }
        if !rows_put.is_empty() {
            any_change = true;
            put.insert(entity.clone(), Value::Array(rows_put));
        }
    }
    if !any_change {
        return FrameDiff::Unchanged;
    }
    FrameDiff::Patch(json!({ "put": put }))
}

/// 单订阅 + 数据/错误回调（回调在连接任务上下文执行：只做 emit，快速返回）。
/// 错误面（2026-11-24 collector_f095002a）：crate 的 sid 级订阅错误回调
/// 写入 `sub_errors`（供 rt_sub_error 补读）并广播 `rt-sub-error`——前端
/// 把错误挂到对应 key 的 useQuery error 面；数据帧到达即清（订阅恢复）。
fn subscribe_with(
    handle: &RtHandle,
    app: Option<AppHandle>,
    key: &str,
    q: &Value,
    errors: &SubErrors,
    v: Option<u64>,
    last: Option<Value>,
) -> u64 {
    let key_data = key.to_string();
    let key_err = key.to_string();
    let errors_data = errors.clone();
    let errors_err = errors.clone();
    let app_err = app.clone();
    // 上一帧基线（per-订阅 diff 用；respawn 换 sid 重订 = 新闭包新基线，
    // 首帧自然走全量 reset）
    let prev: Arc<Mutex<Option<Value>>> = Arc::new(Mutex::new(None));
    let cb = Box::new(move |data: &Value| {
        let had_err = errors_data
            .lock()
            .map(|mut m| m.remove(&key_data).is_some())
            .unwrap_or(false);
        if had_err {
            println!("[rtstore] 订阅恢复：{key_data}");
        }
        if let Some(app) = app.as_ref() {
            // 增量 emit（collector_4fff2640，见 FrameDiff 注释）：diff 上一帧，
            // 序列不变仅行变化 → KB 级 patch；否则全量 reset（带 reset 标记，
            // 前端区分两种帧形态）。零变化帧直接跳过 emit。
            let diff = {
                let mut p = prev.lock().unwrap();
                let d = match p.as_ref() {
                    Some(old) => diff_snapshot(old, data),
                    None => FrameDiff::Full,
                };
                *p = Some(data.clone());
                d
            };
            match diff {
                FrameDiff::Unchanged => {}
                FrameDiff::Patch(patch) => {
                    super::gate::emit_data(&app, json!({"key": key_data, "patch": patch}));
                }
                FrameDiff::Full => {
                    super::gate::emit_data(&app, json!({"key": key_data, "reset": true, "data": data}));
                }
            }
        }
    });
    let err_cb = Box::new(move |code: &str, error: &str| {
        println!("[rtstore] 订阅被拒（{key_err}）{code}: {error}");
        if let Ok(mut m) = errors_err.lock() {
            m.insert(key_err.clone(), (code.to_string(), error.to_string()));
        }
        if let Some(app) = app_err.as_ref() {
            let _ = app.emit(
                "rt-sub-error",
                json!({"key": key_err, "code": code, "error": error}),
            );
        }
    });
    handle.subscribe_with_state(q.clone(), v, last, cb, err_cb)
}

/// 数据域 tag（`<appId>/<uid>`）→ 文件名安全形态：非 `[A-Za-z0-9._-]` 一律
/// 换 `_`（`/` 会当目录分隔符，路径不存在 = WAL 静默写不进去）。app id 与
/// uid 都只用 `[a-z0-9-]`/uuid 字符集，消毒后不会撞名。
fn scope_file(scope: &str) -> String {
    scope
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// 把 src 的行追加进 dst 再删 src（WAL 归档撞同名时用：两份都属于同一个
/// 账号，按行拼接即语义正确）。任一步失败都不动 src（宁可留双份不丢）。
fn append_into(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    use std::io::Write;
    let text = std::fs::read_to_string(src)?;
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(dst)?;
    f.write_all(text.as_bytes())?;
    drop(f);
    std::fs::remove_file(src)
}

// ── setup 拉起 ──

/// setup 阶段调用：补齐 AppHandle / WAL 路径，spawn 守护任务。幂等。
pub fn start(app: &AppHandle) {
    let shared = {
        let st = app.state::<RtStore>();
        st.0.clone()
    };
    let _ = shared.app.set(app.clone());
    let dir = app.path().app_data_dir().ok();
    if let Some(d) = &dir {
        let _ = shared.data_dir.set(d.clone());
        // 未切过号的存量用户仍用单文件（零迁移）；切号后按账号分文件。
        if let Ok(mut g) = shared.queue.lock() {
            *g = Some(WalQueue::new(d.join("rt-queue.jsonl")));
        }
    }
    let rx = RX_SLOT
        .get()
        .and_then(|m| m.lock().unwrap().take());
    if let Some(rx) = rx {
        tauri::async_runtime::spawn(supervise(shared, rx));
        println!("[rtstore] 守护任务已启动");
    }
    // 数据帧下行闸门（人不在不推帧，见 gate.rs 模块头）
    super::gate::start(app.clone());
}

// ── 取票 ──

/// 只接受登录账户供票。旧桌面配置换到的管理员票没有 uid，能写
/// settings 却无法通过 items.delete 的归属检查。冷启动和重连都等
/// rt_supply_ticket，错过事件的窗口通过 rt_status.needsTicket 补供。
async fn obtain_ticket(
    shared: &Arc<Shared>,
    rx: &mut mpsc::UnboundedReceiver<Sup>,
) -> Result<String, ()> {
    loop {
        let ext = shared.inner.lock().unwrap().ext_ticket.clone();
        if let Some(t) = ext {
            // 用前验票（2026-12-09 collector_ba503044）：票过期/临期就不拿去
            // 建连——服务端只验签名+exp，过期票的每条升级请求都吃 401，
            // crate 看不到原因会一直重试（实测 3 分钟内 45 次 401 风暴），
            // 此前要等 STALE_AFTER 5 分钟才换票。这里直接丢弃走「等前端供
            // 新票」，断线重连 ~1s 内自愈。
            let left = ticket_left_secs_at(&t, epoch_secs());
            if ticket_usable_at(&t, epoch_secs()) {
                shared.needs_ticket.store(false, Ordering::Relaxed);
                return Ok(t);
            }
            println!(
                "[rtstore] 供票已过期/临期（剩余 {}s）——丢弃，等前端换新票",
                left.unwrap_or(-1)
            );
            shared.inner.lock().unwrap().ext_ticket = None;
        }
        shared.needs_ticket.store(true, Ordering::Relaxed);
        shared.emit_status();
        if let Some(app) = shared.app.get() {
            let _ = app.emit("rt-ticket-needed", ());
        }
        // 30s 超时补发心跳（2026-11-15 collector_8f00bf16）：等票阻塞期值守
        // ticker 不在跑——rt-ticket-needed/rt-status 若在 webview 挂起时发出
        // 就丢了且不再重发，前端僵死看门狗误判 + 想补票的窗口永远等不到信
        // 号。醒来把上面的 emit 流程原样重来一轮。
        match tokio::time::timeout(Duration::from_secs(30), rx.recv()).await {
            Ok(Some(Sup::Ticket(t))) => {
                // 收到就是过期票（2026-12-09 collector_ba503044）：不拿去建连
                // （那是必然 401），记下继续等——前端 appTicket 每次都现签，
                // 正常不会发生；真发生说明前端票缓存坏了，不惩罚、重问一轮。
                if !ticket_usable_at(&t, epoch_secs()) {
                    println!(
                        "[rtstore] 前端供来过期/临期票（剩余 {}s）——继续等新票",
                        ticket_left_secs_at(&t, epoch_secs()).unwrap_or(-1)
                    );
                    continue;
                }
                // 记入 ext_ticket：后续同票重供（staged 双发竞态）在值守循环
                // 里命中「same → no-op」，不再空转 respawn
                shared.inner.lock().unwrap().ext_ticket = Some(t.clone());
                shared.needs_ticket.store(false, Ordering::Relaxed);
                return Ok(t);
            }
            // 等票期到达的杂消息（SetUrl/Respawn/OnOpen）：不惩罚——continue
            // 重查（ext_ticket 命令侧已可见），排队的 Ticket 由下一次 recv 立即
            // 取出。冷启动「前端先 rt_set_url 校正端点、后供票」的时序曾在此
            // 白吃 5s 惩罚，把首连推迟一轮
            Ok(Some(_)) => continue,
            Ok(None) => {
                // 通道关闭（app 退出）——短暂等待后重查，让任务自然终结
                tokio::time::sleep(Duration::from_secs(5)).await;
                return Err(());
            }
            Err(_) => continue, // 30s 无票无消息：补发心跳重进等票
        }
    }
}

// ── 守护任务 ──

/// respawn 后多久仍连不上就换票重启（票 TTL 12h：长连接本来不需要续期，
/// 但断线重连一直失败多半是票过期/被吊销——重开一张是最便宜的自愈）。
/// 2026-12-09 collector_ba503044：这只是**兜底**——crate 的 connect_async 把
/// 握手 HTTP 错误（401 等）吞成 Err，rtstore 看不到原因，此前唯一的自愈就是
/// 这 5 分钟。现在用前验票（见 ticket_left_secs_at）+ open 期主动续票把
/// 「票过期」这条路彻底堵死，本兜底留给「票未过期但被服务端拒（secret
/// 轮换/吊销）」的残余场景。
const STALE_AFTER: Duration = Duration::from_secs(300);

/// 供票可用性判定余量：剩余不足 60s 视为不可用——连接建立 + 首轮快照往往要
/// 几秒到十几秒，临期票不如现在就换新。
const TICKET_MIN_LEFT_SECS: i64 = 60;

/// 主动续票提前量：open 期间票剩余 <2h 就请前端换新（12h TTL 的长连接隔
/// 10h 续一次即可；提前 2h 给前端挂起/失败留出重试窗口）。
const TICKET_RENEW_AHEAD_SECS: i64 = 2 * 3600;

/// 续票请求节流：前端 webview 挂起时 rt-ticket-needed 事件会丢，30s ticker
/// 会重试——节流防换票请求风暴（每 10 分钟最多问一次）。
const TICKET_RENEW_MIN_GAP_MS: u64 = 10 * 60_000;

/// 从 JWT payload 解 `exp`（epoch 秒）。**不验签**——本端只判断手里这张票
/// 还值不值得用（决定要不要换新），服务端仍会验签；解不出（非 JWT/畸形）
/// 返回 None，调用侧按「未知 = 放行」处理，别把解析失败当成票坏掉。
fn ticket_exp_secs(ticket: &str) -> Option<i64> {
    let payload = ticket.split('.').nth(1)?;
    let bytes = b64url_decode(payload)?;
    let v: Value = serde_json::from_slice(&bytes).ok()?;
    v.get("exp").and_then(Value::as_i64)
}

/// 票剩余可用秒数（相对 `now`，测试注入时间；解析不出 exp = None）。
fn ticket_left_secs_at(ticket: &str, now: i64) -> Option<i64> {
    ticket_exp_secs(ticket).map(|exp| exp - now)
}

/// epoch 秒（JWT exp 单位）。
pub(super) fn epoch_secs() -> i64 {
    epoch_ms() as i64 / 1000
}

/// URL-safe base64 解码（JWT payload 用，容忍缺省 padding；遇非法字符 = None）。
fn b64url_decode(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4 + 3);
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'-' => 62,
            b'_' => 63,
            b'=' => continue,
            _ => return None,
        };
        buf = (buf << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
            buf &= (1 << bits) - 1;
        }
    }
    Some(out)
}

/// 手里这张票还能不能拿去建连（None 剩余未知 = 放行；≤60s 剩余 = 不可用）。
pub(super) fn ticket_usable_at(ticket: &str, now: i64) -> bool {
    ticket_left_secs_at(ticket, now).map_or(true, |left| left > TICKET_MIN_LEFT_SECS)
}

async fn supervise(shared: Arc<Shared>, mut rx: mpsc::UnboundedReceiver<Sup>) {
    // 重连风暴熔断计数（见 SHORT_LIVED_CONN）：连续短命连接代数。
    let mut short_lives: u32 = 0;
    loop {
        let ticket = match obtain_ticket(&shared, &mut rx).await {
            Ok(t) => t,
            Err(()) => continue,
        };
        let spawn_at = Instant::now();
        let (url, app_id, pending_drain) = {
            let g = shared.inner.lock().unwrap();
            (g.url.clone(), g.app.clone(), shared.pending() > 0)
        };
        let sh = shared.clone();
        let sh_err = shared.clone();
        #[cfg(desktop)]
        let mut urgent = super::urgent::UrgentFeed::start(
            shared.app.get(), shared.inner.lock().unwrap().scope.clone(), &url, &app_id, &ticket,
        );
        let handle = rt_spawn(RtConfig {
            url,
            app: app_id,
            ticket: ticket.clone(),
            on_status: Some(Box::new(move |s: &str| sh.on_status(s))),
            on_error: Some(Box::new(move |c: &str, e: &str| sh_err.on_error(c, e))),
        });
        // DO 帧活性时钟（见 Shared.last_do_frame）：每收到一帧服务端协议帧就刷新。
        // 2026-11-24 collector_ef82dffb 排查打点：每帧 kind + 代数打到 stdout——
        // drain 卡条时用它三分法（该代帧全停 = cmd 消费/sink 背压死；有帧无
        // mutate-ok = 回程丢；mutate-ok 到了仍超时 = pending 路由坏）。
        let gen = shared.conn_gen.fetch_add(1, Ordering::Relaxed) + 1;
        shared.live_gen.store(gen, Ordering::Relaxed);
        println!("[rtstore] conn#{gen} spawn");
        shared.last_do_frame.store(epoch_ms(), Ordering::Relaxed);
        {
            let sh_frame = shared.clone();
            handle.trace_frames(Box::new(move |kind: &str| {
                // 只有 live 代的帧刷 DO 活性时钟（collector_ef82dffb）：旧 handle
                // 被 respawn 遗弃后若还躺在连接上收帧，不能让它的 hello 替 live
                // 代「续命」——否则 live 代死了 DO 静默判死永不触发。
                if sh_frame.live_gen.load(Ordering::Relaxed) == gen {
                    sh_frame.last_do_frame.store(epoch_ms(), Ordering::Relaxed);
                }
                println!("[rtstore] conn#{gen} frame: {kind}");
            }));
        }
        {
            let mut g = shared.inner.lock().unwrap();
            let old_handle = g.handle.clone();
            g.handle = Some(handle.clone());
            g.ticket = Some(ticket);
            Shared::resubscribe_all(
                &mut g,
                old_handle.as_ref(),
                &handle,
                shared.app.get(),
                &shared.sub_errors,
            );
            // 常驻保活订阅：crate 无订阅不空转重连——保底一条极小开销的
            // settings 订阅让连接永续（与「Rust 常驻、不随窗口生死」的设计
            // 配套：即便全部 webview 都没订阅，写通道/drain 也始终在场）。
            // ⚠️ 2026-12-10 collector_16295b73 根治：旧查询 `{"settings": {}}`
            // 是**全表**——settings 里躺着 deviceLog（~30KB/条）/auditLog
            // （~160KB/条）巨行，实测单订阅快照 1.85MB。每次重连把整表压在
            // 3Mbps 中转上，恰在积压期（pending_drain 也挂它）把下行挤爆 →
            // items 写 ack 排队超时 → 越补越堵。保活只需要「连接上有订阅」
            // 这个事实，查一个恒不存在的 id 即可：init 空数组、零下行流量。
            if g.subs.is_empty() || pending_drain {
                subscribe_with(
                    &handle,
                    shared.app.get().cloned(),
                    "__keepalive__",
                    &json!({"settings": {"$": {"where": {"id": "__keepalive__"}}}}),
                    &shared.sub_errors,
                    None,
                    None,
                );
            }
        }
        shared.emit_status();

        // 值守：事件驱动 respawn（换端点/换票/手动唤醒/鉴权拒）+ 定时器兜底
        let mut ticker = tokio::time::interval(Duration::from_secs(30));
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        ticker.tick().await; // 首 tick 立即到期，跳过
        let mut closed_since: Option<Instant> = None;
        loop {
            tokio::select! {
                maybe = rx.recv() => match maybe {
                    Some(Sup::OnOpen) => {
                        closed_since = None;
                        // 补发放后台任务（2026-11-24 collector_3597d64c）：大积压
                        // 的逐条 transact 会长时间占住本循环——期间全量重置/换票
                        // 指令全排在后面。drain 自带 drained 互斥，与 30s 周期兜底
                        // 并发安全。
                        let sh = shared.clone();
                        let h = handle.clone();
                        tokio::spawn(async move { drain(&sh, &h, gen).await });
                    }
                    Some(Sup::DropTicket) => {
                        println!("[rtstore] respawn（登出清票）");
                        shared.clear_ext_ticket();
                        handle.close();
                        break;
                    }
                    Some(Sup::Reset) => {
                        // 状态已在命令侧清好（订阅/票/scope/WAL），这里只把在跑
                        // 的连接收掉——obtain_ticket 会看到 needs_ticket 并等新票。
                        println!("[rtstore] respawn（账号切换重置）");
                        handle.close();
                        break;
                    }
                    Some(Sup::Respawn(reason)) => {
                        println!("[rtstore] respawn（{reason}）");
                        handle.close();
                        // 防快循环冷却只留给 auth（服务端持续拒票时 error→
                        // respawn→error 会空转）；其余 respawn 源（端点切换/
                        // 新供票）都是明确新信息，立即重启不空等
                        if reason == "auth" {
                            tokio::time::sleep(Duration::from_secs(5)).await;
                        }
                        break;
                    }
                    Some(Sup::FullReset) => {
                        println!("[rtstore] respawn（手动/看门狗全量重置：关旧连接 + 重新换票）");
                        // 供票模式清掉旧票逼重新走取票/等票流转（ext_ticket
                        // 命令侧已清，这里防御性再清一次幂等）
                        shared.inner.lock().unwrap().ext_ticket = None;
                        handle.close();
                        break;
                    }
                    Some(Sup::SetUrl(u)) => {
                        shared.inner.lock().unwrap().url = u;
                        println!("[rtstore] respawn（端点热切换）");
                        handle.close();
                        break;
                    }
                    Some(Sup::Ticket(t)) => {
                        // 过期/临期票不采用（2026-12-09 collector_ba503044）：
                        // 连接在用时前端也会周期性供票（rt-ticket-needed 续票），
                        // 真拿到过期票说明换票链路有问题——别让它覆盖掉库里的
                        // 可用票，也别成为下次重连的用料。
                        if !ticket_usable_at(&t, epoch_secs()) {
                            println!(
                                "[rtstore] 新供票过期/临期（剩余 {}s）——不采用",
                                ticket_left_secs_at(&t, epoch_secs()).unwrap_or(-1)
                            );
                            continue;
                        }
                        let mut g = shared.inner.lock().unwrap();
                        let same = g.ext_ticket.as_deref() == Some(t.as_str());
                        g.ext_ticket = Some(t);
                        drop(g);
                        shared.needs_ticket.store(false, Ordering::Relaxed);
                        if same {
                            continue; // 重复供同一张票：连接还活着就不折腾
                        }
                        // 连接在用（connecting/open）时不换连接（2026-11-24
                        // collector_3597d64c 实锤）：主窗+quick 双桥每轮都各取一张
                        // 新票（JWT iat/nonce 必不同），旧逻辑「票不同 = respawn」
                        // 让第二张票一到就把刚 open 的连接掐掉——实测 0.1~15s
                        // 级反复断开。票存进 ext_ticket 即可，下一次重连自然用新票；
                        // 真「票被拒」由 on_error→Respawn("auth") 清票换票。
                        if handle.status() != RtStatus::Closed {
                            println!("[rtstore] 新供票已存（连接在用，不打断）");
                            continue;
                        }
                        println!("[rtstore] respawn（新供票）");
                        handle.close();
                        break;
                    }
                    None => return, // app 退出
                },
                _ = ticker.tick() => {
                    // 30s 心跳广播（2026-11-15 collector_8f00bf16 僵死实锤）：
                    // crate 连接任务死亡后状态回调永不再来，前端无从分辨
                    // 「稳定 open」与「僵死 open/connecting」（桥接层按值去重，
                    // 同值不触发任何日志/UI）。无条件周期广播 rt-status，前端
                    // 僵死看门狗以「事件超时未到」判定数据层僵死（rt-bridge
                    // 的 stuck watchdog）。常态零成本（每 30s 一条小 IPC）。
                    shared.emit_status();
                    #[cfg(desktop)]
                    if let Some(feed) = &urgent {
                        let g = shared.inner.lock().unwrap();
                        if let Some(latest) = g.ext_ticket.as_deref().filter(|t| feed.needs_new_ticket(t)) {
                            urgent = super::urgent::UrgentFeed::start(
                                shared.app.get(), g.scope.clone(), &g.url, &g.app, latest,
                            );
                        }
                    }
                    let open = handle.status() == RtStatus::Open;
                    if open {
                        closed_since = None;
                        // 主动续票（2026-12-09 collector_ba503044）：长连接期间
                        // 票在后台到期，客户端毫不知情——断开重连时才发现，服务
                        // 端对每条升级请求回 401，crate 看不到原因只会盲重试
                        // （实测 3 分钟 45 次）。剩余 <2h 就请前端换新：走
                        // rt-ticket-needed → rt-bridge resupply → rt_supply_ticket；
                        // 连接 open 时只更新 ext_ticket 不打断（见 Sup::Ticket）。
                        // 节流 10 分钟（webview 挂起时事件会丢，30s ticker 会重试）。
                        if let Some(left) = shared
                            .inner
                            .lock()
                            .unwrap()
                            .ext_ticket
                            .as_deref()
                            .and_then(|t| ticket_left_secs_at(t, epoch_secs()))
                        {
                            if left < TICKET_RENEW_AHEAD_SECS {
                                let now_ms = epoch_ms();
                                if now_ms.saturating_sub(
                                    shared.renew_asked_at.load(Ordering::Relaxed),
                                ) > TICKET_RENEW_MIN_GAP_MS
                                {
                                    shared.renew_asked_at.store(now_ms, Ordering::Relaxed);
                                    println!("[rtstore] 票剩余 {left}s——请求前端续票");
                                    if let Some(app) = shared.app.get() {
                                        let _ = app.emit("rt-ticket-needed", ());
                                    }
                                }
                            }
                        }
                        // DO 帧静默判死（2026-11-24 collector_3597d64c）：服务端 hello
                        // 心跳每 30s 一帧；open 态阈值内零 DO 帧 = 半死链路（写能到、
                        // 回帧全丢——实测就是「写都落库了但 ack 永远不回、WAL 补发卡死」
                        // 的形态）。crate 的 DO 级看门狗要 helloSeen 才武装，首连就
                        // 死在收帧上的连接它管不到，这里补位。
                        let last_do = shared.last_do_frame.load(Ordering::Relaxed);
                        let now = epoch_ms();
                        if last_do > 0 && now.saturating_sub(last_do) > DO_FRAME_SILENCE_MS {
                            println!(
                                "[rtstore] DO 帧静默 {}ms（阈值 {DO_FRAME_SILENCE_MS}ms）——判定推送链路死，重建连接",
                                now.saturating_sub(last_do)
                            );
                            shared.last_do_frame.store(now, Ordering::Relaxed); // 防连发
                            if let Some(sup) = shared.sup.get() {
                                let _ = sup.send(Sup::Respawn("do-silence"));
                            }
                            continue;
                        }
                        // WAL 补发周期兜底（2026-11-24 collector_3597d64c）：drain
                        // 中途超时只「停本轮」（不再杀连接），积压必须靠这里继续
                        // 推进——否则连接虽在，队列永远等下一次 OnOpen。空队列
                        // 零成本（drain 进门即 return）。
                        if shared.pending() > 0 {
                            let sh = shared.clone();
                            let h = handle.clone();
                            tokio::spawn(async move { drain(&sh, &h, gen).await });
                        }
                        continue;
                    }
                    let since = *closed_since.get_or_insert(Instant::now());
                    if since.elapsed() > STALE_AFTER {
                        println!("[rtstore] 长时间未连上，换票重启连接");
                        // 供票模式下清掉旧票让 obtain_ticket 走「等新供票」
                        shared.inner.lock().unwrap().ext_ticket = None;
                        handle.close();
                        break;
                    }
                }
            }
        }
        #[cfg(desktop)]
        drop(urgent);
        // 重连风暴熔断（2026-12-10 collector_16295b73 根治）：连接存活不足
        // SHORT_LIVED_CONN 记为短命，连续 ≥3 次指数退避再接——链路故障期
        // 「断→重连→全量快照→更堵→再断」的自增强循环里，立即重连是最强放大器。
        // 曾稳定存活过的连接断开（正常网络抖动）计数清零、立即重连，自愈不受影响。
        if spawn_at.elapsed() < SHORT_LIVED_CONN {
            short_lives = short_lives.saturating_add(1);
        } else {
            short_lives = 0;
        }
        let backoff = short_lived_backoff(short_lives);
        if !backoff.is_zero() {
            println!(
                "[rtstore] 连续 {short_lives} 次短命连接——重连风暴熔断，退避 {backoff:?}"
            );
            // 退避期收到明确新信息（切端点/重置）立即放行，不等满；
            // Respawn/OnOpen 是旧代残留信号，忽略继续退避。**供票不再放行**
            // （2026-12-11 用户实锤：TUN 切换期 5s 断连循环里熔断从未生效——
            // 链路故障期前端 status-poll 自动换票供票，HTTP 半通时每轮供票
            // 都把刚启动的退避打断，熔断形同虚设）。改为：存票 + 剩余退避
            // 截断到 ≤SUPPLY_BACKOFF_CAP——自动 resupply 打不断熔断，真用户
            // 登录最多多等一个 CAP 就能用上票。
            let mut left = backoff;
            'backoff: while !left.is_zero() {
                let step = left.min(SUPPLY_BACKOFF_CAP);
                tokio::select! {
                    _ = tokio::time::sleep(step) => {
                        left = left.saturating_sub(step);
                    }
                    msg = rx.recv() => match msg {
                        None => return, // app 退出
                        Some(Sup::Ticket(t)) => {
                            // 存票不发车：可用性下一轮验，退避只截断不放行
                            if ticket_usable_at(&t, epoch_secs()) {
                                shared.inner.lock().unwrap().ext_ticket = Some(t);
                                shared.needs_ticket.store(false, Ordering::Relaxed);
                                let capped = backoff_left_on_supply(left);
                                println!(
                                    "[rtstore] 熔断退避中收到供票——已存，剩余退避截断至 {capped:?}"
                                );
                                left = capped;
                            }
                        }
                        Some(Sup::FullReset) => {
                            shared.inner.lock().unwrap().ext_ticket = None;
                            println!("[rtstore] 熔断退避中收到全量重置——提前结束退避");
                            break 'backoff;
                        }
                        Some(Sup::SetUrl(u)) => {
                            shared.inner.lock().unwrap().url = u;
                            println!("[rtstore] 熔断退避中收到端点切换——提前结束退避");
                            break 'backoff;
                        }
                        Some(Sup::Reset) | Some(Sup::DropTicket) => {
                            // 账号切换/登出：清票后放行，交由下一轮 obtain_ticket
                            shared.clear_ext_ticket();
                            break 'backoff;
                        }
                        // Respawn（含风暴期自身连发）/OnOpen/无效票：无新信息，继续退避
                        Some(Sup::Respawn(_)) | Some(Sup::OnOpen) => {}
                    }
                }
            }
        }
    }
}

/// drain 单条 transact 超时（2026-11-23 collector_b1e57fcf 续案·桌面追不平
/// 死循环根治）：crate 的 transact 对半开连接无限等待——一条挂 90s+ 期间
/// 心跳（ack 后的 emit_status）发不出去，前端僵死看门狗判死 → rt_full_reset
/// 掐掉连接 → drain 以 Disconnected 中断留队 → 重连再 drain 再被掐，大批量
/// 积压（实测 100+ 条 × 中转 RTT）永远追不平。超时按断线口径处理（留队下
/// 轮续跑，幂等无害）。
/// ⚠️ 2026-11-24 collector_3597d64c 修正：超时**不得再 `handle.close()`**——
/// crate 收到 Close 会让整条连接任务退出（run_loop 返回），而 supervise 只在
/// STALE_AFTER=5min 后才换票重生：实测日志 = 每次 open 整 15.0s 后 closed、
/// 隔 ~5min 才下一轮，用户观感「连接频繁中断」，且积压写永远轮不到补发。
/// 现在超时只跳过本条、连接保持，30s 心跳拍继续试（见 ticker 分支）。
///
/// 阈值 15s→90s（同日实测定位）：桌面走国内中转（3Mbps），重连瞬间服务端要把
/// 全量快照（items 分段 + settings，实测 settings 单订阅 1.85MB）先压下来——
/// crate 探针经中转复现：首条 transact 的 ack 被 1.8MB init 挤到 11.4s 才回，
/// 订阅面更大的桌面端轻松越过 15s。90s 覆盖多 MB 快照 + 满带宽堆积，同时仍在
/// 连接级看门狗（150s）之内，真死连接照旧会被上游超时/看门狗收掉。
const DRAIN_TX_TIMEOUT: Duration = Duration::from_secs(90);

/// items 业务写的单条 ack 等待（2026-12-10 collector_f2dbdd13 实锤）：条目写
/// 是小报文（<10KB），不需要分享给遥测巨行的 90s 预算。WAL 混排时一条慢
/// 遥测（deviceLog ~30KB / auditLog ~160KB）+ 90s 超时会把整轮拖到分钟级，
/// 条目写排在其后 = 用户看到「记了但没同步」。条目短超时 + 前置发送（见
/// drain 的 items-first 排序），遥测慢就让它自己慢慢磨。
const DRAIN_TX_TIMEOUT_ITEMS: Duration = Duration::from_secs(20);

/// 单轮 drain 的墙钟预算：超时条目只跳过、不再整轮中止（2026-12-10
/// collector_f2dbdd13：旧「连续 2 条超时就停本轮」会让队头毒条每轮重排
/// 队头，后面的积压永远轮不到）；用预算封顶一轮时长，时间到了让下一拍续跑。
const DRAIN_ROUND_BUDGET: Duration = Duration::from_secs(180);

/// DO 帧静默阈值（2026-11-24 collector_3597d64c）：服务端 hello 每 30s 一帧，
/// 2.5 个周期无任何 DO 协议帧 = 推送链路死（正常空闲也每 30s 有 hello）。
const DO_FRAME_SILENCE_MS: u64 = 75_000;

/// epoch 毫秒（时间戳单调用点）。
pub(super) fn epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 单轮 drain 最多补发条数：大积压（实测 166 条 / 4.6MB）一轮吃太久会拖住
/// 后续轮次与诊断；分轮推进，每 30s 心跳拍续跑，几轮内即可清空。
const DRAIN_BATCH: usize = 12;

/// 同一条 WAL 连续超时多少轮判定「永远补不进去」→ 隔离到 .stuck 侧车。
/// 超时不再整轮中止（见 drain）：单条超时先跳过，其余积压照常补发；同一条
/// 连续 3 轮超时先请求重建连接（半死连接：出站可写但 DO 回帧全丢），6 轮
/// 仍超时才隔离留证（`<queue>.stuck`，人工可救，不静默丢）。
const DRAIN_RESPAWN_ROUNDS: u32 = 3;
const DRAIN_STUCK_ROUNDS: u32 = 6;

/// 重连风暴熔断（2026-12-10 collector_16295b73 根治）：链路故障期每代连接
/// 存活远短于正常（实测 15~60s），断→重连→全量快照→更堵→再断的自增强循环
/// 里，「立即重连」是最强放大器。连续短命连接 ≥3 次就指数退避（10s → 20s →
/// 40s → 80s → 120s 封顶）；曾存活 ≥45s 的连接断开清零计数（正常断线自愈
/// 不受影响——断一次、立即重连、直接恢复）。退避期收到明确新信息（端点
/// 切换/重置）立即放行，不等满；供票只存不发车（见 SUPPLY_BACKOFF_CAP）。
const SHORT_LIVED_CONN: Duration = Duration::from_secs(45);
const BACKOFF_AFTER_SHORT: u32 = 3;
const BACKOFF_BASE: Duration = Duration::from_secs(10);
const BACKOFF_CAP: Duration = Duration::from_secs(120);

/// 熔断退避中收到供票后的剩余退避上限（2026-12-11 用户实锤补漏）：供票来源
/// 无法区分「用户登录」与「前端 status-poll 自动 resupply」——链路故障期后者
/// 每轮都到（HTTP 半通、WS 握手超时的形态下换票照样能成功），原「供票即放行」
/// 会把刚启动的指数退避反复打断，熔断形同虚设（TUN 切换期 5s 断连循环实锤）。
/// 改为存票 + 剩余退避截断到 ≤CAP：自动供票最多把退避缩短到 10s，打不断
/// 熔断阶梯；真用户登录场景也最多多等 10s，票已存好退避一结束立即用上。
const SUPPLY_BACKOFF_CAP: Duration = Duration::from_secs(10);

/// 退避中收到可用供票后的剩余等待时长。
fn backoff_left_on_supply(left: Duration) -> Duration {
    left.min(SUPPLY_BACKOFF_CAP)
}

/// 连续第 n 次短命连接后的退避时长（n < 3 = 不退避）。
fn short_lived_backoff(short_lives: u32) -> Duration {
    if short_lives < BACKOFF_AFTER_SHORT {
        return Duration::ZERO;
    }
    let exp = (short_lives - BACKOFF_AFTER_SHORT).min(4); // 10s,20s,40s,80s,160→cap
    (BACKOFF_BASE * (1 << exp)).min(BACKOFF_CAP)
}

/// drain 单条连续超时是否该请求重建连接（2026-12-10 collector_16295b73 根治）：
/// **只有 DO 帧也静默（半死链路）才重连**。下行拥堵期 DO 帧（init/hello）源源
/// 到达但 mutate-ok 被排到超时之外——此时重连 = 再拉一轮全量快照，把本已拥塞
/// 的中转（3Mbps）压得更死，事故自增强的主体就是这个误判。半死链路由本条与
/// ticker 的 do-silence 共同兜住（判定同一阈值，双轨同源）。
fn drain_should_respawn(rounds: u32, last_do_frame_ms: u64, now_ms: u64) -> bool {
    rounds >= DRAIN_RESPAWN_ROUNDS
        && last_do_frame_ms > 0
        && now_ms.saturating_sub(last_do_frame_ms) > DO_FRAME_SILENCE_MS
}

/// 毒条隔离事件走用户通知面（弹窗）的节流窗口（2026-12-10 collector_16295b73）：
/// 链路级故障期积压写逐条走完 6 轮超时被隔离，每条弹一次 = toast 风暴；窗口内
/// 只有第一条弹，后续 emit 带 muted:true（诊断照留）。窗口长度取「足够覆盖一轮
/// 逐条隔离潮」（实测 9 条/20 分钟）再放行一次提醒——持续故障约每 10 分钟提醒
/// 一次，毒条场景（单条）完全不受影响。
const STUCK_EMIT_WINDOW_MS: u64 = 10 * 60_000;

/// 本次隔离事件是否静音（窗口内非首条）。副作用：非静音时刷新窗口起点。
fn stake_stuck_emit(shared: &Shared) -> bool {
    let now = epoch_ms();
    let last = shared.stuck_emit_ms.load(Ordering::Relaxed);
    if now.saturating_sub(last) < STUCK_EMIT_WINDOW_MS {
        return true; // 窗口内：静音（不刷新起点，窗口从首条起算固定滚动）
    }
    shared.stuck_emit_ms.store(now, Ordering::Relaxed);
    false
}

/// 纯 settings 行写（本次事务的**全部** op 都是同一行 settings 写）→ 行 id。
/// 混排事务（settings + items 等）返回 None——按行去重会连带丢掉别的实体的写。
/// drain 用它做「同 id 只补最新」的判断（settings 行写是整值覆盖，旧值被新值
/// 取代后重放无意义）。
fn sole_settings_row(ops: &[TxOp]) -> Option<String> {
    let mut row: Option<String> = None;
    for o in ops {
        // Upsert 的 id 由服务端按 lookup 解析（前端 settings 写不走它）——不参与
        // 按行去重，保守返回 None。
        let id = match o {
            TxOp::Create { entity, id, .. } | TxOp::Update { entity, id, .. }
                if entity == "settings" => id,
            _ => return None,
        };
        if let Some(prev) = &row {
            if prev != id {
                return None;
            }
        }
        row = Some(id.clone());
    }
    row
}

/// 遥测/日志类 settings 行（大体积、尽力而为）：deviceLog/auditLog/learnLog/
/// digest:/routerDaily:。成员命名空间的 `u:<uid>:` 前缀先剥掉再判。
///
/// 与**用户偏好行**（noticeSeen/noticeReadBefore/词表/开关…）相反：偏好行是
/// 用户动作的直接结果（点「知道了」= 已读水位要跨端生效），大行是后台遥测。
/// 前者绝不能「旧快照作废」或「超时隔离丢队」；后者可以（见 drain）。
fn is_telemetry_settings_id(id: &str) -> bool {
    let id = id
        .strip_prefix("u:")
        .and_then(|r| r.split_once(':').map(|(_, tail)| tail))
        .unwrap_or(id);
    id.starts_with("deviceLog:")
        || id.starts_with("digest:")
        || id.starts_with("routerDaily:")
        || id == "auditLog"
        || id == "learnLog"
}

/// op 是否落在用户偏好 settings 行（非遥测）——drain 的档位/超时/隔离策略
/// 单点判据。
fn is_user_pref_settings_op(o: &TxOp) -> bool {
    match o {
        // Upsert 无 id（lookup 解析在服务端），没法判遥测/偏好——按偏好保守处理
        // （短超时 + 不隔离；代价可接受、方向安全）。
        TxOp::Upsert { entity, data, .. } => {
            entity == "settings"
                && !is_telemetry_settings_id(
                    data.get("key").and_then(|v| v.as_str()).unwrap_or(""),
                )
        }
        TxOp::Create { entity, id, .. } | TxOp::Update { entity, id, .. } => {
            entity == "settings" && !is_telemetry_settings_id(id)
        }
        _ => false,
    }
}

/// drain 排序档位（稳定排序）：0=items 业务写；1=**用户偏好 settings 写**
/// （通知已读水位/词表/开关——用户刚点的动作，必须赶在遥测前面到服务端，
/// 否则会被几十条 deviceLog 巨行挤到分钟级之后甚至超时隔离）；2=其余（遥测
/// 大行，尽力而为）。同档保持 WAL 原始顺序（create→edit 依赖它）。
fn drain_priority(e: &WalEntry) -> u8 {
    if e.ops.iter().any(op_is_items) {
        return 0;
    }
    if e.ops.iter().any(is_user_pref_settings_op) {
        return 1;
    }
    2
}

/// 队列补发（连接 Open 后）：顺序逐条、ack 删行。断线（Disconnected）停止
/// 留队下次续跑；服务端错误按弃单处理（unique-conflict ≈ 幂等成功，其余
/// 删行 + rt-write-failed 让 UI 提示——详见 queue.rs 头注释的双写边界）。
/// 单条超时只停本轮（不关连接，见 DRAIN_TX_TIMEOUT 注释）；并发由
/// `Shared.draining` 互斥。
/// my_gen = drain 启动时 handle 的代数（collector_ef82dffb）：respawn 换代后
/// 旧 handle 可能还躺在半死连接上（close 未送达），本轮 drain 若继续在它上面
/// transact = mutate 写进死缓冲、ack 永不回——每条白等 90s。换代即弃轮，
/// 新代的 OnOpen/30s 拍自会重开 drain。
async fn drain(shared: &Arc<Shared>, handle: &RtHandle, my_gen: u64) {
    if shared.draining.swap(true, Ordering::SeqCst) {
        return; // 已有一轮在跑（OnOpen 与 30s 兜底撞拍）
    }
    // 单一出口收尾（panic 也不留死锁标志）
    struct Guard<'a>(&'a AtomicBool);
    impl Drop for Guard<'_> {
        fn drop(&mut self) {
            self.0.store(false, Ordering::SeqCst);
        }
    }
    let _guard = Guard(&shared.draining);

    let entries = match shared.queue() {
        Some(q) if !q.is_empty() => q.load(),
        _ => return,
    };
    let queue = match shared.queue() {
        Some(q) => q,
        None => return,
    };
    if entries.is_empty() {
        return;
    }
    // 同一 settings 行只保留队内最新一条（2026-11-24 collector_3597d64c 用户可见
    // 实证：补发旧快照会把云端 deviceLog 行反复洗回旧内容——日志工具里设备显示
    // 「几十分钟前上报」、版本号退回旧构建）。settings 写是**整值覆盖**：旧值被
    // 后续写取代后重放既无意义又可能覆盖新值，直接作废（不删云端行为，只是不
    // 重放）。2026-12-11 从「仅 deviceLog」扩展到全部 settings 行——通知已读
    // 水位等偏好写走同一路径：延迟的老快照重放会把别端新点掉的已读「洗回来」。
    let mut latest_row: HashMap<String, usize> = HashMap::new();
    for (i, e) in entries.iter().enumerate() {
        if let Some(id) = sole_settings_row(&e.ops) {
            latest_row.insert(id, i);
        }
    }
    let mut stale_rows = 0usize;
    let live: Vec<_> = entries
        .into_iter()
        .enumerate()
        .filter(|(i, e)| match sole_settings_row(&e.ops) {
            Some(id) if latest_row.get(&id) != Some(i) => {
                queue.remove(&e.mid); // 旧快照：作废
                stale_rows += 1;
                false
            }
            _ => true,
        })
        .map(|(_, e)| e)
        .collect();
    if stale_rows > 0 {
        println!("[rtstore] drain：作废 {stale_rows} 条被取代的 settings 旧快照（只保留最新，防旧值洗新值）");
    }
    let entries = live;
    if entries.is_empty() {
        shared.emit_status();
        return;
    }
    // 业务写前置（2026-12-10 collector_f2dbdd13 实锤）：WAL 是**全实体混排**
    // 的 FIFO，手机后台期先攒下的是遥测（deviceLog ~30KB/条、auditLog
    // ~160KB/条），条目写排在其后——实测 19:20 的路由写与 19:30 的新建条目
    // 直到 19:46 才补发（26 分钟），Mac/router 全程看不到 = 用户视角「没同步、
    // 没处理」。items 先补、遥测后补；组内保持原相对顺序（稳定排序——同一条
    // 目的 create 必须先于 edit，否则 edit 撞服务端 `required column createdAt`
    // 被弃单，2026-12-10 2NwgSup0 实锤丢过一次编辑）。
    let mut entries = entries;
    // 三档前置（2026-12-11 collector_575176ac「移动端点已读、Mac 还在」）：
    // 0=items；1=用户偏好 settings（通知已读水位等用户刚点的动作）；2=遥测。
    // 此前只有 items 前置、其余 FIFO——积压里几十条 deviceLog 巨行会把一条
    // 几百字节的 noticeSeen 挤到分钟级之后，6 轮 ack 超时后被隔离丢队（手机
    // 已读、Mac 永远收不到），正是本次报障链路。
    entries.sort_by_key(drain_priority);
    println!("[rtstore] drain：补发 {} 条积压写（本轮上限 {DRAIN_BATCH}，items→用户偏好→遥测）", entries.len());
    let live_gen = shared.live_gen.load(Ordering::Relaxed);
    let round_start = Instant::now();
    // 本轮超时的 items 行 → 跳过其后续写（保 create→edit 顺序；否则 edit 先
    // 到会因缺 createdAt 被服务端弃单，内容丢失）。本轮结束后自然重排。
    let mut timed_out_items: std::collections::HashSet<String> = std::collections::HashSet::new();
    for e in entries.into_iter().take(DRAIN_BATCH) {
        // 换代弃轮：live 已不是本代 = handle 已被 respawn 遗弃，别在旧连接上等 ack
        let live = shared.live_gen.load(Ordering::Relaxed);
        if live != my_gen {
            println!("[rtstore] drain 弃轮：连接已换代（conn#{my_gen} → conn#{live}），留队给新代续跑");
            return;
        }
        // 轮预算封顶（见 DRAIN_ROUND_BUDGET）：到点让下一拍续跑，别让慢条目
        // 独占 drain 循环（全量重置/换票指令等的是本循环）。
        if round_start.elapsed() > DRAIN_ROUND_BUDGET {
            println!("[rtstore] drain 本轮预算到（{DRAIN_ROUND_BUDGET:?}），剩余留下一拍");
            break;
        }
        let is_items = e.ops.iter().any(op_is_items);
        // 用户偏好 settings 写：小报文（几百字节）+ 用户动作直连——用 items 的
        // 短预算，不许遥测巨行的 90s 预算拖住它（也避免它独占一轮 drain）。
        let is_user_pref = e.ops.iter().any(is_user_pref_settings_op);
        if is_items {
            let blocked = e.ops.iter().any(|o| match o {
                TxOp::Update { entity, id, .. } | TxOp::Create { entity, id, .. } => {
                    entity == "items" && timed_out_items.contains(id)
                }
                TxOp::Delete { entity, id } => entity == "items" && timed_out_items.contains(id),
                _ => false,
            });
            if blocked {
                println!("[rtstore] drain 跳过（同条目前序写本轮超时，保顺序）：mid={}", &e.mid[..8.min(e.mid.len())]);
                continue;
            }
        }
        let mid_head = &e.mid[..8.min(e.mid.len())];
        println!(
            "[rtstore] drain tx：conn#{live_gen} mid={mid_head}（{} ops，entity 首个={}）",
            e.ops.len(),
            e.ops.first().map(|o| match o {
                TxOp::Update { entity, id, .. } | TxOp::Create { entity, id, .. } => format!("{entity}:{id}"),
                TxOp::Delete { entity, id } => format!("{entity}:{id}"),
                _ => "other".to_string(),
            }).unwrap_or_else(|| "-".to_string()),
        );
        let tx_timeout = if is_items || is_user_pref {
            DRAIN_TX_TIMEOUT_ITEMS
        } else {
            DRAIN_TX_TIMEOUT
        };
        match tokio::time::timeout(tx_timeout, handle.transact(e.ops.clone())).await {
            Ok(Ok(())) => {
                // 认准本轮开始时的那条队列（切号会换文件——别删到新账号的文件里）
                queue.remove(&e.mid);
                shared.stuck.lock().unwrap().remove(&e.mid); // 该条已补发：清超时记账
                shared.emit_status();
            }
            Ok(Err(RtError::Disconnected)) | Ok(Err(RtError::Closed)) => {
                println!("[rtstore] drain 中断线：剩余 {} 条留队，重连后续跑", shared.pending());
                return;
            }
            Ok(Err(RtError::Server { code, msg })) => {
                let conflictish = code.contains("conflict") || code.contains("unique") || code.contains("exists");
                queue.remove(&e.mid);
                if conflictish {
                    println!("[rtstore] 补发遇 unique-conflict，视为已完成：{code} {msg}");
                } else {
                    println!("[rtstore] 补发被服务端拒绝（弃单）：{code} {msg}");
                    shared.emit_write_failed(&e.mid, &code, &msg, &e.ops);
                }
                shared.emit_status();
            }
            Err(_elapsed) => {
                // ack 超时（init 风暴挤占 / 半死连接）：**跳过本条继续补后面的**
                // ——积压里可能只有一条正好落在快照下载窗口，别让它堵住整条队列。
                let rounds = {
                    let mut g = shared.stuck.lock().unwrap();
                    let n = g.entry(e.mid.clone()).or_insert(0);
                    *n += 1;
                    *n
                };
                println!(
                    "[rtstore] drain 单条 ack 超时（{tx_timeout:?}，第 {rounds} 轮）：mid={mid_head} 跳过留队，连接保持，{} 条待补",
                    shared.pending()
                );
                if is_items {
                    for o in &e.ops {
                        if let TxOp::Update { entity, id, .. } | TxOp::Create { entity, id, .. } = o {
                            if entity == "items" {
                                timed_out_items.insert(id.clone());
                            }
                        }
                    }
                }
                if rounds == DRAIN_RESPAWN_ROUNDS {
                    // 同一连接上同一条连续多轮拿不到 ack = 出站能写、DO 回帧全丢的
                    // 半死链路（中转/边缘 pong 喂得饱传输级看门狗，只有换连接能救）。
                    // ⚠️ 2026-12-10 collector_16295b73 根治：先验 DO 帧活性——事故
                    // 形态是 DO 帧（init/hello）源源到达、只是 mutate-ok 被 1.5MB
                    // 全量快照挤到 20s 之外（下行拥堵，链路没死）。此时重连 =
                    // 再拉一轮全量快照，越堵越断、越断越拉。只有 DO 帧也静默
                    // （真半死）才换连接；拥堵期只继续排队，等下行排空自然恢复。
                    let last_do = shared.last_do_frame.load(Ordering::Relaxed);
                    if drain_should_respawn(rounds, last_do, epoch_ms()) {
                        println!("[rtstore] drain 连续 {rounds} 轮 ack 超时且 DO 帧静默——请求重建连接");
                        if let Some(sup) = shared.sup.get() {
                            let _ = sup.send(Sup::Respawn("drain-stall"));
                        }
                    } else {
                        println!(
                            "[rtstore] drain 连续 {rounds} 轮 ack 超时（DO 帧仍在到达，下行拥堵非半死）——不重连，继续排队"
                        );
                    }
                }
                // 毒条隔离只对遥测/大行开放：用户偏好 settings 写（已读水位/词表/
                // 开关——用户刚点的动作）**永不隔离**，留在主队列继续重试。它们
                // 是小报文、且按行只保留最新（上方 latest_row 去重），不存在「毒条
                // 反复轮转拖垮整队」的顾虑；反过来「隔离 = 静默丢」会让手机点掉的
                // 已读在其他端永远不生效（2026-12-11 collector_575176ac 实锤：
                // noticeSeen 写 6 轮超时被挪进 .stuck，Mac 一直显示未读）。
                if rounds >= DRAIN_STUCK_ROUNDS && is_user_pref {
                    if rounds == DRAIN_STUCK_ROUNDS {
                        println!(
                            "[rtstore] 用户偏好写连续 {rounds} 轮 ack 超时——保留队列继续重试（不隔离）：mid={mid_head}"
                        );
                    }
                } else if rounds >= DRAIN_STUCK_ROUNDS && queue.quarantine(&e.mid) {
                    println!(
                        "[rtstore] drain 毒条隔离：{rounds} 轮 ack 超时，已挪 <.jsonl.stuck> 留证（mid={}）",
                        e.mid
                    );
                    // 弹窗节流（2026-12-10 collector_16295b73）：链路故障期积压写
                    // 逐条被隔离，逐条弹 = toast 风暴（实测 9 条/20 分钟）。窗口内
                    // 非首条 emit 带 muted:true——诊断照留、前端不弹。
                    let muted = stake_stuck_emit(shared);
                    if let Some(app) = shared.app.get() {
                        // 诊断事件（前端未监听也不影响；跑终端的用户可见 println）
                        let _ = app.emit(
                            "rt-drain-stuck",
                            json!({ "mid": e.mid, "muted": muted, "ops": e.ops.iter().map(op_brief).collect::<Vec<_>>() }),
                        );
                    }
                    shared.stuck.lock().unwrap().remove(&e.mid);
                    shared.emit_status();
                }
                continue; // 跳过本条，继续补后面的写
            }
        }
    }
    println!("[rtstore] drain 本轮完成");
}

#[cfg(test)]
mod tests {
    use super::*;

    // ── diff_snapshot（collector_4fff2640 增量帧）──
    #[test]
    fn diff_same_snapshot_is_unchanged() {
        let a = json!({"items": [
            {"id": "x1", "title": "a", "updated_at": 1},
            {"id": "x2", "title": "b", "updated_at": 2},
        ]});
        assert!(matches!(diff_snapshot(&a, &a), FrameDiff::Unchanged));
    }

    #[test]
    fn diff_row_content_change_yields_patch_with_only_changed_rows() {
        let old = json!({"items": [
            {"id": "x1", "title": "a", "updated_at": 1},
            {"id": "x2", "title": "b", "updated_at": 2},
        ]});
        let next = json!({"items": [
            {"id": "x1", "title": "a", "updated_at": 1},
            {"id": "x2", "title": "b2", "updated_at": 3},
        ]});
        match diff_snapshot(&old, &next) {
            FrameDiff::Patch(p) => {
                let rows = p["put"]["items"].as_array().unwrap();
                assert_eq!(rows.len(), 1);
                assert_eq!(rows[0]["id"], "x2");
                assert_eq!(rows[0]["title"], "b2");
            }
            other => panic!("expected Patch, got {other:?}"),
        }
    }

    #[test]
    fn diff_updated_at_tie_but_content_change_still_patches() {
        // 乐观写在途：updated_at 未翻而内容已变——整行值比较兜底不能漏
        let old = json!({"items": [{"id": "x1", "title": "a", "updated_at": 1}]});
        let next = json!({"items": [{"id": "x1", "title": "a2", "updated_at": 1}]});
        assert!(matches!(
            diff_snapshot(&old, &next),
            FrameDiff::Patch(_)
        ));
    }

    #[test]
    fn diff_length_or_id_order_change_falls_back_full() {
        let base = json!({"items": [
            {"id": "x1", "updated_at": 1},
            {"id": "x2", "updated_at": 2},
        ]});
        // 插入
        let grew = json!({"items": [
            {"id": "x1", "updated_at": 1},
            {"id": "x2", "updated_at": 2},
            {"id": "x3", "updated_at": 3},
        ]});
        assert!(matches!(diff_snapshot(&base, &grew), FrameDiff::Full));
        // 排序换位（长度同、id 序列变）
        let swapped = json!({"items": [
            {"id": "x2", "updated_at": 2},
            {"id": "x1", "updated_at": 1},
        ]});
        assert!(matches!(diff_snapshot(&base, &swapped), FrameDiff::Full));
        // entity 集合变化
        let extra_entity = json!({
            "items": base["items"].clone(),
            "settings": [],
        });
        assert!(matches!(diff_snapshot(&base, &extra_entity), FrameDiff::Full));
    }

    #[test]
    fn diff_non_row_shape_falls_back_full() {
        let old = json!({"items": {"$count": 3}});
        let next = json!({"items": {"$count": 4}});
        assert!(matches!(diff_snapshot(&old, &next), FrameDiff::Full));
    }

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("rtstore-{tag}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn store_with(dir: &std::path::Path) -> Arc<Shared> {
        let st = RtStore::new("app", "url".into());
        let shared = st.0.clone();
        shared.data_dir.set(dir.to_path_buf()).ok();
        let q = WalQueue::new(dir.join("rt-queue.jsonl"));
        *shared.queue.lock().unwrap() = Some(q);
        shared
    }

    /// 毒条隔离弹窗节流窗口（2026-12-10 collector_16295b73 toast 风暴）：窗口内
    /// 非首条静音、窗口从首条起算固定滚动（静音不刷新起点）、窗口过后放行。
    #[test]
    fn short_lived_backoff_ladder() {
        // 前两次短命不退避（正常网络抖动允许快速自愈）
        assert_eq!(short_lived_backoff(0), Duration::ZERO);
        assert_eq!(short_lived_backoff(1), Duration::ZERO);
        assert_eq!(short_lived_backoff(2), Duration::ZERO);
        // 第 3 次起指数退避：10s → 20s → 40s → 80s → 160 超帽到 120s
        assert_eq!(short_lived_backoff(3), Duration::from_secs(10));
        assert_eq!(short_lived_backoff(4), Duration::from_secs(20));
        assert_eq!(short_lived_backoff(5), Duration::from_secs(40));
        assert_eq!(short_lived_backoff(6), Duration::from_secs(80));
        assert_eq!(short_lived_backoff(7), BACKOFF_CAP);
        assert_eq!(short_lived_backoff(20), BACKOFF_CAP);
    }

    /// 供票不打断熔断（2026-12-11 TUN 切换期 5s 断连循环实锤）：退避中收到
    /// 供票只截断剩余等待，永不清零——自动 resupply 最多把退避缩到 CAP。
    #[test]
    fn supply_never_releases_backoff() {
        // 剩余 > CAP：截断到 CAP，不放行
        assert_eq!(backoff_left_on_supply(BACKOFF_CAP * 2), SUPPLY_BACKOFF_CAP);
        assert_eq!(backoff_left_on_supply(BACKOFF_CAP), SUPPLY_BACKOFF_CAP);
        // 剩余 < CAP：保持原值（不为零 = 不会立即重连）
        assert_eq!(backoff_left_on_supply(Duration::from_secs(3)), Duration::from_secs(3));
        assert_eq!(backoff_left_on_supply(Duration::from_millis(500)), Duration::from_millis(500));
    }

    /// drain 重连判定（2026-12-10 collector_16295b73 根治）：只有「轮数达标 +
    /// DO 帧静默」才重连；帧新鲜（下行拥堵）不重连；从未收到帧不判死。
    #[test]
    fn drain_respawn_only_when_do_silent() {
        let now = 10_000_000u64;
        // 轮数不足：一律不重连
        assert!(!drain_should_respawn(2, now - 999_999, now));
        // 达标 + 帧静默（超过 DO_FRAME_SILENCE_MS）：重连（半死链路）
        assert!(drain_should_respawn(3, now - DO_FRAME_SILENCE_MS - 1, now));
        // 达标 + 帧新鲜（链路活、下行拥堵）：不重连（事故自增强的修法核心）
        assert!(!drain_should_respawn(3, now - 5_000, now));
        // 从未收到过 DO 帧（0）：不判死（冷启动窗口不能误杀）
        assert!(!drain_should_respawn(9, 0, now));
    }

    /// 毒条隔离弹窗节流窗口（2026-12-10 collector_16295b73 toast 风暴）：窗口内
    /// 非首条静音、窗口从首条起算固定滚动（静音不刷新起点）、窗口过后放行。
    #[test]
    fn stuck_emit_window_mutes_repeat() {
        let shared = store_with(&temp_dir("stuck-emit"));
        assert!(!stake_stuck_emit(&shared), "首条必须可弹");
        assert!(stake_stuck_emit(&shared), "窗口内第二条必须静音");
        assert!(stake_stuck_emit(&shared), "窗口内第三条仍静音");
        // 把窗口起点拨回 11 分钟前 = 窗口已过
        let back = epoch_ms().saturating_sub(STUCK_EMIT_WINDOW_MS + 60_000);
        shared
            .stuck_emit_ms
            .store(back, std::sync::atomic::Ordering::Relaxed);
        assert!(!stake_stuck_emit(&shared), "窗口过后放行");
        assert!(stake_stuck_emit(&shared), "新窗口内又静音");
    }

    /// 订阅级错误 glue 回归（2026-11-24 collector_f095002a）：crate 的 sid
    /// 级错误回调 → rtstore 的 sub_errors（`rt_sub_error` 的数据源），该 key
    /// 的数据帧到达即清。需要本地 e2e worker（快照护栏收窄到 2048B），
    /// 配方见 crate `tests/sub_error_e2e.rs` 文件头。
    #[tokio::test]
    #[ignore = "需要本地 e2e worker（RT_E2E_URL/RT_E2E_APP/RT_E2E_KEY）"]
    async fn sub_error_glue_records_scoped_error_and_clears_on_data() {
        let get = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("缺 {k}"));
        let handle = rt_spawn(RtConfig {
            url: get("RT_E2E_URL"),
            app: get("RT_E2E_APP"),
            ticket: get("RT_E2E_KEY"),
            on_status: None,
            on_error: None,
        });
        let errors: SubErrors = Arc::new(Mutex::new(HashMap::new()));
        let tiny_sid = subscribe_with(
            &handle,
            None,
            "tiny",
            &json!({"tiny": {}}),
            &errors,
            None,
            None,
        );
        // 等首帧（证明读路径在场）
        let t0 = std::time::Instant::now();
        while handle.cached(tiny_sid).is_none() {
            tokio::time::sleep(Duration::from_millis(50)).await;
            assert!(t0.elapsed() < Duration::from_secs(10), "tiny 订阅无首帧");
        }
        // 造超限数据后订阅 big：错误只落到该 key
        let base = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let ops: Vec<TxOp> = (0..6)
            .map(|i| TxOp::Create {
                entity: "big".into(),
                id: format!("glue{base}-{i}"),
                data: json!({"body": "x".repeat(600)}),
            })
            .collect();
        handle.transact(ops).await.expect("造数据事务应 ack");
        let _big_sid = subscribe_with(
            &handle,
            None,
            "big",
            &json!({"big": {}}),
            &errors,
            None,
            None,
        );
        let t1 = std::time::Instant::now();
        while !errors.lock().unwrap().contains_key("big") {
            tokio::time::sleep(Duration::from_millis(50)).await;
            assert!(t1.elapsed() < Duration::from_secs(10), "超限订阅未落错误面");
        }
        let (code, _) = errors.lock().unwrap().get("big").cloned().unwrap();
        assert_eq!(code, "snapshot-too-large");
        assert!(!errors.lock().unwrap().contains_key("tiny"));
        assert_eq!(handle.status(), RtStatus::Open, "错误帧不得断开连接");
        // 数据帧到达 → 该 key 错误面清空（人工先塞一条，模拟「恢复」路径）
        errors
            .lock()
            .unwrap()
            .insert("tiny".into(), ("stale".into(), "stale".into()));
        handle
            .transact(vec![TxOp::Update {
                entity: "tiny".into(),
                id: format!("glue{base}-t2"),
                data: json!({"name": "after-error"}),
                delete_fields: None,
            }])
            .await
            .expect("超限订阅后写仍应 ack");
        let t2 = std::time::Instant::now();
        while errors.lock().unwrap().contains_key("tiny") {
            tokio::time::sleep(Duration::from_millis(50)).await;
            assert!(t2.elapsed() < Duration::from_secs(10), "tiny 数据帧未清错误面");
        }
        handle.close();
    }

    #[tokio::test]
    async fn mutate_persists_to_wal_before_returning_queued() {
        // WAL-first（collector_4caf31ad）：非 open 路径写必须已落盘才算「本地
        // 提交」——返回 queued 时 WAL 里就该有行（在线直发路径的 push 先行
        // 需活连接，单测覆盖不到，靠注释推演；本测锁住离线路径语义不回退）
        let dir = temp_dir("walfirst");
        let shared = store_with(&dir);
        let r = shared.mutate(vec![], None).await.unwrap();
        assert_eq!(r, json!({"queued": true}));
        assert_eq!(shared.queue().unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reset_archives_wal_per_account_and_keeps_pending() {
        let dir = temp_dir("reset");
        let shared = store_with(&dir);
        shared.queue().unwrap().push("m1", &[]);

        // A → B：A 的积压归档成 rt-queue.A.jsonl，本账号换 B 的文件
        assert!(shared.reset("B", "A", "app"));
        assert!(dir.join("rt-queue.A.jsonl").exists());
        assert!(!dir.join("rt-queue.jsonl").exists());
        assert_eq!(
            shared.queue().unwrap().path(),
            dir.join("rt-queue.B.jsonl")
        );
        assert_eq!(shared.queue().unwrap().len(), 0);

        // 同一次切号的第二个窗（同 scope）= no-op，不清首窗的订阅
        assert!(!shared.reset("B", "A", "app"));

        // B 又有积压 → 切回 A：B 的归档（原地），A 的旧积压按名字取回续投
        shared.queue().unwrap().push("m2", &[]);
        assert!(shared.reset("A", "B", "app"));
        assert_eq!(
            shared.queue().unwrap().path(),
            dir.join("rt-queue.A.jsonl")
        );
        assert_eq!(shared.queue().unwrap().len(), 1);
        assert_eq!(shared.queue().unwrap().load()[0].mid, "m1");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reset_without_prev_keeps_file_untouched() {
        let dir = temp_dir("noprev");
        let shared = store_with(&dir);
        shared.queue().unwrap().push("m1", &[]);
        assert!(shared.reset("B", "", "app"));
        // prev 未知：不猜归属，原文件留在原处（一条不丢）
        assert!(dir.join("rt-queue.jsonl").exists());
        assert_eq!(shared.queue().unwrap().path(), dir.join("rt-queue.B.jsonl"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn append_into_merges_same_account_files() {
        let dir = temp_dir("merge");
        let a = dir.join("a.jsonl");
        let b = dir.join("b.jsonl");
        std::fs::write(&a, "{\"mid\":\"x\",\"ops\":[]}\n").unwrap();
        std::fs::write(&b, "{\"mid\":\"y\",\"ops\":[]}\n").unwrap();
        append_into(&a, &b).unwrap();
        assert!(!a.exists());
        let merged = std::fs::read_to_string(&b).unwrap();
        assert_eq!(merged.lines().count(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // ── 票过期判定（2026-12-09 collector_ba503044：桌面 WS 反复断连重连）──
    // 403/401 的升级请求在 crate 里被吞成 Err，rtstore 只能靠本地 exp 判断
    // 手里的票还值不值得用——这里把判定函数钉死（线上事故票 exp=00:01:55，
    // 01:20:21 起 45 条 401 均因复用过期票）。

    /// 造一个只有 header/payload 有意义、签名随便的 JWT（本地判定不验签）。
    fn fake_jwt(payload_json: &str) -> String {
        let b64 = |s: &[u8]| {
            const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
            let mut out = String::new();
            for chunk in s.chunks(3) {
                let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
                let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
                let take = chunk.len() + 1;
                for i in 0..take {
                    out.push(A[((n >> (18 - 6 * i)) & 63) as usize] as char);
                }
            }
            out
        };
        format!(
            "{}.{}.sig",
            b64(b"{\"alg\":\"HS256\",\"typ\":\"JWT\"}"),
            b64(payload_json.as_bytes())
        )
    }

    #[tokio::test]
    async fn cold_start_and_reset_wait_for_account_ticket() {
        let shared = RtStore::new("app", "url".into()).0;
        let (tx, mut rx) = mpsc::unbounded_channel();
        for uid in ["first", "second"] {
            shared.clear_ext_ticket();
            assert!(shared.current_ticket().is_none());
            let ticket = fake_jwt(&json!({"uid": uid, "exp": epoch_secs() + 600}).to_string());
            let wait = obtain_ticket(&shared, &mut rx);
            tokio::pin!(wait);
            assert!(tokio::time::timeout(Duration::from_millis(5), &mut wait).await.is_err());
            assert!(shared.needs_ticket.load(Ordering::Relaxed));
            tx.send(Sup::Ticket(ticket.clone())).unwrap();
            assert_eq!(wait.await.unwrap(), ticket);
            assert_eq!(shared.current_ticket(), Some(ticket.clone()));
            shared.inner.lock().unwrap().ticket = Some(ticket);
        }
    }

    #[test]
    fn ticket_exp_parsed_from_jwt() {
        let t = fake_jwt("{\"app\":\"unified-collector\",\"typ\":\"ws\",\"exp\":1796745715}");
        assert_eq!(ticket_exp_secs(&t), Some(1796745715));
        assert_eq!(ticket_left_secs_at(&t, 1796700000), Some(1796745715 - 1796700000));
    }

    #[test]
    fn expired_ticket_is_not_usable() {
        let t = fake_jwt("{\"exp\":1796745715}");
        // 线上实况：exp=00:01:55，01:20:21 起 401 —— 过期 1h+ 必须判不可用
        assert!(!ticket_usable_at(&t, 1796745715 + 1));
        assert!(!ticket_usable_at(&t, 1796745715 + 3600));
        // 临期（≤60s）也换：连上 + 首帧已来不及
        assert!(!ticket_usable_at(&t, 1796745715 - 30));
        assert!(ticket_usable_at(&t, 1796745715 - 61));
        assert!(ticket_usable_at(&t, 1796745715 - 3600)); // 签发后任意可用时段
    }

    #[test]
    fn non_jwt_ticket_is_optimistically_usable() {
        // 解析不出（root key / 畸形串）= 未知，放行交给服务端验（别误杀）
        assert!(ticket_usable_at("not-a-jwt", 1796745715));
        assert!(ticket_usable_at("a.b", 1796745715));
        assert_eq!(ticket_exp_secs("a.b.c"), None);
        // payload 不是 JSON / 缺 exp 同样放行
        assert!(ticket_usable_at(&fake_jwt("{}"), 1796745715));
    }

    // ── drain 档位/去重/隔离策略（2026-12-11 collector_575176ac）──
    fn settings_update(id: &str) -> TxOp {
        TxOp::Update {
            entity: "settings".into(),
            id: id.into(),
            data: json!({ "key": id, "value": 1 }),
            delete_fields: None,
        }
    }

    fn entry(ops: Vec<TxOp>) -> WalEntry {
        WalEntry {
            mid: "m-test".into(),
            ops,
        }
    }

    #[test]
    fn telemetry_settings_id_detection() {
        for id in [
            "deviceLog:aky9rp:main",
            "u:uid123:deviceLog:aky9rp:main",
            "auditLog",
            "u:uid123:auditLog",
            "digest:daily:2026-12-10",
            "routerDaily:2026-12-10",
            "learnLog",
        ] {
            assert!(is_telemetry_settings_id(id), "{id} 应判遥测");
        }
        for id in [
            "noticeSeen",
            "noticeReadBefore",
            "categories",
            "u:uid123:noticeSeen",
            "u:uid123:categories",
        ] {
            assert!(!is_telemetry_settings_id(id), "{id} 不应判遥测");
        }
    }

    #[test]
    fn drain_priority_items_then_pref_then_telemetry() {
        let items = entry(vec![TxOp::Update {
            entity: "items".into(),
            id: "collector_x".into(),
            data: json!({"title": "x"}),
            delete_fields: None,
        }]);
        let pref = entry(vec![settings_update("noticeSeen")]);
        let tele = entry(vec![settings_update("deviceLog:aky9rp:main")]);
        assert_eq!(drain_priority(&items), 0);
        assert_eq!(drain_priority(&pref), 1);
        assert_eq!(drain_priority(&tele), 2);
    }

    #[test]
    fn sole_settings_row_only_for_pure_same_row() {
        // 纯单行 settings 写 → Some（可参与「只补最新」去重）
        assert_eq!(
            sole_settings_row(&[settings_update("noticeSeen")]).as_deref(),
            Some("noticeSeen")
        );
        // 混排了 items → None（去重会连带丢掉 items 写）
        assert_eq!(
            sole_settings_row(&[
                settings_update("noticeSeen"),
                TxOp::Update {
                    entity: "items".into(),
                    id: "collector_x".into(),
                    data: json!({}),
                    delete_fields: None,
                },
            ]),
            None
        );
        // 同事务两行 settings → None（不能只留一行）
        assert_eq!(
            sole_settings_row(&[settings_update("a"), settings_update("b")]),
            None
        );
    }
}
