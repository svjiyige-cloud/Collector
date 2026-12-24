// ─── 移动端快录的剪贴板链接自动粘贴（2026-10-07 用户实锤「移动端咋没
//     自动粘贴刚刚 copy 的链接」）───
// 对齐桌面 quick 的 autoPasteLink：sheet 关→开且新建模式时，剪贴板是 URL
// 且未贴过即插入（lastAutoUrl 去重幂等）。clipboardText 走 Tauri 插件
// （Rust 系统剪贴板，无 WebView 手势限制——navigator.clipboard 在非手势链
// 必被拒）；截图不走这里（use-pending-shot 的 pending 机制才是移动端正主）。
// 截图优先（2026-10-11 用户需求「截图和链接不要同时自动粘贴，优先截图」）：
// 贴前双查——① 本面板已自动插入新截图（autoShotRef）② pending 截图仍是
// 新图（轮询尚未轮到但马上会自动插入）——命中其一即跳过链接，不让编辑框
// 双料齐下。
// ⚠️ 2026-11-07 collector_2fa3587c「打开还要等一会儿才能粘贴上」：旧实现
// 无条件先睡 1.6s 再查（等截图 700ms 去抖落盘 + 轮询首拍）——纯链接场景
// 白等。改为自适应：截图进 MediaStore 是系统即时入库的，pending 槽落盘才
// 晚 700ms+；相册最新一张（queryImages 首行）>3s = 必无截图/保存图在途，
// 链接立即贴；≤3s 才短轮询等 pending（上限仍 1.6s，截图优先语义不变）。
// 图片优先于链接（2026-11-04 collector_b4e988c3）：截图让路检查之后先试
// autoPasteImageMobile（浮层剪贴板图片/相册最新保存图），贴了图链接让路。
import { useCallback, useEffect, useRef } from "react";
import type { Editor } from "@tiptap/react";
import { autoPasteImageMobile, autoPasteLink } from "@/lib/editor-images";
import { readPendingScreenshot, queryNativeImages, shotIdentity, shotInAutoWindow } from "@/lib/floating-ball";
import { isAndroidApp } from "@/lib/platform";

/** pending 截图是否为「将被自动插入」的新图（身份与上次自动插过不同，
 *  且距今 ≤1 分钟——窗口外的旧图会被待插链路直接丢弃，链接照常贴不让路）。
 *  身份 = MediaStore id（shotIdentity），同一画面重截也能正确区分。 */
async function pendingShotIsFresh(): Promise<boolean> {
  const r = await readPendingScreenshot();
  if (!r || !shotInAutoWindow(r.at)) return false;
  return localStorage.getItem("collector:lastAutoShot") !== shotIdentity(r.buf, r.id);
}

/** 相册最新一张（queryImages 首行，按入库时间倒序）：undefined = 桥不在场
 *  （app 内 sheet / web，无从查询）；null = 查过但无图/无权限/异常。
 *  ts = 真实拍摄/保存时刻，**单位秒**（原生三列取最小后折秒，消费侧一律
 *  `ts * 1000` 换算——2026-11-11 collector_e1128a52 实测踩过毫秒直出）。 */
function readAlbumLatest(): { id: number; ts: number } | null | undefined {
  const raw = queryNativeImages();
  if (raw == null) return undefined;
  try {
    const parsed = JSON.parse(raw) as { id: number; ts: number }[] | { error: string };
    return Array.isArray(parsed) && parsed.length > 0 ? parsed[0]! : null;
  } catch {
    return null; // {"error":"perm"} 等
  }
}

/** 截图在途的等待上限：pending 落盘 = Kotlin 700ms 去抖 + MediaStore 查询
 *  复制，1.6s 覆盖全链还有余（旧固定延迟原值，语义从「恒等」收窄为「有
 *  在途信号才等」）。 */
const SHOT_WAIT_MS = 1600;
/** 相册最新一张 ≤3s 视为「可能有截图/保存图在途」：落盘链 ~1.5s + DATE_ADDED
 *  秒级量化（±1s）+ 余量。 */
const SHOT_INFLIGHT_MS = 3000;

/** 等 pending 落槽事件或超时（collector_0c5835c2 轮询根治配套）：原生落槽
 *  完成即广播 collector-shot-ready——替代旧的 250ms 循环查槽（轮询）。事件
 *  到达提前醒（比死等全窗快），超时兜底（老包无事件通道/事件丢失）。 */
const waitForShot = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    let done = false;
    const onEvt = () => {
      if (!done) {
        done = true;
        window.removeEventListener("collector-shot-ready", onEvt);
        clearTimeout(timer);
        resolve();
      }
    };
    const timer = setTimeout(onEvt, ms); // 超时走同收口（onEvt 幂等）
    window.addEventListener("collector-shot-ready", onEvt);
  });

export function useAutoPasteLinkOnOpen(
  editing: { mode: string } | null,
  editorRef: React.RefObject<Editor | null>,
  autoShotRef?: React.RefObject<boolean>
): () => void {
  const wasOpenRef = useRef(false);
  // 手动触发口（collector_99338794）：浮层 editing 恒 new（树常驻），下方
  // null→new 边沿只在冷启动首开触发一次——浮层重开（visibilitychange）走
  // onOverlayReset 路径，由调用方拿 trigger 接进去（与截图链同款语义：
  // 重开 = 新面板会话，剪贴板链接照常自动粘贴）
  const trigger = useCallback(() => {
    const run = async () => {
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed) return;
      // 截图让路（命中即链接不贴）：本面板已自动插入（autoShotRef——轮询路
      // 认领）或 pending 槽里是待自动插入的新图；读 pending 失败不拦链接
      // （截图路自己的兜底在）
      const shotWins = async (): Promise<boolean> => {
        if (autoShotRef?.current) return true;
        try {
          return await pendingShotIsFresh();
        } catch {
          return false;
        }
      };
      if (await shotWins()) return;
      // 截图在途判定（collector_2fa3587c）：截图/保存图进 MediaStore 是系统
      // 即时入库，pending 落盘才晚 700ms 去抖——相册最新一张 ≤3s 才可能在途，
      // 短轮询等它（落盘即让路）；超时或无在途信号 → 图片/链接立即走。
      // 无相册视野（无权限）= pending 落盘链自己也查不到图，同「无在途」。
      // 桥不在场（app 内 FAB sheet）无从查相册：Android 的 pending 走
      // invoke 可能真在途，维持旧固定等待；其余端无截图机制立即贴。
      const latest = readAlbumLatest();
      if (latest && Date.now() - latest.ts * 1000 <= SHOT_INFLIGHT_MS) {
        await waitForShot(SHOT_WAIT_MS);
        if (ed.isDestroyed) return;
        if (await shotWins()) return;
      } else if (latest === undefined && isAndroidApp) {
        await waitForShot(SHOT_WAIT_MS);
        if (await shotWins()) return;
      }
      if (ed.isDestroyed) return;
      // 剪贴板图片（复制）/相册最新（刚保存）自动粘贴（2026-11-04
      // collector_b4e988c3）——贴了图链接让路（对齐桌面「截图优先、无图
      // 再试链接」）；latest 复用（在途判定已查过，省一次全量查询）；非
      // 浮层桥不在场恒 false 走原路
      if (await autoPasteImageMobile(ed, latest)) return;
      void autoPasteLink(ed);
    };
    void run();
  }, [editorRef, autoShotRef]);
  const triggerRef = useRef(trigger);
  triggerRef.current = trigger;
  useEffect(() => {
    const openNewMode = editing !== null && editing.mode === "new";
    if (openNewMode && !wasOpenRef.current) {
      wasOpenRef.current = true;
      // 旧实现返回 timer 句柄供 cleanup 清（固定延迟可撤销）；自适应链的
      // 取消由各阶段 isDestroyed 检查覆盖（面板关 = 编辑器销毁即停）
      triggerRef.current();
    }
    if (!openNewMode) wasOpenRef.current = false;
  }, [editing]);
  return useCallback(() => {
    triggerRef.current();
  }, []);
}
