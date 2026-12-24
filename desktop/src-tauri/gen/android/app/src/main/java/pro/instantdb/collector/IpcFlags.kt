package pro.instantdb.collector

import android.content.Context
import java.io.File

/**
 * 文件 IPC 公共层（cacheDir 标记文件，拉模型轮询消费）——MainActivity
 * （开关权限链/收起/前台心跳）与 FloatingBallService（开关/唤起标记/截图
 * 落点）共用这一份，勿在调用侧再各写一套读写。
 *
 * 两个平台陷阱（都踩过，改动前先读）：
 * - Rust（tauri path resolver）/前端写的 cacheDir 在 Android 是 **external**
 *   （/storage/emulated/0/...），Kotlin Context.cacheDir 是 internal——两端
 *   路径错位曾致悬浮球开关跨两版「写了没反应」（2026-09-26 模拟器实锤），
 *   external 为权威 + internal 兜底。
 * - external 在 FUSE 文件系统上，inotify/FileObserver 事件时传时不传——
 *   只轮询读（1s），勿用 FileObserver。
 */
object IpcFlags {
    const val BALL = "ball.flag"
    const val OPEN_QUICK = "open-quick.flag"
    const val CLOSE_QUICK = "close-quick.flag"
    const val PENDING_SCREENSHOT = "pending-screenshot.png"
    /** 待插入截图的截图时刻（epoch ms 文本，Service 随图同写）——消费侧判
     *  「最近 1 分钟才自动插入」（2026-10-25 collector_f4cf662b：pending 槽
     *  原本无时间也无 TTL，截图后没开面板、几分钟后才打开照样当新图自动贴；
     *  2026-10-30 collector_17d73b1f：时刻取 min(DATE_ADDED, DATE_TAKEN,
     *  DATE_MODIFIED) 的真实截图时刻，重进媒体库的旧图不再顶着新 DATE_ADDED
     *  被当新图）。 */
    const val PENDING_SCREENSHOT_AT = "pending-screenshot.at"
    /** 槽里这张图的 MediaStore id（文本）——**去重身份**（2026-11-11
     *  collector_e1128a52）：前端此前按图片字节采样 hash 记「已处理」，同一
     *  画面连拍两下截出的 PNG 字节完全相同 → 新截图被当成旧图静默丢弃
     *  （用户实锤「有时候粘贴不进来」）。id 每次截图唯一，才是正确的实例身份。
     *  写序在 png 落地之后（见 FloatingBallService.captureRecentScreenshot）
     *  ——读侧「快照新 + 时刻旧」只会偏保守跳过，绝不会把旧图当新图自动插入。 */
    const val PENDING_SCREENSHOT_ID = "pending-screenshot.id"
    /** 悬浮窗权限状态下行（MainActivity 写："ok"/"need"/"need-oppo"）——
     *  前端勾选开关时读，决定弹不弹引导（shadcn 弹窗在前端，UI 一致性）。 */
    const val PERM = "perm.flag"
    /** 「安装未知应用」授权状态下行（MainActivity 写："ok"/"need"，2026-12-14
     *  collector_7dfe2aca）——前端 updater 点「立即更新」前读：未授权先跳授权
     *  页给明确指引，而非写 install-apk.flag 让兜底门静默跳设置（安装不发生、
     *  红点不灭、用户看到「装了更高版本还提示更新」）。与 PERM 同纪律：值变
     *  化才写盘，onResume 即时补查（授权页返回下一拍刷新）。 */
    const val INSTALL_PERM = "install-perm.flag"
    /** 跳授权页上行（前端写："oppo"/"std" → MainActivity 跳对应设置页）。 */
    const val OPEN_SETTINGS = "open-settings.flag"
    /** 应用内更新唤安装器上行（前端写 APK 绝对路径 → MainActivity 起安装
     *  Intent）。opener 插件 mobile 的 open_path 有 payload 序列化 bug
     *  （2.5.5：字符串直发 Kotlin Jackson 构造 OpenArgs 必炸），绕开。 */
    const val INSTALL_APK = "install-apk.flag"
    // open-url.flag 已随内置浏览窗退役（2026-12-03 collector_27e8c253
    // 「点击链接全部改开默认浏览器」——openExternal 恒走 opener 无 with）。
    /** 悬浮球外观（前端写 JSON：opacityPct/insetDp/color/preview）。 */
    const val APPEARANCE = "ball-appearance.json"
    /** 主窗就绪信号（前端挂好 __collectorCrossSave 后写 "1"；onWebViewCreate
     *  删——代际重置：新 WebView 前端必然还没过密码门挂钩子）。hasMainTarget
     *  据此判定送达，只看 WebView 存在会把「密码门期间保存」误判送达 → 条目
     *  + 图全丢（浮层还删了本地 pending）。 */
    const val MAIN_READY = "main-ready.flag"
    /** App 前台心跳（epoch ms 文本，MainActivity 前台期间每秒刷新 + 生命周期
     *  翻转即刻改写；**显式后台写 "0"**）：NoticeWatchService（:notice）与
     *  FloatingBallService（:ball）都在独立进程跑（2026-10-29 耗电整改），
     *  AppForeground 内存标志跨进程读不到——这一份心跳是两个服务的唯一前台
     *  权威。语义源 = 主窗**窗口焦点**（MainActivity.windowFocused），根治
     *  「锁屏后 resumed 无焦点恒判前台」。写 0 而不是停写：8s 过期窗是为
     *  进程被冻/杀掉留的兜底，切出去的球显隐不能等它（见 writeForeground）。 */
    const val FG_HEARTBEAT = "fg-heartbeat"
    /** 浮层跨窗保存的即时收养信号（:ball 侧写 "1" → 主进程 MainActivity 读删
     *  并派 JS 事件，前端立刻 drain cross-save 存档）。整包 JSON（含图片
     *  base64）不塞这里——几 MB 的大文件不进 1s 轮询，字节统一走 Rust
     *  drain_cross_saves 读删。 */
    const val CROSS_SAVE_NOW = "cross-save-now.flag"
    /** 浮层兜底存档目录（rustDir 下）：主窗不健在时的跨窗保存整包 JSON。 */
    const val CROSS_SAVE_DIR = "cross-save"
    /** 系统通知（notice 条目到达提醒）上行（2026-10-31 collector_a52230c1
     *  「点击通知栏通知进应用后并没有打开系统通知弹窗」）：前端
     *  use-notice-notify 写 JSON {id,title,body,sound} → MainActivity 读删
     *  并发自建通知——PendingIntent extra focusNotice=id（多条="center"），
     *  点击经 onNewIntent 派 collector-notice-focus 事件直达单条通知弹窗/
     *  通知中心。与 NoticeWatchService 后台原生通知的 extra 同协议。 */
    const val NOTICE_NOTIFY = "notice-notify.flag"
    /** 「发给我的」收件通知上行（2026-11-02 collector_d01f6aef「收到发我
     *  的消息通知，点击却不会自动跳转定位到对应的条目」）：前端
     *  useSharedNotify 写 JSON {id,title,body} → MainActivity 读删并发自建
     *  通知——PendingIntent extra focusShared=id，点击经 onNewIntent 派
     *  collector-shared-focus 事件直达「发给我的」视图 + 条目只读预览。 */
    const val SHARED_NOTIFY = "shared-notify.flag"
    /** 跨通道「已送达」账本（2026-11-09 collector_9f1af3fb「通知的横幅收到
     *  两次」）：前端 live 链路与 :notice 服务原生轮询是两条独立投递通道，
     *  互不知道对方发没发过——前台到达的通知前端已发（notify id 20251032），
     *  切后台后服务的挂起集合重评估再把同一条补发一遍（notify id 20251030，
     *  通知栏两条）。账本 = 谁投递成功谁记 key（notice/share = 条目 id；
     *  due = "id:dueAt"），服务发送前查账去重，前端到期提醒发送前同查。
     *  **单写者一文件**防并发覆写：主进程写 notify-delivered.json（flag
     *  通道投递 + delivered-mark.flag 补记账），:notice 服务写
     *  notify-delivered-service.json（原生投递）；读侧取并集。 */
    const val NOTIFY_DELIVERED = "notify-delivered.json"
    const val NOTIFY_DELIVERED_SERVICE = "notify-delivered-service.json"
    /** WebView 侧投递补记账上行（前端 sendNotify 直发/回落通道不经过
     *  MainActivity 投递，没法顺带记账——写这个 flag 由 ipcPoll 消费并入
     *  主账本；到期提醒 remind.ts 直发的也走这里）：JSON {"keys":[...]}。 */
    const val DELIVERED_MARK = "delivered-mark.flag"

    // ── 前台上墙账本（2026-12-04 collector_3424efcc「Mac 点了知道了，移动端
    //    系统通知弹窗还有」第二轮：前台通道卡的跨端撤下）──
    // 上一轮只修了 :notice 服务后台汇总卡（20251030）的撤下；App 前台时通知
    // 到达走 MainActivity postNoticeNotify（20251032）/postSharedNotify
    //（20251102）——High 渠道 heads-up 弹窗弹完挂通知栏/锁屏，setAutoCancel
    // 只管本机点它，任意别端点「知道了」后**零撤下路径**（用户看到的「移动端
    // 还有」正是这条）。修法：发卡后把批次（id + 条目 createdAt）写进跨进程
    // 账本文件，:notice 进程 pollOnce 的撤卡收敛统一判定（门铃 settings 推帧
    // 秒级触发）。**单写者一文件**：主进程 MainActivity 主线程（ipcPoll 串行）
    // 唯一写，:notice 只读/读删——与 delivered 账本同纪律，无并发覆写。
    /** 前台 notice 直达卡（notify id 20251032）的已上墙批次。 */
    const val POSTED_FG_NOTICE = "posted-fg-notice.json"
    /** 前台 share 收件卡（notify id 20251102）的已上墙批次。 */
    const val POSTED_FG_SHARE = "posted-fg-share.json"
    /** 账本 TTL（24h，与投递账同窗）：卡是「新到达覆盖旧批」的固定 id，正常
     *  生命周期远短于窗；超窗残留（异常态）读侧视同可撤，不无限堆积。 */
    private const val POSTED_FG_TTL_MS = 24 * 3600_000L

    /** 写前台上墙账本（MainActivity 发卡后调用）：items = [(条目 id, 条目
     *  createdAt)]。整文件覆盖写（新批次覆盖旧卡 = 通知栏同 id 覆盖语义，
     *  账本与栏里的卡恒一致）。 */
    fun writeFgPosted(ctx: Context, file: String, items: List<Pair<String, Long>>) {
        try {
            val arr = org.json.JSONArray()
            for ((id, at) in items) arr.put(org.json.JSONObject().put("id", id).put("at", at))
            writeFlag(
                ctx, file,
                org.json.JSONObject().put("items", arr).put("written", System.currentTimeMillis()).toString()
            )
        } catch (_: Exception) {
        }
    }

    /** 读前台上墙账本（:notice 撤卡判定用）：null = 无文件（从未发过卡，
     *  调用方直接跳过——与 emptyList 区分，emptyList 不清文件）；坏 JSON /
     *  超 TTL = 空批（当可撤处理）。 */
    fun readFgPosted(ctx: Context, file: String): List<Pair<String, Long>>? {
        val s = read(ctx, file) ?: return null
        return try {
            val o = org.json.JSONObject(s)
            val written = o.optLong("written", 0L)
            if (written in 1 until System.currentTimeMillis() - POSTED_FG_TTL_MS) return emptyList()
            val arr = o.optJSONArray("items") ?: return emptyList()
            (0 until arr.length()).mapNotNull { i ->
                val e = arr.optJSONObject(i) ?: return@mapNotNull null
                val id = e.optString("id", "")
                if (id.isEmpty()) null else id to e.optLong("at", 0L)
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    /** 「打开方式/分享」传入文件的元数据（ShareRelayActivity 写，前端消费）：
     *  JSON {at, target:"overlay"|"main", files:[{name,mime,size,file}]}。
     *  target 由 relay 按悬浮球开关分发——浮层链路（球开着，不脱离原应用）
     *  / 主窗链路（唤起 MainActivity 自动开快录 sheet）。前端只消费与自身
     *  形态匹配的 target，consume（读删）原子防双插。 */
    const val PENDING_SHARE = "pending-share.json"
    /** 传入文件落盘目录（rustDir 下，文件名 = UUID+后缀防穿越）。 */
    const val SHARED_IN_DIR = "shared-in"

    /** 传入文件槽清理：删元数据 + 目录全部文件（前端插入完成后消费；
     *  Rust consume_shared_file 同款幂等，双端调用无碍）。 */
    fun consumePendingShare(ctx: Context) {
        consume(ctx, PENDING_SHARE)
        try {
            File(rustDir(ctx), SHARED_IN_DIR).deleteRecursively()
        } catch (_: Exception) {
        }
    }

    /** 传入文件 TTL（24h）：relay 每次写入前清一次陈旧残留（分享后一直没
     *  打开面板的文件不该永久占 cache）。 */
    fun cleanStaleShared(ctx: Context, ttlMs: Long = 24 * 3600_000L) {
        try {
            val dir = File(rustDir(ctx), SHARED_IN_DIR)
            val cutoff = System.currentTimeMillis() - ttlMs
            dir.listFiles()?.forEach {
                if (it.lastModified() < cutoff) runCatching { it.delete() }
            }
        } catch (_: Exception) {
        }
    }

    /** 浮层兜底存档（savedItem 送达失败时）：整包 JSON（条目 + 图片 base64）
     *  落盘等主窗收养（drain_cross_saves 读删）。条目另有浮层 SDK 队列保底，
     *  落盘是为了图片 blob 不困死浮层 origin 的 IndexedDB（2026-09-27 两条
     *  img-pending 永久滞留的根因修复）。文件名 ts+hash 防撞。 */
    fun stashCrossSave(ctx: Context, json: String) {
        try {
            val dir = File(rustDir(ctx), CROSS_SAVE_DIR)
            if (!dir.isDirectory) dir.mkdirs()
            File(dir, "${System.currentTimeMillis()}-${Integer.toHexString(json.hashCode())}.json")
                .writeText(json)
        } catch (_: Exception) {
        }
    }

    /** 前端/Rust 侧可读的落点写（外部 cacheDir 为权威）。 */
    fun writeFlag(ctx: Context, name: String, content: String) {
        try {
            File(rustDir(ctx), name).writeText(content)
        } catch (_: Exception) {
        }
    }

    /** IPC 目录（external 权威 + internal 兜底）。 */
    fun dirs(ctx: Context): List<File> {
        val out = mutableListOf<File>()
        ctx.externalCacheDir?.let { if (it.isDirectory || it.mkdirs()) out += it }
        out += ctx.cacheDir
        return out
    }

    /** Rust 侧读写的落点（open-quick.flag / pending-screenshot.png 写这里）。 */
    fun rustDir(ctx: Context): File =
        ctx.externalCacheDir?.takeIf { it.isDirectory || it.mkdirs() } ?: ctx.cacheDir

    /** MediaStore 时间列归一成毫秒（collector_826bdc1c）：契约是 DATE_ADDED/
     *  DATE_MODIFIED 秒、DATE_TAKEN 毫秒，但部分 ROM 反着写——按量级判定
     *  ≥1e12 = 毫秒、≥1e9 = 秒，其余（0/负/异常小）当未知返回 0。
     *  「截图真实时刻」= 各列归一后取最小（重进媒体库的旧图 DATE_ADDED 会
     *  刷新、拍摄/修改时刻跟文件走），落槽与相册自动粘贴共用这一口径
     *  （2026-11-11 collector_e1128a52）。 */
    fun normMs(v: Long): Long = when {
        v >= 1_000_000_000_000L -> v
        v >= 1_000_000_000L -> v * 1000L
        else -> 0L
    }

    /** 任一目录读 flag 内容（无/空 = null）。 */
    fun read(ctx: Context, name: String): String? =
        dirs(ctx).firstNotNullOfOrNull { d ->
            try {
                File(d, name).readText().trim().takeIf { it.isNotEmpty() }
            } catch (_: Exception) {
                null
            }
        }

    /** 消费型 flag：读即删（防轮询重复触发）。 */
    fun consume(ctx: Context, name: String) {
        dirs(ctx).forEach { d ->
            try {
                File(d, name).delete()
            } catch (_: Exception) {
            }
        }
    }

    fun ballOn(ctx: Context): Boolean = read(ctx, BALL) == "on"

    /** App 是否刚在前台（FG_HEARTBEAT ≤ maxAgeMs；无心跳/读失败 = 后台——
     *  读失败误判前台会让 :notice 服务与前端双发通知，宁可偶尔多测一次）。 */
    fun foregroundRecently(ctx: Context, maxAgeMs: Long = 8_000L): Boolean {
        val ts = read(ctx, FG_HEARTBEAT)?.toLongOrNull() ?: return false
        return System.currentTimeMillis() - ts in 0 until maxAgeMs
    }

    /** 前台心跳写口（MainActivity 生命周期态翻转处调用）：true = 写当前时刻，
     *  false = 写 "0"（显式后台）。为什么必须显式写 0：读侧 8s 过期窗是给
     *  「主进程被冻结/杀掉、心跳突然断供」留的兜底——切出 app 时若只靠它
     *  过期，球要等 8 秒才现身、:notice 也要等 8 秒才接管发通知。 */
    fun writeForeground(ctx: Context, foreground: Boolean) {
        writeFlag(
            ctx, FG_HEARTBEAT,
            if (foreground) System.currentTimeMillis().toString() else "0"
        )
    }

    /** 投递账本 TTL（24h）：fresh/挂起项的生命周期都在窗口量级，超窗的老
     *  记录只防极少见的「同 id 复活」场景，不值得无限堆积。 */
    private const val DELIVERED_TTL_MS = 24 * 3600_000L
    private const val DELIVERED_CAP = 300

    /** 记投递账（单写者一文件）：keys 并入 file（读-改-写），24h 外与超量
     *  的旧记录顺手裁掉。调用方保证对同一 file 串行写（MainActivity 主线程
     *  / 服务 HandlerThread——各自天然串行）。 */
    fun markDelivered(ctx: Context, file: String, keys: List<String>) {
        if (keys.isEmpty()) return
        try {
            val now = System.currentTimeMillis()
            val map = readDeliveredFile(ctx, file).toMutableMap()
            for (k in keys) map[k] = now
            val kept = map.entries.filter { it.value > now - DELIVERED_TTL_MS }
            val final = if (kept.size > DELIVERED_CAP)
                kept.sortedByDescending { it.value }.take(DELIVERED_CAP) else kept
            val o = org.json.JSONObject()
            for (e in final) o.put(e.key, e.value)
            writeFlag(ctx, file, o.toString())
        } catch (_: Exception) {
        }
    }

    /** 读投递账并集（两文件合并，只取 TTL 内的）——服务发送前去重 /
     *  前端 remind.ts 发送前查重共用。读失败/无文件 = 空集（不过滤）。 */
    fun deliveredRecently(ctx: Context): Set<String> {
        val out = HashSet<String>()
        val cutoff = System.currentTimeMillis() - DELIVERED_TTL_MS
        for (f in listOf(NOTIFY_DELIVERED, NOTIFY_DELIVERED_SERVICE)) {
            readDeliveredFile(ctx, f).forEach { (k, at) -> if (at > cutoff) out.add(k) }
        }
        return out
    }

    private fun readDeliveredFile(ctx: Context, file: String): Map<String, Long> {
        val s = read(ctx, file) ?: return emptyMap()
        return try {
            val o = org.json.JSONObject(s)
            val out = HashMap<String, Long>()
            for (k in o.keys()) {
                val v = o.optLong(k, 0L)
                if (v > 0) out[k] = v
            }
            out
        } catch (_: Exception) {
            emptyMap()
        }
    }

    /** 主窗可送达判定（跨进程版，:ball 进程用）：main-ready.flag == "1" 是
     *  前端 Main 挂好 __collectorCrossSave 后写的就绪信号（onWebViewCreate
     *  代际重置删）。此前 QuickPanel 调 MainActivity.hasMainTarget() 读进程
     *  内静态实例——拆进程后那边恒 null，改用这个就绪标记文件：它已蕴含
     *  「主进程活着且有 WebView」（只看文件存在不行，密码门期间也会存在，
     *  见 MAIN_READY 常量注释）。 */
    fun mainReady(ctx: Context): Boolean = read(ctx, MAIN_READY) == "1"

    /** 开关三态：true=on / false=明确 off / **null=读不到**——external 在
     *  FUSE 上偶发读失败（重 IO 应用如 Telegram 在前台时），null 必须保持
     *  现状勿动：曾把读失败当 off → detach+stopSelf → 10s 兜底拉回 →
     *  循环=用户看到的「球隔一段均匀闪一下」。 */
    fun ballState(ctx: Context): Boolean? = read(ctx, BALL)?.let { it == "on" }
}

/** 主进程内的「用户是否在看 app」内存标志（语义 = resumed ∪ 窗口焦点，由
 *  MainActivity 维护）。
 *
 *  ⚠️ 2026-10-29 起**不再跨进程可见**，它只剩主进程自己的消费方
 *  （MainActivity.ipcPoll 的 startForegroundService 前台门）：FloatingBallService
 *  已拆到 :ball、NoticeWatchService 在 :notice——两者读的是 FG_HEARTBEAT 文件
 *  心跳（IpcFlags.foregroundRecently / writeForeground），勿再回来读这里。
 *  「锁屏 resumed 无焦点恒 true」的旧坑也只对内存标志成立：心跳按窗口焦点写，
 *  锁屏即转后台。 */
object AppForeground {
    @Volatile var now: Boolean = false
}

/** 悬浮球外观（ball-appearance.json，前端设置面板写；opacity 与色值分离——
 *  view.alpha 管透明、GradientDrawable setColor 管颜色。preview=true 时球
 *  突破「app 前台隐藏」现身：设置面板拖滑条的实时预览通道）。
 *
 *  颜色缺省 = COLOR_AUTO「跟随应用主色」（2026-12-23 collector_f334cd1c「fab
 *  在应用外的颜色和应用内的不一致」）：球是「应用外的 FAB」，缺省必须与应用内
 *  FAB（index.css 的 --primary）同色——按系统深浅取 Brand.PRIMARY_LIGHT/DARK。
 *  旧缺省是写死的品牌绿 #2D6A4F，应用 2026-12-20 换主色后没人同步它。
 *  ⚠️ 跟的是**系统**深浅（本进程读 uiMode）：应用内手动切主题是会话级偏好，
 *  只在主窗里，跨进程传不过来；缺省「跟随系统」时两端口径一致。 */
data class BallAppearance(
    val opacity: Float = 0.2f, // 默认 20%（2026-09-27 用户定：更低调不抢戏）
    val insetDp: Int = 0,
    val color: Int = COLOR_AUTO,
    val preview: Boolean = false
) {
    /** COLOR_AUTO 是哨兵不是颜色——画球前一律过 resolveColor。 */
    val isAuto: Boolean get() = color == COLOR_AUTO

    /** 实际画球的颜色：跟随主色时按深浅取主色，其余原样。 */
    fun resolveColor(systemDark: Boolean): Int =
        if (isAuto) (if (systemDark) Brand.PRIMARY_DARK else Brand.PRIMARY_LIGHT) else color

    companion object {
        const val COLOR_AUTO = Int.MIN_VALUE
        private const val AUTO = "auto"
        /** 旧版写死的缺省绿：读到它同样当「跟随主色」——升级后主窗首启前，
         *  磁盘上躺着的还是旧版写的这一份，不必等前端迁移落盘。 */
        private const val LEGACY_DEFAULT = "#2D6A4F"

        /** 解析外观 JSON（纯逻辑，不碰 Context——JVM 单测 BallAppearanceTest）。
         *  坏 JSON / 坏色值返回 null = 保持现外观。 */
        fun parse(json: String): BallAppearance? {
            return try {
                val o = org.json.JSONObject(json)
                val cs = o.optString("color", AUTO).ifEmpty { AUTO }
                BallAppearance(
                    opacity = (o.optDouble("opacityPct", 20.0) / 100.0).toFloat().coerceIn(0f, 1f),
                    insetDp = o.optInt("insetDp", 0).coerceIn(0, 24),
                    color = when {
                        cs == AUTO || cs.equals(LEGACY_DEFAULT, ignoreCase = true) -> COLOR_AUTO
                        // #RRGGBB 补不透明 alpha；#AARRGGBB 原样（与旧实现 Color.parseColor 同语义）
                        (cs.length == 7 || cs.length == 9) && cs[0] == '#' -> {
                            val argb = cs.substring(1).toLong(16).toInt()
                            if (cs.length == 7) argb or 0xFF000000.toInt() else argb
                        }
                        else -> throw IllegalArgumentException("color: $cs")
                    },
                    preview = o.optBoolean("preview", false)
                )
            } catch (_: Exception) {
                null // 坏 JSON / 坏色值：保持现外观
            }
        }

        fun read(ctx: Context): BallAppearance? =
            IpcFlags.read(ctx, IpcFlags.APPEARANCE)?.let { parse(it) }
    }
}
