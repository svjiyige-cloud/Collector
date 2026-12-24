// ─── 发给我的·「已隐藏」分组（2026-10-30 collector_jvgkrkik「别人发来的，
//     不能删除，改成隐藏吧……隐藏起来的默认折叠，之后展开还能恢复」）───
// 「发给我的」视图底部的收容区：被隐藏的收件条目全部收在这里，**默认折叠**
// （展开态本地记忆，键带当前团队 app id——切团队互不串味），展开后卡片上
// 的恢复钮（UnhideSharedButton）一键放回原发送者分组。隐藏不删数据、不影响
// 发送者，纯「从我的收件视线里收起来」。
// 形态对齐 SharedGroups（组头即开关 + grid-rows 0fr↔1fr 收拢动画，UI 一律
// 动画化纪律）；裁剪层呼吸位打在自己身上（2026-10-30 collector_62480efb
// 修正配方，-mx-2 px-2）——卡片壳 outset ring/hover 阴影不被切边。
// 2026-11-07 collector_1cc478cc「发给我的消息也按成员分组嘛」：展开后内部
// **按发送者分组**（此前跨发送者混排、徽标是唯一身份来源——19 条混在一起
// 找人费劲）。分组复用 sharedGroupsOf 单点（组序/组内序与主列表一致）；
// 小组头形态与 SharedGroups 同款（头像+名+计数+chevron），**不持久化折叠**
// ——收容区是偶尔翻找的场景，分组已解决定位，组折叠是会话内临时动作
// （也不与主列表的 sharedCollapsed 记忆键耦合，两区各自独立不互踩）。
import { useExitKeep } from "@/lib/enter-exit";
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { ChevronDown, EyeOff } from "lucide-react";
import { MemberAvatar } from "@/components/member-avatar";
import { CardGrid } from "@/features/main/CardGrid";
import { useT } from "@/i18n";
import { currentAppId } from "@/lib/app-scope";
import { cn } from "@unified-service/ui/lib/utils";
import type { Item } from "@/lib/realtime";
import { sharedGroupsOf } from "./shared-in";

/** 展开态存储键（按团队 app 分域——SharedGroups 的收拢记忆同款语义）。 */
function storageKey(): string {
  return `collector:sharedHiddenOpen:${currentAppId()}`;
}

/** 默认折叠：「隐藏起来」的本意就是别占视线，想看才点开。 */
function readOpen(): boolean {
  try {
    return localStorage.getItem(storageKey()) === "1";
  } catch {
    // 坏值/隐私模式：当作折叠，不阻断视图渲染
    return false;
  }
}

export function SharedHiddenSection({
  items,
  children,
}: {
  /** 已隐藏的收件条目（调用方用 useSharedHiddenItems 取，已过搜索/标签过滤）。 */
  items: Item[];
  /** 卡片渲染（Main 组装——一般卡片 + 恢复钮动作）。 */
  children: (item: Item) => ReactNode;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(readOpen);
  const { visible } = useExitKeep(open, 300);
  // 小组折叠态（会话内，不持久化——见文件头注释）：键 = 发送者 uid
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  // 持久化跟随 state（首帧同值写入幂等；写失败只丢记忆）
  useEffect(() => {
    try {
      localStorage.setItem(storageKey(), open ? "1" : "0");
    } catch {
      /* 配额/隐私模式：本次会话内照常可用 */
    }
  }, [open]);
  const toggle = useCallback(() => setOpen((v) => !v), []);
  const toggleGroup = useCallback((key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  // 没有隐藏条目 = 分组整体退场（不占位、不留空标题）
  if (items.length === 0) return null;
  const groups = sharedGroupsOf(items);
  return (
    <div className="animate-section-in mt-9 border-t pt-5">
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        title={open ? t("main.sentGroupCollapse") : t("main.sentGroupExpand")}
        className="mb-3 flex w-full items-center gap-2.5 text-left transition-colors"
      >
        {/* 隐藏是收容区不是身份区：图标 muted、名字不抢眼，组头仍一句话
            说清「N 条藏起来了、点开可恢复」 */}
        <EyeOff className="size-4 shrink-0 text-muted-foreground/60" />
        <span className="min-w-0 truncate text-sm font-medium text-muted-foreground">
          {t("main.sharedHiddenTitle")}
        </span>
        <span className="shrink-0 rounded-full bg-muted/70 px-2 py-0.5 text-[11px] font-normal tabular-nums text-muted-foreground">
          {items.length}
        </span>
        <ChevronDown
          className={cn(
            "ml-auto size-4 shrink-0 text-muted-foreground/60 transition-transform duration-300",
            open && "rotate-180"
          )}
        />
      </button>
      {/* 收拢动画与裁剪层呼吸位：SharedGroups / SentGroups 同配方 */}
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
          {/* 发送者小组（2026-11-07 collector_1cc478cc）：组头与 SharedGroups
              同款但轻一档（计数 chip 已在外层总数，组头计数保留——多发送者
              场景认人+认量；无未读计数——隐藏的消息不标未读） */}
          {(open || visible) && groups.map((g, gi) => {
            const gOpen = !collapsed.has(g.key);
            const name = g.name || t("main.sharedSenderFallback");
            return (
              <div key={g.key} className={gi > 0 ? "mt-5" : ""}>
                <button
                  type="button"
                  aria-expanded={gOpen}
                  onClick={() => toggleGroup(g.key)}
                  title={gOpen ? t("main.sentGroupCollapse") : t("main.sentGroupExpand")}
                  className="mb-3 flex w-full items-center gap-2.5 text-left transition-colors"
                >
                  <MemberAvatar name={name} avatarUrl={g.avatarUrl} className="size-7 text-xs" />
                  <span className="min-w-0 truncate text-sm font-medium text-muted-foreground">
                    {name}
                  </span>
                  <span className="shrink-0 rounded-full bg-muted/70 px-2 py-0.5 text-[11px] font-normal tabular-nums text-muted-foreground">
                    {g.items.length}
                  </span>
                  <ChevronDown
                    className={cn(
                      "ml-auto size-4 shrink-0 text-muted-foreground/60 transition-transform duration-300",
                      gOpen && "rotate-180"
                    )}
                  />
                </button>
                <div
                  className={cn(
                    "grid transition-[grid-template-rows,opacity,margin-bottom] duration-300 ease-out",
                    gOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0 -mb-3"
                  )}
                >
                  <div
                    className={cn(
                      "min-h-0 overflow-hidden -mx-2 px-2 transition-[padding] duration-300 ease-out",
                      gOpen ? "py-1.5" : "py-0"
                    )}
                  >
                    <CardGrid items={g.items}>{children}</CardGrid>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
