// 主界面骨架分片（collector_a9bec836 i18n 批量实现·分片 A）：顶栏/主视图
// 文案/空态/卡片徽标与按钮/元信息/新手教学/FAB 入口/时间格式化。
// en/main.ts 用 satisfies 对齐本文件 key——漏译编译报错。
// time.* 的相对时间 zh 值保留既有紧凑英文形态（"3m ago"）——现状产品文案，
// i18n 只补 en 侧与 Intl 日期兜底，不顺手改 zh 观感。
// 卡片菜单/动作 toast 在分片 B（actions.ts 的 actions.* key）；系统分类
// 名（提醒/疑问/链接/归档/收集箱）复用分片 B 的 cat.*——TopBar 固定项同源。
import type { Dict } from "../../types";

const main: Dict = {
  // ── 顶栏（TopBar）：logo 菜单/视图标题/离线徽标/按钮 ──
  "topbar.logo.title": "切换分类（长按进归档）",
  "topbar.logo.altMe": "我",
  "topbar.shared": "发给我的",
  "topbar.sent": "已发送",
  "topbar.menu.home": "首页",
  "topbar.menu.accountHint": "点击设置个人资料",
  // 快捷入口位（2026-10-28 collector_db1dbea9：原顶栏日志按钮位升级——
  // 系统通知/总结/日志收进一个菜单各带图标；logo 菜单系统通知入口与
  // 设置内快捷三件套/日志入口同日退役）
  "topbar.quick.aria": "快捷入口",
  "topbar.quick.notices": "系统通知",
  // Agent 问答历史入口（2026-11-21 collector_80475ce9：问答会话消息退出
  // 收集箱后的常驻回看面——浮管活跃信号，这里管历史沉淀）
  "topbar.quick.agentChat": "Agent 问答",
  "topbar.quick.digest": "总结",
  "topbar.quick.routerDaily": "路由日报",
  "topbar.quick.diag": "日志",
  // 收集箱处理开关行（2026-11-19 collector_b262c56f「放到首页快捷操作」）：
  // 用户口径「收集箱处理」= 云端路由器自动分拣（settings 行 routerAutoSort）
  "topbar.quick.autoSort": "收集箱处理",
  // 视图前进/回退按钮（2026-11-02 collector_00df8868 桌面历史栈）；mod =
  // ⌘/Ctrl+ 前缀（platform.ts 的 modPrefix，勿硬编码符号）
  "topbar.nav.back": "回退视图（{mod}[）",
  "topbar.nav.forward": "前进视图（{mod}]）",
  // 头像右侧切换/退出图标（2026-10-26 collector_f09eac3b）
  "topbar.account.switch": "切换账户",
  "topbar.account.signout": "退出登录",
  "topbar.account.add": "添加账户",
  "topbar.account.added": "已添加并切换到 {email}",
  "topbar.account.switched": "已切换到 {email}",
  "topbar.account.expired": "该账户登录已过期，请重新验证登录",
  "topbar.account.notMember": "该账户不是本应用成员",
  "topbar.account.switchFail": "切换失败，请重试",
  "topbar.tree.collapse": "收起 {name} 的子类",
  "topbar.tree.expand": "展开 {name} 的子类",
  "topbar.tree.edit": "编辑分类 {path}",
  "topbar.tree.idle": "暂无待处理",
  "topbar.stale": "离线快照",
  "topbar.stale.title": "实时连接未就绪，正在展示本地快照，连上后自动更新",
  "topbar.import": "导入",
  "topbar.import.title": "粘贴文本按分隔符拆条批量导入",
  "topbar.new": "新建",
  "window.pin": "窗口置顶",
  "window.unpin": "取消窗口置顶",
  "window.pinFailed": "无法更改窗口置顶状态，请重试",
  "topbar.todoFloat": "待办浮窗",
  "window.resizeFailed": "无法调整窗口宽度，请重试",
  "topbar.log.offline.title": "实时连接已断开（本地照常可用，保存进队列自动补推）——打开菜单选「日志」会先立即重连",

  "topbar.theme": "切换主题",
  "topbar.search": "搜索...",

  // ── 主视图（Main）：链接复制/加载更多/视图提示条/空池文案 ──
  "main.urlCopied": "链接已复制 · 按住 {mod} 点击直接打开",
  "main.linkCopiedTouch": "链接已复制",
  "main.loadMore.none": "没有匹配的条目——加载更早的记录试试",
  "main.loadMore.resolved": "加载更早的已完成（已加载 {n} 条）",
  "main.loadMore.items": "加载更早的条目",
  // 订阅级错误（2026-11-24 collector_f095002a）：查询被服务端拒绝且无本地
  // 数据时显示（连接本身仍 open，写路径照常；不要渲染成「这个账号没数据」）
  "main.subError.title": "该查询拉取失败",
  "main.subError.desc": "服务端拒绝了这条查询（可能数据量超出限制），已保存的数据与其他功能不受影响，稍后会自动重试。",
  // 新建不定位 toast（2026-11-08 collector_0a76a6c8「统一 toast 提示，toast
  // 里边放一个可跳转的 action」）：保存后原地不动，点「查看」才跳转定位
  "main.savedToast": "已保存",
  "main.savedJump": "查看",
  // 搜索结果分组聚焦（2026-10-30 collector_13b2acd4「能筛选收集箱、已完成
  // 这些」）：搜索分组上方的范围 chips——点组名只看该组
  "main.searchScopeAll": "全部",
  "main.sharedHint": "发给我的 {n} 条——logo 菜单返回首页",
  // 已发送视图（2026-10-28 collector_b1534ce7 视图 + collector_1b50cca5
  // 消息卡/预览）：@成员/群发的发送记录（@agent 派活留在工作面不进此视图）
  "main.sentHint": "已发送 {n} 条——logo 菜单返回首页",
  // 已发送·收件人分组折叠（2026-10-29 collector_4e75ae96）：组头即开关
  "main.sentGroupCollapse": "折叠该组",
  "main.sentGroupExpand": "展开该组",
  "main.sent.prefix": "发给",
  "main.sent.to": "发给 {name}",
  "main.sent.theirTr": "对方看到的译文（{lang}）",
  "main.sent.translated": "已生成对方语言的译文",
  "main.sent.trGenerating": "正在为对方生成译文…",
  // 收件人未设置常用语言（2026-11-02 collector_4b13a236）：发送侧无从预译
  // 的解释行——对方 App 会按其设备语言自动翻译（收件侧本地兜底）
  "main.sent.trNoLang":
    "对方未设置常用语言，无法预先生成译文；对方 App 会按其设备语言自动翻译",
  "main.sent.edit": "编辑",
  // 已读回执（2026-10-30 collector_deb184d9「对方能看到是否已读」——发送方
  // 视角；收件人点开「发给我的」预览即回执）
  "main.sent.read": "已读",
  "main.sent.unread": "未读",
  "main.sent.readAt": "已读 · {time}",
  "main.sent.readN": "{n} 人已读",
  // 已读三态名单 tooltip（2026-11-02 collector_e77a534f「要知道谁看过了谁
  // 没看过；hover 的 tooltip 能看到具体是谁读了谁没读」）——全读绿双勾、
  // 部分读灰双勾、没人读不渲染；title 多行 \n 拼接
  "main.sent.readNM": "{read}/{total} 人已读",
  "main.sent.readStateAll": "全部已读（{n}）：{names}",
  "main.sent.readStatePart": "部分已读（{read}/{total}）",
  "main.sent.readList": "已读：{names}",
  "main.sent.unreadList": "未读：{names}",
  // 处理状态徽章（2026-11-08 collector_5ebc340d「应该给条目增加状态机：显示
  // 条目或任务的认领状态……方便筛查和观察进展」）：发送方「已发送」视图的
  // 进度四态——未读（静默）→已读（双勾）→处理中（claimed：交给 Agent 的
  // 认领回执）→已处理（对方回复到达）；收件侧提示条同键族
  "main.proc.claimed": "处理中",
  "main.proc.claimedTitle": "已交给 Agent 处理 · {time}",
  "main.proc.claimedAt": "处理中 · {time}",
  "main.proc.done": "已处理",
  "main.proc.doneTitle": "对方已回复——点开查看对话",
  "main.proc.agentBanner": "已交给 Agent 处理",
  "main.proc.agentBannerAt": "已交给 Agent 处理 · {time}",
  // 已读名单弹层（2026-11-05 collector_63cf87f2「点双勾 tooltip 显示哪些
  // 成员读了哪些没读」）：移动端点击 Popover / 桌面 hover Tooltip 的逐行
  // 名单两节标题
  "main.sent.rosterRead": "已读",
  "main.sent.rosterUnread": "未读",
  "main.sent.rosterAll": "全部已读（{n}）",
  // 已发送卡片动作行「查看」（2026-10-30 collector_1868b343：点卡片进编辑，
  // 预览降为显式动作——收件人/时间/译文核对/撤回）
  "main.sent.view": "查看",
  // 对话线程（2026-10-30 collector_10904915「回复要绑到同一个会话里，能方便
  // 查看整个对话过程」）：同一条分享往来的原文 + 每轮回复铺成一段对话
  "main.thread.title": "对话记录",
  "main.agentAutoReply": "Agent 自动回复",
  // 预览头部代发文案（同上）：shared-agent 回执之外 agent: 来源（替发送者带话）
  "main.agentSentBy": "Agent 代发",
  "imp.banner": "正在以 {email} 的身份调试 · 剩余 {v} 分钟",
  "imp.exit": "退出调试",
  "main.thread.count": "{n} 条消息",
  "main.thread.readFold": "已读 {n} 条",
  "main.thread.empty": "这段对话的消息已不可见",
  "main.thread.replyTo": "回复自",
  // 链根行预览里的整段对话入口（2026-11-11 collector_5aee1568）：本条不是
  // 回复（无「回复自」行）但链上有回复时的一键跳转
  "main.thread.viewFull": "查看对话记录",
  "main.thread.replies": "{n} 条回复",
  "main.thread.me": "我",
  // 会话卡头部（2026-11-08 collector_3ae5be5b「以会话为单位」）：同段对话
  // 多条消息合并成一张卡时的无「回复自」兜底标题
  "main.thread.card": "会话",
  // 预览弹窗内会话切换（2026-11-11 collector_bbd8103d）：底部中间 ‹ n/N ›
  // 在同段对话的各条消息间切换
  "main.thread.prev": "上一条",
  "main.thread.next": "下一条",
  // 收件横幅（shared-banner，2026-10-28 @发送四连修④）：别人 @ 我的新条目
  "main.sharedBanner.n": "{n} 条新内容发给了我",
  // 收件横幅带发送者身份（2026-11-08 collector_4d42f868「横幅也是，带上
  // 对方头像」）：单人「{name} 发来 {n} 条消息」；多人「{name} 等 {k} 人」；
  // 名字为空兜下方的 main.sharedSenderFallback（不猜身份）
  "main.sharedBanner.from1": "{name} 发来 {n} 条消息",
  "main.sharedBanner.fromMulti": "{name} 等 {k} 人发来 {n} 条消息",
  "main.sharedBanner.tap": "点击查看",
  "main.extraWinHint": "收集箱已在新窗口打开——可拖动移位",
  // 消息已更新横幅（2026-11-02 collector_a656f14d）：已读过的收件消息被
  // 发送者改版——sky 区别于新到达的 emerald；点击直达预览并展开 diff
  "main.sharedUpdBanner.n": "{n} 条消息已更新",
  "main.sharedUpdBanner.tap": "点击查看变更",
  // 发给我的·只读预览（2026-10-28 collector_530cb8ce）：译文完整 + 原文折叠
  "main.preview.showOriginal": "查看原文",
  "main.preview.hideOriginal": "收起原文",
  "main.preview.translating": "正在翻译…",
  // md 正文图片（2026-11-07 collector_d0a09e4f）：img-pending 标记在收件端
  // 不可解析（发送方本地上传队列）——渲染为占位而非 0 高不可见
  "main.preview.imgPending": "图片待同步",
  // 连续多个 pending 折叠成一行（2026-11-12 collector_f607d33c「只有一张图
  // 搞这么多占位」）：N 张未上传图合并提示，不再逐个大块
  "main.preview.imgPendingN": "{n} 张图片待同步",
  // 上传进度可见（2026-11-15 collector_9ba4020f）：pending 占位在本端
  // 队列正在传/刚失败时给可读状态（收件端 marker 无进度，回落静态文案）
  "main.preview.imgUploading": "上传中 {p}%",
  "main.preview.imgRetrySoon": "上传失败，恢复网络后自动重试",
  // 手动重试 + 远端自愈（2026-11-19 collector_b49c6573「没传成功一点指示
  // 都没有？也不支持手动重传？」）：pending 占位可点——本机唤醒重传 /
  // 云端已有文件就地修复 body / 都没有给诚实文案
  "main.preview.imgRetryTap": "点击重试",
  "main.preview.imgPendingLocal": "图片待同步 · 点击重试",
  "main.preview.imgProbing": "正在检查云端…",
  "main.preview.imgDeadLocal": "本地文件已丢失",
  "main.preview.imgDeadHint": "本地文件数据已丢失，无法重传——请重新插入该文件",
  "main.preview.imgRetryQueued": "已触发重试上传",
  "main.preview.imgRetryHealed": "云端已有该文件，链接已修复",
  "main.preview.imgRetryWaiting": "文件还没上传到云端：它在原设备的上传队列里，原设备联网打开应用后会自动上传",
  // 变更 diff 折叠区（share-update，2026-11-02 collector_a656f14d）：发送者
  // 改版过这条消息——「查看变更」展开红删绿增对比
  "main.preview.diffAt": "更新于 {time}",
  "main.preview.showDiff": "查看变更",
  "main.preview.hideDiff": "收起变更",
  "main.preview.emptyTitle": "（无标题）",
  // 大屏/小窗切换（2026-11-08 collector_003c773b「大型报告不能展开查看，
  // 空间局促，应增加消息可全屏展开能力」；Agent 回复默认大屏起手）
  "main.preview.expand": "全屏查看",
  "main.preview.compact": "小窗查看",
  // 消息卡（2026-10-28 样式适配场景；2026-10-30 collector_deb184d9 起视图
  // 本体改一般卡片，词条供预览头部「来自 X」与兜底名共用）
  "main.sharedSenderFallback": "团队成员",
  // 收件侧隐藏（2026-10-30 collector_jvgkrkik「别人发来的，不能删除，改成
  // 隐藏吧……隐藏起来的默认折叠，之后展开还能恢复」——软删除语义升级）
  "main.sharedHide": "隐藏这条消息",
  "main.sharedHiddenTitle": "已隐藏",
  "main.sharedHiddenToast": "已隐藏，可在「已隐藏」分组展开恢复",
  // 收件侧组级一键隐藏＋多选批量隐藏（2026-11-08 collector_6f769457
  // 「发给我的视图条目无法选择／整组隐藏没了」——与发件侧 gKKWjVFU 对称）
  "main.sharedHideGroup": "隐藏本组",
  "main.sharedHideGroupConfirmTitle": "隐藏这 {n} 条消息？",
  "main.sharedHideGroupConfirmDesc": "仅从你这边收起，发送者不受影响；可在底部「已隐藏」分组恢复。",
  "main.sharedHiddenNToast": "已隐藏 {n} 条，可在「已隐藏」分组展开恢复",
  "main.sharedUnhide": "恢复显示",
  "main.sharedUnhiddenToast": "已恢复到「发给我的」",
  // 收件侧直接删除（2026-11-07 collector_d3eef70a「发给我的消息也要支持直
  // 接删除」）：比隐藏更彻底，不进「已隐藏」分组、无恢复入口；发送者原件不动
  "main.sharedRemove": "删除这条消息",
  "main.sharedRemovedToast": "已删除",
  "main.sharedRemoveConfirmTitle": "删除这条消息？",
  "main.sharedRemoveConfirmDesc": "将从「发给我的」中彻底移除，无法恢复。对方那边不受影响。",
  "main.sharedRemoveConfirmYes": "删除",
  "main.sharedUnread": "未读",
  "main.sharedUnreadGroup": "本组 {n} 条未读",
  "main.sharedFrom": "来自 {name}",
  // 发件侧隐藏（2026-11-02 collector_c2a125f2「不对，已发送的消息要支持
  // 隐藏，而不是删除」）+ 撤回落位（collector_f606093c「撤回的放已撤回
  // 折叠分组，不回收集箱」）——与收件侧隐藏对称的视线收纳
  "main.sentHide": "隐藏",
  "main.sentHiddenTitle": "已隐藏",
  "main.sentHiddenToast": "已隐藏，可在「已隐藏」分组展开恢复",
  // 组级一键隐藏＋多选批量隐藏（2026-11-03 collector_2d96849a）
  "main.sentHideGroup": "隐藏本组",
  "main.sentHideGroupConfirmTitle": "隐藏这 {n} 条已发送消息？",
  "main.sentHideGroupConfirmDesc": "仅从你这边隐藏，对方不受影响；可在底部「已隐藏」分组恢复。",
  "main.sentHiddenNToast": "已隐藏 {n} 条，可在「已隐藏」分组展开恢复",
  "main.sentUnhide": "恢复显示",
  "main.sentUnhiddenToast": "已恢复显示",
  "main.sentRecalledTitle": "已撤回",
  "main.sentResend": "重新发送",
  "main.sentResendToast": "已重新发送",
  "main.archiveHint": "已归档 {n} 条——logo 菜单返回首页",
  "main.searchEmpty": "没有匹配的条目",
  "main.loading": "正在载入本账号的数据…",
  "main.emptyCat": "这个分类还没有待处理条目",
  "main.emptyInbox": "收集箱还是空的——记下第一条想法吧",

  // ── 决策视图（DecisionView，2026-11-23 collector_21fe5580 cc 提问卡片）──
  "decision.hint": "Agent 提问在这里等你拍板——点选项即回答",
  "decision.waiting": "等待你的决策",
  "decision.answered": "已决策",
  "decision.timeout": "等待超时（仍可回答留档）",
  "decision.answeredAt": "决策于 {time}",
  "decision.multiHint": "可多选——点一个即提交当前选择",
  "decision.empty": "没有等待中的决策",
  "decision.answerFail": "回答失败，请重试",
  "decision.source": "来源 {src}",

  // ── 分类视图提示条（CategoryViewHint）──
  "catview.hint": "「{cat}」· {n} 条——logo 菜单切换视图",
  "catview.subcats": "查看子分类",
  "catview.subcats.title": "查看子分类 / 切换视图",
  "catview.deleteAria": "删除分类",
  "catview.deleteTitle": "删除该分类（含子分类与全部条目，删前确认、入回收站）",
  "catview.archiveAria": "归档整个分类",
  "catview.archiveTitle": "归档该分类下全部条目（可去归档视图恢复）",

  // ── 已处理分组（ResolvedSection）──
  "resolved.title": "已完成",
  "resolved.loading": "正在整理…",
  // 日期分组（2026-10-28 collector_2d9fe9c8）：最近按日 / 更早按周 / 再早按月
  "resolved.group.today": "今天",
  "resolved.group.yesterday": "昨天",
  "resolved.group.day": "{mon}{d}日",
  "resolved.group.week": "{mon1}{d1}日 – {mon2}{d2}日",
  "resolved.group.month": "{mon}",
  "resolved.group.monthYear": "{y}年{mon}",

  // ── 空态（EmptyState）──
  "empty.shared.title": "还没有收到分享的内容",
  "empty.shared.desc": "成员 @发送 分享给你的条目会出现在这里。",
  "empty.sent.title": "还没有发送的条目",
  "empty.sent.desc": "用 @发送 给团队成员的条目会出现在这里，收发对称的消息流。",
  "empty.archive.title": "没有归档条目",
  "empty.archive.desc": "点卡片左下角归档按钮，归档的条目在这里。",
  "empty.cat.title": "分类空了",
  "empty.cat.desc": "「{cat}」下没有内容——归类或长按卡片把条目移进来。",
  "empty.home.title": "收集箱还是空的",
  "empty.home.desc": "记下第一条想法吧——点下方按钮手动新建。",
  "empty.backHome": "返回首页",
  "empty.manualNew": "手动新建",

  // ── 新手教学（use-main-boot 的导航 toast）──
  "hint.nav.touch": "小提示：点 logo 切换分类 · 长按 logo 进归档 · 长按卡片归类",
  "hint.nav.pointer": "小提示：点 logo 切换分类与归档 · 卡片下的文件夹图标归类",

  // ── 新人指引（Onboarding）：步骤标题/描述/按钮 + 预览示意 fixture ──
  // demo.* 是教学动画的演示数据（虚构分类名/语音句/速记尾巴），非用户内容。
  "ob.title": "新人指引",
  "ob.next": "下一步",
  "ob.start": "开始使用",
  "ob.step1.title": "一切从 logo 开始",
  "ob.step1.desc": "点左上角 logo 打开分类菜单——收集箱、各分类、归档都在这里切换。移动端长按 logo 直达归档。",
  "ob.step2.title": "点文件夹图标，归类收纳",
  "ob.step2.desc": "点卡片上的文件夹图标弹出归类浮窗（桌面是 hover 卡片右上角的按钮），点分类即收纳，条目自动移出收集箱。",
  "ob.step3.title": "按住说话，松手即存",
  "ob.step3.desc": "长按右下角按钮说话，松手自动存成条目（移动端）；桌面端快捷键随时唤起 quick 小窗速记。",
  "ob.step4.title": "输入 / 直接归类",
  "ob.step4.desc": "速记里输入 /分类名，保存时自动归类；+新分类 顺路新建。#标签 和日期时间也会被自动识别。",
  "ob.demo.menuHome": "首页 · 未分类",
  "ob.demo.cat": "生意",
  "ob.demo.voice": "下午三点开会",
  "ob.demo.slashTail": "记一笔进货",
  "ob.demo.slashHint": "将归入「生意」",

  // ── 首登资料设置弹窗（ProfileSetup，2026-10-26 collector_b620918c）──
  "ps.title": "完善你的资料",
  "ps.desc": "设置头像、用户名与显示名——团队成员会看到（@发送、成员列表、@提及头像）。",
  "ps.username": "用户名",
  "ps.usernameHint": "3-32 位小写字母开头（字母/数字/连字符），@提及用——可修改",
  "ps.usernameInvalid": "用户名须为 3-32 位小写字母开头（字母/数字/连字符）",
  "ps.name": "显示名",
  "ps.nameHint": "成员列表与卡片上展示的名字，可留空",
  "ps.email": "邮箱",
  "ps.emailHint": "登录邮箱（用于接收验证码），暂不支持在此修改",
  "ps.skip": "稍后再说",
  // 自定义头像（2026-10-28 collector_ed5191da「完善资料弹窗要支持自定义头像」）
  "ps.avatarChange": "设置头像（点头像选图）",
  "ps.avatarUpdated": "头像已更新",
  "ps.imgFail": "图片处理失败，请换一张试试",
  "ps.done": "完成",
  "ps.saved": "资料已保存",

  // ── FAB 入口提示（QuickEntry）──
  "fab.new": "新建",
  "fab.new.title": "新建 · 长按语音",
  "fab.new.beside": "新建（弹窗旁）",
  "fab.new.voice": "新建（长按语音录入）",

  // ── 卡片（item-card）：徽标/due badge/标签/AI 建议行/动作按钮 aria·title ──
  "card.defer.label": "稍后",
  "card.defer.title": "暂不被路由器自动分拣——点击设置取消时间或取消稍后（长按或右键菜单可操作）",
  // 定时取消（2026-11-26 collector_a14db82e）：徽标直显取消时刻 / 已到期态
  "card.defer.until": "稍后 · {when}",
  "card.defer.titleUntil": "暂不被路由器自动分拣——{when} 自动取消；点击调整或取消稍后（长按或右键菜单可操作）",
  "card.defer.expired": "稍后已到期",
  "card.defer.titleExpired": "已到取消时间，路由器下轮巡检恢复自动分拣；点击调整或取消稍后",
  // 「稍后到…」弹窗（components/defer-time-dialog）
  "card.defer.dialogTitle": "稍后到…",
  "card.defer.dialogDesc": "到点自动取消「稍后」，条目重新进入自动分拣。也可以直接取消稍后。",
  "card.defer.release": "取消稍后",
  "card.defer.dialogDate": "日期",
  "card.defer.dialogTime": "时刻",
  "card.defer.pick.h1": "1 小时后",
  "card.defer.pick.h4": "4 小时后",
  "card.defer.pick.midnight": "今天 24:00",
  "card.defer.pick.tomorrow": "明天 {hm}",
  "card.defer.pick.d3": "3 天后",
  "card.defer.apply": "设为稍后",
  "card.defer.applyUpdate": "更新取消时间",
  "card.defer.untilHint": "将于 {when} 自动取消，条目重新进入自动分拣。",
  // ── 用户指示行内条（2026-10-29 collector_d15cffcf）：继续指示
  //    直显卡片，点开看全文 ──
  "card.resumeNote.title": "你的指示",
  "card.resumeNote.hint": "查看本轮继续指示",
  "card.resumeNote.at": "给出于 {time}",
  // ── 发送徽标（2026-10-28 collector_1b50cca5）：发给谁一眼可辨 ──
  "card.sentBadge.to": "发给 {name}",
  "card.sentBadge.team": "发给全团队",
  "card.sentBadge.plain": "已发送",
  "card.sentBadge.title": "已发送条目——点开编辑（收件人/译文核对在已发送视图的「查看」）",
  // ── 收件徽标（2026-10-30 collector_deb184d9 一般卡片化）：来自谁 ──
  "card.fromBadge.from": "来自 {name}",
  "card.fromBadge.plain": "来自团队成员",
  "card.doneBy.title": "由 {name} 标记完成",
  "card.fromBadge.title": "发给你的条目——点开查看（发送者/时间/译文），点开即回执已读",
  // 已更新徽标（2026-11-02 collector_a656f14d）：发送者改版过我已读过的
  // 消息——amber「待看」性质；点开预览回执刷新即消
  "card.editedBadge.label": "已更新",
  // ── 已读/未读标识（2026-11-05 collector_da60c1a4「发给我的条目，已读的
  //    要有所标示」）：逐条阅读状态——点开预览回执即已读 ──
  "card.unreadBadge.label": "未读",
  "card.unreadBadge.title": "还没看过这条消息——点开查看，即标已读",
  "card.readBadge.label": "已读",
  "card.readBadge.title": "已看过这条消息",
  "card.editedBadge.title": "发送者更新过这条消息——点开查看变更（diff）",
  "card.editedBadge.titleAt": "内容已更新 · {time}",
  // ── 回复徽标（2026-10-30 collector_10904915）：这条是针对哪条的回复 ──
  "card.replyTo": "回复自",
  "card.replyToTitle": "这条是回复——点击查看整段对话",
  // ── 路由徽标（2026-10-26 collector_17cfb158）：Agent 留箱 → 手动指定项目 ──
  "card.route.badgeHint": "路由 Agent 处理过、无法确定归属——点击手动指定项目",
  "card.route.badgePending": "已手动指定 {project}，派发未完成——点击重试",
  "card.route.assignAria": "手动指定路由项目",
  "card.route.title": "手动指定路由项目",
  "card.route.agentLeft": "路由 Agent：{reason}",
  "card.route.pendingHint": "已指定 {project} 但派发未完成（离线或通道异常）——可重试或换项目",
  "card.route.lastError": "上次派发失败：{msg}",
  "card.route.tagPrefill": "已按项目标签「{project}」回填——可直接派发，或改成其他项目",
  "card.route.inputPh": "项目名，如 cchive",
  "card.route.assign": "指定并派发",
  "card.route.invalid": "项目名不合法（非空、不含路径与空格）",
  "card.route.footHint": "指定后打项目标并派发 Agent 会话到该项目处理；派发失败时项目标保留，目标项目的会话仍可见。",
  "card.aiAnswer": "AI 解答",
  // 「今日」执行标识（2026-11-23 collector_fe774c39 搜索结果待办组）
  "card.todayBadge": "今日",
  // Agent 探索徽标 + 成果弹窗（2026-10-26 collector_9371ff4d）
  "card.explore": "Agent 探索",
  "card.explore.viewAria": "查看 Agent 探索成果",
  "card.explore.badgeHint": "云端 Agent 探索过——点击查看成果",
  "card.explore.running": "探索中",
  "card.explore.pending": "等待探索",
  "card.explore.failed": "探索失败",
  "card.explore.cancelled": "探索已取消",
  // 手动触发（2026-10-29 collector_4bdb52a6）：idle = 探索分类里未被触发过，
  // Badge 即触发按钮；requested = 已点等派发
  "card.explore.idle": "开始探索",
  "card.explore.idleAria": "派 Agent 探索这条条目",
  "card.explore.idleHint": "点击派 Agent 探索（默认不自动触发）",
  "card.explore.requested": "已请求探索",
  "explore.title": "Agent 探索成果",
  "explore.copy": "复制成果",
  // 执行会话定位（2026-11-02 collector_9fbc952f「带上执行会话的 session id，
  // 方便 copy 后定位」）——key 只留 footer 复制按钮（2026-11-02 collector_934ee3cb
  // 用户实锤「不要把这个放标题下」：meta 行的长 uuid 前缀已移除）
  "explore.copySession": "复制会话 ID",
  "explore.retry": "重新探索",
  "explore.empty": "云端 Agent 还没有写回成果。",
  "explore.runningHint": "云端 Agent 正在探索，完成后成果会自动出现在这里。",
  "explore.pendingHint": "已请求探索，等待路由器派发（Mac 空闲时执行）。",
  "explore.failedHint": "本次探索未完成，可点击「重新探索」再试。",
  "explore.cancelledHint": "探索任务已取消（条目被移出「探索」分类）。",
  "explore.at": "写回于 {time}",
  "card.voice": "语音录入",
  "card.agent": "Agent 写入",
  "card.agent.from": "Agent 写入（{name}）",
  // Agent 代发文字胶囊（2026-11-08 collector_7e90104b）：收件侧的 agent 写消息卡
  "card.agentSent": "Agent 代发",
  "card.agentSentFrom": "Agent 代发 · {name}",
  "card.due.from": "识别自「{text}」",
  "card.due.rec": "循环 · {label}",
  "card.due.recFrom": "循环 · {label} · 识别自「{text}」",
  "card.due.ended": "已结束",
  "card.due.endedHint": "提醒已于 {when} 结束",
  "card.due.cancelRec": "取消循环提醒",
  "card.due.cancel": "取消时间识别",
  "card.due.cancelHint": "不是日期时间？点击取消",
  "card.tag.remove": "移除标签 {tag}",
  "card.tag.removeTitle": "移除「{tag}」",
  "card.autoCat.suggest": "AI 建议归入「{cat}」",
  "card.autoCat.accept": "确认归入",
  "card.autoCat.dismiss": "忽略建议",
  "card.autoCat.dismissTitle": "忽略（留在收集箱）",
  "card.reopen": "撤销已解决",
  "card.resolve": "标记已解决",
  "card.reopen.title": "撤销——回到待处理",
  "card.resolve.title": "标记已解决（归入已完成分组）",
  // 待阅卡片「标记已完成」按钮（2026-10-27 待阅体系，collector_7cc53735）
  "card.markReviewed": "标记已完成",
  "card.markReviewed.title": "我已看过——标记为已完成（退出待阅）",
  // Agent 预览弹窗·未解决在途态的同名按钮提示（2026-10-30 collector_66cf36f8）
  "card.markReviewed.fromOpen": "看完直接标记为已完成（销账）",
  "card.copy.title": "复制这条内容（可读文本，已剥 ** 等标记）· {mod} 点击带标签 · 移动端长按复制图文",
  "card.categorize": "归类",
  "card.categorize.title": "归类（移入分类）",
  "card.todoGroup": "归入分组",
  "card.todoGroup.title": "归到某个待办分组",
  "card.restore": "恢复",
  "card.archive": "归档",
  "card.restore.title": "恢复到主页",
  "card.archive.title": "归档（不在主页显示，logo 切换查看）",
  "card.todoFloat.title": "待办浮窗（悬浮到屏幕右上角，关闭主窗口）",
  "card.delete.title": "删除这条内容",

  // ── 元信息（meta-spot）：行标签/来源全称/分类口径/ID 复制 ──
  "meta.source": "来源",
  "meta.agent.from": "Agent 写入 · {name}",
  "meta.src.quick-droid": "键入快录 · Android",
  "meta.src.quick-voice": "语音快录 · Android",
  "meta.src.quick-pc": "快捷小窗 · 桌面",
  "meta.src.quick-overlay": "悬浮球快录 · Android",
  "meta.src.desktop": "主窗编辑 · 桌面",
  "meta.src.web": "主窗编辑 · 网页",
  "meta.src.import": "批量导入",
  "meta.src.mcp": "MCP · agent",
  "meta.process": "整理",
  "meta.process.done": "AI 已整理 · {time}",
  "meta.category": "分类",
  "meta.manualCat": "手动分类 · {cat}",
  "meta.aiCat": "AI 归类{conf} · {cat}",
  "meta.aiCat.reverted": "曾 AI 判「{cat}」后回收集箱",
  "meta.created": "创建",
  "meta.edited": "编辑",
  "meta.resolved": "解决",
  "meta.relSuffix": "（{rel}）",
  "meta.idCopied": "ID 已复制",
  "meta.copyId": "复制条目 ID",
  "meta.view": "查看条目元数据",

  // ── 时间格式化（when-parse 的 formatWhen/recurringLabel、cards 的 formatDate）──
  // 相对时间 zh 保留现状紧凑英文（见文件头注释）。
  "time.now": "just now",
  "time.minAgo": "{n}m ago",
  "time.hourAgo": "{n}h ago",
  "time.dayAgo": "{n}d ago",
  "time.today": "今天 {hm}",
  "time.tomorrow": "明天 {hm}",
  "time.thisYear": "{md} {hm}",
  "time.crossYear": "{y}-{md}",

  // ── 循环（定期）标签（recurringLabel）──
  "rec.monthly": "每月 {dom} 号",
  "rec.quarterly": "每季度 {dom} 号",
  "rec.quarterlyBare": "每季度",
  "rec.monthsSuffix": "（{months} 月）",
  "rec.weekly": "每周{wd}",
  "rec.yearly": "每年 {mon} 月 {d} 号",
  "rec.yearlyFest": "每年{fest}",
  "rec.daily": "每天",
  "rec.everyDays": "每 {n} 天",
  "rec.hourly": "每小时",
  "rec.everyHours": "每 {n} 小时",
  "rec.everyMinutes": "每 {n} 分钟",
  "rec.generic": "定期",
  "rec.weeklyBare": "每周",
  "rec.monthlyBare": "每月",
  "rec.yearlyBare": "每年",
};

export default main;
