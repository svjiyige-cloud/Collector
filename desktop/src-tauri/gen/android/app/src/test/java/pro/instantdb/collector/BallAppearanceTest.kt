package pro.instantdb.collector

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 悬浮球外观解析与「跟随应用主色」取色单测（2026-12-23 collector_f334cd1c
 * 「fab 在应用外的颜色和应用内的不一致」）。
 *
 * 球是「应用外的 FAB」：缺省色必须等于应用内 FAB（Brand.PRIMARY_LIGHT/DARK，
 * 浅色 / 深色）。这里把 ball-appearance.json 的全部读法跑真——缺省、auto
 * 标记、旧缺省绿迁移、自选固定色、坏值、越界——真机不在线时它就是这条链的
 * 验证（没有设备也能证明「球画出来是主色」的解析层是对的）。
 *
 * 跑法：`cd desktop/src-tauri/gen/android && ./gradlew :app:testUniversalDebugUnitTest`
 */
class BallAppearanceTest {
    private val oldGreen = 0xFF2D6A4F.toInt()

    @Test
    fun `缺省外观是跟随主色且两档深浅各取各的主色`() {
        val d = BallAppearance()
        assertTrue(d.isAuto)
        assertEquals(0.2f, d.opacity, 0f)
        assertEquals(0, d.insetDp)
        assertFalse(d.preview)
        assertEquals(Brand.PRIMARY_LIGHT, d.resolveColor(systemDark = false))
        assertEquals(Brand.PRIMARY_DARK, d.resolveColor(systemDark = true))
    }

    @Test
    fun `auto 标记按系统深浅取主色`() {
        val a = BallAppearance.parse("""{"opacityPct":20,"insetDp":0,"color":"auto","preview":false}""")!!
        assertTrue(a.isAuto)
        assertEquals(Brand.PRIMARY_LIGHT, a.resolveColor(false))
        assertEquals(Brand.PRIMARY_DARK, a.resolveColor(true))
    }

    @Test
    fun `没有 color 字段也是跟随主色`() {
        val a = BallAppearance.parse("""{"opacityPct":35,"insetDp":6}""")!!
        assertTrue(a.isAuto)
        assertEquals(0.35f, a.opacity, 0f)
        assertEquals(6, a.insetDp)
    }

    @Test
    fun `旧缺省绿一律当跟随主色——升级后不必等前端迁移落盘`() {
        for (json in listOf(
            """{"color":"#2D6A4F"}""",
            """{"color":"#2d6a4f"}""",
            """{"color":""}""",
        )) {
            val a = BallAppearance.parse(json)!!
            assertTrue("$json 应迁移为跟随主色", a.isAuto)
            assertEquals("$json 浅色应取主色", Brand.PRIMARY_LIGHT, a.resolveColor(false))
            assertFalse("$json 不该再是品牌绿", a.resolveColor(false) == oldGreen)
        }
    }

    @Test
    fun `自选固定色原样保留且不随深浅变`() {
        for ((json, argb) in listOf(
            """{"color":"#FFFFFF"}""" to 0xFFFFFFFF.toInt(),
            """{"color":"#2563EB"}""" to 0xFF2563EB.toInt(),
            """{"color":"#80FFFFFF"}""" to 0x80FFFFFF.toInt(), // 带 alpha 的写法照旧认
        )) {
            val a = BallAppearance.parse(json)!!
            assertFalse(a.isAuto)
            assertEquals(argb, a.resolveColor(false))
            assertEquals(argb, a.resolveColor(true))
        }
    }

    @Test
    fun `自选的绿色不会被误迁移`() {
        // 色板里的青绿 #0D9488 与旧缺省绿只差字面——迁移只认那一个精确值
        val a = BallAppearance.parse("""{"color":"#0D9488"}""")!!
        assertFalse(a.isAuto)
        assertEquals(0xFF0D9488.toInt(), a.resolveColor(false))
    }

    @Test
    fun `坏 JSON 与坏色值返回 null（保持现外观）`() {
        assertNull(BallAppearance.parse("not json"))
        assertNull(BallAppearance.parse(""))
        assertNull(BallAppearance.parse("""{"color":"#GGGGGG"}"""))
        assertNull(BallAppearance.parse("""{"color":"red"}"""))
        assertNull(BallAppearance.parse("""{"color":12}"""))
    }

    @Test
    fun `越界值夹回合法区间`() {
        val hi = BallAppearance.parse("""{"opacityPct":150,"insetDp":99}""")!!
        assertEquals(1f, hi.opacity, 0f)
        assertEquals(24, hi.insetDp)
        val lo = BallAppearance.parse("""{"opacityPct":-5,"insetDp":-3}""")!!
        assertEquals(0f, lo.opacity, 0f)
        assertEquals(0, lo.insetDp)
    }
}
