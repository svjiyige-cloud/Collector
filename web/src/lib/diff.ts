// ─── 轻量文本 diff（2026-10-07 用户需求「语音优化记录用代码 DIFF 红绿呈现」）───
// 字符级 LCS（最长公共子序列）+ 相邻同类合并——中文无词边界，字符级最直观；
// 转写文本量级（几百字）下 O(n·m) 完全够用（Int32Array 矩阵，200×200=4 万
// cell 毫秒级）。零依赖，供语音优化记录对比段渲染。
export type DiffOp = { t: "same" | "del" | "ins"; s: string };

/** diff(a → b)：del = a 中被删的字符，ins = b 中新增的字符。 */
export function diffText(a: string, b: string): DiffOp[] {
  // 转写 diff 里空白无信息（排版改动）：忽略前后与内部空白的差异更聚焦
  const A = [...a];
  const B = [...b];
  const n = A.length;
  const m = B.length;
  if (n === 0 && m === 0) return [];
  // LCS 长度矩阵（+1 哨兵行列）；大文本防御：>2000 字符退化为整段换（近似
  // 无意义，语音转写不会到这个量级，防御性兜底防卡顿）
  if (n * m > 4_000_000) return [...(a ? [{ t: "del" as const, s: a }] : []), ...(b ? [{ t: "ins" as const, s: b }] : [])];
  const dp = new Int32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i * (m + 1) + j] =
        A[i] === B[j]
          ? dp[(i + 1) * (m + 1) + j + 1] + 1
          : Math.max(dp[(i + 1) * (m + 1) + j], dp[i * (m + 1) + j + 1]);
  // 回溯收集操作，相邻同类合并
  const ops: DiffOp[] = [];
  const push = (t: DiffOp["t"], s: string) => {
    const last = ops[ops.length - 1];
    if (last && last.t === t) last.s += s;
    else ops.push({ t, s });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) {
      push("same", A[i]);
      i++;
      j++;
    } else if (dp[(i + 1) * (m + 1) + j] >= dp[i * (m + 1) + j + 1]) {
      push("del", A[i]);
      i++;
    } else {
      push("ins", B[j]);
      j++;
    }
  }
  while (i < n) push("del", A[i++]);
  while (j < m) push("ins", B[j++]);
  return ops;
}

/** diff 结果是否含实质差异（非空白）。 */
export function diffHasChange(ops: DiffOp[]): boolean {
  return ops.some((o) => o.t !== "same" && o.s.trim());
}
