// 服务端错误码 → 文案（2026-10-25 i18n 分片 E collector_a9bec836）。
// key = `err.<CODE>`，与服务端错误响应 `{ code, message, error }` 的 code
// 一一对应（两处出口：平台栈 realtimedb/src/platform/errors.ts 与
// web/worker/errors.ts）。**code 是跨仓库契约，别改名**；新增错误用例时
// 在服务端加 code + 本文件（zh/en 各一条）加文案，改文案只动这里。
// 前端映射不到 code 时回落服务端 message 原文（兼容窗口，不空白）——
// 见 lib/api-error.ts 与 i18n/index.tsx 的 apiErrorText()。
import type { Dict } from "../../types";

const errors = {
	// ── 通用 ──
	"err.NETWORK": "网络异常，检查网络后重试",
	"err.UNKNOWN": "操作失败，请稍后重试",
	"err.BAD_REQUEST": "请求参数有误",
	"err.NOT_FOUND": "请求的资源不存在",
	"err.INTERNAL_ERROR": "服务异常，请稍后重试",
	"err.RATE_LIMITED": "操作过于频繁，请稍后再试",
	"err.NOT_CONFIGURED": "服务端未配置该功能",
	"err.COS_NOT_CONFIGURED": "服务端未配置对象存储",
	"err.R2_NOT_CONFIGURED": "服务端未配置海外文件存储（R2）",
	"err.UPSTREAM_FAILED": "上游服务暂时不可用，请稍后重试",
	"err.EMPTY_RESULT": "AI 没有返回内容，请重试",

	// ── 登录 / 会话 ──
	"err.AUTH_REQUIRED": "登录已失效，请重新登录",
	"err.FORBIDDEN": "该操作仅限超级管理员（运维邮箱账户）",
	"err.AUTH_CODE_REQUIRED": "请填写完整的登录信息",
	"err.AUTH_CODE_INVALID": "验证码错误或已过期",
	"err.AUTH_ACCOUNT_DISABLED": "账号已禁用",
	"err.AUTH_REFRESH_INVALID": "登录已过期，请重新登录",
	"err.NOT_A_MEMBER": "你还不是这个应用的成员，请让管理员邀请你的邮箱",
	"err.INSUFFICIENT_ROLE": "权限不足，该操作需要更高角色",

	// ── 个人资料 ──
	"err.PROFILE_NAME_TOO_LONG": "显示名过长（最多 64 个字符）",
	"err.PROFILE_USERNAME_INVALID": "用户名为 3-32 位、小写字母开头（字母/数字/连字符）",
	"err.PROFILE_AVATAR_INVALID": "头像地址必须是 https 链接",
	"err.PROFILE_LANG_INVALID": "语言仅支持中文或英文",
	"err.PROFILE_USERNAME_TAKEN": "该用户名已被占用",

	// ── API key ──
	"err.API_KEY_LIMIT": "API key 数量已达上限（10 个），请先撤销不用的",

	// ── 邀请 ──
	"err.INVITE_NOT_FOUND": "邀请不存在或已被删除",
	"err.INVITE_NOT_PENDING": "邀请已被处理，无法重复接受",
	"err.INVITE_EXPIRED": "邀请已过期，请让管理员重新邀请",
	"err.INVITE_MISMATCH": "邀请码或邮箱不匹配",
	"err.INVITE_PENDING_EXISTS": "该邮箱已有待接受的邀请",

	// ── 成员 / 应用 ──
	"err.MEMBER_NOT_FOUND": "成员不存在",
	"err.OWNER_PROFILE_LOCKED": "team 主的用户名由本人修改",
	"err.ADMIN_EDIT_FORBIDDEN": "管理员只能修改成员的用户名",
	"err.OWNER_NOT_REMOVABLE": "不能移除 team 主",
	"err.ADMIN_REMOVE_FORBIDDEN": "管理员只能移除普通成员",
	"err.APP_NOT_FOUND": "应用不存在",
	"err.EMAIL_INVALID": "邮箱地址无效",
	"err.ROLE_INVALID": "角色无效",

	// ── 团队（多租户，2026-10-28 collector_906e383e）──
	"err.TEAM_NAME_INVALID": "团队名须为 1-40 个字符",
	"err.TEAM_QUOTA_EXCEEDED": "团队数量已达上限（每账户最多 5 个）",
	"err.TEAM_SLUG_TAKEN": "团队名已被占用，请换一个",
	"err.TEAM_TEMPLATE_MISSING": "模板应用暂不可用，请稍后再试",
	"err.TEAM_DEF_INVALID": "团队初始化配置无效，请稍后再试",
	"err.TEAM_BOOTSTRAP_FAILED": "团队创建失败，请稍后重试",
	"err.TEAM_LOGO_INVALID": "logo 须为有效的图片链接",
	"err.MEMBERS_BATCH_INVALID": "一次最多邀请 20 个邮箱，请分批操作",
} satisfies Dict;

export default errors;
