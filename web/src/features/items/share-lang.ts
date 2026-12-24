// ─── 共享翻译·语言预判（2026-10-28 collector_02a6f664「语言一致的就不要
//     显示查看原文按钮了，只在不一样时才显示」）───
// 同语言内容此前照发 AI 翻译（发送侧 share.ts translateForRecipient / 收件侧
// share-translate.ts ensureSharedTranslation），模型对「已是目标语言」的内容
// 偶尔轻度改写而非回哨兵，漏网成「假译文」→「查看原文」入口误显。这里在
// **源头**预判：内容已是目标语言就不发起 AI 调用；展示层 translationDiffers
// （share.ts）是第二道防线，治存量假译文。
//
// 只认确定性高的书写系统：CJK 表意/假名/谚文。拉丁系语言（en/id/es…）书写
// 相同、本地无从区分——detectLangOf 返回 "latin" 不参与预判，宁可多跑一次
// AI 也不误杀真翻译（英文内容发印尼成员这类场景由模型哨兵 + 译文比对兜底）。

/** 内容语言粗检：zh/ja/ko 为确定性判定；latin=纯拉丁书写（具体语言不可
 *  知）；null=无文字可判。代码块/行内 code/URL/markdown 图片先剥（`#include`、
 *  域名这类 ASCII 噪音不代表正文语言）；CJK 系字符占文字字符 ≥30% 才判 CJK
 *  （英文条目夹一句中文引文不误判成中文）。 */
export function detectLangOf(content: string): "zh" | "ja" | "ko" | "latin" | null {
	const text = content
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/`[^`\n]*`/g, " ")
		// markdown 图片整块剥（2026-10-30 collector_f04c7763「不就是多了张
		// 图片嘛」）：URL 虽被下一条剥走，但 ![alt] 残留——alt 常是上传文件
		// 名（纯拉丁噪音），短中文正文 + 图片条目会被稀释到 CJK 占比 <30%
		// 误判成非中文 → 收件侧照跑翻译 → AI 轻度改写（如翻译 alt）漏网成
		// 假译文 →「查看原文」误显。图片不是文字内容，整块不参与语言判定
		.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
		// 兜底残留形态（alt 含括号等字符使上条提前断开时，URL 剥后剩 !\[alt\]）
		.replace(/!\[[^\]]*\]/g, " ")
		.replace(/https?:\/\/\S+/g, " ");
	let cjk = 0;
	let kana = 0;
	let hangul = 0;
	let latin = 0;
	for (const ch of text) {
		const c = ch.codePointAt(0)!;
		if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf)) cjk++;
		else if (c >= 0x3040 && c <= 0x30ff) kana++;
		else if (c >= 0xac00 && c <= 0xd7a3) hangul++;
		else if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) latin++;
	}
	const script = cjk + kana + hangul;
	if (!script) return latin > 0 ? "latin" : null;
	if (script / (script + latin) < 0.3) return latin > 0 ? "latin" : null;
	if (kana) return "ja"; // 假名只在日语出现；无假名的纯汉字日文落 zh——预判不命中照走 AI，无害
	if (hangul) return "ko";
	return "zh";
}

/** 内容是否已是目标语言（翻译预判）：检测出确定性 CJK 系语言且与目标一致
 *  才判「一致」；latin 不预判（en↔id 同书写不同语言，宁可多跑 AI）。 */
export function langMatchesContent(targetLang: string, content: string): boolean {
	const d = detectLangOf(content);
	return d !== null && d !== "latin" && d === targetLang;
}

/** 译文语言与目标语言是否**书写系别不符**（2026-11-02 collector_ce7c0b59
 *  「收到了」翻车的结果硬防线）：模型没执行翻译、回了一段目标语言之外的
 *  解释/对话（「目标 English 却回了中文解释」的形态）→ true，调用方丢弃
 *  不落假译文。按确定性 CJK 系判别：latin 系目标（en/id 等）收到 CJK 译文
 *  = 不符；CJK 系目标（zh/ja/ko）收到纯 latin 译文 = 不符。zh↔ja↔ko 互串
 *  判不出（同为 CJK）、latin 内部互串判不出（en↔id）——防的是「解释性回
 *  复」这个主要形态，宁可漏拦不误杀（检测 null 一律放行）。 */
export function translationLangMismatch(targetLang: string, text: string): boolean {
	const d = detectLangOf(text);
	if (!d || !targetLang) return false;
	const answerIsCjk = d !== "latin";
	const targetIsCjk = targetLang === "zh" || targetLang === "ja" || targetLang === "ko";
	return answerIsCjk !== targetIsCjk;
}
