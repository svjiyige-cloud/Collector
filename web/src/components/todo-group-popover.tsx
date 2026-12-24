/**
 * 待办分组选择浮窗（2026-11-20 collector_4b5d5f73 用户需求「待办页这边
 * 允许新建分组，然后那个文件夹图标就改成归到某个分组」）：待办视图卡片
 * 文件夹图标 / 多选入口弹出的分组面板——列已有分组（计数 + 全员命中勾）
 * + 移出分组 + 新建分组（输入即建即归入；重名归一到既有组）。
 * 定位双模式照抄 category-popover（anchor 锚定 / center 贴键盘上方单向门
 * + visualViewport 键盘联动 + RO 自身尺寸跟随）——坑与解法同源，注释从简。
 * items 为空 = 纯新建模式（待办视图「＋ 新建分组」入口）：只出创建区。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, FolderMinus, Layers, Plus } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { Button } from "@unified-service/ui/components/button";
import { Input } from "@unified-service/ui/components/input";
import { useT } from "@/i18n";
import { cardTitle } from "@/lib/cards";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import { normalizeGroupName, todoGroupOf, type TodoGroupDef } from "@/lib/todo-groups";
import type { Item } from "@/lib/realtime";

const IS_POINTER =
  typeof matchMedia !== "undefined" && !matchMedia("(hover: none)").matches;

export function TodoGroupPopover({
  target,
  defs,
  counts,
  onAssign,
  onCreate,
  onDissolve,
  onClose,
}: {
  /** 打开目标（null = 关闭）：条目数组（多选批量归同一组）+ 锚定元素。 */
  target: { items: Item[]; anchor: HTMLElement | null } | null;
  /** 分组词表（settings todoGroups，Main 传入）。 */
  defs: TodoGroupDef[];
  /** 各分组当前组员计数（Main 从视图池聚合）。 */
  counts: Map<string, number>;
  /** 归入（groupId + 组名——toast 文案用，新建即归入时名字来自输入）/
   *  移出（null）——写路径 Main 侧 setTodoGroup。 */
  onAssign: (groupId: string | null, groupName?: string) => void;
  /** 新建分组：Main 去重建定义，返回组 id（重名归到既有组也返回其 id）；
   * 名字非法返回 null（浮窗不关，继续输入）。 */
  onCreate: (name: string) => string | null;
  /** 解散分组（X 确认在 Main 侧统一弹——与区块右键同一条链）。 */
  onDissolve: (def: TodoGroupDef) => void;
  onClose: () => void;
}) {
  const items = target?.items ?? [];
  const createOnly = items.length === 0;
  const { t } = useT();
  const [name, setName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  // 指针端打开即聚焦输入（新建是主路径，同 category-popover 口径）；触屏
  // 不自动聚焦（软键盘突兀）
  useEffect(() => {
    if (!target || !IS_POINTER) return;
    inputRef.current?.focus();
  }, [target]);
  useEffect(() => {
    if (!target) {
      setName("");
      return;
    }
  }, [target]);

  // ── 定位（anchor / center 单向门，category-popover 同源）──
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxH?: number } | null>(null);
  const [mode, setMode] = useState<"anchor" | "center">("anchor");
  const kbSeenRef = useRef(false);
  const fullHRef = useRef(0);
  const centerPlacedRef = useRef(false);
  const place = useCallback(
    (m: "anchor" | "center") => {
      const pop = popRef.current;
      if (!target) return;
      const w = pop?.offsetWidth ?? 224;
      const h = pop?.offsetHeight ?? 200;
      if (m === "center") centerPlacedRef.current = true;
      const vv = window.visualViewport;
      const vh = Math.round(vv?.height ?? window.innerHeight);
      const vw = Math.round(vv?.width ?? window.innerWidth);
      if (m === "center" || !target.anchor) {
        setPos({
          top: Math.max(8, vh - h - 12),
          left: Math.max(8, (vw - w) / 2),
          maxH: Math.min(vh - 20, Math.round(vh * 0.62)),
        });
        return;
      }
      const ar = target.anchor.getBoundingClientRect();
      const below = ar.bottom + 6;
      const top = below + h > vh - 8 ? Math.max(8, ar.top - h - 6) : below;
      const left = Math.min(Math.max(8, ar.left), Math.max(8, vw - w - 8));
      setPos({ top, left });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [target]
  );
  useLayoutEffect(() => {
    if (!target) return;
    setPos(null);
    setMode("anchor");
    kbSeenRef.current = false;
    centerPlacedRef.current = false;
    place("anchor");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  // 键盘联动：进 center（点输入框）→ 贴键盘上方；键盘收起 → 连带关窗
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!target) return;
    const vpH = () => Math.round(window.visualViewport?.height ?? window.innerHeight);
    const onResize = () => {
      const vh = vpH();
      if (modeRef.current !== "center") return place(modeRef.current);
      if (!kbSeenRef.current) {
        if (fullHRef.current - vh > 80) {
          kbSeenRef.current = true;
          place("center");
        }
        return;
      }
      if (vh >= fullHRef.current - 60) {
        window.setTimeout(() => {
          (document.activeElement as HTMLElement | null)?.blur?.();
          onCloseRef.current();
        }, 300);
        return;
      }
      place("center");
    };
    window.addEventListener("resize", onResize);
    window.visualViewport?.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.visualViewport?.removeEventListener("resize", onResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place]);
  // 浮窗自身尺寸跟随重放（列表增删/键盘确认后长高——底边钉回键盘上方）
  useEffect(() => {
    if (!target) return;
    const pop = popRef.current;
    if (!pop || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (modeRef.current === "center") {
        if (kbSeenRef.current || centerPlacedRef.current) place("center");
      } else {
        place("anchor");
      }
    });
    ro.observe(pop);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  if (!target) return null;

  /** 全员所在组（多选混合 = null，无勾选态）。 */
  const sharedGroup = (): string | null => {
    if (items.length === 0) return null;
    const first = todoGroupOf(items[0]);
    return items.every((it) => todoGroupOf(it) === first) ? first : null;
  };
  const current = sharedGroup();

  const closeWithIme = () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    onClose();
  };

  /** 新建（或重名归一）→ 归入 → 关窗。 */
  const submitNew = () => {
    const nm = normalizeGroupName(name);
    if (!nm) return;
    const id = onCreate(nm);
    if (!id) return;
    if (!createOnly) onAssign(id, nm);
    closeWithIme();
  };

  return (
    <>
      {/* 蒙层（点击外部关闭；不遮桌面右键——contextmenu 在蒙层上仍走关闭） */}
      <div
        className="fixed inset-0 z-40"
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) closeWithIme();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          closeWithIme();
        }}
      />
      <div
        ref={popRef}
        role="dialog"
        aria-label={t("board.groupPick")}
        style={pos ? { top: pos.top, left: pos.left, maxHeight: pos.maxH } : undefined}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submitNew();
          }
          if (e.key === "Escape") {
            e.preventDefault();
            closeWithIme();
          }
        }}
        className={
          "fixed z-50 flex w-60 flex-col overflow-hidden rounded-xl border bg-card p-1.5 shadow-2xl " +
          (pos ? "animate-in fade-in slide-in-from-1 duration-150" : "invisible")
        }
      >
        {!createOnly && (
          <div className="flex flex-col thin-sb overflow-y-auto">
            {defs.length === 0 && (
              <div className="px-2 py-3 text-center text-xs text-muted-foreground">
                {t("board.groupEmptyHint")}
              </div>
            )}
            {defs.map((d) => {
              const on = current === d.id;
              return (
                <div key={d.id} className="group/row flex items-center">
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      onAssign(d.id, d.name);
                      closeWithIme();
                    }}
                    className={cn(
                      "flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm transition-colors",
                      on ? "bg-muted font-medium" : "hover:bg-muted/60"
                    )}
                  >
                    <Check
                      className={cn("size-3.5 shrink-0 text-primary", !on && "opacity-0")}
                    />
                    <Layers className="size-3.5 shrink-0 text-muted-foreground/70" />
                    <span className="min-w-0 truncate">{d.name}</span>
                    <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground/70">
                      {counts.get(d.id) ?? 0}
                    </span>
                  </button>
                  {/* 解散（hover/触屏常显半透明——SharedGroups 组头同款）；确认
                      弹窗在 Main 侧 onDissolve 内统一 */}
                  <button
                    type="button"
                    aria-label={t("board.groupDissolve")}
                    title={t("board.groupDissolve")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDissolve(d);
                    }}
                    className={cn(
                      "shrink-0 rounded-md p-1 text-muted-foreground/60 transition-all hover:bg-muted hover:text-destructive",
                      IS_POINTER ? "opacity-0 group-hover/row:opacity-100" : "opacity-60"
                    )}
                  >
                    <FolderMinus className="size-3.5" />
                  </button>
                </div>
              );
            })}
            {current && (
              <button
                type="button"
                onClick={() => {
                  onAssign(null);
                  closeWithIme();
                }}
                className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted/60"
              >
                <FolderMinus className="size-3.5 shrink-0" />
                {t("board.groupLeave")}
              </button>
            )}
            <div className="mx-2 my-1 h-px bg-border" />
          </div>
        )}
        {/* 新建分组（输入即建；重名归一到既有组） */}
        <div className="flex items-center gap-1 p-1">
          <Input
            ref={inputRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onFocus={() => {
              // 触屏进 center（单向门——category-popover 同源坑：blur 回跳
              // 会吃掉按钮 click）；指针端保持锚定
              if (modeRef.current === "anchor" && !IS_POINTER) {
                fullHRef.current = Math.round(
                  window.visualViewport?.height ?? window.innerHeight
                );
                setMode("center");
                place("center");
              }
            }}
            placeholder={t("board.groupNew")}
            {...NO_IME_SUGGEST}
            className="h-8 text-sm"
          />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={t("board.groupNew")}
            title={t("board.groupNew")}
            onClick={submitNew}
            className="h-8 shrink-0 px-2"
          >
            <Plus className="size-4" />
          </Button>
        </div>
        {/* 目标预览（多选批量时确认面——单条省略） */}
        {!createOnly && items.length > 1 && (
          <div className="px-2 pb-1 text-[11px] text-muted-foreground/70">
            {t("board.groupTargets", { n: items.length })}
          </div>
        )}
        {!createOnly && items.length === 1 && (
          <div className="truncate px-2 pb-1 text-[11px] text-muted-foreground/70">
            {cardTitle(items[0]).slice(0, 40) || t("actions.untitled")}
          </div>
        )}
      </div>
    </>
  );
}
