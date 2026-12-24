// 只读分享（2026-11-20）：账户授权码 / 只读身份 / 横幅 / 设置块。
import type { Dict } from "../../types";

const share: Dict = {
	// 设置索引
	"settings.index.readonlyShare": "只读分享",
	"settings.index.readonlyShare.kw": "授权码 临时 只读 分享 链接 访客 guest",

	// 设置块
	"share.settings.title": "只读分享",
	"share.settings.hint": "对方可在账户菜单输入临时授权码，只读查看本库。对方的编辑仅保存在其设备上，不会同步到你的账户。",
	"share.settings.ttl": "有效期",
	"share.settings.signIn": "登录后可生成和管理授权码。",
	"share.settings.hour": "1 小时",
	"share.settings.day": "1 天",
	"share.settings.days": "{n} 天",
	"share.settings.generate": "生成授权码",
	"share.settings.created": "已生成授权码并复制切换链接",
	"share.settings.copied": "切换链接已复制",
	"share.settings.copyFail": "复制失败，请手动复制",
	"share.settings.active": "有效授权码",
	"share.settings.loading": "加载中…",
	"share.settings.empty": "还没有有效授权码",
	"share.settings.expiresAt": "到期时间 {time}",
	"share.settings.copyLink": "复制链接",
	"share.settings.revoke": "撤销",
	"share.settings.revokeTitle": "撤销这个授权码？",
	"share.settings.revokeDesc": "撤销后对方将无法再用它登录；已经登录的只读身份到期即失效。",
	"share.settings.revoked": "已撤销",

	// 授权码登录
	"share.codeLogin.entry": "授权码登录",
	"share.codeLogin.title": "授权码登录",
	"share.codeLogin.hint": "输入对方给你的只读授权码。登录后以只读身份查看对方的收集库，随时可切回自己的账户。",
	"share.codeLogin.label": "授权码",
	"share.codeLogin.placeholder": "请输入授权码",
	"share.codeLogin.submit": "登录",
	"share.codeExpired": "授权码已过期，请重新输入",
	"share.switched": "已切换到 {name} 的只读库",

	// 深链确认
	"share.switch.title": "只读查看",
	"share.switch.checking": "正在校验授权码…",
	"share.switch.confirm": "以只读身份查看 {name} 的收集库？",
	"share.switch.confirmBtn": "只读进入",
	"share.readonlyHint": "你可以输入、编辑和保存，但改动只保存在本机，不会影响对方的云端数据。",
	"share.cancel": "取消",
	"share.close": "关闭",
	"share.back": "返回",

	// 只读身份展示
	"share.readonly": "只读",
	"share.readonlyBadge": "只读身份",
	"share.someone": "对方",

	// 常驻横幅
	"share.banner": "只读查看 {name} 的收集库",
	"share.banner.local": "· 你的输入仅保存在本机，不影响对方",
	"share.banner.expired": "只读授权已于 {time} 过期，连接已断开",
	"share.banner.reenter": "重新输入授权码",
};

export default share;
