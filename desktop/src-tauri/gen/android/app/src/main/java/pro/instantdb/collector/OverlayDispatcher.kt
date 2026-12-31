package pro.instantdb.collector

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 浮层直派任务的单条执行器——**纯 JVM**（联网 / 阶段标记 / 时钟全部注入，无
 * Android 依赖），逻辑在 app/src/test 的 JUnit 里跑真：真机不在线时这是唯一能
 * 验证的层。Android 接线见同文件的 [OverlayDispatcher]。
 *
 * 序列与前端在途路径（share.ts dispatchProjectBatch）同序，三笔写入：
 *
 * 1. **占位写**：条目内容 + 已派发标记一起落库（接单端立刻查得到记录，条目不会
 *    以「无主可路由」的形态露面）。拆成**两段 op**——服务端重放挡板把「带
 *    createdAt / ownerUid 的 update」降级成只应用内容字段，状态段必须单独成 op
 *    才落得下（旧版整包写回，终态从未生效）。
 * 2. **派发**：gw /api/agent-dispatch。
 * 3. **终态**（回执的 key / where 合入 router 留痕与 agentDispatch）或**回滚**
 *    （条目回收集箱，带 directFailed 留痕，可重新指定项目）。
 *
 * 阶段标记落盘在任务书旁（`<任务书>.sent/.req/.ok/.fail`），进程被杀后按标记续跑：
 * 已发过派发请求却没记下结果的，**不重发**（可能已起会话，重发 = 同一任务两个
 * 会话），按失败回滚；连接阶段就没发出去的才允许重发。
 */
class OverlayDispatchJob(
    private val job: JSONObject,
    private val marks: Marks,
    private val net: Transport,
    private val now: () -> Long,
) {
    /** 阶段标记（落盘实现见 [OverlayDispatcher.FileMarks]；测试用内存实现）。 */
    interface Marks {
        fun has(name: String): Boolean
        fun read(name: String): String?
        fun write(name: String, text: String)
        fun remove(name: String)
        fun clear()
    }

    /** 联网面。网络层异常直接抛 [IOException]，由执行器决定重试还是回滚。 */
    interface Transport {
        /** 服务端现值；行不存在返回 null。 */
        fun readItem(id: String): JSONObject?

        /** 写入（原子多 op）；返回 HTTP 状态码，非 2xx 即未落地。 */
        fun mutate(ops: JSONArray, label: String): Int

        /** 派发；返回 HTTP 状态码 + 响应体。请求**确定**没发出去（连接阶段失败）
         *  抛 [NotSent]；发出去了但没拿到回执（读超时 / 中途断开）抛其他
         *  [IOException]。 */
        fun dispatch(args: JSONObject): Pair<Int, String>

        class NotSent(message: String) : IOException(message)
    }

    enum class Result {
        /** 已派出（拿到会话 key）。 */
        DISPATCHED,
        /** 排队受理（Mac 离线，上线后自动投递）。 */
        QUEUED,
        /** 派发失败，条目已回滚。 */
        FAILED,
        /** 任务太旧且从未占位：只保内容进收集箱，不派。 */
        EXPIRED,
        /** 条目已被别的通道派走 / 已归档已解决，任务作废。 */
        SUPERSEDED,
        /** 本轮没走完（网络抖动 / 最后一笔写没落地），下次 kick 续跑。 */
        RETRY,
    }

    data class Outcome(
        val result: Result,
        val key: String = "",
        val where: String = "",
        val reason: String = "",
    )

    private enum class State { ABSENT, OURS, OPEN, DISPATCHED, BLOCKED }

    fun run(): Outcome {
        val id = job.getString("id")
        val reason = job.optString("reason")
        val expired = now() - job.optLong("at", 0L) > TTL_MS
        // ① 新鲜读：以服务端现值为准——条目已被别的通道派走 / 已归档已解决就收手，
        //    绝不把推进过的状态洗回
        val state = classify(net.readItem(id), job)
        if (state == State.DISPATCHED || state == State.BLOCKED) {
            marks.clear()
            return Outcome(Result.SUPERSEDED)
        }
        // ② 续跑：上一轮已定终态，只差最后一笔写
        parse(marks.read(OK))?.let { return finish(it) }
        if (marks.has(FAIL)) return finish(null, marks.read(FAIL) ?: reason)
        // Only a gateway-bound desktop round may retry a lost response.
        val args = job.getJSONObject("args")
        val bound = args.optJSONObject("execution")?.optString("agent") == "codex" &&
            args.optJSONObject("assignment")?.optLong("reservedAt") == job.getLong("at")
        if (bound && (marks.has(REQ) || marks.has(SENT)) && (state != State.OURS || expired)) {
            marks.clear()
            return Outcome(Result.SUPERSEDED)
        }
        if (marks.has(REQ) && !bound) {
            marks.write(FAIL, reason)
            return finish(null, reason)
        }
        // ④ 占位写。「已占位」= 本任务写过且服务端行确实在；标记丢了但行已是本项目
        //    的占位态也算——否则过期分支只写内容，会留下「进行中却没有会话」的僵尸
        val sent = state == State.OURS || (marks.has(SENT) && state != State.ABSENT)
        if (!sent) {
            if (expired) {
                val ops = JSONArray().put(stateOp(id, job.getJSONObject("content")))
                if (net.mutate(ops, LABEL) !in 200..299) return Outcome(Result.RETRY)
                marks.clear()
                return Outcome(Result.EXPIRED, reason = reason)
            }
            val ops = JSONArray()
                .put(stateOp(id, job.getJSONObject("content")))
                .put(stateOp(id, job.getJSONObject("reserved")))
            if (net.mutate(ops, LABEL) !in 200..299) return Outcome(Result.RETRY)
            marks.write(SENT, "")
        } else if (expired) {
            // 占位已落库但迟迟没派出去：不留「进行中却没有会话」的僵尸
            marks.write(FAIL, reason)
            return finish(null, reason)
        }
        // ⑤ 派发：先落「请求已发」再发——之后的任何中断都按「可能已派出」处理
        marks.write(REQ, "")
        var code: Int
        var body: String
        try {
            val r = net.dispatch(job.getJSONObject("args"))
            code = r.first
            body = r.second
        } catch (e: Transport.NotSent) {
            marks.remove(REQ)
            return Outcome(Result.RETRY)
        } catch (e: IOException) {
            code = 0
            body = e.message ?: e.javaClass.simpleName
        }
        val data = receipt(code, body)
        if (data != null) {
            marks.write(OK, data.toString())
            return finish(data)
        }
        if (bound && (code == 0 || code >= 500)) return Outcome(Result.RETRY)
        val why = failure(code, body)
        marks.write(FAIL, why)
        return finish(null, why)
    }

    /** 终态 / 回滚的最后一笔写；落地才清标记（没落地下次续跑，写入幂等）。 */
    private fun finish(data: JSONObject?, reason: String = ""): Outcome {
        val id = job.getString("id")
        val patch = data?.let { finalState(it) } ?: JSONObject(job.getJSONObject("rollback").toString())
        if (data?.optBoolean("serverBinding") != true &&
            net.mutate(JSONArray().put(stateOp(id, patch)), LABEL) !in 200..299)
            return Outcome(Result.RETRY)
        marks.clear()
        return when {
            data == null -> Outcome(Result.FAILED, reason = reason)
            data.optBoolean("queued") -> Outcome(Result.QUEUED, where = data.optString("where"))
            else -> Outcome(Result.DISPATCHED, key = data.optString("key"), where = data.optString("where"))
        }
    }

    /** 终态：占位态 metadata + router 留痕 + 回执并入 agentDispatch（与在途路径同形）。 */
    private fun finalState(data: JSONObject): JSONObject {
        val key = data.optString("key")
        val where = data.optString("where")
        val last = job.getJSONObject("final")
        val agent = JSONObject(last.getJSONObject("agentDispatch").toString())
            .put("key", key)
            .put("where", where)
        for (k in listOf("queued", "waitSec", "execution")) if (data.has(k)) agent.put(k, data.get(k))
        val reserved = job.getJSONObject("reserved")
        val meta = JSONObject(reserved.getJSONObject("metadata").toString())
            .put(
                "router",
                JSONObject(last.getJSONObject("router").toString()).put("key", key).put("where", where)
                    .apply { data.optJSONObject("execution")?.let { put("execution", it) } }
            )
            .put("agentDispatch", agent)
        return JSONObject()
            .put("shareToUid", reserved.getString("shareToUid"))
            .put("claimed", true)
            .put("metadata", meta)
    }

    /** 回执 → 归一化 data（key / where / queued / waitSec）；不是成功回执返回 null。 */
    private fun receipt(code: Int, body: String): JSONObject? {
        if (code !in 200..299) return null
        val j = parse(body) ?: return null
        if (!j.optBoolean("ok")) return null
        val d = j.optJSONObject("data") ?: return null
        val key = d.optString("key")
        val queued = d.optBoolean("queued")
        // 排队受理没有 key 也不算失败（cchive-agent「等 Mac 上线」队列已收下）
        if (key.isEmpty() && !queued) return null
        val out = JSONObject()
            .put("key", key)
            .put("where", d.optString("where").ifEmpty { if (queued) "waiting-mac" else "" })
        d.optJSONObject("execution")?.takeIf { it.optString("agent") in listOf("codex", "claude") }
            ?.let { out.put("execution", it) }
        val args = job.getJSONObject("args")
        if (d.optBoolean("desktop") && key.isNotEmpty() && d.optLong("reservedAt") > 0 &&
            args.optJSONObject("execution")?.optString("agent") == "codex" &&
            args.optJSONObject("assignment")?.optLong("reservedAt") == d.optLong("reservedAt"))
            out.put("serverBinding", true)
        if (queued) out.put("queued", true)
        if (d.has("waitSec")) out.put("waitSec", d.get("waitSec"))
        return out
    }

    private fun failure(code: Int, body: String): String {
        if (code == 0) return body
        val j = parse(body)
        val why = j?.let { root ->
            listOf(root.optString("error"), root.optString("message")).firstOrNull { it.isNotBlank() }
        } ?: "HTTP $code"
        return "$why（HTTP $code）"
    }

    private fun parse(text: String?): JSONObject? = try {
        text?.takeIf { it.isNotBlank() }?.let { JSONObject(it) }
    } catch (_: JSONException) {
        null
    }

    private fun stateOp(id: String, data: JSONObject): JSONObject = JSONObject()
        .put("op", "update")
        .put("entity", "items")
        .put("id", id)
        .put("data", data)

    /** 服务端行现状归类（口径对齐前端 lib/direct-project.ts 的 canDirect）。 */
    private fun classify(row: JSONObject?, job: JSONObject): State {
        if (row == null) return State.ABSENT
        if (row.optBoolean("resolved") || row.optBoolean("archived")) return State.BLOCKED
        val meta = row.optJSONObject("metadata") ?: JSONObject()
        val ad = meta.optJSONObject("agentDispatch")
        val router = meta.optJSONObject("router")
        val dispatched =
            (router != null && router.optString("status") == "dispatched") ||
                (ad != null && (ad.optString("key").isNotEmpty() || ad.optBoolean("queued")))
        if (dispatched) return State.DISPATCHED
        val reserved = job.getJSONObject("reserved")
        val ours = ad != null && ad.optString("alias") == job.getString("project") &&
            (job.optJSONObject("args")?.optJSONObject("assignment")?.has("reservedAt") != true ||
                (ad.optLong("at") == job.getLong("at") && !meta.has("heldBy"))) &&
            row.optString("shareToUid") == reserved.getString("shareToUid")
        if (ours) return State.OURS
        val claims = meta.optJSONObject("claimedBy")?.length() ?: 0
        val directable = row.optString("shareToUid").isEmpty() && ad == null &&
            !meta.has("schedule") && !meta.has("notice") && !meta.has("decision") && !meta.has("project") &&
            meta.optJSONObject("autoRun")?.optString("status") != "dispatched" &&
            (router == null || router.optString("status") == "unrouted") &&
            !meta.has("heldBy") &&
            ((!row.optBoolean("claimed") && claims == 0) || meta.optBoolean("routeNow"))
        return if (directable) State.OPEN else State.BLOCKED
    }

    companion object {
        const val LABEL = "overlay-direct"
        const val TTL_MS = 10 * 60_000L
        const val SENT = "sent"
        const val REQ = "req"
        const val OK = "ok"
        const val FAIL = "fail"
        val MARKS = listOf(SENT, REQ, OK, FAIL)

        /** 任务书必备的顶层键（缺一 = 前端与原生的契约被改坏，落盘时就拒）。 */
        val REQUIRED = listOf("id", "at", "project", "content", "reserved", "args", "final", "rollback")
    }
}

/**
 * 浮层「直派项目」的原生后台执行（2026-12-22 collector_da47a8b9「浮层 sheet 点击
 * 派发后怎么一直等着呀，不是说了要乐观更新嘛」）。
 *
 * ## 修的是什么
 * 浮层 sheet 点「保存并派发」后停在「派发中」等三趟网络（取票 → 在线占位写 →
 * 派发回执），真机日志实测 8.8 秒、整块面板 inert 点不动；更糟的是这三步有一
 * 步必须在 WebView 里发完——而浮层 WebView 随面板收起即冻结，收起前的终态写
 * 从未到达服务端（审计：占位写 → 派发受理 → 原生整包写被服务端重放挡板降级），
 * 条目永远停在「进行中但没有会话」。
 *
 * ## 怎么修
 * 前端点保存即收，只把任务书落盘（[stash]）；联网序列全部搬到本对象的后台线程
 * （与 [CrossSaveWriter] 同一套路：:ball 是前台进程，不依赖 WebView / 主窗存活）。
 * 任务先落盘再执行，带阶段标记与跨进程文件锁——:notice 的接力与常态扫描只负责
 * 「接着跑」，同一任务不会起两个会话。
 *
 * 凭据链复用 [CrossSaveWriter]（token.txt → 平台票 → app 数据票）；派发请求走
 * 浮层同款国内中转的 gw 端点（web/src/lib/relay.ts 的 RELAY_TICKET）。
 */
object OverlayDispatcher {
    private const val TAG = "OverlayDispatch"
    private const val DIR = "overlay-dispatch"
    private const val K_STATUS = "overlay-dispatch.status"
    /** gw 网关（= relay.ts 的 RELAY_TICKET：浮层恒走中转）。 */
    private const val GW_BASE = "https://47.103.138.66:8443"
    /** 派发读超时：gw → cchive-agent 的排队判定最长约 25s，取 40s 防误判。 */
    private const val DISPATCH_READ_TIMEOUT_MS = 40_000
    /** 持锁超时：持锁进程被杀 / 长冻后，别的进程可接管（按阶段标记续跑）。 */
    private const val LOCK_STALE_MS = 10 * 60_000L
    /** 阶段标记的宽限期：写入后这么久之内，别的进程不把它当孤儿清。 */
    private const val MARK_GRACE_MS = 60_000L
    /** 有界退避重试（与 CrossSaveWriter 同款）：耗尽后等下一次 kick。 */
    private val RETRY_DELAYS = longArrayOf(0L, 8_000L, 25_000L)

    private val pending = AtomicBoolean(false)
    private val again = AtomicBoolean(false)
    @Volatile private var exec: ScheduledExecutorService? = null

    private fun scheduler(): ScheduledExecutorService = synchronized(this) {
        exec ?: Executors.newSingleThreadScheduledExecutor { r ->
            Thread(r, "overlay-dispatch").apply { isDaemon = true }
        }.also { exec = it }
    }

    /** JS 桥入口（QuickPanel.Bridge.dispatchItem）：任务书**先落盘**再调度。
     *  返回 false = 没落盘（前端保留编辑器或走 JS 孪生实现）。 */
    fun stash(ctx: Context, json: String): Boolean {
        return try {
            val job = JSONObject(json)
            val id = job.optString("id")
            if (id.isEmpty() || !id.matches(Regex("[\\w-]{1,200}"))) return false
            if (OverlayDispatchJob.REQUIRED.any { !job.has(it) }) {
                Log.w(TAG, "stash rejected: missing keys")
                return false
            }
            val dir = File(IpcFlags.rustDir(ctx), DIR)
            if (!dir.isDirectory) dir.mkdirs()
            // 文件名带创建时刻：同一条目的新任务不覆盖未跑完的旧任务（锁按条目 id）
            val f = File(dir, "${job.optLong("at", System.currentTimeMillis())}-$id.json")
            val tmp = File(dir, "${f.name}.writing")
            tmp.writeText(json)
            if (!tmp.renameTo(f)) {
                tmp.copyTo(f, overwrite = true)
                tmp.delete()
            }
            Log.i(TAG, "任务已落盘 $id → ${job.optString("project")}")
            true
        } catch (e: Exception) {
            Log.w(TAG, "stash failed: ${e.javaClass.simpleName}: ${e.message}")
            false
        }
    }

    /** 事件入口（移交 / 存档直写的各次 kick / :notice 常态扫描）：合并并发调用。 */
    fun kick(ctx: Context, source: String) {
        if (!pending.compareAndSet(false, true)) {
            again.set(true)
            return
        }
        val app = ctx.applicationContext
        scheduler().execute {
            try {
                drainWithRetry(app, source)
            } catch (e: Exception) {
                Log.w(TAG, "drain crash($source): ${e.javaClass.simpleName}: ${e.message}")
            } finally {
                pending.set(false)
                if (again.compareAndSet(true, false)) kick(app, "$source+rerun")
            }
        }
    }

    private class Round(val retry: Boolean, val authMissing: Boolean)

    private fun drainWithRetry(ctx: Context, source: String) {
        for ((i, delay) in RETRY_DELAYS.withIndex()) {
            if (delay > 0) {
                try {
                    Thread.sleep(delay)
                } catch (_: InterruptedException) {
                    return
                }
            }
            val r = drainOnce(ctx, source)
            // 没有待跑 / 全部收尾 / 凭据缺失（30s 内重试无意义，等下次 kick）→ 不再重试
            if (!r.retry || r.authMissing || i == RETRY_DELAYS.lastIndex) break
        }
    }

    private fun drainOnce(ctx: Context, source: String): Round {
        val dir = File(IpcFlags.rustDir(ctx), DIR)
        val files = try {
            dir.listFiles { f -> f.isFile && f.name.endsWith(".json") }?.sortedBy { it.name }.orEmpty()
        } catch (_: Exception) {
            emptyList()
        }
        val now = System.currentTimeMillis()
        cleanOrphans(dir, now, files.map { it.name }.toSet())
        if (files.isEmpty()) return Round(false, false)
        val auth = CrossSaveWriter.readAuth(ctx) ?: run {
            Log.w(TAG, "no auth token.txt —— 任务留待下次 kick（$source）")
            return Round(true, true)
        }
        val transport = transport(ctx, auth)
        var retry = false
        for (f in files) {
            val job = try {
                JSONObject(f.readText())
            } catch (_: Exception) {
                continue // 坏档（半写 / 已被另一进程收尾删掉）跳过
            }
            val id = job.optString("id")
            if (id.isEmpty()) {
                f.delete()
                continue
            }
            // 跨进程互斥（:ball 与 :notice 的接力可能同时扫到）：锁按条目 id
            val lock = File(dir, "$id.lock")
            if (!acquire(lock, now)) {
                retry = true
                continue
            }
            try {
                val r = try {
                    OverlayDispatchJob(job, FileMarks(f), transport) { System.currentTimeMillis() }.run()
                } catch (e: JSONException) {
                    // 任务书缺字段 = 契约坏了，重试多少次都一样：丢弃留痕
                    Log.w(TAG, "bad job $id: ${e.message}")
                    FileMarks(f).clear()
                    f.delete()
                    continue
                } catch (e: Exception) {
                    Log.w(TAG, "run $id: ${e.javaClass.simpleName}: ${e.message}")
                    OverlayDispatchJob.Outcome(OverlayDispatchJob.Result.RETRY)
                }
                when (r.result) {
                    OverlayDispatchJob.Result.RETRY -> retry = true
                    else -> {
                        FileMarks(f).clear()
                        f.delete()
                        writeStatus(ctx, job, r)
                        notify(ctx, job, r)
                    }
                }
            } finally {
                lock.delete()
            }
        }
        return Round(retry, false)
    }

    private fun acquire(lock: File, now: Long): Boolean {
        if (lock.createNewFile()) return true
        if (now - lock.lastModified() > LOCK_STALE_MS) {
            lock.delete()
            return lock.createNewFile()
        }
        return false
    }

    /** 清孤儿：任务书已不在的阶段标记 / 写入中的临时文件（锁文件另有超时判据）。
     *  阶段标记只清「写了有一阵子」的——另一进程可能刚落任务书、正要写标记，本
     *  进程手里的任务书清单比它旧，按旧清单清会误删活任务的标记。 */
    private fun cleanOrphans(dir: File, now: Long, live: Set<String>) {
        try {
            dir.listFiles()?.forEach { f ->
                val n = f.name
                val age = now - f.lastModified()
                when {
                    n.endsWith(".lock") -> if (age > LOCK_STALE_MS) f.delete()
                    n.endsWith(".writing") || n.endsWith(".tmp") -> if (age > 3_600_000L) f.delete()
                    else -> if (age > MARK_GRACE_MS &&
                        OverlayDispatchJob.MARKS.any { n.endsWith(".$it") } &&
                        n.substringBeforeLast('.', "") !in live
                    ) f.delete()
                }
            }
        } catch (_: Exception) {
        }
    }

    /** 阶段标记的落盘实现：任务书旁的同名附属文件。 */
    class FileMarks(private val job: File) : OverlayDispatchJob.Marks {
        private fun f(name: String) = File(job.parentFile, "${job.name}.$name")

        override fun has(name: String): Boolean = f(name).exists()

        override fun read(name: String): String? = try {
            f(name).takeIf { it.exists() }?.readText()
        } catch (_: Exception) {
            null
        }

        override fun write(name: String, text: String) {
            try {
                val target = f(name)
                val tmp = File(job.parentFile, "${job.name}.$name.tmp")
                tmp.writeText(text)
                if (!tmp.renameTo(target)) {
                    target.writeText(text)
                    tmp.delete()
                }
            } catch (e: Exception) {
                Log.w(TAG, "mark $name failed: ${e.message}")
            }
        }

        override fun remove(name: String) {
            f(name).delete()
        }

        override fun clear() {
            for (n in OverlayDispatchJob.MARKS) f(n).delete()
        }
    }

    // ── 联网面 ────────────────────────────────────────────────────────────

    private fun transport(ctx: Context, auth: CrossSaveWriter.Auth) =
        object : OverlayDispatchJob.Transport {
            /** app 数据票（CrossSaveWriter 缓存在 prefs，逐次取是廉价读；401 换票
             *  后下一次自然拿到新票）。 */
            private fun ticket(): String =
                CrossSaveWriter.acquireTicket(ctx, auth) ?: throw IOException("ticket chain failed")

            override fun readItem(id: String): JSONObject? {
                val body = JSONObject()
                    .put("query", JSONObject().put("items", JSONObject().put("$", JSONObject()
                        .put("where", JSONObject().put("id", id))
                        .put("limit", 1))))
                val (code, text) = CrossSaveWriter.postAsApp(ctx, auth, ticket(), "/v1/query", body.toString())
                if (code !in 200..299) throw IOException("query HTTP $code")
                val rows = JSONObject(text).optJSONObject("data")?.optJSONArray("items")
                    ?: return null
                return if (rows.length() == 0) null else rows.optJSONObject(0)
            }

            override fun mutate(ops: JSONArray, label: String): Int =
                CrossSaveWriter.postAsApp(
                    ctx, auth, ticket(), "/v1/mutate",
                    JSONObject().put("ops", ops).put("label", label).toString()
                ).first

            override fun dispatch(args: JSONObject): Pair<Int, String> {
                val body = JSONObject().put("op", "dispatch").put("args", args).toString()
                fun call(forceRefresh: Boolean): Pair<Int, String> {
                    val token = CrossSaveWriter.platformToken(ctx, auth, forceRefresh)
                        ?: throw OverlayDispatchJob.Transport.NotSent("no platform token")
                    return httpDispatch(body, mapOf("Authorization" to "Bearer $token"))
                }
                val first = call(false)
                // 平台票临期 / 被轮换：鉴权拒绝 = 请求没被受理，换票重发是安全的
                return if (first.first == 401 || first.first == 403) call(true) else first
            }
        }

    /** 派发请求：连接阶段失败 → NotSent（可重发）；发出去了没回执 → 原样抛。 */
    private fun httpDispatch(body: String, headers: Map<String, String>): Pair<Int, String> {
        return try {
            CrossSaveWriter.httpOnce(
                "POST", "$GW_BASE/api/agent-dispatch", body,
                headers + ("Content-Type" to "application/json"), DISPATCH_READ_TIMEOUT_MS
            )
        } catch (e: IOException) {
            val connectPhase = e is java.net.ConnectException || e is java.net.UnknownHostException ||
                e is javax.net.ssl.SSLException ||
                (e is java.net.SocketTimeoutException && (e.message ?: "").contains("connect", ignoreCase = true))
            if (connectPhase) throw OverlayDispatchJob.Transport.NotSent(e.message ?: "connect failed")
            throw e
        }
    }

    // ── 结果：设备日志状态文件 / 系统提示 ──────────────────────────────────

    private fun writeStatus(ctx: Context, job: JSONObject, r: OverlayDispatchJob.Outcome) {
        try {
            val j = JSONObject()
                .put("at", System.currentTimeMillis())
                .put("id", job.optString("id"))
                .put("project", job.optString("project"))
                .put("result", r.result.name.lowercase())
                .put("key", r.key)
                .put("where", r.where)
                .put("error", r.reason)
            IpcFlags.writeFlag(ctx, K_STATUS, j.toString())
            Log.i(
                TAG,
                "${job.optString("id")} → ${job.optString("project")}: ${r.result} " +
                    "key=${r.key} where=${r.where}${if (r.reason.isNotEmpty()) " (${r.reason})" else ""}"
            )
        } catch (e: Exception) {
            Log.w(TAG, "writeStatus failed: ${e.message}")
        }
    }

    /** 读删最近一条任务的终态（浮层打开面板时取走写 deviceLog，见 OverlayEntry）。 */
    fun consumeStatus(ctx: Context): String? {
        val raw = IpcFlags.read(ctx, K_STATUS) ?: return null
        IpcFlags.consume(ctx, K_STATUS)
        return raw
    }

    /** 用户已回原应用，成败只能靠系统提示：成功一句确认，失败给原因——条目
     *  同时已回收集箱，可在 App 里重新指定项目。文案由前端按当前语言预渲染。 */
    private fun notify(ctx: Context, job: JSONObject, r: OverlayDispatchJob.Outcome) {
        val text = when (r.result) {
            OverlayDispatchJob.Result.DISPATCHED, OverlayDispatchJob.Result.QUEUED -> job.optString("okToast")
            OverlayDispatchJob.Result.FAILED -> job.optString("failToast").replace("{msg}", r.reason)
            OverlayDispatchJob.Result.EXPIRED ->
                job.optString("failToast").replace("{msg}", job.optString("reason"))
            OverlayDispatchJob.Result.SUPERSEDED, OverlayDispatchJob.Result.RETRY -> return
        }
        if (text.isEmpty()) return
        try {
            Handler(Looper.getMainLooper()).post {
                try {
                    Toast.makeText(ctx.applicationContext, text, Toast.LENGTH_LONG).show()
                } catch (_: Exception) {
                }
            }
        } catch (_: Exception) {
        }
    }
}
