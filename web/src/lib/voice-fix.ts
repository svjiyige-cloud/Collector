// ─── 语音转写 AI 整理（2026-10-07 用户需求「流式识别效果不好，要大模型
//     纠正表达——去语气词、去掉口误后自行纠正的」）───
// 完成态出现后后台整理，回来替换完成态文本（用户随时可保存/编辑——整理
// 晚于动作就用原文，不阻塞）。worker 路由 /api/voice-fix（生产 web/worker/
// voice-fix.ts，dev gw-server.mjs），Bearer 访问密码同 ask。开关
// `voiceFix`（useSetting 云端，默认开）——镜像读 + 布尔防御。
import { db } from "@/lib/realtime";
import { GW_URL } from "@/lib/relay";
import { ticketEndpoint } from "@/lib/relay";
import { parseInput } from "@/lib/quick-parse";
import { isKnownModel, LEARN_MODEL_DEFAULT } from "@/lib/learn-models";
import { gwToken } from "@/lib/platform-auth";

export const VOICE_FIX_DEFAULT = true;
export function voiceFixEnabled(): boolean {
  try {
    const raw = localStorage.getItem("collector:setting:voiceFix");
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return typeof v === "boolean" ? v : VOICE_FIX_DEFAULT;
  } catch {
    return VOICE_FIX_DEFAULT;
  }
}

/** 当前语音整理模型（useSetting 镜像，未配置/非法回落默认——与学习模型
 *  共用白名单；2026-10-07 用户需求「整理模型要允许切换」）。 */
export function readVoiceFixModel(): string {
  try {
    const raw = localStorage.getItem("collector:setting:voiceFixModel");
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (typeof v === "string" && isKnownModel(v)) return v;
  } catch {}
  return LEARN_MODEL_DEFAULT;
}

/** 语音热词白名单（2026-10-13 用户需求「专有名词要留下来，不然语音输入
 *  经常出错」）：settings 行 voiceHotwords（string[]）云端跨端同步；此处
 *  读 useSetting 双写的镜像（use-data-backfills 哑订阅焐热，新设备不打开
 *  设置面板也有值）。两处消费：ASR full request 的 corpus 热词增强（lib/
 *  asr.ts，识别期少错）+ AI 整理提示词（识别错了按白名单纠正回来）。 */
export function readVoiceHotwords(): string[] {
  try {
    const raw = localStorage.getItem("collector:setting:voiceHotwords");
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (Array.isArray(v))
      return v
        .filter((x): x is string => typeof x === "string" && x.trim() !== "")
        .map((s) => s.trim())
        .slice(0, 50);
  } catch {}
  return [];
}

/** 整理输出可信度护栏（2026-10-08 用户实锤「随便说一句被整理成
 *  『（无实质内容）』还替换进了条目」）：清理 = 对原文的删减/合并，输出
 *  字符应基本来自原文——输出去重字符在原文中的出现比例 < 50% 判为模型
 *  生造/重写（概括、占位、幻觉），拒绝替换、原文即兜底。热词白名单的
 *  字符视为合法引入（2026-10-13：按白名单纠错会写进原文没有的字——
 *  ASR 识别错的专有名词，纠正后的准确写法本就该允许）。 */
export function isPlausibleFix(raw: string, fixed: string): boolean {
  const src = new Set([...raw.replace(/\s+/g, ""), ...readVoiceHotwords().join("")]);
  const out = [...new Set([...fixed.replace(/\s+/g, "")])];
  if (out.length === 0) return false;
  const hit = out.filter((ch) => src.has(ch)).length;
  return hit / out.length >= 0.5;
}

/** 整理转写稿（失败抛错由调用方静默吞——整理是增强不是功能）。热词白
 *  名单一并送（2026-10-13）：worker 提示词按它把同音/近音的专有名词
 *  错写纠正为白名单写法。 */
export async function fixTranscript(text: string): Promise<string> {
  const token = gwToken();
  const base = GW_URL ? ticketEndpoint(GW_URL) : "";
  const url = base ? `${base}/api/voice-fix` : "/api/voice-fix";
  const hotwords = readVoiceHotwords();
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ text, model: readVoiceFixModel(), ...(hotwords.length ? { hotwords } : {}) }),
    signal: AbortSignal.timeout(32_000),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  const r = (await res.json()) as { text?: string };
  const out = (r.text ?? "").trim();
  if (!out) throw new Error("voice-fix empty");
  return out;
}

/** AI 整理结果替换已入库条目（2026-10-07 用户定案「AI 优化完直接替换条目
 *  + 条目上能看出被优化过」）：只送内容三件套 + `metadata.voiceFix` 标记
 *  （卡片渲染 Sparkles「AI 整理」徽标）。⚠️ realtime update 是字段级 SET，
 *  metadata 整字段覆盖——baseMeta 传**创建时**的 metadata（dueMeta/catOrigin），
 *  整理窗口（秒级）内用户改过 metadata 会被洗回（低概率接受）；dueAt 在去
 *  空格文本上判定，整理不改语义无需重算。QuickEntry 直存与 QuickSheet
 *  「继续编辑」保存后的二次整理共用。 */
export function applyVoiceFix(
  id: string,
  md: string,
  baseMeta: Record<string, unknown>
): void {
  const { title, body, tags } = parseInput(md);
  const meta = { ...baseMeta };
  delete meta.voiceFixErr; // 成功即清失败标记（2026-10-08 失败态 X 图标同键驱动）
  // AI 重新整理接管正文 = 手动编辑标记作废（2026-10-31 collector_89ac2640
  // 打标制）：AI 输出成为新的「保存时快照」，voiceEdited 不再成立
  delete meta.voiceEdited;
  db.transact(
    db.tx.items[id].update({
      title,
      body,
      tags,
      metadata: { ...meta, voiceFix: { at: Date.now() } },
    })
  );
}

/** 手动编辑语音条目的打标（2026-10-31 collector_89ac2640「语音 AI 整理后
 *  误显铅笔徽标」根治——铅笔改**显式标记制**）：卡片铅笔徽标（「保存后手
 *  动改过」）过去靠 `body !== voiceLog 快照` 推断，而 AI 的**后续**改写
 *  （quick-sheet 保存后异步二次整理、或任何未同步 voiceLog 快照的 AI 路径）
 *  改了 body 就被误判成手动——用户实锤「我没手动改过呀，怎么显示铅笔」。
 *  现在徽标只认 metadata.voiceEdited；编辑保存路径对整理过的条目
 *  （voiceFix 存在）在正文实际变化时附带本标记。
 *  @param changed 本次保存正文是否真的变了（unchanged 保存不打标）
 *  @return 打标增量（spread 进 metaExtra；不满足条件返回空对象） */
export function voiceEditedMeta(
  prevMeta: Record<string, unknown> | null | undefined,
  changed: boolean
): Record<string, unknown> {
  if (!changed || !prevMeta?.voiceFix) return {};
  return { voiceEdited: { at: Date.now() } };
}
