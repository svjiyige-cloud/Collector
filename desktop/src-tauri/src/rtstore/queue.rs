//! 离线写队列（WAL，2026-10-14 数据层 Rust 化）：rt_mutate 断线落盘、
//! 连接恢复顺序补发（drain 在 mod.rs）。
//!
//! 形态 = app_data_dir 下 `rt-queue.jsonl`，每行一个 JSON 条目 {mid, ops}：
//! - push：追加一行（含建目录；内容+换行拼单一缓冲一次写出，进程内锁
//!   串行化——见下方撕裂纪律）
//! - remove：ack/判死一条删一行——读全量 → 过滤 → tmp+rename 原子重写
//!   （队列常态为空、异常态也就几十行，全量重写成本可忽略）
//! - load：全量读（坏行跳过不计——半行损坏不阻塞后续条目补发）
//!
//! ⚠️ 撕裂纪律（2026-11-15 collector_8f00bf16 实锤，33/33 行全坏）：旧 push
//! 用 writeln! = 「内容 + 换行」**两次 write**，主窗/quick 并发 push 在两次
//! write 之间交错、或更新重启掐在两写之间（尾行无换行截断，后续 append 全部
//! 粘连成坏行）——队列看似 pending=0 实则写全部滞留死区，永不补发也无人知晓。
//! 三道防线：① push 内容+换行一次 write_all；② 进程内 Arc<Mutex> 串行
//! push/remove（remove 的 rename 重写与并发 push 的 append 打架会写丢进旧
//! inode，同样必须串行）；③ new() 时坏行隔离自愈（heal_if_needed）。
//!
//! ⚠️ mid 重试的双写边界（与 crate 的纪律对齐）：unified-realtime 的
//! transact 断线即 Err(Disconnected) 且**永不自动重试**（防双写，重试策略
//! 归调用方）——本队列就是那个「调用方策略」：断线写入落盘、回 Open 后按序
//! 补发。重发一条「服务端其实已收到 ack 丢失」的写不是严格幂等：collector
//! 前端的 op 全是 update（update = 字段级 SET 且 upsert），重放结果一致；
//! create 重放遇 unique-conflict 视为已完成删行（「重试 create 已存在」≈
//! 幂等成功这个近似写在这里，别假装它是精确一次）。

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use unified_realtime::TxOp;
#[path = "wal_index.rs"]
mod wal_index;

pub(super) fn op_is_items(o: &TxOp) -> bool {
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

/// 一条待补发写（jsonl 一行）。mid 只作删除寻址，不参与协议。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct WalEntry {
    pub mid: String,
    pub ops: Vec<TxOp>,
}

#[derive(Clone)]
pub struct WalQueue {
    path: PathBuf,
    /// 进程内写串行（撕裂纪律②）：push/remove 全走这把锁——Clone 出去的
    /// 多个句柄（主窗/quick 共享进程）也互斥，行级完整性由它保证。
    lock: Arc<Mutex<Option<wal_index::Index>>>,
}

impl WalQueue {
    /// path = `<app_data_dir>/rt-queue.jsonl`（目录在首写时创建）。构造时
    /// 顺带跑一次坏行隔离自愈（heal_if_needed——启动/切号换队列都过这里）。
    pub fn new(path: PathBuf) -> Self {
        let q = WalQueue {
            path,
            lock: Arc::new(Mutex::new(None)),
        };
        q.heal_if_needed();
        q.readmit_items_from_stuck();
        q
    }

    /// 队列文件路径（账号切换时归档/改名用，见 store.rs 的 switch_queue）。
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// 毒条回捞（2026-12-10 collector_f2dbdd13）：`.stuck` 是「连续多轮 ack
    /// 超时」的留证侧车，不是服务端拒绝——items 业务写被隔离后此前**永不
    /// 重试**（只留 println + 一次 rt-drain-stuck 事件，WebView 挂起时连事件
    /// 都看不见），用户视角就是「记了但永远没同步」。建队时（启动/切域）把
    /// items 写捞回主队列重试：update/upsert 幂等，重发无害；遥测行留证不动。
    /// 若回捞后又超时，会再次进 `.stuck`，下次建队再试——每次启动一次机会，
    /// 不会在同一进程里空转。
    fn readmit_items_from_stuck(&self) {
        let stuck = self.path.with_extension("jsonl.stuck");
        let Ok(text) = std::fs::read_to_string(&stuck) else {
            return;
        };
        let Ok(_g) = self.lock.lock() else { return };
        let is_items = |l: &str| {
            serde_json::from_str::<WalEntry>(l)
                .map(|e| {
                    e.ops.iter().any(|o| match o {
                        TxOp::Update { entity, .. } | TxOp::Create { entity, .. } => entity == "items",
                        TxOp::Delete { entity, .. } => entity == "items",
                        _ => false,
                    })
                })
                .unwrap_or(false)
        };
        let mut items: Vec<&str> = Vec::new();
        let mut keep: Vec<&str> = Vec::new();
        for l in text.lines() {
            if l.trim().is_empty() {
                continue;
            }
            if is_items(l) {
                items.push(l);
            } else {
                keep.push(l);
            }
        }
        if items.is_empty() {
            return;
        }
        use std::io::Write;
        let written = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)
            .and_then(|mut f| f.write_all(format!("{}\n", items.join("\n")).as_bytes()));
        if written.is_err() {
            return; // 主队列写不进：侧车原样保留，下次再试
        }
        if keep.is_empty() {
            let _ = std::fs::remove_file(&stuck);
        } else {
            let tmp = stuck.with_extension("stuck.tmp");
            if std::fs::write(&tmp, format!("{}\n", keep.join("\n"))).is_ok() {
                let _ = std::fs::rename(&tmp, &stuck);
            }
        }
        println!(
            "[rtstore] WAL 毒条回捞：{} 条 items 写从 .stuck 捞回主队列重试（遥测留证 {} 条）",
            items.len(),
            keep.len()
        );
    }

    /// 队列是否为空（不存在的文件算空）。
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    fn ensure_dir(&self) {
        if let Some(dir) = self.path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
    }

    /// 追加一条（本地提交语义的落盘动作——此后断电也不丢）。内容+换行拼
    /// 单一缓冲一次 write_all、持锁串行（撕裂纪律①②——见文件头）。
    ///
    /// 返回是否**确认落盘**（2026-12-10 collector_f2dbdd13：旧实现把打开
    /// 失败/写失败全静默吞掉，调用侧仍回「queued: true」——断网期一条写
    /// 既没发出去也没落盘，前端却告诉用户已保存，条目只剩本地快照可见）。
    /// 磁盘异常罕见，但「谎报已保存」比罕见更糟：调用方据此把写当成功，
    /// 用户永远不会知道。
    pub fn push(&self, mid: &str, ops: &[TxOp]) -> bool {
        self.ensure_dir();
        let entry = WalEntry {
            mid: mid.to_string(),
            ops: ops.to_vec(),
        };
        match serde_json::to_string(&entry) {
            Ok(line) => {
                let Ok(mut index) = self.lock.lock() else {
                    println!("[rtstore] WAL push 失败：队列锁中毒（mid={mid}）");
                    return false;
                };
                use std::io::Write;
                match std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(&self.path)
                {
                    Ok(mut f) => match f.write_all(format!("{line}\n").as_bytes()) {
                        Ok(()) => {
                            if let Some(idx) = index.as_mut() { idx.push(&entry, line.len()+1); }
                            true
                        },
                        Err(e) => {
                            *index = None;
                            println!("[rtstore] WAL push 写失败（{}）：{e}", self.path.display());
                            false
                        }
                    },
                    Err(e) => {
                        println!("[rtstore] WAL push 打开失败（{}）：{e}", self.path.display());
                        false
                    }
                }
            }
            Err(e) => {
                // TxOp 均为可序列化形状，到这步即编码器故障——放弃比写坏行好
                println!("[rtstore] WAL push 序列化失败：{e}");
                false
            }
        }
    }

    /// 全量读（坏行跳过：半行/损坏不阻塞其余条目）。
    pub fn load(&self) -> Vec<WalEntry> {
        let Ok(_g) = self.lock.lock() else { return vec![] };
        let Ok(text) = std::fs::read_to_string(&self.path) else {
            return Vec::new();
        };
        text.lines()
            .filter(|l| !l.starts_with('!'))
            .filter_map(|l| serde_json::from_str(l).ok())
            .collect()
    }

    /// 仅标记已确认行，重启时跳过，保留尚未确认行的原始顺序和字节。
    pub fn remove(&self, mid: &str) {
        let Ok(mut index) = self.lock.lock() else { return };
        if index.is_none() { *index = wal_index::Index::rebuild(&self.path).ok(); }
        if let Some(idx) = index.as_mut() {
            if idx.ack(&self.path, mid).is_err() { *index = None; }
        }
    }

    /// 毒条隔离（2026-11-24 collector_3597d64c）：某条写连续多轮 ack 超时
    /// （半开连接/服务端不回 ack）时，从主队列移出、整行追加进
    /// `<path>.stuck` 侧车留证——**不静默丢**（人工可捞回重放），保队列其余
    /// 推进。返回是否真的隔离了一条；不存在该 mid 时 false（并发已删）。
    pub fn quarantine(&self, mid: &str) -> bool {
        let Ok(mut index) = self.lock.lock() else { return false };
        *index = None;
        let Ok(text) = std::fs::read_to_string(&self.path) else {
            return false;
        };
        let mut removed: Option<String> = None;
        let mut keep = String::with_capacity(text.len());
        for l in text.lines() {
            if removed.is_none() {
                if let Ok(e) = serde_json::from_str::<WalEntry>(l) {
                    if e.mid == mid {
                        removed = Some(l.to_string());
                        continue;
                    }
                }
            }
            keep.push_str(l);
            keep.push('\n');
        }
        let Some(line) = removed else { return false };
        let stuck = self.path.with_extension("jsonl.stuck");
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&stuck)
        {
            use std::io::Write;
            let _ = writeln!(f, "{line}");
        }
        let tmp = self.path.with_extension("jsonl.tmp");
        if std::fs::write(&tmp, keep).is_ok() {
            let _ = std::fs::rename(&tmp, &self.path);
            true
        } else {
            false
        }
    }

    /// 当前条数（rt-status 的 pending 数）。空文件/不存在 = 0。
    pub fn len(&self) -> usize {
        self.stats().0
    }

    pub(super) fn stats(&self) -> (usize, usize) {
        let Ok(mut index) = self.lock.lock() else { return (0, 0) };
        if index.is_none() { *index = wal_index::Index::rebuild(&self.path).ok(); }
        index.as_ref().map_or((0, 0), wal_index::Index::stats)
    }

    pub(super) fn has_other_write(&self, mid: &str, ops: &[TxOp]) -> bool {
        if !ops.iter().any(op_is_items) { return false; }
        let Ok(mut index) = self.lock.lock() else { return true };
        if index.is_none() { *index = wal_index::Index::rebuild(&self.path).ok(); }
        index.as_ref().is_some_and(|idx| idx.has_other_write(mid, ops))
    }

    /// 坏行隔离自愈（撕裂纪律③，2026-11-15 collector_8f00bf16 实锤：WAL
    /// 33/33 行全坏——pending 恒 0、积压写静默滞留死区，load 容错让它们
    /// 「不存在化」，永远不补发也永不可见）。好行保留、坏行挪
    /// `<name>.jsonl.corrupt` 侧车文件留证（粘连行含两条写的拼接，人工
    /// 可救），主文件原子重写（tmp+rename）。空文件/全部好行零写入返回。
    fn heal_if_needed(&self) {
        let Ok(_g) = self.lock.lock() else { return };
        let Ok(text) = std::fs::read_to_string(&self.path) else {
            return; // 不存在 = 全新队列
        };
        if text.is_empty() {
            return;
        }
        let mut good: Vec<&str> = Vec::new();
        let mut bad: Vec<&str> = Vec::new();
        for l in text.lines() {
            if l.starts_with('!') { continue; }
            if l.trim().is_empty() {
                bad.push(l); // 空行也清走（撕裂残迹）
                continue;
            }
            if serde_json::from_str::<WalEntry>(l).is_ok() {
                good.push(l);
            } else {
                bad.push(l);
            }
        }
        if bad.is_empty() {
            return;
        }
        let corrupt = corrupt_sidecar(&self.path);
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&corrupt)
        {
            use std::io::Write;
            for l in &bad {
                let _ = writeln!(f, "{l}");
            }
        }
        if good.is_empty() {
            let _ = std::fs::remove_file(&self.path);
        } else {
            let tmp = self.path.with_extension("jsonl.tmp");
            if std::fs::write(&tmp, format!("{}\n", good.join("\n"))).is_ok() {
                let _ = std::fs::rename(&tmp, &self.path);
            }
        }
        println!(
            "[rtstore] WAL 坏行隔离：{} 好行保留、{} 坏行移至 {}（{}）",
            good.len(),
            bad.len(),
            corrupt.display(),
            self.path.display()
        );
    }
}

/// 坏行侧车文件路径：`rt-queue.<scope>.jsonl` → `rt-queue.<scope>.jsonl.corrupt`。
fn corrupt_sidecar(path: &Path) -> PathBuf {
    let mut s = path.as_os_str().to_os_string();
    s.push(".corrupt");
    PathBuf::from(s)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn op() -> TxOp {
        TxOp::Update {
            entity: "items".into(),
            id: "i1".into(),
            data: json!({"title": "t"}),
            delete_fields: None,
        }
    }

    #[test]
    fn push_load_remove_roundtrip() {
        let dir = std::env::temp_dir().join(format!("rt-queue-test-{}", uuid::Uuid::new_v4()));
        let q = WalQueue::new(dir.join("rt-queue.jsonl"));
        q.push("m1", &[op()]);
        q.push("m2", &[op(), op()]);
        assert_eq!(q.len(), 2);
        q.remove("m1");
        assert_eq!(q.len(), 1);
        assert_eq!(q.load()[0].mid, "m2");
        q.remove("m2");
        assert_eq!(q.len(), 0);
        assert!(!q.path.exists()); // 清空删文件
        q.remove("m2"); // 再删幂等
        assert_eq!(q.len(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 毒条隔离（2026-11-24 collector_3597d64c）：连续 ack 超时的那条写从
    /// 主队列移出、整行落到 `.stuck` 侧车留证，其余条目原位保留可继续补发。
    #[test]
    fn quarantine_moves_line_to_stuck_sidecar() {
        let dir = std::env::temp_dir().join(format!("rt-queue-test-{}", uuid::Uuid::new_v4()));
        let q = WalQueue::new(dir.join("rt-queue.jsonl"));
        q.push("m1", &[op()]);
        q.push("m2", &[op()]);
        q.push("m3", &[op()]);
        assert!(q.quarantine("m2"));
        let left: Vec<String> = q.load().into_iter().map(|e| e.mid).collect();
        assert_eq!(left, vec!["m1".to_string(), "m3".to_string()]);
        let stuck = std::fs::read_to_string(dir.join("rt-queue.jsonl.stuck")).unwrap();
        assert!(stuck.contains("\"m2\""));
        assert!(!q.quarantine("nope")); // 不存在：false，队列不动
        assert_eq!(q.len(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 毒条回捞（2026-12-10 collector_f2dbdd13）：items 业务写被隔离进
    /// `.stuck` 后此前永不重试（用户视角「记了但永远没同步」）；建队时捞回
    /// 主队列重试，遥测行保持留证不动。
    #[test]
    fn readmit_items_from_stuck_keeps_telemetry() {
        let dir = std::env::temp_dir().join(format!("rt-queue-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("rt-queue.jsonl");
        let log_op = TxOp::Update {
            entity: "settings".into(),
            id: "deviceLog:d1:main".into(),
            data: json!({"key": "deviceLog:d1:main", "value": {}}),
            delete_fields: None,
        };
        let rows = [
            WalEntry { mid: "m-items".into(), ops: vec![op()] },
            WalEntry { mid: "m-log".into(), ops: vec![log_op] },
        ];
        let stuck = path.with_extension("jsonl.stuck");
        std::fs::write(
            &stuck,
            rows.iter().map(|e| serde_json::to_string(e).unwrap()).collect::<Vec<_>>().join("\n") + "\n",
        )
        .unwrap();
        // 新建队列 = 启动/切域路径 → 自动回捞
        let q = WalQueue::new(path.clone());
        let mids: Vec<String> = q.load().into_iter().map(|e| e.mid).collect();
        assert_eq!(mids, vec!["m-items".to_string()]);
        let side = std::fs::read_to_string(&stuck).unwrap();
        assert!(side.contains("m-log"));
        assert!(!side.contains("m-items"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn bad_lines_skipped() {        let dir = std::env::temp_dir().join(format!("rt-queue-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("rt-queue.jsonl"), "not json\n").unwrap();
        let q = WalQueue::new(dir.join("rt-queue.jsonl"));
        assert_eq!(q.len(), 0); // 坏行跳过不 panic
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 撕裂自愈（2026-11-15 collector_8f00bf16 实锤形态）：粘连坏行 + 无换行
    /// 截断尾行 + 好行混排 → new() 触发隔离——好行保留主文件、坏行挪 corrupt
    /// 侧车留证、pending 恢复真实。
    #[test]
    fn heal_isolates_bad_lines_keeps_good_ones() {
        let dir = std::env::temp_dir().join(format!("rt-queue-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("rt-queue.jsonl");
        let good1 = serde_json::to_string(&WalEntry { mid: "m1".into(), ops: vec![op()] }).unwrap();
        let good2 = serde_json::to_string(&WalEntry { mid: "m2".into(), ops: vec![op()] }).unwrap();
        // 真实撕裂形态：首行残片 `]}`、粘连行（前条尾+后条头）、截断尾行（无换行）
        std::fs::write(
            &path,
            format!("]}}\n{good1}\n259}},{{\"detail\":\"撕裂粘连\"\n{good2}\n{{\"mid\":\"trunc"),
        )
        .unwrap();

        let q = WalQueue::new(path.clone());
        assert_eq!(q.len(), 2); // 好行恢复可见
        assert_eq!(q.load().iter().map(|e| e.mid.clone()).collect::<Vec<_>>(), vec!["m1", "m2"]);
        // 坏行留证侧车（3 条：残片 + 粘连 + 截断尾行）
        let corrupt = corrupt_sidecar(&path);
        assert!(corrupt.exists());
        assert_eq!(
            std::fs::read_to_string(&corrupt).unwrap().lines().filter(|l| !l.trim().is_empty()).count(),
            3
        );
        // 主文件重写后每行完整可解析（后续 push 不再粘连）
        q.push("m3", &[op()]);
        assert_eq!(q.len(), 3);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 全坏文件（用户设备实况：33/33 坏）→ 主文件删除、全部进侧车，队列归零
    /// 可用（不再拖着永远补发不出去的死区）。
    #[test]
    fn heal_all_bad_moves_everything_to_sidecar() {
        let dir = std::env::temp_dir().join(format!("rt-queue-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("rt-queue.jsonl");
        std::fs::write(&path, "]}\n259},{\"x\":1\n").unwrap();
        let q = WalQueue::new(path.clone());
        assert_eq!(q.len(), 0);
        assert!(!path.exists()); // 清空删文件（与 remove 的空语义一致）
        assert!(corrupt_sidecar(&path).exists());
        q.push("m1", &[op()]); // 重建后照常可用
        assert_eq!(q.len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 并发 push 行完整性（撕裂纪律①②的回归锁）：多线程同时 push，每行都
    /// 必须完整可解析——旧 writeln! 两段写 + 无锁在交错下产粘连行。
    #[test]
    fn concurrent_push_keeps_lines_intact() {
        let dir = std::env::temp_dir().join(format!("rt-queue-test-{}", uuid::Uuid::new_v4()));
        let path = dir.join("rt-queue.jsonl");
        let q = WalQueue::new(path.clone());
        let threads: Vec<_> = (0..4)
            .map(|t| {
                let q = q.clone();
                std::thread::spawn(move || {
                    for i in 0..25 {
                        q.push(&format!("t{t}-m{i}"), &[op()]);
                    }
                })
            })
            .collect();
        for t in threads {
            t.join().unwrap();
        }
        assert_eq!(q.len(), 100); // 一行不坏、一条不少
        let _ = std::fs::remove_dir_all(&dir);
    }
}
