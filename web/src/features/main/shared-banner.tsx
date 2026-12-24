// ─── @发送 收件侧（2026-10-28 用户四连修④：收件横幅 + 系统通知）───
// 成员收到 @发送 条目（shareToUid=我 / __team__，ownerUid 非我）的两个提示面：
// ①收集箱顶部横幅（AskBanner 同模式：居中自适应、未读计数、点击进「发给
//   我的」视图）；已读水位上云（settings 行 shareSeenAt——成员端经 useSetting
//   自动落自己的命名空间行 u:<uid>:shareSeenAt，2026-10-28 起成员可写自己
//   的命名空间行，跨端「一端看过其他端不再悬浮」）；
// ②系统通知（lib/notify 平台分支：桌面/Android tauri 插件、web 浏览器
//   Notification）——三层幂等去重（跳变检测/首帧不
//   回溯/localStorage 记账），开关 = 云端偏好 shareNotify（默认开，设置
//   「提醒」组）。
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useExitKeep } from "@/lib/enter-exit";
import { cardTitle } from "@/lib/cards";
import { sendNotify } from "@/lib/notify";
import { isAndroidApp } from "@/lib/platform";
import { hiddenArrived, arrivedSilent } from "@/lib/hidden-arrive";
import { markNotifyDelivered, serviceDelivered } from "@/lib/notice-watch";
import { useSetting } from "@/lib/settings";
import { claimSounds } from "@/lib/sound-claim";
import { useT } from "@/i18n";
import { ensureSharedTranslation, sharedTranslationOf } from "@/features/items/share-translate";
import { langMatchesContent } from "@/features/items/share-lang";
import { currentLang } from "@/features/items/share";
import { contentOf } from "@/features/items/trivial-edit";
import {
  isSharedInItem,
  isSharedReadByMe,
  sharedSenderOf,
  useSharedVisibleItems,
} from "@/features/items/shared-in";
import { MemberAvatar } from "@/components/member-avatar";
import { useOptimisticSharedRead } from "@/features/items/share-read";
import { myUid } from "@/lib/platform-auth";
import { currentScopeTag } from "@/lib/account-scope";
import type { Item } from "@/lib/realtime";

/** 旧版本机水位（localStorage 时代的 collector:shared-seen）——云端尚无
 *  shareSeenAt 行时的过渡 fallback：老设备已看过的状态不回潮弹横幅
 *  （askSeenAt 的 LEGACY_SEEN 同款迁移）。 */
export const LEGACY_SHARED_SEEN = (() => {
  try {
    return Number(localStorage.getItem("collector:shared-seen")) || 0;
  } catch {
    return 0;
  }
})();

/** 单条收件判定（2026-10-28 collector_530cb8ce）——实现已下沉 items/
 *  shared-in.ts（2026-10-30 collector_deb184d9 一般卡片化后 item-card 也
 *  要消费）；此处 re-export 保持消费方 import 不动。 */
export { isSharedInItem } from "@/features/items/shared-in";

/** 收件集单点（Main 的 sharedItems / 横幅 / 通知三处同口径）。 */
export function sharedInItems(items: Item[]): Item[] {
  return items.filter(isSharedInItem);
}

// 发送侧单点（2026-10-28 collector_b1534ce7 首版在此、collector_1b50cca5
// 并归）：isSentItem/mySentItems 已挪 items/sent.ts——@agent 派活不算「已
// 发送」（任务流留在工作面等 Agent 干完 resolve，看板/收件跟踪不受影响），
// 与本文件的收件判定分属两个文件的单点。

/** 横幅水位的端级存储（2026-11-07 collector_972593f6 翻案修正：水位初上时
 *  走了云端 settings——一端点了横幅别端也不弹，用户实锤「移动端收了通知，
 *  Mac 端迟迟看不到横幅！不多端响铃可以，但通知横幅都要有」）。横幅提醒
 *  是**端各自的**：每端点了自己的横幅才消自己的（localStorage 设备级，与
 *  系统通知响铃的云端 claim 去重分属两层）；逐条已读（回执/基线）照旧跨端。 */
const BANNER_SEEN_LS = "collector:sharedBannerSeenAt";

function readBannerSeen(): number {
  try {
    return Number(localStorage.getItem(BANNER_SEEN_LS)) || 0;
  } catch {
    return 0;
  }
}

/** 收件横幅的发送者快照（2026-11-08 collector_4d42f868「横幅也是，带上对方
 *  头像」）：未读按 createdAt 倒序，最近的发送者优先；头像堆叠取最近 ≤3 个
 *  不同发送者，文案里的人数是**全部**不同发送者。成员表快照未拉到 → 名字
 *  兜「团队成员」（MemberAvatar 首字母块照旧，不猜身份）。 */
interface SharedBannerSnap {
  n: number;
  k: number;
  name: string;
  avatars: { key: string; name: string; avatarUrl: string | null }[];
}

function sharedBannerSnapOf(items: Item[], fallbackName: string): SharedBannerSnap {
  const recent = [...items].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  const seen = new Set<string>();
  const senders: SharedBannerSnap["avatars"] = [];
  for (const it of recent) {
    const key = it.ownerUid ?? "";
    if (seen.has(key)) continue;
    seen.add(key);
    const s = sharedSenderOf(key);
    senders.push({ key, name: s.name.trim() || fallbackName, avatarUrl: s.avatarUrl });
  }
  return {
    n: items.length,
    k: senders.length,
    name: senders[0]?.name ?? fallbackName,
    avatars: senders.slice(0, 3),
  };
}

/** 收件横幅（挂 useAskFlow 的 banner 片段——只首页收集箱，归档/「发给我的」
 *  /分类/搜索视图不显示，AskBanner 同口径）。横幅 = **到达提醒**（2026-11-07
 *  collector_a99a9cfd 用户定案「点击后再回来横幅就该消失，别管我读没读」）：
 *  点击即烧**本端**横幅水位，水位之前的消息不再撑横幅；此后新到达（晚于
 *  水位）且逐条未读的才再弹。逐条未读标识（卡片红点/组头计数/菜单徽标）
 *  不受影响——「哪些还没细读」的清单语义与「有新东西来了」的提醒语义分家
 *  （2026-11-05 collector_da60c1a4 逐条模型的判定单点 isSharedReadByMe 保持
 *  不动，此处只是把横幅从逐条口径上再叠一层到达水位）。 */
export function SharedBanner({ items, onOpen }: { items: Item[]; onOpen: () => void }) {
  const { t } = useT();
  const [seen] = useSetting<number>("shareSeenAt", LEGACY_SHARED_SEEN);
  const [bannerSeen, setBannerSeen] = useState(readBannerSeen);
  // 本端乐观已读（2026-11-08 collector_10043d09）：点开即时退出横幅计数
  const optRead = useOptimisticSharedRead();
  // 可见口径（2026-10-29 collector_1a33666e）：滤掉我删过的收件条目——
  // 删除未读消息后横幅计数即时减、不再回流
  const visible = useSharedVisibleItems(items);
  const unread = useMemo(
    () =>
      visible.filter(
        (it) => (it.createdAt ?? 0) > bannerSeen && !isSharedReadByMe(it, myUid(), seen, optRead)
      ),
    [visible, seen, bannerSeen, optRead]
  );
  // 发送者快照（2026-11-08 collector_4d42f868）：每次渲染现算——成员表快照
  // 后台刷新后名字/头像立即换真（未读集合引用不变也不至于冻住旧名）
  const snap =
    unread.length > 0 ? sharedBannerSnapOf(unread, t("main.sharedSenderFallback")) : null;
  // 进出场动画（2026-10-29 collector_70f721df「以后都要动画化」）：点击烧
  // 水位后 unread 即空，退场期间用冻结快照播完收拢再摘 DOM（头像/文案保持
  // 最后一次快照，不清空跳动）
  const { visible: kept, leaving } = useExitKeep(unread.length > 0);
  const lastSnap = useRef<SharedBannerSnap | null>(null);
  if (snap) lastSnap.current = snap;
  const shown = snap ?? lastSnap.current;
  if (!kept || !shown) return null;
  return (
    <button
      type="button"
      onClick={() => {
        // 点击即烧**本端**横幅水位（collector_a99a9cfd；2026-11-07
        // collector_972593f6 改端级：云端共享会让一端点过、别端横幅也没了
        // ——「响铃可去重，横幅各端都要有」）：此后本端新到达再弹
        const now = Date.now();
        try {
          localStorage.setItem(BANNER_SEEN_LS, String(now));
        } catch {
          /* 隐私模式：会话内 state 照常 */
        }
        setBannerSeen(now);
        // 单条未读直达预览（2026-11-07 collector_58421762「只收到一个消息，
        // 点击横幅直接打开弹窗预览，方便点」）：复用系统通知的直达通道
        //（SHARED_FOCUS_EVENT：Main 打开目标只读预览，不切视图——2026-11-20
        // collector_701ab632「不要切换页面，我都看到了」，关弹窗留在原位）
        if (unread.length === 1) {
          window.dispatchEvent(
            new CustomEvent(SHARED_FOCUS_EVENT, { detail: { id: unread[0]!.id } })
          );
          return;
        }
        onOpen();
      }}
      className={cn(
        "mx-auto mb-6 flex w-fit max-w-full items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2 text-left text-sm transition-colors hover:bg-emerald-500/10",
        leaving ? "banner-leave" : "banner-enter"
      )}
    >
      {/* 发送者头像堆叠（2026-11-08 collector_4d42f868）：最近 ≤3 个不同
          发送者，重叠展示；外圈 ring 用背景色与相邻头像隔开 */}
      <span className="flex shrink-0 items-center -space-x-1.5">
        {shown.avatars.map((s) => (
          <span key={s.key} className="rounded-full bg-background ring-2 ring-background">
            <MemberAvatar name={s.name} avatarUrl={s.avatarUrl} className="size-5" />
          </span>
        ))}
      </span>
      <span className="min-w-0 flex-1">
        <span className="font-medium">
          {shown.k > 1
            ? t("main.sharedBanner.fromMulti", { name: shown.name, k: shown.k, n: shown.n })
            : t("main.sharedBanner.from1", { name: shown.name, n: shown.n })}
        </span>
        <span className="ml-1.5 text-muted-foreground">{t("main.sharedBanner.tap")}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

// ─── 收件系统通知（三层幂等：跳变检测/首帧不回溯/localStorage 记账）───
const NOTIFY_KEY = "collector:sharedNotified";
const NOTIFY_CAP = 500;
/** 译文闸门兜底（collector_c2633935）：外文消息暂扣通知等译文的放行上限——
 *  翻译失败/串行队列阻塞时到点降级按原文发（AI 单条常态 5-20s，120s 只在
 *  异常态触及；「宁可晚点收到」不是「翻译挂了通知也挂了」）。 */
const TR_GATE_FALLBACK_MS = 120_000;

/** 收件通知点击直达事件名（2026-11-02 collector_d01f6aef 用户实锤「收到
 *  发我的消息通知，点击却不会自动跳转定位到对应的条目」）：notify.ts 的
 *  web onclick 与 MainActivity 的 evaluateJavascript 都派这个（名字保持字面
 *  量一致，AI_NOTE_FOCUS_EVENT / NOTICE_FOCUS_EVENT 同先例）；Main 挂监听
 *  消费——切「发给我的」视图 + 打开目标条目的只读预览。 */
export const SHARED_FOCUS_EVENT = "collector-shared-focus";

/** 去重记账按**数据域**分键（2026-10-30 collector_3c040276「切换账户后系统
 *  通知串账户」同款修法）：键里全是条目 id，别账户的到达记录不该压制/冒充
 *  本账户的收件判定。 */
function notifyKeyOf(scope: string | null): string {
  return `${NOTIFY_KEY}:${scope ?? "anon"}`;
}

import { readNotified, markNotified } from "@/lib/notified";

// ─── 收件侧自动翻译 watcher（2026-10-28 collector_530cb8ce「自动 AI 翻译，
//     适配对方的语言」）───
// 收到的条目在后台翻成**我的语言**（发送侧 metadata 预译文优先，本地缓存
// 兜底——见 share-translate.ts）；逐条 ensure 幂等（缓存/skip/in-flight 全
// 拦），live 推送重跑零成本。挂 Main（主窗统一，quick/todo-float 不挂）。
export function useSharedTranslate(items: Item[]) {
  // 已隐藏的收件条目不再后台翻译（隐藏口径同横幅/视图，2026-10-30 collector_jvgkrkik）
  const shared = useSharedVisibleItems(items);
  useEffect(() => {
    const rerun = () => {
      for (const it of shared) void ensureSharedTranslation(it);
    };
    rerun();
    // 5 分钟兜底一轮（2026-11-02 collector_20e95cf2「回复不能漏翻译」）：失败类
    // skip 的 TTL 过期后需要新的触发面才会重试——纯缓存命中短路成本为零，不
    // 到点不发网络；live 推送驱动的首轮照旧即时。
    const timer = setInterval(rerun, 5 * 60_000);
    return () => clearInterval(timer);
  }, [shared]);
}

/** 新收件系统通知 watcher（挂 Main，主窗统一调度防多窗重复；quick/todo-float
 *  不挂）。items = 订阅活跃全集（横幅同源）；enabled = 云端开关 shareNotify。
 *  幂等：①会话内 ref 跳变检测（live 重推/计数涨落不动）；②首帧只记账不回溯
 *  （冷启动不轰炸）；③localStorage `id:createdAt` 键跨会话/多 tab 去重
 *  （收件人无写权，createdAt 不可变——同条不会二发）。
 *  译文就绪闸门（2026-11-09 collector_c2633935「没翻译好就不要通知我，我
 *  宁可晚点收到，也不要收到后点击却什么都没有」）：外文消息（内容语言 ≠
 *  我的语言）且译文未就绪的**暂扣不发**——useSharedTranslate 后台正在翻，
 *  翻完的 collector:share-tr 事件放行；译文/原文同语言或已有真译文的照旧
 *  立即发。兜底 TR_GATE_FALLBACK_MS：翻译卡死（队列阻塞/失败）到点降级按
 *  原文发——「宁可晚点」不等于「翻译挂了通知也挂了」。 */
export function useSharedNotify(items: Item[], enabled: boolean) {
  const { t } = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const prevRef = useRef<string[] | null>(null);
  // 上一帧的账号数据域 tag（切号/切团队检测，同 notice-notify）
  const scopeRef = useRef<string | null>(null);
  // 可见口径（隐藏同滤——隐起来的收件条目不再触发系统通知）
  const shared = useSharedVisibleItems(items);

  // ── 单批派发（原 effect 尾段抽出——立即批/译文放行批/兜底降级批共用）──
  const dispatchRef = useRef<(batch: Item[]) => void>(() => {});
  // 隐藏期到达静默（2026-11-08 collector_5cfe5fab 用户实锤「从横幅通知点开
  // 进首页弹窗查看消息，又收到一个一模一样的通知」）：锁屏/后台期间到达
  // 的由 :notice 常驻服务发过原生通知——WebView 冻结时本 hook 没跑（记账
  // 没记、prevRef 是冻结前的旧池），回前台后 live init 帧把它 diff 成「新
  // 到达」再响一遍 = 重复打扰。到达时刻落在本端不可见期的只记账不发声。
  // 判定单点 lib/hidden-arrive.ts 的 arrivedSilent（notice-notify 的
  // collector_a52230c1 同款修法；2026-12-22 collector_482c726b 起可见态以服务
  // 投递账仲裁——回前台头 90 秒的静默空洞，详见该函数注释）。
  dispatchRef.current = (batch: Item[]) => {
    const winHidden = (it: Item) => isAndroidApp && hiddenArrived(it.createdAt ?? 0);
    // 时钟窗无候选 / 当前隐藏（让位服务）/ 非 Android：不必读账，旧语义直落
    if (!isAndroidApp || batch.some(winHidden) === false ||
      document.visibilityState !== "visible") {
      announce(batch, null);
      return;
    }
    void serviceDelivered(batch.filter(winHidden).map((it) => it.id)).then(
      (svc) => announce(batch, svc),
      // 读账失败：按旧语义（时钟窗内静默）
      () => announce(batch, null),
    );
  };

  /** 发一批收件通知。svc = 服务投递账（null = 未仲裁：时钟窗内静默，旧语义）；
   *  响铃按条目 id 领取，容忍不同设备的分批差异。 */
  const announce = async (batch: Item[], svc: Set<string> | null) => {
    const covered = isAndroidApp && document.visibilityState !== "visible";
    const loud = batch.filter(
      (it) => !arrivedSilent(it.createdAt ?? 0, { id: it.id, covered, svc })
    );
    if (!loud.length) return;
    // 带发送者（2026-11-08 collector_4d42f868「通知要提示是谁发来的」；同日
    // collector_f4ee5797「两条都来自同一个人，为什么不告诉我是谁」）：单条
    // 「{名} 发来了新消息」，多条同源「{名} 发来了 N 条新内容」；多人混合或
    // 名字查不到 → 回落聚合文案（逐条列不过来，进「发给我的」看）
    const senderNameOf = (it: Item) =>
      sharedSenderOf(it.ownerUid).name.trim() || tRef.current("main.sharedSenderFallback");
    const senderNames = [...new Set(loud.map(senderNameOf))];
    const title =
      loud.length === 1
        ? tRef.current("share.notifyFrom", { name: senderNames[0] })
        : senderNames.length === 1
          ? tRef.current("share.notifyFromN", { name: senderNames[0], n: loud.length })
          : tRef.current("share.notifyTitle");
    const body =
      loud.length === 1
        ? cardTitle({ title: loud[0].title ?? "", body: loud[0].body ?? "" }).slice(0, 60) ||
          tRef.current("share.notifyBodyN", { n: loud.length })
        : tRef.current("share.notifyBodyN", { n: loud.length });
    // 通知点击直达（2026-11-02 collector_d01f6aef）：目标 = 本批第一条（单条
    // 时通知标题就是它；多条直达最新一条，其余在「发给我的」视图里）。
    // - Android：tauri 通知插件**无点击回调**（前台点 heads-up 完全无动作，
    //   待决策通知 collector_dc6ef891 同实锤）——写 IPC flag 由 MainActivity
    //   发可点击通知（PendingIntent extra focusShared → onNewIntent 派
    //   SHARED_FOCUS_EVENT）
    // - web：sendNotify 的 Notification.onclick 直达
    // - 桌面：插件不给回调，维持「点开回应用」（「发给我的」入口在 logo 菜单）
    const target = loud[0];
    // 反应已改成原生 reactions 实体（2026-11-14 collector_386a283d）：反应
    // 不再产生收件条目，本批全是正经消息——旧的「反应批次静音」分支退役
    // （发送者的反应静音通知在 items/reactions.ts 的 useReactionNotify）。
    const scope = currentScopeTag();
    const sound = !covered && (await claimSounds(loud.map(it => "shared:" + it.id))).size > 0;
    if (scope !== currentScopeTag()) return;
    if (isAndroidApp) {
      void (async () => {
        try {
          const { invoke } = await import("@tauri-apps/api/core");
          await invoke("write_cache_flag", {
            name: "shared-notify.flag",
            // ids = 本批全量（collector_9f1af3fb 跨通道投递账）：MainActivity
            // 投递成功后原生记账，防 :notice 服务挂起重评估再发一遍
            // idAts = 本批 id→createdAt（2026-12-04 collector_3424efcc 前台卡
            // 跨端撤下）：:notice 撤卡判定里 shareSeenAt 已读基线比较用
            content: JSON.stringify({
              id: target.id,
              ids: loud.map((it) => it.id),
              idAts: Object.fromEntries(loud.map((it) => [it.id, it.createdAt ?? 0])),
              sound,
              title,
              body,
            }),
          });
          if (sound && navigator.vibrate) navigator.vibrate([100, 60, 100]);
        } catch {
          // IPC 失败回落插件通道（不可点，至少通知还在）
          void sendNotify(title, body, { sound, vibrate: sound });
          void markNotifyDelivered(loud.map((it) => it.id));
        }
      })();
    } else {
      void sendNotify(title, body, {
        sound, vibrate: sound,
        click: { event: SHARED_FOCUS_EVENT, detail: { id: target.id } },
      });
    }
  };

  // 译文闸门暂扣池：id → { item, 兜底定时器, fired }（事件放行/到点降级二取
  // 一，fired 防双触发二次派发）。item 存引用（不回查 shared——旧引用里的
  // title/body 通知文案够用，条目被隐藏/删除时 live 帧会把它从后续到达流
  // 拿走，这里最多多发一条已记账的通知）
  const trGateRef = useRef<Map<string, { item: Item; timer: number; fired: boolean }>>(new Map());
  const releaseTrGateRef = useRef<(id: string) => void>(() => {});
  releaseTrGateRef.current = (id: string) => {
    const g = trGateRef.current.get(id);
    if (!g || g.fired) return;
    g.fired = true;
    window.clearTimeout(g.timer);
    trGateRef.current.delete(id);
    dispatchRef.current([g.item]);
  };
  useEffect(() => {
    const onTr = (e: Event) => {
      const d = (e as CustomEvent<{ id?: string }>).detail;
      if (d?.id) releaseTrGateRef.current(d.id);
    };
    window.addEventListener("collector:share-tr", onTr);
    return () => {
      window.removeEventListener("collector:share-tr", onTr);
      // 卸载清池（窗口关闭/组件卸载——兜底定时器随之失效，未发的由其他端/
      // 下次会话的到达流接手；记账已落，不会重复轰炸）
      for (const [, g] of trGateRef.current) window.clearTimeout(g.timer);
      trGateRef.current.clear();
    };
  }, []);

  useEffect(() => {
    // 开关关闭：清基线早退。重新打开时按「首帧」只记账——关闭期间积压的
    // 收件不补发通知（避免打开开关瞬间一次性轰炸，横幅仍然计数可见）
    if (!enabled) {
      prevRef.current = null;
      // 闸门池同步清空（开关关 = 不该再有 gated 通知被兜底放出来）
      for (const [, g] of trGateRef.current) window.clearTimeout(g.timer);
      trGateRef.current.clear();
      return;
    }
    // 暂扣池 flush（collector_c2633935）：collector:share-tr 是 window 级事件
    // ——本端没在翻时（他端翻完译文写回 metadata、live 推送过来）等不到事件
    // （ensureSharedTranslation 对 metadata 已就绪的静默短路）。每次池数据
    // 变化帧检查暂扣条目：译文已就绪（trNotNeeded）即放行，不等 120s 兜底。
    for (const [id, g] of trGateRef.current) {
      if (g.fired) continue;
      const latest = shared.find((x) => x.id === id);
      if (
        latest &&
        (langMatchesContent(currentLang(), contentOf(latest)) || !!sharedTranslationOf(latest))
      ) {
        g.item = latest; // 用最新引用派发（译文后内容若被编辑，通知摘要跟着新）
        releaseTrGateRef.current(id);
      }
    }
    // 账号数据域切换（切号/切团队）= 收件到达基线整体重置（2026-10-30
    // collector_3c040276「切到 dierbo 竟然弹了主账户的通知」）：prevRef 是
    // 上一个账户的收件池算出来的——沿用会把新账户的存量收件当「新到达」弹
    // 系统通知。scope 一变就按首帧处理（只记账不弹）。
    const scope = currentScopeTag();
    if (scopeRef.current !== scope) {
      scopeRef.current = scope;
      prevRef.current = null;
    }
    const prev = prevRef.current;
    prevRef.current = shared.map((it) => it.id);
    if (prev === null) return; // 首帧：已在的只记账（不回溯）
    const fresh = shared.filter((it) => !prev.includes(it.id));
    if (!fresh.length) return;
    const seen = new Set(readNotified(notifyKeyOf(scope)));
    const todo = fresh.filter((it) => {
      const k = `${it.id}:${it.createdAt ?? 0}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (!todo.length) return;
    markNotified(notifyKeyOf(scope), seen, NOTIFY_CAP);
    // 译文就绪闸门（collector_c2633935）：无需翻译（同语言/已有真译文）的
    // 立即批照旧发；外文未就绪的进暂扣池等 collector:share-tr 事件放行，
    // TR_GATE_FALLBACK_MS 兜底降级（翻译失败/卡死也不能永远不通知）
    const trNotNeeded = (it: Item) =>
      langMatchesContent(currentLang(), contentOf(it)) || !!sharedTranslationOf(it);
    const immediate = todo.filter((it) => trNotNeeded(it));
    const deferred = todo.filter((it) => !trNotNeeded(it));
    if (immediate.length) dispatchRef.current(immediate);
    for (const it of deferred) {
      const timer = window.setTimeout(() => releaseTrGateRef.current(it.id), TR_GATE_FALLBACK_MS);
      trGateRef.current.set(it.id, { item: it, timer, fired: false });
    }
  }, [shared, enabled]);
}

// 已发送消息·更新提示（SharedUpdatedBanner / useSharedUpdateNotify）已拆至
// ./shared-update-banner.tsx（2026-11-10 发版行数守卫）——import 请分开引。
