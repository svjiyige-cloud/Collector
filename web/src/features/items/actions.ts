// ─── 条目操作（transact 走 WS；数组 = 单事务原子批量）───
// 与展示纯函数（lib/cards.ts）分离：这里都是「写」与「跨端打开」行为。
import { PROJECT_EXECUTION, executionOf, reviewPlan, type AgentExecution } from "@/lib/agent-execution";
import { openDispatchExecution } from "./dispatch-execution";
import { toast } from "sonner";
import { tCurrent as t } from "@/i18n";
import { db, isAndroidApp, isDesktop, isIOSApp, type Item } from "@/lib/realtime";
import { isTouch, isMobileUX } from "@/lib/platform";
import { cardTitle } from "@/lib/cards";
import { allTasksDone, hasConvertibleList, isTodayExec, isTodoItem, toTaskListBody, todoOf, toggleTaskLineBody } from "@/lib/task-list";
import { skipDeleteConfirm } from "@/features/settings/consts";
import { confirmDialog } from "@unified-service/ui/components/confirm-dialog";
import { deleteToastId } from "@/lib/save-error";
import { deleteToTrash, restoreTrashItem } from "@/lib/trash";
import { readSnapshot, patchSnapshotMeta, upsertSnapshotResolved } from "@/lib/snapshot";
import { removeVoiceLogByItems } from "@/lib/voice-log";
import { readAsk } from "@/lib/ask";
import { localProjectMentionsEnabled } from "@/features/items/mention-targets";
import { forceLearnDesc, learnOnFixEnabled } from "@/lib/cat-learn";
import { claimedOf } from "@/lib/task-zones";
import { systemCatLabel } from "@/lib/cats";
import { canDirect } from "@/lib/direct-project";
import { chooseDirectProject, openShareMenu, isAgentShare, isOthersItem, readMembersCache, memberDisplayName } from "./share";
import {
  isProjectItem,
  pushItemsToProject,
  pushableProjects,
  retractProjectItem,
} from "./projects";
import { memberAvatarDom } from "@/components/member-avatar";
import { noticeOf } from "@/lib/notice";
import { routeEdit } from "@/lib/route-edit";
import { queueMetaPatch } from "@/lib/meta-patch";
import {
  dispatchWhereText,
  postAgentDispatch,
  postAgentDispatchWithRetry,
} from "@/lib/agent-dispatch";
import { routeBrief, routeMarkOf, routeRemoteCwd } from "@/lib/route-mark";
import { deferUntilOf, stripDeferKeys, withDeferKeys } from "@/lib/defer";
import { formatWhen } from "@/lib/when-parse";
import { continueBrief, reviewInstruction, originalRouterSession, resumeDeviceOf, type ReviewContinueItem } from "@/lib/review-continue";
import { logDiag, fetchFailHint } from "@/lib/diag";
import { GW_URL, ticketEndpoint } from "@/lib/relay";
import { displayOf } from "@/lib/card-display";
import { DISPLAY_ARCHIVED } from "@/lib/display-archived";
import { DEFER_ARCHIVED } from "@/lib/defer-archived";
import { clearDisplay, hasDisplayPrev, optimizeDisplay, undoAiDisplay } from "@/lib/optimize-display";
import { blockedWrite, blockedDelete } from "@/lib/write-guard";
import { isAdmin, myUid } from "@/lib/platform-auth";

export { isTouch, isMobileUX };

export async function confirmAndDelete(items: Item[]) {
  // 删除守卫（2026-10-28 collector_48cb0c06）：比通用写守卫严——别人的条目
  //（@发送收件等）只有创建者本人能删，team 主/admin 也不行；服务端行级同步
  if (blockedDelete(items)) return false;
  if (!skipDeleteConfirm()) {
    // 标题复用卡片展示逻辑（cardTitle：title 空 → body 首行兜底）——quick
    // 记录 title 常空，裸拼 items[0].title 会得到「删除 「」？」的残缺标题
    const label =
      items.length === 1
        ? t("actions.deleteLabelOne", {
            title: cardTitle(items[0]).trim() || t("actions.untitled"),
          })
        : t("actions.nItems", { n: items.length });
    const ok = await confirmDialog({
      title: t("actions.deleteConfirmTitle", { label }),
      description: t("actions.deleteConfirmDesc"),
      confirmText: t("common.delete"),
      destructive: true,
    });
    if (!ok) return false;
  }
  // 先入回收站（完整条目，30 天可恢复）+ 墓碑 + 快照移除，再执行删除事务
  deleteToTrash(items);
  // 语音优化记录联动清理（2026-10-08 用户需求「条目删除，对应优化记录也删」
  // ——条目没了日志失去对照意义；回收站恢复条目不恢复日志，可接受）
  void removeVoiceLogByItems(items.map((it) => it.id));
  // 删除即撤销（2026-11-24 collector_df491305「系统通知删除的时候，也要支持
  // 撤回啊！凡是删除操作，都要支持撤回」）：删除落回收站是 30 天兜底，此前
  // 误删要绕设置 → 数据 → 最近删除翻找——toast 上直接给「撤销」动作（归档
  // toast 撤销同款交互语言），点击 = restoreTrashItem 逐条回滚（原 id upsert
  // + 摘墓碑 + 出站；条目本端删除本端可恢复，MCP 侧删除不入站属既有边界）。
  // 窗口 8s（archiveItem 的 6s 同族偏长）：误删后悔基本在数秒内。
  const ids = items.map((it) => it.id);
  toast.success(t("actions.deletedToast", { n: items.length }), {
    id: deleteToastId(ids),
    action: {
      label: t("actions.undo"),
      onClick: () => {
        const restored = ids.map((id) => restoreTrashItem(id)).filter((x): x is Item => x !== null);
        if (restored.length > 0) toast.success(t("actions.restoreDone", { n: restored.length }));
        else toast.error(t("actions.restoreFail"));
      },
    },
    duration: 8000,
  });
  // 删除链收尾统一摘焦点（2026-09-28 用户实锤「删除后键盘还是弹」）：确认
  // 弹窗关闭 + 卡片/工具条卸载的焦点回落会踢到 DOM 里的可聚焦 input（键盘
  // 起子隐藏 input / 搜索框），Android WebView 里「焦点落 input」即拉 IME。
  // 此前只在多选工具条按钮上逐点 blur（2026-09-27），单卡删除 ×3 与编辑弹窗
  // 删除入口全裸奔——兜底收进这里，下一拍执行让弹窗关闭的焦点恢复先落地，
  // 再把最终焦点摘掉（无 focus 依赖桌面/web 无害）。
  requestAnimationFrame(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
  });
  return true;
}

/** 归档（2026-09-27：卡片右上角按钮）：主页隐藏、logo 点开查看；
 *  toast 撤销兜底（恢复语义 = archived: false）。 */
export function archiveItem(item: Item) {
  if (blockedWrite([item])) return;
  db.transact(db.tx.items[item.id].update({ archived: true }));
  toast.success(t("actions.archived"), {
    description: cardTitle(item).slice(0, 40) || undefined,
    action: {
      label: t("actions.undo"),
      onClick: () => db.transact(db.tx.items[item.id].update({ archived: false })),
    },
    duration: 6000,
  });
}
export function restoreItem(id: string) {
  db.transact(db.tx.items[id].update({ archived: false }));
}

// ─── 已解决（2026-09-27 待办语义）：解决归入首页「已处理」分组，撤销回待处理 ───
// 2026-10-22 单一「已领取」态后 resolve = 终态清全部归属：inProgressBy（已
// 退役键，防御清存量）/claimedBy/heldBy 一并清（与 MCP resolve_items 同口径
// ——resolve 替所有项目销账，谁领的都终结）+ 顶层聚合 inProgress:false/
// claimed:false。
/** resolve 清掉的归属键（差量补丁路径 unset 用，与 resolveCleared 内 delete 同口径）。 */
const CLEARED_KEYS = ["inProgressBy", "claimedBy", "heldBy", "needsHuman", "resumeNote", "reviewedAt"];

export function resolveCleared(
  // 收窄（2026-10-29）：内部只读 metadata——resolveAsReviewed 的窄入参
  // （Pick<id|metadata>，弹窗卡片行）也能走清键口径
  it: Pick<Item, "id" | "metadata">,
  /** 保存路径算出的 dueAt 联动（when-parse 的 resolveDueMeta）——清归属后
   *  合并进来（两个都写 metadata 列，分开 spread 会互相覆盖）。 */
  extra?: Record<string, unknown> | null
): { metadata: Record<string, unknown>; inProgress: false; claimed: false } {
  const meta = { ...((it.metadata as Record<string, unknown> | null) ?? {}) };
  // inProgressBy 已随暂停中体系退役（2026-11-23）——清存量残留行
  delete meta.inProgressBy;
  delete meta.claimedBy;
  delete meta.heldBy;
  // 防重派占位同清：needsHuman（2026-11-23 暂停退役后云端 router 代写防重
  // 捞的键）与 heldBy 同层「进行中标记」，resolve 终态即失效
  delete meta.needsHuman;
  // 用户继续指示同清（2026-10-26）：resolve = 终态，resumeNote 只在
  // 「等 Agent 拉新消费指示」窗口内有意义（与 MCP resolve_items 同口径）
  delete meta.resumeNote;
  // 已阅标记同清（2026-10-27 待阅体系，collector_7cc53735）：resolve 默认回
  // 到「未阅」（带 AI 备注即回「待阅」）——旧 reviewedAt 不清会让重开再完
  // 成的条目跳过查阅环节（与 MCP resolve_items 同口径）。⚠️ 顺序（2026-10-30
  // collector_44a7c4c1 修）：**清完再合并 extra**——首版「先合并 extra 再
  // delete」会把 extra 注入的 reviewedAt 一起删掉（resolveAsReviewed 的注入
  // 形同虚设，备注条目在弹窗点「标记已完成」照样进待阅）。
  delete meta.reviewedAt;
  return { metadata: { ...meta, ...(extra ?? {}) }, inProgress: false, claimed: false };
}
/** 完成人留痕（2026-11-23 collector_8aacf073「已完成要绑定团队成员，要能
 *  看到是谁标记的」）：resolve 写 resolvedBy uid + resolvedByName 名字快照
 *  ——公共收集箱卡片的「已完成」徽章（头像+别名）读它；名字快照兜底成员
 *  缓存 miss（跨设备/新成员视角）不至于空徽章。未登录（本地态）不写。 */
function resolvedByMeta(): Record<string, string> {
  const uid = myUid();
  if (!uid) return {};
  const m = readMembersCache()?.members.find((x) => x.account_id === uid);
  const name = m ? memberDisplayName(m) : "";
  return { resolvedBy: uid, ...(name ? { resolvedByName: name } : {}) };
}

export function resolveItem(item: Item) {
  if (blockedWrite([item])) return;
  // 打钩即已阅（2026-10-30 collector_44a7c4c1 用户实锤「带 AI 备注的条目，
  // 打钩后怎么还进待阅了？！直接进已完成啊！我看都看过了」）：**用户手动
  // 打钩 = 看过/确认过才打的**——尤其带 aiNote 的条目（Agent 纪律要求写
  // 理由，用户正是读完理由才销账），普通 resolve（清 reviewedAt）会把它错挂
  // 「待阅」要求再看一遍。前端用户路径一律 resolve + reviewedAt 一步到位；
  // 「待阅」只收 agent 交付（MCP resolve_items 带 note 不写 reviewedAt）。与
  // resolveAsReviewed 同口径（那个是 AI 备注弹窗入口）。undo 对齐其快照整
  // 写（归属键随快照还原，而不是只翻 resolved 把条目洗回收集箱）。
  const prev = (item.metadata as Record<string, unknown> | null) ?? {};
  const now = Date.now();
  // 通知行只提交本次状态翻转的增量键（lib/meta-patch 按服务端最新行合并），
  // 不整列回写：手里的 metadata 可能是旧副本，整列覆盖会把他端刚写的
  // incident 等键盖旧（2026-12-24 collector_85e6ae4c 客户端回写事故）。
  const noticeRow = noticeOf({ ...item, metadata: prev }) !== null;
  const byMeta = resolvedByMeta();
  const cleared = resolveCleared(item, { reviewedAt: now, ...byMeta });
  if (noticeRow) {
    db.transact(
      db.tx.items[item.id].update({
        resolved: true,
        resolvedAt: now,
        inProgress: false,
        claimed: false,
      })
    );
    queueMetaPatch(item.id, {
      set: { reviewedAt: now, ...byMeta },
      unset: CLEARED_KEYS,
    });
  } else {
    db.transact(
      db.tx.items[item.id].update({
        resolved: true,
        resolvedAt: now,
        ...cleared,
      })
    );
  }
  toast.success(t("actions.resolved"), {
    description: cardTitle(item).slice(0, 40) || undefined,
    action: {
      label: t("actions.undo"),
      onClick: () =>
        db.transact(db.tx.items[item.id].update({ resolved: false, resolvedAt: null, metadata: { ...prev } })),
    },
    duration: 6000,
  });
}
export function reopenItem(id: string) {
  // 撤销打钩同过写守卫（2026-12-11 补：此前裸 transact——成员对他人的行
  // 点撤销会乐观翻绿后被服务端 403 静默还原，与 resolveItem 拦截口径不齐）
  const it = readSnapshot().find((x) => x.id === id);
  if (it && blockedWrite([it])) return;
  db.transact(db.tx.items[id].update({ resolved: false, resolvedAt: null }));
}

// ─── 待阅 → 已完成（2026-10-27 collector_7cc53735 待阅体系）───
// agent resolve 且写了 AI 备注（交付报告）的条目停在「待阅」中间态（Agent
// 视图待阅区，判定 reviewPendingOf 见 lib/task-zones）——用户查阅后手动
// 标记已完成 = 写 metadata.reviewedAt 时间戳（条目仍是 resolved，只是退出
// 待阅进已完成分组；read-modify-write 保留其他键）。resolve / agent 补写
// 新备注都会清 reviewedAt 重新待阅。
export function markReviewed(item: Pick<Item, "id" | "metadata">) {
  if (blockedWrite([item])) return;
  const prev = (item.metadata as Record<string, unknown> | null) ?? {};
  const next = { ...prev, reviewedAt: Date.now() };
  db.transact(db.tx.items[item.id].update({ metadata: next }));
  // 写穿透快照（2026-11-15 collector_f4d36232「老条目重启后冒回待阅」）：
  // 目标行是已解决条目——resolvedAt 老的行在 #3 分页窗口外，服务端增量不推、
  // 乐观 patch 无处落，快照不自己吸收 reviewedAt 的话每次重启垫场期又冒回
  // 待阅（undo 同步写回标记前形态）。2026-12-08 collector_6453e22f 加固：
  // 手里的 item 是 resolved 权威形态，metadata 之外把 resolved/resolvedAt
  // 一并落快照——快照里的跨端 resolve 滞留旧形态（resolved:false）就地转
  // 形态，别再以未解决形态穿过瀑布流出口进收集箱
  upsertSnapshotResolved(item, next);
  toast.success(t("actions.reviewDone"), {
    description: cardTitle(item as Item).slice(0, 40) || undefined,
    action: {
      label: t("actions.undo"),
      // 撤销 = 回待阅：用写前 metadata 快照整写（reviewedAt 不在其中）
      onClick: () => {
        db.transact(db.tx.items[item.id].update({ metadata: { ...prev } }));
        patchSnapshotMeta(item.id, prev);
      },
    },
    duration: 6000,
  });
}
// ─── 在途/未解决条目 → 直接已完成（2026-10-29 collector_bfe125ed 用户需求
//     「AI 备注弹窗那边，应该要允许直接标记为已完成」）───
// 在 AI 备注弹窗里看完内容决定销账：resolve + reviewedAt 单事务一步到
// 位——用户就在备注弹窗里点的完成，查阅动作已发生，普通 resolve（清
// reviewedAt）会让它再进「待阅」要再看一遍，没有意义。resolveCleared 的
// extra 参把 reviewedAt 注入清归属键后的 metadata（先 delete 再合并的顺序
// 天然成立）。撤销 = 回写前形态：resolved 撤回 + 写前 metadata 快照整写
// （领取归属键随快照还原，markReviewed 同款）。
export function resolveAsReviewed(item: Pick<Item, "id" | "metadata">) {
  if (blockedWrite([item])) return;
  const prev = (item.metadata as Record<string, unknown> | null) ?? {};
  const now = Date.now();
  db.transact(
    db.tx.items[item.id].update({
      resolved: true,
      resolvedAt: now,
      ...resolveCleared(item, { reviewedAt: now }),
    })
  );
  toast.success(t("actions.reviewDone"), {
    description: cardTitle(item as Item).slice(0, 40) || undefined,
    action: {
      label: t("actions.undo"),
      onClick: () =>
        db.transact(
          db.tx.items[item.id].update({ resolved: false, resolvedAt: null, metadata: { ...prev } })
        ),
    },
    duration: 6000,
  });
}

// ─── 手动触发探索（2026-10-29 collector_4bdb52a6 用户定案「探索不要自动
//     触发，默认关闭——分类页点 Badge 手动触发」）───
// 写 metadata.explore={status:"requested"} 表达用户意愿，路由器巡检消费后派
// 探索会话（Mac 空闲闸/deferred 延后/失败留痕都在路由侧）；read-modify-write
// 保留 metadata 其他键，撤销 = 写前快照整写（markReviewed 同款）。
export function requestExplore(item: Pick<Item, "id" | "metadata">) {
  if (blockedWrite([item])) return;
  const prev = (item.metadata as Record<string, unknown> | null) ?? {};
  db.transact(
    db.tx.items[item.id].update({
      metadata: {
        ...prev,
        explore: { status: "requested", at: Date.now(), agent: "user" },
      },
    })
  );
  toast.success(t("actions.exploreRequested"), {
    description: t("actions.exploreRequestedDesc"),
    action: {
      label: t("actions.undo"),
      onClick: () => db.transact(db.tx.items[item.id].update({ metadata: { ...prev } })),
    },
    duration: 6000,
  });
}

/** 批量标记已解决（多选工具条，单事务原子）。打钩即已阅（2026-10-30
 *  collector_44a7c4c1，同 resolveItem 口径）：用户手动批量确认 = 看过，带
 *  reviewedAt 直接已完成，不把带 aiNote 的在途条目错挂「待阅」。 */
export function resolveItems(items: Item[]) {
  if (blockedWrite(items)) return;
  const now = Date.now();
  const byMeta = resolvedByMeta();
  // 通知行（含紧急提醒——关掉提醒走这里）只提交本次翻转的差量键，由
  // lib/meta-patch 按服务端最新行合并；整列回写会拿手里的旧 metadata 把
  // 值守台刚写的事件状态盖回上一版（2026-12-24 collector_85e6ae4c）。
  const noticeRows = items.filter((it) => noticeOf(it) !== null);
  const rows = items.filter((it) => noticeOf(it) === null);
  if (rows.length) {
    db.transact(
      rows.map((it) =>
        db.tx.items[it.id].update({
          resolved: true,
          resolvedAt: now,
          ...resolveCleared(it, { reviewedAt: now, ...byMeta }),
        })
      )
    );
  }
  if (noticeRows.length) {
    db.transact(
      noticeRows.map((it) =>
        db.tx.items[it.id].update({
          resolved: true,
          resolvedAt: now,
          inProgress: false,
          claimed: false,
        })
      )
    );
    for (const it of noticeRows)
      queueMetaPatch(it.id, { set: { reviewedAt: now, ...byMeta }, unset: CLEARED_KEYS });
  }
  toast.success(t("actions.resolvedMany", { n: items.length }));
}

// ─── 待办列表（2026-10-17 用户需求「列表条目右键转待办 + 卡片打钩」）───
/** 列表条目 → 待办列表：全文列表行转 `- [ ] `（纯函数见 lib/task-list——
 *  fence 内不动、task 行跳过、保缩进）。只送 body（内容字段原则）；toast
 *  撤销兜底。 */
export function convertToTaskList(item: Item) {
  if (blockedWrite([item])) return;
  const old = item.body ?? "";
  const body = toTaskListBody(old);
  if (body === old) return;
  db.transact(db.tx.items[item.id].update({ body }));
  toast.success(t("actions.convertedToTasks"), {
    description: cardTitle(item).slice(0, 40) || undefined,
    action: {
      label: t("actions.undo"),
      onClick: () => db.transact(db.tx.items[item.id].update({ body: old })),
    },
    duration: 6000,
  });
}

/** 卡片打钩：翻转 body 指定行的 `[ ]` ↔ `[x]`（line = taskListExcerpt 的
 *  原始行下标）。写回前校验行仍是 task 行（并发编辑竞态防御，见
 *  toggleTaskLineBody）；SDK 乐观更新——断网照常可勾、重连补发。
 *  待办全勾自动完成（2026-11-21 collector_ec49ab2e 用户需求「最后一个
 *  checkbox 被勾选完成了，整个条目也就可以自动完成了」）：本次勾选让
 *  task list 变「全部勾完」（allTasksDone 对翻转后 body 判定——取消勾选
 *  天然不触发）且条目是待办口径（isTodoItem 单点：已发送/定时任务带清单
 *  的排除）且未 resolved（已完成的再勾不重复触发）→ 同事务附带 resolve
 *  （与 resolveItem 同口径：resolveCleared 清归属 + reviewedAt 直接已完成
 *  ——用户亲手勾的最后一勾就是查阅动作）。取消勾选**不**自动 reopen
 *  （避免抖动，用户手动撤销已解决即可）。 */
export function toggleTaskLine(item: Item, line: number) {
  if (blockedWrite([item])) return;
  const old = item.body ?? "";
  const body = toggleTaskLineBody(old, line);
  if (body === old) return;
  if (!item.resolved && isTodoItem(item) && allTasksDone(body)) {
    const prev = (item.metadata as Record<string, unknown> | null) ?? {};
    const now = Date.now();
    db.transact(
      db.tx.items[item.id].update({
        body,
        resolved: true,
        resolvedAt: now,
        ...resolveCleared(item, { reviewedAt: now }),
      })
    );
    toast.success(t("actions.todoAutoDone"), {
      description: cardTitle(item).slice(0, 40) || undefined,
      action: {
        label: t("actions.undo"),
        // 撤销 = 回未完成：resolved 翻回 + 写前 metadata 快照整写（归属键随
        // 快照还原，resolveItem 的 undo 同款）；body 的勾选保留——勾选是
        // 内容态，用户再点即翻（取消勾选不自动 reopen，无抖动）
        onClick: () =>
          db.transact(db.tx.items[item.id].update({ resolved: false, resolvedAt: null, metadata: { ...prev } })),
      },
      duration: 6000,
    });
    return;
  }
  db.transact(db.tx.items[item.id].update({ body }));
}

// ─── 转为待办（条目级状态，2026-10-26 collector_abce2c27 用户需求「转为待办
//     ——从收集箱隐藏，待办 Badge 可筛选」）───
// 状态标记 metadata.todo = true + **纯列表正文同步转待办列表形式**（2026-11-20
// collector_6b3b3302 用户需求「纯无序列表的条目归属或转成待办后，要变成待办
// 列表的形式」——推翻 2026-10-26 旧口径「正文一个字符不动」：纯 `- ` 列表转
// 待办后卡片无 checkbox 可打钩、待办浮窗（taskListExcerpt 口径）也不认——
// 浮窗错位事故的根因，quick `/待办` 敲纯列表即触发）。转待办语义下正文列表
// 行 → `- [ ] ` 语法与「转为待办列表」同款转换（toTaskListBody，幂等）。
// 效果：收集箱与真实分类视图 pool 都隐藏该条目（Main，2026-10-28
// collector_83a2dfd6——转为待办 = 挪去待办视图，原分类不再占位），待办
// Badge 计数/筛选取并集（lib/task-list 的 isTodoItem）。
// 取消 = 只删标记（category 不动，条目回其本位——收集箱或原分类；已转成的
// task 行语法保留——打钩状态是内容不是标志）。
// （进个人待办域清「暂停中」标记的联动已随暂停中体系退役——2026-11-23
//  collector_7ade9688 暂停中彻底退役，存量由迁移脚本清理。）
export function setTodo(
  item: Pick<Item, "id" | "title" | "body" | "metadata"> & { category?: string | null },
  on: boolean
) {
  if (blockedWrite([item]) || !item.id) return;
  // 原快照基线（undo 按它整体回滚 metadata——恢复被清的 recalledAt 等键）
  const prevMeta = { ...((item.metadata as Record<string, unknown> | null) ?? {}) };
  const meta = { ...prevMeta };
  const oldBody = item.body ?? "";
  // 转待办附带正文形式转换（2026-11-20，见上）；无可转行 toTaskListBody
  // 原样返回（纯文本待办不动——转的是「列表形式」不是编造清单）
  const body = on ? toTaskListBody(oldBody) : oldBody;
  if (on) {
    meta.todo = true;
    // 转待办即收纳：撤回中的条目转待办时清撤回留档（2026-11-02
    // collector_f606093c 撤回落位——条目去待办视图，不再挂「已撤回」分组）
    delete meta.recalledAt;
    delete meta.recalledTo;
  } else delete meta.todo;
  // 放回收集箱（2026-11-20 collector_25484e28「取消待办」改「放回收集箱」）：
  // 取消待办时一并清归属分类——菜单口径已是「放回收集箱」，保留分类会让
  // 条目回原分类视图、用户在收集箱找不到；撤销回滚恢复
  const backInbox = !on && !!item.category;
  db.transact(
    db.tx.items[item.id].update({
      metadata: meta,
      ...(backInbox ? { category: null } : {}),
      // 只在真的变了时送 body（内容字段原则：不变不写，避免无谓 updated_at）
      ...(body !== oldBody ? { body } : {}),
    })
  );
  toast.success(on ? t("actions.todoSet") : t("actions.todoUnset"), {
    description: cardTitle({ title: item.title ?? "", body: item.body ?? "" }).slice(0, 40) || undefined,
    // 撤销 = 按动作前快照整体回滚（on 时 body 可能被转换——只翻标记会
    // 把转换结果留在库里；metadata 整写还顺带恢复被清的撤回留档键）
    action: {
      label: t("actions.undo"),
      onClick: () =>
        db.transact(
          db.tx.items[item.id].update({
            metadata: on ? prevMeta : { ...prevMeta, todo: true },
            ...(on && body !== oldBody ? { body: oldBody } : {}),
            ...(backInbox ? { category: item.category ?? null } : {}),
          })
        ),
    },
    duration: 6000,
  });
}

// ─── 今日执行分组（2026-11-05 collector_6c4110af 用户需求「待办支持今日
//     执行分组，可以多选条目放到这个分组。另外，也要支持长按单个条目放到
//     这个分组」）：写 metadata.todayAt = 标记时刻——「今日」判定（同一
//     本地日为组员；跨午夜不再散回主瀑布流，按标记天龄滚进「昨日/前日/
//     N 日前未完成」虚拟分组，见 lib/task-list 的 isTodayExec /
//     todayExecAgeDays）。加入与
//     「转为待办」同收纳语义：非待办条目一并打 todo:true 拉进待办视图
//     （「放到这个分组」= 条目真移进组，不只打标）+ 清撤回留档（setTodo
//     同款）；移出只删 todayAt——待办身份保留，彻底移出待办另有「取消
//     待办」。数组入参单事务原子（多选工具条批量与菜单单条同走这里）。 ───
export function setTodayExec(
  items: Pick<Item, "id" | "title" | "body" | "metadata">[],
  on: boolean
) {
  if (items.length === 0) return;
  if (blockedWrite(items)) return;
  const now = Date.now();
  db.transact(
    items.map((it) => {
      const meta = { ...((it.metadata as Record<string, unknown> | null) ?? {}) };
      if (on) {
        meta.todayAt = now;
        meta.todo = true;
        delete meta.todoGroup; // 与自建分组互斥（collector_4b5d5f73）：进今日让位
        delete meta.recalledAt; // 同 setTodo：收纳即清撤回留档
        delete meta.recalledTo;
      } else delete meta.todayAt;
      // 加入今日 = 转待办同款正文形式转换（2026-11-20 collector_6b3b3302：
      // 纯列表条目拉进待办域要有待办列表形式——setTodo 同因同修）
      const body = on ? toTaskListBody(it.body ?? "") : (it.body ?? "");
      return db.tx.items[it.id].update({
        metadata: meta,
        ...(body !== (it.body ?? "") ? { body } : {}),
      });
    })
  );
  const many = items.length > 1;
  toast.success(
    many
      ? t(on ? "actions.todaySetMany" : "actions.todayUnsetMany", { n: items.length })
      : t(on ? "actions.todaySet" : "actions.todayUnset"),
    {
      description: many ? undefined : cardTitle(items[0]).slice(0, 40) || undefined,
      // 撤销 = 按动作前快照整体回滚（on 时 body 可能被转换——同 setTodo；
      // 重算 toTaskListBody 判定该条是否真被转换过，没转的不写 body）
      action: {
        label: t("actions.undo"),
        onClick: () =>
          db.transact(
            items.map((it) => {
              const old = it.body ?? "";
              return db.tx.items[it.id].update({
                metadata: on
                  ? { ...((it.metadata as Record<string, unknown> | null) ?? {}) }
                  : { ...((it.metadata as Record<string, unknown> | null) ?? {}), todayAt: now },
                ...(on && toTaskListBody(old) !== old ? { body: old } : {}),
              });
            })
          ),
      },
      duration: 6000,
    }
  );
}

// ─── 待办自建分组写入（2026-11-20 collector_4b5d5f73 用户需求「待办页这边
//     允许新建分组，然后那个文件夹图标就改成归到某个分组」）：组定义存
//     settings（todoGroups，useSetting 云端同步——词表维护在 Main/浮窗侧，
//     本函数只管组员键）。写 metadata.todoGroup = 组 id（单值互斥）；与
//     「今日执行」互斥（归组清 todayAt——条目同一时刻只占一个分组位）。
//     归入与「转为待办」同收纳语义：非待办条目一并打 todo:true 拉进待办
//     视图 + 清撤回留档 + 纯列表转待办形式（setTodayExec 同因同修，
//     collector_6b3b3302）；移出（null）只删 todoGroup——待办身份保留。───
export function setTodoGroup(
  items: Pick<Item, "id" | "title" | "body" | "metadata">[],
  groupId: string | null,
  /** 组名（toast 文案用；缺省只报条数——解散清理等无组名场景）。 */
  groupName?: string
) {
  if (items.length === 0) return;
  if (blockedWrite(items)) return;
  db.transact(
    items.map((it) => {
      const meta = { ...((it.metadata as Record<string, unknown> | null) ?? {}) };
      if (groupId) {
        meta.todoGroup = groupId;
        meta.todo = true;
        delete meta.todayAt; // 与今日执行互斥：归组让位
        delete meta.recalledAt; // 同 setTodo：收纳即清撤回留档
        delete meta.recalledTo;
      } else delete meta.todoGroup;
      const body = groupId ? toTaskListBody(it.body ?? "") : (it.body ?? "");
      return db.tx.items[it.id].update({
        metadata: meta,
        ...(body !== (it.body ?? "") ? { body } : {}),
      });
    })
  );
  const many = items.length > 1;
  toast.success(
    groupId
      ? groupName
        ? t("actions.groupSetNamed", { name: groupName, n: items.length })
        : t("actions.groupSet", { n: items.length })
      : t("actions.groupUnset", { n: items.length }),
    {
      description: many ? undefined : cardTitle(items[0]).slice(0, 40) || undefined,
      // 撤销 = 按动作前快照整体回滚（同 setTodayExec：body 转换回写原文）
      action: {
        label: t("actions.undo"),
        onClick: () =>
          db.transact(
            items.map((it) => {
              const old = it.body ?? "";
              return db.tx.items[it.id].update({
                metadata: { ...((it.metadata as Record<string, unknown> | null) ?? {}) },
                ...(groupId && toTaskListBody(old) !== old ? { body: old } : {}),
              });
            })
          ),
      },
      duration: 6000,
    }
  );
}

/** 解散分组的组员清理（静默批量——确认弹窗在调用侧（分组区块右键/浮窗 X）
 * 做过，不再逐条 toast；词表删除由调用侧 useSetting 承接）。 */
export function clearTodoGroupSilently(items: Pick<Item, "id" | "metadata">[]) {
  if (items.length === 0) return;
  if (blockedWrite(items)) return;
  db.transact(
    items.map((it) => {
      const meta = { ...((it.metadata as Record<string, unknown> | null) ?? {}) };
      delete meta.todoGroup;
      return db.tx.items[it.id].update({ metadata: meta });
    })
  );
}

// ─── `/稍后` · 不入自动分拣（2026-11-17 collector_2540a4e9 用户需求「在
//     collector 输入处实现一个 /稍后 指示，只是入收集库，不被路由器收捡」）───
// metadata.deferRoute = true：云端路由 Agent 巡检口径（scripts/collector-router/
// lib/candidates.mjs isCandidate）见此键即跳过——条目只入收集库不被自动分拣。
// 解除 = 清键：update 刷 updated_at，router 的 24h 宽窗口 + seen 账本
//（updated_at 变化即重进候选，2026-10-31 晚到补推机制）下轮巡检自然收走，
// 不立即派发；放回 = 重新置位（消费侧 isCandidate 与写前复核都拦，幂等闭环）。
// 定时取消（2026-11-26 collector_a14db82e）：metadata.deferUntil（ms）= 自动
// 取消时刻，到点路由器自己清键重新纳入判定（router 侧 releaseDueDefers）——
// 菜单「稍后到…」选时刻，徽标直显「稍后 · 今天 14:20」。键读写的纯函数在
// lib/defer.ts，展示在 components/defer-badge。

/** 稍后动作的条目入参（菜单/徽标/弹窗拿到的是卡片的窄类型，不必是全量 Item）。 */
type DeferItem = Pick<Item, "id" | "metadata"> &
	Partial<Pick<Item, "claimed" | "resolved" | "archived" | "shareToUid">>;

/** 稍后标记判定（卡片徽标 / 菜单 / `/稍后` 指令保存，三处同键同口径）。 */
export function deferOn(item: Pick<Item, "metadata">): boolean {
  return (item.metadata as { deferRoute?: unknown } | null | undefined)?.deferRoute === true;
}

/** 「稍后」语义适用面（2026-11-26 collector_a14db82e 用户实锤「都进进行中了，
 *  挂什么稍后徽标？」）：稍后是「还在收集箱、暂不交给自动分拣」的闸门，只对
 *  **等待分拣**的条目成立。条目以任何方式离开这个阶段，标记就失去意义：
 *  已发送（交代出去，dropPersonalOnShare 同口径）、已解决 / 已归档（终态 /
 *  暂存）、已领取（进行中——Agent 已接手，没有「分拣」可暂缓）、已手动指定 /
 *  已派发（metadata.router 带 project——用户已经说了「现在就派」）。徽标与
 *  菜单项同看这一个判定：存量行上残留的 deferRoute 不展示、不可再操作，
 *  「进行中还挂稍后」从口径上消失。 */
export function deferApplies(item: DeferItem): boolean {
  if (item.shareToUid || item.resolved || item.archived) return false;
  if (claimedOf(item)) return false;
  const mark = routeMarkOf(item.metadata);
  if (mark && mark.project != null && mark.project !== "") return false;
  return true;
}

/** 卡片「稍后」徽标口径：有标记 + 稍后语义仍成立。归档期（2026-12-13
 *  collector_e3edddec「归档稍后功能，但关闭它」）恒 false——徽标不再出现
 *  （存量键已全量清扫；旧客户端窗口期写入的残留键也不展示，要处理走
 *  「交给路由 Agent」，markRouteNow 顺带清两稍后键）。 */
export function deferHoldOn(item: DeferItem): boolean {
  if (DEFER_ARCHIVED) return false;
  return deferOn(item) && deferApplies(item);
}

/** 待办视图信号（2026-11-20 collector_b9439e8c「待办这边的条目右键菜单里
 *  不需要‘稍后’，只有收集箱那边才需要」）：TaskZones 挂了 TodayExecSection
 *  header（＝ Main 的 todayViewActive，Main 只在待办视图传 header）时置
 *  true——「稍后」是收集箱自动分拣的豁免语义，待办视图（个人待办域）没有
 *  分拣流程，菜单项不出现；搜索/分类/归档等其他视图维持原样。 */
let todoViewOn = false;
export function setTodoViewOn(on: boolean) {
  todoViewOn = on;
}

/** 标「稍后」：收集箱条目暂不进入自动分拣（`/稍后` 指令与菜单同键）。
 *  until = 自动取消时刻（ms），到点路由器自己解除；缺省 / null = 永久稍后
 *  （只能手动解除）。已是无限期的稍后再点「稍后」= 无操作（幂等）。 */
export function markDefer(item: Pick<Item, "id" | "metadata">, until: number | null = null) {
  if (until == null && deferOn(item)) return;
  db.transact(db.tx.items[item.id].update({ metadata: withDeferKeys(item.metadata, until) }));
  toast.success(
    until == null ? t("actions.deferSet") : t("actions.deferUntilSet", { when: formatWhen(until) })
  );
}

/** 取消「稍后」：卡片徽标点击 / 菜单——下轮巡检进自动分拣（不立即派发）。
 *  两键同清（旧实现只删 deferRoute，deferUntil 成孤儿键留在行上）。toast 带
 *  「撤销」：定时稍后被误点一下，不至于把设好的取消时刻弄丢。 */
export function releaseDefer(item: Pick<Item, "id" | "metadata">) {
  if (!deferOn(item)) return;
  const prev = item.metadata ?? {};
  db.transact(db.tx.items[item.id].update({ metadata: stripDeferKeys(prev) }));
  toast.success(t("actions.deferReleased"), {
    action: {
      label: t("actions.undo"),
      // 撤销 = 原样写回（闭包快照；归档/顺延撤销同口径，并发窗口极小可接受）
      onClick: () => db.transact(db.tx.items[item.id].update({ metadata: { ...prev } })),
    },
    duration: 6000,
  });
}

/** 打开「稍后到…」弹窗（components/defer-time-dialog，宿主常驻 Main）。
 *  动态 import：弹窗模块保持零 actions 依赖，apply / release 由这里注入。
 *  已标稍后的条目多注入一个 release（弹窗页脚「取消稍后」）——徽标点击即
 *  「改期或移除」二合一（2026-11-26 collector_9d2d63dc 用户需求「点击稍后
 *  徽标，能自定义到期时间，移除稍后等」）。 */
export function openDeferTime(item: DeferItem) {
  void import("@/components/defer-time-dialog").then((m) =>
    m.openDeferTimeDialog(
      item,
      (until) => markDefer(item, until),
      () => markDefer(item),
      deferOn(item) ? () => releaseDefer(item) : undefined
    )
  );
}

/** 「稍后」菜单项（右键与触屏长按共用，2026-11-26 collector_a14db82e）：
 *  未标 = 「稍后」（一点即标、无限期）+「稍后到…」（选取消时刻）；已标 =
 *  「设置 / 调整取消时间」+「取消稍后」。触屏长按菜单此前**没有**稍后项——
 *  手机上点徽标解除之后，再没有入口放回去（用户原话「取消稍后的话，右键
 *  菜单那边要能重新加上啊」）；待办视图与离开等待分拣阶段的条目不出项
 *  （见 setTodoViewOn / deferApplies）。 */
function deferMenuEntries(item: DeferItem): { label: string; fn: () => void; icon: MenuIcon }[] {
  // 归档期（2026-12-13 collector_e3edddec）：稍后菜单项全部退出（含取消
  // 稍后——存量键已清扫；「稍后到…」弹窗随之不可达，组件保留）
  if (DEFER_ARCHIVED) return [];
  if (todoViewOn || !deferApplies(item)) return [];
  if (!deferOn(item))
    return [
      { label: t("actions.menu.markDefer"), icon: "hourglass", fn: () => markDefer(item) },
      { label: t("actions.menu.markDeferUntil"), icon: "hourglass", fn: () => openDeferTime(item) },
    ];
  const until = deferUntilOf(item.metadata);
  return [
    {
      label:
        until != null
          ? t("actions.menu.editDeferUntil", { when: formatWhen(until) })
          : t("actions.menu.setDeferUntil"),
      icon: "hourglass",
      fn: () => openDeferTime(item),
    },
    { label: t("actions.menu.releaseDefer"), icon: "hourglass", fn: () => releaseDefer(item) },
  ];
}

// ─── 「交给路由 Agent」显式路由（2026-12-13 collector_4d4fcfc4 用户定案
//     「所有的记录放到收集箱，默认不交给路由 Agent 处理，要交给它，必须显式
//     指定。记录这边，要有显式的开关（默认关），一旦开，就立即进入路由
//     Agent」）───
// metadata.routeNow = true：条目显式提交给云端路由 Agent 自动分拣——写入即
// update 刷 updated_at，router 的 SSE 订阅秒级唤醒巡检（不等 5 分钟节拍），
// 「立即进入路由 Agent」。键读写纯函数在 lib/route-now，记录侧开关在
// components/route-agent-row（快录/编辑面板），展示徽标在 item-card。
type RouteNowItem = Pick<Item, "id" | "metadata" | "title" | "body"> &
	Partial<Pick<Item, "category" | "claimed" | "resolved" | "archived" | "shareToUid">>;

/** 提交标记判定（卡片徽标 / 菜单 / 保存面开关，三处同键同口径）。 */
export function routeNowOn(item: Pick<Item, "metadata">): boolean {
  return (item.metadata as { routeNow?: unknown } | null | undefined)?.routeNow === true;
}

/** 「交给路由」语义适用面：只对**等待分拣阶段**的条目成立（与 deferApplies
 *  同构 + 两个收紧）：已发送 / 已解决 / 已归档 / 已领取（进行中）/ 已手动
 *  指定派发（router 带 project）离开等待态，标记失去意义；**已分类**（已
 *  收纳——router 候选口径本就只收未分类）与**待办条目**（用户自己的活，
 *  isTodoItem 三侧同源口径）同样不出——挂了也不会有分拣发生。 */
export function routeNowApplies(item: RouteNowItem): boolean {
  if (item.shareToUid || item.resolved || item.archived) return false;
  if (item.category) return false;
  if (isTodoItem(item)) return false;
  if (claimedOf(item)) return false;
  const mark = routeMarkOf(item.metadata);
  if (mark && mark.project != null && mark.project !== "") return false;
  return true;
}

/** 卡片「已提交路由」徽标口径：有标记 + 语义仍成立 + **未经路由器处理过**
 *  （metadata.router 任何痕迹 = 已进过判定管线——dispatched/explore-idle 等
 *  归项目工作流，unrouted 是低置信留箱等手动指定，都不是「等待分拣」了）。
 *  路由器健康时该徽标只活几秒（SSE 秒级收走）；router 休眠/挂了它是唯一的
 *  「提交了但没人接」现场指示。 */
export function routeNowBadgeOn(item: RouteNowItem): boolean {
  return (routeEdit(item.id) ?? routeNowOn(item)) && canDirect(item) && routeMarkOf(item.metadata) == null;
}

/** 提交给路由 Agent：置 routeNow + **作废旧判定痕迹**（曾判留箱的条目
 *  metadata.router.at 会让 router 候选 isCandidate 永远拦下——与
 *  releaseDueDefers 同款清理，「重新提交」语义）+ 清稍后两键（交给路由 =
 *  显式路由意图，稍后是它的反义；不清的话 deferPending 判定在前会压过
 *  提交）。 */
export function markRouteNow(item: Pick<Item, "id" | "metadata">, execution?: AgentExecution) {
  const prev = stripDeferKeys(item.metadata ?? {});
  delete prev.router;
  delete prev.directFailed;
  db.transact(
    db.tx.items[item.id].update({
      metadata: { ...prev, routeNow: true, ...(execution && { agentExecution: execution }) },
    })
  );
  toast.success(t("actions.routeNowSet"));
}

/** 撤回「交给路由 Agent」：摘键（toast 带撤销——误点一下不至于把提交弄丢）。
 *  路由器已收走（router 痕迹已落）的条目走不到这里（徽标/菜单口径已收）。 */
export function releaseRouteNow(item: Pick<Item, "id" | "metadata" | "claimed">) {
  if (routeEdit(item.id) === true) {
    queueMetaPatch(item.id, { routeNow: false });
    toast.success(t("actions.routeNowReleased"), {
      action: { label: t("actions.undo"), onClick: () => queueMetaPatch(item.id, { routeNow: true }) },
    });
    return;
  }
  if (!routeNowOn(item)) return;
  const prev = item.metadata ?? {};
  const next = { ...prev };
  delete next.routeNow;
  const provisional = !prev.router && !prev.heldBy && !!prev.claimedBy;
  if (provisional) {
    delete next.claimedBy;
    delete next.routeGroup;
    delete next.routeSolo;
  }
  db.transact(db.tx.items[item.id].update({ metadata: next, ...(provisional && { claimed: false }) }));
  toast.success(t("actions.routeNowReleased"), {
    action: {
      label: t("actions.undo"),
      // 撤销 = 原样写回（闭包快照；归档/顺延撤销同口径，并发窗口极小可接受）
      onClick: () => db.transact(db.tx.items[item.id].update({ metadata: { ...prev }, ...(provisional && { claimed: item.claimed ?? false }) })),
    },
    duration: 6000,
  });
}

/** 「交给路由」菜单项（右键与触屏长按共用）：未提交 = 「交给路由 Agent」
 *  （写入即 SSE 秒级进分拣）；已提交 = 「撤回路由提交」。待办视图不出项
 *  （待办是个人域没有分拣流程，同 deferMenuEntries 口径）。 */
function routeNowMenuEntries(item: RouteNowItem): { label: string; fn: () => void; icon: MenuIcon }[] {
  if (todoViewOn) return [];
  if (routeNowBadgeOn(item) && isAdmin())
    return [
      { label: t("run.selectProject"), icon: "bot", fn: () => chooseDirectProject(item.id) },
      { label: t("actions.menu.releaseRouteNow"), icon: "route", fn: () => releaseRouteNow(item) },
    ];
  if (!routeNowApplies(item)) return [];
  if (!routeNowOn(item))
    return [{ label: t("actions.menu.markRouteNow"), icon: "route", fn: () => openDispatchExecution({
      ids: [item.id],
      submit: ([current], execution) => {
        if (!routeNowApplies(current) || routeNowOn(current)) return toast.error(t("run.itemsChanged"));
        markRouteNow(current, execution);
      },
    }) }];
  return [{ label: t("actions.menu.releaseRouteNow"), icon: "route", fn: () => releaseRouteNow(item) }];
}

// ─── 条目右键菜单（2026-10-14 用户需求 db203a77）───
// 指针端卡片 contextmenu 弹快捷操作菜单；触屏长按已被归类/图片菜单占用，
// 不参与（isTouch gate）。菜单外壳同 image-menu 的 DOM 模式（坐标弹层、
// 全局 pointerdown 捕获关闭）。

//（「取消 Agent 标记」/原「放回未评估」已删，2026-10-19 用户明示——
//  纠偏走 MCP 的 to_pending / claim:false，右键菜单不再承载这个动作）
//（暂停中 ↔ 已领取的手动切换（标记暂停中/转为进行中弹窗/暂停预览）已随
//  暂停中体系整体退役，2026-11-23 collector_7ade9688 用户定案「暂停中彻底
//  退役」——需要用户决策/输入的场景由 Agent 直接发 collector 通知，条目保持
//  已领取。resumeNote 键保留给「继续指示」（待阅继续 openNextDirective /
//  review-continue 消费）。）

let itemMenuEl: HTMLElement | null = null;
let itemMenuTrigger: HTMLElement | null = null;
/** 关闭菜单（2026-11-14 动画化）：animated = 播退场动画后延迟移除（外点/
 *  Esc/blur 等纯关闭路径——注意力还在菜单上，淡出轻缩不瞬时消失）；缺省
 *  同步移除（点菜单项/换弹新菜单路径——动作已发生或新菜单立即接棒，不留
 *  两菜单重叠窗口）。 */
function closeItemMenu(animated = false) {
  const el = itemMenuEl;
  itemMenuEl = null;
  itemMenuTrigger = null;
  window.removeEventListener("pointerdown", onDocDownCloseItemMenu, true);
  window.removeEventListener("blur", onWinBlurCloseItemMenu);
  window.removeEventListener("keydown", onEscCloseItemMenu, true);
  if (!el) return;
  if (animated) {
    el.classList.add("menu-out");
    setTimeout(() => el.remove(), 160);
  } else {
    el.remove();
  }
}
function onDocDownCloseItemMenu(e: PointerEvent) {
  if (itemMenuEl && !itemMenuEl.contains(e.target as Node)) closeItemMenu(true);
}
const onWinBlurCloseItemMenu = () => closeItemMenu(true);
function onEscCloseItemMenu(e: KeyboardEvent) {
  if (e.key === "Escape" && itemMenuEl) {
    e.stopPropagation(); // Esc 只关菜单这一层，不连带关底层弹窗
    itemMenuTrigger?.focus({ preventScroll: true });
    closeItemMenu(true);
  }
}

/** 条目右键菜单入口（指针端）：**只放卡片放不下的功能**（2026-10-19 用户
 *  定案——卡片上已有的不放菜单：编辑=点卡片、归档/恢复·标记/撤销已处理·
 *  复制=卡片按钮）。留存：转为待办列表。（核心事务设/取消已随功能移除，
 *  2026-11-12；暂停切换已随暂停中体系退役，2026-11-23。） */
export function openItemContextMenu(e: React.MouseEvent, item: Item) {
  if (isTouch) return;
  // 图片上的右键让位图片菜单（img 自带 handler 已触发/将触发，不叠菜单）
  if ((e.target as HTMLElement).closest?.("img")) return;
  e.preventDefault();
  // 显式菜单按钮也支持键盘打开，避免在 (0, 0) 弹出。
  const trigger = e.type === "click" ? e.currentTarget : null;
  const rect = trigger?.getBoundingClientRect();
  const x = rect?.left ?? e.clientX;
  const y = rect?.bottom ?? e.clientY;
  const entries: { label: string; fn: () => void; icon: MenuIcon }[] = [];
  // AI 结构优化（2026-10-25 collector_160f5769）：让 AI 生成一句话摘要/要点/
  // 槽位顺序，写 metadata.display 改卡片排布（原文不动）；已有排版给清除项
  // AI 结构整理归档（2026-11-03 用户定案，lib/display-archived.ts）：菜单入口全部隐藏
  if (!DISPLAY_ARCHIVED) entries.push({ label: t("actions.menu.aiOptimize"), icon: "sparkles", fn: () => void optimizeDisplay(item) });
  // 撤销/清除（2026-11-02 collector_7f610be5「AI 结构优化后，要允许撤销」）：
  // 有优化前快照走撤销（恢复 prev，错过 toast 6 秒窗口也随时可撤）；旧数据
  // （无快照）维持清除回默认——菜单恒一项、语义精确
  if (!DISPLAY_ARCHIVED) {
    if (hasDisplayPrev(item.metadata)) {
      entries.push({ label: t("actions.menu.undoAiLayout"), icon: "undo2", fn: () => undoAiDisplay(item) });
    } else if (displayOf(item.metadata)) {
      entries.push({ label: t("actions.menu.clearAiLayout"), icon: "eraser", fn: () => clearDisplay(item) });
    }
  }
  // 列表条目转待办（2026-10-17 用户需求）：存在列表行且尚有非 task 行才显示；
  // 已领取的看板条目除外（2026-10-25 collector_5d9acf36 用户需求
  // 「Agent 视图中的已领取条目不需要转为待办列表」——瀑布流的普通记录不受影响）
  if (hasConvertibleList(item.body) && !claimedOf(item)) {
    entries.push({ label: t("actions.menu.toChecklist"), icon: "list-checks", fn: () => convertToTaskList(item) });
  }
  // 转为待办 / 取消待办（2026-10-26 collector_abce2c27）：条目级状态标记，
  // 从收集箱隐藏 + 待办 Badge 可筛（与上一项「转为待办列表」的正文语法
  // 转换正交）；已解决不给入口（终态），归档只管取消（把标记清掉）；
  // 已发送的条目没有待办语义（2026-10-30 collector_1952cfdf：发出去 =
  // 交代给别人，isTodoItem 同口径不算待办——给入口也会是点了没反应的坑）
  if (item.shareToUid) {
    /* 已发送：待办入口整体让位 */
  } else if (todoOf(item)) {
    if (!item.resolved) entries.push({ label: t("actions.menu.undoTodo"), icon: "list-x", fn: () => setTodo(item, false) });
  } else if (!item.resolved && !item.archived) {
    entries.push({ label: t("actions.menu.toTodo"), icon: "list-todo", fn: () => setTodo(item, true) });
  }
  // `/稍后` 标记（2026-11-17 collector_2540a4e9）：收集箱条目可标「暂不
  // 自动分拣」（与 `/稍后` 指令同键）；已标 = 解除进分拣（下轮巡检收走，
  // 中途可再放回——同键幂等）。2026-11-26 collector_a14db82e 起项的构成收在
  // deferMenuEntries（加定时取消、与触屏长按菜单共用）
  entries.push(...deferMenuEntries(item));
  // 「交给路由 Agent」显式提交（2026-12-13 collector_4d4fcfc4）：未分类收
  // 集箱条目可显式交给路由 Agent 分拣（写入即 SSE 秒级收走）；已提交 =
  // 撤回。与稍后项同段（同属自动分拣域，一对正反操作挨着放）
  entries.push(...routeNowMenuEntries(item));
  // 今日执行分组（2026-11-05 collector_6c4110af）：加入 = 转待办 + 今日标记
  //（todo:true 把条目拉进待办视图的「今日执行」组），移出只删今日标记；口径
  // 与转为待办同（已发送/已解决/已归档让位——发送即脱个人标志，终态无今日
  // 计划语义）
  if (!item.shareToUid && !item.resolved && !item.archived) {
    entries.push(
      isTodayExec(item)
        ? { label: t("actions.menu.outToday"), icon: "calendar-x", fn: () => setTodayExec([item], false) }
        : { label: t("actions.menu.toToday"), icon: "calendar-check", fn: () => setTodayExec([item], true) }
    );
  }
  // @发送（2026-10-25 多用户）：登录态可用即显（收件人菜单在 share.ts）
  entries.push({ label: t("actions.menu.sendTo"), icon: "send", fn: () => void openShareMenu(item, x, y) });
  // 发到项目（2026-11-14 用户插话「右键菜单那边新增发到项目，对单个条目
  // 生效」）：单条走多选「发项目」同款菜单（搜索 + 计数置顶 + 折叠）与
  // 乐观派发链路（share.ts openProjectDispatchMenu——动态 import 破
  // actions↔share 循环依赖）。门 = 桌面 + owner
  // （localProjectMentionsEnabled 同门）；派发面口径与批量「发项目」一致：
  // 排除发给人的消息（shareToUid 非空且非 agent: 前缀——isSentItem 同判，
  // 内联前缀避免 actions↔share 静态环；agent 流量条目可转派），已解决
  // 让位（终态不再派）。
  if (
    localProjectMentionsEnabled() &&
    !(item.shareToUid != null && !item.shareToUid.startsWith("agent:")) &&
    !item.resolved
  ) {
    entries.push({
      label: t("actions.menu.sendToProject"),
      icon: "bot",
      fn: () => {
        void import("./share").then((m) =>
          m.openProjectDispatchMenu([item], { left: x, bottom: y })
        );
      },
    });
  }
  if (canPushToProject(item)) {
    entries.push({
      label: t("projects.pushTo"),
      icon: "folder-kanban",
      fn: () => openProjectPushMenu(() => [item], { x, y }),
    });
  }
  // 收回公共项目推送（推错桶/回收集箱）：自己的项目条目才有
  if (!isOthersItem(item) && isProjectItem(item)) {
    entries.push({
      label: t("projects.retract"),
      icon: "undo2",
      fn: () => {
        retractProjectItem(item);
        toast.success(t("projects.retracted"));
      },
    });
  }
  if (entries.length === 0) return; // 卡片已有全覆盖时不出菜单（无项可点）
  showItemMenuAt(x, y, entries);
  if (trigger instanceof HTMLElement && e.detail === 0) {
    itemMenuEl?.querySelector("button")?.focus({ preventScroll: true });
    itemMenuTrigger = trigger;
  }
}

/** 本人未完成的条目可推送，排除人际消息和已经在公共收集箱里的条目。 */
export function canPushToProject(item: Item) {
  return !isOthersItem(item) && !item.resolved &&
    (item.shareToUid == null || isAgentShare(item.shareToUid));
}

/** 单条右键与首页多选共用。选定频道时重新读取条目，避免覆盖菜单打开期间的更新。 */
export function openProjectPushMenu(
  getItems: () => readonly Item[],
  anchor: HTMLElement | { x: number; y: number },
  onPushed?: () => void
) {
  const roster = pushableProjects();
  if (roster.length === 0) {
    toast.error(t("projects.pushMenuEmpty"));
    return;
  }
  const pos = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor;
  const ids = new Set(getItems().map((it) => it.id));
  showItemMenuAt(
    pos.x,
    pos.y,
    roster.map((p, i) => ({
      label: p.name,
      icon: "folder-kanban" as const,
      folded: i >= 8,
      fn: () => {
        const project = pushableProjects().find((row) => row.id === p.id);
        const items = getItems();
        if (!project || !items.length || items.length !== ids.size ||
            !items.every((it) => ids.has(it.id) && canPushToProject(it))) {
          toast.error(t("projects.pushChanged"));
          return;
        }
        pushItemsToProject(items, project);
        onPushed?.();
        toast.success(items.length === 1
          ? t("projects.pushed", { name: project.name })
          : t("projects.pushedMany", { name: project.name, n: items.length }));
      },
    })),
    { search: { placeholder: t("projects.pushSearch") }, above: anchor instanceof HTMLElement }
  );
  if (anchor instanceof HTMLElement) itemMenuTrigger = anchor;
}

/** 看板/Agent sheet 的触屏长按菜单（2026-10-24 collector_84fe8b9d 用户定案
 *  「长按出右键菜单」）：项 = 转待办等。（核心事务已随功能移除，2026-11-12；
 *  暂停切换已随暂停中体系退役，2026-11-23。） */
export function openItemLongPressMenu(item: Item, x: number, y: number) {
  const entries: { label: string; fn: () => void; icon: MenuIcon }[] = [];
  // AI 结构优化（2026-10-25 collector_160f5769）：看板里长按同样可用——
  // 纯展示层改写，不依赖 Main 的订阅全集
  // AI 结构整理归档（2026-11-03 用户定案，lib/display-archived.ts）：菜单入口全部隐藏
  if (!DISPLAY_ARCHIVED) entries.push({ label: t("actions.menu.aiOptimize"), icon: "sparkles", fn: () => void optimizeDisplay(item) });
  // 撤销/清除（2026-11-02 collector_7f610be5「AI 结构优化后，要允许撤销」）：
  // 有优化前快照走撤销（恢复 prev，错过 toast 6 秒窗口也随时可撤）；旧数据
  // （无快照）维持清除回默认——菜单恒一项、语义精确
  if (!DISPLAY_ARCHIVED) {
    if (hasDisplayPrev(item.metadata)) {
      entries.push({ label: t("actions.menu.undoAiLayout"), icon: "undo2", fn: () => undoAiDisplay(item) });
    } else if (displayOf(item.metadata)) {
      entries.push({ label: t("actions.menu.clearAiLayout"), icon: "eraser", fn: () => clearDisplay(item) });
    }
  }
  // 已领取的条目不转待办列表（2026-10-25 collector_5d9acf36——本菜单
  // 只在看板/Agent sheet 里挂，条目即 Agent 任务书，正文形态是派活契约不转；
  // 这是 toChecklist 正文语法转换，与下面的条目级「转为待办」两回事）
  if (hasConvertibleList(item.body) && !claimedOf(item)) {
    entries.push({ label: t("actions.menu.toChecklist"), icon: "list-checks", fn: () => convertToTaskList(item) });
  }
  // 转为待办 / 取消待办（2026-10-30 collector_0e25c9fb：看板/Agent sheet
  // 语境补条目级待办入口）。口径与桌面右键菜单/
  // openCardActionMenu 一致：已发送让位（发送即脱个人标志）、todoOf 双态、
  // 已解决/归档不给；转待办后条目退出看板列（taskZones/agentBlocks 滤
  // isTodoItem），取消待办回原列（归属键不动）
  if (item.shareToUid) {
    /* 已发送：待办入口整体让位 */
  } else if (todoOf(item)) {
    if (!item.resolved) entries.push({ label: t("actions.menu.undoTodo"), icon: "list-x", fn: () => setTodo(item, false) });
  } else if (!item.resolved && !item.archived) {
    entries.push({ label: t("actions.menu.toTodo"), icon: "list-todo", fn: () => setTodo(item, true) });
  }
  if (entries.length === 0) return;
  showItemMenuAt(x, y, entries);
}

/** 触屏长按操作菜单（2026-10-25 collector_160f5769 用户需求「移动端长按
 *  （取消当前长按分类，改成弹额外的操作菜单）」）：主视图长按卡片 = 弹这份
 *  菜单。
 *  手势契约不变（item-card 里）：500ms / 位移 >10px 取消 / 触发后吞 click /
 *  preventDefault contextmenu / vibrate。
 *  ⚠️ 只放卡片图标区**没有**的功能（2026-10-26 collector_abce2c27 用户需求
 *  「把右键菜单里卡片图标已有的功能去掉，只保留没有的那些」——移动端长按
 *  菜单即这里的「右键菜单」）：归类（文件夹）/归档·恢复/标记·撤销已处理/
 *  复制/删除 卡片图标区已各有按钮（触屏常显 60% 透明，见 item-card 动作
 *  行），一律不再进菜单；留存 AI 结构优化、清除 AI 排版、转为待办列表、
 *  转为待办/取消待办、稍后（2026-11-26 collector_a14db82e 补——与桌面右键
 *  同源 deferMenuEntries）。（核心事务设/取消已随功能移除，2026-11-12；暂停
 *  转回进行中已随暂停中体系退役，2026-11-23。） */
type CardMenuItem = Pick<Item, "id" | "title" | "body" | "tags"> &
  Partial<
    Pick<
      Item,
      "createdAt" | "source" | "category" | "metadata" | "inProgress" | "archived" | "claimed" | "resolved" | "shareToUid"
    >
  >;

export function openCardActionMenu(opts: {
  item: CardMenuItem;
  /** 长按按下的坐标（菜单定位）。 */
  x: number;
  y: number;
}): void {
  const { item } = opts;
  const entries: { label: string; fn: () => void; icon: MenuIcon }[] = [];
  // AI 结构优化（2026-10-25）——生成展示排版写 metadata.display
  // AI 结构整理归档（2026-11-03 用户定案，lib/display-archived.ts）：菜单入口全部隐藏
  if (!DISPLAY_ARCHIVED) entries.push({ label: t("actions.menu.aiOptimize"), icon: "sparkles", fn: () => void optimizeDisplay(item) });
  // 撤销/清除（2026-11-02 collector_7f610be5「AI 结构优化后，要允许撤销」）：
  // 有优化前快照走撤销（恢复 prev，错过 toast 6 秒窗口也随时可撤）；旧数据
  // （无快照）维持清除回默认——菜单恒一项、语义精确
  if (!DISPLAY_ARCHIVED) {
    if (hasDisplayPrev(item.metadata)) {
      entries.push({ label: t("actions.menu.undoAiLayout"), icon: "undo2", fn: () => undoAiDisplay(item) });
    } else if (displayOf(item.metadata)) {
      entries.push({ label: t("actions.menu.clearAiLayout"), icon: "eraser", fn: () => clearDisplay(item) });
    }
  }
  if (hasConvertibleList(item.body)) {
    entries.push({ label: t("actions.menu.toChecklist"), icon: "list-checks", fn: () => convertToTaskList(item as Item) });
  }
  // 转为待办 / 取消待办（2026-10-26 collector_abce2c27）：条目级状态，卡片
  // 图标区没有对应按钮——从收集箱隐藏 + 待办 Badge 可筛；已发送条目没有待办
  // 语义（2026-10-30 collector_1952cfdf，与桌面右键菜单同口径）
  if (item.shareToUid) {
    /* 已发送：待办入口整体让位 */
  } else if (todoOf(item)) {
    if (!item.resolved) entries.push({ label: t("actions.menu.undoTodo"), icon: "list-x", fn: () => setTodo(item, false) });
  } else if (!item.resolved && !item.archived) {
    entries.push({ label: t("actions.menu.toTodo"), icon: "list-todo", fn: () => setTodo(item, true) });
  }
  // 稍后（2026-11-26 collector_a14db82e）：长按菜单即移动端的「右键菜单」，
  // 此前没有稍后项——手机上点了徽标解除之后就再没入口放回。项的构成与
  // 桌面右键同源（deferMenuEntries：稍后 / 稍后到… / 调整取消时间 / 取消稍后）
  entries.push(...deferMenuEntries(item));
  // 「交给路由 Agent」显式提交（2026-12-13 collector_4d4fcfc4）：未分类收
  // 集箱条目可显式交给路由 Agent 分拣（写入即 SSE 秒级收走）；已提交 =
  // 撤回。与稍后项同段（同属自动分拣域，一对正反操作挨着放）
  entries.push(...routeNowMenuEntries(item));
  // 今日执行分组（2026-11-05 collector_6c4110af 用户需求「也要支持长按单个
  // 条目放到这个分组」）：长按主菜单的主入口——加入 = 转待办 + 今日标记，
  // 移出只删今日标记（双态随 isTodayExec）；口径与转为待办同（已发送/
  // 已解决/已归档让位）
  if (!item.shareToUid && !item.resolved && !item.archived) {
    entries.push(
      isTodayExec(item)
        ? { label: t("actions.menu.outToday"), icon: "calendar-x", fn: () => setTodayExec([item as Item], false) }
        : { label: t("actions.menu.toToday"), icon: "calendar-check", fn: () => setTodayExec([item as Item], true) }
    );
  }
  if (entries.length === 0) return; // 无卡片没有的动作就不出空菜单
  showItemMenuAt(opts.x, opts.y, entries);
}

/** 菜单项前置图标（固定字面量 SVG，无注入面）：bot = Agent 写入语境，
 *  sparkles = AI 动作（2026-10-25 AI 结构优化）。2026-10-27 collector_f409eb2e
 *  「长按菜单每个菜单项都要带图标」补齐其余动作图标（lucide 同源 path）：
 *  eraser = 清除 AI 排版、
 *  list-checks = 转待办列表、list-todo = 转为待办（与待办系统
 *  分类菜单同款）、list-x = 取消待办、send = @发送、undo2 = 撤销 AI 排版
 *  （2026-11-02 collector_7f610be5）、calendar-check/calendar-x = 加入/移出
 *  今日执行（2026-11-05 collector_6c4110af）。 */
export type MenuIcon =
  | "note"
  | "check"
  | "archive"
  | "bot"
  | "sparkles"
  | "eraser"
  | "list-checks"
  | "list-todo"
  | "list-x"
  | "send"
  | "undo2"
  | "calendar-check"
  | "calendar-x"
  | "folder-kanban"
  | "hourglass"
  | "route";
const MENU_ICON_SVG: Record<MenuIcon, string> = {
  note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 9h8M8 13h6"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="m4 12 5 5 11-11"/></svg>',
  archive: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v10q0 2 2 2h10q2 0 2-2V8m-8 4h2"/></svg>',
  bot: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/><path d="M12 8V4H8"/></svg>',
  hourglass:
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg>',
  "folder-kanban":
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v5"/><path d="M12 2v5"/><path d="M16 2v5"/><rect width="16" height="6" x="4" y="2" rx="2"/><path d="M2 17v1c0 1.1.9 2 2 2h16a2 2 0 0 0 2-2v-1"/><path d="M2 11h20"/><path d="m6 14-2 3 2 3"/><path d="m18 14 2 3-2 3"/></svg>',
  sparkles:
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/></svg>',
  eraser:
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21"/><path d="m5.082 11.09 8.828 8.828"/></svg>',
  undo2:
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>',
  "list-checks":
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 5h8m-8 7h8m-8 7h8"/><path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/></svg>',
  "list-todo":
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 5h8m-8 7h8m-8 7h8"/><path d="m3 17 2 2 4-4"/><rect width="6" height="6" x="3" y="4" rx="1"/></svg>',
  "list-x":
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 5H3"/><path d="M11 12H3"/><path d="M16 19H3"/><path d="m15.5 9.5 5 5"/><path d="m20.5 9.5-5 5"/></svg>',
  send: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/></svg>',
  "calendar-check":
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><path d="m9 16 2 2 4-4"/></svg>',
  "calendar-x":
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><path d="m17 14-5 5"/><path d="m12 14 5 5"/></svg>',
  route:
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></svg>',
};

/** 菜单长名单辅助文案（2026-11-14 搜索菜单三件套）：「更多」折叠切换行与
 *  搜索零命中行——key 放 editors.ts 的 share 族（首个消费方是发项目菜单）。 */
function moreLabel(n: number): string {
  return t("ed.share.projMore", { n });
}
function noMatchLabel(): string {
  return t("ed.share.projNoMatch");
}

/** 条目菜单外壳渲染（右键/长按共用，2026-10-24 从 openItemContextMenu 拆出）：
 *  fixed 按坐标定位 + 视口防溢出 + data-overlay 标记（清 toast 监听）+ 外点关闭。
 *  2026-10-25 起导出——share.ts 的成员选择菜单同款外壳。
 *  2026-11-14 collector_7f4a1819 起支持长名单三件套（发项目菜单驱动，通用能力）：
 *  opts.search = 顶部搜索框（label 子串过滤，大小写不敏感；Enter 执行首个
 *  命中项）；entry.count = 行尾灰色计数徽标；entry.folded = 收进「更多」
 *  折叠区（grid-rows 收拢展开，搜索命中折叠项时直接平铺）。进场轻落淡入
 *  （menu-in），外点/Esc/blur 关闭走退场动画（menu-out）。 */
// icon: 菜单项前置图标（2026-10-25 collector_vvttnd84「名称前边不要用 emoji，用图标」
//  在手写 DOM 菜单的落地——固定字面量 SVG，无注入面）
export function showItemMenuAt(
  x: number,
  y: number,
  entries: {
    label: string;
    fn: () => void;
    icon?: MenuIcon;
    /** 前置成员头像（2026-10-27 collector_69e5737b「@ 人用头像」）：有它
     *  不看 icon——share 菜单成员行首字母/头像，同建议条 MemberAvatar 口径。 */
    avatar?: { name: string; url: string | null };
    /** 行尾计数徽标（2026-11-14 发项目菜单「对项目计数」）：有值显示
     *  tabular 灰色小数字（如历史派发次数），undefined 不占位。 */
    count?: number;
    /** 折叠区条目（2026-11-14「其他的折叠」）：标记的条目聚到菜单尾部的
     *  「更多」折叠区（grid-rows 收拢，点切换行展开）；搜索命中折叠条目时
     *  直接平铺显示（自动展开语义），空搜索恢复折叠态。 */
    folded?: boolean;
  }[],
  opts?: {
    /** 顶部搜索框（长名单防找不到）：placeholder 缺省用通用「搜索」。 */
    search?: { placeholder?: string };
    above?: boolean;
  }
) {
  closeItemMenu();
  const menu = document.createElement("div");
  // data-overlay：手写弹层标记（main.tsx 的清 toast 监听识别用，2026-10-23）
  menu.setAttribute("data-overlay", "menu");
  menu.className =
    "item-action-menu fixed z-[999] overflow-hidden border border-border bg-popover text-sm shadow-lg";
  const listEl = document.createElement("div");
  menu.appendChild(listEl);

  // 菜单项按钮（icon/avatar/count 徽标通用渲染；fn 点击 = 同步关菜单再执行）
  const buildEntryBtn = (e: (typeof entries)[number]): HTMLButtonElement => {
    const b = document.createElement("button");
    b.type = "button";
    if (e.icon || e.avatar || e.count !== undefined) {
      b.className =
        "flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-foreground transition-colors hover:bg-muted";
      if (e.avatar) {
        b.appendChild(memberAvatarDom(e.avatar.name, e.avatar.url, 16));
      } else if (e.icon) {
        const i = document.createElement("span");
        i.className = "item-action-icon shrink-0 text-muted-foreground";
        i.setAttribute("aria-hidden", "true");
        i.innerHTML = MENU_ICON_SVG[e.icon];
        b.appendChild(i);
      }
      const t = document.createElement("span");
      t.className = "min-w-0 flex-1 truncate";
      t.textContent = e.label;
      b.appendChild(t);
      if (e.count !== undefined) {
        const c = document.createElement("span");
        c.className = "shrink-0 text-xs tabular-nums text-muted-foreground";
        c.textContent = String(e.count);
        b.appendChild(c);
      }
    } else {
      b.className =
        "block w-full px-3 py-1.5 text-left text-foreground transition-colors hover:bg-muted";
      b.textContent = e.label;
    }
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      closeItemMenu();
      e.fn();
    });
    return b;
  };

  // 搜索只切换可见性，保留按钮、头像和手动展开状态。
  const rows = entries.map((entry) => ({ entry, button: buildEntryBtn(entry) }));
  const foldedEntries = rows.filter(({ entry }) => entry.folded);
  for (const { entry, button } of rows) if (!entry.folded) listEl.appendChild(button);
  let expanded = false;
  let toggle: HTMLButtonElement | undefined;
  let foldEl: HTMLDivElement | undefined;
  if (foldedEntries.length > 0) {
    // 折叠切换行：chevron 随展开态旋转（CSS 过渡）；计数徽标同口径
    const chev = document.createElement("span");
    chev.className =
      "shrink-0 transition-transform duration-200 [transition-timing-function:cubic-bezier(0.22,1,0.36,1)]";
    chev.innerHTML =
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
    toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className =
      "flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted";
    toggle.appendChild(chev);
    const t = document.createElement("span");
    t.className = "min-w-0 flex-1 truncate";
    t.textContent = moreLabel(foldedEntries.length);
    toggle.appendChild(t);
    // 折叠区：裁剪层 min-h-0 overflow-hidden（grid-rows 0fr↔1fr 可插值）
    const fold = document.createElement("div");
    foldEl = fold;
    fold.className = "menu-fold";
    fold.dataset.open = String(expanded);
    toggle.addEventListener("click", (ev) => {
      ev.stopPropagation();
      expanded = !expanded;
      fold.dataset.open = String(expanded);
      chev.style.transform = expanded ? "rotate(180deg)" : "";
    });
    const inner = document.createElement("div");
    inner.className = "min-h-0 overflow-hidden";
    for (const row of foldedEntries) inner.appendChild(row.button);
    fold.appendChild(inner);
    listEl.appendChild(toggle);
    listEl.appendChild(fold);
  }

  // 搜索时展开匹配的折叠项，Enter 执行首个命中。
  let inputEl: HTMLInputElement | null = null;
  if (opts?.search) {
    const none = document.createElement("div");
    none.className = "px-3 py-2 text-muted-foreground";
    none.textContent = noMatchLabel();
    none.hidden = true;
    listEl.appendChild(none);
    const wrap = document.createElement("div");
    wrap.className = "border-b border-border px-2 py-1";
    inputEl = document.createElement("input");
    inputEl.type = "text";
    inputEl.placeholder = opts.search.placeholder ?? "";
    inputEl.className =
      "w-full rounded-md bg-muted/50 px-2 py-1 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:bg-muted focus:placeholder:text-foreground/70";
    inputEl.addEventListener("input", () => {
      const q = inputEl!.value.trim().toLowerCase();
      let matches = 0;
      for (const { entry, button } of rows) {
        const hit = entry.label.toLowerCase().includes(q);
        if (button.hidden === hit) button.hidden = !hit;
        if (hit) matches++;
      }
      none.hidden = matches > 0;
      if (toggle && foldEl) {
        toggle.hidden = !!q;
        foldEl.dataset.open = String(!!q || expanded);
      }
    });
    inputEl.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" || ev.isComposing) return;
      ev.preventDefault();
      ev.stopPropagation();
      const q = inputEl!.value.trim().toLowerCase();
      const hit =
        q === ""
          ? entries.find((e) => !e.folded) ?? entries[0]
          : entries.find((e) => e.label.toLowerCase().includes(q));
      if (hit) {
        closeItemMenu();
        hit.fn();
      }
    });
    wrap.appendChild(inputEl);
    menu.prepend(wrap);
  }

  document.body.appendChild(menu);
  // 长名单防溢出（2026-11-14 多选「发项目」菜单可列几十个项目）：菜单封
  // 视口高内滚动——低于视口的既有短菜单不受影响（maxHeight 大于实际高度
  // 时零视觉变化），超高名单不再被推成负 top 溢出屏幕顶
  menu.style.maxHeight = `${window.innerHeight - 16}px`;
  menu.style.overflowY = "auto";
  if (opts?.search) menu.style.minWidth = "15rem";
  // 防溢出：按实际尺寸把菜单收回视口内（先定位再挂进场动画——transform
  // 不参与布局，避免测量窗口里带上动画偏移）
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, window.innerWidth - rect.width - 8)}px`;
  if (opts?.above) {
    menu.style.bottom = `${window.innerHeight - y + 8}px`;
    menu.style.maxHeight = `${y - 16}px`;
  } else {
    // 展开「更多」或搜索后菜单会变高。按实际 top 留出底边，缩窗时同步上移。
    const top = `clamp(8px, ${y}px, 100dvh - ${rect.height + 8}px)`;
    menu.style.top = top;
    menu.style.maxHeight = `calc(100dvh - ${top} - 8px)`;
  }
  menu.classList.add("menu-in");
  itemMenuEl = menu;
  window.addEventListener("pointerdown", onDocDownCloseItemMenu, true);
  window.addEventListener("blur", onWinBlurCloseItemMenu);
  window.addEventListener("keydown", onEscCloseItemMenu, true);
  // 搜索框自动聚焦（preventScroll：菜单定位在 focus 之后不被滚动复位）
  inputEl?.focus({ preventScroll: true });
}

/** 卡片首图移除（2026-09-28 用户需求：卡片图同编辑器右键——复制/移除）：
 *  从 body 删该 src 的全部 markdown 引用，清理空洞；toast 撤销兜底。 */
export function removeImageFromBody(item: Item, src: string) {
  const old = item.body ?? "";
  const esc = src.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const body = old
    .replace(new RegExp(`!\\[[^\\]]*\\]\\(${esc}\\)\\s*`, "g"), "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  db.transact(db.tx.items[item.id].update({ body }));
  toast.success(t("actions.imageRemoved"), {
    description: cardTitle(item).slice(0, 40) || undefined,
    action: { label: t("actions.undo"), onClick: () => db.transact(db.tx.items[item.id].update({ body: old })) },
    duration: 6000,
  });
}

/** 卡片首图右键菜单（复制图片/复制链接/移除——指针端 contextmenu 入口；
 *  触屏 contextmenu 是 Android 长按的系统副作用，gate 掉——触屏走卡片
 *  长按手势的 onImageLongPress → showCardImageMenuAt）。菜单动作取
 *  **data-src**（数据层真相：原始 body URL / img-pending marker）而不是
 *  渲染 src——relayUrl 改写过的地址复制出去没用、也匹配不上 body 做移除
 *  （2026-10-06 修正）。editor-images 在 TipTap chunk 里，动态 import 不进主包。 */
export function showCardImageMenu(e: React.MouseEvent, item: Item) {
  if (isTouch) return;
  const el = e.currentTarget as HTMLImageElement;
  const src = el.dataset.src ?? el.src;
  if (!src) return;
  showCardImageMenuAt(item, src, e.clientX, e.clientY);
}

/** 卡片首图菜单（坐标入口——移动端长按图片，2026-10-06 用户需求 3a9a4ded：
 * 长按图片弹「复制图片链接」那套菜单而不是分类浮窗；菜单本体同指针端，
 * 按钮大点击即用）。 */
export function showCardImageMenuAt(item: Item, src: string, x: number, y: number) {
  if (!src) return;
  void import("@/lib/editor-images").then(({ showImageActionMenu }) =>
    showImageActionMenu({
      src,
      x,
      y,
      onRemove: () => removeImageFromBody(item, src),
    })
  );
}

/** 只读卡片图片菜单（2026-11-07 collector_d644013e「移动端长按图片就要弹
 *  操作菜单，无论卡片还是放大视图」）：发给我的/已隐藏/已发送消息卡的长按
 *  与右键入口——与首图菜单同外壳但**不带移除**：别人的条目只读，已发送
 *  消息卡也不在卡面改写 body（要改撤回后进编辑器）。 */
export function showSharedImageMenuAt(src: string, x: number, y: number) {
  if (!src) return;
  void import("@/lib/editor-images").then(({ showImageActionMenu }) =>
    showImageActionMenu({ src, x, y })
  );
}

/** 只读卡片首图右键（指针端 contextmenu 入口；触屏 contextmenu 是 Android
 *  长按的系统副作用，gate 掉——触屏走卡片长按手势 → showSharedImageMenuAt）。 */
export function showSharedImageMenu(e: React.MouseEvent) {
  if (isTouch) return;
  const el = e.currentTarget as HTMLImageElement;
  showSharedImageMenuAt(el.dataset.src ?? el.src, e.clientX, e.clientY);
}

// 取消日期时间识别（badge 右侧叉）拆至 dismiss-due.ts（2026-10-21 行数守卫），
// 复制（copyItem/copyItemRich）拆至 copy.ts（2026-10-22 行数守卫——actions
// 598 超限），re-export 保持调用方 import 路径不变
export { dismissDue } from "./dismiss-due";
export { composeCopyText, copyItem, copyItemRich, copyItemsBatch } from "./copy";
/** 本地路径打开（2026-09-27 用户需求：卡片/编辑器里的路径可点）：桌面 =
 *  opener open_path（Finder/默认应用；capability scope 已含 $HOME/** 等）；
 *  web/移动 = 复制到剪贴板（浏览器打不开本地路径；Android open_path 有
 *  payload bug 不可用）。 */
export function openLocalPath(path: string) {
  if (isDesktop) {
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("plugin:opener|open_path", { path }))
      .catch((err) => toast.error(t("actions.openPathFail", { err: String(err) })));
  } else {
    navigator.clipboard
      ?.writeText(path)
      .then(() => toast.success(t("actions.pathCopied")))
      .catch(() => toast.info(path));
  }
}

/** 外链打开（2026-12-03 collector_27e8c253 用户定案「永远不要在浮层 sheet
 *  打开网页，点击链接全部改开默认浏览器」：inapp 偏好 / 自建浏览窗 /
 *  Custom Tabs 全线退役）：Tauri（桌面/Android/iOS）走 opener 插件无
 *  with → 系统默认浏览器（Android ACTION_VIEW，未设默认时系统弹选择器；
 *  mailto:/tel: 等非 http 协议由系统分发给邮件/电话 app——2026-10-25
 *  collector_8cd20566「点击邮箱不要用内部浏览器打开」语义保留），web 直接
 *  window.open。失败要可见（权限 scope 拒绝/无默认浏览器等），别静默吞掉。 */
export function openExternal(url: string) {
  // iOS WKWebView 忽略 window.open 新窗口请求（点了没反应），恒走 opener
  // 插件（系统默认浏览器，SFSafariViewController 由用户在外面看）
  if (isDesktop || isAndroidApp || isIOSApp) {
    openViaOpener(url);
  } else {
    window.open(url, "_blank", "noreferrer");
  }
}

/** opener 插件打开（系统默认浏览器）。恒无 with——桌面端 with 是「用哪个
 *  程序打开」的程序名，Android 传 inAppBrowser 会变 Custom Tabs 内嵌页
 *  （内置形态），一律不传。 */
function openViaOpener(url: string) {
  import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke("plugin:opener|open_url", { url }))
    .catch((err) => toast.error(t("actions.openLinkFail", { err: String(err) })));
}

// ─── 移回收集箱（取消归类）——2026-10-07 用户需求：条目带 AI 问答记录时
//     先问要不要清掉（清除 = 彻底删除），保留则记录仍随条目（重新归入
//     「疑问」可继续查看）。弹窗期间浮窗已收（弹窗单显规矩）。───
export async function confirmClearAsk(items: Item[]): Promise<boolean> {
  // 有实际轮次才弹确认：空 rounds 骨架（askAuto 关闭态占位 / 面板删空）
  // 没有可清除的问答内容，静默放行
  if (!items.some((it) => (readAsk(it)?.rounds.length ?? 0) > 0)) return false;
  return confirmDialog({
    title:
      items.length > 1
        ? t("actions.clearAskTitleMany", { n: items.length })
        : t("actions.clearAskTitleOne"),
    description: t("actions.clearAskDesc", { questionCat: t("cat.system.question") }),
    confirmText: t("actions.clearAskConfirm"),
    cancelText: t("actions.clearAskKeep"),
    destructive: true,
  });
}

/** 移回收集箱：category 置空 + catOrigin 删键；带问答记录先问（见上）。 */
export async function moveToInbox(items: Item[]): Promise<void> {
  if (items.length === 0) return;
  const clear = await confirmClearAsk(items);
  db.transact(
    items.map((it) => {
      const meta = { ...(it.metadata ?? {}) } as Record<string, unknown>;
      delete meta.catOrigin;
      if (clear) delete meta.ask;
      return db.tx.items[it.id].update({ category: null, metadata: meta });
    })
  );
}

// ─── AI 归类建议审查（2026-10-07 用户需求「AI 归类后先不放进分类，加
//     pending 审查状态，放收集箱顶部，审查后再放入」）───
/** 读条目的待审查建议（autoCat.pending 且有 cat）。**仅收集箱**（category
 *  为空）——条目被手动归走后建议即失效，审查条/置顶排序都不再认（2026-10-07
 *  用户需求「手动归类后卡片上的 AI 建议审查条要消失」）。 */
export function pendingCatOf(it: Item): string | null {
  if (it.category != null) return null;
  const m = (it.metadata as { autoCat?: { cat?: unknown; pending?: unknown } } | undefined)
    ?.autoCat;
  return m?.pending === true && typeof m.cat === "string" && m.cat ? m.cat : null;
}

/** 确认建议：真正归入（catOrigin ai + 判断档去 pending）。归类 = 收纳，
 *  同步解除归档（2026-10-08 用户实锤「归类了还在归档里」——与归类浮窗
 *  apply 同口径，任何归入路径都不留暂存态）。 */
export function acceptAutoCat(item: Item): void {
  const cat = pendingCatOf(item);
  if (!cat) return;
  const meta = { ...(item.metadata ?? {}) } as Record<string, unknown>;
  const mark = { ...(meta.autoCat as Record<string, unknown>) };
  delete mark.pending;
  meta.autoCat = mark;
  meta.catOrigin = { src: "ai", at: Date.now() };
  db.transact(
    db.tx.items[item.id].update({
      category: cat,
      metadata: meta,
      ...(item.archived ? { archived: false } : {}),
    })
  );
  toast.success(t("actions.categorized", { cat: systemCatLabel(t, cat) ?? cat }), {
    duration: 3000,
  });
}

/** 忽略建议：留在收集箱（判断档去 pending 保留——归类记录可查「建议被忽略」）。 */
export function dismissAutoCat(item: Item): void {
  const wasCat = pendingCatOf(item);
  const meta = { ...(item.metadata ?? {}) } as Record<string, unknown>;
  const mark = { ...(meta.autoCat as Record<string, unknown>) };
  delete mark.pending;
  meta.autoCat = mark;
  db.transact(db.tx.items[item.id].update({ metadata: meta }));
  // 拒绝即纠错（2026-10-07 用户需求「拒绝后立即纠正描述」默认开）：被拒
  // 分类的描述误导了这次判断，立即 force 重学吸收边界样本（绕 gap/冷却；
  // learnOnFix 开关见设置「AI 归类」）
  if (wasCat && learnOnFixEnabled()) void forceLearnDesc(wasCat);
}

/** 删除 AI 备注（2026-10-11 用户需求「允许手动删除 AI 的备注，不过它一般由
 *  Agent 自己管理」）：只删 metadata.aiNote 键——读-改-写保留其他键，update
 *  只送 metadata 列（不碰内容/状态字段，与 dismissDue 同模式）。
 *  **带撤回**（2026-10-30 collector_c8f7bec7 用户需求「删除 AI 备注后，允许
 *  撤回」）：删除前的整份 metadata 留在闭包里，toast 的「撤销」原样写回
 *  （与 due-snooze 的撤销同口径——几秒窗口内的并发写会被覆盖，可接受；
 *  同时 aiNote 的有无本身参与待阅判定，整份还原让「删备注 → 已完成」退回
 *  「待阅」也一并复原）。onUndo 交调用方复位本地的即时隐藏标记。
 *  没有备注直接 return：本次写没有任何效果，别弹一条「已删除」+ 撤销的
 *  假操作 toast。 */
export function removeAiNote(item: Pick<Item, "id" | "metadata">, onUndo?: () => void) {
  const prevMeta = { ...(item.metadata ?? {}) } as Record<string, unknown>;
  if (typeof prevMeta.aiNote !== "string" || !prevMeta.aiNote) return;
  const meta = { ...prevMeta };
  delete meta.aiNote;
  // 分轮保留（2026-11-21 collector_a942a131）：删除 = 单值镜像/轮次数组/
  // 会话键三键同删（与 MCP ai_note 空串同口径），不留半套旧数据
  delete meta.aiNotes;
  delete meta.noteSid;
  db.transact(db.tx.items[item.id].update({ metadata: meta }));
  toast.success(t("actions.aiNoteRemoved"), {
    action: {
      label: t("actions.undo"),
      onClick: () => {
        // 原样写回（闭包快照）。撤回是显式用户动作，写失败留给下一轮的
        // live 推送纠偏，不额外弹错。
        db.transact(db.tx.items[item.id].update({ metadata: { ...prevMeta } }));
        onUndo?.();
      },
    },
    duration: 6000,
  });
}

// ─── 手动指定路由（2026-10-26 collector_17cfb158）───
// 路由 Agent 判定不确定留箱（metadata.router.status="unrouted"）的条目，
// 用户点卡片徽标指定项目：打项目标 + 写 manual 标记 → 走 @提及派活同款
// gw 通道（/api/agent-dispatch）直派 cchive 会话（Mac 在线优先）→ 成功
// 改写 dispatched（where/key 留档）。失败保持 manual（徽标仍在，可重点重
// 试）；项目标已落，目标项目会话经 tags 直达——两路兜底。
export async function assignRouteProject(
  item: Pick<Item, "id" | "title" | "body" | "source" | "tags" | "metadata"> & Partial<Pick<Item, "createdAt">>,
  project: string
): Promise<boolean> {
  const now = Date.now();
  const tags = Array.isArray(item.tags) ? item.tags : [];
  const nextTags = tags.includes(project) ? tags : [...tags, project];
  // 手动指定 = 用户明说「现在就派」：稍后闸门同步解除（2026-11-26
  // collector_a14db82e 实锤——标着稍后的条目被手动路由派出去后，「稍后」
  // 徽标还挂在进行中的卡上）。三次写共用这一份基线：后两次原先各铺一遍
  // 调用时刻的 item.metadata 快照，会把第一次写刚清掉的键原样带回来
  const baseMeta = stripDeferKeys(item.metadata);
  // 先落「手动指定」标记 + 项目标（离线也能写——SDK 队列自动补推）
  const execution = executionOf(item.metadata) ?? PROJECT_EXECUTION;
  const manualMark = { at: now, project, conf: null, reason: "手动指定路由", status: "manual", v: 1 };
  db.transact(
    db.tx.items[item.id].update({
      ...(nextTags !== tags ? { tags: nextTags } : {}),
      metadata: {
        ...baseMeta,
        router: manualMark,
      },
    })
  );
  try {
    const r = await postAgentDispatch({ execution, cwd: routeRemoteCwd(project), text: routeBrief(item, project) });
    db.transact(
      db.tx.items[item.id].update({
        metadata: {
          ...baseMeta,
          router: {
            at: now,
            project,
            conf: null,
            reason: "手动指定路由",
            execution,
            status: "dispatched",
            where: r.where,
            key: r.key,
            v: 1,
          },
        },
      })
    );
    logDiag("route", `手动路由已派发 ${item.id} → ${project}（落点 ${r.where || "?"}）`);
    toast.success(t("actions.route.dispatched", { project, where: dispatchWhereText(r) }));
    return true;
  } catch (e) {
    // 网络层 TypeError（Failed to fetch）补同源旁证：断网 / 服务端异常被 CORS
    // 吞（gw 500 事故同款判据，见 diag.fetchFailHint）
    const hint = e instanceof TypeError ? ` ${await fetchFailHint(GW_URL ? ticketEndpoint(GW_URL) : "")}` : "";
    const msg = (e instanceof Error ? e.message : t("err.NETWORK")) + hint;
    // 失败原因要留痕（2026-10-26 collector_c0809d97 用户反馈「派发失败了，原因
    // 也没记到日志里」）：①运行日志（设置→数据→日志，MCP get_device_log 可拉）
    // ②metadata.router.error——重试弹窗直接显示上次为什么失败。
    logDiag("route", `手动路由派发失败 ${item.id} → ${project}：${msg}`, "warn");
    db.transact(
      db.tx.items[item.id].update({
        metadata: {
          ...baseMeta,
          router: { ...manualMark, error: msg.slice(0, 160) },
        },
      })
    );
    // 徽标不再为「已指定」的条目保留（2026-10-27 collector_eef998b2：指定过
    // 就等于派发过，不催办），失败的重试入口收到 toast 上——项目标已落，目标
    // 项目会话经 tags 仍直达，重试只是补一次派发通知。
    toast.error(
      t("actions.route.dispatchFailed", {
        msg,
      }),
      {
        action: { label: t("actions.route.retry"), onClick: () => void assignRouteProject(item, project) },
      }
    );
    return false;
  }
}

// ─── 待阅「指定下一步继续」（2026-10-31 collector_10999e7a 用户需求「待阅
//     那边的 AI 备注弹窗，也要允许指定下一步行动，然后继续」）───
// 用户在待阅 AI 备注弹窗读完交付报告后写下一步行动点「继续」：
// ① 重开条目（resolved:false）+ 归属目标项目（claimedBy + 顶层聚合
//   claimed:true，Agent 视图看板「已领取」区可见）+ 指示写 metadata.
//   resumeNote（继续指示键——MCP search 拉新 note 点名 + 行级
//   resumed_note，Agent 侧零改动即见）；旧 aiNote/reviewedAt 随重开消费
//   （上一轮交付背景已整份进 continueBrief 任务书，库内不再留——留着旧
//   备注会让续做的静默 resolve 把条目重新挂回「待阅」：resolve 清
//   reviewedAt + 旧 aiNote 非空即命中待阅判定，用户看到旧报告重复入队
//   还以为指示没被处理，2026-10-31 collector_d735c3b0 实锤）；
// ② 经 gw /api/agent-dispatch 直派 cchive 会话（assignRouteProject 同款
//   通道），任务书见 lib/review-continue 的 continueBrief。**派回原会话**
//   （2026-10-31 用户实锤「应该派发给原会话的！」）：路由派发在条目
//   metadata.router 留了 key/where，agentSessions 行（hook 回写）有真身
//   sid——dispatch 带 resume:sid + device 定向（原会话在哪侧投哪侧），
//   cchive 侧活会话直接复用追加、死会话 --resume 复活（上一轮上下文/已读
//   的 CLAUDE.md/搜过的代码全在），新会话零成本变原地续做；查不到 sid
//   （手动路由不建行/旧条目无留痕/hook 未回写）或定向失败（Mac 离线等）
//   回落普通 dispatch 新会话——「继续」永远能把活派出去；
// ③ 派发失败不回滚重开（目标项目会话拉新照样看到 resumeNote + 项目 tag
//   两路兜底），toast「重试」补派——派发只是通知，续做语义已落库。
export async function continueFromReview(
  // 结构类型（弹窗链路的卡片行是 Pick+Partial 组合，见 review-continue）
  item: ReviewContinueItem & { tags?: string[] | null },
  nextAction: string,
  project: string,
  override?: AgentExecution,
  quote?: string,
): Promise<boolean> {
  const prev = (item.metadata as Record<string, unknown> | null) ?? {};
  const tags = Array.isArray(item.tags) ? item.tags : [];
  const nextTags = tags.includes(project) ? tags : [...tags, project];
  // 旧交付报告已被用户消费（读完后才指定下一步）——随重开一并摘除，
  // 续做完成后的落位由本轮是否写新备注决定（有新备注进待阅、静默
  // resolve 直接已完成），不再被旧备注拖回待阅。
  const { aiNote: _consumedNote, reviewedAt: _consumedRead, ...rest } = prev;
  // 指示历史（2026-11-19 collector_5e7527bc 用户需求「到待阅后我给了下一步
  // 指示，这个指示也要记录并显示出来」）：resumeNote 单键是「最新一条」
  // 状态位（MCP 拉新点名/任务书消费，resolve 终态即清），多轮「继续」会
  // 互相覆盖——历史追加进 resumeNotes 数组（弹窗展示面读它，跨 resolve
  // 留存＝协作记录），封顶 20 条防长条目膨胀。
  const prevDirectives = Array.isArray(prev.resumeNotes)
    ? (prev.resumeNotes as unknown[]).filter(
        (e): e is { text: string; at: number } =>
          !!e && typeof (e as { text?: unknown }).text === "string"
      )
    : [];
  // resolve 会删除 resumeNote，历史指示须保留本轮配置供备注回看。
  const { origin: original, execution, args, canResume, hint } = reviewPlan(prev, override);
  const directive = { text: reviewInstruction(nextAction, quote), at: Date.now(), execution };
  db.transact(
    db.tx.items[item.id].update({
      resolved: false,
      resolvedAt: null,
      claimed: true,
      // 项目标兜底（手动路由同款）：派发通道挂了，目标项目会话经 tags 直达
      ...(nextTags !== tags ? { tags: nextTags } : {}),
      metadata: {
        ...rest,
        claimedBy: { [project]: true },
        resumeNote: directive,
        resumeNotes: [...prevDirectives, directive].slice(-20),
      },
    })
  );
  const cwd = routeRemoteCwd(project);
  const text = continueBrief(item, nextAction, project, quote);
  // 最新备注的会话优先，缺失时再由派发记录换算。
  const dispatch = { ...args, cwd, text };
  const target = canResume ? hint ?? await resolveResumeTarget(item) : null;
  if (!target && canResume) {
    // 如实留痕+提示，不再静默背刺「已派发」（用户以为回了原会话）
    const why = originalRouterSession(item) ? "claimSid 缺失且行换算未拿到 sid" : "条目无 router 留痕（老条目），无原会话定向依据";
    logDiag("review-continue", `未定位到原会话，开新会话续做 ${item.id}：${why}`, "warn");
  }
  if (target) {
    // 瞬态重试（2026-11-20 collector_b33f4fcb 实锤：resume 定向派发只探一次，
    // 3 分钟前还成功的 Mac 反向隧道因一次瞬态抖动（探测拿到 200 非 JSON）
    // 即判离线 → 回落新会话丢了原会话上下文）。2026-11-22 collector_a3cf0680
    // 实锤重试一次 2s 仍不够——隧道断线重连窗口十几秒，退避 2s/6s/15s 覆盖
    // 自愈窗口（postAgentDispatchWithRetry）。
    try {
      const r = await postAgentDispatchWithRetry({
        ...dispatch,
        resume: target.sid,
        device: resumeDeviceOf(target.where),
      });
      logDiag(
        "review-continue",
        `待阅继续已派回原会话 ${item.id} → ${project}（${target.where} · sid ${target.sid.slice(0, 8)} · 落点 ${r.where || "?"}）`
      );
      toast.success(t("actions.reviewContinue.resumed", { project, where: r.where === "mac" ? "Mac" : "hong1" }));
      return true;
    } catch (e) {
      // 原会话续派失败（Mac 离线/别名失效等）→ 回落新会话，不把「继续」卡死
      const msg = e instanceof Error ? e.message : "?";
      logDiag("review-continue", `原会话续派失败，回落新会话 ${item.id}：${msg}`, "warn");
      try {
        const r = await postAgentDispatch(dispatch);
        // 回落成功 = 成功（2026-11-08 collector_92751452 用户被「已派发…
        // 失败原因：mac 离线」的自相矛盾 error 日志吓到，以为条目丢了）：
        // detail 不带「失败」字样（inferLevel 的 HARD_ERROR_RE 按字义推
        // 级别，成功路径却记 error）+ 显式传 info；原会话为何没续上的
        // 详情在上一条 warn（原会话续派失败…）里已留痕，这里不重复。
        logDiag(
          "review-continue",
          `待阅继续已派发（原会话离线，已回落新会话） ${item.id} → ${project}（落点 ${r.where || "?"}）`,
          "info"
        );
        toast.warning(t("actions.reviewContinue.dispatchedFallback", { project, where: dispatchWhereText(r), msg: msg.slice(0, 80) }));
        return true;
      } catch (e2) {
        const hint2 = e2 instanceof TypeError ? ` ${await fetchFailHint(GW_URL ? ticketEndpoint(GW_URL) : "")}` : "";
        const msg2 = (e2 instanceof Error ? e2.message : t("err.NETWORK")) + hint2;
        logDiag("review-continue", `待阅继续派发失败（原会话与回落双双失败） ${item.id} → ${project}：${msg2}`, "warn");
        queueMetaPatch(item.id, { set: { resumeUnconfirmedAt: directive.at } });
        toast.error(t("actions.reviewContinue.dispatchFailed", { msg: msg2 }), {
          action: { label: t("actions.route.retry"), onClick: () => void continueFromReview(item, nextAction, project, override, quote) },
        });
        return false;
      }
    }
  }
  try {
    const r = await postAgentDispatch(dispatch);
    logDiag("review-continue", `待阅继续已派发 ${item.id} → ${project}（落点 ${r.where || "?"}）`);
    toast.success(
      t(!canResume || original?.agent === "codex" ? "actions.reviewContinue.dispatched" : "actions.reviewContinue.dispatchedFresh", { project, where: dispatchWhereText(r) })
    );
    return true;
  } catch (e) {
    // 网络层 TypeError（Failed to fetch）补同源旁证（assignRouteProject 同款）
    const hint = e instanceof TypeError ? ` ${await fetchFailHint(GW_URL ? ticketEndpoint(GW_URL) : "")}` : "";
    const msg = (e instanceof Error ? e.message : t("err.NETWORK")) + hint;
    logDiag("review-continue", `待阅继续派发失败 ${item.id} → ${project}：${msg}`, "warn");
    queueMetaPatch(item.id, { set: { resumeUnconfirmedAt: directive.at } });
    toast.error(t("actions.reviewContinue.dispatchFailed", { msg }), {
      // 条目已重开+归属+resumeNote——重试只是补一次派发通知，语义同手动路由
      action: { label: t("actions.route.retry"), onClick: () => void continueFromReview(item, nextAction, project, override, quote) },
    });
    return false;
  }
}

/** 行内无会话 ID 时查 agentSessions。派发 key 本身不能用来 resume。 */
async function resolveResumeTarget(
  item: ReviewContinueItem
): Promise<{ sid: string; where: "mac" | "local" } | null> {
  const mark = originalRouterSession(item);
  if (!mark) return null;
  try {
    const r = await db.queryOnce({ agentSessions: { $: { where: { id: mark.key } } } });
    const row = (r?.data?.agentSessions ?? [])[0] as { sid?: unknown } | undefined;
    const sid = typeof row?.sid === "string" ? row.sid : "";
    if (!sid) logDiag("review-continue", `行换算未拿到 sid（claimSid 也缺失）${item.id}，回落新会话`, "warn");
    return sid ? { sid, where: mark.where } : null;
  } catch (e) {
    // 订阅断线/权限不足（成员无 agentSessions view）——如实留痕后回落
    logDiag("review-continue", `行换算查询失败 ${item.id}：${e instanceof Error ? e.message : "?"}`, "warn");
    return null;
  }
}

/** 收集箱排序：AI 建议待审查置顶（稳定排序保组内 createdAt 倒序原序）。 */
export function pendingFirst<T extends Item>(items: T[]): T[] {
  return [...items].sort((a, b) => Number(!!pendingCatOf(b)) - Number(!!pendingCatOf(a)));
}

// ─── quick 历史召回态清空 = 删除该条目（2026-10-11 用户需求「切换历史后
//     编辑清空某个历史项，那就是删除操作；设了删除确认就问一下，没有就
//     直接删」）─── 复用 confirmAndDelete 全链路（skipDeleteConfirm 偏好分支
//     + 回收站/墓碑 + 语音记录联动 + toast）。quick 小窗是被动实例（无 live
//     query），条目从 localStorage 快照取；快照没有的（本机写队列里未同步的
//     quick 新建——主窗挂起未 drain，见 lib/quick-history 的 scanQueued 口径）
//     用队列原始数据拼最小 Item 兜底，回收站恢复走 upsert 语义对缺字段自容。
/** 从本机 SDK 写队列重建某条未同步 quick 条目的原始数据（同 id 多条 ops
 *  顺序合并：新建 op 在前带 source/createdAt，编辑 op 在后带最新内容）。 */
function queuedQuickItem(id: string): Item | null {
  let data: Record<string, unknown> | null = null;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith("realtime_mutations:")) continue;
      let entries: unknown;
      try {
        entries = JSON.parse(localStorage.getItem(k) ?? "[]");
      } catch {
        continue;
      }
      if (!Array.isArray(entries)) continue;
      for (const e of entries) {
        const ops = (e as { ops?: unknown }).ops;
        if (!Array.isArray(ops)) continue;
        for (const op of ops) {
          const o = op as {
            op?: string;
            entity?: string;
            id?: string;
            data?: Record<string, unknown>;
          };
          if (o.op !== "update" || o.entity !== "items" || o.id !== id) continue;
          data = { ...(data ?? {}), ...(o.data ?? {}) };
        }
      }
    }
  } catch {
    /* 尽力而为 */
  }
  if (!data || typeof data.body !== "string" || !data.body) return null;
  return {
    id,
    title: typeof data.title === "string" ? data.title : "",
    body: data.body,
    tags: Array.isArray(data.tags) ? (data.tags as string[]) : [],
    source: typeof data.source === "string" ? data.source : null,
    metadata: (data.metadata ?? {}) as Record<string, unknown>,
    createdAt: typeof data.createdAt === "number" ? data.createdAt : Date.now(),
  };
}

/** quick 召回态清空 = 删除：deleted = 已删（toast 已发）；canceled = 用户取消
 *  确认（调用方维持原状）；missing = 快照与队列都找不到（条目已被他端删除，
 *  调用方按普通清空收场即可）。 */
export async function deleteQuickRecallItem(
  id: string
): Promise<"deleted" | "canceled" | "missing"> {
  // 快照优先（字段最全——resolved/category 等回收站恢复保真）
  const item = readSnapshot().find((it) => it.id === id) ?? queuedQuickItem(id);
  if (!item) return "missing";
  const ok = await confirmAndDelete([item]);
  return ok ? "deleted" : "canceled";
}
