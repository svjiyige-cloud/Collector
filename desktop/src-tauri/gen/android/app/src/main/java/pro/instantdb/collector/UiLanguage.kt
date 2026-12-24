package pro.instantdb.collector

import android.content.Context
import android.content.res.Configuration
import android.content.res.Resources
import java.util.Locale

// The notification service runs in another process. Read just the language
// marker written by the main WebView, never credentials or profile data.
internal fun Context.uiEnglish(): Boolean {
    val saved = IpcFlags.read(this, "ui-language.txt")?.trim()
    return when (saved) {
        "en" -> true
        "zh" -> false
        else -> Locale.getDefault().language == "en"
    }
}

private val labels = mutableMapOf<Boolean, Resources>()
internal fun Context.uiString(id: Int, vararg args: Any): String {
    val en = uiEnglish()
    val res = synchronized(labels) {
        labels.getOrPut(en) {
            val config = Configuration(resources.configuration)
            config.setLocale(if (en) Locale.ENGLISH else Locale.SIMPLIFIED_CHINESE)
            applicationContext.createConfigurationContext(config).resources
        }
    }
    return res.getString(id, *args)
}
