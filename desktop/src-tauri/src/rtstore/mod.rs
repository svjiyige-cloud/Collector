//! rtstore —— 数据层 Rust 化（2026-10-14，桌面 + Android）：realtime WS /
//! 订阅缓存 / 写离线队列全搬 Rust，webview 变纯展示层（主 bundle 不再打包
//! JS SDK——桌面端永不下载/解析 SDK 代码）。
//!
//! 命令面（前端桥接层 lib/rt-bridge.ts 消费）：
//! - `rt_sub {key, q}` / `rt_unsub {key}` / `rt_get {key}` / `rt_sub_error {key}`：
//!   具名订阅的注册、退订、快照读取与订阅级错误读取（key = 前端生成的查询
//!   JSON 串，同 key 同 q 引用计数共享）
//! - `rt_status` → `{status, pending, needsTicket}`：连接态 + WAL 积压数 +
//!   「等前端供票」标记
//! - `rt_mutate {ops}`：写路径。Open → 直发等 ack；断线 → 落 WAL 返回
//!   `{queued: true}`（本地提交语义，断网保存不被拒）；服务端拒绝 → Err
//! - `rt_set_url {url}`：端点热切换（中转⇄直连，applyRelay）
//! - `rt_full_reset`：手动重连全量重置（顶栏离线徽标点击/桥接层僵死看门狗
//!   触发——关旧连接 + 清退避 + 重新换票，2026-11-15 collector_8f00bf16）
//! - `rt_supply_ticket {ticket}`：当前登录账户提供团队票
//! - `rt_drop_ticket`：登出清票断开（2026-10-27 串账户收口——signOut 不再
//!   让 Rust 持旧票流到 TTL）
//! - `rt_ticket`：当前在用票（图片上传的 X-Realtime-Ticket 复用，免换票）
//! - `rt_wake`：手动重连（顶栏离线徽标点击）
//!
//! 事件面（Rust → 窗口，广播给全部 webview、桥接层按 key 过滤）：
//! - `rt-data {key, data}`：订阅数据帧（init/update/增量合并后的完整快照）
//! - `rt-sub-error {key, code, error}`：该订阅被服务端拒绝（snapshot-too-large
//!   / bad-query 等）——连接保持 open，仅该订阅失败，数据帧到达即恢复
//! - `rt-status {status, pending, needsTicket}`：状态与队列长度变化
//! - `rt-write-failed {mid, code, error}`：drain 时被服务端拒绝的弃单（UI toast）
//! - `rt-ticket-needed`：需要前端补票（Android；冷启动窗口未起时事件会丢，
//!   前端 init 主动查 rt_status.needsTicket 兜底）
//!
//! 状态在 store.rs，WAL 队列在 queue.rs；start() 于 app setup 调用。

pub mod gate;
pub mod queue;
pub mod store;
#[cfg(desktop)]
mod urgent;

use serde_json::{json, Value};
use tauri::State;
use unified_realtime::TxOp;

pub use store::{start, RtStore};

/// 默认数据端点 = 国内中转（与前端 relay.ts 的 relayEnabled() 默认值一致：
/// 中转默认开、可用性优先）；前端桥接层 init 时会按本机镜像 rt_set_url 校正。
const DEFAULT_URL: &str = "https://47.103.138.66/rtdb";

/// Builder.manage 用（此刻无 AppHandle；setup 里 start() 补齐其余部分）。
pub fn managed() -> RtStore {
    RtStore::new("unified-collector", DEFAULT_URL.to_string())
}

/// 具名订阅。同 key 同 q → 引用 +1 并返回当前缓存（重挂载即取即用）；
/// 同 key 换 q（分页扩 limit）→ 换窗重订。返回缓存快照（可 null）。
#[tauri::command]
pub fn rt_sub(key: String, q: Value, state: State<RtStore>) -> Option<Value> {
    state.0.sub(key, q)
}

/// 退订（引用计数归零才真正退；多组件同 key 共享）。
#[tauri::command]
pub fn rt_unsub(key: String, state: State<RtStore>) {
    state.0.unsub(&key);
}

/// 下行闸门：把本窗口的一个订阅 key 钉为「窗口隐藏/最小化期间也照常收帧」
/// （见 gate.rs 模块头——到期提醒等后台职能挂在主窗，主窗收在托盘时也靠收件箱
/// 行集工作）。`key` 传 null = 解除。非 macOS 无闸门，记下即可。
#[tauri::command]
pub fn rt_gate_pin(window: tauri::WebviewWindow, slot: String, key: Option<String>) {
    gate::pin(window.label(), &slot, key.as_deref());
}

/// 当前快照（窗口重挂载）。无订阅/未收到首帧 = null。
#[tauri::command]
pub fn rt_get(key: String, state: State<RtStore>) -> Option<Value> {
    state.0.get(&key)
}

/// 补发全量 reset 帧（2026-12-18 collector_4fff2640）：前端收到 patch 帧但
/// 本地无该 key 基线时调用——用当前缓存重发一帧全量（`reset: true`），
/// 与正常数据帧同走 emit 事件，前端处理路径单一。
#[tauri::command]
pub fn rt_touch(key: String, state: State<RtStore>) {
    state.0.touch(&key);
}

/// 该 key 的订阅级错误（`{code, error}`；未出错/已恢复 = null）。前端
/// useQuery 在订阅挂载晚于错误帧时补读（2026-11-24 collector_f095002a：
/// snapshot 超限的订阅显示「该查询拉取失败」而不是永久空列表）。
#[tauri::command]
pub fn rt_sub_error(key: String, state: State<RtStore>) -> Option<Value> {
    state.0.sub_error(&key)
}

/// 连接态 + WAL 积压 + 等票标记（前端 init 的补票判断走 needsTicket）。
/// ticketLeft（秒，2026-12-09 collector_ba503044）= 当前供票剩余寿命，
/// null = 无供票/解析不出——诊断日志据此标注「票临期/过期」（401 重连风暴
/// 的现场特征）。pendingItems（2026-12-09 collector_f586df4f）= WAL 里
/// items 业务写在途条数——桥接层条目态对齐只按它守门（遥测/偏好写滞留
/// 不应冻结业务面）。
#[tauri::command]
pub fn rt_status(state: State<RtStore>) -> Value {
    let sh = &state.0;
    json!({
        "status": sh.status_str_pub(),
        "pending": sh.pending_pub(),
        "pendingItems": sh.pending_items_pub(),
        "needsTicket": sh.needs_ticket_pub(),
        "ticketLeft": sh.ticket_left_secs_pub(),
        // 当前活跃订阅的 key 清单（2026-12-11 盲测 🔴 根治）：useQuery 的声明
        // effect 依赖 [key]——Rust 侧订阅一旦丢失（重置竞态清空 subs 等），
        // 前端组件不重挂载就永不重声明 → 连接 open 但 sub=0、写落空、积压
        // 不推进，直到重启 App。前端 rt_status 轮询对账此清单，缺失的 key
        // 重新 rt_sub 自愈（幂等共享，refs 不涨——key 已在则跳过）。
        "subKeys": sh.sub_keys_pub(),
    })
}

/// 写路径：见 mod 头注释。ops = 前端 tx 构建器产物（update/upsert/create/
/// delete/link/unlink 的 JSON 形状，TxOp 直接反序列化）。
/// `from` = 写方窗口标识（2026-11-09 collector_99c95f4b 跨窗乐观广播：写批
/// 经 `rt-local-write` 事件发给其余窗口立即 merge，写方自跳过）。
#[tauri::command]
pub async fn rt_mutate(
    ops: Vec<TxOp>,
    from: Option<String>,
    state: State<'_, RtStore>,
) -> Result<Value, String> {
    state.0.mutate(ops, from).await
}

/// 手动重连/网络恢复信号（前端 online/visibility 事件等轻路径）：
/// 非 open 态轻唤醒——handle.wake() 打断 crate 退避立即重试且退避归零，
/// 不走换票 respawn（零冷却：换票留给 auth 拒票与 5min STALE 兜底）。
/// 已连接 no-op；等票中（handle 尚未 spawn）无事可做——供票链自会流转。
/// ⚠️ 连接任务僵死（wake 的 try_send 对死任务静默失败）时本命令是 no-op
/// ——用户手动重连走 `rt_full_reset`（顶栏离线徽标点击，2026-11-15
/// collector_8f00bf16「手动点击也是老样子」实锤后的升级）。
#[tauri::command]
pub fn rt_wake(state: State<RtStore>) {
    if state.0.status_str_pub() == "open" {
        return;
    }
    if let Some(h) = state.0.handle_pub() {
        h.wake();
    }
}

/// 手动重连的全量重置（顶栏离线徽标/僵死看门狗触发）：清供票（逼重新换票）
/// + 杀当前连接任务 + supervise 从头循环（重新取票 → 全新 spawn → 订阅批量
/// 重挂）。与 rt_wake 的差别：wake 只对**活着的**连接任务有意义；僵死时（握手
/// 挂起/任务 panic 后 try_send 静默失败）只有全量重建能救。命令侧先清
/// ext_ticket——supervise 阻塞在等票时收到 FullReset 也会重查流转（重新广播
/// rt-ticket-needed）。
#[tauri::command]
pub fn rt_full_reset(state: State<RtStore>) {
    state.0.clear_ext_ticket();
    if let Some(sup) = state.0.sup_pub() {
        let _ = sup.send(store::Sup::FullReset);
    }
}

/// 端点热切换（applyRelay）：同 URL 幂等 no-op，换 URL respawn（订阅批量
/// 重挂新连接）。
#[tauri::command]
pub fn rt_set_url(url: String, state: State<RtStore>) {
    let changed = {
        let mut g = state.0.inner_pub().lock().unwrap();
        if g.url == url {
            false
        } else {
            g.url = url.clone();
            true
        }
    };
    if changed {
        if let Some(sup) = state.0.sup_pub() {
            let _ = sup.send(store::Sup::SetUrl(url));
        }
    }
}

/// 前端供票（登录时供票或 rt-ticket-needed 后重取）。
#[tauri::command]
pub fn rt_supply_ticket(ticket: String, state: State<RtStore>) {
    if let Some(sup) = state.0.sup_pub() {
        let _ = sup.send(store::Sup::Ticket(ticket));
    }
}

/// 登出清票（2026-10-27 collector_6a38a106）：signOut 清 JS 层凭据与 SDK
/// 票缓存，Rust 侧的 ext_ticket 若不清会持旧票连到 TTL——登出态数据流
/// 持续 + 换号窗口旧身份视角在场（「串账户」观感的一环）。清票断开；
/// 所有端都等下次登录供票。幂等。
#[tauri::command]
pub fn rt_drop_ticket(state: State<RtStore>) {
    state.0.clear_ext_ticket();
    if let Some(sup) = state.0.sup_pub() {
        let _ = sup.send(store::Sup::DropTicket);
    }
}

/// 数据域重置（2026-10-27 collector_fa1ff936 切号串账户收口；2026-10-28 多
/// 租户扩 app 维度）：Rust 侧进程级常驻，webview reload 换不掉连接与订阅
/// 缓存——旧域的票/缓存帧会继续喂给新域（切号后分类与偏好显示上一个账户的
/// 就是这条路；切团队时更狠：App 是进程级常量，不换就整库喂错）。
/// scope = 新数据域 tag `<appId>/<uid>`（多窗同一次切换幂等：只有第一个窗
/// 真正清，后续 no-op——否则会把首窗刚订上的订阅清掉）；prev = 离开的域 tag
/// （离线写队列按它归档，切回该域时续投；未知传空）；app = 新团队 app id
/// （空 = 不动）。清订阅与票后落「等票」，前端用新域的 app-ticket 重新供票
/// （rt-ticket-needed / rt_status.needsTicket）。
#[tauri::command]
pub fn rt_reset(scope: String, prev: String, app: String, state: State<RtStore>) {
    state.0.reset(&scope, &prev, &app);
}

/// 上传仅复用当前账户的票，未就绪交给上传队列重试。
#[tauri::command]
pub async fn rt_ticket(state: State<'_, RtStore>) -> Result<String, String> {
    state.0.current_ticket().ok_or_else(|| "当前账户连接尚未就绪".to_string())
}
