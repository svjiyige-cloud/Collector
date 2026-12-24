import { tCurrent } from "@unified-service/i18n";
import { myUid } from "@/lib/platform-auth";
// ─── 移动端快录入口 + 编辑挂载（FAB / 键盘起子 / QuickSheet↔Editor 切换）───
// 键盘起子（kickInput）：Android WebView 只为「手势链内」的 focus 拉起
// IME——FAB 点击时先同步聚焦这个隐藏 input（键盘弹出），sheet 挂载后编辑
// 器接管焦点、键盘保持。被动聚焦哨兵统一拦截非武装期的 kickInput 聚焦。
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Mic, Plus } from "lucide-react";
import { toast } from "sonner";
import { newItemId, type Item } from "@/lib/realtime";
import { db } from "@/lib/realtime";
import { Editor } from "@/features/editor/Editor";
import { QuickSheet } from "@/features/quick/lazy";
import {
  closeOpenFabViewer,
  fabViewerFloat,
  fabViewerOpen,
  onFabViewerChange,
  reportFabSafeBottom,
} from "@/lib/fab-viewer";
import { isTouch, isMobileUX } from "@/features/items/actions";
import { useMobileVoice } from "@/lib/mobile-voice";
import { logDiag } from "@/lib/diag";
import { broadcastSheetOpen } from "@/lib/ui-events";
import { parseInput, resolveNewCat } from "@/lib/quick-parse";
import { scheduleFieldsFor, parseDelayToken } from "@/lib/schedule-intent";
import { loopScheduleFields } from "@/lib/loop-command";
import { pushableProjectNames, pushableProjects, type Project } from "@/features/items/projects";
import { REMIND_CAT, EXPLORE_CAT , SCHEDULE_CAT } from "@/lib/cats";
import { dispatchAgent, TEAM, isAgentShare } from "@/features/items/share";
import { resolveMentions, mentionSent } from "@/features/items/mention-targets";
import { ASK_CATEGORY, askOptsMeta } from "@/lib/ask";
import { exploreNowMeta } from "@/lib/explore";
import { resolveDueMeta } from "@/lib/when-parse";
import { deferKeys } from "@/lib/defer";
import { useSetting } from "@/lib/settings";
import { hapticRamp, hapticStop, playSavedChime, primeVoiceAudio } from "@/lib/voice-feedback";
import { fixTranscript, isPlausibleFix, voiceFixEnabled } from "@/lib/voice-fix";
import { appendVoiceLog } from "@/lib/voice-log";
import { cn } from "@unified-service/ui/lib/utils";
import { VoiceSheet } from "@/components/voice-recorder";
import { useT } from "@/i18n";

/** 语音转写随行档（Editing.voice）：raw = ASR 原文、text = 预填编辑器的
 *  文本、at = 语音开始时刻——QuickSheet 保存时据此写 voiceLog，并在保存
 *  那一刻对最终 body 跑一次 AI 整理（2026-10-07 用户定案「每条只整理一次」，
 *  见 lib/voice-log）。 */
export interface VoicePassage {
  raw: string;
  text: string;
  at: number;
}

/** 编辑目标：新建（cat = 新建落点分类。移动端 FAB tap 恒收集箱、**长按**
 *  语音录入在独立面板确认后保存。web/桌面 =
 *  顶栏新建按钮落当前分类（快捷键 n 同），桌面 quick 小窗恒收集箱）/ 编辑。
 *  prefill = 新建初始文本（2026-11-16 collector_91e1b333 公共项目组头
 *  「添加条目」曾经用它预填 `》项目名 ` 推送 token——2026-11-20
 *  collector_51c14bdd 用户定案「没必要填啊，保存后不就属于公共项目了」
 *  改走 proj 隐式落桶（无预填文本），prefill 机制保留给未来别的用途。
 *  proj = 直加条目的隐式落桶目标（公共项目组头「+」传入 id+name）：编辑器
 *  干净打开（带归属 pill 提示），保存时文本 `》token` 显式命中优先、
 *  否则 proj 兜底直接落桶。 */
export type Editing =
  | { mode: "new"; cat?: string | null; voice?: VoicePassage; prefill?: string; proj?: { id: string; name: string } }
  | { mode: "edit"; item: Item }
  | null;

export function QuickEntry({
  editing,
  setEditing,
  fabHidden,
  fabAbove,
  kickBlurRef,
  onCreated,
}: {
  editing: Editing;
  setEditing: (v: Editing) => void;
  /** 多选/归类态隐藏 FAB（底部给批量操作栏让位，也防挡列表/误触）。 */
  fabHidden: boolean;
  /** Q&A 面板开着时 FAB 浮到弹窗之上（z-60 > Dialog 50——2026-10-20 用户
   *  需求「阅读 AI 解答时随时记录新东西」）；sheet 自己打开时不提（否则
   *  FAB 浮在快录面板上，挡内容又误触——原有蒙层盖住语义保持）。 */
  fabAbove?: boolean;
  /** 工具条删除/解决链摘焦点用（手势链内 blur 防 IME）——Main 侧持有 ref。 */
  kickBlurRef: React.RefObject<() => void>;
  /** 新建保存回调（2026-10-13「新增条目后始终定位到它」）——透传
   *  QuickSheet.onCreated（App 侧切视图 + 滚动高亮）。 */
  onCreated?: (id: string, cat: string | null, sent?: boolean) => void;
}) {
  const { t } = useT(); // i18n 分片 A：FAB 入口 aria/title
  const kickInput = useRef<HTMLInputElement>(null);
  // kickInput 被动聚焦哨兵（2026-09-28 用户实锤「新增→收起 sheet→删除后键盘
  // 弹」）：键盘起子隐藏 input 只服务 FAB 手势链（tap 链内 focus 才拉得起
  // IME）——sheet 卸载/删除链的 WebView 焦点回落会把它踢回焦点（真机
  // activeElement 实锤），赶上手势链尾巴 IME 就弹。哨兵统一拦截：非武装期
  // 的 kickInput 聚焦一律立即 blur（收起时的回落不弹键盘但残留焦点，删除链
  // 的回落弹键盘——都从根上消除；合法持有只在 FAB onClick 的同步 focus 窗口）。
  const kickArmedRef = useRef(false);
  useEffect(() => {
    kickBlurRef.current = () => kickInput.current?.blur();
    const h = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && t === kickInput.current && !kickArmedRef.current) t.blur();
    };
    document.addEventListener("focusin", h);
    return () => document.removeEventListener("focusin", h);
  }, []);

  // 编辑 sheet 打开广播（2026-11-07 collector_b9678ec1「编辑 sheet 起来的时候，
  // 那个元信息的 tooltip 应该隐藏」）：卡片上的 MetaInfoSpot 收到即收起悬浮层。
  useEffect(() => {
    if (editing) broadcastSheetOpen();
  }, [editing]);

  // idle 预热 QuickSheet lazy chunk（2026-11-05 collector_37572b44「第一次
  // ── QuickSheet 回调稳定化（2026-12-08 collector_831fa938 输入卡顿）──
  // QuickSheet 已 memo；这里给出稳定引用才能挡住 Main 全树重渲的连带
  // reconciliation。onCreated 来自 Main（内联闭包，每渲染新引用）——R2
  // latest-ref 壳吸收：引用恒稳、行为取最新。onSaved/onClose 只捕获稳定
  // 的 setEditing（useState setter），useCallback 即稳。
  const onCreatedRef = useRef(onCreated);
  onCreatedRef.current = onCreated;
  const stableOnCreated = useCallback(
    (id: string, cat: string | null, sent?: boolean) => onCreatedRef.current?.(id, cat, sent),
    []
  );
  const sheetOnSaved = useCallback(() => setEditing({ mode: "new" }), [setEditing]);
  const sheetOnClose = useCallback(() => setEditing(null), [setEditing]);
  // 太慢，得快点」）：QuickSheet 是 lazy 分包（百 KB 源码 + tiptap 依赖链），
  // 此前首次点 FAB 才开始下载+解析，首开等待的大头即此。挂载后空闲时预取
  // 同模块（模块缓存共享，真打开时 chunk 已就绪）——首开只剩 mount +
  // setContent，与「打开即回填」同轮把首开延迟压下去。
  useEffect(() => {
    if (!isMobileUX) return; // 桌面走 Editor 弹窗，QuickSheet 编辑路径用不到
    const warm = () => {
      // 预取 lazy chunk + 编辑路径冷预热（warmup 幂等；内部再按 idle 分拍）
      void import("@/components/quick-sheet");
      void import("@/components/quick-sheet-warmup").then((m) => m.prewarmQuickEditor());
    };
    if (typeof requestIdleCallback === "function") {
      // timeout 收到 1.5s（2026-12-10 collector_3beb9e55）：3s 兜底窗里用户
      // 常已点开条目——chunk 未就绪时首开把「下载+挂载+首次 parse」砸一起，
      // 正是「刚打开输入卡死」的形态
      const id = requestIdleCallback(warm, { timeout: 1500 });
      return () => cancelIdleCallback(id);
    }
    const timer = window.setTimeout(warm, 800);
    return () => window.clearTimeout(timer);
  }, []);

  /** 查看类弹窗开着（2026-10-24 collector_7582a56b 用户需求「弹窗出来的
   *  时候 FAB 也要有，方便快速记录」；2026-10-28 collector_a68efd75 扩成
   *  「查看通知等类似场景都要显示」——通知中心/单条通知、AI 备注、探索
   *  成果、分享/已发送预览、总结统一走 lib/fab-viewer 注册）：订阅开闭
   *  广播——FAB 提层到弹窗之上（同 fabAbove 的 ask 先例）。float = 该用
   *  右缘中点形态：静态标注的长文弹窗（总结月报 collector_4075362a）**或
   *  fab-viewer 的碰撞判定命中**（弹窗面板盖到右下 FAB 区 = 会遮住底部
   *  操作按钮，2026-10-29 collector_b60fcf91 机制化）。 */
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerFloat, setViewerFloat] = useState(false);
  useEffect(
    () =>
      onFabViewerChange(() => {
        setViewerOpen(fabViewerOpen());
        setViewerFloat(fabViewerFloat());
      }),
    []
  );

  // ── FAB 弹窗态定位（2026-10-24 collector_64824ff1 用户三轮定案终版）──
  //    ①ask 面板开着（fabAbove）或该 float 的查看弹窗：FAB 固定**屏幕右缘
  //    垂直中间**沉入（早间「可拖动悬浮球」方案被推翻——用户要的是固定
  //    位置）；点击后 sheet 叠在弹窗**之上**（quick-sheet 恒 z-70），弹窗不关。
  //    **哪些查看弹窗算 float（2026-10-29 collector_b60fcf91 机制化）**：
  //    不再逐个弹窗标注，由 fab-viewer 做几何碰撞判定——弹窗面板伸进右下
  //    FAB 占位区（长弹窗会遮住弹窗底部操作按钮，「系统通知弹窗过长 fab
  //    覆盖操作按钮」即此）就自动让位到右缘中点；居中且短、压根不撞的弹窗
  //    维持右下原位。总结月报因「全屏阅读」语义静态标注 float。
  //    ②非 float 查看类弹窗开着（viewerOpen）：右下原位仅提层，点开后
  //    sheet 叠在弹窗之上、**弹窗不关**（2026-10-29 collector_2b47b496
  //    用户实锤「按下 fab 就不应该把预览弹窗给关掉，我还要继续看」——
  //    fab-viewer 默认 keep）。
  //    两个弹窗态都禁长按语音（弹窗语境不该起语音面板）。
  const askFloat = (fabAbove || viewerFloat) && !editing;
  const noteAbove = viewerOpen && !askFloat && !editing;
  // 快录 sheet 开/退场窗内 FAB 隐身（2026-11-22 collector_f108f2b6「把编辑
  // sheet 往下拉，fab 按钮会往上跑」）：编辑态 FAB 本就压在面板底下；旧实现
  // 只在 editing 非空时压到右下，一关闭 editing 归 null 立刻按 viewerFloat
  // 跳到右缘中点——退场 300ms 动画还没结束（面板还没淡出）FAB 已经窜上去了，
  // 观感就是「跑一下再回来」。改为开态 + 退场窗（340ms，覆盖 300ms 结束动画）
  // 内 opacity-0 钉住不动，动画结束直接以最终形态出现（不再有跨位跳变）。
  // 注意退场起点编辑 panel 已开始下滑但 editing 已 null——不能只跟 editing。
  const [fabHold, setFabHold] = useState(false);
  useEffect(() => {
    if (editing) {
      setFabHold(true);
      return;
    }
    const t = window.setTimeout(() => setFabHold(false), 340);
    return () => window.clearTimeout(t);
  }, [editing]);
  const fabRef = useRef<HTMLButtonElement>(null);
  // 安全区上报（fab-viewer 的碰撞判定基准，collector_b60fcf91）：只在非
  // float 形态下量——float 后 rect 已移位，拿它当基准会自激震荡；FAB 不
  // 渲染（桌面 sm: / 多选态 fabHidden）时报 null 关闭判定。
  const askFloatRef = useRef(askFloat);
  askFloatRef.current = askFloat;
  const reportFabRef = useRef<() => void>(() => {});
  useEffect(() => {
    const report = () => {
      const el = fabRef.current;
      if (!el || askFloatRef.current) return;
      const r = el.getBoundingClientRect();
      reportFabSafeBottom(r.width > 0 ? Math.max(0, Math.round(window.innerHeight - r.bottom - 24)) : null);
    };
    reportFabRef.current = report;
    report();
    window.addEventListener("resize", report);
    return () => window.removeEventListener("resize", report);
  }, []);
  useEffect(() => {
    reportFabRef.current();
  }, [fabHidden, askFloat]);

  // ── FAB 双入口（2026-10-07 用户终案「无论 tap 还是长按，FAB 记录恒落
  //    收集箱——要切分类去 sheet 的 chip 上手动调」，推翻 10-06 的分类
  //    视图长按落当前分类）：tap = 快录 sheet；**长按** 500ms = 语音快录
  //    （豆包 streaming）。长按手势契约与卡片长按同款：位移超 10px 取消
  //    （滚动让位）、触发后吞松手 click、vibrate 触觉确认 ──
  const openNew = (cat: string | null, voice?: VoicePassage) => {
    // 查看类弹窗（AI 备注/通知/探索/预览/总结）默认 keep 不关（边看边记，
    // 收起 sheet 回来继续读，2026-10-29 collector_2b47b496）；只有显式
    // keep:false 的才会在这里被关（弹窗单显退出口）
    closeOpenFabViewer();
    if (isTouch) {
      // 武装窗口只包住同步 focus 调用（focusin 在 focus() 调用栈内同步派发）
      kickArmedRef.current = true;
      kickInput.current?.focus({ preventScroll: true });
      kickArmedRef.current = false;
    }
    // 打点（2026-10-24 collector_24935347「点 FAB 没反应」真机取证）：fabTap
    // 入口与这里各一条——用户复现时诊断面板里能看到链路断在哪一环（无
    // fab-diag = 事件根本没到 FAB；有 tap 无 openNew = 中途早退）
    logDiag("fab-diag", `openNew: 开快录 sheet（cat=${cat ?? "-"}${voice ? " voice" : ""}）`);
    setEditing({ mode: "new", cat, ...(voice ? { voice } : {}) });
  };
  const pressTimer = useRef<number>(undefined);
  const longFired = useRef(false);
  const pressXY = useRef<[number, number]>([0, 0]);
  const clearPress = () => window.clearTimeout(pressTimer.current);
  useEffect(() => clearPress, []); // 卸载兜底（长按中视图切走）
  // ── tap 改由 touchend 直接判定执行（2026-10-24 collector_24935347
  //    「有时候点 FAB 没反应，确信点到了；有时要点两次」根治方向）───
  // 此前 FAB 完全依赖浏览器补发的 click，而 Android WebView 有多路「合法
  // 吞掉 click」的场景，逐条堵不如换轨：
  //  a. **点击目标在 pointerdown→pointerup 之间移动**：ask 面板开着时 FAB
  //     提层在弹窗之上，tap 的 pointerdown 先触发面板 outside dismiss（面板
  //     无 disablePointerDismissal）→ 面板关 → fabAbove 翻转 → FAB 从
  //     bottom-6rem 掉回 bottom-1.5rem → pointerup 落在原坐标的弹窗蒙层上
  //     → click 取消/换目标，FAB 的 onClick 根本不触发（首 tap 只吃掉了
  //     面板，第二 tap 才开 sheet——swallow/data-fab 豁免只救得了「click
  //     已发出被拦」的场景，救不了「click 没合成」，故两轮未根治）；
  //  b. **fling 滚动中的首 tap 被平台当作「停滚」**：Chromium 不合成 click
  //     ——列表刚滑完立刻点 FAB 偶发没反应的来源；
  //  c. 旧实现 longFired 残留：touchcancel（系统手势/授权弹窗）/长按后语音
  //     没起来（权限被拒）的路径都不复位 longFired，下一次 tap 的 click 被
  //     fabClick 的长按守卫静默吞掉（「要点两次」的另一个独立来源）。
  // touch 事件目标锁定起始元素、恒派发——tap 在 touchend 判定（单指、未长按、
  // 位移 ≤10px）就地执行；preventDefault() 吞掉补发 mouse/click 序列（否则
  // 它们会落到刚同步挂载的 sheet 蒙层上，把刚开的 sheet 又点关）；click 路径
  // 保留给真鼠标（sm:hidden 的桌面窄窗）并用时间窗守卫幂等。
  const movedRef = useRef(false);
  const clickSupRef = useRef(0);
  const suppressClick = () => {
    clickSupRef.current = Date.now() + 400;
  };
  const voice = useMobileVoice(fabHidden || fabHold);
  const finger = useRef<number | null>(null);
  const saving = useRef(false);
  // 分类词表（`/分类` 快录语法匹配门，2026-10-19——语音转写里罕见但与
  // quick 保存语义一致）
  const [categories, setCategories] = useSetting<string[]>("categories", []);
  /** 语音面板确认保存：
   *  转写全文按 quick 保存语义入库，与 QuickSheet submit 新建路径同构
   *  （parseInput 标签/显式标题/时间识别同口径；恒收集箱——与 FAB 终案
   *  一致，要分类去卡片归类）。source = quick-voice（2026-10-07 用户需求
   *  「记录渠道要能看出是语音」——卡片 Mic 徽标）。
   *  2026-10-15 撤 hold（用户定案「立即可见」优先）：hold 队头阻塞的跨端
   *  可见性要等 AI 整理（2-10s）——「语音输入条目不能立即可见，AI 整理后
   *  才可见」的根源。改为**原文立即上网**，AI 整理完成后 finalizeVoiceEntry
   *  用普通 update 替换内容（同 id 单条目，两条 mutation 按队列顺序补发，
   *  断网照常排队；hold 语义「单 mutation」的收益让位于立即可见）。 */
  const saveVoiceItem = async (
    md: string
  ): Promise<{ id: string; meta: Record<string, unknown>; cat: string | null; sent: boolean } | null> => {
    // @ 即发送（2026-10-28 collector_ff833ffe）：语音转写里的 @ 同样消费——
    // token 剥除、shareToUid 落库、agent 派活（与 quick/Editor 保存同口径）
    const mention = resolveMentions(md);
    const mdOut = mention.stripped;
    // 成功 @ = 发送物，跳过时间识别（2026-10-29 collector_6556ca0d「如果成功
    // @ 了用户，那就不要识别时间了」）——语音口述归一的「发送给 edan 明天3点
    // 开会」正是主场景：消息里的时间是内容，不是自己的提醒（不写 dueAt、
    // 不归「提醒」，与 QuickWhen 装饰短路同口径）
    const sent = mentionSent(mention);
    // `/分类` 快录语法同口径（语音场景罕见但语义一致）；词表空则 token 普通文本
    const { title, body, tags, category: inlineCat, newCats, askSearch: askTok, exploreNow: exploreTok, loop, projectPush, defer } = parseInput(
      mdOut,
      categories,
      undefined,
      // `》公共收集箱名` 推送 token（2026-11-14 collector_12346555）：主窗
      // roster 订阅常驻（Main 挂 useProjects），语音口述「右书名号桶名 …」
      // 同权推送；2026-11-20 频道化——名单只含我可推的频道（pushable，圈外
      // 频道名不命中 = token 留正文）
      pushableProjectNames()
    );
    // 推送目标行（loop 互斥——命令语境的 `》`归 loop 的 cwd 域）。文本
    // `》token` 显式命中优先（改投他桶的表达）；否则 editing.proj 兜底
    //（2026-11-20 collector_51c14bdd：公共项目组头直加不再预填 token——
    // 隐式落点，保存即落桶；无效 token 按既定纪律当普通文本，落点回到
    // 上下文目标）
    const projRow: Project | null =
      !loop && projectPush
        ? pushableProjects().find((x) => x.name === projectPush) ?? null
        : !loop && editing?.mode === "new" && editing.proj
          ? editing.proj
          : null;
    // @ 消费的有效值（`/loop` 命中时判空——互斥让位，collector_8ed05682；
    // `》桶` 推送同让位——桶是显式敲的落点，一次只触发一种）
    const men = loop || projRow
      ? { stripped: "", shareToUid: null, agent: null, agentIntent: false, selfTok: null, consumed: [] }
      : mention;
    if (!title && !body.trim()) return null;
    const dueMeta = sent || loop || projRow ? undefined : resolveDueMeta(mdOut, undefined);
    // 落点（resolveNewCat）：手敲 token > 收集箱 >（remindAutoCat 开关开时）
    // 带日期自动归「提醒」——2026-11-14 起开关默认关
    const cat = resolveNewCat(loop ? SCHEDULE_CAT : inlineCat, null, loop ? null : dueMeta?.dueAt);
    // `+新分类` 声明：词表追加（函数式合并最新值，幂等并集）
    if (newCats.length) setCategories((prev) => [...new Set([...prev, ...newCats])]);
    // 归入疑问 = 联网选择留档（2026-10-27 collector_73102211：语音无提示行
    // 开关，`/疑问 联网` 参数词是唯一显式通道，token 意图直接落库）
    const askMeta = cat.category === ASK_CATEGORY ? askOptsMeta(askTok) : {};
    // 立即探索同口径（2026-11-02 collector_269f99a5）：语音口述 `/探索 现在`
    // = 保存即触发派发
    const expMeta = cat.category === EXPLORE_CAT && exploreTok ? exploreNowMeta() : {};
    // `/定时` 显式触发（2026-11-02，语音口述同权）：归类 SCHEDULE_CAT 后 schedule 化。
    // @ **人类收件人** = 纯消息，不登记定时（2026-11-12 collector_402c201a
    // 「我 @ 成员的时候，就不要登记为定时任务了」）：`>` 延后 token / `/定时`
    // 触发词在 @ 成员语境全部让位——消息就是消息；@agent 派活保持定时意图
    //（share.ts dispatchAgent 的 scheduleIntentOf 分流，本分支不拦）
    // `/loop <interval> <prompt>`（2026-11-14 collector_8ed05682）：语音口述同权
    // ——命中即登记 interval 循环并互斥（一次只触发一种，详见 lib/loop-command.ts）
    // `~HH:MM`（2026-11-21）：从原始输入解析（body 剥 token 后扫不到；语音
    // 路径无编辑器高亮可点，无取消集）
    const delayTok = parseDelayToken(mdOut);
    const sched = loop
      ? loopScheduleFields(loop)
      : (!men.shareToUid || isAgentShare(men.shareToUid)) &&
          (delayTok || cat.category === SCHEDULE_CAT)
        ? scheduleFieldsFor(title, body, undefined, delayTok)
        : null;
    const meta = {
      // `/定时`：时间进 metadata.schedule，顶层 dueAt 不写（同 quick 口径）
      ...(cat.category === SCHEDULE_CAT ? {} : (dueMeta ?? {})),
      ...(sched?.schedule ? { schedule: sched.schedule } : {}),
      // `/稍后`（2026-11-17 collector_2540a4e9）：语音口述同权——只入收集库
      // 不被路由器自动分拣（只认 token 本身，定时取消在卡片徽标/菜单里设）
      ...(defer && !men.shareToUid && !projRow ? deferKeys(null) : {}),
      ...cat.meta,
      ...askMeta,
      ...expMeta,
      // 发送时刻留档（2026-10-28 collector_1b50cca5）：「已发送」视图时间轴
      ...(men.shareToUid && { sharedAt: Date.now() }),
      // `》桶` 推送键（2026-11-14 collector_12346555）：__team__ 哨兵 +
      // metadata.project 指桶；语音路径本就不写 dueAt/todo（dueMeta 已跳过），
      // 推送物天然不带个人标志
      ...(projRow && { project: projRow.id, projectName: projRow.name }),
    } as Record<string, unknown>;
    const id = newItemId();
    const ops = db.tx.items[id].update({
      title, // 只在显式 # 标题时有值
      body,
      tags,
      ...(cat.category && { category: cat.category }),
      // 发送即脱离「提醒」分类（2026-10-30 collector_9b609c7e）：语音转写里
      // `/提醒` token 与 @ 同现 = 发送优先（同 tm3Uixlh `/待办` 先例）；
      // `》桶` 推送同纪律（桶条目不在我的提醒体系弹响）
      ...((men.shareToUid || men.agent || projRow) && cat.category === REMIND_CAT && { category: null }),
      ...(men.shareToUid && { shareToUid: men.shareToUid }),
      ...(projRow && { shareToUid: TEAM }),
      source: sched?.source ?? "quick-voice",
      metadata: meta,
      // 布尔初值必带（2026-10-14「新增条目列表看不到」：NULL 行被已处理懒
      // 订阅 where resolved:0 滤掉）
      // 归属（2026-10-25 多用户）：member 行级写权限按 ownerUid 判定
      ...(myUid() && { ownerUid: myUid()! }),
      resolved: false,
      archived: false,
      createdAt: Date.now(),
    });
    await db.transact(ops);
    // @agent 派活（2026-10-28 @ 即发送补齐：语音转写 @ 别名同派——对新建
    // 条目派活，fire-and-forget 不阻塞语音收尾）；发送语义 toast（同 Editor）
    if (men.agent || men.agentIntent)
      void dispatchAgent({ id, title, body, source: "quick-voice", metadata: meta }, men.agent);
    if (projRow) {
      // `》桶` 推送 toast（2026-11-14）：点名落桶
      toast.success(t("projects.pushed", { name: projRow.name }));
    } else if (men.shareToUid) {
      toast.success(men.shareToUid === TEAM ? t("ed.share.teamSent") : t("ed.share.sent"));
      // 收件人语言译文（collector_9a370f44）：语音路径同样补齐翻译触发
      void import("@/features/items/share-team-tr")
        .then((m) => m.translateForShare(
          { id, title, body, metadata: meta },
          men.shareToUid!
        ))
        .catch(() => {});
    }
    return { id, meta, cat: cat.category, sent: !!men.shareToUid };
  };
  /** 整理后替换（原 finalizeHold 改写，2026-10-15 随撤 hold 改普通 update）：
   *  尾包全量 → AI 整理 → 同 id update 替换内容（成功带 voiceFix——整理无
   *  变化记 noop（卡片徽标绿色）；失败带 voiceFixErr）。update 只送内容字段
   *  ——行已存在（原文先上网），不会洗 resolved/archived 等状态。 */
  const finalizeVoiceEntry = async (
    saved: { id: string; meta: Record<string, unknown>; cat: string | null },
    text: string,
    at: number
  ) => {
    let fixed: string | null = null;
    let ms: number | null = null;
    let errMsg: string | null = null;
    let msgKey: string | undefined;
    if (voiceFixEnabled()) {
      toast(tCurrent("vf.working"), { duration: 2600 });
      const t0 = Date.now();
      try {
        // 直等 fetch 自身的 32s AbortSignal 兜底（2026-11-11 collector_0c70a792
        // 「AI 整理显叉号」：旧 10s 竞速是「整理先行」时代的遗产——条目已先
        // 入库，整理纯后台，竞速只在 >10s 时把成功结果丢弃+显叉号（OpenRouter
        // p99 偶发 10-30s 是常态，voiceLog 也有 6.5s 成功案例；quick-sheet 二次
        // 整理路径本就无竞速）。慢响应晚到照样应用，失败只剩真错误）
        const out = await fixTranscript(text);
        if (out && isPlausibleFix(text, out)) fixed = out;
        else msgKey = "ui.voiceRejected";
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/abort|timeout/i.test(msg)) msgKey = "ui.voiceTimeout";
        else errMsg = msg;
      }
      ms = Date.now() - t0;
    }
    if (fixed) {
      // 整理后文本重解析带词表（token 再剥一次——fixed 是含 token 原文的
      // 改写；2026-10-28 collector_cd06a0c2 起语音链路的 @ 来自口述归一，
      // AI 输出的字面 @ 同样不留在正文）
      const fixedClean = resolveMentions(fixed).stripped;
      const { title, body, tags } = parseInput(fixedClean, categories);
      const noop = fixed === text;
      db.transact(
        db.tx.items[saved.id].update({
          title,
          body,
          tags,
          ...(saved.cat && { category: saved.cat }),
          metadata: { ...saved.meta, voiceFix: { at: Date.now(), ...(noop ? { noop: true } : {}) } },
        })
      );
      appendVoiceLog({ at, raw: text, ai: noop ? null : fixed, final: fixed, path: "direct", ms, itemId: saved.id });
      toast.success(noop ? tCurrent("ui.voiceClean") : tCurrent("ui.voiceFixed"), { duration: 2000 });
    } else {
      if (errMsg || msgKey) void db.transact(db.tx.items[saved.id].update({
        metadata: { ...saved.meta, voiceFixErr: { ...(msgKey ? { msgKey, msg: tCurrent(msgKey) } : { msg: errMsg }), at: Date.now() } },
      }));
      appendVoiceLog({ at, raw: text, ai: null, final: text, path: "direct", ms, itemId: saved.id });
      toast.success(tCurrent("ui.voiceSaved"), { duration: 2000 });
    }
  };
  // 用尾包全文一次性解析并写库，避免关闭 AI 整理时丢掉最后几个字，
  // 也避免在识别还会修正收件人时就派发。AI 整理仍在保存后异步执行。
  const storeVoice = async ({ text, raw, at }: VoicePassage) => {
    if (saving.current) return;
    saving.current = true;
    primeVoiceAudio();
    const saved = await saveVoiceItem(text).catch(() => null);
    saving.current = false;
    if (!saved) {
      toast.error(t("vo.saveFailed"));
      return;
    }
    voice.cancel();
    playSavedChime();
    onCreated?.(saved.id, saved.cat, saved.sent);
    if (raw === text) await finalizeVoiceEntry(saved, text, at);
    else appendVoiceLog({ at, raw, final: text, ai: null, path: "edit", ms: null, itemId: saved.id });
  };
  const fabLongPress = (e: React.TouchEvent) => {
    if (e.touches.length !== 1 || voice.state) return;
    const touch = e.changedTouches[0];
    finger.current = touch.identifier;
    longFired.current = false;
    movedRef.current = false;
    pressXY.current = [touch.clientX, touch.clientY];
    clearPress();
    // 弹窗态（ask 右缘中点 / AI 备注提层）：不武装长按语音——弹窗语境
    // 不该起语音面板，tap 照常走 touchend 判定开快录
    if (askFloat || noteAbove) return;
    pressTimer.current = window.setTimeout(() => {
      if (!fabRef.current || document.hidden) return;
      longFired.current = true;
      hapticRamp();
      voice.start();
    }, 500);
  };
  const fabTouchMove = (e: React.TouchEvent) => {
    const touch = Array.from(e.changedTouches).find(t => t.identifier === finger.current);
    if (!touch) return;
    if (longFired.current) return;
    const [sx, sy] = pressXY.current;
    if (Math.hypot(touch.clientX - sx, touch.clientY - sy) > 10) {
      movedRef.current = true; // 滚动让位（touchend 不再当 tap）
      clearPress();
    }
  };
  const fabTouchEnd = (e: React.TouchEvent) => {
    const touch = Array.from(e.changedTouches).find(t => t.identifier === finger.current);
    if (!touch) return;
    finger.current = null;
    clearPress();
    if (longFired.current) {
      longFired.current = false;
      suppressClick();
      hapticStop();
      if (e.cancelable) e.preventDefault();
      return;
    }
    // 常态 tap：单指、未移动 → 就地开快录（不依赖浏览器补发 click——见
    // movedRef 注释的 a/b/c 三场景）。preventDefault 吞补发 mouse/click，
    // 防它们落到刚同步挂载的 sheet 蒙层上把 sheet 又点关。
    if (!movedRef.current && e.touches.length === 0) {
      suppressClick();
      e.preventDefault();
      fabTap("touch");
      return;
    }
  };
  const fabTouchCancel = () => {
    clearPress();
    finger.current = null;
    longFired.current = false;
    suppressClick();
    hapticStop();
  };
  const fabTap = (src: string) => {
    if (voice.state) return;
    // 点击轻震（2026-10-24 collector_2500eb9b「fab 点击的时候加一个短的轻震」
    // ——同长按归类 12ms 量级的轻触觉；系统关震动/不支持静默，桌面 web 无感）
    try {
      navigator.vibrate?.(10);
    } catch {}
    logDiag("fab-diag", `${src}: tap -> openNew（askFloat=${askFloat ? 1 : 0}）`);
    openNew(null);
  };
  /** 鼠标 click 路径（触屏 tap 已在 touchend 处理并吞掉补发 click——这里
   *  只服务真鼠标；时间窗守卫幂等防双开）。 */
  const fabClick = () => {
    if (Date.now() < clickSupRef.current) {
      logDiag("fab-diag", "click: 已被 touch 处理（守卫吞掉）");
      return;
    }
    fabTap("click");
  };

  return (
    <>
      {/* 移动端：右下角 FAB 唤起快录（顶栏新建按钮 sm 起才显示）。点击先聚焦
          隐藏 input（手势链内拉起键盘，见 kickInput 注释），再开 sheet。
          多选态隐藏（底部要给批量操作栏让位，也防挡列表/误触）。
          tap 恒收集箱开 sheet——**触屏 tap 在 touchend 直接判定执行**（不再
          等浏览器补发 click，见 movedRef 注释的三场景）；长按 500ms 开启免提语音面板。
          ask 面板开着 = 右缘中点固定位、AI 备注开着 = 原右下
          提层（见 askFloat/noteAbove 注释）。 */}
      {!fabHidden && (
        <button
          ref={fabRef}
          type="button"
          aria-label={askFloat ? t("fab.new.beside") : t("fab.new.voice")}
          aria-hidden={fabHold || undefined}
          title={askFloat ? t("fab.new") : t("fab.new.title")}
          data-fab // swallow 豁免标记（弹窗关闭吞 click 的拦截器放行 FAB，2026-10-24 collector_2500eb9b）
          onClick={fabClick}
          onTouchStart={fabLongPress}
          onTouchMove={fabTouchMove}
          onTouchEnd={fabTouchEnd}
          onTouchCancel={fabTouchCancel}
          className={cn(
            "fixed right-4 bottom-[calc(1.5rem+env(safe-area-inset-bottom))] z-40 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xl transition-[transform,opacity] active:scale-90 sm:hidden [-webkit-touch-callout:none]",
            // ask 面板开着（2026-10-24 collector_64824ff1 + collector_75149597
            // 终版）：FAB 在**屏幕右缘垂直中间**并**贴边沉入 40%**（悬浮球
            // 「隐入屏幕深度」同款观感——用户两轮定案「放屏幕右缘中间」+
            // 「隐入屏幕右缘」：right-0 贴物理边 + translate-x 40% 沉入、露
            // 出左侧大半可点），提层 z-60 在弹窗之上，轻点开快录且 sheet 叠
            // 弹窗上（quick-sheet 恒 z-70）不关弹窗
            askFloat && "z-[60] top-[calc(50svh-3.5rem)] bottom-auto right-0 translate-x-[40%]",
            // 查看类弹窗开着（同日用户明示「AI 备注的 fab 维持原来的右下
            // 不变」）：仅提层可见，原位原形态；点击 sheet 叠上、弹窗不关
            // （2026-10-29 collector_2b47b496）
            noteAbove && "z-[60]",
            "touch-none select-none",
            // sheet 开/退场窗内隐身（见 fabHold 注释）——透明体不留命中面
            fabHold && "pointer-events-none opacity-0"
          )}
        >
          <Plus className="pointer-events-none size-6" />
        </button>
      )}
      {/* 键盘起子（不能 display:none——不可聚焦；透明 0 尺寸占位即可）。
          ⚠️ 必须 fixed：absolute 挂 DOM 尾部时，Android WebView 在 IME 弹出时
          会对焦点元素做可见性滚动（preventScroll 拦不住系统这层）→ 列表被
          滚到底部（2026-09-27 真机实锤「点 FAB 列表滚到底」）。fixed 元素
          恒在视口内，系统无需滚动。 */}
      <input ref={kickInput} aria-hidden tabIndex={-1} autoComplete="off"
        className="pointer-events-none fixed left-0 top-0 size-0 opacity-0" />

      {!fabHidden && !askFloat && !noteAbove && isMobileUX && navigator.mediaDevices && (
        <button type="button" aria-label={t("vo.title")} data-voice-record
          aria-hidden={fabHold || undefined}
          className={cn("fixed right-20 bottom-[calc(1.875rem+env(safe-area-inset-bottom))] z-40 flex size-11 items-center justify-center rounded-full bg-popover text-foreground shadow-md transition-[transform,opacity] active:scale-95 motion-reduce:transition-none sm:hidden",
            fabHold && "pointer-events-none opacity-0")}
          onClick={voice.start}><Mic className="size-5" /></button>
      )}
      <VoiceSheet voice={voice} onConfirm={storeVoice} onExpand={isMobileUX ? ({ at, raw, text }) => {
        voice.cancel();
        openNew(null, { at, raw, text });
      } : undefined} />

      {/* 录入/编辑：桌面新建 = QuickCapture，桌面编辑 = 条目编辑器；移动端 = 底部弹出 quick 式单框
          （单例 editor setContent 切换，勿加 key 重挂——实例更替有事务竞争）。
          2026-10-22（collector_9dd0b241「web 对齐桌面」）：sheet/弹窗按设备
          形态分流（isMobileUX）——桌面 Chrome 触屏/窄窗仍是 Editor 弹窗，
          isTouch 只管 hover 视觉降级 */}
      {isMobileUX ? (
        <Suspense fallback={null}>
          <QuickSheet
            editing={editing}
            onSaved={sheetOnSaved}
            onCreated={stableOnCreated}
            onClose={sheetOnClose}
          />
        </Suspense>
      ) : (
        <Editor
          key={editing ? (editing.mode === "edit" ? `edit:${editing.item.id}` : "new") : "closed"}
          editing={editing}
          onClose={sheetOnClose}
          onCreated={stableOnCreated}
        />
      )}
    </>
  );
}
