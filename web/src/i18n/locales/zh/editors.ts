// 编辑器 / 快录（quick）/ 弹窗族文案（i18n 分片 D，2026-10-25）。
// key 扁平点分 `ed.*`；参数用 {name} 插值。用户内容、AI 生成内容、存储数据
// （标题/正文/备注/分类名/模型 label/日志）一律不进字典。
import type { Dict } from "../../types";

const editors: Dict = {
  // ── 主窗编辑弹窗（Editor） ──
  "ed.execution.macOnly": "Codex 仅在 Mac 上运行，远端请选 Claude Code",
  "ed.execution.model": "模型",
  "ed.execution.effort": "推理强度",
  "ed.execution.auto": "默认",
  "ed.loading": "编辑器加载中…",
  "ed.format.label": "文本格式",
  "ed.format.block": "段落样式",
  "ed.format.paragraph": "正文",
  "ed.format.heading": "标题 {n}",
  "ed.format.bold": "加粗",
  "ed.format.italic": "斜体",
  "ed.format.strike": "删除线",
  "ed.format.code": "行内代码",
  "ed.format.bulletList": "无序列表",
  "ed.format.orderedList": "有序列表",
  "ed.format.taskList": "任务列表",
  "ed.format.blockquote": "引用",
  "ed.format.codeBlock": "代码块",
  "ed.format.undo": "撤销",
  "ed.format.redo": "重做",
  "ed.format.source": "源码",
  "ed.format.visual": "可视化编辑",
  "ed.format.md": "Markdown 源码",
  "ed.format.chars": "{n} 字",
  "ed.format.placeholder": "开始写作…",
  "ed.title.edit": "编辑条目",
  "ed.title.new": "新建条目",
  "ed.sendTo": "发送给",
  "ed.share.sentTeam": "已发送给全团队（点击更改）",
  "ed.share.sentTip": "已发送（点击更改/撤回）",
  "ed.share.sendToEllipsis": "发送给…",
  "ed.todoFloat": "待办浮窗",
  "ed.todoFloatHint": "待办浮窗（悬浮到屏幕右上角，关闭主窗口）",
  "ed.itemId": "ID：{id}",
  "ed.copyItemId": "复制条目 ID",
  "ed.chip.toInbox": "改为记到收集箱",
  "ed.chip.toCat": "改为记到「{cat}」",
  "ed.inbox": "收集箱",
  "ed.placeholder": "写点什么… # 空格 变标题、#标签、**加粗**、贴图/拖图",
  "ed.resolve": "标记已解决",
  "ed.reopen": "撤销已解决",
  "ed.create": "创建",
  "ed.mdPlaceholder": "写点什么… 支持 markdown：# 标题、**加粗**、- 列表、`代码`",

  // ── @发送自动翻译（Editor 收件只读态） ──
  "ed.translation.title": "自动翻译",
  "ed.translation.note": "（发送方原文上方，译文如下）",

  // ── 快录状态行 / 通用 ──
  "ed.quick.saved": "已保存",
  "ed.quick.searchOpen": "搜索未完成条目",
  "ed.quick.searchInput": "搜索标题、正文或标签",
  "ed.quick.searchNone": "没有匹配的未完成条目",
  "ed.quick.searchEmpty": "暂无未完成条目",
  "ed.quick.searchKeys": "↑ ↓ 选择 · 回车续写",
  "ed.quick.searchEditing": "续写原条目",
  "ed.quick.stashFailed": "草稿暂存失败，已保留当前内容",
  "ed.quick.searchStash": "当前内容会保存在草稿里",
  "ed.quick.searchSave": "回车保存 · Shift + 回车换行",
  "ed.quick.history": "历史",
  "ed.quick.edit": "编辑",
  "ed.quick.new": "快速记录",
  "ed.quick.newLayer": "新开记录",
  "ed.quick.oneHeading": "快速记录只支持一个标题块",
  "ed.quick.openFail": "文件读取失败，未插入",
  // ── 图片裁剪（lightbox 裁剪模式，2026-11-02 collector_6a9220ee）──
  "ed.crop.enter": "裁剪",
  "ed.crop.cancel": "取消",
  "ed.crop.ok": "完成",
  "ed.crop.fail": "裁剪失败，请重试",
  // 大图查看加载失败（2026-11-07 collector_ebf41c6a「一直在 shimmer，也不
  // 显示」）：死链/断网停掉无限扫光，给出可读结论
  "ed.img.loadFail": "图片加载失败",

  "ed.quick.placeholder": "标题 #标签 /分类，换行写正文（markdown）…",
  "ed.quick.filed": "已归入「{cat}」",
  "ed.quick.movedToInbox": "已移回收集箱",
  "ed.quick.voiceFixed": "AI 已整理语音条目",
  "ed.quick.pickCatAria": "选择记录到的分类",
  "ed.quick.noCats": "还没有分类",
  "ed.quick.newSheetAria": "新建一条记录",
  "ed.quick.newSheetTitle": "新建记录（当前内容暂存）",
  "ed.quick.historyAria": "切换到之前的记录",
  "ed.quick.historyTitle": "切换记录",
  "ed.quick.backAria": "回退（回到上一条记录）",
  "ed.quick.clear": "清空",
  // 恢复刚清空的输入（2026-11-20 collector_223c52ef 误触清空保险）
  "ed.quick.restore": "恢复",
  "ed.quick.restoreTitle": "恢复刚清空的内容",
  "ed.quick.clearDeleteAria": "清空（删除该记录）",
  "ed.quick.clearDeleteTitle": "清空并删除该记录（30 天内可恢复）",
  "ed.quick.clearContent": "清空内容",
  // /草稿 暂存与草稿图标（2026-11-07 collector_90f6438c）
  "ed.quick.stashed": "已存草稿",
  "ed.quick.stashRecall": "草稿",
  "ed.quick.stashRecallHint": "打开草稿窗（/草稿 暂存当前内容）",
  "ed.quick.draftWinFailed": "打开草稿窗失败：{msg}",
  "ed.quick.stashNone": "没有暂存的草稿",
  "ed.quick.stashEmpty": "先输入内容，再加 /草稿 暂存",
  "ed.quick.saveLongPress": "长按：连续记录（保存后不关，接着记）",
  "ed.quick.hideFailed": "hide: {msg}",

  // 桌面 quick 窗
  "ed.quick.listening": "正在聆听 · 松开按键结束",
  "ed.quick.historyCounter": "历史 {i}/{n}",
  // ↑ 召回历史提示（2026-11-02 collector_250a44ae）：只在空文档时随保存键提示
  // 出现——有内容时 ↑ 是光标移动，提示会误导
  "ed.quick.historyHint": "↑ 召回历史",
  "ed.quick.saveHint": "{key} 保存 · esc 关闭 · {mod}N 新窗",
  // 有效 @ 在正文：保存语义变发送（@ 即发送，2026-10-28）
  "ed.quick.sendHint": "{key} 发送 · esc 关闭",
  "ed.quick.saveHintEdit": "{key} 保存更新原记录 · esc 关闭 · {mod}N 新窗",
  "ed.quick.pinOn": "已置顶（{mod}D 取消）",
  "ed.quick.pinOff": "{mod}D 置顶（离焦不隐藏）",
  // 窗口切换入口（2026-11-06 collector_b6e97de6：多窗全置顶+无任务栏，被盖
  // 住的窗只能从这里寻回）
  "ed.quick.switchWins": "切换快录窗",
  "ed.quick.winMain": "快录",
  "ed.quick.winDraft": "草稿",
  "ed.quick.winN": "快录 {n}",
  "ed.quick.winCurrent": "当前",
  "ed.quick.insertImage": "插入图片",
  "ed.quick.uploadAttachment": "上传附件",
  "ed.quick.uploadAttachmentHint": "上传附件（任意文件）",
  "ed.quick.expandContinue": "展开继续记录",
  "ed.quick.closeOverlay": "关闭浮层",

  // 快捷工具栏
  "ed.toolbar.tag": "标签",
  "ed.toolbar.bullet": "无序列表",
  "ed.toolbar.ordered": "有序列表",
  "ed.toolbar.quote": "引号",
  "ed.toolbar.category": "分类",
  "ed.toolbar.mention": "提及",
  "ed.toolbar.gt": "插入 >",
  "ed.toolbar.code": "代码",
  "ed.toolbar.heading": "标题",
  "ed.toolbar.bold": "加粗",
  "ed.toolbar.attachment": "附件",
  "ed.toolbar.image": "图片",
  "ed.toolbar.collapse": "收起",

  // 历史列表
  "ed.history.title": "选择记录",
  "ed.history.subtitle": "载入继续编辑",
  "ed.history.backAria": "返回编辑",
  "ed.history.empty": "还没有 quick 记录",
  "ed.history.draft": "草稿",
  "ed.history.noTitle": "（无标题）",
  "ed.history.yesterday": "昨天 {time}",
  "ed.history.monthDay": "{m}月{d}日 {time}",
  "ed.history.yearMonthDay": "{y}年{m}月{d}日",

  // 输入框下提示行（分类 / 时间 / @提及）
  "ed.hint.clickToCancel": "点击高亮处取消",
  "ed.hint.catFile": "将归入「{cat}」",
  "ed.hint.catCreate": "将创建分类「{cat}」并归入",
  "ed.hint.todo": "将标记为待办",
  "ed.hint.today": "将归入今日待办（悬浮待办可见）",
  "ed.hint.stash": "保存时暂存为草稿",
  "ed.hint.defer": "只入收集库，暂不自动分拣",
  // `/稍后 <时间>`（2026-11-26 collector_a14db82e）：带时间参数时报自动取消时刻
  "ed.hint.tabComplete": "Tab 补全",
  "ed.hint.whenSet": "将设为提醒 · {when}",
  "ed.hint.whenSetRec": "将设为循环提醒 · {label} · {when}",
  // 定时意图提示行（2026-11-02，en 侧先落 zh 漏译——quick 窗显示裸键 collector_851c46dd）
  "ed.hint.schedSet": "将登记定时任务：{label} · {when} 执行（到点自动派 Agent）",
  "ed.hint.loopSet": "将登记循环任务：{label} · 首轮 {when} 执行 · {where}",
  "ed.hint.schedAnchorDefaulted": "没写时刻——默认排到凌晨空闲时段，写明可覆盖",
  "ed.hint.mentionUnknown": "@{name} 不在成员/Agent 名单",
	"ed.hint.mentionPvAgentHint": "@ 自己的 Agent 去设置 → Agent 接入 → 私有 Agent 服务器 配置",
  // @ 自己点名提示（2026-10-28 用户定稿「@ 自己就提示一下忽略」）
  "ed.hint.mentionSelf": "@{name} 是你自己，已忽略（不发送给自己）",
  "ed.hint.mentionTeamName": "全团队",
	"ed.hint.mentionTeamAgent": "团队共享",
	"ed.hint.mentionTeamAgentLine": "@team-agent · 团队共享 Agent——保存即派活到团队 Agent（本地优先）",
	// @mac 直派（2026-11-04 collector_162a93ca）
	"ed.hint.mentionMac": "Mac 上开新项目",
	"ed.hint.mentionMacLine": "@mac · Mac 本机——保存即在 Mac 的 ~/.p/projects/ 新开会话，自建项目目录着手实现",
	// @<项目名>/尾+ 新建（2026-11-04 collector_f0874721）
	"ed.hint.mentionProject": "Mac 本地项目",
	"ed.hint.mentionProjectNew": "新建本地项目",
	"ed.hint.mentionProjectLine": "@{name} · Mac 本地项目——保存即在 Mac 本机该项目目录派活",
	"ed.hint.mentionProjectNewLine": "@{name}+ · 保存即在 Mac 新建本地项目 {name} 并派活（目录已存在则直接进入）",
  "ed.hint.mentionMore": "（另有 {n} 个）",
  "ed.hint.createAgent": "新建 Agent",
  "ed.hint.createAgentAria": "新建 Agent @{alias}",
  "ed.hint.createAgentTitle": "新建 Agent 别名 @{alias}（@提及与派活立即可用）",
  "ed.hint.createAgentAdminOnly": "需管理员在设置·成员管理中新建",
  "ed.hint.createdAgent": "已新建 Agent @{alias}",

  // 浮层长按菜单（overlay-paste）
  "ed.paste.paste": "粘贴",
  "ed.paste.selectAll": "全选",
  "ed.paste.empty": "剪贴板没有可粘贴的文本",
  "ed.paste.copied": "已复制",
  "ed.paste.copyFailed": "复制失败",

  // 浮层自建选图网格
  "ed.picker.unavailable": "当前环境不可用",
  "ed.picker.needPermission": "需要照片权限——已为你发起申请，授权后再点图片选取",
  "ed.picker.noPermission": "没有照片访问权限——打开应用授权「照片和视频」后重试",
  "ed.picker.readFailed": "相册读取失败",
  "ed.picker.empty": "相册为空",
  "ed.picker.loading": "读取中",
  "ed.picker.imageFailed": "读取图片失败：{msg}",

  // AI 备注块 / 徽标
  "ed.aiNote.title": "AI 备注",
  "ed.aiNote.viewAria": "查看 AI 备注",
  "ed.aiNote.badgeHint": "Agent 备注过——点击查看备注",
  "ed.aiNote.delete": "删除备注",
  "ed.aiNote.deleteAria": "删除 AI 备注",
  "ed.aiNote.copy": "复制 AI 备注",
  // 分轮保留（2026-11-21 collector_a942a131）：存量收编轮无 at 时的轮次头占位
  "ed.aiNote.earlier": "较早",
  // 轮次时间线（2026-11-21 collector_a942a131「每一轮的指示和 AI 备注」）：来源标签
  "ed.aiNote.noExecution": "未记录执行信息",
  "ed.aiNote.timeline.ai": "AI 备注",
  "ed.aiNote.timeline.directive": "我的指示",
  // 会话 id 行（2026-11-02 collector_184543b8）：备注弹窗底部附写备注的会话
  "ed.aiNote.session": "会话 {sid}",
  "ed.aiNote.codexSessionTitle": "复制完整会话 ID，可在 ChatGPT 中定位这条 Codex 会话",
  "ed.aiNote.sessionTitle": "写这条备注的 agent 会话 id——复制后可在 CCHive 检索直达会话",
  // 处理会话行（2026-11-05 collector_d58fe23b）：条目详情/Agent 预览底部——
  // 领取处理本条目的 CC 会话 id（metadata.claimSid，MCP 领取/resolve 落档）
  "ed.session.claim": "处理会话 {sid}",
  "ed.session.claimTitle": "领取处理本条目的 agent 会话 id——复制后可在 CCHive 检索直达会话",

  // 归入「探索」的立即触发开关（2026-11-02 collector_269f99a5「像疑问联网
  // 那样加个开关，允许立即触发」——ExploreNowRow，样式对齐 AskSearchRow）
  "ed.explore.nowTitle": "归入「探索」可派 Agent 研究",
  "ed.explore.nowOn": "立即探索：开（保存后马上派出 Agent）",
  "ed.explore.nowOff": "立即探索：关（保存后在探索页点徽标触发）",
  "ed.explore.nowAria": "保存后立即探索",
  "ed.routeNow.title": "交给路由 Agent",
  "ed.routeNow.on": "开：保存后立即进入自动分拣",
  "ed.routeNow.off": "关：保存后留在收集箱（默认）",
  "ed.routeNow.aria": "保存后交给路由 Agent 自动分拣",
  // 快捷入口「路由自动分拣」开关（2026-11-15 collector_e6893e48——
  // RouterAutoSortRow，样式对齐 AskSearchRow/ExploreNowRow）

  // ── @发送 / 派活（share.ts UI 文案） ──
  "ed.share.team": "全团队",
  "ed.share.teamSent": "已发送给全团队",
  "ed.share.agentSent": "已派给 {alias}（云端 Agent 接活）",
  "ed.share.sent": "已发送",
  "ed.share.recall": "撤回发送",
  "ed.share.recalled": "已撤回发送",
  "ed.share.recallConfirmTitle": "撤回这条发送？",
  "ed.share.recallNConfirmTitle": "撤回 {n} 条发送？",
  "ed.share.recallConfirmDesc": "对方将看不到这条消息；条目会收进「已发送」底部的「已撤回」分组（可随时重新发送）。",
  "ed.share.membersFailed": "成员列表拉取失败，稍后再试",
  "ed.share.agentLabel": "{name}（@{alias}）",
  "ed.share.dispatched": "已派活 {name}（@{alias}）——干完总结会写回这条",
  "ed.share.dispatchedName": "已派活 {name}——干完总结会写回这条",
  // 排队受理（云端 agent 已收下、Mac 离线等上线后投递——lib/agent-dispatch 的 queued）
  "ed.share.dispatchQueued": "已排队——Mac 暂不在线，上线后自动派活，干完总结会写回这条",
  "ed.share.dispatchFailed": "派活失败：{msg}（条目已保存）",
  // @mac 直派派发（2026-11-04 collector_162a93ca）
  "ed.share.macDispatched": "已派发到 Mac 本机——新项目会话将在 ~/.p/projects/ 下开跑",
  "ed.share.macFailed": "Mac 派发失败：{msg}（条目已保存）",
  "ed.share.macDenied": "@mac 直派仅团队 owner 可用（目标是 owner 的 Mac 本机）",
  // @<项目名> 本地派活（2026-11-04 collector_f0874721）
  "ed.share.projDispatched": "已派发到 Mac 本机——{name} 项目会话开跑",
  "ed.share.projDispatchedNew": "已派发到 Mac 本机——将在 ~/.p/projects/ 新建项目 {name}",
  "ed.share.projFailed": "项目派发失败：{msg}（条目已复原）",
  "ed.share.projSearch": "搜索项目…",
  "ed.share.projMore": "更多项目（{n}）",
  "ed.share.projNoMatch": "无匹配项目",
  "ed.share.projDenied": "@项目派活仅团队 owner 可用（目标是 owner 的 Mac 本机）",
  "ed.share.batchProjDispatched": "已派发到 Mac 本机——{name} 项目会话开跑（{n} 条）",
  "ed.share.batchProjFailed": "批量派发失败：{msg}（条目已复原）",
  "ed.share.batchProjEmpty": "本地项目名单为空——在 Mac 桌面端打开一次后重试，或输入框 @<项目名> 派活",
	"ed.share.pvNotConfigured": "还没有配置自己的私有 Agent——先在 设置 → Agent 接入 → 私有 Agent 服务器 配置你自己的 Agent",
	"ed.share.schedPvMissing": "定时任务需要你的私有 Agent 服务器来调度执行——先在 设置 → Agent 接入 → 私有 Agent 服务器 绑定 Collector API key 并部署",
	"ed.share.schedRegistered": "已登记定时任务：{label} 首次执行 {when}（到点自动派 Agent 执行，完成后通知你）",
	"ed.share.schedNoTime": "已归入「Agent 定时/循环」，但未识别到执行时间——留给 Agent 判定，不能定时会通知你",
  "ed.share.channelDown": "通道不可达",
  // 一次性回复（2026-10-30 collector_224a60c1：收到的成员消息可回复，图文）
  "ed.share.reply": "回复",
  // 快捷表情响应（2026-11-14 collector_a636af66：收到成员消息点表情即可回应，
  // 作为回复的一种，通知不响铃）
  "ed.share.react": "快捷响应",
  "ed.share.reacted": "已回应 {emoji}",
  "ed.share.reactFail": "回应发送失败",
  "ed.share.replyTitle": "回复 {name}",
  "ed.share.openNewWin": "新窗口打开收集箱",
  "ed.share.replyPlaceholder": "回复消息…（可粘贴或添加图片）",
  "ed.share.replySend": "发送",
  "ed.share.replySent": "已回复 {name}",
  "ed.share.replyFailed": "回复发送失败——草稿已保留，可重开重试",
  "ed.share.replyImgFail": "图片上传失败，请重试",
  // 发给我的 · 交给 Agent 处理（2026-11-07 collector_89b1565d：转存退役，
  // 收到的消息直接派给 Agent；处理完给双方各发一条通知）
  "ed.share.agentAction": "发给 Agent",
  "ed.share.agentTitle": "发给 Agent 处理",
  "ed.share.agentDesc": "把 {name} 发来的这条消息交给你的 Agent 处理，可以附一句说明。处理完成后，你和对方都会收到通知。",
  "ed.share.agentNoteLabel": "附加说明（可不填）",
  "ed.share.agentNoteHint": "例如：帮我整理成可执行的行动清单",
  "ed.share.agentConfirm": "发给 Agent",
  "ed.share.agentSendingToast": "正在交给 Agent…",
  "ed.share.agentDispatched": "已发给 Agent，处理完成后会通知你和 {name}",
  "ed.share.agentFailed": "发给 Agent 失败：{msg}",
  "ed.share.agentUntitled": "共享消息",
  "ed.share.agentTaskTitle": "处理共享消息：{title}",
  "ed.share.agentTaskFrom": "来自：{name}",
  "ed.share.agentTaskNote": "我的说明",
  "ed.share.replyAddImg": "添加图片",
  "ed.share.replyRemoveImg": "移除图片",
  // 回复目标（2026-10-30 collector_10904915）：回复弹窗里明确「回的是哪条」
  "ed.share.replyingTo": "回复自",
  // 常驻回看面——顶栏快捷菜单「Agent 问答」打开）
};

export default editors;
