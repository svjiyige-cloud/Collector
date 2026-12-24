// 路由日报字典（域：features/digest/router-daily-dialog.tsx；数据由
// router 侧 lib/router-daily.mjs 生成到 settings 行 routerDaily:<date>）。
// en/router-daily.ts 用 satisfies 对齐 key——漏译编译报错。
import type { Dict } from "../../types";

const routerDaily: Dict = {
  "routerDaily.title": "路由日报",
  "routerDaily.desc": "每日路由调度汇总：各项目派发量、重派、未归属与各阶段耗时。",
  "routerDaily.empty": "这天没有路由日报",
  "routerDaily.emptyHint": "路由每天 06:00 后汇总昨日账本；首次部署会回填最近 7 天。",
  "routerDaily.prev": "前一天",
  "routerDaily.next": "后一天",
  "routerDaily.close": "关闭",
  // 指标磁贴
  "routerDaily.tile.created": "新建",
  "routerDaily.tile.dispatched": "派发",
  "routerDaily.tile.redispatch": "重派",
  "routerDaily.tile.unrouted": "未归属",
  "routerDaily.tile.resolved": "完成",
  // 项目派发量
  "routerDaily.projects": "各项目派发量",
  "routerDaily.projects.empty": "当日无派发",
  "routerDaily.projects.redispatch": "重派 {n}",
  "routerDaily.projects.resolved": "完成 {n}",
  // 阶段耗时
  "routerDaily.latency": "阶段耗时",
  "routerDaily.latency.dispatch": "接受 → 分拣",
  "routerDaily.latency.completion": "分拣 → 完成",
  "routerDaily.latency.total": "接受 → 完成",
  "routerDaily.latency.avg": "平均",
  "routerDaily.latency.p50": "中位",
  "routerDaily.latency.p95": "P95",
  "routerDaily.latency.n": "{n} 条样本",
  "routerDaily.latency.none": "当日无已完成样本",
  // 重派 / 未归属
  "routerDaily.redispatch": "重派条目",
  "routerDaily.redispatch.empty": "当日无重派",
  "routerDaily.unrouted": "未归属条目",
  "routerDaily.unrouted.empty": "当日无未归属",
  "routerDaily.badge.unrouted": "留箱",
  "routerDaily.aux": "疑问 {q} · 待办 {t} · 探索 {e} · 派发失败 {f}",
  "routerDaily.generatedAt": "生成于 {time}",
};

export default routerDaily;
