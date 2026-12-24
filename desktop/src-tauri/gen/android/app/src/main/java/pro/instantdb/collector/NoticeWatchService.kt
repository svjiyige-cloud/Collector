package pro.instantdb.collector

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import androidx.core.app.NotificationCompat
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * :notice 兜底拉起的崩溃风暴闸（2026-12-22 真机实锤 collector_482c726b）。
 * 服务启动即崩（主线程续票 NetworkOnMainThreadException，见 RtPushDoorbell.start
 * 注释）时，系统 START_STICKY 重启 + MainActivity 10s 兜底轮流拉起 = **每 5 秒
 * 一次进程起落**——用户开着 App 的整段时间手机都在反复拉起/崩溃本服务（一天
 * 1142 次崩溃），与「保存后卡卡的、软键盘下得慢」同场。崩溃根因各自修，这里
 * 兜住**类**：拉起后服务进程没活过观察窗 = 启动即崩，兜底拉起按 60s 起步倍增
 * 退避（封顶 15 分钟）；进程活着即复位——正常路径（服务常驻）零影响。
 *
 * 用法：每拍先 [allow]（内部顺带结算上一拍），放行才 start 并 [kicked]。
 * 观察窗外的存活性查询每拍至多一次（binder 调用，不白付）。
 */
internal class RestartGate(
    private val processName: String,
    private val alive: () -> Boolean,
    /** 日志出口注入（JVM 单测里 android.util.Log 是未 mock 桩，直接抛）。 */
    private val log: (warn: Boolean, String) -> Unit = { warn, msg ->
        if (warn) android.util.Log.w("NoticeWatch", msg) else android.util.Log.i("NoticeWatch", msg)
    },
) {
    /** 上次拉起时刻 + 是否待结算（独立旗标——时刻本身可为 0，不能兼任状态位）。 */
    private var kickedAt = 0L
    private var pending = false
    private var retryAt = 0L
    private var failures = 0

    /** 结算上一拍 + 是否放行本次拉起。now = elapsedRealtime。 */
    fun allow(now: Long): Boolean {
        if (pending && now - kickedAt >= SETTLE_MS) {
            pending = false
            if (alive()) {
                if (failures != 0) log(false, "restart-gate: $processName 存活，退避复位")
                failures = 0
            } else {
                failures++
                val wait = backoffMs(failures)
                retryAt = now + wait
                log(
                    true,
                    "restart-gate: 拉起 ${SETTLE_MS / 1000}s 内 $processName 已不在（第 $failures 次，" +
                        "疑似启动即崩），兜底拉起退避 ${wait / 1000}s"
                )
            }
        }
        return now >= retryAt
    }

    fun kicked(now: Long) {
        kickedAt = now
        pending = true
    }

    internal companion object {
        /** 观察窗：服务 onCreate→onStartCommand 的启动收尾（含一次崩溃处理）
         *  实测 1s 内完成，留 3 倍裕度。 */
        const val SETTLE_MS = 3_000L
        private const val BASE_BACKOFF_MS = 60_000L
        private const val MAX_BACKOFF_MS = 15 * 60_000L

        /** 第 n 次连续启动即崩后的退避：60s × 2^(n-1)，封顶 15 分钟。 */
        fun backoffMs(failures: Int): Long =
            (BASE_BACKOFF_MS shl (failures - 1).coerceAtMost(6)).coerceAtMost(MAX_BACKOFF_MS)
    }
}

/**
 * 常驻通知监听服务（2026-10-29 用户主诉「锁屏后连接断了，打开 App 才收到」）：
 * WebView 被 ROM 冻结后 WS 断连——本服务在 Kotlin 侧原生续票 + 增量轮询
 * notice 条目，锁屏/后台也能收到通知（原生 NotificationManager，与前端
 * 同渠道 collector-alerts/collector-quiet——系统设置里调好的横幅/锁屏/
 * 通知岛直接延续）。
 *
 * 凭据链（不依赖 WebView）：前端写 collector-notice-creds.json（refreshToken/
 * uid/appId/enabled，tauri fs → external cacheDir，双目录找同 FloatingBallService 的
 * FUSE 陷阱）→ /v1/platform/auth/refresh 换 platformToken → /v1/platform/
 * auth/app-ticket 换数据票（缓存 11h）→ /v1/query 增量。
 *
 * 电池整改（2026-10-29 晚 collector_79b5369b「Collector 耗电量有点大」——
 * 用户为锁屏通知刚开「允许后台」，前台服务把主进程连同 WebView 全套 JS
 * （WS/看门狗/各定时器）钉成不可冻结全天候跑，是耗电大头）：
 * - **独立进程 :notice**（Manifest android:process）：前台服务不再钉住主进程，
 *   主进程回退 cached 可冻结（beta.66 前的电池水位）；本进程只剩轻轮询。
 * - 轮询挪 HandlerThread：旧版在主线程 Handler 上同步 HttpURLConnection，
 *   每轮必抛 NetworkOnMainThreadException 被静默吞——原生通知链路从未真正
 *   工作过（本次随耗电排查一并根治）。
 * - 前台让位改 FG_HEARTBEAT 文件心跳（IpcFlags.foregroundRecently）——
 *   AppForeground 内存标志跨进程读不到。
 * - 凭据/开关门：creds.enabled（=noticeNotify，前端 notice-watch.ts 写）缺失/
 *   关闭即 stopSelf，MainActivity ipcPoll 的 10s 兜底按资格复活——不再
 *   无门槛常驻（未登录/关通知的用户零后台成本）。
 * - 失败退避：网络错/非 200 连败 45s→2m→5m 封顶（断网/DOZE 窗不再空转
 *   烧无线电），成功即复位。
 * - HTTP keep-alive：正常路径不 disconnect，连接归还池复用（45s 间隔 < 池
 *   idle 5min），省每轮 TLS 握手。
 *
 * 分工（防双发）：**App 前台时前端即时发（lib/notify.ts），本服务只在
 * 后台/冻结时发**（心跳 8s 窗判定）。轮询本身前台也照跑——水位推进掉了，
 * 切后台那一刻才不会把「前台期间前端已弹过的通知」再补发一遍。
 * 轮询 45s：最近 20 条未解决投影（id/title/metadata/createdAt）+ 水位
 * （SharedPreferences lastSeenAt）——只对服务启动后新到的 notice 发通知。
 *
 * WS 推送门铃（2026-11-29 collector_aabd10c2「通知多端同步十来秒延迟」）：
 * 45s 轮询节拍之外加一条常驻 WS 订阅（RtPushDoorbell），服务端相关写入
 * 推帧到达 → 定点预筛（doorbellIds，几 KB）→ 命中才即时全量判定——锁屏
 * 通知到达 2-4s（旧：平均 22.5s/最坏 45s）；45s 轮询降级为兜底与水位推进，
 * 判定口径零重复（全在 pollOnce）。门铃常驻连接顺带让 DataDO 全天保温，
 * resume 版本环不失守——主进程解锁重连不再回退全量 init（中转实测 7-13s）。
 *
 * 三链路扩面（2026-11-05 collector_238ef806「锁屏收不到通知，打开应用才
 * 看到」的覆盖面缺口）：notice 之外，「发给我的」收件（原只有前端
 * useSharedNotify，锁屏 WebView 冻结后无通道）与到期提醒（原只有前端
 * 定时器）也纳入本服务原生轮询——判定口径与 web 逐字段对齐（收件逐条
 * 已读 readReceipt/shareSeenAt、隐藏 shareHidden、due 的 metadata.dueAt
 * 与 [dueAt, dueAt+1h) 窗口），三条通知各自独立 notify id，点击直达
 * extra focusNotice/focusShared/focusRemind。前台让位时的「双不管」漏发
 * 由挂起集合根治（见 pollOnce 头注释）。
 */
class NoticeWatchService : Service() {

    /** 一条新到通知（notify 用）：title + body 都带上——系统通知展开态
     *  （BigTextStyle/InboxStyle）需要正文，此前 Triple 只装 id/title，
     *  展开也只有一行摘要（collector_633592b6）。 */
    private data class FreshNotice(
        val id: String, val title: String, val body: String, val at: Long, val tone: NoticeTone
    )

    /** 一条新收件（「发给我的」通知用）：id + 摘要（标题或正文首行，通知正文）
     *  + 发送者 ownerUid（2026-11-08 collector_4d42f868「通知要提示是谁发来的」
     *  ——通知标题按发送者名构造，见 memberNames）。 */
    private data class FreshShare(
        val id: String, val brief: String, val at: Long, val ownerUid: String
    )

    /** 一条到期提醒（due 通知用）：id + 标题 + 到期时刻 + 识别原文。 */
    private data class FreshDue(
        val id: String, val title: String, val dueAt: Long, val dueText: String
    )

    companion object {
        const val CHANNEL_ALERTS = "collector-alerts"
        const val CHANNEL_QUIET = "collector-quiet"
        private const val CHANNEL_SELF = "collector-notice-watch"
        private const val NOTIFY_ID = 20251030
        private const val SELF_ID = 20251031
        // 三链路各自独立的系统通知 id（2026-11-05 collector_238ef806）：share/
        // due 不得复用 notice 的 20251030——同一 id 会互相覆盖（点击直达语义
        // 指向各自批次，覆盖会张冠李戴）；与 MainActivity 前台通道的 20251102
        //（shared-notify.flag）也错开
        private const val NOTIFY_ID_SHARE = 20251105
        private const val NOTIFY_ID_DUE = 20251106

        // ── 前台通道/灵动岛的通知 id（2026-12-04 collector_3424efcc 第二轮
        //    「不是通知栏，是系统通知弹窗里的」——App 前台时通知到达走
        //    MainActivity postNoticeNotify/postSharedNotify 发的 High 渠道卡
        //    （heads-up 弹窗弹完挂通知栏/锁屏），此前 setAutoCancel 之外零撤
        //    下路径；数值即各处既有硬编码，提取常量供撤卡 cancel 定点引用）──
        /** 前台 notice 直达卡（MainActivity.postNoticeNotify）。 */
        const val NOTIFY_ID_FG_NOTICE = 20251032
        /** 前台 share 收件卡（MainActivity.postSharedNotify）。 */
        const val NOTIFY_ID_FG_SHARE = 20251102
        /** 系统灵动岛胶囊（前端 lib/notify.ts showNoticeIsland 的 ongoing
         *  通知；WebView 冻结期间前端撤不了，全读时这里补撤）。 */
        const val NOTIFY_ID_ISLAND = 20251029
        private const val POLL_MS = 45_000L
        private const val BACKOFF_1 = 120_000L
        private const val BACKOFF_CAP = 300_000L
        private const val BASE = "https://api.realtimedb.pro"
        private const val TAG = "NoticeWatch"
        /** 群发哨兵（与服务端/前端 share.ts 的 TEAM 同字面）。 */
        private const val TEAM = "__team__"
        /** 到期提醒窗口上限（对齐前端 remind.ts 的 LATE_LIMIT_MS：过期超 1h
         *  不补发——循环条目锁屏期间由前端解冻后滚动 dueAt，锁屏侧不轰炸
         *  陈年过期）。 */
        private const val DUE_LATE_MS = 3_600_000L
        /** 成员显示名缓存 TTL（1h；见 memberNames——收件通知标题要人名）。 */
        private const val MEMBERS_TTL_MS = 3_600_000L

        fun start(ctx: Context) {
            val i = Intent(ctx, NoticeWatchService::class.java)
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
        }

        /** :ball → 本服务的一次性唤醒（2026-12-01 collector_c0283c8e）：浮层
         *  保存后请在 :notice 进程补发 cross-save 存档——:ball 进程可能随面板
         *  收起被冻，而 :notice 是常驻前台服务。事件驱动的一次性 drain，不做
         *  轮询；与 :ball 同时发同一份存档也无害（服务端 update = upsert）。 */
        const val ACTION_DRAIN_CROSS_SAVES = "pro.instantdb.collector.DRAIN_CROSS_SAVES"

        fun kickDrainCrossSaves(ctx: Context) {
            val i = Intent(ctx, NoticeWatchService::class.java)
                .setAction(ACTION_DRAIN_CROSS_SAVES)
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
        }

        /** 通知正文 md → 系统通知纯文本（2026-11-04 collector_633592b6「通知
         *  卡片高度固定、内容截断」）：通知 body 是 md 源文本（**粗体** / `- `
         *  列表 / fence），直接进系统通知满屏星号反引号——轻度剥成自然文本
         *  （链接取文字、去标题井号/粗斜体记号、列表标记转 ·、压缩空行）。
         *  MainActivity 的前台通知通道同用（BigTextStyle 前先过一遍）。
         *  HTML 注释整段剥（2026-12-11）：App 内 md 渲染本就不显示注释，
         *  `<!-- 详情 -->` 等若不剥会在系统通知纯文本里以字面残留。 */
        fun plainMd(md: String): String = md
            .replace(Regex("(?s)<!--.*?-->"), "")
            .replace(Regex("\\[([^\\]]+)]\\([^)]*\\)"), "$1")
            .replace("`", "")
            .replace(Regex("(?m)^#{1,6}\\s+"), "")
            .replace("**", "").replace("__", "")
            .replace(Regex("(?m)^\\s*[-*+]\\s+"), "· ")
            .replace(Regex("\\n{3,}"), "\n\n")
            .trim()

        /** 详情分隔行（与 web lib/notice-body.ts 的 splitNoticeBody 同口径）：
         *  `<!-- 详情 -->` / `<!-- more -->` / `## 详情` / `**详情**` /
         *  `---详情---` 独占一行——之后是 App 内默认折叠的详情段。 */
        private val DETAIL_MARK = Regex(
            "^[ \\t]*(?:<!--[ \\t]*(?:more|详情)[ \\t]*-->|#{1,6}[ \\t]*详情[ \\t]*|" +
                "(?:\\*\\*|__)[ \\t]*详情[ \\t]*(?:\\*\\*|__)[ \\t]*|[-=]{2,}[ \\t]*详情[ \\t]*[-=]{2,})[ \\t]*\\r?$",
            setOf(RegexOption.MULTILINE)
        )

        /** 系统通知正文（2026-12-11 collector_aed1087d「通知横幅不要太长，
         *  得限制最大展示长度」）：先在详情分隔行处截 core（详情段在 App 内
         *  本就默认折叠，系统通知速览面不带——同口径），再剥 md、再收紧
         *  上限 600（旧 2000：Agent 通知正文越来越长，展开一张卡占满整屏）。
         *  ⚠️ 必须先截再 plainMd——plainMd 剥掉 **、井号等记号后 `**详情**`
         *  这类分隔行就匹配不到了。无分隔行 = 全文当 core（存量通知零变化，
         *  与 web 同向后兼容）。 */
        fun noticeExcerpt(md: String): String {
            val core = DETAIL_MARK.find(md)?.let { md.substring(0, it.range.first) } ?: md
            return plainMd(core).take(600)
        }

        /** 与「账户」绑定的 SharedPreferences 键一律带 uid 后缀（2026-10-30
         *  collector_3c040276「我切换到 dierbo 账户，竟然弹了一个我主账户的
         *  通知」的根因）：票与通知水位此前是**全局单键**——切号后凭据文件
         *  立刻换成新账户，但 11h 缓存期内的旧 app-ticket 原样复用，轮询按
         *  **旧账户身份**执行，服务端原样返回旧账户的通知，再被当成新到达
         *  发系统通知。水位同理（旧账户的水位比新账户高/低都会误判到达）。 */
        private fun ticketKey(uid: String) = "ticket:$uid"
        private fun ticketExpKey(uid: String) = "ticketExp:$uid"
        private fun seenKey(uid: String) = "lastSeenAt:$uid"

        // ── share（发给我的）/ due（到期提醒）的本地状态键（2026-11-05
        //    collector_238ef806，全部按 uid 分键——与 ticketKey/seenKey 同
        //    纪律，切号不串）──
        /** 收件到达水位（本地，服务启动后新到的收件才弹；云端已读基线
         *  shareSeenAt 行是另一层——过滤「点开过的」，两者正交）。 */
        private fun shareWatchKey(uid: String) = "shareWatchAt:$uid"
        /** 到期已提醒账本（"id:dueAt" 集合，对齐前端 remind.ts 的 localStorage
         *  collector:reminded 键口径——同一到期只弹一次；顺延/循环滚动改写
         *  metadata.dueAt 后键变，新时刻自然再触发）。 */
        private fun remindedKey(uid: String) = "reminded:$uid"
        /** 前台让位挂起集合（2026-11-05 让位洞修复，见 pollOnce 注释）：
         *  notice 与 share 各一——被让位未发的 id 记此，下轮重新评估。 */
        private fun deferNoticeKey(uid: String) = "deferNotice:$uid"
        private fun deferShareKey(uid: String) = "deferShare:$uid"
        /** 已上墙批次账本（2026-12-04 collector_3424efcc「Mac 点了知道了，移动
         *  端通知栏还有」跨端撤卡）：最近一次 notifyNotices 贴进系统通知栏的
         *  汇总卡内容（JSON 数组 [{id,title,body,at}]）——撤卡/缩卡判定的输
         *  入。卡被用户点掉/滑掉后对 activeNotifications 校验自清，绝不复活。 */
        private fun postedNoticeKey(uid: String) = "postedNotice:$uid"
        /** 挂起集合硬上限（防 fg 常驻期无限膨胀；超限整清回到「放弃挂起」
         *  的旧行为——异常态不比漏发更糟）。 */
        private const val DEFER_CAP = 100
        /** 门铃触发轮询的去抖窗（2026-11-29 collector_aabd10c2）：写入风暴/
         *  重连 init 帧在此窗内合并为一轮全量判定；独立于 45s 轮询节拍。 */
        private const val DOORBELL_DEBOUNCE_MS = 10_000L

        /** 票内的 uid claim——只做「这张票是不是这个账户的」归属核对（真伪
         *  由服务端验签，这里不解签）；解析失败/无 uid 一律不匹配（重换）。 */
        private fun ticketOwner(ticket: String): String? = try {
            val seg = ticket.split(".").getOrNull(1) ?: null
            if (seg == null) null else {
                val pad = "=".repeat((4 - seg.length % 4) % 4)
                val json = String(
                    android.util.Base64.decode(seg + pad, android.util.Base64.URL_SAFE),
                    Charsets.UTF_8
                )
                JSONObject(json).optString("uid", "").ifEmpty { null }
            }
        } catch (_: Exception) {
            null
        }

        /** 服务运行资格：凭据在且 enabled（=noticeNotify 开）——MainActivity
         *  onCreate 启动门 + ipcPoll 10s 兜底复活都按它判。旧版凭据文件无
         *  enabled 键按不具备处理（前端下次挂载即补写，10s 兜底拉起）。 */
        fun entitled(ctx: Context): Boolean {
            val f = credFile(ctx) ?: return false
            return try {
                val j = JSONObject(f.readText())
                j.optBoolean("enabled", false) && j.optString("refreshToken", "").isNotEmpty()
            } catch (_: Exception) {
                false
            }
        }

        /** 凭据文件双目录找（Rust cache_dir=external；Kotlin cacheDir=internal——
         *  tauri-android-cache-dir-mismatch 先例，external 在 FUSE 上 inotify 不可靠
         *  但本服务只读文件内容不监听，无碍）。 */
        private fun credFile(ctx: Context): File? {
            val ext = ctx.externalCacheDir?.resolve("collector-notice-creds.json")
            if (ext?.isFile == true) return ext
            val inn = File(ctx.cacheDir, "collector-notice-creds.json")
            return if (inn.isFile) inn else null
        }
    }

    private lateinit var prefs: SharedPreferences
    private var looperThread: HandlerThread? = null
    private var handler: Handler? = null
    private var running = false
    private var fails = 0
    /** 成员显示名缓存（uid → 名；1h 内存，见 memberNames）。 */
    private var membersCache: Pair<Long, Map<String, String>>? = null



    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        prefs = getSharedPreferences("notice_watch", Context.MODE_PRIVATE)
        // 旧版全局键清一次（切号串号的残余面，见 companion 的 ticketKey 注释）
        prefs.edit().remove("ticket").remove("ticketExp").remove("lastSeenAt").apply()
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        // 与前端 ensureAndroidChannels 同 id 同语义：High=声+震+heads-up+锁屏；
        // 未获得响铃权时走静音渠道，保留可点击的通知卡。
        if (Build.VERSION.SDK_INT >= 26) {
            NoticeTone.install(this, nm)
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ALERTS, uiString(R.string.reminders), NotificationManager.IMPORTANCE_HIGH).apply {
                    lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
                    enableVibration(true)
                }
            )
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_QUIET, uiString(R.string.silent_reminders), NotificationManager.IMPORTANCE_LOW).apply {
                    lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
                }
            )
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_SELF, uiString(R.string.watch), NotificationManager.IMPORTANCE_MIN)
            )
        }
        val tap = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val n = NotificationCompat.Builder(this, CHANNEL_SELF)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(uiString(R.string.watch_title))
            .setContentText(uiString(R.string.watch_body))
            .setOngoing(true)
            .setContentIntent(tap)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(SELF_ID, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(SELF_ID, n)
        }
        // 轮询线程（电池整改）：主线程上同步网络必抛 NetworkOnMainThreadException
        // ——旧版轮询链路从未成功过，这里落到专用 HandlerThread 串行执行
        val t = HandlerThread("notice-watch").apply { start() }
        looperThread = t
        handler = Handler(t.looper)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // ⚠️ 本方法跑在主线程，且是系统 START_STICKY 重启与 MainActivity 10s
        // 兜底的共同入口——这里任何未捕获异常都是「启动即崩 → 被拉起 → 再
        // 崩」的进程风暴（2026-12-22 真机实锤：门铃首连在主线程续票抛
        // NetworkOnMainThreadException，一天 1142 次崩溃，锁屏通知整段失联）。
        // 整段兜住：启动收尾失败只降级（记日志），下一拍兜底照常重试。
        try {
            onStartCommandInner(intent)
        } catch (t: Throwable) {
            android.util.Log.w(
                TAG,
                "onStartCommand 收尾失败（已降级，不崩进程）：${t.javaClass.simpleName}: ${t.message}"
            )
        }
        return START_STICKY
    }

    private fun onStartCommandInner(intent: Intent?) {
        // 跨进程保存补发（:ball 唤醒，见 kickDrainCrossSaves）：与常规通知
        // 轮询互不影响——CrossSaveWriter 自带并发合并与有界退避。
        if (intent?.action == ACTION_DRAIN_CROSS_SAVES) {
            CrossSaveWriter.kick(this, "notice-kick")
        }
        if (!running) {
            running = true
            fails = 0
            handler?.post { pollLoop() }
        }
    }

    override fun onDestroy() {
        running = false
        handler?.removeCallbacksAndMessages(null)
        looperThread?.quitSafely()
        super.onDestroy()
    }

    private fun pollLoop() {
        if (!running) return
        // 浮层直派任务的常态续跑（2026-12-22 collector_da47a8b9）：离线 / 进程被杀后
        // 没走完的任务要有人接着跑——每拍叫一次 OverlayDispatcher（没有待跑任务时
        // 只是一次空目录列举，不联网；:ball 是前台进程，正常情况下一拍内就跑完了）。
        // pollLoop 跑在 HandlerThread 上——这里的未捕获异常同样直接炸进程
        // （系统 START_STICKY 拉起即重入，等于崩溃循环），整轮兜住并退避。
        val delay = try {
            OverlayDispatcher.kick(this, "notice-tick")
            pollOnce()
        } catch (e: Exception) {
            // 网络抖动/凭据未就绪——退避下轮再试（凭据缺失时 stopSelf 收口）
            android.util.Log.w(TAG, "poll failed: ${e.javaClass.simpleName}: ${e.message}")
            fails++
            backoff()
        } catch (t: Throwable) {
            android.util.Log.w(TAG, "poll crashed: ${t.javaClass.simpleName}: ${t.message}")
            fails++
            backoff()
        }
        handler?.postDelayed(::pollLoop, delay)
    }

    private fun backoff(): Long = when {
        fails <= 0 -> POLL_MS
        fails == 1 -> BACKOFF_1
        else -> BACKOFF_CAP
    }

    /** 一次轮询：三链路增量拉（notice 条目 /「发给我的」收件 / 到期提醒）
     *  → 各自的新事件且 App 在后台 → 原生通知（各自独立 notify id）。
     *  @return 下轮延迟（成功 45s / 失败退避 / 无资格 stopSelf 后无所谓）。
     *
     *  ⚠️ 前台让位「双不管」洞（2026-11-05 collector_238ef806 排查实锤，
     *  用户主诉「有时候收不到」的第三个漏发面）：旧逻辑 fg=true（前台让位
     *  8s 心跳窗内）时 fresh 不发**但水位照常推进**——切后台瞬间到达的通
     *  知，前端因 document.hidden 让位不发、服务因 fg 让位不发，而水位已
     *  推进 → 永久漏发（打开 App 才看到）。修法 = 挂起集合（deferNotice/
     *  deferShare，按 uid 持久，见 pollOnce 内调用点注释）。due 链路无水
     *  位（账本只在真发时记），fg 轮不记账即天然重评估。 */
    private fun pollOnce(): Long {
        val creds = readCreds()
        if (creds == null || !creds.enabled) {
            // 未登录/关了通知（前端 notice-watch 写墓碑）——服务没存在的意义，
            // 自灭；MainActivity 10s 兜底会在资格恢复时（重新登录/开回开关）复活
            android.util.Log.w(TAG, "not entitled (${if (creds == null) "no creds" else "disabled"}) -> stopSelf")
            stopSelf()
            return BACKOFF_CAP
        }
        val ticket = ticket(creds) ?: run {
            android.util.Log.w(TAG, "ticket chain failed")
            fails++
            return backoff()
        }
        val headers = mapOf("X-App-Id" to creds.appId, "Authorization" to "Bearer $ticket")
        // 前台让位判定提前（三链路共用；判定后切前/后台的边缘归下轮收敛）
        val fg = IpcFlags.foregroundRecently(this)
        val since = prefs.getLong(seenKey(creds.uid), 0L)

        // ── 请求 A：items 宽投影（notice + due 两链路共用）+ settings ──
        // query 根键 = entity 名（服务端 parseQuery 拿 query 的键当实体名），
        // 同一实体放不进两个投影——share 的收件投影走请求 B。
        // limit 20→100（2026-11-05 collector_238ef806）：due 判定要覆盖更早
        // 创建、近期到期的条目（metadata.dueAt 是 json 列内部字段，服务端
        // where 不可查——schema 顶层列没有 dueAt，只能 Kotlin 侧过滤）；
        // notice 语义不变，水位机制保证扩窗不补发老通知（at <= since 恒跳过）
        val ns = "notice-sync:" + creds.appId + ":" + creds.uid + ":"
        val known = runCatching { JSONObject(prefs.getString(ns + "old", "{}") ?: "{}") }.getOrDefault(JSONObject())
        val oldAt = known.optLong("at")
        val bodyA = JSONObject().apply {
            put("query", JSONObject().apply {
                put("items", JSONObject().apply {
                    put("$", JSONObject().apply {
                        put("where", JSONObject().put("resolved", false))
                        put("order", JSONObject().put("field", "createdAt").put("dir", "desc"))
                        put("limit", 100)
                        // ownerUid/shareToUid 是账户域判定要用的（见循环内 inScope）：
                        // admin 票服务端全库可见（行级收窄只对 user 生效），不带
                        // 归属字段就没法把「别的账户的 notice 行」挡在原生通知外
                        // body 2026-11-04 补（collector_633592b6）：系统通知展开态
                        // 要显示正文（BigTextStyle），此前只投影 title 展开也只是一
                        // 行占位——通知卡「内容截断」的根因之一
                        // archived 2026-11-05 补：due 链路口径要用（对齐前端
                        // remind.ts 的 !archived && !resolved && shareToUid 空）
                        put("fields", org.json.JSONArray().put("id").put("title").put("body").put("metadata")
                            .put("createdAt").put("ownerUid").put("shareToUid").put("archived").put("resolved"))
                    })
                })
                // 云端已读/隐藏基线（2026-10-30 collector_83c4d925 已读账户级
                // 的延续，2026-11-05 collector_238ef806 扩三链路）：一次拉齐
                // noticeSeen（通知已读 id 例外集）+ noticeReadBefore（已读时间
                // 水位 ms，2026-11-24 collector_2e89eaef：FIFO 挤出复活的根治，
                // web 侧 lib/notice.ts isNoticeRead 同口径）+ shareSeenAt（收件
                // 已读基线，value 是毫秒 number——逐条已读模型的存量衔接层，
                // web 侧 isSharedReadByMe 同口径）+ shareHidden / shareDeleted
                // （收件已隐藏 id 集，shareDeleted 是软删除时代旧键，前端读时
                // 并入，这里同口径）。候选行按身份取：owner/admin 票 = 裸行；
                // 成员票 = u:<uid>: 命名空间行（服务端行级权限只回自己的行，
                // 与 items 侧 inScope 硬闸双保险）
                put("settings", JSONObject().apply {
                    put("$", JSONObject().apply {
                        put("where", JSONObject().put("id", JSONObject().put(
                            "\$in", org.json.JSONArray()
                                .put("noticeSeen").put("u:${creds.uid}:noticeSeen")
                                .put("noticeReadBefore").put("u:${creds.uid}:noticeReadBefore")
                                .put("shareSeenAt").put("u:${creds.uid}:shareSeenAt")
                                .put("shareHidden").put("u:${creds.uid}:shareHidden")
                                .put("shareDeleted").put("u:${creds.uid}:shareDeleted")
                        )))
                    })
                })
            })
        }
        if (oldAt > 0) bodyA.getJSONObject("query").getJSONObject("settings")
            .getJSONObject("$").getJSONObject("where").put("updated_at", JSONObject().put("\$gt", oldAt))
        val (codeA, textA) = http("POST", "${creds.base}/v1/query", bodyA.toString(), headers)
        if (codeA != 200) {
            if (codeA == 401) prefs.edit().putLong(ticketExpKey(creds.uid), 0L).apply() // 票过期下轮重换
            android.util.Log.w(TAG, "query code=$codeA body=${textA.take(120)}")
            fails++
            return backoff()
        }
        val dataA = JSONObject(textA).getJSONObject("data")
        val rows = dataA.getJSONArray("items")
        // settings 行按行 id 分派解析（宁多弹不漏弹：缺行/解析失败 → 空集/
        // 0 基线 = 不过滤，查询形状变化等服务端异常不静默吞通知）
        val noticeSeen = HashSet<String>()
        val shareHidden = HashSet<String>()
        var noticeReadBefore = 0L
        var shareBaseline = 0L
        val incoming = dataA.optJSONArray("settings") ?: org.json.JSONArray()
        for (i in 0 until incoming.length()) {
            val r = incoming.getJSONObject(i)
            known.put(r.getString("id"), r)
            known.put("at", maxOf(known.optLong("at"), r.optLong("updated_at")))
        }
        if (incoming.length() > 0) prefs.edit().putString(ns + "old", known.toString()).apply()
        val settingRows = org.json.JSONArray()
        for (key in known.keys()) known.optJSONObject(key)?.let { settingRows.put(it) }
        for (i in 0 until settingRows.length()) {
            val row = settingRows.optJSONObject(i) ?: continue
            val v = row.opt("value")
            val id = row.optString("id", "")
            when {
                id.endsWith("noticeSeen") ->
                    if (v is org.json.JSONArray) for (j in 0 until v.length()) noticeSeen.add(v.optString(j))
                id.endsWith("noticeReadBefore") ->
                    if (v is Number) noticeReadBefore = maxOf(noticeReadBefore, v.toLong())
                id.endsWith("shareSeenAt") ->
                    if (v is Number) shareBaseline = maxOf(shareBaseline, v.toLong())
                id.endsWith("shareHidden") || id.endsWith("shareDeleted") ->
                    if (v is org.json.JSONArray) for (j in 0 until v.length()) shareHidden.add(v.optString(j))
            }
        }
        // 跨通道已送达账（2026-11-09 collector_9f1af3fb「通知的横幅收到两次」）
        //：前端 live 链路（live query → notice-notify.flag → MainActivity）已
        // 投递过的 key 在账——发送前过滤，防挂起重评估把前端发过的再发一遍
        val delivered = IpcFlags.deliveredRecently(this)
        // notice 链路（既有判定 + 挂起集合，见 pollOnce 头注释的洞修复）
        val urgentPlayed = urgentNotices(rows, creds, fg)
        // ── 请求 B：「发给我的」收件投影 ──
        val bodyB = JSONObject().apply {
            put("query", JSONObject().apply {
                NoticeReceipts.window(creds.uid, rows, noticeReadBefore)?.let { put("settings", it) }
                put("items", JSONObject().apply {
                    put("$", JSONObject().apply {
                        put("where", JSONObject().put("shareToUid", JSONObject().put(
                            "\$in", org.json.JSONArray().put(creds.uid).put(TEAM)
                        )))
                        put("order", JSONObject().put("field", "createdAt").put("dir", "desc"))
                        put("limit", 20)
                        put("fields", org.json.JSONArray().put("id").put("title").put("body")
                            .put("createdAt").put("ownerUid").put("shareToUid").put("metadata"))
                    })
                })
            })
        }
        val (codeB, textB) = http("POST", "${creds.base}/v1/query", bodyB.toString(), headers)
        if (codeB != 200) {
            android.util.Log.w(TAG, "share query code=$codeB body=${textB.take(120)}")
            fails++
            return backoff() // 不推进到达水位，缺回执的本轮不能把已读当成新到达
        }
        val dataB = JSONObject(textB).getJSONObject("data")
        val receipts = dataB.optJSONArray("settings") ?: org.json.JSONArray()
        for (i in 0 until receipts.length()) {
            val row = receipts.optJSONObject(i)?.optString("id") ?: continue
            NoticeReceipts.itemId(creds.uid, row)?.let { noticeSeen.add(it) }
        }
        val (freshNotices, deferNoticeN, dupNoticeN) = collectNotices(rows, creds.uid, noticeSeen, noticeReadBefore, since, fg, delivered)
        // due 链路（同 rows；fg 轮不记账 = 天然重评估）
        val (freshDues, deferDueN, dupDueN) = collectDues(rows, creds.uid, fg, delivered)

        // 跨端已读撤卡（2026-12-04 collector_3424efcc 根治）：系统通知栏的
        // 汇总卡此前只在「本机点它」（setAutoCancel）或「新批次替换」时变化
        // ——任意端点「知道了」后服务端已读，贴在栏里的卡却永远挂着（「Mac
        // 点了知道了，移动端还有」的根因；同机 App 内点知道了也一样不消）。
        // 每轮（fg/bg 都跑，fg 期间贴着的卡同样该撤）按最新云端已读口径收
        // 敛已上墙批次：全读 → cancel；部分读 → 缩卡重发。
        retractPostedNotices(rows, creds.uid, noticeSeen, noticeReadBefore)
        // 前台通道直达卡同款收敛（collector_3424efcc 第二轮——用户纠正「不
        // 是通知栏，是系统通知弹窗里的」：App 前台到达的 heads-up 卡走
        // MainActivity 通道，20251032，此前零撤下路径）：账本在跨进程文件
        //（IpcFlags.POSTED_FG_NOTICE，主进程发卡时写），判定与汇总卡同口径
        retractFgNoticeCard(rows, creds.uid, noticeSeen, noticeReadBefore)
        // 全读撤灵动岛（前端 syncIsland 的冻结盲区补位）：WebView 冻结期间
        // 前端撤不了胶囊，:notice 常驻这里按同一口径兜底撤
        maybeDismissIsland(rows, creds.uid, noticeSeen, noticeReadBefore)

        val shareRows = dataB.getJSONArray("items")
        if (shareRows.length() > 0) {
            // 同步隐藏和移除标记。只缓存一条记录的布尔值，撤销时覆盖旧版隐藏数组。
            val group = ns + "flags:"
            var at = prefs.getLong(group + "at", 0)
            val filter = NoticeReceipts.shareQuery(creds.uid, at)
            val req = JSONObject().put("query", JSONObject().put("settings", filter))
            val (code, response) = http("POST", "${creds.base}/v1/query", req.toString(), headers)
            if (code != 200) return backoff()
            val changes = JSONObject(response).getJSONObject("data").getJSONArray("settings")
            val edit = prefs.edit()
            for (i in 0 until changes.length()) {
                val r = changes.getJSONObject(i)
                val key = r.getString("id").substringAfter("state:")
                edit.putBoolean(group + key, r.optBoolean("value"))
                at = maxOf(at,r.optLong("updated_at"))
            }
            if (changes.length() > 0) edit.putLong(group + "at", at).apply()
            for (i in 0 until shareRows.length()) {
                val id = shareRows.getJSONObject(i).getString("id")
                if (prefs.getBoolean(group+"shareHidden:"+id, shareHidden.contains(id)) ||
                    prefs.getBoolean(group+"shareRemoved:"+id, false)) shareHidden.add(id)
                else shareHidden.remove(id)
            }
        }
        val (freshShares, deferShareN, dupShareN) = collectShares(shareRows, creds.uid, shareBaseline, shareHidden, fg, delivered)
        // 前台 share 收件卡撤下（collector_3424efcc 第二轮，20251102——判定
        // 口径与 collectShares 同式：readReceipt 逐条已读 / shareSeenAt 基线 /
        // shareHidden 已隐藏 / 行出投影窗）
        retractFgShareCard(shareRows, creds.uid, shareBaseline, shareHidden)

        fails = 0
        // 前台让位前端（lib/notify.ts / notice-notify.ts 即时发，FG_HEARTBEAT
        // 8s 窗判）；后台/锁屏才由这里发。被让位的进挂起集合（洞修复）
        if (fg) {
            android.util.Log.i(
                TAG,
                "ok fg defer notice=$deferNoticeN share=$deferShareN due=$deferDueN " +
                    "(rows=${rows.length()} sharedRows=${shareRows.length()})"
            )
        } else {
            // 自发也记账（服务账本）——前端 remind.ts 发到期通知前会查并集，
            // 服务先发过的（锁屏期间）解锁回来前端不再重发一遍
            // One arbitration round for this poll, even if the desktop split the batch.
            val keys = mutableListOf<String>()
            if (creds.sound) keys.addAll(freshNotices.map { "notice:${it.id}" })
            keys.addAll(freshShares.map { "shared:${it.id}" })
            keys.addAll(freshDues.map { "due:${it.id}:${it.dueAt}" })
            val won = claimSounds(creds, keys)
            if (freshNotices.isNotEmpty()) {
                val tone = freshNotices.filter { "notice:${it.id}" in won }.maxOfOrNull { it.tone }
                notifyNotices(freshNotices, creds.uid, ringing = if (urgentPlayed) null else tone)
                IpcFlags.markDelivered(this, IpcFlags.NOTIFY_DELIVERED_SERVICE, freshNotices.map { it.id })
            }
            if (freshShares.isNotEmpty()) {
                notifyShares(freshShares, creds, freshShares.any { "shared:${it.id}" in won })
                IpcFlags.markDelivered(this, IpcFlags.NOTIFY_DELIVERED_SERVICE, freshShares.map { it.id })
            }
            if (freshDues.isNotEmpty()) {
                notifyDues(freshDues, freshDues.any { "due:${it.id}:${it.dueAt}" in won })
                IpcFlags.markDelivered(
                    this, IpcFlags.NOTIFY_DELIVERED_SERVICE,
                    freshDues.map { "${it.id}:${it.dueAt}" }
                )
            }
            android.util.Log.i(
                TAG,
                "ok rows=${rows.length()} sharedRows=${shareRows.length()} " +
                    "freshNotice=${freshNotices.size} freshShare=${freshShares.size} " +
                    "freshDue=${freshDues.size} dup=$dupNoticeN/$dupShareN/$dupDueN fg=$fg"
            )
        }
        return POLL_MS
    }

    // ── 三链路判定（pollOnce 调用；notice = 既有语义 + 挂起集合，share/due
    //    为 2026-11-05 collector_238ef806 新增的锁屏覆盖面）──

    /** notice 链路：增量水位 + 云端已读过滤 + 前台让位挂起 + 跨通道已送达
     *  去重（collector_9f1af3fb：前台到达前端已发过横幅，挂起重评估补发
     *  = 双横幅——delivered 账本有的跳过并清出挂起）。
     *  @return (fresh, 被让位挂起数, 前端已投递去重数)——fg=true 时 fresh
     *  恒空（全部挂起，下轮重评估；水位照常推进，挂起项的重评估不依赖
     *  水位比较）。 */
    private fun collectNotices(
        rows: org.json.JSONArray, uid: String, seenIds: Set<String>, readBefore: Long,
        since: Long, fg: Boolean, delivered: Set<String>
    ): Triple<List<FreshNotice>, Int, Int> {
        var newMax = since
        val fresh = ArrayList<FreshNotice>()
        val deferred = loadIds(deferNoticeKey(uid))
        var dropped = 0
        for (i in 0 until rows.length()) {
            val row = rows.optJSONObject(i) ?: continue
            val at = row.optLong("createdAt", 0L)
            if (at > newMax) newMax = at
            if (!inScope(row, uid)) continue // 账户域硬闸（见 inScope 注释）
            val id = row.optString("id")
            val wasDeferred = deferred.contains(id)
            if (!wasDeferred && (at <= since || since == 0L)) continue // 首轮只建水位不回溯
            val md = row.optJSONObject("metadata") ?: continue
            val raw = md.opt("notice")
            val isNotice = raw == true || (raw != null && raw != false && raw is JSONObject) ||
                md.optBoolean("routerAlert", false)
            if (!isNotice || md.optJSONObject("incident")?.optString("state") == "blocked") {
                deferred.remove(id)
                continue
            }
            // 已读不弹（2026-10-30 collector_83c4d925）：任意端点点「知道了」即
            // 账户级已读——水位照常推进（已读的也算「已见」，不反复进候选）；
            // 挂起中的已读项同时清出挂起。已读口径 = seen 例外集 ∪ 时间水位
            // readBefore（2026-11-24 collector_2e89eaef：web 侧 isNoticeRead
            // 同口径——旧 FIFO 500 集会被挤出复活，时间水位 O(1) 恒稳）
            if (seenIds.contains(id) || at <= readBefore) {
                deferred.remove(id)
                continue
            }
            val title = row.optString("title", "")
            if (title.isNotEmpty()) fresh.add(
                FreshNotice(id, title, row.optString("body", ""), at,
                    NoticeTone.ordinary((raw as? JSONObject)?.optString("level"), title))
            )
        }
        if (fg) {
            // 前台让位：本批 fresh 全部挂起（App 前台期间前端到达链路负责；
            // 前端因 document.hidden 让位没发的，下轮 fg=false 即补发——不再
            // 「水位已推进 → 永久漏发」）
            for (f in fresh) deferred.add(f.id)
            dropped = fresh.size
            fresh.clear()
        } else {
            // 发出的清出挂起 + 滚出投影的挂起项（条目被删/出窗）一并清
            val rowIds = HashSet<String>()
            for (i in 0 until rows.length()) rows.optJSONObject(i)?.let { rowIds.add(it.optString("id")) }
            deferred.retainAll(rowIds)
            // 跨通道去重（collector_9f1af3fb）：前端已投递的（投递账有记账）
            // 不再补发——挂起重评估与水位新增都过这道闸；已投递的同样清出
            // 挂起（投递即完成，不再等读）
            val before = fresh.size
            fresh.removeAll { delivered.contains(it.id) }
            val dup = before - fresh.size
            for (f in fresh) deferred.remove(f.id)
            deferred.removeAll { delivered.contains(it) }
            saveIds(deferNoticeKey(uid), deferred)
            prefs.edit().putLong(seenKey(uid), newMax).apply()
            return Triple(fresh, dropped, dup)
        }
        saveIds(deferNoticeKey(uid), deferred)
        prefs.edit().putLong(seenKey(uid), newMax).apply()
        return Triple(fresh, dropped, 0)
    }

    /** due 链路：到期窗口判定（[dueAt, dueAt+1h)，对齐前端 remind.ts 的
     *  LATE_LIMIT_MS——过期超 1h 不补发；循环条目锁屏期间由前端解冻后滚动
     *  metadata.dueAt，新时刻新键自然再触发）+ 账本去重（"id:dueAt"）+
     *  跨通道已送达去重（前端 remind.ts 发过/服务发过都在投递账）。
     *  fg=true 轮不记账（下轮天然重评估）——无水位设计免疫让位洞。
     *  ⚠️ dueAt 在 metadata 上（json 列内部字段，服务端 where 不可查），判定
     *  全在 Kotlin 侧；覆盖面 = createdAt 倒序最近 100 条未解决条目。
     *  @return (fresh, 挂起数, 前端已投递去重数) */
    private fun collectDues(
        rows: org.json.JSONArray, uid: String, fg: Boolean, delivered: Set<String>
    ): Triple<List<FreshDue>, Int, Int> {
        val now = System.currentTimeMillis()
        val ledger = loadIds(remindedKey(uid))
        val fresh = ArrayList<FreshDue>()
        var dropped = 0
        var dup = 0
        // 账本裁剪基准：本轮 rows 里出现的 "id:dueAt" 键（滚出投影的老键清掉）
        val aliveKeys = HashSet<String>()
        for (i in 0 until rows.length()) {
            val row = rows.optJSONObject(i) ?: continue
            val md = row.optJSONObject("metadata") ?: continue
            val dueRaw = md.opt("dueAt")
            if (dueRaw !is Number) continue // dueOf 口径：非 number 不算（脏数据防御）
            val dueAt = dueRaw.toLong()
            val id = row.optString("id")
            aliveKeys.add("$id:$dueAt")
            // 前端 remind.ts 同款跳过面：已归档（resolved 已被 where 滤）；
            // 分享出去的（shareToUid 非空 = 交代出去，「我的提醒」语义，
            // 2026-10-30 collector_9b609c7e）
            if (row.optBoolean("archived", false)) continue
            if (row.optString("shareToUid", "").isNotEmpty()) continue
            if (!inScope(row, uid)) continue // 账户域硬闸
            // 顺延（due-snooze.ts）：顺延直接改写 metadata.dueAt（唯一真源），
            // 顺延项 dueAt 已是未来时刻天然不命中窗口；dueSnoozedAt 是顺延
            // 动作时刻戳（恒过去），出现在未来只可能是脏数据——防御跳过
            if (md.optLong("dueSnoozedAt", 0L) > now) continue
            // 提醒已整体结束（expireAt 期限已过，2026-11-24 collector_0b862e37
            // 「7 天后过期」——前端 reminderEnded 同式镜像）：不再推送；循环
            // 滚动已在前端因 nextDueAt >= expireAt 停滚，锁屏侧不越权补发
            val expRaw = md.opt("expireAt")
            if (expRaw is Number && expRaw.toLong() <= now) continue
            if (dueAt > now || dueAt <= now - DUE_LATE_MS) continue // 窗口外
            val key = "$id:$dueAt"
            if (ledger.contains(key)) continue
            // 跨通道去重（collector_9f1af3fb）：投递账有 key = 某通道已发过
            //（前端 remind.ts 记账 / 本服务自发记账）——视同已发：bg 轮记入
            // 服务账本防窗口内每轮重查，fg 轮静默跳过
            if (delivered.contains(key)) {
                if (!fg) ledger.add(key)
                dup++
                continue
            }
            val title = briefOf(row).ifEmpty { uiString(R.string.due) }
            // 先记账再发（前端同款：发失败不重试，通知通道问题不该变骚扰）
            if (!fg) ledger.add(key) else dropped++
            fresh.add(FreshDue(id, title, dueAt, md.optString("dueText", "")))
        }
        ledger.retainAll(aliveKeys) // 防账本无限膨胀（投影窗口外的键无意义）
        saveIds(remindedKey(uid), ledger)
        if (fg) fresh.clear()
        return Triple(fresh, dropped, dup)
    }

    /** share 链路：「发给我的」新到达（前端 useSharedNotify 的锁屏版）。
     *  判定与 web 同口径：where shareToUid ∈ {me, __team__}（服务端滤）+
     *  ownerUid 非我（isOthersItem——@ 自己的备忘不算收件；ownerUid 空的
     *  root 代写行算收件）；已读 = 逐条回执 metadata.readReceipt[我的 uid]
     *  （2026-11-05 collector_da60c1a4 逐条已读模型，isSharedReadByMe 同式）
     *  或 createdAt <= shareSeenAt 云端基线（存量衔接）；已隐藏
     *  （shareHidden/shareDeleted 集，跨端同步）不弹。水位 + 挂起同 notice。
     *  跨通道已送达去重（collector_9f1af3fb）同 notice：delivered 账本有的
     *  （前端 shared-notify.flag 已投递）跳过并清出挂起。
     *  @return (fresh, 挂起数, 前端已投递去重数) */
    private fun collectShares(
        rows: org.json.JSONArray, uid: String, baseline: Long, hidden: Set<String>, fg: Boolean,
        delivered: Set<String>
    ): Triple<List<FreshShare>, Int, Int> {
        val since = prefs.getLong(shareWatchKey(uid), 0L)
        var newMax = since
        val fresh = ArrayList<FreshShare>()
        val deferred = loadIds(deferShareKey(uid))
        var dropped = 0
        for (i in 0 until rows.length()) {
            val row = rows.optJSONObject(i) ?: continue
            val at = row.optLong("createdAt", 0L)
            if (at > newMax) newMax = at
            val id = row.optString("id")
            val wasDeferred = deferred.contains(id)
            if (!wasDeferred && (at <= since || since == 0L)) continue // 首轮只建水位不回溯
            if (row.optString("ownerUid", "") == uid) {
                deferred.remove(id)
                continue // 自己发的（@ 自己的备忘）不算收件
            }
            if (hidden.contains(id)) {
                deferred.remove(id)
                continue // 已隐藏：不再出现在任何收件提示面
            }
            // 逐条已读：点开过（回执有我的时刻）或早于已读基线 → 不弹
            val rr = row.optJSONObject("metadata")?.optJSONObject("readReceipt")
            val read = (rr != null && rr.has(uid) && !rr.isNull(uid)) || at <= baseline
            if (read) {
                deferred.remove(id)
                continue
            }
            fresh.add(FreshShare(id, briefOf(row), at, row.optString("ownerUid", "")))
        }
        if (fg) {
            for (f in fresh) deferred.add(f.id)
            dropped = fresh.size
            fresh.clear()
        } else {
            val rowIds = HashSet<String>()
            for (i in 0 until rows.length()) rows.optJSONObject(i)?.let { rowIds.add(it.optString("id")) }
            deferred.retainAll(rowIds)
            // 跨通道去重（collector_9f1af3fb）：前端已投递的不补发，同 notice
            val before = fresh.size
            fresh.removeAll { delivered.contains(it.id) }
            val dup = before - fresh.size
            for (f in fresh) deferred.remove(f.id)
            deferred.removeAll { delivered.contains(it) }
            saveIds(deferShareKey(uid), deferred)
            prefs.edit().putLong(shareWatchKey(uid), newMax).apply()
            return Triple(fresh, dropped, dup)
        }
        saveIds(deferShareKey(uid), deferred)
        prefs.edit().putLong(shareWatchKey(uid), newMax).apply()
        return Triple(fresh, dropped, 0)
    }

    /** SharedPreferences 集合读写（挂起集合/账本共用）。getStringSet 返回
     *  内部引用，必须拷贝再改（直接改会损坏存储）——这里 toMutableSet。 */
    private fun loadIds(key: String): MutableSet<String> =
        prefs.getStringSet(key, emptySet())?.toMutableSet() ?: mutableSetOf()

    private fun saveIds(key: String, ids: Set<String>) {
        // 超上限整清（异常态兜底：fg 常驻期挂起集合膨胀；StringSet 无序、
        // 砍旧语义弱，整清回到「放弃挂起」的旧行为，不比漏发更糟）
        prefs.edit().putStringSet(key, if (ids.size > DEFER_CAP) emptySet() else ids).apply()
    }

    /** 通知摘要：标题空则取正文首个非空行（前端 cardTitle 同思路），截 60 字。 */
    private fun briefOf(row: JSONObject): String {
        val t = row.optString("title", "").trim()
        if (t.isNotEmpty()) return t.take(60)
        val first = row.optString("body", "").trim().lines().firstOrNull { it.isNotBlank() } ?: ""
        return first.take(60)
    }

    /** 账户域硬闸（2026-10-30 collector_3c040276「切到 dierbo 弹了主账户的通知」
     *  的服务端侧根因面）：数据面行级收窄只对 user 票生效——admin 票拿到的是
     *  全库行（web 侧 lib/item-scope.ts 同款问题的 Kotlin 侧对应），别的账户
     *  写的 notice 行会以「新到达」弹给主账户。口径与 web 的 inAccountScope
     *  对齐：我拥有的（ownerUid=me；admin 票下 ownerUid=null 的存量行也算）
     * ∪ 发给我的（shareToUid=me/__team__）。**不需要 role**：user 票服务端已
     *  过滤，走到这里的行要么 ownerUid=me、要么必是 admin 票——null 判「我的」
     *  不会误收 user 账户的行。 */
    private fun inScope(row: JSONObject, uid: String): Boolean {
        val owner = row.optString("ownerUid", "")
        if (owner.isEmpty() || owner == uid) return true
        val share = row.optString("shareToUid", "")
        return share == uid || share == "__team__"
    }

    // Escalation can update an old, already-read row. Reuse both the doorbell
    // payload and existing catch-up query, without an additional poll.
    private fun urgentNotices(rows: org.json.JSONArray, creds: Creds, foreground: Boolean): Boolean {
        val uid = creds.uid
        val pending = linkedMapOf<String, JSONObject>()
        var played = false
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val ledgerKey = "urgent:$uid"
        val seen = loadIds(ledgerKey)
        var changed = false
        for (i in 0 until rows.length()) {
            val row = rows.optJSONObject(i) ?: continue
            if (row.optString("ownerUid") != uid || !row.isNull("shareToUid")) continue
            val md = row.optJSONObject("metadata") ?: continue
            val notice = md.opt("notice")
            if (notice == false || (notice != true && notice !is JSONObject && !md.optBoolean("routerAlert"))) continue
            val event = md.optJSONObject("incident") ?: continue
            val id = event.optString("id")
            val version = event.optLong("version")
            if (id.isBlank() || version <= 0) continue
            val tag = "urgent:$uid:$id"
            if (event.optString("state") != "blocked" || row.optBoolean("resolved") || row.optBoolean("archived")) {
                manager.cancel(tag, 1)
                continue
            }
            val key = "$id:$version"
            if (!seen.add(key)) continue
            changed = true
            if (!foreground) pending["urgent:$key"] = row
        }
        val won = if (creds.sound) claimSounds(creds, pending.keys.toList()) else emptySet()
        for ((key, row) in pending) {
            val tag = "urgent:$uid:" + key.removePrefix("urgent:").substringBeforeLast(':')
            val sound = key in won && !played
            val tap = PendingIntent.getActivity(this, tag.hashCode(),
                Intent(this, MainActivity::class.java).putExtra("focusNotice", row.optString("id")),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            manager.notify(tag, 1, NoticeTone.URGENT.builder(this, sound)
                .setSmallIcon(R.mipmap.ic_launcher).setAutoCancel(true).setContentIntent(tap)
                .setContentTitle(uiString(R.string.urgent)).setContentText(briefOf(row))
                .setPriority(NotificationCompat.PRIORITY_HIGH).build())
            if (sound) played = true
        }
        if (changed) saveIds(ledgerKey, seen)
        return played
    }

    private fun notifyNotices(fresh: List<FreshNotice>, uid: String, silentUpdate: Boolean = false, ringing: NoticeTone? = null) {
        val builder = (ringing ?: NoticeTone.INFO).builder(this, ringing != null && !silentUpdate)
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        // 点击直达（2026-10-31 collector_a52230c1「点通知进应用后并没有打开
        // 系统通知弹窗」）：extra focusNotice = 单条条目 id（前端单条直达
        // 弹窗）/ 多条 "center"（通知中心）。MainActivity onNewIntent 读
        // extra 派 collector-notice-focus 事件（冷启动 onCreate 读 extra 由
        // ipcPoll 兜底补派，mainReady 未置位等就绪——notice 直达同链路）
        val focusId = if (fresh.size == 1) fresh[0].id else "center"
        // 单条随行内容快照（2026-11-08 collector_a5b2002c「点通知跳到首页啥
        // 也没有，姗姗来迟」）：新条目不在本地快照、live init 要几秒——快照
        // 让前端零等待直弹（MainActivity.readFocusNotice 同协议读回）
        val tapInt = Intent(this, MainActivity::class.java).putExtra("focusNotice", focusId)
        if (fresh.size == 1) {
          tapInt.putExtra("focusTitle", fresh[0].title)
            .putExtra("focusBody", fresh[0].body.take(20000))
            .putExtra("focusAt", fresh[0].at)
        }
        val tap = PendingIntent.getActivity(
            this, 1, tapInt,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        // 展开态自适应高度（2026-11-04 collector_633592b6「通知卡片的高度是
        // 不是固定的？有些内容不够放，截断了」）：无 setStyle 的通知展开也
        // 只有单双行——单条 BigTextStyle 展示正文全文（md 剥成纯文本），多条
        // InboxStyle 逐条列标题；收起态 contentText 给正文开头摘要。
        val b = if (fresh.size == 1) {
            val one = fresh[0]
            // noticeExcerpt（2026-12-11 collector_aed1087d 限长）：详情段不进
            // 系统通知速览面 + 上限 600——bigText 不再 take(2000)（截断单点
            // 收进 noticeExcerpt）
            val text = noticeExcerpt(one.body).ifEmpty { uiString(R.string.notice_title) }
            builder
                .setContentTitle(one.title)
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
        } else {
            builder
                .setContentTitle(uiString(R.string.notice_total, fresh.size))
                .setContentText(fresh.last().title)
                .setStyle(
                    NotificationCompat.InboxStyle()
                        .setSummaryText(uiString(R.string.notice_total, fresh.size))
                        .also { s -> fresh.take(6).forEach { s.addLine(it.title) } }
                )
        }
        val n = b
            .setSmallIcon(R.mipmap.ic_launcher)
            .setAutoCancel(true)
            .setContentIntent(tap)
            .setNumber(fresh.size)
            // 静默更新（撤卡缩卡重发用）：Android 每次 notify() 默认 re-alert
            //（声/震动/heads-up）——卡片「缩小」不该再打扰一遍；新到达批次
            // 照常响铃。只对「本 id 已在展示」的更新生效，首贴不受影响。
            .also { if (silentUpdate) it.setOnlyAlertOnce(true) }
            .build()
        nm.notify(NOTIFY_ID, n)
        // 已上墙批次记账（撤卡判定输入，见 retractPostedNotices）
        savePostedNotices(uid, fresh)
    }

    // ── 跨端已读撤卡（2026-12-04 collector_3424efcc「Mac 点了知道了，移动端
    //    通知栏还有？！必须根治」）──
    // 系统通知贴出后与云端已读态彻底脱钩：setAutoCancel 只管本机点它，任意
    // 别端（或本机 App 内）点「知道了」写了 noticeSeen/noticeReadBefore，
    // 栏里的卡没有任何路径收回——用户观感「点了知道了移动端还在」，反复点
    // 也没用（点的写落库了，卡不动）。修法：账本记下已上墙批次，每轮按最新
    // 云端已读口径收敛（全读 cancel / 部分读缩卡重发）；卡已被用户点掉/滑
    // 掉时账本对 activeNotifications 自清——绝不为「缩小」复活一张用户亲手
    // 消掉的卡。

    /** 已上墙批次存取（postedNoticeKey；FreshNotice 的 JSON 形态）。 */
    private fun loadPostedNotices(uid: String): List<FreshNotice> {
        val raw = prefs.getString(postedNoticeKey(uid), null) ?: return emptyList()
        return try {
            val arr = org.json.JSONArray(raw)
            (0 until arr.length()).mapNotNull { i ->
                val o = arr.optJSONObject(i) ?: return@mapNotNull null
                FreshNotice(
                    o.optString("id"), o.optString("title"),
                    o.optString("body"), o.optLong("at", 0L),
                    NoticeTone.ordinary(o.optString("level"), o.optString("title"))
                )
            }
        } catch (_: Exception) {
            emptyList() // 坏账本当空——最坏丢撤卡，回到旧行为，不炸轮询
        }
    }

    private fun savePostedNotices(uid: String, list: List<FreshNotice>) {
        val arr = org.json.JSONArray()
        for (f in list) arr.put(
            org.json.JSONObject().put("id", f.id).put("title", f.title)
                .put("body", f.body).put("at", f.at).put("level", f.tone.name.lowercase())
        )
        prefs.edit().putString(postedNoticeKey(uid), arr.toString()).apply()
    }

    /**
     * 收敛已上墙的通知汇总卡：账本批次 × 最新云端已读口径（seen 例外集 ∪
     * 时间水位，与 collectNotices 的 isNoticeRead 同式）× 行存活性（出窗/
     * 已归档/出账户域 = 不再是活通知，同撤）。无变化不折腾（别为幂等重发）。
     */
    private fun retractPostedNotices(
        rows: org.json.JSONArray, uid: String, seenIds: Set<String>, readBefore: Long
    ) {
        val posted = loadPostedNotices(uid)
        if (posted.isEmpty()) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        // 卡已不在栏里（用户点开过/滑掉/系统清理）→ 账本自清，不再贴
        if (nm.activeNotifications.none { it.id == NOTIFY_ID }) {
            savePostedNotices(uid, emptyList())
            return
        }
        val byId = HashMap<String, JSONObject>()
        for (i in 0 until rows.length()) {
            rows.optJSONObject(i)?.let { byId[it.optString("id")] = it }
        }
        val remaining = posted.filter { p ->
            val row = byId[p.id]
            val alive = row != null && !row.optBoolean("archived", false) && inScope(row, uid)
            alive && !seenIds.contains(p.id) && p.at > readBefore
        }
        if (remaining.size == posted.size) return
        if (remaining.isEmpty()) {
            nm.cancel(NOTIFY_ID)
            savePostedNotices(uid, emptyList())
            android.util.Log.i(TAG, "retract: 汇总卡已撤（${posted.size} 条全部已读）")
        } else {
            notifyNotices(remaining, uid, silentUpdate = true)
            android.util.Log.i(TAG, "retract: 汇总卡缩至 ${remaining.size} 条（原 ${posted.size}）")
        }
    }

    // ── 前台通道卡撤下（2026-12-04 collector_3424efcc 第二轮「不是通知栏，
    //    是系统通知弹窗里的」）──
    // App 前台时通知到达走 MainActivity 通道（前端写 flag → Kotlin 发 High
    // 渠道卡：heads-up 弹窗弹完挂通知栏/锁屏），setAutoCancel 只管本机点它
    // ——任意端点「知道了」/读掉收件后，这张卡没有任何收回路径，就是用户
    // 反复看到的「移动端还有」。批次账本在跨进程文件（IpcFlags
    // .POSTED_FG_*，主进程发卡时写），这里每轮按云端已读口径收敛：
    // **全读才撤**（单批一条 = 点一条即撤；多条批次部分读留着，等全读——
    // 前台卡是直达单卡不缩卡，与后台汇总卡的缩卡语义不同）。卡被用户点掉/
    // 滑掉时账本对 activeNotifications 校验自清，绝不复活。

    /** 前台 notice 直达卡（20251032）：已读口径与汇总卡同式——noticeSeen
     *  例外集 ∪ noticeReadBefore 水位 ∪ 行存活性（出窗/已归档/出账户域）。 */
    private fun retractFgNoticeCard(
        rows: org.json.JSONArray, uid: String, seenIds: Set<String>, readBefore: Long
    ) {
        val posted = IpcFlags.readFgPosted(this, IpcFlags.POSTED_FG_NOTICE) ?: return
        if (posted.isEmpty()) {
            // 坏账本/超 TTL 视同可撤——卡若还在栏里直接收掉（异常态不挂尸）
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.activeNotifications.any { it.id == NOTIFY_ID_FG_NOTICE }) {
                nm.cancel(NOTIFY_ID_FG_NOTICE)
            }
            IpcFlags.consume(this, IpcFlags.POSTED_FG_NOTICE)
            return
        }
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        // 卡已不在栏里（用户点开过/滑掉/系统清理）→ 账本自清
        if (nm.activeNotifications.none { it.id == NOTIFY_ID_FG_NOTICE }) {
            IpcFlags.consume(this, IpcFlags.POSTED_FG_NOTICE)
            return
        }
        val byId = HashMap<String, JSONObject>()
        for (i in 0 until rows.length()) {
            rows.optJSONObject(i)?.let { byId[it.optString("id")] = it }
        }
        val remaining = posted.filter { (id, at) ->
            val row = byId[id]
            val alive = row != null && !row.optBoolean("archived", false) && inScope(row, uid)
            alive && !seenIds.contains(id) && at > readBefore
        }
        if (remaining.isNotEmpty()) return // 部分读：留卡等全读（不缩卡）
        nm.cancel(NOTIFY_ID_FG_NOTICE)
        IpcFlags.consume(this, IpcFlags.POSTED_FG_NOTICE)
        android.util.Log.i(TAG, "retract: 前台通知卡已撤（${posted.size} 条全部已读）")
    }

    /** 前台 share 收件卡（20251102）：已读口径与 collectShares 同式——
     *  readReceipt 逐条已读 ∪ shareSeenAt 基线 ∪ shareHidden 已隐藏 ∪
     *  行出投影窗（收件没有例外集，逐条模型）。 */
    private fun retractFgShareCard(
        shareRows: org.json.JSONArray, uid: String, baseline: Long, hidden: Set<String>
    ) {
        val posted = IpcFlags.readFgPosted(this, IpcFlags.POSTED_FG_SHARE) ?: return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (posted.isEmpty()) {
            if (nm.activeNotifications.any { it.id == NOTIFY_ID_FG_SHARE }) {
                nm.cancel(NOTIFY_ID_FG_SHARE)
            }
            IpcFlags.consume(this, IpcFlags.POSTED_FG_SHARE)
            return
        }
        if (nm.activeNotifications.none { it.id == NOTIFY_ID_FG_SHARE }) {
            IpcFlags.consume(this, IpcFlags.POSTED_FG_SHARE)
            return
        }
        val byId = HashMap<String, JSONObject>()
        for (i in 0 until shareRows.length()) {
            shareRows.optJSONObject(i)?.let { byId[it.optString("id")] = it }
        }
        val remaining = posted.filter { (id, at) ->
            val row = byId[id] ?: return@filter false // 出投影窗 = 不活
            if (hidden.contains(id)) return@filter false
            if (row.optString("ownerUid", "") == uid) return@filter false // 防御
            val rr = row.optJSONObject("metadata")?.optJSONObject("readReceipt")
            val read = (rr != null && rr.has(uid) && !rr.isNull(uid)) || at <= baseline
            !read
        }
        if (remaining.isNotEmpty()) return
        nm.cancel(NOTIFY_ID_FG_SHARE)
        IpcFlags.consume(this, IpcFlags.POSTED_FG_SHARE)
        android.util.Log.i(TAG, "retract: 前台收件卡已撤（${posted.size} 条全部已读）")
    }

    /** 全读撤灵动岛（2026-12-04 collector_3424efcc 顺手补位）：系统灵动岛
     *  胶囊（前端 showNoticeIsland 的 ongoing 通知，20251029）由前端
     *  syncIsland 驱动撤——WebView 冻结（锁屏/后台）期间前端不跑，胶囊
     *  要等 12 分钟超时才自收。这里按前端同口径（未解决 ∩ notice 语义 ∩
     *  账户域 ∩ 未读）判「还有没有未读」，全读即撤——:notice 常驻跑，冻结
     *  期间也能秒级收岛。 */
    private fun maybeDismissIsland(
        rows: org.json.JSONArray, uid: String, seenIds: Set<String>, readBefore: Long
    ) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.activeNotifications.none { it.id == NOTIFY_ID_ISLAND }) return
        val anyOpen = (0 until rows.length()).any { i ->
            val row = rows.optJSONObject(i) ?: return@any false
            if (!inScope(row, uid) || row.optBoolean("archived", false)) return@any false
            val md = row.optJSONObject("metadata") ?: return@any false
            val raw = md.opt("notice")
            val isNotice = raw == true || (raw != null && raw != false && raw is JSONObject) ||
                md.optBoolean("routerAlert", false)
            if (!isNotice) return@any false
            val id = row.optString("id")
            val at = row.optLong("createdAt", 0L)
            !seenIds.contains(id) && at > readBefore
        }
        if (!anyOpen) {
            nm.cancel(NOTIFY_ID_ISLAND)
            android.util.Log.i(TAG, "retract: 灵动岛已撤（全部已读）")
        }
    }

    /** 「发给我的」收件通知（2026-11-05 collector_238ef806）：文案对齐前端
     *  useSharedNotify（i18n zh：标题「收到新分享」/ 多条「N 条新内容发给
     * 了我」）。点击 extra focusShared（MainActivity 派 collector-shared-focus
     * 事件切「发给我的」视图 + 预览；多条不带 id——仅打开 App，完整列表在
     *  「发给我的」视图）。独立 notify id，与 notice 通知互不覆盖。 */
    private fun notifyShares(fresh: List<FreshShare>, creds: Creds, sound: Boolean) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val tap = PendingIntent.getActivity(
            this, 2,
            Intent(this, MainActivity::class.java).apply {
                if (fresh.size == 1) putExtra("focusShared", fresh[0].id)
            },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        // 标题带发送者名（2026-11-08 collector_4d42f868 单条；collector_f4ee5797
        // 多条同源也补上「两条都是同一个人却不说是谁」）：本批 ownerUid 全同 →
        // 用那个人的名字；名字查不到/网络失败/多人混合 → 回落「收到新分享」。
        // 单条「{名} 发来了新分享」；多条「{名} 发来了 N 条新内容」。
        val names = memberNames(creds)
        val senders = fresh.map { it.ownerUid }.distinct()
        val senderName = if (senders.size == 1) names[senders[0]].orEmpty() else ""
        val title = when {
            senderName.isEmpty() -> uiString(R.string.shared)
            fresh.size == 1 -> uiString(R.string.shared_by, senderName)
            else -> uiString(R.string.shared_total, senderName, fresh.size)
        }
        val b = if (fresh.size == 1) {
            val brief = fresh[0].brief.ifEmpty { uiString(R.string.shared_item) }
            NoticeTone.alertBuilder(this, sound)
                .setContentTitle(title)
                .setContentText(brief)
                .setStyle(NotificationCompat.BigTextStyle().bigText(brief))
        } else {
            // 收起态正文给最新一条摘要（collector_f4ee5797「上下都有同样的文本」：
            // 此前 contentText 与 InboxStyle.summaryText 同为「N 条新内容发给了
            // 我」，锁屏折叠视图上下两行重复；摘要只留 summary 一处）
            NoticeTone.alertBuilder(this, sound)
                .setContentTitle(title)
                .setContentText(fresh.last().brief.ifEmpty { uiString(R.string.shared_items, fresh.size) })
                .setStyle(
                    NotificationCompat.InboxStyle()
                        .setSummaryText(uiString(R.string.shared_me, fresh.size))
                        .also { s -> fresh.take(6).forEach { s.addLine(it.brief) } }
                )
        }
        val n = b
            .setSmallIcon(R.mipmap.ic_launcher)
            .setAutoCancel(true)
            .setContentIntent(tap)
            .setNumber(fresh.size)
            .build()
        nm.notify(NOTIFY_ID_SHARE, n)
    }

    /** 到期提醒通知（2026-11-05 collector_238ef806）：文案结构对齐前端
     *  remind.ts（「⏰ 标题」+ 时刻（识别原文括注））。点击 extra
     *  focusRemind（MainActivity 派 collector:remind-focus 事件，前端
     *  remind-banner 闪环提示；多条不带 id）。独立 notify id。 */
    private fun notifyDues(fresh: List<FreshDue>, sound: Boolean) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val tap = PendingIntent.getActivity(
            this, 3,
            Intent(this, MainActivity::class.java).apply {
                if (fresh.size == 1) putExtra("focusRemind", fresh[0].id)
            },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val b = if (fresh.size == 1) {
            val one = fresh[0]
            val text = dueBody(one)
            NoticeTone.alertBuilder(this, sound)
                .setContentTitle("⏰ ${one.title}")
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
        } else {
            NoticeTone.alertBuilder(this, sound)
                .setContentTitle(uiString(R.string.due_count, fresh.size))
                .setContentText(fresh.last().title)
                .setStyle(
                    NotificationCompat.InboxStyle()
                        .setSummaryText(uiString(R.string.due_summary, fresh.size))
                        .also { s -> fresh.take(6).forEach { s.addLine(it.title) } }
                )
        }
        val n = b
            .setSmallIcon(R.mipmap.ic_launcher)
            .setAutoCancel(true)
            .setContentIntent(tap)
            .setNumber(fresh.size)
            .build()
        nm.notify(NOTIFY_ID_DUE, n)
    }

    /** 到期通知正文：本地时刻 + 识别原文括注（前端 formatWhen + dueText 同结构）。 */
    private fun dueBody(d: FreshDue): String {
        val t = formatDue(d.dueAt)
        return if (d.dueText.isNotEmpty()) "$t（${d.dueText}）" else t
    }

    /** 毫秒 → 本地可读时刻（展示层现算，读者本地时区口径——今天/明天给
     *  钟点，跨日给月日，跨年带年份；不依赖 ICU locale 数据）。 */
    private fun formatDue(at: Long): String {
        val cal = java.util.Calendar.getInstance()
        cal.timeInMillis = at
        val hm = String.format(
            java.util.Locale.getDefault(), "%02d:%02d",
            cal.get(java.util.Calendar.HOUR_OF_DAY), cal.get(java.util.Calendar.MINUTE)
        )
        val dayOf = { c: java.util.Calendar ->
            c.get(java.util.Calendar.YEAR) * 1000 + c.get(java.util.Calendar.DAY_OF_YEAR)
        }
        val now = java.util.Calendar.getInstance()
        val tomorrow = java.util.Calendar.getInstance()
        tomorrow.add(java.util.Calendar.DAY_OF_YEAR, 1)
        return when {
            dayOf(cal) == dayOf(now) -> uiString(R.string.due_today, hm)
            dayOf(cal) == dayOf(tomorrow) -> uiString(R.string.due_tomorrow, hm)
            uiEnglish() -> java.text.SimpleDateFormat(
                if (cal.get(java.util.Calendar.YEAR) == now.get(java.util.Calendar.YEAR))
                    "MMM d, HH:mm" else "MMM d, yyyy, HH:mm", java.util.Locale.ENGLISH
            ).format(cal.time)
            cal.get(java.util.Calendar.YEAR) == now.get(java.util.Calendar.YEAR) ->
                "${cal.get(java.util.Calendar.MONTH) + 1}月${cal.get(java.util.Calendar.DAY_OF_MONTH)}日 $hm"
            else -> "${cal.get(java.util.Calendar.YEAR)}年${cal.get(java.util.Calendar.MONTH) + 1}月" +
                "${cal.get(java.util.Calendar.DAY_OF_MONTH)}日 $hm"
        }
    }

    // ── 凭据与续票链 ──

    private class Creds(
        val refreshToken: String, val uid: String, val appId: String,
        val enabled: Boolean, val base: String, val sound: Boolean
    )

    private fun readCreds(): Creds? {
        val f = credFile(this) ?: return null
        return try {
            val j = JSONObject(f.readText())
            val rt = j.optString("refreshToken", "")
            val uid = j.optString("uid", "")
            val appId = j.optString("appId", "unified-collector")
            val enabled = j.optBoolean("enabled", false)
            // 数据端点跟前端同源（前端 notice-watch 写 base：中转 /rtdb 或直连
            // 新栈）——服务直连 CF 会被国内网络 RST，必须走同一条路；旧凭据
            // 无 base 回落直连（下一拍前端重写即纠正）
            val base = j.optString("base", "").ifEmpty { BASE }
            if (rt.isNotEmpty() && uid.isNotEmpty()) Creds(rt, uid, appId, enabled, base, j.optBoolean("sound", true)) else null
        } catch (_: Exception) {
            null
        }
    }

    /** 成员显示名（uid → 名字；2026-11-08 collector_4d42f868「通知要提示是谁
     *  发来的」）：GET /v1/platform/apps/{appId}/members（platformToken，走同
     *  一条换票链）。名字口径对齐 web memberDisplayNameOf：name → username
     *  → 邮箱前缀。内存缓存 1h；任何失败静默回落上次缓存/空表（通知文案退回
     *  通用「收到新分享」——查名失败绝不丢通知）。 */
    private fun memberNames(creds: Creds): Map<String, String> {
        val now = System.currentTimeMillis()
        membersCache?.let { (at, m) -> if (now - at < MEMBERS_TTL_MS) return m }
        val token = platformToken(creds) ?: return membersCache?.second ?: emptyMap()
        val (code, text) = try {
            http(
                "GET", "${creds.base}/v1/platform/apps/${creds.appId}/members", null,
                mapOf("Authorization" to "Bearer $token")
            )
        } catch (_: Exception) {
            return membersCache?.second ?: emptyMap()
        }
        if (code != 200) return membersCache?.second ?: emptyMap()
        val out = HashMap<String, String>()
        try {
            val arr = JSONObject(text).optJSONArray("members") ?: org.json.JSONArray()
            for (i in 0 until arr.length()) {
                val m = arr.optJSONObject(i) ?: continue
                val uid = m.optString("account_id", "")
                if (uid.isEmpty()) continue
                val name = m.optString("name", "").trim()
                    .ifEmpty { m.optString("username", "").trim() }
                    .ifEmpty { m.optString("email", "").substringBefore("@") }
                if (name.isNotEmpty()) out[uid] = name
            }
        } catch (_: Exception) {
            return membersCache?.second ?: emptyMap()
        }
        membersCache = now to out
        return out
    }

    // Cache only in this process. A different account must never reuse a session.
    private var soundSession: Triple<String, Long, String>? = null

    private fun claimSounds(creds: Creds, keys: List<String>): Set<String> {
        if (keys.isEmpty()) return emptySet()
        return try {
            val session = soundSession?.takeIf { it.first == creds.uid && it.second > System.currentTimeMillis() }?.third
                ?: platformToken(creds) ?: return keys.toSet()
            val gateway = if (creds.base == "https://47.103.138.66/rtdb")
                "https://47.103.138.66:8443" else "https://gw.instantdb.pro"
            val body = JSONObject().put("client", "mobile").put("app", creds.appId)
                .put("keys", org.json.JSONArray(keys)).put("attempt", java.util.UUID.randomUUID().toString())
            val (code, text) = http("POST", "$gateway/api/sound-claim", body.toString(),
                mapOf("Authorization" to "Bearer $session"))
            if (code == 401) soundSession = null
            if (code != 200) return keys.toSet()
            val won = JSONObject(text).getJSONArray("won")
            (0 until won.length()).map { won.getString(it) }.toSet()
        } catch (_: Exception) {
            keys.toSet() // Preserve local alerts when the gateway is unreachable.
        }
    }

    /** refresh → platformToken（换票链共用：数据票与成员表都要它）。 */
    private fun platformToken(creds: Creds): String? {
        val (code, text) = http(
            "POST", "${creds.base}/v1/platform/auth/refresh",
            JSONObject().put("refreshToken", creds.refreshToken).toString(),
            mapOf("Content-Type" to "application/json")
        )
        if (code != 200) return null
        val token = JSONObject(text).optString("platformToken", "").ifEmpty { return null }
        if (ticketOwner(token) != creds.uid) return null
        soundSession = Triple(creds.uid, System.currentTimeMillis() + 11 * 3600_000L, token)
        return token
    }

    /** 数据票（11h 缓存；过期重走 refresh → app-ticket）。失败抛给轮询层退避。
     *  ⚠️ 缓存键按 uid 分（见 companion 的 ticketKey 注释）——切号后绝不复用
     *  上一个账户的票；额外用 payload 的 uid claim 复核归属（防旧格式残留）。 */
    private fun ticket(creds: Creds): String? {
        val key = ticketKey(creds.uid)
        val expKey = ticketExpKey(creds.uid)
        val exp = prefs.getLong(expKey, 0L)
        val cached = prefs.getString(key, null)
        val cachedOwner = cached?.let { ticketOwner(it) }
        if (cached != null && exp > System.currentTimeMillis() + 60_000 &&
            (cachedOwner == null || cachedOwner == creds.uid)
        )
            return cached
        // refresh → platformToken
        val pt = platformToken(creds) ?: return null
        // app-ticket → 数据票
        val (c2, t2) = http(
            "POST", "${creds.base}/v1/platform/auth/app-ticket",
            JSONObject().put("appId", creds.appId).toString(),
            mapOf("Authorization" to "Bearer $pt", "Content-Type" to "application/json")
        )
        if (c2 != 200) return null
        val tk = JSONObject(t2).optString("ticket", "")
        if (tk.isEmpty()) return null
        // 换到的票若**明确标着别的账户**（uid claim 存在且不等）就不发通知
        // ——宁可不发也不串账户；票无 uid claim（服务端规则未带身份）时按旧
        // 行为放行，不改变功能面
        val newOwner = ticketOwner(tk)
        if (newOwner != null && newOwner != creds.uid) return null
        prefs.edit().putString(key, tk).putLong(expKey, System.currentTimeMillis() + 11 * 3600_000L).apply()
        return tk
    }

    /** 极简 HTTP（HttpURLConnection——服务只做低频 JSON 轮询，不引依赖）。
     *  陈旧连接重试：keep-alive 池里的连接在退避间隔（2-5min）超过服务端
     *  keepalive 超时后已死，首个请求必 SocketException——掀掉换新连接重试
     *  一次（POST 皆为幂等读/换票，重试安全）。
     *  gzip（2026-11-29 collector_aabd10c2）：HttpURLConnection 不自动带
     *  Accept-Encoding，轮询投影（宽投影 100 行含 body/metadata）实测裸
     *  147KB / gzip 52KB——显式请求并手工解压，轮询流量 -65%（为 WS 门铃
     *  触发的额外轮询腾预算）。手工设了头后系统不再自动解压，必须自裹
     *  GZIPInputStream；服务端不 gzip 时 Content-Encoding 为空原样读。 */
    private fun http(
        method: String, url: String, body: String?, headers: Map<String, String>
    ): Pair<Int, String> = try {
        httpOnce(method, url, body, headers)
    } catch (_: java.io.IOException) {
        httpOnce(method, url, body, headers)
    }

    private fun httpOnce(
        method: String, url: String, body: String?, headers: Map<String, String>
    ): Pair<Int, String> {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = 10_000
        conn.readTimeout = 10_000
        conn.setRequestProperty("Accept-Encoding", "gzip")
        for ((k, v) in headers) conn.setRequestProperty(k, v)
        if (body != null) {
            conn.doOutput = true
            if (!headers.containsKey("Content-Type")) conn.setRequestProperty("Content-Type", "application/json")
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        }
        try {
            val code = conn.responseCode
            val raw = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = raw?.let { s ->
                val stream =
                    if (conn.contentEncoding.equals("gzip", ignoreCase = true))
                        java.util.zip.GZIPInputStream(s)
                    else s
                stream.bufferedReader()?.use { it.readText() } ?: ""
            } ?: ""
            return code to text
        } catch (e: Exception) {
            runCatching { conn.disconnect() } // 异常路径掀掉坏连接，别占池位
            throw e
        }
    }
}
