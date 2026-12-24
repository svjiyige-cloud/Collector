/**
 * Collector 桌面端 —— Tauri 壳。
 *
 * 前端与 web 完全共用（web/ 的 vite dev/build，见 tauri.conf.json）。
 * 桌面专属能力：
 * - 数据连接使用登录账户提供的团队票（rtstore）
 * - 全局快捷键（uTools 式）：唤起快捷输入小窗（#/quick，透明圆角卡片），失焦/Esc 自动隐藏
 * - 快捷键可自定义：设置里录制 → set_shortcut 热切换（失败自动回滚），
 *   前端 localStorage 持久化并在启动时恢复；默认 ⌥Space（被占用回退 ⌘Space，
 *   2026-11-07 起 macOS/Windows 默认对齐为 Alt+Space——旧默认 ⌘Space 冲突率高），
 *   Windows 默认 Alt+Space（被占用回退 Ctrl+Alt+Space，见 setup 平台分支）
 * - 菜单栏托盘常驻：左键唤起主窗口，关窗 = 隐藏到托盘（退出在托盘菜单）
 * - Dock 图标可隐藏（set_dock_hidden，设置开关 + localStorage 启动恢复）
 * - 待办浮窗（#/todo-float，2026-10-19）：主窗收起、屏幕右上角常驻小浮窗
 *   显示进行中/待处理条目——agent 任务进展不开主窗可见；托盘/顶栏可切换
 */

// 桌面专属模块（托盘/快捷键/quick 小窗）；Android 走文末 mobile 分支的纯壳
// rtstore（数据层 Rust 化，2026-10-14）：桌面 + Android 共用——WS live query
// /订阅缓存/写离线队列常驻 Rust 侧，webview 纯展示（契约见 rtstore/mod.rs）
mod pv_agent;
mod rtstore;
#[cfg(target_os = "windows")]
mod mem_probe;
// 桌面快速安装 Collector MCP（2026-11-02）：设置「连接与账户」→「安装 MCP」
// ——realtime 发版 tarball 下载解压 + claude mcp 注册（见 mcp_install.rs 头注释）
#[cfg(desktop)]
mod mcp_install;
mod mem_lab;
// quick 窗「外部启动器保持」（2026-11-28 collector_424c7b6e）：⌘Space 唤起
// uTools 等启动器时 quick 不隐藏——修饰键探针 + 前台观察者（见 quick_keep.rs）
#[cfg(desktop)]
mod quick_keep;
#[cfg(desktop)]
mod notification_screen;
#[cfg(desktop)]
mod ui_language;
#[cfg(desktop)]
use std::collections::HashMap;
#[cfg(desktop)]
use std::str::FromStr;
#[cfg(desktop)]
use std::sync::Mutex;

#[cfg(desktop)]
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
/// macOS 专属：自建 App 主菜单（⌘A 全选修复，见 run() 的 setup）
#[cfg(all(desktop, target_os = "macos"))]
use tauri::menu::{PredefinedMenuItem, Submenu};
#[cfg(desktop)]
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// Dock 图标隐藏偏好（2026-10-14 用户需求「主窗关闭后 Dock 图标必须隐藏；
/// 窗口打开时可以显示；隐藏后不退出，托盘常驻，退出仅托盘右键」）：静态
/// 开关升级为**动态 policy**——偏好开启时主窗可见 → Regular（Dock 图标在，
/// 点击/⌘Tab 可用）、主窗藏托盘 → Accessory（Dock 消失）。托盘不受 policy
/// 影响（Accessory 下常驻）。
#[cfg(target_os = "macos")]
static DOCK_HIDE_PREF: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// 按偏好与主窗可见性收敛 activation policy（仅 macOS；pref 关闭不动）。
/// 主窗不可见 → Accessory；可见/即将显示 → Regular（show_main 显式强制）。
#[cfg(target_os = "macos")]
fn apply_dock_policy(app: &AppHandle) {
    if !DOCK_HIDE_PREF.load(std::sync::atomic::Ordering::Relaxed) {
        return;
    }
    let main_visible = app
        .get_webview_window("main")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    let _ = app.set_activation_policy(if main_visible {
        tauri::ActivationPolicy::Regular
    } else {
        tauri::ActivationPolicy::Accessory
    });
}

/// 主窗本进程是否已显示过（show_main_once 的记账——见其注释）。
#[cfg(desktop)]
static MAIN_EVER_SHOWN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// 后台（托盘）启动（2026-11-05 collector_238ef806「桌面开机自启 + 后台托盘
/// 常驻」）：登录自启的 LaunchAgent/Run 键带 `--hidden` 参数拉起进程——主窗
/// 不随启动显示（保持 visible:false 托盘态），live query 与系统通知链路照跑
/// （进程活着通知就完整），用户点托盘/Dock/快捷键才唤起主窗。只影响首帧
/// show（show_main_once 与 3s 兜底），与 Accessory/Dock policy 协同无冲突
/// （主窗不可见 → Accessory，本就是托盘态的目标形态）。
#[cfg(desktop)]
static HIDDEN_START: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// 显示并聚焦主窗口（托盘点击 / 托盘菜单 / Dock 图标共用）。
#[cfg(desktop)]
fn show_main(app: &AppHandle) {
    MAIN_EVER_SHOWN.store(true, std::sync::atomic::Ordering::Relaxed);
    // Dock 隐藏偏好开启：显示主窗前先回 Regular（否则 macOS 无 Dock 图标的
    // accessory 态 activate 行为不可靠；Dock 图标随窗口回来——2026-10-14）
    #[cfg(target_os = "macos")]
    if DOCK_HIDE_PREF.load(std::sync::atomic::Ordering::Relaxed) {
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// 首帧显示主窗（前端 Main 挂载时调用，替代前端直调 getCurrentWindow().show()）：
/// **只在本进程第一次生效**。前端旧实现是挂载 effect 无条件 show()——WebView
/// 因内容进程崩溃等原因重载页面时 effect 重跑，会把托盘/待办浮窗模式下
/// **刻意隐藏的主窗**无端拉起来（多 WebView 并存的内存压力正是重载诱因，
/// quick 保存链路撞上时表象即「保存后主窗弹出来」，2026-10-19 用户需求
/// 「任何时候 quick 保存后都不要唤起主窗」）。记账收口到 Rust 后：重载只
/// 恢复页面，不再改变窗口显隐。启动兜底（前端 3s 未起时 Rust 强显）同样
/// 记账，时序上不冲突。
#[cfg(desktop)]
#[tauri::command]
fn show_main_once(app: AppHandle) {
    if MAIN_EVER_SHOWN.swap(true, std::sync::atomic::Ordering::Relaxed) {
        return; // 已显示过：这次是 WebView 重载，不许解除刻意隐藏态
    }
    // 后台（托盘）启动：吞掉首帧显示（记账已在上面 swap 闭合——WebView 重载
    // 也不会把托盘态主窗拉起），主窗保持 visible:false
    if HIDDEN_START.load(std::sync::atomic::Ordering::Relaxed) {
        println!("[collector] hidden start: skip first-frame show (tray mode)");
        return;
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
    }
}

/// 菜单栏右键「新窗口打开收集箱」（2026-11-07 collector_f314f67a 用户需求
/// 「我当前在回复一个消息，不想打断，但刚 quick 窗记了条消息要看收集箱的样
/// 子……保留当前窗口（上下文），打开一个新窗口（主界面，显示收集箱），
/// 默认收起 Agent 视图」）：
/// 当前窗口（含正在写回复的编辑弹窗）原样不动，另起一个完整主界面窗口
/// ——label 用 main-2/main-3…（每个都是独立 WebView，视图/滚动/弹窗状态
/// 各管各的；localStorage 与 SDK 多窗协议跨窗共享写入）。Agent 视图默认
/// 收起由前端 agent-zone-off 按 label（main-N）以会话级内存快照处理
/// （2026-11-07 collector_c35eac1d——当日「横幅不落盘天然收起」的误判
/// 修正：桌面端实为有在途条目自动展开的看板）。
/// 同日 collector_c35eac1d 追加：回复窗口的图标按钮也能唤起——提为
/// tauri command（spawn_extra_main_win），托盘菜单与前端 invoke 共用。
#[cfg(desktop)]
fn spawn_extra_main(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    // 复用空闲 label：每次点击开一个新窗口（窗口关掉后下一轮可复用该号）。
    let mut n = 2u32;
    let label = loop {
        let l = format!("main-{n}");
        if app.get_webview_window(&l).is_none() {
            break l;
        }
        n += 1;
    };
    // Dock 隐藏偏好开启时先回 Regular（同 show_main——accessory 态下新窗口
    // 不参与 activate，会「建了但沉在底下」）
    #[cfg(target_os = "macos")]
    if DOCK_HIDE_PREF.load(std::sync::atomic::Ordering::Relaxed) {
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    }
    // 共享主窗的标题栏、红绿灯位置、拖放与尺寸设置，仅窗口身份和初始可见性不同。
    let mut config = app.config().app.windows.iter().find(|w| w.label == "main")
        .ok_or_else(|| std::io::Error::other("missing main window config"))?.clone();
    config.label = label.clone();
    config.visible = true;
    let w = WebviewWindowBuilder::from_config(app, &config)?.build()?;
    // 位置错开一层（2026-11-07 collector_c35eac1d「要给个提示，打开后移个
    // 位」）：默认位置常正盖主窗/正在写的回复窗——沿主窗右下偏移 40px 层叠
    //（spawn_quick_win 的「来源窗右下错开」同款），两窗内容都露出一角
    if let Some(p) = app.get_webview_window("main").and_then(|m| m.outer_position().ok()) {
        let _ = w.set_position(tauri::PhysicalPosition::new(p.x + 40, p.y + 40));
    }
    let _ = w.set_focus();
    println!("[collector] 新窗口打开收集箱：{}", label);
    Ok(w)
}

/// 前端可调的包装（回复窗口图标按钮等入口，2026-11-07 collector_c35eac1d
/// 「允许在回复窗口那边点个图标按钮直接唤起新窗口」）：返回 label 供调用
/// 方区分（未来多窗管理）；非 desktop（Android/iOS 壳编译）恒报不支持。
/// 打开 admin 代理调试窗（2026-11-08 调试入口）：URL = 前端给的
/// `<origin>/#imp=<platformToken>`（External——桌面主窗即远程前端，同源），
/// 前端在窗口内检测 hash 注入成员身份（lib/impersonation.ts，localStorage
/// 沙箱到 sessionStorage——与主窗登录态/票缓存/偏好完全隔离）。label 恒
/// imp- 前缀（排障一眼可辨，也可作前端双保险判定）。
#[tauri::command]
fn open_imp_window(app: tauri::AppHandle, url: String) -> Result<String, String> {
    #[cfg(desktop)]
    {
        use tauri::Url;
        let parsed = Url::parse(&url).map_err(|e| format!("bad url: {e}"))?;
        if !parsed.fragment().map(|f| f.starts_with("imp=")).unwrap_or(false) {
            return Err("imp window requires #imp= fragment".into());
        }
        let mut n = 1u32;
        let label = loop {
            let l = format!("imp-{n}");
            if app.get_webview_window(&l).is_none() {
                break l;
            }
            n += 1;
        };
        #[cfg(target_os = "macos")]
        if DOCK_HIDE_PREF.load(std::sync::atomic::Ordering::Relaxed) {
            let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
        }
        let w = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed))
            .title(ui_language::window_title(&label).unwrap_or("Collector"))
            .inner_size(1100.0, 760.0)
            .min_inner_size(720.0, 480.0)
            .disable_drag_drop_handler()
            .build()
            .map_err(|e| e.to_string())?;
        if let Some(p) = app.get_webview_window("main").and_then(|m| m.outer_position().ok()) {
            let _ = w.set_position(tauri::PhysicalPosition::new(p.x + 60, p.y + 60));
        }
        let _ = w.set_focus();
        println!("[collector] 代理调试窗：{label}");
        Ok(label)
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, url);
        Err("desktop only".into())
    }
}

#[tauri::command]
fn spawn_extra_main_win(app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(desktop)]
    {
        spawn_extra_main(&app).map(|w| w.label().to_string()).map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Err("desktop only".into())
    }
}

/// 收起 quick 窗口（toggle / Esc / 保存完成 / 关闭按钮共用）。收起后起一轮
/// 闲置计时（QuickIdle）：hide 满 10 分钟仍不可见即销毁回收 WebView 进程，
/// 下次快捷键冷建（见 arm_quick_idle）——「常驻不自动消失」仅指可见期间。
#[cfg(desktop)]
pub(crate) fn dismiss_quick(app: &AppHandle) {
    // 从其他 app 唤起（主窗当时无焦点）→ 关闭时 app 整体退后台：macOS 会把
    // key 转给可见的主窗并顶到最前，等于"关个 quick 却唤起主窗"，抢走用户
    // 原 app 的焦点。从主窗唤起的则不动，焦点自然回主窗。
    // ⚠️ deactivate 必须在 hide(quick) **之前**（2026-09-28 真机 osascript
    // 实测「保存后主窗抢前台」的根因）：hide 触发的 key 转移发生在 app 仍
    // active 时会把主窗 orderFront，之后再 deactivate 也压不回 z-order
    //（deactivate 不改变窗口层级）——主窗继续浮在最前挡住原 app。先退后台
    // 再藏 quick，key 转移发生在非 active 态，主窗不动。
    // 快照复核（2026-10-19 用户需求「任何时候 quick 保存后都不要唤起主
    // 窗」）：QuickFromMain 是 quick **弹出时刻**的快照，quick 存续期间
    //（⌘D 置顶跨 app / 托盘开待办浮窗）主窗可能已被收起——过期的 true
    // 会跳过 deactivate，hide 的 key 转移落在 app 仍 active 的窗口链上
    //（同 2026-09-28 根因）。主窗当前不可见时一律按「非主窗唤起」退后台。
    // 最小化也算不可见（2026-10-20 用户实锤「主窗只是隐藏（黄绿灯/⌘M 最
    // 小化）时 quick 保存仍唤起主窗」）：is_visible() 对最小化窗口返回 true
    //——还须 is_minimized() 排除，否则 key 转移把最小化主窗 deminiaturize
    // 顶回前台。
    let from_main = *app.state::<QuickFromMain>().0.lock().unwrap();
    let main_visible = app
        .get_webview_window("main")
        .map(|m| m.is_visible().unwrap_or(false) && !m.is_minimized().unwrap_or(false))
        .unwrap_or(false);
    // 多窗切换连坐防线（2026-11-17 collector_cedb167a「层叠图标点击后闪一
    // 个新窗，但马上消失了，连带之前的 quick 窗也消失了」）：focus_quick_win
    // 把另一扇快录窗 show+focus 后，本窗 blur 自动隐藏走到这里——若照旧退
    // 后台（deactivate + 还焦原 app），整个 app 被压回后台，刚接管焦点的
    // 新窗随即失焦 blur、被它自己的自动隐藏二次藏掉（观感＝新窗闪一下就
    // 消失、旧窗也没了）。存在其他**可见**快录窗（派生窗/草稿窗）时用户
    // 工作面还在本 app，绝不退后台；quick 自身 hide 时 key window 已在新窗
    // 上，不触发 key 转移，新窗保持前台聚焦。
    let other_quick_visible = app.webview_windows().into_values().any(|w| {
        w.label() != "quick" && w.label().starts_with("quick") && w.is_visible().unwrap_or(false)
    });
    // 诊断（2026-10-20 用户实锤「修复后仍唤起主窗」）：dismiss 决策全量打点，
    // dev stdout 可读——from_main 快照 / 主窗 visible+minimized / deactivate 走向
    {
        let m = app.get_webview_window("main");
        println!(
            "[collector] dismiss_quick: from_main={} main_visible={:?} minimized={:?} other_quick_visible={} -> deactivate={}",
            from_main,
            m.as_ref().and_then(|x| x.is_visible().ok()),
            m.as_ref().and_then(|x| x.is_minimized().ok()),
            other_quick_visible,
            (!from_main || !main_visible) && !other_quick_visible
        );
    }
    #[cfg(target_os = "macos")]
    let quit_bg = (!from_main || !main_visible) && !other_quick_visible;
    #[cfg(not(target_os = "macos"))]
    let quit_bg = false;
    #[cfg(not(target_os = "macos"))]
    let _ = other_quick_visible;

    #[cfg(target_os = "macos")]
    if quit_bg {
        if let Some(mtm) = objc2::MainThreadMarker::new() {
            objc2_app_kit::NSApp(mtm).deactivate();
            // 还焦点给原前台 app（PrevFrontApp）：仅 deactivate 压不住 quick
            // hide 的自动 key 转移把可见主窗 orderFront——原 app 重新 active
            // 才能把我们整个 app（含主窗）压回后台
            let pid = *app.state::<PrevFrontApp>().0.lock().unwrap();
            if let Some(pid) = pid {
                if let Some(run) =
                    objc2_app_kit::NSRunningApplication::runningApplicationWithProcessIdentifier(
                        pid,
                    )
                {
                    let _ = run.activateWithOptions(
                        objc2_app_kit::NSApplicationActivationOptions::empty(),
                    );
                }
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (from_main, main_visible);
    // hide 的时机分裂（2026-11-03 collector_d0201338「保存后有放大再缩回的
    // 感觉」根因）：退后台路径上 activate(原 app) 的**生效是异步的**（窗口服
    // 务器往返），紧随其后的 quick.hide() 触发的自动 key 转移若抢在激活落地
    // 前，可见主窗会被 orderFront 弹到前台，随后原 app 接管又把它压回——
    // 视觉即「主窗放大闪现再缩回」。修法：退后台路径延迟 ~80ms 让 activation
    // 先落地再藏 quick（key 转移发生在非 active 态主窗不动——2026-09-28 结
    // 论的前提这次真正成立）；从主窗唤起（焦点本该回主窗）维持立即隐藏。
    // 世代计数防误藏：延迟窗口内再唤起/再收起（QUICK_LIFECYCLE 变化）旧回
    // 调作废——新 dismiss 自己负责藏，新 show 更不能被旧回调藏掉。
    #[cfg(target_os = "macos")]
    let hide_delay_ms: u64 = if quit_bg { 80 } else { 0 };
    #[cfg(not(target_os = "macos"))]
    let hide_delay_ms: u64 = 0;
    let gen = QUICK_LIFECYCLE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let handle = app.clone();
    if hide_delay_ms == 0 {
        if let Some(q) = app.get_webview_window("quick") {
            let _ = q.hide();
        }
        post_dismiss(&handle, quit_bg);
    } else {
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(hide_delay_ms)).await;
            if QUICK_LIFECYCLE.load(std::sync::atomic::Ordering::Relaxed) != gen + 1 {
                return; // 延迟窗口内有新唤起/再收起：本轮作废
            }
            if let Some(q) = handle.get_webview_window("quick") {
                let _ = q.hide();
            }
            post_dismiss(&handle, quit_bg);
        });
    }
}

/// dismiss 收尾（hide 之后）：600ms 复核诊断 + 竞态残留自愈 + 位置记忆落盘
/// + 闲置计时。从 dismiss_quick 拆出（退后台路径的 hide 走延迟回调，收尾随
/// 之延后驱动，2026-11-03 collector_d0201338）。
#[cfg(desktop)]
fn post_dismiss(app: &AppHandle, quit_bg: bool) {
    // 常驻 quick 已隐藏（两条 hide 路径的公共收尾）：在用窗集合变了，广播
    // 刷新各 quick 窗的切换入口（collector_b6e97de6）
    let _ = app.emit("quick-wins-changed", ());
    // hide 后延迟复核（诊断）：若 key 转移唤了主窗，这里能看到翻转。
    // 自愈升级（2026-11-03）：走了退后台路径却发现自己仍是最前台 app
    //（activation 罕见失效/竞态把主窗顶起没压干净）——再 activate 一次原
    // app 压回，主窗彻底回后台。
    if let Some(m) = app.get_webview_window("main") {
        #[cfg(target_os = "macos")]
        let prev = *app.state::<PrevFrontApp>().0.lock().unwrap();
        let h = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(600));
            println!(
                "[collector] dismiss_quick check(600ms): main visible={:?} minimized={:?}",
                m.is_visible(),
                m.is_minimized()
            );
            #[cfg(target_os = "macos")]
            if quit_bg {
                let _ = h.run_on_main_thread(move || {
                    if objc2::MainThreadMarker::new().is_some() {
                        let front = objc2_app_kit::NSWorkspace::sharedWorkspace()
                            .frontmostApplication()
                            .map(|a| a.processIdentifier());
                        if front == Some(std::process::id() as i32) {
                            println!(
                                "[collector] dismiss_quick check: app 仍最前台（主窗顶起残留）→ 再压回原 app"
                            );
                            if let Some(pid) = prev {
                                if let Some(run) = objc2_app_kit::NSRunningApplication::runningApplicationWithProcessIdentifier(pid) {
                                    let _ = run.activateWithOptions(
                                        objc2_app_kit::NSApplicationActivationOptions::empty(),
                                    );
                                }
                            }
                        }
                    }
                });
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (h, quit_bg);
        });
    }
    // 位置记忆落盘（hide = 一次会话结束；拖动中只更新内存不刷盘）
    app.state::<QuickPos>().persist();
    // 闲置计时起步：持续隐藏 10 分钟 → 销毁回收（见 QuickIdle）
    arm_quick_idle(app);
}

/// quick 窗口记忆位置（2026-09-28 用户需求「记住自己的位置，下次唤起从上次
/// 位置出现」）：用户拖动（Moved 事件）→ 内存 + hide 时落盘 ~/.config/
/// collector/quick-pos；唤起时优先用记忆位置（clamp 在目标屏内——显示器
/// 布局变化后不出屏），无记忆才用默认居中上 1/3。
#[cfg(desktop)]
struct QuickPos(Mutex<Option<(i32, i32)>>);
#[cfg(desktop)]
impl QuickPos {
    fn file() -> Option<std::path::PathBuf> {
        collector_config_dir().map(|d| d.join("quick-pos"))
    }
    fn load() -> Self {
        let v = Self::file()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|s| {
                let (x, y) = s.trim().split_once(',')?;
                Some((x.trim().parse().ok()?, y.trim().parse().ok()?))
            });
        QuickPos(Mutex::new(v))
    }
    fn persist(&self) {
        let Some((x, y)) = *self.0.lock().unwrap() else { return };
        if let Some(p) = Self::file() {
            if let Some(dir) = p.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(p, format!("{x},{y}"));
        }
    }
}

/// 程序自身 set_position 期间置位——Moved 事件不记为「用户拖动」。
#[cfg(desktop)]
struct QuickPosSetting(Mutex<bool>);

/// quick 窗口出现位置：记忆位置优先（clamp 目标屏内），否则所在屏幕水平
/// 居中、垂直上 1/3（Spotlight 式，不挡正在看的内容）。
#[cfg(desktop)]
fn position_quick(app: &tauri::AppHandle, w: &tauri::WebviewWindow) {
    let remembered = *app.state::<QuickPos>().0.lock().unwrap();
    if let Some((x, y)) = remembered {
        // 记忆点落在哪块屏（不在任何屏 = 屏没了/布局变 → 回退默认）
        let monitors = w.available_monitors().unwrap_or_default();
        if let Some(m) = monitors.into_iter().find(|m| {
            let mp = m.position();
            let ms = m.size();
            x >= mp.x && x < mp.x + ms.width as i32 && y >= mp.y && y < mp.y + ms.height as i32
        }) {
            let mp = m.position();
            let ms = m.size();
            // clamp：至少露出 ~120x60，完整贴屏更佳
            let cx = x.clamp(mp.x, (mp.x + ms.width as i32).saturating_sub(120));
            let cy = y.clamp(mp.y, (mp.y + ms.height as i32).saturating_sub(60));
            *app.state::<QuickPosSetting>().0.lock().unwrap() = true;
            let _ = w.set_position(tauri::PhysicalPosition::new(cx, cy));
            return;
        }
    }
    let fallback = |w: &tauri::WebviewWindow| {
        let _ = w.center();
    };
    let Some(m) = w.current_monitor().ok().flatten() else {
        return fallback(w);
    };
    let Ok(size) = w.outer_size() else {
        return fallback(w);
    };
    let x = m.position().x + (m.size().width.saturating_sub(size.width) / 2) as i32;
    let y = m.position().y + (m.size().height.saturating_sub(size.height) / 3) as i32;
    *app.state::<QuickPosSetting>().0.lock().unwrap() = true;
    let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
}

/// 当前生效的全局快捷键对（2026-09-27 双快捷键）：quick（唤起快捷输入）与
/// main（唤起主界面），各持注册的 Shortcut + 序列化名（如 "super+Space"）。
#[cfg(desktop)]
#[derive(Default)]
struct ActiveShortcuts(Mutex<ShortcutSlots>);

#[cfg(desktop)]
#[derive(Default)]
struct ShortcutSlots {
    quick: Option<(Shortcut, String)>,
    main: Option<(Shortcut, String)>,
}

/// quick 唤起时主窗是否持有焦点（决定关闭 quick 时 app 是否退后台，见 dismiss_quick）。
#[cfg(desktop)]
#[derive(Default)]
struct QuickFromMain(Mutex<bool>);

/// quick 唤起时刻的前台 app pid（2026-10-20「quick 保存任何时候不唤起主窗」
/// 终修，实锤日志 dismiss_quick from_main=false + main_visible=true + 走了
/// deactivate 仍唤起：quick hide 的自动 key 转移会把**可见**主窗顶到最前，
/// NSApp.deactivate 压不住 orderFront——收起时把焦点还给唤起前的原 app，
/// 原 app 一 active 我们整个 app（含主窗）被压回后台，才是最终压制）。
#[cfg(desktop)]
// 仅在 macOS 的 dismiss_quick 里读取（Windows 上 QuickFromMain 语义够用）——
// 非 macOS 编译时消掉 field never read 警告
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Default)]
struct PrevFrontApp(Mutex<Option<i32>>);

/// quick 窗生命周期世代计数（2026-11-03 collector_d0201338「quick 保存后有
/// 放大再缩回的感觉」）：退后台路径的 hide 延迟回调靠它识别「延迟窗口内又
/// 发生了唤起/再收起」——gen 变了旧回调作废，不误藏刚唤起的窗。
#[cfg(desktop)]
static QUICK_LIFECYCLE: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(0);

/// 多窗快录（2026-10-09 用户需求「⌘N 快速新增」）：⌘N 在 quick 窗里派生
/// 额外快录窗（label quick-xN，与常驻 quick 同配置、hash 带 ?w=<label>）。
/// map = 派生窗 → 派生它的旧窗（关闭时焦点落回旧窗——「记完新灵感回来继续
/// 写」的焦点链）。窗口不复用：每次全新（Esc 遗留的内容走前端按窗草稿 +
/// 召回历史恢复，见 web/src/lib/quick-history.ts）。
#[cfg(desktop)]
#[derive(Default)]
struct QuickWins(Mutex<HashMap<String, String>>);

/// 用户配置目录 `~/.config/collector`（Windows 端支持，2026-10-26）：
/// **Windows 默认没有 `HOME` 环境变量**（只有 `USERPROFILE`）——所有走
/// `HOME` 的路径（quick 位置记忆 / 剪贴板落地时刻）在 Windows
/// 上会静默失效。统一走本函数：HOME 优先（macOS/Linux），回退 USERPROFILE。
fn collector_config_dir() -> Option<std::path::PathBuf> {
    let home = std::env::var("HOME")
        .ok()
        .filter(|h| !h.trim().is_empty())
        .or_else(|| {
            std::env::var("USERPROFILE")
                .ok()
                .filter(|h| !h.trim().is_empty())
        })?;
    Some(std::path::Path::new(&home).join(".config").join("collector"))
}

// snapshot.json 为原子替换的基线，snapshot.updates.jsonl 只追加同一代的变化。
#[cfg(desktop)]
fn snapshot_file_path() -> Option<std::path::PathBuf> {
    collector_config_dir().map(|d| d.join("snapshot.json"))
}

#[cfg(desktop)]
#[tauri::command]
fn snapshot_file_write(json: String) -> Result<(), String> {
    let path = snapshot_file_path().ok_or_else(|| "config dir 不可用".to_string())?;
    let journal = path.with_extension("updates.jsonl");
    if json.starts_with(r#"{"patch":true,"#) {
        use std::io::Write;
        if !path.is_file() { return Err("snapshot base missing".to_string()); }
        let mut f = std::fs::OpenOptions::new().create(true).append(true)
            .open(journal).map_err(|e| e.to_string())?;
        return f.write_all(format!("\n{json}").as_bytes()).map_err(|e|e.to_string());
    }
    snapshot_file_write_at(&path, &json)?;
    let _ = std::fs::remove_file(journal);
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
fn snapshot_file_read() -> Option<String> {
    let path = snapshot_file_path()?;
    let mut base = std::fs::read_to_string(&path).ok()?;
    if let Ok(delta) = std::fs::read_to_string(path.with_extension("updates.jsonl")) {
        base.push_str(&delta);
    }
    Some(base)
}

/// 文件 IO 本体（命令层剥 config_dir——单测用临时目录驱动，不写真 HOME）。
#[cfg(desktop)]
fn snapshot_file_write_at(path: &std::path::Path, json: &str) -> Result<(), String> {
    let dir = path
        .parent()
        .ok_or_else(|| "路径无父目录".to_string())?
        .to_path_buf();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let tmp = dir.join("snapshot.json.tmp");
    std::fs::write(&tmp, json.as_bytes()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(all(test, desktop))]
mod snapshot_file_tests {
    use super::*;

    #[test]
    fn write_read_roundtrip_and_fresh_dir() {
        let dir = std::env::temp_dir().join(format!("collector-snaptest-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("snapshot.json");
        // 读不存在 → None
        assert!(std::fs::read_to_string(&path).is_err());
        // 写（目录不存在也要能建）→ 读回原文
        let json = r#"{"v":1,"tag":"unified-collector/u1","at":123,"rows":[{"id":"a","body":"x"}]}"#;
        snapshot_file_write_at(&path, json).expect("write");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), json);
        // 覆盖写（原子 rename 路径）→ 读回新文、无 tmp 残留
        let json2 = r#"{"v":1,"tag":"unified-collector/u1","at":456,"rows":[]}"#;
        snapshot_file_write_at(&path, json2).expect("rewrite");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), json2);
        assert!(!dir.join("snapshot.json.tmp").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// 本地项目目录清单（2026-11-04 collector_f0874721「@ 本地的项目名派活」）：
/// 列 `~/.p/projects/` 下**一层子目录名**（仅目录、不递归、一次 readdir——
/// 几十个条目量级零负担；@token 合法性/内置别名撞名过滤在前端镜像层做）。
/// 目录不存在（Windows / 未铺项目的机器）返回空表。仅桌面端注册——移动端
/// 不用（用户定案「仅限桌面端」）。
#[cfg(desktop)]
#[tauri::command]
fn list_local_projects() -> Vec<String> {
    let home = std::env::var("HOME")
        .ok()
        .filter(|h| !h.trim().is_empty())
        .or_else(|| {
            std::env::var("USERPROFILE")
                .ok()
                .filter(|h| !h.trim().is_empty())
        });
    let Some(home) = home else {
        return Vec::new();
    };
    list_dir_names(std::path::Path::new(&home).join(".p").join("projects"))
}

/// Collector 发版、调试的临时工作树也会出现在项目根下。只认 Git 指针，
/// 不按 uc- 前缀排除用户项目，也不排除其他仓库的工作树或子模块。
fn collector_worktree(dir: &std::path::Path) -> bool {
    let marker = dir.join(".git");
    if !marker.is_file() {
        return false;
    }
    let Ok(text) = std::fs::read_to_string(marker) else {
        return false;
    };
    let Some(target) = text.trim().strip_prefix("gitdir: ") else {
        return false;
    };
    std::path::Path::new(target)
        .parent()
        .is_some_and(|p| p.ends_with("unified-collector/.git/worktrees"))
}

/// readdir 一层目录名（排序大小写不敏感）。list_local_projects
/// 的可测内核——路径不存在返回空表。
fn list_dir_names(root: std::path::PathBuf) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(&root)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter(|e| e.metadata().map(|m| m.is_dir()).unwrap_or(false))
                .filter(|e| !collector_worktree(&e.path()))
                .filter_map(|e| e.file_name().into_string().ok())
                .collect()
        })
        .unwrap_or_default();
    names.sort_by_key(|n| n.to_lowercase());
    names
}

/// Dock 图标隐藏（设置开关 + 启动恢复）。2026-10-14 动态化：只记录偏好，
/// policy 按主窗可见性收敛（可见保持 Regular——「窗口打开时可以显示」；
/// 藏托盘时 CloseRequested 路径切 Accessory）。Accessory 不影响窗口/托盘。
#[cfg(target_os = "macos")]
#[tauri::command]
fn set_dock_hidden(app: AppHandle, hidden: bool) -> Result<(), String> {
    DOCK_HIDE_PREF.store(hidden, std::sync::atomic::Ordering::Relaxed);
    if hidden {
        apply_dock_policy(&app);
    } else {
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    }
    Ok(())
}

/// Windows/Linux 没有 Dock 概念（任务栏图标由窗口显隐决定）：命令保留为
/// no-op，前端设置项本身也只在这些平台之外渲染——invoke 面跨平台一致，
/// 旧偏好数据不炸。
#[cfg(all(desktop, not(target_os = "macos")))]
#[tauri::command]
fn set_dock_hidden(_app: AppHandle, _hidden: bool) -> Result<(), String> {
    Ok(())
}

/// 隐藏快捷输入小窗（Esc / 保存完成时前端 invoke）。
#[cfg(desktop)]
#[tauri::command]
fn hide_quick(app: AppHandle) -> Result<(), String> {
    // 常驻 quick 隐藏 = 备窗使命结束（2026-10-14 用户定案「只在第一个窗
    // 隐藏时才销毁第二个」）
    drop_prewarmed(&app);
    dismiss_quick(&app);
    Ok(())
}

/// 构建常驻 quick 小窗（隐藏待命，全局快捷键唤起；前端 #/quick 渲染
/// QuickCapture）。setup 启动建与快捷键回调闲置销毁后的冷建共用（2026-10-14
/// 闲置回收起 get-or-create）。
/// transparent = 无边框透明窗口，前端铺满圆角面板（窗口即面板，四角透明）。
/// shadow(true)（2026-10-18 用户定案「阴影在窗口上加」）：窗口完全贴内容后
/// 矩形阴影 = 面板阴影；旧「假边框」问题是面板内缩时代（阴影画在含透明边距
/// 的矩形上）的产物，现在零外边距不再成立。
/// resizable（2026-10-18 用户定案「和账号卡片一样的浮窗」——hover 窗口边界
/// 出拉伸箭头可拖改宽度）：与 accounts-cards 详情浮窗同款；高度仍由前端
/// ResizeObserver 随内容自适应（宽度不再写死——apply 用当前视口宽，用户
/// 拖过的宽度保留到窗口销毁）
#[cfg(desktop)]
fn build_quick(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    WebviewWindowBuilder::new(app, "quick", WebviewUrl::App("index.html#/quick".into()))
        .title(ui_language::window_title("quick").unwrap_or("Collector"))
        // HTML5 拖拽事件不被 Tauri 的文件拖放层拦截（编辑器拖图入内）
        .disable_drag_drop_handler()
        // 高度是初始占位：前端 ResizeObserver 随内容自适应 setSize（窗口即面板）
        .inner_size(640.0, 180.0)
        .decorations(false)
        .resizable(true)
        // 手动 resize 的下限：编辑器太窄没法用，太矮失去意义
        .min_inner_size(360.0, 120.0)
        .always_on_top(true)
        .transparent(true)
        .shadow(true)
        .visible(false)
        .skip_taskbar(true)
        .build()
}

/// quick 闲置销毁定时器（2026-10-14 内存优化）：quick 是第二个常驻 WKWebView
/// 进程（macOS 每个 webview 独占 web content process，~120MB 级），日常多数
/// 时间只是藏着没人用——hide 后 10 分钟仍不可见即 destroy 回收进程，下次
/// 快捷键冷建（webview 加载渲染一次，草稿在 localStorage / 位置在 QuickPos
/// 都不丢，无感）。可见（含 ⌘D 置顶离焦不隐藏）绝不销；销毁前到点复查
/// is_visible 双保险。
#[cfg(desktop)]
struct QuickIdle(Mutex<Option<tauri::async_runtime::JoinHandle<()>>>);

/// 起一轮 10 分钟闲置计时（先 cancel 旧任务）：到点 quick 存在且不可见 →
/// destroy（打日志）。setup 建窗（初始 hidden）与每次 hide 后调用。
/// 性能模式关（QuickPerf=false，默认）到点**不销**——quick 窗保活常驻，
/// 唤起恒走 warm 路径秒弹（2026-10-31 collector_73156938 用户定案「只考虑
/// 用户体验，资源占用放次要；开了性能模式才考虑资源」）；开了性能模式才
/// 回收 WebView 进程（下次快捷键冷建）。
#[cfg(desktop)]
fn arm_quick_idle(app: &AppHandle) {
    // State 临时值需先绑定（guard 借用要活过语句，同 handler 里的 ActiveShortcuts）
    let st = app.state::<QuickIdle>();
    let mut g = st.0.lock().unwrap();
    if let Some(h) = g.take() {
        h.abort();
    }
    let handle = app.clone();
    *g = Some(tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(600)).await;
        // 性能模式关：保活不销（隐藏 WebView 常驻换秒弹——唤起路径只剩
        // native show，无冷建加载渲染）
        if !*handle.state::<QuickPerf>().0.lock().unwrap() {
            println!("[collector] quick 闲置 10 分钟，性能模式关——保活不回收（唤起秒弹）");
            return;
        }
        // 到点复查（双保险）：可见（正被用/置顶常驻）绝不销；窗已不在（别处
        // 销过）无事可做。销毁后快捷键回调 get-or-create 冷建（见 handler）。
        if let Some(q) = handle.get_webview_window("quick") {
            if !q.is_visible().unwrap_or(false) {
                println!("[collector] quick 闲置 10 分钟未用，销毁回收 WebView 进程（下次快捷键冷建）");
                let _ = q.destroy();
                // 常驻窗都回收了，备窗一并收回（它只活在常驻窗可见期）
                drop_prewarmed(&handle);
                // 在用窗集合变了（常驻窗从「存在即列」的清单里消失）：
                // 广播刷新各 quick 窗的切换入口（collector_b6e97de6 同族）
                let _ = handle.emit("quick-wins-changed", ());
            }
        }
    }));
}

/// 取消闲置计时（快捷键唤起等 show 路径先调——正在用的窗不许被销）。
#[cfg(desktop)]
fn cancel_quick_idle(app: &AppHandle) {
    let st = app.state::<QuickIdle>();
    let mut g = st.0.lock().unwrap();
    if let Some(h) = g.take() {
        h.abort();
    }
}

// ── macOS「打开方式」传入文件（2026-11-02 collector_4ebe140a 用户需求「用
// Collector 打开一个文件，应该打开编辑 sheet 插入此文件」）──
// Finder 右键「打开方式 → Collector」走 Apple Event → tauri RunEvent::Opened
// （仅 macOS/iOS/Android cfg，tauri 2.11.6）：此前无任何处理 = 唤起后无反应
// （app 被 activate 但窗口不动）。对齐 Android 同族链路（分享/打开方式传入
// 文件，use-pending-share / shared-in）：文件收进内存 pending 队列 + 唤起
// quick 小窗，前端编辑器就绪后 take → 按字节读走 → 图片/附件分流插入。
// 只存路径不预读字节（文件可大，按需读；read 一次即消费移除）。
#[cfg(desktop)]
struct OpenedFiles(Mutex<Vec<OpenedFileEntry>>);
#[cfg(desktop)]
#[derive(Clone, serde::Serialize)]
struct OpenedFileEntry {
    id: u32,
    name: String,
    size: u64,
    /// 已交付前端（take 返回过）——事件/挂载双触发防重插的幂等闸
    #[serde(skip)]
    delivered: bool,
    /// 本地路径（read_opened_file 的寻址键；不序列化给前端）
    #[serde(skip)]
    path: std::path::PathBuf,
}
#[cfg(desktop)]
static OPENED_FILE_SEQ: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);

/// 唤起 quick 小窗（单向 show，不 toggle）：get-or-create（冷建带 1.2s 补发
/// quick-show，同自动粘贴兜底）→ 记录唤起来源/前台 app（关闭时还焦点）→
/// 记忆位置 → show+focus → 广播 quick-show → 预建备窗 + 重置闲置计时。
/// 快捷键唤起与「打开方式」传入文件共用（抽自快捷键 handler 的 show 分支，
/// 行为零变化）。
#[cfg(desktop)]
fn show_quick_window(app: &AppHandle) {
    let quick = match app.get_webview_window("quick") {
        Some(w) => w,
        None => match build_quick(app) {
            Ok(w) => {
                // 冷建补发唤起事件：show 的 focus 早于前端监听器就绪（自动
                // 粘贴会错过），1.2s 后页面加载完再发一次 quick-show（去重
                // 幂等，重复无害）
                let h = app.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
                    if let Some(q) = h.get_webview_window("quick") {
                        if q.is_visible().unwrap_or(false) {
                            let _ = q.emit("quick-show", ());
                        }
                    }
                });
                w
            }
            Err(e) => {
                println!("[collector] quick 冷建失败: {e}");
                return;
            }
        },
    };
    cancel_quick_idle(app);
    // 生命周期推进一代：作废在飞的 dismiss 延迟 hide 回调（80ms 窗口内极速
    // 再唤起时，旧回调不得把刚唤起的窗藏掉——2026-11-03 collector_d0201338）
    QUICK_LIFECYCLE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    // 记录唤起来源（主窗当时有无焦点）——关闭 quick 时决定是否 deactivate
    // app；同时记前台 app pid（关闭时还焦点，见 PrevFrontApp）
    let from_main = app
        .get_webview_window("main")
        .and_then(|m| m.is_focused().ok())
        .unwrap_or(false);
    *app.state::<QuickFromMain>().0.lock().unwrap() = from_main;
    #[cfg(target_os = "macos")]
    {
        // 排除自己（2026-11-03 collector_d0201338）：主窗持焦点时唤起 quick，
        // frontmostApplication 是本 app——记下自己 pid 后，quick 存续期间主窗
        // 被收起（托盘/最小化）再保存会走退后台路径 activate(自己)：自我激活
        // 再自我隐藏，窗口层抽搐。记 None = dismiss 时只 deactivate，焦点交
        // 系统裁决。
        *app.state::<PrevFrontApp>().0.lock().unwrap() =
            objc2_app_kit::NSWorkspace::sharedWorkspace()
                .frontmostApplication()
                .map(|a| a.processIdentifier())
                .filter(|pid| *pid != std::process::id() as i32);
    }
    position_quick(app, &quick);
    let _ = quick.show();
    let _ = quick.set_focus();
    let _ = quick.emit("quick-show", ());
    // 常驻 quick 转可见：在用窗集合变了，广播刷新切换入口（collector_b6e97de6）
    let _ = app.emit("quick-wins-changed", ());
    // 唤起即预建备窗（首扇 ⌘N 秒开；hide 时销毁）
    ensure_prewarmed(app);
    // 重置一轮闲置计时（冷建与常驻同待遇；可见期到点复查不销，真正计时从
    // hide 起算——dismiss 会再 arm）
    arm_quick_idle(app);
}

/// RunEvent::Opened 落点（macOS「打开方式」）：file:// 的常规文件进 pending
/// 队列（上限 16 FIFO）→ 唤起 quick → 广播 quick-open-file（warm 常驻窗秒收；
/// 冷建窄窗前端监听器未挂，靠 quick-capture onCreate 时 take 兜底）。非 file
/// URL（http 等自定义 scheme）与目录忽略——本链路只管文件。
#[cfg(all(desktop, target_os = "macos"))]
fn handle_opened_files(app: &AppHandle, urls: &[tauri::Url]) {
    let mut pushed = 0usize;
    {
        let st = app.state::<OpenedFiles>();
        let mut g = st.0.lock().unwrap();
        for u in urls {
            if u.scheme() != "file" {
                continue;
            }
            let Ok(path) = u.to_file_path() else { continue };
            let Ok(meta) = std::fs::metadata(&path) else { continue };
            if !meta.is_file() {
                continue;
            }
            let name = path
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| "文件".into());
            if g.len() >= 16 {
                g.remove(0);
            }
            g.push(OpenedFileEntry {
                id: OPENED_FILE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
                name,
                size: meta.len(),
                delivered: false,
                path,
            });
            pushed += 1;
        }
    }
    if pushed == 0 {
        return;
    }
    println!("[collector] 打开方式传入 {pushed} 个文件 → 唤起 quick");
    show_quick_window(app);
    let _ = app.emit("quick-open-file", ());
}

/// 取走待插入文件的元信息（未交付的整批返回并标记 delivered——事件/挂载
/// 双触发只放一个进来，第二个读空）。字节另行 read_opened_file 按 id 取。
#[cfg(desktop)]
#[tauri::command]
fn take_opened_files(app: tauri::AppHandle) -> Vec<OpenedFileEntry> {
    use tauri::Manager;
    let st = app.state::<OpenedFiles>();
    let mut g = st.0.lock().unwrap();
    let mut out = Vec::new();
    for e in g.iter_mut() {
        if !e.delivered {
            e.delivered = true;
            out.push(e.clone());
        }
    }
    out
}

/// 按 id 读一个传入文件的字节（读即消费：从队列移除，重复读报错）。
#[cfg(desktop)]
#[tauri::command]
fn read_opened_file(app: tauri::AppHandle, id: u32) -> Result<tauri::ipc::Response, String> {
    use tauri::Manager;
    let st = app.state::<OpenedFiles>();
    let entry = {
        let mut g = st.0.lock().unwrap();
        match g.iter().position(|e| e.id == id) {
            Some(i) => g.remove(i),
            None => return Err(format!("opened file {id} 不在队列（已读走或不存在）")),
        }
    };
    let bytes = std::fs::read(&entry.path).map_err(|e| {
        format!(
            "读取 {} 失败: {e}",
            entry.path.to_string_lossy()
        )
    })?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// 性能模式（2026-10-31 collector_73156938）：true = 闲置回收 quick WebView
/// 进程省内存（唤起冷建稍慢）；false（默认）= 保活常驻换秒弹。前端经
/// set_quick_perf 同步云端偏好（settings quickPerf），启动与切换时各推一次。
#[cfg(desktop)]
struct QuickPerf(Mutex<bool>);

#[cfg(desktop)]
#[tauri::command]
fn set_quick_perf(app: AppHandle, on: bool) {
    *app.state::<QuickPerf>().0.lock().unwrap() = on;
    println!("[collector] 性能模式 = {on}（quick 闲置{}回收）", if on { "" } else { "不" });
}

/// 构建多窗快录的 WebView（隐藏态；label 烧进 hash query 供前端分流）。
/// resizable 同 build_quick（2026-10-18 与 accounts-cards 浮窗对齐）。
#[cfg(desktop)]
fn build_quick_x(
    app: &AppHandle,
    label: &str,
) -> Result<tauri::WebviewWindow, tauri::Error> {
    WebviewWindowBuilder::new(
        app,
        label,
        WebviewUrl::App(format!("index.html#/quick?w={label}").into()),
    )
    .title(ui_language::window_title("quick").unwrap_or("Collector"))
    // HTML5 拖拽事件不被 Tauri 的文件拖放层拦截（编辑器拖图入内）
    .disable_drag_drop_handler()
    // 高度是初始占位：前端 ResizeObserver 随内容自适应 setSize（窗口即面板）
    .inner_size(640.0, 180.0)
    .decorations(false)
    .resizable(true)
    .min_inner_size(360.0, 120.0)
    .always_on_top(true)
    .transparent(true)
    .shadow(true)
    .skip_taskbar(true)
    .visible(false)
    .build()
}

/// 隐藏中的 quick-x* = 预热备窗（多窗只用不藏：用完即 destroy，隐藏的必是
/// 预热件）——前端早已加载渲染完，show 即出。
#[cfg(desktop)]
fn prewarmed_quick(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    app.webview_windows()
        .into_values()
        .find(|w| w.label().starts_with("quick-x") && !w.is_visible().unwrap_or(true))
}

/// 下一个空闲多窗 label（跳过在用/已注册 opener 的）。
#[cfg(desktop)]
fn next_quick_x_label(app: &AppHandle) -> String {
    let st = app.state::<QuickWins>();
    let g = st.0.lock().unwrap();
    let mut n = 1u32;
    loop {
        let cand = format!("quick-x{n}");
        if !g.contains_key(&cand) && app.get_webview_window(&cand).is_none() {
            return cand;
        }
        n += 1;
    }
}

/// 备窗预热/回收（2026-10-14 用户需求「⌘N 有点慢——第一个 quick 窗出现时
/// 自动预建第二个隐藏窗，只在第一个窗隐藏时才销毁」）：备窗也是 ~120MB 的
/// WKWebView 进程，只在**常驻 quick 可见期间**存在——唤起时预建（首扇 ⌘N
/// 即取即显零等待），hide/闲置回收时一并销毁（多窗会话内由 spawn 自补，
/// QuickWins 非空不掺和）。
#[cfg(desktop)]
fn ensure_prewarmed(app: &AppHandle) {
    if app.state::<QuickWins>().0.lock().unwrap().is_empty() && prewarmed_quick(app).is_none() {
        let _ = build_quick_x(app, &next_quick_x_label(app));
    }
}

#[cfg(desktop)]
fn drop_prewarmed(app: &AppHandle) {
    if let Some(w) = prewarmed_quick(app) {
        let _ = w.destroy();
    }
}

/// 派生窗层叠位置：来源窗（from）外位置 + (26,26)，clamp 在来源窗所在屏内
/// （小屏 max<min 时钳回屏原点，clamp 要求 min<=max 否则 panic）。from 窗
/// 不存在/尺寸不可得 → None（调用方 center 兜底）。
#[cfg(desktop)]
fn stacked_pos(app: &AppHandle, from: &str) -> Option<(i32, i32)> {
    let f = app.get_webview_window(from)?;
    let (Ok(p), Ok(fs)) = (f.outer_position(), f.inner_size()) else {
        return None;
    };
    match f.current_monitor().ok().flatten() {
        Some(m) => {
            let ms = m.size();
            let mp = m.position();
            let max_x = (mp.x + ms.width as i32).saturating_sub(fs.width as i32 + 20).max(mp.x);
            let max_y = (mp.y + ms.height as i32).saturating_sub(fs.height as i32 + 20).max(mp.y);
            Some(((p.x + 26).clamp(mp.x, max_x), (p.y + 26).clamp(mp.y, max_y)))
        }
        None => Some((p.x + 26, p.y + 26)),
    }
}

/// ⌘N 派生新的快录窗（2026-10-09 多窗快录；同日用户实锤「必须要快」）：
/// **优先复用预热备窗**——冷创建要等 WebView 加载渲染（用户先见旧窗失焦
/// 半透明、过会儿才见新窗），预热件 show 即出零等待。备窗只在**多窗会话
/// 进行中**补（本次 spawn 前已有开着的派生窗）：首扇 ⌘N 冷创建一次，连续
/// 多窗仍有备窗秒开（2026-10-11 用户定调「不 3 常驻」——启动不预建、
/// 会话结束 close_quick_win 收回，日常挂机仅 main+quick 两窗）。位置在
/// 来源窗右下错开一层（层叠），显示后聚焦；返回 label。
#[cfg(desktop)]
#[tauri::command]
fn spawn_quick_win(app: AppHandle, from: String) -> Result<String, String> {
    let w = match prewarmed_quick(&app) {
        Some(w) => w,
        None => build_quick_x(&app, &next_quick_x_label(&app)).map_err(|e| e.to_string())?,
    };
    let label = w.label().to_string();
    // 多窗会话判定（insert 前）：已有开着的派生窗 = 用户在连续多窗工作流里
    let multi_session = !app.state::<QuickWins>().0.lock().unwrap().is_empty();
    // 层叠位置（stacked_pos）：来源窗外位置 + (26,26)，clamp 在来源窗所在屏内
    match stacked_pos(&app, &from) {
        Some((x, y)) => {
            let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
        }
        None => {
            let _ = w.center();
        }
    }
    app.state::<QuickWins>().0.lock().unwrap().insert(
        label.clone(),
        if from.is_empty() { "quick".into() } else { from },
    );
    let _ = w.show();
    let _ = w.set_focus();
    // 会话中补一个新备窗（隐藏后台加载，下次 ⌘N 即取即显）；首扇（无会话）
    // 不补——备窗不许在无人用多窗时常驻
    if multi_session && prewarmed_quick(&app).is_none() {
        let _ = build_quick_x(&app, &next_quick_x_label(&app));
    }
    // 在用窗集合变了：广播给各 quick 窗刷新切换入口（collector_b6e97de6）
    let _ = app.emit("quick-wins-changed", ());
    Ok(label)
}

/// 关闭派生快录窗（Esc / 保存完成 / 关闭按钮）：销毁 + 焦点落回派生它的旧窗
/// （旧窗不可见/已亡则不动焦点——交给系统）。常驻 quick 不走这里（hide_quick）。
///
/// `quiet`（2026-12-23 collector_17b46b03）：前端「先藏、等在途联网序列跑完再
/// 销毁」的延后关闭传 true——序列可能跑好几秒，用户早已切去别的 app，此刻把
/// opener 拉回前台就是抢焦点。quiet 下只在自家还有窗口握着焦点（用户仍在
/// app 内）时才归还；缺省（立即关闭）行为不变。
#[cfg(desktop)]
#[tauri::command]
fn close_quick_win(app: AppHandle, label: String, quiet: Option<bool>) {
    if label == "quick" || label == "main" {
        return;
    }
    let opener = app.state::<QuickWins>().0.lock().unwrap().remove(&label);
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.destroy();
    }
    // 多窗会话结束（最后一扇派生窗关闭）：收回预热备窗，回 main+quick 两窗
    // 常态（2026-10-11「不 3 常驻」配套）。锁先释放再 destroy，防窗口事件
    // 回调里重入 QuickWins 死锁。
    let session_over = app.state::<QuickWins>().0.lock().unwrap().is_empty();
    if session_over {
        if let Some(sp) = prewarmed_quick(&app) {
            let _ = sp.destroy();
        }
    }
    // 在用窗集合变了：广播给各 quick 窗刷新切换入口（collector_b6e97de6）
    let _ = app.emit("quick-wins-changed", ());
    let app_active = app
        .webview_windows()
        .into_values()
        .any(|w| w.is_focused().unwrap_or(false));
    if quiet.unwrap_or(false) && !app_active {
        return;
    }
    if let Some(op) = opener.and_then(|o| app.get_webview_window(&o)) {
        if op.is_visible().unwrap_or(false) {
            let _ = op.set_focus();
        }
    }
}

/// 多窗离焦隐藏（2026-11-12 collector_de6e3de4「quick 窗离焦后隐藏，多 quick
/// 窗也是这样」）：只 hide 不销毁——窗留在 QuickWins 表（头部切换入口仍可
/// 寻回，focus_quick_win 对隐藏窗等价唤起）；草稿窗 hide 后点草稿图标
/// open_draft_win 已存在即 show+focus。**不动焦点**（blur 场景用户焦点已在
/// 别的 app，绝不能像 close_quick_win 那样把 opener 拉回前台抢焦点）、不从
/// 表里移除、不收回预热备窗（多窗会话还在——窗只是藏了不是关了，显式
/// Esc/保存/关闭按钮才走销毁）。
#[cfg(desktop)]
#[tauri::command]
fn hide_quick_win(app: AppHandle, label: String) {
    if label == "quick" || label == "main" {
        return;
    }
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.hide();
    }
}

/// 打开专门的草稿窗（2026-11-08 collector_f2eae621「点击草稿图标，是要开
/// 一个新的 quick 窗，不是注入内容到当前 quick 窗！草稿窗是专门的，只有
/// 一个」）：label 固定 "quick-draft"——已存在（含被盖/失焦）则 show+focus
/// （全局单例，重复点图标不开第二扇）并广播 quick-draft-opened（前端把期间
/// 新暂存的草稿追加进窗）；不存在则冷创建（build_quick_x 同款配置——栈内容
/// 由前端 content 初始化整栈消费，窗只是壳）。不在 QuickWins 多窗会话表里
/// （非 ⌘N 派生流；close_quick_win 的 remove 对它天然空操作），但
/// list_quick_wins 存在即列（同常驻 quick——被盖住也要有寻回入口）。
#[cfg(desktop)]
#[tauri::command]
fn open_draft_win(app: AppHandle, from: String) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("quick-draft") {
        let _ = w.show();
        let _ = w.set_focus();
        // 已开窗收新暂存：前端监听本事件把栈内容追加进窗（冷建窗不经过——
        // content 初始化已整栈消费）
        let _ = app.emit("quick-draft-opened", ());
        return Ok(());
    }
    let w = build_quick_x(&app, "quick-draft").map_err(|e| e.to_string())?;
    let _ = w.set_title(ui_language::window_title("quick-draft").unwrap_or("Collector"));
    match stacked_pos(&app, &from) {
        Some((x, y)) => {
            let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
        }
        None => {
            let _ = w.center();
        }
    }
    let _ = w.show();
    let _ = w.set_focus();
    Ok(())
}

/// 在用快录窗清单（2026-11-06 collector_b6e97de6「quick 多窗保留切换入口」）：
/// 多窗全部 always_on_top + skip_taskbar——被新窗盖住的窗**没有任何系统级
/// 入口可寻回**（Dock/任务栏都没有）。前端 quick 窗头部据此渲染切换入口。
/// 成员 = QuickWins 里的派生窗（在用、可见）+ 常驻 quick（**存在即列**——
/// 2026-11-07 collector_99ff1771 修正：此前「可见才列」，用户关掉（=隐藏，
/// 非 destroy）常驻窗后清单掉到 1、剩余派生窗的层叠图标消失——藏着的
/// 常驻窗里有未存草稿，恰恰是最需要寻回的窗，切换入口不能随隐藏蒸发；
/// focus_quick_win 对隐藏窗等价正常唤起。性能模式关（默认）隐藏窗保活，
/// 窗存在 = 状态在；开了性能模式闲置 10 分钟 destroy 后 get 返回 None，
/// 自然从清单消失——不列死窗）。预热备窗不在 QuickWins 表里，天然不算。
/// 排序见 quick_label_rank。
#[cfg(desktop)]
#[tauri::command]
fn list_quick_wins(app: AppHandle) -> Vec<String> {
    let mut labels: Vec<String> = app
        .state::<QuickWins>()
        .0
        .lock()
        .unwrap()
        .keys()
        .cloned()
        .collect();
    if app.get_webview_window("quick").is_some() {
        labels.push("quick".into());
    }
    // 草稿窗同常驻 quick：存在即列（专门的窗被盖住也要有寻回入口；不在
    // QuickWins 表里，Esc 用完即 destroy，不存在自然从清单消失——同款
    // 「性能模式 destroy 后 get 返回 None」的自然下线口径）
    if app.get_webview_window("quick-draft").is_some() {
        labels.push("quick-draft".into());
    }
    labels.sort_by_key(|l| quick_label_rank(l));
    labels
}

/// 快录窗排序键：常驻 quick 最前（派生自它），quick-xN 按 N 数字序
/// （字典序会出 quick-x10 < quick-x2）。
#[cfg(desktop)]
fn quick_label_rank(label: &str) -> (u8, u32) {
    if label == "quick" {
        return (0, 0);
    }
    match label
        .strip_prefix("quick-x")
        .and_then(|n| n.parse::<u32>().ok())
    {
        Some(n) => (1, n),
        None => (1, u32::MAX),
    }
}

/// 切到指定快录窗（被盖住的窗的唯一寻回通道）：show + set_focus——目标窗
/// 都在 always_on_top 层，makeKeyAndOrderFront 把它提到本 app 同层最前即可
/// 盖过兄弟窗。顺带 show 兜住「列表刚过期、目标已被隐藏」的窄窗竞态（对
/// 常驻 quick 等价于正常唤起）。
///
/// 2026-11-21 collector_ed2b4233（「第二个窗输入一半 → 点回第一个窗 → 点层叠
/// 图标回不到输入到一半的窗口」）三处加固：
/// - `unminimize`：窗口若被系统最小化，单 show 不会还原（仍不可见）；
/// - `cancel_quick_idle`：切回的目标窗若刚被 blur 藏起来，闲置计时可能已在
///   走——唤起即取消，别让正在用的窗在 10 分钟后被回收；
/// - 末尾 `quick-wins-changed` 广播：show/hide 此前不发清单广播，被唤起的窗
///   前端状态停留在隐藏前的旧清单（Win 端点 chip 名单过期 → 再点切错窗）。
#[cfg(desktop)]
#[tauri::command]
fn focus_quick_win(app: AppHandle, label: String) {
    if !label.starts_with("quick") {
        return; // 只收快录窗，别当通用 focus 后门
    }
    cancel_quick_idle(&app);
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        // 各窗重拉在用清单（被唤起的窗尤其需要——它可能带着隐藏前的旧状态）
        let _ = app.emit("quick-wins-changed", ());
    }
}

// ── 待办浮窗（2026-10-19 用户需求「待办卡片也要支持右上角悬浮，隐藏主窗口，
//    像账户卡片项目的浮窗那样」）──
// 常驻小浮窗（label todo-float，前端 #/todo-float 渲染 TodoFloat）：不开主窗
// 一眼看到 agent 任务进展（进行中/待处理条目）。浮窗模式 = 主窗 hide + 浮窗
// show 常驻置顶；关闭（浮窗叉号/Esc/托盘 toggle）= 销毁浮窗 + 唤回主窗——
// 浮窗生命周期与主窗隐藏态绑定，关浮窗不能把用户晾在无窗口状态。
// 窗口配方 = quick 终案（2026-10-18「和账号卡片一样的浮窗」四轮收口）：
// 透明无边框 + shadow(true)（前端根容器零外边距，矩形阴影 = 面板阴影）+
// resizable(true) + min_inner_size（hover 边界出拉伸箭头）；高度由前端随
// 内容自适应 setSize（初始 420 占位）。

/// 构建待办浮窗（隐藏态；spawn_todo_float 显示）。
#[cfg(desktop)]
fn build_todo_float(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    WebviewWindowBuilder::new(
        app,
        "todo-float",
        WebviewUrl::App("index.html#/todo-float".into()),
    )
    .title(ui_language::window_title("todo-float").unwrap_or("Collector"))
    .inner_size(380.0, 420.0)
    .decorations(false)
    .resizable(true)
    // 手动 resize 下限：列表太窄标题全被截断，太矮失去「一眼看到进展」意义
    .min_inner_size(320.0, 120.0)
    .always_on_top(true)
    .transparent(true)
    .shadow(true)
    .visible(false)
    .skip_taskbar(true)
    .build()
}

/// 浮窗初始位置：主窗所在屏（查不到退回浮窗当前屏）右上角——右边留 16px、
/// 顶部留 40px（macOS 菜单栏之下，不叠到菜单栏/ notch）。只在创建时定位：
/// 用户拖过的位置窗口存活期间由系统保持，重开（销毁后再 spawn）回默认。
/// （2026-11-04 泛化为共用：todo-float 与 agent-float 同一落位。）
#[cfg(desktop)]
fn position_float_top_right(app: &AppHandle, w: &tauri::WebviewWindow) {
    let m = app
        .get_webview_window("main")
        .and_then(|mw| mw.current_monitor().ok().flatten())
        .or_else(|| w.current_monitor().ok().flatten());
    let Some(m) = m else {
        let _ = w.center();
        return;
    };
    let ms = m.size();
    let mp = m.position();
    let Ok(size) = w.outer_size() else {
        return;
    };
    let x = (mp.x + ms.width as i32).saturating_sub(size.width as i32 + 16);
    let y = mp.y + 40;
    let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
}

/// 待办浮窗目标（2026-11-20 collector_58077bfa 用户需求「在条目上点的悬浮
/// 只悬浮这个条目；顶部点的悬浮才显示全部」）：`Some(id)` = 只显示该条目
/// （条目卡片右上角 / 编辑弹窗入口）；`None` = 全部待办（顶栏/托盘入口）。
/// 浮窗销毁时清空（close_todo_float_impl），重开后默认回全量。
#[cfg(desktop)]
struct TodoFloatTarget(Mutex<Option<String>>);

/// 待办浮窗缩球态（2026-11-20 collector_8ab69f52 用户需求「允许临时缩成
/// 一个小球，半隐入屏幕，点击再展开。这样就不会干扰操作了」）：collapse
/// 时存缩球前的窗口矩形（物理 px，expand 还原尺寸），Some = 当前是球。
/// 位置不存——球可拖，展开按球**当前落点**就近展开（见 expand_todo_float_impl）。
/// 窗口销毁即失效（close_todo_float_impl 清空），重开回面板默认形态。
#[cfg(desktop)]
struct TodoFloatBall(Mutex<Option<(tauri::PhysicalPosition<i32>, tauri::PhysicalSize<u32>)>>);

/// 缩球直径（逻辑 px）：48 与前端球 UI 的 size-12 同值；半隐 = 露出一半 24px。
#[cfg(desktop)]
const TODO_BALL_L: f64 = 48.0;

/// 球贴边半隐落点：窗口中心靠哪侧水平边就贴哪侧（球心压在屏缘上，露出
/// 一半），纵向保持当前 y（clamp 进屏——顶部留 24px 不埋进菜单栏）。
/// 返回 (x, y, 是否贴右侧)。
#[cfg(desktop)]
fn todo_ball_tuck_pos(
    m: &tauri::Monitor,
    pos: tauri::PhysicalPosition<i32>,
    ball_p: i32,
) -> (i32, i32, bool) {
    let ms = m.size();
    let mp = m.position();
    let right = (pos.x + ball_p / 2) >= (mp.x + ms.width as i32 / 2);
    let x = if right {
        mp.x + ms.width as i32 - ball_p / 2
    } else {
        mp.x - ball_p / 2
    };
    let y_lo = mp.y + 24;
    let y_hi = mp.y + ms.height as i32 - ball_p;
    let y = pos.y.clamp(y_lo.min(y_hi), y_hi.max(y_lo));
    (x, y, right)
}

/// 关闭待办浮窗（命令/CloseRequested/托盘 toggle 共用）：销毁浮窗、不唤主窗。
/// 主窗。销毁而非 hide——浮窗是 ~120MB 的 WKWebView 进程，且常驻置顶没有
/// 「隐藏待命快速唤起」的诉求（重开 = 一次 webview 加载，可接受）。
#[cfg(desktop)]
fn close_todo_float_impl(app: &AppHandle) {
    // 叉号/托盘关闭只销毁浮窗，**不唤主窗**（2026-10-19 用户插话「点击叉号
    // 不要唤起主窗口」——唤回是「回到主窗口」按钮/托盘左键/Dock 的职责，
    // 关浮窗不打扰当前焦点；主窗隐藏时 app 缩回托盘，入口照常可达）
    if let Some(w) = app.get_webview_window("todo-float") {
        let _ = w.destroy();
    }
    // 目标过滤随窗口销毁归零：下次从顶栏/托盘打开 = 全部待办
    if let Ok(mut g) = app.state::<TodoFloatTarget>().0.lock() {
        *g = None;
    }
    // 缩球态同样随窗口销毁清空（prev 矩形只对存活窗口有意义）
    if let Ok(mut g) = app.state::<TodoFloatBall>().0.lock() {
        *g = None;
    }
}

/// 打开待办浮窗（主窗顶栏按钮/托盘菜单 = 全部；条目卡片/编辑弹窗 = 只该
/// 条目）：get-or-create + 显示聚焦 + 隐藏主窗。已存在的浮窗不重置位置
/// （用户拖过的位置保持，只在创建时定位）。
#[cfg(desktop)]
#[tauri::command]
fn spawn_todo_float(app: AppHandle, target: Option<String>) -> Result<(), String> {
    let existing = app.get_webview_window("todo-float");
    let fresh = existing.is_none();
    let w = match existing {
        Some(w) => w,
        None => {
            let w = build_todo_float(&app).map_err(|e| e.to_string())?;
            position_float_top_right(&app, &w);
            w
        }
    };
    // 目标过滤：记入 state（新建窗口前端挂载后 get_todo_float_target 拉取，
    // 规避首帧监听未挂的 emit 丢包）；已存在窗口再 emit 即时切换。**必须先
    // 写 state 再 emit**——前端事件回调与 getter 两路都收敛到同一值。
    if let Ok(mut g) = app.state::<TodoFloatTarget>().0.lock() {
        *g = target.clone();
    }
    // 缩球态下从入口再打开 = 展开回面板（2026-11-20）：用户意图是看列表，
    // 不是聚焦球——expand_todo_float_impl 只在球态时动作，面板态 no-op
    let was_ball = app
        .state::<TodoFloatBall>()
        .0
        .lock()
        .map(|g| g.is_some())
        .unwrap_or(false);
    if was_ball {
        expand_todo_float_impl(&app);
    }
    if !fresh {
        let _ = w.emit("todo-float-target", target);
        if was_ball {
            let _ = w.emit("todo-float-ball", false);
        }
    }
    let _ = w.show();
    // 主窗收起（浮窗模式的另一半）；Dock 隐藏偏好开启时同步收敛 policy
    //（与主窗 CloseRequested 藏托盘同款路径）
    if let Some(m) = app.get_webview_window("main") {
        let _ = m.hide();
        #[cfg(target_os = "macos")]
        apply_dock_policy(&app);
    }
    // 聚焦放在主窗 hide **之后**（2026-10-19 用户实锤「打开浮窗应该默认
    // 聚焦」）：先 focus 后 hide 会被主窗收起抢走——hide 后焦点落回浮窗
    let _ = w.set_focus();
    Ok(())
}

/// 关闭待办浮窗（浮窗叉号/Esc）：只销毁浮窗（主窗保持原状态，不唤起）。
#[cfg(desktop)]
#[tauri::command]
fn close_todo_float(app: AppHandle) {
    close_todo_float_impl(&app);
}

/// 读取当前待办浮窗目标过滤（前端挂载时拉取）：解决新建窗口 emit 早于
/// 监听注册的竞态。None = 全部待办。
#[cfg(desktop)]
#[tauri::command]
fn get_todo_float_target(app: AppHandle) -> Option<String> {
    app.state::<TodoFloatTarget>()
        .0
        .lock()
        .ok()
        .and_then(|g| g.clone())
}

/// 缩成小球（浮窗 header 按钮，2026-11-20）：存当前矩形 → 放宽 min +
/// 关 resizable（球不可拉伸）→ 缩 48×48 → 就近贴边半隐 → 通知前端切球
/// 形态。已是球态直接返回（prev 矩形不能被 48×48 覆盖丢失原尺寸）。
#[cfg(desktop)]
#[tauri::command]
fn collapse_todo_float(app: AppHandle) {
    let Some(w) = app.get_webview_window("todo-float") else {
        return;
    };
    let (Ok(pos), Ok(size)) = (w.outer_position(), w.outer_size()) else {
        return;
    };
    if let Ok(mut g) = app.state::<TodoFloatBall>().0.lock() {
        if g.is_some() {
            return;
        }
        *g = Some((pos, size));
    }
    let scale = w.scale_factor().unwrap_or(1.0);
    let ball_p = (TODO_BALL_L * scale).round() as i32;
    let _ = w.set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize::new(
        TODO_BALL_L, TODO_BALL_L,
    ))));
    let _ = w.set_resizable(false);
    let _ = w.set_size(tauri::PhysicalSize::new(ball_p as u32, ball_p as u32));
    if let Ok(Some(m)) = w.current_monitor() {
        let (x, y, _) = todo_ball_tuck_pos(&m, pos, ball_p);
        let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
    }
    let _ = w.emit("todo-float-ball", true);
}

/// 球被拖动后重新贴边（前端 drag-move-end 时调，2026-11-20）：按球当前
/// 落点就近贴边半隐——拖到哪一侧松手就吸到那一侧，纵向保持。非球态 no-op
/// （drag-move-end 是全窗口拖动共用信号，面板态拖动不响应）。
#[cfg(desktop)]
#[tauri::command]
fn tuck_todo_float(app: AppHandle) {
    let Some(w) = app.get_webview_window("todo-float") else {
        return;
    };
    let is_ball = app
        .state::<TodoFloatBall>()
        .0
        .lock()
        .map(|g| g.is_some())
        .unwrap_or(false);
    if !is_ball {
        return;
    }
    let (Ok(pos), Ok(Some(m))) = (w.outer_position(), w.current_monitor()) else {
        return;
    };
    let ball_p = (TODO_BALL_L * w.scale_factor().unwrap_or(1.0)).round() as i32;
    let (x, y, _) = todo_ball_tuck_pos(&m, pos, ball_p);
    let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
}

/// 展开回面板（球点击 / spawn 入口联动 / Esc）：还原 resizable/min/尺寸，
/// 位置按球**当前落点**就近展开——贴右球的展开面板右缘贴屏右缘（右侧留
/// 16px，同 position_float_top_right 初始落位口径），贴左球反之；纵向保持
/// 球的 y（顶部 clamp 留 40 菜单栏）。非球态 no-op。
#[cfg(desktop)]
fn expand_todo_float_impl(app: &AppHandle) {
    let Some(w) = app.get_webview_window("todo-float") else {
        return;
    };
    let prev = app
        .state::<TodoFloatBall>()
        .0
        .lock()
        .ok()
        .and_then(|mut g| g.take());
    let Some((_, prev_size)) = prev else {
        return;
    };
    let _ = w.set_resizable(true);
    let _ = w.set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize::new(
        320.0, 120.0,
    ))));
    let pw = (prev_size.width as i32).max(320); // 防御：宽度不小于还原后的 min
    let _ = w.set_size(prev_size);
    let (Ok(pos), Ok(scale)) = (w.outer_position(), w.scale_factor()) else {
        return;
    };
    let Ok(Some(m)) = w.current_monitor() else {
        return;
    };
    let ms = m.size();
    let mp = m.position();
    let ball_p = (TODO_BALL_L * scale).round() as i32;
    let right = (pos.x + ball_p / 2) >= (mp.x + ms.width as i32 / 2);
    let x = if right {
        mp.x + ms.width as i32 - pw - 16
    } else {
        mp.x + 16
    };
    let y_lo = mp.y + 40;
    let y = pos.y.clamp(y_lo, (mp.y + ms.height as i32 - 120).max(y_lo));
    let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
}

/// 展开命令（球点击/Esc）：expand + 通知前端切回面板形态。
#[cfg(desktop)]
#[tauri::command]
fn expand_todo_float(app: AppHandle) {
    expand_todo_float_impl(&app);
    if let Some(w) = app.get_webview_window("todo-float") {
        let _ = w.emit("todo-float-ball", false);
    }
}

/// 当前是否缩球态（前端挂载时拉取，同 get_todo_float_target 的防丢包模式）。
#[cfg(desktop)]
#[tauri::command]
fn is_todo_float_ball(app: AppHandle) -> bool {
    app.state::<TodoFloatBall>()
        .0
        .lock()
        .map(|g| g.is_some())
        .unwrap_or(false)
}

/// 浮窗点击条目（2026-10-19）：唤回主窗 + emit 定位事件——主窗 Main 监听
/// todo-open-item 后按 id 找条目进编辑弹窗（数据在主窗已有，浮窗只传 id）。
#[cfg(desktop)]
#[tauri::command]
fn open_todo_item(app: AppHandle, id: String) {
    show_main(&app);
    let _ = app.emit_to("main", "todo-open-item", id);
}

/// 浮窗「回到主窗口」按钮（2026-10-19 四项增强）：只唤回主窗，**浮窗保留
/// 继续悬浮**——常驻置顶是它的存在意义，不是关掉；关闭走 close_todo_float。
#[cfg(desktop)]
#[tauri::command]
fn focus_main(app: AppHandle) {
    // 「回到主窗口」（2026-10-19 用户定案「回到主窗口，浮窗留着过年？！」）：
    // 销毁浮窗 + 唤回主窗——与 accounts-cards 的 AppWindow 按钮同语义。
    // 只关浮窗不唤主窗的路径是叉号/Esc（close_todo_float_impl）。
    if let Some(w) = app.get_webview_window("todo-float") {
        let _ = w.destroy();
    }
    show_main(&app);
}

// ── Agent 回答浮窗（2026-11-04 collector_734fa2c5「Collector Agent 的回答
//    要悬浮到整个屏幕右上角！……之前的待办不是有浮窗嘛，就是类似那种」）──
// @collector 问答答案的独立置顶小窗（label agent-float，前端 #/agent-float
// 渲染 AgentFloat）。与 todo-float（常驻、显式入口、主窗收起模式）不同，
// 这是**通知型**浮窗：主窗 watcher（agent-chat-float.tsx）检测到处理中/
// 未读答案即 spawn（get-or-create + show，不抢焦点、不动主窗可见性）；
// 浮窗内内容清空自毁；手动关闭（叉号/Esc/系统关闭）带 suppress 语义——
// emit 主窗记时刻，只有更新的内容才再弹（防关了立刻回弹死循环）。
//
// ── 失焦隐入屏幕边缘（2026-11-20 collector_2fdca3a3「隐入屏幕边缘的时候，
//    能不能在屏幕上来一段移动动画？这样更有感觉」）──
// 用户**聚焦过**浮窗之后的失焦 = 注意力离开 → 浮窗带平移动画滑入屏幕缘
// 半隐（露 LIP 逻辑 px 把手，点击滑回）；从未聚焦过不隐入——通知型 spawn
// 不抢焦点（出现时必为失焦态），此刻隐入 = 用户永远看不到答案。与
// todo-float 缩球（手动、缩尺寸）不同：失焦自动、**纯平移不改尺寸**（pill/
// 展开的高度自适应与宽度测量不被打扰）。动画 = Rust 侧逐帧 set_position
// 插值（窗口移动在 OS 合成器层，WebView 内容整体跟随不重排）。

/// Agent 会话窗隐入态（窗口存活期有效；销毁重建随 close 清零）。
#[cfg(desktop)]
struct AgentFloatTuck(Mutex<AgentTuckState>);

#[cfg(desktop)]
#[derive(Default)]
struct AgentTuckState {
    /// 当前隐入态（true = 已滑出/滑出中）。
    tucked: bool,
    /// 本窗口生命周期内曾被聚焦过。
    ever_focused: bool,
    /// 隐入前窗口位置（滑回目标，物理 px）。tuck 时记；untuck 动画**自然
    /// 跑完**才清——中途反向（滑回途中又失焦再 tuck）不清，仍回原位。
    prev: Option<(i32, i32)>,
    /// 滑出贴右侧屏缘（false = 左侧）——前端把手渲染侧的依据（贴右缘滑出
    /// 露出的是窗口左侧，把手在左）。
    right: bool,
    /// 进行中的滑入/滑出动画（新动画 abort 旧的）。
    anim: Option<tauri::async_runtime::JoinHandle<()>>,
}

/// 隐入后屏内把手宽（逻辑 px）：可点 + 不碍事的最小存在感。
#[cfg(desktop)]
const AGENT_TUCK_LIP_L: f64 = 20.0;
/// 滑出时长（ms）：ease-in 加速离场，收势利落。
#[cfg(desktop)]
const AGENT_TUCK_MS: u64 = 300;
/// 滑回时长（ms）：项目统一曲线 cubic-bezier(0.22,1,0.36,1) 轻落感。
#[cfg(desktop)]
const AGENT_UNTUCK_MS: u64 = 380;

/// cubic-bezier 求值（与 CSS transition 的曲线参数同源）：x∈[0,1] → y。
/// 贝塞尔 x(t) 单调，二分参数 t 解 x(t)=x（24 轮二分到亚像素级）。
#[cfg(desktop)]
fn bezier_y(p1: (f64, f64), p2: (f64, f64), x: f64) -> f64 {
    let xt = |t: f64| {
        3.0 * (1.0 - t) * (1.0 - t) * t * p1.0 + 3.0 * (1.0 - t) * t * t * p2.0 + t * t * t
    };
    let yt = |t: f64| {
        3.0 * (1.0 - t) * (1.0 - t) * t * p1.1 + 3.0 * (1.0 - t) * t * t * p2.1 + t * t * t
    };
    let (mut lo, mut hi) = (0.0f64, 1.0f64);
    for _ in 0..24 {
        let mid = (lo + hi) / 2.0;
        if xt(mid) < x {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    yt((lo + hi) / 2.0)
}

/// 滑出侧屏缘外是否还有别的显示器（双屏滑出右缘 = 大半窗口悬到邻屏上，
/// 不是隐入是「跑去了另一屏」）：true = 该侧不可滑出（换对侧；两侧都堵的
/// 罕见夹缝场景保持右侧——agent-float 默认位在右上角，语义上就近）。
#[cfg(desktop)]
fn tuck_side_blocked(app: &AppHandle, m: &tauri::Monitor, right: bool) -> bool {
    let Ok(all) = app.available_monitors() else {
        return false;
    };
    let (mp, ms) = (m.position(), m.size());
    let edge = if right {
        mp.x + ms.width as i32
    } else {
        mp.x
    };
    all.iter().any(|o| {
        let (op, os) = (o.position(), o.size());
        if op.x == mp.x && op.y == mp.y && os.width == ms.width && os.height == ms.height {
            return false; // 同一块屏
        }
        let ox1 = op.x + os.width as i32;
        // 屏缘落在邻屏水平范围内（±8px 容差盖住「边界恰好相接」）
        edge > op.x - 8 && edge < ox1 + 8
    })
}

/// 启动平移动画：abort 旧动画 → 读当前位 → spawn 任务逐帧 set_position 插值
/// 到 to_x（y 不动；帧间隔 ~9ms 覆盖 60fps+）。outgoing=true 用加速离场曲线，
/// 反之项目统一轻落曲线。done_focus = 动画自然完成后聚焦（把手点击唤回的
/// 场景；watcher 自动唤回传 false 不抢焦点）。clear_prev = 完成后清 prev
/// （untuck 专属）。窗口销毁/失联逐帧检查静默退出。
#[cfg(desktop)]
fn start_agent_tuck_anim(
    app: &AppHandle,
    to_x: i32,
    ms: u64,
    outgoing: bool,
    done_focus: bool,
    clear_prev: bool,
) {
    let st = app.state::<AgentFloatTuck>();
    let mut g = st.0.lock().unwrap();
    if let Some(h) = g.anim.take() {
        h.abort();
    }
    let Some(w) = app.get_webview_window("agent-float") else {
        return;
    };
    let Ok(pos) = w.outer_position() else {
        return;
    };
    let (from_x, y) = (pos.x, pos.y);
    let app2 = app.clone();
    let h = tauri::async_runtime::spawn(async move {
        let start = std::time::Instant::now();
        let dur = std::time::Duration::from_millis(ms);
        loop {
            let Some(w) = app2.get_webview_window("agent-float") else {
                break;
            };
            let el = start.elapsed();
            if el >= dur {
                let _ = w.set_position(tauri::PhysicalPosition::new(to_x, y));
                break;
            }
            let t = el.as_secs_f64() / dur.as_secs_f64();
            let e = if outgoing {
                bezier_y((0.4, 0.0), (1.0, 1.0), t)
            } else {
                bezier_y((0.22, 1.0), (0.36, 1.0), t)
            };
            let x = from_x as f64 + (to_x as f64 - from_x as f64) * e;
            let _ = w.set_position(tauri::PhysicalPosition::new(x.round() as i32, y));
            tokio::time::sleep(std::time::Duration::from_millis(9)).await;
        }
        if done_focus {
            if let Some(w) = app2.get_webview_window("agent-float") {
                let _ = w.set_focus();
            }
        }
        if clear_prev {
            if let Ok(mut g) = app2.state::<AgentFloatTuck>().0.lock() {
                g.prev = None;
            }
        }
        if let Some(w) = app2.get_webview_window("agent-float") {
            if let (Ok(size), Ok(pos)) = (w.outer_size(), w.outer_position()) {
                eprintln!(
                    "[agent-float] anim done: settled at ({},{}) size {}x{}",
                    pos.x, pos.y, size.width, size.height
                );
            }
        }
    });
    g.anim = Some(h);
}

/// 失焦隐入（agent_float_focus 的失焦下降沿调）：就近侧滑出屏缘半隐（露
/// LIP 把手，y 保持）。已是隐入态 no-op（prev 不被半路位置覆盖）。
#[cfg(desktop)]
fn tuck_agent_float_impl(app: &AppHandle) {
    let Some(w) = app.get_webview_window("agent-float") else {
        return;
    };
    let (Ok(pos), Ok(size), Ok(Some(m))) =
        (w.outer_position(), w.outer_size(), w.current_monitor())
    else {
        return;
    };
    let scale = w.scale_factor().unwrap_or(1.0);
    let lip = (AGENT_TUCK_LIP_L * scale).round() as i32;
    let (mp, ms) = (m.position(), m.size());
    let mut right = (pos.x + size.width as i32 / 2) >= (mp.x + ms.width as i32 / 2);
    if tuck_side_blocked(app, &m, right) {
        right = !right; // 滑出侧悬邻屏：换对侧（两侧都堵的夹缝场景不再翻回）
    }
    let to_x = if right {
        mp.x + ms.width as i32 - lip // 右缘：窗口左缘停在「屏右缘 - lip」
    } else {
        mp.x - size.width as i32 + lip // 左缘：窗口右缘探入屏内 lip
    };
    {
        let st = app.state::<AgentFloatTuck>();
        let mut g = st.0.lock().unwrap();
        if g.tucked {
            return;
        }
        g.tucked = true;
        g.right = right;
        if g.prev.is_none() {
            g.prev = Some((pos.x, pos.y));
        }
    }
    let _ = w.emit(
        "agent-float-tuck",
        serde_json::json!({ "tucked": true, "right": right }),
    );
    eprintln!(
        "[agent-float] tuck: ({},{}) -> x={} ({}缘, {}ms)",
        pos.x, pos.y, to_x, if right { "右" } else { "左" }, AGENT_TUCK_MS
    );
    start_agent_tuck_anim(app, to_x, AGENT_TUCK_MS, true, false, false);
}

/// 唤回（把手点击 / 聚焦事件 / watcher 新内容 spawn 联动）：滑回 prev（异常
/// 无 prev 时贴当前屏右缘 16px 兜底——position_float_top_right 口径）。
/// focus=false 为通知型自动唤回（watcher 联动——用户可能正在别处打字，
/// 不抢焦点）。非隐入态 no-op。
#[cfg(desktop)]
fn untuck_agent_float_impl(app: &AppHandle, focus: bool) {
    {
        let st = app.state::<AgentFloatTuck>();
        let mut g = st.0.lock().unwrap();
        if !g.tucked {
            return;
        }
        g.tucked = false;
    }
    let Some(w) = app.get_webview_window("agent-float") else {
        return;
    };
    let _ = w.emit("agent-float-tuck", serde_json::json!({ "tucked": false }));
    let (Ok(pos), Ok(size)) = (w.outer_position(), w.outer_size()) else {
        return;
    };
    let back_x = {
        let st = app.state::<AgentFloatTuck>();
        let g = st.0.lock().unwrap();
        g.prev.map(|p| p.0).unwrap_or_else(|| {
            match w.current_monitor() {
                Ok(Some(m)) => {
                    m.position().x + m.size().width as i32 - size.width as i32 - 16
                }
                _ => pos.x,
            }
        })
    };
    eprintln!(
        "[agent-float] untuck: ({},{}) -> x={} ({}ms{})",
        pos.x,
        pos.y,
        back_x,
        AGENT_UNTUCK_MS,
        if focus { ", focus" } else { "" }
    );
    start_agent_tuck_anim(app, back_x, AGENT_UNTUCK_MS, false, focus, true);
}

/// dev 自测序列（cfg(debug_assertions) + COLLECTOR_AF_SELFTEST=1 双门，release
/// 完全不含；2026-11-20 collector_2fdca3a3 验证用——宿主无屏幕录制/AX 权限，
/// 且 dev 前端数据面（登录票/中转）不可靠，watcher 链不稳定）：自建
/// agent-float 窗口后**直接驱动 tuck/untuck impl**（平移动画与几何的核心
/// 交付面），每步打印窗口存活与几何。前端空内容自毁会把窗口关掉——每步
/// 存活检查，被关即重建续跑。Focused 事件路由（ever_focused 门控 + 真实
/// 焦点流动）不在本序列覆盖，留装机版真机验证。
#[cfg(all(debug_assertions, desktop))]
fn agent_float_selftest(app: AppHandle) {
    static RAN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if std::env::var("COLLECTOR_AF_SELFTEST").ok().as_deref() != Some("1") {
        return;
    }
    if RAN.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
        let ensure = |app: &AppHandle| -> bool {
            if let Some(w) = app.get_webview_window("agent-float") {
                let _ = w.show();
                return true;
            }
            match build_agent_float(app) {
                Ok(w) => {
                    position_float_top_right(app, &w);
                    let _ = w.show();
                    eprintln!("[af-selftest] window created + shown");
                    true
                }
                Err(e) => {
                    eprintln!("[af-selftest] build 失败: {e}");
                    false
                }
            }
        };
        let alive = |app: &AppHandle, tag: &str| {
            let ok = app.get_webview_window("agent-float").is_some();
            eprintln!("[af-selftest] {tag}: window {}", if ok { "alive" } else { "gone" });
            ok
        };
        if !ensure(&app) {
            return;
        }
        // 步1：等 webview 起来 → tuck 滑出（300ms 动画）
        tokio::time::sleep(std::time::Duration::from_millis(2500)).await;
        if !alive(&app, "pre-tuck") {
            ensure(&app);
            tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
        }
        eprintln!("[af-selftest] step1 tuck（滑出屏缘动画）");
        tuck_agent_float_impl(&app);
        tokio::time::sleep(std::time::Duration::from_millis(2000)).await;
        // 步2：几何验证（应半隐：窗口 x = 屏右缘 - lip 附近）+ untuck 滑回
        if let Some(w) = app.get_webview_window("agent-float") {
            if let (Ok(p), Ok(s)) = (w.outer_position(), w.outer_size()) {
                eprintln!("[af-selftest] tucked pos=({},{}) size={}x{}", p.x, p.y, s.width, s.height);
            }
        } else {
            eprintln!("[af-selftest] 窗口在 tuck 后消失（前端自毁）——重建后重验 untuck");
            ensure(&app);
            tuck_agent_float_impl(&app);
            tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
        }
        eprintln!("[af-selftest] step2 untuck（滑回原位动画）");
        untuck_agent_float_impl(&app, false);
        tokio::time::sleep(std::time::Duration::from_millis(2000)).await;
        if let Some(w) = app.get_webview_window("agent-float") {
            if let (Ok(p), Ok(s)) = (w.outer_position(), w.outer_size()) {
                eprintln!("[af-selftest] untucked pos=({},{}) size={}x{}", p.x, p.y, s.width, s.height);
            }
        }
        eprintln!("[af-selftest] done");
        // 收尾：销毁自测窗口（不给 dev 环境留孤儿）
        if let Some(w) = app.get_webview_window("agent-float") {
            let _ = w.destroy();
            if let Ok(mut g) = app.state::<AgentFloatTuck>().0.lock() {
                if let Some(h) = g.anim.take() {
                    h.abort();
                }
                *g = AgentTuckState::default();
            }
        }
    });
}

/// agent-float 焦点路由（Builder on_window_event 的 Focused 分支调）：
/// 聚焦 = 记 ever_focused + 隐入态顺手唤回（点半隐把手系统先给焦点，动画
/// 随后到位）；失焦 = 聚焦过的窗口才隐入（通知型 spawn 出现时必失焦，不隐）。
#[cfg(desktop)]
fn agent_float_focus(app: &AppHandle, focused: bool) {
    let (mark, tucked) = {
        let st = app.state::<AgentFloatTuck>();
        let mut g = st.0.lock().unwrap();
        if focused {
            g.ever_focused = true;
        }
        (focused && g.tucked, !focused && g.ever_focused && !g.tucked)
    };
    if mark {
        untuck_agent_float_impl(app, true);
    } else if tucked {
        tuck_agent_float_impl(app);
    }
}

/// 唤回命令（前端把手点击）：滑回 + 聚焦（Focused(true) 路径幂等先行，
/// 这里兜底点击未聚焦的边角）。
#[cfg(desktop)]
#[tauri::command]
fn untuck_agent_float(app: AppHandle) {
    untuck_agent_float_impl(&app, true);
}

/// 当前隐入态（前端挂载拉取——emit 早于监听注册的防丢包，get_todo_float_
/// target 同款模式；dev HMR 后 Rust 态仍在，前端重挂也要能对齐）。
#[cfg(desktop)]
#[tauri::command]
fn is_agent_float_tucked(app: AppHandle) -> serde_json::Value {
    let st = app.state::<AgentFloatTuck>();
    let g = st.0.lock().unwrap();
    serde_json::json!({ "tucked": g.tucked, "right": g.right })
}

/// 构建 Agent 回答浮窗（隐藏态；spawn_agent_float 显示）。窗口配方 =
/// todo-float 同款（quick 终案）：透明无边框 + shadow + 置顶 + skip_taskbar；
/// 高度由前端随内容自适应 setSize（初始 200 占位）。最小尺寸放到 pill 级
/// （2026-11-04 collector_82cd2e58 处理中收敛小 pill、宽随内容 ~190×32——
/// 原 340×120 的 min 会卡住收窄）。
#[cfg(desktop)]
fn build_agent_float(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    WebviewWindowBuilder::new(
        app,
        "agent-float",
        WebviewUrl::App("index.html#/agent-float".into()),
    )
    .title(ui_language::window_title("agent-float").unwrap_or("Collector"))
    .inner_size(420.0, 200.0)
    .decorations(false)
    .resizable(true)
    .min_inner_size(160.0, 28.0)
    .always_on_top(true)
    .transparent(true)
    .shadow(true)
    .visible(false)
    .skip_taskbar(true)
    .build()
}

/// 关闭 Agent 回答浮窗：销毁（同 todo-float 口径——~120MB WKWebView 进程无
/// 「隐藏待命」诉求，重开 = 一次 webview 加载）。suppress=true（手动关闭）时
/// emit 主窗 watcher 记抑制时刻——内容清空的自然退场（suppress=false）不记。
/// 隐入态随窗口销毁清零（ever_focused/tucked/prev 随新窗口重来）。
#[cfg(desktop)]
fn close_agent_float_impl(app: &AppHandle, suppress: bool) {
    if let Some(w) = app.get_webview_window("agent-float") {
        let _ = w.destroy();
    }
    if let Ok(mut g) = app.state::<AgentFloatTuck>().0.lock() {
        if let Some(h) = g.anim.take() {
            h.abort();
        }
        *g = AgentTuckState::default();
    }
    if suppress {
        let _ = app.emit_to("main", "agent-float-suppressed", ());
    }
}

/// 打开 Agent 回答浮窗（主窗 watcher 调用）：get-or-create + 主窗屏右上角
/// 定位 + show。**不 set_focus**（通知型——用户可能正在别处打字，抢焦点是
/// 打扰；常驻置顶本身就可见，想交互点它一下自然聚焦）、**不隐藏主窗**
///（todo-float 是「主窗收起」模式，这里是叠加通知，主窗状态不动）。
#[cfg(desktop)]
#[tauri::command]
fn spawn_agent_float(app: AppHandle) -> Result<(), String> {
    let w = match app.get_webview_window("agent-float") {
        Some(w) => w,
        None => {
            let w = build_agent_float(&app).map_err(|e| e.to_string())?;
            position_float_top_right(&app, &w);
            // 浮窗几何观测（2026-11-04 collector_e2a04284「右侧内容被截断，
            // 隐入右侧屏幕内」排障沉淀，低频创建路径留一条）：定位即记输入；
            // 2s 后回读实际几何（前端高度自适应 setSize 已跑完），右缘越屏
            // （pos.x + size.width > 屏幕右缘）当场可见。
            if let (Ok(size), Ok(pos)) = (w.outer_size(), w.outer_position()) {
                eprintln!("[agent-float] spawn at ({},{}) size {}x{}", pos.x, pos.y, size.width, size.height);
            }
            let w2 = w.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(2000)).await;
                if let (Ok(size), Ok(pos)) = (w2.outer_size(), w2.outer_position()) {
                    eprintln!("[agent-float] settled at ({},{}) size {}x{}", pos.x, pos.y, size.width, size.height);
                }
            });
            w
        }
    };
    let _ = w.show();
    // 隐入态下新内容到达（watcher 按 latestAt 前进重 spawn，2026-11-20）：
    // 自动唤回滑入屏内——通知不漏；不抢焦点（通知型语义，用户可能在打字）
    {
        let st = app.state::<AgentFloatTuck>();
        let tucked = st.0.lock().map(|g| g.tucked).unwrap_or(false);
        if tucked {
            untuck_agent_float_impl(&app, false);
        }
    }
    Ok(())
}

/// 关闭 Agent 回答浮窗（浮窗叉号/Esc=suppress:true；内容清空自毁=false）。
#[cfg(desktop)]
#[tauri::command]
fn close_agent_float(app: AppHandle, suppress: Option<bool>) {
    close_agent_float_impl(&app, suppress.unwrap_or(false));
}

/// 浮窗点「打开条目」（2026-11-04）：唤回主窗 + emit 定位事件——主窗 Main
/// 监听 agent-open-item 后按 id 优先在自己全集找（新鲜行），找不到用浮窗
/// 快照 item 兜底（问答条目被 agent resolve 后不在主窗活跃/已解决条件订阅
/// 里，快照兜底让「点了没用」不再发生）。payload 前端组好透传。
#[cfg(desktop)]
#[tauri::command]
fn open_agent_item(app: AppHandle, payload: serde_json::Value) {
    show_main(&app);
    let _ = app.emit_to("main", "agent-open-item", payload);
}

// ── 全局 toast 浮窗（2026-11-07 collector_b5fe21d1「quick 窗的输入如果触
//    发了 toast，那不要放到 quick 窗内，应该放到屏幕右上角。专门做一个全
//    局性的 toast 渠道吧……用浮窗来做，黑底白字那种，做好看一点」）──
// quick 窗（含 ⌘N 派生多窗）内触发的 toast 不再弹在 quick 窗内——保存即
// 关窗，窗内 toast 根本看不见（quick-capture「已存草稿」注释的老问题）。
// 前端 lib/quick-toast-relay.ts 把本窗一切 sonner 调用转发到 pop_toast，
// 由本浮窗显示：屏幕右上角、黑底白字、通知型配方 = agent-float（show 不
// 抢焦点、不动主窗、skip_taskbar）。比 agent-float 更轻：无交互（无叉号
// 无拖拽，TTL 自动退场）、内容清空即 hide；hide 保活换热路径秒出，120s
// 无新 toast 销毁回收 WKWebView 内存（下次冷建重载，可接受）。

/// 一条 toast 消息（emit payload / ready 补发共用形状）。
#[cfg(desktop)]
#[derive(Clone, serde::Serialize)]
struct ToastMsg {
    id: u64,
    kind: String,
    text: String,
}

/// 待补发环形队列：冷建窗口监听器未挂时 emit 会丢（agent-float/opened-file
/// 同款双触发问题），前端挂载完成即 toast_float_ready 拉取 30s 内的补发。
#[cfg(desktop)]
static TOAST_RING: Mutex<Vec<(ToastMsg, i64)>> = Mutex::new(Vec::new());
#[cfg(desktop)]
static TOAST_NEXT_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
/// 兜底 hide（6.5s：前端退场/hide 逻辑失灵时窗口不永挂）与闲置销毁
///（120s 无新 toast：回收 hide 态浮窗的 WKWebView 进程）。
#[cfg(desktop)]
static TOAST_HIDE_GUARD: Mutex<Option<tauri::async_runtime::JoinHandle<()>>> = Mutex::new(None);
#[cfg(desktop)]
static TOAST_IDLE_GUARD: Mutex<Option<tauri::async_runtime::JoinHandle<()>>> = Mutex::new(None);

/// 构建 toast 浮窗（隐藏态；pop_toast 显示）。窗口配方 = agent-float 通知型
/// 简化版：透明无边框 + shadow + 置顶 + skip_taskbar + focused(false)（通知
/// 不能抢用户焦点）；不可拖不可调（resizable(false)——位置恒右上角由 Rust
/// 维护，宽高由前端随内容上报 resize_toast_float）。
#[cfg(desktop)]
fn build_toast_float(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    WebviewWindowBuilder::new(
        app,
        "toast-float",
        WebviewUrl::App("index.html#/toast-float".into()),
    )
    .title(ui_language::window_title("toast-float").unwrap_or("Collector"))
    .inner_size(320.0, 44.0)
    .decorations(false)
    .resizable(false)
    .always_on_top(true)
    .transparent(true)
    .shadow(true)
    .visible(false)
    .skip_taskbar(true)
    .focused(false)
    .build()
}

/// 重置 guard timer（旧任务 abort；到点执行 act——闭包经 fn 指针保持简单）。
#[cfg(desktop)]
fn arm_toast_guard(
    slot: &'static Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    app: &AppHandle,
    ms: u64,
    act: fn(&AppHandle),
) {
    if let Some(h) = slot.lock().unwrap().take() {
        h.abort();
    }
    let app = app.clone();
    let h = tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
        act(&app);
    });
    *slot.lock().unwrap() = Some(h);
}

#[cfg(desktop)]
fn toast_guard_hide(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("toast-float") {
        let _ = w.hide();
    }
}

#[cfg(desktop)]
fn toast_guard_destroy(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("toast-float") {
        let _ = w.destroy();
    }
}

/// 弹一条全局 toast（quick 窗 relay / 任意窗口 invoke 共用）：入 ring →
/// get-or-create（隐藏态建）→ 贴主窗屏右上角 → show（不聚焦）→ emit。
/// 冷建窗口监听器未挂由 ready 补发兜底；hide/销毁 guard 每次 pop 重置。
#[cfg(desktop)]
#[tauri::command]
fn pop_toast(app: AppHandle, text: String, kind: Option<String>) {
    let msg = ToastMsg {
        id: TOAST_NEXT_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
        kind: kind.unwrap_or_else(|| "info".into()),
        text,
    };
    {
        let mut ring = TOAST_RING.lock().unwrap();
        let now = chrono_now_ms();
        ring.retain(|(_, at)| now - *at < 30_000);
        ring.push((msg.clone(), now));
        let len = ring.len();
        if len > 8 {
            ring.drain(0..len - 8);
        }
    }
    let w = match app.get_webview_window("toast-float") {
        Some(w) => w,
        None => {
            let w = match build_toast_float(&app) {
                Ok(w) => w,
                Err(e) => {
                    eprintln!("[toast-float] build failed: {e}");
                    return;
                }
            };
            position_float_top_right(&app, &w);
            w
        }
    };
    let _ = w.show();
    eprintln!("[toast-float] pop id={} kind={}", msg.id, msg.kind);
    let _ = app.emit_to("toast-float", "toast-float-pop", msg);
    arm_toast_guard(&TOAST_HIDE_GUARD, &app, 6_500, toast_guard_hide);
    arm_toast_guard(&TOAST_IDLE_GUARD, &app, 120_000, toast_guard_destroy);
}

/// 前端内容尺寸变化上报：窗口贴内容 setSize（左上锚会漂右缘，setSize 后
/// 按**期望尺寸**重贴屏幕右上角——不等 outer_size 回读，避免异步旧值）。
#[cfg(desktop)]
#[tauri::command]
fn resize_toast_float(app: AppHandle, w: f64, h: f64) {
    let Some(win) = app.get_webview_window("toast-float") else {
        return;
    };
    let w = w.clamp(120.0, 420.0);
    let h = h.clamp(28.0, 340.0);
    // 前端渲染后才会到此（内容体测量上报）——链路联调/排障的唯一可见信号
    eprintln!("[toast-float] size {w}x{h}");
    let _ = win.set_size(tauri::LogicalSize::new(w, h));
    // 右上角重贴（position_float_top_right 读窗口当前 outer_size——set_size
    // 在 macOS 同步生效，读到的是新值；读不到就退回当前屏居中，无伤大雅）
    position_float_top_right(&app, &win);
}

/// 内容清空（全部退场）→ 隐藏浮窗（保活 120s 等下一条；guard 兜底销毁）。
#[cfg(desktop)]
#[tauri::command]
fn hide_toast_float(app: AppHandle) {
    if let Some(w) = app.get_webview_window("toast-float") {
        let _ = w.hide();
        eprintln!("[toast-float] hidden (frontend drained)");
    }
}

/// 浮窗前端挂载完成：拉取 30s 内的补发（冷建时 emit 早于监听器的兜底）。
#[cfg(desktop)]
#[tauri::command]
fn toast_float_ready() -> Vec<ToastMsg> {
    let ring = TOAST_RING.lock().unwrap();
    let now = chrono_now_ms();
    ring.iter()
        .filter(|(_, at)| now - *at < 30_000)
        .map(|(m, _)| m.clone())
        .collect()
}

/// 毫秒时间戳（ring 过期判定用；app 现有 chrono 依赖直接取）。
#[cfg(desktop)]
fn chrono_now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 查 Option / Space 的**物理按键**按下状态（quick 语音 push-to-talk 的
/// 可靠信号源，2026-10-08 桌面实锤「键盘事件链从未工作」）。根因：全局
/// 快捷键（Carbon hotkey）消费 ⌥Space 的 keydown，keyup 派发时窗口焦点
/// 未必已切到 quick——WebView 键盘事件在真机上等不到。CGEventSourceKeyState
/// 直接查硬件状态：不依赖焦点、不被快捷键拦截、只读无辅助功能权限要求。
/// kVK_Option = 0x3A(58)、kVK_Space = 49；state 0 =
/// kCGEventSourceStateCombinedSessionState。前端唤起后 60ms 轮询。
#[cfg(target_os = "macos")]
#[tauri::command]
fn modifier_state() -> serde_json::Value {
    // CGEventSourceKeyState(CGEventSourceStateID /*CFIndex*/, CGKeyCode /*u16*/) -> Boolean /*u8*/
    extern "C" {
        fn CGEventSourceKeyState(state: isize, key: u16) -> u8;
    }
    unsafe {
        serde_json::json!({
            "option": CGEventSourceKeyState(0, 58) != 0,
            "space": CGEventSourceKeyState(0, 49) != 0,
        })
    }
}

// Windows：GetAsyncKeyState 读物理按键（同 macOS 的设计目标——全局快捷键
// 消费了 keydown、WebView 等不到 keyup，必须直接查硬件状态）。Windows
// 的唤起键是 Alt+Space（见 setup 的默认注册，2026-11-04 起；旧默认
// Ctrl+Alt+Space），所以 "option" 槽位
// 语义 = 「按住修饰键说」：Ctrl 或 Alt 任一按着即算。
#[cfg(target_os = "windows")]
#[link(name = "user32")]
extern "system" {
    // GetAsyncKeyState(virtual_key: i32) -> i16（最高位 = 当前按下）
    fn GetAsyncKeyState(v_key: i32) -> i16;
}

#[cfg(target_os = "windows")]
#[tauri::command]
fn modifier_state() -> serde_json::Value {
    // VK_CONTROL=0x11 / VK_MENU=0x12 / VK_SPACE=0x20；返回值最高位 = 当前按下
    unsafe {
        serde_json::json!({
            "option": GetAsyncKeyState(0x11) < 0 || GetAsyncKeyState(0x12) < 0,
            "space": GetAsyncKeyState(0x20) < 0,
        })
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
#[tauri::command]
fn modifier_state() -> serde_json::Value {
    // 其他桌面平台未适配：恒 false（前端退化为键盘事件链）
    serde_json::json!({ "option": false, "space": false })
}

/// 手动窗口拖动（2026-10-24 collector_c3229cee 终修「首次拖动快速右移一下
/// 不跟手」）。根因：tao drag_window 在 currentEvent 已是 mouseMoved 时合成
/// mousedown，location 传 `NSEvent::mouseLocation`（屏幕全局坐标），而
/// `mouseEventWithType:location:` 期望**窗口坐标系**——锚点错位窗口跳变；
/// IPC 越冷（窗口刚建）越必现。上游 0.37.2 仍未修，绕开 startDragging：
/// 后台线程 8ms 轮询 CGEventGetLocation 平移窗口（tauri set_position 内部
/// 派发主线程，本 command 无主线程要求），CGEventSourceButtonState 查左键
/// 松开即止（modifier_state 同款 CG extern 先例）。CG 坐标 = 全局左上原点
/// point 单位（与 tauri top-left 同系同号，delta 直加；物理像素换算走
/// scale_factor）。
#[cfg(target_os = "macos")]
#[tauri::command]
fn drag_move_start(window: tauri::WebviewWindow) {
    use std::sync::atomic::{AtomicBool, Ordering};
    static DRAG_ACTIVE: AtomicBool = AtomicBool::new(false);
    if DRAG_ACTIVE.swap(true, Ordering::SeqCst) {
        return; // 防重入（按住中重复 mousedown）
    }
    #[repr(C)]
    struct CGPoint {
        x: f64,
        y: f64,
    }
    extern "C" {
        fn CGEventCreate(source: *const core::ffi::c_void) -> *mut core::ffi::c_void;
        fn CGEventGetLocation(event: *const core::ffi::c_void) -> CGPoint;
        fn CGEventSourceButtonState(state: isize, button: isize) -> u8;
        fn CFRelease(cf: *mut core::ffi::c_void);
    }
    let (origin0, start, scale) = unsafe {
        let ev = CGEventCreate(std::ptr::null());
        if ev.is_null() {
            DRAG_ACTIVE.store(false, Ordering::SeqCst);
            return;
        }
        let p = CGEventGetLocation(ev);
        CFRelease(ev);
        let origin = window.outer_position().ok();
        let scale = window.scale_factor().unwrap_or(1.0);
        (origin, p, scale)
    };
    let Some(origin0) = origin0 else {
        DRAG_ACTIVE.store(false, Ordering::SeqCst);
        return;
    };
    std::thread::spawn(move || {
        // 30s 上限兜底（窗口失焦丢 up 事件等极端场景）
        for _ in 0..3750u32 {
            std::thread::sleep(std::time::Duration::from_millis(8));
            unsafe {
                let ev = CGEventCreate(std::ptr::null());
                if !ev.is_null() {
                    let cur = CGEventGetLocation(ev);
                    CFRelease(ev);
                    // CG delta（point）→ 物理像素（top-left 系同号直加）
                    let _ = window.set_position(tauri::PhysicalPosition::new(
                        origin0.x as f64 + (cur.x - start.x) * scale,
                        origin0.y as f64 + (cur.y - start.y) * scale,
                    ));
                }
                // 左键（button 0）松开即止——state 0 = CombinedSessionState
                if CGEventSourceButtonState(0, 0) == 0 {
                    // 拖动结束通知前端（2026-10-25 collector_abdada61：quick 窗
                    // 高度自适应的拖动 hold 只靠 webview mouseup 复位，鼠标在
                    // 窗口外松开时 mouseup 丢失 → hold 卡死 → 高度永久固定。
                    // CG 按钮状态是全局探测不受此限——可靠结束信号）
                    let _ = window.emit("drag-move-end", ());
                    break;
                }
            }
        }
        DRAG_ACTIVE.store(false, Ordering::SeqCst);
    });
}

/// Windows：原生窗口拖动（tao 的 start_dragging 走 ReleaseCapture +
/// WM_NCLBUTTONDOWN(HTCAPTION)，锚点由系统窗口管理器接管）——没有 macOS
/// 那条「currentEvent 已是 mouseMoved 时合成 mousedown 坐标错位」的病灶，
/// 不需要 CG 轮询那套。start_dragging 在松手（拖动结束）后才返回，返回即
/// 补发 drag-move-end（前端高度自适应 hold 的可靠结束信号，语义与 macOS
/// 版一致）。
#[cfg(target_os = "windows")]
#[tauri::command]
fn drag_move_start(window: tauri::WebviewWindow) {
    let _ = window.start_dragging();
    let _ = window.emit("drag-move-end", ());
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
#[tauri::command]
fn drag_move_start(_window: tauri::WebviewWindow) {
    // 其他桌面平台未适配手动拖动：no-op，保证 invoke 面跨平台一致
}

/// 前端错误/rejection 转发到 stdout（终端跑二进制时直接可见——release 包无
/// devtools 时的调试通道；也供自动化测试消费）。
#[tauri::command]
fn web_log(level: String, msg: String) {
    println!("[web:{level}] {msg}");
}

// ── Android 悬浮球快捷捕获（文件 IPC，与 FloatingBallService 通信）──
// 通信契约（cacheDir 下三个文件，Service 写 Kotlin 侧、前端经这些 command 读）：
//   ball.flag            "on"/"off"  悬浮球开关（前端 fs 插件写，Service 监听）
//   open-quick.flag      存在即待唤起（Service 写，前端读到即删）
//   pending-screenshot.png  最近系统截图字节（Service 复制，前端读到后另调 consume 删）
//   pending-screenshot.at   截图时刻 epoch ms（Service 随图同写；前端判「最近 30s 才自动插入」）

/// 悬浮球点击后的唤起标记：读到即删（单次语义）。前端 mount/visibilitychange/
/// focus 时轮询，true = 进入快捷浮层模式（QuickOverlay）。
#[cfg(mobile)]
#[tauri::command]
fn check_launch_intent(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri::Manager;
    let dir = app.path().cache_dir().map_err(|e| format!("cache 目录不可用: {e}"))?;
    let flag = dir.join("open-quick.flag");
    match std::fs::read_to_string(&flag) {
        Ok(_) => {
            std::fs::remove_file(&flag).map_err(|e| format!("清理唤起标记失败: {e}"))?;
            Ok(true)
        }
        Err(_) => Ok(false), // 不存在 = 无唤起（读取失败与不存在同语义，见删）
    }
}

/// 读待插入的系统截图（二进制走 ipc::Response 免 base64；空 = 无）。
/// 前端「图片」按钮据此闪烁提示；用户点击后才 consume。
#[cfg(mobile)]
#[tauri::command]
fn read_pending_screenshot(app: tauri::AppHandle) -> Result<tauri::ipc::Response, String> {
    use tauri::Manager;
    let dir = app.path().cache_dir().map_err(|e| format!("cache 目录不可用: {e}"))?;
    let bytes = std::fs::read(dir.join("pending-screenshot.png")).unwrap_or_default();
    Ok(tauri::ipc::Response::new(bytes))
}

/// 待插入截图的截图时刻（epoch ms；0 = 无截图/无时间戳）。前端判「最近
/// 30s 才自动插入」（2026-10-25 collector_f4cf662b）：pending 槽原本无时间
/// 也无 TTL，截图后没开面板、几分钟后才打开照样当新图自动贴——Service
/// 落盘时把截图时刻写进 pending-screenshot.at，消费侧据此拒绝旧图。
#[cfg(mobile)]
#[tauri::command]
fn pending_screenshot_at(app: tauri::AppHandle) -> Result<u64, String> {
    use tauri::Manager;
    let dir = app.path().cache_dir().map_err(|e| format!("cache 目录不可用: {e}"))?;
    let at = std::fs::read_to_string(dir.join("pending-screenshot.at"))
        .ok()
        .and_then(|s| s.trim().parse::<u64>().ok())
        .unwrap_or(0);
    Ok(at)
}

/// 待插入截图的元信息 `"<at>:<id>"`（at = 截图时刻 epoch ms，id = MediaStore
/// 行 id，0 = 未知）——前端去重身份用 id（同画面重截的 PNG 字节完全相同，
/// 按字节 hash 去重会把新截图当旧图静默丢弃，2026-11-11 collector_e1128a52）。
/// ⚠️ **读序契约**：前端先读本命令、再读 read_pending_screenshot 字节。写侧
/// （FloatingBallService）先 rename png 再写 sidecar，因此「元信息新 + 字节
/// 旧」不可能出现；反序最多让刚截的图保守跳过，不会把旧图当新图。
#[cfg(mobile)]
#[tauri::command]
fn pending_screenshot_meta(app: tauri::AppHandle) -> Result<String, String> {
    use tauri::Manager;
    let dir = app.path().cache_dir().map_err(|e| format!("cache 目录不可用: {e}"))?;
    let read_u64 = |name: &str| {
        std::fs::read_to_string(dir.join(name))
            .ok()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0)
    };
    Ok(format!("{}:{}", read_u64("pending-screenshot.at"), read_u64("pending-screenshot.id")))
}

/// 下载进度（Channel 推送，节流 ≥128KB/次——每 chunk 一条 IPC 会刷屏）。
#[cfg(mobile)]
#[derive(Clone, serde::Serialize)]
struct DownloadProgress {
    loaded: u64,
    total: u64,
}

/// 流式下载到 cacheDir（Android APK 更新链，2026-10-03 Rust 化）：reqwest
/// chunk 流式直写盘 + Channel 进度——17MB APK 不再经 WebView（旧路径 fetch
/// 流式读进 JS 内存 + chunks 拼接双份中转再 fs 写盘，renderer 内存吃紧）。
/// dest 已存在直接复用（幂等，前端免 exists 预检）；失败删 .part 半成品
/// （下次重下）；写完原子 rename（半成品不会被 install 链拿到）。
#[cfg(mobile)]
#[tauri::command]
async fn download_to_cache(
    app: tauri::AppHandle,
    url: String,
    filename: String,
    on_progress: tauri::ipc::Channel<DownloadProgress>,
) -> Result<String, String> {
    use std::io::Write;
    use tauri::Manager;

    let dir = app.path().cache_dir().map_err(|e| format!("cache 目录不可用: {e}"))?;
    let dest = dir.join(&filename);
    if dest.exists() {
        return Ok(dest.to_string_lossy().into_owned());
    }
    let tmp = dir.join(format!("{filename}.part"));
    let r = async {
        let client = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(10))
            .build()
            .map_err(|e| format!("client: {e}"))?;
        let mut res = client
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("下载请求: {e}"))?;
        if !res.status().is_success() {
            return Err(format!("下载 HTTP {}", res.status()));
        }
        let total = res.content_length().unwrap_or(0);
        let mut file = std::fs::File::create(&tmp).map_err(|e| format!("创建临时文件: {e}"))?;
        let mut loaded: u64 = 0;
        let mut last_sent: u64 = 0;
        while let Some(chunk) = res.chunk().await.map_err(|e| format!("下载中断: {e}"))? {
            file.write_all(&chunk).map_err(|e| format!("写盘: {e}"))?;
            loaded += chunk.len() as u64;
            if loaded - last_sent >= 128 * 1024 || (total > 0 && loaded >= total) {
                last_sent = loaded;
                let _ = on_progress.send(DownloadProgress { loaded, total });
            }
        }
        drop(file);
        std::fs::rename(&tmp, &dest).map_err(|e| format!("落盘: {e}"))?;
        Ok(dest.to_string_lossy().into_owned())
    }
    .await;
    if r.is_err() {
        let _ = std::fs::remove_file(&tmp); // 半成品不残留（下次重下）
    }
    r
}

/// 消费（删除）待插入截图——用户已把图插进编辑器（时刻 sidecar 一并清）。
#[cfg(mobile)]
#[tauri::command]
fn consume_pending_screenshot(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    let dir = app.path().cache_dir().map_err(|e| format!("cache 目录不可用: {e}"))?;
    let path = dir.join("pending-screenshot.png");
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("删除截图缓存失败: {e}"))?;
    }
    let at = dir.join("pending-screenshot.at");
    if at.exists() {
        std::fs::remove_file(&at).map_err(|e| format!("删除截图时刻失败: {e}"))?;
    }
    let id = dir.join("pending-screenshot.id");
    if id.exists() {
        std::fs::remove_file(&id).map_err(|e| format!("删除截图 id 失败: {e}"))?;
    }
    let tmp = dir.join("pending-screenshot.png.tmp");
    if tmp.exists() {
        let _ = std::fs::remove_file(&tmp); // 半成品：删失败无碍（下次覆盖）
    }
    Ok(())
}

/// 清理 cacheDir 里应用内更新遗留的旧安装包（2026-10-08 用户实锤「更新的
/// 多了会越积越多」）：download_to_cache 下载 `collector-update-<版本>.apk`
/// 到 cacheDir，安装器装完就没人管——多版本累积占空间。启动时清一次（此时
/// 不可能有安装器在读：上一个安装流程必然已结束/中断，中断的重下即可）。
/// 口径 = 用户定案「比当前版本旧的都清理」：比当前运行版本新的 APK 保留
/// （可能是刚下载好在等安装的），`.part` 半成品一律删（重下）。
#[cfg(mobile)]
fn cleanup_old_update_apks(app: &tauri::AppHandle) {
    use tauri::Manager;
    let Ok(dir) = app.path().cache_dir() else {
        return;
    };
    let cur = app
        .package_info()
        .version
        .to_string();
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return;
    };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !name.starts_with("collector-update-") {
            continue;
        }
        // collector-update-<version>.apk / .apk.part → 取出 version 段
        let rest = name.trim_start_matches("collector-update-");
        let ver = rest.strip_suffix(".apk").or_else(|| rest.strip_suffix(".apk.part"));
        let stale = match ver {
            // 半成品不等版本比较，直接删
            None => !rest.ends_with(".apk"),
            Some(v) => !version_gt(v, &cur),
        };
        if stale {
            let _ = std::fs::remove_file(e.path());
            println!("[collector] 清理旧更新包: {name}");
        }
    }
}

/// 简易 semver 比较：a 是否**严格大于** b（major.minor.patch 逐段数字比较
/// ——Vec<u64> 的 Ord 即逐元素字典序，语义正确；解析失败按字符串序，同格式
/// 文件名足够可靠）。
#[cfg(mobile)]
fn version_gt(a: &str, b: &str) -> bool {
    let parse = |s: &str| -> Vec<u64> {
        s.split(|c: char| !c.is_ascii_digit() && c != '.')
            .filter(|p| !p.is_empty())
            .flat_map(|p| p.parse::<u64>().ok())
            .collect()
    };
    let (va, vb) = (parse(a), parse(b));
    if va.is_empty() || vb.is_empty() {
        return a > b;
    }
    va > vb
}

/// 写 cacheDir 下的标记文件（前端文件 IPC 的写通道，读侧见上）。0.1.42 前
/// 走 fs 插件 writeFile，受 ACL permission × scope 双重约束——任何一环缺失
/// 写即被静默拒（悬浮球开关「开了没反应」真久的真凶）；自定义 command 不过
/// ACL，与读侧同一条 Rust 直写路径。文件名白名单防路径注入（invoke 从
/// WebView 可达，不能放任意路径）。
#[cfg(mobile)]
#[tauri::command]
fn write_cache_flag(app: tauri::AppHandle, name: String, content: String) -> Result<(), String> {
    use tauri::Manager;
    let dir = app.path().cache_dir().map_err(|e| format!("cache 目录不可用: {e}"))?;
    if !["ui-language.txt", "ball.flag", "close-quick.flag", "token.txt", "open-settings.flag", "ball-appearance.json", "install-apk.flag", "main-ready.flag", "open-url.flag"].contains(&name.as_str()) {
        return Err(format!("不允许的标记文件名: {name}"));
    }
    std::fs::write(dir.join(&name), content).map_err(|e| format!("写入 {name} 失败: {e}"))
}

/// 浮层存档（浮层保存落盘的整包 JSON）：读删 cross-save/ 下全部文件，主窗
/// 收养消费。读删一体（消费型）——前端处理失败即丢的取舍：条目另有浮层
/// SDK 队列保底落库，update 幂等，可接受。
/// `native_sent`（2026-12-13 collector_e8d1d474「浮层 sheet 保存后主窗过
/// ~1 分钟才看到」根治）：CrossSaveWriter 原生直写成功后给存档写伴生
/// `<name>.ok` 标记——true = 条目已在服务端，前端收养走**仅本地补丁**
/// （不上网：立即可见的同时，绝不把存档里的旧字段回写到已可能被别端
/// 更新的服务端行上）；false = 原生直写未确认（失败/无凭据），收养照旧
/// transact 承担交付。标记随存档一并读删。
#[cfg(mobile)]
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct CrossSaveStash {
    json: String,
    native_sent: bool,
}

#[cfg(mobile)]
#[tauri::command]
fn drain_cross_saves(app: tauri::AppHandle) -> Result<Vec<CrossSaveStash>, String> {
    use tauri::Manager;
    let dir = app
        .path()
        .cache_dir()
        .map_err(|e| format!("cache 目录不可用: {e}"))?
        .join("cross-save");
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for ent in rd.flatten() {
            let p = ent.path();
            if p.extension().and_then(|s| s.to_str()) == Some("json") {
                let native_sent = p.with_extension("json.ok").exists();
                if let Ok(s) = std::fs::read_to_string(&p) {
                    if !s.trim().is_empty() {
                        out.push(CrossSaveStash { json: s, native_sent });
                    }
                }
                let _ = std::fs::remove_file(&p);
                let _ = std::fs::remove_file(p.with_extension("json.ok"));
            }
        }
    }
    Ok(out)
}

/// 读 cacheDir 标记文件（前端下行消费：如 perm.flag 悬浮窗权限状态）。
/// 不存在/读取失败返回空串（与「无标记」同语义）。
#[cfg(mobile)]
#[tauri::command]
fn read_flag(app: tauri::AppHandle, name: String) -> Result<String, String> {
    use tauri::Manager;
    let dir = app.path().cache_dir().map_err(|e| format!("cache 目录不可用: {e}"))?;
    if !["perm.flag", "open-settings.flag", "pending-share.json", "install-perm.flag"].contains(&name.as_str()) {
        return Err(format!("不允许的标记文件名: {name}"));
    }
    Ok(std::fs::read_to_string(dir.join(&name)).unwrap_or_default())
}

/// 「分享/打开方式」传入文件（2026-10-27 collector_626b6070）：读 shared-in/
/// 下单个文件字节（二进制走 ipc::Response 免 base64，同 read_pending_screenshot）。
/// file 由 pending-share.json 的 files[].file 提供（Kotlin 生成的 UUID+后缀），
/// 单段名校验防路径穿越（invoke 从 WebView 可达，不能放任意路径）。
#[cfg(mobile)]
#[tauri::command]
fn read_shared_binary(
    app: tauri::AppHandle,
    file: String,
) -> Result<tauri::ipc::Response, String> {
    use tauri::Manager;
    if file.is_empty()
        || file.contains('/')
        || file.contains('\\')
        || file.contains("..")
    {
        return Err(format!("不允许的文件名: {file}"));
    }
    let dir = app.path().cache_dir().map_err(|e| format!("cache 目录不可用: {e}"))?;
    let path = dir.join("shared-in").join(&file);
    let bytes = std::fs::read(&path).map_err(|e| format!("读取 {file} 失败: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// 消费传入文件槽：删 pending-share.json + shared-in/ 全部文件（Kotlin
/// IpcFlags.consumePendingShare 同款幂等；主窗是唯一消费方——2026-10-28
/// collector_26989af6 浮层链路退役，分享/打开方式恒走主窗）。
#[cfg(mobile)]
#[tauri::command]
fn consume_shared_file(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    let dir = app.path().cache_dir().map_err(|e| format!("cache 目录不可用: {e}"))?;
    let meta = dir.join("pending-share.json");
    if meta.exists() {
        std::fs::remove_file(&meta).map_err(|e| format!("删除分享元数据失败: {e}"))?;
    }
    let shared = dir.join("shared-in");
    if let Ok(rd) = std::fs::read_dir(&shared) {
        for ent in rd.flatten() {
            let _ = std::fs::remove_file(ent.path());
        }
    }
    Ok(())
}

/// 结构化参数 → Shortcut（mods: super/ctrl/alt/shift；key: 键盘 code，如 "Space"/"KeyS"）。
#[cfg(desktop)]
fn build_shortcut(mods: &[String], key: &str) -> Result<Shortcut, String> {
    let mut m = Modifiers::empty();
    for mo in mods {
        m |= match mo.as_str() {
            "super" | "cmd" | "command" => Modifiers::SUPER,
            "ctrl" | "control" => Modifiers::CONTROL,
            "alt" | "option" => Modifiers::ALT,
            "shift" => Modifiers::SHIFT,
            other => return Err(format!("未知修饰键 {other}")),
        };
    }
    if m.is_empty() {
        return Err("至少需要一个修饰键（Ctrl/Alt/Shift/Win），避免和普通输入冲突".into());
    }
    let code = Code::from_str(key).map_err(|_| format!("不支持的键 {key}"))?;
    Ok(Shortcut::new(Some(m), code))
}

/// 注册全局快捷键（结构化参数；which = "quick" | "main"）。成功返回序列化名；
/// 失败回滚旧键并报错。两槽位互斥——新键与另一槽位当前键相同直接拒绝。
#[cfg(desktop)]
#[tauri::command]
fn set_shortcut(
    app: AppHandle,
    state: State<ActiveShortcuts>,
    which: String,
    mods: Vec<String>,
    key: String,
) -> Result<String, String> {
    let name = format!("{}+{}", mods.join("+"), key);
    let new = build_shortcut(&mods, &key)?;
    let gs = app.global_shortcut();

    let mut slots = state.0.lock().unwrap();
    let other = if which == "main" {
        slots.quick.as_ref()
    } else {
        slots.main.as_ref()
    };
    if let Some((os, on)) = other {
        if *os == new {
            return Err(format!("与{}快捷键冲突（{on}）", if which == "main" { "快捷输入" } else { "主界面" }));
        }
    }
    let slot = if which == "main" {
        &mut slots.main
    } else {
        &mut slots.quick
    };
    let old = slot.take();
    if let Some((cur, _)) = &old {
        let _ = gs.unregister(*cur);
    }
    match gs.register(new) {
        Ok(_) => {
            *slot = Some((new, name.clone()));
            println!("[collector] global shortcut ({which}): {name}");
            Ok(name)
        }
        Err(e) => {
            // 新键注册失败 → 回滚旧键
            let mut msg = format!("注册失败（可能被其他应用占用）: {e}");
            if let Some((cur, old_name)) = old {
                if gs.register(cur).is_ok() {
                    *slot = Some((cur, old_name));
                } else {
                    msg.push_str("；旧快捷键回滚也失败了");
                }
            }
            Err(msg)
        }
    }
}

/// 当前生效快捷键（序列化名，如 "super+Space"）——quick 槽（兼容旧调用方）。
#[cfg(desktop)]
#[tauri::command]
fn get_shortcut(state: State<ActiveShortcuts>) -> Option<String> {
    state.0.lock().unwrap().quick.as_ref().map(|(_, n)| n.clone())
}

/// 双槽位当前生效快捷键（main 槽缺失为 null）。
#[cfg(desktop)]
#[tauri::command]
fn get_shortcuts(state: State<ActiveShortcuts>) -> Option<(String, Option<String>)> {
    let g = state.0.lock().unwrap();
    Some((
        g.quick.as_ref().map(|(_, n)| n.clone())?,
        g.main.as_ref().map(|(_, n)| n.clone()),
    ))
}

// ── 剪贴板内容落地时间（2026-10-13 自动粘贴时间窗）──
// macOS 剪贴板内容没有「复制时间」，quick 自动粘贴无法区分「刚复制」与
// 「几小时前的旧内容」（用户实锤：很早复制的图/链接被自动贴进来）。
// NSPasteboard.changeCount 单调递增（每次剪贴板变化 +1）——后台线程 2s
// 轮询，changeCount 变化即记下该内容的落地时刻；唤起 quick 时查「当前
// 内容什么时候进剪贴板的」，超过窗口就不自动贴（手动粘贴不受影响）。
// 查无记录（应用启动前就在剪贴板里的内容）= 必然不是「刚复制」，按很老
// 处理；前端 invoke 失败（非 macOS，命令未注册）= 无时间信息，保持原行为。
// 2026-10-17 修「截图后立刻唤起不自动贴」：轮询 20s→2s 之外，查询侧对
// 「已变化但还没被拍到」的 count 当场补偿记录——变化只可能发生在上一拍
// 到此刻之间（必然新鲜），落地时刻取上一拍（下界，误差 ≤ 一个周期）；
// 否则截图→唤起这种秒级高频路径整段落在轮询间隙里，查无记录被误判
// 「启动前就在」不贴（用户实锤「第一次不贴，保存一条耗时后第二次才贴」）。
/// 剪贴板落地时刻（quick 自动粘贴 5 分钟时间窗，见 mod clip_seen 注释）。
/// macOS 走 NSPasteboard.changeCount、Windows 走 GetClipboardSequenceNumber
/// （两者语义一致：内容每次变化 +1，单调递增、跨进程有效）；其他平台前端
/// invoke 失败 → 无时间信息，保持原自动粘贴行为。
#[cfg(any(target_os = "macos", target_os = "windows"))]
mod clip_seen {
    use std::collections::VecDeque;
    use std::sync::Mutex;

    // objc_msgSend 是变参函数，按返回类型分派声明（指针/整数都走第一个
    // 返回寄存器，isize 与指针同宽互转安全）——同符号双签名是 objc-ffi
    // 惯例（objc 社区 crate 同款）
    #[cfg(target_os = "macos")]
    #[allow(clashing_extern_declarations)]
    extern "C" {
        fn objc_getClass(name: *const std::ffi::c_char) -> *mut std::ffi::c_void;
        fn sel_registerName(name: *const std::ffi::c_char) -> *mut std::ffi::c_void;
        // 同一符号按返回类型分派声明（objc_msgSend 变参函数，指针与整数
        // 都走 x0/rax，isize 转指针同宽安全）
        #[link_name = "objc_msgSend"]
        fn msgSend_id(receiver: *mut std::ffi::c_void, sel: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
        #[link_name = "objc_msgSend"]
        fn msgSend_isize(receiver: *mut std::ffi::c_void, sel: *mut std::ffi::c_void) -> isize;
    }

    #[cfg(target_os = "windows")]
    #[link(name = "user32")]
    extern "system" {
        /// 剪贴板序列号：内容每次变化 +1（与 NSPasteboard.changeCount 同语义）。
        fn GetClipboardSequenceNumber() -> u32;
    }

    /// 当前系统剪贴板的 changeCount / 序列号。
    pub fn change_count() -> i64 {
        #[cfg(target_os = "macos")]
        unsafe {
            let cls = objc_getClass(c"NSPasteboard".as_ptr());
            let sel_gp = sel_registerName(c"generalPasteboard".as_ptr());
            let pb = msgSend_id(cls, sel_gp);
            let sel_cc = sel_registerName(c"changeCount".as_ptr());
            msgSend_isize(pb, sel_cc) as i64
        }
        #[cfg(target_os = "windows")]
        unsafe {
            GetClipboardSequenceNumber() as i64
        }
    }

    pub struct Seen(pub Mutex<VecDeque<(i64, u64)>>); // (changeCount, 落地 ms) 最近 64 条

    impl Seen {
        fn file() -> Option<std::path::PathBuf> {
            crate::collector_config_dir().map(|d| d.join("clip-seen"))
        }
        pub fn load() -> Self {
            // 落盘格式：每行 "count,ms"（启动合并历史——changeCount 跨进程
            // 持续递增，旧记录仍有效）
            let v = Self::file()
                .and_then(|p| std::fs::read_to_string(p).ok())
                .map(|s| {
                    s.lines()
                        .filter_map(|l| {
                            let (c, m) = l.split_once(',')?;
                            Some((c.trim().parse().ok()?, m.trim().parse().ok()?))
                        })
                        .collect::<VecDeque<(i64, u64)>>()
                })
                .unwrap_or_default();
            Seen(Mutex::new(v))
        }
        pub fn record(&self, count: i64, at: u64) {
            let mut g = self.0.lock().unwrap();
            if g.iter().any(|(c, _)| *c == count) {
                return;
            }
            g.push_back((count, at));
            while g.len() > 64 {
                g.pop_front();
            }
            let body = g
                .iter()
                .map(|(c, m)| format!("{c},{m}"))
                .collect::<Vec<_>>()
                .join("\n");
            if let Some(p) = Self::file() {
                let _ = std::fs::write(p, body);
            }
        }
        /// 当前剪贴板内容的落地时刻；查无记录 = 应用启动前就在（很老）。
        pub fn changed_at(&self, count: i64) -> Option<u64> {
            self.0
                .lock()
                .unwrap()
                .iter()
                .find(|(c, _)| *c == count)
                .map(|(_, at)| *at)
        }
    }

    /// watcher 与查询侧共享的「上次观察点」：已见过的 changeCount + 观察
    /// 时刻。查询侧据此做读时定界——cur != last = 变化必然发生在上次观
    /// 察到此刻之间（区间 ≤ 一个轮询周期，整段在窗内即必然新鲜）。
    static LAST_COUNT: std::sync::atomic::AtomicI64 =
        std::sync::atomic::AtomicI64::new(i64::MIN);
    static LAST_OBSERVED_MS: std::sync::atomic::AtomicU64 =
        std::sync::atomic::AtomicU64::new(0);

    /// 立观察基线（幂等）：冷启动对「当前 count」不补记——启动前就在
    /// 剪贴板里的内容语义上就是旧的；watcher 启动与首次查询前都调。
    fn ensure_baseline() {
        if LAST_COUNT.load(std::sync::atomic::Ordering::Acquire) == i64::MIN {
            LAST_COUNT.store(change_count(), std::sync::atomic::Ordering::Release);
            LAST_OBSERVED_MS.store(now_ms(), std::sync::atomic::Ordering::Release);
        }
    }

    /// 后台轮询（低频定界，正确性不靠它——查询侧补偿兜底）：每拍推进
    /// 观察点，变化即记录落地时刻。
    pub fn spawn_watcher(state: &'static Seen) {
        std::thread::spawn(move || {
            ensure_baseline();
            loop {
                std::thread::sleep(std::time::Duration::from_secs(2));
                let cur = change_count();
                let last = LAST_COUNT.swap(cur, std::sync::atomic::Ordering::AcqRel);
                LAST_OBSERVED_MS.store(now_ms(), std::sync::atomic::Ordering::Release);
                if cur != last {
                    state.record(cur, now_ms());
                }
            }
        });
    }

    /// 读时定界（2026-10-17）：查当前内容落地时刻。已记录直接返回；已
    /// 变化但未被轮询拍到（复制后立刻唤起的高频路径）= 变化发生在上次
    /// 观察到此刻，区间宽度 ≤ 一个轮询周期——整段在 5min 窗内即必然
    /// 新鲜，当场补记（时刻取上次观察点，下界估计，record 按 count 去重
    /// 与 watcher 并发安全，先到者赢）。基线未动（cur == last 且无记录）
    /// = 启动前就在剪贴板里，按很老处理返回 None。
    pub fn changed_at_compensated(state: &Seen) -> Option<u64> {
        ensure_baseline();
        let cur = change_count();
        if let Some(at) = state.changed_at(cur) {
            return Some(at);
        }
        let last = LAST_COUNT.load(std::sync::atomic::Ordering::Acquire);
        if cur != last {
            let at = LAST_OBSERVED_MS.load(std::sync::atomic::Ordering::Acquire);
            state.record(cur, at);
            return Some(at);
        }
        None
    }

    fn now_ms() -> u64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
static CLIP_SEEN: std::sync::LazyLock<clip_seen::Seen> =
    std::sync::LazyLock::new(clip_seen::Seen::load);

/// 更新安装完成后的进程重启（2026-10-26 collector_5cbd71cb 实锤）。
/// macOS 的 tauri updater `install()` 只把新 bundle 原地换到安装路径就返回
/// （**不退出进程**，见 tauri-plugin-updater 的 macos install_inner）——旧
/// 进程继续跑旧版本，前端 `installUpdate()` resolve 后再没人推进，界面就永远
/// 停在「准备中…」（用户多次反馈「一直准备中」的真根因）。前端在 install()
/// resolve 后调本命令：先 open 新 bundle 再 exit，等于手动「退出并重开」。
/// 延迟 500ms 执行，让前端先把「正在重启」画出来再落进程。
#[cfg(desktop)]
#[tauri::command]
fn restart_app(app: AppHandle) {
    // 500ms 让前端先把「正在重启」画出来；然后回主线程直接重启
    // （主线程分支 = 立刻 open 新 bundle + exit，不依赖 RunEvent 退出请求链路）
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(500));
        let inner = handle.clone();
        let _ = handle.run_on_main_thread(move || inner.restart());
    });
}

/// 当前剪贴板内容进剪贴板的时刻（None = 启动前就在，语义上很老——不自动
/// 贴）。quick 前端自动粘贴时间窗用（5 分钟；见 mod clip_seen 注释）。
/// macOS（NSPasteboard.changeCount）与 Windows（GetClipboardSequenceNumber）
/// 同语义；其他桌面平台拿不到序列号：返回 MAX（前端判「极新」放行，保持
/// 原自动粘贴行为——时间信息缺失不该废掉功能）。
#[cfg(desktop)]
#[tauri::command]
fn clipboard_changed_at() -> Option<u64> {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    return clip_seen::changed_at_compensated(&CLIP_SEEN);
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    return Some(u64::MAX);
}

/// 读剪贴板图片直出 PNG 字节（二进制 ipc::Response，空 = 无图）。
/// quick 唤起自动粘贴 / WKWebView 粘贴图兜底的快路：插件 readImage 的
/// rgba() 是 JSON 数组 IPC——Retina 大截图几十 MB 原始字节的序列化+解析
/// 是「唤起后图出现慢」的主因；此路压缩后几百 KB~几 MB 二进制直达，
/// 前端免去 canvas putImageData/toBlob。
/// ⚠️ 必须 async + spawn_blocking（2026-10-03 用户实锤「更慢了」）：同步
/// command 在主线程执行，PNG 编码秒级阻塞 app 事件循环（窗口/IPC 全卡）。
/// ⚠️ filter 固定 Sub：Adaptive 每行 5 种 filter 择优 = 编码 ×5，截图秒级；
/// Sub 一次遍历，纯色区域产 0 序列正中 fdeflate RLE 下怀。
#[cfg(desktop)]
#[tauri::command]
async fn read_clipboard_png(app: tauri::AppHandle) -> Result<tauri::ipc::Response, String> {
    use image::{codecs::png::PngEncoder, ImageEncoder};
    use tauri_plugin_clipboard_manager::ClipboardExt;

    let t0 = std::time::Instant::now();
    let img = match app.clipboard().read_image() {
        Ok(img) => img.to_owned(),
        Err(_) => return Ok(tauri::ipc::Response::new(Vec::new())), // 剪贴板无图是常态
    };
    let t_read = t0.elapsed();
    // CPU 重活挪 blocking 线程：不占主线程（UI）也不占 async worker（IPC/网络）
    let png = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let t1 = std::time::Instant::now();
        let mut buf = Vec::new();
        PngEncoder::new_with_quality(
            &mut buf,
            image::codecs::png::CompressionType::Fast,
            image::codecs::png::FilterType::Sub,
        )
        .write_image(
            img.rgba(),
            img.width(),
            img.height(),
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|e| format!("png encode: {e}"))?;
        let t2 = t1.elapsed();
        println!(
            "[collector] read_clipboard_png: {}x{} 读 {}ms｜编码 {}ms｜{}KB",
            img.width(),
            img.height(),
            t_read.as_millis(),
            t2.as_millis(),
            buf.len() / 1024
        );
        Ok(buf)
    })
    .await
    .map_err(|e| format!("join: {e}"))??;
    Ok(tauri::ipc::Response::new(png))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 各端都由登录账户提供团队票。移动端无托盘、快捷键和 quick 小窗。
    #[cfg(mobile)]
    {
        tauri::Builder::default()
            // updater 是 desktop-only 依赖（Android 应用内更新走自制下载安装，
            // 见 web/src/lib/updater.ts 的 android 分支）
            .manage(rtstore::managed())
            .plugin(tauri_plugin_clipboard_manager::init())
            .plugin(tauri_plugin_fs::init())
            .plugin(tauri_plugin_opener::init())
            .plugin(tauri_plugin_notification::init())
            .setup(|app| {
                cleanup_old_update_apks(app.handle());
                // 数据层常驻（Android 同款）：root key 不进 apk——rtstore 走
                // 前端供票（密码流 staged ticket / rt-ticket-needed 重取）
                rtstore::start(app.handle());
                Ok(())
            })
            .invoke_handler(tauri::generate_handler![
                web_log,
                rtstore::rt_sub,
                rtstore::rt_unsub,
                rtstore::rt_get,
            rtstore::rt_touch,
                rtstore::rt_sub_error,
                rtstore::rt_status,
                rtstore::rt_mutate,
                rtstore::rt_wake,
                rtstore::rt_full_reset,
                rtstore::rt_set_url,
                rtstore::rt_supply_ticket,
                rtstore::rt_drop_ticket,
                rtstore::rt_reset,
                rtstore::rt_ticket,
                rtstore::rt_gate_pin,
                pv_agent::pv_agent_post,
                check_launch_intent,
                read_pending_screenshot,
                pending_screenshot_at,
                pending_screenshot_meta,
                consume_pending_screenshot,
                write_cache_flag,
                read_flag,
                read_shared_binary,
                consume_shared_file,
                drain_cross_saves,
                download_to_cache
            ])
            .run(tauri::generate_context!())
            .expect("error while running tauri application");
    }

    // ── 桌面（macOS/Windows/Linux）：托盘 + 全局快捷键 + quick 小窗 ──
    // 后台（托盘）启动标记（登录自启带 --hidden 拉起时置位——见 HIDDEN_START
    // 注释；必须在 builder 构建前，setup/首帧 show/3s 兜底都要读它）
    #[cfg(desktop)]
    if std::env::args().any(|a| a == "--hidden") {
        HIDDEN_START.store(true, std::sync::atomic::Ordering::Relaxed);
    }
    #[cfg(desktop)]
    tauri::Builder::default()
        .manage(ActiveShortcuts::default())
        .manage(rtstore::managed())
        .manage(QuickFromMain::default())
        .manage(PrevFrontApp::default())
        .manage(QuickWins::default())
        .manage(QuickPos::load())
        .manage(QuickPosSetting(Mutex::new(false)))
        .manage(QuickIdle(Mutex::new(None)))
        .manage(QuickPerf(Mutex::new(false)))
        .manage(TodoFloatTarget(Mutex::new(None)))
        .manage(TodoFloatBall(Mutex::new(None)))
        .manage(AgentFloatTuck(Mutex::new(AgentTuckState::default())))
        .manage(OpenedFiles(Mutex::new(Vec::new())))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // clipboard-manager 桌面分支手动补（2026-09-29 实锤「plugin
        // clipboard-manager not found」——tauri add 只往 mobile 分支插了
        // .plugin() 行，updater 当年同款坑；quick/新建自动粘贴、WKWebView
        // 粘贴图兜底全走这个插件）
        .plugin(tauri_plugin_clipboard_manager::init())
        // 到期提醒系统通知（2026-10-03）：桌面分支手动补（同上坑）
        .plugin(tauri_plugin_notification::init())
        // 开机自启（2026-10-28 collector_3752e9c6）：默认开启，设置「外观与
        // 窗口」组有开关。偏好存前端 localStorage（本机维度，与 Dock 隐藏同
        // 层），这里只注册插件命令（enable/disable/isEnabled）；默认
        // LaunchAgent 形态（macOS 写 ~/Library/LaunchAgents 的 ProgramArguments、
        // Windows 写注册表 Run 键 `"exe" --hidden`），app 名取 productName。
        // --hidden（2026-11-05 collector_238ef806）：登录拉起走托盘后台（主窗
        // 不弹，见 HIDDEN_START）——JS 端 enable() 无参，启动参数只能在这里
        // 配置（builder args 会写进登录项，每次 enable 都带上）
        .plugin(tauri_plugin_autostart::Builder::new().arg("--hidden").build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    // 双槽位（2026-09-27）：quick = toggle 快捷输入小窗；main =
                    // toggle 主界面（可见聚焦→藏到托盘；不可见→唤起；可见失焦→聚焦）
                    let is_main = {
                        // State 临时值需先绑定（guard 借用要活过语句）
                        let st = app.state::<ActiveShortcuts>();
                        let g = st.0.lock().unwrap();
                        g.main
                            .as_ref()
                            .map(|(s, _)| *s == *shortcut)
                            .unwrap_or(false)
                    };
                    if is_main {
                        if let Some(w) = app.get_webview_window("main") {
                            if !w.is_visible().unwrap_or(false) {
                                show_main(app);
                            } else if w.is_focused().unwrap_or(false) {
                                let _ = w.hide();
                            } else {
                                let _ = w.set_focus();
                            }
                        }
                        return;
                    }
                    // toggle 快捷输入小窗（get-or-create：闲置 10 分钟销毁过就
                    // 冷建——见 QuickIdle；冷建成本 = webview 加载渲染一次）。
                    // show 分支抽成 show_quick_window 与「打开方式」传入文件
                    // 共用（2026-11-02 collector_4ebe140a），行为零变化
                    match app.get_webview_window("quick") {
                        Some(w) if w.is_visible().unwrap_or(false) => dismiss_quick(app),
                        _ => show_quick_window(app),
                    }
                })
                .build(),
        )
        .on_window_event(|window, event| {
            // quick 置顶常驻：点任何窗口（含主窗）都不收起，收起只靠显式操作
            // （Esc / 保存完成 / 关闭按钮 / 再按全局快捷键）。主窗若被 quick 挡到，
            // 靠 quick 失焦半透明透出内容。
            // 主窗口点红叉 = 隐藏到托盘（常驻后台），退出走托盘菜单。
            // Dock 隐藏偏好开启 → 藏托盘即切 Accessory（Dock 图标随窗消失，
            // 2026-10-14 用户需求；托盘常驻不受影响）
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                    #[cfg(target_os = "macos")]
                    apply_dock_policy(window.app_handle());
                    // 主窗藏托盘时若待办浮窗开着，焦点交给浮窗（2026-10-19
                    // 用户需求「关闭主窗……应该默认聚焦浮窗」——别掉给别的 app）
                    if let Some(f) = window.app_handle().get_webview_window("todo-float") {
                        if f.is_visible().unwrap_or(false) {
                            let _ = f.set_focus();
                        }
                    }
                    // Agent 回答浮窗同款（2026-11-04）：浮窗可见时焦点接住
                    if let Some(f) = window.app_handle().get_webview_window("agent-float") {
                        if f.is_visible().unwrap_or(false) {
                            let _ = f.set_focus();
                        }
                    }
                }
                // 待办浮窗被系统关闭路径（⌘W 等，无边框无红叉但快捷键可达）：
                // 与叉号/Esc 同款收尾——销毁 + 唤回主窗，不留在无窗口状态
                if window.label() == "todo-float" {
                    api.prevent_close();
                    close_todo_float_impl(window.app_handle());
                }
                // Agent 回答浮窗系统关闭（⌘W）：与叉号/Esc 同语义——销毁 +
                // 抑制重弹（不抑制的话主窗 watcher 见未读内容还在会立刻回弹）
                if window.label() == "agent-float" {
                    api.prevent_close();
                    close_agent_float_impl(window.app_handle(), true);
                }
            }
            // Agent 会话窗失焦隐入屏幕边缘（2026-11-20 collector_2fdca3a3）：
            // 聚焦过的失焦下降沿 → 滑出动画；点半隐把手先给焦点 → 顺手唤回
            #[cfg(desktop)]
            if let WindowEvent::Focused(f) = event {
                if window.label() == "agent-float" {
                    agent_float_focus(window.app_handle(), *f);
                }
            }
            // quick 位置记忆：用户拖动 → 更新内存（hide 时落盘）；程序自身
            // set_position 的 Moved（QuickPosSetting 置位）跳过并复位
            #[cfg(desktop)]
            if let WindowEvent::Moved(p) = event {
                if window.label() == "quick" {
                    let app = window.app_handle().clone();
                    let setting = app.state::<QuickPosSetting>();
                    let mut g = setting.0.lock().unwrap();
                    if *g {
                        *g = false;
                    } else {
                        *app.state::<QuickPos>().0.lock().unwrap() = Some((p.x, p.y));
                    }
                }
            }
        })
        .invoke_handler(mem_lab::guard(tauri::generate_handler![
            rtstore::rt_sub,
            rtstore::rt_unsub,
            rtstore::rt_get,
            rtstore::rt_touch,
            rtstore::rt_sub_error,
            rtstore::rt_status,
            rtstore::rt_mutate,
            rtstore::rt_wake,
            rtstore::rt_full_reset,
            rtstore::rt_set_url,
            rtstore::rt_supply_ticket,
            rtstore::rt_drop_ticket,
            rtstore::rt_reset,
            rtstore::rt_ticket,
            rtstore::rt_gate_pin,
            pv_agent::pv_agent_post,
            hide_quick,
            notification_screen::notification_screen_on,
            quick_keep::quick_mods_held,
            quick_keep::quick_blur_keep,
            show_main_once,
            spawn_extra_main_win,
            open_imp_window,
            spawn_quick_win,
            close_quick_win,
            hide_quick_win,
            open_draft_win,
            list_quick_wins,
            focus_quick_win,
            snapshot_file_write,
            snapshot_file_read,
            spawn_todo_float,
            close_todo_float,
            get_todo_float_target,
            collapse_todo_float,
            expand_todo_float,
            tuck_todo_float,
            is_todo_float_ball,
            open_todo_item,
            spawn_agent_float,
            close_agent_float,
            untuck_agent_float,
            is_agent_float_tucked,
            open_agent_item,
            pop_toast,
            ui_language::set_ui_language,
            resize_toast_float,
            hide_toast_float,
            toast_float_ready,
            focus_main,
            web_log,
            set_shortcut,
            get_shortcut,
            get_shortcuts,
            set_quick_perf,
            set_dock_hidden,
            take_opened_files,
            read_opened_file,
            read_clipboard_png,
            clipboard_changed_at,
            restart_app,
            modifier_state,
            drag_move_start,
            mcp_install::mcp_install_status,
            mcp_install::mcp_install,
            mcp_install::mcp_register_claude,
            list_local_projects
        ]))
        .setup(|app| {
            #[cfg(target_os = "windows")]
            notification_screen::windows::watch();
            // 剪贴板落地时间监视（macOS/Windows）：quick 自动粘贴时间窗数据源
            #[cfg(any(target_os = "macos", target_os = "windows"))]
            clip_seen::spawn_watcher(std::sync::LazyLock::force(&CLIP_SEEN));

            // 数据层常驻（托盘语义，2026-10-14）：连接不随窗口 hide 暂停——
            // 主窗藏托盘 / quick 闲置销毁都不影响 WS 与写队列
            rtstore::start(app.handle());
            // 内存排查实验模式（debug 构建 + COLLECTOR_MEM_LAB=1 才生效，见模块头）
            mem_lab::start(app.handle().clone());
            #[cfg(target_os = "macos")]
            if mem_lab::on() {
                let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }

            // Windows 内存/CPU 自诊断（2026-12-04 collector_3a156ffe）：5 分钟
            // 一拍，self + 子孙进程树构成 → mem-snapshot 事件 → 前端 logDiag
            // 进 deviceLog（云端通道，get_device_log 直接看趋势）
            #[cfg(target_os = "windows")]
            mem_probe::start(app.handle());

            // agent-float 隐入动画 dev 自测（COLLECTOR_AF_SELFTEST=1 门控，
            // release 完全不含）——见 agent_float_selftest 注释
            #[cfg(all(debug_assertions, desktop))]
            agent_float_selftest(app.handle().clone());

            // ── App 主菜单（2026-10-24「quick 窗输入框无法 ⌘A 全选」修复）：
            // macOS 的 ⌘-组合键先经主菜单 key equivalent 分发——默认菜单的
            // Select All 吃掉 ⌘A 后向 responder 链转发 selectAll: action，
            // WKWebView 不响应该 action 且 DOM keydown 不触发（tiptap 的
            // Mod-a 键位永远收不到）。自建菜单把 Select All 换成自定义项：
            // key equivalent 保留 ⌘A，动作走下方 Builder.on_menu_event →
            // emit 到焦点窗口，前端（main.tsx 三入口共用）对聚焦编辑器全选。
            // undo/redo/cut/copy/paste 保留原生 predefined（WKWebView 响应
            // 这些 action 无需替换）。──
            #[cfg(target_os = "macos")]
            {
                let select_all = MenuItem::with_id(
                    app,
                    "edit-select-all",
                    "Select All",
                    true,
                    Some("CmdOrCtrl+A"),
                )?;
                let edit_menu = Submenu::with_items(
                    app,
                    "Edit",
                    true,
                    &[
                        &PredefinedMenuItem::undo(app, None)?,
                        &PredefinedMenuItem::redo(app, None)?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::cut(app, None)?,
                        &PredefinedMenuItem::copy(app, None)?,
                        &PredefinedMenuItem::paste(app, None)?,
                        &PredefinedMenuItem::separator(app)?,
                        &select_all,
                    ],
                )?;
                let app_menu = Submenu::with_items(
                    app,
                    "Collector",
                    true,
                    &[
                        &PredefinedMenuItem::about(app, None, None)?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::services(app, None)?,
                        &PredefinedMenuItem::hide(app, None)?,
                        &PredefinedMenuItem::hide_others(app, None)?,
                        &PredefinedMenuItem::show_all(app, None)?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::quit(app, None)?,
                    ],
                )?;
                let window_menu = Submenu::with_items(
                    app,
                    "Window",
                    true,
                    &[
                        &PredefinedMenuItem::minimize(app, None)?,
                        &PredefinedMenuItem::close_window(app, None)?,
                    ],
                )?;
                let menu = Menu::with_items(app, &[&app_menu, &edit_menu, &window_menu])?;
                app.set_menu(menu)?;
                app.manage(ui_language::AppLabels(edit_menu, window_menu, select_all));
            }

            // 实验实例不占托盘、不进 Dock（mem_lab.rs 模块头：用户屏幕上不该多出东西）
            if !mem_lab::on() {
                // ── 菜单栏托盘：左键 toggle 主窗口；菜单 = 打开 / 新窗口打开收集箱
                //    / 待办浮窗 / 退出 ──
                let [open_text, new_text, todo_text, quit_text] = ui_language::tray_labels();
                let open = MenuItem::with_id(app, "open", open_text, true, None::<&str>)?;
                // 「保留当前窗口，另开一个主界面看收集箱」——回复中的编辑弹窗
                // 不被打断（collector_f314f67a）
                let new_window =
                    MenuItem::with_id(app, "new-window", new_text, true, None::<&str>)?;
                let todo_float = MenuItem::with_id(app, "todo-float", todo_text, true, None::<&str>)?;
                let quit = MenuItem::with_id(app, "quit", quit_text, true, None::<&str>)?;
                let tray_menu = Menu::with_items(app, &[&open, &new_window, &todo_float, &quit])?;
                app.manage(ui_language::TrayLabels([open, new_window, todo_float, quit]));
                // macOS 用单色 template 图标（细环，系统按菜单栏深浅自动反色）；
                // Windows 托盘不做 template 反色——单色细环在深色任务栏上看不见，
                // 用彩色 app 图标（32x32）。
                #[cfg(target_os = "macos")]
                let tray_icon =
                    tauri::image::Image::from_bytes(include_bytes!("../icons/tray-icon.png"))
                        .expect("内嵌托盘图标");
                #[cfg(not(target_os = "macos"))]
                let tray_icon =
                    tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))
                        .expect("内嵌托盘图标");
                TrayIconBuilder::new()
                    .icon(tray_icon)
                    .icon_as_template(cfg!(target_os = "macos"))
                    .tooltip("Collector")
                    .menu(&tray_menu)
                    .show_menu_on_left_click(false)
                    .on_tray_icon_event(move |tray, event| {
                        // 左键单击：显示/聚焦主窗口（隐藏中则唤起）
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            let app = tray.app_handle();
                            if let Some(w) = app.get_webview_window("main") {
                                if w.is_visible().unwrap_or(false) {
                                    let _ = w.set_focus();
                                } else {
                                    show_main(app);
                                }
                            }
                        }
                    })
                    .on_menu_event(move |app, event| match event.id.as_ref() {
                        "open" => show_main(app),
                        // 新窗口打开收集箱（2026-11-07 collector_f314f67a）：当前
                        // 窗口原样保留（正在写的回复不打断），另起主界面窗口
                        "new-window" => {
                            if let Err(e) = spawn_extra_main(app) {
                                println!("[collector] 新窗口创建失败：{e}");
                            }
                        }
                        // 待办浮窗 toggle（可见 = 关闭并唤回主窗；不可见/不存在 =
                        // 打开并收起主窗——与浮窗叉号同一对出入路径）
                        "todo-float" => {
                            let visible = app
                                .get_webview_window("todo-float")
                                .map(|w| w.is_visible().unwrap_or(false))
                                .unwrap_or(false);
                            if visible {
                                close_todo_float_impl(app);
                            } else {
                                let _ = spawn_todo_float(app.clone(), None);
                            }
                        }
                        "quit" => app.exit(0),
                        _ => {}
                    })
                    .build(app)?;
            }

            // 快捷输入小窗：隐藏待命，全局快捷键唤起（前端 #/quick 渲染
            // QuickCapture；选项与注释见 build_quick）。建完即起闲置计时——
            // 10 分钟未被唤起就销毁回收 WebView 进程，日常挂机仅 main 一窗
            // 有 webview（QuickIdle，2026-10-14 内存优化；快捷键冷建恢复）。
            build_quick(app.handle())?;
            arm_quick_idle(app.handle());

            // 多窗预热备窗（2026-10-11 用户定调撤除启动预建）：不常驻第三个
            // WebView——每个 WKWebView 独占进程，三窗 × 完整前端在 dev 模式
            // 是发烫/卡顿主因（当日诊断实锤）。备窗改由 spawn_quick_win 在
            // 多窗会话进行中按需补，会话结束 close_quick_win 收回（回 2 窗）。
            // 2026-10-14 起 quick 常驻窗同样不再常驻进程：闲置 10 分钟销毁
            // （QuickIdle），唤起时快捷键回调 get-or-create 冷建。

            // 默认 ⌘Space；被系统（Spotlight/输入法）占用则回退 ⌥Space
            let state = app.state::<ActiveShortcuts>();
            let try_register = |mods: &[&str], key: &str| -> Option<String> {
                // 实验实例不占全局快捷键（会抢用户正式实例的热键，而实验实例写路径是假的）
                if mem_lab::on() {
                    return None;
                }
                let args: Vec<String> = mods.iter().map(|s| s.to_string()).collect();
                let name = format!("{}+{}", args.join("+"), key);
                match build_shortcut(&args, key).ok().filter(|s| {
                    let gs = app.global_shortcut();
                    if gs.register(*s).is_ok() {
                        true
                    } else {
                        let _ = gs.unregister(*s);
                        false
                    }
                }) {
                    Some(s) => {
                        state.0.lock().unwrap().quick = Some((s, name.clone()));
                        println!("[collector] global shortcut (quick): {name}");
                        Some(name)
                    }
                    None => None,
                }
            };
            // 默认快捷键（平台分支，2026-10-26 Windows 端；2026-11-04
            // collector_54386ec2 Windows quick 默认改 Alt+Space；2026-11-07
            // collector_47e9f739 macOS 默认也改 ⌥Space）：macOS 默认 ⌥Space
            // （旧默认 ⌘Space 与系统 Spotlight/输入法冲突率高，实际装机大多
            // 被占回退到 ⌥Space——干脆默认就是它；被占才回退 ⌘Space）；
            // Windows 不能用 Win+Space（系统输入法切换，注册必失败）也不用
            // Ctrl+Space（中文输入法切换）——Alt+Space 与 macOS ⌥Space
            // 心智对齐（注册被占则回退旧默认 Ctrl+Alt+Space）。
            #[cfg(target_os = "macos")]
            {
                if try_register(&["alt"], "Space").is_none() {
                    let _ = try_register(&["super"], "Space");
                }
            }
            #[cfg(not(target_os = "macos"))]
            {
                if try_register(&["alt"], "Space").is_none() {
                    let _ = try_register(&["ctrl", "alt"], "Space");
                }
            }
            // 主界面快捷键（2026-09-27 用户需求，默认 ⌥⌘Space 可自定义）：
            // toggle 语义见 handler。macOS 被占用回退 ⌃⌘Space；Windows 默认
            // Ctrl+Shift+Space（回退 Ctrl+Alt+Shift+Space）。
            let try_register_main = |mods: &[&str], key: &str| -> Option<String> {
                if mem_lab::on() {
                    return None;
                }
                let args: Vec<String> = mods.iter().map(|s| s.to_string()).collect();
                let name = format!("{}+{}", args.join("+"), key);
                match build_shortcut(&args, key).ok().filter(|s| {
                    let gs = app.global_shortcut();
                    if gs.register(*s).is_ok() {
                        true
                    } else {
                        let _ = gs.unregister(*s);
                        false
                    }
                }) {
                    Some(s) => {
                        state.0.lock().unwrap().main = Some((s, name.clone()));
                        println!("[collector] global shortcut (main): {name}");
                        Some(name)
                    }
                    None => None,
                }
            };
            #[cfg(target_os = "macos")]
            {
                if try_register_main(&["alt", "super"], "Space").is_none() {
                    let _ = try_register_main(&["ctrl", "super"], "Space");
                }
            }
            #[cfg(not(target_os = "macos"))]
            {
                if try_register_main(&["ctrl", "shift"], "Space").is_none() {
                    let _ = try_register_main(&["ctrl", "alt", "shift"], "Space");
                }
            }

            // 兜底：主窗口 visible:false 由前端就绪后 show，若前端 3s 内没起来
            // （如 vite dev 未启动），强制显示避免"无窗口"假死
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(3));
                // 后台（托盘）启动不强显（主窗保持隐藏是登录自启的目标形态，
                // 托盘/快捷键仍可唤起，非假死）；记账闭合同 show_main_once
                if HIDDEN_START.load(std::sync::atomic::Ordering::Relaxed) {
                    println!("[collector] hidden start: skip 3s fallback show");
                    MAIN_EVER_SHOWN.store(true, std::sync::atomic::Ordering::Relaxed);
                    return;
                }
                if let Some(w) = handle.get_webview_window("main") {
                    if !w.is_visible().unwrap_or(true) {
                        let _ = w.show();
                        // 记账同 show_main_once：这次强显后前端的首次挂载调用
                        // 不再二次 show（此时窗口已可见，记上只是账目闭合）
                        MAIN_EVER_SHOWN.store(true, std::sync::atomic::Ordering::Relaxed);
                    }
                }
            });
            Ok(())
        })
        // App 菜单事件（2026-10-24）：自定义 Select All（edit-select-all）的
        // ⌘A key equivalent 在此转发（托盘菜单事件走 TrayIcon 自己的
        // on_menu_event，两处 id 不重叠）。⚠️ 勿 find(is_focused) 再 emit
        //（2026-10-24 专项排查实锤的结构性死链）：quick 窗为 key window 时
        // WKWebView 自己认领 ⌘A（performKeyEquivalent → DOM keydown →
        // tiptap Mod-a），菜单项根本不触发；**菜单项唯一触发的场景恰恰是
        // WebView 拒绝了键等效——即没有任何窗口是 key/focused**——此时刻意
        // 找「is_focused 的窗口」必然 None → 不 emit → ⌘A 死。emit 本就是
        // 广播全部窗口（前端按 document.activeElement 自路由到聚焦编辑器），
        // 直接广播即正确。
        .on_menu_event(|app, event| {
            if event.id.as_ref() == "edit-select-all" {
                let _ = app.emit("edit-select-all", ());
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // 点 Dock 图标唤起主窗（2026-09-29 实锤「有时有效有时无效」）：
            // 主窗藏托盘（关窗=hide）时 macOS 只 activate app、不会 show
            // 显式隐藏的窗口——「有效」的场景全是主窗尚可见（仅失焦/被盖，
            // 纯系统行为）。Reopen（Dock 点击 / Finder 双击）里显式唤起，
            // 与托盘左键同款 show_main
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = &event {
                show_main(app);
            }
            // macOS「打开方式」传入文件（2026-11-02 collector_4ebe140a）：
            // Finder 右键选 Collector 打开 → Opened 事件（RunEvent 变体仅
            // macOS/iOS/Android 存在）。收文件 + 唤起 quick 插入，见
            // handle_opened_files
            #[cfg(all(desktop, target_os = "macos"))]
            if let tauri::RunEvent::Opened { urls } = &event {
                handle_opened_files(app, urls);
            }
            #[cfg(not(target_os = "macos"))]
            {
                let _ = (app, event);
            }
        });
}

#[cfg(all(test, desktop))]
mod tests {
    use super::{bezier_y, list_dir_names};

    /// list_local_projects 的 readdir 内核：只收目录（文件/zip 排除）、
    /// 大小写不敏感排序、路径不存在返回空表（2026-11-04 collector_f0874721）。
    #[test]
    fn list_dir_names_dirs_only_and_sorted() {
        let base = std::env::temp_dir().join(format!("collector-lp-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let root = base.join("projects");
        std::fs::create_dir_all(root.join("Beta-proj")).unwrap();
        std::fs::create_dir_all(root.join("alpha")).unwrap();
        for (name, target) in [
            ("uc-web-ship", "/projects/unified-collector/.git/worktrees/ship"),
            ("collector-release", "../unified-collector/.git/worktrees/release"),
            ("uc-personal", "/projects/other/.git/worktrees/personal"),
        ] {
            std::fs::create_dir_all(root.join(name)).unwrap();
            std::fs::write(root.join(name).join(".git"), format!("gitdir: {target}\n")).unwrap();
        }
        std::fs::write(root.join("not-a-dir.zip"), b"x").unwrap();
        let names = list_dir_names(root.clone());
        assert_eq!(names, ["alpha", "Beta-proj", "uc-personal"]);
        // 不存在的路径：空表不炸
        assert!(list_dir_names(base.join("nope")).is_empty());
        let _ = std::fs::remove_dir_all(&base);
    }

    /// agent-float 隐入动画的曲线求值（2026-11-20 collector_2fdca3a3）：
    /// 端点恒等（t=0→0、t=1→1——动画首尾不缺帧不越界）、全程单调（位移
    /// 不回弹——回弹会视觉抖动）。
    #[test]
    fn bezier_y_endpoints_and_monotonic() {
        let curves = [
            ((0.4, 0.0), (1.0, 1.0)),   // 滑出 ease-in
            ((0.22, 1.0), (0.36, 1.0)), // 滑回 项目统一曲线
        ];
        for (p1, p2) in curves {
            assert!((bezier_y(p1, p2, 0.0) - 0.0).abs() < 1e-6);
            assert!((bezier_y(p1, p2, 1.0) - 1.0).abs() < 1e-6);
            let mut prev = 0.0f64;
            let mut x = 0.01;
            while x <= 1.0 {
                let y = bezier_y(p1, p2, x);
                assert!(y >= prev - 1e-9, "曲线非单调 @x={x}: {prev} → {y}");
                prev = y;
                x += 0.01;
            }
        }
    }
}
