// 看板/多选/分组/标签筛选/提醒横幅/主题/待办列表（i18n 分片，2026-10-25
// collector_4c928afe「所有东西适配用户语言」——TaskZones/AgentBanner/
// SelectToolbar/SearchGroups/TagFilterBar/remind-banner/ThemeSegmented/
// task-list-view 的硬编码中文收口；复用 key 见 actions.*/cat.*/common.*）。
import type { Dict } from "../../types";

const board: Dict = {
  // AgentBanner（看板横幅 + 底部 sheet）
  "board.task.hours": "本轮已过 {n} 小时",
  "board.task.overdue": "本轮暂无结果",
  "board.task.waiting": "等待值守核查",
  "board.task.dispatching": "值守派发待确认",
  "board.task.handling": "值守已接手",
  "board.task.blocked": "需要你决定",
  "board.task.decision": "等待你确认，请查看通知",
  "board.task.unconfirmed": "派发未确认",
  "board.agentWorking": "Agent 正处理 {label}",
  "board.agentWorkingMany": "Agent 正处理 {n} 个项目",
  "board.agentView": "Agent 视图",
  "board.claimedN": "进行中 {n}",
  "board.claimed": "进行中",
  "board.nProjects": "（{n} 个项目）",
  // 待阅（2026-10-27 collector_7cc53735 待阅体系）：agent resolve 且带 AI 备注
  //（交付报告）的条目的中间态——Agent 视图待阅区，用户查阅后手动标记已完成
  "board.review": "待阅",
  "board.reviewN": "待阅 {n}",
  // 待阅分区默认折叠（2026-10-27 collector_36c525ae）：标题行即展开开关
  "board.reviewExpand": "展开待阅",
  "board.reviewCollapse": "收起待阅",
  "board.reviewLoading": "加载待阅…",
  // 纯待阅横幅（无已领取，只剩 agent 交付报告待查阅时的入口文案）
  "board.agentReviewOnly": "Agent 交付 · {n} 条待阅",
  // Agent 视图一键收起（2026-10-31 collector_f4daabe8「桌面端要允许把
  // Agent 视图收起来，显示核心的收集箱内容；一般就显示收集箱，只有有
  // 已领取时才展开」）：吸顶行按钮——agent 形态显「收起」，收起态显
  //「Agent 视图 · N」（board.agentView）；快照语义见 agent-zone-off.tsx
  "board.agentViewCollapse": "收起",
  "board.agentViewCollapseTitle": "收起 Agent 视图，显示收集箱",
  "board.agentViewExpandTitle": "展开 Agent 视图",
  // 收件系统通知（useSharedNotify，2026-10-28 @发送四连修④）
  "share.notifyTitle": "收到新分享",
  // 单条收件系统通知带发送者（2026-11-08 collector_4d42f868「通知要提示是谁
  // 发来的」）：多条保持聚合文案
  "share.notifyFrom": "{name} 发来了新消息",
  // 多条同源也报出发送者（2026-11-08 collector_f4ee5797）
  "share.notifyFromN": "{name} 发来了 {n} 条新内容",
  "share.notifyBodyN": "{n} 条新内容发给了我",
  // 别人对我的消息做了原生反应（2026-11-14 collector_386a283d）：静音通知
  // （可以通知但不响铃），点击不跳转——反应 chip 在「已发送」消息上
  "share.notifyReaction": "{name} 回应了你的消息 {emoji}",
  // 已读消息更新系统通知（2026-11-02 collector_a656f14d「提示更新」）：
  // 点击直达预览并展开 diff（SHARED_FOCUS_EVENT 同收件通知通道）
  "share.updNotifyTitle": "消息已更新",
  "share.updNotifyBody": "你已读过的消息有更新——点开查看变更",
  // 通知到达提醒（useNoticeNotify，2026-10-29）
  "notice.notifyTitle": "Collector 通知",
  "notice.notifyBodyN": "{n} 条新通知",
  "notice.popupAria": "新通知横幅，点击打开通知中心",
  // 通知可操作 Action + id 复制（2026-11-06 collector_752af424）：动作标签
  //（系统默认 label 的 i18n 映射——写入方自定义 label 原样显示）、周期输入、
  // 停用 toast（带撤销，不弹确认框——弹窗单显纪律）
  "notice.actions.cycle": "调整周期",
  "pvdebug.confirmHint": "同意后 30 分钟内，team 主可以你的身份打开一个调试窗口（只能查看与操作你视角的数据，凭据始终掩码），随时可在设置里收回。",
  "pvdebug.deny": "拒绝",
  "pvdebug.grant30": "同意调试 30 分钟",
  "pvdebug.grantedToast": "已授权远程调试（30 分钟）",
  "pvdebug.deniedToast": "已拒绝调试请求",
  "pvdebug.failToast": "操作失败，请重试",
  "notice.actions.stop": "停用",
  "notice.actions.open": "打开",
  // 定位条目（2026-11-07 collector_3d2e551b「要允许我快速定位到具体的条目，
  // 然后进行控制」）：通知动作行的跳转入口——跳到目标任务条目并落选中态
  "notice.actions.locate": "定位条目",
  "notice.actions.locateArchived": "目标任务已停用（归档中）",
  "notice.actions.stopped": "任务已停用",
  "notice.actions.targetMissing": "目标任务条目不在当前数据池",
  "notice.actions.noScheduleConfig": "目标任务没有定时配置",
  // dispatch-cloud（2026-11-08 collector_56389512「Mac 离线要支持直接在云端
  // 执行」）：暂缓通知的「云端执行」钮——写指令、router 立即改派 hong1
  "notice.actions.dispatchCloud": "云端执行",
  "notice.actions.dispatchCloudDone": "已改派云端执行——云端会话即将开跑",
  "notice.actions.dispatched": "任务已派发",
  // confirm 回执按钮（2026-11-25 mobbin 群发确认）：点击即回执发起会话
  "notice.actions.confirm": "确认",
  "notice.actions.confirmDone": "已回执——按钮点击过了，回执已送达",
  "notice.actions.confirmSent": "回执已发回原会话（{where}），对方继续执行",
  "notice.actions.confirmFallback": "原会话续派失败，回执已交新会话（{where}）接管",
  "notice.actions.confirmFresh": "发起会话已不在，回执已交新会话（{where}）执行",
  "notice.actions.confirmQueued": "确认已记入收集箱，等待派发执行",
  "notice.actions.confirmFail": "回执发送失败：{msg}",
  // run 程序化动作（2026-11-25 collector_14d311aa）：按钮自带自包含任务书，
  // 点击派全新最小会话执行（不回原会话、不带通知正文——省 token）
  "notice.actions.run": "执行",
  "notice.actions.runDone": "已执行——动作已派发过，别重复点",
  "notice.actions.runSent": "动作已派出（{where}），全新会话直接执行",
  "notice.actions.runFail": "动作派发失败：{msg}",
  "notice.actions.runNoProject": "动作缺执行项目（写入方没给 project，通知本身也无项目线索）",
  "notice.actions.cycleTitle": "调整循环周期",
  "notice.actions.cycleHint": "改完后当前这轮照常执行，之后按新周期滚动（时分不变）",
    "notice.actions.cycleMin": "分钟",
"notice.actions.cycleHour": "小时",
  "notice.actions.cycleDay": "天",
  "notice.actions.cycleWeek": "周",
  "notice.actions.cycleApply": "应用",
  "notice.actions.cycleCancel": "取消",
  "notice.actions.cycleInvalid": "周期无效：每 1-24 小时、每 1-31 天、每周",
  "notice.actions.cycleDone": "循环周期已改为「{label}」",
  "notice.actions.stopDone": "已停用该定时任务",
  "notice.actions.stopUndo": "撤销",
  "notice.actions.failed": "操作失败",
  "notice.actions.more": "更多操作",
  "notice.copyId": "复制通知 id",
  "notice.idCopied": "已复制通知 id",
  "notice.idCopyFail": "复制失败",
  // 下一步指令（2026-11-10 collector_8a66aa32「系统通知这边也要允许下一步
  // 指令，发回原会话，继续执行」）：会话型通知（定时任务完成/失败）上的
  // 「下一步」chip——点击展开输入，resume 派回产生本通知的执行会话
  "notice.nextStep.chip": "下一步指令",
  "notice.nextStep.hint": "下一步指令（Enter 换行，⌘/Ctrl+Enter 发送）",
  // 触屏短版：手机上没有 ⌘/Ctrl 键，键位提示不成立（2026-11-22 placeholder 移动端适配）
  "notice.nextStep.hintTouch": "下一步指令",
  // 追问（2026-11-23 collector_ea1562f4「像这种通知可以加上下一步指令嘛，方便
  // 我直接追问」）：无 continueSession 留痕的通知（HTTP 告警/报告类）的
  // 下一步入口——落收集箱由路由派发，与 resume 形态同一交互语言
  "notice.nextStep.askChip": "追问",
  "notice.nextStep.askHint": "输入追问内容…",
  "notice.nextStep.configuredFresh": "已在 {where} 新开 {agent} 会话，随指令附上通知内容",
  "notice.nextStep.askDone": "已交给路由 Agent 处理（不进收集箱）",
  "notice.nextStep.go": "继续",
  "notice.nextStep.resumed": "已发回原会话（{where}），继续执行",
  "notice.nextStep.fresh": "原会话不可寻，已开新会话执行（{where}）",
  "notice.nextStep.fallback": "原会话暂时离线，已提交续接请求（{where}）",
  "notice.nextStep.fail": "派发失败：{msg}",
  // 已发送灰态（2026-11-25 collector_a7364f0a 乐观更新）：点击当帧 chip 即转此态
  "notice.nextStep.submitted": "已提交",
  "notice.nextStep.sent": "已发送",
  // 直接回复（2026-12-22 collector_f2c39629「像这种需要决策的反馈，为什么不
  // 直接在 collector 那边提供输入入口呢？方便我直接回复啊」）：等用户决定/
  // 回复的通知（标题或正文带「待决定/需要决策」请求标签）直接摊开输入行，
  // chip 与占位换回复语义——不再藏在灰字「追问」后面
  "notice.nextStep.replyChip": "回复",
  "notice.nextStep.replyHint": "输入决定或回复…",
  "notice.nextStep.internal": "给 Agent 的内部说明",
  "notice.nextStep.internalHint": "仅供 Agent 查看，可留空",
  "notice.nextStep.customer": "给反馈用户的回复",
  "notice.nextStep.customerHint": "由 Agent 代发，留空则不回复用户",
  "notice.nextStep.agentOnly": "仅发给 Agent",
  "notice.nextStep.reviewCustomer": "预览用户回复",
  "notice.nextStep.overflow": "请缩短内容，超出 {n} 个字符",
  "notice.nextStep.confirmHint": "确认后，Agent 将核实反馈并只向提交者发送以下正文。",
  "notice.nextStep.editReply": "返回编辑",
  "notice.nextStep.confirmReply": "确认委托代发",
  "notice.nextStep.replySend": "发送回复",
  "notice.nextStep.replyResumed": "回复已发回原会话（{where}），继续执行",
  "notice.nextStep.viaRouter": "按来源通知派发，可能新建会话",
  "notice.nextStep.viaOrigin": "优先回复原会话 · {project}",
  "notice.nextStep.viaProject": "将在 {project} 新建会话",
  "notice.nextStep.picked": "已回复「{label}」",
  "notice.nextStep.replyWith": "回复「{label}」",
  "notice.nextStep.collapse": "收起输入框",
  "notice.nextStep.custom": "自定义回复",
  "notice.nextStep.noReceipt": "未确认送达。请在设备上线后核对会话，若未收到，可用下方原文重发。",
  "notice.nextStep.unconfirmed": "未能确认原会话已收到消息，请先核对再重试。",
  "notice.nextStep.replyFresh": "已将回复发送到新的 {agent} 会话（{where}）",
  "notice.q.hint": "追加指令…",
  "notice.q.hintTouch": "追加指令…",
  "notice.q.send": "发送引用评论",
  "notice.q.go": "连同引用发回原会话",
  "notice.q.close": "收起引用指令框",
  // 划选标注（2026-12-05 collector_8833a99b 通知中心多卡划选添注：标注默认
  // 暂存后批量发，「发送」= 急用立即派回原会话）
  "notice.draft.hint": "输入批注…（{key} 发送）",
  "notice.draft.hintTouch": "输入批注…",
  "notice.draft.annotate": "标注",
  "notice.draft.annotateTitle": "仅标注暂存，稍后在底部批量发送",
  "notice.draft.send": "发送",
  "notice.draft.saved": "已标注，稍后可在底部「发送标注」批量发送",
  "notice.draft.sendOne": "发送这条标注到原会话",
  "notice.draft.remove": "移除标注",

  // SelectToolbar（多选操作条）
  "board.selected": "已选",
  "board.selectAll": "全选",
  "board.deselectAll": "取消全选",
  "board.categorize": "归类",
  "board.dispatchProject": "发项目",
  "board.copyBatch": "复制",
  "board.copyBatchResolve": "复制并完成",

  // TagFilterBar（标签筛选条）
  "tagbar.todo": "待办",
  "tagbar.removeTagAria": "移除标签 {tag}",
  "tagbar.removeTagTitle": "移除标签（所有条目）",
  "tagbar.moreAria": "展开其余 {n} 个标签",
  "tagbar.collapse": "收起",
  "tagbar.clear": "清除",

  // remind-banner（到期横幅）
  "remind.overdueN": "{n} 条已到期",
  "remind.tapToView": "点击查看",
  "remind.expiredTitle": "已过期",
  // 今日执行分组（2026-11-05 collector_6c4110af）：待办视图置顶分组标题 + 多选工具条双态
  "board.todayExec": "今日执行",
  "board.otherTodos": "其他待办",
  "board.toToday": "今日执行",
  "board.outToday": "移出今日",
  // 今日计划过期滚动分组（2026-11-22 collector_f256ab85）：当天未完成保
  // 留，按标记天龄往下滚——昨日 / 前日 / N 日前未完成（虚拟分组跨午夜自滚）
  "board.yesterdayUnfinished": "昨日未完成",
  "board.dayBeforeUnfinished": "前日未完成",
  "board.daysAgoUnfinished": "{n} 日前未完成",
  // 待办自建分组（2026-11-20 collector_4b5d5f73）：分组选择浮窗 + 区块
  "board.groupPick": "归入分组",
  "board.groupNew": "新建分组",
  "board.groupEmptyHint": "还没有分组，输入名称新建",
  "board.groupLeave": "移出分组",
  "board.groupTargets": "已选 {n} 条",
  "board.groupDissolve": "解散分组",
  "board.groupDissolveTitle": "解散「{name}」？",
  "board.groupDissolveDesc": "组内 {n} 条将移出分组，回到其他待办。",
  "board.groupDissolveDescEmpty": "该分组没有条目，将直接解散。",
  // 顺延（2026-10-29 collector_419d9f92）
  "remind.snooze": "顺延",
  "remind.snoozeHint": "顺延到期提醒（3 天、7 天、10 天或自定义）",
  "remind.snoozeDays": "{n} 天后",
  "remind.snoozeCustom": "自定义日期…",
  "remind.snoozeTitle": "顺延到期提醒",
  "remind.snoozeDate": "顺延日期",
  "remind.snoozeTime": "顺延时刻",
  "remind.snoozeInvalid": "请选择将来的时间",
  // 到期内容弹窗（2026-11-05 collector_deadf813「直接弹窗显示条目内容，下边放顺延」）
  "remind.gotIt": "知道了",
  "remind.gotItHint": "本条从到期横幅消掉（跨端同步）",

  // 调度 Agent 停滞横幅（router-stall-banner，2026-10-29 collector_d27046e0
  // 「远程调度 Agent 长时间不处理新的条目，要在应用内看到指示」）
  "router.stalled": "调度 Agent 已 {ago} 未巡检",
  "router.stalledHint": "新条目暂不会被派发",
  // 收集箱处理关闭提示横幅（RouterAutoSortOffBanner，2026-11-19
  // collector_b262c56f「把开启或关闭收集箱处理放到首页来」）——关闭期间
  // 常驻提示 + 点击一键恢复（「关」向在顶栏快捷菜单开关行）
  "router.autoSortOff": "收集箱处理已关闭",
  "router.autoSortOffHint": "新条目留在收集箱，等人工处置，不再自动分拣派发",
  "router.autoSortResume": "恢复",
  // fmtAge 年龄单位（lib/router-status，横幅与设置面板共用）
  "router.ageSec": "{n} 秒",
  "router.ageMin": "{n} 分钟",
  "router.ageHourM": "{h} 小时 {m} 分",
  "router.ageHour": "{h} 小时",

  // ThemeSegmented（主题三段）
  "theme.light": "浅色",
  "theme.dark": "深色",
  "theme.system": "跟随系统",

  // task-list-view（待办列表渲染）
  "task.markDone": "标记完成",
  "task.markUndone": "标记未完成",
  "task.copyLine": "复制这条",
  "task.moreItems": "… 共 {n} 项，点开查看全部",
};

export default board;
