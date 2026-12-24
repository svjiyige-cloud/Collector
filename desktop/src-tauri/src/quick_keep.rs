//! quick 窗「外部启动器保持」（2026-11-28 collector_424c7b6e 用户需求「在 quick
//! 窗按 ⌘Space 唤起 uTools 时不要隐藏 quick，保持住——在 uTools 剪贴板选完
//! 直接粘贴回来，别打断输入流；快捷键可多个、亦可自定义」）。
//!
//! 原状：quick 未 ⌘D 置顶时失焦即隐藏（前端 quick-capture onBlur → hide(true)）。
//! 用户按 ⌘Space/⌥Space 这类**系统级**全局快捷键唤起外部启动器（uTools/
//! Spotlight/Alfred/Raycast）的瞬间 quick 失焦被藏，剪贴板选完无处可贴。
//!
//! 机制（与前端 quick-capture 的 onBlur 分诊配合）：
//! - [`quick_mods_held`]：探询当前按住的修饰键。⌘Space 组合被系统热键机制
//!   整体吞掉，webview 永远收不到那个 keydown；但 blur 瞬间修饰键通常还按
//!   着——CGEventSource 键态查询（passive 查询，无辅助功能权限要求）是唯一
//!   可靠信号。前端拿它对照用户云端偏好 quickKeepMods（可多选 = 「快捷键可
//!   多个、亦可自定义」，默认 ⌘）。
//! - [`quick_blur_keep`]：命中保持修饰键时不隐藏，挂上本模块的观察者，每
//!   ~700ms 轮询：
//!   - quick 重新聚焦（粘贴/关启动器后系统还焦）→ 撤岗，恢复正常生命周期；
//!   - 前台是启动器白名单（uTools/Spotlight/Alfred/Raycast/LaunchBar，含
//!     ⌘Tab 切换器所属 Dock）→ 继续保持；
//!   - 前台落到**普通应用**（⌘Tab 切走 / 点去别处 / 焦点转主窗）→ 连续两
//!     拍确认后走原自动隐藏路径收起——「保持住」不退化为永久浮窗。
//!   多窗快录（quick-x*/quick-draft）同机制；收起只 hide 不动焦点（与
//!   hide_quick_win 的 blur 自动隐藏同语义——焦点已在别处，别抢）。
//! - Windows 探针走 GetAsyncKeyState；前台 app 白名单信号（psapi 查询链）
//!   暂不引入，观察者降级为「重新聚焦即撤、60s 无聚焦兜底收起」。
//!
//! 世代计数（KEEP_GEN）：再次唤起/再收起/重复挂岗都会让旧观察者自灭，绝无
//! 双重收起。

use std::sync::atomic::{AtomicU64, Ordering};

use tauri::{AppHandle, Manager};

/// 观察者世代：新挂岗作废旧岗（调用方每次 blur-keep 都 fetch_add）。
static KEEP_GEN: AtomicU64 = AtomicU64::new(0);

/// 观察者轮询间隔：兼顾跟手（切走后 ~1.4s 内收起）与开销（只在保持态存在）。
const TICK_MS: u64 = 700;
/// 前台非启动器/非本 app 的连续确认拍数（防切换过渡期的瞬时空窗误判）。
const STRIKES_TO_HIDE: u32 = 2;
/// 无前台信号平台（非 macOS）的兜底：持续无聚焦超过此时长即收起。
#[cfg(not(target_os = "macos"))]
const NON_MAC_KEEP_MAX_MS: u64 = 60_000;

/// 当前按住的修饰键（与前端偏好 id 同口径：mod/alt/ctrl/shift）。
///
/// 前端在 blur 瞬间调用（探针）；命令本身同步、开销微（两次 CGEventSource
/// 键态查询 × 4 键）。非桌面平台不可达（命令只注册进 desktop Builder）。
#[tauri::command]
pub fn quick_mods_held() -> Vec<String> {
    modifiers_held()
}

/// blur 命中保持修饰键后挂观察者：保持 quick 可见，直到重新聚焦 / 用户切到
/// 普通应用 / 兜底超时。label = 发生 blur 的快录窗（"quick" 常驻窗或多窗）。
#[tauri::command]
pub fn quick_blur_keep(app: AppHandle, label: String) {
    let gen = KEEP_GEN.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn(async move {
        let mut strikes = 0u32;
        #[cfg(not(target_os = "macos"))]
        let mut lived_ms: u64 = 0;
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(TICK_MS)).await;
            #[cfg(not(target_os = "macos"))]
            {
                lived_ms += TICK_MS;
            }
            // 期间又挂了新岗（再 blur-keep）→ 本岗作废
            if KEEP_GEN.load(Ordering::Relaxed) != gen {
                return;
            }
            let Some(w) = app.get_webview_window(&label) else {
                return; // 窗已销毁（多窗关闭/闲置回收）
            };
            // 已被其他路径收起（⌥Space 切换/Esc/保存完成）→ 撤岗
            if !w.is_visible().unwrap_or(false) {
                return;
            }
            // 焦点回来了（启动器还焦/粘贴链路）→ 撤岗，恢复正常生命周期
            if w.is_focused().unwrap_or(false) {
                return;
            }
            // 前台裁决（macOS）：启动器 = 保持；本 app 但焦点不在 quick
            // （⌘~ 转主窗等）或普通应用 = 计连击，两拍确认后收起
            #[cfg(target_os = "macos")]
            {
                match frontmost_bundle(&app) {
                    // 查询失败（主线程忙/超时）：按保持处理，别误收
                    None => strikes = 0,
                    Some(front) if is_launcher(&front) => strikes = 0,
                    Some(_) => {
                        strikes += 1;
                        if strikes >= STRIKES_TO_HIDE {
                            if label == "quick" {
                                crate::dismiss_quick(&app);
                            } else {
                                // 多窗：与 hide_quick_win 的 blur 自动隐藏同语义
                                let _ = w.hide();
                            }
                            return;
                        }
                    }
                }
            }
            // 非 macOS 无前台信号：仅兜底超时（防 Alt+Tab 误保持成永久浮窗）
            #[cfg(not(target_os = "macos"))]
            {
                if lived_ms >= NON_MAC_KEEP_MAX_MS {
                    if label == "quick" {
                        crate::dismiss_quick(&app);
                    } else {
                        let _ = w.hide();
                    }
                    return;
                }
            }
        }
    });
}

/// 当前按住的修饰键集合。macOS：CGEventSource 组合会话键态（虚拟键码左右
/// 成对：⌘ 0x37/0x36、⇧ 0x38/0x3C、⌥ 0x3A/0x3D、⌃ 0x3B/0x3E）。
/// 用 `CGEventSourceKeyState`（SDK 实际导出符号，与 lib.rs 的 modifier_state
/// 同源）：state 0 = kCGEventSourceStateCombinedSessionState，该值是 enum 常量
/// 而非链接符号；只读查询，无辅助功能权限要求。
#[cfg(target_os = "macos")]
fn modifiers_held() -> Vec<String> {
    extern "C" {
        fn CGEventSourceKeyState(state: isize, key: u16) -> u8;
    }
    let mut out = Vec::new();
    let down = |l: u16, r: u16| unsafe {
        CGEventSourceKeyState(0, l) != 0 || CGEventSourceKeyState(0, r) != 0
    };
    if down(0x37, 0x36) {
        out.push("mod".into());
    }
    if down(0x3A, 0x3D) {
        out.push("alt".into());
    }
    if down(0x3B, 0x3E) {
        out.push("ctrl".into());
    }
    if down(0x38, 0x3C) {
        out.push("shift".into());
    }
    out
}

/// Windows：GetAsyncKeyState 高位即按下（user32 由 GUI 链路默认链接）。
/// VK：LWIN/RWIN 0x5B/0x5C、SHIFT 0x10、CONTROL 0x11、MENU(Alt) 0x12。
#[cfg(target_os = "windows")]
fn modifiers_held() -> Vec<String> {
    extern "C" {
        fn GetAsyncKeyState(vkey: i32) -> i16;
    }
    let down = |v: i32| (unsafe { GetAsyncKeyState(v) } as u16 & 0x8000) != 0;
    let mut out = Vec::new();
    if down(0x5B) || down(0x5C) {
        out.push("mod".into());
    }
    if down(0x12) {
        out.push("alt".into());
    }
    if down(0x11) {
        out.push("ctrl".into());
    }
    if down(0x10) {
        out.push("shift".into());
    }
    out
}

/// 其余平台（Linux 桌面暂无键态探针）：恒空 = 保持行为不触发，回落失焦隐藏。
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn modifiers_held() -> Vec<String> {
    Vec::new()
}

/// 当前前台 app 的 bundle id（主线程查询 NSWorkspace；1500ms 拿不到按 None）。
#[cfg(target_os = "macos")]
fn frontmost_bundle(app: &AppHandle) -> Option<String> {
    let (tx, rx) = std::sync::mpsc::channel::<Option<String>>();
    let app = app.clone();
    let _ = app.run_on_main_thread(move || {
        let _ = tx.send(
            objc2_app_kit::NSWorkspace::sharedWorkspace()
                .frontmostApplication()
                .and_then(|a| a.bundleIdentifier())
                .map(|s| s.to_string()),
        );
    });
    rx.recv_timeout(std::time::Duration::from_millis(1500))
        .ok()
        .flatten()
}

/// 启动器白名单（bundle id 小写匹配；uTools 用子串，容版本/渠道差异）。
/// ⌘Tab 应用切换器归属 Dock：切换期间保持，落定普通 app 才由连击收起。
/// 扩展新启动器：往这里加 bundle id 即可（前台 app 的 id 可用 `osascript -e
/// 'id of app "FrontmostName"'` 查）。
#[cfg(target_os = "macos")]
fn is_launcher(bundle: &str) -> bool {
    let b = bundle.to_ascii_lowercase();
    b.contains("utools")
        || b == "com.apple.spotlight"
        || b.starts_with("com.runningwithcrayons.alfred")
        || b == "com.raycast.macos"
        || b.starts_with("at.obdev.launchbar")
        || b == "com.apple.dock"
}
