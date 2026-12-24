// ─── 分类自动派发（2026-10-25 用户需求 collector_3fc495c1：Collector 输入经
//     jev 分类后自动派发到设备/会话执行）───
// 语义：条目**写入了分类**（jev 建议被确认 acceptAutoCat / 手动归类 / 保存
// 时带分类 / MCP 写 category）→ 按云端路由表（分类前缀 → 项目目录）自动
// 派发一个 cchive 会话到目标项目开跑。任务书 = 条目内容 + 完成回写指令
//（Agent 干完自己 update ai_note / resolve——与 @提及派活同一套回写约定）。
//
// 触发面 = **主窗 watcher**（仅桌面；Mac 常驻托盘即全天在线），模式照
// lib/auto-category.ts：live query 数据持续喂入、写前复核、失败冷却重试、
// online/WS-open 重扫。手机/web 只读不派发（无常驻进程，且派发是重操作）。
//
// 通道 = gw worker /api/agent-dispatch（复 2026-10-25 @agent 派活同链路，
// 见 lib/agent-dispatch.ts）——**2026-10-12 aiNote 里的「桌面 Rust 转
// 发 localhost cchive」不再需要**：webview 走同源 worker 无跨源限制，
// token 留 worker secret，桌面 Rust 零改动。
//
// 防爆闸（aiNote 2026-10-10/10-12 要求）：
//   - 用户确认开关 autoRunEnabled **默认关**（关 = 完全不触发、不写任何档）
//   - 只派未派过的：metadata.autoRun 去重记账（同分类派过即跳过；改到别的
//     有路由分类 = 新任务，可再派）
//   - 失败 10 分钟冷却重试，最多 5 次（永久失败不无限打通道）
//   - 同时在跑上限 3（「在跑」= 已派发未解决且 2h 内）
//   - 首次运行只记账不回溯存量；开关关着时水位照常推进（开启后只派新归类）
import { dispatchBrief } from "./dispatch-brief";
import { validExecution } from "../../shared/execution.mjs";
import { DEFAULT_EXECUTION, executionOf, type AgentExecution } from "@/lib/agent-execution";
import { db, type Item } from "@/lib/realtime";
import { isDesktop } from "@/lib/platform";
import { logDiag } from "@/lib/diag";
import { postAgentDispatch } from "@/lib/agent-dispatch";

// ── 路由表（settings 行 autoRunRoutes，云端跨端同步）──
export interface AutoRunRoute {
  execution?: AgentExecution;
  /** 分类路径前缀：等于或 `前缀/` 开头都命中（子类自动覆盖）。最长前缀优先。 */
  cat: string;
  /** 目标项目目录（远端视角 /home/<user>/projects/<项目>）。 */
  cwd: string;
  /** 目标设备别名（可空 = 本地优先：Mac 在线投 Mac，离线走 hong1）。 */
  device?: string;
}

/** worker 侧 cwd 白名单口径（web/worker/agent-dispatch.ts 同式）：只放
 *  /home/<user>/projects/ 下路径；dispatch 前本地先验，省一轮必败往返。 */
const CWD_RE = /^\/home\/[a-z0-9_-]+\/projects\/[\w.\-/]+$/;
export function autoRunCwdValid(cwd: string): boolean {
  if (!CWD_RE.test(cwd)) return false;
  try {
    const norm = new URL(`file://${cwd}`).pathname; // /../ 规范化
    return norm.startsWith("/home/") && norm.includes("/projects/") && !norm.includes("/..");
  } catch {
    return false;
  }
}
/** 路由行是否可用（UI 内联提示 + 派发过滤共用一处口径）。 */
export function autoRunRouteValid(r: AutoRunRoute): boolean {
  return validExecution(r.execution) && !!r.cat?.trim() && autoRunCwdValid(r.cwd ?? "");
}

const MIRROR = (k: string) => `collector:setting:${k}`;
function readMirror<T>(k: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(MIRROR(k));
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

/** 用户确认开关（默认**关**——自动派活是有外部副作用的动作，须显式开）。 */
export function autoRunEnabled(): boolean {
  return readMirror<boolean>("autoRunEnabled", false) === true;
}

/** 有效路由（去空、去非法目录——UI 里非法行红色提示，派发一律忽略）。 */
export function readAutoRunRoutes(): AutoRunRoute[] {
  const raw = readMirror<unknown>("autoRunRoutes", []);
  if (!Array.isArray(raw)) return [];
  const out: AutoRunRoute[] = [];
  for (const v of raw) {
    if (!v || typeof v !== "object") continue;
    const r = v as Record<string, unknown>;
    const cat = typeof r.cat === "string" ? r.cat.trim().replace(/^\/+|\/+$/g, "") : "";
    const cwd = typeof r.cwd === "string" ? r.cwd.trim() : "";
    const device = typeof r.device === "string" ? r.device.trim() : "";
    if (!validExecution(r.execution)) continue;
    const route: AutoRunRoute = { cat, cwd, ...(r.execution ? { execution: r.execution } : {}), ...(device ? { device } : {}) };
    if (autoRunRouteValid(route)) out.push(route);
  }
  return out;
}

/** 分类 → 路由（最长前缀优先：dev/collector 先于 dev）。 */
export function matchAutoRunRoute(
  routes: AutoRunRoute[],
  cat: string
): AutoRunRoute | null {
  let best: AutoRunRoute | null = null;
  for (const r of routes) {
    if (cat === r.cat || cat.startsWith(`${r.cat}/`)) {
      if (!best || r.cat.length > best.cat.length) best = r;
    }
  }
  return best;
}

// ── 记账 / 防爆参数 ──
export interface AutoRunRecord {
  execution?: AgentExecution;
  /** 派发时的分类（去重键：同分类派过即不再派；换分类可再派）。 */
  cat: string;
  /** 最近一次派发/失败时刻（失败冷却从这里算）。 */
  at: number;
  status: "dispatched" | "failed";
  cwd: string;
  device?: string;
  /** 成功回执（cchive 幂等键 + 落点）。 */
  key?: string;
  where?: string;
  /** 失败原因 / 累计尝试次数。 */
  error?: string;
  attempts?: number;
}

const SEEN_KEY = "collector:autoRun:seen";
/** sweep 防抖（live query 连续推送合并成一轮）。 */
const SWEEP_GAP = 10_000;
/** 失败冷却（aiNote「失败 10min 冷却重试」）。 */
const RETRY_COOLDOWN = 10 * 60_000;
/** 单条最多尝试次数（防把无效路由/坏通道打成死循环）。 */
const MAX_ATTEMPTS = 5;
/** 同时在跑上限（aiNote「并发上限 3」）。 */
const MAX_ACTIVE = 3;
/** 「在跑」口径：已派发未解决、且派发时刻在窗口内（超过视为陈旧不占位）。 */
const ACTIVE_WINDOW = 2 * 60 * 60_000;
/** 并发满时的补位复扫间隔。 */
const FULL_RESWEEP = 5 * 60_000;

let latest: Item[] = [];
let running = false;
let lastSweep = 0;
let inFlight = 0;
let timer: number | undefined;

/** 数据喂入（Main 每次 items/resolved/archived 变化调用）。 */
export function attachAutoRun(items: Item[]): void {
  latest = items;
  schedule(2500); // 等写落定（连录/批量写合并一轮）
}

function schedule(delay: number) {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void sweep(), delay);
}

function readSeen(): number | null {
  const raw = localStorage.getItem(SEEN_KEY);
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) ? n : null;
}
function writeSeen(n: number) {
  try {
    localStorage.setItem(SEEN_KEY, String(n));
  } catch {
    /* 隐私模式静默（退化为每轮重扫，幂等） */
  }
}

/** 归类时刻（水位判定用）：catOrigin.at 优先（manual/ai 归类都写），
 *  否则条目 updated_at（MCP/其他端只写 category 的路径）。 */
function catOriginAt(it: Item): number | null {
  const m = (it.metadata ?? {}) as { catOrigin?: { at?: unknown } };
  const at = m.catOrigin?.at;
  return typeof at === "number" ? at : null;
}
function catAt(it: Item): number {
  return catOriginAt(it) ?? it.updated_at ?? it.createdAt ?? 0;
}

function runOf(it: Item): AutoRunRecord | undefined {
  const m = (it.metadata ?? {}) as { autoRun?: unknown };
  const r = m.autoRun as AutoRunRecord | undefined;
  return r && typeof r === "object" ? r : undefined;
}

/** 本会话即时记账（派发 HTTP 往返 + 等 live query 回推之间有个窗口——
 *  SWEEP_GAP 10s 可能早于 metadata 回流，光看条目会重复派发/无视冷却）。
 *  取 mem 与条目档里较新的那条，两者都有时互相兜底。 */
const memRuns = new Map<string, AutoRunRecord>();
function effectiveRun(it: Item): AutoRunRecord | undefined {
  const m = memRuns.get(it.id);
  const r = runOf(it);
  if (!m) return r;
  if (!r) return m;
  return (m.at ?? 0) >= (r.at ?? 0) ? m : r;
}

/** 任务书：条目内容 + 完成回写指令（回写口径与 @提及派活一致——默认静默
 *  resolve，只有用户必须知道/必须做的才写备注；2026-10-30 collector_c8814412
 *  用户定案「没事儿不要写 AI 备注」推翻了旧的「必写工作总结」口径）。 */
// 任务书只给「活本身 + 回写指令」（2026-10-26 用户定案「派发任务的初始 prompt
// 不要带采集渠道，跟条目的处理、解决没关系的东西不要加」）：分类/路由/日期
// 这类元信息执行会话用不上，一并去掉。
function autoRunBrief(it: Item): string {
  return dispatchBrief([it], "自动派发");
}

/** 写回 metadata.autoRun（读-改-写保留其他键，只送 metadata 列——不碰内容/
 *  状态字段，与 autoCat 判档同模式）。 */
function writeRun(it: Item, rec: AutoRunRecord): void {
  memRuns.set(it.id, rec);
  db.transact(
    db.tx.items[it.id].update({
      metadata: { ...(it.metadata ?? {}), autoRun: rec },
    })
  );
}

/** 「@提及已派过活」判据（auto-run 不重复派）：派发记档带 key，或排队受理
 *  （queued——云端 agent 已收下、等 Mac 上线投递，此刻无 key；漏判它＝同一
 *  条目被两条路径各起一个会话，2026-11-26 collector_1b85f528）。只有乐观
 *  占位（无 key 无 queued）才不算派过。导出供 .cmp-test 实测（sweep 是定时
 *  触发的内部流程，判据单独断言）。 */
export function agentDispatchMarked(meta: unknown): boolean {
  const d = (meta as { agentDispatch?: { key?: unknown; queued?: unknown } } | undefined)?.agentDispatch;
  return !!d && (!!d.key || d.queued === true);
}

async function sweep(): Promise<void> {
  // 仅桌面主窗派发（Android/web 无常驻进程；快速窗口不挂此 watcher）
  if (!isDesktop || running) return;
  const now = Date.now();
  // 防抖窗内不扫，但要**补排**剩余时长的扫——否则本次变化之后没有新的
  // 数据推送时（唯一一次归类）这一轮就永远丢了（auto-category 没补排，
  // 靠后续推送兜；派发是外部副作用，宁可多排一轮）
  if (now - lastSweep < SWEEP_GAP) {
    schedule(SWEEP_GAP - (now - lastSweep) + 50);
    return;
  }
  lastSweep = now;
  const seen = readSeen();
  if (seen === null) {
    writeSeen(now); // 首次运行：只记账不回溯存量
    return;
  }
  const routes = readAutoRunRoutes();
  if (!autoRunEnabled() || routes.length === 0) {
    writeSeen(now); // 关着也推水位：开启后只派开启之后归类的条目
    return;
  }
  running = true;
  let failed = false;
  let capped = false;
  /** 冷却中失败条目的最早可重试时刻（本轮结束按它补排唤醒——否则
   *  `ensureAutoRun` 的短定时器会盖掉失败时排的 10 分钟长定时器，而冷却
   *  检查又跳过 → 永远不再重试）。 */
  let nextRetry = Number.POSITIVE_INFINITY;
  try {
    const active =
      inFlight +
      latest.filter((it) => {
        const r = effectiveRun(it);
        return !it.resolved && r?.status === "dispatched" && now - (r.at ?? 0) < ACTIVE_WINDOW;
      }).length;
    let slots = Math.max(0, MAX_ACTIVE - active);
    const cand = latest
      .filter(
        (it) =>
          !it.resolved &&
          !it.archived &&
          !!it.category &&
          // 批量导入不自动派活（与 auto-category 同口径：一次导入几十条会把
          // 通道和并发名额打满，导入的活由用户手动分拣）
          it.source !== "import" &&
          // 已经 @提及 派过活的不重复派（显式目标优先——两条路径同时挂会
          // 给同一条目起两个会话）
          !it.shareToUid?.startsWith("agent:") && !agentDispatchMarked(it.metadata) &&
          !it.metadata?.directFailed &&
          !!matchAutoRunRoute(routes, it.category)
      )
      .sort((a, b) => catAt(a) - catAt(b)); // 先归类的先派
    for (const it of cand) {
      const route = matchAutoRunRoute(routes, it.category!);
      if (!route) continue;
      const run = effectiveRun(it);
      // 失败重试独立于水位（水位已推进；冷却中/超次数则跳过）
      const retry =
        run?.status === "failed" &&
        (run.attempts ?? 0) < MAX_ATTEMPTS &&
        now - (run.at ?? 0) >= RETRY_COOLDOWN;
      if (run?.status === "failed" && (run.attempts ?? 0) < MAX_ATTEMPTS) {
        const due = (run.at ?? 0) + RETRY_COOLDOWN;
        if (due > now && due < nextRetry) nextRetry = due;
      }
      // 归类时刻水位管「首次派发」；已派发条目另走三态：
      //   - 同分类且没重新归入 → 去重跳过（dedupe）
      //   - 重新归入同分类（catOrigin.at 晚于上次派发）→ 重派（**不看水位**：
      //     中间若有别的数据变化把水位推过 catOrigin.at，看水位就永久漏派）
      //   - 换到另一个有路由的分类 → 按水位当新任务
      // MCP 直接写 category 的条目没有 catOrigin → 同分类恒按「只派一次」保守
      const sameCat = run?.status === "dispatched" && run.cat === it.category;
      const reassigned = sameCat && (catOriginAt(it) ?? 0) > (run.at ?? 0);
      const fresh = run?.status !== "dispatched" && catAt(it) > seen;
      const newCat = run?.status === "dispatched" && !sameCat && catAt(it) > seen;
      if (!retry && !reassigned && !fresh && !newCat) continue;
      // 写前复核最新快照（用户可能刚改分类/归档/解决）
      const cur = latest.find((x) => x.id === it.id);
      if (!cur || cur.resolved || cur.archived || cur.category !== it.category || cur.shareToUid?.startsWith("agent:") || agentDispatchMarked(cur.metadata) || cur.metadata?.directFailed) continue;
      if (slots <= 0) {
        capped = true;
        break;
      }
      slots--;
      inFlight++;
      try {
        const execution = executionOf(cur.metadata) ?? route.execution ?? DEFAULT_EXECUTION;
        const res = await postAgentDispatch({
          execution,
          cwd: route.cwd,
          text: autoRunBrief(cur),
          ...(route.device ? { device: route.device } : {}),
        });
        // 往返期间条目可能被删（写回会 upsert 复活——只对仍存在的行记账）
        const still = latest.find((x) => x.id === cur.id);
        if (still)
          writeRun(still, {
            cat: cur.category!,
            at: Date.now(),
            status: "dispatched",
            cwd: route.cwd,
            ...(route.device ? { device: route.device } : {}),
            execution,
            key: res.key,
            where: res.where,
            attempts: (run?.attempts ?? 0) + 1,
          });
        logDiag(
          "auto-run",
          `已派发 ${cur.id}（分类「${cur.category}」→ ${route.cwd}${route.device ? ` @${route.device}` : ""}，落点 ${res.where || "?"}）`
        );
      } catch (e) {
        failed = true;
        const still = latest.find((x) => x.id === cur.id);
        if (still)
          writeRun(still, {
            cat: cur.category!,
            at: Date.now(),
            status: "failed",
            cwd: route.cwd,
            ...(route.device ? { device: route.device } : {}),
            error: (e instanceof Error ? e.message : String(e)).slice(0, 160),
            attempts: (run?.attempts ?? 0) + 1,
          });
        logDiag(
          "auto-run",
          `派发失败 ${cur.id}：${e instanceof Error ? e.message : String(e)}（10 分钟后重试）`,
          "warn"
        );
      } finally {
        inFlight--;
      }
    }
    // 本轮没有失败/未满额时，也要为「冷却中」的条目补排一次唤醒
    const wakeAt = Math.min(
      failed ? Date.now() + RETRY_COOLDOWN : Number.POSITIVE_INFINITY,
      capped ? Date.now() + FULL_RESWEEP : Number.POSITIVE_INFINITY,
      nextRetry
    );
    if (Number.isFinite(wakeAt)) schedule(Math.max(1000, wakeAt - Date.now()) + 50);
  } finally {
    running = false;
    // 水位推到 sweep 开始时刻：失败条目靠 autoRun.status/attempts 独立重试，
    // 不依赖水位（否则一次失败会让水位卡死或误跳过同轮新条目）
    writeSeen(now);
  }
}

/** 网络恢复/连接建立续跑（离线期间归类/派发失败的条目补派）。 */
export function ensureAutoRun(): void {
  schedule(1500);
}
