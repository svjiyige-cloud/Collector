import { useEffect, useState } from "react";
import { toast } from "sonner";
import { isAndroidApp } from "@/lib/realtime";
import { bustTickMemos } from "@/lib/tick-memo";
import {
  acceptPendingInvite,
  captureInviteLink,
  exportAuthToNative,
  getValidToken,
  loadAuth,
  nativeAuth,
  pendingInvite,
  refreshProfile,
} from "@/lib/platform-auth";
import { accountScopeChanged, broadcastAccountSwitch } from "@/lib/account-scope";
import { takeSwitchNotice } from "@/lib/app-scope";
import { useT } from "@/i18n";
import { setBallFlag } from "@/lib/floating-ball";
import { AuthGate } from "@/features/auth/AuthGate";
import { OVERLAY_ENTRY, OverlayEntry } from "@/features/overlay/OverlayEntry";
import { Main } from "@/features/main/Main";
import { ShareSwitchDialog } from "@/features/main/share-switch";
import {
  captureSwitchLink,
  clearPendingSwitchCode,
  pendingSwitchCode,
  SHARE_SWITCH_EVENT,
} from "@/lib/share-link";

// ─── App 壳：登录门 + 浮层入口分流───
// 无登录态时**不挂载数据层**（Main 不渲染 = useQuery 不建立），而不是盖个
// 覆盖层——否则底下的实时连接照常无登录态空转打 401 重试。验证通过 state
// 切换（不 reload）：gate 期间本就无连接、无状态可清，切换即冷启动；登录
// 内部预热的数据票已接力（stageTicket）给 SDK 首连，只发一次请求。
// 2026-10-25 多用户：全端统一平台邮箱验证码登录（桌面不再 root-key 豁免
// ——root key 只留在 MCP/运维侧）；旧密码门（collector:token）退役。
export default function App() {
  const { t } = useT();
  // 系统浮层入口（Service WebView 专属）：只渲染快捷面板，其余壳层逻辑
  //（gate/Main/唤起检测）一概不跑——浮层 WebView 与主窗不同 origin，登录
  // 态经原生文件通道（token.txt 内容 = platform-auth JSON）带过来
  if (OVERLAY_ENTRY) {
    if (!loadAuth() && nativeAuth()) {
      // seed：登录态只在内存落地（浮层不写 localStorage——主窗重新登录时
      // 旧副本随 next seed 覆盖，避免双源漂移）
      localStorage.setItem("collector:platform-auth", JSON.stringify(nativeAuth()));
      bustTickMemos(); // 直写存储：作废读点的同任务缓存，下一行 loadAuth 必须读到
    }
    if (!loadAuth()) {
      return (
        <div className="flex min-h-svh items-end justify-center">
          <div className="w-full rounded-t-3xl bg-popover px-5 py-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-sm text-muted-foreground">
            {t("ui.signInOverlay")}
            <button
              type="button"
              className="mt-3 w-full rounded-lg border border-border px-3 py-2 text-foreground"
              onClick={() =>
                (window as unknown as { CollectorBridge?: { close: () => void } })
                  .CollectorBridge?.close()
              }
            >
              {t("remind.gotIt")}
            </button>
          </div>
        </div>
      );
    }
    return <OverlayEntry onClose={() => {}} />;
  }
  const [authed, setAuthed] = useState(() => loadAuth() != null);
  // 只读分享深链（2026-11-20）：#/switch?code=… 或站内链接点击 → 确认弹窗
  // （登录与否都弹：share-login 是公开端点，确认即切只读身份 + reload）
  const [switchCode, setSwitchCode] = useState<string | null>(null);
  useEffect(() => {
    captureSwitchLink();
    setSwitchCode(pendingSwitchCode());
    const onHash = () => {
      if (!captureSwitchLink()) return;
      const c = pendingSwitchCode();
      if (c) setSwitchCode(c);
    };
    const onOpen = (e: Event) => {
      const c = (e as CustomEvent<{ code?: unknown }>).detail?.code;
      if (typeof c === "string" && c) setSwitchCode(c);
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener(SHARE_SWITCH_EVENT, onOpen);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener(SHARE_SWITCH_EVENT, onOpen);
    };
  }, []);
  // 登录门替用户切了团队（自动接受了新团队邀请、而原团队进不去——门都迈
  // 不过就没处去设置里换）：切换后 reload 打断了 toast，这里补弹一次。
  useEffect(() => {
    if (!authed) return;
    const switched = takeSwitchNotice();
    if (switched?.length)
      toast.success(t("auth.joinedTeams", { names: switched.join("、") }));
    // 只关心 authed 变化（t 每次渲染是新引用，入依赖会让 effect 反复取键）
  }, [authed]);
  // 登录态同步给浮层（不同 origin 的 WebView，QuickPanel 桥从文件读）。
  // 悬浮球显隐的**唯一真相 = 当前账号的 floatingBall 偏好**（Main 的启动
  // 对齐 effect，2026-10-27 collector_fa1ff936）——这里只负责未登录收球。
  // 早先写的是 `setBallFlag(authed)`（未登录隐藏 FAB 的补丁），那等于「一
  // 登录就开球」：新账号从没开过悬浮球，切号后球照样冒出来，正是本条报障
  // 「以前账户的悬浮球还在」的直接成因。
  useEffect(() => {
    if (!isAndroidApp) return;
    if (authed) void exportAuthToNative().catch(() => {});
    if (!authed) void setBallFlag(false).catch(() => {});
  }, [authed]);
  // 个人资料焐热（2026-10-25 用户资料体系）：冷启动已有登录态时拉一次
  // /me（品牌个性化/翻译目标语言都读 auth 的 username/avatarUrl/lang）
  useEffect(() => {
    if (authed) void refreshProfile().catch(() => {});
  }, [authed]);
  // 邀请链接（2026-10-25 collector_f8cbf71b）：挂载即抓地址栏 #invite=…
  // 暂存（未登录时等登录门兑现）；已登录则直接接受并重建身份（重载让
  // 数据票/订阅按新成员身份重连）。
  useEffect(() => {
    captureInviteLink();
    if (!authed) return;
    const a = loadAuth();
    if (!a || a.readonly || !pendingInvite()) return;
    // 走 getValidToken（12h 平台票可能已过期，直接拿存票会 401 被当成失效邀请）
    void getValidToken()
      .then((token) => acceptPendingInvite(token))
      .then((ok) => {
        if (!ok) return;
        toast.success(t("ui.joined"));
        // 成员身份变了：重载重建连接（与登录门首次进入同语义）
        setTimeout(() => window.location.reload(), 800);
      })
      .catch(() => {});
  }, [authed]);
  return (
    <>
      {authed ? (
        <Main />
      ) : (
        // onPass 时 AuthGate 已把登录态写入 localStorage，这里同步切换——但
        // **换号登录**（本设备上一数据域 ≠ 本次登录 uid，2026-10-27 collector_
        // cCYEvAOA「隔离不清数据」）必须 reload 走 boot 换数据域（account-scope
        // 把旧账号缓存整体停放、还原本账号缓存——数据一条不丢，也不会串号）；
        // 同号登录保持原地即时切换。广播旗叫醒其他窗口（桌面 quick/浮窗）一起重载。
        <AuthGate
          onPass={() => {
            if (accountScopeChanged()) {
              broadcastAccountSwitch();
              window.location.reload();
              return;
            }
            setAuthed(loadAuth() != null);
          }}
        />
      )}
      {/* 只读分享深链确认（登录门之上也可用）：确认 → 授权码登录 → reload */}
      <ShareSwitchDialog
        code={switchCode}
        onClose={() => {
          setSwitchCode(null);
          clearPendingSwitchCode();
        }}
      />
    </>
  );
}
