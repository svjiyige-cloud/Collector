// ─── push 名单跨窗镜像（2026-11-20 collector_96d69c12 续做「quick 窗输入
//     》 也要提示/高亮——公共收集箱也要支持」；2026-12-11 拆自 projects.ts
//     ——行数守卫 550 上限，projects.ts 职责已超载）───
// 桌面 quick 小窗是独立 JS 上下文（roster 订阅不在那跑，readProjectsCache
// 恒空）——》语法在小窗一直自然不触发。镜像 = 主窗 useProjects 暖缓存时把
// **我可推的频道名单**（pushable，含 id 供保存落 metadata.project）写
// localStorage（跨窗同 origin 共享，localProjects/agentTargets 同款通道）；
// quick 窗读镜像做装饰/联想/保存。uid 进串：登录切换 roster 不变时镜像
// 也要跟着换（串比较短路防抖——渲染期调用，写频 = roster/uid 变化频）。
// ⚠️ 只在 useProjects（主窗订阅）里调 writePushMirror——quick 窗 import 本
// 模块但绝不能写（空 roster 会把镜像洗空）。
import { myUid } from "@/lib/platform-auth";
import { pushableProjects } from "./projects";

const PUSH_MIRROR_KEY = "collector:pushProjects";
let pushMirrorStr = "";

/** 镜像行（quick 窗保存面 projRow 只消费 id/name——Pick 结构兼容）。 */
export interface PushMirrorRow {
	id: string;
	name: string;
}

export function writePushMirror(): void {
	try {
		const s = JSON.stringify({
			uid: myUid(),
			list: pushableProjects().map((p) => ({ id: p.id, name: p.name })),
		});
		if (s === pushMirrorStr) return;
		pushMirrorStr = s;
		localStorage.setItem(PUSH_MIRROR_KEY, s);
	} catch {
		/* 坏值/隐私模式静默——镜像尽力而为 */
	}
}

/** 读我可推的频道名单（quick 小窗的数据面；坏值/未写当空表——小窗优雅降级
 *  为 》不解析，与镜像落地前行为一致）。 */
export function readPushMirror(): PushMirrorRow[] {
	try {
		const raw = localStorage.getItem(PUSH_MIRROR_KEY);
		if (!raw) return [];
		const v = JSON.parse(raw) as { list?: unknown };
		return Array.isArray(v?.list)
			? v.list.filter(
					(x): x is PushMirrorRow =>
						!!x && typeof x.id === "string" && typeof x.name === "string" && !!x.name
				)
			: [];
	} catch {
		return [];
	}
}
