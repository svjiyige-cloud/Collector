// ─── 分类描述自学习（2026-10-06 用户需求：jev 置信度低——它不懂分类意图）───
// 把**手工归类**的稳定条目喂给学习模型（换票 worker /api/cat-learn 代理，
// key 不出服务端），让它从样本归纳每个分类的「意图与特征描述」，写进 settings
// 行 categoryDesc（云端跨端同步）；classify 时描述随词表一起发给 jev 作
// criteria 依据。
//
// 学习协议（2026-10-06 终版，用户定案）：**单分类上下文**——一次只喂当前
// 分类的手工样本，不掺其他分类数据；首次学习喂全量（≤ 上限，默认 30）；
// 之后**增量**：新手工样本（catOrigin.at > seenAt 水位）凑够 5 条，就带旧
// 描述 + 新条目重学。手动编辑过（manual）的永不被自动覆盖。交叉验证**手动
// 触发**（✨ 弹窗按钮，学完不自动跑）且只测不改。
//
// 触发面 = 主窗 watcher（use-auto-category 喂入，与归类器同款模式）：评估纯
// 本地零请求，只有真需要学才发 API；失败静默（描述未写入 = 下轮事件自然
// 重试）。写回直接 transact（后台动作不经 useSetting 乐观 store——live 推回
// 后 Main 的 useSetting("categoryDesc") adopt 云端值并焐热镜像，classify /
// 编辑面板都读镜像）。
import { db, type Item } from "@/lib/realtime";
import { GW_URL } from "@/lib/relay";
import { ticketEndpoint } from "@/lib/relay";
import { stateOp } from "./state-ops";
import { logOp, trimLog } from "./event-log";
import { logDiag } from "@/lib/diag";
import { autoCatEnabled, classifyItem } from "@/lib/auto-category";
import { readLearnModel } from "@/lib/learn-models";
import { lastSeg } from "@/lib/cats";
import { gwToken } from "@/lib/platform-auth";
// 转发（banner/设置面板等历史 import 路径不变）
export { LEARN_MODEL_DEFAULT, LEARN_MODELS, fmtModelMult, fetchLearnModels } from "@/lib/learn-models";

/** 单条分类描述（settings 行 categoryDesc 的值形状）。 */
export interface CatDesc {
  /** 描述文本（≤200 字，供 jev 理解分类意图）。 */
  text: string;
  /** 用户手动编辑过 → 自动学习不再覆盖（用户定案「允许手动编辑补全」）。 */
  manual: boolean;
  /** 学习时该分类的手工样本数（展示用）。 */
  samples: number;
  /** 学习轮的模型处理耗时 ms（展示用，2026-10-06 用户要求带上）。 */
  ms?: number;
  /** 上次学习时间（2026-10-09 用户需求「描述框左下加一个时间」）——手动编辑
   *  保留原值（编辑不改写学习时刻）。旧数据无此字段则不显示。 */
  at?: number;
  /** 增量水位：上次学习覆盖到的最新手工归类时刻（catOrigin.at）——新样本
   *  = at > seenAt（旧数据无 catOrigin 的按 createdAt 近似，只发生在首次）。 */
  seenAt?: number;
}

/** 学习调用日志条目（settings 行 learnLog，FIFO 截断——2026-10-06 用户
 *  需求「每次调用记录都要记下来，输入、输出、耗时」）。 */
export interface LearnLogEntry {
  /** 调用时间。 */
  at: number;
  /** 模型 id。 */
  model: string;
  /** 模型处理耗时 ms。 */
  ms: number;
  /** 本轮学习的分类（=请求的分类集合）。 */
  cats: string[];
  /** 喂入样本总条数（输入规模）。 */
  nSamples: number;
  /** 输入总字符量。 */
  inLen: number;
  /** 输出：各分类的描述全文。 */
  out: Record<string, string>;
  /** 原始上下文（2026-10-06 用户需求「看完整的原始输入和输出」）：服务端
   *  回显实际发送的 system/user + 模型原始输出（截断防 settings 行膨胀）。 */
  echo?: Array<{ name: string; system: string; user: string; raw: string }>;
  /** 交叉验证（2026-10-06 用户需求，定案**不改实际归类数据**——只报告）：
   *  拿新描述 classify 参与学习分类下的存量条目，判断与当前分类不一致的
   *  列出来供人工复核。 */
  check?: {
    n: number;
    mismatch: Array<{ title: string; from: string; to: string; conf: number }>;
  };
}

/** 两轮学习最小间隔（冷却；force 触发绕过）。 */
const COOLDOWN = 10 * 60_000;
/** 学习防抖：live query 连续推送合并成一轮。 */
const DEBOUNCE = 6_000;

/** 读描述 map（useSetting 镜像——live 端有效值变化自动双写，离线也有值）。 */
let descChanges = new Map<string,CatDesc|null>();
export function syncDescChanges(changes: Map<string,CatDesc|null>) { descChanges = changes; }
export function readCatDescs(): Record<string, CatDesc> {
  try {
    const raw = localStorage.getItem("collector:setting:categoryDesc");
    const v = raw ? (JSON.parse(raw) as Record<string, CatDesc>) : null;
    const descs = v && typeof v === "object" ? v : {};
    for (const [name,value] of descChanges) {
      if (value) descs[name] = value;
      else delete descs[name];
    }
    return descs;
  } catch {}
  return {};
}

/** 学习的系统提示词默认值（2026-10-06 用户需求：✨ 弹窗展示并可改——
 *  用户自定义存 settings 行 learnPrompt，空/未配置回落此默认；worker 收
 *  body.system 覆盖内置副本。终版：**纯文本输出**——不用 JSON 约束模型
 *  发挥（用户定案「不要让模型输出 json，需要结构化我们自己构造」），
 *  单分类请求一次只要一段描述）。 */
export const LEARN_PROMPT_DEFAULT =
  "你在为收集箱维护「分类描述」。用户会给你一个分类下的手工归类条目样本——它们是这个分类**意图的线索**。样本里可能带「【纠正样本：AI 曾误判为「X」，用户手动归到这里】」或「【补充样本：AI 曾留箱，用户手动归到这里】」前缀——这是用户对 AI 判断的手动纠正/补充，最能标定本分类的边界，归纳时给最高重视。请写一段这个分类的描述：收什么、内容的主题与意图特征、常见关键词。**适当泛化，不局限于现有样本**——站在意图层面覆盖它的自然外延，同类的新内容也要能对号入座，不要过拟合样本里的具体专名、数字或一次性细节；但也不要凭空臆造与样本毫无关联的范畴。上下文还会给出**其他分类及其描述**——泛化以它们为界，不要把本分类的描述泛化进其他分类的范畴。描述会被另一个判断模型用来给新速记归类，所以要写可判断的特征，不要空话；不写「什么不该进」之类的排除边界（需要反例依据，交叉验证发现误分类后再补；纠正样本除外——它的纠错方向可以体现边界）。要求：中文，不超过 100 字。直接输出描述文本本身——不要 JSON、不要标题、不要引号或任何前后缀。";

/** 当前学习提示词（useSetting 镜像；非空 string 才算自定义，否则默认）。 */
export function readLearnPrompt(): string {
  try {
    const raw = localStorage.getItem("collector:setting:learnPrompt");
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (typeof v === "string" && v.trim().length >= 8) return v.slice(0, 2000);
  } catch {}
  return LEARN_PROMPT_DEFAULT;
}

let items: Item[] = [];
let cats: string[] = [];
let timer: number | undefined;
let running = false;
let lastLearn = 0;
/** 手动触发重学的分类（编辑面板「AI 重新学习」——绕过 manual/增量门槛）。 */
const force = new Set<string>();

/** 数据/词表喂入（Main 每次 items/categories 变化调用，与归类器同款）。 */
export function attachCatLearn(all: Item[], categories: string[]): void {
  items = all;
  cats = categories;
  schedule(DEBOUNCE);
}

/** 网络恢复/连接建立续跑（断网窗口的学习需求不丢——描述未写入，评估仍命中）。 */
export function ensureCatLearn(): void {
  schedule(2_500);
}

/** 手动触发某分类重学（返回是否成功写回——UI 据此 toast）。 */
export async function forceLearnDesc(cat: string): Promise<boolean> {
  force.add(cat);
  return await runNow();
}

function schedule(delay: number) {
  if (!autoCatEnabled()) return;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void runNow(), delay);
}

/** 本会话已写回的描述（写回基线）：镜像要等 live 推回才更新，一轮多分类
 *  连续学习时第二个分类的 merge 不能基于过期镜像——会话内自叠加，live 追上
 *  后幂等一致。 */
let sessionDescs: Record<string, CatDesc> = {};

/** 基线（镜像 + 本会话写回）——所有写回都从它 merge。 */
function descBaseline(): Record<string, CatDesc> {
  return { ...readCatDescs(), ...sessionDescs };
}

async function appendLog(row: LearnLogEntry): Promise<void> {
  await db.transact(logOp("learnLog", row, ":" + crypto.randomUUID()));
  void trimLog("learnLog", 30);
}

async function runNow(): Promise<boolean> {
  if (running || !autoCatEnabled()) return false;
  if (force.size === 0 && Date.now() - lastLearn < COOLDOWN) return false;
  if (cats.length === 0) return false;
  running = true;
  try {
    // 学习计划（2026-10-06 终版协议，用户定案）：**单分类上下文**——一次
    // 请求只喂一个分类的手工样本；首次 = 全量（≤上限）；增量 = 水位后新
    // 样本凑够 gap 条，带旧描述只喂新条目；force = 全量 + 旧描述
    const min = readLearnMin();
    const gap = readLearnGap();
    const cap = readLearnSamples();
    type Plan = { name: string; samples: string[]; current?: string; total: number; seenAt: number };
    const todo: Plan[] = [];
    const descs = descBaseline();
    for (const c of cats) {
      const entries = manualEntriesOf(items, c);
      const d = descs[c];
      const latestAt = entries.length > 0 ? entries[entries.length - 1]!.at : Date.now();
      if (force.has(c)) {
        if (entries.length > 0)
          todo.push({
            name: c,
            samples: entries.slice(-cap).map(sampleText),
            current: d?.text,
            total: entries.length,
            seenAt: latestAt,
          });
        continue;
      }
      if (d?.manual) continue; // 手动维护的永不被自动覆盖
      if (!d) {
        if (entries.length >= min)
          todo.push({
            name: c,
            samples: entries.slice(-cap).map(sampleText),
            total: entries.length,
            seenAt: latestAt,
          });
        continue;
      }
      const fresh = entries.filter((e) => e.at > (d.seenAt ?? 0));
      // 纠正/补充样本也不加急（2026-10-06 用户定案「不要立即触发重学——
      // 攒一波批量」）：与普通样本同按 gap 门槛，标注只在请求里教模型
      if (fresh.length >= gap)
        todo.push({
          name: c,
          samples: fresh.slice(-cap).map(sampleText),
          current: d.text, // 旧描述 + 新条目 → 新描述（增量完善）
          total: entries.length,
          seenAt: latestAt,
        });
    }
    force.clear();
    let any = false;
    for (const t of todo) {
      try {
        // 单分类请求：上下文里只有它自己的样本（用户定案，不掺其他分类）
        const learned = await learn(
          [{ name: t.name, samples: t.samples, current: t.current }],
          cats
            .filter((c) => c !== t.name)
            .map((c) => ({ name: c, text: (descs[c]?.text ?? "").slice(0, 120) }))
        );
        const text = learned.descs[t.name];
        if (!text) continue;
        const merged = descBaseline();
        merged[t.name] = {
          text,
          manual: false,
          samples: t.total,
          ms: learned.ms,
          seenAt: t.seenAt,
          at: Date.now(),
        };
        sessionDescs = { ...sessionDescs, [t.name]: merged[t.name] };
        await db.transact([
          stateOp("categoryDesc",t.name,merged[t.name]),
        ]);
        await appendLog({
          at: Date.now(),
          model: readLearnModel(),
          ms: learned.ms,
          cats: [t.name],
          nSamples: t.samples.length,
          inLen: t.samples.join("").length,
          out: { [t.name]: text },
          echo: learned.echo,
        });
        lastLearn = Date.now();
        any = true;
        logDiag("cat-learn", `已学习「${t.name}」（${t.samples.length} 条样本 ${learned.ms}ms）`);
      } catch (e) {
        // 单分类失败继续下一个（网络抖动不阻断整轮）
        logDiag("cat-learn", `学习「${t.name}」失败：${e instanceof Error ? e.message : String(e)}`, "warn");
      }
    }
    return any;
  } finally {
    running = false;
  }
}

/** 手动交叉验证（2026-10-06 终版：**只测不改**、手动触发、✨ 弹窗按钮）：
 *  用当前描述 classify 该分类存量条目（近期优先 ≤ readLearnCheckN），判断 ≠
 *  当前分类且 conf ≥ readLearnCheckConf 的记进 learnLog（model 空串 = 验证行，
 *  学习记录视图展示）。返回是否完成。 */
export async function runCrossCheck(cat: string): Promise<boolean> {
  if (running || !autoCatEnabled() || !cats.includes(cat)) return false;
  const desc = readCatDescs()[cat]?.text;
  if (!desc) return false;
  running = true;
  try {
    const descriptions: Record<string, string> = {};
    const all = readCatDescs();
    for (const c of cats) {
      const t = all[c]?.text;
      if (t) descriptions[c] = t.slice(0, 300);
    }
    const targets = items
      .filter(
        (it) =>
          it.category === cat &&
          `${it.title ?? ""}${it.body ?? ""}`.trim().length > 0
      )
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .slice(0, readLearnCheckN());
    const confMin = readLearnCheckConf();
    const mismatch: Array<{ title: string; from: string; to: string; conf: number }> = [];
    const t0 = performance.now();
    for (const it of targets) {
      const r = await classifyItem(it, cats, descriptions);
      if (r.category && r.category !== it.category && r.confidence >= confMin) {
        mismatch.push({
          title: (it.title || (it.body ?? "").split("\n")[0] || "").trim().slice(0, 30),
          from: it.category ?? "",
          to: r.category,
          conf: Math.round(r.confidence * 100) / 100,
        });
        if (mismatch.length >= 10) break;
      }
    }
    await appendLog({
      at: Date.now(),
      model: "",
      ms: Math.round(performance.now() - t0),
      cats: [cat],
      nSamples: 0,
      inLen: 0,
      out: {},
      check: { n: targets.length, mismatch },
    });
    return true;
  } catch (e) {
    logDiag("cat-learn", `交叉验证失败：${e instanceof Error ? e.message : String(e)}`, "warn");
    return false;
  } finally {
    running = false;
  }
}

/** 该分类的**手工**样本（语料）——按分类来源判定（2026-10-06 用户需求
 *  「每个条目要记录分类来源」）：metadata.catOrigin.src === "manual" 是手工；
 *  旧数据无 catOrigin 回落推断（autoCat.cat === 当前分类 = AI 归的，不算
 *  ——防错误强化：模型分错的再喂回去学会越学越歪）。返回带**归类时刻**
 *  （catOrigin.at ?? createdAt）供增量水位判定。
 *  guide（2026-10-06 用户定案「纠正**或补充**归类都相当于指导学习」）：
 *  有 autoCat 判断档且结论与当前归类相悖——wrong = AI 曾判别处后被纠正，
 *  inbox = AI 曾留箱后被补充归类。样本序列化带标注教模型；**触发不加急**
 *  （同日用户定案「不要立即触发重学」——仍按普通 gap 门槛凑条）。 */
interface GuideEntry {
  text: string;
  at: number;
  guide?: { wrong: string } | { inbox: true };
}
function manualEntriesOf(all: Item[], cat: string): GuideEntry[] {
  const out: GuideEntry[] = [];
  for (const it of all) {
    if (it.category !== cat) continue;
    const m = it.metadata as
      | { catOrigin?: { src?: unknown; at?: unknown }; autoCat?: { cat?: unknown } }
      | null
      | undefined;
    const origin =
      m && typeof m === "object" && typeof m.catOrigin?.src === "string"
        ? (m.catOrigin.src as string)
        : m?.autoCat?.cat === cat
          ? "ai" // 无显式来源的旧数据：autoCat 命中当前分类 = AI 归的
          : "manual"; // 无任何记录 = 功能上线前的手工归类
    if (origin !== "manual") continue;
    const text = `${it.title ?? ""}\n${it.body ?? ""}`.trim().slice(0, 300);
    const at =
      m && typeof m === "object" && typeof m.catOrigin?.at === "number"
        ? (m.catOrigin.at as number)
        : (it.createdAt ?? 0);
    const hasMark = !!(m && typeof m === "object" && m.autoCat && typeof m.autoCat === "object");
    const aiCat =
      m && typeof m === "object" && typeof m.autoCat?.cat === "string"
        ? (m.autoCat.cat as string)
        : null;
    const guide: GuideEntry["guide"] =
      hasMark && aiCat !== null && aiCat !== cat
        ? { wrong: aiCat }
        : hasMark && aiCat === null
          ? { inbox: true }
          : undefined;
    if (text) out.push(guide ? { text, at, guide } : { text, at });
  }
  return out.sort((a, b) => a.at - b.at); // 旧→新：水位判定 + 首次取最早的满量
}

/** 样本序列化：纠正/补充样本带标注前缀（worker 原样 join 透传，模型侧按
 *  提示词的指引加权重视）。 */
const sampleText = (e: GuideEntry) =>
  e.guide && "wrong" in e.guide
    ? `【纠正样本：AI 曾误判为「${lastSeg(e.guide.wrong)}」，用户手动归到这里】\n${e.text}`
    : e.guide
      ? `【补充样本：AI 曾留箱，用户手动归到这里】\n${e.text}`
      : e.text;

// ─── 可调阈值（2026-10-06 用户需求「阈值数据都要能随时调整」——settings
//     云端同步，✨ 弹窗「阈值」区改；镜像读 + 默认回落 + clamp）───
const clampNum = (v: unknown, min: number, max: number, dflt: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : dflt;
function readNumSetting(key: string, min: number, max: number, dflt: number): number {
  try {
    const raw = localStorage.getItem(`collector:setting:${key}`);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return clampNum(v, min, max, dflt);
  } catch {
    return dflt;
  }
}
/** 首次学习样本上限（默认 30 = 全量封顶）。 */
export const LEARN_SAMPLE_OPTIONS = [10, 20, 30, 50];
export const LEARN_SAMPLES_DEFAULT = 30;
export function readLearnSamples(): number {
  return readNumSetting("learnSamples", 5, 50, LEARN_SAMPLES_DEFAULT);
}
/** 触发学习的最小手工样本数（默认 2）。 */
export const LEARN_MIN_DEFAULT = 2;
export function readLearnMin(): number {
  return readNumSetting("learnMin", 1, 10, LEARN_MIN_DEFAULT);
}
/** 增量触发：水位后新增手工样本凑够 N 条才重学（默认 5）。 */
export const LEARN_GAP_DEFAULT = 5;
export function readLearnGap(): number {
  return readNumSetting("learnGap", 2, 30, LEARN_GAP_DEFAULT);
}
/** 交叉验证：抽验条数上限（默认 30）。 */
export const LEARN_CHECK_N_DEFAULT = 30;
export function readLearnCheckN(): number {
  return readNumSetting("learnCheckN", 5, 100, LEARN_CHECK_N_DEFAULT);
}
/** 交叉验证：判定≠当前分类的记录门槛（默认 0.9）。 */
export const LEARN_CHECK_CONF_DEFAULT = 0.9;
export function readLearnCheckConf(): number {
  return readNumSetting("learnCheckConf", 50, 100, 90) / 100;
}
/** 纠正后立即重学该分类描述（2026-10-07 用户需求「拒绝 AI 建议后立即
 *  纠正描述，允许开启，默认开」）：拒绝建议/手动改派即 force 重学被纠正
 *  分类（绕 gap 门槛与冷却——描述误导了判断，边界样本当下最值钱）。 */
export const LEARN_ON_FIX_DEFAULT = true;
export function learnOnFixEnabled(): boolean {
  try {
    const raw = localStorage.getItem("collector:setting:learnOnFix");
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return typeof v === "boolean" ? v : LEARN_ON_FIX_DEFAULT;
  } catch {
    return LEARN_ON_FIX_DEFAULT;
  }
}

/** 读学习日志（useSetting 镜像；越界值防御性过滤）。 */
export function readLearnLog(): LearnLogEntry[] {
  try {
    const raw = localStorage.getItem("collector:setting:learnLog");
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (Array.isArray(v)) {
      return v.filter(
        (e): e is LearnLogEntry =>
          e !== null &&
          typeof e === "object" &&
          typeof (e as LearnLogEntry).at === "number" &&
          typeof (e as LearnLogEntry).ms === "number"
      );
    }
  } catch {}
  return [];
}

async function learn(
  reqs: { name: string; samples: string[]; current?: string }[],
  known: Array<{ name: string; text?: string }>
): Promise<{
  descs: Record<string, string>;
  ms: number;
  echo?: Array<{ name: string; system: string; user: string; raw: string }>;
}> {
  const token = gwToken();
  const base = GW_URL ? ticketEndpoint(GW_URL) : "";
  const url = base ? `${base}/api/cat-learn` : "/api/cat-learn";
  const t0 = performance.now();
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      cats: reqs,
      // 其他分类（名+描述）作泛化边界（2026-10-06 用户定案「泛化时有个
      // 区分考量」）——不喂它们的数据，只让模型泛化时别越界
      known,
      model: readLearnModel(),
      system: readLearnPrompt(),
    }),
    signal: AbortSignal.timeout(35_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as {
    descs?: Record<string, unknown>;
    ms?: unknown;
    echo?: Array<{ name: string; system: string; user: string; raw: string }>;
  };
  const descs: Record<string, string> = {};
  for (const [k, v] of Object.entries(data.descs ?? {})) {
    if (typeof v === "string" && v.trim()) descs[k] = v.trim().slice(0, 200);
  }
  if (Object.keys(descs).length === 0) throw new Error("learn empty");
  // 模型处理耗时（用户要求展示）：优先服务端报的（纯模型耗时），缺省用端到端
  const ms =
    typeof data.ms === "number" && data.ms > 0 ? data.ms : Math.round(performance.now() - t0);
  return { descs, ms, echo: Array.isArray(data.echo) ? data.echo : undefined };
}
