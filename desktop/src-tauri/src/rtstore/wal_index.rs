// 文件锁由 WalQueue 持有。启动时定位每个 mid，确认只改对应 JSON 行首字节。
// 标记后即使重启也不会重放。积压占用过半且达到 1 MiB 才压实一次。
use super::{op_is_items, WalEntry};
use std::collections::HashMap;
use std::fs;
use std::io::{Seek, SeekFrom, Write};
use std::path::Path;
use unified_realtime::TxOp;

#[derive(Default)]
pub(super) struct Index {
    entries: HashMap<String, Vec<(u64, u64)>>,
    items: HashMap<String, Vec<String>>,
    per_item: HashMap<String, usize>,
    total: usize,
    item_count: usize,
    size: u64,
    freed: u64,
}

impl Index {
    pub fn rebuild(path: &Path) -> std::io::Result<Self> {
        let text = fs::read_to_string(path)?;
        let mut index = Self::default();
        for line in text.split_inclusive('\n') {
            let size = line.len() as u64;
            if line.starts_with('!') {
                index.freed += size;
            } else if let Ok(row) = serde_json::from_str::<WalEntry>(line) {
                index.push(&row, line.len());
                continue;
            }
            index.size += size;
        }
        Ok(index)
    }
    pub fn push(&mut self, row: &WalEntry, n: usize) {
        self.entries
            .entry(row.mid.clone())
            .or_default()
            .push((self.size, n as u64));
        self.size += n as u64;
        self.total += 1;
        if row.ops.iter().any(op_is_items) {
            self.item_count += 1;
            let ids = self.items.entry(row.mid.clone()).or_default();
            for id in row.ops.iter().filter_map(item_id) {
                if !ids.contains(id) {
                    *self.per_item.entry(id.clone()).or_default() += 1;
                    ids.push(id.clone());
                }
            }
        }
    }
    pub fn stats(&self) -> (usize, usize) {
        (self.total, self.item_count)
    }
    pub fn has_other_write(&self, mid: &str, ops: &[TxOp]) -> bool {
        ops.iter().filter_map(item_id).any(|id| {
            let own = self.items.get(mid).is_some_and(|ids| ids.contains(id));
            self.per_item.get(id).copied().unwrap_or_default() > usize::from(own)
        })
    }
    pub fn ack(&mut self, path: &Path, mid: &str) -> std::io::Result<()> {
        if fs::metadata(path)?.len() != self.size {
            *self = Self::rebuild(path)?;
        }
        let Some(positions) = self.entries.get(mid) else {
            return Ok(());
        };
        if self.entries.len() == 1 {
            fs::remove_file(path)?;
            *self = Self::default();
            return Ok(());
        }
        let mut f = fs::OpenOptions::new().write(true).open(path)?;
        for &(pos, n) in positions {
            f.seek(SeekFrom::Start(pos))?;
            f.write_all(b"!")?;
            self.freed += n;
        }
        drop(f);
        self.total -= positions.len();
        if let Some(ids) = self.items.remove(mid) {
            self.item_count -= positions.len();
            for id in ids {
                if let Some(n) = self.per_item.get_mut(&id) {
                    *n -= 1;
                    if *n == 0 {
                        self.per_item.remove(&id);
                    }
                }
            }
        }
        self.entries.remove(mid);
        if self.freed >= 1024 * 1024 && self.freed >= self.size / 2 {
            let text = fs::read_to_string(path)?;
            let tmp = path.with_extension("jsonl.tmp");
            let kept: String = text
                .split_inclusive('\n')
                .filter(|s| !s.starts_with('!'))
                .collect();
            fs::write(&tmp, kept)?;
            fs::rename(tmp, path)?;
            *self = Self::rebuild(path)?;
        }
        Ok(())
    }
}

fn item_id(op: &TxOp) -> Option<&String> {
    match op {
        TxOp::Update { entity, id, .. }
        | TxOp::Create { entity, id, .. }
        | TxOp::Delete { entity, id }
            if entity == "items" =>
        {
            Some(id)
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::super::WalQueue;
    use super::*;
    #[test]
    fn row_order_and_status_survive_duplicate_ops_ack_and_restart() {
        let path = std::env::temp_dir().join(format!("{}.jsonl", uuid::Uuid::new_v4()));
        let q = WalQueue::new(path.clone());
        let op = |id: &str| TxOp::Delete {
            entity: "items".into(),
            id: id.into(),
        };
        assert!(q.push("a", &[op("x"), op("x")]));
        assert_eq!(q.stats(), (1, 1));
        assert!(!q.has_other_write("a", &[op("x")]));
        assert!(q.push("b", &[op("y")]));
        assert!(q.push("c", &[op("x")]));
        assert!(q.push("d", &[]));
        assert_eq!(q.stats(), (4, 3));
        assert!(q.has_other_write("c", &[op("x")]));
        assert!(!q.has_other_write("b", &[op("y")]));
        let q = WalQueue::new(path);
        assert_eq!(q.stats(), (4, 3));
        q.remove("a");
        assert_eq!(q.stats(), (3, 2));
        assert!(!q.has_other_write("c", &[op("x")]));
        for mid in ["b", "c", "d"] {
            q.remove(mid);
        }
        assert_eq!(q.stats(), (0, 0));
    }
    #[test]
    fn ack_one_survives_reopen_without_rewriting_the_tail() {
        let path = std::env::temp_dir().join(format!("{}.jsonl", uuid::Uuid::new_v4()));
        let q = WalQueue::new(path.clone());
        for n in 0..1000 {
            assert!(q.push(&n.to_string(), &[]));
        }
        let before = fs::read(&path).unwrap();
        q.remove("89");
        let after = fs::read(&path).unwrap();
        assert_eq!(before.len(), after.len());
        assert_eq!(before.iter().zip(&after).filter(|(a, b)| a != b).count(), 1);
        let q = WalQueue::new(path.clone());
        assert_eq!(q.len(), 999);
        assert!(!q.load().iter().any(|e| e.mid == "89"));
        assert!(q.push("new", &[]));
        q.remove("new");
        assert_eq!(q.len(), 999);
        let _ = fs::remove_file(path);
    }
}
