package pro.instantdb.collector

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 浮层保存的原生直写（2026-12-01 collector_c0283c8e「Android 悬浮层建条目后
 * 写滞留本地 ~11 分钟才上服务端」根治）。
 *
 * ## 修的是什么
 * 浮层（#/overlay）是 :ball 独立进程里的纯 WebView，没有 Tauri internals，
 * 保存走 JS SDK 路径。原设计把条目整体移交主窗 transact：主窗不健在时落
 * cross-save 存档，**等主窗下次打开收养**（drain_cross_saves）。主窗没开 =
 * 没人收养——条目只能躺在手机上，实测 11 分钟后用户打开 App 才上网；而
 * 浮层 WebView 收起面板后随即被冻结（renderer/进程冻结），自己的 SDK 写
 * 队列也不会再 drain。
 *
 * ## 怎么修
 * 「写通道交前台服务接力」：保存当时就从原生侧（:ball 前台进程，不依赖
 * WebView）把 cross-save 存档里的条目 POST 到 `/v1/mutate`。服务端 update
 * = upsert 语义（见 unified-service mutate.ts），与主窗收养走同一条写，
 * 幂等——主窗随后收养重复发一次也无害。
 *
 * 触发是事件驱动的（保存 / :ball 服务创建 / :notice 跨进程唤醒），无轮询；
 * 失败只在 30s 内做有界退避重试（3 次），再失败原样留在存档里等主窗。
 *
 * ## 两个刻意的取舍
 * - **不删 cross-save 存档**：图片 base64 要等主窗收养后入主窗 IndexedDB、
 *   由主窗 outbox 上传换 URL（浮层 origin 的 IndexedDB 主窗读不到）；更关键
 *   的是**主窗回前台的即时可见性**也靠收养存档做本地补丁（2026-12-13
 *   collector_e8d1d474：直写成功即删无图存档曾让收养通道整个失效，只剩
 *   Rust WS 一条腿，主窗后台冻结期 WS 僵尸 = 打开 App 要等 ~1 分钟才看到）。
 *   直写成功写伴生 `<name>.ok` 标记——主窗收养据此走「仅本地补丁不上网」，
 *   绝不回滚别端在收养前写入的新状态。已发过的文件按「文件名+大小+mtime」
 *   指纹记账跳过，不重复发。
 * - **端点 = 浮层同款国内中转**：浮层强制 relay（web/src/lib/relay.ts 的
 *   OVERLAY_ENTRY → relayApiUrl = `${RELAY_API}/rtdb`），直连 CF 在移动网络
 *   会被 RST；凭据链（refresh → app-ticket）与数据写都走这条。
 *
 * ## 凭据
 * token.txt 是主窗登录后导出的 platform-auth JSON（含 refreshToken/uid/
 * appId，见 platform-auth.exportAuthToNative），本进程直接读；refresh 换
 * platformToken，再换 app 数据票（11h 缓存，按 uid+appId 分键）。全程不
 * 依赖主窗/通知服务存活。
 */
object CrossSaveWriter {
    private const val TAG = "CrossSaveWrite"
    private const val PREFS = "cross_save_writer"
    private const val K_SENT = "sent"
    private const val K_STATUS = "cross-save-drain.status"
    /** 中转数据面基址（= web relay.ts 的 `RELAY_API + "/rtdb"`，浮层恒走中转）。 */
    private const val RELAY_BASE = "https://47.103.138.66/rtdb"
    private const val DEFAULT_APP = "unified-collector"
    /** 数据票缓存时长（对齐 NoticeWatchService：app-ticket TTL 11h）。 */
    private const val TICKET_TTL_MS = 11 * 3600_000L
    /** 已发指纹上限（防 prefs 无界增长；正常远达不到）。 */
    private const val SENT_CAP = 48
    /** 有界退避重试（毫秒）：保存是事件，失败在 30s 窗口内最多再试两次。 */
    private val RETRY_DELAYS = longArrayOf(0L, 8_000L, 25_000L)

    private val pending = AtomicBoolean(false)
    /** drain 进行中又来的 kick：记一笔，跑完再补一轮（重试睡窗内新存档不丢）。 */
    private val again = AtomicBoolean(false)
    @Volatile private var exec: ScheduledExecutorService? = null

    private fun scheduler(): ScheduledExecutorService = synchronized(this) {
        exec ?: Executors.newSingleThreadScheduledExecutor { r ->
            Thread(r, "cross-save-write").apply { isDaemon = true }
        }.also { exec = it }
    }

    /** 事件入口（保存 / 服务创建 / :notice 唤醒）：合并并发调用，一次 drain。 */
    fun kick(ctx: Context, source: String) {
        if (!pending.compareAndSet(false, true)) {
            again.set(true)
            return
        }
        val app = ctx.applicationContext
        scheduler().execute {
            try {
                // 浮层直派任务同批接力（2026-12-22 collector_da47a8b9）：各处 kick（移交 /
                // 服务创建 / :notice 唤醒）顺带叫醒 OverlayDispatcher——它有自己的线程，
                // 不占本对象的存档直写。
                OverlayDispatcher.kick(app, "$source→dispatch")
                drainWithRetry(app, source)
            } catch (e: Exception) {
                Log.w(TAG, "drain crash($source): ${e.javaClass.simpleName}: ${e.message}")
            } finally {
                pending.set(false)
                if (again.compareAndSet(true, false)) kick(app, "$source+rerun")
            }
        }
    }

    private fun drainWithRetry(ctx: Context, source: String) {
        var last: Outcome? = null
        for ((i, delay) in RETRY_DELAYS.withIndex()) {
            if (delay > 0) {
                try {
                    Thread.sleep(delay)
                } catch (_: InterruptedException) {
                    return
                }
            }
            val o = drainOnce(ctx, source)
            last = o
            // 没有可发/全成功/凭据缺失（30s 内重试无意义）→ 不再重试
            if (o.failed == 0 || o.authMissing) break
            if (i == RETRY_DELAYS.lastIndex) break
        }
        // 只有真尝试过（有发送/失败/凭据缺失）才落状态——空扫不写噪声
        last?.let { o ->
            if (o.sent > 0 || o.failed > 0 || o.authMissing) writeStatus(ctx, source, o)
        }
    }

    private data class Outcome(
        val sent: Int,
        val failed: Int,
        val authMissing: Boolean,
        val sentIds: List<String>,
        val lastError: String?,
    )

    private fun drainOnce(ctx: Context, source: String): Outcome {
        val dir = File(IpcFlags.rustDir(ctx), IpcFlags.CROSS_SAVE_DIR)
        val files = try {
            dir.listFiles { f -> f.isFile && f.name.endsWith(".json") }?.sortedBy { it.name }.orEmpty()
        } catch (_: Exception) {
            emptyList()
        }
        if (files.isEmpty()) return Outcome(0, 0, false, emptyList(), null)

        val auth = readAuth(ctx) ?: run {
            Log.w(TAG, "no auth token.txt —— 存档留待主窗收养（$source）")
            return Outcome(0, files.size, true, emptyList(), "no-auth")
        }
        var ticket = acquireTicket(ctx, auth) ?: run {
            Log.w(TAG, "ticket chain failed —— 存档留待主窗收养（$source）")
            return Outcome(0, files.size, true, emptyList(), "ticket-failed")
        }

        val sentPrint = readSent(ctx).toMutableList()
        val sentIds = ArrayList<String>()
        var sent = 0
        var failed = 0
        var lastError: String? = null

        for (f in files) {
            val print = printOf(f)
            if (sentPrint.contains(print)) continue // 本进程已发过（主窗未收养前存档仍在）
            val payload = try {
                JSONObject(f.readText())
            } catch (_: Exception) {
                continue // 坏档（半写/已被主窗删）跳过
            }
            val id = payload.optString("id", "")
            if (id.isEmpty()) continue
            // 浮层直派任务的收养存档（与 QuickPanel.Bridge.dispatchItem 的任务书同批
            // 落盘，2026-12-22 collector_da47a8b9）：派发状态由 OverlayDispatcher 独占
            // 写——这里整包直写会把它随后落地的终态（会话 key / router 留痕）洗回
            // 占位态，且带 createdAt 的整包本来也会被服务端重放挡板降级成只剩内容。
            // 存档只留给主窗收养（显示补丁 + 内容交付，见 use-cross-save.ts）。
            if (payload.has("dispatch")) continue
            // 与 use-cross-save.ts 的 adoptItem 同口径：id 走 op 定位，images
            // 是图片字节（要主窗入库上传），两者都不进 items 的 data。
            val fields = JSONObject(payload.toString())
            fields.remove("id")
            fields.remove("images")
            // 编辑 / 召回已有条目的 metadata 补丁（web lib/meta-patch，2026-12-23）：
            // 补丁要由能读服务端最新行的一侧套用（主窗收养时入待发箱）——整列照抄
            // 进 data 等于拿浮层的旧副本洗掉路由器 / Agent 写的领取键，而且它也
            // 不是条目列。原生直写只送内容字段。
            fields.remove("metaPatch")

            val op = JSONObject()
                .put("op", "update")
                .put("entity", "items")
                .put("id", id)
                .put("data", fields)
            val body = JSONObject()
                .put("ops", JSONArray().put(op))
                .put("label", "overlay-native-drain")

            var (code, text) = http(
                "POST", "${auth.base}/v1/mutate", body.toString(),
                mapOf(
                    "X-App-Id" to auth.appId,
                    "Authorization" to "Bearer $ticket",
                    "Content-Type" to "application/json",
                )
            )
            if (code == 401 || code == 403) {
                // 票被提前作废/服务端轮换：清缓存换一张再试一次
                clearTicket(ctx, auth)
                val fresh = acquireTicket(ctx, auth, forceRefresh = true)
                if (fresh != null) {
                    ticket = fresh
                    val r = http(
                        "POST", "${auth.base}/v1/mutate", body.toString(),
                        mapOf(
                            "X-App-Id" to auth.appId,
                            "Authorization" to "Bearer $ticket",
                            "Content-Type" to "application/json",
                        )
                    )
                    code = r.first
                    text = r.second
                }
            }
            if (code in 200..299) {
                sent++
                sentIds += id
                // 直写成功也**不删存档**、照记指纹（2026-12-13 collector_e8d1d474
                // 「浮层 sheet 保存后主窗过 ~1 分钟才看到」根治）：主窗回前台时
                // 的即时可见性靠收养存档做本地补丁——此前无图存档直写成功即删，
                // 主窗收养通道整个失效，唯一可见性路径只剩「服务端 diff → Rust
                // WS → rt-data」，而主窗后台期间进程被冻/网络被切 = Rust WS
                // 僵尸（diff 到不了、回前台 rt_get 拉到的也是旧缓存），要等
                // do-silence 30s ticker 判死 + 重连 + resubscribe 才可见。
                // 「已上网」事实改由伴生 `.ok` 标记传达——主窗收养时据此走
                // 仅本地补丁（不上网，绝不回滚别端在收养前写入的新状态）。
                // 指纹防的是本进程/兜底进程对同一文件的重复 POST。
                sentPrint += print
                try {
                    File(dir, "${f.name}.ok").writeText(System.currentTimeMillis().toString())
                } catch (_: Exception) {
                }
            } else {
                failed++
                lastError = "HTTP $code ${text.take(120)}"
                Log.w(TAG, "mutate $id failed: $lastError")
                if (code == 401 || code == 403) break // 票问题，后续必然同败
            }
        }
        writeSent(ctx, sentPrint)
        if (sent > 0) {
            Log.i(TAG, "已直写上网 $sent 条（$source）：${sentIds.joinToString(",")}")
        }
        return Outcome(sent, failed, false, sentIds, lastError)
    }

    // ── 凭据链（OverlayDispatcher 复用：internal）─────────────────────────

    internal class Auth(
        val refreshToken: String,
        val platformToken: String,
        val tokenExp: Long,
        val uid: String,
        val appId: String,
        val base: String,
    )

    internal fun readAuth(ctx: Context): Auth? {
        val raw = IpcFlags.read(ctx, "token.txt") ?: return null
        return try {
            val j = JSONObject(raw)
            val uid = j.optString("uid", "")
            val rt = j.optString("refreshToken", "")
            if (uid.isEmpty() || rt.isEmpty()) return null
            val appRaw = j.optString("appId", "")
            val appId = if (appRaw.matches(Regex("^[a-z][a-z0-9-]{0,31}$"))) appRaw else DEFAULT_APP
            val base = j.optString("base", "").ifEmpty { RELAY_BASE }
            Auth(
                refreshToken = rt,
                platformToken = j.optString("platformToken", ""),
                tokenExp = j.optLong("tokenExp", 0L),
                uid = uid,
                appId = appId,
                base = base,
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun ticketKey(a: Auth) = "ticket:${a.uid}:${a.appId}:${a.base}"

    internal fun clearTicket(ctx: Context, a: Auth) {
        try {
            prefs(ctx).edit().remove(ticketKey(a)).remove(ticketKey(a) + ":exp").apply()
        } catch (_: Exception) {
        }
    }

    /** 平台票 → app 数据票（11h 缓存；401 时 forceRefresh 换新平台票）。 */
    internal fun acquireTicket(ctx: Context, a: Auth, forceRefresh: Boolean = false): String? {
        val key = ticketKey(a)
        if (!forceRefresh) {
            val p = prefs(ctx)
            val cached = p.getString(key, null)
            val exp = p.getLong("$key:exp", 0L)
            if (cached != null && exp > System.currentTimeMillis() + 60_000) return cached
        }
        val pt = platformToken(ctx, a, forceRefresh) ?: return null
        val (code, text) = http(
            "POST", "${a.base}/v1/platform/auth/app-ticket",
            JSONObject().put("appId", a.appId).toString(),
            mapOf("Authorization" to "Bearer $pt", "Content-Type" to "application/json")
        )
        if (code != 200) {
            Log.w(TAG, "app-ticket HTTP $code: ${text.take(120)}")
            return null
        }
        val tk = try {
            JSONObject(text).optString("ticket", "")
        } catch (_: Exception) {
            ""
        }
        if (tk.isEmpty()) return null
        try {
            prefs(ctx).edit()
                .putString(key, tk)
                .putLong("$key:exp", System.currentTimeMillis() + TICKET_TTL_MS)
                .apply()
        } catch (_: Exception) {
        }
        return tk
    }

    internal fun platformToken(ctx: Context, a: Auth, forceRefresh: Boolean): String? {
        if (!forceRefresh && a.platformToken.isNotEmpty() &&
            a.tokenExp > System.currentTimeMillis() + 60_000
        )
            return a.platformToken
        val (code, text) = http(
            "POST", "${a.base}/v1/platform/auth/refresh",
            JSONObject().put("refreshToken", a.refreshToken).toString(),
            mapOf("Content-Type" to "application/json")
        )
        if (code != 200) {
            Log.w(TAG, "refresh HTTP $code: ${text.take(120)}")
            return null
        }
        return try {
            JSONObject(text).optString("platformToken", "").ifEmpty { null }
        } catch (_: Exception) {
            null
        }
    }

    // ── 存档指纹 / 状态文件 ────────────────────────────────────────────────

    private fun printOf(f: File): String = "${f.name}:${f.length()}:${f.lastModified()}"

    private fun readSent(ctx: Context): List<String> {
        return try {
            val raw = prefs(ctx).getString(K_SENT, null) ?: return emptyList()
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { arr.optString(it, "").ifEmpty { null } }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun writeSent(ctx: Context, list: List<String>) {
        try {
            val kept = if (list.size > SENT_CAP) list.takeLast(SENT_CAP) else list
            prefs(ctx).edit().putString(K_SENT, JSONArray(kept).toString()).apply()
        } catch (_: Exception) {
        }
    }

    /** 最近一次 drain 结果（overlay 下次打开时读删并 logDiag，见 QuickPanel
     *  Bridge.readDrainStatus——deviceLog 归因用）。 */
    private fun writeStatus(ctx: Context, source: String, o: Outcome) {
        try {
            val j = JSONObject()
                .put("at", System.currentTimeMillis())
                .put("source", source)
                .put("sent", o.sent)
                .put("failed", o.failed)
                .put("authMissing", o.authMissing)
                .put("ids", JSONArray(o.sentIds))
            o.lastError?.let { j.put("error", it) }
            IpcFlags.writeFlag(ctx, K_STATUS, j.toString())
        } catch (_: Exception) {
        }
    }

    /** 读删 drain 状态（overlay 启动时消费，写 deviceLog）。 */
    fun consumeStatus(ctx: Context): String? {
        val raw = IpcFlags.read(ctx, K_STATUS) ?: return null
        IpcFlags.consume(ctx, K_STATUS)
        return raw
    }

    /** 以 app 数据票 POST（OverlayDispatcher 的读现值 / 多 op 写入用）：与
     *  drainOnce 的内联写同款——401/403 = 票被提前作废 / 服务端轮换，清缓存换
     *  一张再试一次。 */
    internal fun postAsApp(
        ctx: Context, a: Auth, ticket: String, path: String, body: String
    ): Pair<Int, String> {
        val url = "${a.base}$path"
        val headers = mapOf(
            "X-App-Id" to a.appId,
            "Authorization" to "Bearer $ticket",
            "Content-Type" to "application/json",
        )
        val (code, text) = http("POST", url, body, headers)
        if (code != 401 && code != 403) return code to text
        clearTicket(ctx, a)
        val fresh = acquireTicket(ctx, a, forceRefresh = true) ?: return code to text
        return http("POST", url, body, headers + ("Authorization" to "Bearer $fresh"))
    }

    // ── 极简 HTTP（与 NoticeWatchService 同款：陈旧连接掀掉重试一次） ──────

    private fun http(
        method: String, url: String, body: String?, headers: Map<String, String>
    ): Pair<Int, String> = try {
        httpOnce(method, url, body, headers)
    } catch (_: java.io.IOException) {
        httpOnce(method, url, body, headers)
    }

    /** 单次请求。readTimeout 可调：派发（gw → cchive-agent 的排队判定最长约
     *  25s）用长超时且**不走上面的盲重试**——请求发没发出去只有调用方分得清。 */
    internal fun httpOnce(
        method: String, url: String, body: String?, headers: Map<String, String>, readTimeout: Int = 10_000
    ): Pair<Int, String> {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = 10_000
        conn.readTimeout = readTimeout
        for ((k, v) in headers) conn.setRequestProperty(k, v)
        if (body != null) {
            conn.doOutput = true
            if (!headers.containsKey("Content-Type"))
                conn.setRequestProperty("Content-Type", "application/json")
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        }
        try {
            val code = conn.responseCode
            val raw = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = raw?.bufferedReader()?.use { it.readText() } ?: ""
            return code to text
        } catch (e: Exception) {
            runCatching { conn.disconnect() }
            throw e
        }
    }
}
