/**
 * 新建草稿持久化（2026-09-25）：关闭弹窗/重开 app 不丢未完成的新建内容。
 *
 * 各自独立键（2026-10-14 修「新建编辑框自动带换行」：旧版主窗写侧错落
 * quick 键、读侧读旧四字段表单残骸——body 带换行每次回填，且与 quick 窗
 * 草稿互踩。主窗新建草稿独立成键、存 md 串，旧 JSON 形态启动即清）：
 * - 主窗新建 Dialog：md 串（JSON string）
 * - quick 单框 markdown（桌面 quick 窗 + 移动 quick-sheet 共享）：完整 markdown 串
 *   （多窗版本带 `:<label>` 后缀，见 quick-history）
 *
 * 编辑已有条目不落草稿（关闭即弃——v1 语义）；保存成功清草稿。
 * 写入由调用方防抖；quick 与主窗同 origin，localStorage 天然跨窗口共享。
 */
const MAIN_KEY = "collector:draft";
const QUICK_KEY = "collector:draft-quick";

/** 主窗新建草稿（md 串）。旧四字段 JSON 形态（{title,body,...}）= 表单时代
 * 残骸——读到即清返回 null（残 body 带换行曾每次回填新建编辑框）。 */
export const readMainDraft = (): string | null => {
	try {
		const raw = localStorage.getItem(MAIN_KEY);
		if (raw == null) return null;
		if (!raw.startsWith('"')) {
			localStorage.removeItem(MAIN_KEY);
			return null;
		}
		const v = JSON.parse(raw) as unknown;
		return typeof v === "string" ? v : null;
	} catch {
		return null;
	}
};
export const saveMainDraft = (md: string) => {
	try {
		localStorage.setItem(MAIN_KEY, JSON.stringify(md));
	} catch {
		/* 尽力而为 */
	}
};
export const clearMainDraft = () => localStorage.removeItem(MAIN_KEY);

export const readQuickDraft = (): string | null => {
	try {
		return localStorage.getItem(QUICK_KEY);
	} catch {
		return null;
	}
};
export const saveQuickDraft = (md: string) => {
	try {
		localStorage.setItem(QUICK_KEY, md);
	} catch {
		/* 尽力而为 */
	}
};
export const clearQuickDraft = () => localStorage.removeItem(QUICK_KEY);

/** 最近清空快照（2026-11-20 collector_223c52ef「fab 记录加输入恢复按钮」）：
 * FAB 快录「清空」的误触保险——点清空时被清内容先落此槽（带时间戳，覆盖式
 * = 只留最近一次），header「恢复」按钮由槽驱动（有快照才显示），点了把内容
 * 回填编辑器并清槽。槽跨 sheet 开合/应用重启存活（ProseMirror undo 历史撑
 * 不过面板关闭）；空内容/纯图不落槽（isImageOnlyMd 口径同主草稿）。 */
const CLEARED_KEY = "collector:draft-quick-cleared";

export interface QuickClearedSnap {
  md: string;
  at: number;
}

export const readQuickCleared = (): QuickClearedSnap | null => {
  try {
    const raw = localStorage.getItem(CLEARED_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw) as { md?: unknown; at?: unknown };
    if (typeof j?.md !== "string" || !j.md.trim()) return null;
    return { md: j.md, at: typeof j.at === "number" ? j.at : 0 };
  } catch {
    return null;
  }
};
export const saveQuickCleared = (md: string) => {
  try {
    localStorage.setItem(CLEARED_KEY, JSON.stringify({ md, at: Date.now() }));
  } catch {
    /* 尽力而为 */
  }
};
export const clearQuickCleared = () => localStorage.removeItem(CLEARED_KEY);

/** 纯图草稿判定（2026-10-30 collector_17d73b1f）：md 剥掉全部 markdown 图片
 *  （自动插入截图的 img-pending marker / blob / 上传后 URL 三形态）后不剩任
 *  何文本 = 纯图。自动粘贴的截图没人认领时就是纯图形态——纯图草稿一旦落槽，
 *  每次打开浮层都回填同一张旧图 = 用户看到的「自动贴了以前截的图」。写侧
 *  （draftSave/stash）跳过纯图、读侧（回填）当 null，双向都不放行。真想要
 *  这张图走相册/选图网格，一次点选即回——不丢内容只丢「自动塞的便利」。 */
export const isImageOnlyMd = (md: string): boolean => {
	const stripped = md
		.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
		.trim();
	return stripped.length === 0;
};

/** 剥掉 md 里的全部图片引用（collector_0c5835c2「粘老图」根治）：回填侧
 *  统一口径——草稿里的图不随续写回场。混合草稿（文字+图）也只回文字：
 *  残留图在场既被用户误认「刚截图贴的是老图」，又把 use-pending-shot 的
 *  editorHasImage 门顶住挡掉新截图的自动插入（「没粘上」）。图不丢——
 *  关闭时 stashSheetDraft 已把带图全文写进 labeled「sheet」档，历史列表
 *  可召回。 */
export const stripImagesMd = (md: string): string =>
	md
		.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
		.replace(/\n{3,}/g, "\n\n")
		.trim();

/** 回填用读（collector_17d73b1f 纯图当 null；collector_0c5835c2 混合剥图
 *  只回文字）：纯图读到即清（自愈修复上线前已落槽的存量污染，第一次打开
 *  就干净）；混合草稿剥图回文字（图进历史档可召回，见 stripImagesMd）。
 *  空草稿照旧。 */
export const readQuickDraftForRestore = (): string | null => {
	const v = readQuickDraft();
	if (v != null && v.trim()) {
		if (isImageOnlyMd(v)) {
			clearQuickDraft();
			return null;
		}
		const stripped = stripImagesMd(v);
		if (!stripped) {
			clearQuickDraft();
			return null;
		}
		return stripped !== v ? stripped : v;
	}
	return v;
};

/** 防抖写（编辑器 onUpdate 每键触发，直接写盘无意义）；带 cancel 供 effect
 *  清理。flush（2026-11-04 collector_a5af39e1「quick 窗销毁之前保留完整的
 *  记录」）：pending 中立即同步落盘——窗口销毁/失焦/切后台等生命周期边界
 *  调用，防抖尾巴（≤800ms 的最后输入）不再随 WebView 销毁丢失；无 pending
 *  时 no-op（边界事件高频，如 quick 离焦即隐藏——不产生多余写盘）。 */
export function debounced(fn: () => void, ms = 800): {
	(): void;
	cancel: () => void;
	flush: () => void;
} {
	let t: ReturnType<typeof setTimeout> | undefined;
	const wrapped = () => {
		if (t !== undefined) clearTimeout(t);
		t = setTimeout(() => {
			t = undefined;
			fn();
		}, ms);
	};
	wrapped.cancel = () => {
		if (t !== undefined) clearTimeout(t);
		t = undefined;
	};
	wrapped.flush = () => {
		if (t === undefined) return; // 无 pending：静默（别在每次 blur 白写）
		clearTimeout(t);
		t = undefined;
		fn();
	};
	return wrapped;
}
