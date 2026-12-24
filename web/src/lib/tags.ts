/** tag 色环：标签名哈希到固定色相（主窗与 quick 编辑器共用，同名同色） */
export const TAG_HUES = [16, 42, 95, 155, 200, 245, 285, 325];

export function tagHue(tag: string): number {
  let h = 0;
  for (let i = 0; i < tag.length; i++) h = (h * 31 + tag.charCodeAt(i)) >>> 0;
  return TAG_HUES[h % TAG_HUES.length];
}

/** 同一序列内 tag 颜色全局互异（2026-10-18 用户定案「每个 tag 都要不同，
 *  不仅是相邻的」）：本命档位被占就顺移找空档；tag 数超过色相档数（鸽笼必撞）
 *  退化为最少使用档位 + 相邻不同，尽量均匀分散。 */
export function assignHues(tags: string[]): number[] {
  const n = TAG_HUES.length;
  const useCount = new Array<number>(n).fill(0);
  const out: number[] = [];
  let prevIdx = -1;
  for (const t of tags) {
    let idx = TAG_HUES.indexOf(tagHue(t));
    if (idx < 0) idx = 0;
    if (useCount[idx] > 0) {
      let free = -1;
      for (let k = 1; k <= n; k++) {
        const c = (idx + k) % n;
        if (useCount[c] === 0) { free = c; break; }
      }
      if (free >= 0) idx = free;
      else {
        // 无空档：选使用最少的档位（均匀分散），避开相邻
        let best = -1;
        for (let c = 0; c < n; c++) {
          if (c === prevIdx) continue;
          if (best < 0 || useCount[c] < useCount[best]) best = c;
        }
        idx = best >= 0 ? best : (idx + 1) % n;
      }
    }
    useCount[idx]++;
    out.push(TAG_HUES[idx]);
    prevIdx = idx;
  }
  return out;
}
