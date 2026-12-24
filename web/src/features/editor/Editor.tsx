import { FormatBar } from "./FormatBar";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import "./item-editor.css";
import { saveDirectProject } from "@/features/items/share";
import { DirectProject } from "@/components/direct-project";
import { canDirect } from "@/lib/direct-project";
import type { Editing } from "@/features/main/QuickEntry";
import { lazy, memo, Suspense, useEffect, useRef, useState } from "react";
import { useEditorState, type Editor as TiptapEditor } from "@tiptap/react";
import { Bot, Check, PictureInPicture2, SquarePen, Send, Trash2, Undo2 } from "lucide-react";
import { db, isDesktop, isIOSApp, type Item } from "@/lib/realtime";
import { isOthersItem, dispatchAgent, TEAM, recallShare } from "@/features/items/share";
import { editMetaDelta, queueMetaPatch } from "@/lib/meta-patch";
import { openSharedAgent } from "@/features/items/shared-agent";
import { isSentItem } from "@/features/items/sent";
import { shareUpdateMeta } from "@/features/items/share-update";
import { resolveMentions, hasMentionIntent, mentionSent } from "@/features/items/mention-targets";
import { cancelledMentionTokens } from "@/lib/quick-mention";
import { toast } from "sonner";
import { TranslationBlock } from "./translation-block";
import { AgentBadge } from "@/components/agent-badge";
import { allTasksDone, dropPersonalOnShare, isTodoItem, taskListExcerpt, toTaskListBody, toTodayTaskBody } from "@/lib/task-list";
import { logDiag } from "@/lib/diag";
import { useT } from "@/i18n";
import { cn } from "@unified-service/ui/lib/utils";
import { TODO_CAT, REMIND_CAT, EXPLORE_CAT, SCHEDULE_CAT, remindCatOnEdit } from "@/lib/cats";
import { serializeKey, prettyKey, quickKeysById, useQuickKeysId } from "@/lib/quick-keys";
import { composeInitial, getMd } from "@/components/quick-sheet-utils";
import { materializeBlobImages } from "@/lib/editor-images";
import { parseInput, resolveNewCat } from "@/lib/quick-parse";
import { withDeferKeys } from "@/lib/defer";
// 「交给路由 Agent」显式开关的键（2026-12-13 collector_4d4fcfc4：默认关 =
// 所有记录只进收集箱，路由 Agent 不自动分拣；开 = routeNow 置位，SSE 秒级
// 唤醒路由巡检立即分拣）
import { routeNowOf, withRouteNowKeys } from "@/lib/route-now";
import { parseDelayToken } from "@/lib/schedule-intent";
import { cancelledDelayOf } from "@/lib/delay-deco";
import { pushableProjectNames, pushableProjects, type Project } from "@/features/items/projects";
import { PushSuggestBar } from "@/components/push-suggest-bar";
import { noteCatUsed } from "@/lib/cat-suggest";
import { ASK_CATEGORY, askOptsMeta, askSearchOf } from "@/lib/ask";
import { exploreNowMeta } from "@/lib/explore";
import { resolveDueMeta } from "@/lib/when-parse";
import { displayItemId } from "@/lib/item-id";
import { voiceEditedMeta } from "@/lib/voice-fix";
import { useSetting } from "@/lib/settings";
import { AiNoteBlock } from "@/components/ai-note-block";
import { ClaimSessionRow } from "@/components/session-id-row";
import { AgentAnswerBlock } from "@/components/agent-answer-block";
import { CatHintBar } from "@/components/cat-hint-bar";
import { TaskExecutionFields, useProjectExecution } from "@/components/agent-execution";
import { RouteAgentRow } from "@/components/route-agent-row";
import { MentionSuggestBar } from "@/components/mention-suggest";
import { MentionHintBar } from "@/components/mention-hint-bar";
import { cancelledWhenOf } from "@/lib/quick-extensions";
import { CopyButton } from "@/components/card-blocks";
import { confirmAndDelete, openLocalPath, resolveCleared } from "@/features/items/actions";
import { openShareMenu } from "@/features/items/share";
import { Button } from "@unified-service/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@unified-service/ui/components/dialog";
import { Kbd } from "@unified-service/ui/components/kbd";

// ─── MdEditor 加载骨架（lazy chunk 首拉期间）───
// 与编辑器同容器同内边距。2026-09-28 用户反馈「首开闪一下」：短骨架撑不起
// 弹窗高度，chunk 就绪切换时弹窗高度跳变 = 闪。占位做长（贴近编辑器常见内
// 容高度），弹窗高度首开即稳定，切换只是骨架线变文本。
function MdEditorSkeleton() {
  const { t } = useT();
  return (
    <div className="flex min-h-64 flex-col gap-2.5 px-4 py-3" aria-busy="true">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span className="size-3 animate-spin rounded-full border-2 border-muted-foreground/40 border-t-transparent" />
        {t("ed.loading")}
      </div>
      <div className="h-3.5 w-2/3 animate-pulse rounded bg-muted" />
      <div className="h-3.5 w-full animate-pulse rounded bg-muted" />
      <div className="h-3.5 w-full animate-pulse rounded bg-muted" />
      <div className="h-3.5 w-4/5 animate-pulse rounded bg-muted" />
      <div className="h-3.5 w-full animate-pulse rounded bg-muted" />
      <div className="h-3.5 w-3/5 animate-pulse rounded bg-muted" />
      <div className="h-3.5 w-full animate-pulse rounded bg-muted" />
      <div className="h-3.5 w-1/2 animate-pulse rounded bg-muted" />
    </div>
  );
}

const QuickCapture = lazy(() => import("@/components/quick-capture").then(m => ({ default: m.QuickCapture })));

// 主窗新建与独立 Quick 窗共用录入和提交。这里只负责弹窗及已有条目的编辑。
export const Editor = memo(function Editor({ editing, onClose, onCreated }: {
  editing: Editing;
  onClose: () => void;
  onCreated?: (id: string, cat: string | null, sent?: boolean) => void;
}) {
  const { t } = useT();
  if (!editing) return null;
  if (editing.mode === "edit") return <ItemEditor item={editing.item} onClose={onClose} />;
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent showCloseButton={false} initialFocus={false} finalFocus={false}
        className="max-w-2xl rounded-[18px] border-0 p-0">
        <DialogTitle className="sr-only">{t("ed.title.new")}</DialogTitle>
        <Suspense fallback={<MdEditorSkeleton />}>
          <QuickCapture main={{ editing, onClose, onCreated }} />
        </Suspense>
      </DialogContent>
    </Dialog>
  );
});

function ItemEditor({ item, onClose }: { item: Item; onClose: () => void }) {
  const { t } = useT();
  /** 关闭收尾：摘焦点钉 body（2026-09-28 web 实锤「保存后焦点落 logo 圈
   *  outline」）——finalFocus=false 挡掉 Base UI 的还原，这里再兜底把焦点
   *  从弹窗内元素摘走（卸载后焦点丢给 body，不残留到 header 控件） */
  const closeEditor = () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    onClose();
  };
  /** 归入疑问时的联网选择（2026-10-27 collector_05fa4c36 用户定案：默认
   *  不联网，分类提示行可开——AskSearchRow 由 CatHintBar 渲染，保存时并入
   *  metadata.askOpts）。每次打开重置为「不联网」/条目留档。 */
  const [askSearch, setAskSearch] = useState(false);
  /** 归入探索时的立即触发选择（2026-11-02 collector_269f99a5：默认关，
   *  CatHintBar 的 `/探索` 提示行可开，保存时写 explore.status=requested）；
   *  编辑态 chip 恒 null（只 token 路径），已归类条目的触发入口是徽标。 */
  const [exploreNow, setExploreNow] = useState(false);
  /** 「交给路由 Agent」显式开关（2026-12-13 collector_4d4fcfc4：默认关；开 =
   *  保存写 metadata.routeNow，路由器 SSE 秒级唤醒巡检立即分拣）。touched
   *  标记驱动写库：编辑态只有拨过才碰键（off = 真解除），没碰原样保留。 */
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
  useEffect(() => {
    setAskSearch(askSearchOf(item));
    setExploreNow(false);
    // 「交给路由 Agent」开关：编辑态显示条目现状，新建从「关」起；touched
    // 一并复位（没拨过就不碰键）
    setDirect("");
    execution.reset(item.metadata);
    setRouteNow(routeNowOf(item.metadata));
    setRouteTouched(false);
  }, [item]);
  // 分类词表（`/分类` 快录语法匹配门，2026-10-19）——2026-10-22 起编辑弹窗
  // 也挂 QuickCat 装饰（用户需求「编辑条目这边也要能支持分类高亮」），
  // 高亮/提示行/保存提取三层同开（quick 同款一致性）。ref 供静态 extensions
  // 闭包读最新
  const [categories, setCategories] = useSetting<string[]>("categories", []);
  const catsRef = useRef(categories);
  catsRef.current = categories;
  // 编辑器实例（onReady 存，CatHintBar 数据源）；MdEditor 跨弹窗开关复用，
  // 实例只在首挂载来一次
  const [ed, setEd] = useState<TiptapEditor | null>(null);
  // 点击取消 @ 高亮（2026-11-02 collector_77003df4）后保存/发送按钮文案跟随：
  // 取消走 meta 空事务不触发 onChange（md 不变），从编辑器活取取消集 + 派生
  // key 触发重渲（key 稳定——无关事务不重渲，@tiptap/react 已随 MentionHintBar
  // 在本 chunk）
  const mentionCancelKey = useEditorState({
    editor: ed,
    selector: ({ editor: e }) => {
      const set = cancelledMentionTokens(e);
      return set && set.size ? [...set].sort().join(" ") : "";
    },
  });
  // MdEditor chunk 自管理门（渲染处注释详述）：快路径零 loading、慢路径
  // loading 保底 500ms。Editor 按 key remount，import() 有模块缓存后
  // 数十毫秒内 resolve，每次打开都走快路径。
  const [mod, setMod] = useState<typeof import("@/components/md-editor") | null>(null);
  useEffect(() => {
    let alive = true;
    const t0 = performance.now();
    void import("@/components/md-editor").then((m) => {
      if (!alive) return;
      const elapsed = performance.now() - t0;
      const wait = elapsed < 120 ? 0 : Math.max(0, 500 - elapsed);
      setTimeout(() => alive && setMod(m), wait);
    });
    return () => {
      alive = false;
    };
  }, []);
  // 编辑弹窗保存键与 quick 弹窗同步（云端偏好 quickKeys，2026-09-27 用户需求）
  const [editorKeysId] = useQuickKeysId();
  const editorKeys = quickKeysById(editorKeysId);
  const [md, setMd] = useState(() => composeInitial(item));
  // 收件只读判定（2026-10-25 多用户）：别人发给我的条目——编辑器只读
  //（保存/删除/发送隐藏，底部「发给 Agent」替代）；admin 全权、
  // ownerUid=null 的存量行对 user 也是「别人的」（主人条目），口径同
  // share.ts 的 isOthersItem
  const readOnlyShared = isOthersItem(item);
  const writing = !readOnlyShared;
  const [source, setSource] = useState(false);
  const flipMode = () => {
    if (!ed || ed.isDestroyed || ed.view.composing) return;
    setSource(!source);
    if (source) requestAnimationFrame(() => !ed.isDestroyed && ed.commands.focus());
  };
  useEffect(() => {
    setSource(false);
    setMd(composeInitial(item)); // 切换编辑目标重填（单框）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);
  const mdRef = useRef(md);
  mdRef.current = md;
  const updateText = (value: string) => {
    mdRef.current = value;
    setMd(value);
  };
  /** submit(state)（2026-10-20 修「标记已解决不生效」）：底部「标记已解决/
   * 撤销已解决」按钮此前直接 transact 状态字段——弹窗还开着，编辑中的内容
   * 没保存、窗口也不关，用户感知「点了没反应」。改为走同一条保存链路：
   * 内容字段 + 状态字段一起写 + 关窗。resolve 口径对齐 actions.resolveItem
   *（清进行中归属）；reopen 对齐 reopenItem（只翻回状态）。 */
  const submit = async (state?: "resolve" | "reopen", keepOpen = false) => {
    if (saving.current) return;
    saving.current = true;
    try { await saveRecord(state, keepOpen); } finally { saving.current = false; }
  };
  const saveRecord = async (state?: "resolve" | "reopen", keepOpen = false) => {
    // 保存前物化 blob: 占位图（2026-11-14 collector_5d8e5f4d：主编辑弹窗与
    // quick 同病——in-flight 上传窗口里保存 = 死 blob: URL 落库 + 上传好的
    // URL 无人认领）。物化的 transaction 触发 onChange→setMd 是异步 state，
    // 后续判定全用局部 mdNow（编辑器直读），并回写 state 对齐
    let mdNow = mdRef.current;
    if (ed && !ed.isDestroyed) {
      // 源码与未编辑的旧条目保留原文，图片物化改变文档时才重新序列化。
      const before = ed.state.doc;
      await materializeBlobImages(ed, { itemId: item?.id ?? undefined });
      mdNow = !writing || before !== ed.state.doc ? getMd(ed) : mdRef.current;
      if (mdNow !== md) setMd(mdNow);
    }
    // 内容未变不落内容字段（2026-10-28 review 轮实锤）：compose 拼的
    // `# title\n\nbody` 经 parseInput 剥 heading 行保留空行——「打开→不改
    // →保存/发送」每次给 body 垫一个前导换行（autoSpacing 空格同理被被动
    // 应用）；@发送四连修③的发送前落盘把它放大成高频（用户不改内容点发送
    // 也洗库）。md 与 compose 快照全等 = 无编辑意图：纯保存直接收尾，状态
    // 动作（resolve/reopen）只写状态字段不动 title/body/tags。
    // @ 即发送（2026-10-28 collector_ff833ffe 用户定案「我 @ 就是要发的意思」）：
    // 有效 @ 在保存时消费——已消费 token 从正文剥除（发送指令不进内容）、
    // shareToUid 随保存落库、agent 走 dispatchAgent 派活；@自己已被名单
    // 分类排除（提示行点名，见 MentionHintBar）。剥离后的文本才进 parseInput
    // /dueAt 链——token 不进标题/标签/时间识别。
    const mention = resolveMentions(mdNow, cancelledMentionTokens(ed));
    const mdOut = mention.stripped;
    // unchanged 判定前置消费：有 @ 消费必然要写库（shareToUid + 剥离后的
    // 正文），不算「无编辑意图」（mentionSent = 成功 @ 单点口径，保存跳过
    // 时间识别同款，2026-10-29 collector_6556ca0d）
    const consumed = mentionSent(mention);
    const unchanged = !consumed && mdNow === composeInitial(item);
    if (unchanged && !direct && !state && !routeTouched && !execution.value) {
      if (!keepOpen) closeEditor();
      return;
    }
    //（早退条件含 routeTouched，2026-12-13 collector_4d4fcfc4：「交给路由
    // Agent」开关拨过 = 有编辑意图——内容未变也要落 metadata 的显式两态，
    // 否则拨 off 摘键被早退吞掉（实测实锤：内容+开关同改能摘、纯开关保存
    // 无声无息））
    // `/分类` 快录语法（2026-10-22 编辑态放开——装饰已挂，保存同步生效）：
    // 编辑保存生效 token 附带 category（无 token 不带该字段，原分类保留）；
    // 取消集合（编辑器点击取消）与 quick 同语义。`/待办`（2026-10-28）同接
    const { title, body: bodyIn, tags, category: inlineCat, newCats, askSearch: askTok, exploreNow: exploreTok, todo: todoTok, today: todayTok, loop, projectPush, defer } = parseInput(
      mdOut,
      categories,
      // skip = 分类取消集 ∪ 推送取消集（QuickCat/QuickPush 点击取消，名字
      // 空间独立无冲突——两个 storage 并集传下去）
      new Set([
        ...(ed?.storage as { quickCat?: { cancelled?: Set<string> } } | undefined)?.quickCat?.cancelled ?? [],
        ...(ed?.storage as { quickPush?: { cancelled?: Set<string> } } | undefined)?.quickPush?.cancelled ?? [],
      ]),
      // `》公共收集箱名` 推送 token（2026-11-14 collector_12346555）：主窗
      // roster 订阅常驻（Main 挂 useProjects）——编辑/新建都解析（编辑 =
      // 推送表达，@ 即发送同款）；名字精确命中可推频道（pushable）才构成
      // 推送，未命中/圈外频道留正文（2026-11-20 频道化）
      pushableProjectNames()
    );
    const projRow: Project | null =
      !loop && projectPush
        ? pushableProjects().find((x) => x.name === projectPush) ?? null
        : null;
    // `/待办` 形式转换（2026-11-20 collector_6b3b3302「纯无序列表的条目归属或
    // 转成待办后，要变成待办列表的形式」）：todoTok 打标记的同时纯列表正文 →
    // `- [ ] ` 待办列表语法（toTaskListBody 幂等）——只打标记不转形式时卡片无
    // checkbox、待办浮窗（taskListExcerpt 口径）不认，是悬浮错位事故根因；
    // 与右键转待办（setTodo）/quick `/待办`（quick-sheet）同因同修。@发送/
    // 派活（consumed）与推桶（projRow）让位——交代出去的条目发送即脱待办
    // 标记，转了也白转还改了对方看到的内容。`/今日`（2026-11-21
    // collector_019f9b06）走 toTodayTaskBody——同日 collector_59013acb 定案
    // 收敛为与 toTaskListBody 同语义：只有列表行转 checkbox，纯文本不包
    const body =
      todoTok && !consumed && !projRow
        ? todayTok
          ? toTodayTaskBody(bodyIn)
          : toTaskListBody(bodyIn)
        : bodyIn;
    if (!title && !bodyIn.trim()) {
      // 空 = 直接关（keepOpen 的发送路径不关窗，继续走发送）
      if (!keepOpen) closeEditor();
      return;
    }
    // `+新分类` 声明：词表追加（函数式合并最新值，幂等并集；新建/编辑同接）
    if (direct) {
      const destination = inlineCat;
      if (state || consumed || projRow || projectPush || loop || todoTok || defer ||
          destination === ASK_CATEGORY || destination === EXPLORE_CAT || destination === SCHEDULE_CAT ||
          parseDelayToken(mdOut, undefined, cancelledDelayOf(ed))) {
        toast.error(t("run.conflict"));
        return;
      }
    }
    if (newCats.length) setCategories((prev) => [...new Set([...prev, ...newCats])]);
    const dueMeta = consumed || projRow ? undefined : resolveDueMeta(mdOut, item.metadata);
    // `/分类` 落点：手敲 token 显式归类（catOrigin manual）；不接 chip（编辑
    // 模式无 chip）——dueAt 自动归「提醒」走 remindCatOnEdit（开关控制、
    // 默认关，2026-11-14），编辑不凭残留时间洗原分类
    const cat = resolveNewCat(inlineCat, null, null);
    // 分类使用记账（2026-10-29 collector_c3f18102 联想「常用排前」数据源）
    if (cat.category) noteCatUsed(cat.category);
    if (todoTok) noteCatUsed(TODO_CAT);
    // 归入疑问 = 自动问询的联网选择留档（2026-10-27 collector_05fa4c36）；
    // `/疑问 联网` 参数词（collector_73102211）恒意图联网，与开关取或
    const askMeta = cat.category === ASK_CATEGORY ? askOptsMeta(askSearch || askTok) : {};
    // 立即探索（2026-11-02 collector_269f99a5）：提示行开关/`/探索 现在` 参数词
    // → 保存即写 requested（路由 SSE 秒级派发）
    const expMeta = cat.category === EXPLORE_CAT && (exploreNow || exploreTok) ? exploreNowMeta() : {};
    // 已发送消息编辑留痕（2026-11-02 collector_a656f14d「系统要支持提示更新，
    // 卡片上要有更新指示，预览要能 diff」）：已发送物（isSentItem 已排除
    // @agent 任务流）内容真变化 → 快照旧内容进 shareHistory + 记
    // contentUpdatedAt + 清发送侧预译（translations 全清——群发逐成员预译
    // 同属旧内容，watcher 按新内容指纹逐成员补译，收件端本地缓存键含内容
    // hash 自动重翻）。判定与键口径单点在 items/share-update.ts 的
    // shareUpdateMeta（unchanged 时不传——parseInput 往返形态差异不构成
    // 「内容变化」）；MCP 侧 update-items 同构写侧（agent 改发送物同一机制）
    const sentEditKeys = item && !unchanged ? shareUpdateMeta(item, title, body) : {};
    // metadata 增量（dueAt 联动 + catOrigin）：有值才带（恒送空对象会把
    // claimedBy/dismissedBy 等整列洗掉）；dueMeta 已 spread prev 保其他键
    const metaExtra: Record<string, unknown> = {
      ...execution.meta,
      ...(dueMeta ?? {}),
      ...(cat.category ? cat.meta : {}),
      ...askMeta,
      ...expMeta,
      ...(sentEditKeys ?? {}),
      ...(todoTok ? { todo: true } : {}),
      // `/今日`（2026-11-21 collector_019f9b06）：编辑/召回同生效——token 即
      //「滚进今天」的显式表达（setTodayExec 同语义），todayAt = 保存时刻
      ...(todayTok ? { todayAt: Date.now() } : {}),
      // 语音条目手动编辑打标（2026-10-31 collector_89ac2640 铅笔改显式
      // 标记制）：整理过的条目正文实际变化才带 voiceEdited——unchanged
      // 保存（resolve 只翻状态）与新建天然不打标
      ...voiceEditedMeta(item?.metadata as Record<string, unknown> | null | undefined, !unchanged),
      // 发送时刻留档（2026-10-28 collector_1b50cca5）：「已发送」视图时间轴
      //（创建即发送的场景 sharedAt≈createdAt，编辑后再发送的场景二者分开）
      ...(mention.shareToUid && { sharedAt: Date.now() }),
      // `》桶` 推送键（2026-11-14 collector_12346555）：桶条目不走发送时刻轴
      //（isSentItem 排除项目条目），project/projectName 进 metaExtra 随行更新
      ...(projRow && { project: projRow.id, projectName: projRow.name }),
    };
    // `/稍后` token 本身即 metadata 变化（键在下方 payload 处落）；「交给路由
    // Agent」开关编辑态拨过（touched）同样算——hasMeta 认它
    const hasMeta = Object.keys(metaExtra).length > 0 || defer || (!!item && routeTouched);
    // 待办全勾自动完成（2026-11-21 collector_ec49ab2e 用户需求「最后一个
    // checkbox 勾完，整个条目也自动完成」，同 actions.toggleTaskLine 口径）：
    // 编辑器内勾完最后一项（TipTap TaskItem）保存 = 待办清单「有未勾 → 全部
    // 勾完」的转变（保存前清单有未勾项 + 保存后全勾，判定单点 allTasksDone）
    // → 同事务附带 resolve。发送/推桶/派活（@ 即发送等）与显式状态按钮
    // （resolve/reopen）让位——交代出去的物不是我的待办，状态按钮自带
    // resolve 语义；unchanged（内容未变）无勾选转变天然不触发。
    const autoDone =
      !!item &&
      state == null &&
      !unchanged &&
      !item.resolved &&
      !consumed &&
      !projRow &&
      !mention.shareToUid &&
      !mention.agent &&
      !mention.agentIntent &&
      isTodoItem(item) &&
      !!taskListExcerpt(item)?.some((x) => !x.checked) &&
      allTasksDone(body);
    if (direct) {
      if (!await saveDirectProject({
        id: item.id, title, body, tags, source: isDesktop ? "desktop" : isIOSApp ? "ios" : "web",
        editing: true, project: direct, execution: execution.value, category: cat.category,
        // 本地行直给：不再联网重读（桥接 queryOnce 等首帧上限 8s，弹窗零反馈
        // 干等——2026-12-22 collector_482c726b「保存并派发点了半天不动」）
        row: item,
        meta: { ...cat.meta, ...voiceEditedMeta(item?.metadata, !unchanged) },
      })) return;
    } else {
      // 普通编辑的 metadata 变化走补丁，不整列写回（2026-12-23，lib/meta-patch
      // ——quick 窗召回编辑同款）：弹窗开着的这段时间里路由器 / Agent 可能已经
      // 给条目写了领取键，拿开弹窗时的那份行当基线整列落会把它洗掉。状态翻转
      // （resolve / reopen / 自动完成）各有专用路径，照旧整列。
      const sentNow = !!(projRow || (mention.shareToUid ?? item.shareToUid));
      const metaDelta =
        state == null && hasMeta
          ? editMetaDelta(metaExtra, { defer, routeTouched, routeNow, sent: sentNow })
          : null;
      if (metaDelta) queueMetaPatch(item.id, metaDelta);
      // 保存锚点（2026-10-30 collector_49e8a215 排查缺时间锚——与 QuickSheet
      // submit 的 sheet-save 同款）：编辑/状态翻转的写动作对时序用
      logDiag("editor-save", `id=${item.id}${state === "resolve" ? " resolve" : ""}`),
      void db.transact(
        // 编辑保存只送内容字段（2026-10-03 跨端字段回滚事故根治）：服务端
        // update 是字段级 SET，不带即不动。resolved 等状态字段「原样带回」
        // 会让离线积压的旧编辑在重放时用旧副本洗掉其他端后来的状态（分类
        // 丢失事故源头）；状态修改各有专用路径（check/归类 sheet/归档手势），
        // 编辑不碰它们——category 例外（2026-10-22）：手敲 `/分类` token 是
        // 本次显式归类表达，生效才附带
        db.tx.items[item.id].update({
          // 内容未变（unchanged）不带 title/body/tags——resolve/reopen 只翻
          // 状态字段，避免序列化往返把库内原内容洗成 +\n/autoSpacing 形态
          ...(!unchanged && { title, body, tags }),
          // @ 即发送（2026-10-28）：有效 @ 消费 = 本次显式发送表达（同
          // category 例外语境），生效才附带；编辑时 @ 追加 = 覆盖收件人；
          // `》桶` = 推送表达（2026-11-14 collector_12346555，推送优先）
          ...(mention.shareToUid && { shareToUid: mention.shareToUid }),
          ...(projRow && { shareToUid: TEAM }),
          ...(state === "resolve" && hasMeta && {
            // @ 发送即脱个人标志（2026-10-30 collector_1952cfdf 待办 +
            // collector_9b609c7e 提醒）：编辑时 @ 人 = 条目交代出去，已有的
            // 待办标记与提醒键（含 `/待办` token 新打的）作废。第二参取**终态**
            // （本次发送 ∪ 行现状）——编辑已发送条目（无新 @）时同样保持脱
            // 标志：正文残留的时间表达经 resolveDueMeta 复活的 dueAt 在这里
            // 兜住（已发送物不是我的提醒）
            metadata: dropPersonalOnShare(
              // `/稍后`：整列合并（一并清掉行上原有的 deferUntil——一律永久
              // 稍后，定时取消在卡片徽标/菜单里设）；「交给路由 Agent」开关
              // 拨过才碰键（开 → 置位 / 关 → 摘键，开关有负向表达）——发送/
              // 推桶不带路由键（协作流量不在路由视野）
              withRouteNowKeys(
                defer
                  ? withDeferKeys(
                      { ...((item.metadata as Record<string, unknown> | null) ?? {}), ...metaExtra },
                      null
                    )
                  : { ...((item.metadata as Record<string, unknown> | null) ?? {}), ...metaExtra },
                !(projRow || (mention.shareToUid ?? item.shareToUid)) && routeTouched
                  ? routeNow
                  : routeNowOf(item.metadata)
              ),
              projRow ? TEAM : (mention.shareToUid ?? item.shareToUid)
            ),
          }),
          // 消息改版清预译（collector_9f0d85f1 搬列）：sentEditKeys 带
          // translations: {}（清空信号，微改不带）时同清新列——两处存档
          // 一起失效，watcher 按新内容逐成员重译
          ...(sentEditKeys.translations !== undefined && { translations: {} }),
          ...(cat.category && { category: cat.category }),
          // 编辑写入新 dueAt 且条目确在收集箱 → 自动归「提醒」（remindCatOnEdit，
          // **2026-11-14 起受 remindAutoCat 开关控制、默认关**；行查不到
          //（undefined）不盲归）
          ...(remindCatOnEdit(
            item,
            cat.category,
            dueMeta,
            !!(mention.shareToUid || mention.agent || projRow)
          ) && { category: REMIND_CAT }),
          // 发送即脱离「提醒」分类（2026-10-30 collector_9b609c7e「发给对方的
          // 条目就不要进提醒」）：手敲 `/提醒` 记下后编辑 @ 发送/派活 →
          // 移回未分类；
          // 置于 cat.category 之后 = 手敲 `/提醒` token 与 @ 同现时**发送优先**
          //（同 dropPersonalOnShare 的 `/待办` 先例），token 归类让位；@agent
          // 派活同属交代出去（dispatchAgent 的 item 窄形态无 category，分类
          // 清理由保存路径负责）
          ...((mention.shareToUid || mention.agent || projRow) &&
            (item.category === REMIND_CAT || cat.category === REMIND_CAT) && { category: null }),
          ...(state === "resolve" && {
            resolved: true,
            resolvedAt: Date.now(),
            // 打钩即已阅（2026-10-30 collector_44a7c4c1，同 actions.
            // resolveItem 口径）：编辑弹窗的手动「标记已解决」= 用户确认过，
            // 带 reviewedAt 直接已完成——带 aiNote 的条目不再错挂「待阅」
            ...resolveCleared(item, { ...(hasMeta ? metaExtra : null), reviewedAt: Date.now() }),
          }),
          ...(state === "reopen" && { resolved: false, resolvedAt: null }),
          // 待办全勾自动完成（collector_ec49ab2e）：与 state=resolve 的「标记
          // 已解决」同构——状态字段是本次勾选转变的显式伴随动作（新计算的
          // 终态，非旧副本重放，不违反「编辑保存只送内容字段」的离线重放
          // 语境）；metadata 后写覆盖，resolveCleared 内部已合并 metaExtra
          ...(autoDone && {
            resolved: true,
            resolvedAt: Date.now(),
            ...resolveCleared(item, { ...(hasMeta ? metaExtra : null), reviewedAt: Date.now() }),
          }),
        })
      );
    }
    // 自动完成的轻提示（保存动作本身无 toast，autoDone 已让位发送场景，
    // 不与发送/推桶 toast 重叠）；undo = 回未完成（metadata 写前快照整写，
    // 归属键随快照还原），保存的正文勾选保留——再点即翻（取消勾选不自动
    // reopen，无抖动）
    if (!direct && item && autoDone)
      toast.success(t("actions.todoAutoDone"), {
        action: {
          label: t("actions.undo"),
          onClick: () =>
            db.transact(
              db.tx.items[item.id].update({
                resolved: false,
                resolvedAt: null,
                metadata: { ...((item.metadata as Record<string, unknown> | null) ?? {}) },
              })
            ),
        },
        duration: 6000,
      });
    // 编辑条目 @agent 派活（2026-10-28 @ 即发送补齐：旧路径只在新建分支
    // 扫别名；编辑时 @hong-gz 同样是派活表达——对既有条目派活）
    if (item && (mention.agent || mention.agentIntent))
      void dispatchAgent(
        {
          id: item.id,
          title,
          body,
          source: item.source ?? "",
          metadata: { ...(item.metadata ?? {}), ...execution.meta },
        },
        mention.agent,
        cancelledWhenOf(ed)
      );
    if (projRow) {
      // `》桶` 推送 toast（2026-11-14）：点名落桶——「已保存」不表达推送语义
      toast.success(t("projects.pushed", { name: projRow.name }));
    } else if (mention.shareToUid) {
      toast.success(mention.shareToUid === TEAM ? t("ed.share.teamSent") : t("ed.share.sent"));
      const uid = mention.shareToUid;
      void import("@/features/items/share-team-tr")
        .then(m => m.translateForShare({ id: item.id, title, body, metadata: item.metadata ?? {} }, uid))
        .catch(() => {});
    }
    // 「交给路由 Agent」开关保存后回默认关 + touched 复位（keepOpen 连续
    // 记录不延续上一条的提交意图——每条记录独立显式表达；关窗路径由 editing
    // 效应重置兜底）
    setDirect("");
    execution.reset();
    setRouteNow(false);
    setRouteTouched(false);
    if (!keepOpen) closeEditor();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && closeEditor()}>
      {/* 弹窗高度跟随主窗：内容区按视口比例取高，内滚封顶 */}
      <DialogContent
        // 关闭时不还原焦点（2026-09-28 web 实锤「保存后焦点落到 logo、圈白
        // outline」）：Base UI 默认把焦点还给打开前的 activeElement——快捷键
        // 新建（n）链上那是 logo（用户刚点过分类菜单），还原即 outline 高亮
        // 且后续键盘操作误触 logo。QuickSheet 的 SheetContent 同款修法
        finalFocus={false}
        className={cn("collector-editor flex max-h-[calc(100svh-4rem)] flex-col sm:max-w-xl", writing && "item-writer")}
      >
        <DialogHeader className={writing ? "edit-header" : undefined}>
          <div className="flex items-center gap-2">
            {writing && <SquarePen size={18} className="shrink-0 text-primary" />}
            <DialogTitle>{t("ed.title.edit")}</DialogTitle>
            {/* Agent 写入徽标（2026-10-21 用户插话「编辑弹窗内也要有标志」）：
                与卡片标签行同款同口径（共用组件 AgentBadge，仅编辑模式可见
                ——新建还没有 source） */}
            {item && <AgentBadge source={item.source} />}
            {/* @发送（2026-10-25 多用户）：弹收件人菜单（全团队/成员/撤回）——
                触屏端主入口（桌面另有右键菜单项）。仅编辑模式（新建先保存）；
                收到的共享条目只读不出（交给 Agent 走「发给 Agent」） */}
            {item && !readOnlyShared && !direct && (
              <button
                type="button"
                aria-label={t("ed.sendTo")}
                title={
                  item.shareToUid === "__team__"
                    ? t("ed.share.sentTeam")
                    : item.shareToUid
                      ? t("ed.share.sentTip")
                      : t("ed.share.sendToEllipsis")
                }
                onClick={(e) => {
                  e.stopPropagation();
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  // 发送完成关弹窗（2026-10-28 用户四连修③「归入即收起」同款
                  // 交互）：成员/团队 sendTo 入队即回调 closeEditor；agent 派活
                  // 异步等 gw 结果不接（弹窗留着等派活 toast）。
                  // 发送前先把编辑中的内容落盘（keepOpen）：收件人拿到的是库里
                  // 的条目——不落盘会出现「我以为发的是改好的、对方看到的是旧版」，
                  // 而关窗又会丢掉未保存改动
                  submit(undefined, true);
                  void openShareMenu(item, r.left, r.bottom + 4, closeEditor);
                }}
                className={`edit-share inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border/70 ${
                  item.shareToUid ? "border-primary/40 text-primary" : "bg-muted/40 text-muted-foreground/70"
                }`}
              >
                <Send className="size-3" />
              </button>
            )}
            {/* 待办浮窗入口（2026-10-19 用户需求「编辑弹窗叉号旁同款按钮」）：
                弹窗内容含待办清单时显示（对实时 compose 的 md 判定——新建中
                敲出 task 行也会出现，编辑存量待办条目直接可点，口径与浮窗/
                卡片入口一致）；仅桌面。点击 = spawn_todo_float（浮窗 show +
                主窗 hide）+ 关闭本弹窗（主窗都收起了，弹窗不挂着）。
                absolute top-4 right-14 与弹窗叉号（vendor 的 right-4）同排
                相邻、同款形态 */}
            {isDesktop && taskListExcerpt({ title: "", body: md }) !== null && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t("ed.todoFloat")}
                title={t("ed.todoFloatHint")}
                className="absolute top-4 right-14 bg-secondary"
                onClick={() => {
                  // target = 正在编辑的条目（2026-11-20 collector_58077bfa：
                  // 条目入口只悬浮该条目）；新建中尚无条目 id → 全部待办
                  import("@tauri-apps/api/core")
                    .then(({ invoke }) => invoke("spawn_todo_float", { target: item?.id ?? null }))
                    .catch(() => {});
                  onClose();
                }}
              >
                <PictureInPicture2 className="size-4" />
              </Button>
            )}
            {/* 条目短 id（2026-10-14 用户需求「编辑条目右侧可见、可 copy」）：
                等宽低调展示，悬停 title 看全 id，复制按钮拷完整 id（配 MCP
                search_items 的 ids 参数——人工核对 + agent 按 id 直读）。
                仅编辑模式（新建还没 id）。2026-10-20 修短 id 时代的显示：
                `collector_` 前缀 10 字符，slice(0,8) 恒显 "collecto"——剥
                前缀显示随机段（存量 uuid 兜底旧口径）。2026-11-07
                collector_cbf91a43：显示一律去前缀（统一走 displayItemId），
                复制仍带完整 id。 */}
            {item && (
              <span
                className="ml-1 inline-flex shrink-0 items-center gap-1 font-mono text-[11px] leading-4 font-normal text-muted-foreground"
                title={t("ed.itemId", { id: displayItemId(item.id) })}
              >
                {item.id.startsWith("collector_")
                  ? displayItemId(item.id)
                  : item.id.slice(0, 8)}
                <CopyButton
                  onCopy={() =>
                    void navigator.clipboard.writeText(item.id).catch(() => {})
                  }
                  label={t("ed.copyItemId")}
                  iconClass="size-3"
                  className="text-muted-foreground/60 transition-colors [@media(hover:hover)]:hover:text-foreground"
                />
              </span>
            )}
          </div>
        </DialogHeader>
        {writing && (ed && !ed.isDestroyed
          ? <FormatBar editor={ed} source={source} onSwitch={flipMode} />
          : <div className="edit-format h-10" aria-busy="true" />)}
        <div className={writing ? "edit-scroll" : "contents"}>
        {writing && source && (
          <textarea className="edit-source" aria-label={t("ed.format.md")}
            {...NO_IME_SUGGEST} autoFocus value={md}
            onChange={e => updateText(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || e.key !== "Enter") return;
              e.stopPropagation();
              if (serializeKey(e) === editorKeys.save) {
                e.preventDefault();
                void submit();
              }
            }} />
        )}
        {/* data-quick-scroll-root：编辑器贴底滚动的限界根（md-editor 多轮贴底
            不限界会爬出弹窗把首页列表滚到底，见 md-editor 同名注释） */}
        <div
          data-quick-scroll-root=""
          hidden={writing && source}
          className="min-h-0 flex-1 overflow-y-auto rounded-md border border-input p-1 dark:bg-input/30"
          onClick={(e) => {
            // 路径点击委托（2026-09-27 用户需求：编辑弹窗里的路径可点开）：
            // caretRangeFromPoint 定位点击处文本 → 向两侧扩 token（空白界）→
            // 命中本地路径 token（同 cards.PATH_RE 的提取域）即打开——零 DOM
            // 改动零 TipTap 干扰（点击光标定位照常发生，命中路径才截断）
            const range = document.caretRangeFromPoint?.(e.clientX, e.clientY);
            const text = range?.startContainer.textContent ?? "";
            const off = range?.startOffset ?? -1;
            if (off < 0 || !text) return;
            let s = off;
            let t = off;
            while (s > 0 && !/\s/.test(text[s - 1]!)) s--;
            while (t < text.length && !/\s/.test(text[t]!)) t++;
            const token = text.slice(s, t);
            if (/^\/(Users\/[^/\s]+|tmp|var|opt|etc|home\/[^/\s]+)(\/[\w.\-]+)+$/.test(token)) {
              e.preventDefault();
              e.stopPropagation();
              openLocalPath(token);
            }
          }}
        >
          {/* chunk 门控（2026-09-28 用户定「loading 总比闪动要好」）：已缓存
              （预取完成）import() 数十毫秒内 resolve——立即渲染零 loading；
              真在下载则 loading 保底 500ms——裸 Suspense 的骨架时长完全由
              下载时长决定，半快不快时一帧即逝就是「首开闪一下」。 */}
          {mod ? (
            <mod.MdEditor
              value={md}
              onChange={updateText}
              focusEnd={!source}
              scrollEndOnMount={!writing}
              placeholder={t(writing ? "ed.format.placeholder" : "ed.placeholder")}
              enterSubmit={editorKeys.save}
              // 收件只读态（2026-11-07 collector_4bb3cc56「⌘⏎ 直接触发主动作」）：
              // 主动作 = 「发给 Agent」——此态保存写的是别人的行必被服务端拒，
              // 原路由 submit 是必败写库；与底部主按钮同动作（先关本弹窗再开
              // 确认弹窗——弹窗单显规矩）
              onEnterSubmit={
                readOnlyShared
                  ? () => {
                      const it = item;
                      onClose();
                      if (it) openSharedAgent(it);
                    }
                  : submit
              }
              // `/分类` 装饰（2026-10-22）：词表 getter（live 跟随）；与
              // CatHintBar/保存提取三层同开
              cats={() => catsRef.current}
              // `》频道名` 推送装饰 + 联想（2026-11-20 collector_96d69c12
              // 续做）：名单 getter（pushable，主窗 roster 内存 live 跟随）；
              // 与 PushSuggestBar/保存解析三层同开
              pushNames={() => pushableProjectNames()}
              whenActive={() => false}
              onReady={setEd}
            />
          ) : (
            <MdEditorSkeleton />
          )}
        </div>
        {/* 提示行家族间距（2026-10-28 collector_352e5a51「@ 提示紧贴编辑框」）：
            Editor 弹窗的 DialogContent 无 gap（quick 窗容器自带 gap-2.5），提示
            行贴着编辑框下沿——包一层对齐 quick 的节奏；empty:pt-0 在全部提示
            行隐藏（各组件条件渲染 null）时收掉占位，不动无提示态布局 */}
        <div className="edit-hints flex flex-col gap-2.5 pt-2.5 empty:pt-0">
          {/* 分类提示行（2026-10-22 编辑弹窗接入，quick 同款）：有生效 token
              才渲染；装饰/提示/保存三层一致 */}
          <CatHintBar
            editor={ed}
            cats={categories}
            askSearch={askSearch}
            onAskSearchChange={setAskSearch}
            exploreNow={exploreNow}
            onExploreNowChange={setExploreNow}
          />
          {/* @提及建议 + 未匹配提示（2026-10-27 collector_69e5737b「Web 端新建
              条目输入 @ 也要有提示」——桌面 quick 窗同款四件套补齐）：建议条光
              标紧跟 @前缀才渲染；未匹配提示展示「可新建 Agent」；编辑态同开
              （编辑中补 @ 派活/发送同样成立） */}
          <MentionSuggestBar editor={ed} />
          <MentionHintBar editor={ed} />
          {/* `》频道` 推送联想（2026-11-20 collector_96d69c12 续做）：光标
              紧跟 》+前缀才渲染；名单 = pushable（主窗 roster 内存） */}
          <PushSuggestBar editor={ed} names={pushableProjectNames()} />
          {/* 「交给路由 Agent」显式开关（2026-12-13 collector_4d4fcfc4 用户定案
              「所有的记录放到收集箱，默认不交给路由 Agent 处理，要交给它，必须
              显式指定」）：常驻一行、默认关；开 = 保存写 metadata.routeNow，路由
              器 SSE 秒级唤醒巡检立即分拣（quick-sheet / quick-capture 同款）；
              编辑态初始值取条目现状（拨 off 保存 = 真解除） */}
          <div className="edit-options flex flex-wrap items-center gap-2">
            <RouteAgentRow on={routeNow} onChange={onRouteNowChange} />
            {(!readOnlyShared && canDirect(item)) && (
              <DirectProject value={direct} onChange={name => { setDirect(name); if (name) onRouteNowChange(false); }} />
            )}
            <TaskExecutionFields editor={ed} active={!!direct || routeNow || !!item?.metadata?.schedule} {...execution} />
            {writing && <span className="edit-count">{t("ed.format.chars", { n: Array.from((!source && ed && !ed.isDestroyed ? ed.getText() : md).replace(/\s/g, "")).length })}</span>}
          </div>
        </div>
        {/* Collector agent 回答（2026-11-04 @collector 问答）：答案在
            metadata.agentChat.reply——右上角浮窗的首发面之外，这里给持久
            回看（问答条目已 resolve，浮窗收掉后仍可回看）；处理中给单行
            提示。同 AiNoteBlock 纪律：只在弹窗展示，不进编辑器/保存路径 */}
        {item && (
          <div className="pt-3 empty:hidden">
            <AgentAnswerBlock item={item} />
          </div>
        )}
        {/* AI 备注（2026-10-11）：agent 经 MCP 写的 metadata.aiNote，只在弹窗
            里展示——在输入框下边、绝不进编辑器/保存路径（保存只送内容字段），
            浅底圆角与用户内容区分；仅编辑模式（新建无备注）。 */}
        {item && (
          <div className="pt-3 empty:hidden">
            {/* dedupeClaimSid（2026-11-12 collector_9f7ad65c「ai 备注底下的
                会话 id 和弹窗内的 id 重复了」）：下方 ClaimSessionRow 与备注
                块尾的 noteSid 行同 id 时只留一处 */}
            <AiNoteBlock item={item} dedupeClaimSid />
          </div>
        )}
        {/* 处理会话行（2026-11-05 collector_d58fe23b 用户需求「条目被 Agent
            领取处理了，就要能看到是哪个会话处理的」）：metadata.claimSid
            （MCP 领取/新建领取/resolve 补写，完整 CC 会话 uuid，终态保留）+
            复制去 CCHive 检索直达；无 claimSid 的存量行整行不渲染，空壳也
            不留位（empty:hidden）。 */}
        {item && (
          <div className="pt-3 empty:hidden">
            <ClaimSessionRow item={item} />
          </div>
        )}
        {/* @发送自动翻译（2026-10-25 团队多语言）：发给我的条目带译成我
            常用语言的译文（metadata.translations[myUid]）——收件只读态在
            备注下方展示双语，一眼可读 */}
        {readOnlyShared && item && <TranslationBlock item={item} />}
        </div>
        <div className="edit-actions flex items-center justify-end gap-3 pt-4">
          {/* 收到的共享条目（2026-10-25）：只读——收件人无写权限（保存会被
              服务端拒）。2026-11-07 collector_89b1565d 起「转存副本」退役，
              改为交给 Agent 处理（先关本弹窗再开确认弹窗——弹窗单显规矩）。
              owner 的存量行 ownerUid=null 不算共享；admin 全权 */}
          {readOnlyShared ? (
            <Button
              type="button"
              variant="outline"
              className="mr-auto"
              onClick={() => {
                const it = item;
                onClose();
                if (it) openSharedAgent(it);
              }}
            >
              <Bot className="h-4 w-4" />
              <span className="hidden sm:inline">{t("ed.share.agentAction")}</span>
              {/* 键位标注（与编辑器保存键同键、enterSubmit 同路由，2026-11-07
                  collector_4bb3cc56）——只在编辑器可聚焦的桌面宽度显示同款标注 */}
              <span className="hidden sm:inline">
                <Kbd>{prettyKey(editorKeys.save)}</Kbd>
              </span>
            </Button>
          ) : item && isSentItem(item) ? (
            /* 已发送条目（2026-11-01 用户定案「这个要标什么已完成？完全不符合
               场景！把编辑放到最右侧，左边加一个撤回」）：发送物没有完成语
               义——标记已解决不渲染；左侧撤回（confirmDialog 内置于
               recallShare）；取消/保存留右侧，保存（编辑确认）恒最右。
               ⚠️ 2026-11-08 collector_c1d7e4db 误把撤回一并退役，同日
               collector_80f3b47d 用户纠正恢复撤回。 */
            <Button
              type="button"
              variant="outline"
              className="mr-auto"
              onClick={() => {
                void recallShare(item).then((ok) => {
                  if (ok) onClose();
                });
              }}
            >
              <Undo2 className="h-4 w-4" />
              <span className="hidden sm:inline">{t("ed.share.recall")}</span>
            </Button>
          ) : item && (
            <>
              <Button
                type="button"
                variant="outline"
                aria-label={t("common.delete")}
                className="edit-delete mr-auto text-destructive hover:text-destructive"
                onClick={async () => {
                  if (await confirmAndDelete([item])) onClose();
                }}
              >
                <Trash2 className="h-4 w-4" />
                <span className="hidden sm:inline">{t("common.delete")}</span>
              </Button>
              {/* 已解决切换（2026-09-27 待办语义）：编辑中顺手标记/撤销——走
                  submit 状态链（保存内容 + 状态字段 + 关窗，2026-10-20） */}
              <Button
                type="button"
                variant="outline"
                className="edit-resolve"
                onClick={() => submit(item.resolved ? "reopen" : "resolve")}
              >
                <Check className="h-4 w-4" />
                {item.resolved ? t("ed.reopen") : t("ed.resolve")}
              </Button>
            </>
          )}
          <Button type="button" className="edit-cancel" variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          {!readOnlyShared && (
            <Button type="button" className="edit-save" onClick={() => submit()}>
              {/* 有效 @ 在正文 → 保存即发送（2026-10-28 用户定案「@feng 高亮
                  了保存就应该改成发送」——与高亮集同源判定，无效 @/@自己不变；
                  点击取消高亮的 @ 不算发送意图，collector_77003df4——skip 集从
                  mentionCancelKey 派生，取消发生即重渲换文案） */}
              {direct ? t("run.saveDirect") : hasMentionIntent(
                md,
                mentionCancelKey ? new Set(mentionCancelKey.split(" ")) : undefined
              )
                ? t("common.send")
                : t("common.save")}
              {/* 键位标注（2026-09-28 用户需求：用到保存键的地方都要标）——
                  quickKeys 偏好实时同步 */}
              <Kbd>{prettyKey(editorKeys.save)}</Kbd>
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
