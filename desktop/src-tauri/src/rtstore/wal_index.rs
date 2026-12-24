// 文件锁由 WalQueue 持有。启动时定位每个 mid，确认只改对应 JSON 行首字节。
// 标记后即使重启也不会重放。积压占用过半且达到 1 MiB 才压实一次。
use super::WalEntry;
use std::collections::HashMap;
use std::fs;
use std::io::{Seek, SeekFrom, Write};
use std::path::Path;

#[derive(Default)]
pub(super) struct Index {
    entries: HashMap<String, Vec<(u64, u64)>>,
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
                index
                    .entries
                    .entry(row.mid)
                    .or_default()
                    .push((index.size, size));
            }
            index.size += size;
        }
        Ok(index)
    }
    pub fn push(&mut self, mid: &str, n: usize) {
        self.entries
            .entry(mid.into())
            .or_default()
            .push((self.size, n as u64));
        self.size += n as u64;
    }
    pub fn count(&self) -> usize {
        self.entries.values().map(Vec::len).sum()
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

#[cfg(test)]
mod tests {
    use super::super::WalQueue;
    use super::*;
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
