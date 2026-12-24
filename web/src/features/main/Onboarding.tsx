// ─── 新人指引（2026-10-23 collector_b042e7b5）：首次进入主界面弹一次 ───
// 结构：上预览（纯 CSS 动画示意，css/onboarding.css）+ 下说明 + 步进点，
// 4 步走完「开始使用」写云端完成标记。
//
// 「跟随账号」（本项目无传统账号体系——密码门后的 settings entity 即账号级
// 存储）：完成标记存 settings 行 onboarded = {done, at}，useSetting 乐观写入
// （断网也立即生效、入队后同步），多端任一端看过一遍全部不再弹。
//
// 触发判定必须「settings 已从服务端返回」（data 非 null）：未加载/离线时
// 无法区分「新账号」与「没拉到」——连上服务端才判定，新设备离线冷启动与
// 老用户新设备都不误弹（「看过一遍永不再显示」不被本地空数据打破）。
//
// 「不可跳过」：无关闭按钮（showCloseButton:false）+ onOpenChange 忽略一切
// 关闭请求（Esc / 点蒙层 / Android 返回键派 Esc 都走这条路）——只能走完
// 4 步（步数 ≤4，防死锁感）。shownRef 会话门闩：弹过一次本会话不再弹，
// 写标记失败也不反复骚扰。
//
// 弹窗单显：与 UpdateDialog 互斥——老用户在 onboarding 上线后的发版首启，
// 更新弹窗与指引会同时满足（updOpen 先开则等它关；指引开着则压住
// UpdateDialog 渲染——Main 接线处传 updOpen 进来、用 onboardingOpen 门控）。
//
// 预览形态定案：纯 CSS/DOM 动画，不用视频/Lottie/APNG——零静态资源零新
// 依赖（APK ~17MB 体积敏感）、黑白极简矢量元素随主题深浅自适应、循环播放
// 无解码开销（Android WebView 视频解码耗电），交互示意本质是 UI 元素的
// 位移/高亮，CSS 表达力足够（详见条目 ai_note）。

import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, FolderClosed, Mic } from "lucide-react";
import { db } from "@/lib/realtime";
import { isAdmin, myUid } from "@/lib/platform-auth";
import { useSetting, useSettingRows } from "@/lib/settings";
import { Button } from "@unified-service/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@unified-service/ui/components/dialog";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";

type Onboarded = { done?: boolean; at?: number };

// ── 成员的完成标记（2026-10-28 成员独立偏好空间：onboarded 走云端命名
//    空间行 u:<uid>:onboarded 为主路——服务端 selfWriteRowIdPrefix 放行；
//    本机按 uid 记账只作写失败时的防重弹兜底（指引不可跳过，多弹一代价高）。 ──
const memberKey = () => `collector:onboarded:${myUid() ?? "?"}`;
function readMemberOnboarded(): Onboarded | undefined {
  try {
    const raw = localStorage.getItem(memberKey());
    return raw ? (JSON.parse(raw) as Onboarded) : undefined;
  } catch {
    return undefined;
  }
}
function writeMemberOnboarded(v: Onboarded): void {
  try {
    localStorage.setItem(memberKey(), JSON.stringify(v));
  } catch {
    /* 尽力而为（quota 等）：云端标记兜底，无害 */
  }
}

/** 挂 Main：settings live query 返回且无完成标记 → 弹一次（时机见头注释）。 */
export function useOnboarding(updOpen: boolean) {
  // 与 useSetting 同一白名单订阅（2026-12-05 collector_69cca5ac 起 settings
  // 不再全表订——此处只需要「权威帧已返回」的信号与 onboarded 行，都在
  // 白名单订阅里；空集返回 [] 非 null，语义与旧全表订阅等价）
  const { rows: data, fromCache } = useSettingRows();
  // 老用户信号（2026-11-20 collector_45e48f4d「我都老用户了，有那么多数据，
  // 你还弹新人指引弹窗？」）：账户里已有条目 = 不是新人——存量老用户
  // （指引 2026-10-23 上线前就在用）被弹时直接关页面逃掉「不可跳过」，
  // 完成标记从未写上，每个新浏览器/设备都再弹一遍。limit 1 只要权威帧的
  // 非空信号（SDK 按形状合并订阅，与主数据面大订阅互不干扰）
  const { data: itemsData, fromCache: itemsFromCache } = db.useQuery({
    items: { $: { where: {}, limit: 1 } },
  });
  const [onboarded, setOnboarded] = useSetting<Onboarded | undefined>(
    "onboarded",
    undefined
  );
  // 成员读云端命名空间行优先、本地兜底并集（任一看过就不再弹）；
  // 分支与 useSetting 写放行同口径（成员命名空间行可写）
  const member = !isAdmin();
  const effective = member ? (onboarded ?? readMemberOnboarded()) : onboarded;
  const [open, setOpen] = useState(false);
  const shownRef = useRef(false);
  useEffect(() => {
    if (open || shownRef.current || updOpen) return; // 更新弹窗先开着：等（单显）
    if (!data || fromCache) return; // 未加载/离线/本地帧（SWR 缓存或镜像种子）：权威帧到达再判定——陈旧缓存里没有完成标记≠新用户
    if (effective?.done) return;
    // 老用户静默跳过（见上方 itemsData 注释）：items 权威帧到达且非空 =
    // 有数据的账户，不弹并顺手补写完成标记（每端只判一次；写失败无害——
    // 下端判定再补）。items 帧未达/离线先等（宁可不弹不误弹；真新人
    // 权威帧恒空数组，等到即弹）
    if (!itemsData || itemsFromCache) return;
    if ((itemsData.items ?? []).length > 0) {
      shownRef.current = true;
      const mark = { done: true, at: Date.now() };
      setOnboarded(mark);
      if (member) writeMemberOnboarded(mark);
      return;
    }
    shownRef.current = true;
    const t = setTimeout(() => setOpen(true), 600); // 等首屏稳定再进
    return () => clearTimeout(t);
  }, [data, fromCache, itemsData, itemsFromCache, effective, updOpen, open, member, setOnboarded]);
  const onboarding = open ? (
    <OnboardingDialog
      onDone={() => {
        setOpen(false);
        const mark = { done: true, at: Date.now() };
        setOnboarded(mark);
        if (member) writeMemberOnboarded(mark);
      }}
    />
  ) : null;
  return { onboardingOpen: open, onboarding };
}

// ── 预览动画（时间线编排见 css/onboarding.css；位移动画的元素一律双层：
//    外层 tailwind 定位，内层跑 keyframes——transform 会互相覆盖） ──

function LogoPreview() {
  const { t } = useT();
  return (
    <div className="ob-loop ob-win absolute inset-0">
      {/* logo（示意圆环标记）+ 点按指示 */}
      <div className="absolute left-1/2 top-[14%] -translate-x-1/2">
        <div className="relative">
          <div className="size-10 rounded-full border-2 border-foreground/80" />
          <span className="ob-loop ob-tap-click absolute -right-1.5 -top-1.5 size-3.5 rounded-full bg-primary/60" />
        </div>
      </div>
      {/* 分类菜单（logo 单击展开） */}
      <div className="absolute left-1/2 top-[40%] w-44 -translate-x-1/2">
        <div className="ob-loop ob-pop overflow-hidden rounded-xl border border-border bg-popover shadow-lg">
          {[t("ob.demo.menuHome"), t("ob.demo.cat"), t("cat.system.link"), t("cat.archive")].map((label, i) => (
            <div
              key={label}
              className={cn(
                "ob-loop ob-in flex items-center gap-2 border-b border-border/50 px-3 py-2 text-xs last:border-0",
                i === 0 ? "font-medium text-foreground" : "text-muted-foreground"
              )}
              style={{ animationDelay: `${0.7 + i * 0.14}s` }}
            >
              {i === 0 && <Check className="size-3.5" />}
              {label}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function CardPreview() {
  const { t } = useT();
  return (
    <div className="ob-loop ob-win absolute inset-0">
      {/* 迷你卡片（长按中：ring 高亮 + 按压点）→ 归类后微缩离场 */}
      <div className="absolute left-1/2 top-[12%] w-40 -translate-x-1/2">
        <div className="ob-loop ob-card-out relative rounded-xl border border-border bg-card p-3 shadow-sm">
          <div className="ob-loop ob-hold-win absolute inset-0 rounded-xl ring-2 ring-primary/70" />
          <span className="ob-loop ob-hold-win absolute right-2 top-2 size-3.5 rounded-full bg-primary/60" />
          <div className="h-1.5 w-3/4 rounded bg-foreground/70" />
          <div className="mt-1.5 h-1.5 w-1/2 rounded bg-foreground/25" />
        </div>
      </div>
      {/* 归类浮窗（底部 chips，点「生意」点亮收纳） */}
      <div className="absolute inset-x-5 bottom-0">
        <div className="ob-loop ob-rise rounded-t-2xl border-x border-t border-border bg-popover px-3 py-3 shadow-lg">
          <div className="flex flex-wrap gap-1.5">
            {[t("cat.system.remind"), t("ob.demo.cat"), t("cat.system.link"), t("cat.system.question")].map((c, i) => (
              <span
                key={c}
                className={cn(
                  "rounded-md border border-border bg-secondary px-2 py-1 text-[11px] text-foreground",
                  i === 1 && "ob-loop ob-chip-on"
                )}
              >
                {c}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function VoicePreview() {
  const { t } = useT();
  return (
    <div className="ob-loop ob-win absolute inset-0">
      {/* 转写文字逐字上屏（按住期间） */}
      <div className="absolute left-5 top-4 text-sm">
        {t("ob.demo.voice").split("").map((ch, i) => (
          <span key={i} className="ob-loop ob-char" style={{ animationDelay: `${0.9 + i * 0.18}s` }}>
            {ch}
          </span>
        ))}
      </div>
      {/* 声波（按住中：五根错相跳动的竖条） */}
      <div className="ob-loop ob-hold-win absolute bottom-[84px] right-7 flex h-5 items-center gap-1">
        {[0, 1, 2, 3, 4].map((i) => (
          <span
            key={i}
            className="ob-wave-bar h-full w-1 rounded-full bg-emerald-500"
            style={{ animationDelay: `${i * 0.15}s` }}
          />
        ))}
      </div>
      {/* FAB（长按：ring 高亮 + 按压点） */}
      <div className="absolute bottom-4 right-5">
        <div className="relative">
          <div className="flex size-11 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Mic className="size-4" />
          </div>
          <div className="ob-loop ob-hold-win absolute inset-0 rounded-full ring-2 ring-emerald-500" />
          <span className="ob-loop ob-hold-win absolute -right-1 -top-1 size-3.5 rounded-full bg-primary/60" />
        </div>
      </div>
    </div>
  );
}

function SlashPreview() {
  const { t } = useT();
  const typed = `/${t("ob.demo.cat")}`;
  const tail = ` ${t("ob.demo.slashTail")}`;
  return (
    <div className="ob-loop ob-win absolute inset-0 flex flex-col justify-center px-6">
      {/* 速记输入框：/生意 打出后亮成分类紫 */}
      <div className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm leading-6">
        <span className="ob-loop ob-tok-on rounded-[3px] px-0.5">
          {typed.split("").map((ch, i) => (
            <span key={i} className="ob-loop ob-char" style={{ animationDelay: `${0.5 + i * 0.22}s` }}>
              {ch}
            </span>
          ))}
        </span>
        <span className="ob-caret ml-0.5 inline-block h-4 w-[2px] translate-y-[3px] bg-foreground" />
        {tail.split("").map((ch, i) => (
          <span key={i} className="ob-loop ob-char" style={{ animationDelay: `${1.4 + i * 0.16}s` }}>
            {ch}
          </span>
        ))}
      </div>
      {/* 提示行（与 CatHintBar 同构：紫色 = 归入已有分类） */}
      <div
        className="ob-loop ob-in mt-2 flex items-center gap-1.5 px-1 text-[11px] leading-4 text-muted-foreground"
        style={{ animationDelay: "1.6s" }}
      >
        <FolderClosed className="size-3 shrink-0 text-violet-600 dark:text-violet-400" />
        {t("ob.demo.slashHint")}
      </div>
    </div>
  );
}

// 文案走 i18n key（渲染处在 OnboardingDialog 里 t()——模块级常量拿不到 hook）
const STEPS = [
  {
    title: "ob.step1.title",
    desc: "ob.step1.desc",
    preview: <LogoPreview />,
  },
  {
    title: "ob.step2.title",
    desc: "ob.step2.desc",
    preview: <CardPreview />,
  },
  {
    title: "ob.step3.title",
    desc: "ob.step3.desc",
    preview: <VoicePreview />,
  },
  {
    title: "ob.step4.title",
    desc: "ob.step4.desc",
    preview: <SlashPreview />,
  },
];

function OnboardingDialog({ onDone }: { onDone: () => void }) {
  const { t } = useT();
  const [step, setStep] = useState(0);
  const last = step === STEPS.length - 1;
  return (
    // open 受控恒真 + onOpenChange 吞掉一切关闭请求（Esc/蒙层/Android 返回
    // 键）——「不可跳过」的唯一出口是走完 4 步的 onDone
    <Dialog open onOpenChange={() => {}}>
      <DialogContent showCloseButton={false} className="gap-0 overflow-hidden p-0 sm:max-w-sm">
        <DialogTitle className="sr-only">{t("ob.title")}</DialogTitle>
        {/* 预览区（切步换组件 = 动画时间线从头重放） */}
        <div className="relative h-44 border-b border-border/60 bg-muted/30">
          {STEPS[step].preview}
        </div>
        <div className="p-5 pb-4">
          <h3 className="text-base font-medium text-foreground">{t(STEPS[step].title)}</h3>
          <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{t(STEPS[step].desc)}</p>
        </div>
        <div className="flex items-center justify-between px-5 pb-5">
          <div className="flex gap-1.5">
            {STEPS.map((_, i) => (
              <span
                key={i}
                className={cn(
                  "size-1.5 rounded-full transition-colors",
                  i === step ? "bg-foreground" : "bg-foreground/25"
                )}
              />
            ))}
          </div>
          <Button
            size="sm"
            className="gap-1"
            onClick={() => (last ? onDone() : setStep(step + 1))}
          >
            {last ? t("ob.start") : t("ob.next")}
            {!last && <ChevronRight className="size-3.5" />}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
