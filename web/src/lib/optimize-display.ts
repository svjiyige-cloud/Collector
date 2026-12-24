import { tCurrent } from "@unified-service/i18n";
/**
 * AI 卡片结构优化（2026-10-25 collector_160f5769 用户需求「允许右键菜单，
 * 让 AI 对此项进行结构优化，让它在卡片上展示的更好，一眼就能看清这个条目
 * 是干啥的」）——前端调用链：
 *
 *   右键/长按 → 本文件 optimizeDisplay → gw worker `POST /api/optimize`
 *   （chat completions 生成 display JSON，key 不出 Worker）
 *   → 校验归一（lib/card-display）→ 写回 metadata.display（只送 metadata
 *   列，原文 title/body 一个字都不动——卡片渲染与原始输入解耦）。
 *
 * 断网/失败不阻塞：不排队、不重试，toast 报错用户再点一次即可（AI 排版
 * 是增强不是记录，离线优先原则针对的是用户输入不丢）。写入本身走
 * db.transact（断网时由 SDK 队列兜底——但走到写入意味着刚联网成功过）。
 */
import { toast } from "sonner";
import { db, type Item } from "@/lib/realtime";
import { GW_URL, ticketEndpoint } from "@/lib/relay";
import { gwToken } from "@/lib/platform-auth";
import { cardTitle } from "@/lib/cards";
import { displayOf, sanitizeDisplay, type DisplaySpec } from "@/lib/card-display";
import { fetchFailHint, logDiag } from "@/lib/diag";

/** 排版目标只需要这几个字段（卡片层的窄化 item 类型可直接传入）。 */
type DisplayItem = Pick<Item, "id" | "title" | "body" | "metadata">;

/** gw 基址（中转开关感知；dev 空串走 vite proxy → gw-server.mjs）。 */
const gwBase = () => (GW_URL ? ticketEndpoint(GW_URL) : "");

/** 写 display（null = 删除键）：读-改-写保留 metadata 其他键，只送
 *  metadata 列——不碰内容/状态字段（与其他动作同模式）。
 *  prev（2026-11-02 collector_7f610be5 用户需求「AI 结构优化后，要允许撤销」）：
 *  优化前的 display 快照随写落 `metadata.displayPrev`（**显式 null 也写**——
 *  null = 优化前无排版，与「键不存在 = 旧数据无快照」区分）——toast 的
 *  6 秒撤销窗口一晃而过，错过也随时可从菜单「撤销 AI 排版」恢复。 */
function writeDisplay(
  item: DisplayItem,
  spec: DisplaySpec | null,
  prev?: DisplaySpec | null,
): void {
  const meta = { ...(item.metadata ?? {}) } as Record<string, unknown>;
  if (spec) meta.display = spec;
  else delete meta.display;
  if (prev !== undefined) meta.displayPrev = prev;
  db.transact(db.tx.items[item.id].update({ metadata: meta }));
}

/** 是否带优化前快照（菜单「撤销 AI 排版」的 gate；键在 = 快照在）。 */
export const hasDisplayPrev = (metadata: unknown): boolean =>
  "displayPrev" in ((metadata as Record<string, unknown> | null | undefined) ?? {});

/** 撤销 AI 排版（菜单入口 + toast 撤销共用）：恢复优化前快照（null 即回
 *  默认渲染），清快照键（撤销一次性——恢复完 prev 已成现状，再优化重记）。 */
export function undoAiDisplay(item: DisplayItem): void {
  const meta = { ...(item.metadata ?? {}) } as Record<string, unknown>;
  if (!("displayPrev" in meta)) return;
  const prev = sanitizeDisplay(meta.displayPrev);
  if (prev) meta.display = prev;
  else delete meta.display;
  delete meta.displayPrev;
  db.transact(db.tx.items[item.id].update({ metadata: meta }));
  toast.success(tCurrent("ui.unformatted"));
}

/** 生成并应用 AI 排版。prev = 应用前的 display（toast 撤销恢复用）。 */
export async function optimizeDisplay(item: DisplayItem): Promise<void> {
  const title = cardTitle(item).slice(0, 200);
  const body = (item.body ?? "").slice(0, 8000);
  if (!title.trim() && !body.trim()) {
    toast.error(tCurrent("ui.empty"));
    return;
  }
  const prev = displayOf(item.metadata);
  const base = gwBase();
  const tid = toast.loading(tCurrent("ui.formatting"));
  const t0 = Date.now();
  try {
    const token = gwToken();
    const res = await fetch(`${base}/api/optimize`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ title, body }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    const data = (await res.json()) as { display?: unknown; model?: string };
    const spec = sanitizeDisplay(data.display);
    if (!spec) throw new Error(tCurrent("ui.noFormat"));
    writeDisplay(
      item,
      {
        ...spec,
        at: Date.now(),
        ...(typeof data.model === "string" && data.model ? { model: data.model } : {}),
      },
      prev, // 优化前快照随写（collector_7f610be5：错过 toast 也能从菜单撤销）
    );
    logDiag("optimize", `${item.id} ok ${Date.now() - t0}ms`);
    toast.dismiss(tid);
    toast.success(tCurrent("ui.formatted"), {
      description: cardTitle(item).slice(0, 40) || undefined,
      // 闭包 item.metadata 是优化前快照（无 display/displayPrev 键）——spread
      // 后写 display=prev 恰好把 displayPrev 也清掉，与 undoAiDisplay 殊途同归
      action: { label: tCurrent("actions.undo"), onClick: () => writeDisplay(item, prev) },
      duration: 6000,
    });
  } catch (e) {
    logDiag("optimize", `${item.id} failed: ${String(e)}`, "warn");
    // 服务端异常被 CORS 吞成 TypeError 的甄别（diag.ts 同款，2026-10-07 定）
    const hint = e instanceof TypeError ? ` ${await fetchFailHint(base)}` : "";
    toast.dismiss(tid);
    toast.error(
      tCurrent("ui.formatFailed", { msg: (e instanceof Error ? e.message : String(e)) + hint })
    );
  }
}

/** 清除 AI 排版（右键/长按菜单）——删 metadata.display，卡片回默认渲染。
 *  displayPrev 存在的场合菜单走「撤销 AI 排版」（undoAiDisplay），这里只在
 *  旧数据（无快照）路径被调；顺手清快照键（有则清，幂等无害）。 */
export function clearDisplay(item: DisplayItem): void {
  if (!displayOf(item.metadata) && !hasDisplayPrev(item.metadata)) return;
  const meta = { ...(item.metadata ?? {}) } as Record<string, unknown>;
  delete meta.display;
  delete meta.displayPrev;
  db.transact(db.tx.items[item.id].update({ metadata: meta }));
  toast.success(tCurrent("ui.resetFormat"));
}
