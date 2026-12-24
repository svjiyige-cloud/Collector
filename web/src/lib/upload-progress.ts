/**
 * 上传进度登记表（2026-11-15 collector_9ba4020f「大文件上传要能看到进度」）。
 *
 * 会话级内存表：key = 渲染层已知的上传标识——编辑器 in-flight 图的
 * blob: URL（nodeView 的 src）或 outbox 重传的 marker id（img-pending:
 * 后半段）。上传方（uploadBlob 传输层）写，渲染面（编辑器 nodeView /
 * MdImg pending 占位 / CardImage / 附件行）订阅读。
 *
 * 不持久化：进度是会话级事实——刷新/关窗后 in-flight 上传本身就不存在
 * 了，outbox 重传会在下一轮重新登记。React 侧 useUploadProgress
 * （useSyncExternalStore）；非 React 场景（nodeView DOM）subscribeUpload
 * 手动接线。
 */
import { useCallback, useSyncExternalStore } from "react";

export interface UploadState {
	phase: "uploading" | "error";
	loaded: number;
	total: number;
	at: number;
	/** error 态细分（2026-11-16）：blob-missing = 本地文件数据丢失（重试
	 *  无望）/ too-large = 确定性超限。渲染面据此说真话，而不是永远挂
	 *  「失败·稍后重试」。 */
	reason?: "blob-missing" | "too-large";
}

const states = new Map<string, UploadState>();
const subs = new Map<string, Set<(s: UploadState | null) => void>>();

/** 表容量保护：极端多图会话（批量粘贴几十张 + outbox 长队）封顶，最老先清。 */
const CAP = 400;

function emit(key: string, s: UploadState | null): void {
	const set = subs.get(key);
	if (set) for (const cb of set) cb(s);
}

function put(key: string, s: UploadState): void {
	if (!states.has(key) && states.size >= CAP) {
		// 清最老（at 最小）一条——done 态本来就短命，这里只是兜底
		let oldest: string | null = null;
		let oldestAt = Infinity;
		for (const [k, v] of states)
			if (v.at < oldestAt) {
				oldest = k;
				oldestAt = v.at;
			}
		if (oldest) {
			states.delete(oldest);
			emit(oldest, null);
		}
	}
	states.set(key, s);
	emit(key, s);
}

/** 上传进度更新（传输层 onProgress 调用；浏览器 upload.onprogress 自身约
 *  50ms 一档，无需再节流）。 */
export function setUploadProgress(key: string, loaded: number, total: number): void {
	put(key, { phase: "uploading", loaded, total, at: Date.now() });
}

/** 上传结束：成功清条目（渲染面自然切走——图片回填 URL / 附件链接换真身）；
 *  失败留 error 态给 pending 占位渲染「失败将重试」，下一次 uploading 覆盖。 */
export function finishUpload(key: string, ok: boolean): void {
	if (ok) {
		if (states.delete(key)) emit(key, null);
		return;
	}
	put(key, { phase: "error", loaded: 0, total: 0, at: Date.now() });
}

/** 不可恢复的失败（2026-11-16）：本地 blob 丢失 / 确定性超限。与 finishUpload
 *  false 的区别是带 reason——chip 渲染成「本地文件已丢失」而不是「稍后重试」
 *  （后者会让用户一直等一个永远不会发生的事）。 */
export function markUploadDead(
	key: string,
	reason: NonNullable<UploadState["reason"]>
): void {
	put(key, { phase: "error", loaded: 0, total: 0, at: Date.now(), reason });
}

export function uploadStateOf(key: string): UploadState | null {
	return states.get(key) ?? null;
}

export function subscribeUpload(
	key: string,
	cb: (s: UploadState | null) => void
): () => void {
	let set = subs.get(key);
	if (!set) {
		set = new Set();
		subs.set(key, set);
	}
	set.add(cb);
	cb(states.get(key) ?? null); // 注册即回放当前值
	return () => {
		set.delete(cb);
		if (set.size === 0) subs.delete(key);
	};
}

/** React hook：进度快照（无上传 = null）。快照引用稳定（Map 条目只在
 *  put 时换新对象），useSyncExternalStore 的去重检查不抖渲染。 */
export function useUploadProgress(key: string | null): UploadState | null {
	const subscribe = useCallback(
		(notify: () => void) => {
			if (!key) return () => {};
			let cur = uploadStateOf(key);
			return subscribeUpload(key, (s) => {
				if (s !== cur) {
					cur = s;
					notify();
				}
			});
		},
		[key]
	);
	const getSnapshot = useCallback(() => (key ? uploadStateOf(key) : null), [key]);
	return useSyncExternalStore(subscribe, getSnapshot, () => null);
}

/** 占位百分比文本（「42%」；无 total 时返回 null——进度条退化为不确定态）。 */
export function uploadPercent(s: UploadState | null): number | null {
	if (!s || s.phase !== "uploading" || s.total <= 0) return null;
	return Math.min(99, Math.floor((s.loaded / s.total) * 100));
}
