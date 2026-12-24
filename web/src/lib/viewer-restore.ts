// ─── 重启/重装后恢复最后打开的查看弹窗（2026-11-14 collector_85150d29
//     「我正开着一个消息弹窗读，你重装一下就给我整没了」）───
// 只记「查看类」弹窗（收件预览 / 已发送预览 / 对话记录）——编辑弹窗不回放
// （避免重启后弹出一个正在编辑的表单，误触即改数据）。一次性消费：读完即删，
// 避免下次启动莫名又弹一次；超过 TTL 视为过期（"重启后继续读" 是当次语境，
// 隔天才重开只会意外）。按账号比对：换号后不恢复上一个账号的条目。
const KEY = "collector:last-viewer";
const TTL_MS = 12 * 3600_000;

export type ViewerKind = "shared" | "sent" | "thread";
interface Stored {
	kind: ViewerKind;
	id: string;
	uid: string | null;
	at: number;
}

export function saveViewer(v: { kind: ViewerKind; id: string } | null, uid: string | null) {
	try {
		if (!v) {
			localStorage.removeItem(KEY);
			return;
		}
		const row: Stored = { ...v, uid, at: Date.now() };
		localStorage.setItem(KEY, JSON.stringify(row));
	} catch {
		/* 隐私模式/配额——恢复能力退化为无，不影响主流程 */
	}
}

/** 取出并消费待恢复的弹窗（无效/过期/换号一律 null 并清掉）。 */
export function takeViewer(uid: string | null): { kind: ViewerKind; id: string } | null {
	try {
		const raw = localStorage.getItem(KEY);
		if (!raw) return null;
		localStorage.removeItem(KEY);
		const v = JSON.parse(raw) as Partial<Stored> | null;
		if (!v || typeof v.id !== "string" || typeof v.at !== "number") return null;
		if (v.kind !== "shared" && v.kind !== "sent" && v.kind !== "thread") return null;
		if (Date.now() - v.at > TTL_MS || Date.now() - v.at < 0) return null;
		if ((v.uid ?? null) !== (uid ?? null)) return null;
		return { kind: v.kind, id: v.id };
	} catch {
		return null;
	}
}
