//! 内存排查实验模式（2026-12-24 collector_d8af8f55）。仅 **debug 构建 + macOS +
//! COLLECTOR_MEM_LAB=1** 三者同时成立才生效；release 与未设环境变量时是恒等
//! 透传——[`guard`] 原样返回调用处理器，[`start`] 直接返回，行为零变化。
//!
//! 用途：在本机另起一个**隔离家目录**（`HOME` 与 `CFFIXED_USER_HOME` 指向临时
//! 目录，WebKit 存储与应用数据全部落进去）的 Collector 实例，接真实账号的数据
//! 流，长时间观察 WebView 内存。复现步骤见 docs/claude/data-sync.md「WebView
//! 内存增长」。实验实例绝不改用户数据与系统状态：
//! - 写路径 `rt_mutate` 直接回 `{queued:true}`，不落 WAL、不上网
//! - 自启、系统通知、更新安装、MCP 安装、重启、快捷键、Dock 等有副作用的命令拦在
//!   进程内
//! - 每 60s 把归属本实例的 WebContent 物理足迹打印到 stdout
//! - 每 10 分钟补发一次 `rt-resume`，验证前端恢复链路
#![allow(dead_code)]

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Runtime, ipc::Invoke};

static ON: AtomicBool = AtomicBool::new(false);

/// 实验模式是否已生效（`start` 之后为真；setup 里据此跳过全局快捷键等不该实验实例占用的东西）。
pub fn on() -> bool {
    ON.load(Ordering::Relaxed)
}

fn enabled() -> bool {
    cfg!(all(debug_assertions, target_os = "macos"))
        && std::env::var("COLLECTOR_MEM_LAB").ok().as_deref() == Some("1")
}

enum Act {
    Pass,
    Reject,
    /// 写路径：假装已入队（前端走「本地提交语义」，什么都没发生）。
    DropWrites,
    /// 当作成功：调用方不该看到报错，但副作用不能发生。
    Silent,
}

fn action(cmd: &str) -> Act {
    match cmd {
        "rt_mutate" => Act::DropWrites,
        "plugin:autostart|enable" | "plugin:autostart|disable" | "plugin:notification|notify" => {
            Act::Silent
        }
        "plugin:updater|download"
        | "plugin:updater|install"
        | "mcp_install"
        | "mcp_register_claude"
        | "restart_app"
        | "set_shortcut"
        | "set_dock_hidden"
        | "set_quick_perf"
        | "pv_agent_post"
        // 任何能在用户屏幕上开窗、弹浮层、抢焦点的命令
        | "show_main_once"
        | "focus_main"
        | "spawn_extra_main_win"
        | "open_imp_window"
        | "spawn_quick_win"
        | "open_draft_win"
        | "spawn_todo_float"
        | "spawn_agent_float"
        | "pop_toast" => Act::Reject,
        _ => Act::Pass,
    }
}

/// 调用处理器守卫：实验模式下有副作用的命令不出进程。
pub fn guard<R: Runtime>(
    handler: impl Fn(Invoke<R>) -> bool + Send + Sync + 'static,
) -> Box<dyn Fn(Invoke<R>) -> bool + Send + Sync + 'static> {
    #[cfg(all(debug_assertions, target_os = "macos"))]
    if enabled() {
        return Box::new(move |invoke: Invoke<R>| {
            let cmd = invoke.message.command().to_string();
            note(&cmd);
            match action(&cmd) {
                Act::Pass => handler(invoke),
                Act::Reject => {
                    invoke.resolver.reject("mem-lab: 实验实例不执行有副作用的命令");
                    true
                }
                Act::DropWrites => {
                    invoke.resolver.resolve(serde_json::json!({ "queued": true }));
                    true
                }
                Act::Silent => {
                    invoke.resolver.resolve(());
                    true
                }
            }
        });
    }
    Box::new(handler)
}

/// 走进来的命令计数（每分钟随足迹一起打印）——看前端在做什么，如 rt-resume 后的 rt_get 补拉。
type Notes = std::collections::BTreeMap<String, u64>;
static NOTES: std::sync::Mutex<Option<Notes>> = std::sync::Mutex::new(None);

fn note(cmd: &str) {
    if let Ok(mut g) = NOTES.lock() {
        let m = g.get_or_insert_with(Default::default);
        match m.get_mut(cmd) {
            Some(v) => *v += 1,
            None => {
                m.insert(cmd.to_string(), 1);
            }
        }
    }
}

fn take_notes() -> String {
    let Ok(mut g) = NOTES.lock() else {
        return String::new();
    };
    g.take()
        .map(|m| {
            m.into_iter()
                .map(|(k, v)| format!("{k}×{v}"))
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_default()
}

/// setup 阶段调用：起足迹采样与恢复链路自检。
pub fn start<R: Runtime>(app: AppHandle<R>) {
    if !enabled() {
        return;
    }
    let marker = std::env::var("CFFIXED_USER_HOME").unwrap_or_default();
    // 恢复链路自检间隔（默认 10 分钟；验证时可调短）
    let resume_every = std::env::var("COLLECTOR_MEM_LAB_RESUME_SECS")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .filter(|v| *v > 0)
        .unwrap_or(600)
        / 60;
    ON.store(true, Ordering::Relaxed);
    // 窗口可见性循环自检：每 4 分钟里有 1 分钟把 main 当作「看得见」，验证
    // 「重新可见 → rt-resume → 前端补拉」与「再收起 → 继续扣帧」两个方向
    let win_cycle = std::env::var("COLLECTOR_MEM_LAB_WINCYCLE").ok().as_deref() == Some("1");
    println!("[mem-lab] 实验模式：只读 + 静默；实例标记路径 = {marker}");
    tauri::async_runtime::spawn(async move {
        let mut tick: u64 = 0;
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            tick += 1;
            for line in footprints(&marker) {
                println!("[mem-lab] {line}");
            }
            #[cfg(debug_assertions)]
            {
                let s = crate::rtstore::gate::stats();
                println!(
                    "[mem-lab] idle={}s away={} gated={:?} 流量[豁免直发, 按窗口扣帧, 按窗口扣KB, 人不在扣帧, 全量下发]={s:?}",
                    crate::rtstore::gate::idle_secs(),
                    crate::rtstore::gate::is_away(),
                    crate::rtstore::gate::gated_labels()
                );
                if win_cycle {
                    match tick % 4 {
                        2 => crate::rtstore::gate::set_watch_override("main", Some(true)),
                        3 => crate::rtstore::gate::set_watch_override("main", None),
                        _ => {}
                    }
                }
            }
            let notes = take_notes();
            if !notes.is_empty() {
                println!("[mem-lab] invokes: {notes}");
            }
            if tick % resume_every == 0 {
                println!("[mem-lab] 补发 rt-resume（验证前端恢复链路）");
                let _ = app.emit("rt-resume", serde_json::json!({ "secs": 0, "dropped": 0 }));
            }
        }
    });
}

fn sh(prog: &str, args: &[&str]) -> String {
    std::process::Command::new(prog)
        .args(args)
        .output()
        .ok()
        .filter(|o| !o.stdout.is_empty())
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default()
}

/// 归属本实例（打开着标记路径下的文件）的 WebContent：`pid=<pid> fp=<MB>`。
#[cfg(target_os = "macos")]
fn footprints(marker: &str) -> Vec<String> {
    let mut out = Vec::new();
    if marker.is_empty() {
        return out;
    }
    for line in sh("/bin/ps", &["-axo", "pid=,command="]).lines() {
        if !line.contains("com.apple.WebKit.WebContent") {
            continue;
        }
        let pid = line.trim().split_whitespace().next().unwrap_or("").to_string();
        if pid.is_empty() || !sh("/usr/sbin/lsof", &["-p", &pid]).contains(marker) {
            continue;
        }
        let fp = sh("/usr/bin/footprint", &[&pid])
            .lines()
            .find(|l| l.starts_with("Footprint:"))
            .map(|l| l.trim_start_matches("Footprint:").trim().to_string())
            .unwrap_or_else(|| "?".into());
        out.push(format!("pid={pid} fp={fp}"));
    }
    out
}

#[cfg(not(target_os = "macos"))]
fn footprints(_marker: &str) -> Vec<String> {
    Vec::new()
}
