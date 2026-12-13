package top.ikee002.douyinfirehelper

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * 最近一次获取到的好友列表（名字 + 头像 URL），供「选择好友」弹窗使用。
 * 顺序即获取顺序（抖音会话列表顺序），发送顺序也随之保持一致。
 */
object FriendStore {

    data class Friend(val name: String, val avatar: String)

    private const val PREFS = "dfh_prefs"
    private const val KEY = "friend_store"

    fun save(ctx: Context, friends: List<Friend>) {
        val avatars = JSONObject()
        val names = JSONArray()
        friends.forEach { f ->
            names.put(f.name)
            if (f.avatar.isNotBlank()) avatars.put(f.name, f.avatar)
        }
        prefs(ctx).edit().putString(KEY, JSONObject().put("names", names).put("avatars", avatars).toString()).apply()
    }

    fun load(ctx: Context): List<Friend> {
        val raw = prefs(ctx).getString(KEY, null) ?: return emptyList()
        return try {
            val obj = JSONObject(raw)
            val names = obj.optJSONArray("names") ?: return emptyList()
            val avatars = obj.optJSONObject("avatars") ?: JSONObject()
            (0 until names.length()).mapNotNull { i ->
                val name = names.optString(i, "").trim()
                if (name.isEmpty()) null else Friend(name, avatars.optString(name, ""))
            }
        } catch (_: Throwable) {
            emptyList()
        }
    }

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}
