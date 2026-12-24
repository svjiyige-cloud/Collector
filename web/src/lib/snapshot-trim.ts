// LS 快照副本配额常量与瘦身（自 snapshot.ts 拆出保持守卫线内，逻辑不变）
// ── LS 副本瘦身（2026-11-22 collector_0297dc85 续做根治）──
// 配额熔断（snapshot.ts trySetLs）治了刷屏，但值恒超限的库（如 278 万字符
// 且随库增长）从此 LS 副本**永久冻结**在首次超限前的旧值：删不掉（熔断连
// removeFromSnapshot 的重写一起短路，死行留在 LS）、追不上（每会话重试必
// 熔断）、白占 ~2.7MB 配额，离线兜底读到的也是过期全量。根治 = 值超上限时
// **按 createdAt 降序截到预算内再写**：LS 副本的职责是垫场 + 离线兜底
// （mergedSnapshot 并集以 IDB 版本胜出、服务器订阅自补全量），最近条目最
// 优先，老条目以 IDB 主写与服务端为准——新鲜截断集全面优于冻结全量集。
// 行形状不动（整行截断，validItems 全过）；quick 写穿透的新行 createdAt
// 最新天然存活；墓碑行本就被 keepForeignRows 排除在写集外。熔断位保留为
// 真·存储层坏态的末线（瘦身后 ≤ 目标值，正常永不触发）。
import type { Item } from "@/lib/realtime";
import { logDiag } from "@/lib/diag";

/** 5MB 配额的 UTF-16 字符保守线（留量给其他键）——熔断判定与瘦身截断共用 */
export const LS_QUOTA_CHARS = 2_400_000;
/** 延展目标：装到这条线就停（留量给其他键 + 末块超调）。 */
const LS_TRIM_TARGET = 1_800_000;
/** 首块条数：按均值 ~2KB/条估（约 0.8M 字符）；此后按实测均值向目标延展。 */
const LS_FIRST_CHUNK = 400;
let lsTrimLoggedAt = 0;

/** 序列化到 LS 预算内（整库装得下配额 = 原样整段；装不下 = 最新优先截前缀）。
 *  限频记一条带条数的诊断——远端可见瘦身已进入稳态。
 *
 *  ⚠️ 按预算分块序列化（2026-12-22 collector_482c726b「保存后卡卡的、软键盘
 *  下得慢」）：旧实现先 `JSON.stringify(items)` **整库**序列化再判超限——
 *  5000 条的库是 6.3M 字符，判完即丢，再排序、截前缀重序列化 1.8M（超目标
 *  还再来一次）。Android WebView 的 JS 与 Activity 同一条主线程，键盘收起
 *  动画由本线程的 insets 回调逐帧驱动——主线程一卡键盘就跟着拖。现只序列化
 *  「装进预算的那一段」：总量与库多大无关，封顶在配额附近。结果仍是合法
 *  JSON 数组、整行截断（validItems 全过）。
 *
 * @param trimmed 回填：实际保留条数（调用方打日志用，可省） */
export function shrinkItemsToLsBudget(items: Item[], trimmed?: { keep: number }): string {
  const n = items.length;
  if (n <= LS_FIRST_CHUNK) {
    const full = JSON.stringify(items);
    if (trimmed) trimmed.keep = n;
    if (full.length <= LS_QUOTA_CHARS) return full;
  }
  const sorted = [...items].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  let keep = Math.min(n, LS_FIRST_CHUNK);
  let out = JSON.stringify(sorted.slice(0, keep));
  // 首块实测均值 → 整库估重：估着装得下配额的，目标是「整库装完」（与旧语义
  // 一致——装得下就整库写）；明显超配额的大库，目标只是装满目标段
  const estFull = (out.length / Math.max(keep, 1)) * n;
  const aim = estFull <= LS_QUOTA_CHARS ? LS_QUOTA_CHARS : LS_TRIM_TARGET;
  // 向目标延展：每轮按「已序列化的实测均值」估一块，只序列化还差的那一段
  for (let round = 0; keep < n && out.length < aim && round < 8; round++) {
    const avg = out.length / Math.max(keep, 1);
    const add = Math.max(1, Math.ceil((aim - out.length) / Math.max(avg, 1)));
    const end = Math.min(n, keep + add);
    const chunk = JSON.stringify(sorted.slice(keep, end));
    out = out.length === 2 ? chunk : out.slice(0, -1) + "," + chunk.slice(1);
    keep = end;
  }
  if (keep < n && out.length > LS_TRIM_TARGET) {
    // 装到目标段还超（整库估重偏小、实际超了配额，或末块超调）：按实测均值
    // 收缩一次；单条巨 body 让均值失真时再按比例收（至多两轮）
    const fit = Math.floor(LS_TRIM_TARGET / Math.max(out.length / Math.max(keep, 1), 1));
    if (fit < keep) {
      keep = Math.max(200, Math.min(fit, n - 1));
      out = JSON.stringify(sorted.slice(0, keep));
    }
    let guard = 0;
    while (out.length > LS_TRIM_TARGET && keep > 1 && guard++ < 2) {
      keep = Math.max(1, Math.floor((keep * LS_TRIM_TARGET) / out.length));
      out = JSON.stringify(sorted.slice(0, keep));
    }
  }
  if (trimmed) trimmed.keep = keep;
  if (keep < n && Date.now() - lsTrimLoggedAt > 300_000) {
    lsTrimLoggedAt = Date.now();
    logDiag(
      "ls-snapshot-trim",
      `快照 LS 副本瘦身：${n} → ${keep} 条（只序列化最新 ${Math.round(out.length / 1000)}k 字符，整库超 ${Math.round(LS_QUOTA_CHARS / 1000)}k 上限）——老条目以 IDB/服务端为准，IDB 主写不受影响`,
      "warn"
    );
  }
  return out;
}

// ── LS 写自愈 + 配额熔断（2026-11-22 从 snapshot.ts 拆入——LS 配额域收拢
//    一处；桌面端快照迁文件后只剩 web/Android 走这条通道）───
// WKWebView 的 localStorage 存储层可能进入坏态：高频大值写把 LocalStorage
// 的 sqlite WAL 撑爆后写通道静默失败——所有 setItem 抛错被各处 catch 吞掉，
// quick 保存的写穿透快照无声丢失（IDB 主写成功、localStorage 副本没有，
// 同步读取全拿旧值）。写失败时先清本键（快照键是 origin 里最大的缓存值，
// 删掉即腾空间/复位坏页）再重试；仍失败记诊断日志——绝不再静默，留排障
// 入口。
//
// 配额熔断（2026-11-21 collector_6429bd61 桌面日志刷屏根治）：全库快照
// stringify 超过 origin 配额（~5MB ≈ 260 万字符的 UTF-16）时 setItem 必抛
// QuotaExceededError——旧自愈（清快照键再写同一个超大值）对「值本身超限」
// 是数学上注定失败：删掉旧副本腾不出空间（SQLite 删除只标记不回收，WAL
// 照旧占配额），还把 LS 里仅存的稍小旧快照赔进去。修法三分支：①值超限 →
// 不删不试，限频记一条带尺寸的诊断，本会话熔断（IDB 主写在，数据不丢；
// 重启后数据变小/清理过自然恢复）；②值不超限但写失败 → 原自愈路径（真·
// 存储层坏态——清键复位）；③自愈也失败 → 熔断本会话 KEY 写入 + 记一条
// 终态日志，不再逐轮刷屏。
let lsQuotaFuse = false; // 本会话熔断位（KEY 写入跳过——含 stringify 后的白抛错）
let lsQuotaLoggedAt = 0;
/** 熔断态查询（upsert 的 idle 写闭包等外部判定用）。 */
export function lsQuotaFused(): boolean {
  return lsQuotaFuse;
}
/** LS 写（自愈 + 熔断三分支，见上注释）。bust = 快照键读缓存失效回调
 *  （snapshot.ts 注入——本模块不持有该缓存）。 */
export function trySetLs(key: string, val: string, what: string, bust: () => void): boolean {
  const KEY = "collector:items-snapshot";
  if (key === KEY && lsQuotaFuse) return false;
  try {
    localStorage.setItem(key, val);
    if (key === KEY) bust(); // 快照键写入后读缓存失效
    return true;
  } catch (e) {
    const err = String(e).slice(0, 80);
    if (key === KEY && val.length > LS_QUOTA_CHARS) {
      lsQuotaFuse = true;
      if (Date.now() - lsQuotaLoggedAt > 120_000) {
        lsQuotaLoggedAt = Date.now();
        logDiag(
          "ls-write-fail",
          `${what} 值超 localStorage 配额（${Math.round(val.length / 1000)}k 字符 > ${Math.round(LS_QUOTA_CHARS / 1000)}k 上限，${err}）——放弃 LS 副本保留旧值，IDB 主写不受影响；本会话熔断，重启后重试`,
          "warn"
        );
      }
      return false;
    }
    logDiag("ls-write-fail", `${what} 写入失败（${err}），清快照键自愈重试`, "warn");
    try {
      localStorage.removeItem(KEY);
      bust();
      localStorage.setItem(key, val);
      if (key === KEY) bust();
      logDiag("ls-write-fail", `${what} 自愈后写入成功`);
      return true;
    } catch (e2) {
      lsQuotaFuse = true;
      logDiag(
        "ls-write-fail",
        `${what} 自愈后仍失败（${String(e2).slice(0, 80)}，值 ${Math.round(val.length / 1000)}k 字符）——LS 快照副本本会话熔断（IDB 主写不受影响），退出 app 清 WebsiteData/LocalStorage 或待数据变小后重启可恢复`
      );
      return false;
    }
  }
}
