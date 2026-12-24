// ─── 疑问条目 AI 问询（2026-10-06 用户需求）───
// 归入「疑问」分类的条目由后台自动调 worker /api/ask（OpenRouter chat
// completions 代理）问询并记录到条目 metadata.ask，可随时查看/标记解决；
// 支持追问（带历史上下文）。触发面 = 主窗 watcher（use-item-ask 挂 Main）：
// 任何端归类经 live query 推到主窗统一问询，写入端零感知、离线不受阻。
// 断网失败条目留冷却（内存），online/WS-open 重扫。
// 默认**不联网**（2026-10-27 collector_05fa4c36 用户定案「疑问不要默认联网
// 处理，除非我在分类的时候指定」，推翻 2026-10-26 collector_7c1d950e 的
// 默认联网）：归类进疑问时各端弹一次「联网搜索」选择（默认选中不联网），
// 结果存 metadata.askOpts，watcher 按条目留档发请求；没留档 = 不联网。
import { db, type Item } from "@/lib/realtime";
import { GW_URL } from "@/lib/relay";
import { ticketEndpoint } from "@/lib/relay";
import { logDiag, fetchFailHint } from "@/lib/diag";
import { gwFreshToken } from "@/lib/platform-auth";
import { QUESTION_CAT } from "@/lib/cats";
import { currentLocale } from "@/i18n";

/** 触发自动问询的分类名（magic：用户把条目归到这里即触发）。锚定系统分类
 * 常量（cats.ts 的 QUESTION_CAT——同值两常量此前各写字面量，quick-parse
 * 纯函数层只引 cats，2026-10-27 `/疑问 联网` 参数语法接入时锁同源）。 */
export const ASK_CATEGORY = QUESTION_CAT;

/** 问答轮次（q = 该轮问题，a = AI 回答，think = 思考过程留档，
 *  search = 该轮联网搜索（2026-10-24 collector_a2bf4401「AI 解答要能
 *  搜索」：请求带 search=true 时 worker 前置 DeepSeek Search API 注入
 *  搜索结果——标记按请求开关记，搜索失败降级不区分。2026-10-27
 *  collector_05fa4c36 起默认不联网：自动首答看 metadata.askOpts（分类时
 *  选），面板开关默认同样取条目留档）。 */
export interface AskRound {
  q: string;
  a: string;
  at: number;
  ms?: number;
  model?: string;
  think?: string;
  search?: boolean;
}

/** 条目上的答疑档案（metadata.ask）。 */
export interface AskMeta {
  rounds: AskRound[];
}

/** 归入「疑问」时的联网选择（metadata.askOpts，2026-10-27 collector_05fa4c36）：
 *  用户「不要默认联网，除非我在分类的时候指定」——分类浮窗/快录面板在归入
 *  疑问时提示一次（默认选中不联网），选择随条目留档，watcher 照此发请求。
 *  与 ask 档案分开存：档案是问答内容，这个是**意图**（档案删空/重问仍有效）。 */
export interface AskOpts {
  search: boolean;
  at?: number;
}

/** 读条目的联网选择（脏数据防御：非对象/缺键一律 null）。 */
export function readAskOpts(
  it: { metadata?: unknown } | null | undefined
): AskOpts | null {
  const o = (it?.metadata as { askOpts?: unknown } | undefined)?.askOpts as
    | { search?: unknown; at?: unknown }
    | undefined;
  if (!o || typeof o !== "object") return null;
  return {
    search: o.search === true,
    ...(typeof o.at === "number" ? { at: o.at } : {}),
  };
}

/** 自动问询是否联网：只认显式 true（缺省/脏数据 = 不联网，2026-10-27 定案）。 */
export function askSearchOf(it: { metadata?: unknown } | null | undefined): boolean {
  return readAskOpts(it)?.search === true;
}

/** 疑问自动处理总开关（云端偏好 askAuto，2026-11-04 collector_8b001a95 用户
 *  需求「疑问要允许不处理，可以在设置中关闭」——有些疑问用户想拿去别处问
 *  （比如 ChatGPT），个人偏好不同）。**默认开**（保持既有自动问询现状），
 *  关 = watcher/quick 即时问询都不跑，条目静默归入疑问分类等用户自己处理
 *  （Q&A 面板手动「立即问一下」不受影响——那是用户显式操作）。
 *  读法与 lib/auto-category 的 autoCatEnabled 同款：live 端 useSetting 写
 *  时双写 localStorage 镜像（quick 被动窗自己也维护镜像），watcher 纯函数
 *  读镜像即可，脏数据防御缺省回落开。 */
export function askAutoEnabled(): boolean {
  try {
    const raw = localStorage.getItem("collector:setting:askAuto");
    return raw == null ? true : JSON.parse(raw) !== false;
  } catch {
    return true;
  }
}

/** 写 metadata 用的增量（归类时与 category/catOrigin 同事务写入；
 *  spread 合并保其他键——勿整列覆盖）。 */
export function askOptsMeta(search: boolean): { askOpts: AskOpts } {
  return { askOpts: { search, at: Date.now() } };
}

/** 读条目的 ask 档案（脏数据防御）。 */
export function readAsk(it: { metadata?: unknown } | null | undefined): AskMeta | null {
  const rounds = (it?.metadata as { ask?: { rounds?: unknown } } | undefined)?.ask?.rounds;
  return Array.isArray(rounds) ? { rounds: rounds as AskRound[] } : null;
}

/** ask 请求基址（中转开关感知；dev 空串走 vite proxy）。 */
const gwBase = () => (GW_URL ? ticketEndpoint(GW_URL) : "");

/** 答疑输出语言（2026-10-29 collector_6246e077「AI 疑问解答要适配用户
 *  语言」）：取当前界面语言（账号语言 > 本机总线 > 系统语言，i18n 检测链
 *  单点），worker 按它指示模型作答；翻译/总结类提示词自带输出语言要求，
 *  优先级高于界面语言（worker 提示词已声明）。 */
const askLang = () => currentLocale();

/** 单次问询（AskPanel 追问也走这里）。history = 已有轮次（上下文）。
 *  model（2026-10-28 日/周/月总结）：可选指定模型（worker 白名单校验，非法
 *  值回落 env 默认）——缺省沿用服务端默认，既有调用点零改动。 */
export async function askAI(
  question: string,
  history: AskRound[] = [],
  search = false,
  model?: string
): Promise<{ answer: string; ms: number; model: string; think?: string }> {
  // 当次可用凭据（2026-11-16 collector_d62555bc「发给我的消息未翻译」根因：
  // 裸读 gwToken 不保证新鲜——数据面走 rt-bridge 的端（Android 主窗等）连接
  // 稳定时整天不触发票的懒刷新，平台票 12h 过期后所有 askAI 消费者拿死票被
  // gw 401 unauthorized，收件翻译失败记 skip:fail 十分钟盲区。改走
  // gwFreshToken：临期/过期先刷新（5min 窗内缓存 + 并发单飞，无常态开销），
  // 刷新失败回落存量票（服务端照旧拒，错误信息不变形）——同 collector_89e5ad21
  // 桌面 ASR 401 的修法，当时漏了 ask 面）
  const token = await gwFreshToken();
  const url = `${gwBase()}/api/ask`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      question,
      lang: askLang(),
      history: history.slice(-10).map((r) => ({ q: r.q, a: r.a })),
      ...(search ? { search: true } : {}),
      ...(model ? { model } : {}),
    }),
    signal: AbortSignal.timeout(50_000),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  const r = (await res.json()) as {
    answer: string;
    ms: number;
    model: string;
    think?: string;
  };
  return r;
}

/** 流式累计状态（思考过程 + 正文，均为累计全文）。aborted = 用户中途停止
 *  （2026-10-24 collector_7b2ede0f——已流出的部分仍有效，调用方照常写回）。 */
export interface AskStreamState {
  think: string;
  content: string;
  aborted?: boolean;
}

/** 流式问询（2026-10-07 用户定调「追问时用户看着，要流式输出」；同日二轮
 *  「展示 AI 思考过程，思考完后默认折叠」）：SSE 增量（思考 delta.reasoning
 *  + 正文 delta.content）经 onDelta 实时渲染；返回完整态供写回。后台
 *  watcher 首答仍走非流式 askAI（没人看着，省连接管理）。
 *  signal（2026-10-24 collector_7b2ede0f「发出去了也要支持中途停止」）：
 *  外部可中断——abort 时**不抛错**，返回已累计的部分态（aborted: true），
 *  调用方写回已生成内容；与 90s 超时合并（AbortSignal.any）。 */
export async function askAIStream(
  question: string,
  history: AskRound[],
  onDelta: (state: AskStreamState) => void,
  model?: string,
  signal?: AbortSignal,
  search = false
): Promise<AskStreamState> {
  const token = await gwFreshToken();
  const url = `${gwBase()}/api/ask`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      question,
      lang: askLang(),
      history: history.slice(-10).map((r) => ({ q: r.q, a: r.a })),
      stream: true,
      ...(model ? { model } : {}),
      ...(search ? { search: true } : {}),
    }),
    signal: AbortSignal.any([AbortSignal.timeout(90_000), ...(signal ? [signal] : [])]),
  });
  if (!res.ok || !res.body) {
    // 用户主动停止发生在握手阶段：返回空部分态（调用方按无内容处理）
    if (signal?.aborted) return { think: "", content: "", aborted: true };
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const st: AskStreamState = { think: "", content: "" };
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch (e) {
      // 用户停止（signal abort）：已累计的部分态照常返回（不抛——内容有效）
      if (signal?.aborted) return { ...st, aborted: true };
      throw e;
    }
    const { done, value } = chunk;
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      const s = line.trim();
      if (!s.startsWith("data:")) continue;
      const payload = s.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const j = JSON.parse(payload) as {
          choices?: { delta?: { content?: unknown; reasoning?: unknown } }[];
        };
        const d = j.choices?.[0]?.delta;
        const c = d?.content;
        const t = d?.reasoning;
        if (typeof t === "string" && t) st.think += t;
        if (typeof c === "string" && c) st.content += c;
        if ((typeof t === "string" && t) || (typeof c === "string" && c)) onDelta({ ...st });
      } catch {
        // 半截 JSON / 心跳注释行：跳过
      }
    }
  }
  if (!st.content.trim() && !st.aborted) throw new Error("ask empty");
  return st;
}

// ─── 后台 watcher（自动问询刚归入「疑问」的条目）───

/** 最新全量条目（写回前复核用）。 */
let latest: Item[] = [];
let running = false;
let timer: number | undefined;
/** 失败冷却（id → 失败时刻）：防每 sweep 重试风暴；恢复事件清空重试。 */
const failedAt = new Map<string, number>();
const FAIL_COOLDOWN = 10 * 60_000;

/** 数据喂入（Main 每次 items 变化调用）。 */
export function attachItemAsk(items: Item[]): void {
  latest = items;
  // 自动处理关闭（askAuto=false）：**立即**对「疑问分类且无档案」写空 rounds
  // 骨架占位——不等 sweep 的 3s 定时。watcher 是多端架构（任何端的归类经
  // live query 推到各端 sweep），旧版端不认识开关照样问；占位与条目创建
  // push 同帧落库，旧版端 sweep（最早也是它自己的 3s 定时）复核时占位
  // 必已可见（2026-11-04 collector_8b001a95 实测教训：占位走 sweep 晚
  // 12s，两端 sweep 同时跑的竞态窗口拦不住——审计 15:43:18 占位 vs
  // 15:43:23 旧版答案覆盖）。空骨架 = removeRound 删空同机制
  // （collector_e61991f7）：readAsk 认数组即档案，sweep 跳过、面板回空态、
  // 手动「立即问一下」从空数组续接。
  if (!askAutoEnabled()) holdOpenQuestions(items);
  schedule(3000); // 稍等落定再扫：归类 sheet 连续操作合并成一轮
}

/** 给「疑问分类且无 ask 档案」的条目写空 rounds 骨架占位（写回前复核，
 *  幂等——已有档案的跳过；spread 保留 metadata 其他键）。 */
function holdOpenQuestions(items: Item[]): void {
  for (const it of items) {
    if (it.category !== ASK_CATEGORY || readAsk(it)) continue;
    db.transact(
      db.tx.items[it.id].update({
        metadata: {
          ...(it.metadata as Record<string, unknown> | undefined),
          ask: { rounds: [] },
        },
      })
    ).catch(() => {
      // 静默：下次 items 变化/sweep 兜底重试（离线时入队自动续传）
    });
  }
}

function schedule(delay: number) {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void sweep(), delay);
}

async function sweep(): Promise<void> {
  if (running) return;
  // 自动处理关闭（设置 askAuto=false）：不问。占位主防线在 attachItemAsk
  // （同帧写），这里只兜底补漏（attach 时 transact 失败/离线入队的重试面）
  if (!askAutoEnabled()) {
    holdOpenQuestions(latest);
    return;
  }
  const now = Date.now();
  const todo = latest.filter((it) => {
    if (it.category !== ASK_CATEGORY) return false;
    if (readAsk(it)) return false; // 已有档案（含追问中）
    const f = failedAt.get(it.id);
    return !f || now - f > FAIL_COOLDOWN;
  });
  if (todo.length === 0) return;
  running = true;
  try {
    for (const it of todo) {
      const cur = latest.find((x) => x.id === it.id);
      if (!cur || cur.category !== ASK_CATEGORY || readAsk(cur)) continue; // 写回前复核
      const question = `${cur.title ? cur.title + "\n\n" : ""}${cur.body ?? ""}`.trim();
      if (!question) continue;
      try {
        // 联网与否按条目留档（metadata.askOpts，分类时选的；缺省不联网）：
        // search=true 时 worker 前置 DeepSeek Search 注入结果，失败静默降级
        const search = askSearchOf(cur);
        const r = await askAI(question.slice(0, 4000), [], search);
        failedAt.delete(cur.id);
        const still = latest.find((x) => x.id === it.id);
        if (!still || still.category !== ASK_CATEGORY || readAsk(still)) continue;
        db.transact(
          db.tx.items[cur.id].update({
            // spread 保留 metadata 其他键（dueAt/autoCat 等）
            metadata: {
              ...(still.metadata as Record<string, unknown> | undefined),
              ask: {
                rounds: [
                  {
                    q: question,
                    a: r.answer,
                    at: Date.now(),
                    ms: r.ms,
                    model: r.model,
                    ...(r.think ? { think: r.think } : {}),
                    search, // 按请求开关记（同面板口径，降级不区分）
                  },
                ],
              },
            },
          })
        );
      } catch (e) {
        // 网络层/服务端失败：记冷却本轮继续（下条不受影响），恢复事件重扫。
        // TypeError（Failed to fetch）追同源 GET 归因——服务端异常被 CORS 屏蔽
        // 与断网同表象（2026-10-25 gw 500 事故拖一天才定位，勿再裸报）
        failedAt.set(cur.id, Date.now());
        const msg = e instanceof Error ? e.message : String(e);
        const hint =
          e instanceof TypeError ? ` ${await fetchFailHint(gwBase())}` : "";
        logDiag("item-ask", `ask 失败：${msg}${hint}`, "warn");
      }
    }
  } finally {
    running = false;
  }
}

/** 网络恢复/连接建立续跑（清失败冷却）。 */
export function ensureItemAsk(): void {
  failedAt.clear();
  schedule(1500);
}

/** quick 窗保存「疑问」条目后的即时问询（2026-10-23 用户实锤「quick 归类
 *  疑问后首页横幅迟迟不出」：watcher 只挂主窗 WebView，主窗没开/藏托盘挂起
 *  的整个空窗期没人问询——实测 05:01 归类、05:29 主窗活跃才写回首答，横幅
 *  亮的前提是有解答，等价于横幅迟到 28 分钟）。askAI 是纯 HTTP 不依赖 WS，
 *  quick 窗（桥接路径写直走 Rust 队列）可以自己问自己写回：
 *  - 成功写回 → 主窗 watcher 复核 readAsk 发现已有档案直接跳过（双保险）；
 *  - 失败/quick 窗先被销毁 → 静默，主窗 watcher 兜底（与本函数飞行中并发
 *    时两边各写一次首答，内容等价后写赢，无害）。
 *  prevMetadata = 保存时构建的 metadata（spread 保留 catOrigin 等键）。
 *  search = 归类时选的联网开关（2026-10-27 起默认不联网，见 askOptsMeta）。 */
export function askItemFromQuick(
  id: string,
  question: string,
  prevMetadata: Record<string, unknown> | undefined,
  search = false
): void {
  // 自动处理关闭（askAuto=false，云端偏好 quick 读同款镜像）：不即时问询，
  // 改写空 rounds 骨架占位（同主窗 sweep 关闭态——占位挡住旧版端的自动
  // 问询，条目静默留疑问分类，Q&A 面板手动问不受影响）
  if (!askAutoEnabled()) {
    db.transact(
      db.tx.items[id].update({
        metadata: { ...prevMetadata, ask: { rounds: [] } },
      })
    );
    return;
  }
  void (async () => {
    try {
      const q = question.trim().slice(0, 4000);
      if (!q) return;
      const t0 = Date.now();
      const r = await askAI(q, [], search);
      db.transact(
        db.tx.items[id].update({
          metadata: {
            ...prevMetadata,
            ask: {
              rounds: [
                {
                  q,
                  a: r.answer,
                  at: Date.now(),
                  ms: r.ms,
                  model: r.model,
                  ...(r.think ? { think: r.think } : {}),
                  search, // 按请求开关记（同面板口径，降级不区分）
                },
              ],
            },
          },
        })
      );
      logDiag("item-ask", `quick 即时问询 ${id} 耗时 ${Date.now() - t0}ms`);
    } catch (e) {
      // 静默：主窗 watcher 兜底；诊断日志留痕（TypeError 追同源 GET 归因，
      // 服务端异常被 CORS 屏蔽 ≠ 断网——2026-10-25 gw 500 事故教训）
      const msg = e instanceof Error ? e.message : String(e);
      const hint =
        e instanceof TypeError ? ` ${await fetchFailHint(gwBase())}` : "";
      logDiag("item-ask", `quick 即时问询失败（主窗兜底）：${msg}${hint}`, "warn");
    }
  })();
}
