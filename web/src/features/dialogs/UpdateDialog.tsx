// ─── 应用内更新弹层：changelog（md 渲染）+ 立即更新（预下载过即秒装）───
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { useT } from "@/i18n";
import { isAndroidApp } from "@/lib/realtime";
import { logDiag } from "@/lib/diag";
import {
  installUpdate,
  installExitsApp,
  onApkProgress,
  restartApp,
  subscribeUpdate,
  updateApplied,
  updateInfo,
  updateNotesEn,
  updateReady,
  updateVerifying,
} from "@/lib/updater";
import { useMdLinkGuard } from "@/components/md-link-guard";
import { normalizeCnPunct } from "@/lib/cn-punct";
import { ArrowDownToLine, CircleCheck, Info, LoaderCircle, RotateCw } from "lucide-react";
import { CollectorLogo } from "@/components/collector-logo";
import { Button } from "@unified-service/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@unified-service/ui/components/dialog";

// changelog md 渲染（2026-10-24 collector_081c29b8 用户需求「更新日志改用 md
// 显示」——notes 即发版 --notes 的 markdown：分组段落 + `-` 列表）：react-markdown
// 走 lazy 独立 chunk 不进主 bundle（同 ai-note-block 先例），chunk 未到时回退
// 逐行纯文本（挂起期百毫秒级，纯文本换排版可接受）
const Markdown = lazy(() =>
  import("@unified-service/ui/components/markdown").then((m) => ({ default: m.Markdown }))
);

/** 逐行纯文本（Markdown chunk 未到的 fallback——md 化之前的原渲染形态） */
function PlainNotes({ notes }: { notes: string }) {
  return (
    <div className="space-y-1">
      {notes.split("\n").filter(Boolean).map((line, i) => (
        <p key={i} className="flex gap-2">
          <span className="text-muted-foreground">·</span>
          <span>{line.replace(/^[-*]\s*/, "")}</span>
        </p>
      ))}
    </div>
  );
}

export function UpdateDialog({ onClose }: { onClose: () => void }) {
  const info = updateInfo();
  const { t, locale } = useT();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false); // Android：安装器已唤起（系统层接管）
  // 桌面：新 bundle 已就地替换（install() 只换盘不重启，见下方 install 注释）。
  // 初始读 updateApplied()（2026-11-02 collector_f5452206）：本次进程里装过
  // （点了「稍后」关掉又重开弹窗）就不再装一遍，直接显示「立即重启」。
  const [applied, setApplied] = useState(() => updateApplied());
  // 危险按钮武装延迟（2026-11-06 collector_fef30948 实锤事故链）：更新弹窗
  // 发版推送**自动弹出**（use-update-check）时用户常正在打字——弹窗抢焦点
  // 落在主按钮（「立即更新」），打字的 Enter 连环误触：装（预下载秒过）→
  // 「立即重启」又被 Enter 误触 → 进程重启、回复草稿蒸发（用户视角「我没
  // 点过它自己重启了」）。两道防线：①首焦改「稍后」（initialFocus——误触
  // Enter = 关弹窗，无害）；②主按钮挂载 1.5s 内 disabled（防打开瞬间的
  // Enter 连击）；applied 转变（装完换「立即重启」文案）时重新武装——防
  // 「装完那拍」的连击。
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    setArmed(false);
    const t = setTimeout(() => setArmed(true), 1500);
    return () => clearTimeout(t);
  }, [applied]);
  const laterRef = useRef<HTMLButtonElement>(null);
  const [dl, setDl] = useState<{ loaded: number; total: number } | null>(null);
  // changelog 按用户语言（2026-10-25 collector_4c928afe）：英文用户优先取
  // manifest 的 notes_en（--notes-en 发版写入），未提供回落中文 notes。
  // 中文标点展示层归一（2026-12-05 collector_1fe3811b「更新日志的中文里还
  // 夹杂着英文标点」）：--notes 常取自 commit message，存量 manifest 与旧版
  // 发的 notes 半角标点混中文——渲染口兜底（写侧 release.mjs 已单点归一，
  // 此处盖存量；正源 src/punct.ts，本文件为 web 副本）
  const notesText = normalizeCnPunct(
    (locale === "en" ? updateNotesEn() : null) ?? info?.notes ?? ""
  );
  // 桌面 notes_en 补拉可能晚于弹窗打开到达——订阅更新事件重渲染切换
  const [, bumpNotes] = useState(0);
  useEffect(() => subscribeUpdate(() => bumpNotes((x) => x + 1)), []);
  // 弹窗打开即订阅预下载进度（真机反馈「点了没反应」：预下载后台跑 11 秒
  // 期间弹窗零感知——不等用户点击，下载状态常显）
  useEffect(() => onApkProgress(setDl), []);
  // changelog 里的外链守卫（2026-10-25，同 ai-note-block）：点击统一走
  // openExternal 不在 WebView 内导航，mailto: 等非 http 协议系统分发
  const mdLink = useMdLinkGuard();
  const dlText = dl
    ? t("settings.update.downloadingPkg", {
        loaded: (dl.loaded / 1048576).toFixed(1),
        total: dl.total ? ` / ${(dl.total / 1048576).toFixed(1)}` : "",
      })
    : "";
  const install = async () => {
    // 2026-11-07 collector_71324555 终版语义：**点「立即更新」= 装 + 立即重启
    // 一气呵成**（同一次点击内的连续动作——「立即更新」的直觉预期就是更新
    // 完成即生效）；「稍后」= 完全不动（连装都不装，盘上不留半成品）。这取代
    // 2026-11-02 collector_f5452206 的「装完停住等用户点重启」——分离两步在
    // macOS 上留出「旧进程 + 新 bundle」的混合态窗口，期间应用随机挂死
    //（xhpHm0Bc 同根），用户感知为「没点重启却自动重启了 + 草稿丢」（挂死
    // 崩溃，非主动重启；frFbIIA7 连环实锤）。vAo3kQwf 当时的「没点就装了」
    // 由三防线（首焦稍后 + armed 1.5s，2026-11-06 6N0rslgk）堵住，分离两步
    // 的存在理由已消失。历史存档：applied 恋战态（装完未重启）的旧进程若
    // 撞上本变更，updateApplied() 初值仍识别——但新链路装完立即重启，
    // applied 态只在重启前的一瞬存在。
    if (!isAndroidApp && applied && !installExitsApp) return doRestart();
    setBusy(true);
    setErr("");
    setDone(false);
    try {
      if (isAndroidApp) {
        // Android 语义：resolve = 已请求安装器（装完由系统重启 app），
        // busy 必须复位——曾永挂「安装中…」（2026-09-27 真机反馈）。
        // 进度只喂进度条（按钮文案保持短且定宽，见页脚注释）
        await installUpdate((loaded, total) => setDl({ loaded, total }));
        setDone(true);
        setBusy(false);
      } else if (installExitsApp) {
        // Windows（2026-10-26）：install() 启动安装器后进程直接退出（插件内
        // exit(0)，安装器带 /R 自动重启）——先把「正在重启」画出来再调用；
        // 下载/签名失败仍会在退出前抛，交给下面的 catch。
        // 「正在重启」等对账结束再画（onAboutToInstall）：安装前对账可能换包
        // 重下（线上已出新版），那段界面还在下载，提前画成重启就成了「重启
        // 了一分钟没动静」
        await installUpdate(undefined, () => {
          setBusy(false);
          setApplied(true);
          logDiag("updater", "Windows 更新：启动安装器，进程退出后自动重启");
        });
        return;
      } else {
        // macOS（frFbIIA7 终版）：装完**立即重启**——消除混合态窗口（见
        // install 头注释）。doRestart 不 settle（进程被替换），busy 语义由
        // 「正在重启」态承接；重启失败（命令缺失等）走 doRestart 自己的
        // catch 复位并提示手动重启。
        await installUpdate();
        setApplied(true);
        logDiag("updater", "更新已安装（bundle 已换新），同一点击内立即重启");
        await doRestart();
      }
    } catch (e) {
      if (installExitsApp) setApplied(false);
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  /** 「立即重启」按钮：restartApp 的 invoke 永不 settle（进程被替换），await
   *  前先把 busy 画出来；命令缺失/失败时复位并提示手动重启。 */
  const doRestart = async () => {
    setBusy(true);
    setErr("");
    try {
      await restartApp();
    } catch (e) {
      // 命令缺失/重启失败：更新其实已装好，别让用户以为白点了
      setBusy(false);
      setErr(t("settings.update.restartManual"));
      logDiag("updater", `重启失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };
  // 状态行文案（与进度条同一块位置，恒占位）
  // applied 三态（2026-11-02 collector_f5452206 重启时机归用户）：Windows =
  // 进程即将退出（正在重启）；macOS 点了「立即重启」= 正在重启；macOS 等
  // 用户点 = 更新已装好、重启后生效
  const hint = isAndroidApp
    ? t("settings.update.hintAndroid")
    : applied
      ? busy || installExitsApp
        ? t("settings.update.hintRestarting")
        : t("settings.update.hintApplied")
      : busy
        ? t("settings.update.hintInstalling")
        : updateReady()
          ? t("settings.update.hintReady")
          : t("settings.update.hintAvailable");
  // 按钮文案一律短词（≤5 字）+ 页脚定宽——**换文案不改变按钮宽度**，
  // 左侧「稍后」因此永不位移（见页脚注释）
  const actionLabel = applied
    ? busy || installExitsApp
      ? t("settings.update.restarting")
      : t("settings.update.restartNow")
    : busy
      ? t("settings.update.preparing")
      : dl
        ? t("settings.update.downloading")
        : done
          ? t("settings.update.installing")
          : updateReady()
            ? t("settings.update.ready")
            : t("settings.update.install");
  const running = busy || (applied && installExitsApp);
  const ready = !running && (applied || updateReady() || done);
  const StatusIcon = ready ? CircleCheck : Info;
  const ActionIcon = running ? LoaderCircle : applied ? RotateCw : ArrowDownToLine;
  // 安装前对账进行中（点「立即更新」后先确认线上没有更新的版本）：状态行
  // 明说这一步——弹窗里的版本号可能在这一步之后跳到更新的版本
  const verifying = updateVerifying();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="update-dialog" initialFocus={laterRef}>
        <header className="flex items-center gap-3.5">
          <CollectorLogo className="size-12 shrink-0" />
          <div>
            <DialogTitle className="text-lg font-semibold tracking-tight">{t("settings.update.title")}</DialogTitle>
            <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">v{info?.version}</p>
          </div>
        </header>
        <div className="update-notes" onClick={mdLink}>
          <h3 className="mb-3 text-sm font-semibold">{t("settings.update.changes")}</h3>
          {!notesText.trim() ? (
            <p>{t("settings.update.noNotes")}</p>
          ) : (
            <Suspense fallback={<PlainNotes notes={notesText} />}>
              <Markdown>{notesText.replace(/(?<!\n)\n(?!\n)/g, "  \n")}</Markdown>
            </Suspense>
          )}
        </div>
        <footer>
          <div className="update-status" aria-live="polite">
            {err ? (
              <p role="alert" className="text-destructive">{err}</p>
            ) : verifying ? (
              <>
                <Info aria-hidden size={16} />
                <span>{t("settings.update.verifying")}</span>
              </>
            ) : dl && !done && !applied ? (
              <div className="w-full tabular-nums">
                <div className="flex justify-between">
                  {dlText}
                  {dl.total > 0 && <span>{Math.min(100, Math.floor(100 * dl.loaded / dl.total))}%</span>}
                </div>
                <progress aria-label={dlText} max={dl.total || 1} value={dl.total ? dl.loaded : undefined} />
              </div>
            ) : (
              <>
                <StatusIcon aria-hidden className={ready ? "text-emerald-500" : ""} size={16} />
                <span>{isAndroidApp && done ? t("settings.update.done") : hint}</span>
              </>
            )}
          </div>
          {/* 固定按钮宽度，避免状态切换时「稍后」移位和 WebView 重绘残影。 */}
          <div className="flex items-center justify-end gap-2">
            <Button ref={laterRef} variant="ghost" onClick={onClose}>
              {t("settings.update.later")}
            </Button>
            <Button className="update-action" onClick={install} disabled={!armed || running}>
              <ActionIcon aria-hidden className={running ? "motion-safe:animate-spin" : ""} />
              {actionLabel}
            </Button>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
