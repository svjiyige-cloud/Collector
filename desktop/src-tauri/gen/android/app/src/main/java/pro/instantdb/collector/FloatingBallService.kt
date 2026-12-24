package pro.instantdb.collector

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.database.ContentObserver
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.MediaStore
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.webkit.WebView
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationCompat
import java.io.File

/**
 * 快捷悬浮球 Service（前台常驻）——Android「任何场景快捷捕获」的入口。
 *
 * 职责（文件 IPC 契约与读写收口见 IpcFlags.kt）：
 * - 悬浮球窗口（TYPE_APPLICATION_OVERLAY）：半透明圆钮贴右边缘，可拖动换位
 *   （位置存 SharedPreferences），点击 = 唤起 QuickPanel 真浮层（零 task
 *   切换，见 QuickPanel.kt）。
 * - ball.flag 100ms 轮询 × 前台心跳（FG_HEARTBEAT 跨进程文件）：开关 on 且
 *   app 不在前台才显示——app 自己界面里有 FAB 和完整功能，叠着碍事也挡输入。
 * - 系统截图检测（ContentObserver on MediaStore.Images）：Screenshots 目录 +
 *   最近 15s 的新图 → 复制到 pending-screenshot.png（QuickPanel 桥读）。
 *
 * 状态以文件为准（ball.flag），START_STICKY 重启（intent 为 null）后重读——
 * Service 自身不持有开关状态，杀进程/重启都不丢。
 *
 * ⚠️ 本 Service 跑在 **:ball 独立进程**（2026-10-29 耗电第二刀
 * collector_e1d65773，接 collector_79b5369b 的 :notice）：前台服务钉主进程
 * = 主 WebView 全套 JS（WS/看门狗/remind tick/心跳/快照防抖）不可冻结，
 * 「允许后台」一开就全天候跑。拆进程后与 MainActivity 的一切交互只能走文件
 * IPC——原先的进程内直调已全部退役（别再往回加）：
 * - onResume/onPause/onWindowFocusChanged → kickBallEval()：改由 ballPoll
 *   每拍采样 FG_HEARTBEAT（100ms 内见新状态）。
 * - onResume → hideMinimizedPanel()：改由前台态提交时本进程自己收
 *   （scheduleForegroundCommit）。
 * - pushCrossSave()/hasMainTarget()（跨窗乐观广播）：改走 cross-save 存档 +
 *   CROSS_SAVE_NOW 唤醒信号（见 QuickPanel.Bridge.savedItem）。
 */
class FloatingBallService : Service() {

    companion object {
        const val CHANNEL_ID = "floating_ball"
        const val NOTIFICATION_ID = 42
        private const val PREFS = "floating_ball"
        private const val PREF_X = "ball_x" // 未存 = 从未拖过（右边缘垂直居中）
        private const val PREF_Y = "ball_y"
        // 横屏域独立记忆（2026-09-27 真机实锤：竖屏坐标进横屏域会 y 出屏 +
        // 半屏判定污染 x——两方向各自存位互不影响）
        private const val PREF_X_L = "ball_x_l"
        private const val PREF_Y_L = "ball_y_l"

        /** 前台态（跨进程）翻转的确认窗：translucent 主窗被重 IO 应用覆盖时
         *  焦点会瞬态丢/回一次，心跳文件随之写 0 又写回时刻——窗口内重读即
         *  消解，不触发显隐抖动。原「内存标志 + 3 拍消抖 + evalBallSoon 80ms
         *  反悔窗」三层收成这一层（心跳文件本身还有 1s 写频做天然平滑）。 */
        private const val FG_CONFIRM_MS = 120L

        /** WebView 数据目录隔离是否已在本进程设置（**每进程只许一次**：
         *  setDataDirectorySuffix 重复调用抛 IllegalStateException，而
         *  Service 在同一进程内可能被反复 onCreate——开关关掉 stopSelf
         *  后进程常有 cached 存活期，再开球就是第二次）。进程重启时静态
         *  自然复位，新进程重新设。 */
        @Volatile private var webViewIsolated = false

        /** 「分享/打开方式」唤起浮层已退役（2026-10-28 collector_26989af6 用户
         *  定案「永远不要在 Collector 应用内打开浮层 sheet」）：原 openQuickForShare
         *  直弹 + ballPoll 自弹兜底在插入失败/未消费时会无限重弹（「sheet 取消
         *  不了，不断的弹」）——分享/打开方式恒走主窗（ShareRelayActivity）。 */
    }

    val handler = Handler(Looper.getMainLooper())
    /** ball.flag 内存缓存（evalBall 免 FUSE 同步读，见 evalBall 注释）。 */
    @Volatile private var ballFlagCache: Boolean? = null
    internal var windowManager: WindowManager? = null
    private var ballView: View? = null
    private var ballParams: WindowManager.LayoutParams? = null
    private var mediaObserver: ContentObserver? = null
    private var displayListener: android.hardware.display.DisplayManager.DisplayListener? = null
    private var configReceiver: android.content.BroadcastReceiver? = null
    private var quickPanel: QuickPanel? = null
    /** 球外观（ball-appearance.json，每拍采样；默认 = 现网观感）。 */
    private var appearance = BallAppearance()
    /** 球的逻辑 x（不含 inset 显示偏移；拖动/持久化/applyInset 全在逻辑域）。
     *  MIN_VALUE = 无效（未 attach）。此前 applyInset 从显示位置反推逻辑——
     *  「已含偏移」与「未含」恒等抵消（纯 no-op，真机「隐入没生效」实锤），
     *  显式持有逻辑值才无歧义。 */
    private var logicalBallX = Int.MIN_VALUE
    /** 上次已复制进 pending 槽的 MediaStore 图 id（截图重复通知去重，2026-10-24
     *  collector_767109b9 子项①：部分 ROM 一张截图的多 pass 写入/相册扫描会
     *  在 >700ms 去抖窗之外再发通知——captureRecentScreenshot 无记忆会把同一
     *  张（甚至已被前端 consume 删除的）重新灌回 pending 槽，叠加成「一次唤
     *  起粘两张图」的供给源；同 id 跳过，新截图（新 id）照常复制）。
     *  ⚠️ 同 id ≠ 一律跳过（2026-11-16 collector_95155q1m「自动粘贴未取裁剪
     *  后截图」）：系统截图编辑裁剪多为原地覆盖（同 id、DATE_MODIFIED 更新）
     *  ——一律跳过会让 pending 槽永远停在截图那一刻的原始字节，用户裁剪完
     *  开浮层贴进来的是裁剪前的原图。配 lastCopiedShotModifiedMs 区分：同 id
     *  且 modified 未变 = ROM 重复通知（跳过防复活）；同 id 但 modified 更新
     *  = 文件被编辑（重灌裁剪后的字节）。 */
    private var lastCopiedShotId = -1L
    /** 上次复制时的 DATE_MODIFIED（毫秒，normMs 归一后）——同 id 内容变化
     *  （裁剪/编辑覆盖）的判定基准，见 lastCopiedShotId 注释。 */
    private var lastCopiedShotModifiedMs = 0L

    /** 已提交的前台态（跨进程心跳的落地值）——`IpcFlags.foregroundRecently`
     *  的最近一次确认结果；翻转要过 FG_CONFIRM_MS 确认窗才更新（见
     *  scheduleForegroundCommit）。 */
    @Volatile private var fgCommitted = false
    /** 挂起中的确认任务（避免 100ms 轮询反复排队同一拍）。 */
    private var fgCheck: Runnable? = null

    /** 显隐轮询：100ms 高频 + 混频采样——ball.flag 是文件读，每 10 拍（1s）
     *  采一次；前台态（跨进程心跳）与外观文件每拍读（都是 <100B 的小文件，
     *  内核页缓存命中，正是原「滑条实时预览」的采样通道）。前台态翻转先走
     *  FG_CONFIRM_MS 确认窗再提交——translucent 主窗被重 IO 应用覆盖时的
     *  焦点瞬态对不能变成球周期性闪烁。 */
    private val ballPoll = object : Runnable {
        private var tick = 0
        private var lastFlag: Boolean? = null
        override fun run() {
            tick++
            var dirty = lastFlag == null
            if (tick % 10 == 0) {
                val f = IpcFlags.ballState(this@FloatingBallService)
                // null=读不到（FUSE 抖动）：不更新 lastFlag——evalBall 自己
                // 会再读一次并保持现状
                if (f != null) ballFlagCache = f
                if (f != null && f != lastFlag) {
                    lastFlag = f
                    dirty = true
                }
                // 坐标域自愈兜底（2026-09-27）：旋转事件万一漏发（ROM 怪癖/
                // 分屏/折叠），显示位置出屏超阈值（inset 沉入量不算）时 1s 内
                // 拉回——球「看不见」的最终防线
                val p = ballParams
                if (p != null && ballView?.parent != null) {
                    val dm = android.content.res.Resources.getSystem().displayMetrics
                    val half = p.width / 2
                    if (p.x < -half || p.x > dm.widthPixels + half ||
                        p.y < -half || p.y > dm.heightPixels + half
                    ) clampBallIntoScreen()
                }
            }
            // 前台态（跨进程心跳）：每拍采样，翻转先挂起 120ms 确认再提交
            //（见 FG_CONFIRM_MS / scheduleForegroundCommit）。这里只负责「发现态变」，
            // 提交与显隐评估都在确认回调里做，避免抖动重复 eval。
            if (IpcFlags.foregroundRecently(this@FloatingBallService) != fgCommitted)
                scheduleForegroundCommit()
            // 系统深浅对账（跟随主色的球换色）——先于外观文件：两路同时变化时
            // 这一拍就能落到最终颜色
            refreshAutoColor()
            BallAppearance.read(this@FloatingBallService)?.let { ap ->
                if (ap != appearance) {
                    appearance = ap
                    applyAppearance()
                }
            }
            if (dirty) evalBall()
            handler.postDelayed(this, 100)
        }
    }

    /** 前台态翻转的确认与提交（跨进程）：120ms 后重读心跳，仍是新值才落地
     *  ——瞬态抖动（心跳被写 0 又写回时刻）在此窗内自愈，不触发显隐。
     *  提交时顺带做「主 app 回前台 ⇒ 贴底最小化小条彻底隐藏」
     *  （2026-10-24 collector_31e82cee 用户需求「切回 Collector 应用就要
     *  彻底隐藏」）：小条的常驻语义是「在别的应用旁边记录」，回主 app 就是
     *  回正门了；只动 minimized 态，浮起/全屏面板保持不动。
     *  ⚠️ 拆进程前这一步是 MainActivity.onResume 直调 companion
     *  （hideMinimizedPanel）——跨进程后那次调用落在空处（instance 恒 null），
     *  必须由本进程在态提交时自己做。 */
    private fun scheduleForegroundCommit() {
        if (fgCheck != null) return
        val r = Runnable {
            fgCheck = null
            val fg = IpcFlags.foregroundRecently(this@FloatingBallService)
            if (fg == fgCommitted) return@Runnable
            fgCommitted = fg
            android.util.Log.d("BallState", "fg=$fg")
            if (fg) {
                val p = quickPanel
                if (p != null && p.isShowing && p.isMinimized) p.hide()
            }
            evalBall()
        }
        fgCheck = r
        handler.postDelayed(r, FG_CONFIRM_MS)
    }

    /** 球显隐总评：开关 on 且「app 不在前台（预览除外）且 浮层没开」才显示；
     *  开关 off 时连 Service 一起退。浮层开着是硬门槛（QuickPanel.isShowing）
     *  ——任何 dirty 评估都不许在浮层期间把球拉回（真机「浮层开了球还在」）。
     *  preview=true 时突破前台隐藏——设置面板拖滑条的实时预览。读不到开关
     *  （FUSE 抖动）时保持现状。 */
    internal fun evalBall() {
        // 内存缓存优先（FUSE 单次读 100-500ms 是球出现延迟的大头；ballPoll
        // 每 1s 刷新，2026-09-27 第四轮提速）——null=首轮未采，读一次兜底
        val on = ballFlagCache ?: IpcFlags.ballState(this) ?: return
        // 前台态现读（跨进程心跳）：evalBall 的调用点都是「该重判了」的时刻
        // （开关变/外观变/浮层收起/前台态提交/onStartCommand），多读一次
        // 小文件换「判定永远是新鲜的」
        val fg = IpcFlags.foregroundRecently(this)
        if (!on) {
            android.util.Log.d("BallState", "stopSelf: 开关明确 off")
            detachBall()
            stopSelf()
        } else if ((fg && !appearance.preview) || quickPanel?.isShowing == true) {
            android.util.Log.d(
                "BallState",
                "detach: ${if (fg) "app前台" else "浮层开启"}"
            )
            detachBall()
        } else {
            android.util.Log.d("BallState", "attach")
            attachBall()
        }
    }

    /** 外观变化即时应用到已挂的球（未挂则只影响后续 attach + 显隐重评——
     *  preview 切换要过 evalBall）。颜色/透明走 150ms 平滑过渡：轮询链
     *  （文件 → 100ms 采样）残余延迟被渐变藏掉，突变观感「卡」就没有了。 */
    private var colorAnim: android.animation.ValueAnimator? = null
    /** 球当前底色——恒为 resolveColor 之后的真实色值（COLOR_AUTO 哨兵只存在于
     *  appearance.color，从不到达画布）。attachBall 首挂即覆盖。 */
    private var ballColor = Brand.PRIMARY_LIGHT
    /** 最近一次对账过的系统深浅（见 refreshAutoColor）。 */
    private var systemDark = false

    /** 系统深浅（本进程自己的 resources.uiMode——与 QuickPanel.syncTheme 同源）。 */
    private fun systemDarkNow(): Boolean =
        (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES

    /** 系统深浅翻转 → 「跟随应用主色」的球换到对应主色（2026-12-23
     *  collector_f334cd1c）。事件源两路：configuration 广播（configReceiver）
     *  即时触发 + ballPoll 每拍兜底——广播在个别 ROM 不来、或早于本进程资源
     *  更新（与 QuickPanel.syncTheme 同款坑），轮询 100ms 内补上；读的是内存里
     *  的 uiMode，无 IO。自选固定色的球不受影响。 */
    private fun refreshAutoColor() {
        val dark = systemDarkNow()
        if (dark == systemDark) return
        systemDark = dark
        if (!appearance.isAuto) return
        android.util.Log.d("BallState", "跟随主色：系统${if (dark) "深色" else "浅色"}")
        applyAppearance()
    }

    private fun applyAppearance() {
        val v = ballView
        if (v != null) {
            v.animate().alpha(appearance.opacity).setDuration(150).start()
            // 颜色渐变（ArgbEvaluator）：中途被打断就从当前值续走
            colorAnim?.cancel()
            val from = ballColor
            val to = appearance.resolveColor(systemDark)
            if (from != to) {
                colorAnim = android.animation.ValueAnimator
                    .ofObject(android.animation.ArgbEvaluator(), from, to)
                    .apply {
                        duration = 150
                        addUpdateListener { a ->
                            ballColor = a.animatedValue as Int
                            (v.background as? GradientDrawable)
                                ?.apply { mutate() }?.setColor(ballColor)
                            (v as? TextView)?.setTextColor(
                                if (isLightColor(ballColor)) Color.BLACK else Color.WHITE
                            )
                        }
                        start()
                    }
            }
            applyInset()
        }
        evalBall()
    }

    /** 相对亮度（ITU-R BT.601）——浅色底配深字。 */
    private fun isLightColor(c: Int): Boolean {
        val r = (c shr 16) and 0xFF; val g = (c shr 8) and 0xFF; val b = c and 0xFF
        return (r * 299 + g * 587 + b * 114) / 1000 >= 150
    }

    /** 隐入偏移：球中心在右半屏 → +inset（往右缘沉入），左半屏 → -inset。
     *  只影响显示位置；逻辑位置（logicalBallX / 持久化）不含 inset。 */
    private fun insetOffset(logicalX: Int, sizePx: Int): Int {
        if (appearance.insetDp <= 0) return 0
        val insetPx = (resources.displayMetrics.density * appearance.insetDp).toInt()
        val dm = android.content.res.Resources.getSystem().displayMetrics
        val center = logicalX + sizePx / 2
        return if (center >= dm.widthPixels / 2) insetPx else -insetPx
    }

    /** 重算显示位置（inset 变化时）：从显式持有的逻辑值叠加——此前从显示
     *  位置反推「已含/未含偏移」恒等抵消（纯 no-op，真机「隐入没生效」）。 */
    private fun applyInset() {
        val v = ballView ?: return
        val p = ballParams ?: return
        val lx = logicalBallX
        if (lx == Int.MIN_VALUE) return
        p.x = lx + insetOffset(lx, p.width)
        try { windowManager?.updateViewLayout(v, p) } catch (_: Exception) {}
    }

    // ── 生命周期 ────────────────────────────────────────────────────────────

    override fun onCreate() {
        super.onCreate()
        // 已有前台态落地值（进程重启时球显隐不必等第一拍确认）
        fgCommitted = IpcFlags.foregroundRecently(this)
        // 系统深浅初值（属性初始化期 resources 还没挂上，只能在这读）
        systemDark = systemDarkNow()
        // ⚠️ WebView 数据目录隔离（:ball 独立进程的前提，2026-10-29 耗电
        // 第二刀 collector_e1d65773）：同一 data dir 被两个进程同时使用，
        // WebView 会在初始化时直接抛 RuntimeException（crbug.com/558377），
        // 而主进程的 WebView 永远在用 → 本进程必须给自己一个独立目录。
        // setDataDirectorySuffix 是 API 28+ 才有的 API——低版本没有隔离手段，
        // 那里不开浮层 WebView（见 openQuick），球本身不受影响。
        // 调试开关同 MainActivity.onWebViewCreate：静态按进程生效，浮层
        // WebView 在本进程创建，不在这里开就抓不到它的 CDP。
        if (Build.VERSION.SDK_INT >= 28 && !webViewIsolated) {
            webViewIsolated = true
            WebView.setDataDirectorySuffix("ball")
            WebView.setWebContentsDebuggingEnabled(true)
        }
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(
            NotificationChannel(
                CHANNEL_ID, uiString(R.string.quick_ball), NotificationManager.IMPORTANCE_LOW
            )
        )
        // specialUse 类型要求 startForeground 在 startForegroundService 后尽快
        // 调（系统 5s 限时），onCreate 里直接起
        val tap = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val n = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(uiString(R.string.quick_ball))
            .setContentText(uiString(R.string.quick_running))
            .setOngoing(true)
            .setContentIntent(tap)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(
                NOTIFICATION_ID, n,
                android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, n)
        }

        // 浮层保存的原生直写：进程被冻/杀（START_STICKY 重建）前没发完的
        // cross-save 存档在这里补一轮——服务创建即事件，不做轮询（见
        // CrossSaveWriter 类注释）。
        CrossSaveWriter.kick(this, "ball-create")

        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager

        // ball.flag 监听：1s 轮询拉模型（不用 FileObserver——Rust 写的
        // external cacheDir 在 /storage/emulated FUSE 存储上，inotify 事件
        // 时传时不传，模拟器两轮实锤；陷阱详见 IpcFlags.kt 注释）
        handler.post(ballPoll)

        // 旋转监听（2026-09-27 真机实锤：Service.onConfigurationChanged 在
        // 多数 ROM 上不因 display 旋转触发（configuration 通知只发给与
        // display 关联的组件，Service 不关联）——横屏瞬间没人调 clamp，
        // 球坐标停在竖屏域 y 出屏 = 看不见球。DisplayListener.onRotationChanged
        // 是确定性事件源，任何 ROM 都回调；与 onConfigurationChanged 双保险
        // 幂等）
        displayListener = object : android.hardware.display.DisplayManager.DisplayListener {
            override fun onDisplayChanged(displayId: Int) {
                handler.post { clampBallIntoScreen() }
            }
            override fun onDisplayAdded(displayId: Int) {}
            override fun onDisplayRemoved(displayId: Int) {}
        }
        (getSystemService(Context.DISPLAY_SERVICE) as android.hardware.display.DisplayManager)
            .registerDisplayListener(displayListener, null)

        // 系统 configuration 变化（深浅/语言/密度）广播：上面的
        // onConfigurationChanged 对 Service 不可靠（displayListener 注释的
        // 同款坑——configuration 通知只发给与 display/组件关联者），动态注册
        // 的系统广播 receiver 是确定事件源。深浅切换时推 QuickPanel.syncTheme
        // （浮层 WebView 的 prefers-color-scheme 冻结在创建时刻，matchMedia
        // change 永不触发——2026-11-04 collector_94974325「浮层 Sheet 不跟随
        // 主题变化，重启才恢复」）。系统广播，NOT_EXPORTED 语义（API 33+ 注册
        // 必须 flag，系统广播不受 EXPORTED 拦截影响）
        configReceiver = object : android.content.BroadcastReceiver() {
            override fun onReceive(c: Context?, i: Intent?) {
                quickPanel?.syncTheme()
                refreshAutoColor()
            }
        }
        val cfgFilter = android.content.IntentFilter(Intent.ACTION_CONFIGURATION_CHANGED)
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(configReceiver, cfgFilter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(configReceiver, cfgFilter)
        }

        // 系统截图检测：注册不需要权限，查询/读流才需要（SecurityException 静默降级）
        mediaObserver = object : ContentObserver(handler) {
            private var debounce: Runnable? = null
            override fun onChange(selfChange: Boolean, uri: Uri?) {
                // 部分 ROM 一张截图连发多次通知，去抖合并
                debounce?.let { handler.removeCallbacks(it) }
                Runnable { captureRecentScreenshot() }.also {
                    debounce = it
                    handler.postDelayed(it, 700)
                }
            }
        }.also {
            contentResolver.registerContentObserver(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true, it
            )
        }

        // 预建 QuickPanel WebView（detached 加载前端，不挂窗）——首开浮层
        // 不再「闪一下」（懒建 + 加载的数百 ms 空白帧，真机反馈 2026-09-27）。
        // ⚠️ API < 28 不建：没有 setDataDirectorySuffix，与主进程 WebView
        // 同 data dir 并发会崩（见 onCreate），浮层降级为拉起主窗。
        if (Build.VERSION.SDK_INT >= 28) {
            quickPanel = QuickPanel(this)
            quickPanel?.warmup()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // START_STICKY 重启后 intent 为 null：状态以文件为准重读
        evalBall()
        return START_STICKY
    }

    override fun onDestroy() {
        configReceiver?.let { unregisterReceiver(it) }
        mediaObserver?.let { contentResolver.unregisterContentObserver(it) }
        displayListener?.let {
            (getSystemService(Context.DISPLAY_SERVICE) as android.hardware.display.DisplayManager)
                .unregisterDisplayListener(it)
        }
        handler.removeCallbacks(ballPoll)
        fgCheck?.let { handler.removeCallbacks(it) }
        quickPanel?.destroy()
        detachBall()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    // 旋转/分屏：把球拉回可视区（屏幕尺寸变化）
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        clampBallIntoScreen()
        refreshAutoColor()
    }

    // ── 悬浮球窗口 ──────────────────────────────────────────────────────────

    private fun attachBall() {
        // View 复用（detachBall 只摘窗不销毁）：重挂仅 addView——重建全流程
        // 100-200ms 是切出后球出现的延迟组成（2026-09-27 真机 1-2s 延迟排查）
        ballView?.let { v ->
            if (v.parent == null && ballParams != null) {
                try { windowManager?.addView(v, ballParams) } catch (_: Exception) {}
            }
            return
        }
        // 未授权直接退（Service 由 MainActivity 权限链拉起，正常到不了这里；
        // 防御 BadTokenException——system alert window 缺权限时 addView 必崩）
        if (!android.provider.Settings.canDrawOverlays(this)) {
            Toast.makeText(this, uiString(R.string.quick_permission), Toast.LENGTH_SHORT).show()
            stopSelf()
            return
        }

        val sizePx = (resources.displayMetrics.density * 48).toInt().coerceAtLeast(1)
        val color = appearance.resolveColor(systemDark)
        ballColor = color
        val view = TextView(this).apply {
            text = "+"
            setTextColor(if (isLightColor(color)) Color.BLACK else Color.WHITE)
            textSize = 24f
            gravity = Gravity.CENTER
            // OVAL 圆形（GradientDrawable 无 (shape,color) 构造——shape 走
            // setter）；颜色/透明分离：setColor 管底色、view.alpha 管透明
            //（外观均可调，见 ball-appearance.json）
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(color)
            }
            alpha = appearance.opacity
            // 软件渲染层：GPU/内存压力下（如 TG 冷启动峰值）系统会回收
            // overlay 的硬件 buffer → 球周期性消失重现（真机 SF 采样实锤
            // 层集合周期增删）；简单圆+文字软件渲染零负担，buffer 常驻
            setLayerType(View.LAYER_TYPE_SOFTWARE, null)
        }

        val type = if (Build.VERSION.SDK_INT >= 26)
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        else
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE

        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        // 按当前方向读对应域的存位（横竖屏分开记忆，见 PREF_X_L 注释）
        val dm0 = android.content.res.Resources.getSystem().displayMetrics
        val landscape = dm0.widthPixels > dm0.heightPixels
        val savedX = prefs.getInt(if (landscape) PREF_X_L else PREF_X, Int.MIN_VALUE)
        val savedY = prefs.getInt(if (landscape) PREF_Y_L else PREF_Y, Int.MIN_VALUE)
        val params = WindowManager.LayoutParams(
            sizePx, sizePx, type,
            // 不抢焦点、点击不穿透到下层。LAYOUT_NO_LIMITS：允许显示位置出屏
            // ——inset 隐入依赖它（2026-09-27 前不用此 flag，系统把 overlay
            // 窗口 clamp 回屏内，真机「mAttrs 出屏 66px 但看到完整圆贴边」
            // 即此；拖不丢的保证是 clampParams 的逻辑域 clamp，显示域允许
            // 沉入 ≤24dp 出屏不影响拖回）
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        )
        // 坐标系恒为 TOP|START 绝对值（attach 时一次解析，拖动全程纯 delta，
        // 无 gravity 换算——曾因 Gravity.END 与 START 位掩码重叠，二次拖动
        // 时换算分支误命中把球甩到对侧下角）
        params.gravity = Gravity.TOP or Gravity.START
        // 全屏可达三件套（QuickPanel scrim 同款，2026-09-27 真机实锤：只带
        // NO_LIMITS 不够——窗口默认 fitTypes=STATUS_BARS|NAVIGATION_BARS，
        // 横屏时状态栏在挖孔侧把 parent frame 收掉 ~101px，球贴物理边缘 =
        // 画进禁绘带，有 surface 也不渲染 =「横屏看不到球」；cutoutMode=
        // ALWAYS + fitInsetsTypes(0) 让 parent=全 display，两侧横屏一致）
        if (Build.VERSION.SDK_INT >= 28) {
            params.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        }
        if (Build.VERSION.SDK_INT >= 30) {
            params.setFitInsetsTypes(0)
        }
        if (savedX != Int.MIN_VALUE) {
            // 保存的是逻辑位置（不含 inset 偏移）——显示时叠加隐入深度。
            // 归边迁移：旧版本横向自由持久化（拖哪停哪），升级后按中心半屏
            // 吸附到贴边（见 edgeLogicalX 注释）
            logicalBallX = edgeLogicalX(savedX + sizePx / 2, sizePx)
            params.x = logicalBallX + insetOffset(logicalBallX, sizePx)
            params.y = dodgeCutoutY(savedY, sizePx)
        } else {
            // 默认右边缘垂直居中（overlay 坐标系 = 全屏，须用系统级 metrics
            //——context resources 的 displayMetrics 可能是扣掉系统栏的可用区）；
            // 贴边基准用 edgeLogicalX + 横屏避让挖孔
            val dm = android.content.res.Resources.getSystem().displayMetrics
            logicalBallX = edgeLogicalX(Int.MAX_VALUE / 2, sizePx) // 中心恒右半屏 → 贴右缘
            params.x = logicalBallX + insetOffset(logicalBallX, sizePx)
            params.y = dodgeCutoutY((dm.heightPixels - sizePx) / 2, sizePx)
        }

        attachTouch(view, params, sizePx)

        windowManager?.addView(view, params)
        ballView = view
        ballParams = params
    }

    internal fun detachBall() {
        // 只摘窗不销毁（2026-09-27 真机「切出后球出现仍有延迟」）：View 复用
        // ——重 attach 仅 addView（摘自建 View 全流程重建要 100-200ms）；球
        // 外观/位置状态都在 View 与 params 上，复用即正确
        ballView?.let { v ->
            try { windowManager?.removeView(v) } catch (_: Exception) {} }
    }

    /** 横屏避让挖孔（2026-09-27 用户定案「应该有边缘贴着的」）：球贴的边
     *  缘与挖孔同侧、且垂直位置与挖孔带重叠时，y 挪到挖孔下方——球完整贴
     *  边可见（不被挖孔穿洞），好点。挖孔的横屏 y 范围 = 自然方向
     *  boundingRect 的 x 投影（竖屏挖孔在中上部，横屏落到侧边中部）。 */
    private fun dodgeCutoutY(y: Int, sizePx: Int): Int {
        if (Build.VERSION.SDK_INT < 28) return y
        return try {
            val d = (getSystemService(Context.DISPLAY_SERVICE)
                as android.hardware.display.DisplayManager)
                .getDisplay(android.view.Display.DEFAULT_DISPLAY) ?: return y
            val c = d.getCutout() ?: return y
            val rot = d.rotation
            if (rot != android.view.Surface.ROTATION_90 &&
                rot != android.view.Surface.ROTATION_270
            ) return y // 竖屏：挖孔在顶部，球在中部不相遇
            val dm = android.content.res.Resources.getSystem().displayMetrics
            val ballOnRight = logicalBallX + sizePx / 2 >= dm.widthPixels / 2
            // ROTATION_270 挖孔在右（真机实证）、ROTATION_90 在左——与球同侧才避让
            val holeOnRight = rot == android.view.Surface.ROTATION_270
            if (ballOnRight != holeOnRight) return y
            val rects = c.boundingRects
            android.util.Log.d("BallDodge", "rot=$rot holeOnRight=$holeOnRight ballOnRight=$ballOnRight logicalX=$logicalBallX rects=${rects.joinToString()}")
            if (rects.isEmpty()) return y
            val r = rects[0]
            // 自然方向 x 范围（挖孔 506-574）→ 横屏 y 范围
            val holeTop = r.left
            val holeBottom = r.right
            val gap = (resources.displayMetrics.density * 8).toInt() // 8dp 间隙
            android.util.Log.d("BallDodge", "y=$y hole=[$holeTop,$holeBottom] gap=$gap")
            return if (y < holeBottom + gap && y + sizePx > holeTop - gap)
                (holeBottom + gap).coerceAtMost(
                    dm.heightPixels - sizePx
                ) // 与挖孔带相交 → 挪到其下方
            else y
        } catch (_: Exception) {
            y
        }
    }

    /** 贴边逻辑 x（2026-09-27 用户定案：横向位置贴边锚定）：中心在右半屏
     *  → 右缘贴边，左半屏 → 左缘贴边。拖动过程自由跟手，松手吸附——「陷入
     *  屏幕」滑条 0 = 紧贴边缘。竖向位置自由保留。贴边基准 = 物理屏幕缘
     *  （全屏可达三件套已让 parent=全 display，横屏时球右缘与挖孔右缘对齐
     *  ——用户定案，不再收缩到安全区）。 */
    private fun edgeLogicalX(centerX: Int, sizePx: Int): Int {
        val dm = android.content.res.Resources.getSystem().displayMetrics
        return if (centerX >= dm.widthPixels / 2) dm.widthPixels - sizePx else 0
    }

    /** 拖动换位（跟手）+ 点击唤起：绝对坐标下纯 delta 位移。坐标模型：
     *  拖动全程在「逻辑域」（不含 inset 偏移）——DOWN 先把显示位置还原成
     *  逻辑位置再记 delta 基准；UP 吸附贴边（见 edgeLogicalX）后保存，随后
     *  叠加 inset 沉入（吸附段 150ms 平滑，与外观渐变同拍）。 */
    @Suppress("ClickableViewAccessibility")
    private fun attachTouch(
        view: TextView,
        params: WindowManager.LayoutParams,
        sizePx: Int
    ) {
        view.setOnTouchListener(object : View.OnTouchListener {
            private var downRawX = 0f
            private var downRawY = 0f
            private var downParamX = 0
            private var downParamY = 0
            private var moved = false
            private val slop = android.view.ViewConfiguration.get(this@FloatingBallService)
                .scaledTouchSlop

            override fun onTouch(v: View, e: MotionEvent): Boolean {
                when (e.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        downRawX = e.rawX; downRawY = e.rawY
                        // 逻辑位置从显式成员取（显示位置含 inset 偏移，反推有歧义）
                        downParamX = logicalBallX
                        downParamY = params.y
                        moved = false
                        v.alpha = 1f
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dx = e.rawX - downRawX
                        val dy = e.rawY - downRawY
                        if (!moved) {
                            if (dx * dx + dy * dy < slop * slop) return true
                            moved = true
                        }
                        params.x = downParamX + dx.toInt()
                        params.y = downParamY + dy.toInt()
                        clampParams(params, sizePx)
                        logicalBallX = params.x // MOVE 全程逻辑域，同步成员
                        try { windowManager?.updateViewLayout(v, params) } catch (_: Exception) {}
                    }
                    MotionEvent.ACTION_UP -> {
                        v.alpha = appearance.opacity
                        if (moved) {
                            // 吸附贴边（逻辑域）+ 持久化（Service 重启恢复；不含
                            // inset）——写当前方向的域（横竖屏分开记忆）
                            logicalBallX = edgeLogicalX(logicalBallX + sizePx / 2, sizePx)
                            val dmL = android.content.res.Resources.getSystem().displayMetrics
                            val land = dmL.widthPixels > dmL.heightPixels
                            getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                                .edit()
                                .putInt(if (land) PREF_X_L else PREF_X, logicalBallX)
                                .putInt(if (land) PREF_Y_L else PREF_Y, params.y)
                                .apply()
                            // 松手沉入：显示位置平滑滑到「贴边 + 隐入深度」
                            settleToEdge(v, params, logicalBallX, sizePx)
                        } else {
                            openQuick()
                        }
                    }
                }
                return true
            }
        })
    }

    /** 松手归位动画：150ms 从当前位置滑到目标显示位（贴边 + inset 沉入）。
     *  直接 updateViewLayout 跳变观感生硬（拖动是连续的，落点突变像「弹」）。 */
    private var settleAnim: android.animation.ValueAnimator? = null
    private fun settleToEdge(
        view: View,
        params: WindowManager.LayoutParams,
        targetLogicalX: Int,
        sizePx: Int
    ) {
        settleAnim?.cancel()
        val from = params.x
        val to = targetLogicalX + insetOffset(targetLogicalX, sizePx)
        if (from == to) {
            params.x = to
            try { windowManager?.updateViewLayout(view, params) } catch (_: Exception) {}
            return
        }
        settleAnim = android.animation.ValueAnimator.ofInt(from, to).apply {
            duration = 150
            addUpdateListener { a ->
                params.x = a.animatedValue as Int
                try { windowManager?.updateViewLayout(view, params) } catch (_: Exception) {}
            }
            start()
        }
    }

    private fun clampParams(params: WindowManager.LayoutParams, sizePx: Int) {
        // 系统级 metrics（overlay 坐标系 = 全屏含系统栏，同 attachBall 注释）
        val dm = android.content.res.Resources.getSystem().displayMetrics
        params.x = params.x.coerceIn(0, (dm.widthPixels - sizePx).coerceAtLeast(0))
        params.y = params.y.coerceIn(0, (dm.heightPixels - sizePx).coerceAtLeast(0))
    }

    private fun clampBallIntoScreen() {
        val v = ballView ?: return
        val p = ballParams ?: return
        val sizePx = p.width
        // 方向切换后当前 logicalBallX/params.y 是旧方向的坐标域（2026-09-27
        // 真机实锤两连 bug：竖屏 y 超横屏高没拉回 → 横屏看不见球；归边用
        // 横屏宽判定半屏 → 竖屏的 x 被判左半屏归边写回 → 回竖屏球跑到左边）
        // ——横竖屏分开记忆位置（各自 prefs），切换后从对应域重读再 clamp
        val dm = android.content.res.Resources.getSystem().displayMetrics
        val landscape = dm.widthPixels > dm.heightPixels
        if (logicalBallX != Int.MIN_VALUE) {
            val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val kx = if (landscape) PREF_X_L else PREF_X
            val ky = if (landscape) PREF_Y_L else PREF_Y
            val savedX = prefs.getInt(kx, Int.MIN_VALUE)
            if (savedX != Int.MIN_VALUE) {
                logicalBallX = savedX
                p.y = dodgeCutoutY(prefs.getInt(ky, (dm.heightPixels - sizePx) / 2), sizePx)
            } else {
                // 该方向首次：右缘垂直居中（默认语义 + 避让挖孔），不沿用旧方向坐标
                logicalBallX = edgeLogicalX(Int.MAX_VALUE / 2, sizePx)
                p.y = dodgeCutoutY((dm.heightPixels - sizePx) / 2, sizePx)
            }
        }
        // 域内 clamp（x/y 都拉回可视区）+ 归边 → 叠加 inset
        val q = WindowManager.LayoutParams()
        q.x = logicalBallX
        q.y = p.y
        clampParams(q, sizePx)
        logicalBallX = edgeLogicalX(q.x + sizePx / 2, sizePx)
        p.y = q.y
        p.x = logicalBallX + insetOffset(logicalBallX, sizePx)
        try { windowManager?.updateViewLayout(v, p) } catch (_: Exception) {}
    }

    /** 点击：唤起 QuickPanel 真浮层（系统 overlay 窗口，零 task 切换——
     *  原 Activity 方案的 open-quick.flag + startActivity 全部退役）。
     *  API < 28 无 WebView 数据目录隔离（:ball 进程见 onCreate），浮层不建：
     *  拉起主窗让用户在 app 内记录——球本身（截图/入口）照常可用。 */
    private fun openQuick() {
        if (Build.VERSION.SDK_INT < 28) {
            Toast.makeText(this, uiString(R.string.quick_legacy), Toast.LENGTH_SHORT).show()
            runCatching {
                startActivity(
                    Intent(this, MainActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            }
            return
        }
        if (quickPanel == null) quickPanel = QuickPanel(this)
        quickPanel?.show()
    }

    // ── 系统截图检测 ────────────────────────────────────────────────────────

    /** MediaStore 时间列归一成毫秒（口径单点在 IpcFlags.normMs——落槽与浮层
     *  相册自动粘贴共用，2026-11-11 collector_e1128a52）。 */
    private fun normMs(v: Long): Long = IpcFlags.normMs(v)

    /** MediaStore 最近 15s 新入库**或刚被修改**的图里找 Screenshots 目录的第
     *  一张（DATE_MODIFIED DESC = 最新），复制字节到 cacheDir/pending-
     *  screenshot.png。app 私有 cache 不进 MediaStore 扫描，无自触发死循环。
     *  读取失败（Android 14 照片部分授权等）静默降级——闪烁不出现，不崩。
     *  「或刚被修改」分支（2026-11-16 collector_95155q1m「自动粘贴未取裁剪
     *  后截图」）：系统截图编辑的裁剪多为原地覆盖（同 id、DATE_ADDED 不变、
     *  DATE_MODIFIED=保存时刻）——只看 DATE_ADDED 的话裁剪后的行永远查不
     *  到，槽里停在原始字节，用户裁剪完开浮层贴进来的是裁剪前的原图。
     *  时刻语义（2026-10-30 collector_17d73b1f）：落盘的截图时刻取
     *  min(DATE_ADDED, DATE_TAKEN, DATE_MODIFIED)——DATE_ADDED 只反映「进媒
     *  体库的时刻」，媒体库重扫/最近删除恢复/文件管理器拷入 Screenshots 都
     *  会让旧图顶着全新的 DATE_ADDED，单看它会把以前的截图当「刚截的」自动
     *  贴；拍摄时刻与文件修改时刻跟文件本体走，重进媒体库不变。真实时刻已
     *  超出消费侧自动插入窗（前端 AUTO_SHOT_WINDOW_MS = 1 分钟）的旧图干脆
     *  不落槽（落了只会闪一张莫名其妙的旧图），真要插图走选图网格。例外：
     *  同 id 编辑覆盖的行锚定编辑时刻而非 min（见循环内 editedOverwrite）。 */
    private fun captureRecentScreenshot() {
        var sawRow = false
        try {
            val nowMs = System.currentTimeMillis()
            android.util.Log.i("ShotDetect", "run now=$nowMs cutoff=${nowMs / 1000 - 15}")
            val cutoff = nowMs / 1000 - 15
            val hasRelative = Build.VERSION.SDK_INT >= 29
            val projection = if (hasRelative)
                arrayOf(
                    MediaStore.Images.Media._ID,
                    MediaStore.Images.Media.DATE_ADDED,
                    MediaStore.Images.Media.DATE_TAKEN,
                    MediaStore.Images.Media.DATE_MODIFIED,
                    MediaStore.Images.Media.RELATIVE_PATH,
                    MediaStore.Images.Media.DATA
                )
            else
                arrayOf(
                    MediaStore.Images.Media._ID,
                    MediaStore.Images.Media.DATE_ADDED,
                    MediaStore.Images.Media.DATE_TAKEN,
                    MediaStore.Images.Media.DATE_MODIFIED,
                    MediaStore.Images.Media.DATA
                )
            contentResolver.query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                projection,
                "(${MediaStore.Images.Media.DATE_ADDED} >= ? OR ${MediaStore.Images.Media.DATE_MODIFIED} >= ?)",
                arrayOf("$cutoff", "$cutoff"),
                "${MediaStore.Images.Media.DATE_MODIFIED} DESC"
            )?.use { c ->
                var seen = 0
                while (c.moveToNext()) {
                    seen++
                    sawRow = true
                    sawAnyRowSinceRetry = true
                    val id = c.getLong(0)
                    val dateAddedSec = c.getLong(1)
                    val dateTakenMs = c.getLong(2)
                    val dateModifiedSec = c.getLong(3)
                    val rel = if (hasRelative) (c.getString(4) ?: "") else ""
                    val data = c.getString(if (hasRelative) 5 else 4) ?: ""
                    android.util.Log.i(
                        "ShotDetect",
                        "row id=$id added=$dateAddedSec taken=$dateTakenMs modified=$dateModifiedSec rel=$rel data=${data.takeLast(40)}"
                    )
                    // Pictures/Screenshots、DCIM/Screenshots 及厂商变体都命中
                    if ("$rel/$data".contains("screenshots", ignoreCase = true)) {
                        // 同一张的重复通知（ROM 多 pass/相册扫描，见
                        // lastCopiedShotId 注释）——modified 未变时不重灌（首次
                        // 复制的槽还在就够了；已被前端 consume 则保持删除态，
                        // 防已插入的截图经重通知复活）。modified 更新 = 截图被
                        // 裁剪/编辑原地覆盖（2026-11-16 collector_95155q1m），
                        // 落到下方统一重灌，槽里字节换成编辑后的版本。
                        val modifiedMs = normMs(dateModifiedSec)
                        if (id == lastCopiedShotId && modifiedMs == lastCopiedShotModifiedMs) break
                        // 编辑重灌标志：同 id 但 modified 更新 = 这不是新截图，
                        // 是已复制过的那张被裁剪/编辑后覆盖保存——真实时刻用
                        // 编辑时刻（DATE_MODIFIED）而非 min 三时刻：DATE_TAKEN
                        // 还停在原始截图时刻，慢速裁剪（截图后 >1 分钟才保存）
                        // 按 min 判窗会被当旧图丢掉，而「刚编辑保存」和「刚截
                        // 的」对自动插入窗口是同等的「用户刚弄完这张」信号。
                        val editedOverwrite = id == lastCopiedShotId
                        // 真实截图时刻 = 三时刻取最小（DATE_TAKEN ms、
                        // DATE_MODIFIED 秒、DATE_ADDED 秒；0 = 该列未知不参与）
                        // ⚠️ 单位先归一（2026-11-08 collector_826bdc1c「刚截的
                        // 图点开 fab 不自动粘」）：MediaStore 契约是 DATE_ADDED/
                        // DATE_MODIFIED 秒、DATE_TAKEN 毫秒，但部分 ROM 把
                        // DATE_TAKEN 写成秒（Samsung 系常见）——直接当毫秒取
                        // min 会得到 1970 年，新截图恒判超窗、连闪都不闪（静默
                        // 丢弃）。按量级归一：≥1e12 视为毫秒、≥1e9 视为秒，
                        // 其余（0/负/异常小）丢弃。
                        var shotAtMs = normMs(dateAddedSec)
                        val takenMs = normMs(dateTakenMs)
                        if (takenMs > 0) shotAtMs = minOf(shotAtMs, takenMs)
                        if (!editedOverwrite && modifiedMs > 0) shotAtMs = minOf(shotAtMs, modifiedMs)
                        // 编辑覆盖：窗口锚点 = 编辑时刻（见上方 editedOverwrite 注释）
                        if (editedOverwrite) shotAtMs = modifiedMs
                        // 三列全不可解析（异常 ROM）：按「刚入库」放行——查询
                        // 本身已限定 DATE_ADDED/DATE_MODIFIED 至少一项在 15s
                        // 内，宁可让前端闪一下，也不静默丢刚截的图
                        if (shotAtMs <= 0L) shotAtMs = nowMs
                        // 真实时刻超窗 = 重进媒体库的旧图，不是刚截的——不落槽，
                        // 继续看下一行（DESC 序里可能还混着真正的新截图）
                        if (shotAtMs < nowMs - 60_000L) continue
                        val uri = ContentUris.withAppendedId(
                            MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id
                        )
                        val dir = IpcFlags.rustDir(this)
                        val png = File(dir, IpcFlags.PENDING_SCREENSHOT)
                        val tmp = File(dir, IpcFlags.PENDING_SCREENSHOT + ".tmp")
                        // 先写临时文件再原子 rename：读侧（浮层 2s 常驻轮询）永不
                        // 读到半张图。读不到字节（openInputStream 返回 null / IO
                        // 异常）= 这次拿不到整张图 → 整个跳过：既不覆盖旧 png，
                        // 也不写新的时刻/id（那会把槽里很久以前截的旧图配上新时刻
                        // 冒充「刚截的」自动插入——2026-11-11 collector_e1128a52
                        // 实锤形态），也不记 lastCopiedShotId（ROM 重通知时可再试）。
                        val copied = try {
                            contentResolver.openInputStream(uri)?.use { input ->
                                tmp.outputStream().use { input.copyTo(it) }
                                true
                            } ?: false
                        } catch (_: Exception) {
                            false
                        }
                        if (!copied) {
                            tmp.delete()
                            continue
                        }
                        if (!tmp.renameTo(png)) {
                            tmp.delete()
                            continue
                        }
                        android.util.Log.i("ShotDetect", "captured id=$id shotAt=$shotAtMs size=${png.length()}")
                        // sidecar 必须写在 png 落地之后：读侧先读 sidecar 再读字节
                        //（floating-ball.readPendingScreenshot 的读序契约）——
                        // 「时刻/id 新 + 字节旧」因此不可能出现，反序只会让刚截的
                        // 图偏保守跳过，不会把旧图当新图。
                        File(dir, IpcFlags.PENDING_SCREENSHOT_AT).writeText(shotAtMs.toString())
                        File(dir, IpcFlags.PENDING_SCREENSHOT_ID).writeText(id.toString())
                        lastCopiedShotId = id
                        lastCopiedShotModifiedMs = modifiedMs
                        // 落槽完成即广播事件（collector_0c5835c2）：前端 2s 常驻轮询
                        // 的替代——文件槽本无通知通道，前端只能定时拉（用户点名
                        // 「为什么还有轮询」）。事件发在 sidecar 全部落盘之后，前端
                        // 监听即读零轮询且比轮询拍更快；WebView detached（面板关着）
                        // 时 evaluateJavascript 照跑，前端按面板会话状态自行取舍。
                        quickPanel?.notifyShotReady()
                        break
                    }
                }
            }
        } catch (_: SecurityException) {
            // 部分照片授权：Screenshots 多半不在已选列——功能降级为不闪，不崩
            android.util.Log.w("ShotDetect", "SecurityException")
        } catch (_: Exception) {
            // 其它读取失败同静默
            android.util.Log.w("ShotDetect", "exception")
        } finally {
            // 0 行阶梯重查（collector_60d64548「当即截图当即开浮层不插入」）：
            // 实测 ColorOS 的 onChange 在截图后 ~100ms 就触发，MediaStore 行却
            // 要 2.3~6.3s（ROM 波动）才可查——旧「一次性 1.5s 重查 + 等 ROM 重
            // 通知」在行晚到时全靠运气（重通知不可依赖），行可见后可能拖很久
            // 才落槽。「截图→1~2s 后开浮层」撞空槽，直推兜底又常在用户保存关
            // 闭之后才到——正是用户报的「不自动插入」。File API 直扫绕行已被
            // 部分照片授权封死（READ_MEDIA_VISUAL_USER_SELECTED 下 FUSE 对未
            // 选中文件 stat 伪造 length=0），只能贴着行可见时刻加密重查：阶梯
            // 6 拍（累计 ~13.6s 覆盖实测最慢 6.3s + 余量），行一可见下一拍即
            // 落槽（间隙 ≤1.5s）。有界不是轮询——正常路径（行在通知前就位）
            // 第一轮命中零额外开销；6 拍耗尽即放弃（同旧语义）。
            if (!sawRow && !retryScheduled) {
                retryScheduled = true
                val steps = longArrayOf(500, 1_000, 1_500, 2_500, 4_000, 6_000)
                var step = 0
                val stepRetry = object : Runnable {
                    override fun run() {
                        if (sawAnyRowSinceRetry) { retryScheduled = false; return }
                        captureRecentScreenshot()
                        step++
                        if (sawAnyRowSinceRetry || step >= steps.size) retryScheduled = false
                        else handler.postDelayed(this, steps[step])
                    }
                }
                sawAnyRowSinceRetry = false
                handler.postDelayed(stepRetry, steps[step])
            }
        }
    }

    /** 阶梯重查活跃标记：重查轮一旦见到行（无论落槽与否——超窗 continue 也算
     *  行已到），后续拍不再排（媒体库已稳定，继续排纯属空转）。 */
    private var sawAnyRowSinceRetry = false

    /** 兜底重查防重入标记（同上 finally 注释）。 */
    private var retryScheduled = false
}
