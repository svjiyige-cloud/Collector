// ─── 「下一步指令」草稿持久化（2026-12-13 collector_eaa96948 用户实锤
//     「我在下一步指令那边输入还没发送的文本必须保存下来！现在弹窗关掉
//     就没了，害我又要重输！」）───
// 根因：NoticeContinueRow 的草稿是组件 state，而通知中心面板用 openList
// 快照挂载卡片——弹窗一关整棵子树卸载，textarea 里的半截文本随之蒸发。
// 修法：草稿落 localStorage（「仅本机状态进 localStorage」纪律——草稿是
// 典型本机临时态，不同步多端），弹窗重开/刷新/重启都从这儿恢复，并且
// 带草稿的输入行默认展开（NoticeActionRow 的 contOpen 初值，用户重开
// 一眼看到自己的字还在，不用翻 chip）。
// 容量纪律：单 key 存 Map（itemId → {text, at}），LRU 淘汰——总量超上限
// 按 at 淘最旧的（通知条目本身会消失，草稿不清理也不会被读到，靠 LRU
// 兜底防无限积累）；发送成功/清空输入即摘除。纯同步 API：真源在
// NoticeContinueRow 的 state，这里只做 init 读 + onChange 落盘，不需要
// 跨组件实时跟随（每条通知一张卡，无同源第二消费者）。
import { executionOf, type AgentExecution } from "@/lib/agent-execution";

const KEY = "collector:notice-continue-draft";
/** 最多保留的草稿条数（LRU 上限）。 */
const MAX_DRAFTS = 20;

interface DraftRow {
  text: string;
  customer?: string;
  agentExecution?: AgentExecution;
  /** 最近写入时间（LRU 依据）。 */
  at: number;
  unconfirmed?: boolean;
}

function readAll(): Record<string, DraftRow> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** 只恢复当前草稿的显式选择。 */
export function noticeContinueDraftOf(itemId: string) {
  const row = readAll()[itemId];
  const execution = executionOf(row);
  return {
    text: typeof row?.text === "string" ? row.text : "",
    customer: typeof row?.customer === "string" ? row.customer : "",
    execution,
    unconfirmed: row?.unconfirmed === true,
  };
}

/** 写/清草稿（text 为空 = 摘除该条）。 */
export function saveNoticeContinueDraft(itemId: string, text: string, agentExecution?: AgentExecution, unconfirmed = false, customer = ""): void {
  const map = readAll();
  if (!text && !customer) {
    if (!(itemId in map)) return;
    delete map[itemId];
  } else {
    map[itemId] = { text, customer, agentExecution, unconfirmed, at: Date.now() };
  }
  try {
    const keys = Object.keys(map);
    if (keys.length === 0) {
      localStorage.removeItem(KEY);
    } else {
      // LRU：超上限按 at 淘最旧
      if (keys.length > MAX_DRAFTS) {
        keys
          .sort((a, b) => (map[a]!.at ?? 0) - (map[b]!.at ?? 0))
          .slice(0, keys.length - MAX_DRAFTS)
          .forEach((k) => delete map[k]);
      }
      localStorage.setItem(KEY, JSON.stringify(map));
    }
  } catch {
    // 配额满/隐私模式等——草稿是尽力而为的增强，失败静默
  }
}

/** 有草稿判定（NoticeActionRow 的 contOpen 初值——重开弹窗自动展开）。 */
export function hasNoticeContinueDraft(itemId: string): boolean {
  const row = readAll()[itemId];
  return !!(row?.text || row?.customer);
}
