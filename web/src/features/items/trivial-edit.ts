// ─── 微改判定（2026-11-06 collector_7c61038a「我这边修改一个字符，只是
//     删掉了前边的逗号，你也重新生成译文？」）───
// @发送译文链路「值不值得重翻」的单点判定：发送侧编辑已发送消息（
// share-update 的 shareUpdateMeta——微改不清预译）与收件侧缓存沿用
//（share-translate 的迁移分支——hash 变了但内容实质没变多少时沿用旧缓存）
// 共用。删个逗号/换个空白/改一两个字，旧译文完全适用，重跑 AI 既慢又费。
//
// 口径：①归一化（剥全部空白与标点）后相等 → trivial；②归一化后编辑距离
// ≤ max(3, 短串长度×5%) → trivial（单字改动/大小写、长文占比极小的改动）。
// 超长文本（dp 单元超上限）保守判非 trivial——不精确也比卡顿好，且多跑
// 一次 AI 无害。MCP 侧同构判定在 src/trivial-edit.ts（两处口径互指，
// 改这里必须同步改那里）。

/** 内容拼接口径（与 share-translate 缓存 hash、发送侧判定同源）：
 *  标题 + 空行 + 正文，整体 trim。 */
export function contentOf(item: { title?: string | null; body?: string | null }): string {
	return `${item.title ? item.title + "\n\n" : ""}${item.body ?? ""}`.trim();
}

/** 归一化：剥全部空白与标点（中英文标点都在 Unicode \p{P}——「你好，」
 *  与「你好」归一后相等 = 只动了标点，用户原场景）。 */
function normOf(s: string): string {
	return s.replace(/[\s\p{P}]+/gu, "");
}

/** 编辑距离 dp 单元上限（≈1000×1000）：超长退化判非 trivial。 */
const CELL_CAP = 1_000_000;

/** 两段内容是否只差「微不足道」的量（trivial）：是 → 沿用旧译文不重翻。 */
export function trivialEdit(a: string, b: string): boolean {
	if (a === b) return true;
	const na = normOf(a);
	const nb = normOf(b);
	if (na === nb) return true; // 只动了标点/空白
	const m = na.length;
	const n = nb.length;
	if (!m || !n) return false; // 一边实质为空：内容整段增删，不是微改
	const cap = Math.max(3, Math.floor(Math.min(m, n) * 0.05));
	if (Math.abs(m - n) > cap) return false; // 编辑距离 ≥ 长度差：早退省 dp
	if (m * n > CELL_CAP) return false; // 超长保守不 trivial
	// 归一化后编辑距离（Levenshtein；两行滚动数组）
	const w = n + 1;
	let prev = new Int32Array(w);
	let cur = new Int32Array(w);
	for (let j = 0; j <= n; j++) prev[j] = j;
	for (let i = 1; i <= m; i++) {
		cur[0] = i;
		const ca = na.charCodeAt(i - 1)!;
		for (let j = 1; j <= n; j++) {
			const cost = ca === nb.charCodeAt(j - 1)! ? 0 : 1;
			cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
		}
		[prev, cur] = [cur, prev];
	}
	return prev[n]! <= cap;
}
