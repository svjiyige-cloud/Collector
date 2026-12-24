package pro.instantdb.collector

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsAnimationCompat

class MainActivity : TauriActivity() {

  /** 浮层选图无照片权限时经 QuickPanel 桥跳来（extra reqImgPerm）——
   *  Service 不能弹 requestPermissions，由本 Activity 代发；onResume 消费。 */
  private var pendingImgPerm = false

  /** 系统通知（notice 条目到达提醒）点击直达目标（2026-10-31
   *  collector_a52230c1「点通知进应用后并没有打开系统通知弹窗」）：
   *  NoticeWatchService 后台通知与 notice-notify.flag 前台通知的 extra
   *  （focusNotice）——条目 id（单条直达弹窗）或 "center"（通知中心），
   *  就绪后派 collector-notice-focus 事件（mainReady 门 + pending 入列兜底）。
   *  2026-11-08 collector_a5b2002c 起单条场景随行内容快照（title/body/at）：
   *  点通知常是冷启动/回前台——新条目不在本地快照里、live query init 又
   *  要几秒，只带 id 前端只能干等池（用户实锤「跳到首页啥也没有，姗姗
   *  姗来迟」）；快照让前端零等待直弹。 */
  private data class NoticeFocus(
    val id: String,
    val title: String? = null,
    val body: String? = null,
    val at: Long = 0L
  )

  private var pendingFocusNotice: NoticeFocus? = null

  /** 从通知点击 Intent 读直达目标（冷启动 onCreate / 热路径 onNewIntent 共用）：
   *  focusNotice 必有；focusTitle/focusBody/focusAt 是单条场景的内容快照
   *  （NoticeWatchService 后台与 postNoticeNotify 前台同协议）。 */
  private fun readFocusNotice(intent: Intent): NoticeFocus? =
    intent.getStringExtra("focusNotice")?.let { id ->
      NoticeFocus(
        id,
        intent.getStringExtra("focusTitle"),
        intent.getStringExtra("focusBody"),
        intent.getLongExtra("focusAt", 0L)
      )
    }

  /** 「发给我的」收件通知点击直达目标（2026-11-02 collector_d01f6aef
   *  「收到发我的消息通知，点击却不会自动跳转定位到对应的条目」）：
   *  shared-notify.flag 前台通知的 extra（focusShared）——收件条目 id，
   *  就绪后派 collector-shared-focus 事件（前端切「发给我的」视图 + 开
   *  只读预览），链路同 pendingFocusNotice。 */
  private var pendingFocusShared: String? = null

  /** 到期提醒通知点击直达目标（2026-11-05 collector_238ef806 锁屏通知
   *  扩面）：NoticeWatchService 的 due 通知 extra（focusRemind）——到期
   *  条目 id，就绪后派 collector:remind-focus 事件（前端 remind-banner
   *  闪环提示，事件名与 web 通道 notify.ts 的字面一致），链路同
   *  pendingFocusNotice/pendingFocusShared。 */
  private var pendingFocusRemind: String? = null

  /** 状态栏图标外观（2026-10-12 修「暗色模式下状态栏文本被覆盖成暗色」）：
   *  translucent 主题在部分 ROM 上 DayNight 夜模式资格判定失效，主题声明
   *  之外运行时再显式设一遍。前端主题可手动切换（会话级，默认跟系统）——
   *  __collectorTheme 桥把 html.dark 传过来压过系统判定（null = 回系统）。 */
  private var themeDark: Boolean? = null

  /** 系统深浅缓存（2026-11-12 collector_e26f198f「系统是暗色模式，Collector
   *  还是浅色」）：WebView 的 prefers-color-scheme 冻结在 WebView 创建时刻，
   *  主窗 Activity 把 uiMode 声明进 configChanges（不重建）、WebView 又跨
   *  前后台常驻——系统深浅切过后页面一直停在旧主题，进程重启重建 WebView
   *  才恢复。浮层同款病已由 QuickPanel.syncTheme 原生推 dark class 根治
   *  （2026-11-04 collector_94974325），主窗此前没补这条链。
   *  这里以原生 resources.configuration.uiMode 为权威：JS 桥
   *  __collectorSystemTheme.isDark() 给页面启动读初值，config 广播/回前台
   *  派 collector-system-theme 事件推变更；页面「跟随系统」时以它为准
   *  （见 index.html 的 sysDark）。@Volatile：JS 桥线程读、主线程写。 */
  @Volatile private var systemDark = false

  private fun readSystemDark(): Boolean =
    (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
      Configuration.UI_MODE_NIGHT_YES

  /** 系统深浅推给页面（见 systemDark 注释）。WebView 未建/未加载时静默——
   *  页面启动会经 JS 桥读到初值，不漏。 */
  private fun pushSystemTheme(dark: Boolean = readSystemDark()) {
    systemDark = dark
    mainWebView?.evaluateJavascript(
      "window.dispatchEvent(new CustomEvent('collector-system-theme',{detail:{dark:$dark}}))",
      null
    )
  }

  /** config 变化广播：Activity.onConfigurationChanged 在个别 ROM 不可靠
   *  （configuration 通知只发给与 display 关联的组件，:ball 同款实锤见
   *  FloatingBallService.displayListener 注释），系统广播是确定事件源。 */
  private val systemThemeReceiver = object : BroadcastReceiver() {
    override fun onReceive(c: Context?, i: Intent?) {
      if (i?.action == Intent.ACTION_CONFIGURATION_CHANGED) pushSystemTheme()
    }
  }

  /** 截图落槽转发（collector_0c5835c2）：:ball 的 QuickPanel.notifyShotReady
   *  广播到这里 → 主窗 WebView 派 collector-shot-ready——app 内 FAB sheet
   *  开着时截图「当场插入」的通知链（前端 use-pending-shot 监听，轮询已退役）。 */
  private val shotReadyReceiver = object : BroadcastReceiver() {
    override fun onReceive(c: Context?, i: Intent?) {
      if (i?.action != "pro.instantdb.collector.SHOT_READY") return
      mainWebView?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('collector-shot-ready'));", null
      )
    }
  }

  private fun applyStatusBarAppearance() {
    val dark = themeDark ?: ((resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK)
      == Configuration.UI_MODE_NIGHT_YES)
    WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightStatusBars = !dark
  }

  companion object {
    /** IME padding 调试通道（logcat -s ImePad）：键盘弹收的 apply/start/end
     *  三类事件各一行，低频常留——2026-11-22 collector_5cdb9be2 排查时原生
     *  侧零日志，只能为取证专门出包；真机键盘问题先抓它。 */
    private const val TAG = "ImePad"

    /** 跨窗保存移交已改为纯文件通道（2026-10-29 耗电第二刀 collector_e1d65773
     *  ——FloatingBallService/QuickPanel 拆到 :ball 独立进程后，本类的进程内
     *  静态实例在那边恒 null，pushCrossSave 与 hasMainTarget 双双失效，已删）：
     *  浮层 saveItem → IpcFlags.stashCrossSave + CROSS_SAVE_NOW 信号 → 本进程
     *  ipcPoll 读删信号并派 `collector-cross-save` 事件 → 前端 drain。 */
  }

  /** 主窗 WebView 引用（onWebViewCreate 捕获——跨窗广播的 evaluateJavascript 目标）。 */
  private var mainWebView: WebView? = null

  /** 窗口焦点态（FG_HEARTBEAT 的语义源，2026-10-29 耗电整改复盘发现）：
   *  AppForeground.now 是 resumed∪focus 的混合语义——锁屏后 resumed 但从未
   *  拿到焦点的窗口会让它保持 true（悬浮球 FGS 保主进程不冻结、ipcPoll 持续
   *  在写），:notice 服务据此永远误判「前台」让位不发通知。心跳必须表达
   *  「用户真的看得见 app」＝窗口持有焦点；onWindowFocusChanged 双向维护。 */
  private var windowFocused = false

  /** IME 弹/收动画进行中（WindowInsetsAnimation onStart~onEnd）：期间 content
   *  根的 imeBottom padding 冻结不应用，终态在动画第一帧一次到位（见 onCreate）。 */
  private var imeAnimating = false

  /** 本进程最近一次真实 IME 高度：动画 bounds 尚未带高度时的兜底预测值
   *  （键盘高度对同设备/输入法基本恒定，进程内变量就够）。 */
  private var lastImeBottom = 0

  /** content 根 IME padding 的目标高度（单点）。方向以**终态意图** isVisible
   *  为准，绝不能用「自己已经打上的 padding / insets 值」反推方向。
   *
   *  2026-11-22 collector_5cdb9be2 真机原生日志实锤（待阅/暂停弹窗点输入框
   *  「整个弹窗都在抖」）：Android 16 上系统是「先派发带终态的
   *  onApplyWindowInsets，1ms 后才回调动画 onStart」。旧 onStart 用
   *  paddingBottom>0 判「收起」——此刻 padding 已被那次 apply 打成升起终态，
   *  于是升起被判成收起清零，onEnd 再打回；收起方向对称误判。键盘每次弹/收
   *  padding 都翻转一次（WebView 视口 479→787→479），居中弹窗「骤缩→回弹→
   *  被视觉视口顶出屏顶→落回」。isVisible 两个方向、两个回调时刻都与终态
   *  一致，不受自己打没打 padding 影响。 */
  private fun imePadTarget(imeBottom: Int, imeVisible: Boolean): Int = when {
    !imeVisible -> 0 // 意图隐藏：终态为 0（insets 数值可能还没跟上）
    imeBottom > 0 -> imeBottom // insets 已带真实高度
    else -> lastImeBottom // 意图显示但数值未到：用记忆高度预测
  }

  /** :notice 兜底拉起的崩溃风暴闸（语义与阈值见 RestartGate 类注释）。
   *  lazy：字段初始化早于 attachBaseContext，构造期取 packageName 会炸。 */
  private val noticeRestartGate by lazy {
    val name = "${packageName}:notice"
    RestartGate(
      name,
      alive = {
        // 查询异常按「活着」处理：闸只认确证的死亡，宁可多拉一次也不误伤常驻服务
        try {
          (getSystemService(ACTIVITY_SERVICE) as android.app.ActivityManager)
            .runningAppProcesses?.any { it.processName == name } == true
        } catch (_: Exception) {
          true
        }
      },
    )
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    applyStatusBarAppearance() // 暗色模式亮图标（themes.xml 之外的运行时显式设置）
    // 系统深浅广播（见 systemThemeReceiver 注释）：动态注册、NOT_EXPORTED
    // 语义（API 33+ 必须带 flag；系统广播不受 EXPORTED 拦截影响）
    val cfgFilter = IntentFilter(Intent.ACTION_CONFIGURATION_CHANGED)
    if (Build.VERSION.SDK_INT >= 33) {
      registerReceiver(systemThemeReceiver, cfgFilter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      @Suppress("UnspecifiedRegisterReceiverFlag")
      registerReceiver(systemThemeReceiver, cfgFilter)
    }
    // 截图落槽转发（collector_0c5835c2 轮询根治）：:ball 进程的 QuickPanel
    // notifyShotReady 发跨进程广播——app 内 FAB sheet 在主窗 WebView，截图
    // 「当场插入」的通知链靠这里转发同款 collector-shot-ready 事件（浮层
    // WebView 由 :ball 自己直推）。setPackage 限定同 app，NOT_EXPORTED 同上。
    val shotFilter = IntentFilter("pro.instantdb.collector.SHOT_READY")
    if (Build.VERSION.SDK_INT >= 33) {
      registerReceiver(shotReadyReceiver, shotFilter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      @Suppress("UnspecifiedRegisterReceiverFlag")
      registerReceiver(shotReadyReceiver, shotFilter)
    }
    // 常驻通知监听（2026-10-29 锁屏收不到根治）：Kotlin 原生轮询，WebView
    // 冻结不影响；凭据文件由前端 notice-watch 写入（external cacheDir）。
    // 资格门在服务侧（首循环读 creds，未登录/关通知 45s 内自灭——耗电整改
    // collector_79b5369b）：这里不预判资格——冷启动时凭据可能是旧格式（无
    // enabled 键），预判 false 会让服务错过启动窗（前端几秒后才补写新凭据，
    // 而 ipcPoll 兜底有前台守卫，锁屏冷启动场景永远拉不起来）。登录/开回
    // 通知后 ipcPoll 的 10s 兜底 tick 复活，无需重启 App
    NoticeWatchService.start(this)
    // edge-to-edge（API 35+ 强制）下 windowSoftInputMode=adjustResize 失效，
    // 软键盘直接盖住窗口——真机反馈「FAB 弹出 sheet 后键盘盖住输入框」。
    // 手动把 IME 高度 pad 到内容根（等效旧 adjustResize）：WebView 整体上移，
    // 贴底的 BottomSheet（quick 快录）连着输入框一起被顶到键盘上方。
    // translucent 主题窗口同样不被 adjustResize 缩放，这条路正是其标准解。
    ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content)) { v, insets ->
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      // 键盘动画进行中冻结（见下方 WindowInsetsAnimation 注释）：动画期的
      // insets 不应用，终态已在 onStart 一次到位
      if (!imeAnimating) {
        if (ime.bottom > 0) lastImeBottom = ime.bottom
        // API 30+ 走意图判定（见 imePadTarget）；更老系统无动画回调、compat
        // 对 IME 可见性只是启发式推断，沿用「insets 是多少 pad 多少」
        val target =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            imePadTarget(ime.bottom, insets.isVisible(WindowInsetsCompat.Type.ime()))
          } else {
            ime.bottom
          }
        if (v.paddingBottom != target) {
          Log.i(TAG, "ime apply pad=${v.paddingBottom}->$target")
          v.setPadding(0, 0, 0, target)
        }
      }
      insets
    }

    // IME resize 的帧策略（沿革）——Android 12+ 键盘弹收是 WindowInsetsAnimation：
    // · 逐帧跟随（原始）：每动画帧 setPadding → WebView resize → 前端整树
    //   reflow。ColorOS WebView 呈现层对逐帧布局必碎（黑块/撕裂，截图通道拍
    //   不出），键盘收起的 ~300ms 里每帧全量重排也吃满主线程（2026-11-19
    //   collector_40be2cbe「软键盘下去能看到黑块，感觉卡卡的」）。
    // · 全程冻结（nbSkS9u3）：动画期 padding 不动，onEnd 一次到位——撕裂治
    //   好，但收起时键盘下滑露出的 padding 区是 content 根底色（白块），升起
    //   时 sheet 等动画结束才跳上来。
    // · 两端都跳终态（2026-11-19 collector_145f7e84 白块 + 2026-11-20
    //   collector_c230b7a9「键盘都弹出来了 sheet 才姗姗来迟」）：动画第一帧
    //   padding 直接到终态——升起到键盘高度（sheet 与键盘同步上移，键盘升上
    //   来落在它下方），收起到 0（回弹发生在键盘下滑前，新增区域在键盘后面
    //   绘制完，键盘下滑像揭幕）。布局变化始终是一次，不触发撕裂。
    // · 方向判据纠正（2026-11-22 collector_5cdb9be2）：此前 onStart 用
    //   「paddingBottom>0 = 收起」判方向，但系统先派发终态 apply 再回调
    //   onStart（见 imePadTarget 注释），方向必判反、每次弹收都翻转一次。
    //   现以终态意图 isVisible 定方向、动画 bounds 的上界当真实键盘高度
    //   （换输入法/键盘变高也对），onEnd 的 requestApplyInsets 兜底校正。
    // DISPATCH_MODE_STOP 让动画帧不再向子层分发，与 imeAnimating 跳过应用
    // 互为双保险。Compat 层在无 insets 动画的老系统上不回调，无需 SDK guard。
    val contentView = findViewById<android.view.View>(android.R.id.content)
    ViewCompat.setWindowInsetsAnimationCallback(
      contentView,
      object : WindowInsetsAnimationCompat.Callback(
        WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_STOP
      ) {
        // ⚠️ androidx compat 层的嵌套类/方法名与平台版不同：Bounds 叫
        // BoundsCompat、结束回调叫 onEnd（不是平台的 onEnded）——写混即编译
        // 不过（Unresolved reference: Bounds / 'onEnded' overrides nothing）
        override fun onStart(
          animation: WindowInsetsAnimationCompat,
          bounds: WindowInsetsAnimationCompat.BoundsCompat
        ): WindowInsetsAnimationCompat.BoundsCompat {
          if (animation.typeMask and WindowInsetsCompat.Type.ime() != 0) {
            imeAnimating = true
            // 方向 = 终态意图（root insets 的 isVisible 在动画开始时已是终态：
            // 升起 true / 收起 false）。⚠️ 不能用 contentView.paddingBottom 判
            // 方向——它刚被先行的终态 apply 打过（见 imePadTarget 注释）。
            val visible = ViewCompat.getRootWindowInsets(contentView)
              ?.isVisible(WindowInsetsCompat.Type.ime())
            val target = when (visible) {
              false -> 0 // 收起：跳终态，键盘下滑即揭幕
              true ->
                // 升起：动画上界就是真实键盘高度；拿不到再用记忆高度预测
                bounds.upperBound.bottom.takeIf { it > 0 } ?: lastImeBottom
              // 拿不到可见性（异常路径）：保持 apply 已打的值不动
              else -> contentView.paddingBottom
            }
            Log.i(TAG, "ime start vis=$visible upper=${bounds.upperBound.bottom} pad=${contentView.paddingBottom}->$target")
            contentView.setPadding(0, 0, 0, target)
          }
          return bounds
        }

        override fun onProgress(
          insets: WindowInsetsCompat,
          runningAnimations: List<WindowInsetsAnimationCompat>
        ): WindowInsetsCompat = insets.also {
          // IME 动画逐帧进度（verbose 追踪通道，logcat -s ImePad:v）：前端底栏
          // 跟随键盘的过渡曲线靠它对齐真实键盘动画（时长 + 进度曲线）。
          // 只在键盘动画的那 ~300ms 里每帧一行，平时零输出。
          for (a in runningAnimations) {
            if (a.typeMask and WindowInsetsCompat.Type.ime() != 0) {
              Log.v(
                TAG,
                "ime progress up=${SystemClock.uptimeMillis()} frac=${a.interpolatedFraction} raw=${a.fraction} ime=${insets.getInsets(WindowInsetsCompat.Type.ime()).bottom}"
              )
            }
          }
        }

        override fun onEnd(animation: WindowInsetsAnimationCompat) {
          if (animation.typeMask and WindowInsetsCompat.Type.ime() != 0) {
            Log.i(TAG, "ime end pad=${contentView.paddingBottom}")
            imeAnimating = false
            // 动画尾帧的 apply 被 STOP + 冻结拦下，终态重派一次到位
            contentView.requestApplyInsets()
          }
        }
      }
    )

    // 文件 IPC 轮询（1s 拉模型，读写收口在 IpcFlags——路径错位/inotify 陷阱见其注释）：
    // - ball.flag：设置开关变化 → 权限引导/启停悬浮球 Service
    // - 前台心跳：窗口焦点期间每秒刷新（:ball / :notice 两个独立进程据此判
    //   前台——AppForeground 内存标志跨进程读不到）
    // - cross-save-now.flag：浮层保存的即时收养信号（:ball 写，见 ipcPoll）
    //（快捷浮层收起已走 QuickPanel 原生桥，close-quick.flag 链路退役）
    handler.post(ipcPoll)
    pendingImgPerm = intent?.getBooleanExtra("reqImgPerm", false) == true
    // 系统通知点击的冷启动路径（同上，2026-10-31 collector_a52230c1）
    intent?.let { pendingFocusNotice = readFocusNotice(it) ?: pendingFocusNotice }
    // 收件通知点击的冷启动路径（同上，2026-11-02 collector_d01f6aef）
    intent?.getStringExtra("focusShared")?.let { pendingFocusShared = it }
    // 到期提醒通知点击的冷启动路径（同上，2026-11-05 collector_238ef806）
    intent?.getStringExtra("focusRemind")?.let { pendingFocusRemind = it }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    // singleTask 复用实例：浮层发起的权限申请标记也走这里
    pendingImgPerm = pendingImgPerm || intent.getBooleanExtra("reqImgPerm", false)
    // 系统通知点击（后台 :notice 服务通知 / 前台 notice-notify.flag 通知，
    // 2026-10-31 collector_a52230c1）：直达目标入列，就绪即派
    readFocusNotice(intent)?.let {
      pendingFocusNotice = it
      tryDispatchFocusNotice()
    }
    // 收件通知点击（前台 shared-notify.flag 通知，2026-11-02
    // collector_d01f6aef）：直达目标入列，就绪即派
    intent.getStringExtra("focusShared")?.let {
      pendingFocusShared = it
      tryDispatchFocusShared()
    }
    // 到期提醒通知点击（后台 :notice 服务的 due 通知，2026-11-05
    // collector_238ef806）：直达目标入列，就绪即派
    intent.getStringExtra("focusRemind")?.let {
      pendingFocusRemind = it
      tryDispatchFocusRemind()
    }
    // 「分享/打开方式」主窗链路（ShareRelayActivity → target=main 唤起本窗，
    // 2026-10-27 collector_626b6070）：广播给前端立即检查 pending-share
    // （开快录 sheet）；前端没 ready（密码门/加载中）时事件丢失由 Main 挂载
    // /visibilitychange 检查兜底
    if (IpcFlags.read(this, IpcFlags.PENDING_SHARE) != null) {
      mainWebView?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('collector-shared-file'));", null
      )
    }
  }

  override fun onResume() {
    super.onResume()
    AppForeground.now = true // 本进程前台守卫（startForegroundService 门）
    IpcFlags.writeForeground(this, true) // 跨进程心跳（:ball/:notice 的唯一权威）
    applyStatusBarAppearance() // 系统深浅切换回来时重判（themeDark 未定时跟系统）
    applyWebBackground() // WebView 底色同判（系统深浅切换回来时跟随）
    // IME 动画冻结位的兜底复位：回前台时键盘动画必然早已结束——若 onEnd
    // 因进程/窗口时序被吞掉（异常路径），冻结位会永久卡住、padding 停在旧值
    // = 键盘盖住输入框。这里清位并重派一次 insets（一次幂等布局）
    imeAnimating = false
    findViewById<android.view.View>(android.R.id.content)?.requestApplyInsets()
    // 回前台补推系统深浅（见 systemDark 注释）：后台被冻结期间系统切过
    // 深浅的话，广播可能没送达渲染进程，这一拍是确定的纠偏点
    pushSystemTheme()
    // 贴底最小化小条彻底隐藏（2026-10-24 collector_31e82cee「切回 Collector
    // 应用就要彻底隐藏」）已移交 :ball 进程自己做（前台态提交时，见
    // FloatingBallService.scheduleForegroundCommit）——跨进程直调恒失效。
    if (pendingImgPerm) {
      pendingImgPerm = false
      val perm = if (Build.VERSION.SDK_INT >= 33)
        Manifest.permission.READ_MEDIA_IMAGES
      else
        @Suppress("DEPRECATION")
        Manifest.permission.READ_EXTERNAL_STORAGE
      if (checkSelfPermission(perm) != android.content.pm.PackageManager.PERMISSION_GRANTED)
        ActivityCompat.requestPermissions(this, arrayOf(perm), 1002)
    }
    // 兜底：用户从 overlay 授权页/权限弹窗返回、或进程重启后 —— flag=on 且
    // 授权齐 → 确保悬浮球 Service 在跑（不弹任何引导）
    ensureBallSetup(fromFlagChange = false)
    // 权限下行即时补查（2026-10-31 耗电第三刀：canDrawOverlays 降频 10s 后，
    // 从授权页返回要尽快反馈）——ipcPoll 下一拍消费
    permCheckPending = true
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    // 窗口焦点 = 离开/回场的最快信号（手势导航下先于 onPause 数百 ms；
    // translucent 主窗的 onUserLeaveHint/onPause 在 ColorOS 上时序不稳——
    // 真机切出后球出现仍 ~1s，2026-09-27 第三轮提速改用此信号）。浮层/权限
    // 对话框抢焦点时主窗同样失焦——:ball 侧 evalBall 的 isShowing 门槛天然正确。
    // 2026-10-29 起前台态**必须显式写心跳**（写 0 = 明确后台，不是停写等 8s
    // 过期——那样切出 app 球要等 8 秒才现身）；:ball 侧 100ms 轮询拍即见。
    if (hasFocus) AppForeground.now = true else AppForeground.now = false
    windowFocused = hasFocus
    IpcFlags.writeForeground(this, hasFocus)
  }

  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    // 用户主动离开（home/切应用）的最早信号——手势导航下先于 onPause 数百
    // ms（onPause 要等切换动画提交；真机切出后球出现延迟 1-2s 的主组成）。
    // onUserLeaveHint 不覆盖系统发起的离开（来电等），onPause 侧写心跳保留。
    // windowFocused 一并清掉：否则 ipcPoll 的下一个 1s 拍会把心跳写回时刻，
    // :ball 又判回前台（部分 ROM 的 onWindowFocusChanged(false) 会晚到/不来）
    AppForeground.now = false
    windowFocused = false
    IpcFlags.writeForeground(this, false)
  }

  override fun onPause() {
    super.onPause()
    // 球恢复的主信号点（2026-09-27 真机「切出应用球恢复慢」）：onStop 在
    // 切换动画完成后才调（translucent 主窗更晚，数百 ms）；onPause 是离开
    // 前台的第一信号，这里写心跳 0 让 :ball 下一拍（100ms）就看到后台。
    // 瞬态抖动（translucent 被重 IO 覆盖的 onPause/onResume 快速对）由
    // :ball 的 120ms 确认窗兜（FloatingBallService.FG_CONFIRM_MS）。
    // windowFocused 同清（理由见 onUserLeaveHint）
    AppForeground.now = false
    windowFocused = false
    IpcFlags.writeForeground(this, false)
  }

  override fun onStop() {
    super.onStop()
    AppForeground.now = false
    windowFocused = false
    IpcFlags.writeForeground(this, false) // 兜底（onPause 已写，幂等）
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    // 系统深浅切换（uiMode 在 configChanges 里 → Activity 不重建）：Activity
    // 回调与系统广播双源（后者见 systemThemeReceiver），幂等
    pushSystemTheme((newConfig.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
      Configuration.UI_MODE_NIGHT_YES)
    applyStatusBarAppearance() // 页面还没挂钩时（themeDark 未定）状态栏跟系统
    applyWebBackground()
  }

  override fun onDestroy() {
    runCatching { unregisterReceiver(systemThemeReceiver) }
    runCatching { unregisterReceiver(shotReadyReceiver) }
    // 进程销毁也要明确转后台：否则 :ball/:notice 得等心跳 8s 过期才改判
    IpcFlags.writeForeground(this, false)
    mainWebView = null
    handler.removeCallbacks(ipcPoll)
    super.onDestroy()
  }

  // ── 快捷悬浮球：权限链 ──────────────────────────────────────────────────

  /**
   * WebView 不透明底色（2026-11-05 collector_bd1aa1ce「保存的时候感觉卡死了，
   * 有那种黑块」）：旧组合 = 窗口 translucent（主题硬需求）+ WebView 置透明
   * （消默认白底）——键盘收起 resize / 主线程长任务的掉帧窗里，WebView 来不
   * 及绘制的区域是透明的，直接露出透明窗之下的黑（用户猜「软件盘的背景」正
   * 是键盘退去露出的那块）。改为不透明底色兜住未绘制区域：跟主题深浅（与
   * 前端 html 背景/boot 兜底同色，浅 #ffffff / 深 #0a0a0a），主题切换随
   * ThemeBridge 重设；冷启动从「透出桌面一瞬」变为「主题底色一瞬」——
   * QuickAlias 透明入口已退役（浮层走 :ball 进程系统浮层窗，QuickPanel 自
   * 己置透明不受影响），主窗不再有透出诉求。（不动 tauri.conf.json 的
   * transparent，以免殃及桌面端窗口行为。）
   *
   * 2026-11-05 collector_56fc2524「fab 唤软键盘出现黑色背景」（同根因另一半）：
   * 键盘**弹出**走 onCreate 的 insets listener——给 content view（android.
   * R.id.content）打 imeBottom padding 顶 WebView（等效旧 adjustResize）。
   * 弹出动画帧里 WebView 已随 insets 上移、键盘未升到位，中间露出的
   * padding 带无任何 view 覆盖，而 content 无背景（继承窗口 transparent）
   * → 同样透出透明窗之下的黑（0.29.10-beta.3 真机实锤）。content 根与
   * WebView 同设底色：错位帧/掉帧窗露的都是主题底色。
   */
  private fun applyWebBackground() {
    val dark = themeDark ?: ((resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK)
      == Configuration.UI_MODE_NIGHT_YES)
    val color = if (dark) 0xFF0A0A0A.toInt() else 0xFFFFFFFF.toInt()
    mainWebView?.setBackgroundColor(color)
    // 冷启动极早期（super.onCreate 内 onWebViewCreate 触发时）contentView
    // 可能尚未挂载——null 安全跳过，onResume 的下一拍补设（幂等）
    runCatching {
      findViewById<android.view.View>(android.R.id.content)?.setBackgroundColor(color)
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    mainWebView = webView
    // WebView 远程调试（Chrome CDP，adb-mcp webview 工具的通道）：WebView 层
    // 独立开关（全局静态，进程内所有 WebView——含浮层——都生效），不动 app
    // 的 debuggable 安全姿态。个人 app，WebView 可 inspect 的暴露面可接受
    WebView.setWebContentsDebuggingEnabled(true)
    // 启动视口跳变（2026-10-25 全案回滚，用户定「溢出就溢出」）：ColorOS 显示
    // 大小改过（Override density）时 WebView 冷启动 layout 用 ~809px 中间态
    // 2.5-4s 才收敛 360——HTML 钳制/meta 写死/JS 重排刺激/reload/
    // setInitialScale/native splash 方案全部实测无效或引入更差的新观感
    //（splash 迟摘、zoom 放大态），全部撤除回到原状（溢出期间照旧，收敛后
    // 自然恢复）。失败全档案见 memory coloros-webview-coldstart-viewport。
    applyWebBackground()
    // 禁双指缩放（2026-10-29 collector_4ee4335c「移动端禁用双指缩放」）：app
    // 形态不做页面缩放。viewport meta 的 user-scalable=no 是第一道闸，但系统
    // 无障碍「强制启用缩放」会无视 meta——builtInZoomControls=false 是原生硬
    // 闸，pinch 手势整链关掉（displayZoomControls 顺带显式关，防 ROM 画 +/- 按钮）。
    // 前端无自实现双指手势组件（图片查看是点击放大），无误伤。
    webView.settings.builtInZoomControls = false
    webView.settings.displayZoomControls = false
    // 根滚动条关闭（2026-10-07 用户定调「移动端任何时候不出现全屏滚动条」）：
    // html/body 的页面级滚动在 Android WebView 由 **View 层**画滚动条——CSS
    // 的 scrollbar-width/::-webkit-scrollbar 只管元素内 overflow，管不到根
    // 滚动条（分类页实锤仍显示）。横竖都关。
    webView.isVerticalScrollBarEnabled = false
    webView.isHorizontalScrollBarEnabled = false
    // 长震衰减桥（2026-10-08 用户需求「长震要有逐渐衰减的效果」）：WebView
    // 的 navigator.vibrate 无振幅 API（分段 pattern 在体感上是「点、点、点」，
    // 已被用户否决），真渐变只有原生 VibrationEffect.createWaveform 的振幅
    // 数组能做。addJavascriptInterface 直调零延迟（同浮层 CollectorBridge
    // 模式；个人 app 自己的页面，JS 桥暴露面可接受）
    webView.addJavascriptInterface(VibBridge(), "__collectorVib")
    // 前端主题桥（2026-10-12 状态栏适配的另一半）：app 内主题可手动切换
    //（会话级，默认跟系统），html.dark 才是真值——主题变化时前端调
    // __collectorTheme.setDark(b) 压过系统判定（JS 桥线程 → 主线程应用）
    webView.addJavascriptInterface(ThemeBridge(), "__collectorTheme")
    // 系统深浅桥（2026-11-12 collector_e26f198f，见 systemDark 注释）：页面
    // 「跟随系统」时的权威初值——WebView 的 prefers-color-scheme 停在创建
    // 时刻，原生 uiMode 才是真值
    systemDark = readSystemDark()
    webView.addJavascriptInterface(SystemThemeBridge(), "__collectorSystemTheme")
    // 剪贴板落地时间（自动粘贴时间窗用，见 ClipBridge 注释）
    webView.addJavascriptInterface(ClipBridge(), "__collectorClip")
    // 图片保存相册桥（2026-11-07 collector_2248b651「条目中的图片要支持保存到
    // 本地」）：前端右键/长按图片菜单「保存到本地」在 Android 的落盘通道——
    // WebView JS 写不了 MediaStore，经桥传 base64 由 Kotlin 插相册
    webView.addJavascriptInterface(SaveImageBridge(), "__collectorSave")
    // IME 显式拉起（2026-10-25 登录门「发码后输入框没聚焦」）：发码网络往返
    // 1s+ 后的 programmatic focus 已脱离手势链，WebView focus() 设焦点但
    // IME 不起（观感=没聚焦）；前端 focus 后调 __collectorIme.show() 显式
    // showSoftInput。flags=0（显式请求，非 IMPLICIT——浮层场景实证会被拒）
    webView.addJavascriptInterface(ImeBridge(), "__collectorIme")
    // 语音录音音频焦点（2026-10-17 用户需求「语音输入时把其他应用的声音暂时
    // 关掉，输完恢复」）——见 AudioFocusBridge 注释
    webView.addJavascriptInterface(AudioFocusBridge(), "__collectorAudio")
    // 返回键协商 + 分享/浮层事件派发的 evaluateJavascript 目标
    mainWebView = webView
    // 代际重置主窗就绪信号：新 WebView = 前端重载（必然还没挂钩），旧 flag
    // 若残留会把密码门期间的浮层保存误判为可送达（见 IpcFlags.mainReady
    // 注释：:ball 进程据此判送达）
    IpcFlags.consume(this, IpcFlags.MAIN_READY)
  }

  /** 返回键协商：弹层开着（前端 __collectorBack 检测 role=dialog 并派 Esc
   *  自关）→ 吞掉；否则走默认（退出）。「弹窗时返回关弹窗而不是退应用」。 */
  override fun onBackPressed() {
    val wv = mainWebView
    if (wv != null) {
      wv.evaluateJavascript("(window.__collectorBack && window.__collectorBack()) === true") { res ->
        if ("true" != res) super.onBackPressed()
      }
      return
    }
    super.onBackPressed()
  }

  private val handler = Handler(Looper.getMainLooper())

  /** onResume 置位 → ipcPoll 下一拍补查悬浮窗权限（2026-10-31 耗电第三刀
   *  canDrawOverlays 降频 10s 后，从授权页返回的即时反馈）。 */
  private var permCheckPending = false

  /** 系统通知直达派发（2026-10-31 collector_a52230c1）：id = 条目 id（单条直达弹窗）/"center"（通知
   *  中心）；前端 NoticeFocusHost 消费（有内容快照零等待直弹，无快照冷启动
   *  等数据，超时回落通知中心）。 */
  private fun tryDispatchFocusNotice() {
    val f = pendingFocusNotice ?: return
    val wv = mainWebView ?: return
    if (!IpcFlags.mainReady(this)) return
    pendingFocusNotice = null
    val detail = org.json.JSONObject()
      .put("id", f.id)
      .also { o ->
        f.title?.let { o.put("title", it) }
        f.body?.let { o.put("body", it) }
        if (f.at > 0) o.put("at", f.at)
      }
      .toString()
    wv.evaluateJavascript(
      "window.dispatchEvent(new CustomEvent('collector-notice-focus',{detail:$detail}));", null
    )
  }

  /** 收件通知直达派发（2026-11-02 collector_d01f6aef）：id = 收件条目 id；前端 Main 消费（切「发给
   *  我的」视图 + 开只读预览，冷启动等数据，超时回落视图）。 */
  private fun tryDispatchFocusShared() {
    val id = pendingFocusShared ?: return
    val wv = mainWebView ?: return
    if (!IpcFlags.mainReady(this)) return
    pendingFocusShared = null
    val detail = org.json.JSONObject().put("id", id).toString()
    wv.evaluateJavascript(
      "window.dispatchEvent(new CustomEvent('collector-shared-focus',{detail:$detail}));", null
    )
  }

  /** 到期提醒通知直达派发（2026-11-05 collector_238ef806）：id = 到期条目 id；前端 remind-banner 监听
   *  collector:remind-focus 事件（事件名与 web 通道 notify.ts 同字面）——
   *  到期横幅闪环提示；detail 带 id（前端当前不读，留通道）。 */
  private fun tryDispatchFocusRemind() {
    val id = pendingFocusRemind ?: return
    val wv = mainWebView ?: return
    if (!IpcFlags.mainReady(this)) return
    pendingFocusRemind = null
    val detail = org.json.JSONObject().put("id", id).toString()
    wv.evaluateJavascript(
      "window.dispatchEvent(new CustomEvent('collector:remind-focus',{detail:$detail}));", null
    )
  }

  /** 发「发给我的」收件通知（前端 useSharedNotify 写 shared-notify.flag
   *  {id,title,body}，2026-11-02 collector_d01f6aef）：tauri 通知插件无点击
   *  回调（收件通知点击没反应），改 Kotlin 自建——PendingIntent extra
   *  focusShared=id，点击经 onNewIntent 派 collector-shared-focus 事件直达
   *  「发给我的」视图 + 条目预览。channel 与前端/服务同 id（High=声+震，
   *  幂等重建）；固定通知 id = 新到达覆盖旧通知（直达语义指向最新一批）。 */
  private fun postSharedNotify(json: String) {
    try {
      val o = org.json.JSONObject(json)
      val id = o.optString("id")
      if (id.isEmpty()) return
      val nm = getSystemService(NOTIFICATION_SERVICE) as android.app.NotificationManager
      nm.createNotificationChannel(
        android.app.NotificationChannel(
          NoticeWatchService.CHANNEL_ALERTS, uiString(R.string.reminders), android.app.NotificationManager.IMPORTANCE_HIGH
        ).apply {
          lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
          enableVibration(true)
        }
      )
      if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
          != android.content.pm.PackageManager.PERMISSION_GRANTED) return
      val tap = android.app.PendingIntent.getActivity(
        this, 5,
        Intent(this, MainActivity::class.java).putExtra("focusShared", id),
        android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT
      )
      // 展开态自适应高度（2026-11-04 collector_633592b6）+ 限长（2026-12-11
      // collector_aed1087d：noticeExcerpt 截详情段 + 上限 600，收件正文巨长
      // 也不再占满屏）
      val body2 = NoticeWatchService.noticeExcerpt(o.optString("body")).ifEmpty { uiString(R.string.new_message) }
      val n = NoticeTone.alertBuilder(this, o.optBoolean("sound", true))
        .setSmallIcon(R.mipmap.ic_launcher)
        .setContentTitle(o.optString("title"))
        .setContentText(body2)
        .setStyle(androidx.core.app.NotificationCompat.BigTextStyle().bigText(body2))
        .setAutoCancel(true)
        .setContentIntent(tap)
        .build()
      nm.notify(NoticeWatchService.NOTIFY_ID_FG_SHARE, n)
      // 跨通道投递账（2026-11-09 collector_9f1af3fb 横幅双发根因）：本通道
      // 已发——记账防 :notice 服务挂起重评估切后台后再补发一遍
      IpcFlags.markDelivered(this, IpcFlags.NOTIFY_DELIVERED, deliveredIdsOf(o))
      // 前台上墙账本（2026-12-04 collector_3424efcc 前台卡跨端撤下）：批次
      // 落跨进程文件，:notice pollOnce 按云端已读口径（readReceipt/shareSeenAt
      // /shareHidden）撤卡——任意端读了收件，这张卡不再永远挂着
      writeFgPosted(IpcFlags.POSTED_FG_SHARE, o)
    } catch (_: Exception) {
      // 通知发不出（坏 JSON 等）不构成用户可见错误——收件横幅仍在首页
    }
  }

  /** flag JSON 里的投递账 keys：优先 ids 数组（前端多批全量——「center」
   *  直达目标只有一个 id 但批次里可能有多条），回落单 id。 */
  private fun deliveredIdsOf(o: org.json.JSONObject): List<String> {
    val arr = o.optJSONArray("ids")
    if (arr != null) {
      val out = ArrayList<String>()
      for (i in 0 until arr.length()) arr.optString(i).takeIf { it.isNotEmpty() }?.let { out.add(it) }
      if (out.isNotEmpty()) return out
    }
    return listOf(o.optString("id")).filter { it.isNotEmpty() }
  }

  /** delivered-mark.flag 消费（collector_9f1af3fb）：{"keys":[...]}（容错
   *  裸数组）并入主投递账——WebView 侧直发通道的补记账入口。 */
  private fun markDeliveredFromFlag(json: String) {
    try {
      val arr = try {
        org.json.JSONObject(json).optJSONArray("keys")
      } catch (_: Exception) {
        null
      } ?: runCatching { org.json.JSONArray(json) }.getOrNull() ?: return
      val keys = ArrayList<String>()
      for (i in 0 until arr.length()) arr.optString(i).takeIf { it.isNotEmpty() }?.let { keys.add(it) }
      IpcFlags.markDelivered(this, IpcFlags.NOTIFY_DELIVERED, keys)
    } catch (_: Exception) {
    }
  }

  /** 发 notice 到达的系统通知（前端 use-notice-notify 写 notice-notify.flag
   *  {id,title,body,sound,level}，2026-10-31 collector_a52230c1）：tauri 通知插件
   *  无点击回调，前台到达的通知也走 Kotlin 自建——PendingIntent extra
   *  focusNotice=id（与 NoticeWatchService 后台通知同协议），点击直达。
   *  channel 与前端/服务同 id：sound 开=对应级别渠道/关=quiet（Low
   *  静默）。固定通知 id：新到达覆盖旧通知（直达语义指向最新一批）。 */
  private fun postNoticeNotify(json: String) {
    try {
      val o = org.json.JSONObject(json)
      val focusId = o.optString("id").ifEmpty { "center" }
      val nm = getSystemService(NOTIFICATION_SERVICE) as android.app.NotificationManager
      if (Build.VERSION.SDK_INT >= 26) {
        NoticeTone.install(this, nm)
        nm.createNotificationChannel(
          android.app.NotificationChannel(
            NoticeWatchService.CHANNEL_QUIET, uiString(R.string.silent_reminders), android.app.NotificationManager.IMPORTANCE_LOW
          ).apply {
            lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
          }
        )
      }
      if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
          != android.content.pm.PackageManager.PERMISSION_GRANTED) return
      // 点击直达 + 内容快照（2026-11-08 collector_a5b2002c）：flag JSON 本就
      // 带 title/body，顺势进 extra——前端冷启动零等待直弹（见 NoticeFocus 注释）
      val tap = android.app.PendingIntent.getActivity(
        this, 4,
        Intent(this, MainActivity::class.java)
          .putExtra("focusNotice", focusId)
          .putExtra("focusTitle", o.optString("title"))
          .putExtra("focusBody", o.optString("body").take(20000))
          .putExtra("focusAt", System.currentTimeMillis()),
        android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT
      )
      // 展开态自适应高度（2026-11-04 collector_633592b6）：通知正文多为长 md
      //（定时任务/大任务完成通知），无 style 的系统通知卡展开也只有单双行——
      // BigTextStyle 让展开随内容撑高；正文先剥 md 记号成自然文本 + 限长
      //（2026-12-11 collector_aed1087d：noticeExcerpt 截详情段 + 上限 600，
      // 展开巨长不再占满屏；此处 body 本身来自前端 slice(0,60)，统一口径）
      val body3 = NoticeWatchService.noticeExcerpt(o.optString("body")).ifEmpty { uiString(R.string.notice_title) }
      val n = NoticeTone.ordinary(o.optString("level"), o.optString("title"))
        .builder(this, o.optBoolean("sound", true))
        .setSmallIcon(R.mipmap.ic_launcher)
        .setContentTitle(o.optString("title"))
        .setContentText(body3)
        .setStyle(androidx.core.app.NotificationCompat.BigTextStyle().bigText(body3))
        .setAutoCancel(true)
        .setContentIntent(tap)
        .build()
      nm.notify(NoticeWatchService.NOTIFY_ID_FG_NOTICE, n)
      // 跨通道投递账（2026-11-09 collector_9f1af3fb「通知的横幅收到两次」）：
      // 前台通道已发——记账防 :notice 服务把同一条再发一遍（两通道 notify id
      // 不同：20251032 vs 20251030，通知栏会实实在在挂两条）
      IpcFlags.markDelivered(this, IpcFlags.NOTIFY_DELIVERED, deliveredIdsOf(o))
      // 前台上墙账本（2026-12-04 collector_3424efcc 前台卡跨端撤下）：批次落
      // 跨进程文件，:notice pollOnce 按 noticeSeen/noticeReadBefore 云端已读
      // 口径撤卡——别端（或本机 App 内）点「知道了」秒级收回这张卡
      writeFgPosted(IpcFlags.POSTED_FG_NOTICE, o)
    } catch (_: Exception) {
      // 通知发不出（坏 JSON 等）不构成用户可见错误——横幅仍在首页
    }
  }

  /** 前台卡上墙账本写入（collector_3424efcc 跨端撤卡）：flag JSON 的 ids
   *  = 栏里这张卡代表的批次；at 取 idAts 里的条目 createdAt（「全部知道了」
   *  的已读水位比较要用真实到达时刻），旧形态缺失时退化发卡时刻（只影响
   *  水位口径的边缘，例外集 noticeSeen 判定不受影响）。 */
  private fun writeFgPosted(file: String, o: org.json.JSONObject) {
    val ids = deliveredIdsOf(o)
    if (ids.isEmpty()) return
    val ats = o.optJSONObject("idAts")
    val now = System.currentTimeMillis()
    IpcFlags.writeFgPosted(
      this, file,
      ids.map { id ->
        val raw: Long = (ats?.optLong(id, 0L) ?: 0L).toLong()
        id to (if (raw > 0L) raw else now)
      }
    )
  }

  private val ipcPoll = object : Runnable {
    private var first = true
    private var lastBall: String? = null
    private var tick = 0
    private var lastPermState: String? = null
    private var lastInstallPermState: String? = null
    private var lastInstallNudge = 0L
    override fun run() {
      tick++
      // 前台心跳（**2s 拍刷新**，2026-10-31 耗电第三刀降频：每秒一次 FUSE
      // 写是前台常驻开销，8s 过期窗下 2s 心跳仍有 4 倍裕度）：:ball（悬浮球
      // 显隐）与 :notice（通知让位）两个独立进程都靠它判前台（AppForeground
      // 内存标志跨进程读不到）。窗口焦点期间刷新；失焦/后台的**即时**转后台
      // 由生命周期回调显式写 0 完成（见 writeForeground），8s 过期窗只兜
      // 「进程被冻/杀掉、心跳突然断供」
      if (windowFocused && tick % 2 == 0)
        IpcFlags.writeForeground(this@MainActivity, true)
      val ball = IpcFlags.read(this@MainActivity, IpcFlags.BALL)
      if (first || ball != lastBall) {
        lastBall = ball
        // 首轮同 onResume 兜底（安静），之后的真变化才走引导链
        ensureBallSetup(fromFlagChange = !first)
        first = false
      }
      // 周期兜底（每 10s）：Service 被系统回收/冷启动竞态没拉起时复活——
      // startForegroundService 对运行中的 Service 幂等（只补一次 onStartCommand）
      if (tick % 10 == 0) {
        ensureBallSetup(fromFlagChange = false)
        // 通知监听同款兜底（2026-10-29 耗电整改）：登录后写凭据/开回
        // noticeNotify 的场景靠这里复活（onCreate 资格门当时未必通过）；
        // entitlement 每轮重读文件——登出/关开关后服务自 stopSelf，这里不
        // 再拉。仅前台拉起（Android 12+ 后台 startForegroundService 抛
        // ForegroundServiceStartNotAllowedException，同 ensureBallSetup）。
        // ⚠️ 必须过崩溃风暴闸（2026-12-22 真机实锤 collector_482c726b：服务
        // 启动即崩时「系统 START_STICKY 重启 + 这里 10s 一拉」= 每 5 秒一次
        // 进程起落，用户开着 App 的整段时间都在发生——类级兜底见
        // RestartGate 类注释）：闸每拍先结算上一拍（拉起后进程没活过观察窗
        // = 启动即崩 → 倍增退避），放行才拉。
        val now = SystemClock.elapsedRealtime()
        val gate = noticeRestartGate
        val allowed = gate.allow(now)
        if (allowed && NoticeWatchService.entitled(this@MainActivity) && AppForeground.now) {
          try {
            NoticeWatchService.start(this@MainActivity)
            gate.kicked(now)
          } catch (_: Exception) {}
        }
      }
      // 权限状态下行（值变化才写盘；**10s 拍查询 + onResume 即时补查**，
      // 2026-10-31 耗电第三刀降频：canDrawOverlays 是 binder 系统调用，
      // 每秒打一次是前台常驻开销；悬浮窗权限极少翻转，但「跳系统授权页
      // →返回 app」要尽快反馈（前端 ball-perm-warning 行内警示靠落盘值
      // 消失），onResume 置 permCheckPending 下一拍即查）：前端勾选开关
      // 时读它决定弹引导
      if (tick == 1 || tick % 10 == 0 || permCheckPending) {
        permCheckPending = false
        val perm = if (Settings.canDrawOverlays(this@MainActivity))
          "ok" else if (isOppoLike()) "need-oppo" else "need"
        if (perm != lastPermState) {
          lastPermState = perm
          IpcFlags.writeFlag(this@MainActivity, IpcFlags.PERM, perm)
        }
        // 「安装未知应用」授权下行（2026-12-14 collector_7dfe2aca）：与悬浮窗
        // 权限同段同纪律（10s 拍 + onResume 即时补查 + 值变化才写盘）——前端
        // updater 点「立即更新」前读它，未授权先跳授权页给指引，替代「写
        // install-apk.flag → 下方兜底门静默跳设置页」的事故路径（安装不发生、
        // 红点不灭）。canRequestPackageInstalls 是轻量 binder 调用，10s 拍无负担
        val iperm = if (Build.VERSION.SDK_INT >= 26 &&
            !packageManager.canRequestPackageInstalls()) "need" else "ok"
        if (iperm != lastInstallPermState) {
          lastInstallPermState = iperm
          IpcFlags.writeFlag(this@MainActivity, IpcFlags.INSTALL_PERM, iperm)
        }
      }
      // 跳授权页上行（引导弹窗在前端——shadcn UI 一致性，原生只管跳页）。
      // 电池白名单跳页已退役：ColorOS 冻融只影响个别应用场景（TG 首页之类），
      // 不值得全局限套引导（2026-09-26 用户定案）
      when (IpcFlags.read(this@MainActivity, IpcFlags.OPEN_SETTINGS)) {
        "oppo" -> {
          IpcFlags.consume(this@MainActivity, IpcFlags.OPEN_SETTINGS)
          startActivity(Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:$packageName")
          ))
        }
        "std" -> {
          IpcFlags.consume(this@MainActivity, IpcFlags.OPEN_SETTINGS)
          startActivity(Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:$packageName")
          ))
        }
        // 跳「安装未知应用」授权页（2026-12-14 collector_7dfe2aca）：前端
        // updater 权限前置引导写入——跳系统授权页（FLAG_ACTIVITY_NEW_TASK：
        // 授权页半屏形态也独立成栈，返回键回 app 重点更新）
        "install" -> {
          IpcFlags.consume(this@MainActivity, IpcFlags.OPEN_SETTINGS)
          runCatching {
            startActivity(Intent(
              Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
              Uri.parse("package:$packageName")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
          }
        }
      }
      // 应用内更新唤安装器（opener 插件 mobile 的 open_path payload bug
      // 绕开——文件 IPC 模式，同 open-settings.flag）：前端写 APK 路径 →
      // FileProvider content URI + ACTION_VIEW 系统安装器。
      // ⚠️ Android 8+ 先过「安装未知应用」门（2026-09-27 真机实锤：未授权
      // 时 startActivity 被系统静默拒绝——下载完成后什么都不发生，前端永远
      // 「安装中」）：未授权 → 跳设置页引导，flag 保留（授权回来后下一拍
      // 自动重试装）；60s 冷却防 ipcPoll 常驻循环每秒重跳设置页
      IpcFlags.read(this@MainActivity, IpcFlags.INSTALL_APK)?.let { path ->
        if (Build.VERSION.SDK_INT >= 26 && !packageManager.canRequestPackageInstalls()) {
          if (System.currentTimeMillis() - lastInstallNudge > 60_000) {
            lastInstallNudge = System.currentTimeMillis()
            runCatching {
              startActivity(Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:$packageName")
              ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            android.widget.Toast.makeText(
              this@MainActivity, uiString(R.string.update_permission),
              android.widget.Toast.LENGTH_LONG
            ).show()
          }
        } else {
          IpcFlags.consume(this@MainActivity, IpcFlags.INSTALL_APK)
          runCatching {
            val uri = androidx.core.content.FileProvider.getUriForFile(
              this@MainActivity, "$packageName.fileprovider", java.io.File(path.trim())
            )
            startActivity(
              Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            )
          }.onFailure {
            android.widget.Toast.makeText(
              this@MainActivity, uiString(R.string.update_failed, it.message.orEmpty()), android.widget.Toast.LENGTH_LONG
            ).show()
          }
        }
        Unit // let 尾语句显式 Unit：内层 if 无 else 不被当 lambda 返回值
      }
      // （open-url.flag 内置浏览窗消费点已退役——2026-12-03 collector_27e8c253
      // 「点击链接全部改开默认浏览器」，前端 openExternal 恒走 opener 无 with）
      // 浮层跨窗保存的即时收养信号（2026-10-29 拆进程后新增，见
      // QuickPanel.Bridge.savedItem）：:ball 侧已把整包 JSON 落 cross-save
      // 存档，这里只读删一个小信号并派事件，前端收到立刻 invoke
      // drain_cross_saves 收养（图片贴进去、条目写一次）。主窗还没建好时
      // 不消费——留下让前端挂载首轮 drain / 30s 常态扫兜底
      // 就绪门用 mainReady（= 前端 Main 已挂好 drain 监听并写了
      // main-ready.flag）：WebView 在但前端还没过密码门时派事件会白丢，
      // 不消费让它在就绪后下一拍补派（首轮 drain 也是兜底）
      val wv = mainWebView
      if (wv != null && IpcFlags.mainReady(this@MainActivity) &&
        IpcFlags.read(this@MainActivity, IpcFlags.CROSS_SAVE_NOW) != null
      ) {
        IpcFlags.consume(this@MainActivity, IpcFlags.CROSS_SAVE_NOW)
        wv.evaluateJavascript(
          "window.dispatchEvent(new CustomEvent('collector-cross-save'));", null
        )
      }
      // 系统通知上行（2026-10-31 collector_a52230c1）：notice 到达提醒同样
      // 走 Kotlin 自建（可点击直达）；extra 派发同上下两条兜底
      IpcFlags.read(this@MainActivity, IpcFlags.NOTICE_NOTIFY)?.let {
        IpcFlags.consume(this@MainActivity, IpcFlags.NOTICE_NOTIFY)
        postNoticeNotify(it)
      }
      // 收件通知上行（2026-11-02 collector_d01f6aef）：「发给我的」到达提醒
      // 同样走 Kotlin 自建（可点击直达）；extra 派发同上兜底
      IpcFlags.read(this@MainActivity, IpcFlags.SHARED_NOTIFY)?.let {
        IpcFlags.consume(this@MainActivity, IpcFlags.SHARED_NOTIFY)
        postSharedNotify(it)
      }
      // WebView 直发投递补记账（collector_9f1af3fb）：前端 sendNotify 直发
      // （回落通道/到期提醒）不经过 Kotlin 投递函数，没法顺带记账——写
      // delivered-mark.flag 由这里并入主账本
      IpcFlags.read(this@MainActivity, IpcFlags.DELIVERED_MARK)?.let {
        IpcFlags.consume(this@MainActivity, IpcFlags.DELIVERED_MARK)
        markDeliveredFromFlag(it)
      }
      tryDispatchFocusNotice()
      tryDispatchFocusShared()
      tryDispatchFocusRemind()
      handler.postDelayed(this, 1000)
    }
  }

  private fun isOppoLike(): Boolean {
    val m = Build.MANUFACTURER.lowercase()
    return m.contains("oppo") || m.contains("oneplus") || m.contains("realme")
  }

  // ── 长震衰减桥（window.__collectorVib，前端封装见 lib/voice-feedback.ts）───
  //
  // fade(ms)：ms 拆 12 段，每段振幅线性 255→35 —— 一次连续的「嗡——」由强
  // 到弱自然收尾（不是 on/off 分段的「点、点、点」）。硬件不支持振幅控制
  // （hasAmplitudeControl=false，部分国产 ROM / 线性马达缺失）回退
  // createOneShot 单段长震 = 现状体感，绝不回退 pattern 分段。
  // cancel()：截断当前震动（对齐 navigator.vibrate(0) 语义——取消/完成即停；
  // 原生发起的震动 navigator.vibrate(0) 管不到，必须走这里）。
  // @JavascriptInterface 方法跑在 JS 桥线程，Vibrator 线程安全可直接调。

  // IME 显式拉起桥（见 __collectorIme 注册处注释）。UI 线程跑（IMM 要求）。
  private inner class ImeBridge {
    @JavascriptInterface
    fun show() {
      runOnUiThread {
        val wv = mainWebView
        if (wv != null)
          runCatching {
            val imm = getSystemService(android.content.Context.INPUT_METHOD_SERVICE)
              as android.view.inputmethod.InputMethodManager
            // ⚠️ 先收回 View 层焦点：IMM 的 mServedView 落在 DecorView
            //（WebView 本身没焦点）时 showSoftInput **静默无效**——2026-10-25
            // 冷启动首开 FAB 实测 dumpsys input_method: mServedView=DecorView、
            // mServedInputConnection=null，showSoftInput 返回 false 且无异常，
            // 键盘就是不出现。requestFocus 后同一次调用即生效。
            if (!wv.hasFocus()) wv.requestFocus()
            imm.showSoftInput(wv, 0)
          }
      }
    }
  }

  private inner class VibBridge {
    private fun vibrator(): Vibrator? = runCatching {
      if (Build.VERSION.SDK_INT >= 31)
        getSystemService(VibratorManager::class.java)?.defaultVibrator
      else
        getSystemService(Vibrator::class.java)
    }.getOrNull()

    @JavascriptInterface
    fun fade(ms: Int) {
      val v = vibrator() ?: return
      val total = ms.coerceIn(120, 2000).toLong()
      runCatching {
        if (Build.VERSION.SDK_INT >= 26 && v.hasAmplitudeControl()) {
          val n = 12
          val step = (total / n).coerceAtLeast(1L)
          val timings = LongArray(n) { step }
          val amps = IntArray(n) { 255 - 220 * it / (n - 1) } // 255 → 35 线性降
          v.vibrate(VibrationEffect.createWaveform(timings, amps, -1))
        } else if (Build.VERSION.SDK_INT >= 26) {
          v.vibrate(VibrationEffect.createOneShot(total, VibrationEffect.DEFAULT_AMPLITUDE))
        } else {
          @Suppress("DEPRECATION")
          v.vibrate(total)
        }
      }
    }

    @JavascriptInterface
    fun cancel() {
      runCatching { vibrator()?.cancel() }
    }
  }

  // ── 语音录音音频焦点桥（window.__collectorAudio，2026-10-17 用户需求
  //    「语音输入的时候把其他应用的声音暂时关掉，输入完了之后再恢复」）───
  // WebView getUserMedia 录音不会自动请求音频焦点——别的 app 音乐继续出声，
  // 会被麦克风拾进 ASR 干扰转写。duck() = 请求 GAIN_TRANSIENT（媒体 app 暂
  // 停），unduck() = abandon（多数播放器自动恢复播放）。幂等：未持有时
  // unduck no-op、重复 duck 不叠加。@JavascriptInterface 跑 JS 桥线程，
  // AudioManager 线程安全可直接调。
  private inner class AudioFocusBridge {
    private var held = false
    private val listener = AudioManager.OnAudioFocusChangeListener { }

    @JavascriptInterface
    fun duck() {
      if (held) return
      val am = getSystemService(AUDIO_SERVICE) as? AudioManager ?: return
      runCatching {
        @Suppress("DEPRECATION")
        val ok = am.requestAudioFocus(listener, AudioManager.STREAM_MUSIC,
          AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        if (ok == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) held = true
      }
    }

    @JavascriptInterface
    fun unduck() {
      if (!held) return
      held = false
      val am = getSystemService(AUDIO_SERVICE) as? AudioManager ?: return
      runCatching {
        @Suppress("DEPRECATION")
        am.abandonAudioFocus(listener)
      }
    }
  }

  /** 图片保存相册桥（onWebViewCreate 挂 __collectorSave，见注册处注释）：
   *  saveImage(base64, 文件名) → MediaStore 插入 Pictures/Collector（API 29+
   *  免权限且可指定子目录；更老版本无 RELATIVE_PATH 落 Pictures 根，且需
   *  WRITE_EXTERNAL_STORAGE——未授权时 insert 抛 SecurityException，catch
   *  后错误消息如实回传，不崩）。返回 "ok" 或错误消息（前端 toast）。
   *  @JavascriptInterface 跑 JS 桥线程，ContentResolver 线程安全可直接调
   *  （同 VibBridge 口径）。 */
  private inner class SaveImageBridge {
    @JavascriptInterface
    fun saveImage(b64: String, name: String): String {
      val safe = name.replace(Regex("""[\\/:*?"<>|]"""), "_").ifEmpty { "collector.png" }
      val bytes = try {
        android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
      } catch (e: Exception) {
        return uiString(R.string.image_decode)
      }
      if (bytes.isEmpty()) return uiString(R.string.image_empty)
      return try {
        val values = android.content.ContentValues().apply {
          put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, safe)
          if (android.os.Build.VERSION.SDK_INT >= 29) {
            put(android.provider.MediaStore.Images.Media.RELATIVE_PATH,
              android.os.Environment.DIRECTORY_PICTURES + "/Collector")
            put(android.provider.MediaStore.Images.Media.IS_PENDING, 1)
          }
        }
        val uri = contentResolver.insert(
          android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values
        ) ?: return uiString(R.string.gallery_denied)
        contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
          ?: return uiString(R.string.gallery_stream)
        if (android.os.Build.VERSION.SDK_INT >= 29) {
          values.clear()
          values.put(android.provider.MediaStore.Images.Media.IS_PENDING, 0)
          contentResolver.update(uri, values, null, null)
        }
        "ok"
      } catch (e: Exception) {
        // API < 29 的 legacy 路径或个别 ROM 限制：不崩，错误消息给前端 toast
        e.message ?: uiString(R.string.save_failed)
      }
    }
  }

  /** 前端主题桥（onWebViewCreate 挂 __collectorTheme）：app 手动切主题时
   *  状态栏图标外观跟随 html.dark（而非系统深浅）。JS 桥线程 → 主线程。 */
  private inner class ThemeBridge {
    @JavascriptInterface
    fun setDark(dark: Boolean) {
      themeDark = dark
      // WebView 底色同批跟随（applyWebBackground 读 themeDark）
      handler.post { runCatching { applyStatusBarAppearance(); applyWebBackground() } }
    }
  }

  /** 系统深浅桥（onWebViewCreate 挂 __collectorSystemTheme，见 systemDark
   *  注释）：返回原生 uiMode 判定的系统深浅。JS 桥线程调用，只读 volatile。 */
  private inner class SystemThemeBridge {
    @JavascriptInterface
    fun isDark(): Boolean = systemDark
  }

  /** 剪贴板落地时间桥（2026-10-13 自动粘贴时间窗，挂 __collectorClip）：
   *  系统在 setPrimaryClip 时给 ClipDescription 打的 timestamp（ms，API
   *  26+）——WebView JS 拿不到复制时间，链接自动粘贴经它判「刚复制还是
   *  陈年旧内容」。0/-1 = 无记录（老 ROM / 未设置），前端按无信息放行。 */
  private inner class ClipBridge {
    @JavascriptInterface
    fun ts(): Long {
      val cm = getSystemService(CLIPBOARD_SERVICE) as? android.content.ClipboardManager ?: return -1
      val ts = cm.primaryClipDescription?.timestamp ?: return -1
      return if (ts > 0) ts else -1
    }
  }

  /**
   * ball.flag=on 时的权限链与 Service 拉起：
   * - 悬浮窗权限（canDrawOverlays）是硬门槛：缺了不弹 UI（引导弹窗在前端
   *   读 perm.flag 决定，UI 一致性），原生只等授权回来（轮询兜底再跑）。
   * - 通知/照片权限**只降级不阻断**：未授时通知不显示（Service 照常跑）、
   *   截图检测静默失效——开关变化时顺手请求一次（系统对已授的静默通过）。
   * fromFlagChange=false（onResume 兜底/轮询首轮）时不弹任何 UI。
   */
  private fun ensureBallSetup(fromFlagChange: Boolean) {
    if (!IpcFlags.ballOn(this)) return
    if (!Settings.canDrawOverlays(this)) {
      return // 等授权回来（前端引导 + 轮询再跑）
    }
    if (Build.VERSION.SDK_INT >= 33 && fromFlagChange) {
      val need = mutableListOf<String>()
      if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
          != android.content.pm.PackageManager.PERMISSION_GRANTED)
        need += Manifest.permission.POST_NOTIFICATIONS
      if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_MEDIA_IMAGES)
          != android.content.pm.PackageManager.PERMISSION_GRANTED)
        need += Manifest.permission.READ_MEDIA_IMAGES
      if (need.isNotEmpty())
        ActivityCompat.requestPermissions(this, need.toTypedArray(), 1001)
      // 不 return：权限弹窗期间 Service 照常拉起（球先出现）
    }
    // Android 12+ 后台态 startForegroundService 抛
    // ForegroundServiceStartNotAllowedException 直接崩主线程——只在 resumed
    // 时启动（AppForeground.now 同进程内存读）；未 resumed 的那轮交给
    // onResume 兜底（冷启动 onCreate 里 ipcPoll 首跑时 Activity 还不可见，
    // 模拟器重启后数据全在曾必崩）。竞态兜底 try-catch：resumed 检查后
    // 瞬间被切后台
    if (!AppForeground.now) return
    try {
      ContextCompat.startForegroundService(this, Intent(this, FloatingBallService::class.java))
    } catch (_: Exception) {
      // 下一秒轮询 / 下次 onResume 重试
    }
  }
}
