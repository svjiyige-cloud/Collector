/**
 * 双区域存储：镜像 URL 互推 + 上传后异步复制（2026-11-15 collector_9ba4020f
 * 阶段 B「edan 直传 R2 后 copy 一份到 COS；我访问先看 COS、没有再回退 R2」）。
 *
 * 两后端对象 path 完全同形（`unified-collector/<uuid>.<ext>`——COS key 与
 * R2 app 前缀路径同源，见 image-upload.uploadBlob），URL 只差域名前缀：
 *   COS  https://image-bed-1315938829.cos.ap-nanjing.myqcloud.com/<key>
 *   R2   https://api.realtimedb.pro/files/<key>
 * 所以条目 body 只存**一个** URL（上传者的首选后端），镜像 URL 渲染层按需
 * 推导——存量单 URL 条目天然兼容（镜像不存在时回退失败，与现状同）。
 *
 * 选路依据（为什么不做自动测速）：上传后端跟随云端偏好 cosImage——它就是
 * 用户对「我在哪、哪条链路快」的自我表达（国内用户开 COS：R2 经 CF 国内
 * 往返慢，COS 南京直连，2026-10-05 根治「图片加载慢」的同源结论；海外
 * 用户默认 R2：CF anycast 就近，跨境到腾讯反而慢）。与「设置即端点」的
 * 端点哲学一致（2026-10-02 用户定调，任何静默自动切换已撤除），不做
 * 链路测速择路。
 *
 * 复制流量账（不做双倍流量无收益的事）：
 * - 用户网络只出一份（首选后端直传）；复制在 Worker 侧做（出站免费，
 *   源公有读拉取），用户零感知零流量；
 * - 读取先主后备：主后端失败（onError）才换镜像 URL 试一次——正常路径
 *   零额外请求。
 */
import { COS_PUBLIC } from "@/lib/cos";
import { ticketEndpoint, GW_URL } from "@/lib/relay";
import { gwToken } from "@/lib/platform-auth";
import { logDiag } from "@/lib/diag";

const R2_FILES_PREFIX = "https://api.realtimedb.pro/files/";

/** 互推镜像 URL：COS ↔ R2；非两后端域（外链图/别的域）返回 null。 */
export function mirrorFileUrl(url: string): string | null {
	if (url.startsWith(R2_FILES_PREFIX)) {
		const key = url.slice(R2_FILES_PREFIX.length);
		return `${COS_PUBLIC}/${key}`;
	}
	if (url.startsWith(`${COS_PUBLIC}/`)) {
		const key = url.slice(COS_PUBLIC.length + 1);
		return `${R2_FILES_PREFIX}${key}`;
	}
	return null;
}

// ── 待复制队列（复制失败/离线时入队，online / WS open / outbox tick 重试）───
const QUEUE_KEY = "collector:file-replica-queue";
const TRIES_MAX = 10;

interface ReplicaTask {
	url: string;
	tries: number;
	at: number;
}

import { localRows } from "./local-rows";
const replicas = localRows<ReplicaTask>(QUEUE_KEY, r=>r.url);
function readQueue(): ReplicaTask[] {
  try { return [...replicas.all().values()]; } catch { return []; }
}
function putTask(row: ReplicaTask) {
  try { replicas.put(row); } catch {}
}

let draining = false;

/** 单次复制：ok = 完成；giveup = 确定性失败（超上限/参数错——重试无望，
 *  404 源缺失除外：R2 eventual 一致性窗内可能真没有，给重试机会）；
 *  throw = 网络类可重试。 */
async function replicateOnce(url: string): Promise<"ok" | "giveup"> {
	const base = GW_URL ? ticketEndpoint(GW_URL) : "";
	const token = gwToken();
	const res = await fetch(`${base}/api/file-replica`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			...(token ? { Authorization: `Bearer ${token}` } : {}),
		},
		body: JSON.stringify({ url }),
		signal: AbortSignal.timeout(150_000),
	});
	if (res.ok) return "ok";
	if (res.status >= 400 && res.status < 500 && res.status !== 404) return "giveup";
	throw new Error(`file-replica HTTP ${res.status}`);
}

/** 复制在 Worker 侧整备内存，服务端上限 48MB（file-replica.ts MAX_BYTES，
 *  Workers 128MB 内存封顶）——超限请求必然 413，本地直接跳过，不入队。 */
const REPLICA_MAX_BYTES = 48 * 1024 * 1024;

/** 上传成功后异步复制到另一后端（fire-and-forget，绝不阻塞保存）：
 *  失败/离线入队，drainReplicaQueue 事件驱动重试。size = 源文件字节数
 *  （超复制上限直接跳过——大文件只留首选后端）。 */
export function replicateFile(url: string, size: number): void {
	if (!mirrorFileUrl(url)) return; // 非双区后端（外链）不复制
	if (size > REPLICA_MAX_BYTES) {
		logDiag(
			"file-replica",
			`跳过镜像：${Math.round(size / 1048576)}MB 超 48MB 复制上限`
		);
		return;
	}
	void (async () => {
		try {
			const r = await replicateOnce(url);
			if (r === "ok") logDiag("file-replica", `镜像完成 → ${mirrorFileUrl(url)?.slice(0, 80)}`);
			else logDiag("file-replica", `放弃镜像（确定性失败）：${url.slice(0, 80)}`, "warn");
		} catch (e) {
			const q = readQueue();
			if (!q.some((t) => t.url === url)) {
				putTask({ url, tries: 0, at: Date.now() });
			}
			logDiag(
				"file-replica",
				`镜像入队（稍后自动重试）：${e instanceof Error ? e.message : String(e)}`
			);
		}
	})();
}

/** 排队任务重试（online / WS open / outbox tick 驱动；串行防打爆）。 */
export async function drainReplicaQueue(): Promise<void> {
	if (draining) return;
	const q = readQueue();
	if (q.length === 0) return;
	draining = true;
	try {
		const keep: ReplicaTask[] = [];
		for (const t of q) {
			try {
				const r = await replicateOnce(t.url);
				if (r === "ok") logDiag("file-replica", `镜像重试完成 → ${t.url.slice(0, 80)}`);
				else logDiag("file-replica", `放弃镜像（确定性失败）：${t.url.slice(0, 80)}`, "warn");
			} catch {
				const tries = t.tries + 1;
				if (tries >= TRIES_MAX) {
					logDiag("file-replica", `放弃镜像（${tries} 轮）：${t.url.slice(0, 80)}`, "warn");
				} else {
					keep.push({ ...t, tries, at: Date.now() });
				}
			}
		}
    const byUrl = new Map(keep.map(row=>[row.url,row]));
    for (const t of q) {
      const retry = byUrl.get(t.url);
      if (retry) putTask(retry);
      else try { replicas.remove(t.url); } catch {}
    }
	} finally {
		draining = false;
	}
}
