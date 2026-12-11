package top.ikee002.douyinfirehelper

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * 手机端自动更新：多源并行拉取 update/latest.json → 版本对比 → 下载 APK → sha256 校验
 * → 交给系统安装器。不做静默安装。
 *
 * 安全约束：只发 GET 读公开 JSON，不 POST、不携带 Cookie；任何失败静默返回。
 * 频率约束：启动时每天最多自动检查一次，另由「关于」页提供手动检查按钮。
 */
object Updater {

    private const val TIMEOUT_MS = 2500
    private const val PREFS = "dfh_prefs"
    private const val KEY_LAST_CHECK = "last_update_check"

    /** 更新源，与 scripts/update-config.mjs 的 FEEDS 保持一致（Gitee 为国内保底源） */
    private val FEEDS = listOf(
        "gitee" to "https://gitee.com/ikee002/Douyin_FireHelper/raw/main/update/latest.json",
        "jsdelivr-gcore" to "https://gcore.jsdelivr.net/gh/zk26/Douyin_FireHelper@main/update/latest.json",
        "jsdelivr-testingcf" to "https://testingcf.jsdelivr.net/gh/zk26/Douyin_FireHelper@main/update/latest.json",
        "jsdmirror" to "https://cdn.jsdmirror.com/gh/zk26/Douyin_FireHelper@main/update/latest.json"
    )

    data class Release(
        val version: String,
        val url: String,
        val sha256: String,
        val changelog: String,
        val source: String
    )

    data class CheckResult(
        val newer: Boolean,
        val latest: Release?,
        val error: String?
    )

    // ---------------- 检查更新 ----------------

    /** 后台线程并行请求全部源，取回版本号最高的那一份；永不抛异常，回调在后台线程 */
    fun check(ctx: Context, callback: (CheckResult) -> Unit) {
        val appCtx = ctx.applicationContext
        Thread { callback(checkBlocking(appCtx)) }.start()
    }

    private fun checkBlocking(appCtx: Context): CheckResult {
        val found = mutableListOf<Release>()
        val latch = CountDownLatch(FEEDS.size)
        val pool = Executors.newFixedThreadPool(FEEDS.size)

        FEEDS.forEach { (name, url) ->
            pool.execute {
                try {
                    val json = fetchJson(url)
                    if (json != null) {
                        val rel = parseRelease(name, json)
                        if (rel != null) synchronized(found) { found.add(rel) }
                    }
                } catch (_: Throwable) {
                    // 单源失败忽略，等别的源
                } finally {
                    latch.countDown()
                }
            }
        }
        pool.shutdown()
        latch.await(TIMEOUT_MS + 800L, TimeUnit.MILLISECONDS)

        val best = synchronized(found) {
            found.fold<Release, Release?>(null) { acc, cur ->
                if (acc == null || isNewer(cur.version, acc.version)) cur else acc
            }
        }
        val local = versionName(appCtx)
        return CheckResult(
            newer = best != null && isNewer(best.version, local),
            latest = best,
            error = if (best == null) "无法连接更新源，请检查网络" else null
        )
    }

    /** 今天是否已经自动检查过（每天最多一次，避免新增轮询） */
    fun shouldAutoCheck(ctx: Context): Boolean {
        val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
        return prefs(ctx).getString(KEY_LAST_CHECK, "") != today
    }

    fun markChecked(ctx: Context) {
        val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
        prefs(ctx).edit().putString(KEY_LAST_CHECK, today).apply()
    }

    // ---------------- 下载安装包 ----------------

    /** 下载到 cacheDir/updates 并校验 sha256；onProgress 在后台线程回调 0~100 */
    fun download(
        ctx: Context,
        release: Release,
        onProgress: (Int) -> Unit,
        onDone: (File?, String?) -> Unit
    ) {
        val appCtx = ctx.applicationContext
        Thread {
            var tmp: File? = null
            try {
                val dir = File(appCtx.cacheDir, "updates")
                dir.mkdirs()
                dir.listFiles()?.forEach { it.delete() }
                tmp = File(dir, "DouyinFireHelper.apk.tmp")

                val conn = URL(release.url).openConnection() as HttpURLConnection
                conn.connectTimeout = 15000
                conn.readTimeout = 20000
                conn.instanceFollowRedirects = true
                conn.setRequestProperty("Cache-Control", "no-cache")
                if (conn.responseCode != 200) throw IllegalStateException("下载失败（HTTP ${conn.responseCode}）")

                val total = conn.contentLength.toLong()
                val digest = MessageDigest.getInstance("SHA-256")
                var read = 0L
                var lastPct = -1
                conn.inputStream.use { input ->
                    FileOutputStream(tmp).use { out ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n <= 0) break
                            out.write(buf, 0, n)
                            digest.update(buf, 0, n)
                            read += n
                            if (total > 0) {
                                val pct = (read * 100 / total).toInt().coerceIn(0, 100)
                                if (pct != lastPct) {
                                    lastPct = pct
                                    onProgress(pct)
                                }
                            }
                        }
                    }
                }

                val actual = digest.digest().joinToString("") { String.format("%02x", it) }
                if (release.sha256.isNotBlank() && !actual.equals(release.sha256, ignoreCase = true)) {
                    tmp.delete()
                    onDone(null, "安装包校验失败（sha256 不匹配），已取消")
                    return@Thread
                }
                val apk = File(dir, "DouyinFireHelper.apk")
                if (apk.exists()) apk.delete()
                if (!tmp.renameTo(apk)) {
                    tmp.delete()
                    onDone(null, "保存安装包失败")
                    return@Thread
                }
                onDone(apk, null)
            } catch (e: Throwable) {
                try { tmp?.delete() } catch (_: Throwable) { /* 忽略 */ }
                onDone(null, e.message ?: "下载失败")
            }
        }.start()
    }

    // ---------------- 交给系统安装器 ----------------

    /** true = 已拉起安装器；false = 需要先授予「安装未知应用」权限（已跳设置页） */
    fun install(ctx: Context, apk: File): Boolean {
        if (!ctx.packageManager.canRequestPackageInstalls()) {
            try {
                ctx.startActivity(
                    Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${ctx.packageName}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (_: Throwable) { /* 忽略 */ }
            return false
        }
        val uri: Uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", apk)
        ctx.startActivity(
            Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        )
        return true
    }

    // ---------------- 内部工具 ----------------

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun fetchJson(url: String): JSONObject? {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = TIMEOUT_MS
        conn.readTimeout = TIMEOUT_MS
        conn.instanceFollowRedirects = true
        conn.setRequestProperty("Cache-Control", "no-cache")
        return try {
            if (conn.responseCode != 200) null
            else JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
        } finally {
            conn.disconnect()
        }
    }

    private fun parseRelease(source: String, json: JSONObject): Release? {
        val version = json.optString("version", "").trim()
        if (!Regex("^\\d+\\.\\d+\\.\\d+$").matches(version)) return null
        val android = json.optJSONObject("android") ?: return null
        val url = android.optString("url", "").trim()
        if (url.isBlank()) return null
        return Release(
            version = version,
            url = url,
            sha256 = android.optString("sha256", "").trim(),
            changelog = json.optString("changelog", "").trim(),
            source = source
        )
    }

    /** SemVer 数值比较（忽略 v 前缀），禁止字符串比较 */
    fun isNewer(remote: String, local: String): Boolean {
        val a = parseSemver(remote)
        val b = parseSemver(local)
        for (i in 0 until 3) {
            if (a[i] != b[i]) return a[i] > b[i]
        }
        return false
    }

    private fun parseSemver(v: String): IntArray {
        val parts = v.trim().removePrefix("v").split(".")
        val out = IntArray(3)
        for (i in 0 until minOf(3, parts.size)) out[i] = parts[i].toIntOrNull() ?: 0
        return out
    }

    private fun versionName(ctx: Context): String = try {
        ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName ?: "0.0.0"
    } catch (_: Throwable) {
        "0.0.0"
    }
}
