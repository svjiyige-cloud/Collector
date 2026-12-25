// ─── Jev 自动归类（2026-10-06，用户需求 539d4e66）───
// 新增条目由后台判断模型挑分类：换票 worker 的 /api/classify 代理 OpenRouter
// Decisions API（Jev = TypeSafe 的 System One 判断模型——不生成文本、只在
// 预设选项里做带置信度的选择，正合适「归类」）。匹配度高（≥0.65）才写回，
// 没啥匹配留收集箱——**不硬分**（选项里显式给了 __inbox__，词表外/低置信
// 一律 null）。
//
// 触发面 = 主窗 watcher（Main 挂载，见 use-data-backfills）：任何端写入
//（quick 小窗 / Android 浮层 / MCP / 他设备）经 live query 推到主窗统一
// 分类，写入端零感知、离线保存不受阻（分类是事后异步增强）。候选 =
// createdAt > lastSeen 的未分类条目（每设备各自记账 localStorage；首次运行
// 只记账不回溯——「对新增条目」，不清洗存量inbox）。网络失败不推进
// lastSeen，恢复事件重试。批量导入不打 API（逐条太狠，导入走人工分拣）。
import { db, type Item } from "@/lib/realtime";
import { GW_URL } from "@/lib/relay";
import { ticketEndpoint } from "@/lib/relay";
import { logDiag, fetchFailHint } from "@/lib/diag";
import { readCatDescs } from "@/lib/category-descriptions";
import { gwToken } from "@/lib/platform-auth";

const SEEN_KEY = "collector:autoCat:lastSeen";
/** 置信度门槛（Jev choice 的 confidence = 分布集中度）：低于它不归类
 *  （2026-10-06 用户定调 0.85——宁缺毋滥，存疑一律留收集箱）。
 *  2026-10-07 改云端偏好可调（settings autoCatThreshold，设置「AI 归类」
 *  组 chips——读 useSetting 镜像，Main 哑订阅焐热同 autoCat）。 */
const THRESHOLD_DEFAULT = 0.85;
function autoCatThreshold(): number {
  try {
    const v = JSON.parse(localStorage.getItem("collector:setting:autoCatThreshold") ?? "");
    return [0.7, 0.8, 0.85, 0.9, 0.95].includes(v) ? v : THRESHOLD_DEFAULT;
  } catch {
    return THRESHOLD_DEFAULT;
  }
}
/** 两次 sweep 最小间隔（live query 连续推送防抖）。 */
const SWEEP_GAP = 10_000;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** 开关（读 useSetting 的 localStorage 镜像，默认开——用户点名要的功能）。 */
export function autoCatEnabled(): boolean {
  try {
    const raw = localStorage.getItem("collector:setting:autoCat");
    return raw === null ? true : JSON.parse(raw) === true;
  } catch {
    return true;
  }
}

/** 词表（全路径，含子类——路径自解释层级）。 */
let cats: string[] = [];
/** 最新全量条目（写回前复核「是否仍无分类」用，持续喂新）。 */
let latest: Item[] = [];
let running = false;
let lastSweep = 0;
let timer: number | undefined;

/** 数据/词表喂入（Main 每次 items/categories 变化调用）。 */
export function attachAutoCategory(items: Item[], categories: string[]): void {
  latest = items;
  cats = categories;
  schedule(2500); // 稍等落定再扫：连录/批量写场景合并成一轮
}

function schedule(delay: number) {
  if (!autoCatEnabled()) return;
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
  } catch {}
}

async function sweep(): Promise<void> {
  if (running || !autoCatEnabled()) return;
  const now = Date.now();
  if (now - lastSweep < SWEEP_GAP) return;
  lastSweep = now;
  const seen = readSeen();
  if (seen === null) {
    // 首次运行：只记账不回溯存量
    writeSeen(now);
    return;
  }
  if (cats.length === 0) {
    writeSeen(now); // 没有词表：无可归类，推进水位防积压
    return;
  }
  running = true;
  try {
    const todo = latest.filter(
      (it) =>
        !it.category &&
        // 待审查中的不再重复判断（等用户确认/忽略）
        !(it.metadata as { autoCat?: { pending?: boolean } } | undefined)?.autoCat
          ?.pending &&
        typeof it.body === "string" &&
        (it.createdAt ?? 0) > seen &&
        it.source !== "import" &&
        ((it.title ?? "") + it.body).trim().length > 0
    );
    for (const it of todo) {
      const cur = latest.find((x) => x.id === it.id);
      if (!cur || cur.category) continue; // 已被手动归类/已删
      let res: { category: string | null; confidence: number; ms?: number };
      const t0 = performance.now();
      try {
        res = await classify(cur);
        res.ms = Math.round(performance.now() - t0);
      } catch (e) {
        // 网络层失败：不推进 lastSeen，本条留到下次事件重试；停本轮。
        // TypeError（Failed to fetch）追同源 GET 归因——服务端异常被 CORS
        // 屏蔽与断网同表象（2026-10-25 gw 500 事故教训，勿再裸报）
        const msg = e instanceof Error ? e.message : String(e);
        const hint =
          e instanceof TypeError
            ? ` ${await fetchFailHint(GW_URL ? ticketEndpoint(GW_URL) : "")}`
            : "";
        logDiag("auto-cat", `classify 失败：${msg}${hint}`, "warn");
        return;
      }
      const still = latest.find((x) => x.id === it.id);
      if (!still || still.category) continue; // 写回前复核：用户已手动归类/已删
      // 归类记录（2026-10-06 用户需求「留下记录随时查看」）：每次判断都写
      // 条目 metadata.autoCat（云端跨端持久——分类发生在哪台设备，任何端都
      // 能查；成功与留收集箱都记；ms = 模型处理耗时，2026-10-06 用户要求
      // 「每次调用记录」带耗时）。spread 保留 metadata 其他键（dueAt/
      // dismissededBy 等），编辑保存只送内容字段不会洗掉它
      //
      // 2026-10-07 用户需求「AI 归类后先不要立即放进对应分类，加 pending
      // 审查状态」：高置信不再直接写 category，改写 autoCat.pending=true
      // 留在收集箱（条目置顶 + 卡片上确认/忽略，见 actions.ts 的
      // acceptAutoCat/dismissAutoCat）；用户确认后才真正归入。
      const mark: {
        cat: string | null;
        conf: number;
        at: number;
        ms?: number;
        pending?: boolean;
      } = {
        cat: null as string | null,
        conf: round2(res.confidence),
        at: Date.now(),
        ms: res.ms,
      };
      if (res.category && res.confidence >= autoCatThreshold() && cats.includes(res.category)) {
        mark.cat = res.category;
        mark.pending = true; // 待审查（不写 category/catOrigin——确认时写）
      }
      db.transact(
        db.tx.items[it.id].update({
          metadata: { ...(still.metadata ?? {}), autoCat: mark },
        })
      );
    }
    // 水位推到 sweep **开始**时刻（now 在顶部取）：sweep 进行中新建的条目
    // createdAt 更大，天然留待下一轮；不用 todo[0].createdAt——他端时钟偏移
    // 打出的未来时间戳会把水位推过本机新建的条目（永久跳过）
    writeSeen(now);
  } finally {
    running = false;
  }
}

async function classify(
  it: Item
): Promise<{ category: string | null; confidence: number; ms?: number }> {
  // 分类描述随词表发给 jev（分类描述）：criteria 里有意图特征，
  // 「生意」这类自定义分类才分得动（镜像读——Main 的 useSetting 焐热）
  const descs = readCatDescs();
  const descriptions: Record<string, string> = {};
  for (const c of cats) {
    const d = descs[c];
    if (d?.text) descriptions[c] = d.text.slice(0, 300);
  }
  return classifyItem(it, cats, descriptions);
}

/** 单条目的 classify 调用（导出供交叉验证复用——2026-10-06 用户需求：
 *  拿学到的描述验证已分类条目，误分类自主纠正）。 */
export async function classifyItem(
  it: Item,
  catList: string[],
  descriptions: Record<string, string>
): Promise<{ category: string | null; confidence: number }> {
  const token = gwToken();
  const base = GW_URL ? ticketEndpoint(GW_URL) : "";
  const url = base ? `${base}/api/classify` : "/api/classify";
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      title: it.title ?? "",
      excerpt: (it.body ?? "").slice(0, 1200),
      categories: catList,
      ...(Object.keys(descriptions).length > 0 ? { descriptions } : {}),
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as { category: string | null; confidence: number };
}

/** 网络恢复/连接建立续跑（断网窗口的候选不丢——lastSeen 未推进）。 */
export function ensureAutoCategory(): void {
  schedule(1500);
}
