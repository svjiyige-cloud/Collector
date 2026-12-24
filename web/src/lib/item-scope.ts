// ─── 条目的账户数据域（2026-10-27 collector_92a8c438「新账户修改串到主账户」）───
// 现象链（服务端 _audit 铁证）：成员账户（dierbo，user 角色）在手机建/改条目
// 全部正确落库（by=user:…，ownerUid=本人）；但**主账户（admin 角色）的界面里
// 照常出现这些条目**——用户观感「在新账户的修改会落到主账户」。
//
// 根因不在写入身份，在**读取面**：数据面权限引擎的行级收窄（selfRowUidFields /
// selfRowUidSharedValue）**只对非 admin 角色生效**（unified-service packages/
// realtime permissions.ts 的 filterVisibleRows：`role !== "admin"`，且
// 「admin 本就 view 全过」是写死语义，其测试用例明确断言「admin 全可见」）。
// 结果：owner（admin）订阅拿到的就是全库行——成员建的行原样进主账户列表、
// 计数、搜索、提醒与后台回填。
//
// 用户定案（2026-10-27 连报三条：Syh6yz1w / H9QC11oM / yENVbVhf）：
// **账户切换 = 数据完全切换**，新账户就该是空的；只有显式 @发送（shareToUid
// = 我 / __team__）才是跨账户可见的唯一通道。因此客户端在**行进入渲染集之前**
// 统一按账户数据域裁剪（admin 也裁），与 user 视角的服务端行级口径对齐。
//
// ⚠️ 这是**视图层**隔离：数据面 admin 仍有全库读取权（同一个人既是应用主人
// 又是 DB 主人，不是越权边界）。要连 API/MCP 一起收口需权限引擎加「admin 也
// 走行级」的 opt-in 并部署 unified-service——见本条 ai_note 的后续项。
// 刻意零 import（与 account-scope.ts 同手法）：本模块被 use-items / 浮窗 /
// 历史列表等底层消费，避免把 platform-auth→relay→settings 环拉进这些 chunk。
const AUTH_KEY = "collector:platform-auth";
const TEAM = "__team__";

// 只读分享身份（2026-11-20）：行集统一出口叠本地草稿——写被 realtime 的
// db 代理拦下后，所有渲染/计数/搜索消费面都能看到本机改动（单点，不用
// 各消费面各叠一次）。零业务依赖（本模块的既定约束），readonly-core 同款。
import { overlayReadonlyDrafts } from "@/lib/readonly-core";
// 零业务依赖的同步任务内读点合并（不拉 platform-auth 环，模块约束不破）
import { tickMemo } from "@/lib/tick-memo";

interface ScopeRow {
  ownerUid?: string | null;
  shareToUid?: string | null;
}

// ── 读点缓存（2026-12-08 collector_831fa938）── inAccountScope 每行每渲
// 调 authOf，全库千行 × 全树重渲 = 每渲染周期数千次裸 getItem+parse
//（profile 分桶第二名）。同串零 parse（platform-auth loadAuth 同款；本
// 模块刻意零 import，缓存就地内联不引外环）：串变（saveAuth / 他窗写 /
// 退出清键）下次读自动重 parse，零陈旧。
let authRawCache: string | null = null;
let authValCache: {
  uid?: string;
  role?: string;
  readonly?: boolean;
  ownerUid?: string | null;
} | null = null;

/** inAccountScope 逐行调 authOf——同一同步渲染/过滤链只读一次存储（2026-12-22
 *  collector_482c726b 真机 profile 实锤 getItem 是保存卡顿的大头之一；语义与
 *  失效时机见 lib/tick-memo.ts）。惰性建读点，防模块求值期 TDZ。 */
let authOfReader: (() => ScopeAuth) | null = null;

type ScopeAuth = {
  uid?: string;
  role?: string;
  readonly?: boolean;
  ownerUid?: string | null;
} | null;

function authOf(): ScopeAuth {
  return (authOfReader ??= tickMemo(authOfNow))();
}

function authOfNow(): Exclude<ScopeAuth, undefined> {
  const raw = localStorage.getItem(AUTH_KEY);
  if (raw === authRawCache) return authValCache;
  try {
    authValCache = JSON.parse(raw ?? "null") as
      | { uid?: string; role?: string; readonly?: boolean; ownerUid?: string | null }
      | null;
  } catch {
    authValCache = null;
  }
  authRawCache = raw;
  return authValCache;
}

/**
 * 这条是否属于当前账户的数据域（＝「我拥有的」∪「发给我的」）：
 * - 未登录（登录门后/浮层无态）：不过滤（本地垫场与登录前浏览不受影响）
 * - 主人（admin）：ownerUid=null 的存量/MCP 代写行算自己的归属（同
 *   share.ts isOthersItem 的既有口径——null 只对 admin 是「我」）
 * - 成员：只有 ownerUid=本人 才算自己的
 * - 只读分享身份（2026-11-20）：按**库主视角**看——ownerUid=null（库主存量/
 *   MCP 代写）与 ownerUid=库主 都算「这个库里的」；ownerUid=合成 uid（本机
 *   新建的只读草稿行）也算；发给库主/全队的共享件同主人视角可见。
 * - 跨账户可见的唯一例外 = shareToUid 是我 / __team__（@发送共享原件）
 */
export function inAccountScope(item: ScopeRow): boolean {
  const a = authOf();
  const me = a?.uid;
  if (!me) return true;
  const owner = item.ownerUid ?? null;
  if (a?.readonly) {
    const libOwner = a.ownerUid ?? null;
    if (owner == null || owner === me || (libOwner != null && owner === libOwner))
      return true;
    return (
      item.shareToUid === me || item.shareToUid === libOwner || item.shareToUid === TEAM
    );
  }
  const mine = a?.role === "admin" ? owner == null || owner === me : owner === me;
  if (mine) return true;
  return item.shareToUid === me || item.shareToUid === TEAM;
}

/** 这行是否「我方所有权」（inAccountScope 的所有权分支，不含 @发送共享）：
 *  未登录视为是（不参与判定面）；主人（admin）ownerUid=null 的存量/MCP 代写
 *  行算自己的；成员只有 ownerUid=本人；只读分享身份按库主视角。
 *  用于「快照 = 最后防线」类自愈的收窄——**收件行（别人发给我的）永远不是
 *  我的所有权**：它的生死由发送者/服务端决定，客户端不该补推复活它。 */
export function isOwnRow(item: ScopeRow): boolean {
  const a = authOf();
  const me = a?.uid;
  if (!me) return true;
  const owner = item.ownerUid ?? null;
  if (a?.readonly) {
    const libOwner = a.ownerUid ?? null;
    return owner == null || owner === me || (libOwner != null && owner === libOwner);
  }
  return a?.role === "admin" ? owner == null || owner === me : owner === me;
}

/** 收件行（别人的 + 发给我/全队）：跨账户可见的唯一形态，但**只读**——
 *  服务端才是它的真相源（发送者可删/撤回；发送者侧删除的墓碑写的是他自己
 *  的命名空间行，收件端读不到，裸删更是一无所有）。自愈类逻辑对这类行只做
 *  「向服务端对账确认」不做「补推救回」：确认真删了就地记墓碑清残留。 */
export function isForeignSharedRow(item: ScopeRow): boolean {
  const a = authOf();
  const me = a?.uid;
  if (!me) return false;
  return !isOwnRow(item) && (item.shareToUid === me || item.shareToUid === TEAM);
}

/** 批量裁剪（保持原顺序，零拷贝分配只在有跨域行时发生）+ 只读身份叠本地
 *  草稿（只读态外原引用直过）。 */
export function scopeItems<T extends ScopeRow & { id?: unknown }>(rows: T[]): T[] {
  return overlayReadonlyDrafts(
    "items",
    rows.every(inAccountScope) ? rows : rows.filter(inAccountScope)
  );
}
