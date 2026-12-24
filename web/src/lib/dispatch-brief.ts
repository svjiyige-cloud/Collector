import type { Item } from "./realtime";

type BriefItem = Pick<Item, "id" | "title" | "body">;

export function existingProject(name: string): string {
  return `核对 Mac 项目 ~/.p/projects/${name}，遵循 AGENTS.md、CLAUDE.md。空项目先初始化，实现后自测并小步提交。`;
}

// 保留任务来源标识供 CCHive 识别。为重读和回写指令预留通道长度。
export function dispatchBrief(items: BriefItem[], source: string, scene = ""): string {
  const ids = JSON.stringify(items.map((it) => it.id));
  const rules = [
    `【任务来源】Collector ${source}。先用 search_items ids:${ids} 读取最新需求。`,
    scene,
    "验证后用 resolve_items 只完成已交付的 ids。仅剩用户真机确认时，构建通过即可。离线未同步的条目暂跳过。",
    "默认静默完成。重大变化、风险或用户追问的原因才写 ai_note。所有来源的条目均可写备注。",
    "缺少必要输入或决定时保留领取，用 add_items notice:true 说明卡点，不重复写备注。",
  ].filter(Boolean).join("\n");
  const batch = items.length > 1;
  const cap = Math.min(6200, 8000 - rules.length - 8);
  let remaining = cap;
  const parts = items.map((it, i) => {
    const text = [batch && `[${it.id}]`, it.title, it.body].filter(Boolean).join("\n");
    const limit = Math.max(0, Math.floor(remaining / (items.length - i)) - 2);
    const part = text.length > limit ? text.slice(0, Math.max(0, limit - 1)) + "…" : text;
    remaining -= part.length + 2;
    return part;
  });
  return `${parts.join("\n\n")}\n\n---\n${rules}`;
}
