// Old builds could enqueue a recurring reminder on every render. Only elide
// identical metadata-only updates, never edits, mixed operations or a different
// period. A write to the same item (including a delete) breaks the run.
use super::WalEntry;
use serde_json::{json, Value};
use std::collections::HashMap;
use unified_realtime::{RtHandle, TxOp};

pub(super) fn duplicates(entries: &[WalEntry]) -> Vec<usize> {
    let mut seen = HashMap::new();
    let mut skip = vec![];
    for (n, e) in entries.iter().enumerate() {
        if let [TxOp::Update {
            entity,
            id,
            data,
            delete_fields: None,
        }] = e.ops.as_slice()
        {
            if entity == "items"
                && data.as_object().is_some_and(|d| d.len() == 1)
                && data["metadata"]["recurring"].is_string()
                && data["metadata"]["dueAt"].is_i64()
            {
                if seen.insert(id, data) == Some(data) {
                    skip.push(n);
                }
                continue;
            }
        }
        for op in &e.ops {
            match op {
                TxOp::Update { entity, id, .. }
                | TxOp::Create { entity, id, .. }
                | TxOp::Delete { entity, id }
                    if entity == "items" =>
                {
                    seen.remove(id);
                }
                TxOp::Upsert { entity, .. } if entity == "items" => seen.clear(),
                _ => {}
            }
        }
    }
    skip
}

// Old Android versions queued a second, complete assignment after receiving
// a desktop receipt. Never replay it over a newer assignment, recall or result.
fn receipt(op: &TxOp) -> Option<(&str, &Value)> {
    let TxOp::Update {
        entity,
        id,
        data,
        delete_fields: None,
    } = op
    else {
        return None;
    };
    let d = &data["metadata"]["agentDispatch"];
    (entity == "items"
        && d["proj"] == true
        && d["queued"] == true
        && d["where"] == "mac"
        && d["execution"]["agent"] == "codex"
        && d["key"].as_str().is_some_and(|s| !s.is_empty())
        && d["at"].is_i64()
        && d["alias"].is_string()
        && data
            .as_object()?
            .keys()
            .all(|k| matches!(k.as_str(), "metadata" | "claimed" | "shareToUid")))
    .then_some((id, d))
}

fn needs_receipt(row: &Value, d: &Value) -> bool {
    let m = &row["metadata"];
    let a = &m["agentDispatch"];
    row["claimed"] == true
        && row["resolved"] != true
        && row["archived"] != true
        && row["deletedAt"].is_null()
        && row["shareToUid"] == format!("agent:{}", d["alias"].as_str().unwrap_or_default())
        && a["at"] == d["at"]
        && a["alias"] == d["alias"]
        && a["key"] == ""
        && a["proj"] == true
        && a["sid"].is_null()
        && m["heldBy"].is_null()
        && m["resumeNote"].is_null()
        && m["router"]["key"].is_null()
}

pub(super) async fn check_receipts(handle: &RtHandle, ops: &[TxOp]) -> Option<Vec<TxOp>> {
    let Some(batch) = ops.iter().map(receipt).collect::<Option<Vec<_>>>() else {
        return Some(ops.to_vec());
    };
    let mut out = vec![];
    for chunk in batch.chunks(90) {
        let ids: Vec<_> = chunk.iter().map(|(id, _)| id).collect();
        let (tx, mut rx) = tokio::sync::mpsc::channel(1);
        let sid = handle.subscribe(
            json!({"items":{"$":{"where":{"id":{"$in":ids}},"limit":ids.len()}}}),
            Box::new(move |data| {
                let _ = tx.try_send(data.clone());
            }),
        );
        let result = tokio::time::timeout(std::time::Duration::from_secs(6), rx.recv()).await;
        handle.unsub(sid);
        let data = result.ok()??;
        let rows = data.get("items")?.as_array()?;
        for &(id, d) in chunk {
            let Some(row) = rows.iter().find(|r| r["id"] == id) else {
                continue;
            };
            if !needs_receipt(row, d) {
                continue;
            }
            let mut m = row["metadata"].clone();
            m["agentDispatch"] = d.clone();
            m["router"] = json!({"status":"dispatched","manual":true,"at":d["at"],"project":d["alias"],
                "execution":d["execution"],"key":d["key"],"where":"mac","v":1});
            out.push(TxOp::Update {
                entity: "items".into(),
                id: id.into(),
                data: json!({"metadata":m}),
                delete_fields: None,
            });
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn entry(n: usize, v: Value) -> WalEntry {
        WalEntry {
            mid: n.to_string(),
            ops: vec![TxOp::Update {
                entity: "items".into(),
                id: "x".into(),
                data: v,
                delete_fields: None,
            }],
        }
    }
    #[test]
    fn collapse_only_identical_rollovers() {
        let v = json!({"metadata":{"dueAt":1798902000000_i64,"recurring":"daily","recurringAnchor":"d:2"}});
        let mut q: Vec<_> = (0..1384).map(|n| entry(n, v.clone())).collect();
        q.push(entry(1384, json!({"body":"edit"})));
        q.push(entry(1385, v.clone()));
        q.push(entry(
            1386,
            json!({"metadata":{"dueAt":2,"recurring":"daily"}}),
        ));
        q.push(entry(1387, v.clone()));
        q.push(entry(1388, json!({"body":"edit"})));
        q.push(entry(1389, json!({"body":"edit"})));
        let mut mixed = entry(1390, v.clone());
        mixed.ops.push(TxOp::Delete {
            entity: "items".into(),
            id: "x".into(),
        });
        q.push(mixed);
        q.push(entry(1391, v));
        assert_eq!(duplicates(&q), (1..1384).collect::<Vec<_>>());
    }
    #[test]
    fn never_replay_over_accepted_or_recalled_round() {
        let d = json!({"at":123,"proj":true,"alias":"demo","key":"old","execution":{"agent":"codex"},"where":"mac","queued":true});
        let op = entry(1, json!({"metadata":{"agentDispatch":d}}));
        assert!(receipt(&op.ops[0]).is_some());
        let mut row = json!({"claimed":true,"shareToUid":"agent:demo","metadata":{"agentDispatch":{"at":123,"key":"","proj":true,"alias":"demo"}}});
        assert!(needs_receipt(&row, &d));
        row["metadata"]["agentDispatch"]["key"] = json!("other");
        assert!(!needs_receipt(&row, &d));
        row["metadata"]["agentDispatch"]["key"] = json!("");
        row["shareToUid"] = Value::Null;
        assert!(!needs_receipt(&row, &d));
    }
}
