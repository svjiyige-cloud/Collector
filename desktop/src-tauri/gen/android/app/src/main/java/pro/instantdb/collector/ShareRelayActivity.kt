package pro.instantdb.collector

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.widget.Toast
import java.io.File
import java.util.UUID

/**
 * 「打开方式 / 分享」传入文件的中转 Activity（2026-10-27 collector_626b6070
 * 用户需求「Collector 注册支持打开手机内其他文件——打开方式选到 Collector，
 * 文件进编辑 sheet；能放浮层不脱离当前应用上下文更好」）。
 *
 * 透明主题（Theme.Translucent.NoTitleBar）零 task 切换感；onCreate 内同步
 * 完成全部工作（复制大文件也走前台线程——无 UI 无 input 的窗口不触发 input
 * ANR，64MB 护栏把最坏耗时压在秒级）后立即 finish：
 * - 提取 content URI（ACTION_VIEW 的 data / SEND(SEND_MULTIPLE) 的
 *   EXTRA_STREAM），经 ContentResolver 查文件名与大小 → 复制到
 *   cacheDir/shared-in/（**读权限只在收到 intent 的本 Activity 生命周期内
 *   有效，落地到私有 cache 是唯一可靠持久化**）→ 写 pending-share.json；
 * - 唤起 MainActivity（前端 Main 检测 meta 自动开快录 sheet）+ finish。
 *
 * 恒走主窗（2026-10-28 collector_26989af6 用户定案「永远不要在 Collector
 * 应用内打开浮层 sheet」）：10-27 collector_626b6070 首版的「球开着直弹
 * 浮层 QuickPanel」增强形态真机翻车——浮层插入靠 show() 的事件广播驱动，
 * 冷启动竞态下插入静默丢（浮层里见的是草稿旧图，不是传入文件）、meta 不
 * 消费又触发 FloatingBallService 轮询无限重弹（「sheet 取消不了，不断的
 * 弹」）。浮层链路整体退役，target 恒 "main"（字段保留——主窗 Main 挂载/
 * visibilitychange/onNewIntent 三路兜底，链路可靠）。
 */
class ShareRelayActivity : Activity() {

    companion object {
        /** 单文件大小护栏：附件链路最终上传 R2，超大文件（视频原片等）没有
         *  意义还占私有 cache——预检 SIZE + 读流计数双闸。 */
        private const val MAX_FILE_BYTES = 64L * 1024 * 1024
        /** 后缀缺省（拿不到文件名/扩展时）。 */
        private const val FALLBACK_EXT = "bin"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try {
            handle(intent)
        } catch (e: Exception) {
            Toast.makeText(this, uiString(R.string.share_failed, e.message ?: uiString(R.string.share_read)), Toast.LENGTH_LONG).show()
        }
        finish()
    }

    private fun handle(i: Intent?) {
        val intent = i ?: return
        val uris: List<Uri> = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(
                if (Build.VERSION.SDK_INT >= 33)
                    intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                else
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
            )
            Intent.ACTION_SEND_MULTIPLE -> (
                if (Build.VERSION.SDK_INT >= 33)
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
                else
                    @Suppress("DEPRECATION")
                    intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
                ).orEmpty().filterNotNull()
            Intent.ACTION_VIEW -> listOfNotNull(intent.data)
            else -> emptyList()
        }
        // 纯文本分享兜底（SEND */* 注册后文本分享必然能进来——不接就是
        // 「点了 Collector 没反应」）：meta 走 text 字段，前端插入文本段
        if (uris.isEmpty()) {
            val text = if (intent.action == Intent.ACTION_SEND)
                intent.getStringExtra(Intent.EXTRA_TEXT)?.trim() else null
            if (text.isNullOrEmpty()) return
            dispatch(org.json.JSONArray()) {
                putOpt("text", text.take(6000))
            }
            return
        }

        IpcFlags.cleanStaleShared(this)
        val dir = File(IpcFlags.rustDir(this), IpcFlags.SHARED_IN_DIR)
        if (!dir.isDirectory) dir.mkdirs()

        val files = mutableListOf<String>() // [{name,mime,size,file}] 的 JSON 片段
        var skipped = 0
        uris.forEachIndexed { idx, uri ->
            val stashed = stash(uri, dir, intent.type ?: "", idx)
            if (stashed != null) files += stashed
            else skipped++
        }
        if (files.isEmpty()) {
            Toast.makeText(this, uiString(R.string.share_invalid), Toast.LENGTH_LONG).show()
            return
        }
        if (skipped > 0)
            Toast.makeText(this, uiString(R.string.share_skipped, skipped), Toast.LENGTH_LONG).show()

        dispatch(org.json.JSONArray(files)) { }
    }

    /** 写 pending-share.json 并唤起主窗（前端 Main 检测 meta 自动开快录
     *  sheet）。恒走主窗——浮层直弹链路已退役（见类头注释），target 字段
     *  保留恒 "main"（主窗/旧前端均按此识别）。 */
    private fun dispatch(files: org.json.JSONArray, extra: org.json.JSONObject.() -> Unit) {
        val meta = org.json.JSONObject().apply {
            put("at", System.currentTimeMillis())
            put("target", "main")
            put("files", files)
            extra()
        }
        IpcFlags.writeFlag(this, IpcFlags.PENDING_SHARE, meta.toString())
        runCatching {
            startActivity(
                Intent(this, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        }
    }

    /** 复制一个 content URI 到 shared-in/，返回该文件的 meta JSON 片段
     *  （null = 超限/读取失败跳过）。文件名 = UUID + 后缀（防路径穿越，
     *  原始名只进 meta 供前端展示）。 */
    private fun stash(uri: Uri, dir: File, intentType: String, idx: Int): String? {
        var name = queryDisplayName(uri)
        var size = querySize(uri)
        val mime = (contentResolver.getType(uri) ?: intentType)
            .takeIf { it.isNotEmpty() && it != "*" } ?: "application/octet-stream"
        if (name.isNullOrBlank()) name = uri.lastPathSegment?.substringAfterLast('/')
            ?.takeIf { it.isNotBlank() } ?: "file${idx + 1}"
        if (size != null && size > MAX_FILE_BYTES) return null

        // 后缀：原名优先，缺则从 MIME 粗推（前端 File 的类型用 meta.mime，
        // 后缀只影响落盘文件名——上传时 attachmentExt 会再算一次）
        val ext = Regex("""\.([A-Za-z0-9]{1,10})$""").find(name)
            ?.groupValues?.get(1)?.lowercase() ?: extFromMime(mime)
        val file = "${UUID.randomUUID()}.$ext"
        val dest = File(dir, file)
        var written = 0L
        var ok = false
        try {
            var tooBig = false
            contentResolver.openInputStream(uri)?.use { input ->
                dest.outputStream().use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        written += n
                        // SIZE 不可知时的读流上限（置标志跳出——lambda 里 return
                        // 会留下半个 dest 文件成孤儿）
                        if (written > MAX_FILE_BYTES) {
                            tooBig = true
                            break
                        }
                        out.write(buf, 0, n)
                    }
                }
            }
            if (!tooBig && written > 0L) ok = true
        } catch (_: Exception) {
        }
        if (!ok) {
            dest.delete() // 半成品不残留（TTL 兜底之外的就地清理）
            return null
        }
        return org.json.JSONObject().apply {
            put("name", name.take(120))
            put("mime", mime)
            put("size", if (size != null && size > 0) size else written)
            put("file", file)
        }.toString()
    }

    /** ContentResolver 查显示名（OpenableColumns；查不到回落 null）。 */
    private fun queryDisplayName(uri: Uri): String? = try {
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
    } catch (_: Exception) {
        null
    }

    private fun querySize(uri: Uri): Long? = try {
        contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)
            ?.use { c -> if (c.moveToFirst() && !c.isNull(0)) c.getLong(0) else null }
    } catch (_: Exception) {
        null
    }

    /** 常见附件 MIME → 后缀（落盘文件名兜底用，与前端 attachmentExt 同思路）。 */
    private fun extFromMime(mime: String): String = when {
        mime.startsWith("image/") -> mime.substringAfter('/')
        mime == "application/pdf" -> "pdf"
        mime.startsWith("audio/") || mime.startsWith("video/") -> mime.substringAfter('/')
        mime.contains("zip") || mime.contains("rar") || mime.contains("7z") -> mime.substringAfterLast('/')
        mime.startsWith("text/") -> "txt"
        else -> FALLBACK_EXT
    }.replace(Regex("[^a-z0-9]"), "").lowercase().take(10).ifEmpty { FALLBACK_EXT }
}
