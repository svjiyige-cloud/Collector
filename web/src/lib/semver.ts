/**
 * 简化 semver 比较（2026-10-26 发版内测通道配套）：覆盖本项目版本号形态
 * （`x.y.z`、`x.y.z-beta.N`，以及 prerelease 再分段的 `x.y.z-beta.N.M`），
 * next > cur 才 true。
 * 规则（标准 semver 子集）：
 * - 先比 x.y.z 三段数值；
 * - 同 base：prerelease 低于正式版——本机正式版不被同号内测打扰，本机
 *   内测版对同号正式版视为新版（beta → 正式是升级）；
 * - prerelease 之间逐段比（beta.2 > beta.1；beta.40.2 > beta.40，且
 *   beta.40.2 < beta.41）——纯数字段按数值比，否则按字面比，全等时段数
 *   少的小。⚠️ 2026-11-22 前只取 prerelease 末尾那个数字：真机测试包
 *   `0.29.16-beta.40.2` 被当成 beta.2，比线上 beta.40「旧」，装上即被
 *   应用内更新静默覆盖回线上包（collector_5cdb9be2 排查中实锤）。
 * 畸形输入宽松防御（core 非数字段按 0，与旧实现 NaN 惯性的失败方向一致）。
 * 桌面端不走这里——tauri updater 插件内部 semver 语义本就正确；这是
 * Android 自制更新检查（updater.ts）的比对源。
 */
/** 是否内测号（x.y.z-beta.N）——发版脚本对 prerelease 不推进 downloads/latest
 *  稳定入口（版本化目录照传），落地页据此切换下载直链（2026-10-28
 *  collector_5fcbe318「下载页一直 0.29.3」：stable 0.29.3 后连发 43 个 beta
 *  全不动稳定入口，下载页链接全指旧包）。 */
export function isPrerelease(v: string): boolean {
  return v.indexOf("-") >= 0;
}

type Seg = number | string;
const parsePre = (s: string): Seg[] =>
  s.split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p));

/** prerelease 逐段比较：负/零/正 = a 小于/等于/大于 b。 */
function cmpPre(a: Seg[], b: Seg[]): number {
  for (let k = 0; k < Math.max(a.length, b.length); k++) {
    const x: Seg | undefined = a[k];
    const y: Seg | undefined = b[k];
    if (x === undefined) return -1; // 全等时段数少的小
    if (y === undefined) return 1;
    const xn = typeof x === "number";
    const yn = typeof y === "number";
    if (xn && yn) {
      if (x !== y) return x < y ? -1 : 1;
    } else if (xn !== yn) return xn ? -1 : 1; // 数字段小于非数字段
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

export function isNewerSemver(cur: string, next: string): boolean {
	const parse = (v: string) => {
		const i = v.indexOf("-");
		const core = (i < 0 ? v : v.slice(0, i)).split(".").map(Number);
		return { core, isPre: i >= 0, pre: i < 0 ? [] : parsePre(v.slice(i + 1)) };
	};
	const a = parse(cur);
	const b = parse(next);
	for (let k = 0; k < 3; k++) {
		const av = a.core[k] ?? 0;
		const bv = b.core[k] ?? 0;
		if (av !== bv) return bv > av;
	}
	if (!a.isPre) return false; // 本机正式版：同 base 的内测/同号都不算新
	if (!b.isPre) return true; // 本机内测 → 同号正式版 = 新版
	return cmpPre(a.pre, b.pre) < 0;
}
