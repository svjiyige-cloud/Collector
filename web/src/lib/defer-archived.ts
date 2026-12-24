/** 「稍后」功能归档开关（2026-12-13 collector_e3edddec 用户定案「归档稍后
 * 功能（保留代码），但关闭它。现有的稍后条目全部放到收集箱（Agent 不自动
 * 处理）。非路由状态都不自动处理」）。
 *
 * 归档 = 应用内所有「稍后」入口退出运行路径（代码全保留，恢复 = 本常量改
 * false 全链路自动回来）：
 *   ① 输入侧 `/稍后` `/稍等` 指令（lib/quick-defer 的 scan/strip）不再识别
 *      ——token 退化为普通正文文本，装饰高亮同步消失（maskDeferTokens 保留
 *      掩蔽：防 `/稍后` 字样被分类/时间扫描误读）；
 *   ② 卡片「稍后」徽标（deferHoldOn 单点）不再出现；
 *   ③ 菜单「稍后 / 稍后到… / 调整取消时间 / 取消稍后」（deferMenuEntries）
 *      全部隐藏——「稍后到…」弹窗随之不可达（组件保留）；
 *   ④ 路由器到期自动解除（releaseDueDefers）停用——「非路由状态都不自动
 *      处理」：稍后是暂缓不是提交，到期也不再自动重进分拣（router 侧
 *      candidates.mjs 同名单常量，双侧同款纪律）。
 *
 * 存量数据：scripts/drop-defer-keys.mjs 全量清 deferRoute/deferUntil 两键
 * （清后 = 普通收集箱条目，不带 routeNow → Agent 不自动处理，正是用户要的
 * 「全部放到收集箱」）。旧版本客户端（手机未更新窗口期）写入的新稍后键：
 * 徽标/菜单不再展示，isCandidate 的 deferPending 依旧拦巡检（不自动处理），
 * 用户要处理走「交给路由 Agent」（markRouteNow 顺带清两稍后键）。 */
export const DEFER_ARCHIVED = true;
