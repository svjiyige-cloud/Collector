// 日/周/月总结字典（域：features/digest/*；设置回看视图 digest-view 已随
// 入口收敛退役，2026-10-28 collector_db1dbea9——总结唯一手动入口 = 顶栏
// 快捷菜单）。
// digest.md.* 是**生成文本**（统计版 md 与 AI prompt 的分区标题/标签），
// 与 UI 文案分开维护；en/digest.ts 用 satisfies 对齐本文件 key——漏译编译报错。
import type { Dict } from "../../types";

const digest: Dict = {
  // ─── 全屏弹窗 ───
  "digest.title.daily": "昨日总结",
  "digest.title.weekly": "上周周报",
  "digest.title.monthly": "上月月报",
  "digest.ack": "知道了",
  "digest.regenerate": "重新生成",
  "digest.generating": "AI 整理中…",
  "digest.genFail": "AI 生成失败，已展示统计版",
  "digest.statsOnly": "统计版",
  "digest.empty": "该时段暂无记录",
  // ─── 指标磁贴点击筛选（2026-11-16 collector_fa02d9f8）───
  "digest.tile.filter": "按「{label}」筛选",
  "digest.tile.listTitle": "「{label}」条目",
  "digest.tile.empty": "该指标下暂无条目",
  "digest.tile.untitled": "（无标题）",
  // ─── 生成文本（分区标题/标签，喂 prompt 与统计版 md）───
  "digest.kind.daily": "日报",
  "digest.kind.weekly": "周报",
  "digest.kind.monthly": "月报",
  "digest.prompt.totals": "整段汇总",
  "digest.md.overview.daily": "今日速览",
  "digest.md.overview.weekly": "本周速览",
  "digest.md.overview.monthly": "本月速览",
  "digest.md.agent": "Agent 交付",
  "digest.md.todo": "待办与提醒",
  "digest.md.data": "数据一览",
  "digest.md.created": "新建",
  "digest.md.done": "完成",
  "digest.md.categorized": "归类",
  "digest.md.due": "到期提醒",
  "digest.md.src": "来源",
  "digest.md.none": "（无）",
  "digest.md.handled": "已处理",
  "digest.md.open": "未处理",
  "digest.md.range.to": "至",
};

export default digest;
