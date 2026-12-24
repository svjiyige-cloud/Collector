package pro.instantdb.collector

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat

// Ordered by severity so a mixed batch plays just its highest-priority sound.
// Stable resource names keep the user's Android channel preferences across upgrades.
internal enum class NoticeTone(val channel: String, val label: Int, val resource: Int) {
    INFO("collector-info", R.string.info, R.raw.collector_info),
    WARN("collector-warn", R.string.warn, R.raw.collector_warn),
    ERROR("collector-error", R.string.error, R.raw.collector_error),
    URGENT("collector-urgent", R.string.urgent, R.raw.collector_urgent);

    private fun uri(context: Context): Uri {
        val name = context.resources.getResourceEntryName(resource)
        return Uri.parse("android.resource://${context.packageName}/raw/$name")
    }

    fun builder(context: Context, sound: Boolean): NotificationCompat.Builder =
        NotificationCompat.Builder(context, if (sound) channel else NoticeWatchService.CHANNEL_QUIET).apply {
            if (this@NoticeTone == URGENT) setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            if (sound && Build.VERSION.SDK_INT < 26) setSound(uri(context))
            if (!sound) setSilent(true)
        }

    companion object {
        fun alertBuilder(context: Context, sound: Boolean): NotificationCompat.Builder {
            if (sound) return NotificationCompat.Builder(context, NoticeWatchService.CHANNEL_ALERTS)
            if (Build.VERSION.SDK_INT >= 26) {
                val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                manager.createNotificationChannel(NotificationChannel(NoticeWatchService.CHANNEL_QUIET,
                    context.uiString(R.string.silent_reminders), NotificationManager.IMPORTANCE_LOW).apply { setSound(null, null) })
            }
            return NotificationCompat.Builder(context, NoticeWatchService.CHANNEL_QUIET).setSilent(true)
        }

        fun install(context: Context, manager: NotificationManager) {
            val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT).build()
            for (tone in values()) {
                val importance = if (tone == INFO) NotificationManager.IMPORTANCE_DEFAULT
                    else NotificationManager.IMPORTANCE_HIGH
                manager.createNotificationChannel(NotificationChannel(tone.channel, context.uiString(tone.label), importance).apply {
                    lockscreenVisibility = if (tone == URGENT) Notification.VISIBILITY_PRIVATE
                        else Notification.VISIBILITY_PUBLIC
                    setSound(tone.uri(context), attrs)
                    enableVibration(true)
                })
            }
        }

        // Match web/src/lib/notice.ts for legacy notices. Only blocked incidents
        // handled separately by urgentNotices may use the urgent channel.
        fun ordinary(level: String?, title: String): NoticeTone = when (level) {
            "error" -> ERROR
            "warn" -> WARN
            "info" -> INFO
            else -> if (!Regex("恢复|正常").containsMatchIn(title) &&
                Regex("告警|停摆|异常|失败|中断").containsMatchIn(title)) ERROR else INFO
        }
    }
}
