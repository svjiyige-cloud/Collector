// ─── 私有 Agent 直连（2026-11-01 用户定案「桌面和 Android 能直连就直连」）───
// @ 派活 / probe 的 Agent 灯走 App 原生 http 直连用户自己的服务器——WebView
// 是 https origin，浏览器混合内容铁律拦死 http://IP:端口，原生 reqwest 不
// 受限（买国内机的直连意义）。agentToken 由前端经 gw /api/pv-agent/
// credentials 按需拉取、仅内存不落盘——本模块只是哑 POST，不校验不留存。
// UA 用真实浏览器（项目红线：裸 rust-reqwest UA 会被上游 WAF 拦）。

use serde_json::Value;

const UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36";

/// 明文 http 直连形状闸：`http://<host>[:<port>]/`（host/port 来自用户配置
/// 行，gw 侧 save 已过 HOST_RE/端口校验——这里防前端异常把 App 当任意代理）。
fn direct_url_ok(u: &str) -> bool {
    let rest = match u.strip_prefix("http://") {
        Some(r) => r,
        None => return false,
    };
    let hostport = rest.trim_end_matches('/');
    if hostport.is_empty() || hostport.contains('/') || hostport.contains('@') {
        return false;
    }
    let host = hostport.split(':').next().unwrap_or("");
    !host.is_empty() && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

/// POST <url>（http://host:port/）Bearer <token> + JSON body 字符串 →
/// `{status, body}`（body 原文，前端自行 JSON.parse——上游错误页非 JSON 也
/// 能透传）。30s 超时对齐派活（起会话数秒）。
#[tauri::command]
pub async fn pv_agent_post(url: String, token: String, body: String) -> Result<Value, String> {
    if !direct_url_ok(&url) {
        return Err("bad agent url（仅支持 http://host:port/ 直连）".into());
    }
    if token.is_empty() {
        return Err("empty agent token".into());
    }
    let client = reqwest::Client::builder()
        .user_agent(UA)
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let r = client
        .post(&url)
        .bearer_auth(token)
        .header("Content-Type", "application/json")
        .body(body)
        .send()
        .await
        .map_err(|e| format!("agent: {e}"))?;
    let status = r.status().as_u16();
    let text = r.text().await.map_err(|e| format!("agent: {e}"))?;
    Ok(serde_json::json!({ "status": status, "body": text }))
}
