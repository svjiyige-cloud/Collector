import { currentLocale } from "@unified-service/i18n";
/**
 * 通知条目到达提醒（2026-10-29 用户需求「通知要有震动、铃声——一到就
 * 提醒我；默认开启、可调、尽量上锁屏」）：notice 条目（HTTP /api/notify、
 * 路由告警/恢复、巡检报告）新到达时发系统通知，声音+震动按设置独立可调
 * （sendNotify 的 sound/vibrate 选项，Android 双 channel + macOS 系统声 +
 * web silent 旗标——锁屏尽力，细节见 lib/notify.ts 头注释）。
 * 与 @发送收件的 useSharedNotify 同模式：首帧只记账（冷启动不回溯存量）、
 * 本端 localStorage 按 id:createdAt 去重、开关关闭清基线重开不补发。
 * **已读账户级（2026-10-30 collector_83c4d925）**：新到达判定接云端
 * noticeSeen 已读水位——任意端点了「知道了」，本端不再当新到达提醒
 * （多端「A 端知道了、B 端又弹一遍」的重复打扰根治；锁屏侧由
 * NoticeWatchService 同口径过滤）。
 * 设置自包含（noticeNotify 总开关 + noticeSound/noticeVibrate 子项），
 * Main 只喂条目池。
 */
import { useEffect, useRef } from "react";
import { noticeOf, openNotices, type NoticeItem } from "@/lib/notice";
import { claimSounds } from "@/lib/sound-claim";
import { batchNoticeLevel, playNoticeSound } from "@/lib/notice-sound";
import { sendNotify, showNoticeIsland, dismissNoticeIsland, requestNotifyPermission } from "@/lib/notify";
import { islandArrive, islandAllRead } from "./notice-island";
import { NOTICE_FOCUS_EVENT } from "./notice-focus";
import { reportTitle } from "@/lib/cards";
import { useT } from "@/i18n";
import { useSetting } from "@/lib/settings";
import { useNoticeReadState } from "@/lib/notice-read-state";
import { mergeNoticeThin, useNoticeThinPool } from "@/lib/notice-pool";
import { isAndroidApp } from "@/lib/platform";
import { hiddenArrived, arrivedSilent } from "@/lib/hidden-arrive";
import { markNotifyDelivered, serviceDelivered } from "@/lib/notice-watch";
import { currentScopeTag } from "@/lib/account-scope";
import { scopeItems } from "@/lib/item-scope";
import { logDiag } from "@/lib/diag";

const NOTIFY_KEY = "collector:noticeNotified";
const NOTIFY_CAP = 200;

// ── 隐藏期到达静默（2026-10-31 collector_a52230c1 用户实锤「点击系统通知
//    进入应用后，过一会儿应用内又弹了一模一样的系统通知」的根治）：
// 判定单点已提取 lib/hidden-arrive.ts（2026-11-08 collector_5cfe5fab「发给
//    我的」收件通知同款缝共享修法）——锁屏/后台期间到达的由 :notice 常驻
//    服务发过原生系统通知，WebView 冻结时本 hook 根本没跑（notified 没记
//    账、基线没推进），回前台/冷启动后 live init 帧把它 diff 成「新到达」
//    又 sendNotify 一遍 = 重复打扰；到达时刻落在不可见期的只记账不发声。

/** 去重记账按**数据域**分键（2026-10-30 collector_3c040276「切换账户后系统
 *  通知串账户」）：键里全是条目 id，主账户的通知 id 不该压制/冒充另一个
 *  账户的到达判定。键名带 tag 后切号天然各记各的。 */
function notifyKeyOf(scope: string | null): string {
  return `${NOTIFY_KEY}:${scope ?? "anon"}`;
}

import { readNotified, markNotified } from "@/lib/notified";

export function useNoticeNotify(
  items: (NoticeItem & {
    resolved?: boolean | null;
    archived?: boolean | null;
    ownerUid?: string | null;
    shareToUid?: string | null;
  })[]
) {
  const { t } = useT();
  const tRef = useRef(t);
  tRef.current = t;
  // 默认全开（2026-10-29 用户定案「铃声和震动这些默认开启」）
  const [enabled] = useSetting<boolean>("noticeNotify", true);
  const [sound] = useSetting<boolean>("noticeSound", true);
  const [vibrate] = useSetting<boolean>("noticeVibrate", true);
  const [island] = useSetting<boolean>("noticeIsland", true);
  const { seenSet, effReadBefore: readBefore, loaded } = useNoticeReadState();
  // 未读瘦订阅（2026-12-11 事故驱动）：到达提醒不等全量同步——重连期全量
  // init 挤中转要 11 分钟，瘦池（水位后新条目）秒级先到，新通知照常弹
  const thinPool = useNoticeThinPool();
  const prevRef = useRef<string[] | null>(null);
  const sinceRef = useRef<number | null>(null);
  // fresh-check 诊断上次写入时刻（写 churn 节流兜底，见 effect 内注释）
  const freshLogAtRef = useRef(0);
  const islandSigRef = useRef<string | null>(null);
  // 上一帧的账号数据域 tag（切号/切团队检测，见 effect 内注释）
  const scopeRef = useRef<string | null>(null);
  // 启动请求一次通知权限（2026-10-29 Android 真机实锤：Android 13+
  // POST_NOTIFICATIONS 运行时授权从未被请求——通知到达时 App 常在后台，
  // 后台请求不弹框 → 系统通知/铃声/震动/锁屏全没发。App 前台启动时请求，
  // 已授权时 no-op）。web 的 requestPermission 需手势——非 tauri 跳过
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in globalThis)) return;
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    const id = w.requestIdleCallback
      ? w.requestIdleCallback(() => void requestNotifyPermission())
      : window.setTimeout(() => void requestNotifyPermission(), 800);
    return () => {
      window.cancelIdleCallback?.(id as Parameters<typeof window.cancelIdleCallback>[0]);
      window.clearTimeout(id);
    };
  }, []);
  useEffect(() => {
    if (!enabled) {
      prevRef.current = null;
      sinceRef.current = null;
      return;
    }
    // 账号数据域切换（切号/切团队）= 通知运行态整体重置（2026-10-30
    // collector_3c040276「切到 dierbo 竟然弹了主账户的通知」）：到达基线
    // prevRef/sinceRef 是**上一个账户**的池子算出来的——沿用会把新账户的
    // 存量当新到达弹通知（或漏报），应用内灵动岛/系统灵动岛也是上个账户
    // 的未读快照。这里连同去重键一起换域，并把本帧按「首帧」处理（只记账
    // 不弹），切号瞬间不产生任何到达提醒。
    // 触发面覆盖两条换号路径：①切号后 reload（本 hook 重挂载，scopeRef 从
    // null 起步）；②reload 前约 1s 的窗口期（auth 已换、池子还是旧账户的）
    // ——后者正是「切过去就弹」的最短路径，scope 一变就地收口。
    const scope = currentScopeTag();
    if (scopeRef.current !== scope) {
      scopeRef.current = scope;
      prevRef.current = null;
      sinceRef.current = null;
      islandSigRef.current = null;
      islandAllRead();
      void dismissNoticeIsland();
    }
    // 全量 notice 口径（含已读——水位推进要数全体）：已读过滤只发生在下方
    // fresh 判定（「已读的不当新到达」，2026-10-30 collector_83c4d925 用户
    // 需求「通知的已读状态应该跟随账户，在多端同步，而不是纯本地状态」——
    // 推翻旧设计「与已读正交，读过的也是刚到的」：那是单端视角，多端下
    // A 端点了知道了、B 端还当新到达弹系统通知 = 已读退化成本端私有状态；
    // noticeSeen 是云端账户级水位，到达判定接它即「一端已知，端端不吵」。
    // 账户数据域硬闸（scopeItems）：通知是个人数据，只认「我拥有的 ∪ 发给
    // 我的」；任何来源（快照垫场/rtstore 缓存/浮层残留）混进来的跨账户行
    // 都进不了到达提醒——否则就是「切换账户弹了上一个账户的通知」。
    const notices = scopeItems(
      mergeNoticeThin(thinPool, items).filter((it) => noticeOf(it) != null && !it.resolved && !it.archived)
    );
    const prev = prevRef.current;
    prevRef.current = notices.map((it) => it.id);
    if (prev === null || sinceRef.current === null) {
      // 首帧基线 = 存量最大 createdAt（**服务端钟同源对比**——用本地钟
      // Date.now() 做 30s 窗被实锤打破：本地钟比 CF 快 49s，偏移超窗后
      // 所有通知被判存量、提醒全灭）。live query init 分帧到达的存量
      // createdAt ≤ 基线天然滤掉；空帧不定基线（等有数据的帧，防空库
      // 冷启动后一批存量被当新到达）。⚠️ 条件含 sinceRef===null（2026-10-31
      // collector_a52230c1 修复）：空帧会把 prevRef 赋成 []（非 null）而基线
      // 仍没定——下一个有数据的帧若走 diff 路径，since=0 时间窗失效、全量
      // 存量当新到达（冷启动垫场空帧 → live init 帧弹一遍存量通知的根因）。
      // 基线未定期间一律按首帧处理：首个非空帧定基线，不判到达。
      if (notices.length > 0) {
        sinceRef.current = notices.reduce((m, it) => Math.max(m, it.createdAt ?? 0), 0);
      }
      return;
    }
    const since = sinceRef.current ?? 0;
    // 到达判定诊断（2026-12-11 桌面端到达提醒 40 天零触发排查）：打关键
    // 四元组，回答 effect 在跑吗/基线卡在哪/谁被哪层滤掉。
    // ⚠️ 静默无变化帧（2026-12-12 WAL 写 churn 根治）：首版**每帧**无条件
    //    打，live 帧率实测 ~3.4s/帧，而 logDiag 每条都全量重写 diag 环形键
    //    （400 条 ≈ 96KB）——一帧一条 = ~2MB/分钟的 localStorage 写放大，
    //    12h 把 WAL 推到 201MB、双 WebView 内存跟涨（内存守护告警实锤）。
    //    只在真动静时留痕：新到达（notPrev）/ 池子规模跳变。**别用 gtSince
    //    当动静信号**（beta.7 回洞实锤）：sinceRef 只在首帧定基、之后永不
    //    推进——任何一条新通知进池后 gtSince 恒 ≥1，条件退化为每帧都写；
    //    叠加 30s 节流兜底，条件再误判写放大也被钳住。再排查「到达不
    //    触发」类问题时临时放开即可。
    {
      const gtSince = notices.filter((it) => (it.createdAt ?? 0) > since).length;
      const notPrev = notices.filter((it) => !prev.includes(it.id) && (it.createdAt ?? 0) > since).length;
      const now = Date.now();
      if (
        (notPrev > 0 || (prev?.length ?? -1) !== notices.length) &&
        now - freshLogAtRef.current >= 30_000
      ) {
        freshLogAtRef.current = now;
        logDiag(
          "fresh-check",
          `notices=${notices.length} prev=${prev?.length ?? -1} since=${since ? new Date(since).toLocaleTimeString(currentLocale(), { hour12: false }) : "0"} >since=${gtSince} 未见过=${notPrev}`,
          "info",
        );
      }
    }
    // Android 隐藏态让位（2026-10-29 耗电整改收口）：常驻 :notice 服务在
    // 后台/锁屏原生轮询发系统通知——WebView 未冻结的场景（悬浮球 FGS 保活
    // 主进程）两路同发会重复。App 隐藏（锁屏/后台）且 Android 形态时本路
    // 只记账不发声（回前台不补发，notified 集合已含）；系统灵动岛同理
    // 不常驻（服务发的到达通知会顶上来）；桌面/web 无常驻服务，照发。
    if (!loaded) return;
    const covered = isAndroidApp && document.visibilityState !== "visible";
    // 未读口径（noticeSeen 例外集 ∪ noticeReadBefore 时间水位联动）——
    // 系统灵动岛与应用内灵动岛共用
    const open = openNotices(notices, seenSet, readBefore);
    const topOpen = open[0]?.it;
    // 系统灵动岛同步（Android，2026-10-29 用户定案「像美团/高德那种系统
    // 灵动岛」）：有未读 → 常驻胶囊（最新标题+未读数，签名变化才重发防
    // 重复响铃）；全部已读 → 撤。开关 noticeIsland（仅 Android 生效，
    // showNoticeIsland 内部环境自判）。silent=true（本帧有隐藏期到达，
    // collector_a52230c1）→ 不发：用户刚从 :notice 服务的系统通知点进来，
    // ongoing High 通知首次发出必 heads-up+响铃 = 重复打扰；**sig 仍推进**
    // （该未读组合不再重试，直到未读组合真正变化——真前台新到达——才弹）。
    const syncIsland = (silent: boolean) => {
      // 全部已读（>0 → 0 跳变）→ 通知应用内灵动岛立即收回（用户实锤「都
      // 看完了它还在那里」——5s 自收之外补已读即撤）
      if (open.length === 0 && islandSigRef.current !== null) {
        islandSigRef.current = null;
        void dismissNoticeIsland();
        islandAllRead();
        return;
      }
      if (island && open.length > 0 && topOpen && !covered) {
        const sig = `${open.length}:${topOpen.id}`;
        if (sig !== islandSigRef.current) {
          islandSigRef.current = sig;
          if (!silent)
            void showNoticeIsland(
              reportTitle({ title: topOpen.title ?? "", body: topOpen.body ?? "" }).slice(0, 40),
              open.length
            );
        }
      }
    };
    // 新到达判定：本端未见 + 晚于基线 + **云端已读水位不含**（任意端点了
    // 「知道了」就不再当新到达提醒——noticeSeen 经 useSetting live 秒级
    // 同步，到达帧之前已读的自然滤掉；弹过之后才被别端已读的不撤回，
    // notified 记账防重弹兜底）
    const fresh = notices.filter(
      (it) => noticeOf(it)?.level !== "urgent" && !prev.includes(it.id) && (it.createdAt ?? 0) > Math.max(since, readBefore) && !seenSet.has(it.id)
    );
    if (!fresh.length) {
      syncIsland(false);
      return;
    }
    const dedupKey = notifyKeyOf(scope);
    const notified = readNotified(dedupKey);
    const todo = fresh.filter((it) => {
      const k = `${it.id}:${it.createdAt ?? 0}`;
      if (notified.has(k)) return false;
      notified.add(k);
      return true;
    });
    if (!todo.length) {
      syncIsland(false);
      return;
    }
    markNotified(dedupKey, notified, NOTIFY_CAP);
    // 隐藏期到达静默（collector_a52230c1，模块头注释）：判定与仲裁单点
    // lib/hidden-arrive.ts 的 arrivedSilent——到达时刻落在本端不可见期的只记账
    // 不发声（:notice 服务已替本端响过，横幅照常出现——unread 驱动）。
    // 2026-12-22 collector_482c726b：时钟窗只当候选，**当前可见**时先读服务
    // 投递账再定——回前台后头 90 秒（钟差容忍窗）到达的通知此前被当成
    // 「隐藏期到达」静默，服务又因前台让位不发，两头都不响 = 「来通知了
    // 怎么没有声音」。账上没有 = 没人响过，本端自己响。
    const winHidden = (it: NoticeItem) => isAndroidApp && hiddenArrived(it.createdAt ?? 0);
    const finish = async (svc: Set<string> | null) => {
      const silent = (it: NoticeItem) =>
        arrivedSilent(it.createdAt ?? 0, { id: it.id, covered, svc });
      const silentThisFrame = todo.some(silent);
      syncIsland(silentThisFrame);
      const loud = todo.filter((it) => !silent(it));
      if (!loud.length) return;
      const title = tRef.current("notice.notifyTitle");
      const body =
        loud.length === 1
          ? reportTitle({ title: loud[0].title ?? "", body: loud[0].body ?? "" }).slice(0, 60) ||
            tRef.current("notice.notifyBodyN", { n: loud.length })
          : tRef.current("notice.notifyBodyN", { n: loud.length });
      // 通知点击直达（collector_a52230c1「点通知进应用没打开系统通知弹窗」）
      // ：单条 → 直达该条（前端单条直达弹窗）；多条 → 通知中心。
      // - Android：tauri 通知插件无点击回调——写 IPC flag 由 MainActivity 发
      //   可点击通知（PendingIntent extra focusNotice → onNewIntent 派
      //   NOTICE_FOCUS_EVENT，remind/shared 同款链路）；IPC 失败回落插件
      //   通道（不可点，至少通知还在）
      // - web：sendNotify 的 Notification.onclick 直达
      // - 桌面：插件不给回调，维持「点开回应用」（横幅/灵动岛在前台本就可见）
      const level = batchNoticeLevel(loud);
      // 应用内灵动岛（单例状态机，NoticePopup 只订阅渲染）——只弹 loud 批次
      // （隐藏期到达的用户刚从系统通知进来，胶囊再滑下是重复打扰）
      const top = loud[loud.length - 1]!;

      islandArrive({
        title:
          reportTitle({ title: top.title ?? "", body: top.body ?? "" }).slice(0, 60) ||
          tRef.current("notice.notifyBodyN", { n: loud.length }),
        n: loud.length,
        level: level === "urgent" ? "error" : level,
      });

      const won = sound && !covered ? await claimSounds(loud.map(it => "notice:" + it.id)) : new Set<string>();
      if (currentScopeTag() !== scope) return;
      const ringing = loud.filter(it => won.has("notice:" + it.id));
      const ring = ringing.length > 0;
      const tone = ring ? batchNoticeLevel(ringing) : level;
      const focusId = loud.length === 1 ? loud[0].id : "center";
      if (isAndroidApp) {
        void (async () => {
          try {
            const { invoke } = await import("@tauri-apps/api/core");
            await invoke("write_cache_flag", {
              name: "notice-notify.flag",
              // ids = 本批全量（collector_9f1af3fb 跨通道投递账）：MainActivity
              // 投递成功后原生记账，防 :notice 服务挂起重评估再发一遍（双横幅）
              // idAts = 本批 id→createdAt（2026-12-04 collector_3424efcc 前台卡
              // 跨端撤下）：MainActivity 发卡后写前台上墙账本，:notice 撤卡判定
              // 里「全部知道了」的 noticeReadBefore 水位比较需要条目到达时刻
              content: JSON.stringify({
                id: focusId,
                ids: loud.map((it) => it.id),
                idAts: Object.fromEntries(loud.map((it) => [it.id, it.createdAt ?? 0])),
                title,
                body,
                sound: ring,
                level: tone,
              }),
            });
            if (ring && vibrate && navigator.vibrate) navigator.vibrate([100, 60, 100]);
          } catch {
            if (!covered) {
              if (ring) playNoticeSound(tone);
              void sendNotify(title, body, { sound: false, vibrate: ring && vibrate });
              // 回落通道直发也补记账（best-effort）
              void markNotifyDelivered(loud.map((it) => it.id));
            }
          }
        })();
      } else if (!covered) {
        if (ring) playNoticeSound(tone);
        void sendNotify(title, body, {
          sound: false,
          vibrate: ring && vibrate,
          click: { event: NOTICE_FOCUS_EVENT, detail: { id: focusId } },
        });
      }
    };
    if (!covered && todo.some(winHidden))
      void serviceDelivered(todo.filter(winHidden).map((it) => it.id)).then(finish, () => finish(null));
    else finish(null);
  }, [items, enabled, sound, vibrate, island, seenSet, readBefore, loaded, thinPool]);
}
