package pro.instantdb.collector

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/**
 * 浮层直派任务执行器的 JVM 单测（2026-12-22 collector_da47a8b9）。
 *
 * 执行器是纯 JVM（联网 / 标记 / 时钟注入），这里用脚本化的假服务端把每条路径
 * 跑真——真机不在线时它是唯一能验证的层。假服务端顺带复刻 unified-service
 * 的两条关键行为，断言才对得上线上：
 * - **重放挡板**：行已存在时，带 createdAt / ownerUid 的 update 只应用内容字段；
 * - **update = upsert**：行不存在时整行建出。
 *
 * 跑法：`cd desktop/src-tauri/gen/android && ./gradlew :app:testDebugUnitTest`
 */
class OverlayDispatchJobTest {
    private class MemMarks : OverlayDispatchJob.Marks {
        val map = LinkedHashMap<String, String>()
        override fun has(name: String) = map.containsKey(name)
        override fun read(name: String) = map[name]
        override fun write(name: String, text: String) { map[name] = text }
        override fun remove(name: String) { map.remove(name) }
        override fun clear() { map.clear() }
    }

    /** 一次调用 = 类型 + 负载（顺序即发往服务端的顺序）。 */
    private data class Call(val kind: String, val payload: String)

    /** 脚本化假服务端。 */
    private class Fake(
        var row: JSONObject? = null,
        private var reply: () -> Pair<Int, String> = { 200 to """{"ok":true,"data":{"where":"mac","key":"k-1"}}""" },
        private var failMutateAt: Int? = null,
        private var throwOnDispatch: IOException? = null,
    ) : OverlayDispatchJob.Transport {
        val calls = ArrayList<Call>()
        var dispatches = 0
        private var mutates = 0
        override fun readItem(id: String): JSONObject? {
            calls += Call("read", id)
            return row
        }

        override fun mutate(ops: JSONArray, label: String): Int {
            calls += Call("mutate", ops.toString())
            val n = mutates++
            if (n == failMutateAt) return 500
            for (i in 0 until ops.length()) {
                val op = ops.getJSONObject(i)
                val data = op.getJSONObject("data")
                row = if (row == null) JSONObject(data.toString())
                else applyUpdate(row!!, data)
            }
            return 200
        }

        /** 服务端语义：行已存在 + data 带 createdAt/ownerUid → 只应用内容字段。 */
        private fun applyUpdate(cur: JSONObject, data: JSONObject): JSONObject {
            val next = JSONObject(cur.toString())
            val replay = data.has("createdAt") || data.has("ownerUid")
            val strip = setOf(
                "createdAt", "ownerUid", "resolved", "archived", "claimed", "metadata", "category"
            )
            for (k in data.keys()) if (!replay || k !in strip) next.put(k, data.get(k))
            return next
        }

        override fun dispatch(args: JSONObject): Pair<Int, String> {
            calls += Call("dispatch", args.toString())
            dispatches++
            throwOnDispatch?.let { throw it }
            return reply()
        }
    }

    private class Fixture {
        val marks = MemMarks()
        val job = JSONObject()
            .put("id", "collector_150adb8a")
            .put("at", 1_000L)
            .put("project", "demo")
            .put("reason", "直派未成功，请重新指定项目。")
            .put("okToast", "已派发到 Mac 本机——demo 项目会话开跑")
            .put("failToast", "项目派发失败：{msg}（条目已复原）")
            .put(
                "content", JSONObject()
                    .put("title", "")
                    .put("body", "正文")
                    .put("tags", JSONArray())
                    .put("source", "quick-overlay")
                    .put("createdAt", 999L)
                    .put("archived", false)
                    .put("resolved", false)
                    .put("ownerUid", "u1")
            )
            .put(
                "reserved", JSONObject()
                    .put("shareToUid", "agent:demo")
                    .put("claimed", true)
                    .put(
                        "metadata", JSONObject()
                            .put("agentExecution", JSONObject().put("agent", "codex"))
                            .put("claimedBy", JSONObject().put("demo", true))
                            .put(
                                "agentDispatch", JSONObject()
                                    .put("alias", "demo").put("key", "").put("where", "")
                                    .put("at", 1_000L).put("proj", true)
                            )
                    )
            )
            .put("args", JSONObject().put("cwd", "/home/ubuntu/projects/demo").put("text", "任务书"))
            .put(
                "final", JSONObject()
                    .put(
                        "router", JSONObject()
                            .put("status", "dispatched").put("manual", true)
                            .put("at", 1_000L).put("project", "demo").put("v", 1)
                    )
                    .put("agentDispatch", JSONObject().put("alias", "demo").put("proj", true))
            )
            .put(
                "rollback", JSONObject()
                    .put("shareToUid", JSONObject.NULL)
                    .put("claimed", false)
                    .put(
                        "metadata", JSONObject()
                            .put("directFailed", true)
                            .put(
                                "router", JSONObject()
                                    .put("status", "unrouted").put("at", 1_000L)
                                    .put("reason", "直派未成功，请重新指定项目。")
                            )
                    )
            )
        var now = 2_000L
        fun run(net: Fake): OverlayDispatchJob.Outcome =
            OverlayDispatchJob(job, marks, net) { now }.run()
        val opsOf = { c: Call -> JSONArray(c.payload) }
    }

    private val kinds = { f: Fake -> f.calls.map { it.kind } }
    private val lastData = { f: Fake ->
        f.calls.last { it.kind == "mutate" }.let { c -> JSONArray(c.payload).getJSONObject(0).getJSONObject("data") }
    }

    // ── ① 正常路径 ────────────────────────────────────────────────────────

    @Test fun happyPath_writesPlaceholderThenDispatchesThenFinalState() {
        val fx = Fixture()
        val net = Fake()
        val r = fx.run(net)
        assertEquals(OverlayDispatchJob.Result.DISPATCHED, r.result)
        assertEquals("k-1", r.key)
        assertEquals("mac", r.where)
        // 顺序：读现值 → 占位写 → 派发 → 终态写（终态写严格晚于派发）
        assertEquals(listOf("read", "mutate", "dispatch", "mutate"), kinds(net))
        // 占位是两段 op：内容在前（建行），状态在后（不被重放挡板降级）
        val placeholder = fx.opsOf(net.calls[1])
        assertEquals(2, placeholder.length())
        assertEquals("collector_150adb8a", placeholder.getJSONObject(0).getString("id"))
        assertTrue(placeholder.getJSONObject(0).getJSONObject("data").has("createdAt"))
        val state = placeholder.getJSONObject(1).getJSONObject("data")
        assertFalse(state.has("createdAt"))
        assertEquals("agent:demo", state.getString("shareToUid"))
        assertTrue(state.getBoolean("claimed"))
        assertEquals(true, state.getJSONObject("metadata").getJSONObject("claimedBy").getBoolean("demo"))
        // 终态：router 留痕 + 回执并入 agentDispatch，占位态其余键原样保留
        val final = lastData(net)
        assertEquals("agent:demo", final.getString("shareToUid"))
        val meta = final.getJSONObject("metadata")
        assertEquals("k-1", meta.getJSONObject("router").getString("key"))
        assertEquals("mac", meta.getJSONObject("router").getString("where"))
        assertEquals("dispatched", meta.getJSONObject("router").getString("status"))
        assertEquals(true, meta.getJSONObject("router").getBoolean("manual"))
        assertEquals("k-1", meta.getJSONObject("agentDispatch").getString("key"))
        assertEquals("demo", meta.getJSONObject("agentDispatch").getString("alias"))
        assertEquals(true, meta.getJSONObject("agentDispatch").getBoolean("proj"))
        assertEquals("codex", meta.getJSONObject("agentExecution").getString("agent"))
        assertEquals(true, meta.getJSONObject("claimedBy").getBoolean("demo"))
        // 终态 op 只带状态三键（不带 createdAt：不被重放挡板降级）
        assertEquals(setOf("shareToUid", "claimed", "metadata"), final.keys().asSequence().toSet())
        // 假服务端复刻挡板后，行上终态确实落下了
        assertEquals("k-1", net.row!!.getJSONObject("metadata").getJSONObject("router").getString("key"))
        assertEquals(1, net.dispatches)
        assertTrue(fx.marks.map.isEmpty())
    }

    @Test fun switchedModel_isRecordedOnBothDispatchSnapshots() {
        val fx = Fixture()
        val net = Fake(reply = { 200 to """{"ok":true,"data":{"where":"mac","key":"q","queued":true,"execution":{"agent":"codex","model":"gpt-6.3-astra"}}}""" })
        assertEquals(OverlayDispatchJob.Result.QUEUED, fx.run(net).result)
        val meta = lastData(net).getJSONObject("metadata")
        for (field in listOf("router", "agentDispatch")) {
            val actual = meta.getJSONObject(field).getJSONObject("execution")
            assertEquals("codex", actual.getString("agent"))
            assertEquals("gpt-6.3-astra", actual.getString("model"))
        }
    }

    @Test fun authenticatedDesktopReservation_needsNoFinalWrite() {
        val fx = Fixture()
        fx.job.getJSONObject("args")
            .put("execution", JSONObject().put("agent", "codex"))
            .put("assignment", JSONObject().put("reservedAt", 1000))
        val net = Fake(reply = { 200 to """{"ok":true,"data":{"desktop":true,"reservedAt":1000,"where":"mac","key":"k","queued":true}}""" })
        assertEquals(OverlayDispatchJob.Result.QUEUED, fx.run(net).result)
        assertEquals(listOf("read", "mutate", "dispatch"), kinds(net))
    }

    @Test fun boundRoundRetainsReservationWhenResponseIsLost() {
        val fx = Fixture()
        fx.job.getJSONObject("args")
            .put("execution", JSONObject().put("agent", "codex"))
            .put("assignment", JSONObject().put("reservedAt", 1000))
        val net = Fake(throwOnDispatch = IOException("lost"))
        assertEquals(OverlayDispatchJob.Result.RETRY, fx.run(net).result)
        assertEquals(listOf("read", "mutate", "dispatch"), kinds(net))
        net.row!!.getJSONObject("metadata").getJSONObject("agentDispatch").put("key", "server")
        assertEquals(OverlayDispatchJob.Result.SUPERSEDED, fx.run(net).result)
        assertEquals(1, net.dispatches)
    }

    @Test fun queuedReceipt_isAcceptedWithoutKey() {
        val fx = Fixture()
        val net = Fake(reply = { 200 to """{"ok":true,"data":{"where":"waiting-mac","queued":true,"waitSec":300}}""" })
        val r = fx.run(net)
        assertEquals(OverlayDispatchJob.Result.QUEUED, r.result)
        assertEquals("waiting-mac", r.where)
        val meta = lastData(net).getJSONObject("metadata")
        val agent = meta.getJSONObject("agentDispatch")
        assertEquals("", agent.getString("key"))
        assertEquals("waiting-mac", agent.getString("where"))
        assertEquals(true, agent.getBoolean("queued"))
        assertEquals(300, agent.getInt("waitSec"))
        assertEquals("", meta.getJSONObject("router").getString("key"))
        assertEquals("waiting-mac", meta.getJSONObject("router").getString("where"))
    }

    // ── ② 失败 → 回滚（条目回收集箱）────────────────────────────────────

    @Test fun dispatchRejected_rollsBackAndNeverRetries() {
        val fx = Fixture()
        val net = Fake(reply = { 200 to """{"ok":false,"error":"目标设备 mac（Mac）离线"}""" })
        val r = fx.run(net)
        assertEquals(OverlayDispatchJob.Result.FAILED, r.result)
        assertEquals("目标设备 mac（Mac）离线（HTTP 200）", r.reason)
        assertEquals(listOf("read", "mutate", "dispatch", "mutate"), kinds(net))
        val back = lastData(net)
        assertTrue(back.isNull("shareToUid"))
        assertFalse(back.getBoolean("claimed"))
        assertEquals("unrouted", back.getJSONObject("metadata").getJSONObject("router").getString("status"))
        assertEquals(true, back.getJSONObject("metadata").getBoolean("directFailed"))
        // 服务端现值回到收集箱形态
        assertFalse(net.row!!.getBoolean("claimed"))
        assertTrue(fx.marks.map.isEmpty())
    }

    @Test fun gwHttpError_rollsBack() {
        val fx = Fixture()
        val net = Fake(reply = { 403 to """{"ok":false,"error":"agent channel restricted"}""" })
        val r = fx.run(net)
        assertEquals(OverlayDispatchJob.Result.FAILED, r.result)
        assertEquals("agent channel restricted（HTTP 403）", r.reason)
    }

    @Test fun keylessNonQueuedReceipt_isFailure() {
        val fx = Fixture()
        val net = Fake(reply = { 200 to """{"ok":true,"data":{"where":"mac"}}""" })
        assertEquals(OverlayDispatchJob.Result.FAILED, fx.run(net).result)
    }

    @Test fun readTimeout_afterRequestLeft_rollsBackInsteadOfResending() {
        val fx = Fixture()
        val net = Fake(throwOnDispatch = IOException("Read timed out"))
        val r = fx.run(net)
        assertEquals(OverlayDispatchJob.Result.FAILED, r.result)
        assertEquals("Read timed out", r.reason)
        assertEquals(1, net.dispatches)
        assertEquals(listOf("read", "mutate", "dispatch", "mutate"), kinds(net))
    }

    // ── ③ 没发出去 → 可安全重发 ──────────────────────────────────────────

    @Test fun notSent_keepsJobForRetryThenDispatchesOnce() {
        val fx = Fixture()
        val net1 = Fake(throwOnDispatch = OverlayDispatchJob.Transport.NotSent("connect timed out"))
        assertEquals(OverlayDispatchJob.Result.RETRY, fx.run(net1).run { result })
        // 「请求已发」标记撤回：下一轮才会重发
        assertTrue(fx.marks.has("sent"))
        assertFalse(fx.marks.has("req"))
        assertEquals(1, net1.dispatches)
        // 第二轮（另一次 kick）：不重复占位写，直接派发 → 终态
        val net2 = Fake(row = net1.row)
        val r = fx.run(net2)
        assertEquals(OverlayDispatchJob.Result.DISPATCHED, r.result)
        assertEquals(listOf("read", "dispatch", "mutate"), kinds(net2))
        assertTrue(fx.marks.map.isEmpty())
    }

    // ── ④ 续跑：进程被杀后按标记走，绝不重复起会话 ──────────────────────

    @Test fun resume_withSentMark_skipsPlaceholderAndDispatchesOnce() {
        val fx = Fixture()
        fx.marks.write("sent", "")
        val net = Fake(row = JSONObject().put("id", "collector_150adb8a").put("shareToUid", "agent:demo")
            .put("claimed", true).put("metadata", JSONObject()
                .put("agentDispatch", JSONObject().put("alias", "demo").put("key", "").put("where", ""))))
        assertEquals(OverlayDispatchJob.Result.DISPATCHED, fx.run(net).result)
        assertEquals(listOf("read", "dispatch", "mutate"), kinds(net))
        assertEquals(1, net.dispatches)
    }

    @Test fun resume_requestSentWithoutOutcome_neverResendsAndRollsBack() {
        val fx = Fixture()
        fx.marks.write("sent", "")
        fx.marks.write("req", "")
        val net = Fake()
        val r = fx.run(net)
        assertEquals(OverlayDispatchJob.Result.FAILED, r.result)
        assertEquals(0, net.dispatches)
        assertEquals("直派未成功，请重新指定项目。", r.reason)
        assertEquals(listOf("read", "mutate"), kinds(net)) // 先读现值，再只写回滚——不派
        assertFalse(net.row!!.getBoolean("claimed"))
    }

    @Test fun resume_finalWriteFailedOnce_writesAgainWithoutRedispatch() {
        val fx = Fixture()
        val net = Fake(failMutateAt = 1)
        assertEquals(OverlayDispatchJob.Result.RETRY, fx.run(net).result)
        assertTrue(fx.marks.has("ok")) // 终态标记留着，下一轮只补最后一笔
        val net2 = Fake(row = net.row)
        val r = fx.run(net2)
        assertEquals(OverlayDispatchJob.Result.DISPATCHED, r.result)
        assertEquals("k-1", r.key)
        assertEquals(listOf("read", "mutate"), kinds(net2)) // 不占位、不重派
        assertEquals(1, net.dispatches)
        assertEquals(0, net2.dispatches)
        assertTrue(fx.marks.map.isEmpty())
    }

    @Test fun resume_okMarkButRowResolvedSince_isSupersededWithoutWrites() {
        // 终态没落地的那一笔不该盖到用户已经处理掉的条目上
        val fx = Fixture()
        fx.marks.write("sent", "")
        fx.marks.write("req", "")
        fx.marks.write("ok", """{"key":"k-1","where":"mac"}""")
        val net = Fake(row = JSONObject().put("resolved", true))
        assertEquals(OverlayDispatchJob.Result.SUPERSEDED, fx.run(net).result)
        assertEquals(listOf("read"), kinds(net))
        assertTrue(fx.marks.map.isEmpty())
    }

    // ── ⑤ 新鲜读：以服务端现值为准 ────────────────────────────────────────

    @Test fun alreadyDispatchedByAnotherChannel_isSupersededWithNoWrites() {
        val fx = Fixture()
        val net = Fake(row = JSONObject().put("metadata", JSONObject()
            .put("agentDispatch", JSONObject().put("alias", "demo").put("key", "k-other"))))
        val r = fx.run(net)
        assertEquals(OverlayDispatchJob.Result.SUPERSEDED, r.result)
        assertEquals(listOf("read"), kinds(net))
    }

    @Test fun resolvedOrArchivedRow_isSuperseded() {
        for (flag in listOf("resolved", "archived")) {
            val fx = Fixture()
            val net = Fake(row = JSONObject().put(flag, true))
            assertEquals(OverlayDispatchJob.Result.SUPERSEDED, fx.run(net).result)
            assertEquals(listOf("read"), kinds(net))
        }
    }

    @Test fun untouchedExistingRow_isTakenOver() {
        // 主窗的内容交付先建了行（收集箱形态）：照样占位 + 派发
        val fx = Fixture()
        val net = Fake(row = JSONObject().put("id", "collector_150adb8a").put("title", "").put("body", "正文"))
        assertEquals(OverlayDispatchJob.Result.DISPATCHED, fx.run(net).result)
        assertEquals(2, fx.opsOf(net.calls[1]).length())
        assertEquals("agent:demo", net.row!!.getString("shareToUid"))
    }

    @Test fun rowReservedByAnotherProject_isSuperseded() {
        val fx = Fixture()
        val net = Fake(row = JSONObject().put("shareToUid", "agent:other").put("claimed", true)
            .put("metadata", JSONObject().put("agentDispatch", JSONObject().put("alias", "other").put("key", ""))))
        assertEquals(OverlayDispatchJob.Result.SUPERSEDED, fx.run(net).result)
        assertEquals(0, net.dispatches)
    }

    // ── ⑥ 超时兜底：不留「进行中却没有会话」的僵尸 ──────────────────────

    @Test fun expiredBeforePlaceholder_savesContentOnlyAndNeverDispatches() {
        val fx = Fixture()
        fx.now = 1_000L + OverlayDispatchJob.TTL_MS + 1
        val net = Fake()
        val r = fx.run(net)
        assertEquals(OverlayDispatchJob.Result.EXPIRED, r.result)
        assertEquals(listOf("read", "mutate"), kinds(net))
        val ops = fx.opsOf(net.calls[1])
        assertEquals(1, ops.length()) // 只有内容段：条目进收集箱
        assertTrue(ops.getJSONObject(0).getJSONObject("data").has("createdAt"))
        assertEquals(false, net.row!!.optBoolean("claimed"))
        assertTrue(fx.marks.map.isEmpty())
    }

    @Test fun expiredAfterPlaceholder_rollsBack() {
        val fx = Fixture()
        fx.marks.write("sent", "")
        fx.now = 1_000L + OverlayDispatchJob.TTL_MS + 1
        val reservedRow = JSONObject().put("shareToUid", "agent:demo").put("claimed", true)
            .put("metadata", JSONObject()
                .put("agentDispatch", JSONObject().put("alias", "demo").put("key", "").put("where", "")))
        val net = Fake(row = reservedRow)
        assertEquals(OverlayDispatchJob.Result.FAILED, fx.run(net).result)
        assertEquals(0, net.dispatches)
        assertEquals(listOf("read", "mutate"), kinds(net))
        assertTrue(lastData(net).isNull("shareToUid"))
    }

    @Test fun marksLostButRowReserved_andExpired_rollsBackInsteadOfLeavingZombie() {
        // 阶段标记丢了（外部缓存被系统清过），服务端行却已是本项目占位态且任务过期：
        // 必须按「已占位」回滚——否则只写内容，条目永远停在「进行中却没有会话」
        val fx = Fixture()
        fx.now = 1_000L + OverlayDispatchJob.TTL_MS + 1
        val net = Fake(row = JSONObject().put("shareToUid", "agent:demo").put("claimed", true)
            .put("metadata", JSONObject()
                .put("agentDispatch", JSONObject().put("alias", "demo").put("key", "").put("where", ""))))
        assertEquals(OverlayDispatchJob.Result.FAILED, fx.run(net).result)
        assertEquals(0, net.dispatches)
        assertTrue(lastData(net).isNull("shareToUid"))
        assertFalse(net.row!!.getBoolean("claimed"))
    }

    @Test fun sentMarkButRowGone_rewritesPlaceholderBeforeDispatch() {
        // 占位标记在、服务端行却不在（写其实没落地 / 被删）：不能对着一条不存在的
        // 记录派发——接单端查不到任务
        val fx = Fixture()
        fx.marks.write("sent", "")
        val net = Fake()
        assertEquals(OverlayDispatchJob.Result.DISPATCHED, fx.run(net).result)
        assertEquals(listOf("read", "mutate", "dispatch", "mutate"), kinds(net))
        assertEquals(2, fx.opsOf(net.calls[1]).length())
    }

    @Test fun placeholderWriteFailed_isRetryWithNoDispatch() {
        val fx = Fixture()
        val net = Fake(failMutateAt = 0)
        assertEquals(OverlayDispatchJob.Result.RETRY, fx.run(net).result)
        assertEquals(0, net.dispatches)
        assertFalse(fx.marks.has("sent"))
    }
}
