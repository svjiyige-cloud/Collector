// ─── @发送保存路径的多语言译文（2026-10-28 collector_9a370f44「@team 的
//     内容也要适配对方的语言」）───
// 现状缺口：@ 即发送的**保存路径**（quick-sheet / Editor / QuickEntry 语音）
// 只落 shareToUid + toast，从不触发翻译——只有右键「@发送」菜单的单发路径
// 翻（share.ts translateForRecipient）。本模块补齐保存路径：
// - @team 群发 → 拉成员表，对每个常用语言非中文的成员各生成一份译文挂
//   metadata.translations[uid]（收件端点开即见双语；此前非中文成员只能靠
//   收件端本地兜底翻译，localStorage 译文不跨端）；
// - @成员 单发 → 同链路只翻该成员。
// 逐成员**串行 + 链式基线**：每写一份就把 translations 并入下一轮本地基线
//（幂等判据）；实际落库走 share.ts 的 writeShareTranslation（gw 旁路原子
// read-merge-write，2026-11-05 collector_9c693061——不再本地 transact 整列
// SET，翻译窗口内收件人回执不被洗）。fire-and-forget：译文晚到几秒，收件
// 端打开即见。翻译 prompt/哨兵复用 share.ts 同一口径。
import type { Item } from "@/lib/realtime";
import { fetchMembers, NO_TRANSLATE, TEAM, translatePrompt, TR_STRUCT_V, translationsOf, type TrMap } from "@/features/items/share";
import { langMatchesContent, translationLangMismatch } from "@/features/items/share-lang";
import { myUid } from "@/lib/platform-auth";

/**
 * 为一条已发送条目生成收件人译文（保存路径消费）。
 * @param to shareToUid 原值（成员 uid 或 __team__）
 */
export async function translateForShare(
	item: Pick<Item, "id" | "title" | "body" | "metadata" | "translations">,
	to: string
): Promise<void> {
	const members = await fetchMembers().catch(() => null);
	if (!members || members.length === 0) return; // 成员表拉不到：收件端本地兜底仍在
	const me = myUid();
	const targets = to === TEAM ? members : members.filter((m) => m.account_id === to);
	const content = `${item.title ? item.title + "\n\n" : ""}${item.body ?? ""}`.trim();
	if (!content) return;
	// 链式基线：从条目现有 translations 起步（新列优先，metadata 旧键兜底——
	// collector_9f0d85f1 搬列），每写一份并入下一轮（防串行覆盖）
	let translations: TrMap = translationsOf(item);
	for (const m of targets) {
		const target = m.lang;
		if (!target) continue;
		// 不按「收件人 lang 是不是 zh」剪枝（2026-11-02 collector_20e95cf2，
		// 与 share.ts translateForRecipient 同口径）：中文内容 + zh 成员由
		// langMatchesContent 预判拦（不跑 AI）；外文内容 + zh 成员正确预译
		if (langMatchesContent(target, content)) continue;
		if (m.account_id === me) continue; // 自己不用
		// 已有**当前代次**译文才跳过（重发幂等）——旧代译文（无 TR_STRUCT_V，
		// 2026-11-07 collector_a81ab210 挤行/截断时代产物）当缺失重翻
		if (translations[m.account_id]?.text && translations[m.account_id]?.v === TR_STRUCT_V) continue;
		try {
			const { generateContent } = await import("@/lib/content");
			const { answer } = await generateContent(translatePrompt(content, target));
			const text = answer.trim();
			// 空回执 / 已是目标语言（哨兵或模型复述原文）→ 不落假译文；译文
			// 书写系别与目标不符（模型回了段解释而非翻译，2026-11-02
			// collector_ce7c0b59）→ 同样丢弃
			if (!text || text === NO_TRANSLATE || text === content) continue;
			if (translationLangMismatch(target, text)) continue;
			translations = { ...translations, [m.account_id]: { lang: target, text, v: TR_STRUCT_V } };
			// 写回走 gw 旁路 /api/share-tr-write（2026-11-05 collector_9c693061）：
			// 服务端 read-merge-write 原子合并——多分钟翻译窗口内收件人回执
			//（readReceipt）等他人写入键不再被发送时刻旧快照整列 SET 洗掉
			//（已读状态跨端不一致的根因）；链式基线保留（本地幂等判据），
			// 服务端逐份原子落
			const { writeShareTranslation } = await import("@/features/items/share");
			await writeShareTranslation(item.id, m.account_id, text, target, TR_STRUCT_V);
		} catch {
			/* 单个成员失败跳过——其余照常（收件端还有本地兜底翻译） */
		}
	}
}
