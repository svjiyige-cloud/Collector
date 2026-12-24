//! rt-data 下行闸门（2026-12-24 collector_d8af8f55 根治 WebView 慢性内存增长）。
//!
//! 根因（复现与排除记录见 docs/claude/data-sync.md「WebView 内存增长」）：
//! macOS 上 JavaScriptCore 在内存 ≥16GB 的机器走「激进增长」策略——Eden 要攒到
//! 存活堆的约 3 倍才回收，老生代更久；`app.emit` 的每一帧数据都先在**每个**
//! WebView 里物化成对象（quick 窗即便丢弃不属于自己的帧也要付这份代价），所以
//! 只要后台有流量、没人看界面，WebView 也会一路爬到 1.5GB 触发守护重启。垃圾
//! 本身可回收，问题是没人看着的时候根本不该产生。
//!
//! 两道闸，扣住的帧只记不丢（Rust 侧订阅与缓存照常），放开时发 `rt-resume`
//! 让前端补拉变过的订阅：
//!
//! 1. **全局「人不在」**：锁屏 / 主显示器息屏，或无键鼠输入达到
//!    [`AWAY_AFTER_SECS`]。豁免帧照常发，其余全部扣住。
//! 2. **按窗口「看不见」**（隐藏到托盘 / 最小化）：该窗口只收豁免帧与**钉住的**
//!    订阅，其余扣住并记下变过的 key；窗口重新可见时给它单独发 `rt-resume`。
//!    人在电脑前但把主窗收进托盘一整天，就是这一道在管。
//!
//! 两类帧永远豁免：一次性查询（`qonce:*`，等待方在等首帧，扣住只会让它超时）
//! 与未读通知瘦订阅（新通知的到达横幅、铃声全靠它——用户坐在屏幕前不动键鼠
//! 等结果是最常见的用法，不能因为没输入就收不到通知）。钉住的订阅由前端经
//! `rt_gate_pin` 登记：到期提醒、「发给我的」到达通知这些后台职能挂在主窗、读
//! 收件箱行集，主窗收在托盘时也必须照常工作。其余事件（状态心跳、等票、写失败
//! 等）体量很小，不经闸门。
//!
//! 仅 macOS（策略与空闲/锁屏探测都是 macOS 的事）；其他平台 [`emit_data`] 原样
//! 广播。

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex, MutexGuard};
use std::time::Duration;

use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime};

/// 用户无键鼠输入达到这么久也算「人不在」。取 30 分钟而不是 10 分钟：坐在屏幕前
/// 看通知、盯进度常常十几分钟不碰键鼠，这段时间界面必须照常更新（锁屏/息屏那条
/// 路不受这个阈值约束，夜间该停照停）。
pub const AWAY_AFTER_SECS: u64 = 1800;
/// 状态探测节拍：用户回来 / 窗口重新可见后最多这么久恢复下发。
const TICK_SECS: u64 = 2;
/// 每个窗口记的变过的订阅 key 上限：key 是查询 JSON 串，满了就不再记，回执里
/// 给 null 让前端回落全量补拉。
const MAX_DIRTY: usize = 400;
/// 每个窗口每个槽位只钉一个 key；槽位数上限 purely 防御。
const MAX_PINS: usize = 8;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

static AWAY: AtomicBool = AtomicBool::new(false);
static STARTED: AtomicBool = AtomicBool::new(false);
static AWAY_DROPPED: AtomicU64 = AtomicU64::new(0);
static AWAY_DROPPED_BYTES: AtomicU64 = AtomicU64::new(0);
/// 各窗口的闸门状态（按窗口 label；窗口销毁后由节拍清掉）。
static WINS: LazyLock<Mutex<HashMap<String, WinGate>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
/// 钉住的订阅：窗口 label → 槽位 → key（见模块头第 2 道闸）。
static PINS: LazyLock<Mutex<HashMap<String, BTreeMap<String, String>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Transition {
    Unchanged,
    /// 进入「人不在」。
    Away,
    /// 用户回来。
    Back,
}

/// 全局「人不在」判定与迁移（纯逻辑，单元测试直接覆盖）。
#[derive(Debug)]
pub struct Gate {
    away_after: u64,
    away: bool,
    away_since_ms: Option<u64>,
    /// 最近一次「人不在」持续了多久（秒）——回到活跃时定格，供回执日志与前端诊断。
    last_away_secs: u64,
}

impl Gate {
    pub fn new(away_after: u64) -> Self {
        Gate { away_after, away: false, away_since_ms: None, last_away_secs: 0 }
    }

    /// 一次探测：`idle_secs` = 当前距上次键鼠输入的秒数，`now_ms` = 当前时刻，
    /// `blocked` = 锁屏或主显示器休眠（不用等空闲阈值，立刻算「人不在」）。
    pub fn observe(&mut self, idle_secs: u64, now_ms: u64, blocked: bool) -> Transition {
        let away = blocked || idle_secs >= self.away_after;
        match (self.away, away) {
            (false, true) => {
                self.away = true;
                self.away_since_ms = Some(now_ms.saturating_sub(idle_secs.min(self.away_after) * 1000));
                Transition::Away
            }
            (true, false) => {
                self.last_away_secs =
                    self.away_since_ms.map_or(0, |since| now_ms.saturating_sub(since) / 1000);
                self.away_since_ms = None;
                self.away = false;
                Transition::Back
            }
            _ => Transition::Unchanged,
        }
    }

    pub fn is_away(&self) -> bool {
        self.away
    }

    /// 当前这次「人不在」已持续多久（秒）；不在该状态返回 None。
    #[cfg(test)]
    pub fn away_for_secs(&self, now_ms: u64) -> Option<u64> {
        self.away_since_ms.map(|since| now_ms.saturating_sub(since) / 1000)
    }

    /// 最近一次「人不在」持续了多久（秒），回到活跃后定格。
    pub fn last_away_secs(&self) -> u64 {
        self.last_away_secs
    }
}

/// 单个窗口的闸门状态（纯逻辑，单元测试直接覆盖）。
#[derive(Debug)]
pub struct WinGate {
    /// 这个窗口此刻用户看得见（可见且没最小化）。首次对账前按「看得见」处理。
    watchable: bool,
    known: bool,
    /// 本轮被扣的第一帧时刻（回执里的「停了多久」）。
    gated_since_ms: Option<u64>,
    dirty: BTreeSet<String>,
    /// key 记满了（回执里 keys 给 null，前端回落全量补拉）。
    dirty_full: bool,
    dropped: u64,
    dropped_bytes: u64,
}

impl Default for WinGate {
    fn default() -> Self {
        WinGate {
            watchable: true,
            known: false,
            gated_since_ms: None,
            dirty: BTreeSet::new(),
            dirty_full: false,
            dropped: 0,
            dropped_bytes: 0,
        }
    }
}

impl WinGate {
    /// 可见性对账。返回 Some(true) = 刚重新看得见，Some(false) = 刚看不见，
    /// None = 没变化或首次对账。变看不见时**不清账**：此前被扣的帧（人不在期间
    /// 欠下的）要留到它重新可见、人也在的时候一并补拉。
    pub fn set_watchable(&mut self, watchable: bool) -> Option<bool> {
        let was = if self.known { Some(self.watchable) } else { None };
        self.known = true;
        self.watchable = watchable;
        match (was, watchable) {
            (Some(false), true) => Some(true),
            (Some(true), false) => Some(false),
            _ => None,
        }
    }

    /// 这一帧要不要扣住：人不在，或者窗口看不见且这个 key 没钉。
    pub fn gates(&self, away: bool, pinned: bool) -> bool {
        away || (!pinned && self.known && !self.watchable)
    }

    /// 记一帧被扣。
    pub fn note_dropped(&mut self, key: &str, bytes: u64, now_ms: u64) {
        self.gated_since_ms.get_or_insert(now_ms);
        self.dropped += 1;
        self.dropped_bytes += bytes;
        if key.is_empty() {
            return;
        }
        if self.dirty.contains(key) || self.dirty.len() < MAX_DIRTY {
            self.dirty.insert(key.to_string());
        } else {
            self.dirty_full = true;
        }
    }

    pub fn has_blocked(&self) -> bool {
        self.dropped > 0
    }

    /// 取走回执（调用后记账清零）：`{secs, dropped, keys}`，前端据此只补拉变过的订阅。
    pub fn take_receipt(&mut self, now_ms: u64) -> Value {
        let secs = self.gated_since_ms.map_or(0, |since| now_ms.saturating_sub(since) / 1000);
        let full = std::mem::take(&mut self.dirty_full);
        let keys = std::mem::take(&mut self.dirty);
        let dropped = std::mem::take(&mut self.dropped);
        self.dropped_bytes = 0;
        self.gated_since_ms = None;
        json!({
            "secs": secs,
            "dropped": dropped,
            "keys": if full || keys.len() >= MAX_DIRTY { Value::Null } else { json!(keys) },
        })
    }

}

/// 未读通知瘦订阅的 key（`{"items":{"$":{"where":{"createdAt":{"$gt":<水位>}}}}}`，
/// 见 web/src/lib/notice-pool.ts）：到达提醒专用通路，永不扣。
fn is_notice_thin_key(key: &str) -> bool {
    const PREFIX: &str = "{\"items\":{\"$\":{\"where\":{\"createdAt\":{\"$gt\":";
    // 前缀之后只允许「一串数字 + 恰好五个右花括号」——多带一个条件的查询不算瘦订阅
    key.strip_prefix(PREFIX).is_some_and(|rest| {
        match rest.strip_suffix("}}}}}") {
            Some(digits) => !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()),
            None => false,
        }
    })
}

/// 永不扣的帧：一次性查询与未读通知瘦订阅。
pub fn is_exempt(key: &str) -> bool {
    key.starts_with("qonce:") || is_notice_thin_key(key)
}

fn is_pinned(key: &str) -> bool {
    lock(&PINS).values().any(|slots| slots.values().any(|k| k == key))
}

/// 前端登记/解除钉住的订阅（`rt_gate_pin` 命令）。
pub fn pin(label: &str, slot: &str, key: Option<&str>) {
    let Some(key) = key else {
        if let Some(slots) = lock(&PINS).get_mut(label) {
            slots.remove(slot);
        }
        return;
    };
    let mut pins = lock(&PINS);
    let slots = pins.entry(label.to_string()).or_default();
    if slots.len() >= MAX_PINS && !slots.contains_key(slot) {
        slots.clear();
    }
    slots.insert(slot.to_string(), key.to_string());
}

fn target_label(target: &EventTarget) -> Option<&str> {
    match target {
        EventTarget::AnyLabel { label }
        | EventTarget::Window { label }
        | EventTarget::Webview { label }
        | EventTarget::WebviewWindow { label } => Some(label),
        _ => None,
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 当前是否「人不在」（全局闸门关着）。
pub fn is_away() -> bool {
    AWAY.load(Ordering::Relaxed)
}

/// 仅供日志与实验模式：各窗口此刻是否被按窗口闸门扣着。
pub fn gated_labels() -> Vec<String> {
    lock(&WINS)
        .iter()
        .filter(|(_, w)| w.known && !w.watchable)
        .map(|(l, _)| l.clone())
        .collect()
}

/// 距上次键鼠输入的秒数（CoreGraphics 会话事件源，系统级：别的应用里的输入也算）。
#[cfg(target_os = "macos")]
pub fn idle_secs() -> u64 {
    // 实验用：调试构建可把空闲秒数钉死（配合 COLLECTOR_MEM_LAB 验证闸门两侧）
    #[cfg(debug_assertions)]
    if let Some(v) = std::env::var("COLLECTOR_RT_GATE_FORCE_IDLE_SECS")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
    {
        return v;
    }
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state_id: i32, event_type: u32) -> f64;
    }
    // kCGEventSourceStateCombinedSessionState / kCGAnyInputEventType
    const COMBINED_SESSION_STATE: i32 = 0;
    const ANY_INPUT_EVENT: u32 = 0xFFFF_FFFF;
    unsafe {
        CGEventSourceSecondsSinceLastEventType(COMBINED_SESSION_STATE, ANY_INPUT_EVENT)
            .max(0.0) as u64
    }
}

#[cfg(not(target_os = "macos"))]
pub fn idle_secs() -> u64 {
    0
}

/// 锁屏或主显示器休眠（CoreGraphics 会话字典 + 显示器电源状态）。
#[cfg(target_os = "macos")]
pub fn screen_locked_or_asleep() -> bool {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGMainDisplayID() -> u32;
        /// boolean_t（unsigned int）
        fn CGDisplayIsAsleep(display: u32) -> u32;
        fn CGSessionCopyCurrentDictionary() -> *mut std::ffi::c_void;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithCString(
            alloc: *const std::ffi::c_void,
            c_str: *const u8,
            encoding: u32,
        ) -> *mut std::ffi::c_void;
        fn CFDictionaryGetValue(
            the_dict: *const std::ffi::c_void,
            key: *const std::ffi::c_void,
        ) -> *const std::ffi::c_void;
        /// Boolean（unsigned char）
        fn CFBooleanGetValue(value: *const std::ffi::c_void) -> u8;
        fn CFRelease(cf: *mut std::ffi::c_void);
    }
    // kCFStringEncodingUTF8
    const UTF8: u32 = 0x0800_0100;
    const LOCKED_KEY: &[u8] = b"CGSSessionScreenIsLocked\0";
    unsafe {
        if CGDisplayIsAsleep(CGMainDisplayID()) != 0 {
            return true;
        }
        let session = CGSessionCopyCurrentDictionary();
        if session.is_null() {
            return false;
        }
        let key = CFStringCreateWithCString(std::ptr::null(), LOCKED_KEY.as_ptr(), UTF8);
        if key.is_null() {
            CFRelease(session);
            return false;
        }
        let value = CFDictionaryGetValue(session, key);
        let locked = !value.is_null() && CFBooleanGetValue(value) != 0;
        CFRelease(key);
        CFRelease(session);
        locked
    }
}

#[cfg(not(target_os = "macos"))]
pub fn screen_locked_or_asleep() -> bool {
    false
}

fn away_after() -> u64 {
    // 实验用：调试构建可用环境变量改阈值（release 恒为默认值）
    #[cfg(debug_assertions)]
    if let Some(v) = std::env::var("COLLECTOR_RT_GATE_IDLE_SECS")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
    {
        return v;
    }
    AWAY_AFTER_SECS
}

/// 实验模式专用（仅调试构建，release 不含）：窗口可见性覆盖与流量计数。
#[cfg(debug_assertions)]
static OVERRIDE: LazyLock<Mutex<HashMap<String, bool>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
#[cfg(debug_assertions)]
static STATS: Mutex<[u64; 5]> = Mutex::new([0; 5]);

/// 实验模式专用（仅调试构建）：把某个窗口的可见性钉成指定值，验证「重新可见 →
/// rt-resume → 前端补拉」这条链路——实验实例不许真的把窗口摆到用户屏幕上。
#[cfg(debug_assertions)]
pub fn set_watch_override(label: &str, watchable: Option<bool>) {
    let mut g = lock(&OVERRIDE);
    match watchable {
        Some(v) => {
            g.insert(label.to_string(), v);
        }
        None => {
            g.remove(label);
        }
    }
}

#[cfg(debug_assertions)]
fn watch_override(label: &str) -> Option<bool> {
    lock(&OVERRIDE).get(label).copied()
}

#[cfg(not(debug_assertions))]
fn watch_override(_label: &str) -> Option<bool> {
    None
}

/// 实验模式专用（仅调试构建）：`[豁免直发, 按窗口扣帧, 按窗口扣KB, 人不在扣帧, 全量下发]`。
#[cfg(debug_assertions)]
pub fn stats() -> [u64; 5] {
    *lock(&STATS)
}

#[cfg(debug_assertions)]
fn stat(i: usize, n: u64) {
    lock(&STATS)[i] += n;
}

#[cfg(not(debug_assertions))]
fn stat(_i: usize, _n: u64) {}

/// setup 阶段调用：起状态探测节拍（幂等）。非 macOS 无事可做——没有闸门。
pub fn start<R: Runtime>(app: AppHandle<R>) {
    if cfg!(not(target_os = "macos")) {
        return;
    }
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let mut gate = Gate::new(away_after());
        loop {
            tokio::time::sleep(Duration::from_secs(TICK_SECS)).await;
            let now = now_ms();
            let idle = idle_secs();
            let blocked = screen_locked_or_asleep();
            let mut back = false;
            match gate.observe(idle, now, blocked) {
                Transition::Away => {
                    AWAY.store(true, Ordering::Relaxed);
                    AWAY_DROPPED.store(0, Ordering::Relaxed);
                    AWAY_DROPPED_BYTES.store(0, Ordering::Relaxed);
                    println!(
                        "[rtstore] 用户离开（{}）：rt-data 暂停下发",
                        if blocked { "锁屏/息屏".to_string() } else { format!("{idle}s 无输入") }
                    );
                }
                Transition::Back => back = true,
                Transition::Unchanged => {}
            }
            let away = gate.is_away();

            // 窗口可见性对账（窗口状态查询要过主线程，放在锁外）
            let live: Vec<(String, bool)> = app
                .webview_windows()
                .into_iter()
                .map(|(label, w)| {
                    let watchable = w.is_visible().unwrap_or(true) && !w.is_minimized().unwrap_or(false);
                    (label, watchable)
                })
                .collect();
            let mut receipts: Vec<(String, Value)> = Vec::new();
            let mut notes: Vec<String> = Vec::new();
            {
                let mut wins = lock(&WINS);
                let mut pins = lock(&PINS);
                for (label, watchable) in &live {
                    let w = wins.entry(label.clone()).or_default();
                    let watchable = watch_override(label).unwrap_or(*watchable);
                    match w.set_watchable(watchable) {
                        Some(false) => {
                            // 人不在期间变看不见：不清账，等它重新可见且人回来时一起补拉
                            notes.push(format!("{label} 不可见（收起/最小化）：未钉住的订阅暂停下发"));
                        }
                        Some(true) if !away && w.has_blocked() => {
                            receipts.push((label.clone(), w.take_receipt(now)));
                        }
                        _ => {}
                    }
                }
                wins.retain(|label, w| {
                    let keep = live.iter().any(|(l, _)| l == label);
                    if !keep && w.known && !w.watchable {
                        notes.push(format!("{label} 已销毁：清掉它的闸门记账"));
                    }
                    keep
                });
                pins.retain(|label, _| live.iter().any(|(l, _)| l == label));
            }
            for n in notes {
                println!("[rtstore] {n}");
            }
            if back {
                AWAY.store(false, Ordering::Relaxed);
                let frames = AWAY_DROPPED.load(Ordering::Relaxed);
                let bytes = AWAY_DROPPED_BYTES.load(Ordering::Relaxed);
                let secs = gate.last_away_secs();
                println!(
                    "[rtstore] 用户回来：离开 {} 分钟扣住 {} 帧（约 {}KB），已恢复并通知可见窗口补拉",
                    secs / 60,
                    frames,
                    bytes / 1024
                );
                // 看得见的窗口现在就补拉；仍看不见的留着账，等它们重新可见
                let mut wins = lock(&WINS);
                for (label, w) in wins.iter_mut() {
                    if w.watchable && w.has_blocked() {
                        receipts.push((label.clone(), w.take_receipt(now)));
                    }
                }
            }
            for (label, receipt) in receipts {
                println!("[rtstore] {label} 重新可见：补拉 {} 个变过的订阅", {
                    match &receipt["keys"] {
                        Value::Array(a) => a.len().to_string(),
                        _ => "全部".to_string(),
                    }
                });
                let _ = app.emit_to(label.as_str(), "rt-resume", receipt);
            }
        }
    });
}

/// `rt-data` 的唯一出口：豁免帧原样广播，其余按两道闸逐窗口决定发还是扣。
pub fn emit_data<R: Runtime>(app: &AppHandle<R>, payload: Value) {
    let key = payload.get("key").and_then(Value::as_str).unwrap_or("");
    if is_exempt(key) {
        stat(0, 1);
        let _ = app.emit("rt-data", payload);
        return;
    }
    let away = AWAY.load(Ordering::Relaxed);
    let pinned = is_pinned(key);
    let now = now_ms();
    let mut gated: Vec<String> = Vec::new();
    {
        let mut wins = lock(&WINS);
        for (label, w) in wins.iter_mut() {
            if w.gates(away, pinned) {
                gated.push(label.clone());
            }
        }
        if away || !gated.is_empty() {
            let bytes = payload.to_string().len() as u64;
            for label in &gated {
                if let Some(w) = wins.get_mut(label) {
                    w.note_dropped(key, bytes, now);
                }
            }
            if away {
                AWAY_DROPPED.fetch_add(1, Ordering::Relaxed);
                AWAY_DROPPED_BYTES.fetch_add(bytes, Ordering::Relaxed);
            } else {
                stat(1, 1);
                stat(2, bytes / 1024);
            }
        }
    }
    if away {
        stat(3, 1);
        return;
    }
    if gated.is_empty() {
        stat(4, 1);
        let _ = app.emit("rt-data", payload);
        return;
    }
    let _ = app.emit_filter("rt-data", payload, move |target| {
        !target_label(target).is_some_and(|l| gated.iter().any(|g| g == l))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idle_threshold_flips_both_ways() {
        let mut g = Gate::new(600);
        assert!(!g.is_away());
        assert_eq!(g.observe(599, 10_000, false), Transition::Unchanged);
        assert_eq!(g.observe(600, 11_000, false), Transition::Away);
        assert!(g.is_away());
        assert_eq!(g.observe(3600, 12_000, false), Transition::Unchanged);
        assert_eq!(g.observe(0, 13_000, false), Transition::Back);
        assert!(!g.is_away());
        assert_eq!(g.observe(0, 14_000, false), Transition::Unchanged);
    }

    #[test]
    fn lock_or_sleep_gates_immediately_and_unlock_restores() {
        let mut g = Gate::new(1800);
        assert_eq!(g.observe(3, 10_000, true), Transition::Away);
        assert!(g.is_away());
        // 锁屏期间哪怕有输入事件（合盖唤醒的抖动）也不算回来
        assert_eq!(g.observe(0, 20_000, true), Transition::Unchanged);
        assert_eq!(g.observe(0, 21_000, false), Transition::Back);
        assert!(!g.is_away());
    }

    #[test]
    fn away_duration_counts_from_threshold_crossing() {
        let mut g = Gate::new(600);
        // 空闲越过阈值才算离开：起点记在阈值线（启动时用户早已离开，不算成离开了几小时）
        assert_eq!(g.observe(3600, 5_000_000, false), Transition::Away);
        assert_eq!(g.away_for_secs(5_000_000), Some(600));
        assert_eq!(g.observe(1, 5_602_000, false), Transition::Back);
        assert_eq!(g.away_for_secs(5_602_000), None);
        assert_eq!(g.last_away_secs(), 1_202);
        // 锁屏离开：刚用过电脑就锁屏，起点 ≈ 锁屏那一刻（只回溯这几秒空闲）
        let mut g = Gate::new(600);
        assert_eq!(g.observe(5, 100_000, true), Transition::Away);
        assert_eq!(g.away_for_secs(100_000), Some(5));
        assert_eq!(g.observe(0, 400_000, false), Transition::Back);
        assert_eq!(g.last_away_secs(), 305);
    }

    #[test]
    fn exempt_frames_are_never_dropped() {
        let thin = "{\"items\":{\"$\":{\"where\":{\"createdAt\":{\"$gt\":1798000000000}}}}}";
        assert!(is_exempt(thin));
        assert!(is_exempt("qonce:12:win-uid"));
        // 同样带 createdAt 过滤但不是瘦订阅形状的（多条件）不豁免
        assert!(!is_exempt("{\"items\":{\"$\":{\"where\":{\"createdAt\":{\"$gt\":1},\"resolved\":false}}}}"));
        assert!(!is_exempt("{\"items\":{\"$\":{\"where\":{\"resolved\":false,\"createdAt\":{\"$gt\":1}}}}"));
        assert!(!is_exempt(""));
    }

    #[test]
    fn hidden_window_gates_unless_pinned_or_exempt() {
        let mut w = WinGate::default();
        // 首次对账前不扣（宁可多发，不能漏），也不报迁移
        assert!(!w.gates(false, false));
        assert_eq!(w.set_watchable(true), None);
        assert_eq!(w.set_watchable(false), Some(false));
        assert!(w.gates(false, false), "看不见且没钉 = 扣");
        assert!(!w.gates(false, true), "看不见但钉住 = 发");
        assert!(w.gates(true, true), "人不在时钉住的也扣（夜间没人看，提醒用到的行集内存里已有）");
        assert_eq!(w.set_watchable(true), Some(true));
        assert!(!w.gates(false, false), "看得见 = 发");
        assert_eq!(w.set_watchable(true), None, "没变化不重复迁移");
    }

    #[test]
    fn receipt_lists_only_keys_changed_while_gated() {
        let mut w = WinGate::default();
        w.set_watchable(false);
        w.note_dropped("{\"a\":1}", 100, 1_000);
        w.note_dropped("{\"a\":1}", 100, 2_000);
        w.note_dropped("{\"b\":2}", 300, 3_000);
        let r = w.take_receipt(61_000);
        assert_eq!(r["secs"], 60);
        assert_eq!(r["dropped"], 3);
        assert_eq!(r["keys"], json!(["{\"a\":1}", "{\"b\":2}"]));
        assert!(!w.has_blocked(), "取走回执后记账清零");
        assert_eq!(w.take_receipt(70_000)["dropped"], 0);
    }

    #[test]
    fn receipt_falls_back_to_full_resync_when_keys_overflow() {
        let mut w = WinGate::default();
        w.set_watchable(false);
        for k in 0..(MAX_DIRTY + 3) {
            w.note_dropped(&format!("k{k}"), 1, 1_000);
        }
        let r = w.take_receipt(2_000);
        assert_eq!(r["dropped"].as_u64(), Some((MAX_DIRTY + 3) as u64));
        assert!(r["keys"].is_null(), "记不全就给 null，前端全量补拉");
    }

    #[test]
    fn dirty_keys_stop_growing_at_cap() {
        let mut w = WinGate::default();
        for k in 0..(MAX_DIRTY + 5) {
            w.note_dropped(&k.to_string(), 1, 1_000);
        }
        assert_eq!(w.dirty.len(), MAX_DIRTY);
        assert!(w.dirty_full);
        // 已在集合里的 key 重复出现不受上限影响
        w.note_dropped("1", 1, 1_000);
        assert_eq!(w.dirty.len(), MAX_DIRTY);
    }

    #[test]
    fn pins_are_per_window_and_replaceable() {
        let key = "{\"items\":{\"$\":{\"limit\":200}}}";
        pin("main", "inbox", Some(key));
        assert!(is_pinned(key));
        // 换窗（分页扩 limit）= 同槽位换 key，旧 key 不再钉
        let wider = "{\"items\":{\"$\":{\"limit\":400}}}";
        pin("main", "inbox", Some(wider));
        assert!(!is_pinned(key));
        assert!(is_pinned(wider));
        pin("main", "inbox", None);
        assert!(!is_pinned(wider));
    }
}
