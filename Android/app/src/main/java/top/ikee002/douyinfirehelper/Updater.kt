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
import java.net.InetSocketAddress
import java.net.Proxy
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
    /** GitHub raw 需要过代理/跨境链路，超时放宽一档 */
    private const val GH_TIMEOUT_MS = 4000
    private const val PREFS = "dfh_prefs"
    private const val KEY_DISMISSED = "update_dismissed"

    private data class Feed(val name: String, val url: String, val timeoutMs: Int = TIMEOUT_MS)

    /**
     * 更新源：GitHub raw 为第一手源（有系统代理走代理，失败回落直连以兼容 VPN 模式），
     * Gitee 为国内保底源。镜像列表与 scripts/update-config.mjs 的 FEEDS 保持一致，
     * github 源为手机端独有（桌面端靠系统代理直连 GitHub）。
     */
    private val FEEDS = listOf(
        Feed("github", "https://raw.githubusercontent.com/zk26/Douyin_FireHelper/main/update/latest.json", GH_TIMEOUT_MS),
        Feed("gitee", "https://gitee.com/ikee002/Douyin_FireHelper/raw/main/update/latest.json"),
        Feed("jsdelivr-gcore", "https://gcore.jsdelivr.net/gh/zk26/Douyin_FireHelper@main/update/latest.json"),
        Feed("jsdelivr-testingcf", "https://testingcf.jsdelivr.net/gh/zk26/Douyin_FireHelper@main/update/latest.json"),
        Feed("jsdmirror", "https://cdn.jsdmirror.com/gh/zk26/Douyin_FireHelper@main/update/latest.json")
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
        val error: String?,
        /** 更新前的代理探测结论：有系统代理时汇报其可用性，否则汇报 GitHub 直连情况 */
        val proxyNote: String?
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

        // 更新前先看代理：有系统代理就探测它能不能连通 GitHub，结果随检查一起汇报
        val proxy = systemProxy()
        val githubOk = java.util.concurrent.atomic.AtomicBoolean(false)

        FEEDS.forEach { feed ->
            pool.execute {
                try {
                    var json: JSONObject? = null
                    if (feed.name == "github") {
                        // 有代理走代理；代理失败再试直连（VPN 模式下无需显式代理）
                        json = fetchJson(feed.url, feed.timeoutMs, proxy)
                        if (json == null && proxy != null) {
                            json = fetchJson(feed.url, feed.timeoutMs, null)
                        }
                        if (json != null) githubOk.set(true)
                    } else {
                        json = fetchJson(feed.url, feed.timeoutMs)
                    }
                    if (json != null) {
                        val rel = parseRelease(feed.name, json)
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
        latch.await(GH_TIMEOUT_MS + 800L, TimeUnit.MILLISECONDS)

        val best = synchronized(found) {
            found.fold<Release, Release?>(null) { acc, cur ->
                if (acc == null || isNewer(cur.version, acc.version)) cur else acc
            }
        }
        val local = versionName(appCtx)
        val proxyNote = when {
            proxy == null && githubOk.get() -> "未配置代理，GitHub 源直连正常"
            proxy == null -> "未配置代理，GitHub 源未连通（已用镜像源兜底）"
            githubOk.get() -> "代理正常，GitHub 源连通"
            else -> "代理不可用，GitHub 源未连通（已用镜像源兜底）"
        }
        return CheckResult(
            newer = best != null && isNewer(best.version, local),
            latest = best,
            error = if (best == null) {
                if (proxy != null && !githubOk.get()) "无法连接更新源：代理不可用，请检查代理设置"
                else "无法连接更新源，请检查网络"
            } else null,
            proxyNote = proxyNote
        )
    }

    /** 用户当天点过「稍后」的版本：同一版本当天不再弹窗打扰，隔天或换新版本会重新提醒 */
    fun isDismissedToday(ctx: Context, version: String): Boolean {
        val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
        return prefs(ctx).getString(KEY_DISMISSED, "") == "$version|$today"
    }

    fun markDismissed(ctx: Context, version: String) {
        val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
        prefs(ctx).edit().putString(KEY_DISMISSED, "$version|$today").apply()
    }

    // ---------------- 下载安装包 ----------------

    /**
     * 多线路并发竞速下载：GitHub 直链 + 两个国内加速镜像同时开跑，
     * 第一条完成且 sha256 校验通过的线路胜出，其余线路立即中止并清理。
     * 镜像只是 URL 前缀转发，最终内容仍由 sha256 兜底，不怕镜像篡改。
     * onProgress 在后台线程回调 0~100（取所有线路中的领先进度）。
     */
    fun download(
        ctx: Context,
        release: Release,
        onProgress: (Int) -> Unit,
        onDone: (File?, String?) -> Unit
    ) {
        val appCtx = ctx.applicationContext
        Thread {
            val dir = File(appCtx.cacheDir, "updates")
            dir.mkdirs()
            dir.listFiles()?.forEach { it.delete() }

            val mirrors = buildMirrors(release.url)
            val proxy = systemProxy()
            val won = java.util.concurrent.atomic.AtomicBoolean(false)
            val progressMap = java.util.concurrent.ConcurrentHashMap<Int, Int>()
            var winnerFile: File? = null
            var winnerError: String? = null
            val errLock = Object()
            val doneLatch = CountDownLatch(mirrors.size)
            val pool = Executors.newFixedThreadPool(mirrors.size)

            fun reportProgress() {
                val max = progressMap.values.maxOrNull() ?: 0
                onProgress(max)
            }

            mirrors.forEachIndexed { index, url ->
                pool.execute {
                    val tmp = File(dir, "DouyinFireHelper.apk.route$index.tmp")
                    try {
                        // 只有 GitHub 直链走系统代理，国内镜像保持直连
                        val useProxy = if (url.startsWith("https://github.com/")) proxy else null
                        downloadToFile(url, tmp, won, useProxy) { pct ->
                            progressMap[index] = pct
                            reportProgress()
                        }
                        if (won.get()) return@execute
                        // 校验：sha256 必须与 latest.json 一致（镜像内容防篡改）
                        val actual = sha256Of(tmp)
                        if (release.sha256.isNotBlank() && !actual.equals(release.sha256, ignoreCase = true)) {
                            tmp.delete()
                            synchronized(errLock) {
                                if (winnerError == null) winnerError = "安装包校验失败（sha256 不匹配），已取消"
                            }
                            return@execute
                        }
                        // 抢占胜利：只有第一条通过的线路能用
                        if (won.compareAndSet(false, true)) {
                            val apk = File(dir, "DouyinFireHelper.apk")
                            if (apk.exists()) apk.delete()
                            if (tmp.renameTo(apk)) {
                                winnerFile = apk
                            } else {
                                tmp.delete()
                                synchronized(errLock) { if (winnerError == null) winnerError = "保存安装包失败" }
                            }
                        }
                    } catch (e: Throwable) {
                        try { tmp.delete() } catch (_: Throwable) { /* 忽略 */ }
                        if (!won.get()) {
                            synchronized(errLock) {
                                if (winnerError == null) winnerError = e.message ?: "下载失败"
                            }
                        }
                    } finally {
                        doneLatch.countDown()
                    }
                }
            }
            pool.shutdown()
            doneLatch.await(10L, TimeUnit.MINUTES)

            if (!won.get()) {
                val msg = winnerError ?: "所有下载线路均失败，请检查网络"
                onDone(null, msg)
            } else {
                onDone(winnerFile, null)
            }
        }.start()
    }

    /** GitHub 直链 + 国内加速镜像前缀 + Gitee Release 保底直链（镜像只转发 URL，内容仍由 sha256 兜底） */
    private fun buildMirrors(url: String): List<String> {
        val list = mutableListOf(url)
        if (url.contains("github.com") || url.contains("githubusercontent.com")) {
            listOf("https://gh-proxy.com/").forEach { prefix ->
                list.add(prefix + url)
            }
            // Gitee 保底：release 资产由 Actions（sync-release.yml）自动镜像，国内直连不超时
            val m = Regex("/releases/download/(v[^/]+)/([^/]+)$").find(url)
            if (m != null) {
                list.add("https://gitee.com/ikee002/Douyin_FireHelper/releases/download/${m.groupValues[1]}/${m.groupValues[2]}")
            }
        }
        return list
    }

    private fun sha256Of(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                digest.update(buf, 0, n)
            }
        }
        return digest.digest().joinToString("") { String.format("%02x", it) }
    }

    /** 单线程下载；winnerFlag 变 true 时立即中止（别的线路先完成了）。有系统代理时 GitHub 直链走代理 */
    private fun downloadToFile(
        url: String,
        dest: File,
        winnerFlag: java.util.concurrent.atomic.AtomicBoolean,
        proxy: Proxy?,
        onProgress: (Int) -> Unit
    ) {
        val conn = (if (proxy != null) URL(url).openConnection(proxy) else URL(url).openConnection()) as HttpURLConnection
        try {
            conn.connectTimeout = 15000
            conn.readTimeout = 20000
            conn.instanceFollowRedirects = true
            conn.setRequestProperty("Cache-Control", "no-cache")
            if (conn.responseCode != 200) throw IllegalStateException("下载失败（HTTP ${conn.responseCode}）")

            val total = conn.contentLength.toLong()
            var read = 0L
            var lastPct = -1
            conn.inputStream.use { input ->
                FileOutputStream(dest).use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        if (winnerFlag.get()) return
                        val n = input.read(buf)
                        if (n <= 0) break
                        out.write(buf, 0, n)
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
            if (!winnerFlag.get() && total > 0 && read < total) {
                throw IllegalStateException("下载不完整（$read / $total 字节）")
            }
        } finally {
            conn.disconnect()
        }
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

    /**
     * 启动时清理残留安装包：apk 版本 ≤ 当前已装版本视为「已装完/已过时」，直接删除；
     * 比当前版本新的 apk 是「下载完还没装」的场景，保留以便继续安装；tmp 残留一律删除。
     */
    fun cleanupStaleApk(ctx: Context) {
        Thread {
            try {
                val appCtx = ctx.applicationContext
                val dir = File(appCtx.cacheDir, "updates")
                if (!dir.isDirectory) return@Thread
                val installed = versionName(appCtx)
                dir.listFiles()?.forEach { f ->
                    val apkVer = if (f.isFile && f.name.endsWith(".apk")) {
                        try {
                            appCtx.packageManager.getPackageArchiveInfo(f.absolutePath, 0)?.versionName ?: "0.0.0"
                        } catch (_: Throwable) { "0.0.0" }
                    } else "0.0.0"
                    if (!isNewer(apkVer, installed)) f.delete()
                }
            } catch (_: Throwable) { /* 清理失败不影响启动 */ }
        }.start()
    }

    // ---------------- 内部工具 ----------------

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** WiFi 手动代理等系统代理；VPN/透明代理无需配置，直连即生效，故读不到代理不代表 GitHub 不可用 */
    private fun systemProxy(): Proxy? {
        val host = System.getProperty("http.proxyHost")?.trim().orEmpty()
        val port = System.getProperty("http.proxyPort")?.trim()?.toIntOrNull() ?: 0
        if (host.isEmpty() || port <= 0) return null
        return Proxy(Proxy.Type.HTTP, InetSocketAddress(host, port))
    }

    private fun fetchJson(url: String, timeoutMs: Int = TIMEOUT_MS, proxy: Proxy? = null): JSONObject? {
        val conn = (if (proxy != null) URL(url).openConnection(proxy) else URL(url).openConnection()) as HttpURLConnection
        conn.connectTimeout = timeoutMs
        conn.readTimeout = timeoutMs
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
        // 分端版本：优先读 android.version（三端版本号可独立演进），缺失时回落顶层 version
        val version = json.optJSONObject("android")?.optString("version", "")?.trim()
            ?.takeIf { it.isNotEmpty() && Regex("^\\d+\\.\\d+\\.\\d+$").matches(it) }
            ?: json.optString("version", "").trim()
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
