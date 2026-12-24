import { useT } from "@/i18n";
// ─── 疑问 AI 问询的 Main 接线（2026-10-06 用户需求）───
// 收集箱头部的「AI 解答」提示条（点击直接查看）+ 卡片打开分流（疑问条目
// 进 Q&A 面板）+ 后台问询挂载，整体收进 useAskFlow（Main 净增几行——
// 行数守卫）。主包不含 react-markdown（AskPanel 是 lazy chunk）。
import { revealCard } from "@/components/viewport-card";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Sparkles } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import type { Item } from "@/lib/realtime";
import { useExitKeep } from "@/lib/enter-exit";
import { ASK_CATEGORY, readAsk } from "@/lib/ask";
import { useSetting } from "@/lib/settings";
import { useNoticeReadState } from "@/lib/notice-read-state";
import { useItemAsk } from "./use-item-ask";
import { RemindBanner } from "./remind-banner";
import { RouterAutoSortOffBanner, RouterStallBanner } from "./router-stall-banner";
import { SharedBanner } from "./shared-banner";
import { SharedUpdatedBanner } from "./shared-update-banner";
import { NoticeCenterHost } from "@/components/notice";
import { isNoticeItem, openNotices } from "@/lib/notice";
import type { Editing } from "./QuickEntry";

const AskPanel = lazy(() => import("./ask-panel").then((m) => ({ default: m.AskPanel })));

/** 旧版本机已看水位（localStorage 时代的 collector:askSeen）——云端尚无
 *  askSeenAt 行时的过渡 fallback：老设备已看过的状态不回潮弹横幅。 */
const LEGACY_SEEN = (() => {
  try {
    return Number(localStorage.getItem("collector:askSeen")) || 0;
  } catch {
    return 0;
  }
})();

/** 未看新解答的条目列表（最新一轮 at 晚于已看水位的未解决疑问条目）。
 *  弹窗在场排除（2026-10-30 collector_685b3c8e 用户实锤「我追问的那个
 *  AI 解答就不要挂横幅了，我现在就在弹窗里边看啊」）：openId = Q&A 弹窗
 *  正开着的条目——追问解答实时上屏 = 正在看，渲染期直接排除（写回 live
 *  推送同帧生效）；panelSeen = 曾在弹窗里看过、已关闭条目的 per-item
 *  已看水位（跟进到最后看到的轮次——关闭后不回潮冒横幅，之后真正的新
 *  轮次 at 更大照常提示）。全局 askSeenAt 不动，别条目未看状态不受牵连。 */
function newAskItems(
  items: Item[],
  resolved: Item[],
  seen: number,
  openId: string | null,
  panelSeen: Record<string, number>
): Item[] {
  return [...items, ...resolved].filter((it) => {
    if (it.category !== ASK_CATEGORY || it.resolved) return false;
    if (it.id === openId) return false;
    const rounds = readAsk(it)?.rounds;
    return (rounds?.[rounds.length - 1]?.at ?? 0) > Math.max(seen, panelSeen[it.id] ?? 0);
  });
}

export function AskBanner({
  items,
  resolved,
  openId,
  panelSeen,
  onOpenAll,
  onOpenOne,
}: {
  items: Item[];
  resolved: Item[];
  /** Q&A 弹窗正开着的条目 id（追问解答正在眼前上屏，不算未看）。 */
  openId: string | null;
  /** 曾在弹窗里看过的条目 → 最后看到的那轮 at（关闭后不回潮冒横幅）。 */
  panelSeen: Record<string, number>;
  /** 多条：跳疑问分类看列表。 */
  onOpenAll: () => void;
  /** 单条（2026-10-09 用户需求）：收集箱就地打开 Q&A 弹窗，不跳疑问分类。 */
  onOpenOne: (it: Item) => void;
}) {
  const { t } = useT();
  // 已看水位上云（2026-10-07 用户需求「一端点过查看，其他端不再悬浮」）：
  // settings 行 askSeenAt 经 useSetting 跨端 live 同步 + 乐观更新（点击即消）
  const [seen, setSeen] = useSetting<number>("askSeenAt", LEGACY_SEEN);
  const news = useMemo(
    () => newAskItems(items, resolved, seen, openId, panelSeen),
    [items, resolved, seen, openId, panelSeen]
  );
  // 进出场动画（2026-10-29 collector_70f721df「以后都要动画化」）：点击烧
  // 水位后 news 即空，退场期间用冻结列表播完收拢再摘 DOM
  const { visible, leaving } = useExitKeep(news.length > 0);
  const lastNews = useRef(news);
  if (news.length > 0) lastNews.current = news;
  const shown = news.length > 0 ? news : lastNews.current;
  if (!visible) return null;
  return (
    <button
      type="button"
      onClick={() => {
        setSeen(Date.now());
        if (shown.length === 1) onOpenOne(shown[0]!);
        else onOpenAll();
      }}
      className={cn(
        "mx-auto mb-6 flex w-fit max-w-full items-center gap-2 rounded-xl border border-primary/25 bg-primary/[0.06] px-3 py-2 text-left text-sm transition-colors hover:bg-primary/10",
        leaving ? "banner-leave" : "banner-enter"
      )}
    >
      <Sparkles className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">
        <span className="font-medium">{t("ui.answers", { n: shown.length })}</span>
        <span className="ml-1.5 text-muted-foreground">{t("ui.openAnswers")}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** 滚动定位到条目卡片 + 环式高亮闪 1.7s（到期横幅跳转与「新增条目后定位」
 *  共用，2026-10-13 抽出；调用方统一走 Main 的 jumpToItem——顺带记「跳回
 *  原位」快照，2026-10-24）：切视图后列表是新一轮渲染，DOM 要等一拍——
 *  50ms 轮询找 [data-item-id] 锚（Masonry/懒图不影响节点存在），滚到视口
 *  中心；card-flash = 环式高亮（set-flash 填底在卡片大圆角外露黑角，已
 *  弃）。1s 仍没等到（条目被并发处理掉等）放弃，不留挂起定时器。
 *  onFound（2026-11-01 collector_0ca5382b）：锚真正找到才回调——横幅跳转
 *  的「落选中态」挂这里，卡片不渲染（条目被待办口径滤出视图等）就不进
 *  多选，防「已选 1 却无卡」的悬空选择态。 */
export function scrollToItemFlash(id: string, opts?: { onFound?: () => void }): void {
  let tries = 0;
  const t = setInterval(() => {
    const el = document.querySelector(`[data-item-id="${id}"]`);
    if (el) {
      clearInterval(t);
      opts?.onFound?.();
      el.scrollIntoView({ block: "center" });
      el.classList.add("card-flash");
      setTimeout(() => el.classList.remove("card-flash"), 1700);
    } else {
      revealCard(id);
      if (++tries > 20) clearInterval(t);
    }
  }, 50);
}

/** 疑问条目问询流：后台 watcher + 打开分流 + banner/面板渲染（Main 组装）。 */
export function useAskFlow(
  items: Item[],
  resolved: Item[],
  archived: Item[],
  setEditing: (e: Editing) => void,
  viewArchive: boolean,
  viewCategory: string | null,
  /** 搜索激活（2026-10-25 collector_2c87abcc「疑问横幅只在首页显示」：
   *  banner 只挂收集箱首页——搜索/归档/「发给我的」
   *  视图一律不显示）。 */
  searching: boolean,
  /** 「发给我的」视图（同上——banner 只挂首页）。 */
  viewShared: boolean,
  /** 「已发送」视图（2026-10-28 collector_1b50cca5，同上——banner 只挂首页）。 */
  viewSent: boolean,
  gotoView: (cat: string | null) => void,
  /** 进「发给我的」视图（2026-10-28 收件横幅点击入口，Main 的 gotoShared）。 */
  gotoShared: () => void,
  /** 定位跳转入口（Main 的 jumpToItem）——2026-11-05 collector_deadf813 起
   *  退役（到期横幅点击改弹「内容+顺延」弹窗，不再跳转定位），参数已删
   *  （Main 调用侧同批撤参）。 */
): {
  /** 卡片打开分流：疑问条目进 Q&A 面板，其余进编辑器。 */
  openItem: (item: Item) => void;
  /** 收集箱头部的「AI 解答」提示条（有未看新解答才渲染）。 */
  banner: React.ReactNode;
  /** 系统健康横幅（router 停滞或关闭）：全局显示，不受视图 gate
   *  （2026-11-13 用户定案「横幅通知是全局性的」），渲染在 banner 上方。 */
  noticeBanner: React.ReactNode;
  /** Q&A 面板（live 按 id 现查，追问写回自然刷新；条目被删时随数据消失）。 */
  panel: React.ReactNode;
  /** Q&A 面板是否开着（2026-10-20 用户需求——开着时 FAB 浮到弹窗之上）。 */
  askOpen: boolean;
  /** 通知中心弹窗宿主（2026-10-27 collector_7ed66fa2）：常驻挂载——logo
   *  菜单「系统通知」入口在任何视图都能打开（横幅只在首页）。 */
  noticeCenter: React.ReactNode;
  /** 系统通知总数（未读 ∪ 已读，未解决未归档）——logo 菜单入口显隐与计数
   *  （2026-10-27 collector_f0e68ef7 用户需求「有条目就要看得到入口，阅读
   *  后的也算」；此前只认已读口径）。 */
  noticeTotal: number;
  /** 未读系统通知数（>0 时菜单入口计数用 primary 强调）。 */
  noticeUnread: number;
} {
  const [asking, setAsking] = useState<string | null>(null);
  // 弹窗内已看水位（per-item，2026-10-30 collector_685b3c8e）：弹窗开着期间
  // 把当前条目跟进到其最新轮次 at——追问解答实时上屏就是「已看到」，横幅
  // 不冒；关闭后停在此值不回潮。不动全局 askSeenAt（别条目未看不受牵连）。
  const [panelSeen, setPanelSeen] = useState<Record<string, number>>({});
  useItemAsk(items, resolved, archived);
  const openItem = useCallback(
    (item: Item) => {
      if (item.category === ASK_CATEGORY) setAsking(item.id);
      else setEditing({ mode: "edit", item });
    },
    [setEditing]
  );
  const pool = useMemo(() => [...items, ...resolved, ...archived], [items, resolved, archived]);
  const it = asking ? pool.find((x) => x.id === asking) : undefined;
  useEffect(() => {
    if (!asking || !it) return;
    const rounds = readAsk(it)?.rounds;
    const lastAt = rounds?.[rounds.length - 1]?.at ?? 0;
    setPanelSeen((prev) => (lastAt > (prev[asking] ?? 0) ? { ...prev, [asking]: lastAt } : prev));
  }, [asking, it]);
  const panel = it ? (
    <Suspense fallback={null}>
      <AskPanel
        item={it}
        onClose={() => setAsking(null)}
      />
    </Suspense>
  ) : null;
  // 到期横幅点击 = 弹「条目内容 + 顺延」弹窗（2026-11-05 collector_deadf813
  // 「直接弹窗显示条目内容，下边放顺延的操作按钮」——推翻 2026-10-07 的
  // 「跳对应分类 + 滚动定位 + 高亮」终版；弹窗本体在常驻 Main 的 RemindDueHost）
  // 未读通知在顶栏常驻，路由服务异常或停用仍在所有视图内醒目提示。
  const noticeBanner = (
    <>
      {/* 调度 Agent 停滞横幅（2026-10-29 collector_d27046e0）：router 进程
          死亡时它自己发不出告警（通知横幅那条路要 router 活着），唯一信号
          是 routerStatus 心跳停更——前端从年龄推断（routerStalled 单点，
          设置面板同口径），恢复自动退场；紧跟通知横幅同属系统健康区 */}
      <RouterStallBanner />
      {/* 收集箱处理关闭提示横幅（2026-11-19 collector_b262c56f「开关放
          首页快捷操作」）：routerAutoSort 关着期间常驻 amber 提示 + 点击
          一键恢复（「开」向的快捷入口；「关」向在顶栏快捷菜单） */}
      <RouterAutoSortOffBanner />
    </>
  );
  // banner 只挂收集箱首页（2026-10-25 collector_2c87abcc）：
  // 归档/「发给我的」/分类视图/搜索激活一律不显示（整块含 RemindBanner，
  // 搜索全局池/共享视图下横幅无「收集箱顶部」语义）
  const banner =
    !viewArchive && !viewShared && !viewSent && !searching && viewCategory === null ? (
      <>
        {/* 到期提醒横幅（2026-10-07 用户需求）：items = 未过滤全集，跨分类
            收到期条目；排疑问横幅前（时间更敏感）。点击弹「内容+顺延」弹窗
            （collector_deadf813）——弹窗本体在常驻 Main 的 RemindDueHost */}
        <RemindBanner items={items} />
        {/* 收件横幅（2026-10-28 @发送四连修④）：别人 @ 我的新条目——未读
            计数、点击进「发给我的」视图，水位云端跨端同步（shareSeenAt） */}
        <SharedBanner items={items} onOpen={gotoShared} />
        {/* 消息已更新横幅（2026-11-02 collector_a656f14d「提示更新，横幅
            通知，点击直达」）：已读过的收件消息被发送者改版——sky 区别于
            新到达的 emerald；点击直达目标预览并自动展开 diff（直达经
            SHARED_FOCUS_EVENT 通道，与收件系统通知点击同路） */}
        <SharedUpdatedBanner items={items} />
        <AskBanner
          items={items}
          resolved={resolved}
          openId={asking}
          panelSeen={panelSeen}
          onOpenAll={() => gotoView(ASK_CATEGORY)}
          onOpenOne={(it) => setAsking(it.id)}
        />
      </>
    ) : null;
  // 系统通知入口计数（collector_f0e68ef7）：显隐看全部（未读 ∪ 已读），
  // 未读单独给 TopBar 做强调；口径单点在 lib/notice（host 与横幅同 items 源）
  const { seenSet, effReadBefore } = useNoticeReadState();
  const active = useMemo(
    () => items.filter((it) => !it.resolved && !it.archived && isNoticeItem(it)),
    [items]
  );
  const noticeTotal = active.length;
  const noticeUnread = useMemo(
    () => openNotices(active, seenSet, effReadBefore).length,
    [active, seenSet, effReadBefore]
  );
  const noticeCenter = <NoticeCenterHost items={items} />;

  return {
    openItem,
    banner,
    noticeBanner,
    panel,
    askOpen: asking != null,
    noticeCenter,
    noticeTotal,
    noticeUnread,
  };
}
