import { tCurrent } from "@unified-service/i18n";
/**
 * 到期提醒调度（2026-10-03 用户需求「保留的日期时间设置提醒，提前通知」）
 * ——挂主窗（quick 被动窗/Android 浮层不挂，防多窗重复发）。每 30s tick +
 * 条目集变化即查（新建带时间的条目立即入窗）。
 *
 * 提醒窗口 [dueAt - lead, dueAt + 1h)：提前量内发一次；过期超 1h 的陈年
 * due 不补发（导入历史数据不轰炸）。已提醒键 `id:dueAt` 落 localStorage
 * `collector:reminded`（FIFO 500，跨刷新/重启去重；dueAt 改了键变 = 新
 * 时间重新提醒）。⚠️ tick 串行 + 记账占位提前（2026-11-19
 * collector_44164211「连续收到 3 个一模一样的横幅通知」）：async tick
 * 在 isNotifyDelivered 的 IO 窗口被 items 分批帧连触重入，同 key 各发
 * 一条（插件无 id 每条都是新通知）——修复后并发进不来、进来了也覆盖。
 * 只提醒待办视角（!archived && !resolved）——已解决/归档的到期无意义。
 * app 必须在运行才有提醒（桌面托盘常驻即覆盖全天；手机后台冻结会漏，
 * 桌面 quick-pc 是主要录入端，够用）。
 */
import { useCallback, useEffect, useRef } from "react";
import { db, type Item } from "@/lib/realtime";
import { dueOf, expireOf, formatWhen, nextDueAt, recurringOf, recurringLabel, reminderEnded } from "@/lib/when-parse";
import { fallbackTitle } from "@/lib/quick-parse";
import { claimSounds } from "./sound-claim";
import { currentScopeTag } from "./account-scope";
import { sendNotify } from "@/lib/notify";
import { isNotifyDelivered, markNotifyDelivered } from "@/lib/notice-watch";

import { localWritesPending } from "@/lib/rt-bridge";
import { rolloverGuard } from "./reminder-rollover";

const rollOnce = rolloverGuard();
const KEY = "collector:reminded";
const FIFO = 500;
const TICK_MS = 30_000;
/** 过期多久后不再补发 */
const LATE_LIMIT_MS = 3_600_000;

/** 到期通知的稳定 notify id（2026-11-19 collector_44164211「连续收到 3 个
 *  一模一样的横幅通知」纵深防御）：tauri 通知插件不传 id 时每发一条都是
 *  全新通知（同 id 才是覆盖更新）——按 "id:dueAt" key 哈希取稳定 id，
 *  同一条目同一轮到期即使再发（任何残余竞态），后发覆盖先发，通知栏不
 *  叠条。djb2 落在 [1.9e9, 2^31) ——远离 2025_1xxx 段的既有常量通知 id
 *  （灵动岛/notice/share/due 服务），不同条目不同 id 不互扰覆盖。 */
function notifyIdOf(key: string): number {
  let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h * 33) ^ key.charCodeAt(i)) >>> 0;
  return 1_900_000_000 + (h % 247_000_000);
}

function loadReminded(): Set<string> {
  try {
    const arr: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return new Set(Array.isArray(arr) ? (arr as string[]) : []);
  } catch {
    return new Set();
  }
}

/** 全量条目（含已解决/归档——筛选用）+ 提前分钟数（-1 = 关，0 = 准时）。 */
export function useReminders(items: Item[], leadMin: number) {
  const ctx = useRef({ items, leadMin });
  ctx.current = { items, leadMin };
  const reminded = useRef<Set<string>>(loadReminded());
  // tick 串行链（2026-11-19 collector_44164211 连收 3 条根因的结构防御）：
  // live init 帧分批到达（items 8 段分片）会让本 effect 连触多轮 tick——
  // async tick 并发重入时，任何 await 窗口（isNotifyDelivered 的动态
  // import + 双文件 IO，几十~几百 ms）内后到的 tick 都还没看到先到的
  // 记账，同一 key 各发一条通知。排队串行执行（后到的全量重扫，到期
  // 判定不丢——串行只保证不重入，不吞事件）。
  const chain = useRef<Promise<void>>(Promise.resolve());

  const scan = useCallback(async () => {
    const { items: list, leadMin: lead } = ctx.current;
    const now = Date.now();
    const scope = currentScopeTag();
    const pending: { key: string; notify: (sound: boolean) => void }[] = [];
    for (const it of list) {
      // 已发送/派活条目不提醒也不滚（2026-10-30 collector_9b609c7e「发给对方
      // 的条目就不要进提醒了呀！」）：shareToUid 非空 = 交代出去（成员/团队/
      // agent），到期提醒与循环滚动都是「我的提醒」语义——写侧发送路径已清
      // 键（dropPersonalOnShare），这里兜老客户端与存量行（isTodoItem 同款
      // shareToUid 短路口径）
      if (it.archived || it.resolved || it.shareToUid) continue;
      const due = dueOf(it.metadata);
      if (!due) continue;
      // 提醒已整体结束（expireAt 期限已过，2026-11-24 collector_0b862e37
      // 「7 天后自动过期」）：不再滚动、不再推送——到期横幅（overdueCandidatesOf）
      // 与提醒视图过期分组各自按 reminderEnded 同口径排除
      if (reminderEnded(it.metadata, now)) continue;
      // 循环滚动（2026-10-21 用户需求「每月 19 号这类定期原生支持」）：
      // 滚动时机＝本轮提醒窗口关闭（dueAt + 1h，与 LATE_LIMIT_MS 同刻）——
      // 再晚就会吞掉下一次发生：每天循环的下一发生恰是 dueAt + 24h、其提前
      // 窗开得更早（lead 最大 60min），旧策略过期 24h 才滚，滚动跑在下一
      // 次发生之后，nextDueAt 的 while 推进直接跳过当天 → 隔天必漏（昨天
      // 发了今天必不发，2026-10-31 collector_9876e143）。+1h 滚动不丢任何
      // 提醒：窗口内不动（迟到的补发机会保留），窗口一关本轮已不可能再发。
      // 滚动是数据维护，独立于提醒开关（lead -1 也滚）；归档/已解决不滚
      // （恢复后 nextDueAt 的 while 推进自动追上）。乐观更新立即生效
      // （dueAt 变新），30s tick 天然幂等不重复写。
      // 期限出界（2026-11-24 collector_0b862e37）：下一轮时刻不早于 expireAt
      // 就不再滚（严格 < 才滚——「首次 dueAt + 7 天」= 第 1..7 天共 7 轮照发，
      // 第 8 天恰触 expireAt 即停）；dueAt 停在最后一轮原值，横幅/推送由
      // reminderEnded 排除，badge 呈「已结束」态。
      const rec = recurringOf(it.metadata);
      if (rec && due.dueAt + LATE_LIMIT_MS < now) {
        const next = nextDueAt(rec.recurring, rec.anchor, due.dueAt, now);
        const exp = expireOf(it.metadata);
        if (exp !== null && next >= exp) continue;
        rollOnce(scope, it.id, due.dueAt, next, now, localWritesPending, () =>
          db.transact(db.tx.items[it.id].update({ metadata: { ...(it.metadata ?? {}), dueAt: next } })));
        continue;
      }
      if (lead < 0) continue;
      const k = `${it.id}:${due.dueAt}`;
      if (reminded.current.has(k)) continue;
      if (now < due.dueAt - lead * 60_000 || now > due.dueAt + LATE_LIMIT_MS) continue;
      // 占位提前（collector_44164211 3 连通知的 key 级根因修复）：await
      // isNotifyDelivered 的 IO 窗口内并发的 tick 会同时通过上面 has(k)
      // 检查各自 sendNotify——进 IO 前先占位，后到的 tick 在 has 处就被
      // 挡住。占位保留（这轮已处理完：别端发过 = 静默跳过，本端发 = 恰
      // 一次；发失败不重试语义不变——通知通道问题不该变成骚扰重发）。
      reminded.current.add(k);
      try {
        localStorage.setItem(KEY, JSON.stringify([...reminded.current].slice(-FIFO)));
      } catch {
        /* 存不下只影响去重，不影响本轮 */
      }
      // 跨通道去重（2026-11-09 collector_9f1af3fb 双通知根因）：Android 的
      // :notice 服务原生轮询也会发到期提醒并记账（notify-delivered-service）
      // ——锁屏期间它发过的，解锁回来这里不再重发一遍
      if (await isNotifyDelivered(k)) continue;
      const title = it.title || fallbackTitle(it.body ?? "") || tCurrent("notify.due");
      // 循环条目通知带循环标注（2026-11-01 collector_db55fb8e「应用到提醒上」）：
      // 通知本身要能看出这是每 N 天的循环——否则用户只能看到单次时刻
      const body = `${formatWhen(due.dueAt)}${due.dueText ? `（${due.dueText}）` : ""}`;
      pending.push({ key: "due:" + k, notify: sound => {
        void sendNotify(
          `⏰ ${title}`,
          rec ? tCurrent("notify.repeat", { body, label: recurringLabel(rec.recurring, rec.anchor) }) : body,
          {
            // 点击直达该条（2026-11-05 collector_deadf813）：remind-focus 事件带
            // 条目 id——RemindDueHost 精确弹「内容+顺延」弹窗（多条到期时不开错）
            click: { event: "collector:remind-focus", detail: { id: it.id } },
            // 稳定通知 id（notifyIdOf）：残余竞态下再发也覆盖不叠条
            sound, vibrate: sound, notifyId: notifyIdOf(k),
          }
        );
        // 记跨通道投递账（collector_9f1af3fb）：前端发过了，:notice 服务挂起
        // 重评估（fg 轮不记账天然重评估）切后台后不再补发
        void markNotifyDelivered([k]);
      } });
    }
    if (!pending.length || currentScopeTag() !== scope) return;
    const won = await claimSounds(pending.map(p => p.key));
    if (currentScopeTag() !== scope) return;
    for (const { key, notify } of pending) notify(won.has(key));
  }, []);

  /** 触发一轮扫描（排队串行）：items 变化 / 30s 定时 / 手动皆走这里。 */
  const tick = useCallback(() => {
    const run = chain.current.then(scan);
    chain.current = run.catch(() => {});
    return run;
  }, [scan]);

  useEffect(() => {
    tick(); // 条目集/提前量变化即查
  }, [items, leadMin, tick]);
  useEffect(() => {
    const t = setInterval(tick, TICK_MS);
    return () => clearInterval(t);
  }, [tick]);
}
