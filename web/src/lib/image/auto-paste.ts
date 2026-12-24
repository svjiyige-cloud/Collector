/**
 * 唤起时自动粘贴（quick ⌥Space / 新建编辑器打开沿）：截图优先、无图再试
 * 链接，各自去重 + 1 分钟时间窗（2026-10-29 collector_9c29c615 统一口径）。
 * 2026-11-02 从 image-insert.ts 拆出（行数守卫）——对外经 editor-images.ts
 * 门面转发，三编辑器零改动。
 */
import type { Editor } from "@tiptap/react";
import { isAndroidApp, isDesktop, isIOSApp } from "@/lib/platform";
import { logDiag } from "@/lib/diag";
import { base64ToArrayBuffer } from "@/lib/floating-ball";
import {
  insertImages,
  isImgHashSeen,
  readClipboardPng,
  rememberImgHash,
  sampledHash,
} from "./image-insert";


/** 自动粘贴时间窗（2026-10-29 collector_9c29c615「自动粘贴全部改成 1 分钟
 *  时间窗口内生效」）：剪贴板内容落地距今超过 1 分钟即视为陈旧，唤起/打开
 *  不再自动贴（手动粘贴不受影响）。桌面与 Android 两处入口共用——移动端
 *  截图 pending 链路同窗（floating-ball 的 AUTO_SHOT_WINDOW_MS）。 */
const AUTO_PASTE_WINDOW_MS = 60_000;

/** 唤起时自动粘贴剪贴板截图（2026-09-27 用户需求：「刚刚截了图，⌥Space 打开
 *  quick 就自动粘贴，光标定位到图片下边」）。粗 hash 去重——同一张截图反复
 *  唤起不重复插入。返回是否贴上（贴了图就不必再试链接——见 autoPasteClipboard）。
 *  失败原因进诊断日志（2026-09-28 用户报「没实现」却无从排查——静默 catch 吞了
 *  一切线索）。2026-10-03 走 read_clipboard_png 快路（旧链 rgba JSON IPC 是
 *  「唤起后图出现慢」主因）；hash 改对 PNG 字节采样——同一张图重复读取 Rust
 *  端编码确定，hash 稳定。 */
export async function autoPasteScreenshot(editor: Editor): Promise<boolean> {
  if (editor.isDestroyed) return false;
  if (!isDesktop) return false; // web 端无 Tauri internals（别进诊断日志刷噪声）
  const png = await readClipboardPng();
  if (!png) {
    if (png === undefined) {
      // 快路不可用（命令未注册/调用异常）——下面还有插件链兜底，警告色
      // 留线索即可（2026-10-27 collector_bf33d777 非致命降 warn）
      logDiag("auto-img", "read_clipboard_png 不可用", "warn");
    }
    return false; // null = 无图是常态，静默退出（最常见路径零成本）
  }
  // 采样 hash 台账（2026-11-02 collector_250a44ae「如果一张图片已经在上一条
  // 记录中应用了，就不要自动粘贴了」）：最近应用过的图（本条或前几条记录里
  // 已有——自动贴/手动贴都记账，collector_6f73b74b 同一台账）一律不再自动贴；
  // 旧单槽键只挡得住「上一张」，中间隔了别的图之后旧图会重复自动贴。
  const h = sampledHash(new Uint8Array(png));
  if (isImgHashSeen(h)) return false; // 最近几条记录里已经应用过
  rememberImgHash(h);
  void insertImages(editor, [new Blob([png], { type: "image/png" })]); // 光标落图片下方（insertImages 内建）
  return true;
}

/** 移动端浮层打开时自动粘贴图片（2026-11-04 collector_b4e988c3「保存的微信
 *  图片没有自动粘贴」）：桌面 quick 的剪贴板截图自动贴（autoPasteScreenshot）
 *  在浮层从未有过对应物——pending 截图链路（usePendingShot）只覆盖系统截图，
 *  用户「复制/保存的微信图片」两条路都漏。这里补齐，两条路径：
 *  ① 剪贴板图片（长按「复制」）：CollectorBridge.clipboardImage（Kotlin 读
 *     URI item 字节 base64）+ clipboardTs 1 分钟窗（copy 时刻，与链接同窗
 *     同源）；
 *  ② 相册最新一张（微信「保存」进相册——不进剪贴板）：queryImages 最新一张
 *     的真实拍摄/保存时刻（原生三列取最小，见 QuickPanel.queryImages）≤1
 *     分钟（保存动作刚发生的信号）+ AssetLoader /full/<id> 取字节（选图网格
 *     同通道）。
 *  各自 hash 去重（桌面同款台账 isImgHashSeen——最近应用过的图不再自动贴）；
 *  贴图后返回 true 让链接让路（调用方 use-auto-paste-link 的 trigger 在
 *  截图让路检查之后、autoPasteLink 之前调它）。仅浮层（CollectorBridge
 *  在场）生效——app 内 sheet / dev / web 桥不在场直接 false 走原路。
 *  编辑器已有内容（草稿/召回回填）不自动贴——与桌面 autoPasteClipboard 的
 *  isEmpty 门同语义（2026-10-16「唤起时里边有内容就不要自动粘贴」）。 */
export async function autoPasteImageMobile(
  editor: Editor,
  /** 预查的相册最新一张（调用方 use-auto-paste-link 的截图在途判定已查过
   *  queryImages——复用省一次 MediaStore 全量查询；undefined = 未查自行查，
   *  null = 查过但无图/无权限，② 跳过。2026-11-07 collector_2fa3587c）。 */
  albumLatest?: { id: number; ts: number } | null
): Promise<boolean> {
  if (editor.isDestroyed) return false;
  if (!editor.isEmpty) return false; // 正在写的东西不被剪贴板新内容打断
  const b = (
    window as unknown as {
      CollectorBridge?: {
        queryImages?: () => string;
        clipboardImage?: () => string | null;
        clipboardTs?: () => number;
      };
    }
  ).CollectorBridge;
  if (!b?.queryImages) return false; // 非浮层环境
  /** 采样 hash 去重后插入；seen = 最近已应用过（本条或前几条记录里已有），
   *  不重复贴。deferUpload 与截图路同款 10s 反悔窗（叉掉不烧上传）。 */
  const insert = (bytes: ArrayBuffer, type: string): boolean => {
    const h = sampledHash(new Uint8Array(bytes));
    if (isImgHashSeen(h)) return false;
    rememberImgHash(h);
    void insertImages(editor, [new Blob([bytes], { type })], { deferUploadMs: 10_000 });
    return true;
  };
  // ① 剪贴板图片（复制场景）：copy 时刻必须在 1 分钟窗内。时刻未知（API<26 /
  // 桥异常 -1）**不放行**——剪贴板内容会无限期挂着，把「无时刻」当新鲜等于
  // 一周后打开浮层照样自动贴上周复制的图（2026-11-11 collector_e1128a52
  // 用户实锤形态「把很久之前的图片自动粘贴进来」）。宁可不自动贴，用户手动
  // 长按粘贴不受影响。
  const clipTs = b.clipboardTs?.();
  const clipFresh =
    typeof clipTs === "number" && clipTs > 0 && Date.now() - clipTs <= AUTO_PASTE_WINDOW_MS;
  if (clipFresh) {
    const b64 = b.clipboardImage?.();
    if (b64) {
      const bytes = base64ToArrayBuffer(b64);
      if (bytes.byteLength > 0) {
        if (insert(bytes, "image/png")) {
          logDiag("auto-img", "剪贴板图片自动粘贴", "info");
          return true;
        }
        return false; // 刚复制的就是主角（已应用过），相册路也不再试
      }
    }
  } else if (b.clipboardImage) {
    logDiag("auto-img", "剪贴板图片时刻未知/不新鲜，跳过自动粘贴", "info");
  }
  // ② 相册最新（保存场景）：ts 是原生算好的**真实拍摄/保存时刻，单位秒**
  // （三列归一取最小；旧图重进媒体库 DATE_ADDED 会刷新，单看它会把以前的图
  // 当「刚保存」自动贴，2026-11-11 collector_e1128a52），≤1 分钟才算刚保存。截图撞相册的互斥
  // 无需特判：刚截图时调用方的 pendingShotIsFresh 检查已让路（轮到这里的必是
  // 无 fresh 截图），而超窗的旧截图相册 ts 同样超窗不贴。
  // ⚠️ 截图去重双台账互通（collector_0c5835c2 真机实锤）：系统截图走 pending
  // 路自动插入记的是 lastAutoShot（`id:<MediaStore id>`，不是本函数的 hash
  // 台账）——60s 窗内重开面板时同一张截图在相册仍「新鲜」，不对照 id 台账
  // 就会再贴一遍（同一张贴两遍的断层）。相册最新恰好是刚自动插过的那张 → 跳过。
  try {
    let latest = albumLatest;
    if (latest === undefined) {
      const parsed = JSON.parse(b.queryImages()) as
        | { id: number; ts: number }[]
        | { error: string };
      if (!Array.isArray(parsed) || parsed.length === 0) return false;
      latest = parsed[0]!;
    } else if (latest === null) return false;
    if (Date.now() - latest.ts * 1000 > AUTO_PASTE_WINDOW_MS) return false;
    if (localStorage.getItem("collector:lastAutoShot") === `id:${latest.id}`) return false;
    const res = await fetch(`/full/${latest.id}`);
    if (!res.ok) return false;
    const blob = await res.blob();
    if (insert(await blob.arrayBuffer(), blob.type || "image/jpeg")) {
      logDiag("auto-img", "相册最新图片自动粘贴（刚保存）", "info");
      return true;
    }
  } catch (e) {
    // 无权限时 queryImages 返回 {"error":"perm"}，上方 Array.isArray 检查静默
    // 放弃（自动粘贴不弹权限框——选图网格的显式交互才引导授权）；catch 只
    // 兜真异常（桥抛错等）
    logDiag("auto-img", `相册自动粘贴读取失败：${e instanceof Error ? e.message : String(e)}`, "warn");
  }
  return false;
}

/** copy 时刻（ms）：Android 主窗 __collectorClip 桥 / 浮层 CollectorBridge 桥
 *  （collector_ea5c83e4 补）/ 桌面 Rust clipboard_changed_at（NSPasteboard
 *  changeCount 轮询记录的当前内容落地时刻——重新 copy 同一链接产生新
 *  changeCount 新时刻，与 Android ClipDescription.timestamp 同语义；接入前
 *  桌面恒 undefined，「重新 copy 同一链接再贴」豁免从未生效过）；
 *  -1/undefined = 无记录（时间窗放行、去重不豁免——老 ROM/web 兜底语义）。 */
async function readClipTs(): Promise<number | undefined> {
  const w = window as unknown as {
    __collectorClip?: { ts?: () => number };
    CollectorBridge?: { clipboardTs?: () => number };
  };
  if (isAndroidApp) return w.__collectorClip?.ts?.();
  if (w.CollectorBridge && typeof w.CollectorBridge.clipboardTs === "function")
    return w.CollectorBridge.clipboardTs();
  if (isDesktop) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      return (await invoke<number | null>("clipboard_changed_at")) ?? undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** 最近已应用链接台账（collector_e34ad230「上一个记录并保存的条目里有了
 *  那个链接，下次唤起 quick 窗又自动粘进去」）：旧单槽键 collector:lastAutoUrl
 *  只记得上一次**自动贴**的 URL——手动 ⌘V 贴进条目的链接不记账（quick 开着时
 *  复制、回窗手动粘贴是高频路径——自动贴只在打开沿触发管不着），中间隔一条
 *  别的链接即失忆（A 贴过 → 贴 B → 再遇 A 照贴，而 A 已在上一条记录里）。对齐
 *  图片台账（collector:autoImgSeen，同款缺陷的图片侧修复 collector_250a44ae/
 *  collector_6f73b74b）：FIFO 集合，自动贴成功 + 手动贴纯链接（image-menu 的
 *  handlePaste）都记账；at = 上次应用时刻，供「重新 copy 晚于上次应用」豁免
 *  判定；旧单槽值读取时并入（升级当天不回弹重贴上一条），首次记账后清掉。 */
const URL_SEEN_KEY = "collector:autoUrlSeen";
const URL_SEEN_LEGACY_KEY = "collector:lastAutoUrl";
const URL_SEEN_CAP = 12;

type UrlSeen = { url: string; at: number };

function readUrlSeen(): UrlSeen[] {
  try {
    const raw = localStorage.getItem(URL_SEEN_KEY);
    if (raw) {
      const v = JSON.parse(raw) as unknown;
      if (Array.isArray(v)) {
        return v.filter(
          (x): x is UrlSeen =>
            x != null &&
            typeof x === "object" &&
            typeof (x as UrlSeen).url === "string" &&
            typeof (x as UrlSeen).at === "number",
        );
      }
    }
  } catch {
    /* 坏账当空账——宁可不拦截也不永久卡死自动粘贴 */
  }
  return [];
}

/** 这条链接最近应用过吗？返回上次应用时刻（null = 没记过）。读侧兼容旧单槽键
 *  （{url,at} 或更早的裸 URL 串，裸串 at 视为 0——无应用时刻可比，维持旧去重
 *  语义：只有 copy 时刻确凿大于 0 才算重新 copy）。 */
function urlSeenAt(url: string): number | null {
  const at = readUrlSeen().find((x) => x.url === url)?.at;
  if (typeof at === "number") return at;
  const legacy = localStorage.getItem(URL_SEEN_LEGACY_KEY);
  if (!legacy) return null;
  try {
    const v = JSON.parse(legacy) as { url?: string; at?: number } | string;
    if (typeof v === "string") return v === url ? 0 : null;
    if (typeof v?.url === "string" && v.url === url)
      return typeof v.at === "number" ? v.at : 0;
  } catch {
    return legacy === url ? 0 : null;
  }
  return null;
}

/** 记一笔「已应用」（自动贴成功 / 手动贴纯链接时）；同 URL 去重移尾，FIFO
 *  截断；首次写台账时把旧单槽值并入（迁移一次），随后清掉旧键。 */
export function rememberAutoUrl(url: string): void {
  try {
    let list = readUrlSeen();
    if (!localStorage.getItem(URL_SEEN_KEY)) {
      const legacy = localStorage.getItem(URL_SEEN_LEGACY_KEY);
      if (legacy) {
        try {
          const v = JSON.parse(legacy) as { url?: string; at?: number } | string;
          if (typeof v === "string") list.push({ url: v, at: 0 });
          else if (typeof v?.url === "string")
            list.push({ url: v.url, at: typeof v.at === "number" ? v.at : 0 });
        } catch {
          list.push({ url: legacy, at: 0 });
        }
        localStorage.removeItem(URL_SEEN_LEGACY_KEY);
      }
    }
    list = list.filter((x) => x.url !== url);
    list.push({ url, at: Date.now() });
    while (list.length > URL_SEEN_CAP) list.shift();
    localStorage.setItem(URL_SEEN_KEY, JSON.stringify(list));
  } catch {
    /* 记账失败不影响粘贴本身 */
  }
}

/** 读剪贴板文本：桌面 clipboard-manager，浮层走 CollectorBridge（Kotlin
 *  直读），web 走 navigator.clipboard（无手势多半被拒——碰运气，失败静默）。 */
async function clipboardText(): Promise<string | null> {
  // 浮层 WebView（QuickPanel 自建、:ball 独立进程）没有 tauri internals——
  // isAndroidApp=false、navigator.clipboard 非手势链必拒，自动粘贴全灭
  // （2026-11-01 collector_ea5c83e4「浮层咋不自动粘贴链接」）。它有自带的
  // CollectorBridge（Kotlin 直读系统剪贴板，2026-10-24 长按粘贴菜单同源）
  // ——存在即优先，同步返回字符串（空串 = 无内容/受限，转 null 归一）。
  const cb = (window as unknown as { CollectorBridge?: { clipboardText?: () => string } })
    .CollectorBridge;
  if (cb && typeof cb.clipboardText === "function") {
    try {
      return cb.clipboardText() || null;
    } catch (e) {
      logDiag("auto-link", `CollectorBridge 剪贴板读取失败：${e instanceof Error ? e.message : String(e)}`, "warn");
      return null;
    }
  }
  // 桌面/Android/iOS app 都走 Tauri 插件（Rust 系统剪贴板，无 WebView 手势
  // 限制）——Android WebView 的 navigator.clipboard.readText 在非手势链
  // 必被拒（2026-10-07 用户实锤「移动端没自动粘贴」：quick-sheet 打开后
  // 调用时已过 transient activation 窗口；iOS WKWebView 同款限制且系统
  // 还要弹粘贴确认条）；web 浏览器才走 navigator
  if (isDesktop || isAndroidApp || isIOSApp) {
    try {
      const { readText } = await import("@tauri-apps/plugin-clipboard-manager");
      return await readText();
    } catch (e) {
      // ACL 拒/插件未注册不能静默——2026-09-30 实锤：capability 缺
      // allow-read-text（default 权限集为空），readText 被拒多日、诊断只见
      // 「剪贴板文本:(空)」无从定位
      // warn（2026-10-27 collector_bf33d777）：多为「Clipboard is empty」
      // 这类剪贴板无内容的常态——自动粘贴跳过即可，手动粘贴不受影响，
      // 非致命不闪红点，面板警告色留痕排障
      // 「empty」再降 info（2026-10-31 移动端日志排查）：面板打开时没复制
      // 东西是绝对常态，warn 纯噪音；其他失败（ACL 拒/插件未注册）保持 warn
      const clipMsg = e instanceof Error ? e.message : String(e);
      logDiag("auto-link", `readText 失败：${clipMsg}`, /empty/i.test(clipMsg) ? "info" : "warn");
      return null;
    }
  }
  try {
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
}

/** 唤起/新建打开时自动粘贴剪贴板链接（2026-09-29 用户需求）：整串恰是一个
 *  http(s) URL 时插入并换行——光标落下一行准备继续输入。同一链接反复唤起
 *  不重复插（去重同截图逻辑）；混合文本/非 URL 不动（自动贴只服务「刚复制
 *  了链接」这一明确意图）。重新 copy 例外（2026-10-28 collector_99338794
 *  「刚 copy 的没粘上」）：copy 是明确意图信号——同一链接只要 copy 时刻
 *  （Android ClipDescription.timestamp 桥）晚于上次自动贴的时刻就再贴；
 *  无 copy 时刻（web/老 ROM）维持旧去重防反复唤起轰炸。 */
export async function autoPasteLink(editor: Editor): Promise<boolean> {
  if (editor.isDestroyed) return false;
  const raw = (await clipboardText())?.trim();
  // 非 URL 不回显原文只记结论（2026-10-26 collector_90ee3aa0「日志套日志」
  // 误读：用户复制 updater 失败日志后开 quick，此处回显剪贴板内容让诊断
  // 日志里出现「auto-link 行套着 updater 行」被误读成日志混进了记录——
  // gate 本就没贴，改口径防再误读；URL 命中才打内容便于排障）
  if (!raw || !/^https?:\/\/\S+$/i.test(raw)) {
    // 显式 info（2026-10-26 collector_f9ef851a「没事儿别瞎闪」）：正常跳过
    // 是设计内留痕，不许正则猜级别——否则 detail 撞上「失败」字样就假红点
    logDiag("auto-link", raw ? "剪贴板非链接，跳过自动粘贴" : "剪贴板为空，跳过自动粘贴", "info");
    return false;
  }
  logDiag("auto-link", `剪贴板链接：${raw.slice(0, 60)}`, "info");
  // copy 时刻（Android 桥 / 桌面 clipboard_changed_at，ms；-1/undefined = 无
  // 记录）——去重豁免与下面的时间窗共用
  const clipTs = await readClipTs();
  // 台账去重（collector_e34ad230）：最近应用过的链接（自动贴/手动贴，本条或
  // 前几条记录里已有）不再自动贴。重新 copy 例外（2026-10-28 collector_99338794
  // 「刚 copy 的没粘上」）：copy 是明确意图信号——同一链接只要 copy 时刻晚于
  // 上次应用时刻就再贴；无 copy 时刻（web/老 ROM）维持去重防反复唤起轰炸
  const seenAt = urlSeenAt(raw);
  if (seenAt != null) {
    const reCopied = typeof clipTs === "number" && clipTs > seenAt;
    if (!reCopied) return false;
    logDiag("auto-link", "同链接重新 copy，再次自动粘贴", "info");
  }
  // 时间窗（2026-10-13；2026-10-29 collector_9c29c615 由 5 分钟收窄到 1 分钟）：
  // 链接进剪贴板超过 1 分钟不自动贴；桌面在 autoPasteClipboard 入口统一判过
  // （同值双判无害），Android/浮层直达本函数的路径靠这里；-1/无记录（老 ROM）
  // 放行保持原行为
  if (typeof clipTs === "number" && clipTs > 0 && Date.now() - clipTs > AUTO_PASTE_WINDOW_MS) {
    logDiag("auto-link", `剪贴板链接不新鲜（${Math.round((Date.now() - clipTs) / 60_000)} 分钟前），跳过自动粘贴`, "info");
    return false;
  }
  // view 竞态防御（MdEditor 同款教训）：onReady（onCreate）时 EditorContent
  // 可能未 commit，命令直抛「view is not available」——延迟一帧重试，插入
  // 成功才写去重键（失败不烧掉这次机会）。⚠️ 分步命令而非 chain：
  // onCreate/setContent 竞态窗口里单事务跨命令的 position 计算会越界
  //（2026-09-29 实锤「Position N out of range」@splitBlock）；分开 run 各自
  // 基于 dispatch 后的最新 state，插入成功后换行单独兜底（失败仅退化成
  // 光标停在链接尾，不再连带重复插入）
  const insert = () => {
    try {
      return editor.commands.insertContent(raw);
    } catch {
      return false;
    }
  };
  for (let i = 0; i < 10; i++) {
    if (editor.isDestroyed) return false;
    if (insert()) {
      try {
        // 换行次数按端（2026-10-07 用户定）：桌面两次 splitBlock（链接与
        // 输入位之间空一行——2026-09-30 需求）；移动端一次（光标到链接的
        // 下一行行首即可，与其他端不同）
        const times = isDesktop ? 2 : 1;
        for (let i = 0; i < times; i++) editor.commands.splitBlock();
      } catch {
        // 光标留链接尾——可用退化
      }
      rememberAutoUrl(raw); // 台账记账（collector_e34ad230）——同款链接下一条不再自动贴
      return true;
    }
    await new Promise((r) => requestAnimationFrame(r));
  }
  return false;
}

/** 唤起（quick/新建编辑器）时自动粘贴剪贴板：截图优先（浏览器复制图像带
 *  URL 文本时贴图不贴链），无图再试链接。各自去重幂等——多路触发（事件 +
 *  focus 兜底）并发安全。2026-10-03 加 inflight 互斥：quick-show 事件与
 *  focus 几乎同时到达，两路并发各读一遍剪贴板（大截图双倍 IPC/解码开销，
 *  唤起变慢的另一半原因）——同一时刻剪贴板内容恒同，共用一次读取。 */
let inflightAutoPaste: Promise<void> | null = null;
export function autoPasteClipboard(editor: Editor): Promise<void> {
  // 编辑器已有内容（quick 草稿/历史召回）不自动贴（2026-10-16 用户需求
  // 「唤起时里边有内容，就不要执行自动图片和链接粘贴」）——正在写的东西
  // 不被剪贴板新内容打断。isEmpty：空段落 = 空，图片/文字都算内容
  if (!editor.isEmpty) return Promise.resolve();
  if (!inflightAutoPaste) {
    inflightAutoPaste = (async () => {
      // 时间窗（2026-10-13 用户需求「隔太远了就不要自动粘贴，只有近的才要」；
      // 2026-10-29 collector_9c29c615 由 5 分钟收窄到 1 分钟）：
      // 桌面 = Rust 轮询 NSPasteboard changeCount 记录的内容落地时刻，当前
      // 内容进来超过 1 分钟（或应用启动前就在 = 无记录）不自动贴——手动
      // 粘贴不受影响；Android = Kotlin 桥的系统 ClipDescription.timestamp
      //（autoPasteLink 内判）；invoke 失败（web / 命令未注册）= 无时间信息，
      // 保持原行为（去重键兜底）
      if (isDesktop) {
        try {
          const { invoke } = await import("@tauri-apps/api/core");
          const at = await invoke<number | null>("clipboard_changed_at");
          if (at == null || Date.now() - at > AUTO_PASTE_WINDOW_MS) {
            logDiag(
              "auto-clip",
              `剪贴板内容不新鲜，跳过自动粘贴（${
                at == null ? "无落地记录（启动前就在）" : `${Math.round((Date.now() - at) / 60_000)} 分钟前`
              }）`,
            );
            return;
          }
        } catch {
          /* 非 macOS 桌面返回 MAX 放行；命令不存在（异常）也放行 */
        }
      }
      const pastedImg = await autoPasteScreenshot(editor);
      if (!pastedImg) await autoPasteLink(editor);
    })().finally(() => {
      inflightAutoPaste = null;
    });
  }
  return inflightAutoPaste;
}
