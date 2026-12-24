// 动作与归类体系文案（i18n 分片 B，2026-10-25）：actions 函数库的
// toast/confirm/菜单 + 归类浮窗/分类编辑 + 待办浮窗 + 系统分类名展示映射。
// key 前缀 actions. / cat. / catEdit. / todo.；用户内容（条目标题/分类名）
// 走 {var} 插值不进字典。en/actions.ts 用 satisfies 对齐本文件 key——漏译编译报错。
import type { Dict } from "../../types";

const actions: Dict = {
  // ── 删除/回收站 ──
  "actions.untitled": "无标题内容",
  "actions.nItems": "{n} 条内容",
  "actions.deleteLabelOne": "「{title}」",
  "actions.deleteConfirmTitle": "删除 {label}？",
  "actions.deleteConfirmDesc": "删除后 30 天内可在 设置 → 数据 → 最近删除 恢复。",
  "actions.deletedToast": "已删除 {n} 条",
  "actions.deleteFailed": "删除失败，原内容已保留。",
  "actions.undo": "撤销",
  // 删除 toast 撤销（2026-11-24 collector_df491305「凡是删除操作，都要支持撤回」）
  "actions.restoreDone": "已恢复 {n} 条",
  "actions.restoreFail": "恢复失败——回收站里已找不到该条目（30 天 / 200 条上限会被挤出）",
  // 写权限守卫（2026-10-27 collector_d280dd4d）：成员账户点别人的行做修改时前置拦下
  "actions.readOnlyOther": "这条内容不属于当前账号，只读不能修改——要处理可以发给 Agent",
  // 删除守卫（2026-10-28 collector_48cb0c06）：别人的条目只有创建者本人能删
  "actions.deleteOwnerOnly": "这条内容只有创建者本人能删除",

  // ── 状态流转 toast ──
  "actions.archived": "已归档",  "actions.resolved": "已解决",
  "actions.resolvedMany": "已解决 {n} 条",
  // 待阅 → 已完成（2026-10-27 待阅体系，collector_7cc53735）：待阅条目用户
  // 查阅后的手动确认（actions.markReviewed 的 toast）
  "actions.reviewDone": "已完成",
  // 手动触发探索（2026-10-29 collector_4bdb52a6）：requestExplore 的 toast
  "actions.exploreRequested": "已请求探索",
  "actions.exploreRequestedDesc": "路由器将派 Agent 探索（Mac 空闲时执行）",
  "actions.convertedToTasks": "已转为待办列表",
  // 待办全勾自动完成（2026-11-21 collector_ec49ab2e「最后一个 checkbox 勾完，
  // 整个条目也自动完成」）：toggleTaskLine / 编辑器保存自动 resolve 的 toast
  "actions.todoAutoDone": "待办已全部完成，条目已标记完成",
  "actions.todoSet": "已转为待办",
  "actions.todoUnset": "已放回收集箱",
  // 今日执行分组（2026-11-05 collector_6c4110af）：setTodayExec 的 toast
  "actions.todaySet": "已加入今日执行",
  "actions.todayUnset": "已移出今日执行",
  "actions.groupSet": "已归入分组（{n} 条）",
  "actions.groupSetNamed": "已归入「{name}」",
  "actions.groupUnset": "已移出分组（{n} 条）",
  "actions.todaySetMany": "已加入今日执行（{n} 条）",
  "actions.todayUnsetMany": "已移出今日执行（{n} 条）",
  "actions.imageRemoved": "图片已移除",
  "actions.aiNoteRemoved": "已删除 AI 备注",
  "actions.route.dispatched": "已派发到 {project}（{where}）",
  "actions.route.dispatchFailed": "派发失败：{msg}（项目标已保留，目标项目的会话仍可见）",
  "actions.route.retry": "重试",
  // 待阅「指定下一步继续」（2026-10-31 collector_10999e7a）
  "actions.review.sourceAsk": "通知追问",
  "actions.review.sourceReply": "通知回复",
  "actions.review.ask": "我的追问",
  "actions.review.reply": "我的回复",
  "actions.review.original": "通知原文",
  "actions.review.quote": "引用评论",
  "actions.review.remove": "移除引用",
  "actions.review.comment": "写下对这段内容的评论…",
  "actions.review.send": "发送评论并继续",
  "actions.reviewContinue.hint": "下一步行动——写给 Agent 的续做指示",
  "actions.reviewContinue.hintTouch": "下一步指示",
  "actions.copyOriginal": "复制原文",
  "actions.reviewContinue.directives": "我的下一步指示（{n} 条）",
  "actions.reviewContinue.go": "继续",
  "actions.reviewContinue.dispatched": "已派发继续到 {project}（{where}）",
  "actions.reviewContinue.dispatchedFresh": "继续已开新会话派到 {project}（{where}，未找到原会话线索）",
  "actions.reviewContinue.dispatchedFallback": "原会话续派失败（{msg}），继续已开新会话派到 {project}（{where}）",
  "actions.reviewContinue.resumed": "已派回原会话继续到 {project}（{where}，上一轮上下文已延续）",
  "actions.reviewContinue.dispatchFailed": "继续派发失败：{msg}（条目已重开并归属项目，Agent 拉新仍可见）",
  "actions.categorized": "已归入「{cat}」",

  // ── 移回收集箱 · AI 问答记录确认 ──
  "actions.clearAskTitleMany": "移回收集箱的 {n} 条里有 AI 问答记录，清除吗？",
  "actions.clearAskTitleOne": "移回收集箱时清除 AI 问答记录？",
  "actions.clearAskDesc":
    "清除将彻底删除问答记录（不可恢复）；保留则记录仍在条目上，重新归入「{questionCat}」可继续查看。",
  "actions.clearAskConfirm": "清除",
  "actions.clearAskKeep": "保留",

  // ── 路径/链接打开 ──
  "actions.openPathFail": "打开路径失败：{err}",
  "actions.pathCopied": "路径已复制（本机可直接粘贴打开）",
  "actions.openLinkFail": "打开链接失败：{err}",

  // ── 复制 ──
  "actions.copyPlain": "已复制 · 按住 {mod} 点击可带标签",
  "actions.copyWithTags": "已复制（含标签）",
  "actions.copyBatchDone": "已复制 {n} 条",
  "actions.copyFail": "复制失败",
  "actions.copyFallbackNote": "{why}，已复制纯文本",
  "actions.copyRichUnsupported": "当前环境不支持复制图片",
  "actions.copyRichNoImages": "本条目没有图片",
  "actions.copyRichFail": "图片取回或写入失败",
  "actions.copyRichDone": "已复制图文（图片以文件形式可粘贴发送）",
  "actions.copyImageOnly": "已复制图片（文本未带上）",

  // ── 时间识别取消 ──
  "actions.dueDismissed": "已取消时间识别",
  "actions.recurDismissed": "已取消循环提醒",
  "actions.snoozed": "已顺延到 {when}",

  // ── 卡片菜单（右键/长按共用项；复制/删除用 common.*）──
  "actions.menu.aiOptimize": "AI 结构优化",
  "actions.menu.clearAiLayout": "清除 AI 排版",
  // 撤销（2026-11-02 collector_7f610be5「AI 结构优化后，要允许撤销」）：
  // 有优化前快照时替代「清除」显示——恢复优化前的展示形态
  "actions.menu.undoAiLayout": "撤销 AI 排版",
  "actions.menu.toChecklist": "转为待办列表",
  "actions.menu.toTodo": "转为待办",
  "actions.menu.markDefer": "稍后（暂不自动分拣）",
  "actions.menu.markDeferUntil": "稍后到…（到点自动取消）",
  "actions.menu.releaseDefer": "取消稍后（进自动分拣）",
  "actions.menu.setDeferUntil": "设置取消时间…",
  "actions.menu.editDeferUntil": "调整取消时间（{when}）",
  "actions.deferSet": "已标「稍后」：暂不被路由器自动分拣",
  "actions.deferUntilSet": "已标「稍后」：{when} 自动取消",
  "actions.deferReleased": "已取消稍后：下轮巡检进入自动分拣（长按或右键可放回）",
  "actions.deferInvalid": "请选择将来的时间",
  "actions.menu.markRouteNow": "交给路由 Agent（自动分拣）",
  "actions.menu.releaseRouteNow": "撤回路由提交",
  "actions.routeNowSet": "已交给路由 Agent：分拣中（保存/写入即秒级进入）",
  "actions.routeNowReleased": "已撤回：条目留在收集箱，不再交给路由 Agent",
  "actions.menu.undoTodo": "放回收集箱",
  "actions.menu.toToday": "加入今日执行",
  "actions.menu.outToday": "移出今日执行",
  "actions.menu.sendTo": "发送给…",
  "actions.menu.sendToProject": "发到项目…",

  // ── 分类体系：系统分类名（存储值恒中文，仅展示层映射——systemCatLabel）───
  "cat.inbox": "收集箱",
  "cat.archive": "归档",
  "cat.todo": "待办",
  "cat.system.remind": "提醒",
  "cat.system.question": "疑问",
  "cat.system.link": "链接",
  "cat.system.explore": "探索",
  "cat.system.todo": "待办",
  "cat.system.decision": "决策",
  "cat.system.schedule": "Agent 定时/循环",
  // ── 归类浮窗 ──
  "cat.dialogAria": "归类",
  "cat.searchOrCreate": "搜索或新建分类…",
  "cat.newBtn": "新建",
  "cat.newWithName": "新建「{name}」",
  "cat.emptyHint": "还没有分类——下方输入新建",
  "cat.subHint": "将创建子类 · {parent} 下",
  "cat.topHint": "将创建一级分类",
  "cat.asSubAria": "作为子类",
  "cat.view": "查看",
  // ── 归类结果 toast（CategorySheets 统一发）──
  "cat.movedInboxOne": "已移回收集箱",
  "cat.movedInboxMany": "已将 {n} 条移回收集箱",
  "cat.movedCatOne": "已归入「{cat}」",
  "cat.movedCatMany": "已将 {n} 条归入「{cat}」",
  "cat.movedCatSuffix": "——从收集箱移到分类下",

  // ── 分类编辑面板 ──
  "catEdit.title": "编辑分类",
  "catEdit.descInfo": "「{cat}」 · {n} 条内容",
  "catEdit.namePlaceholder": "分类名",
  "catEdit.dupName": "已存在同名分类「{name}」",
  "catEdit.renamed": "已重命名「{from}」→「{to}」",
  "catEdit.dissolveBtn": "解散分类",
  "catEdit.dissolveHintUnder": "{n} 条内容并入「{parent}」，子类随之挂到其下",
  "catEdit.dissolveHintTop": "{n} 条内容回收集箱，子类提为一级分类",
  "catEdit.dissolveHintEmpty": "分类为空，仅移除该分类节点",
  "catEdit.deleteAllBtn": "删除全部内容",
  "catEdit.deleteHint": "{n} 条内容连同子类一并删除，30 天内可在最近删除恢复",
  "catEdit.deleteHintEmpty": "暂无条目，仅移除分类及子类节点",
  "catEdit.confirmTitle": "删除「{name}」{scope}？",
  "catEdit.scopeSub": "及其子类（{kids}）的 {n} 条内容",
  "catEdit.scopeOnly": "的 {n} 条内容",
  "catEdit.kidsSep": "、",
  "catEdit.moreKids": " 等",
  "catEdit.confirmDesc": "整个子树的条目都会删除；30 天内可在 设置 → 数据 → 最近删除 恢复。",
  "catEdit.confirmBtn": "删除全部",
  "catEdit.deletedLiftUnder": "已删除「{name}」——{n} 条并入「{parent}」",
  "catEdit.deletedLiftTop": "已删除「{cat}」——{n} 条回收集箱，子类提为一级",
  "catEdit.deletedLiftEmpty": "已删除「{name}」",
  "catEdit.deletedAll": "已删除「{cat}」子树及 {n} 条内容（最近删除可恢复）",
  "catEdit.archiveEmpty": "「{name}」下没有可归档的条目",
  "catEdit.archiveConfirmTitle": "归档「{name}」全部条目（{n} 条）？",
  "catEdit.archiveConfirmDesc": "分类保留，条目全部移入归档——归档视图可逐条恢复。",
  "catEdit.archiveConfirmBtn": "全部归档",
  "catEdit.archivedAll": "已归档 {n} 条——归档视图可恢复",
  "catEdit.moveBtn": "转移分类",
  "catEdit.moveHint": "{n} 条内容（含子类）整体移到另一分类下",
  "catEdit.moveHintEmpty": "暂无条目，仅移动分类节点",
  "catEdit.moveTargetHint": "「{cat}」及其子类将整体挂到所选分类下",
  "catEdit.moveTargetEmpty": "没有可选的目标分类",
  "catEdit.moved": "已将「{from}」转移到「{to}」（{n} 条）",

  // ── 待办浮窗 ──
  "todo.title": "待办",
  "todo.openInMain": "点击在主窗口打开该条目",
  "todo.backToMain": "回到主窗口",
  "todo.collapseBall": "缩成小球",
  "todo.expandBall": "展开待办浮窗",
  "todo.closeFloat": "关闭浮窗",
  "todo.connecting": "连接中…",
  "todo.empty": "没有待办事项",
};

export default actions;
