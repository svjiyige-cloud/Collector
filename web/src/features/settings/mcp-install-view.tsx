import { tCurrent } from "@unified-service/i18n";
// ─── 桌面快速安装 Collector MCP（2026-11-02 collector_74075470「支持在桌面
// 端的设置里快速安装 Collector MCP」）───
// 设置壳内三级视图（仅桌面入口）：一键把 collector MCP 装进本机 Claude Code。
// 安装源 = realtime 发版通道（publish-mcp-release.mjs 上传 R2 的 npm pack
// tarball，公开读）——与 MCP 自更新（src/updater.ts）共用版本目录体系
// （~/.local/share/collector/mcp/<v>/ + current 链接），claude mcp 配置指向
// 固定入口 current/dist/index.js，之后 MCP 自更新换链接即升级、配置零改。
// 身份：安装时自动生成专用 PAT（撤销同名旧 key 再建，可随时在「API key」
// 里撤销）——成员身份行级权限生效。
import { useCallback, useEffect, useRef, useState } from "react";
import { AgentLogo } from "@/components/agent-logo";
import { CheckCircle2, CircleAlert, Cpu, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { Button } from "@unified-service/ui/components/button";
import { useSetting } from "@/lib/settings";
import { getValidToken, platformBase } from "@/lib/platform-auth";
import { relayApiUrl } from "@/lib/realtime";

/** Rust 探测结果（mcp_install_status）。 */
interface InstallStatus {
  nodePath: string | null;
  nodeVersion: string | null;
  claudePath: string | null;
  installedVersion: string | null;
  installDir: string;
}

const PAT_NAME = "desktop-mcp";

/** 生成专用 PAT：撤销同名旧 key（防堆积）→ 新建（明文只此一次）。 */
async function provisionPat(): Promise<string> {
  const headers = async () => ({
    Authorization: `Bearer ${await getValidToken()}`,
  });
  const base = `${platformBase()}/v1/platform/me/api-keys`;
  const list = await fetch(base, { headers: await headers() });
  if (!list.ok) throw new Error(tCurrent("ui.keyList", { status: list.status }));
  const { keys } = (await list.json()) as { keys: { id: string; name: string | null; revoked_at: number | null }[] };
  for (const k of keys) {
    if (k.name === PAT_NAME && !k.revoked_at) {
      await fetch(`${base}/${k.id}`, { method: "DELETE", headers: await headers() });
    }
  }
  const res = await fetch(base, {
    method: "POST",
    headers: { ...(await headers()), "Content-Type": "application/json" },
    body: JSON.stringify({ name: PAT_NAME }),
  });
  const j = (await res.json().catch(() => ({}))) as { key?: { token?: string }; error?: string };
  if (!res.ok || !j.key?.token) throw new Error(j.error ?? `HTTP ${res.status}`);
  return j.key.token;
}

export function McpInstallView() {
  const { t } = useT();
  const [status, setStatus] = useState<InstallStatus | null>(null);
  const [busy, setBusy] = useState(false);
  /** 安装完成标记（成功路径一次性；再次进入视图重置）。 */
  const [done, setDone] = useState<string | null>(null);
  /** 最新 MCP 版本（realtime 发版指针，release 共用前缀行——live 跟随）。 */
  const [release] = useSetting<{ version: string; at?: number } | null>("releaseMcp", null);
  const latest = release?.version ?? null;
  const tRef = useRef(t);
  tRef.current = t;

  const probe = useCallback(async () => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      setStatus((await invoke("mcp_install_status")) as InstallStatus);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void probe();
  }, [probe]);

  const missing =
    status === null ? [] : [!status.nodePath && "node", !status.claudePath && "claude"].filter(Boolean) as string[];
  const installed = status?.installedVersion ?? null;
  const upToDate = installed != null && (latest == null || installed === latest);
  const target = latest ?? installed ?? "latest";

  const install = async () => {
    if (busy || status === null) return;
    setBusy(true);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      // 1. 专用 PAT（成员身份——数据面行级权限）
      const pat = await provisionPat();
      // 2. 下载安装（直连端点拼公开读 URL——中转 /rtdb 前缀不转发 /files）
      const url = `${relayApiUrl(false)}/files/unified-collector/mcp/collector/${target}.tgz`;
      await invoke("mcp_install", { version: target, url });
      // 3. 注册进 Claude Code（固定入口 current/dist/index.js——之后升级零改配置）
      await invoke("mcp_register_claude", {
        claudePath: status.claudePath,
        nodePath: status.nodePath,
        pat,
        realtimeUrl: "https://api.realtimedb.pro",
      });
      setDone(target);
      await probe();
      toast.success(tRef.current("settings.mcpInstall.doneToast"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <p className="shrink-0 text-sm text-muted-foreground">{t("settings.mcpInstall.desc")}</p>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
        {/* 环境探测 */}
        {status === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t("settings.mcpInstall.probing")}
          </p>
        ) : (
          <div className="flex flex-col gap-1.5 text-sm">
            <span className="flex items-center gap-2">
              {status.nodePath ? (
                <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
              ) : (
                <CircleAlert className="size-4 shrink-0 text-amber-500" />
              )}
              <Cpu className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate">
                {status.nodePath
                  ? t("settings.mcpInstall.nodeOk", { v: status.nodeVersion ?? "" })
                  : t("settings.mcpInstall.nodeMissing")}
              </span>
            </span>
            <span className="flex items-center gap-2">
              {status.claudePath ? (
                <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
              ) : (
                <CircleAlert className="size-4 shrink-0 text-amber-500" />
              )}
              <AgentLogo agent="claude" className="size-4 shrink-0" />
              <span className="min-w-0 truncate">
                {status.claudePath ? t("settings.mcpInstall.claudeOk") : t("settings.mcpInstall.claudeMissing")}
              </span>
            </span>
            <span className="flex items-center gap-2">
              <CheckCircle2 className={`size-4 shrink-0 ${installed ? "text-emerald-500" : "text-muted-foreground"}`} />
              <span className="min-w-0 truncate text-muted-foreground">
                {installed
                  ? t("settings.mcpInstall.installed", { v: installed })
                  : t("settings.mcpInstall.notInstalled")}
                {latest && installed !== latest
                  ? ` · ${t("settings.mcpInstall.latest", { v: latest })}`
                  : ""}
              </span>
            </span>
          </div>
        )}

        {/* 缺依赖提示 */}
        {missing.length > 0 && (
          <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            {t("settings.mcpInstall.missingHint")}
          </p>
        )}

        {/* 完成提示 */}
        {done && (
          <p className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">
            {t("settings.mcpInstall.doneHint", { v: done })}
          </p>
        )}

        {/* 安装目录说明（长路径可复制，标题不挤） */}
        {status && (
          <p className="break-all rounded-lg border border-border bg-muted/40 px-3 py-2 font-mono text-xs text-muted-foreground">
            {status.installDir}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <Button
          type="button"
          disabled={busy || status === null || missing.length > 0 || upToDate}
          onClick={install}
          className="min-w-28"
        >
          {busy ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              {t("settings.mcpInstall.installing")}
            </>
          ) : upToDate ? (
            t("settings.mcpInstall.upToDate", { v: installed ?? "" })
          ) : installed ? (
            t("settings.mcpInstall.update", { v: target })
          ) : (
            t("settings.mcpInstall.install", { v: target })
          )}
        </Button>
        {installed && (
          <Button type="button" variant="outline" disabled={busy} onClick={install}>
            {t("settings.mcpInstall.reinstall")}
          </Button>
        )}
      </div>
    </div>
  );
}
