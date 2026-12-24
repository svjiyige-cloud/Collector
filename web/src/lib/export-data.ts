/**
 * 诊断数据导出（2026-10-03，跨端字段回滚事故的取证工具）：把本地视图的
 * 全部原始状态导出成 JSON 文件——离线快照（最后一条 live 推送防抖落的，
 * 断网时 = 本地最后状态，**可能保留其他端覆盖前的字段值**，恢复数据的
 * 唯一来源）、离线写队列原文（realtime_mutations:*，重放事故的物证）、
 * 删除墓碑、settings 云端镜像。
 *
 * 落地：桌面/Android 写 cacheDir（fs scope 已放行 $CACHE/**）——Android
 * toast 提示路径（adb pull 取），桌面 opener 直接 reveal；iOS 走 Web Share
 * 分享文件（沙盒 cacheDir 用户取不到）；web 浏览器走 a[download]。
 */
import { toast } from "sonner";
import { isAndroidApp, isDesktop, isIOSApp } from "@/lib/platform";
import { logDiag } from "@/lib/diag";
import { tCurrent } from "@/i18n";

function readLS(key: string): unknown {
  const raw = localStorage.getItem(key);
  if (raw == null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw; // 非 JSON 原样
  }
}

/** 导出全部诊断数据。成功返回文件路径（web 返回 null）。 */
export async function exportDiagnosticData(): Promise<string | null> {
  const queues: Record<string, unknown> = {};
  const settingsMirror: Record<string, unknown> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    if (k.startsWith("realtime_mutations:")) queues[k] = readLS(k);
    else if (k.startsWith("collector:setting:")) settingsMirror[k] = readLS(k);
  }
  const payload = {
    exportedAt: new Date().toISOString(),
    platform: isAndroidApp ? "android" : isIOSApp ? "ios" : isDesktop ? "desktop" : "web",
    /** 快照 = live 推送防抖落盘（断网导出 = 本地最后状态，覆盖前字段的可能来源） */
    snapshot: readLS("collector:items-snapshot"),
    /** 离线写队列原文（重放事故物证：每条 mutation 的 at/ops 全量） */
    queues,
    /** 删除墓碑（reconcile 防复活用） */
    deletions: readLS("collector:deletions"),
    /** settings 云端镜像（categories 词表等） */
    settingsMirror,
  };
  const text = JSON.stringify(payload, null, 2);
  const ts = new Date()
    .toISOString()
    .replace(/[-:T]/g, "")
    .slice(0, 13); // YYYYMMDD-HHMM
  const name = `collector-export-${ts}.json`;

  // iOS app：WKWebView 无 a[download] 下载语义（无下载委托，点了多半没反
  // 应）——走 Web Share API Level 2 分享文件（系统分享面板：存到「文件」/
  // AirDrop/发送出去）；分享不可用（旧 iOS / 非安全上下文拿不到 share）或
  // 失败时兜底复制全文到剪贴板（用户刚点导出按钮，writeText 处于手势激活
  // 窗内；a[download] 在 WKWebView 同样不可靠，不作为 iOS 兜底）
  if (isIOSApp) {
    const file = new File([text], name, { type: "application/json" });
    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean;
      share?: (data: ShareData) => Promise<void>;
    };
    if (typeof nav.share === "function" && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: name });
        toast.success(tCurrent("misc.exported", { name, kb: (text.length / 1024).toFixed(0) }));
        logDiag("export", `iOS 分享 ${name} ${text.length}B`);
        return null;
      } catch (err) {
        // 用户取消分享面板（AbortError）= 明确意图，静默退出不算失败
        if (err instanceof Error && err.name === "AbortError") return null;
        logDiag("export", `iOS 分享失败，降级剪贴板：${err instanceof Error ? err.message : String(err)}`, "warn");
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      toast.success(tCurrent("misc.exportedCopied", { name, kb: (text.length / 1024).toFixed(0) }), { duration: 10_000 });
      logDiag("export", `iOS 剪贴板导出 ${name} ${text.length}B`);
    } catch (err) {
      toast.error(tCurrent("misc.exportFail", { msg: err instanceof Error ? err.message : String(err) }));
      logDiag("export", `iOS 剪贴板导出失败：${err instanceof Error ? err.message : String(err)}`, "error");
    }
    return null;
  }

  // web 浏览器：a[download]（无 fs 插件）
  if (!isDesktop && !isAndroidApp) {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5_000);
    toast.success(tCurrent("misc.exported", { name, kb: (text.length / 1024).toFixed(0) }));
    logDiag("export", `web 下载 ${name} ${text.length}B`);
    return null;
  }

  // 桌面 / Android：写 cacheDir
  const { writeTextFile } = await import("@tauri-apps/plugin-fs");
  const { cacheDir, join } = await import("@tauri-apps/api/path");
  const path = await join(await cacheDir(), name);
  await writeTextFile(path, text);
  logDiag("export", `写入 ${path} ${text.length}B`);
  if (isAndroidApp) {
    // Android/data 私有目录：用户 adb pull 取（文件管理器普遍看不到）
    await navigator.clipboard.writeText(path).catch(() => {});
    toast.success(tCurrent("misc.exportedPathCopied", { path }), { duration: 10_000 });
  } else {
    toast.success(tCurrent("misc.exportedPath", { path }), { duration: 6_000 });
    // Finder 里亮出文件（reveal；失败不拦路——路径已在 toast 里）
    await import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("plugin:opener|reveal_item_in_dir", { path }))
      .catch(() => {});
  }
  return path;
}
