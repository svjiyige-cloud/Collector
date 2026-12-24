// ─── 发给我的·按发送者分组列表（2026-10-30 collector_ea44b5b5「发给我的
//     也按用户分组吧，可折叠」）───
// 与发件侧 SentGroups（collector_4e75ae96 折叠+本地记忆）对称：组头即开关
// （头像 + 展示名 + 计数 + chevron），点击收拢/展开本组；收拢态落
// localStorage（**键带当前团队 app id**——组键是发送者 uid，切团队互不
// 串味），默认全展开。组内容保持一般卡片瀑布流（collector_deb184d9
// 「改换一般卡片样式」的形态不动）——每组一个 CardGrid，卡片渲染函数由
// Main 传入；组头已表达发送者身份，卡上的「来自 X」徽标由调用方抑制
// （suppressSharedBadge——SentGroups「身份信息在组头，卡不重复」同例）。
// 收拢用 grid-rows 0fr↔1fr 可插值高度动画（SentGroups 同款，UI 一律
// 动画化纪律）；内容保留挂载只做视觉收拢——展开零重排。
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { ChevronDown, EyeOff } from "lucide-react";
import { MemberAvatar } from "@/components/member-avatar";
import { Masonry } from "@/components/masonry";
import { firstScreen, threadIds } from "@/components/viewport-card";
import { estimateCardHeight } from "@/lib/cards";
import { estimateThreadCardHeight } from "./sent";
import { threadGroupsOf, type ThreadBundle } from "./share-thread";
import { useT } from "@/i18n";
import { currentAppId } from "@/lib/app-scope";
import { isTouch } from "@/lib/platform";
import { myUid } from "@/lib/platform-auth";
import { useSetting } from "@/lib/settings";
import { LEGACY_SHARED_SEEN } from "@/features/main/shared-banner";
import { cn } from "@unified-service/ui/lib/utils";
import { isSharedInItem, isSharedReadByMe, sharedGroupsOf } from "./shared-in";
import { useOptimisticSharedRead } from "./share-read";
import type { Item } from "@/lib/realtime";

/** 收拢组键存储键：数组 = 收拢中的组键（发送者 uid）。按团队 app 分域
 *  （换团队后折叠记忆不该继承——SentGroups 同款语义）。 */
function storageKey(): string {
  return `collector:sharedCollapsed:${currentAppId()}`;
}

function readCollapsed(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey()) ?? "[]");
    if (!Array.isArray(raw)) return new Set();
    return new Set(raw.filter((k): k is string => typeof k === "string"));
  } catch {
    // 坏值/隐私模式：当作全展开，不阻断视图渲染
    return new Set();
  }
}

export function SharedGroups({
  items,
  children,
  onHideGroup,
  renderThread,
}: {
  /** 当前视图条目（组件内先滤回收件集——搜索全局池混入的自己的/普通条目
   *  不进分组，SentGroups 滤回 isSentItem 同例）。 */
  items: Item[];
  /** 组内卡片渲染（Main 组装——与未分组时的 ItemCardSelectable 配置一致，
   *  含 suppressSharedBadge 抑制重复的「来自 X」徽标）。 */
  children: (item: Item) => ReactNode;
  /** 组级一键隐藏（2026-11-08 collector_6f769457「整组的那个隐藏功能怎么
   *  样？也没了？」——与已发送视图 SentGroups onHideGroup 对称）：组头
   *  EyeOff 一次收走该发送者整组、组随之消失。确认弹窗与批量执行在 Main
   *  侧组装（组件只上报该组条目）。 */
  onHideGroup?: (items: Item[]) => void;
  /** 会话卡渲染（2026-11-08 collector_3ae5be5b「同一个会话多个回复的，
   *  全部组合到一起显示，以会话为单位」）：同链根 ≥2 条时交给调用方渲染
   *  会话卡（Main 组装 ThreadCard——行点击要接 SharedPreview/已读口径）；
   *  不传则维持逐条卡片（旧行为）。 */
  renderThread?: (items: Item[]) => ReactNode;
}) {
  const { t } = useT();
  // 已读基线（逐条已读模型 2026-11-05 collector_da60c1a4）：组头未读计数与
  // 菜单徽标/卡片标识同口径——无回执且晚于基线（isSharedReadByMe 单点）
  const [seen] = useSetting<number>("shareSeenAt", LEGACY_SHARED_SEEN);
  // 本端乐观已读（2026-11-08 collector_10043d09）：点开即时消组头未读计数，
  // 不等回执 live 推送帧（单点 isSharedReadByMe 第三通道）
  const optRead = useOptimisticSharedRead();
  const [collapsed, setCollapsed] = useState<Set<string>>(readCollapsed);
  // 持久化跟随 state（含首帧同值写入——幂等，成本可忽略；写失败只丢记忆）
  useEffect(() => {
    try {
      localStorage.setItem(storageKey(), JSON.stringify([...collapsed]));
    } catch {
      /* 配额/隐私模式：本次会话内折叠照常可用 */
    }
  }, [collapsed]);
  const toggleGroup = useCallback((key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const groups = useMemo(
    () =>
      sharedGroupsOf(items.filter(isSharedInItem)).map((g) => ({
        ...g,
        threads: threadGroupsOf(g.items),
      })),
    [items]
  );
  // 会话卡估算（单条 = 一般卡口径；多条 = 会话卡口径，量级对即可）
  const estimate = useCallback(
    (t: ThreadBundle) =>
      t.items.length === 1
        ? estimateCardHeight(t.items[0]!)
        : estimateThreadCardHeight(t.items, estimateCardHeight),
    []
  );
  // 会话卡整卡勾选在 Main 组装（ThreadCard onToggle 直接操作 selection）——
  // 本组件只负责按会话分组与渲染调度
  const viewport = firstScreen(threadIds);
  return (
    <>
      {groups.map((g) => {
        const open = !collapsed.has(g.key);
        const name = g.name || t("main.sharedSenderFallback");
        // 组内未读数（2026-11-05 collector_da60c1a4「分组头那边可以显示未读
        // 计数」）：逐条口径同卡片标识/菜单徽标——点开预览回执消，live 推送
        // 即时跟随；红色圆圈与菜单未读红圈同款（未读 = 要注意的信号）
        const unread = g.items.filter((it) => !isSharedReadByMe(it, myUid(), seen, optRead)).length;
        return (
          // 组块进场轻落淡入（motions.css 单点）；组间节奏与 SentGroups 一致
          <div key={g.key} className="mb-7 last:mb-0">
            {/* 组头行 = 折叠开关（flex-1）+ 组级隐藏钮并列（SentGroups 同款
                group/head 结构——button 嵌 button 无效 HTML，EyeOff 放外层）；
                桌面 hover 组头行浮现/触屏常显弱化（卡片动作钮同款 isTouch 分支） */}
            <div className="group/head mb-3 flex w-full items-center gap-1.5">
              {/* 组头即折叠开关：头像放大一号、计数 muted 小 chip、chevron
                  常驻右侧；头像回落链（个人头像→团队 logo→首字母）在
                  sharedSenderOf 内聚（collector_eac280ce 口径） */}
              <button
                type="button"
                aria-expanded={open}
                onClick={() => toggleGroup(g.key)}
                title={open ? t("main.sentGroupCollapse") : t("main.sentGroupExpand")}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left transition-colors"
              >
                <MemberAvatar name={name} avatarUrl={g.avatarUrl} className="size-7 text-xs" />
                <span className="min-w-0 truncate text-sm font-medium">{name}</span>
                <span className="shrink-0 rounded-full bg-muted/70 px-2 py-0.5 text-[11px] font-normal tabular-nums text-muted-foreground">
                  {g.items.length}
                </span>
                {unread > 0 && (
                  <span
                    className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-medium leading-none tabular-nums text-white"
                    title={t("main.sharedUnreadGroup", { n: unread })}
                  >
                    {unread}
                  </span>
                )}
                <ChevronDown
                  className={cn(
                    "ml-auto size-4 shrink-0 text-muted-foreground/60 transition-transform duration-300",
                    open && "rotate-180"
                  )}
                />
              </button>
              {onHideGroup && (
                <button
                  type="button"
                  aria-label={t("main.sharedHideGroup")}
                  title={t("main.sharedHideGroup")}
                  onClick={() => onHideGroup(g.items)}
                  className={cn(
                    "shrink-0 rounded-lg p-1.5 text-muted-foreground/70 transition-all hover:bg-muted hover:text-foreground",
                    isTouch
                      ? "opacity-60"
                      : "opacity-0 focus-visible:opacity-100 group-hover/head:opacity-100"
                  )}
                >
                  <EyeOff className="size-3.5" />
                </button>
              )}
            </div>
            {/* 组内容收拢（grid-rows 0fr↔1fr + 负 margin 补组头 mb-3；内层
                min-h-0 overflow-hidden 是 0fr 生效前提）。呼吸位打在裁剪层
                本身（2026-10-30 collector_62480efb 修正首版无效写法）：
                overflow 裁剪边 = 裁剪层自己的 padding box，内层垫 div 推不动
                裁剪边——卡片壳 outset ring/hover 阴影仍被左右整圈裁掉；
                -mx-2 px-2 打在裁剪层外推 8px（卡片视觉位置不变）。纵向
                padding 顶 0fr 收拢，仅展开态挂、收拢态归零随高度过渡
                （outset-ring-clipped / SettingsEntry 同配方） */}
            <div
              className={cn(
                "grid transition-[grid-template-rows,opacity,margin-bottom] duration-300 ease-out",
                open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0 -mb-3"
              )}
            >
              <div
                className={cn(
                  "min-h-0 overflow-hidden -mx-2 px-2 transition-[padding] duration-300 ease-out",
                  open ? "py-1.5" : "py-0"
                )}
              >
                {/* 组内按会话聚合（2026-11-08 collector_3ae5be5b）：同段对话
                    的多条消息合成一张会话卡（renderThread），单条照旧走
                    一般卡片（children）——会话卡由 Main 组装（行点击接
                    SharedPreview/已读/多选），这里只做分组与瀑布流 */}
                <Masonry viewport={viewport(g.threads.length, open)} items={g.threads} estimate={estimate} keyOf={(t) => t.rootId}>
                  {(t) =>
                    t.items.length > 1 && renderThread ? (
                      <Fragment key={t.rootId}>{renderThread(t.items)}</Fragment>
                    ) : (
                      <Fragment key={t.rootId}>{t.items.map(children)}</Fragment>
                    )
                  }
                </Masonry>
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}
