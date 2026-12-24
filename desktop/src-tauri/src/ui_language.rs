// Main window owns the process locale. Secondary windows can start before
// profile loading finishes and must not reset the tray to their boot locale.
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{menu::MenuItem, Manager, Wry};

static EN: AtomicBool = AtomicBool::new(false);
pub struct TrayLabels(pub [MenuItem<Wry>; 4]);
#[cfg(target_os = "macos")]
pub struct AppLabels(
    pub tauri::menu::Submenu<Wry>,
    pub tauri::menu::Submenu<Wry>,
    pub MenuItem<Wry>,
);

pub fn text(zh: &'static str, en: &'static str) -> &'static str {
    if EN.load(Ordering::Relaxed) {
        en
    } else {
        zh
    }
}

pub fn tray_labels() -> [&'static str; 4] {
    [
        text("打开 Collector", "Open Collector"),
        text("新窗口打开收集箱", "Open Inbox in New Window"),
        text("待办浮窗", "Floating To-Dos"),
        text("退出 Collector", "Quit Collector"),
    ]
}

pub fn window_title(label: &str) -> Option<&'static str> {
    Some(match label {
        "quick-draft" => text("草稿", "Drafts"),
        "todo-float" => text("待办浮窗", "Floating To-Dos"),
        "agent-float" => text("Agent 回答", "Agent Answers"),
        "toast-float" => text("通知", "Notifications"),
        l if l.starts_with("imp-") => text("Collector · 调试", "Collector · Debug"),
        l if l == "quick" || l.starts_with("quick-x") => text("快捷输入", "Quick Capture"),
        _ => return None,
    })
}

#[tauri::command]
pub fn set_ui_language(window: tauri::WebviewWindow, locale: String) {
    if window.label() != "main" {
        return;
    }
    EN.store(locale == "en", Ordering::Relaxed);
    let app = window.app_handle();
    if let Some(labels) = app.try_state::<TrayLabels>() {
        for (item, label) in labels.0.iter().zip(tray_labels()) {
            let _ = item.set_text(label);
        }
    }
    #[cfg(target_os = "macos")]
    if let Some(labels) = app.try_state::<AppLabels>() {
        let _ = labels.0.set_text(text("编辑", "Edit"));
        let _ = labels.1.set_text(text("窗口", "Window"));
        let _ = labels.2.set_text(text("全选", "Select All"));
    }
    for (label, win) in app.webview_windows() {
        if let Some(title) = window_title(&label) {
            let _ = win.set_title(title);
        }
    }
}
