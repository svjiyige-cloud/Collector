package pro.instantdb.collector

import android.annotation.SuppressLint
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Rect
import android.os.Build
import android.provider.MediaStore
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewTreeObserver
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * 快捷输入系统浮层（2026-09-26）——替代 QuickAlias 透明 Activity 的真浮层：
 * Service 的 TYPE_APPLICATION_OVERLAY 窗口对（全屏 scrim + 底部面板）内嵌
 * 独立 WebView，渲染前端 #/overlay 入口。零 task 切换（不启动任何 Activity，
 * 原应用保持可见）——与悬浮球同款窗口机制。
 *
 * 复用面（刻意最大化，勿另起炉灶）：
 * - 前端：同一份 bundle 的 hash 入口，QuickSheet/QuickOverlay 组件原样复用；
 * - 数据：AssetLoader 以 https://appassets.androidplatform.net 提供 APK
 *   assets 里的前端（gradle copyOverlayAssets 平铺），SDK 在浮层 WebView
 *   里照常跑（保存走离线队列）；登录口令经 token.txt 桥 seed。
 * - 原生只补 WebView 之外的能力：CollectorBridge（close / token / 截图
 *   读写 / 选图）。
 */
class QuickPanel(private val service: FloatingBallService) {

    private val wm: WindowManager? get() = service.windowManager
    private var webView: WebView? = null
    private var scrim: View? = null
    private var panel: View? = null
    private var lastKbShift = 0
    /** show() 自动拉键盘的意图标志：setPanelFullscreen(true)（选图展开）或
     *  setPanelMinimized(true)（贴底最小化）置 false 作废待发的三连
     *  showSoftInput；show() 复位。 */
    private var wantIme = true
    /** 贴底最小化态（2026-10-24 collector_463d6630）：面板缩成底部小条——蒙层
     *  撤底（透明 + NOT_TOUCHABLE）放开背后应用操作、窗口失焦（IME 收、输入
     *  焦点还给底下应用）。「浮起/唤起/全屏态恒有蒙层」的形态联动 2026-10-25
     *  起被 collector_380a1bbb 推翻：蒙层拦截改由 IME 可见性驱动（见 evalScrim）。 */
    private var minimized = false
    /** IME 展开（编辑中）= 唯一拦截背后操作的状态（2026-10-25
     *  collector_380a1bbb「只要不是处于软键盘展开的编辑状态，就都要允许背后
     *  操作」）。面板窗口 fit 了 ime inset（panelParams），键盘弹收必触发
     *  insets 派发——insetsListener 在此翻转并 evalScrim。初始 true：show()
     *  唤起即编辑意图（自动拉键盘将至），首帧 insets 派发前保持拦截防闪跳；
     *  键盘真没弹起来/被收起会被真实 false 纠正为放行。 */
    private var imeVisible = true
    private var lastLog = ""

    /** 贴底最小化态读口（2026-10-24 collector_31e82cee：主 app 回前台时
     *  最小化小条该彻底隐藏——Service.hideMinimizedPanel 判定用）。 */
    val isMinimized: Boolean get() = minimized

    private val density: Float get() = service.resources.displayMetrics.density

    /** 预热（Service onCreate 调）：只创建 WebView 并 loadUrl，不挂窗——
     *  首次 show 不再懒建（此前首开 = 建 WebView + 加载前端 + 挂窗同时发生，
     *  数百 ms 空白帧「闪一下」，真机反馈；预载后挂窗即有内容，配合 show
     *  的淡入动画掩盖首帧光栅化）。WebView 实例本就跨开合常驻复用，预建
     *  只是提前加载，内存不变。GONE 驻留不可取（SF 周期回收窗口层殃及球
     *  层闪，见 hide 注释），detached 加载可行。 */
    fun warmup() {
        if (panel == null) build()
    }

    /** 主题同步（2026-11-04 collector_94974325「浮层 Sheet 有时候不跟随主题
     *  变化，重启之后才恢复」）：浮层 WebView 跨开合常驻 + Service 的
     *  onConfigurationChanged 多数 ROM 不因 uiMode 触发（旋转同款实锤，见
     *  Service displayListener 注释）——WebView 的 prefers-color-scheme 冻结
     *  在创建时刻，index.html 里的 matchMedia change 永不触发，系统深浅切过
     *  之后浮层一直停在旧主题，直到进程重启重建 WebView 才恢复。每次 show()
     *  与系统 configuration 变化（Service 的广播 receiver）时由原生按当前
     *  uiMode 直接同步 dark class。浮层无主题切换入口，sessionStorage 的
     *  手动偏好（vendor 协议）理论上恒空，仍防御性让位。 */
    fun syncTheme() {
        val dark = (service.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        webView?.evaluateJavascript(
            "window.dispatchEvent(new Event('collector:overlay-language'));" +
            "(function(){try{if(sessionStorage.getItem('theme'))return;" +
                "document.documentElement.classList.toggle('dark',$dark)}catch(e){}})()",
            null
        )
    }

    /** 显示（幂等）。hide 用 removeView（见其注释），这里对应地重新
     *  addView（WebView/View 从 parent 移除后可重复挂载）。
     *  ⚠️ scrim 必须先加：同 type 的 overlay 窗口按 addView 顺序排 Z，
     *  后加的在顶层——重挂顺序反了 scrim 会盖住面板吞掉所有触摸（真机
     *  「蒙层盖住输入框无法输入」）。面板挂载后 150ms 淡入掩盖 WebView 首帧；
     *  唤起 = 编辑意图先拦（自动拉键盘将至），键盘未弹出/被收起后由
     *  insetsListener 按真实 IME 可见性放行背后操作（2026-10-25
     *  collector_380a1bbb，见 evalScrim）。 */
    @SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
    /** 截图落槽完成广播（collector_0c5835c2 轮询根治）：FloatingBallService 在
     *  pending png + at/id sidecar 全部落盘后调用——页面侧监听事件即读槽，
     *  替代前端 2s 常驻轮询（文件槽本无通知通道的历史包袱）。与
     *  collector-panel-shown 广播同通道（175 行注释同源）。
     *  ⚠️ 浮层直推（evaluateJavascript）只在前端闸门（visibilityState）之外
     *  再 gate panelShown（warmup 态页面加载即挂监听且 visibilityState 是初始
     *  值 visible——不 gate 源头的话截图槽被不可见的 warmup 编辑器消费清空，
     *  真机实锤 captured 后槽秒空）。跨进程广播（SHOT_READY）不 gate——它服务
     *  主窗 app 内 FAB sheet（主窗 sheet 未开时无监听，天然安全）。 */
    private var panelShown = false

    fun notifyShotReady() {
        if (panelShown) {
            try {
                webView?.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('collector-shot-ready'));", null
                )
            } catch (_: Exception) {
                // WebView 尚未初始化/已销毁：事件丢失无害——开面板边沿的单次补读兜底
            }
        }
        try {
            service.sendBroadcast(
                Intent("pro.instantdb.collector.SHOT_READY").setPackage(service.packageName)
            )
        } catch (_: Exception) {
            // 广播异常同上无害——边沿单读兜底
        }
    }

    fun show() {
        wantIme = true
        // 面板挂窗状态（collector_0c5835c2）：notifyShotReady 的浮层直推 gate——
        // warmup 态（页面加载但从未挂窗）WebView 的 visibilityState 是初始值
        // visible，前端闸门挡不住；事件源头只在此为真时直推，槽留给真开的面板
        // （开面板边沿单读消费）。
        panelShown = true
        // 作废滞留的退场摘窗回调（hide 淡出的 150ms 窗内重开）：旧 endAction
        // 与 400ms 兜底若还挂着，会把刚挂回去的窗摘掉——代数一 bump 全作废
        hideGen++
        if (panel == null) build()
        val p = panel ?: return
        val s = scrim ?: return
        // 展示中被再叫 show()（贴底最小化态，防御路径——最小化期间球本已
        // detach 不可点）= 拉回浮起态（高度/蒙层/焦点一并恢复）
        if (p.parent != null && minimized) return setPanelMinimized(false)
        minimized = false // 隐藏后重开：上一会话的最小化标记一并归零
        // 主题先于首帧同步（collector_94974325）：WebView 冻结在创建时刻的
        // prefers-color-scheme 可能已落后系统数个深浅切换
        syncTheme()
        // 唤起 = 编辑意图先拦（45% 黑，键盘将至）；键盘未弹出/被收起后由
        // insetsListener 撤拦放行背后操作（2026-10-25 collector_380a1bbb）。
        // lp 跨开合复用，applyScrim 未挂窗时直改 alpha/flags，addView 即生效
        imeVisible = true
        evalScrim()
        if (s.parent == null) {
            runCatching { wm?.addView(s, s.layoutParams as android.view.WindowManager.LayoutParams) }
        }
        if (p.parent == null) {
            // 高度/flags 归一：上一会话可能停在贴底最小化（76dp）或选图全屏
            // （NOT_FOCUSABLE）态残留——重开恒回浮起基态
            val lp = p.layoutParams as android.view.WindowManager.LayoutParams
            lp.height = collapsedHeight()
            lp.flags = lp.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv()
            p.alpha = 0f
            runCatching { wm?.addView(p, lp) }
            p.animate().alpha(1f).setDuration(150).start()
        }
        // 悬浮球同款 UI 里的「键盘起子」：WebView 的 DOM/programmatic focus
        // 都不拉 IME（Android 经典坑——只认手势链）——原生 imm 手动拉，
        // 页面加载/编辑器 focus 的时序不稳就多试几拍（showSoftInput 幂等）。
        // 多拍拉长到 ~5s 且逐拍补 requestFocus（2026-10-24 collector_5b7c3a0b
        // 真机反馈「刚启动点球不弹键盘，之后正常」：冷启动 WebView 首次加载
        // 慢于固定三连 1800ms 的覆盖窗，且页面就绪前 WebView 还不是焦点
        // view——showSoftInput 对非焦点 view 必拒；每拍先 requestFocus 再试，
        // 成功即停拍，热开照旧 300ms 一发命中零额外开销）
        p.requestFocus()
        val imm = service.getSystemService(android.content.Context.INPUT_METHOD_SERVICE)
            as android.view.inputmethod.InputMethodManager
        var imeShown = false
        for (d in longArrayOf(300, 800, 1500, 2500, 3800, 5300)) {
            service.handler.postDelayed({
                // wantIme：多拍执行时用户可能已切换意图（首开即点图片展开
                // 选区——setPanelFullscreen 置 false），迟到的 showSoftInput
                // 会把刚收的键盘又拉起来（真机「选区出来键盘还在」）；已
                // 成功的后续拍直接跳过（防用户手动收键后迟到的拍又拉起）
                if (!wantIme || imeShown) return@postDelayed
                webView?.let {
                    // 显式请求（flags=0）：SHOW_IMPLICIT 允许 IME 拒绝非手势
                    // 来源的显示请求——浮层首开多拍全被无声拒绝（2026-09-27
                    // 模拟器实测「软键盘始终没弹」），打日志确认
                    it.requestFocus()
                    val ok = imm.showSoftInput(it, 0)
                    android.util.Log.d("QuickPanel", "showSoftInput@$d=$ok")
                    if (ok) imeShown = true
                }
            }, d)
        }
        // 通知页面「面板已显示」（2026-10-25 collector_1f635626 冷启动首开
        // 焦点键盘双丢）：页面侧监听后 re-focus 编辑器 + 桥回拉键盘——冷启动
        // 页面在 warmup 期后台加载，sheet 开在 detach 态 DOM focus 落空，挂窗
        // 后必须补。两拍广播：首拍给已加载页，第二拍兜慢加载（加载中 dispatch
        // 落空）；已加载时页面侧处理幂等
        for (d in longArrayOf(150, 1200)) {
            service.handler.postDelayed({
                webView?.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('collector-panel-shown'));", null
                )
            }, d)
        }
        // （「分享传入文件」广播段已删——2026-10-28 collector_26989af6 浮层
        //  分享链路退役：分享/打开方式恒走主窗，浮层不再消费 pending-share）
        service.detachBall() // 面板期间球隐藏（不挡输入）
    }

    fun hide() {
        // 软键盘随面板显式收——overlay 窗口 removeView 后 IME 不自动隐藏
        //（真机「点空白处输入框不隐藏」）；先收键盘再摘窗口。wantIme 一并
        // 作废：restore（setPanelMinimized(false)）迟到的 showSoftInput 不在
        // 隐藏后再拉起键盘
        wantIme = false
        panelShown = false // 见 show() 的声明注释——notifyShotReady 直推 gate
        webView?.let { w ->
            val imm = service.getSystemService(Context.INPUT_METHOD_SERVICE)
                as android.view.inputmethod.InputMethodManager
            imm.hideSoftInputFromWindow(w.windowToken, 0)
        }
        // 退场淡出后摘窗（2026-11-10 collector_0ffdb144「点保存软键盘下去的
        // 时候卡顿、有黑块的感觉」）：removeView 是瞬时摘窗——保存收起时键盘
        // 还在收起动画中段，面板突然消失 + 透明 WebView 的 surface 同帧销毁
        // = 黑块闪现与「卡一下」的观感；show() 的 150ms 淡入本就存在，退场
        // 对称淡出（compositor-only，不触发布局，不与键盘动画抢主线程）。
        // 「彻底 removeView 而非 GONE 驻留」的原理由 hideFadeOut 的摘窗回调
        // 承接，不变——只是把摘窗推到淡出末尾。
        hideFadeOut()
    }

    /** hide 的淡出摘窗。代数防重入：show()/再 hide() 都 bump hideGen——旧动
     *  画的 endAction/兜底回调发现代数变了就放弃（ViewPropertyAnimator 的
     *  withEndAction 在 cancel 路径也可能触发，不能只依赖 cancel 语义）；
     *  400ms 兜底摘窗防动画被系统吞掉后面板滞留 alpha=0。 */
    private var hideGen = 0
    private fun hideFadeOut() {
        val gen = ++hideGen
        val p = panel
        val s = scrim
        val detach = Runnable {
            if (gen != hideGen) return@Runnable
            // 彻底 removeView 而非 GONE 驻留：GONE 的 overlay 窗口层会被
            // SurfaceFlinger 周期回收重建（真机采样实锤，殃及同进程的球层
            // 一起闪）；WebView 从 parent 移除后可重新 addView 复用
            panel?.let { runCatching { wm?.removeView(it) } }
            scrim?.let { runCatching { wm?.removeView(it) } }
            service.evalBall() // 球按前台状态恢复（isShowing 已 false）
        }
        if (p == null && s == null) {
            service.evalBall()
            return
        }
        p?.animate()?.alpha(0f)?.setDuration(150)?.withEndAction(detach)?.start()
        s?.animate()?.alpha(0f)?.setDuration(150)?.withEndAction(detach)?.start()
        service.handler.postDelayed(detach, 400)
    }

    /** 面板是否展示中——evalBall 的硬门槛：浮层开着时球必须隐藏，任何
     *  dirty 评估都不许把球拉回来（曾因此「浮层开了球还在」）。
     *  hide 后 panel 已 remove（窗口不在 = 不展示）。 */
    val isShowing: Boolean
        get() = panel != null && panel!!.parent != null

    private fun build() {
        val type = WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY

        // scrim：全屏半透遮罩——唯一暗化层（面板不套 Sheet/Backdrop，真机
        // 反馈双层蒙层叠加）。视觉 + 点击外收起都靠它。
        // 顶部盖进状态栏三件套（2026-09-27：FLAG_LAYOUT_IN_SCREEN 单独无效——
        // 模拟器实锤 scrim displayFrame=[0,136][1080,2337]，系统照旧把
        // overlay 窗口 fit 进「避开系统栏」的区域，状态栏永远暗化不到）：
        // - FLAG_LAYOUT_NO_LIMITS：窗口布局不受屏幕/系统栏界限约束
        // - layoutInDisplayCutoutMode=ALWAYS：状态栏区域（=cutout 区）允许绘制
        // - setFitInsetsTypes(0)：不 fit 任何 inset，MATCH_PARENT 全屏 edge-to-edge
        //   （2026-09-27 用户定案：底部手势区让出（fit navigationBars|
        //   mandatorySystemGestures 两版实测）换不回任务视图手势——小条会动
        //   但 overlay 仍拦后续——白损失暗化完整性，恢复全屏）
        val scrimParams = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            if (Build.VERSION.SDK_INT >= 28)
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            if (Build.VERSION.SDK_INT >= 30) setFitInsetsTypes(0)
        }
        val scrimView = View(service).apply {
            setBackgroundColor(0x73000000) // 45% 黑：透出的原应用内容不抢戏
            // 点击 = 半收（2026-09-27 用户定案「点 sheet 上边放下去但不彻底
            // 隐藏」）：转发给前端 __collectorShrink 分层收缩（选图展开→收选
            // 区；键盘弹着→收键盘留面板；基态才 close），原生不决策。
            // ⚠️ 兜底：前端崩死（React 树卸载/JS 异常）时转发无人应答——
            // evaluateJavascript 结果非 "true" 直接 hide，防浮层死锁关不掉
            // （真机 React #310 后「关也关不了」实锤）
            setOnTouchListener { _, e ->
                if (e.action == MotionEvent.ACTION_DOWN)
                    service.handler.post {
                        webView?.evaluateJavascript(
                            "(window.__collectorShrink && window.__collectorShrink())"
                        ) { res ->
                            if (res != "true") hide()
                        }
                    }
                true
            }
        }
        // 只创建不挂窗（挂载在 show()——warmup 预建走 detached 加载，见其注释）。
        // ⚠️ 必须显式赋 layoutParams：原先 addView(view, params) 会在挂载时
        // 把 params 写到 view.layoutParams，拆掉后不赋值则 show() 里
        // addView(view, view.layoutParams) 拿到 null 静默失败（球已 detach、
        // 窗口又没挂 = 全消失，v0.1.64 模拟器实锤）
        scrimView.layoutParams = scrimParams
        scrim = scrimView

        // 面板：底部 + 可聚焦（弹键盘）——不能带 FLAG_NOT_FOCUSABLE。
        // IME/导航栏避让（2026-09-27 定案）：API30+ setFitInsetsTypes(ime|
        // navigationBars) 把布局交还系统——窗口直接被布局进「display 减去
        // fit insets」的区域（BOTTOM gravity + 固定高 340dp < 可用高 →
        // 键盘弹出时系统平移面板贴键盘顶，无需手推）。旧方案（屏高 -
        // visibleDisplayFrame.bottom 手推 translationY）已证不可靠：Gboard
        // 的 IME 窗口几乎全屏，r.bottom 被污染成 ~840（键盘真实视觉顶
        // ~1480），公式给出 shift≈1560 把面板推飞到屏幕上半部（真机
        // 「屏幕上部浮着一条输入框」即此）。API<30 兜底见 imeShiftListener。
        val panelParams = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            collapsedHeight(),
            type,
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            if (Build.VERSION.SDK_INT >= 30)
                setFitInsetsTypes(
                    android.view.WindowInsets.Type.ime() or
                        android.view.WindowInsets.Type.navigationBars()
                )
            // STATE_UNCHANGED（2026-09-27）：不主动请求 IME——此前 STATE_VISIBLE
            // 让窗口每次 relayout（选区展开/收起的高度切换）都把刚收的键盘
            // 拉起来（真机「图片选区出现时软键盘出来了」）。首开键盘由 show()
            // 的 requestFocus + 显式 showSoftInput 负责，收起后不弹也是半收
            // 定案的诉求
            softInputMode = WindowManager.LayoutParams.SOFT_INPUT_STATE_UNCHANGED or
                WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        }

        val web = WebView(android.view.ContextThemeWrapper(service, android.R.style.Theme_DeviceDefault_DayNight)).apply {
            // ⚠️ context 必须带 theme（2026-10-15 用户实锤「浮层输入框不能长按
            // 粘贴」）：裸 Service context 无 theme——打字/IME 正常（不依赖
            // theme），但长按的文本选择工具栏（ActionMode floating toolbar）
            // 构建 obtainStyledAttributes 失败被静默吞，表象 = 长按完全无反应
            //（模拟器对照实测：app 内 QuickSheet 长按正常出「全选/复制」条,
            // 浮层零反应——同 bundle 同编辑器，唯一差异是 WebView 的 context）。
            // ContextThemeWrapper 包一层补上 theme；isLongClickable 显式置真兜底。
            isLongClickable = true
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true // localStorage（浮层自有 origin，token 经桥注入）
            // 禁双指缩放（2026-10-29 collector_4ee4335c，同 MainActivity 主窗硬闸）：
            // 浮层与主窗同一份前端（viewport meta 已带 user-scalable=no），原生侧
            // builtInZoomControls=false 防「强制缩放」无障碍无视 meta
            settings.builtInZoomControls = false
            settings.displayZoomControls = false
            setBackgroundColor(Color.TRANSPARENT)
            // 根滚动条关闭（同 MainActivity：View 层滚动条 CSS 管不到）
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            // ⚠️ 不能用 tauri.localhost：wry 的协议处理器只服务主 WebView
            //（APK assets 里也没有前端文件，dist 在 Rust 侧）——浮层走
            // AssetLoader 标准域。handler 挂 "/"：URL path 直接映射 APK
            // assets 同名路径（/assets/x.js → assets/assets/x.js，恰好吻合
            // vite 产物的绝对引用；miss 的外链返回 null 走网络）。
            // ⚠️ 匹配按注册顺序取首个命中——/thumb/、/full/（自建选图的
            // MediaStore 通道，见 MediaHandler）必须注册在兜底的 "/" 之前，
            // 否则会被 "/" 抢走当 assets 文件找（404）。
            val loader = WebViewAssetLoader.Builder()
                .addPathHandler("/thumb/", MediaHandler(service, thumb = true))
                .addPathHandler("/full/", MediaHandler(service, thumb = false))
                .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(service))
                .build()
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView, request: WebResourceRequest
                ): WebResourceResponse? = loader.shouldInterceptRequest(request.url)

                // 页面加载完成补一拍主题同步（syncTheme 注释的冷启动时序洞）：
                // index.html 初始化脚本按冻结的 prefers-color-scheme 定 dark
                // class，show()/receiver 的同步可能落在页面加载完成前被吞——
                // onPageFinished 时刻保证已同步过至少一次
                override fun onPageFinished(view: WebView, url: String) {
                    syncTheme()
                }
            }
            addJavascriptInterface(Bridge(), "CollectorBridge")
            loadUrl("https://appassets.androidplatform.net/index.html#/overlay")
        }

        // IME/系统栏避让的观察日志（实际顶升已交还系统 fitInsetsTypes，见上）
        web.viewTreeObserver.addOnGlobalLayoutListener(imeShiftListener(web))
        // 返回键 = 分层收起（2026-10-24 对齐 scrim 点击语义）：面板窗口持焦点
        // 时 back 派发到窗口 View——WebView 自己不消费（无历史）会丢，包一层
        // 容器拦截 KEYCODE_BACK 转发前端 __collectorShrink 分层收缩（历史列表
        // 开着先收列表、全屏先退全屏、键盘先收键盘），基态才彻底隐藏；前端
        // 崩死（JS 无应答，res != "true"）回落直接 hide 防死锁（2026-09-27
        // 真机「关也关不了」同款兜底）。展开选区态窗口无焦点（NOT_FOCUSABLE
        // 终解），back 走底层应用的正常行为
        val container = object : android.widget.FrameLayout(service) {
            override fun dispatchKeyEvent(e: android.view.KeyEvent): Boolean {
                if (e.action == android.view.KeyEvent.ACTION_DOWN &&
                    e.keyCode == android.view.KeyEvent.KEYCODE_BACK
                ) {
                    service.handler.post {
                        webView?.evaluateJavascript(
                            "(window.__collectorShrink && window.__collectorShrink())"
                        ) { res ->
                            if (res != "true") hide()
                        }
                    }
                    return true
                }
                return super.dispatchKeyEvent(e)
            }
        }
        // 背后操作放行的驱动源（2026-10-25 collector_380a1bbb）：面板窗口 fit
        // 了 ime inset，键盘弹收必经 insets 派发——此处观察 IME 可见性翻转
        // imeVisible 并 evalScrim（展开 = 编辑中才拦截；收起 = 透明 + 触摸
        // 穿透，背后应用可操作）。API<30 无 isVisible(ime)（实际设备全 ≥30）：
        // 不翻转，imeVisible 恒 true 沿旧「非最小化恒拦」行为。返回值走默认
        // 分发（ViewGroup.onApplyWindowInsets 向子 view 传递，fit 语义不变）。
        container.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val vis = insets.isVisible(android.view.WindowInsets.Type.ime())
                if (vis != imeVisible) {
                    imeVisible = vis
                    evalScrim()
                }
            }
            v.onApplyWindowInsets(insets)
        }
        container.addView(web, android.widget.FrameLayout.LayoutParams(
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT
        ))
        container.layoutParams = panelParams
        webView = web
        panel = container
    }

    private fun imeShiftListener(root: View): ViewTreeObserver.OnGlobalLayoutListener {
        // 顶升已交还系统（panelParams 的 setFitInsetsTypes，见其注释）。
        // 这里 API≥30 只留观察日志（fit 是否真平移了窗口，dumpsys 里
        // frame 变化为准）；API<30（项目实际设备全 ≥30，纯保险）保留旧
        // 公式手推，但夹紧到屏高 45%（键盘物理上限）防 IME 窗口污染值
        // 把面板推飞，且常态不再重复避让（窗口本身已 fit 导航栏）。
        return ViewTreeObserver.OnGlobalLayoutListener {
            val r = Rect()
            root.getWindowVisibleDisplayFrame(r)
            if (Build.VERSION.SDK_INT >= 30) {
                val line = "r=$r winH=${panel?.layoutParams?.height}"
                if (line != lastLog) {
                    lastLog = line
                    android.util.Log.d("QuickPanel", "layout $line")
                }
            } else {
                val dm = android.content.res.Resources.getSystem().displayMetrics
                val shift = (dm.heightPixels - r.bottom)
                    .coerceIn(0, (dm.heightPixels * 0.45f).toInt())
                if (shift != lastKbShift) {
                    lastKbShift = shift
                    panel?.translationY = -shift.toFloat()
                }
            }
        }
    }

    /** 收起态面板高度：340dp，但不超过可用高（2026-09-27 真机「横屏插图后
     *  悬浮小键盘消失」：340dp×3.5=1190px > 横屏屏高 1080px——比屏还高的
     *  BOTTOM 窗口 resize，系统对 IME 的重评估把悬浮键盘挤没了；clamp 到
     *  可用高保证横屏面板放得下、键盘回得来）。 */
    private fun collapsedHeight(): Int {
        val dm = android.content.res.Resources.getSystem().displayMetrics
        fun sysDim(name: String): Int {
            val id = service.resources.getIdentifier(name, "dimen", "android")
            return if (id > 0) service.resources.getDimensionPixelSize(id) else 0
        }
        val usable = dm.heightPixels - sysDim("status_bar_height") - sysDim("navigation_bar_height")
        return (density * 340).toInt().coerceAtMost(usable)
    }

    /** 贴底小条高（2026-10-24 collector_463d6630）：drag handle + 一行
     *  「展开继续记录」/关闭，与前端 minimized 条内容对齐（移动端 css px ≈
     *  dp，76dp 富余一档——高度由窗口管，条内 flex-1 吃满）。 */
    private fun minimizedHeight(): Int = (density * 76).toInt()

    /** 面板高度切换：选图网格展开时加高到「状态栏底边之下」（顶边贴状态栏
     *  底——2026-09-27 用户定案：网格从底部展开、把上面部分整体顶上去，目的
     *  只是给选图更大空间，不做编辑框贴顶的全屏重排），收起回底部（高见
     *  collapsedHeight）。前端 showPicker toggle 时调。窗口 fit navigationBars
     *  （布局在屏减导航栏的可用区），高 = 屏高 - 状态栏 - 导航栏 → 顶边正好
     *  落在状态栏底边。直接切换不做高度动画（逐帧 resize 动画在真机上驱动
     *  WebView 每帧 reflow，帧率不稳——2026-09-27 用户定案「还是有点卡顿，
     *  去掉动画直接展开收起」）。 */
    fun setPanelFullscreen(full: Boolean, keepFocus: Boolean = false) {
        val p = panel ?: return
        // 蒙层不再随形态联动（2026-10-25 collector_380a1bbb：全屏选图/收键盘的
        // 全屏编辑同样放行背后操作）。放在早退分支之前——scrim 状态正确性
        // 不依赖高度是否变化
        evalScrim()
        val lp = p.layoutParams as android.view.WindowManager.LayoutParams
        val target = if (full) expandedHeight() else collapsedHeight()
        if (full) {
            // 选图态 = 持续无焦点态（2026-09-27 终解）：NOT_FOCUSABLE 持续到
            // 收起选区——窗口失焦系统必收 IME 且不会被「refocus 恢复焦点时
            // WebView 为焦点元素重新请求 IME」拉回来（曾试 50ms 瞬时摘焦点，
            // 恢复即复弹，真机「之后也是」实锤）。选图不需要焦点；收起恢复
            // flags，点编辑器自然重拿焦点拉键盘
            // keepFocus = 全屏「编辑」态（2026-10-22 sheet 上拉全屏）：只加高
            // 不失焦——失焦必收 IME 且 overlay 窗口拿不回焦点（WebView 内
            // focus() 不产生系统级窗口激活），全屏就没法打字了；flags/wantIme
            // 都不动（编辑意图未变，show() 的自动拉键盘照常有效）
            if (!keepFocus) {
                lp.flags = lp.flags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                wantIme = false // show() 的自动拉键盘三连作废（用户已切换意图）
            }
        } else {
            lp.flags = lp.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv()
        }
        if (lp.height == target) {
            runCatching { wm?.updateViewLayout(p, lp) }
            return
        }
        lp.height = target
        runCatching { wm?.updateViewLayout(p, lp) }
    }

    /** scrim 拦截评估（2026-10-25 collector_380a1bbb「只要不是处于软键盘展开
     *  的编辑状态，就都要允许背后操作」）：拦截仅剩「IME 展开（编辑中）」一个
     *  来源——「浮起/全屏恒有蒙层」的形态联动（2026-10-24 collector_463d6630）
     *  被本条推翻；贴底最小化恒透（其存在意义就是放开背后操作）。所有状态
     *  切换点（show/fullscreen/minimized）统一走这里，键盘弹收的翻转由
     *  build() 的 insetsListener 驱动。 */
    private fun evalScrim() = applyScrim(imeVisible && !minimized)

    /** scrim 显隐与触摸通断（enabled=true = 45% 遮罩 + 拦截点击，false = 透明
     *  + 触摸直达底下原应用）。⚠️ 不 removeView 重挂：同 type overlay 按
     *  addView 顺序排 Z（show 注释的窗口对顺序坑），常驻挂窗只切 alpha +
     *  FLAG_NOT_TOUCHABLE 最稳——透明且不接触摸 = 零视觉零交互
     *  （SurfaceFlinger 一个透明层，开销可忽略）。无蒙层态的关闭路径不依赖
     *  scrim：面板空白点击（__collectorShrink 分层收缩）/ drag handle 下拉 /
     *  返回键。未挂窗时只改 lp 与 alpha——addView 时自然生效。 */
    private fun applyScrim(enabled: Boolean) {
        val s = scrim ?: return
        val lp = s.layoutParams as android.view.WindowManager.LayoutParams
        val notTouchable = if (enabled) 0 else WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        val flags =
            (lp.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE.inv()) or notTouchable
        if (flags != lp.flags) {
            lp.flags = flags
            if (s.parent != null) runCatching { wm?.updateViewLayout(s, lp) }
        }
        if (s.parent != null) {
            s.animate().cancel()
            s.animate().alpha(if (enabled) 1f else 0f).setDuration(150).start()
        } else {
            s.alpha = if (enabled) 1f else 0f
        }
    }

    /** 贴底最小化 ↔ 浮起（2026-10-24 collector_463d6630「拉下来 sheet 落到最
     *  底部（没有消失）蒙层取消放开操作；聚焦又加蒙层」）：
     *  - 最小化：窗口缩成底部小条（minimizedHeight）+ 蒙层撤底（evalScrim
     *    恒透）+ NOT_FOCUSABLE——窗口失焦系统必收 IME（选图态同款），输入
     *    焦点随触摸还给底下应用（用户可在原应用里打字）；小条本身仍可点
     *    （NOT_FOCUSABLE 不挡触摸），前端小条点击经桥拉回。
     *  - 拉回：恢复 340dp 高/窗口焦点 + 显式拉键盘——requestFocus 与
     *    showSoftInput 都在手势链外（桥 post 异步），show() 同款显式请求 +
     *    重试配方（SHOW_IMPLICIT 会被非手势来源拒，flags=0 只看窗口焦点）。
     *    前端恢复渲染后聚焦编辑器（DOM focus），键盘输入才有落点；蒙层按
     *    IME 可见性评估（键盘弹起才恢复拦截，collector_380a1bbb）。 */
    fun setPanelMinimized(min: Boolean, mid: Boolean = false) {
        val p = panel ?: return
        if (min == minimized) return
        minimized = min
        // 最小化恒透（!minimized = false）；拉回按 IME 真实态——显式拉键盘
        // （150/600ms）弹起后 insets 翻转才恢复拦截
        evalScrim()
        val lp = p.layoutParams as android.view.WindowManager.LayoutParams
        val imm = service.getSystemService(Context.INPUT_METHOD_SERVICE)
            as android.view.inputmethod.InputMethodManager
        if (min) {
            lp.flags = lp.flags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
            lp.height = minimizedHeight()
            wantIme = false // show() 三连自动拉键盘作废——蒙层没了键盘还弹就穿帮
            // 贴底小条分界（2026-10-24 collector_8774855e「小条和底下内容混在
            // 一起」）：窗口级 elevation 阴影画在 WebView 视口外（CSS 投影会被
            // 窗口边界裁掉——窗口边界即面板边界，浮起态同款教训），浮起态清零
            p.elevation = density * 10
            runCatching { wm?.updateViewLayout(p, lp) }
            webView?.let { imm.hideSoftInputFromWindow(it.windowToken, 0) }
        } else {
            lp.flags = lp.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv()
            // 上拉中间档（2026-10-24 collector_8774855e「允许上拉到中间状态，
            // 也是最终状态」）：从小条上拉停在小条与浮起之间的中间高——蒙层/
            // 焦点/键盘同浮起（可输入），面板内容随视口自适应
            lp.height = if (mid) midHeight() else collapsedHeight()
            p.elevation = 0f
            runCatching { wm?.updateViewLayout(p, lp) }
            p.requestFocus()
            wantIme = true // 拉回后再次最小化/关闭（hide）时迟到的拉键盘作废
            for (d in longArrayOf(150, 600)) {
                service.handler.postDelayed({
                    if (!wantIme) return@postDelayed
                    webView?.let { imm.showSoftInput(it, 0) }
                }, d)
            }
        }
    }

    /** 中间档高度：小条与浮起之间——取「浮起高 − 小条高」（≈264dp）而非
     *  中点（≈208dp，2026-10-25 collector_925697af 实锤中点装不下完整内容
     *  行：编辑框保高后快捷栏被挤出可视区）。264dp 容得下头部+编辑框+快捷
     *  栏的整套自然高度。 */
    private fun midHeight(): Int = collapsedHeight() - minimizedHeight()

    private fun expandedHeight(): Int {
        val dm = android.content.res.Resources.getSystem().displayMetrics
        fun sysDim(name: String): Int {
            val id = service.resources.getIdentifier(name, "dimen", "android")
            return if (id > 0) service.resources.getDimensionPixelSize(id) else 0
        }
        return (dm.heightPixels - sysDim("status_bar_height") - sysDim("navigation_bar_height"))
            .coerceAtLeast((density * 340).toInt())
    }

    /** JS 桥：WebView 之外的能力。@JavascriptInterface 在 JS 桥线程执行——
     *  窗口/IME 操作回主线程。 */
    private inner class Bridge {
        @JavascriptInterface
        fun close() {
            service.handler.post { hide() }
        }

        /** 登录口令（浮层与主窗不同 origin，localStorage 不共享——主窗把它
         *  写进 cacheDir/token.txt，这里读给前端 seed 到浮层的 localStorage）。 */
        @JavascriptInterface
        fun getToken(): String? = IpcFlags.read(service, "token.txt")

        @JavascriptInterface
        fun getUiLanguage(): String? = IpcFlags.read(service, "ui-language.txt")

        /** 待插入截图（base64 / null）。 */
        @JavascriptInterface
        fun readScreenshot(): String? = try {
            val f = File(IpcFlags.rustDir(service), IpcFlags.PENDING_SCREENSHOT)
            if (f.exists()) android.util.Base64.encodeToString(f.readBytes(), android.util.Base64.NO_WRAP) else null
        } catch (_: Exception) {
            null
        }

        /** 待插入截图的截图时刻（epoch ms；0 = 无截图/无时间戳——前端据此
         *  只对「最近 1 分钟」的自动插入，旧图直接丢弃走相册选图）。 */
        @JavascriptInterface
        fun readScreenshotAt(): Long = try {
            File(IpcFlags.rustDir(service), IpcFlags.PENDING_SCREENSHOT_AT)
                .takeIf { it.exists() }?.readText()?.trim()?.toLongOrNull() ?: 0L
        } catch (_: Exception) {
            0L
        }

        /** 槽里这张图的 MediaStore id（0 = 无/旧版落盘无 id）——前端去重身份。
         *  ⚠️ 读侧契约：**先读本方法与 readScreenshotAt，最后读 readScreenshot
         *  字节**。写侧（FloatingBallService）先 rename png 再写两个 sidecar，
         *  所以「sidecar 新 + 字节旧」不可能出现，反序最多让刚截的图保守跳过，
         *  不会把旧图当新图（2026-11-11 collector_e1128a52）。 */
        @JavascriptInterface
        fun readScreenshotId(): Long = try {
            File(IpcFlags.rustDir(service), IpcFlags.PENDING_SCREENSHOT_ID)
                .takeIf { it.exists() }?.readText()?.trim()?.toLongOrNull() ?: 0L
        } catch (_: Exception) {
            0L
        }

        @JavascriptInterface
        fun consumeScreenshot() {
            try {
                val dir = IpcFlags.rustDir(service)
                File(dir, IpcFlags.PENDING_SCREENSHOT).delete()
                File(dir, IpcFlags.PENDING_SCREENSHOT_AT).delete()
                File(dir, IpcFlags.PENDING_SCREENSHOT_ID).delete()
                File(dir, IpcFlags.PENDING_SCREENSHOT + ".tmp").delete()
            } catch (_: Exception) {
            }
        }

        /** 系统剪贴板内容的 copy 时刻（epoch ms；-1 = 无记录）——浮层剪贴板
         *  链接自动粘贴的 1 分钟时间窗 + 同链接重新 copy 豁免用（与主窗
         *  MainActivity __collectorClip.ts() 同源，collector_ea5c83e4）。
         *  ClipDescription.timestamp 需 API 26+（minSdk 24，低版本 -1 =
         *  无信息，前端放行保持旧行为）。 */
        @JavascriptInterface
        fun clipboardTs(): Long {
            return try {
                if (Build.VERSION.SDK_INT < 26) -1L
                else {
                    val cm = service.getSystemService(Context.CLIPBOARD_SERVICE)
                        as android.content.ClipboardManager
                    val ts = cm.primaryClipDescription?.timestamp
                    if (ts != null && ts > 0) ts else -1L
                }
            } catch (_: Exception) {
                -1L
            }
        }

        /** 系统剪贴板文本（浮层长按「粘贴」菜单用，2026-10-24 collector_767109b9
         *  子项③：浮层 WebView 的原生长按 ActionMode 工具栏在部分 ROM（ColorOS
         *  真机）对 overlay 窗口不显示——ContextThemeWrapper 修的是工具栏构建
         *  崩溃，弹出（PopupWindow 子窗）仍被拦，前端 contextmenu 自建「粘贴」
         *  菜单替代，文本经本桥读）。面板窗口持焦点时应用拥有系统输入焦点
         *  （IME 能挂到本窗即是窗口已聚焦的证明），后台剪贴板限制不触发。
         *  空串 = 无文本/读取受限（前端回落浏览器 API 或提示无内容）。 */
        @JavascriptInterface
        fun clipboardText(): String {
            return try {
                val cm = service.getSystemService(Context.CLIPBOARD_SERVICE)
                    as android.content.ClipboardManager
                val clip = cm.primaryClip
                if (clip == null || clip.itemCount == 0) ""
                else clip.getItemAt(0).coerceToText(service)?.toString() ?: ""
            } catch (_: Exception) {
                ""
            }
        }

        /** 系统剪贴板图片（base64 / null）——浮层打开时自动粘贴用（2026-11-04
         *  collector_b4e988c3「保存的微信图片没有自动粘贴」）：微信/浏览器长按
         *  「复制」进剪贴板的图（ClipData URI item，MIME 为 image 斜杠星前缀——
         *  ⚠️ 勿在注释里写字面 image 斜杠星：Kotlin 块注释可嵌套，星斜杠会被
         *  当成新注释层吞掉后续代码）。只认真 URI 图 item（item.uri 原始值——
         *  coerce 系会把文本也折算成 URI 造成误贴）；文本/链接剪贴板返回 null
         *  （前端各走各的链路）。时间窗共用 clipboardTs（ClipDescription.timestamp
         *  不分内容类型，前端统一 1 分钟窗）。 */
        @JavascriptInterface
        fun clipboardImage(): String? {
            return try {
                val cm = service.getSystemService(Context.CLIPBOARD_SERVICE)
                    as android.content.ClipboardManager
                val clip = cm.primaryClip ?: return null
                if (clip.itemCount == 0) return null
                val uri = clip.getItemAt(0).uri ?: return null
                val mime = service.contentResolver.getType(uri) ?: return null
                if (!mime.startsWith("image/")) return null
                val bytes = service.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: return null
                android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
            } catch (_: Exception) {
                null
            }
        }

        /** 相册列表（JSON：[{id,ts}] 按入库时间倒序，限 300 张）——浮层自建
         *  选图网格的数据源（缩略图/原图走 MediaHandler 的 HTTP 通道），也是
         *  「相册最新一张刚保存就自动粘贴」的查询口。
         *  ts = **真实拍摄/保存时刻，单位秒**（三列归一成毫秒后取最小再折回秒，
         *  见 IpcFlags.normMs；与改动前 DATE_ADDED 秒的口径一致——前端两处消费
         *  都按 `ts * 1000` 判窗口，2026-11-11 collector_e1128a52 实测踩过毫秒
         *  直出导致「相册最新一张被无条件当刚保存自动贴」）——旧图重进媒体库时
         *  DATE_ADDED 会刷新成现在，单看它会把以前的图当「刚保存」自动贴；
         *  拍摄/修改时刻跟文件本体走。ts=0 = 时刻未知（消费侧不放行）。
         *  排序仍按 DATE_ADDED（网格/首行「最新」的用户预期）。
         *  无照片权限返回 {"error":"perm"}——⚠️ 必须显式预检：Android 14+
         *  未授权时 query MediaStore 常不抛 SecurityException 而是返回空
         *  cursor，catch 不到（真机「没权限却显示空网格/相册为空」）。 */
        @JavascriptInterface
        fun queryImages(): String {
            val perm = if (Build.VERSION.SDK_INT >= 33)
                android.Manifest.permission.READ_MEDIA_IMAGES
            else
                @Suppress("DEPRECATION")
                android.Manifest.permission.READ_EXTERNAL_STORAGE
            if (service.checkSelfPermission(perm) !=
                android.content.pm.PackageManager.PERMISSION_GRANTED
            ) return "{\"error\":\"perm\"}"
            return try {
                val sb = StringBuilder("[")
                service.contentResolver.query(
                    MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                    arrayOf(
                        MediaStore.Images.Media._ID,
                        MediaStore.Images.Media.DATE_ADDED,
                        MediaStore.Images.Media.DATE_TAKEN,
                        MediaStore.Images.Media.DATE_MODIFIED
                    ),
                    null, null,
                    "${MediaStore.Images.Media.DATE_ADDED} DESC"
                )?.use { c ->
                    var n = 0
                    while (c.moveToNext() && n < 300) {
                        var ts = IpcFlags.normMs(c.getLong(1))
                        val taken = IpcFlags.normMs(c.getLong(2))
                        val modified = IpcFlags.normMs(c.getLong(3))
                        if (taken > 0) ts = if (ts > 0) minOf(ts, taken) else taken
                        if (modified > 0) ts = if (ts > 0) minOf(ts, modified) else modified
                        // ts=0（三列全不可解析）= 时刻未知：消费侧按「不新鲜」
                        // 处理，绝不把它当刚保存的图自动贴。毫秒折秒（前端按
                        // 秒 ×1000 判窗口——口径见方法注释）
                        val tsSec = if (ts > 0) ts / 1000 else 0
                        if (n++ > 0) sb.append(',')
                        sb.append("{\"id\":").append(c.getLong(0))
                            .append(",\"ts\":").append(tsSec).append('}')
                    }
                }
                sb.append(']').toString()
            } catch (_: SecurityException) {
                "{\"error\":\"perm\"}"
            } catch (_: Exception) {
                "[]"
            }
        }

        /** 跨窗保存移交（2026-09-27「用户感受必须本地优先」；2026-10-29 拆
         *  进程后改文件 IPC collector_e1d65773）：浮层保存把条目 JSON 移交
         *  主窗 transact（单写：主窗乐观缓存显示，服务端只收到一次 update）。
         *  返回是否可送达——主窗不健在（被杀/回收/还没过密码门）时：整包落
         *  cross-save 存档等主窗收养（图片 blob 困死浮层 IndexedDB 的根治
         *  ——2026-09-27 两条 img-pending 永久滞留的兜底分支缺图所致），前端
         *  照旧 SDK 队列兜底条目。
         *
         *  ⚠️ 本 Service 已拆到 :ball 独立进程（耗电整改）：原
         *  MainActivity.hasMainTarget()/pushCrossSave() 的进程内静态实例直调
         *  恒为空，送达判定改读 main-ready.flag（跨进程就绪信号），移交改
         *  「整包落存档 + 写 CROSS_SAVE_NOW 唤醒信号」——主进程 MainActivity
         *  ipcPoll 读删信号后派 JS 事件，前端立刻 drain_cross_saves 收养。
         *  几 MB 的图片 base64 不进信号文件（1s 轮询不读大文件），字节统一
         *  走 Rust 的读删通道。代价：主窗回显从「毫秒级」变成「~1s 级」
         *  （多一跳轮询），功能不丢。 */
        @JavascriptInterface
        fun savedItem(json: String): Boolean {
            val ready = IpcFlags.mainReady(service)
            // 无论能否送达都先落存档：主窗收养（挂载/回前台/30s 常态扫）
            // 按直写 `.ok` 标记分流——已上网走仅本地补丁（立即可见、不回写
            // 服务端），未上网走 transact 交付；只会被 drain 消费一次
            IpcFlags.stashCrossSave(service, json)
            if (ready) IpcFlags.writeFlag(service, IpcFlags.CROSS_SAVE_NOW, "1")
            // 原生直写（2026-12-01 collector_c0283c8e「悬浮层建条目后写滞留
            // 本地 ~11 分钟」根治）：存档落盘后立刻从原生侧把条目 POST 上网。
            // 主窗不在/被冻时没人收养（cross-save 只等主窗打开），浮层 WebView
            // 收起面板后随即冻结、自己的 SDK 写队列也不再 drain——从前只能等
            // 用户下次打开 App。:ball 是前台进程，保存动作刚发生此刻线程必能
            // 跑；服务端 update = upsert，与主窗收养同一条写，幂等。详见
            // CrossSaveWriter 类注释（含不删存档/图片交主窗的取舍）。
            CrossSaveWriter.kick(service, "overlay-save")
            // 跨进程接力（:notice 常驻前台服务）：万一 :ball 随面板收起被冻，
            // 由不冻的 :notice 进程把同一份存档发出去（事件驱动，非轮询）。
            // 只在该服务有资格常驻时唤醒——通知开关关了的用户不为了这条写
            // 拉一个前台服务出来（原生直写仍在跑，兜底不退化）；Android 12+
            // 后台 startForegroundService 受限，失败即静默。
            try {
                if (NoticeWatchService.entitled(service)) NoticeWatchService.kickDrainCrossSaves(service)
            } catch (_: Exception) {
            }
            return ready
        }

        /** 最近一次原生直写结果（读删）：overlay 启动时取走并 logDiag 到
         *  deviceLog（`cross-save-native` kind），失败归因不用再连 adb。 */
        @JavascriptInterface
        fun readDrainStatus(): String? = CrossSaveWriter.consumeStatus(service)

        /** 浮层「直派项目」任务移交（2026-12-22 collector_da47a8b9「浮层 sheet 点击
         *  派发后怎么一直等着呀，不是说了要乐观更新嘛」）：前端点保存即收，把
         *  「占位写 → 派发 → 终态 / 回滚」整条联网序列打包成任务书交过来。
         *  **先落盘再调度**（任务书在 cacheDir/overlay-dispatch/，带阶段标记与跨进程
         *  锁）——浮层 WebView 随面板收起即冻结，这些请求在 JS 里发不完；旧版让
         *  sheet 停在「派发中」等三趟网络（真机 8.8 秒），终态写照样丢。
         *  返回 true = 已落盘接手；false = 没落盘（前端保留编辑器 / 走 JS 孪生实现）。
         *  执行与取证见 OverlayDispatcher 类注释。 */
        @JavascriptInterface
        fun dispatchItem(json: String): Boolean {
            val ok = OverlayDispatcher.stash(service, json)
            if (ok) {
                OverlayDispatcher.kick(service, "overlay-dispatch")
                // :notice 接力同款（见 savedItem）：万一 :ball 随面板收起被冻
                try {
                    if (NoticeWatchService.entitled(service)) NoticeWatchService.kickDrainCrossSaves(service)
                } catch (_: Exception) {
                }
            }
            return ok
        }

        /** 最近一条直派任务的终态（读删）：浮层每次开面板取走并 logDiag 到
         *  deviceLog（`overlay-dispatch` kind）——派发在后台线程跑，成败只能靠
         *  这条留痕。 */
        @JavascriptInterface
        fun readDispatchStatus(): String? = OverlayDispatcher.consumeStatus(service)

        /** 发起照片权限申请（前端收到 queryImages 的 perm 错误后自动调）。
         *  ⚠️ 权限对话框是系统 Activity，Z 序低于本 overlay——必须先收浮层，
         *  否则对话框被 scrim 盖住没法点（FileChooserActivity 同款教训）。
         *  走 MainActivity（singleTask，onNewIntent/onResume 读 extra 弹
         *  requestPermissions）；用户授完权回原应用再点球即正常选图。 */
        @JavascriptInterface
        fun requestImagesPerm() {
            service.handler.post {
                hide()
                try {
                    val i = Intent(service, MainActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        .putExtra("reqImgPerm", true)
                    service.startActivity(i)
                } catch (_: Exception) {
                }
            }
        }

        /** 收/拉软键盘（展开选图网格时收键盘腾空间；选中插图后尽力拉回；浮层
         *  首开/面板显示事件的页面侧补拉）。浮层窗口持有焦点，imm 直控面板
         *  WebView。拉改显式 flags=0 + 短重试（2026-10-25 collector_1f635626）：
         *  桥 post 在手势链外，SHOW_IMPLICIT 允许 IME 拒绝非手势来源的请求
         *  （选图恢复/首开补拉全被无声拒过）；冷启动窗口焦点刚挂也可能晚到，
         *  3 拍内成功即止（幂等）。收侧不变。 */
        @JavascriptInterface
        fun keyboard(visible: Boolean) {
            service.handler.post {
                val imm = service.getSystemService(Context.INPUT_METHOD_SERVICE)
                    as android.view.inputmethod.InputMethodManager
                val w = webView ?: return@post
                if (visible) {
                    var shown = false
                    for (d in longArrayOf(0, 350, 900)) {
                        service.handler.postDelayed({
                            if (shown) return@postDelayed
                            if (imm.showSoftInput(w, 0)) shown = true
                        }, d)
                    }
                } else imm.hideSoftInputFromWindow(w.windowToken, 0)
            }
        }

        /** 选图网格全屏切换（见 setPanelFullscreen）：展开 = 面板撑满屏
         *  （编辑框贴顶 + 网格占满），收起回底部面板。keepFocus = 全屏
         *  「编辑」态（2026-10-22）：只加高不失焦，IME 保持可用。 */
        @JavascriptInterface
        fun panelFullscreen(full: Boolean, keepFocus: Boolean) {
            service.handler.post { setPanelFullscreen(full, keepFocus) }
        }

        /** 贴底最小化切换（2026-10-24 collector_463d6630，见 setPanelMinimized）：
         *  true = 面板缩底部小条 + 蒙层撤 + 放开背后应用；false = 拉回浮起态
         *  （恢复蒙层/高度/焦点并显式拉键盘），mid = 拉到中间档高度（同日
         *  collector_8774855e「上拉到中间状态也是最终状态」）。 */
        @JavascriptInterface
        fun panelMinimized(min: Boolean, mid: Boolean) {
            service.handler.post { setPanelMinimized(min, mid) }
        }
    }

    /** MediaStore 图片的 AssetLoader 通道（浮层自建选图，2026-09-26 替代
     *  FileChooserActivity 方案——系统选择器是 Activity，overlay 的 Z 序
     *  高于一切 Activity：要么被浮层盖住没法点、要么先收浮层（切换感 +
     *  恢复竞态一堆坑）。自建网格缩略图/原图都走 WebView 自己的 HTTP 栈
     *  （shouldInterceptRequest 后台线程，大 IO 不卡 UI），浏览器天然管
     *  懒加载与缓存，JS 桥零 base64 搬运：
     *  - /thumb/<id>：256px JPEG 缩略图（loadThumbnail；API<29 走废弃的
     *    getThumbnail MiniKind）
     *  - /full/<id>：原图流直透
     *  查不到/无权限（部分照片授权未含此图）返回 null = WebView 404。 */
    private class MediaHandler(
        private val ctx: Context,
        private val thumb: Boolean
    ) : WebViewAssetLoader.PathHandler {
        /** 本版 androidx.webkit 的回调签名：handle(path)——path 是完整 URL
         *  路径（"/thumb/123"），取末段数字即 MediaStore id。 */
        override fun handle(path: String): WebResourceResponse? {
            val id = path.substringAfterLast('/').toLongOrNull() ?: return null
            return try {
                val uri = ContentUris.withAppendedId(
                    MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id
                )
                if (thumb) {
                    // 缩略图（2026-09-27 三轮定案）：loadThumbnail 走系统缓存最快，
                    // 但 Size 只是上限——实际返回 256/512 档小图；**格子显示尺寸
                    // 必须小于返回档位**才不糊（4 列横屏格子 573px > 512 = 糊的根因，
                    // 改 5 列后 472px < 512 ✓）。target 要 512 起步（density×160 与
                    // 512 取大），JPEG 85。解码在 AssetLoader 后备线程不卡 UI；
                    // 网格懒加载 + 浏览器缓存，无自解码全图开销
                    val target = (ctx.resources.displayMetrics.density * 160)
                        .toInt().coerceAtLeast(512)
                    val bm = if (Build.VERSION.SDK_INT >= 29)
                        ctx.contentResolver.loadThumbnail(uri, android.util.Size(target, target), null)
                    else
                        @Suppress("DEPRECATION")
                        MediaStore.Images.Thumbnails.getThumbnail(
                            ctx.contentResolver, id,
                            MediaStore.Images.Thumbnails.MINI_KIND, null
                        ) ?: return null
                    val out = ByteArrayOutputStream()
                    bm.compress(Bitmap.CompressFormat.JPEG, 85, out)
                    WebResourceResponse("image/jpeg", null, ByteArrayInputStream(out.toByteArray()))
                } else {
                    val ins = ctx.contentResolver.openInputStream(uri) ?: return null
                    WebResourceResponse("image/jpeg", null, ins)
                }
            } catch (_: Exception) {
                null
            }
        }
    }

    /** Service onDestroy 时彻底释放（WebView 持有原生资源，不能只 removeView）。 */
    fun destroy() {
        panel?.let { runCatching { wm?.removeView(it) } }
        scrim?.let { runCatching { wm?.removeView(it) } }
        webView?.destroy()
        panel = null
        scrim = null
        webView = null
    }
}
