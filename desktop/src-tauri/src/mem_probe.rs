//! mem_probe —— Windows 桌面端内存/CPU 自诊断（2026-12-04 collector_3a156ffe
//! 「Windows 端 Collector 进程内存暴涨」排查；用户授权注入调试收集数据——
//! 现阶段 Windows 端仅内部成员使用，无数据面顾虑）。
//!
//! 每 5 分钟采样一次，`app.emit("mem-snapshot", …)` → 前端 rt-bridge 监听 →
//! `logDiag("mem", …)` 进 deviceLog 云端通道（排查侧 get_device_log 直接看
//! 趋势，云端留 3 小时 = 36 个采样点）：
//! - 主进程（collector.exe）：WorkingSet / PrivateBytes / CPU%（GetProcessTimes
//!   跨采样窗口差值——空闲态 CPU 恒高是这次事故的关键信号之一）
//! - 子孙进程树（WebView2 全部子孙）：逐进程 名字+PID+WorkingSet 与合计
//!   ——任务管理器「Collector 行聚合值 5.9GB」的构成拆解（主进程 vs
//!   WebView2 谁在涨），远程一眼定位，不再依赖用户手工抄数。
//!
//! 采样成本：一次 Toolhelp32 全进程快照几 ms，5 分钟一拍可忽略；仅 Windows
//! 编译（其他平台空实现——mac 对照走开发机 ps，无需常驻）。
#![cfg(target_os = "windows")]
#![allow(non_snake_case)]

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::json;
use tauri::{AppHandle, Emitter};

/// 采样间隔（deviceLog 云端 3h 保留 → 36 点趋势足够）。
const PROBE_INTERVAL: Duration = Duration::from_secs(300);

#[link(name = "kernel32")]
extern "system" {
    fn GetCurrentProcess() -> isize;
    fn GetProcessMemoryInfo(process: isize, counters: *mut PROCESS_MEMORY_COUNTERS, cb: u32) -> i32;
    fn GetProcessTimes(
        process: isize,
        creation_time: *mut i64,
        exit_time: *mut i64,
        kernel_time: *mut i64,
        user_time: *mut i64,
    ) -> i32;
    fn CreateToolhelp32Snapshot(flags: u32, process_id: u32) -> isize;
    fn Process32FirstW(snapshot: isize, entry: *mut PROCESSENTRY32W) -> i32;
    fn Process32NextW(snapshot: isize, entry: *mut PROCESSENTRY32W) -> i32;
    fn CloseHandle(handle: isize) -> i32;
}

#[repr(C)]
struct PROCESS_MEMORY_COUNTERS {
    cb: u32,
    page_fault_count: u32,
    peak_working_set_size: usize,
    working_set_size: usize,
    quota_peak_paged_pool_usage: usize,
    quota_paged_pool_usage: usize,
    quota_peak_non_paged_pool_usage: usize,
    quota_non_paged_pool_usage: usize,
    pagefile_usage: usize,
    peak_pagefile_usage: usize,
}

#[repr(C)]
struct PROCESSENTRY32W {
    dw_size: u32,
    cnt_usage: u32,
    th32_process_id: u32,
    th32_default_heap_id: usize,
    th32_module_id: u32,
    cnt_threads: u32,
    th32_parent_process_id: u32,
    pc_pri_class_base: i32,
    dw_flags: u32,
    sz_exe_file: [u16; 260],
}

const TH32CS_SNAPPROCESS: u32 = 0x2;

fn exe_name(e: &PROCESSENTRY32W) -> String {
    let end = e.sz_exe_file.iter().position(|&c| c == 0).unwrap_or(260);
    String::from_utf16_lossy(&e.sz_exe_file[..end])
}

/// 主进程自身内存（WorkingSet / PrivateBytes=pagefile_usage）。
fn self_memory() -> (usize, usize) {
    let mut c = PROCESS_MEMORY_COUNTERS {
        cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        page_fault_count: 0,
        peak_working_set_size: 0,
        working_set_size: 0,
        quota_peak_paged_pool_usage: 0,
        quota_paged_pool_usage: 0,
        quota_peak_non_paged_pool_usage: 0,
        quota_non_paged_pool_usage: 0,
        pagefile_usage: 0,
        peak_pagefile_usage: 0,
    };
    unsafe {
        GetProcessMemoryInfo(
            GetCurrentProcess(),
            &mut c,
            std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        );
    }
    (c.working_set_size, c.pagefile_usage)
}

/// 主进程累计 CPU 时间（kernel+user，100ns 单位；None = 采样失败）。
fn self_cpu_ticks() -> Option<i64> {
    let (mut kt, mut ut) = (0i64, 0i64);
    let (mut ct, mut et) = (0i64, 0i64);
    let ok = unsafe { GetProcessTimes(GetCurrentProcess(), &mut ct, &mut et, &mut kt, &mut ut) };
    if ok == 0 {
        return None;
    }
    Some(kt + ut)
}

/// 全进程表快照（pid → (名字, 父 pid, WorkingSet)）。逐进程开句柄读内存成本
/// 高，WorkingSet 只对「自己 + 子孙」读（下方 tree 拼装时按需取）。
struct ProcRow {
    name: String,
    parent: u32,
}

fn snapshot_procs() -> Vec<(u32, ProcRow)> {
    let mut out = Vec::new();
    unsafe {
        let h = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if h == -1 || h == 0 {
            return out;
        }
        let mut e = PROCESSENTRY32W {
            dw_size: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            cnt_usage: 0,
            th32_process_id: 0,
            th32_default_heap_id: 0,
            th32_module_id: 0,
            cnt_threads: 0,
            th32_parent_process_id: 0,
            pc_pri_class_base: 0,
            dw_flags: 0,
            sz_exe_file: [0; 260],
        };
        if Process32FirstW(h, &mut e) != 0 {
            loop {
                out.push((
                    e.th32_process_id,
                    ProcRow { name: exe_name(&e), parent: e.th32_parent_process_id },
                ));
                if Process32NextW(h, &mut e) == 0 {
                    break;
                }
            }
        }
        CloseHandle(h);
    }
    out
}

/// 子孙进程集合（BFS：自己 pid 起，沿 parent 链向下收全部后代）。
fn descendant_pids(procs: &[(u32, ProcRow)], root: u32) -> Vec<u32> {
    let mut frontier = vec![root];
    let mut seen = std::collections::HashSet::new();
    seen.insert(root);
    let mut out = Vec::new();
    while let Some(p) = frontier.pop() {
        for (pid, row) in procs {
            if row.parent == p && seen.insert(*pid) {
                out.push(*pid);
                frontier.push(*pid);
            }
        }
    }
    out
}

/// 单进程 WorkingSet（OpenProcess + GetProcessMemoryInfo；失败 = 0）。
fn proc_working_set(pid: u32) -> usize {
    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> isize;
    }
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if h == 0 {
        return 0;
    }
    let mut c = PROCESS_MEMORY_COUNTERS {
        cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        page_fault_count: 0,
        peak_working_set_size: 0,
        working_set_size: 0,
        quota_peak_paged_pool_usage: 0,
        quota_paged_pool_usage: 0,
        quota_peak_non_paged_pool_usage: 0,
        quota_non_paged_pool_usage: 0,
        pagefile_usage: 0,
        peak_pagefile_usage: 0,
    };
    let ok = unsafe { GetProcessMemoryInfo(h, &mut c, std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32) };
    unsafe { CloseHandle(h) };
    if ok == 0 {
        0
    } else {
        c.working_set_size
    }
}

fn now_epoch_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// setup 拉起：采样线程（300s 一拍）。幂等性由「setup 只跑一次」保证。
pub fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let self_pid = std::process::id();
        // CPU 基线：首拍就记（首拍 CPU 显示 null——差值窗口未满）
        let mut last_ticks = self_cpu_ticks();
        let mut last_at = std::time::Instant::now();
        // 首拍延迟 60s：躲开启动风暴，先看稳态
        std::thread::sleep(Duration::from_secs(60));
        loop {
            let procs = snapshot_procs();
            let kids = descendant_pids(&procs, self_pid);
            let mut children = Vec::new();
            let mut kids_ws = 0usize;
            for pid in &kids {
                let name = procs
                    .iter()
                    .find(|(p, _)| p == pid)
                    .map(|(_, r)| r.name.clone())
                    .unwrap_or_default();
                let ws = proc_working_set(*pid);
                kids_ws += ws;
                children.push(json!({"pid": pid, "name": name, "ws": ws}));
            }
            let (self_ws, self_priv) = self_memory();
            let ticks = self_cpu_ticks();
            let window_s = last_at.elapsed().as_secs_f64().max(0.001);
            let cpu = match (ticks, last_ticks) {
                (Some(t), Some(p)) => Some(((t - p) as f64 / 10_000_000.0 / window_s) * 100.0),
                _ => None,
            };
            last_ticks = ticks;
            last_at = std::time::Instant::now();
            let payload = json!({
                "at": now_epoch_ms(),
                "self": {"pid": self_pid, "ws": self_ws, "priv": self_priv, "cpu": cpu},
                "children": {"n": children.len(), "ws": kids_ws, "rows": children},
            });
            // 终端可见一行（跑终端的用户/日志文件兜底）；事件面是主通道
            println!(
                "[mem-probe] self ws={:.1}MB priv={:.1}MB cpu={:.1}% | children n={} ws={:.1}MB",
                self_ws as f64 / 1048576.0,
                self_priv as f64 / 1048576.0,
                cpu.unwrap_or(0.0),
                children.len(),
                kids_ws as f64 / 1048576.0,
            );
            let _ = app.emit("mem-snapshot", payload);
            std::thread::sleep(PROBE_INTERVAL);
        }
    });
}
