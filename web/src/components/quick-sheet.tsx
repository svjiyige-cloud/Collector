import "./quick-sheet.css";
import { saveDirectProject } from "@/features/items/share";
import { DirectProject } from "@/components/direct-project";
import { canDirect } from "@/lib/direct-project";
import { handoffOverlayDispatch } from "@/lib/overlay-dispatch";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ChevronUp, X } from "lucide-react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TaskList } from "@tiptap/extension-list";
import { TaskItemCopy } from "@/lib/task-item-ext";
import { CodeHighlight } from "@/lib/editor-highlight";
import Placeholder from "@tiptap/extension-placeholder";
import { Markdown } from "tiptap-markdown";
import { toast } from "sonner";
import { lastSeg, TODO_CAT, REMIND_CAT, EXPLORE_CAT, SCHEDULE_CAT, remindCatOnEdit } from "@/lib/cats";
import { dropPersonalOnShare, toTaskListBody, toTodayTaskBody } from "@/lib/task-list";
import { useT } from "@/i18n";
import { Sheet, SheetContent } from "@unified-service/ui/components/sheet";
import { QuickCat, QuickTag, SingleHeading, QuickWhen } from "@/components/quick-capture";
import { cancelledMentionTokens, mentionEnterPick, QuickMention } from "@/lib/quick-mention";
import { CatHintBar } from "@/components/cat-hint-bar";
import { TaskExecutionFields, useProjectExecution } from "@/components/agent-execution";
import { RouteAgentRow } from "@/components/route-agent-row";
import { ASK_CATEGORY, askOptsMeta, askSearchOf } from "@/lib/ask";
import { exploreNowMeta } from "@/lib/explore";
import { WhenHintBar } from "@/components/when-hint-bar";
import { QuickDelay, cancelledDelayOf } from "@/lib/delay-deco";
import { MentionSuggestBar } from "@/components/mention-suggest";
import { CatSuggestBar } from "@/components/cat-suggest-bar";
import { PushSuggestBar } from "@/components/push-suggest-bar";
import { noteCatUsed, QuickCatSuggest } from "@/lib/cat-suggest";
import { QuickPush, QuickPushSuggest } from "@/lib/push-deco";
import { dueAfterCancel, cancelledWhenOf } from "@/lib/quick-extensions";
import { QuickSheetHeader } from "@/components/quick-sheet-header";
import { AiNoteBlock } from "@/components/ai-note-block";
import { newlineLikeEnter, quickClipboardTextSerializer } from "@/lib/quick-keys";
import { flattenAnchorHtml } from "@/lib/md-normalize";
import { EDITOR_LINK_OPTIONS } from "@/lib/editor-link";
import { parseInput, resolveNewCat } from "@/lib/quick-parse";
import { scheduleFieldsFor, parseDelayToken } from "@/lib/schedule-intent";
import { loopScheduleFields } from "@/lib/loop-command";
import { pushableProjectNames, pushableProjects, type Project } from "@/features/items/projects";
import { resolveDueMeta } from "@/lib/when-parse";
// `/稍后` 指令的键（deferKeys = 新建增量；编辑 / 召回的 `/稍后` 经 meta-patch
// 的 defer 标记落，applyMetaPatch 内部调 withDeferKeys）
import { deferKeys } from "@/lib/defer";
// 「交给路由 Agent」显式开关的键（2026-12-13 collector_4d4fcfc4：默认关 =
// 所有记录只进收集箱，路由 Agent 不自动分拣；开 = routeNow 置位，SSE 秒级
// 唤醒路由巡检立即分拣）
import { routeNowKeys, routeNowOf } from "@/lib/route-now";
// 已有条目的 metadata 补丁（2026-12-23）：编辑 / 召回不再整列写回 metadata
import { applyMetaPatch, editMetaDelta, queueMetaPatch } from "@/lib/meta-patch";
import { useSetting } from "@/lib/settings";
import { myUid } from "@/lib/platform-auth";
import { logDiag } from "@/lib/diag";
import { db, isIOSApp, newItemId } from "@/lib/realtime";
import {
  ImageExt,
  blobToBase64,
  imageEditorProps,
  insertImages,
  materializeBlobImages,
  uploadAndReplace,
} from "@/lib/editor-images";
import { useImageViewer } from "@/components/editor-image-view";
import { collectPendingAttachments, insertAttachments } from "@/lib/attachment";
import { removePendingImages } from "@/lib/image-outbox";
import { mergedSnapshot, upsertIntoSnapshot } from "@/lib/snapshot";
import { playSavedChime } from "@/lib/voice-feedback";
import { appendVoiceLog, patchVoiceLog } from "@/lib/voice-log";
import { applyVoiceFix, fixTranscript, isPlausibleFix, voiceEditedMeta, voiceFixEnabled } from "@/lib/voice-fix";
import { NO_IME_SUGGEST_PM } from "@/lib/input-attrs";
import type { VoicePassage } from "@/features/main/QuickEntry";
import {
  overlayKeyboard,
  overlayPanelFullscreen,
  overlayPanelMinimized,
} from "@/lib/floating-ball";
import { showMainIme } from "@/lib/main-ime";
import {
  clearQuickCleared,
  clearQuickDraft,
  debounced,
  isImageOnlyMd,
  readQuickCleared,
  readQuickDraftForRestore,
  saveQuickCleared,
  saveQuickDraft,
  stripImagesMd,
  type QuickClearedSnap,
} from "@/lib/draft";
import { clearQuickDraftLabeled, saveQuickDraftLabeled } from "@/lib/quick-history";
import type { Item } from "@/lib/realtime";

/**
 * 移动端快录 BottomSheet——桌面 quick（⌘Space 小窗）的移动形态。
 * 同一套 TipTap 单输入框（首行标题 / #标签 / 单 heading 约束，复用
 * quick-capture 的扩展），保存走本地优先 SDK 队列（update = upsert）。
 * 与桌面差异：无键位预设（显式「保存」按钮、Enter 换行）；BottomSheet
 * 形态 + drag handle 下拉关闭；底部 safe-area。IME/时序契约见各内联注释。
 */

import { composeInitial, getMd, scrollEditorToBottom, EDITOR_CLASS } from "./quick-sheet-utils";
import { OverlayImagePicker } from "./overlay-image-picker";
import { showOverlayPasteMenu } from "./overlay-paste";
import { QuickToolbar } from "./quick-toolbar";
import { useSheetDismiss } from "./use-sheet-dismiss";
import { useSheetFullscreen } from "./use-sheet-fullscreen";
import { useQuickRecall } from "./use-quick-recall";
import { QuickHistoryList } from "./quick-history-list";
import { useOverlayReopen } from "./use-overlay-reopen";
import { usePendingShot } from "./use-pending-shot";
import { useSharedFile } from "./use-pending-share";
import { useAutoPasteLinkOnOpen } from "./use-auto-paste-link";
import type { QuickRecall } from "./use-quick-recall";
import { dispatchAgent, TEAM } from "@/features/items/share";
import { shareUpdateMeta } from "@/features/items/share-update";
import { resolveMentions, mentionSent } from "@/features/items/mention-targets";
import { jumpToItemEvent } from "@/features/items/jump-item";

/** 编辑 sheet 的目标形态（新建/编辑/语音 + prefill 预填——2026-11-16
 *  collector_91e1b333 公共项目直加的 》token 预填），多开栈快照复用。 */
type Editing = { mode: "new"; cat?: string | null; voice?: VoicePassage; prefill?: string; proj?: { id: string; name: string } } | { mode: "edit"; item: Item } | null;

/** 多开栈的现场快照（2026-10-25 collector_2b2396b2）：压栈一刻的完整编辑
 *  现场——弹栈按此逐项恢复（内容用编辑器原文而非条目重排，保住半编辑）。 */
type SheetSnap = {
  editing: Exclude<Editing, null>;
  md: string;
  sheetCat: string | null;
  recall: QuickRecall | null;
};

/** ⚠️ memo（2026-12-08 collector_831fa938「下一步指令/编辑 sheet 输入卡顿」
 * profile 实锤）：QuickEntry 挂在 Main 巨组件下，Main 任意 state 变化（live
 * 帧/设置写/搜索）都会因回调 props 引用不稳连带这棵 2000+ 行的树全量
 * reconciliation（4x 节流实测每键 1.5-2.5s，打字中途撞上即掉帧）。memo +
 * 调用方回调稳定化（QuickEntry/OverlayEntry 的 useCallback）后，Main 重渲
 * 对本组件零穿透；组件内部 state/useSetting 订阅照常驱动渲染，不受影响。 */
export const QuickSheet = memo(function QuickSheet({
  editing,
  onSaved,
  onCreated,
  onClose,
  onReady,
  overlay = false,
}: {
  editing: Editing;
  /** 编辑模式保存成功后由 App 把 editing 切回 new——面板不关（连续记录开
   *  或长按保存时才走这条；关着则保存后直接收起，2026-10-06 ffffe785） */
  onSaved?: () => void;
  /** 新建保存即回调（2026-10-13 用户需求「新增条目后始终定位到它」）：
   *  单发/连记两条路径都走（App 侧 gotoView 落点分类 + 滚动高亮定位）；
   *  overlay 不调（浮层保存移交主窗，浮层自身收起回原应用）。 */
  onCreated?: (id: string, cat: string | null, sent?: boolean) => void;
  onClose: () => void;
  /** 挂载完成信号（浮层 QuickOverlay 用）：lazy chunk 加载快慢不定，
   *  编辑器实例必须「先挂稳、editing 后变」——挂载即 editing 非空会踩
   *  tiptap v3 useEditor 的 1ms 销毁竞态窗（commands 为 null 即崩，
   *  真机冷启首开实锤：chunk 加载 > 60ms 时间窗赌输）。 */
  onReady?: () => void;
  /** 悬浮球快捷浮层形态（Android）：保存即收（回原应用，快进快出），
   *  收起由 App 层写 close-quick.flag 通知原生 moveTaskToBack。app 内
   *  FAB 打开的 sheet 不传——保持连续记录语义。 */
  overlay?: boolean;
}) {
  const { t } = useT();
  // 翻译函数 ref：extensions/编辑器 options 一次创建（deps []），回调里
  // 读最新（切语言后 toast/占位随之刷新）
  const tRef = useRef(t);
  tRef.current = t;
  // ── 多编辑 sheet 栈（2026-10-25 collector_2b2396b2「历史图标左侧加新建按钮：
  //    不销毁上一个记录的前提下快速新建，保存后弹回旧条目继续编辑」）：
  //    会话级内存栈（用户未要求跨会话；压栈层留 labeled「sheet」草稿档，整栈
  //    关闭丢弃后仍可从历史召回）。cur 非空 = 多开态：当前层目标是 cur.editing，
  //    被压下的现场在 sheets（底 = prop editing 现场）；弹空后 cur 归 null，
  //    当前层自然回落 prop editing（底现场同引用，App/QuickOverlay 层无感）。
  //    activeEditing = 组件内全部目标相关逻辑（item/打开 effect/submit/hooks）
  //    的统一目标源 ──
  const [sheets, setSheets] = useState<SheetSnap[]>([]);
  const sheetsRef = useRef(sheets);
  sheetsRef.current = sheets;
  const [cur, setCur] = useState<{ editing: Exclude<Editing, null> } | null>(null);
  const curRef = useRef(cur);
  curRef.current = cur;
  /** 层切换的内容恢复通道：弹栈（现场 md/recall/sheetCat）或压栈（显式空稿）
   *  经此传给打开 effect——不吃常规回填（新建常规会回填主草稿 = 刚压栈那层
   *  的同源内容，编辑常规会回填条目原文 = 冲掉压栈时的半编辑）。 */
  const restoreRef = useRef<Omit<SheetSnap, "editing"> | null>(null);
  /** 层深（压 +1 弹 -1）：弹回底现场时 activeEditing 与 prop editing 同引用，
   *  effect 不会因引用变化重跑——depth 兜底触发恢复。 */
  const [depth, setDepth] = useState(0);
  const voiceDismiss = useRef<(() => void) | null>(null);
  const activeEditing: Editing = cur ? cur.editing : editing;
  // activeEditing 的 ref 镜像（itemRef 同款）：draftSave 等闭包读最新目标
  // （prefill 草稿守卫用，2026-11-16 collector_91e1b333）
  const activeEditingRef = useRef(activeEditing);
  activeEditingRef.current = activeEditing;

  const item = activeEditing?.mode === "edit" ? activeEditing.item : null;
  // 打开序号（2026-10-24 collector_27e01299）：sheet 从关到开（editing null→
  // 非 null）+1——QuickToolbar 淡入用它（键盘顶上来前的底部残影窗）
  const [openKey, setOpenKey] = useState(0);
  const prevEditingNull = useRef(true);
  useEffect(() => {
    const wasNull = prevEditingNull.current;
    prevEditingNull.current = editing === null;
    if (!wasNull && editing !== null) setOpenKey((k) => k + 1);
  }, [editing]);
  const editorRef = useRef<ReturnType<typeof useEditor>>(null);
  // 图片点击放大 + 裁剪（2026-11-02 collector_6a9220ee「传图后，再次点击
  // 图片，可放大，也要能裁剪」）：移动端快录 sheet 此前未接 lightbox；裁剪
  // 产物走 uploadAndReplace 按原始 src 原位替换（离线自动降 img-pending 入队）
  const { onContainerClick: imgViewerClick, viewer: imgViewer } = useImageViewer({
    onCrop: (blob, imgSrc) => {
      const ed = editorRef.current;
      if (ed && !ed.isDestroyed) void uploadAndReplace(ed, imgSrc, blob);
    },
  });
  // ── 新建落点分类（2026-10-06 用户需求 3b238c28；同日二轮定案修订）：
  //    移动端分类视图下**长按** FAB 新建携带 cat（tap 恒收集箱）——sheet 头
  //    部显示当前分类 chip，点击在「当前分类 ↔ 收集箱」间切换；收集箱/归档
  //    视图（无 cat）不显示 chip。仅新建模式；编辑不动 category（只送内容
  //    字段原则）。sheetCat 是可切状态，initCat 是打开时的落点 ──
  const initCat = activeEditing?.mode === "new" ? (activeEditing.cat ?? null) : null;
  const [sheetCat, setSheetCat] = useState<string | null>(initCat);
  /** 归入疑问时的联网选择（2026-10-27 collector_05fa4c36：默认不联网，分类
   *  提示行里可开——AskSearchRow 渲染于 CatHintBar，保存时并入 metadata.askOpts）。 */
  const [askSearch, setAskSearch] = useState(false);
  /** 归入探索时的立即触发选择（2026-11-02 collector_269f99a5：默认关；
   *  CatHintBar 的 `/探索` 提示行/chip 落点=探索 时可开，保存时写
   *  explore.status=requested 即时派发）。编辑态 chip 落点被 gate 成 null
   *  （见 CatHintBar chipCat），已归类条目的触发入口是卡片徽标，不重复。 */
  const [exploreNow, setExploreNow] = useState(false);
  /** 「交给路由 Agent」显式开关（2026-12-13 collector_4d4fcfc4 用户定案
   *  「所有的记录放到收集箱，默认不交给路由 Agent 处理，要交给它，必须显式
   *  指定」）：默认关；开 = 保存写 metadata.routeNow——路由器 SSE 订阅秒级
   *  唤醒巡检立即分拣。**touched 标记驱动写库**（数据正确性不依赖初始值同
   *  步）：编辑/召回态只有拨过开关才碰键（拨 off = 真解除、拨 on = 置位），
   *  没碰 = 原样保留——召回绑定的 meta 快照与服务端可能漂移，显示初始化只
   *  作展示。新建每次从关起（连记不延续上一条的提交意图）。 */
  const [direct, setDirect] = useState("");
  const execution = useProjectExecution(!!direct);
  const saving = useRef(false);
  const [routeNow, setRouteNow] = useState(false);
  const [routeTouched, setRouteTouched] = useState(false);
  const onRouteNowChange = (v: boolean) => {
    if (v) setDirect("");
    setRouteNow(v);
    setRouteTouched(true);
  };
  // 分类词表（`/分类` 快录语法匹配门 + 装饰层高亮，2026-10-19）——ref 供
  // 静态 extensions 闭包读最新（编辑态 active 门也走 itemRef）
  const [categories, setCategories] = useSetting<string[]>("categories", []);
  const catsRef = useRef(categories);
  catsRef.current = categories;
  // ── 连续记录（2026-10-06 用户需求 ffffe785，默认关）：开 = 保存后面板
  //    不关继续记（原行为）；关 = 保存即收起。长按保存按钮本次临时连记 ──
  const [chainRecord] = useSetting<boolean>("chainRecord", false);
  // 新建草稿：输入防抖落 localStorage，关闭/重启恢复；保存后清。
  // ⚠️ gate 必须经 ref 读最新 item——闭包捕获首次的 null 会让「编辑已有
  // 条目」的改动（哪怕只加空格）也写进草稿，污染下次新建（真机踩过）
  const itemRef = useRef(item);
  itemRef.current = item;
  /** 刚保存完标记（生命周期 = 保存 → 下次打开/切换目标）：closeWithIme 的
   *  stashSheetDraft 与 draftSave 防抖写稿都不得把已保存内容又存回草稿
   *  （保存≠草稿，混存会让下次打开回填已存内容——浮层实锤 collector_48ed6e83：
   *  保存后 2s 常驻截图轮询还在跑（收起不停轮询是同案另一根因），截图插进
   *  残留内容触发 onUpdate→防抖写稿，草稿=已保存记录+图）。复位点 = 打开
   *  effect 开头 + 浮层 onOverlayReset（浮层重开不走打开 effect）。 */
  const justSavedRef = useRef(false);
  const [saved, setSaved] = useState(false);
  // saved 的 ref 镜像：保存后 800ms 自动复位（「已保存」按钮闪一下），但
  // onSaved 切 editing 触发的 effect 读到的是「刚保存过」——留档判定要用
  // 同步镜像（2026-10-24 collector_3a9772b1 的 pick 留档，见 onPick）
  const savedRef = useRef(false);
  savedRef.current = saved;
  // 清空快照槽镜像（2026-11-20 collector_223c52ef「输入到一半不小心清空了」）：
  // 「清空」把被清内容落 localStorage 快照槽（跨 sheet 开合/重启存活——PM undo
  // 历史撑不过面板关闭），header「恢复」按钮由本 state 驱动。本窗清空/恢复
  // 动作时更新（跨窗 storage 实时同步不做——误触清空当场恢复是主场景）。
  // ⚠️ 挂载初值 = null（2026-12-03 collector_a5716fd4 用户定案「我要还原的是
  // 本次输入，不是之前的什么」）：恢复按钮只由**本面板生命周期内的清空动作**
  // 驱动——曾以 readQuickCleared() 为初值，槽里残留的旧快照（上次清空后从未
  // 点过恢复）让按钮在后续所有会话常显，用户一点就把很久以前的内容灌进编辑
  // 器（「之前的什么」）。跨会话（应用重启 / sheet 重开挂载）不再显示按钮；
  // 浮层树常驻，收起再唤起 state 不丢，误清当场恢复与收起后回来恢复都还在。
  const [clearedSnap, setClearedSnap] = useState<QuickClearedSnap | null>(null);
  // ── 历史召回（2026-10-24 collector_914f3abf「移动端编辑 sheet 也要能方便
  //    地切换记录」）：桌面 quick 的 ↑↓ 召回无键盘形态，移动端以列表入口
  //    替代（头部历史按钮 → 同 sheet 内切换列表视图挑一条载入）。状态与
  //    载入逻辑拆在 use-quick-recall；recallRef 供 QuickWhen 装饰的 active
  //    闭包与 submit 读最新绑定 ──
  const { histOpen, setHistOpen, recall, setRecall, recallRef, openHistory, pickHistory, reset: resetRecall } =
    useQuickRecall(editorRef);
  useEffect(() => {
    setDirect("");
    if (recall?.itemId) {
      execution.reset(recall.meta);
      setRouteNow(routeNowOf(recall.meta));
      setRouteTouched(false);
    }
  }, [recall?.itemId]);
  const draftSave = useRef(
    debounced(() => {
      // 召回已存条目（历史列表点了旧记录）的内容绝不落主草稿
      // （collector_30208884）：主草稿槽只收「我的未完成新记录」——已存条目
      // 原文一旦落进去，浮层每次打开（onVis/打开 effect 都 readQuickDraft）
      // 都把旧条目当草稿回填，看起来就是「以前保存过的记录又回来了」；冷
      // 启动召回绑定已丢，此时保存还会重复建条。tiptap v3 的 setContent 默认
      // emitUpdate=true，召回载入那一刻即触发本防抖——gate 必须读 recallRef
      if (editorRef.current && !itemRef.current && !recallRef.current?.itemId && !justSavedRef.current) {
        const md = getMd(editorRef.current);
        // prefill 态未动笔不落草稿（2026-11-16 collector_91e1b333）：》项目
        // token 预填不该进 quick 草稿槽——取消后小窗/下次打开不该回填残留
        // 的项目前缀；动过笔（md 偏离 prefill）照常落，草稿语义保留
        const ae = activeEditingRef.current;
        const pf = ae?.mode === "new" ? ae.prefill?.trim() : undefined;
        if (pf && md.trim() === pf) return;
        // 纯图不落槽（collector_17d73b1f）：自动插入没人认领的截图别变成常驻
        // 草稿（每次打开回填同一张旧图）；空文档照常落空串清槽（用户删完 =
        // 草稿归零，别让上一版文字复活）
        if (!md.trim() || !isImageOnlyMd(md)) saveQuickDraft(md);
      }
    })
  );
  // 挂载即报（一次性）：父级（浮层）据此才开 editing——时序契约见 onReady 注释
  useEffect(() => {
    onReady?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** 待插入的系统截图（悬浮球检测）：新截图自动插入 / 旧截图闪烁待点
   *  （use-pending-shot.ts，2026-10-05 拆出）。autoShotRef = 截图已自动插入
   *  的让路信号（链接自动粘贴贴前查——截图优先，2026-10-11）。 */
  const { pendingShot, settleIgnoredShot, startPolling, resumePolling, autoShotRef } = usePendingShot(
    activeEditing,
    editorRef,
    recallRef,
    overlay // 浮层形态启用消费闸门（panelShown flag，collector_0c5835c2）
  );
  /** 常驻截图轮询的停车器（collector_48ed6e83）：打开 effect 记账、
   *  closeWithIme 显式停（浮层树常驻，effect cleanup 不会跑）、onOverlayReset
   *  重启（浮层重开不走打开 effect）。 */
  const stopPollRef = useRef<(() => void) | null>(null);
  // 打开自动贴剪贴板链接（截图优先让路；层切换非 null→new 边沿不触发）；
  // trigger = 浮层重开的手动触发口（浮层 editing 恒 new 边沿只在冷启动跑一次，
  // 重开走 onOverlayReset——collector_99338794）
  const triggerAutoPaste = useAutoPasteLinkOnOpen(activeEditing, editorRef, autoShotRef);
  // Android「分享/打开方式」传入文件（2026-10-27 collector_626b6070）：打开
  // 面板插入 + collector-shared-file 事件（主窗 onNewIntent 广播；浮层消费
  // 分支已退役 2026-10-28 collector_26989af6——恒走主窗）
  const startSharedFile = useSharedFile(editorRef);
  /** 浮层自建选图网格展开态：全屏相册页（面板窗口撑满屏、编辑框贴顶、
   *  网格占满剩余），✕/再点图标收起回底部面板。 */
  const [showPicker, setShowPicker] = useState(false);
  // ── 全屏拉伸态（2026-10-21 collector_b81e7ae5）：上拉 handle/header 越阈
  //    进全屏（h-svh）、全屏态下拉回半屏。手势与浮层窗口高度管理拆在
  //    use-sheet-fullscreen；fullRef = 同步镜像（closePicker/closeWithIme
  //    定义在 hook 之前，读 state 会滞后一拍）──
  const fullRef = useRef(false);
  // 选区展开/收起：原生窗口高度直接切换（无动画——逐帧 resize 在真机上
  // 驱动 WebView 每帧 reflow 有卡顿感，2026-09-27 用户定案去掉），前端
  // showPicker 同步切换。
  const openPicker = () => {
    setShowPicker(true);
    overlayPanelFullscreen(true); // 面板窗口加高到状态栏下（内部也收一次 IME）
    // 收键盘走 blur（2026-09-27 用户定案）：焦点从编辑器移走 IME 必收，
    // 比 hideSoftInput 可靠（真机「图片选区出来键盘还在」——hide 在 IME
    // 动画期/relayout 竞态下会被吞）
    editorRef.current?.commands.blur();
    (document.activeElement as HTMLElement | null)?.blur();
    overlayKeyboard(false);
  };
  const closePicker = (refocus = true) => {
    // 全屏编辑态（full）持有浮层窗口高度——收选区不缩窗（exitFull 统一复位）
    if (!fullRef.current) overlayPanelFullscreen(false); // 窗口直接缩回 340dp（无动画，2026-09-27 用户定案）
    setShowPicker(false);
    // ⚠️ 浮层形态不 refocus 不拉键盘（2026-09-27 用户定案）：收起选区=
    // 面板降下贴屏底停住（顶≈键盘顶线），键盘若立即弹回会把面板又顶上
    // 去、破坏降下的终态；想继续输入点编辑框自然拉起。app 内 sheet 照旧
    // （Sheet 常驻键盘，refocus 恢复连续输入体验）
    if (refocus && !overlay) {
      editorRef.current?.commands.focus();
      overlayKeyboard(true); // 回面板继续输入
    }
  };

  // ── 贴底最小化（2026-10-24 collector_463d6630，overlay 专属）：基态下拉
  //    不再彻底关闭——sheet 落到最底部不消失（面板窗口缩成小条 + 蒙层撤底
  //    + 窗口失焦放开背后应用操作），点小条拉回浮起态（蒙层/高度/焦点/键盘
  //    一并恢复）。app 内 sheet 不传 onBaseDismiss 保持「下拉关闭」原语义 ──
  const [minimized, setMinimized] = useState(false);
  const minimizePanel = () => {
    editorRef.current?.commands.blur();
    overlayKeyboard(false);
    // 截图轮询随最小化停（collector_17d73b1f）：「面板开着截图当场插入」只
    // 对看得见的面板成立——贴底小条期间为别的事截的图被 2s 常驻轮询静默插
    // 进看不见的编辑器（还触发 onUpdate 落草稿），拉回后就是「以前截的图被
    // 自动贴」。拉回由 restorePanel 无状态恢复（resumePolling）。
    stopPollRef.current?.();
    stopPollRef.current = null;
    setMinimized(true);
    overlayPanelMinimized(true); // 原生：窗口缩条 + NOT_FOCUSABLE（IME 收、输入焦点还底下应用）
  };
  /** 拉回浮起态；mid = 停在中间档（2026-10-24 collector_8774855e「允许上拉
   *  到中间状态，也是最终状态」——小条上拉停中间高，点击仍回完整浮起）。 */
  const restorePanel = (mid = false) => {
    overlayPanelMinimized(false, mid); // 原生先动（恢复高度/蒙层/窗口焦点 + 显式拉键盘）
    setMinimized(false);
    // 截图轮询恢复（最小化期间停过）：resumePolling 不重置会话状态（autoShotRef
    // /闪烁结算跨最小化存续）；最小化期间落槽的截图按真实截图时刻判定
    if (!stopPollRef.current) stopPollRef.current = resumePolling();
  };
  // 小条上拉手势（collector_8774855e）：touchend 上滑超阈 → 中间档；位移小
  // 的 tap 落 onClick（完整浮起）。触发后吞本次 click（上拉 touchend 位移大
  // 本就不合成 click，双保险）
  const pullStartY = useRef<number | null>(null);
  const pullFired = useRef(false);
  const pullTouchStart = (e: React.TouchEvent) => {
    pullStartY.current = e.touches[0].clientY;
    pullFired.current = false;
  };
  const pullTouchEnd = (e: React.TouchEvent) => {
    const y0 = pullStartY.current;
    pullStartY.current = null;
    if (y0 == null) return;
    if (y0 - (e.changedTouches[0]?.clientY ?? y0) > 60) {
      pullFired.current = true;
      restorePanel(true);
    }
  };
  // 恢复后聚焦编辑器：键盘由原生 showSoftInput 显式拉（桥 post 在手势链外，
  // DOM focus 拉不动 IME——Android WebView 纪律），编辑器持 DOM 焦点接住输入
  const wasMinimizedRef = useRef(false);
  useEffect(() => {
    if (wasMinimizedRef.current && !minimized)
      editorRef.current?.commands.focus("end");
    wasMinimizedRef.current = minimized;
  }, [minimized]);

  // ── 面板显示事件（2026-10-25 collector_1f635626 冷启动首开「编辑框连焦点
  //    都没有」）：原生 show() 挂窗后 evaluateJavascript 广播——页面侧 re-focus
  //    编辑器 + 桥拉键盘。冷启动页面在 warmup 期后台加载，sheet 开在 WebView
  //    detach 态（DOM focus 落空，挂窗后无人补）；原生侧只认 View 层焦点拉
  //    IME，两层时序对不上就是焦点键盘双丢。事件驱动闭环与贴底最小化
  //    restore 同族；warm 开 DOM 焦点本就健在，重复 focus 幂等无害 ──
  useEffect(() => {
    if (!overlay) return;
    const onPanelShown = () => {
      // 历史列表/选图态各管各的键盘；关闭中/最小化不抢焦点
      if (activeEditing === null || closingRef.current || minimized || histOpen || showPicker)
        return;
      editorRef.current?.commands.focus("end");
      overlayKeyboard(true);
    };
    window.addEventListener("collector-panel-shown", onPanelShown);
    return () => window.removeEventListener("collector-panel-shown", onPanelShown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlay, activeEditing, minimized, histOpen, showPicker]);

  // ── 历史列表进浮层（2026-10-24 collector_4b3fc2dc）：列表要高度——浮层
  //    窗口原生加高（选图展开同款通道；keepFocus 保焦点语义），收列表/载入
  //    条目时缩回 340dp 基态；app 内 sheet 无窗口管理只切视图 ──
  const openHistoryPanel = () => {
    openHistory(); // setHistOpen(true) + blur 收键盘
    if (overlay) {
      overlayKeyboard(false);
      // 编辑档同高（2026-10-25 collector_fca0d7fb「历史只有几条没必要全屏，
      // 和编辑 sheet 差不多高就成」）：不再 overlayPanelFullscreen(true)——
      // 窗口维持 340dp 基态，列表在面板内滚
      overlayPanelFullscreen(false);
    }
  };
  const closeHistoryPanel = () => {
    // flushSync 先同步摘列表态 hidden 再 focus（pickHistory 同款纪律）：
    // hidden 元素不可聚焦，focus 必须留在点按手势链内（Android WebView 非
    // 手势链的 focus 拉不起 IME）——关列表回编辑器键盘不丢（2026-10-24
    // collector_3a9772b1「关闭历史选择再回来，软键盘不能丢」）。Esc/返回
    // 键链非手势链拉不起 IME，focus 照做（桌面/web 及 scrim 点击路径有效）
    flushSync(() => setHistOpen(false));
    const ed = editorRef.current;
    if (ed && !ed.isDestroyed) ed.commands.focus("end");
    if (overlay) overlayPanelFullscreen(false);
  };

  // 图片编辑器 props 三件套（粘贴/拖拽接管 + 图片 contextmenu 菜单）——
  // contextmenu 需与浮层长按「粘贴」菜单分流（见 editorProps 内注释），这里
  // 拆开取用
  const imgProps = imageEditorProps(() => editorRef.current);

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3] },
          // hardBreak 保持启用（2026-10-20 召回丢换行根因修复）：Enter 全被
          // 下方 handleKeyDown 截走拆段落，hardBreak 默认快捷键轮不到；输入
          // 来源只有 markdown 解析（召回/粘贴）——行尾 `\`+换行的 hard break
          // 需要节点承载，否则 `<br>` 被丢弃、多行糊成一行
          // codeBlock 换 lowlight 高亮版（2026-09-29 编辑器内代码高亮）
          codeBlock: false,
          // Link 配方单点（协议白名单 / 自动转链守卫 / 编辑态点链接不跳转，
          // 详见 lib/editor-link）
          link: EDITOR_LINK_OPTIONS,
        }),
        CodeHighlight,
        // 待办列表（2026-10-17）：手写/粘贴 `- [ ]` 同样工作，三编辑器一致
        TaskList,
        TaskItemCopy.configure({ nested: true }),
        Placeholder.configure({
          placeholder: () => tRef.current("ed.quick.placeholder"),
        }),
        ImageExt,
        QuickTag,
        QuickMention,
        // `/分类` 高亮（词表模糊匹配才上色，2026-10-20 放宽）；编辑已有条目态
        // 同样生效（2026-10-22 与 quick 召回态同轮放开——保存已支持 token
        // 归类，高亮开着即真实生效）
        QuickCat.configure({ cats: () => catsRef.current }),
        // `/分类` 输入联想（2026-10-29 collector_c3f18102）：plugin 维护输入
        // 中前缀态，CatSuggestBar 消费（唤起/补全见 lib/cat-suggest）
        QuickCatSuggest,
        // `》频道名` 推送高亮 + 联想（2026-11-20 collector_96d69c12 续做）：
        // 名单 = pushableProjectNames（本窗与主窗同上下文 roster 内存；
        // overlay 浮层独立 origin 时名单恒空 = 装饰/联想自然不触发，优雅
        // 降级不误伤）；命中上 teal 高亮（点击取消）、`》`+前缀唤起
        // PushSuggestBar
        QuickPush.configure({ names: () => pushableProjectNames() }),
        // 同名单注入（Tab 补全判定用——collector_24b910a6：前缀唯一命中时
        // Tab 直接收口，与 QuickPush 同 getter 保持同源）
        QuickPushSuggest.configure({ names: () => pushableProjectNames() }),
        // 日期/时间高亮（2026-10-21）：开头命中 parseWhen 的表达上蓝色装饰；
        // 编辑已有条目态关闭——保存走 prev 口径，高亮开着会误导（QuickCat
        // 的编辑态门 2026-10-22 已撤，与此不同）。历史召回**已存条目**同口径
        // 关闭（2026-10-24，同桌面召回态——dueAt 走 prev 判定、点击取消不
        // 生效）；召回草稿 = 新建语义保持开
        QuickWhen.configure({ active: () => !itemRef.current && !recallRef.current?.itemId }),
        // `~HH:MM` 定时任务高亮（2026-11-21）：绿色装饰 + 点击取消；编辑/召回
        // 已存条目态关闭（调度配置归创建时表达）
        QuickDelay.configure({ active: () => !itemRef.current && !recallRef.current?.itemId }),
        // 单标题守卫同 QuickWhen 判据（2026-10-28 collector_ca3f90be）：编辑
        // 已有条目/召回已存条目态关闭——存量 body 可多 heading（团队指南类
        // 文档），装载即触发守卫 = 误弹 toast + 洗掉小节标题；quick 单标题
        // 语法只管快录输入（新建态）
        SingleHeading.configure({
          active: () => !itemRef.current && !recallRef.current?.itemId,
          onBlocked: () => toast(tRef.current("ed.quick.oneHeading")),
        }),
        Markdown.configure({
          html: false,
          linkify: false, // 裸域名/CJK 误吞链（collector_ee02be1f）——显式 [t](u)/<url> 照常
          breaks: false,
          transformPastedText: true,
          transformCopiedText: true,
        }),
      ],
      content: "",
      editorProps: {
        // NO_IME_SUGGEST_PM：禁用输入法建议/自动改写（2026-10-09 用户需求）
        attributes: { class: EDITOR_CLASS, ...NO_IME_SUGGEST_PM },
        // 图片的粘贴/拖拽接管（imgProps 三件套）；contextmenu 分流——图片目标
        // 走图片菜单，浮层的其余目标走长按「粘贴」菜单（app 内/移动 web 保持
        // 原生长按工具栏）
        handlePaste: imgProps.handlePaste,
        handleDrop: imgProps.handleDrop,
        handleDOMEvents: {
          contextmenu: (view, event) => {
            const t = event.target as HTMLElement | null;
            if (t?.closest?.("img")) return imgProps.handleDOMEvents.contextmenu(view, event);
            // 浮层专属（2026-10-24 collector_767109b9 子项③；2026-10-25
            // collector_673c929e 升级二态）：编辑区长按 = 原生风 pop——未选中
            // 「粘贴」、已选中「复制|全选」，浮在长按点/选区上方——原生
            // ActionMode 工具栏在 overlay 窗口被 ROM 拦下不显示
            // （ContextThemeWrapper 修的是构建崩溃、真机显示仍挂），
            // contextmenu（Android 长按派发）preventDefault + 自建菜单替代。
            if (overlay) return showOverlayPasteMenu(view, event, tRef.current);
            return false;
          },
        },
        // 复制出口（2026-11-20 collector_92a15239「直接选中 copy 不要 md 链接格
        // 式——命令就应该是纯命令」）：codeBlock 纯代码优先，其余 md 序列化后
        // 链接拍平（stripLinkMd）；null = 回退默认链（与桌面 quick 窗同款）
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        clipboardTextSerializer: quickClipboardTextSerializer(() => editorRef.current) as any,
        // 粘贴入口链接拍平（同 collector_92a15239）：网页复制内容的 <a> 拍平成
        // 显示文本——link mark 不进编辑器，命令贴进来就是纯命令
        transformPastedHTML: flattenAnchorHtml,
        // 无保存键（header 显式「保存」按钮）：Enter 一律换行（⇧⏎ 外接键盘
        // 同截住——hardBreak 快捷键在这里被优先截走，2026-10-20 起统一走
        // newlineLikeEnter 与桌面同语义：列表内出新列表项，2026-09-30）
        handleKeyDown: (_view, event) => {
          if (event.key !== "Enter") return false;
          // @建议回车补全（2026-10-28 collector_b2b7cdfc「回车补全」）：
          // 建议激活且有候选时优先补全；IME 组合期是选词放行
          if (!event.isComposing && mentionEnterPick(editorRef.current)) return true;
          return newlineLikeEnter(editorRef.current);
        },
      },
      onCreate: ({ editor: e }) => {
        editorRef.current = e;
      },
      onUpdate: () => {
        draftSave.current();
      },
    },
    []
  );

  // 快捷按钮的 active 联动：useEditorState 按需订阅（光标所在 mark/node 变化
  // 才重渲染）——直接在 JSX 里 editor?.isActive(...) 求值不会被编辑器内部
  // transaction 触发刷新，会停在旧值（真机「点了不变/恒选中」的第二元凶）
  const btn = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h1: e?.isActive("heading", { level: 1 }) ?? false,
      bullet: e?.isActive("bulletList") ?? false,
      ordered: e?.isActive("orderedList") ?? false,
      bold: e?.isActive("bold") ?? false,
      // 双形态（2026-10-28 collector_d563a994 代码按钮双动作）：行内 code
      // （点击）/ codeBlock（长按）任一生效即亮——按钮只有一个，高亮表达
      // 「该按钮功能生效中」而非区分形态
      code: (e?.isActive("code") ?? false) || (e?.isActive("codeBlock") ?? false),
    }),
  });

  // 单例 editor + setContent 切换内容：不用 key 重挂——ProseMirror 实例更替
  // 存卸载/新建时序竞争（真机报 "Applying a mismatched transaction"），
  // 单例从根上避开。打开即聚焦拉起软键盘（点 FAB 的意图就是马上输入）。
  // saved 随 opening/editing 目标切换复位——单例组件的 state 不随关闭重置，
  // 不复位的话下次打开还显示上次的「已保存」（真机反馈的 bug）。
  useEffect(() => {
    // 多开层切换恢复（collector_2b2396b2）：restoreRef 携带弹栈现场/压栈空稿
    // ——内容、sheetCat、recall 绑定都以快照为准（recall 在 resetRecall 之后
    // 恢复：先清后设，避免被归位逻辑吞掉）
    const restore = restoreRef.current;
    restoreRef.current = null;
    // 打开/切换目标 = 新面板会话：保存防线解除（draftSave 恢复正常写稿——
    // justSavedRef 活到这里的语义见其声明注释，collector_48ed6e83）
    justSavedRef.current = false;
    // 历史召回态不跨目标：切换编辑对象/保存切回新建/关闭面板都归位（列表
    // 视图一并收起——2026-10-24）
    resetRecall();
    if (restore?.recall) setRecall(restore.recall);
    if (!editor || activeEditing === null) return;
    // ── 打开即回填（同步 setContent——「以前的效果」，2026-11-05
    // collector_37572b44 用户定案「弹出时的那个效果还是用以前吧」）：
    // 2a3ebb7 曾把 setContent（markdown parse，大条目几十至几百 ms）延到
    // 双 rAF 后求「面板先滑入、内容途中落位」——真机实锤反噬：内容区空白
    // 到 parse 完才浮现，首开（lazy chunk 冷加载 + 首次 parse）观感
    // 「第一次太慢」。回退为同步回填：面板一出现内容就在，动画中段可能
    // 被大条目 parse 卡一下（老问题，用户明确接受「其他时候都还行」）；
    // 首开变快走 QuickEntry 的 idle chunk 预热，不再拿打开时序换。
    setSaved(false);
    // 联网选择：编辑态显示条目留档（缺省 = 不联网）；新建每次从「不联网」起
    // （2026-10-27 collector_05fa4c36 用户定案）
    setAskSearch(item ? askSearchOf(item) : false);
    // 「交给路由 Agent」开关：编辑态显示条目现状（routeNow 留档）、多开层
    // 恢复的召回绑定用绑定内快照，新建从「关」起（2026-12-13
    // collector_4d4fcfc4）；touched 一并复位——没拨过就不碰键（见状态声明）
    setDirect("");
    execution.reset(item?.metadata ?? restore?.recall?.meta);
    setRouteNow(item ? routeNowOf(item.metadata) : restore?.recall ? routeNowOf(restore.recall.meta) : false);
    setRouteTouched(false);
    // 立即探索选择每次打开重置关（编辑已归类条目不复活触发意图）
    setExploreNow(false);
    setSheetCat(
      restore ? restore.sheetCat : activeEditing.mode === "new" ? (activeEditing.cat ?? null) : item?.category ?? null
    );
    // 新建优先级：语音完成态「继续编辑」的转写全文 > prefill 预填（》项目
    // token——公共项目直加，collector_91e1b333）> 草稿恢复；编辑回填条目；
    // 多开层切换 = 快照 md 原样恢复（半编辑/召回绑定都在里面）。草稿读走
    // readQuickDraftForRestore（collector_17d73b1f）：纯图草稿不当草稿回填
    editor.commands.setContent(
      restore
        ? restore.md
        : item
          ? composeInitial(item)
          : activeEditing.mode === "new"
            ? activeEditing.voice?.text || activeEditing.prefill || readQuickDraftForRestore() || ""
            : ""
    );
    // Android 悬浮球截图检测：打开即查（悬浮球唤起 / app 内 FAB 两入口
    // 同享；⚠️ 必须在 setContent 之后——自动插入落在内容回填之后，先插的
    // 图会被 setContent 抹掉。原生 700ms 去抖落盘时差由内部 4s/500ms 重读
    // 兜底）。返回的 cleanup 停轮询
    const stopPoll = startPolling();
    stopPollRef.current = stopPoll; // closeWithIme 显式停的记账口（浮层收起停轮询）
    // 分享/打开方式传入文件同窗口（setContent 之后，同截图纪律）
    startSharedFile();
    const imeTimers: number[] = [];
    // 所有端统一：光标置末 + 视图滚到底（续写场景）。语音条目编辑同款
    // （2026-10-07 用户三轮定案：光标在最后文本的行尾即可，**不额外插
    // 空行**——每次打开都换行会叠空行；focus("end") 幂等，重复打开不动）
    editor.commands.focus("end");
    // 浮层冷启动补拉（2026-10-25 collector_1f635626）：页面加载完 sheet 才开
    // 时面板窗口可能已显示——DOM focus 拉不动 IME（Android WebView 纪律），
    // 桥显式拉（原生 keyboard(true) 带 flags=0 + 短重试）；warmup 期（窗口未
    // 挂）拉了必败也无所谓，show() 的事件路径会补。app 内 sheet 桥不在场 noop
    if (overlay) overlayKeyboard(true);
    // app 内 sheet 首开键盘（2026-10-25 collector_5f9283a1「fab 显示后首次
    // 点击不弹软键盘」）：DOM focus 在手势链外，冷启动后第一次打开只设得上
    // DOM 焦点、IME 不动（第二次打开才正常，输入连接已预热）。原生桥显式
    // showSoftInput 补拉（桥内先 requestFocus——WebView 没 View 焦点时 IMM
    // 会静默吞掉请求）；220/600ms 再兜两枪（sheet 入场动画与输入连接就绪
    // 都有时差，重复调用幂等）。overlay 形态走上面那条，非 Android 桥不在
    // 场 noop
    else {
      showMainIme();
      imeTimers.push(
        window.setTimeout(() => {
          if (!closingRef.current) showMainIme();
        }, 220),
        window.setTimeout(() => {
          if (!closingRef.current) showMainIme();
        }, 600)
      );
    }
    scrollEditorToBottom(editor, [100, 300, 700]);
    return () => {
      for (const t of imeTimers) window.clearTimeout(t);
      stopPoll();
      if (stopPollRef.current === stopPoll) stopPollRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, activeEditing, item, depth]);

  /** 关闭 = 先收键盘再收面板：Android WebView 对「聚焦元素随 sheet 隐藏」
   *  不会自动收 IME（真机反馈键盘挂着），必须显式 blur 把焦点移走。
   *  所有关闭路径（保存/空内容/下拉/遮罩/Esc）统一走这里。 */
  /** 关闭收键盘：真机反馈「面板收起后键盘又弹起」——根因是下拉手势的
   *  touchend 冒泡触发容器 onClick → 编辑器重新 focus → IME 再弹。
   *  策略：关闭后 500ms 内容器聚焦全部静默；并把焦点钉到 body（非文本
   *  元素，IME 必收）。所有关闭路径统一走这里。 */
  const closingRef = useRef(false);
  // 面板开合镜像（2026-11-05 collector_bfd7fe6a）：手势 dismiss 的 dragY
  // 归零跑在关闭 500ms 窗回调里——若窗内被快速重开（FAB 连点），归零会
  // 变成可见弹跳，守卫用它跳过、交给下方重开兜底 effect
  const openRef = useRef(activeEditing !== null);
  openRef.current = activeEditing !== null;
  const closeWithIme = (viaGesture = false) => {
    closingRef.current = true;
    // 关闭来源分流（2026-11-05 collector_bfd7fe6a）：手势下拉关闭传 true
    //（退场 = 从松手位置滑出屏，ending 110svh + transition 剔 transform
    // 通道）；保存/蒙层/✕/Esc 等其余路径进门即清回 false——标记复位在
    // 这里同步完成，不依赖 500ms 回调时序（后台 tab 节流会让回调迟到，
    // 残留 true 污染下次非手势关闭的 ending 位移）
    dragDismissRef.current = viaGesture;
    // 召回态必须在会话终结动作（resetRecall 的重渲染）**之前**快照：overlay
    // 的 stashSheetDraft 跑在 materializeBlobImages 的异步尾段，届时 recallRef
    // 已被下方 resetRecall 复位成 null——守卫读实时值会放行，召回内容照样
    // 落主草稿（collector_30208884，实测抓到）
    const wasRecallingItem = recallRef.current?.itemId != null;
    // 常驻截图轮询随收起停（collector_48ed6e83 根因之一）：面板收起 = 会话
    // 结束，隐藏期间（removeView 后 WebView 的 JS 照跑）用户截图不得「当场
    // 插入」——插入的目标若是残留的已保存内容，onUpdate→防抖会把已存内容
    // 写回草稿。stopPoll 挂在打开 effect 的 cleanup 上，但浮层 editing 恒
    // new（树常驻）effect 不重跑、组件不卸载——必须在关闭路径显式停；浮层
    // 重开由 onOverlayReset 重启（app 内 sheet 重开走打开 effect 自然重启）。
    stopPollRef.current?.();
    stopPollRef.current = null;
    // 闪着的截图没点就关闭 = 忽略（collector_9ec80b90）：记 hash + 清槽，
    // 下次打开同图不再闪；没闪着 no-op（幂等）
    settleIgnoredShot();
    // 多开栈随关闭整栈丢弃（会话级，用户未要求跨会话；各层压栈时已留
    // labeled「sheet」档，历史列表可召回兜底）
    setSheets([]);
    setCur(null);
    setDepth(0);
    restoreRef.current = null;
    // 面板会话结束 = 召回绑定终结（collector_30208884）：浮层 warm 重开不走
    // 打开 effect，绑定若残留，「重开后输入的新内容」保存时会静默更新掉被
    // 召回的旧条目（数据级污染）；app 内 sheet 由打开 effect 复位，这里提前
    // 收口是同一语义
    resetRecall();
    // 飞行中的防抖写稿一并作废：复位渲染后 recallRef 已 null，残留回调会把
    // 编辑器里的召回内容当普通新记录写进主草稿（同根因的竞态洞）——收起时
    // 的落稿统一由下方 stashSheetDraft 按 recall 守卫写
    draftSave.current.cancel();
    // 键盘立即收（2026-09-27 用户定案「往下收时软键盘要立即隐藏」）：
    // blur + 桥 imm 双管齐下——不等下面 materializeBlobImages 的异步
    //（overlay 关闭要先物化 blob 图，曾让 blur/hide 晚几十至几百 ms）
    editorRef.current?.commands.blur();
    // 焦点兜底赶去 body（2026-10-24 collector_5db4cf01 真机实锤「首页 fab
    // 都要点两次」）：keepMounted 后面板关闭不卸载，焦点可能滞留隐藏 DOM/
    // kickInput——IME 认为还有焦点编辑框不收键盘，FAB 被 IME 盖住，首次
    // tap 沦为「收键盘」。display:none 容器内的元素不能持焦点，但焦点回落
    // 的目标由浏览器决定，显式 activeElement.blur() 归零最稳
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    overlayKeyboard(false);
    // 选图全屏态中途关闭面板：先复位窗口高度（否则下次唤起还是全屏）
    if (showPicker) closePicker(false);
    // 全屏态复位（状态 + 浮层窗口高度，fs 在下方 useSheetFullscreen 声明）
    // ——关闭路径统一，防浮层带全屏高隐藏后 lp.height 残留、下次唤起一整屏
    if (fullRef.current) fs.resetFull();
    // overlay 收起 = task 退后台、编辑器冻结：blob: 占位图先物化成 marker
    //（node view 从 IndexedDB 渲染，重开图还在）+ 落草稿——毫秒级无感。
    // 放弃的输入留档进历史（2026-10-24 collector_86d111ae 用户需求「历史
    // 应记录我在编辑 sheet 输入过的东西」）：收起时新建态非空未保存内容
    // 除单槽草稿（重开回填用）外再写一份 labeled「sheet」草稿（带 at，固定
    // label 覆盖式=只留最近一次放弃输入）——历史列表能看到并召回，列表
    // 因此「输入历史 + 最近几条已存」而非全量条目
    const stashSheetDraft = () => {
      // justSavedRef 不在此复位（collector_48ed6e83）：它要活到下次打开/
      // 切换目标——closeWithIme 之后（浮层收起、编辑器残留未清的年代）仍可能
      // 有晚到 transaction（截图插入/图片物化）触发防抖写稿，防线必须跨会话
      // 召回已存条目的半编辑不落主草稿（collector_30208884 根因之二）：主草稿
      // 被每次打开当草稿回填 = 用户看到的「早期已存条目又出现在浮层」；放弃
      // 的编辑只留 labeled「sheet」档进历史（可召回），主草稿保持干净。
      // wasRecallingItem = closeWithIme 入口快照（见其声明注释）
      if (editorRef.current && !itemRef.current && !justSavedRef.current) {
        const md = getMd(editorRef.current);
        // prefill 态未动笔不进任何草稿档（2026-11-16 collector_91e1b333）：
        // 》项目 token 预填不是「输入过的东西」——关掉直加面板后，历史/草稿
        // 不该多出一条只有 token 前缀的记录
        const ae = activeEditingRef.current;
        const pf = ae?.mode === "new" ? ae.prefill?.trim() : undefined;
        if (pf && md.trim() === pf) return;
        // 纯图不进任何草稿档（collector_17d73b1f）：自动插入没人认领的截图
        // 不是「输入过的东西」——主槽落它 = 每次打开回填同一张旧图；顺手清
        // 槽自愈修复上线前的存量纯图污染。有文字（哪怕只有一行）不受影响。
        const imageOnly = md.trim().length > 0 && isImageOnlyMd(md);
        if (md.trim() && !imageOnly) saveQuickDraftLabeled("sheet", md);
        if (!wasRecallingItem) {
          if (imageOnly) clearQuickDraft();
          else saveQuickDraft(md);
        }
      }
    };
    if (overlay && editorRef.current) {
      void materializeBlobImages(editorRef.current).finally(() => {
        stashSheetDraft();
        finishClose();
      });
      return;
    }
    stashSheetDraft();
    finishClose();
  };
  const finishClose = () => {
    onClose();
    editorRef.current?.commands.blur();
    (document.activeElement as HTMLElement | null)?.blur();
    document.body.setAttribute("tabindex", "-1");
    document.body.focus();
    setTimeout(() => {
      closingRef.current = false;
      // 手势 dismiss 收尾（2026-11-05 collector_bfd7fe6a）：此刻 ending
      //（300ms）已结束、面板已隐藏（keepMounted 的 display:none），归零
      // 松手位置的 dragY，下次打开回干净基态；窗内被快速重开（openRef）
      // 则跳过——归零交给重开兜底 effect（打开首帧不可见时做）。
      // dragDismissRef 不在这里动：复位唯一入口 = closeWithIme 参数分流
      if (!openRef.current && dragDismissRef.current) setDragY(0);
    }, 500);
  };

  // ── 多开栈动作（collector_2b2396b2）──
  /** 新开一层（header 新建按钮）：当前现场（内容/分类/召回绑定）压栈留档
   *  （新建/召回态内容顺手存一份 labeled「sheet」草稿——整栈关闭丢弃后仍
   *  可从历史召回；编辑态条目在库里不另存），面板切空白新建。 */
  const openNewSheet = () => {
    const target = curRef.current?.editing ?? editing;
    if (!target) return; // 面板没开（防御——按钮只在面板开时渲染）
    const ed = editorRef.current;
    const md = ed && !ed.isDestroyed ? getMd(ed) : "";
    if (md.trim() && !itemRef.current) saveQuickDraftLabeled("sheet", md);
    setSheets((s) => [...s, { editing: target, md, sheetCat, recall: recallRef.current }]);
    // 新层显式空稿（restore md ""）：防 effect 常规回填把主草稿（= 刚压栈
    // 那层的同源内容）灌进新层
    restoreRef.current = { md: "", sheetCat: null, recall: null };
    setCur({ editing: { mode: "new" } });
    setDepth((d) => d + 1);
  };

  /** 弹回上一层：恢复压栈现场（内容/分类/召回绑定），弹空则回落 prop editing。 */
  const popSheet = () => {
    const top = sheetsRef.current[sheetsRef.current.length - 1];
    if (!top) return;
    setSheets((s) => s.slice(0, -1));
    restoreRef.current = { md: top.md, sheetCat: top.sheetCat, recall: top.recall };
    // 弹后栈空：cur 归 null——activeEditing 回落 prop editing（与 top.editing
    // 同引用，App 层无感）；仍非空则继续多开（cur 持 top 目标）
    setCur(sheetsRef.current.length > 1 ? { editing: top.editing } : null);
    setDepth((d) => Math.max(0, d - 1));
  };

  /** 左箭头回退（2026-10-26 collector_de79a17e「新开记录 sheet 允许回退/取消」）：
   *  多开层 = 弹回上一层（快照恢复半编辑）；底层 = 收起面板回打开前的界面
   *  （Sheet 覆盖式弹层，底下视图未动——关闭即回原位）。底层收起走
   *  closeWithIme：新建态非空内容自动落草稿（主草稿 + labeled「sheet」档，
   *  stashSheetDraft），再开 sheet readQuickDraft() 回填 = 「方便切回来」；
   *  系统返回键（Esc → onOpenChange → closeWithIme）同链路 = 「取消并存草稿」。
   *  header 侧**仅多开层**渲染左箭头（2026-10-27 collector_de6a9d63 用户实锤
   *  「一开始不能是左箭头，还没新建窗口不需要切换」——底层新建态撤回）；
   *  浮层同样传（2026-10-29 collector_4408cc08「改了这个 sheet 不改那个
   *  sheet」——多开层回退是纯组件内状态，与窗口形态无关）。底层
   *  closeWithIme 分支保留（主链路=系统返回键/Esc，此处防御直调）。 */
  const handleBack = () => {
    if (sheetsRef.current.length > 0) popSheet();
    else closeWithIme();
  };

  /** 保存。keepOpen = 保存后继续记（面板不关）：默认跟「连续记录」设置
   *  （fffe785 默认关 = 保存即收起）；长按保存按钮强制 true（临时连记）。
   *  overlay 形态恒收起（快进快出回原应用，不受此参数影响）——直派项目同样
   *  零等待（2026-12-22 collector_da47a8b9：联网序列已移交原生后台线程，
   *  见 saveRecord 的 direct 分支）。 */
  const submit = async (keepOpen = chainRecord) => {
    if (saving.current) return;
    saving.current = true;
    try { await saveRecord(keepOpen); } finally { saving.current = false; }
  };
  const saveRecord = async (keepOpen = chainRecord) => {
    if (!editor) return;
    // 历史召回绑定上移（目标条目 id 要喂给物化——outbox 回填按 id 直查，
    // 2026-11-14 collector_5d8e5f4d；newItemId 每调一次生成新 id，贯穿本函数
    // 只调这一次）
    const b = recallRef.current;
    const savedId = b?.itemId ?? item?.id ?? newItemId();
    // 保存前物化 blob: 占位图（延迟上传窗口内 / in-flight）——防死链落库。
    // itemId 进队列项：上传成功后回填按 id 服务端直查（条目已归类/订阅滞后
    // 不再「等条目可见」空转）
    if (editorRef.current) await materializeBlobImages(editorRef.current, { itemId: savedId });
    const md = getMd(editor);
    // `/分类` 快录语法：新建与编辑都生效（2026-10-22 编辑态放开——装饰已挂，
    // 保存同步生效；无 token 编辑不带 category 字段，原分类保留）；skip =
    // 编辑器里点击取消的名字（不归不建不剥，同装饰层）。`/待办` token
    // （2026-10-28）同接：todo=true 并进 metadata（与右键「转为待办」同标记）
    // @ 即发送（2026-10-28 collector_ff833ffe「我 @ 就是要发的意思」）：有效
    // @ 在保存时消费——token 剥除、shareToUid 落库、agent 派活；@自己已被
    // 名单分类排除（MentionHintBar 点名提示）。剥离后文本进 parseInput 链
    // skip = 编辑器里点击取消的 @token（2026-11-02 collector_77003df4：取消
    // 高亮 = 视为纯文本，不剥除不发送）
    const mention = resolveMentions(md, cancelledMentionTokens(editorRef.current));
    // @ 消费的有效值（`/loop` 新建命中时判空——互斥让位）
    let men = mention;
    const mdOut = mention.stripped;
    // 成功 @ = 发送物，跳过时间识别（2026-10-29 collector_6556ca0d「如果成功
    // @ 了用户，那就不要识别时间了」）——dueAt 不写（新建连带不自动归「提醒」，
    // 编辑不动原 dueAt），与 QuickWhen 装饰短路同口径
    const sent = mentionSent(mention);
    const { title, body: bodyIn, tags, category: inlineCat, newCats, askSearch: askTok, exploreNow: exploreTok, todo: todoTok, today: todayTok, loop, projectPush, defer } = parseInput(
      mdOut,
      categories,
      // skip = 分类取消集 ∪ 推送取消集（QuickCat/QuickPush 点击取消，名字
      // 空间独立无冲突——两个 storage 并集传下去）
      new Set([
        ...(editorRef.current?.storage as { quickCat?: { cancelled?: Set<string> } } | undefined)
          ?.quickCat?.cancelled ?? [],
        ...(editorRef.current?.storage as { quickPush?: { cancelled?: Set<string> } } | undefined)
          ?.quickPush?.cancelled ?? [],
      ]),
      // `》公共收集箱名` 推送 token（2026-11-14 collector_12346555）：主窗
      // roster 订阅常驻；overlay 浮层独立 origin（名单恒空 = token 留正文
      // 不误伤），推送走主窗/右键菜单；2026-11-20 频道化——名单只含我可推
      // 的频道（pushable）
      pushableProjectNames()
    );
    if (!title && !bodyIn.trim()) return closeWithIme(); // 空内容 = 直接收起（同桌面 quick）
    // 历史召回绑定（2026-10-24 collector_914f3abf）：已存条目 → 保存 = 更新
    // 原条目（只送内容字段）；草稿 → 保存 = 新建。isEditLike 统一「编辑已有
    // 条目」语义（editing 的 item ∪ 召回的 itemId）——dueAt/chip 落点/提示
    // 音/onCreated 全按它分流；语音随行档在召回态作废（raw 与载入内容不匹配）
    // （b 已上移到物化之前取值）
    const isEditLike = Boolean(b?.itemId ?? item);
    // `/loop <interval> <prompt>` 循环指令（2026-11-14 collector_8ed05682）：
    // 新建命中即登记 interval 循环并互斥（一次只触发一种——@ 发送/派活让位
    // （men 判空）、时间提醒不写顶层 dueAt、`/定时` 自然语言链路不跑，详见
    // lib/loop-command.ts 头注释）；编辑/召回不参与（调度配置归创建时表达，
    // 命令文本照剥——指令不是内容）
    const lp = !isEditLike ? loop : null;
    // `》桶` 推送（2026-11-14 collector_12346555 多收集箱）：新建与编辑/召回
    // 都消费（@ 即发送同款——编辑时推送 = 覆盖落点的显式表达）；loop 命中时
    // 互斥让位（命令语境的 `》`归 loop 的 cwd 域，parseInput 已先剥）。
    // 文本 token 显式命中优先；否则新建态的 editing.proj 兜底（2026-11-20
    // collector_51c14bdd：公共项目组头直加不再预填 token——隐式落桶目标，
    // 无效 token 按既定纪律当普通文本，落点回到上下文目标）
    const projRow: Project | null =
      !lp && projectPush
        ? pushableProjects().find((x) => x.name === projectPush) ?? null
        : !lp && activeEditing?.mode === "new" && activeEditing.proj
          ? activeEditing.proj
          : null;
    if (lp || projRow)
      men = { stripped: "", shareToUid: null, agent: null, agentIntent: false, selfTok: null, consumed: [] };
    // `/待办` 形式转换（2026-11-20 collector_6b3b3302 用户需求「纯无序列表的
    // 条目归属或转成待办后，要变成待办列表的形式」）：todoTok 打 todo 标记的
    // 同时，纯列表正文 → 待办列表语法（`- ` → `- [ ] `，toTaskListBody 幂等）
    // ——只打标记不转形式时卡片无 checkbox 可打钩、待办浮窗（taskListExcerpt
    // 口径）也不认，是悬浮错位事故（点击悬浮 A 条浮窗显示 B 条）的根因。
    // 与右键转待办（actions 的 setTodo）同因同修。发送/派活/推桶让位：交代
    // 出去的条目 isTodoItem 不算自己的待办（dropPersonalOnShare 会脱标记），
    // 转了也白转还改了对方看到的内容。编辑/召回同接（编辑态 `/待办` = 给
    // 已有条目转待办，语义同 setTodo(true)）。`/今日`（2026-11-21
    // collector_019f9b06）走 toTodayTaskBody——同日 collector_59013acb 定案
    // 收敛为与 toTaskListBody 同语义：只有列表行转 checkbox，纯文本不包
    const body =
      todoTok && !sent && !men.shareToUid && !men.agent && !projRow
        ? todayTok
          ? toTodayTaskBody(bodyIn)
          : toTaskListBody(bodyIn)
        : bodyIn;
    // 离线优先（SDK 内建）：transact 入队即已保存，乐观补丁立即可见，
    // 断网积压重连后自动补推（update = upsert，新建/编辑同一通道）
    // （savedId 已在物化前上移计算）
    // dueAt 维护（resolveDueMeta）：识别出且与旧不同才带 metadata（取消记忆
    // 不复活/时间改了才重算/删了才清）。编辑只送内容字段（跨端回滚事故根治，
    // 完整注释同 Editor.tsx submit）；新建才带初始字段（source 按端区分 +
    // category 落点——分类视图新建场景，chip 切到收集箱 = null）；召回已存
    // 条目的 prev = 召回绑定的原 metadata（桌面同款）；成功 @ 时不识别
    //（发送物：新建不写 dueAt 不归「提醒」、编辑不动原 dueAt，见上方 sent）
    const dueMeta = sent || lp || projRow ? undefined : resolveDueMeta(mdOut, b?.itemId ? b.meta : item?.metadata);
    // 点击取消的日期/时间（QuickWhen 取消集合，与装饰/提示行同源）：新建
    // 路径过滤——保存不带 dueAt（连带不自动归「提醒」）；编辑路径不走
    //（装饰 active 关，集合非空也只是残留）
    const due = isEditLike ? dueMeta : dueAfterCancel(editor, dueMeta);
    // 语音「继续编辑」的随行档（2026-10-07）：source 区分（quick-voice——
    // 卡片 Mic 徽标「渠道可辨」）+ 落库留档 + 保存后二次 AI 整理（见下方）
    const passage = !b && activeEditing && activeEditing.mode === "new" ? activeEditing.voice : undefined;
    // 落点（resolveNewCat，2026-10-19）：新建 = 手敲 `/分类` token > chip 落点
    //（sheetCat/initCat）> 收集箱 >（remindAutoCat 开关开时）带日期自动归
    //「提醒」——2026-11-14 起开关默认关（用户定案「所有的东西都往收集箱塞，
    // 除非记录的时候就指定了分类」）；编辑（含召回已存条目）= 只认手敲
    // token（不接 chip/dueAt——编辑非新建，勿凭残留洗原分类；召回草稿 =
    // 新建语义，chip 落点照常参与）
    const cat = resolveNewCat(lp ? SCHEDULE_CAT : inlineCat, isEditLike ? null : sheetCat, isEditLike || lp ? null : due?.dueAt);
    // 分类使用记账（2026-10-29 collector_c3f18102 联想「常用排前」数据源）：
    // 落点即使用——token/chip 落点/（开关开时的）自动归「提醒」都算（待办
    // token 记 TODO_CAT）
    if (direct) {
      const destination = cat.category;
      if (sent || projRow || projectPush || loop || todoTok || defer ||
          destination === ASK_CATEGORY || destination === EXPLORE_CAT || destination === SCHEDULE_CAT ||
          parseDelayToken(mdOut, undefined, cancelledDelayOf(editorRef.current))) {
        toast.error(t("run.conflict"));
        return;
      }
      // 浮层直派明确离线（2026-12-22 collector_da47a8b9 同条）：不移交——移交后
      // 任务要等联网才派出，用户却以为已经派了。保留编辑器并提示，有网再点一次
      // （navigator.onLine === false 是确定离线；true 不保证能上网，交给后台重试）
      if (overlay && navigator.onLine === false) {
        toast.error(t("run.offline"));
        return;
      }
    }
    if (cat.category) noteCatUsed(cat.category);
    if (todoTok) noteCatUsed(TODO_CAT);
    // 编辑态 metadata 增量（dueAt 联动 + catOrigin）：有值才带（恒送空对象
    // 会把 claimedBy/dismissedBy 等整列洗掉）；dueMeta 已 spread prev 保其他键
    // 归入疑问 = 自动问询的联网选择留档（2026-10-27 collector_05fa4c36：
    // 默认不联网，分类提示行里可开；`/疑问 联网` 参数词 collector_73102211
    // 恒意图联网，与开关取或；watcher 照 askOpts 发请求）
    const askMeta = cat.category === ASK_CATEGORY ? askOptsMeta(askSearch || askTok) : {};
    // 立即探索（2026-11-02 collector_269f99a5「编辑框触发探索归类时允许立即
    // 触发」）：提示行开关/`/探索 现在` 参数词 → 保存即写 requested，路由
    // SSE 订阅探索分类行秒级唤醒派发；编辑态只有显式 token 才落探索落点
    const expMeta = cat.category === EXPLORE_CAT && (exploreNow || exploreTok) ? exploreNowMeta() : {};
    // `~HH:MM` 从原始输入解析（body 剥 token 后扫不到）；点掉高亮的不登记。
    // `/loop <interval>` 命令（2026-11-14）：直接产 interval 循环配置（互斥）
    const delayTok = isEditLike ? null : parseDelayToken(mdOut, undefined, cancelledDelayOf(editorRef.current));
    const sched = lp
      ? loopScheduleFields(lp)
      : !isEditLike && (delayTok || cat.category === SCHEDULE_CAT)
        ? scheduleFieldsFor(title, body, undefined, delayTok)
        : null;
    // 编辑/召回的目标行（原定义在下方 payload 处，上移供 sentEditKeys 使用）
    const row = b?.itemId
      ? mergedSnapshot().find((i) => i.id === b.itemId)
      : item;
    // 已发送消息编辑留痕（2026-11-02 collector_a656f14d）：召回已发送条目改
    // 内容 = 消息改版——shareUpdateMeta 内部自判（非发送物/内容未变返回 {}
    // 零副作用），键口径与 Editor/MCP 同源（items/share-update.ts 单点）
    const sentEditKeys = isEditLike && row ? shareUpdateMeta(row, title, body) : {};
    const metaExtra: Record<string, unknown> = {
      ...execution.meta,
      ...(due ?? {}),
      ...(cat.category ? cat.meta : {}),
      ...askMeta,
      ...expMeta,
      ...(todoTok ? { todo: true } : {}),
      // `/今日`（2026-11-21 collector_019f9b06）：编辑/召回同生效——token 即
      //「滚进今天」的显式表达（setTodayExec 同语义），todayAt = 保存时刻
      ...(todayTok ? { todayAt: Date.now() } : {}),
      // `/稍后`（2026-11-17 collector_2540a4e9）：编辑/召回同生效，无 token
      // 不带该键（原 deferRoute 保留——解除态不被洗回）。键在下方 payload 处
      // 经 withDeferKeys 落：`/稍后` 一律永久稍后，要清掉行上原有的
      // deferUntil（删键只能整列写回，与 prevMeta 合并之后才有整列）
      ...(sentEditKeys.shareHistory ? sentEditKeys : {}),
      // 发送时刻留档（2026-10-28 collector_1b50cca5）：「已发送」视图时间轴
      ...(men.shareToUid && { sharedAt: Date.now() }),
      // `》桶` 推送键（2026-11-14）：桶条目不走发送时刻轴（isSentItem 排除
      // 项目条目），project/projectName 进 metaExtra 随行更新
      ...(projRow && { project: projRow.id, projectName: projRow.name }),
    };
    // `/稍后` token 与「交给路由 Agent」开关拨过（touched）本身就是 metadata
    // 变化——编辑 / 召回态统一并进下方 metaDelta（lib/meta-patch 补丁），没拨
    // 开关就不碰路由键
    // `+新分类` 声明：词表追加（函数式合并最新值，幂等并集；overlay 形态经
    // 镜像写 + 主窗代发；新建/编辑同接）
    if (newCats.length)
      setCategories((prev) => [...new Set([...prev, ...newCats])]);
    // 编辑态 metadata 基线：召回条目用召回绑定的 meta（与 editing.item 可能
    // 不是同一条——召回切换的就是别的记录）
    const prevMeta: Record<string, unknown> | null = b?.itemId
      ? b.meta ?? {}
      : ((item?.metadata as Record<string, unknown> | null) ?? {});
    // 语音条目手动编辑打标（2026-10-31 collector_89ac2640 铅笔改显式标记制）：
    // 整理过的条目正文实际变化才带 voiceEdited（unchanged 保存/非语音条目
    // 不打标）——正文基准取行现状（编辑 item 现成；召回从快照查行，row 在
    // 下方定义，这里提前查同源）
    {
      const prevRow = b?.itemId
        ? mergedSnapshot().find((i) => i.id === b.itemId)
        : item;
      Object.assign(
        metaExtra,
        voiceEditedMeta(prevMeta, (prevRow?.body ?? "") !== body)
      );
    }
    // 编辑目标的行现状（终态 shareToUid/提醒分类归属用）：编辑场景 item 现成；
    // 召回场景（b 绑定只存 meta）从本地快照查行——已发送条目再编辑（无新 @）
    // 也要保持脱个人标志状态（2026-10-30 collector_9b609c7e）
    //（row 已上移至 metaExtra 组装前——sentEditKeys 要用它做发送物判定）
    // `》桶` 推送优先于 @（桶是显式敲的落点）；终态取 TEAM 保脱标志口径
    const sentUid = projRow ? TEAM : (men.shareToUid ?? row?.shareToUid ?? null);
    // 来源/创建时间提为常量：payload 与下方写穿透快照共用同一份——快照行
    // 与上网数据零漂移（createdAt 排序/对账不偏移）
    const src = overlay
      ? "quick-overlay"
      : passage
        ? "quick-voice"
        : isIOSApp
          ? "quick-ios"
          : "quick-droid";
    const createdAt = Date.now();
    // 编辑态 metadata 整列合并基座：`/稍后` 一律永久稍后（token 有才动，清旧
    // deferUntil）；「交给路由 Agent」开关拨过才碰键（touched 驱动——开 →
    // 置位、关 → 摘键，开关有负向表达，与 token 的「缺席不洗」不同）。发送/
    // 推桶不带路由键（协作流量不在路由视野，置了也没意义）。
    // 编辑 / 召回已有条目：metadata 变化走补丁，不整列写回（2026-12-23
    // collector_17b46b03 / collector_c6d7c49c，lib/meta-patch）——旧写法拿手里的
    // 行 / 召回快照当基线整列落，会把路由器 / Agent 期间写入的 claimedBy /
    // heldBy / claimSid / router 整体洗掉。各键语义与旧合并顺序一致：`/稍后`
    // → 路由开关（拨过才碰：开 = 置位 / 关 = 摘键；发送 / 推桶不带路由键——
    // 与 quick-capture / Editor 同口径）→ 交代出去脱个人标志。新建条的
    // metadata 是当场从零拼的，照旧整列随创建 op 落。
    const metaDelta = isEditLike
      ? editMetaDelta(metaExtra, { defer, routeTouched, routeNow, sent: !!sentUid })
      : null;
    /** 保存后 metadata 的近似值（给随后的派活 / 翻译 / 整理回写当基线）：新建 =
     *  创建 op 的整列；编辑 / 召回 = 行现状 + 本次补丁（真正落库以服务端最新行
     *  为准，这里只保证不缺本次改动）。 */
    const rowMeta = (): Record<string, unknown> =>
      isEditLike
        ? applyMetaPatch(
            (b?.itemId ? mergedSnapshot().find((i) => i.id === savedId) : item)?.metadata ?? prevMeta ?? {},
            metaDelta ?? {},
          )
        : ((payload as { metadata?: Record<string, unknown> }).metadata ?? {});
    const payload = isEditLike
      ? {
          title,
          body,
          tags,
          // @ 即发送（2026-10-28 collector_ff833ffe）：有效 @ 在保存时消费
          //（token 已剥、此处落收件人；编辑/召回 = 覆盖收件人的显式表达）；
          // `》桶` = 推送表达（2026-11-14，推送优先）
          ...(men.shareToUid && { shareToUid: men.shareToUid }),
          ...(projRow && { shareToUid: TEAM }),
          // 消息改版清预译（collector_9f0d85f1 搬列）：sentEditKeys 带
          // translations: {}（清空信号，微改不带）时同清新列——两处存档
          // 一起失效，watcher 按新内容逐成员重译（Editor 同款）
          ...(sentEditKeys.translations !== undefined && { translations: {} }),
          ...(cat.category && { category: cat.category }),
          // 编辑写入新 dueAt 且条目确在收集箱 → 自动归「提醒」（remindCatOnEdit，
          // **2026-11-14 起受 remindAutoCat 开关控制、默认关**；行查不到
          //（undefined）不盲归）
          ...(remindCatOnEdit(
            row,
            cat.category,
            dueMeta,
            !!(men.shareToUid || men.agent || projRow)
          ) && { category: REMIND_CAT }),
          // 发送即脱离「提醒」分类（2026-10-30 collector_9b609c7e「发给对方的
          // 条目就不要进提醒」）：手敲 `/提醒` 记下后编辑 @ 发送/派活 →
          // 移回未分类；置于 cat.category 之后 = 手敲 `/提醒`
          // token 与 @ 同现时发送优先（同 `/待办` 先例；@agent 派活的分类清理
          // 也在保存路径——dispatchAgent 的 item 窄形态无 category）
          ...((men.shareToUid || men.agent || projRow) &&
            (row?.category === REMIND_CAT || cat.category === REMIND_CAT) && { category: null }),
        }
      : {
          title, // 只在显式 # 标题时有值
          body, tags,
          // 发送即脱离「提醒」分类（2026-10-30 collector_9b609c7e）：手敲 `/提醒`
          // token 又 @ 人 = 发送优先（同下 dropPersonalOnShare 的 `/待办` 先例）
          category: (men.shareToUid || men.agent || projRow) && cat.category === REMIND_CAT ? null : cat.category,
          source: sched?.source ?? src,
          ...(men.shareToUid && { shareToUid: men.shareToUid }),
          // `》桶` 推送（2026-11-14）：__team__ 哨兵 + metadata.project 指桶
          ...(projRow && { shareToUid: TEAM }),
          // catOrigin：手动来源（token/chip）留档（2026-10-06 分类来源留档；
          // 系统分类「提醒」的自动归入不记 manual——非用户表达）
          // @ 发送即脱待办（2026-10-30 collector_1952cfdf）：`/待办` 与 @ 同现时
          // 发送优先——交代出去的活不进自己的待办
          metadata: dropPersonalOnShare(
            {
              // `/定时`：时间进 metadata.schedule，顶层 dueAt 不写（提醒体系
              // 与调度体系双写打架——同 quick-capture 口径）
              ...(cat.category === SCHEDULE_CAT ? {} : (due ?? {})),
              ...cat.meta,
              ...askMeta,
              ...expMeta,
              ...(todoTok ? { todo: true } : {}),
              // `/今日`（2026-11-21）：todo+todayAt 一并落（今日执行组）；
              // @/推桶时 dropPersonalOnShare 兜脱
              ...(todayTok ? { todayAt: Date.now() } : {}),
              // `/稍后`（2026-11-17）：只入收集库不被路由器自动分拣（只认
              // token 本身，定时取消在卡片徽标/菜单里设）
              ...(defer ? deferKeys(null) : {}),
              // 「交给路由 Agent」显式开关（2026-12-13 collector_4d4fcfc4）：
              // 开才带键——默认所有记录只进收集箱不被自动分拣；@发送/推桶/
              // 派活不带（协作与直派流量不在路由视野）
              ...execution.meta,
              ...(routeNow && !men.shareToUid && !men.agent && !projRow ? routeNowKeys() : {}),
              ...(sched?.schedule ? { schedule: sched.schedule } : {}),
              ...(men.shareToUid && { sharedAt: Date.now() }),
              ...(projRow && { project: projRow.id, projectName: projRow.name }),
            },
            projRow ? TEAM : men.shareToUid
          ),
          // 布尔初值必带（2026-10-14「移动端新增看不到」：NULL 行被已处理懒
          // 订阅 where resolved:0 滤掉）
          // 归属（2026-10-25 多用户）：member 行级写权限按 ownerUid 判定
          ...(myUid() && { ownerUid: myUid()! }),
          resolved: false,
          archived: false,
          createdAt,
        };
    // 新建保存提示音（2026-10-07 用户需求「创建条目时播放铃声，设置可开」
    // 默认开）：先响后写（确认感提前到点击瞬间，transact 入队本地必成）。
    // 召回已存条目 = 更新，不响（同编辑）。
    // 保存震动（2026-10-24 collector_503d39df 用户需求「编辑 sheet 保存加
    // 震动反馈，不然没感觉」）：新建与编辑**保存都震**（编辑也有确认诉求），
    // 20ms 轻触觉同长按归类 12ms 量级——系统关震动/不支持时静默（vibrate
    // 返回 false 不抛）；web/桌面无感（桌面 QuickCapture 不走本 sheet）
    // 附件序列化在派发前完成，避免已启动会话后再因读取附件失败而重复提交。
    const pendingImgs = overlay && editorRef.current ? await collectPendingAttachments(editorRef.current) : [];
    const images = overlay ? await Promise.all(pendingImgs.map(async ({ id, blob, type, ext }) => ({
      id, type, ext, b64: await blobToBase64(blob),
    }))) : [];
    let overlayFields: Partial<Item> | undefined;
    if (direct) {
      // 浮层直派乐观化（2026-12-22 collector_da47a8b9「浮层 sheet 点击派发后怎么
      // 一直等着呀，不是说了要乐观更新嘛」）：点保存即收，不联网、不等回执。
      // 旧版在这里 await 三趟网络（取票 → 在线占位写 → 派发回执，真机 8.8 秒，
      // 整块面板 inert），且收起后 WebView 即冻结、终态写从未到达服务端。现在
      // 任务书先落盘交给原生后台线程（占位写 → 派发 → 终态 / 回滚），失败由
      // 原生回滚并 toast。没派出去（无权限 / 项目名非法 / 条目已变化）保留
      // 编辑器，提示由上层 toast 给出。
      const dispatched = await saveDirectProject({
        id: savedId, title, body, tags, source: src, editing: isEditLike,
        project: direct, execution: execution.value, category: cat.category,
        // 本地行直给（编辑 = 行引用；召回 = 快照行）：不再联网重读——桥接
        // queryOnce 等首帧上限 8s，sheet 开着零反馈干等（2026-12-22
        // collector_482c726b「保存并派发点了半天不动」）
        row,
        meta: { ...cat.meta, ...voiceEditedMeta(prevMeta, row?.body !== body) },
        overlayJob: overlay
          ? (job) => {
              overlayFields = { ...job.content, ...job.reserved };
              return handoffOverlayDispatch(job);
            }
          : undefined,
      });
      if (!dispatched) return;
    }
    try { navigator.vibrate?.(20); } catch {}
    if (!isEditLike) playSavedChime();
    // 语音「继续编辑」落库留档 + **保存时的一次 AI 整理**（2026-10-07 用户
    // 定案「每条只整理一次」：编辑过程不整理，保存那一刻才对改完的文本
    // 整理——final = 用户改完的 body，ai = 这轮整理输出，条目被替换为 ai）。
    // 失败静默（用户文本已入库）
    if (passage && !item) {
      appendVoiceLog({
        at: passage.at,
        raw: passage.raw,
        ai: null,
        final: body,
        path: "edit",
        ms: null,
        itemId: savedId,
      });
      if (!direct && !overlay && passage.raw === passage.text && body === passage.text && voiceFixEnabled()) {
        fixTranscript(body)
          .then((fixed) => {
            if (fixed !== body && isPlausibleFix(body, fixed)) {
              applyVoiceFix(savedId, fixed, rowMeta());
              // final 跟着 ai 走（2026-10-23 collector_e6268574 实锤「AI 整理
              // 后直接变编辑图标」：条目 body 已被替换成整理输出，final 仍是
              // 整理前文本 → body ≠ final 被徽标判成手动修改误显铅笔——整理
              // 后的最终文本就是 fixed，final 必须同步（QuickEntry 直存路径
              // 本就 final: fixed，这里对齐）
              void patchVoiceLog(passage.at, { ai: fixed, final: fixed });
              toast.success(t("ed.quick.voiceFixed"), { duration: 2200 });
            } else if (fixed !== body) {
              // 模型生造/重写（重合度护栏拦下）——只留档不替换
              void patchVoiceLog(passage.at, { ai: fixed });
            }
          })
          .catch(() => {});
      }
    }
    if (direct && !overlay) {
      if (!isEditLike) window.setTimeout(() => onCreated?.(savedId, cat.category, false), 320);
    } else if (overlay) {
      // 跨窗移交主窗单写（2026-09-27 用户定案：只 transact 一次）——浮层与
      // 主窗是独立 WebView/独立缓存/独立 IndexedDB（origin 隔离），文本与
      // pending 图 blob 都要显式带过去：主窗 transact 是唯一写入（乐观缓存
      // 立即显示）+ blob 入主窗 IndexedDB（卡片本地渲染，不 shimmer）+
      // 上传由主窗 outbox 接管（浮层收起后 detached WebView 轮询被节流，
      // 靠浮层上传永远不跑）。桥同步返回「是否可送达」；不可送达浮层自己
      // 入队兜底。2026-10-29 起浮层在 :ball 独立进程（耗电整改）——原生侧
      // 走「cross-save 存档 + 唤醒信号」，主窗 ipcPoll 读信号后派
      // `collector-cross-save` 事件、use-cross-save 立刻 drain 收养
      // （见 QuickPanel.Bridge.savedItem / web 的 use-cross-save.ts）。
      // 2026-10-25 附件：collectPendingAttachments 覆盖图片节点 + 附件链接
      // 的 img-pending 引用，显式带 ext（普通文件类型无法从 MIME 反推后缀）
      // 直派项目时是任务书的「内容 + 已派发标记」（乐观态：主窗收养即进「进行中」，
      // 终态 / 回滚由原生派发线程随后写服务端，经订阅帧回正）；`dispatch` 标记让
      // 主窗收养与原生直写都知道「派发状态另有其人写」（use-cross-save /
      // CrossSaveWriter 据此只处理内容）
      const fields = overlayFields ?? payload;
      // 编辑 / 召回的 metadata 补丁随存档带过去（metaPatch 键，2026-12-23）：
      // 补丁必须由能读服务端最新行的一侧来套——整列照抄就是洗掉在办会话的
      // 领取键。原生直写（CrossSaveWriter）会把该键摘掉，主窗收养时入待发箱。
      const carriesPatch = !overlayFields && !!metaDelta;
      const delivered = (
        window as unknown as { CollectorBridge?: { savedItem?: (s: string) => boolean } }
      ).CollectorBridge?.savedItem?.(
        JSON.stringify({ id: savedId, ...fields, images, ...(overlayFields && { dispatch: true }), ...(carriesPatch && { metaPatch: metaDelta }) })
      );
      // deviceLog 归因（2026-12-01 collector_c0283c8e）：浮层进程保存后可能
      // 立刻被冻，这条是「移交是否送达」的唯一现场锚——配合主窗
      // `cross-save-drain` / 原生 `cross-save-native` 三条 kind 判「写到底卡在
      // 哪一环」。直派另记一笔（collector_da47a8b9）：任务书已交原生，后续成败
      // 看 `overlay-dispatch` kind。
      logDiag(
        "cross-save",
        `浮层保存 id=${savedId}${direct ? ` 直派→${direct}（任务已交原生后台）` : ""} 移交${delivered === true ? "主窗" : "未知（原生直写+本地队列兜底）"} imgs=${images.length}`
      );
      if (delivered === true) {
        // 移交成功：浮层删本地 pending（防双传孤儿）
        if (pendingImgs.length > 0) removePendingImages(pendingImgs.map((p) => p.id));
      } else {
        db.transact(db.tx.items[savedId].update(fields)); // 兜底：浮层自己入队
        if (carriesPatch) queueMetaPatch(savedId, metaDelta);
      }
    } else {
      // app 内：同 WebView，直接写（乐观更新即主列表）
      // 保存锚点（2026-10-30 collector_49e8a215「编辑保存后 UI 不立即更新」排查
      // 时缺时间锚）：写动作本身此前零日志——广播帧 / rt-write-failed / opt-miss
      // 探头都要对着这个锚对时序
      logDiag("sheet-save", `id=${savedId}${isEditLike ? " 编辑" : " 新建"}${men.shareToUid ? " @发送" : ""}`);
      db.transact(db.tx.items[savedId].update(payload));
      if (metaDelta) queueMetaPatch(savedId, metaDelta);
      // 新建定位回调（2026-10-13）：单发/连记都通知——App 侧切到落点分类
      // 并滚动高亮。召回已存条目 = 更新，不定位。
      // ⚠️ 传**最终落点**（payload.category，2026-10-31 collector_d6e7436d
      // 「如果记录的条目归到提醒，那也要定位过去啊」）：此前传 inlineCat ??
      // sheetCat 只覆盖手动来源——带时间表达自动归「提醒」的条目落点是其
      // 实，传 null 会切回收集箱、锚点永远找不到（条目在提醒视图）。发送
      // 脱离「提醒」的守卫与 payload 同口径（sent=true 时 jumpToItem 走已
      // 发送视图，cat 不消费）
      // ⚠️ 延出退场动画窗（2026-11-05 collector_37572b44「保存后还是很不
      // 流畅」）：切视图 + 滚动高亮 + Masonry 头插重排是保存瞬间最重的一坨
      // 布局活，与 sheet 退场（300ms transition）+ 键盘收起 resize 同窗竞争
      // = 掉帧本体。条目上列表由 transact 乐观更新即时承担（不延迟），
      // 这里只把「主动定位」挪到退场动画结束后——sheet 已收走、resize 已
      // 完，列表再滚动/高亮；收起即见新条目的观感不变（延迟与动画时长
      // 正好衔接）。
      if (!isEditLike) {
        const catFinal = payload.category ?? null;
        const sentFinal = !!men.shareToUid;
        window.setTimeout(() => onCreated?.(savedId, catFinal, sentFinal), 320);
      }
      // @agent 派活（2026-10-25 起；2026-10-28 @ 即发送改经 resolveMentions
      // 统一消费——target 直传，agent token 已从正文剥除；编辑态同派（对
      // 既有条目派活），fire-and-forget 不阻塞收起）。已被领取 / 已在派发中的
      // 条目不再派活（2026-12-23，同 quick-capture 召回编辑分支）：派活写的是
      // 整列 metadata，对在办条目再派一次等于洗掉在办会话的领取键再起会话。
      if (men.agent || men.agentIntent) {
        if (isEditLike && row && !canDirect(row)) toast.error(t("run.itemsChanged"));
        else void dispatchAgent(
          {
            id: savedId,
            title,
            body,
            source: src,
            metadata: rowMeta(),
          },
          men.agent,
          cancelledWhenOf(editorRef.current)
        );
      }
    }
    // 「交给路由 Agent」开关保存后回默认关 + touched 复位（连记不延续上一条
    // 的提交意图——每条记录独立显式表达，默认面永远是最安静的收集箱；编辑态
    // 面板本就收起，重开由打开回填效应重置）
    setDirect("");
    execution.reset();
    setRouteNow(false);
    setRouteTouched(false);
    // `/定时` 无时间提示（2026-11-02，同 quick-capture 口径）
    if (!isEditLike && cat.category === SCHEDULE_CAT && !sched)
      toast.info(t("ed.share.schedNoTime"));
    // 发送语义 toast（2026-10-28 @ 即发送：命中收件人点名「已发送」；agent
    // 派活 toast 由 dispatchAgent 自带）。「查看」action（2026-11-08
    // collector_0a76a6c8 新建不定位、toast 带可跳转 action）：新建发送不再
    // 自动跳「我发送的」——点「查看」经 JUMP_ITEM_EVENT 跳；编辑/召回态
    // （isEditLike）无新建定位语义不带 action
    if (projRow) {
      // `》桶` 推送 toast（2026-11-14 collector_12346555）：点名落桶——
      // 「已保存」不表达推送语义（桶条目无发送翻译链，走 else-if）
      toast.success(t("projects.pushed", { name: projRow.name }), {
        ...(!isEditLike
          ? {
              action: {
                label: t("main.savedJump"),
                onClick: () => jumpToItemEvent(savedId, payload.category ?? null, false, true),
              },
            }
          : {}),
      });
    } else if (men.shareToUid) {
      toast.success(men.shareToUid === TEAM ? t("ed.share.teamSent") : t("ed.share.sent"), {
        ...(!isEditLike
          ? {
              action: {
                label: t("main.savedJump"),
                onClick: () => jumpToItemEvent(savedId, payload.category ?? null, false, true),
              },
            }
          : {}),
      });
      // 收件人语言译文（2026-10-28 collector_9a370f44「@team 适配对方语言」）：
      // 保存路径此前不触发任何翻译（仅右键菜单单发翻）——群发逐成员/单发
      // 单成员各生成 translations[uid]，动态 import 防 share 依赖边拖编辑器 chunk
      void import("@/features/items/share-team-tr")
        .then((m) => m.translateForShare(
          { id: savedId, title, body, metadata: rowMeta() },
          men.shareToUid!
        ))
        .catch(() => {});
    }
    // 写穿透快照（2026-10-24 collector_520c4c2d 三修「刚记的条目历史里召不
    // 回」）：保存只入队——桥接后端（Android app）队列在 Rust WAL 不在
    // localStorage（readQuickHistory 的 scanQueued 扫 realtime_mutations:*
    // 恒空）、SDK 后端 drain 即清；快照低频副本（hidden/120s 兜底）未跟上
    // 的窗口里三路全 miss，而第二轮的 queryOnce 补救在桥接后端压根没有
    // 该方法（RtBridgeDb 无 queryOnce，调用即 TypeError 被 catch 静默吞）。
    // 自己的写自己先记（桌面 quick-capture 2026-10-17 同款定式）：保存即
    // 可召回，不再跟同步进度/后端形态赛跑。编辑分支合并进快照既有行（只
    // 送内容字段——同 payload 语义，source/createdAt 等未提及不动）；快照
    // 无该行（冷启动 + 他端建的条目）跳过，权威数据由服务端往返接管。
    if (isEditLike && !direct) {
      // prev 基线：召回场景从快照查（绑定条目可能不在 editing.item）；编辑
      // 场景 savedId === item.id，live 引用就在手——不再 mergedSnapshot()
      // 全量 parse+合并（保存主线程减负，2026-11-05 collector_bd1aa1ce）
      const prev = b?.itemId ? mergedSnapshot().find((i) => i.id === savedId) : (item ?? undefined);
      if (prev)
        upsertIntoSnapshot({
          ...prev,
          title,
          body,
          tags,
          ...(men.shareToUid && { shareToUid: men.shareToUid }),
          ...(metaDelta && { metadata: applyMetaPatch(prev.metadata, metaDelta) }),
          ...(cat.category && { category: cat.category }),
          // 同 remindCatOnEdit 的提醒归类（payload 同款，快照与队列一致）
          ...((remindCatOnEdit(
            prev,
            cat.category,
            dueMeta,
            !!(men.shareToUid || men.agent)
          )) && { category: REMIND_CAT }),
        });
    } else if (!direct) {
      upsertIntoSnapshot({
        id: savedId,
        title,
        body,
        tags,
        category: cat.category,
        source: src,
        ...(men.shareToUid && { shareToUid: men.shareToUid }),
        metadata: {
          ...(due ?? {}),
          ...cat.meta,
          ...askMeta,
          ...expMeta,
          ...(men.shareToUid && { sharedAt: Date.now() }),
        },
        // 归属（2026-10-25 多用户）：member 行级写权限按 ownerUid 判定
        ...(myUid() && { ownerUid: myUid()! }),
        resolved: false,
        archived: false,
        createdAt,
      });
    }
    // 召回绑定消费即清（同面板二次保存不再指向旧条目）；召回的草稿键（多窗
    // 遗留）一并清——召回浏览期防抖写稿污染的主草稿由下方各收尾路径
    // clearQuickDraft 兜住（2026-10-24）
    if (b?.draftLabel) clearQuickDraftLabeled(b.draftLabel);
    if (b) setRecall(null);
    // 保存 = 会话内容落库：闪着的图没进这条内容 = 忽略（collector_9ec80b90；
    // 连记/编辑切新建面板不关同款语义——4xioo7z7「保存后连续记录也算忽略」，
    // 下方各收尾分支统一前结算；收起分支随后的 closeWithIme 再调为幂等 no-op）
    settleIgnoredShot();
    // 多开栈弹回（collector_2b2396b2「保存后可退到旧条目继续编辑」）：栈非空
    // = 底下还有暂存现场——保存当前层后弹回上一层继续编辑，不走「收起/切
    // 新建」（overlay 的快进快出只对最底层现场生效）。当前层已入库存档，主
    // 草稿清掉防下次复活
    if (sheetsRef.current.length > 0) {
      setSaved(true); // 「已保存」闪现（各收尾路径同款反馈），弹回的 effect 复位
      justSavedRef.current = true; // 300ms 弹栈窗口内晚到 transaction 不得写回草稿（collector_48ed6e83）
      clearQuickDraft();
      draftSave.current.cancel();
      setTimeout(() => popSheet(), 300);
      return;
    }
    if (overlay) {
      // 悬浮球场景：保存即收（快进快出回原应用），不走连续记录（那是 app
      // 内 sheet 的语义）。收起零等待（2026-11-01 collector_119705fe 用户
      // 需求「保存后收起太快点，不需要看到打钩」）：旧版 setSaved 打钩 +
      // 350ms 停留再收——快进快出场景纯属拖延，确认反馈由点击瞬间的震动/
      // 提示音承担，收起本身就是最终反馈
      justSavedRef.current = true;
      clearQuickDraft();
      draftSave.current.cancel(); // 取消飞行中的防抖写稿——否则清完又被上一轮输入的防抖回调写回
      // 已保存内容不残留（collector_48ed6e83 根因之二）：浮层树常驻、
      // editing 恒 new，残留内容 + 收起后仍存活的常驻轮询/重开插图会把
      // 「已保存记录」当草稿写回——内容随面板收起一起清掉（⚠️ tiptap v3
      // 的 clearContent 默认 emitUpdate=true，这里显式 false 不触发
      // onUpdate——不依赖 justSaved 防线兜，语义自洽）
      if (!editor.isDestroyed) editor.commands.clearContent(false);
      closeWithIme();
      return;
    }
    if (!keepOpen) {
      // 单发模式（2026-10-06 ffffe785 默认）：保存即收起。清稿防抖，草稿
      // 已随保存清除（下次打开不残留已存内容）
      // 收起零等待（2026-11-01 collector_119705fe 用户需求「保存后收起的
      // 有点慢，不需要看到打钩」）：旧版 setSaved 打钩 + 250ms 停留再收，
      // 确认反馈由点击瞬间的震动/提示音承担——收起即反馈，别挡着记下一条
      justSavedRef.current = true; // 收起链不得把已存内容又写回草稿
      clearQuickDraft();
      draftSave.current.cancel();
      closeWithIme();
      return;
    }
    if (item || b?.itemId) {
      // 编辑模式（含召回已存条目）：内容已存走，面板切回新建态继续记（不关
      // ——用户反馈保存后还要继续输入；editing 变化触发上面的 effect 清稿 +
      // 复位 + 聚焦。召回时 editing 未必变化——上面的 setRecall(null) 显式
      // 清绑定，onSaved?.() 换新身份触发同一轮复位）
      // 召回浏览发生在新建态（itemRef null → 防抖写稿会跑）时，召回内容已被
      // 写进主草稿——不清的话切回新建 readQuickDraft() 原样复活刚存的内容
      justSavedRef.current = true; // 切换目标的 effect 复位；窗口内晚到 transaction 不写回（collector_48ed6e83）
      if (b && !item) {
        clearQuickDraft();
        draftSave.current.cancel();
      }
      setSaved(true);
      onSaved?.();
      setTimeout(() => setSaved(false), 800);
      return;
    }
    // 新建：连续记录——不关 sheet，清稿保持焦点（键盘不落），按钮短暂
    // 反馈「已保存」后复位为「保存」（saved 不复位会一直粘在已保存态）
    setSaved(true);
    clearQuickDraft();
    draftSave.current.cancel(); // 取消飞行中的防抖写稿——否则清完又被上一轮输入的防抖回调写回
    editor.commands.clearContent(true);
    editor.commands.focus();
    setTimeout(() => setSaved(false), 800);
  };

  // 下拉手势 + 分层收缩（见 use-sheet-dismiss；closePicker/closeWithIme 定义在前）。
  // 浮层基态下拉的落点 = 贴底最小化（2026-10-24 collector_463d6630「拉下来
  // sheet 落到最底部没有消失，蒙层取消放开操作」）；app 内不传 = 彻底收起
  const { dragY, setDragY, dragDismissRef, dragging, onTouchStart, onTouchMove, onTouchEnd, shrinkLayer } =
    useSheetDismiss({
      editorRef,
      showPicker,
      closePicker,
      closeWithIme,
      onBaseDismiss: overlay ? minimizePanel : undefined,
    });

  // 手势 dismiss 残留兜底（2026-11-05 collector_bfd7fe6a）：关闭 500ms 窗内
  // 被快速重开时上面的归零被 openRef 守卫跳过——在重开首帧（starting-style
  // opacity-0 不可见，layout effect 在 paint 前同步跑）复位，面板不会带着
  // 松手位置的 transform 进场出现「开在屏外」
  const dragDismissOpenRef = useRef(false);
  dragDismissOpenRef.current = activeEditing !== null;
  useLayoutEffect(() => {
    if (dragDismissOpenRef.current && dragDismissRef.current) setDragY(0);
  }, [activeEditing]);

  // 全屏拉伸手势（2026-10-21 collector_b81e7ae5：上拉进全屏/全屏下拉回半屏，
  // 与上面的 dismiss 手势分层共存）。⚠️ 必须在 useSheetDismiss 之后调用——
  // scrim 点击转发口（__collectorShrink）的包装顺序依赖 effect 执行序。
  // 2026-10-23 四修：app 内上拉**拖动中零布局写入**（逐帧写 height/max-height
  // 三版在 ColorOS WebView 全碎——呈现管线撕裂，见 use-sheet-fullscreen 注释），
  // 越阈即一次性 .22s 过渡进全屏，与浮层行为对齐
  const fs = useSheetFullscreen({
    overlay,
    showPicker,
    closePicker,
    editorRef,
    fullRef,
    dismiss: { onTouchStart, onTouchMove, onTouchEnd },
  });

  // 打开/切换目标（含多开层切换，depth）时收起选图网格 + 回半屏基态（上一次
  // 展开/全屏/贴底不跨层——否则选图态点新建会把新层挂在全屏高的浮层窗口上）
  useEffect(() => {
    if (showPicker) closePicker(false); // 含浮层窗口高度复位（overlayPanelFullscreen(false)）
    setMinimized(false);
    fs.resetFull();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, depth]);

  // 原生 scrim 点击 / 返回键（QuickPanel 转发）的分层链最外层：历史列表
  // 开着先收列表（app 内由 Sheet onOpenChange 拦截，overlay 无 Sheet 需自理；
  // 本 effect 在 dismiss/fullscreen 两层包装之后装 = 链上最外层，见
  // use-sheet-fullscreen 的 __collectorShrink 包装注释）
  const histOpenRef = useRef(false);
  histOpenRef.current = histOpen;
  useEffect(() => {
    const w = window as unknown as { __collectorShrink?: () => boolean };
    const prev = w.__collectorShrink;
    w.__collectorShrink = () => {
      if (histOpenRef.current) {
        closeHistoryPanel();
        return true;
      }
      return prev?.() ?? false;
    };
    return () => {
      w.__collectorShrink = prev;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 浮层窗口重开重置（见 use-overlay-reopen；setSaved 的复位在其 onVis 主路径里由打开 effect 兜底）
  useOverlayReopen({
    overlay,
    editor,
    editing,
    onResetPicker: () => {
      setShowPicker(false);
      fs.resetFull(); // 重开也回半屏基态（浮层窗口高度一并复位）
    },
    // overlay 主路径复位（2026-10-24 补齐）：「已保存」不跨重开残留之外，
    // 截图自动插入的会话门也要按「一次唤起」重置（autoShotRef——见
    // use-pending-shot 的最多一张规则）+ 结算上一开残留的闪烁图标（上一开
    // 没点 = 放弃这张，槽一并清掉；2026-11-11 起超窗旧图根本不会闪，见
    // use-pending-shot 文件头）
    // collector_48ed6e83 三连补：保存防线解除（浮层重开不走打开 effect，
    // justSavedRef 的复位点在此）+ 上一会话飞行中的防抖写稿作废（内容已随
    // clearContent 清掉）+ 常驻截图轮询重启（closeWithIme 收起时停过——
    // 「面板开着截图当场插入」语义随重开恢复；startPolling 开场的
    // settle/setShot/autoShotRef 复位与上面几行幂等重复，无害）
    onOverlayReset: () => {
      setDirect("");
      execution.reset();
      setRouteNow(false);
      setRouteTouched(false);
      setSaved(false);
      setMinimized(false); // 重开恒回浮起态（Kotlin show() 侧同步归一）
      // 召回绑定不跨面板会话（collector_30208884，closeWithIme 同款）：未经
      // closeWithIme 的显隐路径兜底——重开后输入的新内容不得更新被召回旧条目
      resetRecall();
      autoShotRef.current = false;
      settleIgnoredShot();
      justSavedRef.current = false;
      draftSave.current.cancel();
      // 编辑器残留图剥除（collector_0c5835c2「粘老图」根因）：浮层 WebView
      // 常驻，面板关闭不清编辑器——上次会话的图跨开关残留，重开看到的就是
      // 用户骂的「把之前的老图粘过来了」；且残留图把 editorHasImage 门顶住，
      // 新截图自动插入被挡（「没粘上」）。readQuickDraftForRestore 的剥图防线
      // 只拦「回填」路径，DOM 残留根本不经过它。剥前带图全文补写 labeled
      // 「sheet」档（关闭异常没走 stashSheetDraft 时兜底），历史可召回不丢。
      // 纯新建态才动（编辑/召回态的内容是条目本体）。
      if (!itemRef.current && !recallRef.current?.itemId) {
        const ed = editorRef.current;
        const md = ed && !ed.isDestroyed ? getMd(ed) : "";
        if (/!\[[^\]]*\]\([^)]*\)/.test(md)) {
          const stripped = stripImagesMd(md);
          if (md.trim() && stripped !== md) saveQuickDraftLabeled("sheet", md);
          if (ed && !ed.isDestroyed) ed.commands.setContent(stripped);
        }
      }
      stopPollRef.current?.(); // 防叠 interval：未经 closeWithIme 的显隐路径（stopPollRef 未清）先停旧轮询
      stopPollRef.current = startPolling();
      triggerAutoPaste(); // 剪贴板链接自动粘贴随重开触发（浮层不走 editing 边沿，collector_99338794）
    },
  });

  const panelBody = (
    <>
        {/* drag handle：下拉分段收缩（选图展开态也显示——下拉=半收选区，
            见 shrinkLayer；基态下拉=彻底收起）+ 上拉进全屏（2026-10-21
            collector_b81e7ae5，handler 由 use-sheet-fullscreen 按态路由） */}
        <div
          className="touch-none sticky top-0 z-10 flex cursor-grab justify-center bg-popover py-1.5 active:cursor-grabbing"
          onTouchStart={fs.touchStart}
          onTouchMove={fs.touchMove}
          onTouchEnd={fs.touchEnd}
          onTouchCancel={fs.touchCancel}
        >
          <div className="h-1 w-9 rounded-full bg-foreground/30" />
        </div>
        {/* 历史列表态（2026-10-24 collector_914f3abf）：替换 header 行（同
            sheet 内切换视图——弹窗单显规矩不叠二层弹层；返回键/蒙层经 Sheet
            onOpenChange 拦截只关列表） */}
        {histOpen ? (
          <QuickHistoryList
            onPick={(e) => {
              // 载入前留档：纯新建态（非编辑/非召回绑定/非刚保存）的非空输入
              // 会被 setContent(e.md) 覆盖即丢（2026-10-24 collector_3a9772b1
              // 用户实锤「历史应该是我在编辑 sheet 之前输入的内容」）——留
              // labeled「sheet」草稿进历史，列表可召回
              const ed = editorRef.current;
              if (ed && !ed.isDestroyed && !itemRef.current && !recallRef.current && !savedRef.current) {
                const md = getMd(ed);
                if (md.trim() && md !== e.md) saveQuickDraftLabeled("sheet", md);
              }
              pickHistory(e);
              // 分类 chip 跟随（2026-10-24 collector_631c5019「载入历史后分类
              // 不要恒示收集箱」）：载入已存条目 = 编辑语义，chip 显示该条目的
              // category（点击即时写库，AoB7AozY 语义同款）；载入草稿是新建
              // 语义不动（保持用户当前落点选择）
              if (e.itemId) setSheetCat(e.category ?? null);
              if (overlay) overlayPanelFullscreen(false); // 载入回编辑 = 缩回 340dp 基态
            }}
            onClose={closeHistoryPanel}
          />
        ) : (
        <div
          className="touch-none"
          onTouchStart={fs.touchStart}
          onTouchMove={fs.touchMove}
          onTouchEnd={fs.touchEnd}
          onTouchCancel={fs.touchCancel}
        >
        {/* header 外包一层手势面（2026-10-21 全屏拉伸）：handle 同款上拉/
            下拉 handler——只挂 handle 目标太小；touch-none 防拖动被页面滚动
            抢走。header 内按钮（chip/清空）照常工作（点按无位移不触发手势） */}
        {/* header：状态标签 + 分类落点 chip（2026-10-07 终案恒显示 + 弹菜单
            选任意分类——FAB 恒落收集箱后切分类全靠它）+ 右侧「清空」（仅新建
            ——一键清稿含草稿，处理上次内容残留；ProseMirror history 可 undo
            反悔）。实现拆在 quick-sheet-header.tsx */}
        <QuickSheetHeader
          saved={saved}
          isEdit={item !== null}
          recall={recall != null}
          layer={depth > 0 ? depth + 1 : 0}
          // 直加条目的归属提示（2026-11-20 collector_51c14bdd）：公共项目组头
          // 「+」开的编辑器显示「将保存到公共项目」pill——无预填文本，落点由
          // editing.proj 隐式携带（仅新建态；编辑/召回/多开旧层不带）
          projName={activeEditing?.mode === "new" && !recall ? activeEditing.proj?.name ?? null : null}
          sheetCat={sheetCat}
          onPickCat={(c) => {
            setSheetCat(c);
            // 编辑态切分类 = 即时写库（2026-10-24 collector_c2dfae65 用户
            // 实锤「编辑 sheet 的分类 Badge 点不了，应支持快速切换」——
            // 推翻「编辑模式不显示 chip」旧取舍）：归类浮窗 apply 同款语义
            //（category + 归入即解除归档 + catOrigin manual）；保存路径不带
            // category（只送内容字段）不受影响
            if (item) {
              const meta = { ...((item.metadata as Record<string, unknown> | undefined) ?? {}) };
              if (c) meta.catOrigin = { src: "manual", at: Date.now() };
              else delete meta.catOrigin;
              // 归入疑问 = 联网选择随分类留档（2026-10-27 collector_05fa4c36）
              if (c === ASK_CATEGORY) Object.assign(meta, askOptsMeta(askSearch));
              db.transact(
                db.tx.items[item.id].update({
                  category: c,
                  ...(c ? { archived: false } : {}),
                  metadata: meta,
                })
              );
              toast.success(c ? t("ed.quick.filed", { cat: lastSeg(c) }) : t("ed.quick.movedToInbox"));
            }
            // 选完焦点回编辑器（2026-10-24 collector_74ed5049「点击的时候
            // 软键盘会被隐藏」）：旧 DropdownMenu open 时抢焦点 IME 必收——
            // 菜单已换手写不碰焦点（2026-10-25 collector_jfoh8f8v，见
            // quick-sheet-header），此处留兜底；click 手势链内 focus 保 IME
            //（非手势链 focus 拉不起 IME，正好菜单行点击是手势链）
            const ed = editorRef.current;
            if (ed && !ed.isDestroyed) {
              try {
                ed.chain().focus("end").run();
              } catch {}
            }
          }}
          onHistory={openHistoryPanel}
          onNewSheet={openNewSheet}
          // onBack 恒传（2026-10-29 collector_4408cc08 用户实锤「浮层新建
          // sheet 后左侧也该显示切换箭头——它们不是复用的吗」）：header 只在
          // 多开层渲染左箭头，popSheet 是纯组件内状态回退，浮层同样适用；
          // 旧「overlay 快进快出不传」的 gate 是浮层还没有多开层的年代残留
          onBack={handleBack}
          onClear={() => {
            // 被清内容先落快照槽（2026-11-20 collector_223c52ef「输入到一半不
            // 小心清空了」误触保险）：header「恢复」按钮由槽驱动，跨 sheet 开
            // 合/应用重启存活（PM undo 历史撑不过面板关闭）。空内容/纯图不落
            //（纯图口径同主草稿 collector_17d73b1f——blob URL 跨会话失效，自动
            // 截图残留不配占用恢复位）
            const ed = editorRef.current;
            const md = ed && !ed.isDestroyed ? getMd(ed) : "";
            if (md.trim() && !isImageOnlyMd(md)) {
              const at = Date.now();
              saveQuickCleared(md);
              setClearedSnap({ md, at });
            }
            clearQuickDraft();
            draftSave.current.cancel(); // 取消飞行中的防抖写稿——否则清完又被上一轮输入的防抖回调写回
            // 召回态点清空 = 放弃这条召回（collector_30208884）：绑定不解除的
            // 话，清空后新输入的内容保存时会静默更新掉被召回的旧条目
            resetRecall();
            editor?.commands.clearContent(true);
            editor?.commands.focus();
          }}
          // 恢复刚清空的内容（collector_223c52ef）：快照回填编辑器 + 清槽。
          // 清空后新输入的内容不吞——先落 labeled「sheet」档进历史（上键/历
          // 史列表可召回）再回填。召回绑定不复活（清空已放弃召回：恢复的内
          // 容按当前面板状态保存=新建；原条目无损，历史可再召回）
          canRestore={clearedSnap != null}
          onRestore={() => {
            // 以槽现读为准（state 单窗镜像，storage 才是权威）；读完即清，
            // 恢复按钮（useExitKeep）随之退场
            const snap = readQuickCleared();
            clearQuickCleared();
            setClearedSnap(null);
            if (!snap) return;
            const ed = editorRef.current;
            if (!ed || ed.isDestroyed) return;
            const cur = getMd(ed);
            if (cur.trim() && cur !== snap.md && !isImageOnlyMd(cur)) saveQuickDraftLabeled("sheet", cur);
            ed.commands.setContent(snap.md);
            // 主草稿同步恢复（关闭重开接续续写）；gate 同 draftSave——编辑态/
            // 召回已存条目内容不落主草稿（防旧条目原文变常驻回填草稿）
            if (!itemRef.current && !recallRef.current?.itemId) saveQuickDraft(snap.md);
            ed.commands.focus("end");
          }}
        />
        </div>
        )}
        {/* 系统图片选择器的 hidden input 在 QuickToolbar 里（onFiles 回插）。
            全屏态（2026-10-21）：编辑区 flex-1 占满剩余可滚；内层 .tiptap 的
            45svh 封顶解除（滚动由本容器接管）——后代变体选择器 0,2,0 压过
            EDITOR_CLASS 直挂的 0,1,0。列表态 display 隐藏保实例——EditorContent
            卸载/重挂有 view 重建竞态（单例 + setContent 纪律），高度塌陷正好
            让位给列表（2026-10-24） */}
        <div
          className={`quick-sheet-writing min-h-[5.5rem] shrink overflow-y-auto rounded-2xl px-3.5 py-3${
            fs.full ? " flex-1 [&_.tiptap]:max-h-none" : ""
          }${histOpen ? " hidden" : ""}`}
          style={
            overlay && showPicker ? { maxHeight: "6rem" } : undefined
          }
          onClick={(e) => {
            // 点到图片 → lightbox（放大/裁剪），不抢焦点（抢焦点会收 IME）
            imgViewerClick(e);
            if ((e.target as HTMLElement).tagName === "IMG") return;
            if (!closingRef.current) editorRef.current?.commands.focus();
          }}
        >
          <EditorContent editor={editor} />
        </div>
        {/* 分类提示行（2026-10-20 用户需求「触发时输入框下边提示一下」）：
            有生效 token 才渲染；编辑已有条目态（active gate 关）天然不显示；
            历史列表态一并隐藏（编辑器不可见，2026-10-24） */}
        {/* chip 落点 = 疑问 时也提示联网开关（2026-10-27 collector_05fa4c36）：
            新建态随保存写 metadata.askOpts；编辑态 chip 切分类是即时写库，
            开关也即时落档案（保存路径不碰 category） */}
        {/* 浮层同显（2026-10-27 collector_ececd136「浮层 sheet 分类触发怎么
            没有提示」）：overlay 形态此前的 !overlay gate 撤除——hint bar 家族
            （分类/时间/提及）条件渲染、无 token 不占行，基态容器
            max-h-full overflow-y-auto 兜底；保存路径 askOpts 本就全形态生效 */}
        {!histOpen && (
          <CatHintBar
            editor={editor}
            cats={categories}
            // 编辑已在疑问的条目时不重复提示（噪音）；编辑态把 chip 改到
            // 疑问 = 真实重归类动作，才提示。探索同理收窄一层（2026-11-02
            // collector_269f99a5）：编辑态 chip 落点=探索（已在/刚切）不给
            // 立即触发开关——chip 切分类的即时归类走归类浮窗确认区（那里带
            // 开关），已归类条目的触发入口是卡片徽标，不重复三份
            chipCat={
              item
                ? item.category === ASK_CATEGORY || sheetCat === EXPLORE_CAT
                  ? null
                  : sheetCat
                : sheetCat
            }
            askSearch={askSearch}
            onAskSearchChange={(v) => {
              setAskSearch(v);
              // 编辑态 chip 是即时写库语义：开关也即时落档案（watcher 按
              // 留档发请求；保存路径不碰 metadata 的 category 部分不受影响）
              if (item)
                db.transact(
                  db.tx.items[item.id].update({
                    metadata: { ...((item.metadata as Record<string, unknown> | undefined) ?? {}), ...askOptsMeta(v) },
                  })
                );
            }}
            exploreNow={exploreNow}
            onExploreNowChange={setExploreNow}
          />
        )}
        {/* `/分类` 联想行（2026-10-29 collector_c3f18102）：光标紧跟触发符+
            前缀才渲染，点 chip 补全（常用排前——catUse 记账跨窗共享）；
            列表态隐藏（同 hint bar 家族）；浮层同显（候选条件渲染不占高） */}
        {!histOpen && <CatSuggestBar editor={editor} cats={categories} />}
        {!histOpen && <PushSuggestBar editor={editor} names={pushableProjectNames()} />}
        {/* 时间提示行（2026-10-21）：有命中才渲染；编辑已有条目态（active
            gate 关）不显示——装饰关着，提示「点击高亮处取消」无处可点。召回
            已存条目同口径关（dueAt 走 prev 判定）；列表态隐藏（2026-10-24）；
            浮层同显（2026-10-27 collector_ececd136，同 CatHintBar 撤 !overlay） */}
        {!histOpen && <WhenHintBar editor={editor} active={!item && !recall?.itemId} cats={categories} />}
        {/* @提及建议（2026-10-26 collector_9WgJbzv「@输入时，根据前缀自动
            提示，快速选择」）：光标紧跟 @前缀才有候选；列表态隐藏；浮层同显
            （2026-10-27 collector_ececd136——「面板高度让位」旧 gate 撤除，
            候选与提示行同为条件渲染，不常驻占高） */}
        {!histOpen && <MentionSuggestBar editor={editor} />}
        {/* 「交给路由 Agent」显式开关（2026-12-13 collector_4d4fcfc4 用户定案
            「所有的记录放到收集箱，默认不交给路由 Agent 处理，要交给它，必须
            显式指定」）：常驻一行、默认关（默认面 = 最安静的收集箱）；开 =
            保存写 metadata.routeNow，路由器 SSE 秒级唤醒巡检立即分拣。编辑/
            召回态初始值取条目现状。列表态隐藏（2026-10-24 同 hint bar 家族）；
            浮层同显（Android quick 浮层是独立进程的记录面，开关不能缺席） */}
        {!histOpen && (
          <div className="flex flex-wrap items-center gap-2">
            <RouteAgentRow on={routeNow} onChange={onRouteNowChange} className="mx-1" />
            {(!(activeEditing?.mode === "new" && activeEditing.proj) && canDirect(recall?.itemId ? { metadata: recall.meta } : item)) && (
              <DirectProject value={direct} onChange={name => { setDirect(name); if (name) onRouteNowChange(false); }} />
            )}
            <TaskExecutionFields editor={editor} active={!!direct || routeNow || !!item?.metadata?.schedule} {...execution} />
          </div>
        )}
        {/* AI 备注（2026-10-11）：编辑模式下展示 agent 写的 metadata.aiNote
            ——在输入框下边、绝不进编辑器内容；见 ai-note-block.tsx。召回态
            隐藏（内容已不是 editing.item 的，备注会错位，2026-10-24） */}
        {item && !recall && <AiNoteBlock item={item} />}
        {/* 工具栏列表态隐藏（2026-10-24）——保存按钮在列表态无意义 */}
        {!histOpen && (
        <QuickToolbar
          voiceScope={activeEditing}
          voiceDismiss={voiceDismiss}
          direct={!!direct}
          btn={btn}
          editor={editor}
          saved={saved}
          hasPendingShot={pendingShot != null}
          overlay={overlay}
          showPicker={showPicker}
          openKey={openKey}
          onSubmit={submit}
          onInsertScreenshot={() => {
            if (!editorRef.current || !pendingShot) return;
            const file = new File([pendingShot], "screenshot.png", {
              type: "image/png",
            });
            void insertImages(editorRef.current, [file], {
              deferUploadMs: 10_000,
            });
            // 点插 = 这张图处理完：结算记 hash（consume 失败时不再重复提示的
            // 兜底）+ 清槽 + 灭闪，同忽略记账一个出口（collector_9ec80b90）
            settleIgnoredShot();
          }}
          onTogglePicker={() => (showPicker ? closePicker() : openPicker())}
          onFiles={(files) => {
            if (editorRef.current) void insertImages(editorRef.current, files);
          }}
          onAttachmentFiles={(files) => {
            // 选择器不设 accept，用户可能混选图片——图片仍走预览链路
            if (!editorRef.current) return;
            const imgs = files.filter((f) => f.type.startsWith("image/"));
            const atts = files.filter((f) => !f.type.startsWith("image/"));
            if (imgs.length > 0) void insertImages(editorRef.current, imgs);
            if (atts.length > 0) void insertAttachments(editorRef.current, atts);
          }}
        />
        )}
        {/* 路由自动分拣开关已迁设置（2026-11-17 collector_2540a4e9「路由自动
            分拣的开关放到设置里，不要放到 quick 窗」）——原 RouterAutoSortRow
            自此退役，设置 → Agent → 「路由自动分拣」行（router-status-setting） */}
        {/* 浮层自建选图网格（展开态在面板最底部占满剩余——2026-09-27 用户
            定案：网格从底部展开把上面部分（标题/编辑框/快捷栏）整体顶上去，
            不做「编辑框贴顶」的全屏重排）：选中插图 → 收网格回面板 */}
        {overlay && showPicker && (
          <OverlayImagePicker
            className="min-h-[5.5rem] flex-1"
            onPicked={(f) => {
              if (editorRef.current)
                void insertImages(editorRef.current, [f], {
                  deferUploadMs: 10_000,
                }).then(() => {
                  // 插入后滚到最底部（blob: 占位即时渲染出高度；2026-09-27
                  // 用户定案「选中图片插入后滚动到最底部」）
                  if (editorRef.current)
                    scrollEditorToBottom(editorRef.current);
                });
              closePicker(false);
              // 插完图继续输入：键盘弹回（2026-09-27 真机「选完图软键盘没了」
              // ——选图态窗口持续无焦点，插图后的 focus 拉不动 IME。此处收选
              // 区恢复窗口 flags（桥 post 队列 FIFO：panelFullscreen 先于
              // keyboard 执行）再重 focus + 显式拉）
              editorRef.current?.commands.focus();
              overlayKeyboard(true);
            }}
          />
        )}
    </>
  );

  // 浮层形态：不套 Sheet——暗化与点击外关闭由 QuickPanel 的系统 scrim 窗口
  // 负责，Sheet 自带 Backdrop 会叠出第二层蒙层（真机反馈「分了三层」）。
  // 两种形态共享 panelBody + 统一块间距（flex gap-2.5，系统性解决「贴太近」）：
  // 常规 = 底部圆角面板；选图/全屏拉伸 = 面板加高到状态栏下（原生
  // setPanelFullscreen 算高，h-svh 先例），上面部分（标题/编辑框/快捷栏）
  // 结构不动整体上移，剩余在底部占满——svh 自适应 WebView 视口（=窗口高）
  if (overlay) {
    if (activeEditing === null) return null;
    // 贴底最小化条（2026-10-24 collector_463d6630）：面板窗口已被原生缩成
    // 76dp 小条——整条可点拉回（点空白处也是恢复，目标够大），✕ 彻底关闭。
    // 蒙层已撤、背后应用可正常操作（这是最小化的存在意义）。顶部描边分界
    // + 窗口 elevation 阴影（collector_8774855e「和底下内容混在一起」——
    // CSS 投影会被窗口边界裁，原生层画外圈）；**上拉停中间档**（同日定案
    // 「上拉到中间状态也是最终状态」）：上滑 >60px 松手 → 中间高度浮起，
    // tap → 完整浮起
    if (minimized)
      return (
        <div
          className="quick-sheet-panel flex h-full flex-col rounded-t-3xl bg-popover px-4 pb-2 pt-1.5"
          onTouchStart={pullTouchStart}
          onTouchEnd={pullTouchEnd}
          onClick={() => {
            if (pullFired.current) {
              pullFired.current = false;
              return;
            }
            restorePanel();
          }}
        >
          <div className="flex justify-center">
            <div className="h-1 w-9 rounded-full bg-foreground/30" />
          </div>
          {/* 标签与手柄同轴居中（2026-10-25 collector_f1ab4704「文本放到
              圆角手柄的正下方，对齐」）：✕ 脱离文档流绝对定位右侧——它
              在流内会把 flex-1 标签的视觉中心挤偏，不再正对手柄 */}
          <div className="relative flex min-h-0 flex-1 items-center">
            <span className="flex h-9 flex-1 items-center justify-center gap-1 text-xs text-muted-foreground">
              <ChevronUp className="size-3.5" />
              {t("ed.quick.expandContinue")}
            </span>
            <button
              type="button"
              aria-label={t("ed.quick.closeOverlay")}
              onClick={(e) => {
                e.stopPropagation();
                closeWithIme();
              }}
              className="absolute right-0 flex size-9 items-center justify-center rounded-lg text-muted-foreground/80 transition-colors active:bg-muted"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>
      );
    return (
      <div
        // 滚动边界标记（2026-11-03 collector_92395b41「sheet 圆角被截断」）：
        // scrollEditorToBottom 向上找可滚祖先止于本根——浮层此前无标记走回退
        // 路径，内容一旦高过窗口（提示行 + 长草稿）文档本身可滚，贴底滚动/
        // IME 聚焦滚动会把文档滚下去 = sheet 顶部圆角滚出窗口上缘被直切。
        // 打标记后滚动收在面板内（编辑器 + 面板根逐层贴底，同 app 内 Sheet）
        data-quick-scroll-root
        className={`quick-sheet-panel flex flex-col gap-2.5 rounded-t-3xl bg-popover px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] ${
          showPicker || fs.full
            ? "h-svh overflow-hidden pt-3"
            : // max-h-svh（2026-11-03 collector_92395b41 根治）：基态/中间档的
              // 高度上限 = WebView 视口（= 原生窗口高）。旧 max-h-full 是
              // max-height:100%，父链（OverlayEntry 的 w-full）高度 auto 百分比
              // 不解析 = 实际无上限——内容高过窗口时文档溢出可滚，顶部圆角
              // 被滚出窗口直切；且 sheet 内部滚动（overflow-y-auto）从不生效，
              // 滚的是整个文档。svh 在 WebView = 窗口高（88svh 乘小窗饿死布局
              // 的 collector_925697af 顾虑不适用——这里是满 100%）；历史列表态
              //（collector_fca0d7fb）同用基态容器，窗口缩回编辑档高度、列表
              // 内部滚
              "max-h-svh overflow-y-auto"
        }`}
        // 空白点击=半收（2026-09-27 用户定案「点 sheet 上边放下去但不彻底
        // 隐藏」）：面板窗口内的空白（标题行/gap——WebView 透明背景透出暗色，
        // 视觉像蒙层）走与 scrim/下拉一致的分层收缩；已是基态才彻底关。
        // 非交互元素的目标才触发（编辑器/按钮/input 不算；表情面板带
        // data-no-shrink——点到格子间隙不当「点空白」）
        onClick={(e) => {
          const t = e.target as HTMLElement;
          if (
            t.closest(
              "button, .tiptap, [contenteditable], input, textarea, [role=slider], [data-no-shrink], .run-menu"
            )
          )
            return;
          // 分层顺序：历史列表 → 全屏 → 选区/键盘 → 彻底关（scrim/返回键同序）
          if (histOpen) {
            closeHistoryPanel();
            return;
          }
          if (fs.full) {
            fs.exitFull();
            return;
          }
          if (!shrinkLayer())
            (window as unknown as { CollectorBridge?: { close?: () => void } })
              .CollectorBridge?.close?.();
        }}
        style={{
          // 拖动跟手：基态下拉关闭（dragY transform）；全屏态下拉已是松手
          // 判定（fsY 退役，工具栏全程钉底不动）
          transform: dragY ? `translateY(${dragY}px)` : undefined,
          // full 渲染不许写 "none"（四修进全屏在拖动中触发，dragging 仍
          // true——会覆盖 expandNow 直写的 height .22s 过渡 = 「直接跳上去」
          // 瞬跳复辟，桌面实测实锤）
          transition: dragging.current && !fs.full ? "none" : undefined,
        }}
      >
        {panelBody}
      </div>
    );
  }

  return (
    <Sheet
      open={activeEditing !== null}
      onOpenChange={(open) => {
        // 历史列表开着（2026-10-24）：返回键派 Esc / 点蒙层 → 只关列表
        //（Base UI 受控——open 不动面板即保持）；列表关着才是收起面板
        if (!open && histOpen) {
          closeHistoryPanel();
          return;
        }
        if (!open && voiceDismiss.current) return voiceDismiss.current();
        if (!open) closeWithIme();
      }}
    >
      {/* 生长片（2026-10-23 四修）：基态上拉跟手的视觉载体——常驻 fixed 元素
          scaleY(0) 零布局，拖动中只动 transform（面板布局恒定 = 不碎铁律），
          样式定位由 use-sheet-fullscreen 的 capSet 手势首拍直写。
          ⚠️ z-[60] 必须高于 overlay/popup 的 z-50（Base UI 是 portal 到
          body 末尾——同 z-50 时 DOM 在后的蒙层会盖住生长片，且其
          backdrop-blur 每帧重算模糊 = 真机「拉上去会闪」实锤） */}
      {!overlay && (
        <div
          ref={fs.capRef}
          className="pointer-events-none fixed inset-x-0 z-[60] origin-bottom scale-y-0 rounded-t-3xl bg-popover"
        />
      )}
      <SheetContent
        ref={fs.sheetRef}
        side="bottom"
        showCloseButton={false}
        // 关闭后 DOM 常驻（2026-10-24 collector_aa5bc174「FAB 开 sheet 伸展到
        // 一半有碎裂感」）：默认关闭即卸载 → 重开时 EditorContent 重挂，TipTap
        // DOM 重建的大 reflow 撞上 200ms 进场动画窗 = ColorOS 呈现管线撕裂
        //（截图通道拍不出、动画结束即好——同 quick-sheet-fullscreen 碎裂家族）。
        // keepMounted 后内容不重挂，动画窗内零重建
        keepMounted
        // 关闭时不还原焦点：Base UI 默认把焦点还给打开前的元素（FAB 流程
        // = kickInput 键盘起子 input）——input 被聚焦 IME 立刻又弹（真机
        // 「点蒙层关闭后键盘收回又弹出」；还原发生在关闭动画后，迟一拍的
        // blur 补刀追不上，finalFocus=false 才是根治）
        finalFocus={false}
        // 滚动边界标记：scrollEditorToBottom 的贴底止于此（见其注释——不限界
        // 会穿透到页面 main，sheet 一开就把首页列表滚到底）
        data-quick-scroll-root
        // 全屏态（2026-10-21 collector_b81e7ae5）：高度走内联 style——侧类
        // data-[side=bottom]:h-auto 的属性选择器特异性（0,2,0）压过 h-svh
        // 工具类；顶部让出状态栏（edge-to-edge 下 env 有值、已避让则 0）
        // 恒 z-[70]（2026-10-24 collector_64824ff1「点击后编辑 sheet 要放到
        // 上边，而不是弹窗背后」）：ask 面板开着时点右缘 FAB 开快录——sheet
        // 叠在弹窗之上（ask 面板不关），vendor 默认 z-50 同层会被弹窗盖住；
        // 快录是最高频录入面板恒盖一切 Dialog（twMerge 压过默认 z-50）
        className={
          (fs.full
            ? "quick-sheet-panel z-[70] flex flex-col gap-2.5 overflow-y-auto rounded-t-3xl px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-[env(safe-area-inset-top)]"
            : "quick-sheet-panel z-[70] flex max-h-[88svh] flex-col gap-2.5 overflow-y-auto rounded-t-3xl px-4 pt-0 pb-[calc(0.75rem+env(safe-area-inset-bottom))]") +
          // 关闭退场大幅下沉（2026-11-03 collector_6b45341c「保存收得太快
          // 很突兀——键盘收得慢、sheet 秒没」）：vendor 默认 ending 位移仅
          // 2.5rem（40px），配合下方 300ms 时长 = 面板与 Android 键盘收起
          //（约 300ms）同始同终地沉下去；进场保持小位移轻落。
          // 手势下拉关闭（dragDismissRef，2026-11-05 collector_bfd7fe6a
          //「划到底部马上要隐藏时卡顿、停住、一会儿才消失」）：终点必须
          // 完全出屏（面板最高 88svh，位移 110svh 必出）——55vh 终点悬在
          // 屏内，cubic-bezier(0.22,1,0.36,1) 末段 creeping 停在半路 +
          // ending 相位结束瞬消 = 卡顿感本体；transform（dragY 松手位置）
          // 与 translate 串联叠加，起点连续
          (dragDismissRef.current
            ? " data-[side=bottom]:data-ending-style:translate-y-[110svh]"
            : " data-[side=bottom]:data-ending-style:translate-y-[55vh]")
        }
        style={{
          // 高度：全屏 100svh（基态 auto 类驱动）。基态上拉跟手走「生长片」
          //（fs.capRef 常驻元素 scaleY，面板布局恒定零 reflow）；松手越阈
          // full 切换 = **一次性布局变化**（无过渡——height 动画每帧 reflow
          // 在 ColorOS 呈现层撕裂，2026-10-23 真机实锤「拉上去闪/拉下来碎」）
          ...(fs.full ? { height: "100svh" } : null),
          // 合成层化（2026-11-22 collector_4dd2a7d6「点输入框键盘顶起编辑
          // sheet 会闪一下，像重建了」）：IME 弹收 = 主窗给 WebView 打 ime
          // padding 的一次性 resize，fixed 底沿面板随视口位移；未层化时要整块
          // 面板（阴影/编辑器/工具栏）重光栅化，ColorOS 呈现层上一帧残影即
          // 「闪/像重建」（与 b5b1607a 编辑器图片层化同机理）。面板自成合成层
          // 后 resize 只挪层，内容纹理复用，尺寸不变时零重绘。
          // ⚠️ 以下 fixed 后代已全部 portal 到 body（quick-sheet-header 的右键
          // 菜单等），层化新增的包含块不影响它们。
          willChange: "transform",
          transform: dragY ? `translateY(${dragY}px)` : undefined,
          // ⚠️ 只过渡 transform/translate/opacity（下拉回弹 + sheet 开合）：
          // vendor 的 transition-all 会把 height 变化也做成动画 → 逐帧
          // reflow 碎裂。translate 必须列上——Tailwind v4 的位移 class
          //（含 ending 下沉）走 translate 属性，只写 transform 时位移是
          // 瞬跳（旧退场 2.5rem 一直没动画正是这个原因）；transform 保留给
          // dragY 下拉跟手的回弹。关闭态（closingRef，500ms 窗）拉长到
          // 300ms + 统一曲线（collector_6b45341c「保存收得快很突兀——键盘
          // 收得慢 sheet 秒没」）：与 Android 键盘收起节奏（约 300ms）同始
          // 同终；平时下拉回弹保持 .2s 轻快不变
          transition: dragging.current
            ? "none"
            : closingRef.current
              ? dragDismissRef.current
                ? // 手势关闭（collector_bfd7fe6a）：剔除 transform 通道——
                  // dragY 保留在松手位置不动（不回弹），退场只由 translate
                  // 通道从该位置接着滑出屏；transform(N→0) 与 translate
                  //(0→下沉) 反向并行会互相抵消，合成位移先顿后爬 = 卡顿
                  "translate .3s cubic-bezier(0.22,1,0.36,1), opacity .3s cubic-bezier(0.22,1,0.36,1)"
                : "translate .3s cubic-bezier(0.22,1,0.36,1), transform .3s cubic-bezier(0.22,1,0.36,1), opacity .3s cubic-bezier(0.22,1,0.36,1)"
              : "translate .2s ease-out, transform .2s ease-out, opacity .2s ease-out",
        }}
      >
        {panelBody}
      </SheetContent>
      {/* 图片放大/裁剪 lightbox（portal 到 body，不困在 sheet 内） */}
      {imgViewer}
    </Sheet>
  );
});
