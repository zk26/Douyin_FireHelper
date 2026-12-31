package top.ikee002.douyinfirehelper

import android.content.Context
import android.content.SharedPreferences

/**
 * 本地持久化：Cookie / 主题 / 目标好友 / 发送时间 / 三条消息模板。
 */
object ConfigStore {
    private const val PREFS = "dfh_prefs"
    private const val KEY_COOKIE = "cookie"
    private const val KEY_THEME = "theme"
    private const val KEY_TARGETS = "target_users"
    private const val KEY_SEND_TIME = "send_time"
    private const val KEY_MSG_CUSTOM = "msg_custom"
    private const val KEY_MSG_REIGNITE = "msg_reignite"
    private const val KEY_MSG_EXPIRING = "msg_expiring"
    private const val KEY_REMIND_ENABLED = "remind_enabled"
    private const val KEY_REMIND_TIME = "remind_time"

    private fun prefs(ctx: Context): SharedPreferences =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun saveCookie(ctx: Context, cookie: String) {
        prefs(ctx).edit().putString(KEY_COOKIE, cookie.trim()).apply()
    }

    fun getCookie(ctx: Context): String = prefs(ctx).getString(KEY_COOKIE, "") ?: ""

    fun clearCookie(ctx: Context) {
        prefs(ctx).edit().remove(KEY_COOKIE).apply()
    }

    /** 主题：auto（跟随系统）/ light / dark */
    fun saveTheme(ctx: Context, theme: String) {
        prefs(ctx).edit().putString(KEY_THEME, theme).apply()
    }

    fun getTheme(ctx: Context): String = prefs(ctx).getString(KEY_THEME, "auto") ?: "auto"

    /** 目标好友（换行分隔，顺序与好友列表一致） */
    fun saveTargets(ctx: Context, targets: String) {
        prefs(ctx).edit().putString(KEY_TARGETS, targets).apply()
    }

    fun getTargets(ctx: Context): String = prefs(ctx).getString(KEY_TARGETS, "") ?: ""

    fun saveSendTime(ctx: Context, time: String) {
        prefs(ctx).edit().putString(KEY_SEND_TIME, time.trim()).apply()
    }

    fun getSendTime(ctx: Context): String = prefs(ctx).getString(KEY_SEND_TIME, "") ?: ""

    fun saveMsgCustom(ctx: Context, msg: String) {
        prefs(ctx).edit().putString(KEY_MSG_CUSTOM, msg).apply()
    }

    fun getMsgCustom(ctx: Context): String = prefs(ctx).getString(KEY_MSG_CUSTOM, "") ?: ""

    fun saveMsgReignite(ctx: Context, msg: String) {
        prefs(ctx).edit().putString(KEY_MSG_REIGNITE, msg).apply()
    }

    fun getMsgReignite(ctx: Context): String = prefs(ctx).getString(KEY_MSG_REIGNITE, "") ?: ""

    fun saveMsgExpiring(ctx: Context, msg: String) {
        prefs(ctx).edit().putString(KEY_MSG_EXPIRING, msg).apply()
    }

    fun getMsgExpiring(ctx: Context): String = prefs(ctx).getString(KEY_MSG_EXPIRING, "") ?: ""

    /** 每日提醒：开关 + HH:mm 时间（到点发系统通知，厂商 ROM 走各自的高优通道弹横幅） */
    fun saveRemindEnabled(ctx: Context, enabled: Boolean) {
        prefs(ctx).edit().putBoolean(KEY_REMIND_ENABLED, enabled).apply()
    }

    fun getRemindEnabled(ctx: Context): Boolean = prefs(ctx).getBoolean(KEY_REMIND_ENABLED, false)

    fun saveRemindTime(ctx: Context, time: String) {
        prefs(ctx).edit().putString(KEY_REMIND_TIME, time.trim()).apply()
    }

    fun getRemindTime(ctx: Context): String = prefs(ctx).getString(KEY_REMIND_TIME, "08:30") ?: "08:30"
}
