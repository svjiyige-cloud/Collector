/** AI 结构整理归档开关（2026-11-03 用户定案 collector_781e8f64「全应用
 * 归档 AI 结构整理（暂时不要移除相关代码）」——起因 collector_782f361b：
 * edan 发来的条目带着发送侧 AI 整理的英文 display，收件卡片上看到的不是
 * 中文译文而是 AI 结构块，用户实锤「直接显示翻译后的中文就成了呀，你用
 * AI 整理干什么？！」）。归档 = 应用内所有 AI 结构整理功能退出运行路径：
 *
 *   ① 菜单入口（桌面右键 / 看板长按 / 移动长按的「AI 结构优化 / 撤销
 *      AI 排版 / 清除 AI 排版」）全部隐藏（actions.ts 三处 gate）；
 *   ② 渲染面 displayOf 恒 null（lib/card-display 单点短路）——存量
 *      metadata.display（含别人发来的条目随共享原件带来的）不再被卡片
 *      消费，全部回默认渲染；收件条目由既有译文链路直接显示翻译中文；
 *   ③ 瀑布流高度估算 displayHeight 走 displayOf 自动同步归零。
 *
 * **代码全保留**（lib/optimize-display.ts / card-display.ts 槽位体系 /
 * worker /api/optimize 路由零删除），云端存量 metadata.display/displayPrev
 * 不清洗（数据保留，仅渲染层不再消费）。恢复 = 本常量改 false，全链路
 * 自动回来。 */
export const DISPLAY_ARCHIVED = true;
