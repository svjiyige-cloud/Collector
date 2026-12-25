import { useMemo } from "react";
import { revealCard } from "@/components/viewport-card";
import type { Item } from "@/lib/realtime";
import { useNoticeReadState } from "@/lib/notice-read-state";
import { RemindBanner } from "./remind-banner";
import { RouterAutoSortOffBanner, RouterStallBanner } from "./router-stall-banner";
import { SharedBanner } from "./shared-banner";
import { SharedUpdatedBanner } from "./shared-update-banner";
import { NoticeCenterHost } from "@/components/notice";
import { isNoticeItem, openNotices } from "@/lib/notice";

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

export function useInboxBanners(
  items: Item[],
  viewArchive: boolean,
  viewCategory: string | null,
  searching: boolean,
  viewShared: boolean,
  viewSent: boolean,
  gotoShared: () => void
) {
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
            收到期条目。点击弹「内容+顺延」弹窗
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
    banner,
    noticeBanner,
    noticeCenter,
    noticeTotal,
    noticeUnread,
  };
}
