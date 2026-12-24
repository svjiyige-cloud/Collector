import { currentLocale } from "@unified-service/i18n";
// ─── 成员 API key（PAT，2026-10-25 MCP 团队分发）───
// 设置弹窗壳内三级视图（全员可达，只管自己的 key）：列表 + 生成（明文只显
// 示一次）+ 撤销。无人值守进程（Claude Code 里的 collector MCP）用它在
// 无交互登录的情况下持有成员身份——角色仍是本人 membership，不额外提权。
// 平台栈：/v1/platform/me/api-keys（Bearer 平台票）。
// 列表本地优先（2026-10-26 collector_b9b13be1）：首帧读本地快照秒开、后台
// 刷新覆盖、离线回落上次快照（key 按账户 uid 分域，换号不串）。
import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { Button } from "@unified-service/ui/components/button";
import { Input } from "@unified-service/ui/components/input";
import { getValidToken, myUid, platformBase } from "@/lib/platform-auth";
import { readLocalCache, writeLocalCache } from "@/lib/local-cache";

/** 平台端点（platformBase = origin，已按中转开关改写 + 支持 VITE_PLATFORM_URL 本地联调）。 */
const BASE = () => `${platformBase()}/v1/platform/me/api-keys`;

/** 本地快照 key（uid 分域——API key 严格个人，换号绝不能串）。 */
const CACHE_KEY = () => `collector:apikeys-cache:${myUid() ?? ""}`;

interface ApiKeyRow {
	created_at: number;
	id: string;
	last_used_at: number | null;
	name: string | null;
	prefix: string;
	revoked_at: number | null;
}

const fmt = (ms: number | null) =>
	ms ? new Date(ms).toLocaleString(currentLocale(), { hour12: false }) : "—";

export function ApiKeysView() {
	// 本地优先：初始即本地快照（秒开），null 才显示加载中
	const [keys, setKeys] = useState<ApiKeyRow[] | null>(
		() => readLocalCache<ApiKeyRow[]>(CACHE_KEY())?.data ?? null
	);
	const [name, setName] = useState("");
	const [busy, setBusy] = useState(false);
	/** 新生成的明文 token（只此一次；刷新/离开即丢）。 */
	const [fresh, setFresh] = useState<string | null>(null);
	const { t } = useT();
	// t 每次渲染新引用——useCallback([]) 里读最新翻译走 ref（避免 load 引用
	// 每次变导致下方 effect 无限重拉）
	const tRef = useRef(t);
	tRef.current = t;

	const load = useCallback(async () => {
		try {
			const res = await fetch(BASE(), {
				headers: { Authorization: `Bearer ${await getValidToken()}` },
				signal: AbortSignal.timeout(10_000),
			});
			if (!res.ok) throw new Error(String(res.status));
			const j = (await res.json()) as { keys: ApiKeyRow[] };
			setKeys(j.keys);
			writeLocalCache(CACHE_KEY(), j.keys);
		} catch {
			// 离线回落：有快照继续展示，完全没有（首用）才提示
			if (!readLocalCache<ApiKeyRow[]>(CACHE_KEY()))
				toast.error(tRef.current("settings.apiKeys.loadFail"));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const create = async (e: React.FormEvent) => {
		e.preventDefault();
		if (busy) return;
		setBusy(true);
		try {
			const res = await fetch(BASE(), {
				method: "POST",
				headers: {
					Authorization: `Bearer ${await getValidToken()}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ name: name.trim() || undefined }),
				signal: AbortSignal.timeout(10_000),
			});
			const j = (await res.json().catch(() => ({}))) as {
				error?: string;
				key?: { token?: string };
			};
			if (!res.ok || !j.key?.token) throw new Error(j.error ?? String(res.status));
			setFresh(j.key.token);
			setName("");
			await load();
		} catch (e2) {
			toast.error(e2 instanceof Error ? e2.message : t("settings.apiKeys.generateFail"));
		} finally {
			setBusy(false);
		}
	};

	const revoke = async (id: string) => {
		try {
			const res = await fetch(`${BASE()}/${id}`, {
				method: "DELETE",
				headers: { Authorization: `Bearer ${await getValidToken()}` },
				signal: AbortSignal.timeout(10_000),
			});
			if (!res.ok) throw new Error(String(res.status));
			toast.success(t("settings.apiKeys.revoked"));
			await load();
		} catch {
			toast.error(t("settings.apiKeys.revokeFail"));
		}
	};

	const copy = async () => {
		if (!fresh) return;
		try {
			await navigator.clipboard.writeText(fresh);
			toast.success(t("settings.apiKeys.copied"));
		} catch {
			toast.error(t("settings.apiKeys.copyFail"));
		}
	};

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-4">
			<p className="text-sm text-muted-foreground">
				{t("settings.apiKeys.desc")}
			</p>

			{fresh && (
				<div className="shrink-0 rounded-lg border border-primary/40 bg-primary/5 p-3">
					<p className="mb-2 text-xs text-muted-foreground">
						{t("settings.apiKeys.freshPrefix")}
						<span className="font-medium text-foreground">
							{t("settings.apiKeys.freshEmphasis")}
						</span>
						{t("settings.apiKeys.freshSuffix")}
					</p>
					<div className="flex items-start gap-2">
						<code className="min-w-0 flex-1 break-all rounded bg-background px-2 py-1.5 font-mono text-xs">
							{fresh}
						</code>
						<Button type="button" variant="ghost" size="icon-sm" aria-label={t("settings.apiKeys.copyAria")} title={t("settings.apiKeys.copyTitle")} onClick={copy}>
							<Copy className="size-4" />
						</Button>
					</div>
				</div>
			)}

			<div className="min-h-0 flex-1 overflow-y-auto">
				<h3 className="mb-2 text-sm font-medium">{t("settings.apiKeys.mine")}</h3>
				{keys === null ? (
					<p className="text-sm text-muted-foreground">{t("settings.apiKeys.loading")}</p>
				) : keys.length === 0 ? (
					<p className="text-sm text-muted-foreground">{t("settings.apiKeys.empty")}</p>
				) : (
					<div className="flex flex-col gap-1.5">
						{keys.map((k) => (
							<div
								key={k.id}
								className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
									k.revoked_at ? "border-dashed border-border opacity-60" : "border-border"
								}`}
							>
								<div className="min-w-0 flex-1">
									<span className="flex items-center gap-1.5">
										<KeyRound className="size-3.5 shrink-0 text-muted-foreground" />
										<span className="min-w-0 truncate" title={k.name || t("settings.apiKeys.untitled")}>
											{k.name || t("settings.apiKeys.untitled")}
										</span>
										<code className="shrink-0 font-mono text-xs text-muted-foreground">
											{k.prefix}…
										</code>
									</span>
									<span
										className="block truncate text-xs text-muted-foreground"
										title={
											k.revoked_at
												? t("settings.apiKeys.metaRevoked", {
														created: fmt(k.created_at),
														used: fmt(k.last_used_at),
													})
												: t("settings.apiKeys.meta", {
														created: fmt(k.created_at),
														used: fmt(k.last_used_at),
													})
										}
									>
										{k.revoked_at
											? t("settings.apiKeys.metaRevoked", {
													created: fmt(k.created_at),
													used: fmt(k.last_used_at),
												})
											: t("settings.apiKeys.meta", {
													created: fmt(k.created_at),
													used: fmt(k.last_used_at),
												})}
									</span>
								</div>
								{!k.revoked_at && (
									<Button
										type="button"
										variant="ghost"
										size="icon-sm"
										aria-label={t("settings.apiKeys.revokeAria")}
										title={t("settings.apiKeys.revokeTitle")}
										onClick={() => revoke(k.id)}
									>
										<Trash2 className="size-4" />
									</Button>
								)}
							</div>
						))}
					</div>
				)}
			</div>

			<form onSubmit={create} className="flex shrink-0 items-center gap-2">
				<Input
					value={name}
					onChange={(e) => setName(e.target.value)}
					placeholder={t("settings.apiKeys.namePlaceholder")}
					disabled={busy}
					className="flex-1"
				/>
				<Button type="submit" disabled={busy}>
					<Plus className="size-4" />
					{busy ? t("settings.apiKeys.generating") : t("settings.apiKeys.generate")}
				</Button>
			</form>
		</div>
	);
}
