// ─── 系统截图待插入（Android 悬浮球检测，2026-10-05 从 quick-sheet 拆出）───
// 截图接收 = 原生事件驱动（collector_0c5835c2，2026-11-24 轮询根治）：落槽
// 完成即广播 collector-shot-ready，这里监听即读 + 开面板边沿单读兜底「先截
// 图后开面板」；拿到后的统一策略（用户需求「截图后点 FAB 自动插入」）：
// - **只认自动窗口内（≤1 分钟）的截图**：窗口内 + 新建模式 + 编辑器尚无图片
//   → 直接插入；窗口内但编辑/召回/已有图 → 置 pendingShot 闪烁待点（点击图
//   片按钮才插）。
// - **窗口外的旧截图直接丢弃**（consume + 不闪，2026-11-11 collector_e1128a52
//   用户定案「怎么又把很久之前的图片自动粘贴进来了」）：pending 槽跨会话
//   常驻，以前「旧图闪烁待点」等于把几天前截的图一直摆在图片按钮上——用户
//   点图片按钮本想开相册选图，却被塞进那张旧截图；塞进来后编辑器已有图片，
//   后续新截图又被「已有图片不叠加」门挡掉，两个症状同源。想插旧图走相册
//   选图网格（最新截图就在首屏），一次点选即回。
// - 去重身份 = MediaStore id（shotIdentity），不是图片字节 hash：同一画面连拍
//   两张的 PNG 字节完全相同，hash 去重会把第二张新截图误判成「已处理」静默
//   丢弃（「有时候是粘贴不进来」）。id 每次截图唯一；旧包落盘无 id 时退回 hash。
// ⚠️ 一次唤起最多自动插一张（2026-10-24 collector_767109b9 用户定案「最多
// 只允许一张」）：真机实锤「同时粘两张图」的主路径 = 上一次开面板自动插入
// 的图随草稿恢复在场（关闭未保存 → 草稿带图片），本次唤起 pending 又有新
// 截图（重拍/ROM 重通知）→ 草稿图 + 新自动插入叠出两张。门 = 本开未自动插过
// （autoShotRef）**且**编辑器文档里尚无图片节点。
import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import {
  consumePendingScreenshot,
  panelShown,
  readPendingScreenshot,
  shotIdentity,
  shotInAutoWindow,
} from "@/lib/floating-ball";
import { logDiag } from "@/lib/diag";
import { insertImages } from "@/lib/editor-images";
import type { Item } from "@/lib/realtime";
import type { QuickRecall } from "./use-quick-recall";
import { scrollEditorToBottom } from "./quick-sheet-utils";

/** 自动插入台账键：最近一次自动插入的截图身份（`id:<n>` / `h:<hash>`）。单值
 *  够用——槽同一时刻只有一张，且读侧先判 at 窗口；它挡的是「同一张图被
 *  ROM 重通知 / 原生进程重启后重新落槽」的重复自动插入（2026-10-24）。 */
const LAST_AUTO_KEY = "collector:lastAutoShot";

export function usePendingShot(
  editing: { mode: "new" } | { mode: "edit"; item: Item } | null,
  editorRef: React.RefObject<Editor | null>,
  /** 历史召回绑定（quick-sheet 传入）：召回已存条目 = 编辑语义——新截图不
   *  自动插入、只闪待点（同下方 edit 模式门的防塞逻辑）。浮层形态 editing
   *  恒 new，召回态唯一可辨信号就是这个 ref（collector_30208884：截图自动
   *  插进「回填的旧条目内容」正是用户撞见的形态）。 */
  recallRef?: React.RefObject<QuickRecall | null>,
  /** 浮层形态传 true：消费闸门启用（panelShown flag，见 shotGate 注释）。
   *  app 内 sheet 不传——打开 effect 的挂卸生命周期已准。 */
  gated?: boolean,
) {
  /** 非空 = 图片按钮闪烁提示，点击直接插入（不开文件选择器）。只可能是
   *  自动窗口内的新截图（窗口外的一律丢弃）。 */
  const [pendingShot, setPendingShot] = useState<{ buf: ArrayBuffer; identity: string } | null>(null);
  /** 闪着的那张的同步镜像——面板会话结束结算（consume）要用，state 异步
   *  不可靠；与 state 同写同清。 */
  const pendingBufRef = useRef<{ buf: ArrayBuffer; identity: string } | null>(null);
  const setShot = useCallback((v: { buf: ArrayBuffer; identity: string } | null) => {
    pendingBufRef.current = v;
    setPendingShot(v);
  }, []);
  /** 本面板会话已自动插入新截图（2026-10-11 用户需求「截图和链接不要同时
   *  自动粘贴，优先截图」）——链接自动粘贴（use-auto-paste-link）贴前查它
   *  让路；startPolling 每次开面板重置。 */
  const autoShotRef = useRef(false);

  /** 编辑器文档里是否已有图片节点（「最多自动一张」的第二道门：草稿恢复
   *  带回的图 / 用户手选的图在场 = 已有主体，新截图不自动叠加）。 */
  const editorHasImage = useCallback((): boolean => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed) return false;
    let has = false;
    ed.state.doc.descendants((node) => {
      if (node.type.name === "image") has = true;
    });
    return has;
    // editorRef 是 ref 恒稳
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 面板会话结束结算：闪着的图没点就关闭/层切换/保存/卸载 = 放弃这张新截图
   *  ——consume 清槽 + 灭闪（幂等，各结束路径都会调）。consume 前先读槽
   *  校验身份：面板关闭后用户截的**新图**可能已覆盖槽，槽里已不是这张时不
   *  清槽（盲 consume 会把新截图误清掉凭空消失）。 */
  const settleIgnoredShot = useCallback(() => {
    const cur = pendingBufRef.current;
    if (!cur) return;
    pendingBufRef.current = null;
    setPendingShot(null);
    void readPendingScreenshot().then((r) => {
      if (!r) return;
      if (shotIdentity(r.buf, r.id) === cur.identity) void consumePendingScreenshot();
    });
  }, []);

  const handleShot = useCallback(
    (buf: ArrayBuffer, at: number, id = 0) => {
      const identity = shotIdentity(buf, id);
      // 同一张截图被重复喂进来（ROM 重通知 / 原生进程重启后重新落槽 / 上一次
      // consume 失败残留）→ 不再插也不再闪，直接消费丢弃
      if (localStorage.getItem(LAST_AUTO_KEY) === identity) {
        logDiag("auto-shot", "待插截图已处理过，跳过");
        void consumePendingScreenshot();
        setShot(null);
        return;
      }
      // 窗口外的旧截图：直接丢弃（不闪、不留待点——见文件头 2026-11-11 定案）
      if (!shotInAutoWindow(at)) {
        logDiag(
          "auto-shot",
          at > 0
            ? `旧截图丢弃（${Math.round((Date.now() - at) / 1000)}s 前截的，超出 1 分钟窗）`
            : "旧截图丢弃（无截图时刻）"
        );
        void consumePendingScreenshot();
        setShot(null);
        return;
      }
      // 自动门槛（2026-10-24「最多一张」）：新建模式 + 本开未自动插过 + 编辑器
      // 尚无图片 + 非召回已存条目（召回 = 编辑已有内容语义，只闪待点）
      if (
        editing?.mode === "new" &&
        recallRef?.current?.itemId == null &&
        editorRef.current &&
        !autoShotRef.current &&
        !editorHasImage()
      ) {
        localStorage.setItem(LAST_AUTO_KEY, identity);
        autoShotRef.current = true;
        logDiag("auto-shot", `自动插入截图（${Math.round((Date.now() - at) / 1000)}s 前截图）`);
        const file = new File([buf], "screenshot.png", { type: "image/png" });
        void insertImages(editorRef.current, [file], { deferUploadMs: 10_000 }).then(() => {
          // 光标校正防御（2026-10-06 用户真机报「光标还在图片前边」）：插入
          // 事务的 TextSelection 落点在图后空段（Chrome 双路径实测正确），但
          // Android WebView 的 IME 组合光标/异步事务竞态可能让光标留在图前
          // ——rAF 后校验 selection 是否已过第一个图片节点，没过就 PM 层
          // setTextSelection + DOM 层原生 Range 双管齐下（后者强制浏览器重绘
          // caret，对「selection 对但 IME 光标没跟」也有效；正确情况零操作）
          requestAnimationFrame(() => {
            const ed = editorRef.current;
            if (!ed || ed.isDestroyed) return;
            let imgEnd = -1;
            ed.state.doc.descendants((node, pos) => {
              if (node.type.name === "image" && imgEnd < 0) imgEnd = pos + node.nodeSize;
              return imgEnd < 0;
            });
            if (imgEnd < 0 || ed.state.selection.from >= imgEnd) return;
            ed.commands.setTextSelection(imgEnd + 1);
            try {
              const dom = ed.view.domAtPos(imgEnd + 1);
              const range = document.createRange();
              range.setStart(dom.node, dom.offset);
              range.collapse(true);
              const sel = window.getSelection();
              sel?.removeAllRanges();
              sel?.addRange(range);
            } catch {
              // DOM 定位异常不影响 PM 层已落的 selection
            }
          });
        });
        void consumePendingScreenshot();
        setShot(null);
        scrollEditorToBottom(editorRef.current, [150, 400, 800]);
        return;
      }
      // 本开已自动插过（轮询 + onVis 双路并发读到同图/重复通知）→ 不再闪
      // 图标（闪了引导点一下就把已插的那张再插一遍成双图），直接消费丢弃
      if (autoShotRef.current) {
        void consumePendingScreenshot();
        setShot(null);
        return;
      }
      setShot({ buf, identity });
    },
    // editorRef 是 ref 恒稳；editing 显式依赖（模式判定）；recallRef 同为 ref 恒稳
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editing, editorHasImage, setShot, recallRef]
  );

  /** 消费前置闸门：浮层形态用页面级 panelShown flag（visibilityState 的两个
   *  盲区——warmup 态初始值 visible、app 回前台也转 visible——都挡不住「槽
   *  被看不见的编辑器消费」，真机实锤见 lib/floating-ball.ts flag 注释）；
   *  app 内 sheet 生命周期已准（sheet 打开 effect 才跑）不需要闸门。 */
  const shotGate = useCallback(
    () => (gated ? panelShown() : true),
    // gated 是原始值恒稳
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  /** 打开/切换目标时启动截图接收（effect 里调用，返回值 = cleanup 停接收）。
   *  ⚠️ 必须在 setContent 之后调——自动插入要落在内容回填之后（setContent
   *  整块替换文档，先插的图会被回填抹掉）。开场先结算上一会话残留的闪
   *  （层切换/弹回 = 离开那一层 = 放弃，2026-10-28 collector_9ec80b90）。
   *  事件驱动（collector_0c5835c2 轮询根治，用户点名「为什么还有轮询」）：
   *  原生落槽完成即广播 collector-shot-ready（QuickPanel.notifyShotReady，
   *  sidecar 全部落盘后才发），这里监听即读——替代旧的「开面板 4s 突发轮询
   *  + 2s 常驻轮询」（文件槽本无通知通道时代的包袱）。开面板补读走
   *  collector-panel-shown 事件（show() 广播两拍）：flag 置位在边沿单读之后
   *  （150ms 延迟），单读会被闸门挡——panel-shown 到达即补读，覆盖「先截图
   *  后开面板」。读失败不重试（重试轮询正是被干掉的东西）。 */
  const startPolling = useCallback(() => {
    settleIgnoredShot();
    setShot(null);
    autoShotRef.current = false;
    let alive = true;
    const readOnce = () => {
      if (!shotGate()) return;
      void readPendingScreenshot().then((r) => {
        if (alive && r) handleShot(r.buf, r.at, r.id);
      });
    };
    readOnce();
    const onEvt = () => readOnce();
    window.addEventListener("collector-shot-ready", onEvt);
    window.addEventListener("collector-panel-shown", onEvt);
    return () => {
      alive = false;
      window.removeEventListener("collector-shot-ready", onEvt);
      window.removeEventListener("collector-panel-shown", onEvt);
    };
  }, [handleShot, settleIgnoredShot, setShot, shotGate]);

  /** 恢复接收（贴底最小化 → 拉回，collector_17d73b1f）：只重启读取，不重置
   *  面板会话状态——autoShotRef（「一次唤起最多一张」）与闪烁中的截图都跨
   *  最小化存续（最小化只是面板退出视野，不是会话结束；startPolling 才是新
   *  会话的复位口）。最小化期间落槽的截图拉回后按其真实截图时刻判定：超窗
   *  的旧图直接丢弃，窗口内的新图照常自动插入。 */
  const resumePolling = useCallback(() => {
    let alive = true;
    const readOnce = () => {
      if (!shotGate()) return;
      void readPendingScreenshot().then((r) => {
        if (alive && r) handleShot(r.buf, r.at, r.id);
      });
    };
    readOnce();
    const onEvt = () => readOnce();
    window.addEventListener("collector-shot-ready", onEvt);
    window.addEventListener("collector-panel-shown", onEvt);
    return () => {
      alive = false;
      window.removeEventListener("collector-shot-ready", onEvt);
      window.removeEventListener("collector-panel-shown", onEvt);
    };
  }, [handleShot, shotGate]);

  // 组件卸载兜底（app 内 sheet 是 key 化挂载——editing→null 即卸载，见
  // QuickEntry 的 key）：闪着的图没点就卸载 = 放弃这张。overlay 树常驻不
  // 卸载，靠 onOverlayReset 结算。StrictMode 双挂载的空跑 no-op 无害。
  useEffect(() => () => settleIgnoredShot(), [settleIgnoredShot]);

  // setPendingShot 不再对外（裸清会绕过槽结算）
  return { pendingShot: pendingShot?.buf ?? null, settleIgnoredShot, handleShot, startPolling, resumePolling, autoShotRef };
}
