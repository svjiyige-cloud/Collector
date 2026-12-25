// ─── 已发送侧译文补全 watcher（2026-10-30 collector_2a9721a0）───
// 「已发送的这条消息怎么看不到译文呢？他是英文环境啊，我是中文！」——发送侧
// 预译只在发送那一刻 fire-and-forget 跑一次，存量条目/当时成员表未就绪/翻译
// 失败就永远没有译文（收件人读不到、发件卡不亮译文标）。补跑逻辑在
// items/sent-translate.ts（纯逻辑）；这里挂 Main，按会话把**我发出去的**条目
// 缺什么补什么——串行逐条（不并发轰 /api/content，同收件侧 share-translate 的
// 队列口径），补完一条条落库、live 推送自然长出译文标/核对区。
//
// 记账两层：settled = 判断过的（done/skip，本会话不再碰）；cooldown = 成员表
// 拿不到/翻译失败的条目（5 分钟内不重试，防离线时反复打 HTTP——离线期间
// items 引用会频繁变，没有冷却就是请求风暴）。
import { useEffect, useMemo } from "react";
import type { Item } from "@/lib/realtime";
import { isSentItem } from "@/features/items/sent";
import { ensureSentTranslation } from "@/features/items/sent-translate";

const settled = new Set<string>();
const cooldown = new Map<string, number>();
const COOLDOWN_MS = 5 * 60_000;
let running = false;

/** 记账键带内容指纹（2026-11-02 collector_a656f14d 更新机制）：发送方编辑
 *  已发送消息会清 translations（旧译文不匹配新内容）——纯 id 记账会让
 *  watcher 认为「这条判断过了」而永不重译。键 = id:内容 hash，内容一变
 *  键变 = 自动重新补译（ensureSentTranslation 内部「已有译文」短路保留）。 */
function fingerprintOf(it: Item): string {
	const s = `${it.title ?? ""}\n${it.body ?? ""}`;
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return `${it.id}:${(h >>> 0).toString(36)}`;
}

export function useSentTranslate(items: Item[]) {
	const pending = useMemo(() => {
		const now = Date.now();
		return items.filter(
			(it) =>
				isSentItem(it) &&
				!!it.shareToUid &&
				!settled.has(fingerprintOf(it)) &&
				(cooldown.get(it.id) ?? 0) <= now
		);
	}, [items]);

	useEffect(() => {
		if (running || pending.length === 0) return;
		running = true;
		void (async () => {
			try {
				for (const it of pending) {
					const key = fingerprintOf(it);
					if (settled.has(key)) continue;
					if ((cooldown.get(it.id) ?? 0) > Date.now()) continue;
					const outcome = await ensureSentTranslation(it);
					if (outcome === "retry") cooldown.set(it.id, Date.now() + COOLDOWN_MS);
					else settled.add(key);
				}
			} finally {
				running = false;
			}
		})();
	}, [pending]);
}
