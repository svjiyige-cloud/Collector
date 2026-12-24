/**
 * 通知中心多选「全选」的目标集与判定（2026-11-09 collector_81ca16a1
 * 「系统通知弹窗底部的多选，是多选未读的那些通知啊！不要勾选已读（折叠）
 * 的那些」）：多选**只覆盖未读**——已读回看不展开、不出勾子、不进目标集。
 * 纯函数提取供 notice.tsx 与 scripts/smoke-notice-select.mjs 共用（同款
 * 代码单测先例，DISPATCH-REPORT 2026-11-05 hourly）；多选语义已四次迭代
 * （L3h1evXB 多选删除 / 6DdGyByB 已发送同款 / MjPO6bp4 全选未读优先 /
 * Cddw3tmk 彻底排除已读），回归有据。
 */

/** 有 id 的最小行形状（不依赖 Item 类型——realtime 域的环不进本文件）。 */
export interface SelectableRow {
	id: string;
}

/** 全选目标集 = 全部未读（已读不参与）。 */
export function selectAllTarget<T extends SelectableRow>(unread: T[]): T[] {
	return [...unread];
}

/** 是否已「全选」：目标集非空且全部在勾选集中（手动多勾不影响判定）。 */
export function isAllSelected<T extends SelectableRow>(target: T[], selIds: ReadonlySet<string>): boolean {
	return target.length > 0 && target.every((x) => selIds.has(x.id));
}

/** 点「全选」的新勾选集：补齐目标集，保留已手动勾上的其他条目。 */
export function mergeSelectAll<T extends SelectableRow>(prev: ReadonlySet<string>, target: T[]): Set<string> {
	return new Set([...prev, ...target.map((x) => x.id)]);
}
