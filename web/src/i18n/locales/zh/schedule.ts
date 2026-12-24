// 定时/循环 Agent 任务的卡片徽标、预览面板与调控文案（2026-11-07
// collector_f0234458 / collector_1e3c5c3d / collector_3c2b08b5）。
// 状态词与通知侧的「执行信息」同口径；周期文案本身走 when-parse 的
// recurringLabel（i18n），这里只放状态/动作/历史小节。
import type { Dict } from "../../types";

const sched: Dict = {
  // 卡片徽标（瀑布流单行，别太长）
  "card.sched.oneTime": "一次性",
  "card.sched.next": "{label} · 下次 {when}",
  "card.sched.running": "{label} · 执行中",
  "card.sched.done": "{label} · 已完成",
  "card.sched.failed": "{label} · 失败",
  "card.sched.stopped": "{label} · 已停用",
  "card.sched.title": "定时任务：{text}",

  // 「已提交路由」徽标（2026-12-13 collector_4d4fcfc4：routeNow 置位、等待
  // 路由 Agent 收走的窗口指示；点击撤回提交）
  "card.routeNowBadge.label": "路由中",
  "card.routeNowBadge.title": "已交给路由 Agent 分拣，等待收走（点击撤回）",

  // 配对整合卡（collector_63987ff1）：任务行 + 用户原话一张卡
  "card.sched.pair": "我的原话",
  "card.sched.pairHint": "点开查看 / 编辑原条目",

  // 预览面板
  "sched.status.scheduled": "等待执行",
  "sched.status.running": "执行中",
  "sched.status.done": "已完成",
  "sched.status.failed": "失败",
  "sched.status.unknown": "状态未知",
  "sched.status.stopped": "已停用",
  "sched.next": "下次执行 {when}",
  "sched.nextPast": "已到执行时间（等调度器下一轮）",
  "sched.runningHint": "本轮执行中，完成后自动安排下一轮",
  "sched.oneTimeDone": "一次性任务已收档",
  "sched.oneTimeFailed": "一次性任务失败，可重新安排",
  "sched.cycle": "循环：{label}",
  "sched.cycleNone": "循环：一次性",
  "sched.stoppedHint": "已停用（归档即停用），启用后按原计划继续",
  "sched.agent": "来源：{name}",

  // 动作
  "sched.act.runNow": "立即执行",
  "sched.act.runNowHint": "把下次执行时刻改成现在，调度器下一轮巡检即派发",
  "sched.act.cycle": "调整周期",
  "sched.act.when": "改下次时间",
  "sched.act.stop": "停用",
  "sched.act.enable": "启用",
  "sched.act.stopHint": "停用 = 归档该任务，调度器不再派发（可随时启用）",

  // 周期编辑
  "sched.cycle.title": "循环周期",
  "sched.cycle.count": "数量",
  "sched.cycle.unitMinute": "分钟",
  "sched.cycle.unitHour": "小时",
  "sched.cycle.unitDay": "天",
  "sched.cycle.unitWeek": "周",
  "sched.cycle.unitMonth": "月",
  "sched.cycle.unitYear": "年",
  "sched.cycle.weekHint": "每周沿用下次执行时刻的周几",
  "sched.cycle.yearHint": "每年沿用下次执行时刻的月日",
  "sched.cycle.apply": "应用",
  "sched.cycle.cancel": "取消",
  "sched.cycle.hint": "改周期不影响已排定的这一轮：本轮照常执行，之后按新周期滚动",

  // 下次时间编辑
  "sched.when.title": "下次执行时刻",
  "sched.when.apply": "应用",
  "sched.when.cancel": "取消",
  "sched.when.hint": "调整本轮排期时刻；循环任务此后每期也按这个钟点。执行中的任务需等本轮结束",

  // 执行历史
  "sched.history.title": "执行历史",
  "sched.history.count": "执行历史（{n}）",
  "sched.history.empty": "还没有执行记录——到期执行一轮后，每轮报告都会留在这里",
  "sched.history.done": "完成",
  "sched.history.failed": "失败",
  "sched.history.report": "展开报告",
  "sched.history.noNote": "（本轮无结果摘要）",
  "sched.history.due": "计划 {when}",
  "sched.history.where": "落点：{where}",
  "sched.history.whereMac": "Mac 本机",
  "sched.history.whereLocal": "hong1 云端",
  "sched.history.wherePv": "私有服务器",

  // toast
  "sched.toast.runNow": "已排入，调度器下一轮巡检即执行",
  "sched.toast.cycleDone": "周期已改为 {label}",
  "sched.toast.whenDone": "下次执行已改为 {when}",
  "sched.toast.stopped": "已停用（可在归档里启用）",
  "sched.toast.stopUndo": "撤销",
  "sched.toast.enabled": "已启用，按原计划继续",
  "sched.toast.invalid": "输入无效，检查数量后重试",
  "sched.toast.failed": "写入失败，稍后重试",
};

export default sched;
