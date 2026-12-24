// 团队字典（2026-10-28 多租户：团队 = 平台 realtime app）。
// 独立分片而不并进 settings.ts：字典按域分文件是既有约定（分片并行灌文案
// 只新增文件、零改本文件防编辑冲突），也避开 settings.ts 的行数守卫。
import type { Dict } from "../../types";

const team: Dict = {
  // ─── 设置目录分组 ───
  "settings.group.team.label": "团队",
  "settings.group.team.desc": "切换 / 新建 / 成员管理",

  // ─── 设置搜索索引 ───
  "settings.index.team": "团队",
  "settings.index.team.kw": "团队 切换团队 多租户 数据空间 工作区 workspace team 新建团队 成员 团队成员",

  // ─── 团队面板 ───
  "settings.team.label": "我的团队",
  "settings.team.desc":
    "每个团队是一份独立的数据空间（条目 / 分类 / 成员 / API key 互不相通）。切换后应用会重新加载。",
  "settings.team.loading": "正在加载团队…",
  "settings.team.current": "当前",
  "settings.team.switch": "切换",
  "settings.team.switchConfirmTitle": "切换到「{name}」？",
  "settings.team.switchConfirmDesc":
    "应用将重新加载并切换到该团队的数据空间。当前团队的数据不会被删除，随时可以切回来。",
  "settings.team.switchFail": "切换失败，请重试",
  "settings.team.createLabel": "新建团队",
  "settings.team.createPlaceholder": "团队名称，如「设计小组」",
  "settings.team.create": "创建",
  "settings.team.created": "团队「{name}」已创建，可在上方列表切换过去",
  "settings.team.rename": "重命名团队",
  "settings.team.renameSave": "保存",
  "settings.team.renameCancel": "取消",
  "settings.team.renamed": "团队名称已更新",

  // ─── 团队 logo（2026-10-29 collector_4278a0d5 自定义团队图标）───
  "settings.team.logo": "更换 logo",
  "settings.team.logoDone": "团队 logo 已更新",
  "settings.team.logoRemove": "移除 logo",
  "settings.team.logoRemoveTitle": "移除团队 logo？",
  "settings.team.logoRemoveDesc": "图标将恢复为默认的团队名首字母。",
  "settings.team.logoRemoved": "已恢复默认图标",
  "settings.team.roleOwner": "拥有者",
  "settings.team.roleAdmin": "管理员",
  "settings.team.roleCollaborator": "成员",

  // ─── 邀请 / 迁移成员（行内展开；owner/admin 可见）───
  "settings.team.invite": "邀请成员",
  "settings.team.inviteDesc":
    "输入邮箱批量加入这个团队：已注册的账号直接成为成员（可用来迁移现有成员，原团队身份不动），未注册的会收到邀请邮件。",
  "settings.team.invitePlaceholder": "邮箱，可用逗号、空格或换行分隔",
  "settings.team.inviteSend": "邀请",
  "settings.team.inviteSending": "发送中…",
  "settings.team.inviteClose": "收起",
  "settings.team.inviteCount": "{n} 个邮箱",
  "settings.team.inviteTooMany": "一次最多 {max} 个邮箱，请分批操作",
  "settings.team.inviteAdded": "已加入 {n}",
  "settings.team.inviteInvited": "已发邀请 {n}",
  "settings.team.inviteSkipped": "跳过 {n}",
  "settings.team.inviteNothing": "没有需要新增的成员",
  "settings.team.skipInvalid": "邮箱无效",
  "settings.team.skipSelf": "就是你自己",
  "settings.team.skipMember": "已是成员",
  "settings.team.skipOther": "已跳过",

  // ─── 团队成员名单（2026-10-28 collector_b4d122dc：全员只读；管理动作在超管的成员管理）───
  "settings.team.rosterTitle": "团队成员",
  "settings.team.rosterTitleNamed": "「{name}」的成员",
  "settings.team.rosterCount": "{n} 人",
  "settings.team.rosterYou": "你",
  "settings.team.rosterLoading": "正在加载成员…",
  "settings.team.rosterEmpty": "暂无成员",
  "settings.team.rosterFail": "成员列表加载失败，稍后重开设置可重试",

  "settings.team.hint":
    "新建团队会复制默认团队的字段结构与权限；创建后会自动切入新团队。成员可用行内的「邀请成员」批量加入/迁移。",

  // ─── 团队共享 Agent（2026-11-03 collector_9ba8eb90）───
  "settings.team.agentToggle": "团队共享 Agent（@team-agent）",
  "settings.team.agentDesc":
    "开启后团队成员可 @team-agent 派活，任务在团队 Agent 上执行（本地优先）。默认关闭。",
  "settings.team.agentToggle.kw": "共享 agent 团队 agent team-agent 派活 共享代理",
};

export default team;
