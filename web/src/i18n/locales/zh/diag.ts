// 应用日志字典（域：lib/diag.ts 的 logDiag 历史消息模板 + dumpDiag 文案）。
// ⚠️ `diag.msg.*` 的值同时是**匹配模板**：lib/diag.ts 用这些中文模板去识别
// 各调用点写进来的 detail 原文（动态段写成 {var}），命中后按当前语言取文案。
// 因此这里的每个模板必须与调用点原文逐字一致（全角/半角标点、空格都算），
// 否则不会命中、原文原样透传（中文用户无感，英文用户看到中文）。
// en/diag.ts 对齐 key；模板结构（{var} 位置）两语言必须一致。
import type { Dict } from "../../types";

const diag: Dict = {
  // ─── quick 小窗 / FAB / 编辑器 ───
  "diag.msg.fabOpenNew": "openNew: 开快录 sheet（cat={cat}）",
  "diag.msg.fabOpenNewVoice": "openNew: 开快录 sheet（cat={cat} voice）",
  "diag.msg.asrVoiceStartFail": "语音启动失败: {msg}",
  "diag.msg.fabTouchendNoVoice": "touchend: 长按未成声，吞尾随 click",
  "diag.msg.fabStaleVoice": "{src}: 收尾滞留语音会话",
  "diag.msg.fabTapOpenNew": "{src}: tap -> openNew（askFloat={flag}）",
  "diag.msg.fabClickGuarded": "click: 已被 touch 处理（守卫吞掉）",
  "diag.msg.autoReady": "新建弹窗 onReady",

  // ─── 图片 outbox / 附件 ───
  "diag.msg.imgBlobPersistFail": "blob 持久化失败（该图将无法重传）：{msg}",
  "diag.msg.imgDeletedDequeue": "图已删除，出队（编辑器移除且条目无引用）",
  "diag.msg.imgGiveUpInvisible": "放弃回填：条目持续不可见（{url}）",
  "diag.msg.imgWaitVisible": "已上传，等条目可见后回填（第 {n} 轮）",
  "diag.msg.imgRetryOk": "重传成功 → {url}（回填 {n} 条）",
  "diag.msg.imgGiveUpBlob": "放弃：blob 缺失 {n} 轮（图数据不可恢复，出队）",
  "diag.msg.imgDefer": "暂缓：{msg}",
  "diag.msg.imgBackfillRereadFail": "写前重读失败（{id}）：{msg}",
  "diag.msg.imgBackfillLocal": "服务端重读失败，按本地最新正文回填（{id}）：{msg}",
  "diag.msg.attachInserted": "{label}（{type}，{kb}KB）→ 占位已插入",
  "diag.msg.attachInsertFail": "{label}（{type}，{kb}KB）→ 插入失败（未进文档）",
  "diag.msg.uploadOk": "成功 → {url}",
  "diag.msg.uploadQueued": "失败入队（离线优先，恢复后自动重传）：{msg}",
  "diag.msg.uploadCosDirect": "超过单请求上限（{mb}MB）→ 改走 COS 直传",
  "diag.msg.imgDeadBlobMissing": "blob 缺失 {n} 轮：本地文件数据丢失，标记不可恢复",
  "diag.msg.replicaSkipOversize": "跳过镜像：{mb}MB 超 48MB 复制上限",

  // ─── AI 归类 / 问询 ───
  "diag.msg.classifyFail": "classify 失败：{msg}",
  "diag.msg.classifyFailHintServer":
    "classify 失败：{msg}（同源 GET 正常 → 疑似服务端异常被 CORS 屏蔽，非本机网络）",
  "diag.msg.classifyFailHintHttp": "classify 失败：{msg}（同源 GET HTTP {status}）",
  "diag.msg.classifyFailHintNetwork":
    "classify 失败：{msg}（同源 GET 也不通 → 本机网络不可达）",
  "diag.msg.askFail": "ask 失败：{msg}",
  "diag.msg.askFailHintServer":
    "ask 失败：{msg}（同源 GET 正常 → 疑似服务端异常被 CORS 屏蔽，非本机网络）",
  "diag.msg.askFailHintHttp": "ask 失败：{msg}（同源 GET HTTP {status}）",
  "diag.msg.askFailHintNetwork": "ask 失败：{msg}（同源 GET 也不通 → 本机网络不可达）",
  "diag.msg.askQuickDone": "quick 即时问询 {id} 耗时 {ms}ms",
  "diag.msg.askQuickFail": "quick 即时问询失败（主窗兜底）：{msg}",
  "diag.msg.askQuickFailHintServer":
    "quick 即时问询失败（主窗兜底）：{msg}（同源 GET 正常 → 疑似服务端异常被 CORS 屏蔽，非本机网络）",
  "diag.msg.askQuickFailHintHttp":
    "quick 即时问询失败（主窗兜底）：{msg}（同源 GET HTTP {status}）",
  "diag.msg.askQuickFailHintNetwork":
    "quick 即时问询失败（主窗兜底）：{msg}（同源 GET 也不通 → 本机网络不可达）",
  "diag.msg.catLearned": "已学习「{name}」（{n} 条样本 {ms}ms）",
  "diag.msg.catLearnFail": "学习「{name}」失败：{msg}",
  "diag.msg.catCrossFail": "交叉验证失败：{msg}",
  "diag.msg.autoRunDispatched": "已派发 {id}（分类「{cat}」→ {cwd}，落点 {where}）",
  "diag.msg.autoRunDispatchedDevice":
    "已派发 {id}（分类「{cat}」→ {cwd} @{device}，落点 {where}）",
  "diag.msg.autoRunFail": "派发失败 {id}：{msg}（10 分钟后重试）",
  // 手动路由（2026-10-26 日志缺英文补录）
  "diag.msg.routeManualOk": "手动路由已派发 {id} → {cwd}（落点 {where}）",
  "diag.msg.routeManualFail": "手动路由派发失败 {id} → {cwd}：{msg}",

  // ─── 图片迁移 / 上传 ───
  "diag.msg.relocateFail": "失败保留原链接 {url}：{msg}",
  "diag.msg.cosMigrateDone": "迁移完成（累计 {n} 张）",
  "diag.msg.cosMigrateFail": "失败保留 R2 {url}：{msg}",
  "diag.msg.cosMigrateSkip": "条目 {id} 已删，跳过回填（对象已入 COS）",
  "diag.msg.cosPutHttp": "PUT COS HTTP {status} {body}",
  "diag.msg.imgInserted": "占位已插入 {url}",
  "diag.msg.imgFastPathFallback": "快路不可用，回退插件链",
  "diag.msg.imgReadOk": "readImage 成功 {w}x{h}",
  "diag.msg.imgReadFail": "无图或失败：{msg}",
  "diag.msg.clipPngUnavailable": "read_clipboard_png 不可用",
  "diag.msg.clipReadFail": "readText 失败：{msg}",
  "diag.msg.clipText": "剪贴板文本：{text}",
  "diag.msg.clipLinkStale": "剪贴板链接不新鲜（{mins} 分钟前），跳过自动粘贴",
  // 自动粘贴判定分支（2026-10-26 日志缺英文补录）
  "diag.msg.clipNotLink": "剪贴板非链接，跳过自动粘贴",
  "diag.msg.clipEmpty": "剪贴板为空，跳过自动粘贴",
  "diag.msg.clipLinkFound": "剪贴板链接：{url}",
  "diag.msg.clipStaleNoRecord": "剪贴板内容不新鲜，跳过自动粘贴（无落地记录（启动前就在））",
  "diag.msg.clipStaleMinutes": "剪贴板内容不新鲜，跳过自动粘贴（{mins} 分钟前）",
  "diag.msg.pasteCounts": "files={files} items={items} imgs={imgs} atts={atts} text={text}字",
  "diag.msg.pasteFallback": "clipboardData 无图无文 → 原生剪贴板兜底",

  // ─── 本地快照写自愈 / 防降级（2026-10-26 日志缺英文补录）───
  "diag.msg.snapWriteFail": "{what} 写入失败（{msg}），清快照键自愈重试",
  "diag.msg.snapWriteHealed": "{what} 自愈后写入成功",
  "diag.msg.snapWriteDead":
    "{what} 自愈后仍失败（{msg}）——localStorage 存储层疑似损坏，退出 app 清 WebsiteData/LocalStorage 可恢复",
  "diag.msg.snapStaleReject":
    "快照防降级拒写 #{n}（候选 {cand} 条 vs 现有 {cur} 条、最新时间大幅回退——数据源疑似陈旧）",
  "diag.msg.snapStaleLimit": "连续拒写达上限，本轮放行（防账号切换等合法骤降被永久锁死）",

  // ─── 账号 / 邀请 / 换票 ───
  "diag.msg.inviteAccepted": "已接受邀请 {id}",
  "diag.msg.inviteGiveUp": "接受失败已放弃：{msg}",
  "diag.msg.inviteRetry": "接受失败（网络，保留重试）：{msg}",
  "diag.msg.inviteAutoAccepted": "登录自动接受邀请 {id}",
  "diag.msg.inviteAutoFail": "自动接受失败：{msg}",
  "diag.msg.appTicketFail": "app-ticket 失败：{msg}",
  "diag.msg.refreshOk": "平台票已刷新",
  "diag.msg.refreshFailCleared": "失败已清登录态：{msg}",
  "diag.msg.refreshNetKeep": "网络错误保留登录态：{msg}",
  "diag.msg.ticketStaged": "登录门接力票消费",
  "diag.msg.ticketOk": "app-ticket → 200（{ms}ms）",
  "diag.msg.ticketOkRenew": "app-ticket → 200（{ms}ms，后台续期）",
  "diag.msg.ticketFailRenew": "app-ticket 失败（续期）：{msg}",
  // 账户簿切换（2026-10-26 日志缺英文补录）
  "diag.msg.platformSwitched": "已切换账户 {email}",
  "diag.msg.platformSwitchRefreshFail": "refresh 失败（网络）：{msg}",

  // ─── 更新检查 ───
  "diag.msg.updCheckGet": "检查 GET {url}（当前 v{ver}）",
  "diag.msg.updManifestHttp": "manifest HTTP {status}（{ms}ms）",
  "diag.msg.updManifestHas": "manifest v{ver}（{ms}ms，android 产物 有）",
  "diag.msg.updManifestNo": "manifest v{ver}（{ms}ms，android 产物 无）",
  "diag.msg.updFoundAndroid": "发现新版 v{ver}（Android）",
  "diag.msg.updLatest": "已是最新版本",
  "diag.msg.updPreDownloadDefer": "预下载暂缓：{msg}",
  "diag.msg.updCheckFailDetail": "检查失败（{ms}ms）[{name}] {msg}",
  "diag.msg.updFetchRetry": "首次拉取失败（{ms}ms）[{name}] {msg}，静默重试",
  "diag.msg.updDownloadApk": "下载 APK {url}…",
  "diag.msg.updApkDownloaded": "APK 已预下载（{ver}）",
  "diag.msg.updInstallerRequested": "已请求唤起系统安装器",
  "diag.msg.updFoundBackground": "发现新版 v{ver}（后台预下载中）",
  "diag.msg.updCheckFail": "检查失败：{msg}",
  "diag.msg.updDownloadedReady": "新版本已下载完毕（待用户确认安装）",
  "diag.msg.updInstallFail": "安装失败（{msg}），丢弃坏实例自愈重试",
  // 桌面安装/重启收尾（2026-10-26 日志缺英文补录——这些曾是模板盲区）
  "diag.msg.updInstalledRestart": "更新已安装（bundle 已换新），重启应用",
  "diag.msg.updRestartFail": "自动重启失败：{msg}",
  "diag.msg.updInPlaceWaitingRestart": "更新包已就地替换（bundle 已换新），等待重启进程",
  "diag.msg.updSelfHealOkWaitingRestart":
    "自愈重试安装成功（bundle 已换新），等待重启进程",
  // Windows 端安装（2026-10-26 Windows 支持）
  "diag.msg.updWinInstaller": "Windows 更新：启动安装器，进程退出后自动重启",
  "diag.msg.updWinInstallerLaunch": "Windows：启动安装器（进程将退出并由安装器重启）",

  // ─── 导出 / 语音 / 连接 ───
  "diag.msg.exportWeb": "web 下载 {name} {bytes}B",
  "diag.msg.exportPath": "写入 {path} {bytes}B",
  "diag.msg.asrWarm": "通道预热完成",
  "diag.msg.asrMicReady": "麦克风就绪 {ms}ms",
  "diag.msg.asrFirstText": "首文本上屏 {ms}ms",
  "diag.msg.asrReady": "ASR 通道就绪 {ms}ms",
  "diag.msg.asrTimeout": "ASR 连接超时 {ms}ms（首连卡，自动重试一次）",
  "diag.msg.asrAudioReady": "音频链路就绪 {ms}ms（ctx={ctx}）",
  "diag.msg.voiceFail": "语音失败: {msg}",
  "diag.msg.voiceFinishFail": "收尾失败: {msg}",
  "diag.msg.relayOn": "→ 国内中转",
  "diag.msg.relayOff": "→ CF 直连",
  "diag.msg.wsConnClient":
    "客户端断开（code {code}）· 本次连接 {dur} · 24h 平均 {avg}（{n} 次）",
  "diag.msg.wsConnServer":
    "服务端断开（code {code}）· 本次连接 {dur} · 24h 平均 {avg}（{n} 次）",
  "diag.msg.wsConnNetwork":
    "网络中断（code {code}）· 本次连接 {dur} · 24h 平均 {avg}（{n} 次）",
  "diag.msg.wsUnreachableRelay": "WS 持续连不上（当前中转），已提示用户",
  "diag.msg.wsUnreachableDirect": "WS 持续连不上（当前直连），已提示用户",
  "diag.msg.rtMigrate": "JS SDK 遗留写队列已并入 Rust WAL：{n} 条",
  "diag.msg.rtWriteStuck":
    "同步暂时受阻：刚做的修改已在本机留底（不会丢），其他设备会晚一点看到。若长时间没同步，网络稳定后重启应用可重试",
  "diag.msg.rtTicketOk": "供票成功（{via}）",
  "diag.msg.rtTicketFail": "rt 供票失败（{via}）：{msg}",

  // ─── dumpDiag（复制诊断文本）───
  "diag.dump.title": "== Collector 连接诊断 ==",
  "diag.dump.version": "版本: {ver}",
  "diag.dump.time": "时间: {time}",
  "diag.dump.platform": "平台: {platform}",
  "diag.dump.ua": "UA: {ua}",
  "diag.dump.online": "在线(onLine): {online}",
  "diag.dump.status": "连接状态: {status}",
  "diag.dump.pending": "待同步: {n} 条",
  "diag.dump.events": "== 事件（新→旧）==",
};

export default diag;
