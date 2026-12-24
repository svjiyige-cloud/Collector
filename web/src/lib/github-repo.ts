// ─── GitHub 仓库地址归一化（纯函数，2026-11-16 collector_91e1b333「新建
//     项目的时候必须绑定远程 github 仓库啊，不然怎么协作」）───
// 2026-11-21 从 features/items/projects.ts 拆出（行数守卫 568>550）：无
// React/db 依赖的纯字符串函数，公共收集箱（projects.ts createProject/
// setProjectRepo 与 ProjectsGroups 改绑弹窗）共用。
//
// 只做形态校验不真去 clone：https/http URL、git@ SSH、owner/repo 短写都收，
// 一律归一成 canonical https URL 存（显示/外链单一形态）。段字符集取
// GitHub owner/repo 的宽松上界（别把合法仓库拒了）；仓库真伪由点开的人
// 自己兜底——绑错/漏绑走 setProjectRepo 补救（2026-11-20 collector_7c54e92d
// 起有编辑面）。
const GH_SEG = "[A-Za-z0-9_.-]{1,100}";
const GH_REPO_RES = [
	// https://github.com/o/r［/.git/尾斜杠］（协议可省）
	new RegExp(`^(?:https?://)?github\\.com/(${GH_SEG})/(${GH_SEG})(?:\\.git)?/?$`, "i"),
	// git@github.com:o/r.git
	new RegExp(`^git@github\\.com:(${GH_SEG})/(${GH_SEG})\\.git$`),
	// o/r 短写
	new RegExp(`^(${GH_SEG})/(${GH_SEG})$`),
];

/** 归一化 GitHub 仓库地址 → canonical `https://github.com/<owner>/<repo>`；
 *  形态不合法（空串/别的托管站/多段路径）→ null（调用方 toast）。 */
export function normalizeGithubRepo(input: string): string | null {
	const s = input.trim();
	if (!s) return null;
	for (const re of GH_REPO_RES) {
		const m = re.exec(s);
		if (m) return `https://github.com/${m[1]}/${m[2]}`;
	}
	return null;
}
