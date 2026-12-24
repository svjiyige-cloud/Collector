// 设置面板共享一套导航状态，宽屏双栏，窄屏按目录、分组、详情逐级切换。
import { useEffect, useRef, useState } from "react";
import { Activity, Package, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { isAndroidApp, isDesktop, isIOSApp } from "@/lib/realtime";
import { isMacDesktop } from "@/lib/platform";
import {
  readBallLook,
  saveBallLook,
  setBallAppearance,
  setBallFlag,
  type BallLook,
} from "@/lib/floating-ball";
import {
  SETTINGS_GROUPS,
  type SettingsGroupId,
  type SettingsSubView,
} from "./settings-search";
import { SettingsBackHeader, SettingsHome } from "./settings-home";
import { MembersView } from "./members-view";
import { TeamSetting } from "./team-view";
import { ApiKeysView } from "./api-keys-view";
import { ReadonlyShareSetting } from "./readonly-share";
import { McpInstallView } from "./mcp-install-view";
import { PvAgentView } from "./pv-agent-view";
import { ProfileSetting } from "./profile-settings";
import { BallPermWarning } from "./ball-perm-warning";
import { AutoStartSetting } from "./autostart-setting";
import { useSetting } from "@/lib/settings";
import { ensureAutoStart } from "@/lib/autostart";
import { JEV_ARCHIVED } from "@/lib/jev-archived";
import { useLinkClick } from "@/lib/link-click";
import { prettyKey, QUICK_KEYS_CHOICES, useQuickKeysId } from "@/lib/quick-keys";
import { QUICK_DIM_MAX, QUICK_DIM_MIN, useQuickDim } from "@/lib/quick-dim";
import { QUICK_KEEP_MOD_CHOICES, useQuickKeepMods } from "@/lib/quick-keep";
import { useMainShortcutPref, useShortcutPref } from "@/lib/shortcut-pref";
import { debounced } from "@/lib/draft";
import { Button } from "@unified-service/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@unified-service/ui/components/dialog";
import { Label } from "@unified-service/ui/components/label";
import { cn } from "@unified-service/ui/lib/utils";
import { ThemeSegmented } from "@/features/theme/ThemeSegmented";
import { isSuperAdmin, isReadonly } from "@/lib/platform-auth";
import { ChevronRight, KeyRound, Plug, Server, Users } from "lucide-react";

/** 成员管理入口行（2026-10-25 多用户）：仅超管显示，点击进三级视图
 *  （2026-10-26 collector_b128c974 起 admin 不再可见/可用）。 */
function MemberEntry({ onOpen }: { onOpen: () => void }) {
  const { t } = useT();
  if (!isSuperAdmin()) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-2 py-1 text-left text-sm"
    >
      <Users className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex-1">{t("settings.conn.members")}</span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** 私有 Agent 服务器入口（2026-11-01）：全员可达——各配各的服务器与 AI key。 */
function PvAgentEntry({ onOpen }: { onOpen: () => void }) {
  const { t } = useT();
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-2 py-1 text-left text-sm"
    >
      <Server className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex-1">{t("settings.conn.pvAgent")}</span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** API key 入口（2026-10-25 MCP 团队分发）：全员可达——只管自己的 key。 */
function ApiKeyEntry({ onOpen }: { onOpen: () => void }) {
  const { t } = useT();
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-2 py-1 text-left text-sm"
    >
      <KeyRound className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex-1">{t("settings.conn.apiKeys")}</span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** 安装 MCP 入口（2026-11-02 桌面快速安装）：仅桌面——一键装进本机
 *  Claude Code（realtime 发版 tarball + 自动 PAT + claude mcp 注册）。 */
function McpInstallEntry({ onOpen }: { onOpen: () => void }) {
  const { t } = useT();
  if (!isDesktop) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-2 py-1 text-left text-sm"
    >
      <Plug className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex-1">{t("settings.conn.mcpInstall")}</span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}
import {
  ImportRelocateSetting,
  ExportSetting,
  CnRelaySetting,
  CosImageSetting,
  AutoSpacingSetting,
  RemindAutoCatSetting,
  UpdateCheckSetting,
  RemindSetting,
  RemindDefaultTimeSetting,
  ShareNotifySetting,
  NoticeNotifySetting,
  ChainRecordSetting,
} from "./misc-settings";
import { AutoCategorySetting, AskAutoSetting, DigestAutoSetting } from "./ai-settings";
import { AgentChatSetting } from "./agent-chat-setting";
import { SettingCheck } from "./SettingCheck";
import { TriggerWordsSetting } from "./trigger-settings";
import { AutoRunSetting } from "./auto-run-settings";
import { RouterStatusSetting, RouterAutoSortSetting } from "./router-status-setting";
import { SKIP_DELETE_KEY, skipDeleteConfirm } from "./consts";
import { NewShortcutSetting, GlobalShortcutSetting } from "./shortcut-settings";
import { AutoCatLogView } from "./auto-cat-log";
import { AuditLogView } from "./audit-log";
import { LearnLogView } from "./learn-log";
import { SaveSoundSetting, VoiceFixSetting, QuickVoiceKeySetting, VoiceHotwordsSetting } from "./voice-settings";
import { VoiceLogView } from "./voice-log-view";
import { TrashView } from "./trash-view";
import { UpdatesManagerView } from "./updates-manager";
import { TrashSetting } from "./trash-setting";
import { AuditSetting } from "./audit-entry";
import { BallAppearanceSetting } from "./ball-appearance";
import { hasUpdate, subscribeUpdate, updateInfo } from "@/lib/updater";
import { registerFabViewer } from "@/lib/fab-viewer";

/** 敏感三级视图（2026-10-26 collector_b128c974）：连渲染都要超管——
 *  入口各自 gate 之外的第二道（搜索索引/状态残留都到不了内容）。 */
const SENSITIVE_SUBS: SettingsSubView[] = ["updates", "members", "auditLog"];

const SUB_VIEWS = {
  catLog: AutoCatLogView,
  learnLog: LearnLogView,
  voiceLog: VoiceLogView,
  updates: UpdatesManagerView,
  auditLog: AuditLogView,
  members: MembersView,
  apiKeys: ApiKeysView,
  mcpInstall: McpInstallView,
  pvAgent: PvAgentView,
  trash: TrashView,
} satisfies Record<SettingsSubView, React.ComponentType>;

/** 性能模式开关行（2026-10-31 collector_73156938）：云端偏好 quickPerf，
 *  Main 的 useQuickPerfSync 负责推 Rust（这里只改值——useSetting 多实例
 *  同 key 乐观同步，设置面板与 Main 恒一致）。 */
function QuickPerfSetting() {
  const { t } = useT();
  const [perf, setPerf] = useSetting<boolean>("quickPerf", false);
  return (
    <div id="set-quickPerf" className="flex flex-col gap-2">
      <Label>{t("settings.look.quickPerf.label")}</Label>
      <p className="text-sm text-muted-foreground">{t("settings.look.quickPerf.desc")}</p>
      <SettingCheck checked={perf} onChange={setPerf}>
        {t("settings.look.quickPerf.on")}
      </SettingCheck>
    </div>
  );
}

export function SettingsEntry({
  onUpdateFound,
  profileSignal = 0,
}: {
  onUpdateFound: () => void;
  /** 直达个人资料信号（2026-10-27 collector_8d15eda5）：logo 菜单账户行
   *  （头像/展示名/用户名整体可点击）点击时递增——打开设置弹窗并直接落
   *  profile 分组。设置目录入口已移除（show:false + 索引项删除），这是
   *  资料页唯一入口。 */
  profileSignal?: number;
}) {
  const [open, setOpen] = useState(false);
  const { t } = useT();
  // 更新提醒态（2026-10-07 用户需求「弹窗拒绝后横幅挂设置里 + 设置图标闪
  // 红点」）：自治订阅 updater（TopBar/Main 零传参）——红点 = 有可用更新，
  // 安装完（hasUpdate 回 false）自动消失；目录横幅同源
  const [updHint, setUpdHint] = useState(() => ({
    has: hasUpdate(),
    ver: updateInfo()?.version,
  }));
  useEffect(
    () =>
      subscribeUpdate(() =>
        setUpdHint({ has: hasUpdate(), ver: updateInfo()?.version })
      ),
    []
  );
  const [selection, setSelection] = useState<SettingsGroupId | null>(null);
  // 宽屏默认展示通用，窄屏先展示设置列表。
  const group = selection ?? "look";
  /** 三级视图（壳内切换，见 DialogContent 注释）：归类记录 / 学习记录 / 最近删除。 */
  const [subView, setSubView] = useState<SettingsSubView | null>(null);
  /** 搜索结果跳转的锚点目标（进组后 scrollIntoView + 闪一下高亮）。 */
  const [focusId, setFocusId] = useState<string | null>(null);
  const [hideDock, setHideDock] = useState(
    () => !!localStorage.getItem("collector:hideDock")
  );
  // quick 键位/失焦透明度 = 云端个人偏好（useSetting：改动 WS 推到 quick 窗即时生效）
  const [quickKeysId, setQuickKeysId] = useQuickKeysId();
  const [quickDim, setQuickDim] = useQuickDim();
  // 启动器保持修饰键（2026-11-28 collector_424c7b6e）：多选，空 = 关闭
  const [quickKeepMods, setQuickKeepMods] = useQuickKeepMods();
  // 链接点击行为（云端偏好，keys 组改）：卡片点击复制 / ⌘Ctrl 点击打开，可交换
  const [linkClick, setLinkClick] = useLinkClick();
  // 快捷悬浮球（Android app）：云端偏好（"on"/"off"，跨端同步），本机启停
  // 另落 ball.flag（Service 文件监听显隐球，见 lib/floating-ball.ts 契约）
  const [ball, setBallPref] = useSetting<"on" | "off">("floatingBall", "off");
  // 悬浮球外观（本地偏好）：改动即写 ball-appearance.json（preview=true，
  // Service 100ms 轮询应用——球实时变样且突破前台隐藏现身）；文件写走微
  // 防抖（拖滑条每帧 onChange 会狂写）
  const [ballLook, setBallLook] = useState<BallLook>(readBallLook);
  // debounced 工具是无参签名——经 ref 取最新值
  const lookRef = useRef(ballLook);
  lookRef.current = ballLook;
  const ballLookFile = useRef(
    debounced(() => {
      void setBallAppearance({ ...lookRef.current, preview: true }).catch(() => {});
    })
  );
  const applyBallLook = (next: BallLook, immediate = false) => {
    setBallLook(next);
    saveBallLook(next);
    // 色板点击是离散事件：直写文件省掉防抖延迟（换色的「卡」感来源之一；
    // 滑条拖动连续触发才需要防抖合并）
    if (immediate) {
      ballLookFile.current.cancel();
      void setBallAppearance({ ...next, preview: true }).catch(() => {});
    } else {
      ballLookFile.current(); // 防抖写文件（lookRef 已是最新值）
    }
  };
  // 删除免确认偏好上云（2026-11-23 collector_27e1bed9）：本机 localStorage
  // → settings 行跨端同步；fallback 取旧本机键（升级首启/离线保持原偏好）
  const [skipDelete, setSkipDelete] = useSetting<boolean>("skipDeleteConfirm", skipDeleteConfirm());
  /** 超管闸门（2026-10-26 collector_b128c974 用户定案「敏感操作只对运维
   *  邮箱账户显示和生效」）：更新包管理/成员管理/变更记录/路由心跳只对
   *  OPERATOR_EMAIL 显示；数据面 admin 不再具备。 */
  const superAdmin = isSuperAdmin();
  const Detail = subView && (superAdmin || !SENSITIVE_SUBS.includes(subView)) ? SUB_VIEWS[subView] : null;
  const title = Detail ? t(`settings.sub.${subView}`) : t(SETTINGS_GROUPS.find(g => g.id === group)?.label ?? "settings.title");

  // 搜索结果跳转：进组后锚点滚动 + 闪一下高亮（focusId 一次性消费）
  useEffect(() => {
    if (!focusId || subView !== null) return;
    const el = document.getElementById(`set-${focusId}`);
    if (el) {
      el.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      el.classList.add("set-flash");
      setTimeout(() => el.classList.remove("set-flash"), 1600);
    }
    setFocusId(null);
  }, [focusId, group, subView]);

  // logo 菜单账户行直达（collector_8d15eda5）：信号递增即开弹窗落 profile
  // 分组——目录已无该组入口，这里不经过目录层。幂等 setOpen/setSelection，
  // StrictMode 双跑无副作用；关闭时 onOpenChange 照常清 group 回目录
  useEffect(() => {
    if (!profileSignal) return;
    setOpen(true);
    setSelection("profile");
    setSubView(null);
    setFocusId(null);
  }, [profileSignal]);

  // 设置弹窗开着时右下 FAB 提层可见（2026-10-29 collector_d4db5002 用户
  // 需求「在设置弹窗也要显示右下 fab，方便快速记录发现的问题」）——注册
  // 进 fab-viewer（通知/AI 备注等查看弹窗同款）：FAB 提层 z-60 原右下位，
  // 点开快录 sheet 叠上（恒 z-70）、设置弹窗**不关**（keep 默认——记录完
  // 收起 sheet 回来继续调）；弹窗态禁长按语音、记录后不定位跳转（QuickEntry
  // /Main 的 fabViewerOpen 判定自动覆盖）。分组页/三级视图都在 open 期间，
  // 一并生效。
  useEffect(() => {
    if (!open) return;
    return registerFabViewer("settings", () => setOpen(false));
  }, [open]);

  const toggleSkipDelete = (v: boolean) => {
    setSkipDelete(v);
    // 旧本机键同步写：老版本客户端 + 新读路径（镜像尚未落盘时）的兜底
    if (v) localStorage.setItem(SKIP_DELETE_KEY, "1");
    else localStorage.removeItem(SKIP_DELETE_KEY);
  };

  const setDockHidden = async (hidden: boolean) => {
    const prev = hideDock;
    setHideDock(hidden);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("set_dock_hidden", { hidden });
      if (hidden) localStorage.setItem("collector:hideDock", "1");
      else localStorage.removeItem("collector:hideDock");
      toast.success(hidden ? t("settings.look.dock.hidden") : t("settings.look.dock.shown"));
    } catch {
      setHideDock(prev); // 非 Tauri 环境或调用失败：回滚 UI
    }
  };

  // 启动恢复 Dock 隐藏偏好（.app 每次冷启动都是 Regular，需重新 apply）
  useEffect(() => {
    if (!isMacDesktop || !hideDock) return;
    (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("set_dock_hidden", { hidden: true });
      } catch {
        // ignore
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 开机自启默认开启的落地点（主窗挂载即同步系统登录项；dev 跳过——见
  // lib/autostart.ts。SettingsEntry 常驻挂载，同上 Dock 恢复的挂载路径）
  useEffect(() => {
    void ensureAutoStart();
  }, []);

  // 切换到别的分组或关闭设置时退出悬浮球预览。
  const exitBallPreview = () => {
    if (isAndroidApp)
      void setBallAppearance({ ...ballLook, preview: false }).catch(() => {});
  };

  const navigate = (next: SettingsGroupId | null, sub: SettingsSubView | null = null, anchor: string | null = null) => {
    if (group === "ball" && next !== group) exitBallPreview();
    setSelection(next);
    setSubView(sub);
    setFocusId(anchor);
  };

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="relative text-muted-foreground"
        aria-label={t("settings.title")}
        onClick={() => { navigate(null); setOpen(true); }}
      >
        <Settings2 className="size-4" />
        {/* 有可用更新：闪烁红点（animate-ping 扩散式，与快录截图按钮同款
            结构；安装完自动消失。size-2——2026-10-07 用户反馈 size-3 太大）。
            2026-10-12 用户定：web/桌面只留顶栏版本号 NEW 徽标，设置按钮不
            加红点；移动端保留（顶栏无版本号显示，红点是唯一常驻提醒）。
            2026-12-24 collector_e3e4b0f8 起 logo 菜单不再有版本行（版本号 +
            「有新版本」入口整行移除）：web/桌面常驻更新提示 = 头像右下角
            更新点 + 本目录横幅；移动端红点口径不变。 */}
        {updHint.has && isAndroidApp && (
          <span className="absolute -right-0.5 -top-0.5 flex size-2">
            <span className="absolute size-full animate-ping rounded-full bg-red-500/60" />
            <span className="relative size-2 rounded-full bg-red-500" />
          </span>
        )}
      </Button>
      <Dialog open={open} onOpenChange={next => {
        setOpen(next);
        if (!next) navigate(null);
      }}>
        <DialogContent className="settings-panel" data-detail={selection !== null || undefined} initialFocus={false}>
          <DialogTitle className="sr-only">{t("settings.title")}</DialogTitle>
          <SettingsHome
            active={group}
            onGoGroup={id => navigate(id)}
            onGo={hit => navigate(hit.group, hit.sub, hit.sub ? null : hit.id)}
            upd={updHint.has ? { ver: updHint.ver } : null}
            onViewUpdate={() => {
              setOpen(false);
              navigate(null);
              onUpdateFound();
            }}
          />
          <div className="settings-detail" data-nested={!!Detail || undefined}>
            <SettingsBackHeader title={title} nested={!!Detail}
              onBack={() => Detail ? setSubView(null) : navigate(null)} />
            {Detail ? <Detail /> : (
              <div key={group} className="settings-content">
            {group === "look" && (
              <>
                <div id="set-theme" className="flex flex-col gap-2">
                  <Label>{t("settings.look.theme.label")}</Label>
                  <ThemeSegmented />
                </div>
                {/* 触屏无修饰键时，点击链接始终打开。 */}
                {!isAndroidApp && (
                  <div id="set-linkClick" className="flex flex-col gap-2">
                    <Label>{t("settings.keys.linkClick.label")}</Label>
                    <p className="text-sm text-muted-foreground">
                      {t("settings.keys.linkClick.desc")}
                    </p>
                    <div className="settings-segment">
                      {(
                        [
                          ["copy", t("settings.keys.linkClick.copy")],
                          ["open", t("settings.keys.linkClick.open")],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={linkClick === id}
                          onClick={() => setLinkClick(id)}
                          className={cn(
                            "flex flex-1 items-center justify-center rounded-md px-1.5 py-1.5 text-sm transition-colors",
                            linkClick === id
                              ? "bg-muted font-medium text-foreground shadow-sm"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-muted-foreground">{t("settings.keys.linkClick.touchHint")}</p>
                  </div>
                )}
                {/* 链接打开方式设置已退役（2026-12-03 collector_27e8c253
                    「点击链接全部改开默认浏览器」：inapp 内置浏览全线拆除，
                    无偏好可选即无设置项） */}
                {/* 新建快捷键（仅 web——2026-09-27 用户定：注意区分端；移动端
                    无键盘场景、桌面已有 quick 全局快捷键，都不显示；iOS 同移动
                    端排除——渲染条件与搜索索引 settings-search 保持一致） */}
                {!isAndroidApp && !isDesktop && !isIOSApp && (
                  <div id="set-newShortcut" className="flex flex-col gap-5">
                    <NewShortcutSetting />
                  </div>
                )}
                {/* 桌面：quick 失焦透明度 */}
                {isDesktop && (
                  <div id="set-quickDim" className="flex flex-col gap-2">
                    <Label>{t("settings.look.quickDim.label")}</Label>
                    <p className="text-sm text-muted-foreground">
                      {t("settings.look.quickDim.desc")}
                    </p>
                    <div className="mt-1 flex items-center gap-3">
                      <input
                        type="range"
                        min={QUICK_DIM_MIN}
                        max={QUICK_DIM_MAX}
                        step={5}
                        value={quickDim}
                        onChange={(e) => setQuickDim(Number(e.target.value))}
                        className="flex-1 accent-foreground"
                      />
                      <span className="w-11 text-right font-mono text-sm text-muted-foreground">
                        {quickDim}%
                      </span>
                    </div>
                  </div>
                )}
                {/* 桌面：性能模式（2026-10-31 collector_73156938 用户定案「开了
                    才考虑性能、资源占用；默认关掉，只考虑用户体验」）——默认
                    关 = quick 窗保活秒弹（Rust QuickPerf=false 不闲置回收）；
                    开 = 闲置回收 WebView 进程省内存，唤起冷建稍慢 */}
                {isDesktop && <QuickPerfSetting />}
                {/* 桌面：开机自启（默认开启；登录后自动启动，托盘常驻） */}
                {isDesktop && <AutoStartSetting />}
                {/* macOS 桌面：Dock 图标（Windows/Linux 无 Dock 概念） */}
                {isMacDesktop && (
                  <div id="set-dock" className="flex flex-col gap-2">
                    <Label>{t("settings.look.dock.label")}</Label>
                    <p className="text-sm text-muted-foreground">
                      {t("settings.look.dock.desc")}
                    </p>
                    <SettingCheck checked={hideDock} onChange={(on) => void setDockHidden(on)}>
                      {t("settings.look.dock.check")}
                    </SettingCheck>
                  </div>
                )}
              </>
            )}
            {group === "keys" && isDesktop && (
              <>
                    <div id="set-globalQuick" className="flex flex-col gap-5">
                      <GlobalShortcutSetting
                        which="quick"
                        label={t("settings.keys.globalQuick.label")}
                        desc={t("settings.keys.globalQuick.desc")}
                        usePref={useShortcutPref}
                      />
                    </div>
                    <div id="set-globalMain" className="flex flex-col gap-5">
                      <GlobalShortcutSetting
                        which="main"
                        label={t("settings.keys.globalMain.label")}
                        desc={t("settings.keys.globalMain.desc")}
                        usePref={useMainShortcutPref}
                      />
                    </div>
                    <div id="set-quickKeys" className="flex flex-col gap-2">
                      <Label>{t("settings.keys.quickKeys.label")}</Label>
                      <p className="text-sm text-muted-foreground">
                        {t("settings.keys.quickKeys.desc")}
                      </p>
                      <div className="mt-1 flex flex-col gap-0.5">
                        {QUICK_KEYS_CHOICES.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setQuickKeysId(p.id)}
                            className="flex items-center gap-2.5 rounded-md px-1 py-1.5 text-left text-sm hover:bg-muted/60"
                          >
                            <span
                              className={cn(
                                "flex size-4 shrink-0 items-center justify-center rounded-full border",
                                quickKeysId === p.id ? "border-primary" : "border-muted-foreground/40"
                              )}
                            >
                              {quickKeysId === p.id && <span className="size-2 rounded-full bg-primary" />}
                            </span>
                            <span className="font-mono">{t("ui.keys", { newline: prettyKey(p.keys.newline), save: prettyKey(p.keys.save) })}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                    {/* 桌面：启动器唤起保持修饰键（2026-11-28 collector_424c7b6e
                        「按 ⌘Space 唤起 uTools 不隐藏 quick」——多选修饰键，
                        空 = 失焦照旧隐藏） */}
                    <div id="set-quickKeep" className="flex flex-col gap-2">
                      <Label>{t("settings.keys.quickKeep.label")}</Label>
                      <p className="text-sm text-muted-foreground">
                        {t("settings.keys.quickKeep.desc")}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {QUICK_KEEP_MOD_CHOICES.map((c) => {
                          const on = quickKeepMods.includes(c.id);
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() =>
                                setQuickKeepMods(
                                  on
                                    ? quickKeepMods.filter((m) => m !== c.id)
                                    : [...quickKeepMods, c.id]
                                )
                              }
                              className={cn(
                                "flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm transition-colors",
                                on
                                  ? "border-primary bg-primary/10 text-foreground"
                                  : "border-muted-foreground/30 text-muted-foreground hover:text-foreground"
                              )}
                            >
                              <span className="font-mono">
                                {c.id === "mod" && !isMacDesktop ? "Win" : c.sym}
                              </span>
                              {on && (
                                <span className="size-1.5 rounded-full bg-primary" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
              </>
            )}
            {group === "ball" && isAndroidApp && (
              <div id="set-ball" className="flex flex-col gap-2">
                <Label>{t("settings.ball.label")}</Label>
                <p className="text-sm text-muted-foreground">
                  {t("settings.ball.desc")}
                </p>
                <SettingCheck
                  checked={ball === "on"}
                  onChange={(on) => {
                    setBallPref(on ? "on" : "off");
                    setBallFlag(on).catch((e) =>
                      toast(
                        t("settings.ball.flagFail", {
                          msg: e instanceof Error ? e.message : String(e),
                        }),
                        { duration: 3000 }
                      )
                    );
                    // 勾选后权限检查交给 ball 组轮询 effect（依赖 ball 变化立即
                    // 重查）——行内警示呈现，不再弹引导弹窗
                  }}
                >
                  {t("settings.ball.check")}
                </SettingCheck>
                {/* 权限缺失警示（自管理 3s 轮询——授权回来自动消失） */}
                <BallPermWarning on={ball === "on"} />
                {/* 外观（调的时候球实时变样现身预览，关弹窗即回常规显隐）
                    ——实现拆在 ball-appearance.tsx */}
                <div id="set-ballLook" className="flex flex-col gap-5">
                  <BallAppearanceSetting ballLook={ballLook} applyBallLook={applyBallLook} />
                </div>
              </div>
            )}
            {group === "conn" && (
              <>
                {/* 国内中转（云端偏好，三端通用）。2026-11-02 collector_e6908f36
                    拆细：本组收窄为纯连接主题——成员管理并进「团队」、Agent 接入
                    三块独立成组（原「连接与账户」六主题大杂烩） */}
                <div id="set-cnRelay" className="flex flex-col gap-5">
                  <CnRelaySetting />
                </div>
                {/* 只读分享（2026-11-20）：生成临时授权码给对方只读查看本库。
                    只读身份自己不可再分享（入口不渲染）。 */}
                {!isReadonly() && (
                  <div id="set-readonlyShare">
                    <h3 className="share-heading">{t("share.settings.title")}</h3>
                    <ReadonlyShareSetting />
                  </div>
                )}
              </>
            )}
            {/* 团队（2026-10-28 多租户）：当前团队 + 我所属团队列表 + 新建 +
                切换（切换 = 数据域整体换，确认后全页 reload）。
                2026-11-02 拆细：成员管理入口并进（协作主题一家） */}
            {group === "team" && (
              <>
                <TeamSetting />
                <div id="set-members" className="flex flex-col gap-5">
                  <MemberEntry onOpen={() => setSubView("members")} />
                </div>
              </>
            )}
            {/* Agent 接入（2026-11-02 collector_e6908f36「一个块就是一个专注的
                主题」）：API key / MCP 安装 / 私有 Agent / 路由 Agent 心跳——
                全是 Agent 生态的接入与运维 */}
            {group === "agent" && (
              <>
                <div id="set-apiKeys" className="flex flex-col gap-5">
                  <ApiKeyEntry onOpen={() => setSubView("apiKeys")} />
                </div>
                {isDesktop && (
                  <div id="set-mcpInstall" className="flex flex-col gap-5">
                    <McpInstallEntry onOpen={() => setSubView("mcpInstall")} />
                  </div>
                )}
                <div id="set-pvAgent" className="flex flex-col gap-5">
                  <PvAgentEntry onOpen={() => setSubView("pvAgent")} />
                </div>
                {/* @collector 问答（2026-11-04 collector_87ecdde3）：处理中
                    右上角指示开关（关=完全静默，答案照常浮窗展示） */}
                <div id="set-agentChat" className="flex flex-col gap-5">
                  <AgentChatSetting />
                </div>
                {superAdmin && !isAndroidApp && !isIOSApp && (
                  <div id="set-routerStatus" className="flex flex-col gap-5">
                    <RouterStatusSetting />
                  </div>
                )}
                {/* 路由自动分拣开关（2026-11-15 collector_e6893e48；2026-11-17
                    collector_2540a4e9 自 quick 窗迁入设置——quick 面不再挂开关） */}
                {!isAndroidApp && !isIOSApp && (
                  <div id="set-routerAutoSort" className="flex flex-col gap-5">
                    <RouterAutoSortSetting />
                  </div>
                )}
              </>
            )}
            {/* 个人资料（2026-10-25 用户资料体系）：头像/用户名/语言——
                品牌个性化（logo 替换/品牌名换用户名）的数据源 */}
            {group === "profile" && (
              <div id="set-profile" className="flex flex-col gap-5">
                <ProfileSetting />
              </div>
            )}
            {/* 版本更新（2026-10-07 分组细化：从「连接」独立——检查 + 包管理） */}
            {group === "upd" && (
              <>
                <div className="flex flex-col gap-5">
                  <UpdateCheckSetting onUpdateFound={onUpdateFound} />
                </div>
                {/* 更新包管理（2026-10-06 用户需求：安装包迁 COS 后的版本管理，
                    多选清理旧版——当前线上版本禁删）。2026-10-26
                    collector_b128c974：发版产物是运维面，只对超管显示
                    （worker 侧 /api/update-files 同口径拒绝，见 platform-auth 的
                    superAdminAuthorized） */}
                {superAdmin && (
                  <div id="set-updates" className="flex flex-col gap-2">
                    <Label>{t("settings.upd.mgr.label")}</Label>
                    <p className="text-sm text-muted-foreground">
                      {t("settings.upd.mgr.desc")}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-1 w-fit"
                      onClick={() => setSubView("updates")}
                    >
                      <Package className="h-4 w-4" />
                      {t("settings.upd.mgr.open")}
                    </Button>
                  </div>
                )}
              </>
            )}
            {group === "ai" && (
              <>
                {/* Jev 自动归类（云端偏好，新增条目后台挑分类）——jev 链路
                    归档态块级隐藏（组不随它整组退场：组内还有非 jev 的
                    疑问自动处理，2026-11-04 起组 show 不再挂 JEV_ARCHIVED） */}
                {!JEV_ARCHIVED && (
                  <div id="set-autoCat" className="flex flex-col gap-5">
                    <AutoCategorySetting
                      onOpenCatLog={() => setSubView("catLog")}
                      onOpenLearnLog={() => setSubView("learnLog")}
                    />
                  </div>
                )}
                {/* 分类自动派发（2026-10-25 collector_3fc495c1：归类后按路由
                    表自动起 cchive 会话执行）——仅桌面端（只有桌面主窗会派发）；
                    show 与索引条目同口径（isDesktop && !JEV_ARCHIVED） */}
                {isDesktop && !JEV_ARCHIVED && (
                  <div id="set-autoRun" className="flex flex-col gap-5">
                    <AutoRunSetting />
                  </div>
                )}
                {/* 疑问自动处理（云端偏好 askAuto，默认开，2026-11-04
                    collector_8b001a95：允许用户关闭自动 AI 问询——有些疑问
                    想拿去别处问；关 = watcher/quick 都不问，Q&A 面板手动
                    问不受影响） */}
                <div id="set-askAuto" className="flex flex-col gap-5">
                  <AskAutoSetting />
                </div>
                {/* 总结自动弹出（云端偏好 digestAuto，2026-11-14：任何方式
                    关闭总结弹窗即自动关——跨端压制连环弹；这里重新打开） */}
                <div id="set-digestAuto" className="flex flex-col gap-5">
                  <DigestAutoSetting />
                </div>
              </>
            )}
            {/* 语音（2026-10-07 分组细化：从「AI 归类」独立——整理开关 + 记录） */}
            {group === "voice" && (
              <>
                {/* 三个块各自带锚点（搜索定位要落到具体设置项——原先热词/
                    按住键都挤在 set-voiceFix，搜到后锚点空转） */}
                <div id="set-voiceFix" className="flex flex-col gap-5">
                  <VoiceFixSetting />
                </div>
                <div id="set-voiceHotwords" className="flex flex-col gap-5">
                  <VoiceHotwordsSetting />
                </div>
                {/* 桌面 quick 窗专属（Option/Space 按住说话——Rust modifier_state
                    物理键轮询只有桌面端；移动端语音走长按 FAB，web 无按住键概念，
                    多端适配审查 collector_dbf7bb90）——与搜索索引 show 同步 */}
                {isDesktop && (
                  <div id="set-quickVoiceKey" className="flex flex-col gap-5">
                    <QuickVoiceKeySetting />
                  </div>
                )}
                <div id="set-voiceLog" className="flex flex-col gap-5">
                  {/* 语音优化记录（2026-10-07 用户需求「ASR 原文/LLM 整理/手动
                      纠正三份留档，copy 给 agent 优化提示词」）——入口按钮,
                      三级视图见 voice-log-view */}
                  <div className="flex flex-col gap-2">
                    <Label>{t("settings.voice.log.label")}</Label>
                    <p className="text-sm text-muted-foreground">
                      {t("settings.voice.log.desc")}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-1 w-fit"
                      onClick={() => setSubView("voiceLog")}
                    >
                      <Activity className="h-4 w-4" /> {t("settings.voice.log.open")}
                    </Button>
                  </div>
                </div>
              </>
            )}
            {group === "rec" && (
              <>
                {/* 连续记录（云端偏好，移动端快录面板语义）：仅移动 app——
                    QuickSheet 只在 isMobileUX（Android/iOS app）打开，桌面主窗
                    FAB 走 Editor 弹窗、quick 窗本身常驻无「保存后关不关」概念，
                    桌面/web 显示了也是空设置（多端适配审查 collector_dbf7bb90）
                    ——与搜索索引 show 同步 */}
                {(isAndroidApp || isIOSApp) && (
                  <div id="set-chainRecord" className="flex flex-col gap-5">
                    <ChainRecordSetting />
                  </div>
                )}
                {/* 保存提示音（2026-10-07 用户需求「创建条目播放铃声」） */}
                <div id="set-saveSound" className="flex flex-col gap-5">
                  <SaveSoundSetting />
                </div>
                {/* 保存时智能排版（云端偏好 autoSpacing，三端通用） */}
                <div id="set-autoSpacing" className="flex flex-col gap-5">
                  <AutoSpacingSetting />
                </div>
                {/* 快录触发词（2026-10-29 collector_90311304：？ 前缀触发疑问 +
                    中英双语系统分类触发词 + 云端可调，实时生效） */}
                <TriggerWordsSetting />
                {/* 总结回顾入口已退役（2026-10-28 collector_db1dbea9 用户
                    需求「设置里边的入口移除」）：手动看总结走顶栏快捷入口位
                    的「总结」（最新一期）；历史留档数据（settings digest:<scope>
                    行）与 DigestDoc 渲染能力保留，回看视图可随时恢复 */}
              </>
            )}
            {/* 提醒（2026-10-07 分组细化：从「记录」独立） */}
            {group === "remind" && (
              <div id="set-remind" className="flex flex-col gap-5">
                {/* 到期提醒（云端偏好，三端通用；桌面/Android 原生通知） */}
                <RemindSetting />
                {/* 时间识别缺省时刻（云端偏好 whenMorningAt/whenDayAt，
                    2026-11-25 collector_4d1847de 续做「默认 9:30，设置可调」） */}
                <RemindDefaultTimeSetting />
                {/* 识别时间自动归「提醒」（云端偏好 remindAutoCat，2026-11-14
                    起默认关；与搜索索引同步——无条件渲染，全端可见） */}
                <div id="set-remindAutoCat" className="flex flex-col gap-5">
                  <RemindAutoCatSetting />
                </div>
                {/* 收件系统通知（云端偏好 shareNotify，2026-10-28 @发送四连修④；
                    与搜索索引同步——无条件渲染，全端可见） */}
                <div id="set-shareNotify" className="flex flex-col gap-5">
                  <ShareNotifySetting />
                </div>
                {/* 通知到达提醒（云端偏好 noticeNotify，2026-10-29 用户需求
                    「通知要有震动铃声、一到就提醒我」；与搜索索引同步——
                    无条件渲染，全端可见） */}
                <div id="set-noticeNotify" className="flex flex-col gap-5">
                  <NoticeNotifySetting />
                </div>
              </div>
            )}
            {group === "data" && (
              <>
                {/* 图片存储（云端偏好 cosImage，三端通用——上传端与展示端
                    都受益：新图直传 COS + 存量 R2 后台迁移）。
                    2026-10-26 collector_b128c974：全局存储配置（改了对
                    所有人生效 + 触发全量迁移），只对超管显示 */}
                {superAdmin && (
                  <div id="set-cosImage" className="flex flex-col gap-5">
                    <CosImageSetting />
                  </div>
                )}
                {/* 导入图片转存（云端偏好，web/桌面生效；移动端无导入入口不显示
                    ——iOS 同移动端，两处与搜索索引同步） */}
                {!isAndroidApp && !isIOSApp && (
                  <div id="set-importRelocate" className="flex flex-col gap-5">
                    <ImportRelocateSetting />
                  </div>
                )}
                {/* 路由 Agent 心跳已挪「Agent 接入」组（2026-11-02 拆细——
                    运维监控跟 Agent 生态一组，数据组收窄为纯数据管理） */}
                {/* 日志入口已退役（2026-10-28 collector_db1dbea9：入口收敛进
                    顶栏快捷入口位——原顶栏日志按钮位升级为通知/总结/日志菜单；
                    LogSetting 与搜索索引 diag 项同日移除） */}
                {/* 导出本地诊断数据（三端：Android 落 cacheDir 提示 adb pull） */}
                <div id="set-export" className="flex flex-col gap-5">
                  <ExportSetting />
                </div>
                {/* 最近删除（回收站入口——本端 30 天可恢复） */}
                <TrashSetting onOpenTrash={() => setSubView("trash")} />
                {/* 变更记录（agent 写操作审计——2026-10-13 数据事故整改）：
                    全库写审计属运维面，只对超管显示 */}
                {superAdmin && <AuditSetting onOpenAudit={() => setSubView("auditLog")} />}
                <div id="set-skipDelete" className="flex flex-col gap-2">
                  <Label>{t("settings.data.skipDelete.label")}</Label>
                  <p className="text-sm text-muted-foreground">{t("settings.data.skipDelete.desc")}</p>
                  <SettingCheck checked={skipDelete} onChange={(on) => toggleSkipDelete(on)}>
                    {t("settings.data.skipDelete.check")}
                  </SettingCheck>
                </div>
              </>
            )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
