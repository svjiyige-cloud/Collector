import { QuickDestination, type MainCapture } from "./quick-destination";
import { jumpToItemEvent } from "@/features/items/jump-item";
import { pushableProjects } from "@/features/items/projects";
import { isAgentShare, saveDirectProject } from "@/features/items/share";
import { flushSync } from "react-dom";
import { QuickItemSearch } from "./quick-item-search";
import { modalVisible } from "@/lib/ui-events";
import { DirectProject } from "@/components/direct-project";
import { canDirect } from "@/lib/direct-project";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, Eraser, Feather, History, ImagePlus, Layers, NotebookPen, Paperclip, Pin, Search, X, AtSign, Hash, Slash } from "lucide-react";
import { DevBadge } from "@/components/dev-badge";
import { EditorContent, useEditor } from "@tiptap/react";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import { TaskList } from "@tiptap/extension-list";
import { TaskItemCopy } from "@/lib/task-item-ext";
import { CodeHighlight } from "@/lib/editor-highlight";
import Placeholder from "@tiptap/extension-placeholder";
import { Markdown } from "tiptap-markdown";
import { toast } from "sonner";
import { VoiceWave } from "@/components/voice-wave";
import { newlineLikeEnter, prettyKey, quickClipboardTextSerializer, quickKeysById, serializeKey, useQuickKeysId } from "@/lib/quick-keys";
import { flattenAnchorHtml } from "@/lib/md-normalize";
import { EDITOR_LINK_OPTIONS } from "@/lib/editor-link";
import { useQuickDim } from "@/lib/quick-dim";
import { useQuickKeepMods } from "@/lib/quick-keep";
import { myUid } from "@/lib/platform-auth";
import { isDesktop, isIOSApp, modPrefix } from "@/lib/platform";
import { db, newItemId } from "@/lib/realtime";
import { EDITOR_IMG_CLASS, ImageExt, autoPasteClipboard, imageEditorProps, insertImages, materializeBlobImages, uploadAndReplace } from "@/lib/editor-images";
import { useImageViewer } from "@/components/editor-image-view";
import { clipboardFiles, insertAttachments } from "@/lib/attachment";
import { mimeFromName, readOpenedFileBytes, takeOpenedFiles } from "@/lib/opened-file";
import { logDiag } from "@/lib/diag";
import { NO_IME_SUGGEST_PM } from "@/lib/input-attrs";
import {
  clearQuickDraftLabeled,
  readQuickDraftLabeled,
  saveQuickDraftLabeled,
  useQuickHistory,
} from "@/lib/quick-history";
import { resolveDueMeta } from "@/lib/when-parse";
// `/稍后` 指令的键（deferKeys = 新建增量；召回编辑的 `/稍后` 经 meta-patch 的
// defer 标记落，applyMetaPatch 内部调 withDeferKeys）
import { deferKeys } from "@/lib/defer";
// 「交给路由 Agent」显式开关的键（2026-12-13 collector_4d4fcfc4：默认关 =
// 所有记录只进收集箱，路由 Agent 不自动分拣；开 = routeNow 置位，SSE 秒级
// 唤醒路由巡检立即分拣）
import { routeNowKeys, routeNowOf } from "@/lib/route-now";
// 已有条目的 metadata 补丁（2026-12-23）：召回编辑不再整列写回 metadata
import { applyMetaPatch, editMetaDelta, queueMetaPatch } from "@/lib/meta-patch";
// 关窗也要跑完的联网序列登记（2026-12-23）：多窗等序列落地再销毁
import { onlineJobsPending, whenOnlineJobsIdle, ONLINE_JOBS_MAX_WAIT_MS } from "@/lib/online-jobs";
import { voiceEditedMeta } from "@/lib/voice-fix";
import { mergedSnapshot, upsertIntoSnapshot } from "@/lib/snapshot";
import { useSetting } from "@/lib/settings";
import { useExitKeep } from "@/lib/enter-exit";
import { playSavedChime } from "@/lib/voice-feedback";
import { useQuickVoice } from "@/lib/quick-voice";
import { deleteQuickRecallItem } from "@/features/items/actions";
import { useT } from "@/i18n";
import { dispatchAgent, TEAM } from "@/features/items/share";
import { scheduleFieldsFor, parseDelayToken } from "@/lib/schedule-intent";
import { loopScheduleFields } from "@/lib/loop-command";
import { readPushMirror } from "@/features/items/project-push-mirror";
import { activePushSuggestOf, uniquePushPick } from "@/lib/push-deco";
import type { Project } from "@/features/items/projects";
import { SCHEDULE_CAT } from "@/lib/cats";
import { resolveMentions, hasMentionIntent, mentionSent } from "@/features/items/mention-targets";
import {
  clearMainDraft, readMainDraft, saveMainDraft,
  clearQuickDraft,
  debounced,
  isImageOnlyMd,
  readQuickDraftForRestore,
  saveQuickDraft,
} from "@/lib/draft";
import { joinStash, pushQuickStash, readQuickStash, STASH_SEP, STASH_WORD, stripStashToken, takeQuickStash } from "@/lib/quick-stash";

/**
 * ⌘Space 快捷输入（独立 quick 窗与主窗新建共用）——uTools 式单输入框。
 *
 * 所见即所得 markdown（TipTap，与主窗 MdEditor 同内核）：首段 = 标题（加重字重），
 * 其余段 = 正文；显式 heading 块（# 开头）无论在哪都提作标题（见 parseInput）；
 * 行内 #标签 高亮为纯装饰（见 QuickTag 注释）。保存时导出 markdown → parseInput
 * 解析标题/正文/标签。
 *
 * 键位：预设组合（设置里选择，localStorage collector:quickKeys），默认 ⌘⏎ 保存、
 * ⏎ 换行。保存键之外的 Enter 组合一律换行（⌘⏎ 保存时 ⇧⏎/⌥⏎ 也换行——只要不和
 * 保存冲突就放行）。
 *
 * 收起：Esc、保存完成、面板右上角关闭按钮、再按全局快捷键（toggle）；
 * 失焦默认**直接隐藏**（2026-10-09 用户定案——不再置顶常驻挡视线），只有 ⌘D
 * 置顶（pin）后离焦才保持显示、整体降为半透明（透明度云端偏好可调）透出底下
 * 内容，可拖到一旁参照。键位同为云端偏好，主窗改完 WS 即时生效。
 *
 * 窗口即面板：透明无边框 + 圆角面板，**窗口完全贴内容**（2026-10-18 用户
 * 定案「padding 不要，完全包裹内容」——根容器零外边距，窗口边界 = 面板
 * 边界）；半透明配方 bg-background/90 + 失焦边框弱化；**CSS 投影零使用**
 * （阴影在窗口原生层 shadow(true)，见 lib.rs）；窗口边界 hover 出拉伸箭头
 * 可拖改宽度（resizable，同 accounts-cards 浮窗）。
 * 窗口高度随内容自适应（ResizeObserver
 * → setSize，编辑器 max-h 内滚封顶）；拖动用自定义 data-drag-zone 手动拖动
 * （tao startDragging 合成事件坐标 bug 已绕开——2026-10-24，lib/drag-zone.ts）
 * （子树内点击皆可拖，且豁免 contenteditable/输入框）。
 */

import { dragZoneMouseDown, isDragHandleTarget } from "@/lib/drag-zone";

/** 标题/标签/分类提取已抽至 lib/quick-parse（纯函数、零 TipTap 依赖——lazy
 *  拆包后主 bundle 与本组件不再因此产生静态依赖边）。 */
import { ASK_CATEGORY, askItemFromQuick, askOptsMeta } from "@/lib/ask";
import { exploreNowMeta } from "@/lib/explore";
import { normalizeLinkMd, normalizeTaskListMd, parseInput, resolveNewCat, tagsInBody } from "@/lib/quick-parse";
import { toTaskListBody, toTodayTaskBody } from "@/lib/task-list";

/** tiptap-markdown 的 storage 无公开类型，集中一个安全取值点（同 md-editor）；
 *  保存归一（链接文字删参后 href 残留退化为裸 URL）见 lib/quick-parse。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getMd(editor: { storage: any }): string {
  const md = editor.storage.markdown as { getMarkdown?: () => string } | undefined;
  return normalizeTaskListMd(normalizeLinkMd(md?.getMarkdown?.() ?? ""));
}

// QuickTag（#标签纯装饰高亮）与 SingleHeading（全文单标题块守卫）已抽至
// lib/quick-extensions（2026-10-09 行数守卫）——移动端 QuickSheet 同款复用。
import { QuickCat, QuickTag, SingleHeading, QuickWhen, dueAfterCancel, cancelledWhenOf } from "@/lib/quick-extensions";
import { cancelledMentionTokens, mentionEnterPick, QuickMention } from "@/lib/quick-mention";
import { noteCatUsed, QuickCatSuggest } from "@/lib/cat-suggest";
import { QuickPush, QuickPushSuggest } from "@/lib/push-deco";
import { TODO_CAT, REMIND_CAT, EXPLORE_CAT, remindCatOnEdit } from "@/lib/cats";
import { dropPersonalOnShare } from "@/lib/task-list";
import { CatHintBar } from "@/components/cat-hint-bar";
import { DEFAULT_EXECUTION } from "@/lib/agent-execution";
import { TaskExecutionFields, useProjectExecution } from "@/components/agent-execution";
import { RouteAgentRow } from "@/components/route-agent-row";
import { WhenHintBar } from "@/components/when-hint-bar";
import { QuickCommands, insertPrefix, type CommandKeys } from "./quick-commands";
import "./quick-capture.css";
import { QuickDelay, cancelledDelayOf } from "@/lib/delay-deco";
import { MentionHintBar } from "@/components/mention-hint-bar";
import { QuickCompletions } from "./quick-completions";
export { QuickCat, QuickTag, SingleHeading, QuickWhen, QuickMention };

/** 窗口初始宽 640（Rust inner_size）；2026-10-18 起 resizable 可拖改，用户
 *  拖过的宽度保留（apply 用当前视口宽）。高度 = 内容自然高度自适应封顶 */
const WIN_H_MAX = 560;

/** 高度过渡阈值与节奏（2026-10-22 用户需求「quick 窗切到带图记录有跳变
 *  感」）：≥48px 的高度变化（历史召回切到带图记录/大段粘贴）走 ease-out
 *  步进缓动（7 步 × 30ms ≈ 200ms）——macOS setSize 无原生动画，一次到位
 *  的大幅突变就是跳变感来源；小幅（打字换行 ~20px）保持瞬切跟手。步进用
 *  setTimeout 而非 rAF：quick 失焦半透明期 rAF 即停（lib/quick-voice 用
 *  setInterval 的同款先例），动画卡半途窗口会停在中间高度。 */
const WIN_ANIM_MIN = 48;
const WIN_ANIM_STEP_MS = 30;
const WIN_ANIM_STEPS = 7;

/** 本窗 label：常驻窗 "quick"，⌘N 派生多窗 "quick-xN"（Rust 把 label 烧进
 *  hash query——模块加载即同步可知，草稿键/关闭路径/quick-show 监听分流，
 *  2026-10-09 多窗快录需求）。派生窗每次全新（草稿遗留走召回历史恢复）。 */
const WIN_LABEL = (() => {
  if (!location.hash.startsWith("#/quick")) return "quick";
  const m = /[?&]w=([^&]+)/.exec(location.hash);
  return m?.[1] ?? "quick";
})();
const IS_MULTI = WIN_LABEL !== "quick";
/** 草稿窗（2026-11-08 collector_f2eae621「点击草稿图标，是要开一个新的
 *  quick 窗，不是注入内容到当前 quick 窗！草稿窗是专门的，只有一个」）：
 *  label 固定 "quick-draft"（Rust open_draft_win 单例保证——已存在即聚焦，
 *  不开第二扇）；IS_MULTI 行为基础照享（Esc 销毁、按窗草稿键、↑ 召回），
 *  初始内容 = 暂存栈整栈拼接（进窗即消费），栈空回退按窗草稿键（重开
 *  接续）。Rust 侧 emit "quick-draft-opened" 送新暂存进已开的窗。 */
const DRAFT_WIN = WIN_LABEL === "quick-draft";
/** 草稿窗初始内容——模块级一次性求值：takeQuickStash 是破坏性读（读即清
 *  栈），绝不能进组件 render 路径（useEditor 的 options 对象每次 render
 *  重建，render 侧调用 = 重渲染即吞栈——首版实测编辑器空内容的根因）。 */
const DRAFT_WIN_CONTENT = DRAFT_WIN
  ? (() => {
      const items = takeQuickStash();
      if (items.length) return joinStash(items);
      return readQuickDraftLabeled(WIN_LABEL) ?? "";
    })()
  : "";

export function QuickCapture({ main }: { main?: MainCapture }) {
  // 宿主在组件生命周期内不变。主窗不接管原生窗口、全局唤起或其他窗的草稿。
  const [category, setCategory] = useState(main?.editing.cat ?? null);
  const projects = main ? pushableProjects : readPushMirror;
  const projectNames = () => projects().map(p => p.name);
  const source = main ? (isDesktop ? "desktop" : isIOSApp ? "ios" : "web") : "quick-pc";
  const [initial] = useState(() => main ? main.editing.prefill ?? readMainDraft() ?? ""
    : DRAFT_WIN ? DRAFT_WIN_CONTENT : IS_MULTI ? "" : readQuickDraftForRestore() ?? "");

  const { t } = useT();
  // 翻译函数 ref：编辑器 options 一次创建（deps []）——占位/toast 读最新
  const tRef = useRef(t);
  tRef.current = t;
  const [saved, setSaved] = useState(false);
  // `/草稿` 暂存反馈（collector_90f6438c）：与 saved 同款 300ms 收口——
  // header 状态区亮「已存草稿」后关窗（toast 在关窗进程里看不见）
  const [stashed, setStashed] = useState(false);
  // 正文存在有效 @（成员/team/agent——@自己/无效不算）：保存键提示变「发送」
  //（2026-10-28 @ 即发送；onUpdate/onCreate 处维护）
  const [sendIntent, setSendIntent] = useState(false);
  // 点击取消 @ 高亮（2026-11-02 collector_77003df4）后重算 sendIntent：取消
  // 走 meta 空事务不触发 onUpdate，组件侧靠 QuickMention 的 onCancelled 通知
  // 刷新——经 ref 透传（编辑器 options 一次性创建，回调取最新闭包）
  const refreshSendIntentRef = useRef(() => {});
  refreshSendIntentRef.current = () => {
    const ed = editorRef.current;
    if (ed && !ed.isDestroyed)
      setSendIntent(hasMentionIntent(getMd(ed), cancelledMentionTokens(ed)));
  };
  // 文档是否为空（2026-11-02 collector_250a44ae「上键召回历史，提示一下」）：
  // 空文档才能 ↑ 进历史（有内容时 ↑ 是光标移动），「↑ 召回历史」提示只在
  // 空文档时出现——onUpdate/onCreate/clearContent 各清稿点维护
  const [docEmpty, setDocEmpty] = useState(!initial.trim());
  const [askSearch, setAskSearch] = useState(false);
  /** 归入探索时的立即触发选择（2026-11-02 collector_269f99a5：默认关；
   *  CatHintBar 的 `/探索` 提示行可开，保存时写 explore.status=requested）。 */
  const [exploreNow, setExploreNow] = useState(false);
  /** 「交给路由 Agent」显式开关（2026-12-13 collector_4d4fcfc4：默认关；开 =
   *  保存写 metadata.routeNow，路由器 SSE 秒级唤醒巡检立即分拣）。touched
   *  标记驱动写库：召回编辑态只有拨过才碰键（off = 真解除），没碰原样保留
   *  ——数据正确性不依赖初始值同步（与 quick-sheet 同款）。 */
  const [direct, setDirect] = useState("");
  const execution = useProjectExecution(!!direct);
  const saving = useRef(false);
  const commands = useRef<CommandKeys>(null);
  const completions = useRef<CommandKeys>(null);
  const [routeNow, setRouteNow] = useState(false);
  const [routeTouched, setRouteTouched] = useState(false);
  const onRouteNowChange = (v: boolean) => {
    if (v) setDirect("");
    setRouteNow(v);
    setRouteTouched(true);
  };
  // ⌘D 置顶（2026-10-09 用户需求「离焦后默认隐藏，只有按 Command+D 才置顶
  // 可拖拽」——单窗输入下）：常驻 quick 离焦即隐藏（不再常驻挡视线）；pin 后
  // 离焦不隐藏、降半透明浮在一旁（可拖走参照）。唤起时重置（每次都是新的
  // 一轮，「默认隐藏」是常态）。2026-11-28 collector_242c769f「⌘N 多窗也要
  // 支持 ⌘D 固定」：多窗同样可 pin（离焦不隐藏，只 pin 态不随 blur 藏），
  // 窗存续期保持（多窗不经历「唤起重置」，销毁即清）。⌘D 键位绑定在窗级
  // keydown（见下方 useEffect），固定图标常驻 header 可点切换。
  const [pinned, setPinned] = useState(false);
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;
  // blur 抑制窗：⌘N 派生新窗抢焦点会让本窗瞬时 blur——那是「旧窗保留不动」
  // 的语义，不能当离焦隐藏处理
  const suppressBlurUntil = useRef(0);
  // 键位/失焦透明度 = 云端偏好（useSetting live query：主窗设置改动 WS 即时推到
  // 这里；断网回落兜底值）。失焦半透明：置顶常驻时透出底下内容，点回即恢复实体
  const [keysId] = useQuickKeysId();
  const keys = useMemo(() => quickKeysById(keysId), [keysId]);
  const [dim] = useQuickDim();
  // 外部启动器保持修饰键（云端偏好，见 lib/quick-keep.ts；空 = 行为关闭）
  const [keepMods] = useQuickKeepMods();
  const keepModsRef = useRef(keepMods);
  keepModsRef.current = keepMods;
  // 分类词表（useSetting live：主窗建/改分类 WS 即推到 quick）——`/分类`
  // 快录语法的匹配门 + 装饰层高亮（2026-10-19）。ref 供静态 extensions 闭包读最新
  const [categories, setCategories] = useSetting<string[]>("categories", []);
  const catsRef = useRef(categories);
  catsRef.current = categories;
  // 多窗生来就是要聚焦的（spawn 即 show+focus）：初始 true 防 focus 事件到达
  // 前的半透明闪帧；常驻 quick 保持 false（隐藏待命，唤起时 focus 事件驱动）
  const [focused, setFocused] = useState(!!main || IS_MULTI);
  // 拖入文件高亮（2026-10-25 collector_3f7a574b）：编辑器内的 drop 由
  // imageEditorProps 接管；拖到面板其他位置（header/边距）也要能收——根容器
  // 兜底，defaultPrevented 跳过编辑器已处理的事件（见下方 onDrop）
  const [dropActive, setDropActive] = useState(false);
  // 选图/附件按钮的隐藏 input（2026-10-25 collector_3f7a574b）
  const pickImgRef = useRef<HTMLInputElement>(null);
  const pickAttRef = useRef<HTMLInputElement>(null);
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const editorRef = useRef<ReturnType<typeof useEditor>>(null);
  const submitRef = useRef<() => void>(() => {});
  // 图片点击放大 + 裁剪（2026-11-02 collector_6a9220ee「传图后，再次点击
  // 图片，可放大，也要能裁剪」）：quick 窗此前未接 lightbox；裁剪产物走
  // uploadAndReplace 按原始 src 原位替换（离线自动降 img-pending 入队）
  const { onContainerClick: imgViewerClick, viewer: imgViewer } = useImageViewer({
    onCrop: (blob, imgSrc) => {
      const ed = editorRef.current;
      if (ed && !ed.isDestroyed) void uploadAndReplace(ed, imgSrc, blob);
    },
  });
  // quick-show 到达而编辑器还没就绪（冷建窄窗，监听器先于 TipTap 挂好）——
  // 记账一笔，onCreate 时补跑自动粘贴（2026-10-29 collector_9c29c615）
  const pasteWhenReadyRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // 「交给路由 Agent」开关按钮（2026-12-15 collector_fb151fdf）：编辑器侧拦
  // 截裸 Tab 后程序化直达——见 editorProps.handleKeyDown 的 Tab 分支
  const routeBtnRef = useRef<HTMLButtonElement | null>(null);
  // 唤起会话内的用户活动标记（见下方 mark 效应；hide() 收起时复位——标记
  // 只属于**当前这一轮唤起**，跨轮泄漏会让下次唤起跳过焦点归还）
  const userActiveSinceShow = useRef(false);

  // 历史召回（↑ 翻之前从 quick 记录的消息，↓ 往回/退出）：绑定态交给 submit
  const hist = useQuickHistory(editorRef, getMd);
  const recallId = hist.binding.current?.itemId;
  const searchRow = hist.binding.current?.searchRow;
  const [searchOpen, setSearchOpen] = useState(false);
  const searchPanel = useExitKeep(searchOpen, 100);
  const pendingText = () => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed) return "";
    const md = getMd(ed);
    return md === hist.binding.current?.initialMd ? "" : md.trim();
  };
  const closeSearch = () => {
    flushSync(() => setSearchOpen(false));
    editorRef.current?.view.focus();
  };
  // 进入历史前的开关意图（新建草稿上拨过的）：↓ 退回新建语义时还原，翻页
  // A→B 不覆盖（prevRecallId 判边沿）
  const routeBeforeHist = useRef<{ now: boolean; touched: boolean } | null>(null);
  const prevRecallId = useRef<string | undefined>(undefined);
  useEffect(() => {
    const from = prevRecallId.current;
    prevRecallId.current = recallId;
    const meta = hist.binding.current?.meta;
    setDirect("");
    execution.reset(meta);
    // 「路由分拣」开关跟随召回的条目（2026-12-23 collector_c6d7c49c 用户需求
    // 「召回之前已经保存的历史继续编辑，路由分拣状态要保持住」）：此前召回态
    // 的显示值不追条目现状（恒停在唤起时的「关」），已提交路由的条目 ↑ 召回
    // 后开关看着是关的——用户以为提交丢了再按 Tab 补一下，实际是多余的一次
    // 拨动。拨过标记一并复位：每条记录独立表达，上一条的拨动不带到这一条。
    if (recallId) {
      if (from === undefined) routeBeforeHist.current = { now: routeNow, touched: routeTouched };
      setRouteNow(routeNowOf(meta));
      setRouteTouched(false);
      return;
    }
    // 翻到草稿 / ↓ 退出历史 = 新建语义：还原进入历史前的开关意图（没拨过 =
    // 默认关）。保存收尾（hist.reset）也走这里，随后关窗后的统一复位兜底。
    setRouteNow(routeBeforeHist.current?.now ?? false);
    setRouteTouched(routeBeforeHist.current?.touched ?? false);
    routeBeforeHist.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recallId]);

  // `/草稿` 暂存栈内容指示（2026-11-07 collector_27b0e4b1「草稿图标有没有
  // 内容也没个指示，希望能看到浅浅的指示」）：栈非空时按钮右上小点——
  // 唤起/暂存/消费三个时刻刷新（localStorage 同步读，零成本）
  const [stashCount, setStashCount] = useState(() => readQuickStash().length);

  // 新建草稿：防抖落 localStorage（跨 app 重启恢复），保存后清；多窗走按窗
  // 键（Esc 遗留的内容经召回历史恢复，见 lib/quick-history）。
  // ⚠️ 召回已存条目（↑）的内容绝不落主草稿（collector_30208884，与
  // quick-sheet 同源修复）：tiptap v3 setContent 默认 emitUpdate=true，↑ 载入
  // 那一刻就触发本防抖——不设门的话旧条目原文会在 app 重启后当草稿回填
  // （content 初始值 readQuickDraft）、且无绑定跟随，保存 = 重复建条。多窗
  // 按窗键照存（窗口草稿可召回，无主草稿污染）
  const draftSave = useRef(
    debounced(() => {
      const ed = editorRef.current;
      if (!ed) return;
      if (hist.binding.current?.itemId && !IS_MULTI) return;
      const md = getMd(ed);
      if (main) {
        if (md.trim() && md.trim() === main.editing.prefill?.trim()) return;
        if (md.trim()) saveMainDraft(md);
        else clearMainDraft();
      } else if (IS_MULTI) saveQuickDraftLabeled(WIN_LABEL, md);
      // 主槽纯图不落（collector_17d73b1f，同 quick-sheet）：自动粘贴没人认领
      // 的截图别变成常驻草稿；空文档照常落空串清槽。多窗按窗键是召回档不动。
      else if (!md.trim() || !isImageOnlyMd(md)) saveQuickDraft(md);
    })
  );

  // 销毁前保全文（2026-11-04 collector_a5af39e1「重装桌面端时 quick 窗还在
  // 记录，装好后唤起丢了一行」）：草稿是 800ms 防抖写（性能红线——不逐键
  // 写盘），防抖尾巴随 WebView 销毁丢失。在生命周期边界**同步 flush**（有
  // pending 才写，blur/hidden 高频事件零多余写盘）：
  // - pagehide/beforeunload：应用退出/重装（updater restart）、窗口销毁——
  //   WebView 关闭时的页面卸载钩子，重装场景（用户正在记录时 agent 换包）
  //   靠它兜住
  // - blur / visibilitychange(hidden)：quick 离焦即隐藏（默认行为）——收起
  //   就代表这一轮记完，立即落盘；10min 闲置销毁/期间被杀也已无损
  // 硬杀（SIGKILL）JS 层无解，不在承诺内。
  useEffect(() => {
    const flush = () => {
      draftSave.current.flush();
      // 收起/隐藏前物化 blob: 占位图（2026-11-14 collector_5d8e5f4d「召回
      // 记录看不到图片」链路之一）：草稿若停在 in-flight 窗口（上传未完成
      // 时 blur flush），草稿字符串里的 blob: 在唤起前就可能已 revoke——
      // 先按现状保底落一版（不死丢），物化成 marker 后防抖 onUpdate 会再
      // 写一版；pagehide 硬边界 async 尾段跑不完也就损失这一版升级
      const ed = editorRef.current;
      if (ed && !ed.isDestroyed)
        void materializeBlobImages(ed).then(() => draftSave.current.flush());
    };
    const onVis = () => {
      if (document.hidden) flush();
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    window.addEventListener("blur", flush);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      window.removeEventListener("blur", flush);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  useLayoutEffect(() => {
    if (main) return () => draftSave.current.flush();
  }, []);
  const clearDraft = () => {
    draftSave.current.cancel();
    if (main) clearMainDraft();
    else if (IS_MULTI) clearQuickDraftLabeled(WIN_LABEL);
    else clearQuickDraft();
  };
  // 光标位置记忆（2026-10-23 用户插话「唤起时光标位置没记忆，每次都放到
  // 编辑框最后边」）：失焦（隐藏必失焦）时记下 selection，唤起时恢复原位
  // 而非恒落末尾——中间改到一半的文字继续在那里改。保存清稿后 pos 越界由
  // PM clamp 兜底（空文档 clamp 到 0）
  const caretRef = useRef<number | null>(null);

  // auto=true 是 blur 自动隐藏（2026-11-12 collector_de6e3de4「quick 窗离焦后
  // 隐藏，多 quick 窗也是这样」）：多窗只藏不销毁（hide_quick_win）——留在
  // QuickWins 表里，切换入口仍可寻回（focus_quick_win 等价唤起）、草稿窗点
  // 图标即回；显式收起（Esc/保存/关闭按钮）多窗照旧销毁（close_quick_win）
  const hide = async (auto = false) => {
    if (main) {
      draftSave.current.flush();
      main.onClose();
      return;
    }
    setSearchOpen(false);
    // 收起即结束本轮唤起：用户活动标记复位（2026-12-14 collector_951cc50a
    // 根因——「Tab→开关→Enter 保存」会在开关按钮上留下 keydown，标记跨轮
    // 泄漏到下次唤起，quick-show 误判「用户已动过」跳过 focus 归还，DOM
    // 焦点滞留在关窗时停留的元素上，下次唤起直接落在开关而非输入框）
    userActiveSinceShow.current = false;
    // 收起前保全文（2026-11-04 collector_a5af39e1）：显式收起路径同步落盘
    // ——blur 事件在 Rust hide 之后才可能到，这里先写防抖尾巴
    draftSave.current.flush();
    // 统一走 Rust：常驻窗 hide_quick（dismiss_quick：隐藏 + 处理 app 退后台）；
    // 多窗显式收起 close_quick_win（销毁 + 焦点落回派生它的旧窗）、blur 自动
    // 隐藏 hide_quick_win（只 hide——blur 时焦点已在别处，绝不能把 opener 拉回
    // 前台抢用户焦点）
    try {
      if ("__TAURI_INTERNALS__" in globalThis) {
        const { invoke } = await import("@tauri-apps/api/core");
        if (IS_MULTI && auto) await invoke("hide_quick_win", { label: WIN_LABEL });
        else if (IS_MULTI && onlineJobsPending()) {
          // 多窗显式收起时还有在途联网序列（直派派发 / @ 派活 / metadata 补丁
          // 排水——lib/online-jobs 账本）：先藏（面立即消失，用户观感不变），序列
          // 落地再销毁。此前保存 300ms 后直接销毁，序列被拦腰斩断——占位已落、
          // 派发请求与终态 / 回滚全没，条目永远停在「派发中」（2026-12-23
          // collector_17b46b03 实锤）。quiet = 销毁时别把 opener 拉回前台（用户
          // 可能早已切去别处，晚到的焦点归还就是抢焦点）。
          await invoke("hide_quick_win", { label: WIN_LABEL });
          void whenOnlineJobsIdle(ONLINE_JOBS_MAX_WAIT_MS).then(() =>
            invoke("close_quick_win", { label: WIN_LABEL, quiet: true }).catch(() => {})
          );
        } else if (IS_MULTI) await invoke("close_quick_win", { label: WIN_LABEL });
        else await invoke("hide_quick");
      }
    } catch (err: unknown) {
      if ("__TAURI_INTERNALS__" in globalThis) toast.error(t("ed.quick.hideFailed", { msg: err instanceof Error ? err.message : String(err) }));
    }
  };

  // blur 时刻的分诊（2026-11-28 collector_424c7b6e「quick 窗按 ⌘Space 不隐藏」）：
  // 用户按系统级全局快捷键（⌘Space 唤起 uTools/Spotlight 这类）离开焦点的
  // 瞬间修饰键通常还按着——命中云端配置的保持修饰键（quickKeepMods，默认 ⌘、
  // 可多选 = 「快捷键可多个、亦可自定义」）→ 不隐藏，交给 Rust 观察者保持
  // （剪贴板选完焦点回来直接粘贴；前台落到普通应用 Rust 会自动收起）。
  // ⌘Space 组合被系统热键机制吞掉，webview 收不到那个 keydown——修饰键状态
  // 只能问 Rust（CGEventSource 键态查询）。探针失败 / 未命中 → 原失焦隐藏。
  const hideOrKeep = async () => {
    const want = keepModsRef.current;
    if (want.length && "__TAURI_INTERNALS__" in globalThis) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const held = (await invoke<string[]>("quick_mods_held")) ?? [];
        if (held.some((m) => want.includes(m))) {
          // 保持态窗口存活：先落一笔在写的草稿（Rust 观察者后续自动收起时
          // 不再经过 hide 的 flush 路径）
          draftSave.current.flush();
          await invoke("quick_blur_keep", { label: WIN_LABEL });
          return;
        }
      } catch {
        /* 探针失败：回落默认隐藏 */
      }
    }
    void hide(true);
  };

  const editor = useEditor(
    {
      extensions: [
        // heading 限 1-3 级（# ## ###），h1 按二级标题量级（20px）、h2/h3 压成 14px；
        // hardBreak 保持启用（2026-10-20 召回丢换行根因修复）：输入侧不受影响
        // ——⇧⏎ 等 Enter 变体全被 handleKeyDown 的 newlineLikeEnter（editorProps
        // 层，优先于插件快捷键）截住拆段落，hardBreak 默认快捷键永远轮不到；
        // 它的输入来源只有 markdown 解析（召回/粘贴）——行尾 `\`+换行的 hard
        // break（bash 续行符最常见）需要这个节点承载，否则 `<br>` 被静默丢弃、
        // 整段多行内容糊成一行
        StarterKit.configure({
          heading: { levels: [1, 2, 3] },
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
        ImageExt,
        Placeholder.configure({
          placeholder: () => tRef.current("run.placeholder"),
        }),
        QuickTag,
        // onCancelled：点击取消 @ 高亮后通知组件重算 sendIntent（meta 事务
        // 不触发 onUpdate——2026-11-02 collector_77003df4）
        QuickMention.configure({
          onCancelled: () => refreshSendIntentRef.current(),
        }),
        // `/分类` 高亮（词表模糊匹配才上色，2026-10-20 放宽）；历史召回态同样
        // 生效（2026-10-22 用户实锤「历史条目内斜杠归类不会高亮」）——召回
        // 保存已支持 token 归类（生效才附带 category），高亮开着不再误导；
        // 只剩 quick-sheet 的编辑已有条目态靠 active 关（见 quick-sheet 配置）
        QuickCat.configure({
          cats: () => catsRef.current,
          // `/草稿` 指令识别（2026-11-07 collector_90f6438c）：仅桌面 quick 窗
          // 开——暂存动作只在这里，别处开了就是误导高亮
          stash: () => true,
        }),
        // `/分类` 输入联想（2026-10-29 collector_2b76fa41）：plugin 维护输入中
        // 前缀态，CatSuggestBar 消费（唤起/补全见 lib/cat-suggest）
        QuickCatSuggest,
        // `》频道名` 推送高亮 + 联想（2026-11-20 collector_96d69c12 续做「quick
        // 窗输入 》 没有提示也不高亮」）：名单 = localStorage 跨窗镜像（主窗
        // useProjects 写——本窗独立 JS 上下文 roster 恒空，见 projects.ts 镜像段）；
        // 命中上 teal 高亮（点击取消）、`》`+前缀唤起 PushSuggestBar
        QuickPush.configure({
          names: projectNames,
        }),
        // 同名单注入（Tab 补全判定用——collector_24b910a6：前缀唯一命中时
        // Tab 直接收口，与 QuickPush 同 getter 保持同源）
        QuickPushSuggest.configure({
          names: projectNames,
        }),
        // 日期/时间高亮（2026-10-21 需求「识别到日期或时间自动高亮 + 提示 +
        // 可点击取消」）：开头命中 parseWhen 的表达上蓝色装饰；历史召回已存
        // 条目态关闭——保存走 prev 口径（同文保留/取消记忆），点击取消的
        // 过滤只在新建路径接（dueAfterCancel），高亮开着会让用户误判取消
        // 会生效。（QuickCat 的召回态门 2026-10-22 已撤，与此不同）
        QuickWhen.configure({ active: () => !hist.binding.current?.itemId }),
        // `~HH:MM` 定时任务高亮（2026-11-21）：绿色装饰 + 点击取消；召回
        // 已存条目态关闭（调度配置归创建时表达，同 /定时 /loop 口径）
        QuickDelay.configure({ active: () => !hist.binding.current?.itemId }),
        // 单标题守卫同 QuickWhen 判据（2026-10-28 collector_ca3f90be）：召回
        // 已存条目态关闭——存量 body 可多 heading，装载即触发守卫 = 误弹
        // toast + 洗掉小节标题；quick 单标题语法只管快录输入
        SingleHeading.configure({
          active: () => !hist.binding.current?.itemId,
          // 方法形态（原裸 toast()）：quick 窗 toast 走全局转发（quick-toast-
          // relay 只拦方法形态，裸调用经 ESM 绑定拦不住）
          onBlocked: () => toast.info(tRef.current("ed.quick.oneHeading")),
        }),
        Markdown.configure({
          html: false,
          linkify: false, // 裸域名/CJK 误吞链（collector_ee02be1f）——显式 [t](u)/<url> 照常
          breaks: false,
          transformPastedText: true,
          transformCopiedText: true,
        }),
      ],
      content: initial,
      editorProps: {
        attributes: {
          // 禁用输入法建议/自动改写（2026-10-09 用户需求「quick 输入框禁用建议」）
          ...NO_IME_SUGGEST_PM,
          class:
            EDITOR_IMG_CLASS +
            " min-h-20 max-h-64 overflow-y-auto outline-none text-[15px] leading-6 [&_p]:my-0 [&_p]:min-h-5 [&>p:first-child]:font-medium [&_h1]:my-0 [&_h1]:text-xl [&_h1]:font-semibold [&_h1]:tracking-tight [&_h2]:my-0 [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:my-0 [&_h3]:text-sm [&_h3]:font-semibold [&_a]:text-primary [&_a]:underline [&_blockquote]:border-border [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_ol]:list-decimal [&_ol]:pl-7 [&_ul]:list-disc [&_ul]:pl-5 [&_pre]:max-h-60 [&_pre]:overflow-x-auto [&_pre]:overflow-y-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-2 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_strong]:font-semibold",
        },
        ...imageEditorProps(() => editorRef.current),
        scrollMargin: 8,
        // WKWebView 有时到首字上屏才绘制图下空段的原生光标。只标记当前插入点，
        // 输入、移走选区或全选时随事务移除，不往正文插零宽字符。
        decorations: ({ doc, selection }) => {
          const { $from, empty } = selection;
          if (!empty || $from.parent.type.name !== "paragraph" || $from.parent.content.size) return null;
          const start = $from.before();
          if (doc.resolve(start).nodeBefore?.type.name !== "image") return null;
          return DecorationSet.create(doc, [
            Decoration.node(start, $from.after(), { class: "quick-image-caret" }),
          ]);
        },
        // 复制出口（2026-11-20 collector_92a15239「直接选中 copy 不要 md 链接
        // 格式——命令就应该是纯命令」）：codeBlock 纯代码优先，其余 md 序列化
        // 后链接拍平（stripLinkMd）——`[text](href)` 复制成显示文本，其他 md
        // 语法保源码；null = 回退默认链
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        clipboardTextSerializer: quickClipboardTextSerializer(() => editorRef.current) as any,
        // 粘贴入口链接拍平（同 collector_92a15239）：网页复制命令的 text/html
        // 里 <a> 拍平成显示文本——link mark 不进编辑器，存的就是纯命令文本
        //（浏览器 text/plain 的前缀+文件名拼接恰好是完整命令）
        transformPastedHTML: flattenAnchorHtml,
        handleKeyDown: (view, event) => {
          if (!event.isComposing && (completions.current?.handle(event) || commands.current?.handle(event))) return true;
          if (event.key === "Escape") {
            if (event.isComposing || event.keyCode === 229) return false;
            hide();
            return true;
          }
          // 历史召回（2026-10-09 需求）：空文档 ↑ 召回最近的 quick 记录，↑/↓ 翻阅；
          // 越过最新一条退出恢复原文。⚠️ isComposing 门：中文输入组合期方向
          // 键是选候选词，绝不能被这里吞掉（mark 方案同款教训，见 QuickTag 注释）
          // （⌘N 多窗快录曾在这里，2026-10-23 提为窗级 keydown——见下方 useEffect）
          if (!event.isComposing) {
            // （⌘D 置顶曾在这里，2026-11-28 collector_242c769f 扩到多窗时提为
            // 窗级 keydown——⌘N 同款教训：编辑器未聚焦时 keydown 不进编辑器链）
            if (hist.onKey(event)) return true;
          }
          if (event.key === "Enter") {
            // @建议回车补全（2026-10-28 collector_b2b7cdfc「回车补全」）：建议
            // 激活且有候选时优先补全（保存键也得让位——补全尾空格收口建议，
            // 下一个 Enter 才是保存）；IME 组合期是选词放行
            if (!event.isComposing && mentionEnterPick(editorRef.current)) return true;
            if (event.isComposing || event.keyCode === 229) return false;
            const k = serializeKey(event);
            if (k === keysRef.current.save || (hist.binding.current?.searchRow && k === "Enter")) {
              if (event.repeat) return true;
              submitRef.current();
              return true;
            }
            // 保存键之外的 Enter 一律换行（⌘⏎ 保存时 ⇧⏎/⌥⏎ 也换行；⏎ 保存时
            // ⇧⏎ 换行），统一走 newlineLikeEnter（原生 Enter 同链：列表内出新
            // 列表项、代码块内软换行）——纯 Enter 也不再交默认 keymap，两条路
            // 径一种行为（splitBlock 只劈 paragraph 层，有序列表项内会得到
            // 「项内缩进段」而非下一个编号项，2026-09-30 用户实锤）
            return newlineLikeEnter(editorRef.current);
          }
          // Tab 键位流（2026-12-15 collector_fb151fdf「quick 窗有图片的话，
          // tab 会先定位到图片，而不是 》 补全或『交给路由 Agent』开关；两者
          // 前者优先」）：裸 Tab 不再交给浏览器默认焦点走查——编辑器内容里的
          // 图片删除叉此前 opacity:0 隐藏却可聚焦，半路截胡（已 tabIndex=-1
          // 根修；这里再把优先级钉死，未来编辑器内再多焦点元素也不受影响）。
          // 顺序：① `》` 补全——前缀唯一命中时 QuickPushSuggest 插件会收口，
          // 直接 props 先于插件跑，返回 false 让位给它；② 其余一律直达路由
          // 开关（tabToggle：聚焦即翻转，relatedTarget=编辑器 DOM 判真）。
          if (
            event.key === "Tab" &&
            !event.shiftKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey
          ) {
            if (
              uniquePushPick(
                activePushSuggestOf(view.state),
                projectNames()
              )
            )
              return false;
            event.preventDefault();
            routeBtnRef.current?.focus();
            return true;
          }
          return false;
        },
      },
      onCreate: ({ editor: e }) => {
        editorRef.current = e;
        // 草稿即初始 content：重开时光标落文本末尾接着写，而非开头
        e.commands.focus("end");
        // 草稿里就带有效 @ 的恢复场景（onUpdate 只在打字时触发）
        setSendIntent(hasMentionIntent(getMd(e), cancelledMentionTokens(e)));
        setDocEmpty(e.isEmpty);
        // 冷建即贴（2026-10-29 collector_9c29c615「quick 窗打开要立即粘贴
        // 窗口内截图，不要延迟」）：冷建时 Rust 的 show+emit 早于前端监听器
        // 就绪，首发 quick-show 丢失，自动粘贴全靠 lib.rs 的 1.2s 补发事件
        // ——那 1.2s 就是感知到的延迟。编辑器就绪即补跑：已可见（quick-show
        // 记账或 show 已抢跑）立刻贴；还不可见（首帧 show 未到）挂一次性
        // visibilitychange 到可见再贴。warm 唤起仍走 quick-show 事件路不变；
        // 多路触发由 autoPasteClipboard 的 inflight 互斥 + 图/链接去重键兜底
        if (main) {
          void autoPasteClipboard(e);
          return;
        }
        if (!IS_MULTI && (pasteWhenReadyRef.current || document.visibilityState === "visible")) {
          pasteWhenReadyRef.current = false;
          void autoPasteClipboard(e);
        } else if (!IS_MULTI) {
          const onVis = () => {
            if (document.visibilityState !== "visible") return;
            document.removeEventListener("visibilitychange", onVis);
            if (!e.isDestroyed) void autoPasteClipboard(e);
          };
          document.addEventListener("visibilitychange", onVis);
        }
        // 打开方式传入文件（冷建兜底，2026-11-02 collector_4ebe140a）：Rust
        // 的 emit 早于监听器就绪会丢——编辑器就绪即拉一次（warm 场景 take
        // 空数组秒回无感；不可见挂 visibilitychange 到可见再查，与自动粘贴
        // 冷建即贴同款）
        if (!IS_MULTI) {
          if (document.visibilityState === "visible") void checkOpenedFiles();
          else {
            const onVis2 = () => {
              if (document.visibilityState !== "visible") return;
              document.removeEventListener("visibilitychange", onVis2);
              void checkOpenedFiles();
            };
            document.addEventListener("visibilitychange", onVis2);
          }
        }
      },
      onUpdate: ({ editor: e }) => {
        draftSave.current();
        // 有效 @ 在正文 → 保存键提示变「发送」（2026-10-28 @ 即发送）；取消过
        // 的 @（点击高亮取消，collector_77003df4）不算发送意图
        setSendIntent(hasMentionIntent(getMd(e), cancelledMentionTokens(e)));
        setDocEmpty(e.isEmpty);
      },
      // 光标位置记忆（2026-10-23 二修：首版挂 onBlur——Esc 隐藏窗口走 Rust
      // orderOut，WKWebView 不派发 DOM blur，位置根本没记上。改 onSelection
      // Update：每次选区变化即记，隐藏前最后位置天然在档）
      onSelectionUpdate: ({ editor: e }) => {
        // 只记光标位（2026-10-24）：range 选区（含原生激活的唤起全选态）不
        // 覆盖记忆——否则全选会把记忆洗成 0，下次唤起光标跳开头
        if (e.state.selection.empty) caretRef.current = e.state.selection.from;
      },
    },
    []
  );

  const pickFile = (image: boolean) => {
    // 文件面板会让未置顶的窗口失焦，等选择结束再恢复自动隐藏。
    suppressBlurUntil.current = Date.now() + 5 * 60_000;
    (image ? pickImgRef : pickAttRef).current?.click();
  };

  const submit = async () => {
    if (saving.current || listeningRef.current) return;
    saving.current = true;
    try { await saveRecord(); } finally { saving.current = false; }
  };
  const saveRecord = async () => {
    if (!editor) return;
    // 目标条目 id 先算（保存路径物化要带它——outbox 回填按 id 直查；newItemId
    // 每次调用生成新 id，必须只调一次贯穿本函数）
    const targetId = hist.binding.current?.itemId ?? newItemId();
    // 保存前物化 blob: 占位图（2026-11-14 collector_5d8e5f4d 根因修复：桌面
    // quick 窗此前保存零物化——in-flight 上传窗口里保存 = 死 blob: URL 落库
    // + 上传好的远程 URL 无人认领，设备日志实锤）。materialize 优先从
    // in-flight 表拿内存 blob（WKWebView 的 fetch(blob:) 不可靠），文档里的
    // blob: 换成 marker，上传完成时 URL 自动挂给队列项回填
    if (editorRef.current) await materializeBlobImages(editorRef.current, { itemId: targetId });
    const md = getMd(editor);
    // @ 即发送（2026-10-28 collector_ff833ffe「我 @ 就是要发的意思」）：有效
    // @ 在保存时消费——token 剥除、shareToUid 落库、agent 派活；@自己已被
    // 名单分类排除（MentionHintBar 点名提示）。剥离后文本进 parseInput 链
    const mention = resolveMentions(md, cancelledMentionTokens(editor));
    const mdOut = mention.stripped;
    // 成功 @ = 发送物，跳过时间识别（2026-10-29 collector_6556ca0d「如果成功
    // @ 了用户，那就不要识别时间了」）——dueAt 不写（新建连带不自动归「提醒」，
    // 编辑不动原 dueAt），与 QuickWhen 装饰短路同口径
    const sent = mentionSent(mention);
    // `/草稿` 暂存指令（2026-11-07 collector_90f6438c）：命令 token 抢在
    // parseInput 条目链之前——保存动作整体变为「暂存」：剥 token 的剩余内
    // 容进草稿栈（lib/quick-stash），清稿关窗；不建条目、不走归类/提醒/发
    // 送链（与 @ 同现时暂存优先——暂存就是「先不处理」的表达）。点过高亮
    // 取消（quickCat.cancelled 含 草稿）= 本次不当指令——退普通文本链
    const stashCancelled =
      (editor.storage as { quickCat?: { cancelled?: Set<string> } }).quickCat?.cancelled?.has(
        STASH_WORD
      ) === true;
    const stashRest = stashCancelled ? null : stripStashToken(mdOut);
    if (direct && stashRest != null) { toast.error(t("run.conflict")); return; }
    if (stashRest != null) {
      if (!stashRest.trim()) {
        // 只敲了指令没有内容：不吞不关，提示一下（显式指令的失败必须可见）
        toast.info(t("ed.quick.stashEmpty"));
        return;
      }
      if (!pushQuickStash(stashRest)) {
        toast.error(t("ed.quick.stashFailed"));
        return;
      }
      playSavedChime();
      setStashCount(readQuickStash().length); // 栈深变化即时反映（collector_27b0e4b1）
      setStashed(true);
      setSendIntent(false);
      setDocEmpty(true); // clearContent 不触发 onUpdate（同保存清稿）
      clearDraft();
      if (main) {
        toast.success(t("ed.quick.stashed"));
        return main.onClose();
      }
      hist.reset();
      editor.commands.clearContent(true);
      setTimeout(() => {
        setStashed(false);
        hide();
      }, 300);
      return;
    }
    const b = hist.binding.current;
    // @ 消费的有效值（`/loop` 新建命中时在下方 else 分支判空——互斥让位）
    let men = mention;
    // `/分类` 快录语法（2026-10-19 用户需求「quick 窗内输入什么快速分类」）：
    // 新建与历史召回都生效（2026-10-22 召回态放开——手敲 token 归类/新建
    // 分类，与装饰层同步）；点击取消的名字不归不建不剥（同装饰层）。
    // `/待办` token（2026-10-28）：todo=true 并进 metadata（与右键「转为待办」
    // 同标记），新建/召回编辑同生效
    const { title, body: parsedBody, tags, category: inlineCat, newCats, askSearch: askTok, exploreNow: exploreTok, todo: todoTok, today: todayTok, loop, projectPush, defer } = parseInput(
      mdOut,
      catsRef.current,
      // skip = 分类取消集 ∪ 推送取消集（QuickCat/QuickPush 各自的点击取消，
      // 名字空间独立无冲突——两个 storage 并集传下去）
      new Set([
        ...(editor.storage as { quickCat?: { cancelled?: Set<string> } }).quickCat?.cancelled ?? [],
        ...(editor.storage as { quickPush?: { cancelled?: Set<string> } }).quickPush?.cancelled ?? [],
      ]),
      // `》公共收集箱名` 推送 token（2026-11-14 collector_12346555）：本窗独立
      // JS 上下文 roster 恒空——2026-11-20 collector_96d69c12 续做起 **localStorage
      // 跨窗镜像**（主窗 useProjects 写 pushable 名单，见 projects.ts 镜像段）：
      // 小窗解析/高亮/联想/保存全链吃镜像名单，不再降级为右键菜单
      projectNames()
    );
    // 标题与正文之间的 Markdown 段落分隔符不属于原正文。
    const bodyIn = b?.searchRow?.title && title && !b.searchRow.body.startsWith("\n")
      ? parsedBody.replace(/^\n/, "") : parsedBody;
    // 搜索也能召回非 quick 来源，保留独立添加的标签，正文标签仍按本次编辑提取。
    if (b?.searchRow?.tags?.length) {
      const inline = tagsInBody(b.searchRow.body);
      for (const tag of b.searchRow.tags) {
        if (!inline.has(tag) && !tags.includes(tag)) tags.push(tag);
      }
    }
    // 推送目标行（loop 互斥——命令语境的 `》`已归 loop 的 cwd 域；名字在
    // parseInput 精确命中过镜像名单，这里找回行拿 id——镜像行 {id,name} 与
    // projRow 消费面（.id/.name）结构兼容）
    const projRow: Pick<Project, "id" | "name"> | null =
      !loop && projectPush
        ? projects().find((x) => x.name === projectPush) ?? null
        : !loop && !b?.itemId ? main?.editing.proj ?? null : null;
    // `/待办` 形式转换（2026-11-20 collector_6b3b3302「纯无序列表的条目归属或
    // 转成待办后，要变成待办列表的形式」）：todoTok 打标记的同时纯列表正文 →
    // `- [ ] ` 待办列表语法（toTaskListBody 幂等）——只打标记不转形式时卡片无
    // checkbox、待办浮窗（taskListExcerpt 口径）不认，是悬浮错位事故根因（本窗
    // 正是事故条目 source quick-pc 的诞生地）；与 setTodo/Editor/quick-sheet
    // 同因同修。`/今日`（2026-11-21 collector_019f9b06）走 toTodayTaskBody——
    // 同日 collector_59013acb 定案收敛为与 toTaskListBody 同语义：只有列表行
    // 转 checkbox，纯文本不包。@发送/派活（sent）与推桶（projRow）让位——
    // 交代出去的条目发送即脱待办标记，转了也白转还改了对方看到的内容
    const body =
      todoTok && !sent && !projRow
        ? todayTok
          ? toTodayTaskBody(bodyIn)
          : toTaskListBody(bodyIn)
        : bodyIn;
    if (!title && !bodyIn.trim()) return hide();
    // 离线优先（SDK 内建）：transact 入队即已保存，乐观补丁立即可见；
    // 断网/换票失败不再拦路，quick 照常关窗，重连后自动补推。
    // metadata.dueAt：开头识别出的日期时间（「10 月 7 号 9 点」→ 绝对 ms），
    // 原文不动——见 lib/when-parse
    if (direct) {
      const destination = inlineCat ?? (b?.itemId ? null : category);
      if (sent || projRow || projectPush || loop || todoTok || defer ||
          destination === ASK_CATEGORY || destination === EXPLORE_CAT || destination === SCHEDULE_CAT ||
          parseDelayToken(mdOut, undefined, cancelledDelayOf(editorRef.current))) {
        toast.error(t("run.conflict"));
        return;
      }
    }
    playSavedChime(); // 新建保存提示音（先响后写，2026-10-07 用户需求）
    // `+新分类` 声明：词表追加（函数式合并最新值——闭包旧值整组写回会洗掉
    // 他端刚建的分类；幂等并集，与归类浮窗「回车即建即归」同纪律）
    if (newCats.length) setCategories((prev) => [...new Set([...prev, ...newCats])]);
    // @发送的翻译载荷（2026-10-29 collector_6e3adcc6「从桌面 quick 窗发的没
    // 译文」）：quick-sheet/Editor/QuickEntry 三处保存路径 2026-10-28 已补
    // translateForShare，桌面 quick 窗漏了——只落 shareToUid+sharedAt 从不
    // 触发翻译。两分支各自记 id+发送后 metadata 近似，末尾统一触发
    let sentTr: { id: string; metadata: Record<string, unknown> } | null = null;
    const recalled = b?.itemId ? b.searchRow ?? mergedSnapshot().find(i => i.id === b.itemId) : undefined;
    if (direct) {
      const cat = resolveNewCat(inlineCat, b?.itemId ? null : category, null);
      if (!await saveDirectProject({
        id: targetId, title, body, tags, source, editing: !!b?.itemId,
        project: direct, execution: execution.value, category: cat.category,
        // 召回行直给：不再联网重读（同 quick-sheet / Editor，2026-12-22
        // collector_482c726b）
        row: recalled ?? null,
        meta: { ...cat.meta, ...voiceEditedMeta(b?.meta, !!b?.itemId && body !== recalled?.body) },
      })) return;
      if (!b?.itemId) main?.onCreated?.(targetId, cat.category, false);
      if (b?.draftLabel) clearQuickDraftLabeled(b.draftLabel);
    } else if (b?.itemId) {
      // 历史召回的已存记录：继续编辑 = 更新原条目（只送内容字段——resolved
      // 等状态字段有专用路径，勿带旧副本洗掉他端变更）；dueAt 判定
      // 带原 metadata（同文保留 / 取消记忆不复活，见 resolveDueMeta）；
      // 成功 @ 时不识别（发送物不动原 dueAt，见上方 sent）
      const due = sent ? undefined : resolveDueMeta(mdOut, b.meta);
      // 召回行的现状（终态 shareToUid/提醒分类归属用——b 绑定只存 meta）：从
      // 本地快照查行；已发送条目召回再编辑（无新 @）也保持脱个人标志状态
      //（2026-10-30 collector_9b609c7e，正文时间表达复活的 dueAt 在写点兜掉）
      const row = recalled;
      // `》桶` 召回编辑 = 推送表达（@ 即发送同款：更新原行落点；2026-11-14
      // collector_12346555）——推送优先于 @（桶是显式敲的落点，同 loop 互斥
      // 纪律「一次只触发一种」）
      const sentUid = projRow ? TEAM : (mention.shareToUid ?? row?.shareToUid ?? null);
      // `/分类` token（2026-10-22 召回态放开）：生效才附带 category——手敲
      // 归类是本次显式表达，无 token 不带该字段（原分类保留）；不接 dueAt
      // 自动归「提醒」（召回编辑非新建，勿凭残留时间洗掉原分类）
      const cat = resolveNewCat(inlineCat, null, null);
      // 分类使用记账（2026-10-29 collector_c3f18102 联想「常用排前」数据源）：
      // 落点即使用——待办 token 记 TODO_CAT；localStorage 跨窗共享（同 origin）
      if (cat.category) noteCatUsed(cat.category);
      if (todoTok) noteCatUsed(TODO_CAT);
      const metaPatch = {
        ...execution.meta,
        ...(due ?? {}),
        ...(cat.category ? cat.meta : {}),
        ...(todoTok ? { todo: true } : {}),
        // `/今日`（2026-11-21 collector_019f9b06）：召回编辑同生效——token
        // 即「滚进今天」的显式表达（setTodayExec 同语义），todayAt = 保存时刻
        ...(todayTok ? { todayAt: Date.now() } : {}),
        // `/稍后`（2026-11-17 collector_2540a4e9）：召回编辑同生效——token
        // 是本次显式表达，无 token 不带该键（原 deferRoute 保留/解除态不洗）。
        // 键不在这里落：在下方 update 处经 withDeferKeys 合并后写（`/稍后`
        // 一律永久稍后，要清掉行上原有的 deferUntil，删键得有整列）
        // 召回编辑时手敲 `/疑问` 也算分类时刻指定（2026-10-27 collector_05fa4c36）；
        // `/疑问 联网` 参数词（collector_73102211）恒意图联网，与提示行开关取或
        ...(cat.category === ASK_CATEGORY ? askOptsMeta(askSearch || askTok) : {}),
        // 立即探索（2026-11-02 collector_269f99a5）：召回编辑手敲 `/探索 现在`
        // /开关开 → 保存即触发（写 requested，路由 SSE 秒级派发）
        ...(cat.category === EXPLORE_CAT && (exploreNow || exploreTok) ? exploreNowMeta() : {}),
        // 语音条目手动编辑打标（2026-10-31 collector_89ac2640 铅笔显式标记制）：
        // 整理过的条目正文实际变化才带 voiceEdited（quick-sheet/Editor 同款）
        ...voiceEditedMeta(b.meta, (row?.body ?? "") !== body),
        // 发送时刻留档（2026-10-28 collector_1b50cca5）：「已发送」视图时间轴
        ...(mention.shareToUid && { sharedAt: Date.now() }),
        // `》桶` 推送键（2026-11-14）：桶条目不走发送时刻轴（isSentItem 排除
        // 项目条目），project/projectName 两键进 metaPatch 随行更新
        ...(projRow && { project: projRow.id, projectName: projRow.name }),
      };
      // metadata 变化走补丁，不整列写回（2026-12-23 collector_17b46b03 /
      // collector_c6d7c49c，lib/meta-patch）：服务端 metadata 是整列 JSON，旧写法
      // 拿召回快照 b.meta 当基线整列落——快照可能已过期几分钟到几天，保存一次
      // 就把路由器 / Agent 期间写入的 claimedBy / heldBy / claimSid / router
      // 整体洗掉（实锤：条目派发并被领取后 ↑ 召回追加需求保存，卡片落进
      // 「进行中 / 通用」挂「路由中」，路由器二次派发）。现在内容字段照旧即时
      // 落队列，补丁进待发箱、由任一活着的窗口按服务端最新行现算合并后写入。
      // 各键语义与旧合并顺序一致：`/稍后` → 路由开关（拨过才碰：开 = 置位 /
      // 关 = 摘键；发送 / 推桶不带路由键）→ 交代出去脱个人标志。
      const metaDelta = editMetaDelta(metaPatch, { defer, routeTouched, routeNow, sent: !!sentUid });
      db.transact(
        db.tx.items[b.itemId].update({
          title,
          body,
          tags,
          // @ 即发送：召回编辑时 @ = 对已有条目的发送表达（覆盖收件人）
          ...(mention.shareToUid && { shareToUid: mention.shareToUid }),
          ...(projRow && { shareToUid: TEAM }),
          ...(cat.category && { category: cat.category }),
          // 编辑写入新 dueAt 且条目确在收集箱 → 自动归「提醒」（remindCatOnEdit，
          // **2026-11-14 起受 remindAutoCat 开关控制、默认关**；行查不到
          //（undefined）不盲归——快照 miss 时不知道既有分类）
          ...(remindCatOnEdit(
            row,
            cat.category,
            due,
            !!(mention.shareToUid || mention.agent)
          ) && { category: REMIND_CAT }),
          // 发送即脱离「提醒」分类（2026-10-30 collector_9b609c7e「发给对方的
          // 条目就不要进提醒」）：手敲 `/提醒` 记下后召回编辑 @ 发送/派活 →
          // 移回未分类；置于 cat.category 之后 = 手敲 `/提醒`
          // token 与 @ 同现时发送优先（同 `/待办` 先例；@agent 派活的分类清理
          // 也在保存路径——dispatchAgent 的 item 窄形态无 category）
          ...((mention.shareToUid || mention.agent) &&
            (row?.category === REMIND_CAT || cat.category === REMIND_CAT) && { category: null }),
        })
      );
      queueMetaPatch(b.itemId, metaDelta);
      // 写穿透快照（2026-10-17）：召回再存后队列被 drain 的话，历史列表拿
      // 不到最新版——快照行合并新内容（metadata 按同一份补丁套到快照行上，
      // 与服务端「最新行 + 补丁」同义；mergedSnapshot 含 IDB 主存兜底，
      // 2026-10-26）
      if (mention.shareToUid)
        sentTr = { id: b.itemId, metadata: dropPersonalOnShare({ ...(b.meta ?? {}), ...metaPatch }, sentUid) };
      const prev = row;
      if (prev && !main)
        upsertIntoSnapshot({
          ...prev,
          title,
          body,
          tags,
          metadata: applyMetaPatch(prev.metadata, metaDelta),
          ...(cat.category && { category: cat.category }),
          // 同 remindCatOnEdit 的提醒归类（payload 同款，快照与队列一致）
          ...((remindCatOnEdit(
            prev,
            cat.category,
            due,
            !!(mention.shareToUid || mention.agent)
          )) && { category: REMIND_CAT }),
          ...(((mention.shareToUid || mention.agent)) &&
            (row?.category === REMIND_CAT || cat.category === REMIND_CAT) && { category: null }),
        });
      // @agent / @<项目名> 派活（2026-11-09 collector_5abb24f6 用户实锤「从
      // 历史中召回、指定了项目，条目却躺在收集箱里」）：召回编辑同样是派活
      // 表达——此前只有新建分支消费 mention，召回保存时 @p token 被剥掉却从
      // 不派发（内容静默丢一半）。与 Editor / quick-sheet 编辑态的派活同口径
      // （fire-and-forget，不阻塞关窗）。
      // 已被领取 / 已在派发中的条目不再派活（2026-12-23）：派活写的是整列
      // metadata、基线是手里的行，对在办条目再派一次等于把在办会话的领取键
      // 洗掉再起一个会话——内容已照常更新落库，只提示重新选择。
      if (mention.agent || mention.agentIntent) {
        if (row && !canDirect(row)) toast.error(t("run.itemsChanged"));
        else void dispatchAgent(
          {
            id: b.itemId,
            title,
            body,
            source: row?.source ?? source,
            metadata: applyMetaPatch(prev?.metadata ?? b.meta ?? {}, metaDelta),
          },
          mention.agent,
          cancelledWhenOf(editorRef.current)
        );
      }
    } else {
      if (b?.draftLabel) clearQuickDraftLabeled(b.draftLabel);
      // `/loop` 互斥（2026-11-14 collector_8ed05682「一次只能触发一种」）：新建
      // 命中即 @ 发送/派活全部让位——men 判空（@token 已剥的正文不复活），
      // 新建分支与末尾发送 toast 统一走 men；召回/编辑分支不参与（loop 登记
      // 只在新建，men 保持原 mention）
      if (loop || projRow)
        men = { stripped: "", shareToUid: null, agent: null, agentIntent: false, selfTok: null, consumed: [] };
      // 点击取消的日期/时间（QuickWhen 取消集合，与装饰/提示行同源）：保存
      // 不带 dueAt——连带（开关开时也）不自动归「提醒」（resolveNewCat 拿不到
      // dueAt）；成功 @ 时不识别（发送物不是自己的提醒）；/loop 命中不设提醒
      const due = sent || loop || projRow ? undefined : dueAfterCancel(editor, resolveDueMeta(mdOut));
      // 落点（resolveNewCat）：手敲 `/分类` token > 收集箱（quick 无 chip）
      // >（remindAutoCat 开关开时）带日期自动归「提醒」——2026-11-14 起开关
      // 默认关；手动 token 记 catOrigin manual；/loop 命中 = 显式定时表达
      //（命令 token 已剥，inlineCat 不可靠——直接归 SCHEDULE_CAT）
      const cat = resolveNewCat(loop ? SCHEDULE_CAT : inlineCat, category, loop ? null : due?.dueAt);
      // 分类使用记账（同上：联想「常用排前」数据源，新建分支同接）
      if (cat.category) noteCatUsed(cat.category);
      if (todoTok) noteCatUsed(TODO_CAT);
      // 归入疑问 = 自动问询的联网选择留档（2026-10-27 collector_05fa4c36：
      // 默认不联网，`/疑问` 提示行里可开；`/疑问 联网` 参数词 collector_73102211
      // 恒意图联网，与开关取或）
      // `/定时` 显式触发（2026-11-02 用户需求）：归类 SCHEDULE_CAT 后 schedule
      // 化——有时间/循环表达即登记调度（source 换调度器认领口径）；无时间只
      // 归类（toast 提示补时间，条目在定时视图可见等待编辑补充）。
      // `/loop <interval>` 命令（2026-11-14）：直接产 interval 循环配置（互斥
      // ——不走自然语言识别），dueAt/cwd/项目落点全由命令决定。
      // `~HH:MM`（2026-11-21）：从**原始输入**解析（body 剥 token 后扫不到），
      // 点掉高亮的 token 不登记（cancelledDelayOf 与装饰/提示同源取消尺）。
      const delayTok = parseDelayToken(mdOut, undefined, cancelledDelayOf(editorRef.current));
      const sched = loop
        ? loopScheduleFields(loop)
        : (!men.shareToUid || isAgentShare(men.shareToUid)) && (delayTok || cat.category === SCHEDULE_CAT)
          ? scheduleFieldsFor(title, body, cancelledWhenOf(editor), delayTok)
          : null;
      const askMeta = cat.category === ASK_CATEGORY ? askOptsMeta(askSearch || askTok) : {};
      // 立即探索（2026-11-02 collector_269f99a5）：开关/参数词 → 保存即写
      // requested，路由 SSE 订阅探索分类行秒级唤醒派发
      const expMeta = cat.category === EXPLORE_CAT && (exploreNow || exploreTok) ? exploreNowMeta() : {};
      const nid = targetId;
      const createdAt = Date.now();
      db.transact(
        db.tx.items[nid].update({
          title: title, // 只在显式 # 标题时有值
          body,
          tags,
          source: sched?.source ?? source,
          ...(men.shareToUid && { shareToUid: men.shareToUid }),
          // `》公共项目` 推送（2026-11-14 collector_12346555）：shareToUid=
          // __team__（既有全员哨兵——零权限引擎改动）+ metadata.project 指桶
          ...(projRow && { shareToUid: TEAM }),
          // @ 发送即脱待办（2026-10-30 collector_1952cfdf）：`/待办` 与 @ 同现时
          // 发送优先——交代出去的活不进自己的待办（项目推送同纪律：桶是共享
          // 工作面，个人标志/提醒一并脱）
          metadata: dropPersonalOnShare(
            {
              // `/定时`：时间进 metadata.schedule，顶层 dueAt 不写（提醒体系
              // 扫顶层键滚动/弹提醒，与调度侧双写打架——调度配置只归 schedule）
              ...(cat.category === SCHEDULE_CAT ? {} : (due ?? {})),
              ...cat.meta,
              ...askMeta,
              ...expMeta,
              ...(todoTok ? { todo: true } : {}),
              // `/今日`（2026-11-21 collector_019f9b06）：todo+todayAt 一并落
              //（今日执行组）；@/推桶时 dropPersonalOnShare 兜脱
              ...(todayTok ? { todayAt: Date.now() } : {}),
              // `/稍后`（2026-11-17 collector_2540a4e9）：只入收集库不被路由
              // 器自动分拣（router 巡检 isCandidate 见 deferRoute 即跳过）；
              // 只认 token 本身，定时取消在卡片徽标/菜单里设
              ...(defer && !men.shareToUid && !projRow ? deferKeys(null) : {}),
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
          ...(cat.category && { category: cat.category }),
          // 发送即脱离「提醒」分类（2026-10-30 collector_9b609c7e）：手敲 `/提醒`
          // token 又 @ 人 = 发送优先（同上 `/待办` 先例），token 归类让位
          ...((men.shareToUid || men.agent || projRow) && cat.category === REMIND_CAT && { category: null }),
          // 布尔初值必带（2026-10-14「新增条目列表看不到」：NULL 行被已处理
          // 懒订阅 where resolved:0 滤掉）
          // 归属（2026-10-25 多用户）：member 行级写权限按 ownerUid 判定
          ...(myUid() && { ownerUid: myUid()! }),
          resolved: false,
          archived: false,
          createdAt,
        })
      );
      // 写穿透快照（2026-10-17 用户实锤「刚刚从 quick 记的条目 ↑ 调不出来」）：
      // quick 被动实例保存只入队，主窗 drain 后队列已清、而快照低频副本
      //（hidden 时 + 120s 兜底）未更新——召回三路数据源在此窗口全 miss。
      // 自己的写自己先记，保存即可召回
      if (men.shareToUid)
        sentTr = {
          id: nid,
          metadata: dropPersonalOnShare(
            {
              ...(due ?? {}),
              ...cat.meta,
              ...askMeta,
              ...expMeta,
              ...(todoTok ? { todo: true } : {}),
              ...(todayTok ? { todayAt: Date.now() } : {}),
              sharedAt: Date.now(),
            },
            men.shareToUid
          ),
        };
      // 主窗由活跃订阅直接接住乐观更新，独立窗补本地快照供召回。
      if (main) main.onCreated?.(nid, cat.category, !!men.shareToUid || !!projRow);
      else upsertIntoSnapshot({
        id: nid,
        title,
        body,
        tags,
        source: "quick-pc",
        ...(men.shareToUid && { shareToUid: men.shareToUid }),
        ...(projRow && { shareToUid: TEAM }),
        metadata: dropPersonalOnShare(
          {
            ...(due ?? {}),
            ...cat.meta,
            ...execution.meta,
            ...askMeta,
            ...expMeta,
            ...(todoTok ? { todo: true } : {}),
            ...(todayTok ? { todayAt: Date.now() } : {}),
            ...(men.shareToUid && { sharedAt: Date.now() }),
            ...(projRow && { project: projRow.id, projectName: projRow.name }),
          },
          projRow ? TEAM : men.shareToUid
        ),
        ...(cat.category && { category: cat.category }),
        ...((men.shareToUid || men.agent || projRow) && cat.category === REMIND_CAT && { category: null }),
        // 归属（2026-10-25 多用户）：member 行级写权限按 ownerUid 判定
        ...(myUid() && { ownerUid: myUid()! }),
        resolved: false,
        archived: false,
        createdAt,
      });
      // quick 直接触发的疑问归类：本窗即时问询（2026-10-23 实锤「quick 归类
      // 疑问后首页横幅迟迟不出」——watcher 挂主窗，主窗没开/挂起的空窗期没
      // 人问；这里 fire-and-forget 自己问自己写回，主窗 watcher 复核兜底）
      if (!main && cat.category === ASK_CATEGORY)
        askItemFromQuick(
          nid,
          `${title ? title + "\n\n" : ""}${body}`,
          { ...(due ?? {}), ...cat.meta, ...askMeta },
          askSearch
        );
      // @agent 派活（2026-10-25 collector_c77a2ef7 起；2026-10-28 @ 即发送改
      // 经 resolveMentions 统一消费，target 直传不再重扫原文；fire-and-forget
      // 不阻塞关窗——同疑问归类模式）
      if (men.agent || men.agentIntent)
        void dispatchAgent(
          { id: nid, title, body, source, metadata: { ...(due ?? {}), ...cat.meta, ...execution.meta } },
          men.agent,
          cancelledWhenOf(editorRef.current)
        );
      // `/定时` 无时间提示（2026-11-02）：归类成功但 schedule 化没命中——
      // 用户预期「/定时 = 登记」，静默不调度会困惑
      if (cat.category === SCHEDULE_CAT && !sched) toast.info(t("ed.share.schedNoTime"));
    }
    // 发送语义 toast（与 Editor 同口径：命中收件人点名「已发送」，agent 派
    // 活 toast 由 dispatchAgent 自带）
    if (main && projRow) {
      toast.success(t("projects.pushed", { name: projRow.name }));
    } else if (men.shareToUid) {
      toast.success(men.shareToUid === TEAM ? t("ed.share.teamSent") : t("ed.share.sent"), main && !b?.itemId ? {
        action: { label: t("main.savedJump"), onClick: () => jumpToItemEvent(targetId, null, false, true) },
      } : undefined);
      // 收件人语言译文（2026-10-29 collector_6e3adcc6）：保存路径补齐翻译
      // 触发——与 quick-sheet/Editor/QuickEntry 同款（动态 import 防 share
      // 依赖边拖编辑器 chunk，fire-and-forget 不阻塞关窗）
      if (sentTr)
        void import("@/features/items/share-team-tr")
          .then((m) =>
            m.translateForShare({ ...sentTr, title, body }, men.shareToUid!)
          )
          .catch(() => {});
    }
    clearDraft();
    if (main) return main.onClose();
    setSaved(true);
    setSendIntent(false); // 正文已清（clearContent 不触发 onUpdate）
    setDocEmpty(true); // 同上——清稿即回到「↑ 可召回」的空文档态
    hist.reset();
    editor.commands.clearContent(true);
    // 键盘流「Tab（拨开路由开关）→ Enter（保存）」：保存瞬间 DOM 焦点还在
    // 开关按钮上——把关窗后滞留的 activeElement 还给编辑器（2026-12-14
    // collector_951cc50a：下次唤起焦点落在开关而非输入框；多窗被离焦隐藏
    // 后经切换入口寻回同病，quick-show 只管常驻窗唤起路）
    const ae = document.activeElement as HTMLElement | null;
    if (ae && ae !== document.body && !editor.view.dom.contains(ae)) {
      editor.commands.focus();
    }
    setTimeout(() => {
      setSaved(false);
      // 「交给路由 Agent」开关回默认关 + touched 复位（每条记录独立显式
      // 表达，默认面永远是最安静的收集箱——同 quick-sheet 口径）。复位
      // 延到关窗之后再落 state：保存瞬间就切回关闭会让开关在「已保存」
      // 300ms 里当着用户面弹回（2026-12-14 collector_951cc50a 实锤），
      // 关窗后复位不可见；下次唤起 quick-show 也有一道兜底复位。
      void hide()
        .catch(() => {})
        .finally(() => {
          setDirect("");
          execution.reset();
          setRouteNow(false);
          setRouteTouched(false);
        });
    }, 300);
  };
  submitRef.current = submit;

  // 桌面语音 push-to-talk（信号链全貌与双链手势定案见 lib/quick-voice.ts，
  // 2026-10-08 抽出——行数守卫）
  const { listening, phase: voicePhase, armVoiceProbe } = useQuickVoice(editorRef, !main);

  // 快捷键每次唤起：聚焦 + 重读键位（草稿保留——只有保存成功才清空）；
  // 剪贴板有新截图/刚复制的链接自动粘贴（截图光标落图片下方、链接换到下一
  // 行准备输入），同一张图/同一链接不重复插（各自去重）。双路触发：quick-show
  // 事件 + window focus 兜底（2026-09-28 用户报「没实现」——WKWebView 隐藏
  // 期间 web content process 可能被 macOS 挂起，emit 事件不保证送达；focus
  // 是窗口层信号必达。两路并发安全：去重幂等）。唤起同时武装语音探测窗。
  // 多窗（⌘N 派生）不听 quick-show——那是常驻窗的唤起信号（广播事件），
  // 多窗的自动粘贴由自身 window focus 触发。
  // ⚠️ 用户活动感知（2026-10-24「⌘A 无法全选」专项排查）：唤起后 180ms 的
  // 全选态兜底收回 + focus(pos) 会**吃掉用户刚做的选择**——「唤起 → 立即
  // ⌘A 全选替换上一条草稿」是常见肌肉记忆节奏（<180ms 即中招）；冷建补发
  // 的 1.2s 二次 quick-show（lib.rs，自动粘贴兜底）还会再跑一遍 focus+兜底
  // 再吃一次。修法：capture 层打标本窗任何键/指针活动，quick-show 与兜底
  // 定时器发现用户已动过 → 不动焦点不收选区（原生激活的全选残留不会伴随
  // 用户键入，仍会被正常收回）。
  useEffect(() => {
    if (main) return;
    const mark = () => {
      userActiveSinceShow.current = true;
    };
    window.addEventListener("keydown", mark, true);
    window.addEventListener("pointerdown", mark, true);
    return () => {
      window.removeEventListener("keydown", mark, true);
      window.removeEventListener("pointerdown", mark, true);
    };
  }, []);
  /** macOS「打开方式」传入文件插入（2026-11-02 collector_4ebe140a）：take 拉
   *  元信息 → 逐个读字节 → 图片/附件分流（与拖拽/选择器同口径）。编辑器未
   *  就绪不消费（onCreate/事件会再触发）；in-flight 互斥挡事件/挂载双触发
   *  的并发拍（take 的 delivered 幂等闸防双插，同 use-pending-share 模式）。 */
  const openedBusyRef = useRef(false);
  const checkOpenedFiles = useCallback(async () => {
    const ed = editorRef.current;
    if (openedBusyRef.current || !ed || ed.isDestroyed) return;
    openedBusyRef.current = true;
    try {
      const list = await takeOpenedFiles();
      if (list.length === 0) return;
      const imgs: File[] = [];
      const atts: File[] = [];
      let lost = 0;
      for (const f of list) {
        const buf = await readOpenedFileBytes(f.id);
        if (!buf) {
          lost++;
          continue;
        }
        const file = new File([buf], f.name, { type: mimeFromName(f.name) });
        (file.type.startsWith("image/") ? imgs : atts).push(file);
      }
      logDiag(
        "opened-file",
        `打开方式传入：${list.length} 个文件（${imgs.length} 图 / ${atts.length} 附件${lost ? `，${lost} 个读取失败` : ""}）`
      );
      if (imgs.length > 0) void insertImages(ed, imgs, { deferUploadMs: 10_000 });
      if (atts.length > 0) void insertAttachments(ed, atts);
      // 全部读失败才是「又没反应」——显式动作失败必须可见（logDiag 可查 + toast）
      if (imgs.length + atts.length === 0) toast.error(tRef.current("ed.quick.openFail"));
    } finally {
      openedBusyRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (main || IS_MULTI) return;
    let un: (() => void) | undefined;
    let un2: (() => void) | undefined;
    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        // 打开方式传入文件（warm 常驻窗主路径；冷建窄窗监听器未挂，靠
        // onCreate 时的 take 兜底）
        un2 = await listen("quick-open-file", () => void checkOpenedFiles());
        un = await listen("quick-show", () => {
          armVoiceProbe();
          // 先读后清：本次唤起会话的活动标记（冷建补发的 1.2s 二次事件读到
          // true = 用户已在打字/选择，连 focus 都不要再动）
          const userTouched = userActiveSinceShow.current;
          userActiveSinceShow.current = false;
          // 光标回上次位置（2026-10-23 用户插话「唤起没记忆」）：focus(position)
          // 原子设选区+聚焦（无参 focus 对已聚焦 view 早退不设选区，两步走有
          // 早退陷阱）；无记忆（首挂载/清稿后）回落末尾接着写
          const ed = editorRef.current;
          if (ed && !ed.isDestroyed && !userTouched) {
            const caret = caretRef.current;
            // focus(position) 原子设选区+聚焦（无参 focus 对已聚焦 view 早退
            // 不设选区，两步走有早退陷阱）。⚠️ tiptap resolveFocusPosition 对
            // position 是 falsy 早退（`if (!position) return null`）——caret=0
            // 会被当 null 回退现选区（全选态收不回），恒折算成 "start"
            const pos: number | "start" | "end" =
              caret == null ? "end" : caret > 0 ? caret : "start";
            ed.commands.focus(pos);
            // 唤起全选兜底（2026-10-24 用户实锤「quick 窗像被按了 ⌘A 全选，
            // 首键会替换全文」）：Rust show+set_focus 先于本事件，但 WKWebView
            // 原生 first-responder 接线/content process 激活可能**晚于** JS 落
            // 定——原生激活对 contentEditable 施全选（macOS 键盘焦点惯例）会
            // 盖掉上面设好的光标。180ms 后复查：选区仍非空 range（全选态没被
            // 用户动过）→ 收回光标。⚠️ 到点再查一次活动标记（用户可能在
            // 180ms 内已按 ⌘A/开始打字——那时的选区是用户的，收回即「⌘A
            // 无效」）
            setTimeout(() => {
              const e2 = editorRef.current;
              if (
                !userActiveSinceShow.current &&
                e2 &&
                !e2.isDestroyed &&
                !e2.state.selection.empty
              )
                e2.commands.focus(pos);
            }, 180);
          }
          setSaved(false);
          setStashCount(readQuickStash().length); // 唤起刷新草稿栈指示（collector_27b0e4b1）
          setAskSearch(false); // 每次唤起从「不联网」起（2026-10-27 默认不联网）
          // 「交给路由 Agent」开关每次唤起回默认关 + touched 复位（2026-12-13
          // collector_4d4fcfc4——默认面 = 所有记录只进收集箱；召回编辑态的显示
          // 值不追绑定快照，没拨过就不碰键）
          setDirect("");
          execution.reset();
          setRouteNow(false);
          setRouteTouched(false);
          setPinned(false); // 每次唤起重置置顶（默认离焦即隐藏）
          if (ed) void autoPasteClipboard(ed);
          // 编辑器未就绪（冷建窄窗）——记账，onCreate 补跑（见 onCreate）
          else pasteWhenReadyRef.current = true;
        });
      } catch {
        // ignore
      }
    })();
    return () => {
      un?.();
      un2?.();
    };
  }, []);
  useEffect(() => {
    if (main) return;
    const onFocus = () => {
      armVoiceProbe(); // focus 兜底路也武装语音探测（quick-show 事件可能丢）
      const ed = editorRef.current;
      if (ed && !ed.isDestroyed) void autoPasteClipboard(ed);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ⌘N 多窗快录（2026-10-09 用户需求「一条没记完又来新灵感」）：旧窗与其
  // 内容保留不动，新窗在旁边层叠 + 自动聚焦；保存/Esc 关闭后焦点落回旧窗
  // （Rust spawn_quick_win / close_quick_win 配对，见 lib.rs）。
  // 2026-10-23 从编辑器 handleKeyDown 提为**窗级** keydown（用户实锤「按了
  // 没反应」）：绑在编辑器内时焦点不在编辑器（窗口刚唤起编辑器尚未聚焦、
  // 焦点在 header 按钮上）keydown 根本不进编辑器链。窗级监听对焦点落在窗口
  // 任何位置都生效；常驻窗与 ⌘N 派生窗共用本组件，派生窗同样可再派生（与
  // 旧语义一致）。⚠️ isComposing 门：IME 组合期不吞键。
  useEffect(() => {
    if (main) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const k = event.key.toLowerCase();
      // ⌘D 置顶 toggle（2026-10-09 用户需求；2026-11-28 collector_242c769f「多窗
      // 也要支持 ⌘D 固定」）：常驻窗与多窗都可固定——固定后离焦不隐藏（半透明
      // 浮在一旁参照），固定图标常驻 header 可点切换
      if (k === "d") {
        event.preventDefault();
        setPinned((p) => !p);
        return;
      }
      if (k !== "n") return;
      event.preventDefault();
      // 新窗 show+focus 前本窗必先 blur——抑制那一下的离焦隐藏
      suppressBlurUntil.current = Date.now() + 1000;
      if ("__TAURI_INTERNALS__" in globalThis) {
        import("@tauri-apps/api/core")
          .then(({ invoke }) => invoke("spawn_quick_win", { from: WIN_LABEL }))
          .catch(() => {});
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 窗级捕获，含焦点在开关或标题栏时。仅在快录窗口拦截打开文件快捷键。
  useEffect(() => {
    const onSearch = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.altKey || event.shiftKey ||
          !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "o") return;
      if (main && !rootRef.current?.contains(event.target as Node)) return;
      event.preventDefault();
      if (event.repeat || saving.current || saved || stashed || listening || (!main && modalVisible())) return;
      if (searchOpen) closeSearch();
      else setSearchOpen(true);
    };
    window.addEventListener("keydown", onSearch, true);
    return () => window.removeEventListener("keydown", onSearch, true);
  }, [searchOpen, saved, stashed, listening]);

  // 在用快录窗清单（collector_b6e97de6「quick 多窗保留切换入口」）：多窗全
  // always_on_top + skip_taskbar，被盖住的窗没有任何系统级入口可寻回
  // （Dock/任务栏都不在）——header 的切换入口据此渲染（>1 个在用窗才显）。
  // Rust 在 spawn/close/常驻窗显隐四处广播 quick-wins-changed，这里拉新；
  // mount/focus 也兜底拉一次（覆盖冷建窗监听器晚于广播的窗口期）。
  // 浏览器（#/quick 页）无 invoke 面：清单恒空、入口不渲染。
  const [quickWins, setQuickWins] = useState<string[]>([]);
  const [winsOpen, setWinsOpen] = useState(false);
  /** 拉在用快录窗清单（Rust list_quick_wins）：广播/挂载/focus 兜底 + 点击
   *  切换前实时拉（2026-11-21 collector_ed2b4233：show/hide 不广播时前端
   *  清单可能停在隐藏前的旧值——点切换入口按旧清单算会切错/切不回去）。 */
  const pullQuickWins = useCallback(async (): Promise<string[]> => {
    if (!("__TAURI_INTERNALS__" in globalThis)) return [];
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const v = await invoke<string[]>("list_quick_wins");
      const labels = Array.isArray(v) ? v : [];
      setQuickWins(labels);
      // 在用窗回到 ≤1：切换行失去存在意义，顺手复位开合态
      if (labels.length <= 1) setWinsOpen(false);
      return labels;
    } catch {
      return [];
    }
  }, []);
  useEffect(() => {
    if (main) return;
    if (!("__TAURI_INTERNALS__" in globalThis)) return;
    void pullQuickWins();
    let un: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) => listen("quick-wins-changed", () => void pullQuickWins()))
      .then((u) => {
        un = u;
      })
      .catch(() => {});
    const onFocus = () => void pullQuickWins();
    window.addEventListener("focus", onFocus);
    return () => {
      un?.();
      window.removeEventListener("focus", onFocus);
    };
  }, [pullQuickWins]);
  // 离焦即收切换行（点别的窗/切走都是 blur——切换行是临时抓手，回来时干净）
  useEffect(() => {
    if (!focused) setWinsOpen(false);
  }, [focused]);
  /** 把另一个在用的快录窗提到最前（2026-11-16 collector_b67fb9ce：只有两个
   *  quick 窗时没有选择歧义，图层按钮直接切过去，不再展开选择行）。 */
  const focusOtherQuickWin = (label: string) => {
    if (!("__TAURI_INTERNALS__" in globalThis)) return;
    logDiag("quick-switch", `切窗 → ${label}（当前 ${WIN_LABEL}，清单 ${quickWins.join(",")}）`);
    void import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("focus_quick_win", { label }))
      .catch(() => {});
  };
  // 草稿窗收「打开草稿窗」事件（Rust open_draft_win 聚焦**已存在**窗时 emit；
  // 冷建窗不走这里——content 初始化已整栈消费）：把期间新暂存的草稿追加进
  // 窗末尾（`--` 分隔，与 content 初始化同口径），栈空无操作
  useEffect(() => {
    if (main) return;
    if (!DRAFT_WIN || !("__TAURI_INTERNALS__" in globalThis)) return;
    let un: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen("quick-draft-opened", () => {
          const items = takeQuickStash();
          if (!items.length) return;
          const ed = editorRef.current;
          if (!ed || ed.isDestroyed) return;
          const joined = joinStash(items);
          const cur = getMd(ed).trim();
          ed.commands.setContent(cur ? cur + STASH_SEP + joined : joined);
          ed.commands.focus("end");
        })
      )
      .then((u) => {
        un = u;
      })
      .catch(() => {});
    return () => un?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 切换行的延迟卸载（收拢动画播完再摘 DOM）；行内 chips 显示名映射
  const winsRow = useExitKeep(winsOpen);
  const winName = (label: string) =>
    label === "quick"
      ? t("ed.quick.winMain")
      : label === "quick-draft"
        ? t("ed.quick.winDraft")
        : t("ed.quick.winN", { n: /^quick-x(\d+)$/.exec(label)?.[1] ?? "?" });

  // 失焦驱动（2026-10-09 用户定案「离焦后默认隐藏，⌘D 置顶后不隐藏」；2026-11-12
  // collector_de6e3de4 扩到多窗「多 quick 窗也是这样，⌥Space 再唤起」）：
  // window blur = 输入焦点离开本窗口（点其他窗口/主窗）——未 pin 的常驻窗直接
  // 隐藏（不再常驻挡视线）；多窗同样隐藏（只藏不销毁，切换入口可寻回）；pin 后
  // 走半透明（点回编辑区恢复实体）。语音聆听中/保存完成反馈窗（300ms）不隐藏。
  // 2026-11-28 collector_424c7b6e：blur 分诊改走 hideOrKeep——按住配置的保持
  // 修饰键失焦（⌘Space 唤起 uTools/Spotlight 这类瞬间）不隐藏，保持住等
  // 焦点回来（Rust 观察者兜底：前台落到普通应用自动收起）。
  // ⚠️ 聚焦恢复三路信号（2026-10-14 用户实锤「聚焦的时候就不要透明」）：
  // WKWebView 重新唤起时引擎若认为焦点没变**不再派 window focus**——面板
  // 停在 dim 半透明。编辑器 focusin（打字必经）与面板 pointerdown（点任何
  // 处）同样置 focused=true；blur 语义不变（只有真离焦才降/藏）。
  const savedRef = useRef(false);
  savedRef.current = saved;
  useEffect(() => {
    if (main) return;
    const onFocus = () => {
      setFocused(true);
      // 文件面板关闭回到本窗：清掉点击时撑开的离焦抑制（⌘N 的 1s 抑制一并
      // 归零无害——那时早已过期）
      suppressBlurUntil.current = 0;
    };
    const onBlur = () => {
      setFocused(false);
      if (
        !pinnedRef.current &&
        !listeningRef.current &&
        !savedRef.current &&
        Date.now() > suppressBlurUntil.current
      )
        void hideOrKeep();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("focusin", onFocus);
    rootRef.current?.addEventListener("pointerdown", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("focusin", onFocus);
      rootRef.current?.removeEventListener("pointerdown", onFocus);
      window.removeEventListener("blur", onBlur);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 窗口高度随内容自适应（面板高度变化 → setSize；编辑器 max-h 内滚封顶）。
  // ⚠️ setSize 必须 listening 感知防抖（2026-10-08 桌面实锤「转写光标延迟、
  // 网页端测不出」）：打字机逐字流入让面板高度高频变化，无防抖 = 每几个字
  // 触发一次跨 IPC 的 macOS 窗口 resize（浏览器无此链路所以测不出）——
  // resize 期间 WKWebView 布局重算/渲染冻结，文字与光标被拖住。聆听期
  // 500ms 合并高度变化、平时 80ms 保持跟手。
  // 高度缓动（2026-10-22 用户需求「切到带图记录跳变」）：大幅变化（召回
  // 切换/图片占位→实图）不再一步到位，改 ease-out 步进 ~200ms；RO 防抖
  // 语义不动（80/500ms 原样），聆听态恒瞬切——防抖纪律不可破。
  // ⚠️ 拖动窗口期间 hold setSize（2026-10-24 collector_c3229cee 用户实锤
  // 「quick 窗首次拖动时会异动，不跟手」）：闲置 10 分钟销毁后冷建的窗口
  // 从占位高 180 自适应到实际高度的 setSize，恰逢用户唤起后立即开始拖动
  // ——拖动中 macOS setFrame 改高度与拖动位移竞争，窗口先「抽」一下再跟
  // 手。按住 drag region 期间（mousedown→mouseup）一律不发 setSize（飞行
  // 中的缓动步进也取消），松手补偿一次；按住不动的高度抖动窗口内不可见
  // （打字与拖动互斥），延迟无感。
  const listeningRef = useRef(false);
  listeningRef.current = listening;
  useEffect(() => {
    if (main) return;
    let last = 0; // 上次 apply 的目标高度（去重——动画期间 RO 再触发同高不重放）
    let shown = 0; // 已下发窗口的视觉高度（动画步进中 = 当前步；0 = 尚未发过，无从缓动）
    let timer: ReturnType<typeof setTimeout> | undefined;
    let step: ReturnType<typeof setTimeout> | undefined;
    let dragging = false; // 拖动窗口进行中（drag region 上按住）——hold setSize
    const send = (h: number) => {
      shown = h;
      // 宽度取当前视口宽（2026-10-18 窗口开 resizable 后用户拖过的宽度要
      // 保留——不再写死 WIN_W 顶掉手动调整；根容器 w-full 内容随之回流，
      // 高度照常跟随内容）
      import("@tauri-apps/api/dpi")
        .then(({ LogicalSize }) => import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().setSize(new LogicalSize(window.innerWidth, h))))
        .catch(() => {});
    };
    const apply = () => {
      timer = undefined;
      if (dragging) return; // 拖动中 hold（mouseup 的 apply 兜底补偿）
      // 恒预留一行空行（2026-10-19 用户需求「换行时下边必须留一个空行」）：
      // 窗口高度 = 内容 + 一行行高——换行发生时新行落在预留空间里（无
      // 即时扩高的卡顿感），行满才继续扩；文本永远不在窗口最后一行
      const h = Math.min((rootRef.current?.offsetHeight ?? 0) + 24, WIN_H_MAX);
      if (!h || Math.abs(h - last) < 1) return;
      last = h;
      if (step) clearTimeout(step); // 上一段动画让位（新目标接管，从当前视觉高度续走）
      if (shown > 0 && !listeningRef.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches && Math.abs(h - shown) >= WIN_ANIM_MIN) {
        const from = shown;
        const tick = (i: number) => {
          const t = i / WIN_ANIM_STEPS;
          send(Math.round(from + (h - from) * (1 - (1 - t) * (1 - t)))); // ease-out
          if (i < WIN_ANIM_STEPS) step = setTimeout(() => tick(i + 1), WIN_ANIM_STEP_MS);
        };
        tick(1);
        return;
      }
      send(h);
    };
    const ro = new ResizeObserver(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(apply, listeningRef.current ? 500 : 80);
    });
    if (rootRef.current) ro.observe(rootRef.current);
    // 拖动 hold：capture 层监听（drag.js 的 mousedown 先 stopImmediatePropagation
    // 拦 document 层冒泡监听——capture 在其之前）；命中判定与拖动本体同口径
    // （isDragHandleTarget，含 EXCLUDE 豁免——2026-10-25 collector_abdada61 偶发
    // 「回车换行高度不增、webview 被挤压」根因：编辑器内按住选文本也命中旧近似
    // 判定进 hold，拖出窗口松手 mouseup 丢失 → dragging 永久卡 true → apply
    // 全被挡。三层防线：口径对齐消灭假 dragging；keydown 打破（打字与拖动互斥，
    // hold 中来键盘事件 = mouseup 必已丢失，复位+补偿）；Rust 拖动松开 emit
    // drag-move-end（CG 全局按钮状态，不依赖 webview 收到 mouseup）。
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0 || dragging) return;
      if (!isDragHandleTarget(e.target)) return;
      dragging = true;
      if (step) { clearTimeout(step); step = undefined; } // 飞行中的缓动步进一并取消
      if (timer) { clearTimeout(timer); timer = undefined; }
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      apply(); // 补偿 hold 住的高度（last 去重，未变则 no-op）
    };
    const onKey = () => {
      if (!dragging) return;
      dragging = false;
      apply();
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("mouseup", onUp, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onUp); // 拖到窗口外松手/失焦兜底
    // 真拖动的可靠结束信号（CG 按钮状态全局探测，鼠标在窗口外松开也到）
    let offDragEnd: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) => listen("drag-move-end", () => onUp()))
      .then((un) => { offDragEnd = un; })
      .catch(() => {}); // web/非 Tauri 环境无此事件，静默
    return () => {
      ro.disconnect();
      if (timer) clearTimeout(timer);
      if (step) clearTimeout(step);
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("mouseup", onUp, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onUp);
      offDragEnd?.();
    };
  }, []);

  // 历史召回态且对象是**已存条目**（非草稿）：清空按钮语义变为「删除该条目」
  // （2026-10-11 用户需求「编辑清空某个历史项，那就是删除操作」）。binding 是
  // ref 不触发渲染，但只在 move()/reset() 里与 setInfo 同步成对变更——随
  // hist.info 的渲染轮读取即准确。
  const saveKey = searchRow ? "⏎" : prettyKey(keys.save);
  const recallingItem = hist.info != null && hist.binding.current?.itemId != null;
  const saveLabel = t(direct ? "run.sendProject" : sendIntent ? "common.send"
    : main && !recallingItem ? "ed.create" : "common.save");

  return (
    // select-none：桌面弹窗 UI 文本不允许框选（编辑器内容 ProseMirror 自带可选）；
    // 窗口完全贴内容（2026-10-18 用户定案「padding 也不要，完全包裹内容」）：
    // 根容器零外边距，面板外沿 = 窗口外沿；投影不画在 CSS（会被窗口边界裁），
    // 阴影在窗口原生层（Rust 侧 shadow(true)）。
    // data-drag-zone：面板子树按住皆可拖（输入区豁免；tao drag_window 合成
    // 事件坐标 bug 已绕开——2026-10-24 手动拖动，见 lib/drag-zone.ts）
    // select-none 不放在根容器（2026-10-03 两轮实锤）：WebKit 对 user-select:none
    // 祖先内的 contenteditable 有「选区高亮不绘制」怪癖——子元素 select-text 也
    // 只恢复选择能力不恢复高亮绘制（⌘A 实际全选了但看不到淡蓝框）。反转实现：
    // 根默认可选，只对 UI 文本（header 行）精确禁选，编辑器子树没有 none 祖先。
    <div
      ref={rootRef}
      data-drag-zone={main ? undefined : ""}
      onMouseDown={main ? undefined : dragZoneMouseDown}
      className={main ? "quick-main" : isDesktop ? "w-full" : "quick-browser"}
      onKeyDown={event => {
        if (main && event.key === "Escape" && (event.defaultPrevented || event.nativeEvent.isComposing)) event.stopPropagation();
      }}
      // 整面板拖入文件（2026-10-25 collector_3f7a574b「quick 窗要支持直接
      // 拖入图片或文件」）：编辑器内的 drop 已由 ProseMirror 的 handleDrop
      // 接管并 preventDefault——这里只兜住拖到 header/边距的情况（拖拽文件
      // 在桌面是高频动作，命中面积越大越好用）
      onDragOver={(e) => {
        if (!e.dataTransfer?.types.includes("Files")) return;
        e.preventDefault(); // 不拦截就会被 WKWebView 当导航
        setDropActive(true);
      }}
      onDragLeave={(e) => {
        // 子元素间移动也派发 dragleave——relatedTarget 仍在面板内则忽略
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDropActive(false);
      }}
      onDrop={(e) => {
        setDropActive(false);
        if (e.defaultPrevented) return; // 编辑器 handleDrop 已接管
        const files = clipboardFiles(e.dataTransfer);
        if (files.length === 0 || !editorRef.current) return;
        e.preventDefault();
        const imgs = files.filter((f) => f.type.startsWith("image/"));
        const atts = files.filter((f) => !f.type.startsWith("image/"));
        if (imgs.length > 0) void insertImages(editorRef.current, imgs);
        if (atts.length > 0) void insertAttachments(editorRef.current, atts);
      }}
    >
      {/* 选图/附件的隐藏 input，供工具栏与斜杠菜单共用 */}
      <input
        ref={pickImgRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length > 0 && editorRef.current) void insertImages(editorRef.current, files);
        }}
      />
      <input
        ref={pickAttRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          const ed = editorRef.current;
          if (!ed || files.length === 0) return;
          // 选择器不限类型，混选图片仍走预览链路
          const imgs = files.filter((f) => f.type.startsWith("image/"));
          const atts = files.filter((f) => !f.type.startsWith("image/"));
          if (imgs.length > 0) void insertImages(ed, imgs);
          if (atts.length > 0) void insertAttachments(ed, atts);
        }}
      />
      <div
        data-drag-zone={main ? undefined : ""}
        style={{ opacity: focused || !isDesktop ? 1 : dim / 100 }}
        className={
          // 半透明浮窗配方（2026-10-18 用户定案）：bg-background/90 半透明底 +
          // 失焦边框弱化——焦点信号只剩边框与失焦 dim（CSS 投影按用户要求撤除，
          // 阴影在窗口原生层 shadow(true)，见 lib.rs）。
          "quick-panel flex flex-col gap-2.5 rounded-2xl border px-4 transition-[opacity,border-color] duration-200 motion-reduce:transition-none " +
          (focused || !isDesktop ? "border-foreground/15 " : "border-border/30 ") +
          // 聆听态视觉信号（2026-10-08 用户需求「开始和停止都要有对应的
          // 动画/界面变化」；同日改色定案：红色像报错 → 绿色渐变波浪）：
          // 面板绿环渐显（transition 承担开始/停止的过渡动画），状态行
          // 渐变波浪滚动 + 文案切换。ring-inset：窗口零外边距，外沿 ring 会被裁
          (listening ? "border-emerald-500/50 ring-1 ring-emerald-500/25 ring-inset" : "") +
          // 拖入文件高亮（同 ring-inset 配方，primary 色；与聆听态不并存，
          // 拖拽期间必然不在录音）
          (dropActive ? " border-primary ring-1 ring-primary/30 ring-inset" : "")
        }
      >
        {(searchOpen || searchPanel.visible) && (
          <QuickItemSearch open={searchOpen} keepDraft={searchOpen && !!pendingText()} onClose={closeSearch}
            onPick={row => {
              const pending = row.id === recallId ? "" : pendingText();
              if (pending) {
                if (!pushQuickStash(pending)) {
                  toast.error(t("ed.quick.stashFailed"));
                  return;
                }
                setStashCount(readQuickStash().length);
                if (main && !recallId) clearDraft();
              }
              flushSync(() => setSearchOpen(false));
              hist.pickSearch(row);
            }} />
        )}
        <div style={{ display: searchOpen ? "none" : "contents" }}>
        <div className="quick-head relative flex cursor-grab select-none items-center text-muted-foreground active:cursor-grabbing">
          {/* 状态区不加动画（2026-10-09 用户定案「左上图标文本会动起来，不好，
              最好快速切换」）：历史翻页/状态切换一律瞬切 */}
          <span className="quick-title">
            {saved ? (
              <>
                <Check className="size-3.5 text-primary" />
                <span className="font-medium text-primary">{t("ed.quick.saved")}</span>
              </>
            ) : stashed ? (
              <>
                <Check className="size-3.5 text-primary" />
                <span className="font-medium text-primary">{t("ed.quick.stashed")}</span>
              </>
            ) : listening ? (
              <>
                <VoiceWave id="vw-quick" className="h-4 w-12 shrink-0" />
                <span className="font-medium text-emerald-600 dark:text-emerald-400">
                  {t(voicePhase === "starting" ? "vo.starting" : voicePhase === "finishing" ? "vo.finishing" : "ed.quick.listening")}
                </span>
              </>
            ) : hist.info ? (
              <>
                <History className="size-3.5 text-primary" />
                <span className="font-medium">
                  {searchRow ? t("ed.quick.searchEditing") : t("ed.quick.historyCounter", { i: hist.info.i + 1, n: hist.info.n })}
                </span>
              </>
            ) : (
              <>
                <Feather className="size-[17px] shrink-0 text-[var(--run-ink)]" />
                <span className="truncate font-semibold">{t(main ? "ed.title.new" : "ed.quick.new")}</span>
              </>
            )}
            <DevBadge />
          </span>
          {main && !recallingItem && (
            <QuickDestination editing={main.editing} category={category} onCategory={setCategory}
              editor={editor} close={() => void hide()} />
          )}
          <button type="button" disabled={listening || saved || stashed} onClick={() => setSearchOpen(true)}
            aria-label={t("ed.quick.searchOpen")} title={t("ed.quick.searchOpen") + " · " + modPrefix + "O"}>
            <Search />
          </button>
          {/* ⌘D 置顶指示与开关（2026-10-09 用户需求「按 Command+D 才置顶可拖
              拽」；2026-11-28 collector_242c769f「多窗也支持 ⌘D 固定，固定图
              标常驻 quick 窗」）：常驻窗/多窗默认离焦即隐藏；pin 后离焦不隐
              藏（半透明浮在一旁参照）——图标常驻 header、可点切换 */}
          {!main && <button
            type="button"
            onClick={() => setPinned((p) => !p)}
            title={pinned ? t("ed.quick.pinOn", { mod: modPrefix }) : t("ed.quick.pinOff", { mod: modPrefix })}
            aria-pressed={pinned}
            className={pinned ? "text-[var(--run-ink)] bg-foreground/5" : ""}
          >
            <Pin className="size-3.5" />
          </button>}
          {/* 窗口切换入口（collector_b6e97de6）：⌘N 派生的窗全 always_on_top +
              skip_taskbar，被新窗盖住后没有任何系统级入口可寻回——header 留
              入口展开下方切换行。仅 >1 个在用窗才显示；常驻窗也可能被派生窗
              盖住，同样显示（列表含常驻与否由 Rust 按可见性裁剪）。
              2026-11-16 collector_b67fb9ce：只有两个窗时直接切到另一个
              （没有选择歧义），≥3 个才展开选择行 */}
          {quickWins.length > 1 && (
            <button
              type="button"
              aria-label={t("ed.quick.switchWins")}
              title={t("ed.quick.switchWins")}
              aria-expanded={winsOpen}
              onClick={() => {
                // 实时拉一次清单再决定（2026-11-21 collector_ed2b4233）：
                // show/hide 不广播的窗口期里 quickWins 可能是旧值——旧值下
                // 「2 窗直接切」会切错目标，≥3 的 chips 名单也会过期
                void (async () => {
                  const fresh = await pullQuickWins();
                  const list = fresh.length > 0 ? fresh : quickWins;
                  const other =
                    list.length === 2 ? list.find((l) => l !== WIN_LABEL) : undefined;
                  if (other) {
                    setWinsOpen(false);
                    focusOtherQuickWin(other);
                    return;
                  }
                  setWinsOpen((o) => !o);
                })();
              }}
              className={
                "flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors [@media(hover:hover)]:hover:bg-muted hover:text-foreground" +
                (winsOpen ? " bg-muted text-foreground" : "")
              }
            >
              <Layers className="size-3.5" />
            </button>
          )}
          {/* 草稿图标（2026-11-07 collector_90f6438c）：**打开专门的草稿窗**
              （2026-11-08 collector_f2eae621「点击草稿图标，是要开一个新的
              quick 窗，不是注入内容到当前 quick 窗！草稿窗是专门的，只有
              一个」）——Rust open_draft_win 单例（已存在即聚焦）；栈内容进
              窗即消费（`--` 分隔拼接）、Esc 不存也不丢（按窗草稿键兜底）。
              空栈照开（图标＝草稿窗入口，窗内可接续按窗草稿或新写）。栈非空
              时右上浅浅小点（collector_27b0e4b1「有没有内容也没个指示」）
              ——不抢焦点（无计数文案，primary/60 半透小圆点）。草稿窗自身
              不渲染本钮（专门的窗不再嵌套草稿入口）。浏览器（#/quick 页）
              无 invoke 面：退回原注入行为（栈拼进本窗）保持 web 可用 */}
          {!DRAFT_WIN && (
            <button
              type="button"
              aria-label={t("ed.quick.stashRecall") + (stashCount > 0 ? ` · ${stashCount}` : "")}
              title={t("ed.quick.stashRecallHint")}
              onClick={() => {
                if ("__TAURI_INTERNALS__" in globalThis) {
                  // 开窗前抑制本窗离焦隐藏（新窗 show+focus 必先 blur 本窗）
                  suppressBlurUntil.current = Date.now() + 5 * 60_000;
                  import("@tauri-apps/api/core")
                    .then(({ invoke }) => invoke("open_draft_win", { from: main ? "main" : WIN_LABEL }))
                    .catch((err: unknown) => {
                      toast.error(t("ed.quick.draftWinFailed", { msg: err instanceof Error ? err.message : String(err) }));
                    });
                  return;
                }
                // web fallback（无 Tauri invoke 面）：原注入行为
                const items = takeQuickStash();
                setStashCount(readQuickStash().length);
                if (items.length === 0) {
                  toast.info(t("ed.quick.stashNone"));
                  return;
                }
                const ed = editor;
                if (!ed) return;
                const joined = joinStash(items);
                const cur = getMd(ed).trim();
                ed.commands.setContent(cur ? cur + STASH_SEP + joined : joined);
                ed.commands.focus("end");
              }}
            className="relative flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors [@media(hover:hover)]:hover:bg-muted hover:text-foreground"
          >
            <NotebookPen className="size-3.5" />
            {/* 栈非空浅指示（collector_27b0e4b1）：右上 primary/60 小圆点——
                有暂存草稿一眼可辨，空栈完全无痕 */}
            {stashCount > 0 && (
              <span className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-primary/60" aria-hidden />
            )}
          </button>
          )}
          <button
            type="button"
            aria-label={recallingItem ? t("ed.quick.clearDeleteAria") : t("ed.quick.clear")}
            title={recallingItem ? t("ed.quick.clearDeleteTitle") : t("ed.quick.clearContent")}
            onClick={() => {
              const b = hist.binding.current;
              if (b?.itemId) {
                // 召回态清空已存条目 = 删除（confirmAndDelete 内按
                // skipDeleteConfirm 偏好决定弹不弹确认；取消则维持原状不动）
                void deleteQuickRecallItem(b.itemId).then((r) => {
                  if (r === "canceled") return;
                  // deleted / missing（条目已不在本地，等价清空）：退出召回态
                  // 回空白新建——草稿键一并清（召回浏览期间防抖写稿把内容
                  // 写进了主草稿键，不清下次唤起会复活已删内容）
                  clearDraft();
                  hist.reset();
                  editor?.commands.clearContent(true);
                  setDocEmpty(true); // clearContent 不触发 onUpdate（同保存清稿）
                });
                return;
              }
              // 召回对象是草稿（多窗遗留）：清空输入 = 不要它了——顺带清掉该
              // 草稿键并退出召回态（↑ 不再翻到它）；普通新建输入中：原语义
              // 不变（清空内容 + 清主草稿键）
              if (b?.draftLabel) {
                clearQuickDraftLabeled(b.draftLabel);
                hist.reset();
              }
              clearDraft();
              editor?.commands.clearContent(true);
              setDocEmpty(true); // clearContent 不触发 onUpdate（同保存清稿）
            }}
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors [@media(hover:hover)]:hover:bg-muted hover:text-foreground"
          >
            <Eraser className="size-3.5" />
          </button>
          <span aria-hidden className="mx-1 h-3.5 w-px bg-foreground/15" />
          {/* 显式关闭（quick 常驻不自动消失；BUTTON 在 tauri drag 豁免列表内，可点） */}
          <button
            type="button"
            title={t("common.close") + " · Esc"}
            aria-label={t("common.close")}
            onClick={() => void hide()}
            className="-mr-1 flex size-6 items-center justify-center rounded-md hover:bg-muted"
          >
            <X className="size-3.5" />
          </button>
        </div>
        {/* 窗口切换行（collector_b6e97de6）：被盖住的快录窗的唯一寻回入口。
            chips 一窗一枚（当前窗高亮带勾、点其他窗 = Rust focus_quick_win
            提到同层最前）。出现/消失不瞬时：展开进场 = wrapper 的
            row-expand-in（grid-rows 0fr→1fr + 淡入），收拢退场 = grid-rows
            1fr→0fr transition + -mb-2.5 补容器 gap-2.5（收拢动画纪律配方；
            chips 无 outset ring，横向呼吸位可免） */}
        {quickWins.length > 1 && winsRow.visible && (
          <div
            className={
              "grid transition-[grid-template-rows,margin,opacity] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] " +
              (winsOpen
                ? "row-expand-in grid-rows-[1fr]"
                : "pointer-events-none -mb-2.5 grid-rows-[0fr] opacity-0")
            }
          >
            <div className="min-h-0">
              <div
                className="flex flex-wrap items-center gap-1.5"
                onKeyDown={(e) => {
                  // Esc 只收切换行（焦点在行内 chip 上时）；编辑器内的 Esc
                  // 仍走「关窗」原语义，互不抢
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setWinsOpen(false);
                  }
                }}
              >
                {quickWins.map((label) => {
                  const name = winName(label);
                  return label === WIN_LABEL ? (
                    <span
                      key={label}
                      aria-label={`${name} · ${t("ed.quick.winCurrent")}`}
                      title={`${name} · ${t("ed.quick.winCurrent")}`}
                      className="flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] text-primary"
                    >
                      <Check className="size-3" />
                      {name}
                    </span>
                  ) : (
                    <button
                      key={label}
                      type="button"
                      aria-label={name}
                      title={name}
                      onClick={() => {
                        setWinsOpen(false);
                        focusOtherQuickWin(label);
                      }}
                      className="flex items-center rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
        <div
          // 聆听期隐藏 caret（2026-10-08 用户定案方案 B「语音输入时不要带光
          // 标，说完后再放到末尾」）：WebKit 的 caret 重绘滞后于 DOM 文本更
          // 新，逐字流入时「文字先到、光标慢半拍跳到末尾」的相位差始终可感
          // ——藏掉 caret 相位差无从感知，纯文字流动；说完 class 移除 caret
          // 复现（selection 一直在末尾）+ finish 的 focus("end") 兜底。
          // 历史切换同样藏一拍（2026-10-19 用户需求「光标不要马上显示，等
          // 一会儿再放到文本末尾」）：setContent 全量替换的 caret 飞跳感同源，
          // hist.caretOff 由 useQuickHistory 在每次 move 时置位 250ms。
          className={
            "quick-writing cursor-text px-1 pt-2" +
            (listening || hist.caretOff ? " voice-caret-off" : "")
          }
          onLoadCapture={(e) => {
            // 恢复草稿和图片换源不经过 insertImages。等骨架移除后只跟随图下首行的光标。
            const img = e.target;
            if (!(img instanceof HTMLImageElement)) return;
            requestAnimationFrame(() => {
              const ed = editorRef.current;
              if (!ed || ed.isDestroyed || !ed.view.hasFocus() || !ed.state.selection.empty) return;
              const line = img.closest(".img-wrap")?.nextElementSibling;
              const anchor = window.getSelection()?.anchorNode;
              if (!anchor || !line?.contains(anchor)) return;
              const bounds = ed.view.dom.getBoundingClientRect();
              const caret = ed.view.coordsAtPos(ed.state.selection.head);
              if (caret.bottom > bounds.bottom - 8 || caret.top < bounds.top)
                ed.view.dispatch(ed.state.tr.scrollIntoView());
            });
          }}
          onClick={(e) => {
            // 点到图片 → lightbox（放大/裁剪），不抢焦点（抢焦点会收 IME）
            imgViewerClick(e);
            if ((e.target as HTMLElement).tagName === "IMG") return;
            editorRef.current?.commands.focus();
          }}
        >
          <EditorContent editor={editor} />
        </div>
        {/* 分类提示行（2026-10-20 用户需求「触发时输入框下边提示一下」）：
            有生效 token 才渲染；历史召回态同样显示（2026-10-22 召回保存
            支持 token 归类，提示与装饰/保存三层一致） */}
        <CatHintBar
          editor={editor}
          cats={categories}
          askSearch={askSearch}
          onAskSearchChange={setAskSearch}
          exploreNow={exploreNow}
          onExploreNowChange={setExploreNow}
          chipCat={recallingItem ? null : category}
          stash
        />
        <QuickCommands
          ref={commands}
          editor={editor}
          cats={categories}
          onFile={pickFile}
          pinned={pinned}
          onPin={main ? undefined : () => setPinned(v => !v)}
          onHistory={() => hist.onKey({ key: "ArrowUp" })}
          onPicker={field => {
            if (!execution.value) execution.onChange(DEFAULT_EXECUTION);
            execution.setPicker(field);
          }}
          onAgent={agent => {
            if (execution.value?.agent !== agent) execution.onChange(agent === "claude" ? DEFAULT_EXECUTION : { agent });
          }}
          onRoute={() => onRouteNowChange(!routeNow)}
          routeNow={routeNow}
        />
        <QuickCompletions ref={completions} editor={editor} projectNames={projectNames} />
        {/* 时间提示行（2026-10-21）：有命中才渲染；召回已存条目态（active
            gate 关）不显示——装饰关着，提示「点击高亮处取消」无处可点 */}
        <WhenHintBar editor={editor} active={!recallingItem} cats={categories} />
        <MentionHintBar editor={editor} warningsOnly />
        <div className="quick-tools flex select-none items-center text-muted-foreground">
          <button type="button" aria-label={t("ed.quick.uploadAttachment")} title={t("ed.quick.uploadAttachmentHint")} onClick={() => pickFile(false)}>
            <Paperclip />
          </button>
          <button type="button" aria-label={t("ed.quick.insertImage")} title={t("ed.quick.insertImage")} onClick={() => pickFile(true)}>
            <ImagePlus />
          </button>
          {([["@", AtSign, "mention"], ["#", Hash, "tag"], ["/", Slash, "commands"]] as const).map(([prefix, Icon, key]) => (
            <button key={prefix} type="button" aria-label={t("run." + key)} title={t("run." + key) + " · " + prefix}
              onPointerDown={e => e.preventDefault()} onClick={() => editor && insertPrefix(editor, prefix)}>
              <Icon />{prefix === "/" && <span className="text-xs">{t("run.commands")}</span>}
            </button>
          ))}
          <div className="ml-auto flex items-center gap-4 pr-1 text-[11px]">
            {!sendIntent && !hist.info && docEmpty && <span className="quick-key"><kbd>↑</kbd>{t("ed.quick.history")}</span>}
            {searchRow ? <span className="quick-key">{t("ed.quick.searchSave")}</span>
              : <span className="quick-key"><kbd>{modPrefix}O</kbd>{t("common.search")}</span>}
            {!main && <span className="quick-key"><kbd>{modPrefix}N</kbd>{t("run.window")}</span>}
          </div>
        </div>
        <div className="quick-footer">
          <RouteAgentRow on={routeNow} onChange={onRouteNowChange} tabToggle={!direct}
            onEnter={() => submitRef.current()} buttonRef={routeBtnRef} />
          {(!main?.editing.proj || recallingItem) && canDirect({ metadata: hist.binding.current?.meta }) && (
              <DirectProject value={direct} onChange={name => { setDirect(name); if (name) onRouteNowChange(false); }} />
            )}
            <TaskExecutionFields editor={editor} active={!!direct || routeNow || !!hist.binding.current?.meta?.schedule} {...execution} />
          <button type="button" className="quick-save" disabled={docEmpty || saved || stashed || listening}
            title={main ? `${saveLabel} · ${saveKey}`
              : sendIntent ? t("ed.quick.sendHint", { key: saveKey })
              : t(hist.info ? "ed.quick.saveHintEdit" : "ed.quick.saveHint", { key: saveKey, mod: modPrefix })}
            onPointerDown={e => e.preventDefault()} onClick={() => submitRef.current()}>
            {saveLabel}<kbd>{saveKey}</kbd>
          </button>
        </div>
        </div>
      </div>
      {/* 图片放大/裁剪 lightbox（portal 到 body，不困在小窗内） */}
      {imgViewer}
    </div>
  );
}
