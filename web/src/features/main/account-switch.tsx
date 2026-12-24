// ─── 账户切换入口（2026-10-26 collector_f09eac3b 用户定案）───
// 分类菜单用户信息行（头像+显示名+用户名）右侧的小图标——用户定案
// 「显示名和用户名右侧还有空间，就放在那里」（collector_f688e88d）：
//   - 没有可切换账户（账户簿里只有当前）→ 退出图标，点击直接退到邮箱
//     登录页（App 壳层订阅 AUTH_EVENT 回 AuthGate）；
//   - 有可切换账户 → 双箭头切换图标，点击弹 Dialog：免验证码切换到账户
//     簿里的其他账户（refreshToken 换 session），或选退出登录。
// 拆成 Trigger（按钮，挂在菜单行里）+ Dialog（宿主放 TopBar 顶层）两件：
// 点击先关菜单（弹窗单显纪律），而关菜单会卸载菜单内容——Dialog 若跟着
// 按钮待在菜单里会连同开态一起被卸载，所以状态与 Dialog 都提到 TopBar。
// 切换成功后整页 reload 重建数据连接（成员身份变了——与邀请链接接受后
// 同语义，不做连接层热切换）。
import { useEffect, useState } from "react";
import { guardDialogLeak } from "@/lib/ui-events";
import { toast } from "sonner";
import { ArrowLeftRight, ChevronLeft, KeyRound, Loader2, LogOut, Plus, ShieldCheck } from "lucide-react";
import {
  refreshAccountProfiles,
  signOut,
  subscribeAuth,
  switchAccount,
  switchToReadonly,
  useAuthState,
} from "@/lib/platform-auth";
import { broadcastAccountSwitch } from "@/lib/account-scope";
import { readAccounts, type AccountEntry } from "@/lib/platform-accounts";
import { commitShareLogin, shareLogin } from "@/lib/share-auth";
import { stageTicket } from "@/lib/realtime";
import { useT } from "@/i18n";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import { MemberAvatar } from "@/components/member-avatar";
import { AuthForm } from "@/features/auth/auth-form";
import { Button } from "@unified-service/ui/components/button";
import { Input } from "@unified-service/ui/components/input";
import { Label } from "@unified-service/ui/components/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@unified-service/ui/components/dialog";

function AccountAvatar({ a, size = "size-8" }: { a: AccountEntry; size?: string }) {
  if (a.avatarUrl)
    return (
      <MemberAvatar name={a.name || a.username || a.email} avatarUrl={a.avatarUrl} className={size} />
    );
  return (
    <span className={`${size} flex shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary`}>
      {(a.name || a.username || a.email.split("@")[0]).slice(0, 1).toUpperCase()}
    </span>
  );
}

/** 账户簿跟随 auth 变化刷新（login/资料焐热都派发 AUTH_EVENT）。 */
function useAccounts() {
  const [accounts, setAccounts] = useState(readAccounts);
  useEffect(() => subscribeAuth(() => setAccounts(readAccounts())), []);
  return accounts;
}

const ICON_BTN =
  "grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground";

/** 菜单用户行右侧的小图标。onActivate = 动作前钩子（宿主借此收起菜单），
 *  onSwitch = 有可切换账户时打开切换 Dialog、onAdd = 单账户时打开添加
 *  账户 Dialog（两个 Dialog 都由宿主在顶层渲染）。 */
export function AccountSwitchTrigger({
  onActivate,
  onSwitch,
  onAdd,
}: {
  onActivate?: () => void;
  onSwitch: () => void;
  onAdd: () => void;
}) {
  const auth = useAuthState();
  const { t } = useT();
  const accounts = useAccounts();

  if (!auth) return null;
  const others = accounts.filter((a) => a.uid !== auth.uid);

  // 无可切换账户：退出 + 加号（2026-10-27 collector_b7418249 用户需求
  // 「只有一个账户时，退出按钮右侧加一个加号图标按钮，允许新增账户」）
  // ——退出一点直接退（不弹窗），加号走验证码登录加进账户簿
  if (others.length === 0) {
    return (
      <span className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          aria-label={t("topbar.account.signout")}
          title={t("topbar.account.signout")}
          onClick={() => {
            onActivate?.();
            signOut();
          }}
          className={ICON_BTN}
        >
          <LogOut className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={t("topbar.account.add")}
          title={t("topbar.account.add")}
          onClick={() => {
            onActivate?.();
            onAdd();
          }}
          className={ICON_BTN}
        >
          <Plus className="size-3.5" />
        </button>
      </span>
    );
  }

  return (
    <button
      type="button"
      aria-label={t("topbar.account.switch")}
      title={t("topbar.account.switch")}
      onClick={() => {
        onActivate?.();
        onSwitch();
      }}
      className={ICON_BTN}
    >
      <ArrowLeftRight className="size-3.5" />
    </button>
  );
}

/** 切换账户弹窗（挂在 TopBar 顶层，不受菜单开合影响）。
 *  2026-11-20：加「授权码登录」——只读分享身份与普通账户并列，随时切回；
 *  codeSignal 递增 = 外部（只读横幅的「重新输入」）要求直接进入输码视图。 */
export function AccountSwitchDialog({
  open,
  onOpenChange,
  codeSignal = 0,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  codeSignal?: number;
}) {
  const auth = useAuthState();
  const { t } = useT();
  const accounts = useAccounts();
  const [busy, setBusy] = useState<string | null>(null); // 切换中的 uid
  const [mode, setMode] = useState<"list" | "code">("list");
  const [code, setCode] = useState("");
  const [codeErr, setCodeErr] = useState<string | null>(null);
  const [codeBusy, setCodeBusy] = useState(false);

  // 打开即后台焐热别账户资料快照（2026-10-30 collector_57458d68「切换账号
  // 弹窗显示旧用户名缓存」）：簿快照只在各账户本机活跃时刷新，主账号会话里
  // 别账户在别处改的用户名进不来——刷新值变会派 AUTH_EVENT，useAccounts
  // 订阅着它，列表就地跟随新名（5min 冷却，静默失败快照垫用）。
  useEffect(() => {
    if (open) void refreshAccountProfiles();
  }, [open]);
  // 关闭复位（重开从列表开始；输码视图不自持状态）
  useEffect(() => {
    if (open) return;
    setMode("list");
    setCode("");
    setCodeErr(null);
  }, [open]);
  // 外部要求输码（只读票过期 → 横幅「重新输入授权码」）
  useEffect(() => {
    if (open && codeSignal > 0) setMode("code");
  }, [open, codeSignal]);

  if (!auth) return null;
  const others = accounts.filter((a) => a.uid !== auth.uid);

  const doSwitch = async (entry: AccountEntry) => {
    if (busy) return;
    setBusy(entry.uid);
    try {
      // 只读身份（2026-11-20）：授权票不可 refresh，直接复用簿内票；过期
      // 提示重新输码（不把当前会话退掉）
      if (entry.readonly) {
        const r = await switchToReadonly(entry.uid);
        if (r.ok) {
          stageTicket(r.ticket);
          toast.success(
            t("share.switched", { name: entry.ownerName || entry.name || "" }),
          );
          onOpenChange(false);
          broadcastAccountSwitch();
          window.location.reload();
          return;
        }
        if (r.kind === "expired") {
          toast.error(t("share.codeExpired"));
          setCodeErr(t("share.codeExpired"));
          setMode("code");
          return;
        }
        toast.error(t("topbar.account.switchFail"));
        return;
      }
      const r = await switchAccount(entry.email);
      if (r.ok) {
        stageTicket(r.ticket);
        toast.success(t("topbar.account.switched", { email: r.auth.email }));
        onOpenChange(false);
        // 成员身份变了：重载重建连接（邀请链接接受后的同款先例）；广播旗
        // 叫醒其他窗口（桌面 quick/浮窗）一起 reload——boot 时 account-scope
        // 按 uid 变更**换数据域**（2026-10-27 collector_3bc70d53/CGcZLcsK：
        // 旧账号缓存整体停放保留、目标账号缓存同步还原 = 隔离 + 首帧即有数据）
        broadcastAccountSwitch();
        // **立即 reload**（2026-10-27）：switchAccount 已当场换域，剩下的每
        // 一毫秒都是「本窗还持有旧账号数据、随时可能写入新账号域」的窗口
        //（防抖快照落盘 / SDK 队列 / 用户操作）——原 800ms 只为一个随 reload
        // 消失的 toast 服务，不值得。
        window.location.reload();
        return;
      }
      if (r.kind === "expired") {
        // 该账户会话已过期：退到登录页重新验码（登录成功后簿内凭据自然刷新）
        toast.error(t("topbar.account.expired"));
        onOpenChange(false);
        signOut();
        return;
      }
      toast.error(r.kind === "notMember" ? t("topbar.account.notMember") : t("topbar.account.switchFail"));
    } finally {
      setBusy(null);
    }
  };

  const submitCode = async () => {
    if (codeBusy) return;
    const c = code.trim();
    if (!c) return;
    setCodeBusy(true);
    setCodeErr(null);
    try {
      const r = await shareLogin(c);
      setCode("");
      onOpenChange(false);
      // 已当场换域 + 广播其他窗口，reload 重建数据连接
      commitShareLogin(r);
    } catch (e) {
      setCodeErr(e instanceof Error ? e.message : String(e));
    } finally {
      setCodeBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* sm:w-fit：桌面端宽度适应内容（用户定案「不要太宽」）——覆盖基线
          sm:w-full 的固定 448px；超长 email 仍被基线 max-w-md 夹住+truncate 截断，
          移动端 w-[calc(100vw-2rem)] 全宽惯例不受影响 */}
      <DialogContent className="flex max-h-[70svh] flex-col gap-3 sm:w-fit" {...guardDialogLeak}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-1.5 text-sm">
            {mode === "code" ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMode("list");
                    setCodeErr(null);
                  }}
                  className="-ml-1 grid size-6 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  aria-label={t("share.back")}
                >
                  <ChevronLeft className="size-4" />
                </button>
                <KeyRound className="size-3.5" />
                {t("share.codeLogin.title")}
              </>
            ) : (
              <>
                <ArrowLeftRight className="size-3.5" />
                {t("topbar.account.switch")}
              </>
            )}
          </DialogTitle>
        </DialogHeader>
        {mode === "code" ? (
          <div className="flex w-72 max-w-full flex-col gap-3">
            <p className="text-xs text-muted-foreground">{t("share.codeLogin.hint")}</p>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="share-code" className="text-xs">
                {t("share.codeLogin.label")}
              </Label>
              <Input
                id="share-code"
                {...NO_IME_SUGGEST}
                value={code}
                autoFocus
                spellCheck={false}
                onChange={(e) => {
                  setCode(e.target.value);
                  setCodeErr(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void submitCode();
                }}
                placeholder={t("share.codeLogin.placeholder")}
              />
            </div>
            {codeErr && <p className="text-xs text-destructive">{codeErr}</p>}
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setMode("list");
                  setCodeErr(null);
                }}
              >
                {t("share.cancel")}
              </Button>
              <Button size="sm" disabled={codeBusy || !code.trim()} onClick={() => void submitCode()}>
                {codeBusy ? <Loader2 className="size-4 animate-spin" /> : t("share.codeLogin.submit")}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              {others.map((a) => (
                <button
                  key={a.uid}
                  type="button"
                  disabled={busy != null}
                  onClick={() => void doSwitch(a)}
                  className="flex items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-muted disabled:opacity-60"
                >
                  <AccountAvatar a={a} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    {/* 回落链与菜单用户行同口径（name || username || 邮箱前缀）：
                        显示名缺省时露 username，别再直接落到邮箱前缀把改过的
                        用户名藏掉（collector_57458d68）。只读身份显示「库主（只读）」。 */}
                    <span className="truncate text-sm leading-snug font-medium">
                      {a.readonly
                        ? a.name || (a.ownerName ? `${a.ownerName}（${t("share.readonly")}）` : t("share.readonly"))
                        : a.name || a.username || a.email.split("@")[0]}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {a.readonly ? t("share.readonlyBadge") : a.email}
                    </span>
                  </span>
                  {busy === a.uid ? (
                    <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
                  ) : a.readonly ? (
                    <ShieldCheck className="size-3.5 shrink-0 text-muted-foreground/50" />
                  ) : (
                    <ArrowLeftRight className="size-3.5 shrink-0 text-muted-foreground/50" />
                  )}
                </button>
              ))}
            </div>
            {/* 授权码登录入口（2026-11-20）：只读分享——输码即切到对方的库 */}
            <button
              type="button"
              disabled={busy != null}
              onClick={() => {
                setMode("code");
                setCodeErr(null);
              }}
              className="flex items-center justify-center gap-2.5 rounded-xl px-2 py-2 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-60"
            >
              <KeyRound className="size-4 shrink-0" />
              <span className="text-sm">{t("share.codeLogin.entry")}</span>
            </button>
            {/* 退出兜底（对话框内可选退出——用户定案「或可选退出」）
                居中显示（2026-10-27 collector_286469ab 用户需求「退出登录居中显示」） */}
            <button
              type="button"
              disabled={busy != null}
              onClick={() => {
                onOpenChange(false);
                signOut();
              }}
              className="flex items-center justify-center gap-2.5 rounded-xl px-2 py-2 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-60"
            >
              <LogOut className="size-4 shrink-0" />
              <span className="text-sm">{t("topbar.account.signout")}</span>
            </button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 添加账户弹窗（2026-10-27 collector_b7418249）：单账户时账户行加号入口。
 *  走与登录门同一套验证码表单（auth-form 单一实现源）——login 成功即
 *  saveAuth+upsertAccount（新账户进簿、当前登录切到新账户），随后整页
 *  reload 重建连接（与切换账户同语义，成员身份变了）。Dialog 关闭即卸载
 *  表单，重开天然从邮箱步重来。 */
export function AddAccountDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { t } = useT();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85svh] flex-col gap-3" {...guardDialogLeak}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-1.5 text-sm">
            <Plus className="size-3.5" />
            {t("topbar.account.add")}
          </DialogTitle>
        </DialogHeader>
        <AuthForm
          className="max-h-full overflow-y-auto px-1 pb-1"
          onPass={(auth) => {
            onOpenChange(false);
            toast.success(t("topbar.account.added", { email: auth.email }));
            // 成员身份变了：重载重建连接（切换账户/邀请接受的同款先例）+
            // 广播旗叫醒其他窗口（doSwitch 同款，account-scope boot 换数据域）
            broadcastAccountSwitch();
            setTimeout(() => window.location.reload(), 800);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
