// ─── 学习模型列表（2026-10-06，从 cat-learn 拆出）───
// 候选 = glm/deepseek 前沿+flash（用户定稿），worker /api/learn-models 每周
// 现算（含相对 glm flash 的输入/输出价倍率）；前端 7 天缓存、失败回落静态。
import { GW_URL } from "@/lib/relay";
import { ticketEndpoint } from "@/lib/relay";
import { gwToken } from "@/lib/platform-auth";

/** 学习模型候选（2026-10-06 用户定稿「glm 和 deepseek 的前沿模型 + 对应
 *  flash 款」；[id, label, 输入倍率?, 输出倍率?]，倍率相对 glm flash 基准）。 */
export const LEARN_MODEL_DEFAULT = "z-ai/glm-5.3-flash";
export const LEARN_MODELS: Array<[string, string, number?, number?]> = [
  ["z-ai/glm-5.3-flash", "GLM Flash"],
  ["z-ai/glm-5.3", "GLM 前沿", 0.5, 14],
  ["z-ai/glm-5.3-prime", "GLM Prime", 18.7, 17.6],
  ["deepseek/deepseek-v4.1-flash", "DeepSeek Flash", 0, 4.8],
  ["deepseek/deepseek-v4-pro", "DeepSeek 前沿", 1.4, 0.84],
];

/** 单倍率格式（0 = 免费；≥10 取整）。 */
const fmt1 = (n: number | undefined) => {
  if (n === undefined || !Number.isFinite(n)) return "";
  if (n === 0) return "0×";
  if (n >= 10) return `${Math.round(n)}×`;
  return `${Math.round(n * 10) / 10}×`;
};

/** 双倍率展示「入/出」（如 `0.5×/14×`；缺值返回空）。 */
export function fmtModelMult(multIn: number | undefined, multOut: number | undefined): string {
  const a = fmt1(multIn);
  const b = fmt1(multOut);
  if (!a && !b) return "";
  return `${a || "–"}/${b || "–"}`;
}

/** 模型 id 是否在已知列表（动态缓存 ∪ 静态回落）。语音整理模型（voiceFixModel）
 *  与学习模型共用此白名单（2026-10-07 用户需求「整理模型可切换」）。 */
export function isKnownModel(id: string): boolean {
  if (LEARN_MODELS.some(([i]) => i === id)) return true;
  try {
    const cached = readModelsCache();
    if (cached && cached.list.some((m) => m.id === id)) return true;
  } catch {}
  return false;
}

/** 当前学习模型（useSetting 镜像，未配置/非法值回落默认——校验动态 ∪ 静态）。 */
export function readLearnModel(): string {
  try {
    const raw = localStorage.getItem("collector:setting:learnModel");
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (typeof v === "string" && isKnownModel(v)) return v;
  } catch {}
  return LEARN_MODEL_DEFAULT;
}

const MODELS_CACHE_KEY = "collector:learnModels:v4"; // v4：双倍率（入/出）
const MODELS_TTL = 7 * 24 * 3600_000; // 每周更新一次（2026-10-06 用户定）

function readModelsCache(): {
  at: number;
  list: Array<{ id: string; label: string; multIn?: number; multOut?: number }>;
} | null {
  try {
    const raw = localStorage.getItem(MODELS_CACHE_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (
      v &&
      typeof v === "object" &&
      typeof (v as { at?: unknown }).at === "number" &&
      Array.isArray((v as { list?: unknown }).list)
    )
      return v as {
        at: number;
        list: Array<{ id: string; label: string; multIn?: number; multOut?: number }>;
      };
  } catch {}
  return null;
}

/** 学习模型列表（每周更新）：worker /api/learn-models 现算（模型换代自动
 *  跟随）；7 天缓存内直接用，拉取失败回落旧缓存或静态。 */
export async function fetchLearnModels(): Promise<
  Array<[string, string, number?, number?]>
> {
  const cached = readModelsCache();
  if (cached && Date.now() - cached.at < MODELS_TTL) {
    if (cached.list.length > 0)
      return cached.list.map(
        (m) => [m.id, m.label, m.multIn, m.multOut] as [string, string, number?, number?],
      );
  }
  try {
    const token = gwToken();
    const base = GW_URL ? ticketEndpoint(GW_URL) : "";
    const url = base ? `${base}/api/learn-models` : "/api/learn-models";
    const res = await fetch(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        models?: Array<{ id?: unknown; label?: unknown; multIn?: unknown; multOut?: unknown }>;
      };
      const list = (data.models ?? [])
        .filter(
          (m): m is { id: string; label: string; multIn?: number; multOut?: number } =>
            typeof m.id === "string" && typeof m.label === "string" && m.id.length > 0,
        )
        .slice(0, 12);
      if (list.length > 0) {
        try {
          localStorage.setItem(MODELS_CACHE_KEY, JSON.stringify({ at: Date.now(), list }));
        } catch {}
        return list.map(
          (m) => [m.id, m.label, m.multIn, m.multOut] as [string, string, number?, number?],
        );
      }
    }
  } catch {}
  if (cached && cached.list.length > 0)
    return cached.list.map(
      (m) =>
        [m.id, m.label, (m as { multIn?: number }).multIn, (m as { multOut?: number }).multOut] as [
          string,
          string,
          number?,
          number?,
        ],
    );
  return LEARN_MODELS;
}
