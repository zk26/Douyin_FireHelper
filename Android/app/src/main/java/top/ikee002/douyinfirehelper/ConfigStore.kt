package top.ikee002.douyinfirehelper

import android.content.Context
import android.content.SharedPreferences

/**
 * 本地持久化：Cookie + 主题偏好（其余配置由 userscript 自行持久化到页面 localStorage）。
 */
object ConfigStore {
    private const val PREFS = "dfh_prefs"
    private const val KEY_COOKIE = "cookie"
    private const val KEY_THEME = "theme"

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
}
