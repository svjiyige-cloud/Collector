// A large initial snapshot can occupy the main socket past the phone's
// 2.5 s grace period. Keep a small, read-only stream on the same account
// ticket. Only send incident versions to the main window, never item text.
use serde_json::{json, Value};
use std::collections::BTreeMap;
use tauri::{AppHandle, Emitter};
use unified_realtime::{spawn, RtConfig, RtHandle};

pub struct UrgentFeed {
    handle: RtHandle,
    ticket: String,
}

impl Drop for UrgentFeed {
    fn drop(&mut self) {
        self.handle.close();
    }
}

impl UrgentFeed {
    pub fn start(
        app: Option<&AppHandle>,
        scope: Option<String>,
        url: &str,
        team: &str,
        ticket: &str,
    ) -> Option<Self> {
        let app = app?.clone();
        let scope = scope?;
        let uid = scope.strip_prefix(&format!("{team}/"))?.to_owned();
        if uid.is_empty() {
            return None;
        }
        let handle = spawn(RtConfig {
            url: url.to_owned(),
            app: team.to_owned(),
            ticket: ticket.to_owned(),
            on_status: None,
            on_error: Some(Box::new(|code, _| {
                eprintln!("[urgent] subscription: {code}")
            })),
        });
        let query = urgent_query(&uid);
        let last = std::sync::Mutex::new(BTreeMap::new());
        handle.subscribe(
            query,
            Box::new(move |data| {
                let next = incidents(data, &uid, super::store::epoch_ms());
                let mut prev = last.lock().unwrap();
                for (id, (version, blocked)) in &next {
                    if prev.get(id) != next.get(id) {
                        let _ = app.emit_to(
                            "main",
                            "rt-urgent",
                            json!({
                                "scope":scope,"id":id,"version":version,"blocked":blocked
                            }),
                        );
                    }
                }
                *prev = next;
            }),
        );
        Some(Self {
            handle,
            ticket: ticket.to_owned(),
        })
    }

    pub fn needs_new_ticket(&self, latest: &str) -> bool {
        self.ticket != latest
            && !super::store::ticket_usable_at(&self.ticket, super::store::epoch_secs() + 300)
    }
}

// Order by modification, not creation. Escalations edit old rows.
fn urgent_query(uid: &str) -> Value {
    json!({"items":{"$":{
        "where":{"ownerUid":uid,"shareToUid":null},
        "order":{"field":"updated_at","dir":"desc"},"limit":6,
        "fields":["id","ownerUid","shareToUid","resolved","archived","metadata"]
    }}})
}

// The full queue remains authoritative. Limit this shortcut to recent
// handoffs, including those written during app startup or a reconnect.
fn incidents(data: &Value, uid: &str, now: u64) -> BTreeMap<String, (u64, bool)> {
    let mut newest = BTreeMap::new();
    for row in data["items"].as_array().into_iter().flatten() {
        let md = &row["metadata"];
        let notice = &md["notice"];
        if row["ownerUid"] != uid
            || !row["shareToUid"].is_null()
            || !row["projectId"].is_null()
            || notice == false
            || !(notice == true || notice.is_object() || md["routerAlert"] == true)
        {
            continue;
        }
        let event = &md["incident"];
        let (Some(id), Some(version), Some(updated)) = (
            event["id"].as_str(),
            event["version"].as_u64(),
            event["updated"].as_u64(),
        ) else {
            continue;
        };
        if id.is_empty() || version == 0 || now.abs_diff(updated) > 120_000 {
            continue;
        }
        let blocked =
            event["state"] == "blocked" && row["resolved"] != true && row["archived"] != true;
        let entry = newest.entry(id.to_owned()).or_default();
        *entry = std::cmp::max(*entry, (version, blocked));
    }
    newest
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn escalation_of_old_notice_and_newer_closure() {
        let now = 200_000;
        let row = json!({"createdAt":1,"ownerUid":"me","shareToUid":null,"metadata":{"notice":{},
            "incident":{"id":"a","version":9,"state":"blocked","updated":now}}});
        let read = |rows: Value| incidents(&json!({"items":rows}), "me", now);
        assert_eq!(read(json!([row, row]))["a"], (9, true));
        for (path, v) in [
            ("/ownerUid", json!("other")),
            ("/shareToUid", json!("other")),
            ("/metadata/notice", json!(false)),
            ("/metadata/incident/updated", json!(1)),
        ] {
            let mut excluded = row.clone();
            *excluded.pointer_mut(path).unwrap() = v;
            assert!(read(json!([excluded])).is_empty());
        }
        let mut done = row.clone();
        done["metadata"]["incident"]["version"] = json!(10);
        done["metadata"]["incident"]["state"] = json!("done");
        assert_eq!(read(json!([done, row]))["a"], (10, false));
        done = row.clone();
        done["archived"] = json!(true);
        assert_eq!(read(json!([done]))["a"], (9, false));
    }

    #[tokio::test]
    #[ignore = "Requires RT_E2E_URL, RT_E2E_APP, RT_E2E_TICKET, RT_E2E_UID with existing personal items"]
    async fn reads_scoped_stream() {
        let uid = std::env::var("RT_E2E_UID").unwrap();
        let handle = spawn(RtConfig {
            url: std::env::var("RT_E2E_URL").unwrap(),
            app: std::env::var("RT_E2E_APP").unwrap(),
            ticket: std::env::var("RT_E2E_TICKET").unwrap(),
            on_status: None,
            on_error: None,
        });
        let (tx, mut rx) = tokio::sync::mpsc::channel(1);
        handle.subscribe(
            urgent_query(&uid),
            Box::new(move |data| {
                let _ = tx.try_send(data.clone());
            }),
        );
        let data = tokio::time::timeout(std::time::Duration::from_secs(15), rx.recv())
            .await
            .unwrap()
            .unwrap();
        handle.close();
        let rows = data["items"].as_array().unwrap();
        assert!((1..=6).contains(&rows.len()));
        assert!(rows
            .iter()
            .all(|r| r["ownerUid"] == uid && r["shareToUid"].is_null() && r.get("body").is_none()));
    }
}
