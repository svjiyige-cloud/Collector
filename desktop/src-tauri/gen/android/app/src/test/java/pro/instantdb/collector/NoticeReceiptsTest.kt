package pro.instantdb.collector

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class NoticeReceiptsTest {
    @Test fun parseOwnRowsOnly() {
        val id = "u:abc:noticeRead:0001798100000000:collector_1234"
        assertEquals("collector_1234", NoticeReceipts.itemId("abc", id))
        assertNull(NoticeReceipts.itemId("ab", id))
        assertNull(NoticeReceipts.itemId("abc", "u:abc:noticeSeen"))
        assertNull(NoticeReceipts.itemId("abc", "u:abc:noticeRead:0001798100000000:"))
    }
    @Test fun queryUsesOnlyVisibleTimeWindow() {
        val rows = JSONArray().put(JSONObject().put("id", "one").put("createdAt", 101L))
            .put(JSONObject().put("id", "one").put("createdAt", 100L)).put(JSONObject().put("id", "one").put("createdAt", 777L))
        assertNull(NoticeReceipts.window("abc", rows, 777L))
        val filter = NoticeReceipts.window("abc", rows, 100L)!!.getJSONObject("$")
            .getJSONObject("where").getJSONObject("id")
        val ids = filter.getJSONArray("\$in")
        assertEquals(2, ids.length())
        assertEquals("u:abc:noticeRead:0000000000000101:one", ids.getString(0))
        assertEquals("u:abc:noticeRead:0000000000000777:one", ids.getString(1))
        assertTrue(NoticeReceipts.shareRow("u:abc:state:shareRemoved:x"))
        assertFalse(NoticeReceipts.shareRow("u:abc:state:deletions:x"))
        val door = NoticeReceipts.doorbell("abc", 86400100L).getJSONObject("$")
        assertFalse(door.has("limit"))
        assertEquals(100L, door.getJSONObject("where").getJSONObject("updated_at").getLong("\$gt"))
    }
}
