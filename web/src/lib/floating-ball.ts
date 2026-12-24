/**
 * Android 快捷悬浮球——前端侧。
 *
 * 文件 IPC（ball.flag 开关，写通道 = invoke write_cache_flag）见 IpcFlags.kt；
 * 系统浮层（#/overlay 入口的 Service WebView）无 tauri invoke——原生注入的
 * CollectorBridge 桥优先，invoke 兜底（app 内 FAB sheet 走这条路）。
 */
import { isAndroidApp } from "@/lib/platform";

/** 原生桥（QuickPanel 注入；非浮层环境为 undefined）。 */
type NativeBridge = {
  close: () => void;
  readScreenshot: () => string | null;
  /** 截图时刻 epoch ms（0 = 无截图/无时间戳）——与 readScreenshot 成对。 */
  readScreenshotAt: () => number;
  /** 槽里这张图的 MediaStore id（0 = 无/旧版落盘无 id）——去重身份。 */
  readScreenshotId?: () => number;
  consumeScreenshot: () => void;
  getToken: () => string | null;
  /** 相册列表 JSON（自建选图网格数据源；无权限 {"error":"perm"}）。 */
  queryImages?: () => string;
  /** 系统剪贴板图片 base64（null = 无图/非 URI 图 item）——浮层自动粘贴用
   *  （2026-11-04 collector_b4e988c3）。 */
  clipboardImage?: () => string | null;
  /** 剪贴板 copy 时刻 epoch ms（-1 无记录）——图片自动粘贴的时间窗（与
   *  链接同窗同源，auto-paste.ts readClipTs）。 */
  clipboardTs?: () => number;
  /** 收/拉软键盘（浮层窗口 imm 直控）。 */
  keyboard?: (visible: boolean) => void;
  /** 选图网格全屏切换（面板窗口高度 MATCH_PARENT ↔ 340dp）。 */
  panelFullscreen?: (full: boolean, keepFocus?: boolean) => void;
  /** 贴底最小化切换（2026-10-24 collector_463d6630）：true = 面板缩底部小条
   *  （蒙层撤底 + 窗口失焦放开背后应用），false = 拉回浮起态（恢复蒙层 +
   *  原生显式拉键盘）；mid = false 拉回时停在中间档高度（2026-10-24
   *  collector_8774855e）。 */
  panelMinimized?: (min: boolean, mid: boolean) => void;
  /** 发起照片权限申请（原生先收浮层再经 MainActivity 弹 requestPermissions）。 */
  requestImagesPerm?: () => void;
};
const bridge = (): NativeBridge | undefined =>
  (window as unknown as { CollectorBridge?: NativeBridge }).CollectorBridge;

/** base64 → ArrayBuffer（桥通道的通用解码，截图/选图共用）。 */
export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

// ─── 浮层面板「真开」页面级 flag（collector_0c5835c2 消费闸门的判据）───
// visibilityState 有两个盲区：warmup 态（从未挂窗）初始值就是 visible；
// app 回前台（面板没开）也转 visible——都挡不住「槽被看不见的编辑器消
// 费」。真开的确定信号 = QuickPanel.show() 的 collector-panel-shown 广播
// （两拍 150/1200ms）；摘窗（hidden）清零。仅浮层（#/overlay）形态需要。
let panelShownFlag = false;
if (typeof window !== "undefined") {
  window.addEventListener("collector-panel-shown", () => {
    panelShownFlag = true;
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") panelShownFlag = false;
  });
}

/** 浮层面板当前是否真开（show() 广播后为真，摘窗清零）。 */
export function panelShown(): boolean {
  return panelShownFlag;
}

/** 浮层自建选图：相册列表（同步桥调用，[{id,ts}] 倒序；null = 非浮层环境）。 */
export function queryNativeImages(): string | null {
  return bridge()?.queryImages?.() ?? null;
}

/** 浮层软键盘控制：展开选图网格时收键盘腾空间，插图后拉回。非浮层 noop。 */
export function overlayKeyboard(visible: boolean): void {
  bridge()?.keyboard?.(visible);
}

/** 浮层选图全屏切换：展开时面板窗口撑满屏（编辑框贴顶 + 网格占满），
 *  收起回底部面板。keepFocus = 全屏「编辑」态（2026-10-22 sheet 上拉
 *  全屏）：只加高不失焦（选图态的 NOT_FOCUSABLE 是收 IME 语义，编辑
 *  全屏要 WebView 持焦继续打字）。非浮层 noop。 */
export function overlayPanelFullscreen(full: boolean, keepFocus = false): void {
  bridge()?.panelFullscreen?.(full, keepFocus);
}

/** 浮层贴底最小化切换（非浮层 noop）：true = 缩成底部小条（蒙层撤底、
 *  背后应用可操作——用户边操作原应用边留面板）；false = 拉回浮起态，
 *  mid = 拉到中间档高度（2026-10-24 collector_8774855e「上拉到中间状态
 *  也是最终状态」——蒙层/焦点/键盘同浮起，面板内容随视口自适应）。 */
export function overlayPanelMinimized(min: boolean, mid?: boolean): void {
  bridge()?.panelMinimized?.(min, mid ?? false);
}

/** 写 cacheDir 下的标记文件（Rust 直写，不过 fs ACL——见 IpcFlags.kt 注释）。 */
async function writeCacheFile(name: string, content: string): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("write_cache_flag", { name, content });
}

/** 悬浮球开关落原生（本机能力，本地标记——云端偏好由 useSetting 另管）。 */
export async function setBallFlag(on: boolean): Promise<void> {
  await writeCacheFile("ball.flag", on ? "on" : "off");
}

/** 悬浮球外观（透明度/隐入深度/颜色 + preview 标记——Service 100ms 轮询
 *  应用；preview=true 时球突破 app 前台隐藏现身，设置面板拖滑条实时预览）。
 *  外观是单机观感：localStorage 持久化（不做云端同步，每台设备各自调）。 */
export interface BallAppearancePayload {
  opacityPct: number;
  insetDp: number;
  color: string;
  preview: boolean;
}
export async function setBallAppearance(p: BallAppearancePayload): Promise<void> {
  await writeCacheFile("ball-appearance.json", JSON.stringify(p));
}

/** 悬浮球颜色的「跟随应用主色」标记（2026-12-23 collector_f334cd1c「fab 在
 *  应用外的颜色和应用内的不一致」）：悬浮球是「应用外的 FAB」，缺省必须与
 *  应用内 FAB（--primary）同色。文件里写这个标记而不是色值——主色随深浅是
 *  两个值，由原生按系统 uiMode 解析（IpcFlags.kt BallAppearance.resolveColor；
 *  原生常量与本仓 --primary-light/dark 对拍，见 desktop/scripts/gen-icons.mjs）。 */
export const BALL_COLOR_AUTO = "auto";

/** 本机外观偏好（localStorage；缺省 = 跟随应用主色，与原生 BallAppearance 缺省一致）。 */
export type BallLook = Pick<BallAppearancePayload, "opacityPct" | "insetDp" | "color">;
export const DEFAULT_BALL_LOOK: BallLook = { opacityPct: 20, insetDp: 0, color: BALL_COLOR_AUTO };
/** 2026-12-23 之前的缺省色（品牌绿，应用换主色前的图标同色）。那会儿动过
 *  透明度/隐入滑条的人，本地存下的就是它——它从来不是谁选的，是缺省被顺手
 *  存了下来，读到即迁回「跟随应用主色」。 */
export const LEGACY_BALL_DEFAULT_COLOR = "#2d6a4f";

export function readBallLook(): BallLook {
  try {
    const v = JSON.parse(localStorage.getItem("collector:ballLook") ?? "") as Partial<BallLook>;
    const stored = typeof v.color === "string" ? v.color : BALL_COLOR_AUTO;
    return {
      opacityPct: typeof v.opacityPct === "number" ? v.opacityPct : DEFAULT_BALL_LOOK.opacityPct,
      insetDp: typeof v.insetDp === "number" ? v.insetDp : DEFAULT_BALL_LOOK.insetDp,
      color: stored.toLowerCase() === LEGACY_BALL_DEFAULT_COLOR ? BALL_COLOR_AUTO : stored,
    };
  } catch {
    return DEFAULT_BALL_LOOK;
  }
}

export function saveBallLook(look: BallLook): void {
  localStorage.setItem("collector:ballLook", JSON.stringify(look));
}

/** 悬浮窗权限状态（MainActivity 轮询写 perm.flag："ok"/"need"/"need-oppo"
 *  ——oppo 系 ColorOS 的开关藏在「解除所有权限限制」后面，引导文案不同）。
 *  ⚠️ 读不到（空串）必须 known:false——external cacheDir 在 FUSE 上偶发读
 *  失败（同 Kotlin IpcFlags.ballState 的三态教训：曾把读失败当「无权限」
 *  误弹授权引导，2026-10-06 用户实锤「权限已开还弹窗」）。 */
export async function overlayPermission(): Promise<{
  ok: boolean;
  oppo: boolean;
  known: boolean;
}> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const v = await invoke<string>("read_flag", { name: "perm.flag" });
    if (!v) return { ok: false, oppo: false, known: false };
    return { ok: v === "ok", oppo: v === "need-oppo", known: true };
  } catch {
    return { ok: false, oppo: false, known: false }; // 非 Android / 读失败：不判定
  }
}

/** 跳系统授权页（oppo=true 跳应用详情页——标准 overlay 直达页在 ColorOS
 *  会被弹到详情页且真开关藏在里面）。 */
export async function openPermissionSettings(oppo: boolean): Promise<void> {
  await writeCacheFile("open-settings.flag", oppo ? "oppo" : "std");
}

/** 自动插入窗口：截图距今 ≤1 分钟才自动贴（2026-10-25 collector_f4cf662b
 *  「仅粘贴最近 30s 的截图」；2026-10-29 collector_9c29c615「自动粘贴全部
 *  改成 1 分钟时间窗口」放宽到 1 分钟，与剪贴板链接/桌面剪贴板同窗）——
 *  pending 槽此前无时间也无 TTL，截图后没开面板、几分钟后才打开照样当
 *  新图直接插入。旧图（>1 分钟或无时间戳）**直接丢弃**，不闪不插
 *  （2026-11-11 collector_e1128a52；要旧图走相册选图网格）。 */
export const AUTO_SHOT_WINDOW_MS = 60_000;

/** 截图是否在自动插入窗口内（at=0 无时间戳 = 不自动，保守方向）。 */
export function shotInAutoWindow(at: number): boolean {
  return at > 0 && Date.now() - at <= AUTO_SHOT_WINDOW_MS;
}

/** 采样 hash（长度初值 + 等距 64 点；与桌面 autoPasteScreenshot 同款）——
 *  只在拿不到 MediaStore id（旧版原生未落 id sidecar）时兜底做同图判定。 */
export function shotHash(buf: ArrayBuffer): number {
  const u8 = new Uint8Array(buf);
  let h = u8.length;
  const step = Math.max(1, Math.floor(u8.length / 64));
  for (let i = 0; i < u8.length; i += step) h = (h * 33 + u8[i]!) | 0;
  return h;
}

/** 截图实例身份（去重台账键，2026-11-11 collector_e1128a52）：优先 MediaStore
 *  id——**同一画面连拍两张截图的 PNG 字节完全相同**，按字节 hash 记「已处理」
 *  会把第二张新截图当旧图静默丢弃（用户实锤「有时候粘贴不进来」）。id 每次
 *  截图唯一，才是实例身份；无 id（旧版落盘）退回 hash。 */
export function shotIdentity(buf: ArrayBuffer, id: number): string {
  return id > 0 ? `id:${id}` : `h:${shotHash(buf)}`;
}

/** 读待插入的系统截图 + 截图时刻 epoch ms + MediaStore id（浮层走桥 base64；
 *  app 内走 invoke 二进制；空 = 无）。invoke 的二进制返回在部分 WebView 形态下
 *  是 Uint8Array 而非 ArrayBuffer（byteLength 两者都有，但 new File/采样 hash
 *  的消费面统一按 ArrayBuffer 契约走）——这里归一化，调用方拿到的恒是
 *  ArrayBuffer。at=0 = 无时间戳（升级窗口期旧残留 png / 桥竞态），消费侧按
 *  「不在窗口内」处理不自动插入。id=0 = 无 id（旧版原生落盘）。
 *  ⚠️ **读序**：先读时刻/id、最后读字节——写侧先落图再写 sidecar，这样
 *  「元信息新 + 字节旧」配不出对，旧图绝不会顶着新时刻被当新图自动贴
 *  （2026-11-11 collector_e1128a52）。 */
export async function readPendingScreenshot(): Promise<{
  buf: ArrayBuffer;
  at: number;
  id: number;
} | null> {
  const b = bridge();
  if (b?.readScreenshot) {
    const at = b.readScreenshotAt();
    const id = b.readScreenshotId?.() ?? 0;
    const b64 = b.readScreenshot();
    if (!b64) return null;
    return { buf: base64ToArrayBuffer(b64), at, id };
  }
  if (!isAndroidApp) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    // meta 先行（at:id，见 lib.rs pending_screenshot_meta 的读序契约）
    let at = 0;
    let id = 0;
    const meta = await invoke<string>("pending_screenshot_meta").catch(() => null);
    if (meta != null) {
      const [a, i] = meta.split(":");
      at = Number(a) || 0;
      id = Number(i) || 0;
    } else {
      // 旧包没有 meta 命令：退回单读时刻（id 留 0，hash 兜底去重）
      at = await invoke<number>("pending_screenshot_at");
    }
    const buf = await invoke<ArrayBuffer | Uint8Array>("read_pending_screenshot");
    if (!buf || buf.byteLength === 0) return null;
    return {
      buf: buf instanceof Uint8Array
        ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
        : buf,
      at,
      id,
    };
  } catch {
    return null;
  }
}

/** 消费（删除）待插入截图——用户已把图插进编辑器。 */
export async function consumePendingScreenshot(): Promise<void> {
  try {
    bridge()?.consumeScreenshot();
  } catch {
    // 桥异常不阻塞
  }
  if (!isAndroidApp) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("consume_pending_screenshot");
  } catch {
    // 删除失败无碍：下次读到旧图只是多闪一次，插入与否用户自己点
  }
}
