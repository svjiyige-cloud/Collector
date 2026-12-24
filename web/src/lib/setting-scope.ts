// ─── settings 行的账号数据域（2026-10-27 collector_fa1ff936「切换账户后分类
// 数据还是以前账户的」）───
//
// settings 实体是**全库一张表**（行 id = 偏好名，全员可读、admin 可写）——
// 单用户时代的形状。账户簿/多用户进来后它成了串账号的漏点：成员账户
// （数据面 role=user）读到的 `categories` 就是主人账户的词表，切号后
// 「新账户显示上一个账户的分类」。
//
// 现行口径：**成员账户的偏好行按 uid 命名空间**
// （`u:<uid>:<key>`），主人/管理员（owner|admin → 数据面 role=admin）
// 沿用裸行名——零迁移：MCP/路由/发版脚本按裸行名读的既有链路一行不动。
// 成员可写**自己的命名空间行**（2026-10-28 成员独立偏好空间：服务端
// permissions 的 selfWriteRowIdPrefix/`selfRowIdPrefix`+`sharedRowIdPrefixes`
// 行级收口——写侧仅 u:<uid>: 前缀、读侧本人行+共用行，主人裸行/别人行
// 成员不可见）；命名空间行不存在时读落到本账号的 localStorage 镜像
// （account-scope 按账号停放/还原）——新账户拿到出厂默认，切回旧账号
// 偏好原样还在。
//
// 保留共用的两行（设备/服务级，不属于任何账号的偏好）：
// - `release`：发版指针（更新提示；成员设备同样要能看到新版本）
// - `routerStatus`：路由服务心跳（诊断面板）
//
// role 为空的存量登录态按**裸行名**处理（沿用旧行为）：宁可两号共用，也
// 不能让主人账户因为读不到 role 而看见「偏好全没了」。
//
// 刻意零 import（account-scope / item-scope 同手法）：本模块被 settings.ts
// 在最底层消费，避开 platform-auth→relay→settings 环。
const AUTH_KEY = "collector:platform-auth";
const NS_PREFIX = "u:";

/** 跨账号共用的偏好行（见文件头）。releaseMcp（2026-11-02 MCP 自更新指针）
 *  与 release 同族——全端/全员 MCP 与桌面安装视图都要读到最新版本。
 *  teamAgent（2026-11-03 collector_9ba8eb90 团队共享 Agent）：owner 写、全员
 *  读——@ 名单/高亮/建议要按它显隐，成员端也读裸行（服务端侧
 *  sharedRowIdPrefixes 同步放行，realtime-app.json）。 */
const SHARED_KEYS = new Set(["release", "releaseMcp", "routerStatus", "teamAgent"]);
/** 共用前缀行（设备诊断日志，键名本就带设备 id）。 */
const SHARED_PREFIXES = ["deviceLog:"];

// ── 读点缓存（2026-12-08 collector_831fa938）── settingRowId 每读一次
// useSetting 行就裸 getItem+parse 一遍 auth（profile 分桶：13s 采样 467 次
// parse——每个 useSetting 订阅 × 全树重渲都在付）。同串零 parse（loadAuth
// 同款；本模块刻意零 import，缓存就地内联）：串变下次读自动重 parse。
let authRawCache: string | null = null;
let authValCache: { uid?: string; role?: string; readonly?: boolean } | null = null;

function authOf(): { uid?: string; role?: string; readonly?: boolean } | null {
  const raw = localStorage.getItem(AUTH_KEY);
  if (raw === authRawCache) return authValCache;
  try {
    authValCache = JSON.parse(raw ?? "null") as
      | { uid?: string; role?: string; readonly?: boolean }
      | null;
  } catch {
    authValCache = null;
  }
  authRawCache = raw;
  return authValCache;
}

/** 当前账户该读写的偏好行 id：成员 → `u:<uid>:<key>`；其余（主人/管理员/
 *  未登录/角色未知）→ 裸键名（存量行原样）。只读分享身份读**库主**的裸行
 *  （角色记 user 但行口径按库主），写侧由 transact 代理拦成本地草稿。 */
export function settingRowId(key: string): string {
  const a = authOf();
  if (!a?.uid || a.role !== "user") return key;
  if (a.readonly) return key;
  if (SHARED_KEYS.has(key) || SHARED_PREFIXES.some((p) => key.startsWith(p)))
    return key;
  return `${NS_PREFIX}${a.uid}:${key}`;
}
