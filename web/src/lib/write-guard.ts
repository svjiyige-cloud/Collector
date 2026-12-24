// ─── 条目写权限守卫（2026-10-27 collector_d280dd4d「切账户后修改不生效」）───
// 现象：切到成员账户（collaborator → 数据面 role=user）后，界面上的条目照样能
// 「编辑/归档/打钩/归类」，保存后**条目内容原地不变**（用户原话「改的东西保存
// 后在条目里看不到」）。
//
// 根因不是写通道坏——数据面行级权限（unified-service packages/realtime 的
// decideOpPermission）：items 实体级 create/update/delete 只放行 admin，user
// 角色只能命中 selfWriteUidFields 的「ownerUid == 本人」兜底。成员账户看到的
// 属于别人的行（@发送收到的共享原件、切号残留的旧账号行）**写必被拒**；客户端
// 没有前置拦截，于是：本地乐观先把改动画上卡 → 服务端 403 拒绝 → 权威帧回来
// 把卡片还原 → 用户观感「保存了但看不到」。
//
// 口径严格对齐服务端（不多拦）：admin 全权（实体级放行，别人的行也能写）；
// 非 admin 只有 ownerUid === 本人可写。判定不吃「展示层归属」（share.ts 的
// isOthersItem 对 admin 更严——那是展示口径，不是写口径）。
//
// 用法：在写入口第一行 `if (blockedWrite(items)) return`——拦下的写不进乐观层、
// 不发网，用户立刻拿到说明而不是沉默回滚。
// sonner 静态引入（勿写成动态 import——lazy chunk 里动态拉 sonner 会命中
// vite 的「共享 chunk 提取」坑，CLAUDE.md 已记；sonner 本就在主包）
import { toast } from "sonner";
import { logDiag } from "@/lib/diag";
import { tCurrent as t } from "@/i18n";

// ⚠️ 刻意不 import platform-auth（它顶层拉 relay→settings→realtime 环）：
// 就地解析登录态（account-scope.ts / item-scope.ts 同手法，键名重复定义）。
const AUTH_KEY = "collector:platform-auth";

function authOf(): { uid?: string; role?: string; readonly?: boolean } | null {
  try {
    return JSON.parse(localStorage.getItem(AUTH_KEY) ?? "null") as
      | { uid?: string; role?: string; readonly?: boolean }
      | null;
  } catch {
    return null;
  }
}

const myUid = (): string | null => authOf()?.uid ?? null;
const isAdmin = (): boolean => authOf()?.role === "admin";
/** 只读分享身份（2026-11-20）：所有写都落本机草稿域（lib/realtime 的
 *  transact 代理拦截），不再按服务端行级权限拦——拦了用户就编辑不了。 */
const isReadonly = (): boolean => authOf()?.readonly === true;

interface WritableRow {
  id?: string;
  ownerUid?: string | null;
  /** 频道行判定用（公共收集箱成员协作）；窄化入参可不带——缺省走归属判定 */
  shareToUid?: string | null;
  metadata?: unknown;
}

/** 公共收集箱频道行（2026-12-11 collector_5f9fc95b「成员无法勾选完成」）：
 *  shareToUid === "__team__" 且 metadata.project 非空——同源镜像
 *  features/items/projects.ts 的 isProjectItem 与服务端权限引擎的
 *  selfWriteSharedWorkspace 规则（sentinelField + jsonKey 联合判定）。
 *  频道 = 共享工作面：任何已认证成员可协作写（打钩/归档/改内容）；
 *  @发送群发行（同哨兵无 metadata.project）不走此路，保持只读。 */
function isSharedWorkspaceRow(it: WritableRow): boolean {
  if (it.shareToUid !== "__team__") return false;
  const m = it.metadata as Record<string, unknown> | null | undefined;
  return typeof m?.project === "string" && m.project.length > 0;
}

/** 这条行当前身份能否写（镜像服务端 decideOpPermission；未登录一律放行——
 *  登录门后/浮层无态/本地垫场期不做拦截，交给服务端判定）。 */
export function canWriteItem(it: WritableRow): boolean {
  const me = myUid();
  if (!me) return true;
  // 只读身份：写照常可用（落本地草稿，不上云）——不按库主行级权限拦
  if (isReadonly()) return true;
  if (isAdmin()) return true;
  // 公共收集箱频道行：共享工作面，成员可协作写（删除另走 canDeleteItem
  // 仍限创建者本人）——镜像服务端 selfWriteSharedWorkspace
  if (isSharedWorkspaceRow(it)) return true;
  const owner = it.ownerUid;
  // 调用方没带归属信息（窄化入参的类型，如 Pick<Item,"id"|"metadata">）：
  // 判不了就放行——服务端仍会按行存量 ownerUid 兜底拒绝。
  if (owner === undefined) return true;
  return owner === me;
}

/**
 * 写前置守卫：有不可写的行就提示并返回 true（调用方直接 return 终止写入）。
 * 混批量（多选）只拦整批——部分写会让用户以为全成功，宁可不发。
 */
export function blockedWrite(items: readonly WritableRow[]): boolean {
  const blocked = items.filter((it) => !canWriteItem(it));
  if (blocked.length === 0) return false;
  const ids = blocked.map((it) => it.id ?? "?").join(",");
  logDiag("write-blocked", `非本人条目只读（role=${isAdmin() ? "admin" : "user"}）：${ids}`);
  toast.error(t("actions.readOnlyOther"));
  return true;
}

/**
 * 提示文案（用于 import-dialog / 编辑器等自带 UI 的调用点）：是否只读。
 * 与 blockedWrite 同口径，只是不弹 toast。
 */
export function isReadOnlyForMe(it: WritableRow): boolean {
  return !canWriteItem(it);
}

// ─── 删除守卫（2026-10-28 collector_48cb0c06 用户需求「发给我的条目，我不
//     能删除，team 主也不能！只有他自己能删」）───
// 删除比通用写更严：canWriteItem 对 admin 全放行（admin 实体级全权是 update
// 管理语义），但**删除归属收窄到创建者本人**——admin（team 主）视角
// ownerUid=别人的行（@发送共享原件等）也不许删；ownerUid=null 是主人存量/
// MCP 代写行（share.ts isOthersItem 同款视角：admin 看 null = 自己的），
// 不拦——用户自己的存量条目删除能力不受影响。服务端同步收口（items delete
// 实体级收回，unified-service 权限引擎 selfWriteAdminNullOwnerAsSelf），
// 这里是前置拦截（不发注定 403 的写、给出人话提示）。
export function canDeleteItem(it: WritableRow): boolean {
  const me = myUid();
  if (!me) return true; // 未登录不拦（服务端判）
  if (isReadonly()) return true; // 只读身份：删除也只落本机草稿域（不动云端）
  if (isAdmin()) return it.ownerUid == null || it.ownerUid === me;
  // 非 admin：null 也算别人的（服务端行级本就看不见 null 行，前端同口径拦）
  return it.ownerUid === me;
}

/** 删除前置守卫：含别人的行就提示并返回 true（调用方 return 终止）。 */
export function blockedDelete(items: readonly WritableRow[]): boolean {
  const blocked = items.filter((it) => !canDeleteItem(it));
  if (blocked.length === 0) return false;
  const ids = blocked.map((it) => it.id ?? "?").join(",");
  logDiag("delete-blocked", `仅创建者本人可删（role=${isAdmin() ? "admin" : "user"}）：${ids}`);
  toast.error(t("actions.deleteOwnerOnly"));
  return true;
}
