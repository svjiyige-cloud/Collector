// ─── 更新包管理（2026-10-06 用户需求「安装包放 COS，做好版本管理，
//     允许多选删除旧版」；2026-10-07 二轮改「浏览器直连 COS」；
//     2026-10-30 collector_4a3c4395「同时删除 COS 包和 R2 包，国内和国外的
//     都要包含」）───
// 设置弹窗壳内三级视图。发版产物双 CDN 同版本号双传（desktop/scripts/lib/
// upload.mjs）：COS（腾讯南京，国内下载）key = `unified-collector/updates/
// <版本>/<文件>`；R2（自建 realtime 文件桶，海外下载）key = `<appId>/
// collector-updates/<版本>/<文件>`。两端的行按「版本/文件」逻辑身份合并成
// 一行，勾选删除 = 两端一起清（某一端没有的自动跳过）。
// 取数：COS 走「签名派发」——worker 只签 URL（毫秒级零出网），浏览器直连
// COS 拉 list XML / 并行 DELETE；R2 管理面是 root key 专用、浏览器拿不到，
// 由 gw worker 代理列对象/批量删（web/worker/updates-r2.ts）。
// 批量删 = 浏览器端并行单删（COS 批量 API 强制 Content-MD5，Web Crypto 无
// MD5；并行总耗时≈单请求）。当前 manifest 引用的产物禁选（删了 = 在线端
// 更新链断裂——旧版 app 只能靠 manifest 里的产物升级，鸡生蛋；海外下载页
// 的版本直链也走 R2 同名 key，所以保护按逻辑身份两端同时生效）。
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Laptop, Smartphone, Trash2 } from "lucide-react";
import { useT } from "@/i18n";
import { Button } from "@unified-service/ui/components/button";
import { Checkbox } from "@unified-service/ui/components/checkbox";
import { confirmDialog } from "@unified-service/ui/components/confirm-dialog";
import { apiErrorFrom, readErrorBody } from "@/lib/api-error";
import { useApiErrorText } from "@/i18n";
import { GW_URL } from "@/lib/relay";
import { ticketEndpoint } from "@/lib/relay";
import { gwToken } from "@/lib/platform-auth";

interface ArtifactFile {
  key: string;
  size: number;
  lastModified: string;
}

/** 合并行：逻辑身份 = `<版本>/<文件>`（两端同名产物同一行）。 */
interface ArtifactRow {
  id: string;
  version: string;
  file: string;
  platform: "macOS" | "Android";
  cos?: ArtifactFile;
  r2?: ArtifactFile;
}

const pad = (n: number) => String(n).padStart(2, "0");
const fmtTime = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fmtSize = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

/** key → 版本/文件（版本段放宽到含字母：测试包/预发布后缀形态）。
 *  COS 绝对 key 与 R2 相对 app 根的 key 各一套前缀，其余同构。 */
const COS_UPDATE_KEY = /^unified-collector\/updates\/([\w.+-]+)\/([\w.-]+)$/;
const R2_UPDATE_KEY = /^collector-updates\/([\w.+-]+)\/([\w.-]+)$/;
/** 只管理 semver 版本目录（与发版清理口径一致「非 semver 目录不动」）：
 *  R2 的 `_check/` 上传探活产物、COS 的 `latest-beta.json` 指针都不进列表。 */
const SEMVER_VERSION = /^\d+\.\d+\.\d+/;
function parseKey(
  key: string,
  re: RegExp,
): { version: string; platform: "macOS" | "Android"; file: string } | null {
  const m = re.exec(key);
  if (!m || !SEMVER_VERSION.test(m[1] ?? "")) return null;
  const [, version, file] = m;
  return { version, platform: file.endsWith(".apk") ? "Android" : "macOS", file };
}

/** manifest URL → 逻辑身份（COS 与 R2 两种 path 形态；非更新产物忽略）。 */
function protectedIdsOf(manifest: unknown): Set<string> {
  const ids = new Set<string>();
  const add = (u: unknown) => {
    if (typeof u !== "string") return;
    let path = "";
    try {
      path = new URL(u).pathname;
    } catch {
      return;
    }
    const m =
      /\/unified-collector\/(?:collector-)?updates\/([\w.+-]+)\/([\w.-]+)$/.exec(path);
    if (m) ids.add(`${m[1]}/${m[2]}`);
  };
  const cur = manifest as {
    platforms?: Record<string, { url?: string }>;
    android?: { url?: string };
  } | null;
  for (const p of Object.values(cur?.platforms ?? {})) add(p?.url);
  add(cur?.android?.url);
  return ids;
}

/** worker Bearer 头（访问密码，同换票）。 */
const authHeaders = (): HeadersInit => {
  const token = gwToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
};
const apiBase = () => (GW_URL ? ticketEndpoint(GW_URL) : "");

/** COS list XML → 文件行（结构固定：<Contents><Key/><LastModified/><Size/>）。 */
function parseCosListXml(xml: string): ArtifactFile[] {
  const files: ArtifactFile[] = [];
  for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const block = m[1] ?? "";
    const key = /<Key>([\s\S]*?)<\/Key>/.exec(block)?.[1];
    const size = Number(/<Size>([\s\S]*?)<\/Size>/.exec(block)?.[1] ?? 0);
    const lastModified = /<LastModified>([\s\S]*?)<\/LastModified>/.exec(block)?.[1] ?? "";
    if (key) files.push({ key, size, lastModified });
  }
  return files;
}

/** 版本号降序（同发版清理口径：x.y.z 数值段 → 正式版在 prerelease 之前 →
 *  prerelease 序号）。畸形输入按 0，稳定排序可接受。 */
function cmpVersionDesc(a: string, b: string): number {
  const parse = (v: string) => {
    const i = v.indexOf("-");
    const core = (i < 0 ? v : v.slice(0, i)).split(".").map(Number);
    const pre = i < 0 ? 0 : Number(v.slice(i + 1).match(/(\d+)\s*$/)?.[1] ?? 0);
    return { core, isPre: i >= 0, pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let k = 0; k < 3; k++) {
    const d = (y.core[k] ?? 0) - (x.core[k] ?? 0);
    if (d !== 0) return d;
  }
  if (x.isPre !== y.isPre) return x.isPre ? 1 : -1;
  return y.pre - x.pre;
}

export function UpdatesManagerView() {
  const errText = useApiErrorText();
  const [rows, setRows] = useState<ArtifactRow[] | null>(null);
  const [err, setErr] = useState("");
  /** 单侧失败（COS 或 R2 之一挂了）：非阻断，另一侧的产物照常可管理。 */
  const [sideErr, setSideErr] = useState("");
  /** 当前 manifest 引用的产物逻辑身份（两端同保护——禁选防删断更新链）。 */
  const [protectedIds, setProtectedIds] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const { t } = useT();

  const load = useCallback(async () => {
    setErr("");
    setSideErr("");
    setRows(null);
    // 当前 manifest（公开读，带时间戳防缓存——同 updater.ts）。
    // ⚠️ 必须走 apiBase()（中转端点改写）：2026-10-06 移动端实锤「fail to
    // fetch」——硬编码直连域在中转免梯网络下连不上 CF，首个请求就抛
    const manifestP = fetch(`${apiBase()}/api/latest?t=${Date.now()}`)
      .then((r) => r.json().catch(() => null))
      .catch(() => null);
    const cosP = (async () => {
      // 签名 URL（worker 毫秒级）→ 浏览器直连 COS 拉 list XML
      const res = await fetch(`${apiBase()}/api/update-files`, { headers: authHeaders() });
      const data = (await readErrorBody(res)) as { url?: string } | null;
      if (!res.ok) throw apiErrorFrom(res.status, data);
      if (!data?.url) throw apiErrorFrom(res.status, data, "update-files: no url");
      const cosRes = await fetch(data.url);
      if (!cosRes.ok) throw new Error(`COS list ${cosRes.status}`);
      return parseCosListXml(await cosRes.text());
    })();
    const r2P = (async () => {
      // R2 管理面 root 专用 → 由 gw worker 代理列对象
      const res = await fetch(`${apiBase()}/api/update-files/r2`, { headers: authHeaders() });
      const data = (await readErrorBody(res)) as { files?: ArtifactFile[] } | null;
      if (!res.ok) throw apiErrorFrom(res.status, data);
      return Array.isArray(data?.files) ? data.files : [];
    })();

    const [manifest, cosR, r2R] = await Promise.all([
      manifestP,
      cosP.then((files) => ({ ok: true as const, files })).catch((e) => ({ ok: false as const, e })),
      r2P.then((files) => ({ ok: true as const, files })).catch((e) => ({ ok: false as const, e })),
    ]);
    setProtectedIds(protectedIdsOf(manifest));
    if (!cosR.ok && !r2R.ok) {
      // 两端都拿不到 = 整页失败（重试入口）
      setErr(errText(cosR.e));
      return;
    }
    if (!cosR.ok) {
      setSideErr(
        t("settings.updates.loadFailSide", {
          side: t("settings.updates.cosName"),
          msg: errText(cosR.e),
        }),
      );
    } else if (!r2R.ok) {
      setSideErr(
        t("settings.updates.loadFailSide", {
          side: t("settings.updates.r2Name"),
          msg: errText(r2R.e),
        }),
      );
    }

    // 按逻辑身份合并（`<版本>/<文件>`）——两端都有就是同一行
    const map = new Map<string, ArtifactRow>();
    const addRow = (
      f: ArtifactFile,
      re: RegExp,
      side: "cos" | "r2",
    ) => {
      const meta = parseKey(f.key, re);
      if (!meta) return; // 非版本化 key（latest-beta.json / _check 探活等）不管理
      const id = `${meta.version}/${meta.file}`;
      const row =
        map.get(id) ??
        ({
          id,
          version: meta.version,
          file: meta.file,
          platform: meta.platform,
        } as ArtifactRow);
      row[side] = f;
      map.set(id, row);
    };
    if (cosR.ok) for (const f of cosR.files) addRow(f, COS_UPDATE_KEY, "cos");
    if (r2R.ok) for (const f of r2R.files) addRow(f, R2_UPDATE_KEY, "r2");
    const merged = [...map.values()].sort(
      (a, b) => cmpVersionDesc(a.version, b.version) || a.file.localeCompare(b.file),
    );
    setRows(merged);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** 可选集 = 全部产物 − 当前 manifest 引用（禁选的）。 */
  const selectable = rows ? rows.filter((r) => !protectedIds.has(r.id)) : [];
  const allOn = selectable.length > 0 && selectable.every((r) => selected.has(r.id));
  /** 全选/全不选（2026-10-07 用户需求「支持全选，或一键删除旧版」——全选
   *  可选项再点删除即一键清旧版；当前线上版本仍在禁选保护内）。 */
  const toggleAll = () => setSelected(allOn ? new Set() : new Set(selectable.map((r) => r.id)));

  const del = async () => {
    const picked = selectable.filter((r) => selected.has(r.id));
    if (picked.length === 0 || deleting) return;
    const ok = await confirmDialog({
      title: t("settings.updates.delTitle", { n: picked.length }),
      description: t("settings.updates.delDesc"),
      confirmText: t("settings.updates.delete"),
      destructive: true,
    });
    if (!ok) return;
    setDeleting(true);
    const cosKeys = picked.flatMap((r) => (r.cos ? [r.cos.key] : []));
    const r2Keys = picked.flatMap((r) => (r.r2 ? [r.r2.key] : []));
    let cosDone = 0;
    let r2Done = 0;
    const errs: string[] = [];
    // COS：worker 签 DELETE URL 组 → 浏览器并行直删（批量体验，总耗时≈单请求）
    const cosDel = (async () => {
      if (cosKeys.length === 0) return;
      try {
        const res = await fetch(`${apiBase()}/api/update-files/delete`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ keys: cosKeys }),
        });
        const data = (await readErrorBody(res)) as { urls?: Record<string, string> } | null;
        if (!res.ok) throw apiErrorFrom(res.status, data);
        if (!data?.urls) throw apiErrorFrom(res.status, data, "update-files/delete: no urls");
        const results = await Promise.all(
          Object.values(data.urls).map(async (u) => (await fetch(u, { method: "DELETE" })).ok),
        );
        cosDone = results.filter(Boolean).length;
      } catch (e) {
        errs.push(t("settings.updates.delSideFail", { side: t("settings.updates.cosName"), msg: errText(e) }));
      }
    })();
    // R2：worker 代理批量精确删（root key 不出 Worker）
    const r2Del = (async () => {
      if (r2Keys.length === 0) return;
      try {
        const res = await fetch(`${apiBase()}/api/update-files/r2/delete`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ keys: r2Keys }),
        });
        const data = (await readErrorBody(res)) as { deleted?: number } | null;
        if (!res.ok) throw apiErrorFrom(res.status, data);
        r2Done = Number(data?.deleted ?? 0);
      } catch (e) {
        errs.push(t("settings.updates.delSideFail", { side: t("settings.updates.r2Name"), msg: errText(e) }));
      }
    })();
    try {
      await Promise.all([cosDel, r2Del]);
      const total = cosDone + r2Done;
      if (errs.length > 0) {
        toast.error(
          total > 0
            ? t("settings.updates.delPartial", { n: total, msg: errs.join("；") })
            : t("settings.updates.delFail", { msg: errs.join("；") }),
        );
      } else if (total > 0) {
        toast.success(t("settings.updates.delOk", { n: total, cos: cosDone, r2: r2Done }));
      } else {
        // 签到了 URL 但 DELETE 全失败（预签名过期/桶权限）——旧版文案「COS 全部删除失败」
        toast.error(t("settings.updates.delFail", { msg: t("settings.updates.delAllFail") }));
      }
      setSelected(new Set());
      await load();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div key="updates" className="flex min-h-0 flex-1 animate-in fade-in flex-col gap-4">
      {/* 间距再平衡（2026-10-07 用户反馈「描述离标题远、离列表近」）：壳的
          BackHeader 自带 pb-4 + DialogContent gap-4 叠出 32px 标题距，而容器
          gap-1 到列表仅 4px——负 mt 贴近标题 + mb 拉开与列表的距离 */}
      <p className="-mt-3 mb-2 text-xs leading-snug text-muted-foreground">
        {t("settings.updates.desc")}
      </p>
      {sideErr && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] leading-4 text-amber-600 dark:text-amber-400">
          {sideErr}
        </p>
      )}
      {rows === null && !err && (
        <p className="py-6 text-center text-sm text-muted-foreground">{t("settings.updates.loading")}</p>
      )}
      {err && (
        <div className="flex flex-col items-center gap-2 py-6">
          <p className="text-sm text-muted-foreground">{t("settings.updates.loadFail", { err })}</p>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            {t("settings.updates.retry")}
          </Button>
        </div>
      )}
      {rows !== null && rows.length === 0 && (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {t("settings.updates.empty")}
        </p>
      )}
      {rows !== null && rows.length > 0 && (
        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
          {rows.map((f) => {
            const isCurrent = protectedIds.has(f.id);
            const on = selected.has(f.id);
            const time =
              f.cos?.lastModified && f.r2?.lastModified
                ? f.cos.lastModified > f.r2.lastModified
                  ? f.cos.lastModified
                  : f.r2.lastModified
                : (f.cos?.lastModified ?? f.r2?.lastModified ?? "");
            const size = Math.max(f.cos?.size ?? 0, f.r2?.size ?? 0);
            return (
              <div
                key={f.id}
                className="flex items-center gap-2 rounded-lg border border-border/60 px-2.5 py-2"
              >
                <Checkbox
                  checked={on}
                  disabled={isCurrent}
                  onCheckedChange={() => toggle(f.id)}
                  aria-label={t("settings.updates.select")}
                />
                {f.platform === "Android" ? (
                  <Smartphone className="size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <Laptop className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 truncate text-sm">
                    v{f.version}
                    <span className="text-[11px] font-normal text-muted-foreground">
                      {f.platform}
                    </span>
                    {isCurrent && (
                      <span className="rounded-full border border-primary/40 bg-primary/10 px-1.5 text-[10px] leading-4 text-primary">
                        {t("settings.updates.current")}
                      </span>
                    )}
                  </p>
                  <p className="truncate text-[11px] leading-4 text-muted-foreground">
                    {fmtTime(time)} · {fmtSize(size)} · {f.file}
                  </p>
                </div>
                {/* 存放侧徽标：COS = 国内下载，R2 = 海外下载（两端都有就两个都亮） */}
                <div className="flex shrink-0 items-center gap-1">
                  {f.cos && (
                    <span
                      title={t("settings.updates.cosName")}
                      className="rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] leading-4 text-amber-600 dark:text-amber-400"
                    >
                      COS
                    </span>
                  )}
                  {f.r2 && (
                    <span
                      title={t("settings.updates.r2Name")}
                      className="rounded-md border border-sky-500/40 bg-sky-500/10 px-1.5 text-[10px] leading-4 text-sky-600 dark:text-sky-400"
                    >
                      R2
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {rows !== null && rows.length > 0 && (
        // flex-wrap（2026-10-28 collector_8ea76d9d 移动端）：窄屏按钮组换行
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 pt-1">
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">
            {selected.size > 0
              ? t("settings.updates.selected", { n: selected.size })
              : t("settings.updates.selectHint")}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            {selectable.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                disabled={deleting}
                onClick={toggleAll}
                className="rounded-lg"
              >
                {allOn ? t("settings.updates.selectNone") : t("settings.updates.selectAll")}
              </Button>
            )}
            <Button
              variant="destructive"
              size="sm"
              disabled={selected.size === 0 || deleting}
              onClick={() => void del()}
              className="rounded-lg"
            >
              <Trash2 className="size-4" />
              {deleting ? t("settings.updates.deleting") : t("settings.updates.deleteSelected")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
