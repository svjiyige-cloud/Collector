// ─── 已发送预览·已读状态展示派生（2026-11-21 从 SentPreview 拆出——文件
//     行数守卫 550 超限，展示派生与渲染壳分离）───
// 已读回执的底层（标记/回执 POST/乐观集合持久化）在 share-read.ts；这里只
// 管「已发送预览头部 meta 行怎么展示已读」的派生四件套。
import { useT } from "@/i18n";
import { currentLang } from "./share";
import { readAtOf, readCountOf, shareReadStateOf, useTeamReadMembers } from "./share-read";
import { myUid } from "@/lib/platform-auth";
import { sentAtOf } from "./sent";
import type { Item } from "@/lib/realtime";

// 已读展示派生（2026-10-30 collector_deb184d9 收件人点开即回执起、2026-11-02
// collector_e77a534f 群发 N/M 分母 + 名单 title、2026-11-21 collector_d06e457c
// 同日省日期）：单发显已读时刻、群发显人数；三态染色（全读绿/部分灰/没人读
// muted）。已读时刻展示口径（collector_d06e457c）：单发已读的完整时间戳
// （M/D HH:mm）与左侧发送时间并排，360px 窄屏 meta 行内容区仅 ~183px，三个
// 完整时间戳 + 图标组必然溢出换行（Ⓘ 被挤掉行）——发送时间就在旁边，已读
// 与发送同日（常态）时只显「已读 HH:mm」；跨日保留日期。完整时刻进 title
// （truncate 时悬停可见）。
export function useSentReadMeta(item: Item) {
	const { t } = useT();
	const readTeam = item.shareToUid === "__team__";
	const readMembers = useTeamReadMembers();
	const readState = shareReadStateOf(item, readMembers, myUid());
	const readAt = readTeam ? null : readAtOf(item);
	const readN = readTeam ? readCountOf(item) : 0;
	const readNameSep = currentLang() === "en" ? ", " : "、";
	const readRoster =
		readState.status === "all"
			? t("main.sent.readStateAll", {
					n: readState.total,
					names: readState.readers.map((r) => r.name).join(readNameSep),
				})
			: readState.status === "partial"
				? [
						t("main.sent.readStatePart", {
							read: readState.readers.length,
							total: readState.total,
						}),
						t("main.sent.readList", {
							names: readState.readers.map((r) => r.name).join(readNameSep),
						}),
						t("main.sent.unreadList", {
							names: readState.pending.map((p) => p.name).join(readNameSep),
						}),
					].join("\n")
				: null;
	const readAtFull =
		readAt != null
			? new Intl.DateTimeFormat(currentLang(), {
					month: "numeric",
					day: "numeric",
					hour: "2-digit",
					minute: "2-digit",
				}).format(new Date(readAt))
			: "";
	const readSameDay =
		readAt != null && sentAtOf(item)
			? new Date(readAt).toDateString() === new Date(sentAtOf(item)!).toDateString()
			: false;
	const readLabel = readTeam
		? readN > 0
			? readState.status === "partial" || readState.status === "all"
				? t("main.sent.readNM", { read: readState.readers.length, total: readState.total })
				: t("main.sent.readN", { n: readN })
			: t("main.sent.unread")
		: readAt != null
			? t("main.sent.readAt", {
					time: new Intl.DateTimeFormat(currentLang(), {
						...(readSameDay ? {} : { month: "numeric", day: "numeric" }),
						hour: "2-digit",
						minute: "2-digit",
					}).format(new Date(readAt)),
				})
			: t("main.sent.unread");
	return { readState, readRoster, readAtFull, readLabel, readAt, readN };
}
