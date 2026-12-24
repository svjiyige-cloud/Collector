package pro.instantdb.collector

/**
 * 应用主色在原生侧的唯一一份（悬浮球「跟随应用主色」取色用）。
 *
 * 前端的正源是 web/src/index.css 的 `--primary-light` / `--primary-dark`。两处
 * 必须相等：`node desktop/scripts/gen-icons.mjs --check` 逐值对拍，release.mjs
 * 构建前执行——改主色时两边一起改，别等悬浮球又和应用内 FAB 两个颜色
 * （2026-12-23 collector_f334cd1c）。
 */
object Brand {
    /** 浅色主题主色 = index.css `:root { --primary-light }` */
    const val PRIMARY_LIGHT: Int = 0xFF096BCF.toInt()
    /** 深色主题主色 = index.css `:root { --primary-dark }`（`.dark` 下生效） */
    const val PRIMARY_DARK: Int = 0xFF75BAFF.toInt()
}
