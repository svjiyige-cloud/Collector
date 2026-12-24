package pro.instantdb.collector

import org.json.JSONArray
import org.json.JSONObject

/** 与 web/src/lib/notice-receipts.ts 同一行键，时间取原通知的 createdAt。 */
internal object NoticeReceipts {
    private fun prefix(uid: String) = "u:$uid:noticeRead:"

    fun itemId(uid: String, row: String): String? {
        val prefix = prefix(uid)
        if (!row.startsWith(prefix)) return null
        val tail = row.substring(prefix.length)
        if (tail.length <= 17 || tail[16] != ':' || !tail.take(16).all { it in '0'..'9' }) return null
        return tail.substring(17)
    }

    private fun projection(where: JSONObject) = JSONObject().put("$", JSONObject()
        .put("where", where).put("fields", JSONArray().put("id")))

    // 只取本次候选通知的键。即使最早一条很久以前创建，也不扫描整个时间区间。
    fun window(uid: String, items: JSONArray, before: Long): JSONObject? {
        val ids = JSONArray()
        for (i in 0 until items.length()) {
            val r = items.optJSONObject(i) ?: continue
            val at = r.optLong("createdAt")
            val id = r.optString("id")
            if (at > before && id.isNotEmpty()) ids.put(prefix(uid) + at.toString().padStart(16,'0') + ":" + id)
        }
        if (ids.length() == 0) return null
        return projection(JSONObject().put("id", JSONObject().put("\$in", ids)))
    }

    fun shareRow(id: String) = id.contains("state:shareHidden:") || id.contains("state:shareRemoved:")

    fun shareQuery(uid: String, since: Long): JSONObject {
        val p = "u:$uid:state:share"
        return JSONObject().put("$", JSONObject().put("where", JSONObject()
            .put("id", JSONObject().put("\$gte", p).put("\$lt", p + "~"))
            .put("updated_at", JSONObject().put("\$gte", since))))
    }

    // 门铃只要新写入信号，补查和撤卡由轮询窗口负责。无 order / limit 保留增量推送。
    fun doorbell(uid: String, now: Long): JSONObject {
        val p = prefix(uid)
        return projection(JSONObject()
            .put("id", JSONObject().put("\$gte", p).put("\$lt", p.dropLast(1) + ";"))
            .put("updated_at", JSONObject().put("\$gt", now - 86_400_000L)))
    }
}
