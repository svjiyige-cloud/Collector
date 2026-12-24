// ─── 待办视图自定义分组（2026-11-20 collector_4b5d5f73 用户需求「待办页
//    这边允许新建分组，然后那个文件夹图标就改成归到某个分组」）：待办页
//    的用户自建分组——定义存 settings（个人偏好云端同步，行键 todoGroups），
//    组员挂条目 metadata.todoGroup = <组 id>（单值互斥，同 category 口径）。
//    与「今日执行」（metadata.todayAt，跨午夜自然出组）互斥：条目同一时刻
//    只属于一个待办分组位——归组清 todayAt、进今日清 todoGroup（写入侧
//    actions.ts 的 setTodoGroup / setTodayExec 对向维护）。本文件只放纯函数
//    （判定/清洗/id 生成），写入动作在 features/items/actions.ts（toast +
//    撤销文化同 setTodayExec）。───
import type { Item } from "@/lib/realtime";

/** 分组定义（settings 行 todoGroups 的元素形态）。 */
export interface TodoGroupDef {
  id: string;
  name: string;
  /** 创建时刻（排序稳定键——组序按创建先后，不随词表重排跳动）。 */
  at: number;
}

/** settings 值清洗：非数组/坏元素过滤，名字归一去重（同名的后到者丢弃，
 * 保定义序稳定）。读侧单点——useSetting 直出的值经此函数再消费。 */
export function sanitizeTodoGroups(raw: unknown): TodoGroupDef[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: TodoGroupDef[] = [];
  for (const el of raw) {
    if (!el || typeof el !== "object") continue;
    const { id, name, at } = el as Record<string, unknown>;
    if (typeof id !== "string" || !id) continue;
    const nm = normalizeGroupName(typeof name === "string" ? name : "");
    if (!nm || seen.has(nm)) continue;
    seen.add(nm);
    out.push({ id, name: nm, at: typeof at === "number" && at > 0 ? at : 0 });
  }
  return out;
}

/** 组名归一：首尾空白 + 连续空白折叠为单空格，封顶 24 字（分组名是行内
 * 小标题，超长截断显示——存侧就收口，词表不进长句）。 */
export function normalizeGroupName(s: string): string {
  return s.replace(/\s+/g, " ").trim().slice(0, 24);
}

/** 新组 id：6 位 base62（与条目短 id 同风格；组员键挂 metadata，不需要
 * 全局唯一到收藏级——同账户词表内不撞即可）。 */
export function newTodoGroupId(): string {
  const abc = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < 6; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s;
}

/** 条目所在分组 id（metadata.todoGroup；坏值/空串 = 无分组）。 */
export function todoGroupOf(it: Pick<Item, "metadata">): string | null {
  const g = (it.metadata as { todoGroup?: unknown } | null | undefined)?.todoGroup;
  return typeof g === "string" && g ? g : null;
}

/** 按分组定义把待办池切桶（渲染侧单点）：返回 [定义, 组员] 序列，组序 =
 * 定义序；组员 = 池内 todoGroup 命中该组且不在今日执行组（今日优先，
 * excludes 传今日组员 id 集）——孤儿键（组已删/设置同步滞后）不计入，
 * 条目回落主瀑布流，metadata 残键无害。 */
export function bucketTodoGroups(
  pool: Item[],
  defs: TodoGroupDef[],
  excludes: Set<string>
): { def: TodoGroupDef; items: Item[] }[] {
  if (defs.length === 0) return [];
  const byId = new Map(defs.map((d) => [d.id, [] as Item[]]));
  for (const it of pool) {
    if (excludes.has(it.id)) continue;
    const gid = todoGroupOf(it);
    if (!gid) continue;
    byId.get(gid)?.push(it);
  }
  return defs.map((def) => ({ def, items: byId.get(def.id) ?? [] }));
}
