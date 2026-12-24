package pro.instantdb.collector

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * :notice 兜底拉起的崩溃风暴闸单测（2026-12-22 collector_482c726b）。
 *
 * 真机实锤的现场：服务启动即崩 → 系统 START_STICKY 重启 + MainActivity 10s
 * 兜底轮流拉起 = 每 5 秒一次进程起落（一天 1142 次崩溃）。闸是纯时间逻辑
 * （时钟注入），这里把「常驻 / 启动即崩 / 崩后自愈」三条路径跑真。
 *
 * 跑法：`cd desktop/src-tauri/gen/android && ./gradlew :app:testUniversalDebugUnitTest`
 */
class NoticeRestartGateTest {
    private val logs = ArrayList<String>()
    private var alive = true
    private val gate = RestartGate("pkg:notice", { alive }, { _, msg -> logs.add(msg) })

    private fun minute(n: Long) = n * 60_000L

    @Test
    fun `常驻服务不受影响`() {
        assertTrue("首拍放行", gate.allow(minute(0)))
        repeat(5) { i ->
            val now = minute(i + 1L)
            gate.kicked(now)
            assertTrue("拉起后观察窗内不重复结算", gate.allow(now + 1_000))
            assertTrue("进程活着：下一拍照常放行", gate.allow(now + 10_000))
        }
        assertTrue("无退避日志", logs.isEmpty())
    }

    @Test
    fun `启动即崩时按倍增退避且封顶`() {
        alive = false
        assertTrue(gate.allow(minute(0)))
        gate.kicked(minute(0))
        // 拉起后 10s 结算：进程已不在 → 第 1 次失败，退避 60s
        assertFalse(gate.allow(minute(0) + 10_000))
        // 退避期内一律拒绝（MainActivity 每 10s 问一次）
        for (s in listOf(20_000L, 40_000L, 60_000L, 69_000L)) assertFalse(gate.allow(minute(0) + s))
        // 退避到期放行
        assertTrue(gate.allow(minute(0) + 70_000))
        gate.kicked(minute(0) + 70_000)
        assertFalse(gate.allow(minute(0) + 80_000))
        // 第 2 次 120s、第 3 次 240s、第 4 次 480s、第 5 次起封顶 900s
        assertEquals(listOf(60_000L, 120_000L, 240_000L, 480_000L, 900_000L, 900_000L),
            (1..6).map { RestartGate.backoffMs(it) })
        assertTrue(logs.all { it.contains("疑似启动即崩") })
    }

    @Test
    fun `崩溃后自愈即复位退避`() {
        alive = false
        assertTrue(gate.allow(0))
        gate.kicked(0)
        assertFalse(gate.allow(10_000))
        assertFalse(gate.allow(10_000 + 30_000))
        // 60s 后再拉，这次活下来了
        assertTrue(gate.allow(10_000 + 60_000))
        alive = true
        gate.kicked(10_000 + 60_000)
        assertTrue(gate.allow(10_000 + 70_000))
        // 复位后的下一次崩溃重新从 60s 起步
        alive = false
        gate.kicked(10_000 + 80_000)
        assertFalse(gate.allow(10_000 + 90_000))
        assertFalse(gate.allow(10_000 + 90_000 + 59_000))
        assertTrue(gate.allow(10_000 + 90_000 + 60_000))
    }
}
