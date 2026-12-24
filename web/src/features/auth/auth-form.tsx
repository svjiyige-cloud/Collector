// 平台登录表单（邮箱验证码两步状态机）——2026-10-27 从 AuthGate 抽出：
// 全屏登录门（AuthGate）与 logo 菜单「添加账户」弹窗（account-switch 的
// AddAccountDialog）共用的单一实现源，双端点策略/错误分流/键盘防踢纪律
// 只此一份。壳层差异由 props 注入：header 是 logo/标题 slot（全屏门传，
// 弹窗不传——标题在 DialogHeader）；step 描述行（输入邮箱/码已发至）随
// 表单走。onPass 携带登录成功的 auth（弹窗侧做 toast/reload，登录门忽略）。
import { useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Eye, EyeOff, Mail } from "lucide-react";
import { errorCodeOf, errorStatusOf } from "@/lib/api-error";
import { setCurrentApp, writeSwitchNotice } from "@/lib/app-scope";
import { login, sendCode, type PlatformAuth } from "@/lib/platform-auth";
import { useApiErrorText, useT } from "@/i18n";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import { showMainIme } from "@/lib/main-ime";
import { stageTicket } from "@/lib/realtime";
import { Button } from "@unified-service/ui/components/button";
import { cn } from "@unified-service/ui/lib/utils";
// 输入框用原生 input（非 vendor Input/Base UI——2026-10-25 用户实锤「输入
// 一个数字软键盘就收起」：移动端其余稳定输入面（TopBar 搜索框等）全原生，
// 登录门独用 Base UI Input 踢键盘；对齐原生先例，样式类照抄 vendor 同款）
const INPUT_CLS =
	"h-9 w-full min-w-0 rounded-3xl border border-transparent bg-input/50 px-3 py-1 text-base outline-none transition-[color,box-shadow,background-color] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm";

/** 平台端点双形态。2026-10-25 终版（用户定调「自动适应网络：没挂梯直接
 *  用中转，挂了梯网络不好也直接用国内中转」）：登录门**自持策略恒先中转**
 *  （国内 ECS 反代，没梯/挂梯差网都快，不依赖设置里的中转开关——进门是刚
 *  需），失败换直连兜底（中转故障）；设置开关只管登录后数据面的 relayUrl
 *  改写。⚠️ 此前方向跟 relayEnabled 走导致中转开时首选实际是直连（base()
 *  尾斜杠 bug 双重叠加）——没梯用户两次都撞直连瞬败。 */
const DIRECT = "https://api.realtimedb.pro";
const RELAY = "https://47.103.138.66/rtdb";

export function AuthForm({
  onPass,
  header,
  className,
}: {
  onPass: (auth: PlatformAuth) => void;
  header?: ReactNode;
  className?: string;
}) {
  const { t } = useT();
  const errText = useApiErrorText();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [show, setShow] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const mailRef = useRef<HTMLInputElement>(null);

  const requestCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const mail = email.trim().toLowerCase();
    if (!mail.includes("@") || busy) return;
    setBusy(true);
    setErr("");
    try {
      // 中转优先 + 直连兜底（自动适应网络，见顶部注释）
      try {
        await sendCode(mail, RELAY);
      } catch {
        await sendCode(mail, DIRECT);
      }
      setSent(true);
      setStep("code");
      // 发码后输入框聚焦 + 键盘保持（2026-10-25 collector_e54c34d4 起两轮实锤
      // 迭代）：①切页卸载旧输入框触发 blur → 键盘开始收，80ms 后补 focus 抢
      // 回焦点；②但 1s+ 网络往返后的 programmatic focus 已脱离手势链——
      // Android WebView 焦点能设上、IME 拉不起（用户实锤「发码后输入框没有
      // 聚焦」）——调原生桥显式 showSoftInput 把键盘带回来
      setTimeout(() => {
        codeRef.current?.focus();
        showMainIme();
      }, 80);
    } catch {
      setErr(t("auth.sendFail"));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || busy) return;
    setBusy(true);
    setErr("");
    try {
      let r: Awaited<ReturnType<typeof login>>;
      try {
        r = await login(email, code, RELAY);
      } catch {
        r = await login(email, code, DIRECT);
      }
      if (!r.ticket) {
        // 多租户（2026-10-28）：本次自动接受了**其他团队**的邀请 = 用户有能
        // 进的团队。当前团队进不去时门都迈不过，也就没有入口去设置里换——
        // 直接切到那个团队（执行序在 app-scope，会 reload；提示语先落盘由
        // App 挂载时弹出）。切换失败（隐私模式写不进）才回落到下面的错误分流。
        if (r.joinedOtherApps.length > 0) {
          writeSwitchNotice(r.joinedOtherApps);
          if (await setCurrentApp(r.joinedOtherApps[0]!)) return;
        }
        // 登录成功但换不到数据票：非本 app 成员（app-ticket 403）→ 说明出路；
        // 其他已知 code（票失效等）按字典文案显示；无 code 且无状态 = 网络异常
        const code = errorCodeOf(r.ticketError);
        if (code) {
          if (code === "NOT_A_MEMBER") setErr(t("auth.notMember"));
          else setErr(errText(r.ticketError));
        } else if (errorStatusOf(r.ticketError) == null) {
          setErr(t("auth.netError"));
        } else {
          setErr(t("auth.notMember")); // 旧服务端（无 code）：沿用「不是成员」
        }
        return;
      }
      stageTicket(r.ticket);
      // 顺带自动加入了别的团队：不擅自换团队（数据域换空间代价大），提示
      // 用户到设置→团队切换
      if (r.joinedOtherApps.length > 0)
        toast.success(t("auth.joinedTeams", { names: r.joinedOtherApps.join("、") }));
      onPass(r.auth);
    } catch (e2) {
      // 2026-10-25 错误码优先（服务端统一 { code, message }）：401/403 的
      // includes 文本判断降为旧服务端兼容回退
      const code = errorCodeOf(e2);
      const status = errorStatusOf(e2);
      const msg = e2 instanceof Error ? e2.message : String(e2);
      if (code === "AUTH_ACCOUNT_DISABLED") setErr(t("auth.disabled"));
      else if (code === "AUTH_CODE_INVALID" || code === "AUTH_CODE_REQUIRED" || code === "AUTH_REQUIRED")
        setErr(t("auth.codeWrong"));
      else if (!code && (status === 401 || msg.includes("401"))) setErr(t("auth.codeWrong"));
      else if (!code && (status === 403 || msg.includes("403"))) setErr(t("auth.disabled"));
      else setErr(t("auth.netError"));
    } finally {
      setBusy(false);
    }
  };

  // 键盘防踢兜底（2026-10-25 用户两连实锤「点一下弹起后快速收回」「输入
  // 数字又收回」）：Android WebView 键盘 resize 会重排 fixed 层把输入框
  // blur——①布局走文档流（不再 fixed inset-0）；②blur 短窗内 activeElement
  // 落到 body（=被程序性踢掉而非用户主动收起/点到别处）自动回焦，键盘不落。
  const guardFocus = (el: HTMLInputElement | null) => {
    if (!el) return;
    el.dataset.guardAt = String(Date.now());
    setTimeout(() => {
      // 最近 800ms 内用户与输入框交互过、焦点却被踢到 body → 回焦；
      // 用户按键盘收起键/点别处时 activeElement 仍是 input 或另有目标，不误弹
      if (
        document.activeElement === document.body &&
        Date.now() - Number(el.dataset.guardAt ?? 0) < 800
      ) {
        el.focus();
        // 回焦是程序性 focus（手势链外）——Android WebView 只认手势链内的
        // focus 自动拉 IME，只 focus 不 show 的结果就是「焦点救回来了、
        // 键盘不回来」= 用户看到的「软键盘上来后又下去」（2026-10-27
        // collector_e8700d52 回归：与发码后路径 focus+showMainIme() 连用
        // 对齐）
        showMainIme();
      }
    }, 150);
  };
  return (
    <div className={cn("flex w-full flex-col gap-6", className)}>
      <div className="flex flex-col items-center gap-3">
        {header}
        <p className="text-sm text-muted-foreground">
          {step === "email" ? t("auth.title") : t("auth.codeSent", { email: email.trim() })}
        </p>
      </div>
      {step === "email" ? (
        <form onSubmit={requestCode} className="flex flex-col gap-3">
          <div className="relative">
            <input
              ref={(el) => {
                mailRef.current = el;
              }}
              type="email"
              inputMode="email"
              {...NO_IME_SUGGEST}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onFocus={() => (mailRef.current && (mailRef.current.dataset.guardAt = String(Date.now())))}
              onBlur={() => guardFocus(mailRef.current)}
              onInput={(e) => ((e.currentTarget.dataset.guardAt = String(Date.now())))}
              placeholder={t("auth.emailPlaceholder")}
              autoFocus
              disabled={busy}
              className={`${INPUT_CLS} pr-10`}
            />
            <span className="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground">
              <Mail className="size-4" />
            </span>
          </div>
          {err && <p className="px-1 text-sm text-destructive">{err}</p>}
          <Button type="submit" disabled={!email.trim().includes("@") || busy}>
            {busy ? t("auth.sending") : t("auth.sendCode")}
          </Button>
        </form>
      ) : (
        <form onSubmit={verify} className="flex flex-col gap-3">
          <div className="relative">
            <input
              ref={codeRef}
              type={show ? "text" : "password"}
              inputMode="numeric"
              {...NO_IME_SUGGEST}
              // 覆盖 NO_IME_SUGGEST 的 off：一次性验证码语义——type=password
              // + 无语义 autocomplete 会让 WebView autofill 当登录密码框弹
              // 自动填充/保存密码条（用户口中的 webfill，2026-10-27
              // collector_e8700d52）；one-time-code 不触发密码填充建议
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onFocus={(e) => (e.currentTarget.dataset.guardAt = String(Date.now()))}
              onBlur={(e) => guardFocus(e.currentTarget)}
              onInput={(e) => ((e.currentTarget.dataset.guardAt = String(Date.now())))}
              placeholder={t("auth.codePlaceholder")}
              autoFocus
              disabled={busy}
              className={`${INPUT_CLS} pr-10`}
            />
            <button
              type="button"
              aria-label={show ? t("auth.hideCode") : t("auth.showCode")}
              onClick={() => setShow((s) => !s)}
              className="absolute top-1/2 right-1.5 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
            >
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          {err && <p className="px-1 text-sm text-destructive">{err}</p>}
          <Button type="submit" disabled={!code.trim() || busy}>
            {busy ? t("auth.verifying") : t("auth.enter")}
          </Button>
          <div className="flex items-center justify-between px-1 text-xs text-muted-foreground">
            <button
              type="button"
              onClick={() => {
                setStep("email");
                setCode("");
                setErr("");
                setSent(false);
              }}
            >
              {t("auth.changeEmail")}
            </button>
            {sent && (
              <button type="button" onClick={requestCode} disabled={busy}>
                {t("auth.resend")}
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
