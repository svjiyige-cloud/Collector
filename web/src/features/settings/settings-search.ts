// ─── 设置分组与搜索索引（2026-10-06 用户需求「细分设置目录，支持搜索快速定位」）───
// 组定义与设置项索引同源维护：索引项的 group/show 必须与 SettingsEntry 的
// JSX 渲染条件一致（否则搜到了点进去没有）。设置块锚点 id 约定 set-<id>。
import {
  BellRing,
  Bot,
  CircleDot,
  Database,
  Globe,
  Keyboard,
  Mic,
  SlidersHorizontal,
  Notebook,
  RefreshCw,
  Sparkles,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import { isSuperAdmin, isReadonly } from "@/lib/platform-auth";
import { isAndroidApp, isDesktop, isIOSApp } from "@/lib/realtime";
import { isMacDesktop } from "@/lib/platform";
import { JEV_ARCHIVED } from "@/lib/jev-archived";
import { currentAppId } from "@/lib/app-scope";
import { readTeamsCache } from "@/lib/platform-teams";

export type SettingsGroupId =
  | "keys"
  | "look"
  | "ball"
  | "conn"
  | "team"
  | "agent"
  | "profile"
  | "upd"
  | "ai"
  | "voice"
  | "rec"
  | "remind"
  | "data";

/** 三级视图 id（壳内切换，见 SettingsEntry 的 subView）。 */
export type SettingsSubView =
	| "catLog"
	| "learnLog"
	| "voiceLog"
	| "trash"
	| "updates"
	| "auditLog"
	| "members"
	| "apiKeys"
	| "mcpInstall"
	| "pvAgent";

/** label/desc 存 i18n key（2026-10-25 i18n 分片 C）——渲染处经 useT 翻译，
 *  模块级常量无法调 hook 所以存 key 而非成品文案。 */
export type SettingsGroup = {
  id: SettingsGroupId;
  label: string;
  desc: string;
  icon: LucideIcon;
  show: () => boolean;
};

/** 展示顺序由设置目录决定，搜索与目录共用登录身份和平台过滤条件。 */
export const SETTINGS_GROUPS: SettingsGroup[] = [
  { id: "look", label: "settings.group.look.label", desc: "settings.group.look.desc", icon: SlidersHorizontal, show: () => true },
  { id: "keys", label: "settings.group.keys.label", desc: "settings.group.keys.desc", icon: Keyboard, show: () => isDesktop },
  { id: "ball", label: "settings.group.ball.label", desc: "settings.group.ball.desc", icon: CircleDot, show: () => isAndroidApp },
  { id: "conn", label: "settings.group.conn.label", desc: "settings.group.conn.desc", icon: Globe, show: () => true },
  // team（2026-10-28 多租户：团队 = 平台 realtime app，切换/新建/改名；
  // 2026-11-02 collector_e6908f36 拆细：成员管理从「连接与账户」并进——协作主题一家）
  // 只读分享身份（2026-11-20）隐藏：团队/成员/API key 是账号级云端写面，
  // 只读票不该出现在这里（写被拦到本地也无意义）
  { id: "team", label: "settings.group.team.label", desc: "settings.group.team.desc", icon: Users, show: () => !isReadonly() },
  // agent（2026-11-02 collector_e6908f36 用户需求「一个块就是一个专注的主题」：
  // 「连接与账户」曾是六主题大杂烩——API key / MCP 安装 / 私有 Agent / 路由
  // Agent 心跳统一收进「Agent 接入」（全是 Agent 生态接入与运维主题）
  { id: "agent", label: "settings.group.agent.label", desc: "settings.group.agent.desc", icon: Bot, show: () => !isReadonly() },
  // profile 组目录入口退役（2026-10-27 collector_8d15eda5「无需去设置页
  // 进行，相关入口移除」）：资料设置直达入口挪到 logo 菜单账户行（头像/
  // 展示名/用户名整体可点击 → SettingsEntry profileSignal 程序直达）。
  // 条目保留——SettingsEntry 分组页标题按 id 查 label，删条目标题会回落
  // 「设置」
  { id: "profile", label: "settings.group.profile.label", desc: "settings.group.profile.desc", icon: UserRound, show: () => false },
  { id: "upd", label: "settings.group.upd.label", desc: "settings.group.upd.desc", icon: RefreshCw, show: () => isDesktop || isAndroidApp },
  // ai 组（2026-11-04 collector_8b001a95 起组不再随 JEV_ARCHIVED 整组退场：
  // 组内疑问自动处理与 jev 无关；jev 系块各自块级隐藏，见 SettingsEntry/索引
  // 条目的 show——2026-10-26 首次归档时是整组隐藏）
  { id: "ai", label: "settings.group.ai.label", desc: "settings.group.ai.desc", icon: Sparkles, show: () => true },
  { id: "voice", label: "settings.group.voice.label", desc: "settings.group.voice.desc", icon: Mic, show: () => true },
  { id: "rec", label: "settings.group.rec.label", desc: "settings.group.rec.desc", icon: Notebook, show: () => true },
  { id: "remind", label: "settings.group.remind.label", desc: "settings.group.remind.desc", icon: BellRing, show: () => true },
  { id: "data", label: "settings.group.data.label", desc: "settings.group.data.desc", icon: Database, show: () => true },
];

export type SettingHit = {
  /** 设置块锚点（set-<id>）；sub 型三级视图无锚点、直达视图本身。 */
  id: string;
  /** 设置项 label 的 i18n key（渲染与匹配都经 t 翻译）。 */
  label: string;
  group: SettingsGroupId;
  /** 三级视图直达（归类记录 / 学习记录 / 最近删除 / 更新包管理）。 */
  sub?: SettingsSubView;
  /** 检索关键词的 i18n key（近义词、说明关键词；中英各写一份）。 */
  keywords?: string;
  /** 端过滤，与 SettingsEntry JSX 渲染条件一致；缺省 = 全端。 */
  show?: () => boolean;
};

/** 设置项全量索引（搜索快速定位的数据源）。label/keywords 存 i18n key
 * （keyword 双语各写一份，渲染/匹配经 t 翻译）。 */
export const SETTINGS_INDEX: SettingHit[] = [
  // keys
  { id: "linkClick", label: "settings.index.linkClick", group: "look", keywords: "settings.index.linkClick.kw", show: () => !isAndroidApp },
  { id: "newShortcut", label: "settings.index.newShortcut", group: "look", keywords: "settings.index.newShortcut.kw", show: () => !isAndroidApp && !isDesktop && !isIOSApp },
  { id: "globalQuick", label: "settings.index.globalQuick", group: "keys", keywords: "settings.index.globalQuick.kw", show: () => isDesktop },
  { id: "globalMain", label: "settings.index.globalMain", group: "keys", keywords: "settings.index.globalMain.kw", show: () => isDesktop },
  { id: "quickKeys", label: "settings.index.quickKeys", group: "keys", keywords: "settings.index.quickKeys.kw", show: () => isDesktop },
  { id: "quickKeep", label: "settings.index.quickKeep", group: "keys", keywords: "settings.index.quickKeep.kw", show: () => isDesktop },
  // look
  { id: "theme", label: "settings.index.theme", group: "look", keywords: "settings.index.theme.kw" },
  { id: "quickDim", label: "settings.index.quickDim", group: "look", keywords: "settings.index.quickDim.kw", show: () => isDesktop },
  { id: "quickPerf", label: "settings.index.quickPerf", group: "look", keywords: "settings.index.quickPerf.kw", show: () => isDesktop },
  { id: "autoStart", label: "settings.index.autoStart", group: "look", keywords: "settings.index.autoStart.kw", show: () => isDesktop },
  { id: "dock", label: "settings.index.dock", group: "look", keywords: "settings.index.dock.kw", show: () => isMacDesktop },
  { id: "ball", label: "settings.index.ball", group: "ball", keywords: "settings.index.ball.kw", show: () => isAndroidApp },
  { id: "ballLook", label: "settings.index.ballLook", group: "ball", keywords: "settings.index.ballLook.kw", show: () => isAndroidApp },
  // conn
  { id: "cnRelay", label: "settings.index.cnRelay", group: "conn", keywords: "settings.index.cnRelay.kw" },
  // 只读分享（2026-11-20）：生成临时授权码给对方只读查看本库
  { id: "readonlyShare", label: "settings.index.readonlyShare", group: "conn", keywords: "settings.index.readonlyShare.kw", show: () => !isReadonly() },
  { id: "members", label: "settings.index.members", group: "team", sub: "members", keywords: "settings.index.members.kw", show: () => isSuperAdmin() },
  { id: "apiKeys", label: "settings.index.apiKeys", group: "agent", sub: "apiKeys", keywords: "settings.index.apiKeys.kw" },
  // 桌面快速安装 Collector MCP（2026-11-02）：一键装进本机 Claude Code
  { id: "mcpInstall", label: "settings.index.mcpInstall", group: "agent", sub: "mcpInstall", keywords: "settings.index.mcpInstall.kw", show: () => isDesktop },
  // 私有 Agent 服务器（2026-11-01 每用户一台 + 专属 AI key）：全员各配各的
  { id: "pvAgent", label: "settings.index.pvAgent", group: "agent", sub: "pvAgent", keywords: "settings.index.pvAgent.kw" },
  // @collector 问答（2026-11-04 collector_87ecdde3）：处理中指示开关
  { id: "agentChat", label: "settings.index.agentChat", group: "agent", keywords: "settings.index.agentChat.kw" },
  // team：整块一个搜索项（团队列表 + 新建 + 切换都在同一块，锚点 set-team）
  { id: "team", label: "settings.index.team", group: "team", keywords: "settings.index.team.kw" },
  // 团队共享 Agent 开关（2026-11-03 collector_9ba8eb90）：仅当前团队
  // owner/admin——show 与 team-view 渲染 gate 同口径（缓存 role 判定，列表
  // 刷新后自然跟随；索引搜到点进去没有 = show 与渲染漂移，红线）
  { id: "team-agent", label: "settings.team.agentToggle", group: "team", keywords: "settings.team.agentToggle.kw", show: () => { const role = readTeamsCache()?.find((x) => x.appId === currentAppId())?.role; return role === "owner" || role === "admin"; } },
  // profile 索引项已删（2026-10-27 collector_8d15eda5）：目录入口移除后
  // 搜索直达也是入口，一并退役——资料设置唯一入口 = logo 菜单账户行
  // diag / digest 索引项同款退役（2026-10-28 collector_db1dbea9：日志与
  // 总结入口收敛进顶栏快捷入口位，设置内锚点 set-diag / set-digest 与
  // sub 视图 digest 一并移除——索引指向不存在的锚点会搜到点进去没有）
  { id: "updateCheck", label: "settings.index.updateCheck", group: "upd", keywords: "settings.index.updateCheck.kw", show: () => isDesktop || isAndroidApp },
  // 更新包管理 = 发版产物运维面（2026-10-26 collector_b128c974：只对超管）
  { id: "updates", label: "settings.index.updates", group: "upd", sub: "updates", keywords: "settings.index.updates.kw", show: () => isSuperAdmin() && (isDesktop || isAndroidApp) },
  // ai（归档隐藏 2026-10-26：组与索引随 JEV_ARCHIVED 退出，恢复即回来）
  { id: "autoCat", label: "settings.index.autoCat", group: "ai", keywords: "settings.index.autoCat.kw", show: () => !JEV_ARCHIVED },
  { id: "autoRun", label: "settings.index.autoRun", group: "ai", keywords: "settings.index.autoRun.kw", show: () => isDesktop && !JEV_ARCHIVED },
  // 疑问自动处理（与 jev 无关，不挂 JEV_ARCHIVED）
  { id: "askAuto", label: "settings.index.askAuto", group: "ai", keywords: "settings.index.askAuto.kw" },
  { id: "digestAuto", label: "settings.index.digestAuto", group: "ai", keywords: "settings.index.digestAuto.kw" },
  { id: "voiceFix", label: "settings.index.voiceFix", group: "voice", keywords: "settings.index.voiceFix.kw" },
  { id: "voiceHotwords", label: "settings.index.voiceHotwords", group: "voice", keywords: "settings.index.voiceHotwords.kw" },
  // quickVoiceKey 端门控（多端适配审查 collector_dbf7bb90）：按住键只有
  // 桌面 quick 窗（Rust modifier_state 物理键轮询），移动端语音走长按 FAB、
  // web 无按住键概念——show 与 SettingsEntry 渲染同口径
  { id: "quickVoiceKey", label: "settings.index.quickVoiceKey", group: "voice", keywords: "settings.index.quickVoiceKey.kw", show: () => isDesktop },
  { id: "catLog", label: "settings.index.catLog", group: "ai", sub: "catLog", keywords: "settings.index.catLog.kw", show: () => !JEV_ARCHIVED },
  { id: "learnLog", label: "settings.index.learnLog", group: "ai", sub: "learnLog", keywords: "settings.index.learnLog.kw", show: () => !JEV_ARCHIVED },
  { id: "voiceLog", label: "settings.index.voiceLog", group: "voice", sub: "voiceLog", keywords: "settings.index.voiceLog.kw" },
  // rec
  // chainRecord 端门控（多端适配审查 collector_dbf7bb90）：连续记录只在
  // 移动 app 的 QuickSheet 生效（桌面主窗 FAB 走 Editor 弹窗、quick 窗常驻
  // 无「保存后关不关」概念）——show 与 SettingsEntry 渲染同口径
  { id: "chainRecord", label: "settings.index.chainRecord", group: "rec", keywords: "settings.index.chainRecord.kw", show: () => isAndroidApp || isIOSApp },
  { id: "saveSound", label: "settings.index.saveSound", group: "rec", keywords: "settings.index.saveSound.kw" },
  { id: "autoSpacing", label: "settings.index.autoSpacing", group: "rec", keywords: "settings.index.autoSpacing.kw" },
  { id: "catTriggers", label: "settings.index.catTriggers", group: "rec", keywords: "settings.index.catTriggers.kw" },
  { id: "remind", label: "settings.index.remind", group: "remind", keywords: "settings.index.remind.kw" },
  { id: "remindAutoCat", label: "settings.index.remindAutoCat", group: "remind", keywords: "settings.index.remindAutoCat.kw" },
  { id: "shareNotify", label: "settings.index.shareNotify", group: "remind", keywords: "settings.index.shareNotify.kw" },
  { id: "noticeNotify", label: "settings.index.noticeNotify", group: "remind", keywords: "settings.index.noticeNotify.kw" },
  // data
  // 三处运维面（2026-10-26 collector_b128c974）：只对超管
  { id: "cosImage", label: "settings.index.cosImage", group: "data", keywords: "settings.index.cosImage.kw", show: () => isSuperAdmin() },
  { id: "importRelocate", label: "settings.index.importRelocate", group: "data", keywords: "settings.index.importRelocate.kw", show: () => !isAndroidApp && !isIOSApp },
  { id: "routerStatus", label: "settings.index.routerStatus", group: "agent", keywords: "settings.index.routerStatus.kw", show: () => isSuperAdmin() && !isAndroidApp && !isIOSApp },
  { id: "routerAutoSort", label: "settings.index.routerAutoSort", group: "agent", keywords: "settings.index.routerAutoSort.kw", show: () => !isAndroidApp && !isIOSApp },
  { id: "export", label: "settings.index.export", group: "data", keywords: "settings.index.export.kw" },
  { id: "trash", label: "settings.index.trash", group: "data", sub: "trash", keywords: "settings.index.trash.kw" },
  { id: "auditLog", label: "settings.index.auditLog", group: "data", sub: "auditLog", keywords: "settings.index.auditLog.kw", show: () => isSuperAdmin() },
  { id: "skipDelete", label: "settings.index.skipDelete", group: "data", keywords: "settings.index.skipDelete.kw" },
];

/** 搜索：label / keywords / 组名小写包含匹配；空串返回空。t 由调用方注入
 *  （SettingsHome 用 useT——模块级常量不能调 hook）。 */
export function searchSettings(q: string, t: (key: string) => string): SettingHit[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  // 目录里不可达的分组（如只读身份下的团队/Agent）搜索结果一并隐藏——
  // 「搜到点进去没有」是硬约束
  const visibleGroups = new Set(
    SETTINGS_GROUPS.filter((g) => !g.show || g.show()).map((g) => g.id)
  );
  return SETTINGS_INDEX.filter((h) => {
    if (h.show && !h.show()) return false;
    if (!visibleGroups.has(h.group)) return false;
    const group = SETTINGS_GROUPS.find((g) => g.id === h.group);
    const hay = `${t(h.label)} ${h.keywords ? t(h.keywords) : ""} ${
      group ? t(group.label) : ""
    }`.toLowerCase();
    return hay.includes(needle);
  });
}
