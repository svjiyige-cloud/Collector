import { currentLocale } from "@unified-service/i18n";
// ─── 私有 Agent 服务器（2026-11-01 每用户一台 + 专属 AI key）───
// 设置壳内三级视图（全员可达，各配各的）：服务器连接信息 + AI key（DeepSeek/
// GLM/OpenRouter 预设 + 自定义）保存（gw 侧 AES-GCM 加密落库，明文不回前端）、
// 一键部署命令（30 分钟部署令牌）、测试连接（Agent conn_info + key 实测调用）。
// 部署形态 = hong1 同款 cchive-agent（systemd 常驻 + Bearer），专属 key 写入
// 服务器 ~/.claude/settings.json 的 env 块——该服务器所有会话默认走它。
import { useCallback, useEffect, useRef, useState } from "react";
import {
	CheckCircle2,
	ChevronDown,
	CircleAlert,
	KeyRound,
	Server,
	Loader2,
	Rocket,
	ServerCog,
} from "lucide-react";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { Button } from "@unified-service/ui/components/button";
import {
	DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@unified-service/ui/components/dropdown-menu";
import { Input } from "@unified-service/ui/components/input";
import { BrandLogo } from "@/components/brand-logo";
import { CopyButton } from "@/components/card-blocks";
import {
	PV_PROVIDERS,
	type PvConfig,
	type PvProbe,
	createCollectorPat,
	fetchDeployToken,
	fetchPvConfig,
	probePvAgent,
	pvInstallCommand,
	savePvConfig,
} from "@/lib/pv-agent";
import { PvDebugPanel } from "./pv-debug-panel";

const st = {
	frame: "pv-settings flex min-h-0 flex-1 flex-col gap-4",
	desc: "text-sm text-muted-foreground",
	scroll: "pv-scroll min-h-0 flex-1 overflow-y-auto",
	card: "rounded-lg border border-border p-3",
	labelClass: "mb-1 block text-xs font-medium text-muted-foreground",
	input: "font-mono text-xs",
	row: "flex items-center gap-2 rounded-lg border px-3 py-2 text-sm",
	sectionTitle: "mb-2 text-sm font-medium",
};

export function PvAgentView() {
	const { t } = useT();
	const [cfg, setCfg] = useState<PvConfig | null>(null);
	const [name, setName] = useState("agent");
	const [host, setHost] = useState("");
	const [port, setPort] = useState("17883");
	const [agentToken, setAgentToken] = useState("");
	const [collectorPat, setCollectorPat] = useState("");
	const [provider, setProvider] = useState<string>("deepseek");
	const [baseUrl, setBaseUrl] = useState("");
	const [apiKey, setApiKey] = useState("");
	const [model, setModel] = useState("");
	const [advOpen, setAdvOpen] = useState(false);
	const [adv, setAdv] = useState({ opusModel: "", sonnetModel: "", haikuModel: "", subagentModel: "" });
	const [busy, setBusy] = useState(false);
	const [genBusy, setGenBusy] = useState(false);
	const [probing, setProbing] = useState(false);
	const [probe, setProbe] = useState<PvProbe | null>(null);
	const [deployCmd, setDeployCmd] = useState("");
	const tRef = useRef(t);
	tRef.current = t;

	const load = useCallback(async () => {
		try {
			const c = await fetchPvConfig();
			setCfg(c);
			setName(c.name || "agent");
			setHost(c.host || "");
			setPort(String(c.port || 17883));
			if (c.ai) {
				setProvider(c.ai.provider || "custom");
				setBaseUrl(c.ai.baseUrl || "");
				setModel(c.ai.model || "");
				setAdv({
					opusModel: c.ai.opusModel || "",
					sonnetModel: c.ai.sonnetModel || "",
					haikuModel: c.ai.haikuModel || "",
					subagentModel: c.ai.subagentModel || "",
				});
			}
		} catch {
			toast.error(tRef.current("settings.pvAgent.loadFail"));
		}
	}, []);
	useEffect(() => {
		void load();
	}, [load]);

	/** 一键生成成员 PAT 并填入待保存表单（2026-11-08：跨页建 key 复制粘贴
	 *  的绑定摩擦是成员机回写断路成因——一次点击，保存即绑定）。 */
	const genPat = async () => {
		if (genBusy) return;
		setGenBusy(true);
		try {
			const token = await createCollectorPat();
			setCollectorPat(token);
			toast.success(t("settings.pvAgent.genPatOk"));
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t("settings.pvAgent.genPatFail"));
		} finally {
			setGenBusy(false);
		}
	};

	const pickProvider = (id: string) => {
		setProvider(id);
		const p = PV_PROVIDERS.find((x) => x.id === id);
		if (p && p.baseUrl) {
			setBaseUrl(p.baseUrl);
			if (p.model) setModel(p.model);
		}
	};

	const save = async () => {
		if (busy) return;
		if (!/^https?:\/\/.+/.test(baseUrl) || (!apiKey && !cfg?.ai?.token))
			return toast.error(t("settings.pvAgent.saveMissing"));
		setBusy(true);
		try {
			await savePvConfig({
				name: name.trim() || "agent",
				host: host.trim(),
				port: Number(port) || 17883,
				agentToken: agentToken.trim() || undefined,
				collectorPat: collectorPat.trim() || undefined,
				ai: {
					provider,
					baseUrl: baseUrl.trim(),
					...(apiKey.trim() ? { token: apiKey.trim() } : {}),
					model: model.trim(),
					opusModel: adv.opusModel.trim(),
					sonnetModel: adv.sonnetModel.trim(),
					haikuModel: adv.haikuModel.trim(),
					subagentModel: adv.subagentModel.trim(),
				},
			});
			toast.success(t("settings.pvAgent.saved"));
			setApiKey("");
			setAgentToken("");
			setCollectorPat("");
			setDeployCmd("");
			setProbe(null);
			await load();
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t("settings.pvAgent.saveFail"));
		} finally {
			setBusy(false);
		}
	};

	const genDeploy = async () => {
		if (busy) return;
		setBusy(true);
		try {
			const { token } = await fetchDeployToken();
			setDeployCmd(pvInstallCommand(token));
			setProbe(null);
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t("settings.pvAgent.saveFail"));
		} finally {
			setBusy(false);
		}
	};

	const runProbe = async () => {
		if (probing) return;
		setProbing(true);
		setProbe(null);
		try {
			setProbe(await probePvAgent());
		} catch (e) {
			toast.error(e instanceof Error ? e.message : t("settings.pvAgent.probeFail"));
		} finally {
			setProbing(false);
		}
	};

	const preset = PV_PROVIDERS.find((x) => x.id === provider) ?? PV_PROVIDERS[3];

	return (
		<div className={st.frame}>
			<p className={st.desc}>{t("settings.pvAgent.desc")}</p>
			<div className={st.scroll}>
				<div className="flex flex-col gap-5">
					{/* ── 服务器 ── */}
					<section className="flex flex-col gap-3">
						<h3 className={st.sectionTitle}>{t("settings.pvAgent.serverTitle")}</h3>
						<div>
							<label className={st.labelClass} htmlFor="pv-name">{t("settings.pvAgent.name")}</label>
							<Input id="pv-name" className={st.input} placeholder="agent" value={name} onChange={(e) => setName(e.target.value)} />
						</div>
						<div className="grid grid-cols-[1fr_7rem] gap-2">
							<div>
								<label className={st.labelClass} htmlFor="pv-host">{t("settings.pvAgent.host")}</label>
								<Input id="pv-host" className={st.input} placeholder={t("ui.server")} value={host} onChange={(e) => setHost(e.target.value)} />
							</div>
							<div>
								<label className={st.labelClass} htmlFor="pv-port">{t("settings.pvAgent.port")}</label>
								<Input id="pv-port" className={st.input} inputMode="numeric" placeholder="17883" value={port} onChange={(e) => setPort(e.target.value)} />
							</div>
						</div>
						<div>
							<label className={st.labelClass} htmlFor="pv-token">{t("settings.pvAgent.agentToken")}</label>
							<Input id="pv-token" className={st.input} type="password" autoComplete="off"
								placeholder={cfg?.agentToken ? t("settings.pvAgent.keepMasked", { v: cfg.agentToken }) : t("settings.pvAgent.autoGen")}
								value={agentToken} onChange={(e) => setAgentToken(e.target.value)} />
						</div>
						<div>
							<div className="flex items-center justify-between">
								<label className={st.labelClass} htmlFor="pv-cpat">{t("settings.pvAgent.collectorPat")}</label>
								<button
									type="button"
									onClick={genPat}
									disabled={genBusy}
									className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
								>
									{genBusy ? <Loader2 className="size-3 animate-spin" /> : <KeyRound className="size-3" />}
									{t("settings.pvAgent.genPat")}
								</button>
							</div>
							<Input id="pv-cpat" className={st.input} type="password" autoComplete="off"
								placeholder={cfg?.collectorPat ? t("settings.pvAgent.keepMasked", { v: cfg.collectorPat }) : t("settings.pvAgent.collectorPatHint")}
								value={collectorPat} onChange={(e) => setCollectorPat(e.target.value)} />
							<p className="mt-1 text-[11px] text-muted-foreground">{t("settings.pvAgent.collectorPatDesc")}</p>
						</div>
					</section>

					{/* ── AI key ── */}
					<section className="flex flex-col gap-3">
						<h3 className={st.sectionTitle}>{t("settings.pvAgent.aiTitle")}</h3>
						<div className="provider-choices" role="group" aria-label={t("settings.pvAgent.aiTitle")}>
							{PV_PROVIDERS.map((p) => (
								<button
									key={p.id}
									type="button"
									onClick={() => pickProvider(p.id)}
									aria-pressed={provider === p.id}
								>
									<BrandLogo id={p.id} className="provider-mark" />
									{t(`settings.pvAgent.provider.${p.id}`)}
								</button>
							))}
						</div>
						<div className="grid gap-2 sm:grid-cols-2">
							<div>
								<label className={st.labelClass} htmlFor="pv-base">{t("settings.pvAgent.baseUrl")}</label>
								<Input id="pv-base" className={st.input} placeholder="https://api.deepseek.com/anthropic" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
							</div>
							<div>
								<label className={st.labelClass} htmlFor="pv-model">{t("settings.pvAgent.model")}</label>
								<div className="pv-model-input">
									<Input id="pv-model" className={st.input} autoComplete="off"
										placeholder={preset.model || t("settings.pvAgent.model")} value={model} onChange={e => setModel(e.target.value)} />
									{preset.models.length > 0 && (
										<DropdownMenu>
											<DropdownMenuTrigger aria-label={t("settings.pvAgent.presets")}>
												<ChevronDown className="size-4" />
											</DropdownMenuTrigger>
											<DropdownMenuContent align="end" className="w-auto rounded-xl">
												<DropdownMenuRadioGroup value={model} onValueChange={setModel}>
													{preset.models.map(m => (
														<DropdownMenuRadioItem key={m} value={m} className="rounded-lg font-mono text-xs">
															<BrandLogo id={provider} className="size-4" />{m}
														</DropdownMenuRadioItem>
													))}
												</DropdownMenuRadioGroup>
											</DropdownMenuContent>
										</DropdownMenu>
									)}
								</div>
							</div>
						</div>
						<div>
							<label className={st.labelClass} htmlFor="pv-key">{t("ui.apiKey")}</label>
							<Input id="pv-key" className={st.input} type="password" autoComplete="off"
								placeholder={cfg?.ai?.token ? t("settings.pvAgent.keepMasked", { v: cfg.ai.token }) : "hintKey" in preset ? t(preset.hintKey) : preset.keyHint}
								value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
						</div>
						<button
							type="button"
							onClick={() => setAdvOpen((v) => !v)}
							aria-expanded={advOpen}
							className="flex w-fit items-center gap-1 text-xs text-muted-foreground"
						>
							<ChevronDown className={`size-3.5 transition-transform ${advOpen ? "rotate-180" : ""}`} />
							{t("settings.pvAgent.advanced")}
						</button>
						{advOpen && (
							<div className="grid gap-2 animate-section-in sm:grid-cols-2">
								{(["opusModel", "sonnetModel", "haikuModel", "subagentModel"] as const).map((k) => (
									<div key={k}>
										<label className={st.labelClass} htmlFor={`pv-${k}`}>{t(`settings.pvAgent.${k}`)}</label>
										<Input id={`pv-${k}`} className={st.input} placeholder={model || "—"} value={adv[k]} onChange={(e) => setAdv({ ...adv, [k]: e.target.value })} />
									</div>
								))}
							</div>
						)}
					</section>

					<div className="flex items-center gap-2">
						<Button type="button" size="sm" onClick={save} disabled={busy}>
							{busy && <Loader2 className="size-4 animate-spin" />}
							{t("settings.pvAgent.save")}
						</Button>
						<Button type="button" size="sm" variant="secondary" onClick={runProbe} disabled={probing || !cfg?.configured}>
							{probing ? <Loader2 className="size-4 animate-spin" /> : <ServerCog className="size-4" />}
							{t("settings.pvAgent.probe")}
						</Button>
						{cfg?.updatedAt ? (
							<span className="ml-auto text-xs text-muted-foreground">
								{t("settings.pvAgent.updatedAt", { v: new Date(cfg.updatedAt).toLocaleString(currentLocale()) })}
							</span>
						) : null}
					</div>

					{/* ── 测试结果 ── */}
					{probe && probe.configured && (
						<div className={`${st.card} flex flex-col gap-1.5 animate-section-in`}>
							<div className={st.row}>
								{probe.agent && probe.agent.ok !== false ? (
									<CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
								) : (
									<CircleAlert className="size-4 shrink-0 text-amber-500" />
								)}
								<span className="min-w-0 flex-1">
									{t("settings.pvAgent.probeAgent")}
									{probe.agent && probe.agent.ok !== false ? (
										<span className="text-muted-foreground">
											{" · "}{t("settings.pvAgent.probeAgentOk", { v: String(probe.agent.version ?? "?") })}
										</span>
									) : (
										<span className="text-muted-foreground">{" · "}{t("settings.pvAgent.probeAgentDown")}</span>
									)}
								</span>
							</div>
							<div className={st.row}>
								{probe.ai?.ok ? (
									<CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
								) : (
									<CircleAlert className="size-4 shrink-0 text-amber-500" />
								)}
								<span className="min-w-0 flex-1">
									{t("settings.pvAgent.probeAi")}
									<span className="text-muted-foreground">
										{" · "}{probe.ai?.ok ? t("settings.pvAgent.probeAiOk", { v: probe.ai.model ?? "" }) : (probe.ai?.error ?? t("settings.pvAgent.probeAiBad"))}
									</span>
								</span>
							</div>
						</div>
					)}

					{/* ── 一键部署 ── */}
					{cfg?.configured && (
						<section className="flex flex-col gap-3">
							<h3 className={st.sectionTitle}>{t("settings.pvAgent.deployTitle")}</h3>
							<p className="text-xs text-muted-foreground">{t("settings.pvAgent.deployHint")}</p>
							<div className="flex items-center gap-2">
								<Button type="button" size="sm" variant="secondary" onClick={genDeploy} disabled={busy}>
									<Rocket className="size-4" />
									{t("settings.pvAgent.genDeploy")}
								</Button>
								{deployCmd && (
									<span className="text-xs text-muted-foreground">{t("settings.pvAgent.tokenTtl")}</span>
								)}
							</div>
							{deployCmd && (
								<div className="flex items-start gap-2 animate-section-in">
									<code className="min-w-0 flex-1 break-all rounded bg-muted/60 px-2 py-1.5 font-mono text-[11px] leading-relaxed">
										{deployCmd}
									</code>
									<CopyButton
										onCopy={() => {
											void navigator.clipboard.writeText(deployCmd);
											toast.success(t("settings.pvAgent.copied"));
										}}
									/>
								</div>
							)}
						</section>
					)}

					{/* ── 远程调试（2026-11-07 admin 调试入口：请求 → 限时同意）── */}
					<PvDebugPanel />

					{/* ── 说明 ── */}
					<section className="flex flex-col gap-1.5">
						<h3 className={st.sectionTitle}>{t("settings.pvAgent.howTitle")}</h3>
						{["how1", "how2", "how3"].map((k) => (
							<p key={k} className="flex items-start gap-1.5 text-xs text-muted-foreground">
								<Server className="mt-0.5 size-3.5 shrink-0" />
								{t(`settings.pvAgent.${k}`)}
							</p>
						))}
					</section>
				</div>
			</div>
		</div>
	);
}
