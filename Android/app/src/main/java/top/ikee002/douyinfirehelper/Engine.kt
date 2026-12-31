package top.ikee002.douyinfirehelper

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import java.util.concurrent.CopyOnWriteArrayList

/**
 * 隐藏的自动化引擎：持有离屏 WebView，注入「GM-shim + user.js 主体 + hookup」，
 * 通过 addJavascriptInterface("__dfhHost") 接收事件，通过 evaluateJavascript 下发指令。
 * 与 Windows/Electron 版契约一致：emit(eventName, jsonString)。
 */
object Engine {
    const val DOUYIN_URL = "https://www.douyin.com"
    const val CHAT_URL = "https://www.douyin.com/chat"

    // 抖音网页版需桌面 UA；覆盖 WebView 默认移动 UA 以免被识别拦截 / 触发移动端布局
    const val DESKTOP_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"

    // 引擎桌面视口尺寸（有头调试按此等比缩放显示）
    const val VIEW_W = 1280
    const val VIEW_H = 800

    private val listeners = CopyOnWriteArrayList<(String, String?) -> Unit>()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val pendingQueries = java.util.concurrent.ConcurrentHashMap<String, (String?) -> Unit>()
    private var querySeq = 0

    private var webView: WebView? = null
    private var injectionScript: String? = null
    private var lastLoadMs = 0L
    private var lastReadyAt = 0L
    private var cookieExpiredDispatched = false

    fun addListener(l: (String, String?) -> Unit) { listeners.add(l) }
    fun removeListener(l: (String, String?) -> Unit) { listeners.remove(l) }

    fun isRunning(): Boolean = webView != null

    /** 有头调试模式用：取出引擎 WebView 挂到调试页显示（不改变所有权，仍在 Engine 管理下） */
    fun peek(): WebView? = webView

    /** 调试页用：引擎日志环形缓存（最多 200 条），页面上实时滚动显示 */
    private val recentLogs = java.util.Collections.synchronizedList(ArrayList<String>())

    fun recentLogs(): List<String> = synchronized(recentLogs) { ArrayList(recentLogs) }

    private fun recordLog(json: String?) {
        try {
            val o = json?.let { org.json.JSONObject(it) } ?: return
            val msg = o.optString("msg")
            if (msg.isBlank()) return
            val t = o.optString("time")
            recentLogs.add(if (t.isNotBlank()) "$t  $msg" else msg)
            while (recentLogs.size > 200) recentLogs.removeAt(0)
        } catch (_: Throwable) { /* 日志记录失败不影响引擎 */ }
    }

    private fun dispatch(ev: String, json: String?) {
        if (ev == "__dfhQuery") { resolveQuery(json); return }
        if (ev == "log") recordLog(json)
        if (ev == "ready") lastReadyAt = System.currentTimeMillis()
        for (l in listeners) {
            try { l(ev, json) } catch (_: Throwable) {}
        }
    }

    /** 页面注入完成、引擎脚本就绪过至少一次 */
    fun isPageReady(): Boolean = lastReadyAt > 0 && webView != null

    private fun resolveQuery(json: String?) {
        val obj = try { json?.let { org.json.JSONObject(it) } } catch (_: Throwable) { null } ?: return
        val id = obj.optString("id")
        val cb = pendingQueries.remove(id) ?: return
        val data: String? = if (obj.optBoolean("ok")) {
            when (val d = obj.opt("data")) {
                null, org.json.JSONObject.NULL -> null
                is String -> d
                else -> d.toString()
            }
        } else null
        cb(data)
    }

    private fun readAsset(ctx: Context, name: String): String =
        ctx.applicationContext.assets.open(name).bufferedReader(Charsets.UTF_8).use { it.readText() }

    private fun buildInjection(ctx: Context): String {
        injectionScript?.let { return it }
        val gmShim = readAsset(ctx, "gm-shim.js")
        val userjs = readAsset(ctx, "user.js")
        val hookup = readAsset(ctx, "hookup.js")
        val script = "(function(){\n$gmShim\n$userjs\n$hookup\n})();"
        injectionScript = script
        return script
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun ensure(ctx: Context): WebView {
        webView?.let { return it }
        val wv = WebView(ctx.applicationContext)
        wv.settings.javaScriptEnabled = true
        wv.settings.domStorageEnabled = true
        wv.settings.databaseEnabled = true
        wv.settings.userAgentString = DESKTOP_UA
        wv.settings.javaScriptCanOpenWindowsAutomatically = true
        wv.settings.setSupportMultipleWindows(false)
        wv.settings.mediaPlaybackRequiresUserGesture = false
        wv.settings.useWideViewPort = true
        wv.settings.loadWithOverviewMode = true

        // 离屏也要给足桌面视口，避免 douyin SPA 依据视口宽度切到移动端渲染
        wv.layoutParams = ViewGroup.LayoutParams(VIEW_W, VIEW_H)
        wv.measure(
            View.MeasureSpec.makeMeasureSpec(VIEW_W, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(VIEW_H, View.MeasureSpec.EXACTLY)
        )
        wv.layout(0, 0, VIEW_W, VIEW_H)

        wv.addJavascriptInterface(Bridge(), "__dfhHost")
        wv.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                maybeReportCookieExpired(url)
            }

            override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
                maybeReportCookieExpired(url)
            }

            override fun onPageFinished(view: WebView, url: String) {
                inject(view, view.context)
            }
        }
        webView = wv
        return wv
    }

    private fun inject(view: WebView, ctx: Context) {
        try { view.evaluateJavascript(buildInjection(ctx)) {} } catch (_: Throwable) {}
    }

    /** 引擎页被重定向到登录页 = 登录凭证已失效，广播一次「cookie_expired」 */
    private fun maybeReportCookieExpired(url: String) {
        if (cookieExpiredDispatched) return
        val u = url.lowercase()
        if (u.contains("passport.douyin.com") || (u.contains("douyin.com") && u.contains("login"))) {
            cookieExpiredDispatched = true
            mainHandler.post { dispatch("cookie_expired", null) }
        }
    }

    fun applyCookie(ctx: Context) {
        applyCookie(ConfigStore.getCookie(ctx))
    }

    fun applyCookie(cookieStr: String) {
        // 换了新凭证就允许再次上报过期
        cookieExpiredDispatched = false
        if (cookieStr.isBlank()) return
        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)
        for (part in cookieStr.split(';')) {
            val i = part.indexOf('=')
            if (i > 0) {
                val name = part.substring(0, i).trim()
                val value = part.substring(i + 1).trim()
                if (name.isNotEmpty()) {
                    cm.setCookie(DOUYIN_URL, "$name=$value; Domain=.douyin.com; Path=/")
                }
            }
        }
        cm.flush()
    }

    fun load(ctx: Context) {
        val wv = ensure(ctx)
        applyCookie(ctx)
        // 防抖：短时间内的重复 start（如 onCreate/onResume 连续触发）不重复加载页面，
        // 重复 loadUrl 会让主线程叠加两次重渲染，可能触发 ANR
        val now = System.currentTimeMillis()
        if (now - lastLoadMs < 3000) return
        lastLoadMs = now
        wv.loadUrl(CHAT_URL)
    }

    fun command(cmd: String, argsJson: String?) {
        val wv = webView ?: return
        val args = argsJson ?: "undefined"
        val code = "(window.__dfhCommand && window.__dfhCommand(\"$cmd\", $args)) || null"
        wv.evaluateJavascript(code) {}
    }

    /**
     * 带返回值的指令。__dfhCommand 可能返回 Promise（如 getUserList 的滚动扫描），
     * 而 WebView.evaluateJavascript 不会 await Promise（Electron 的 executeJavaScript 会），
     * 所以这里走 JS 桥回调：页面侧 Promise 完成后经 __dfhHost.emit("__dfhQuery") 回传结果。
     * 超时 30s 视为失败返回 null。
     */
    fun query(cmd: String, argsJson: String?, cb: (String?) -> Unit) {
        val wv = webView
        if (wv == null) { cb(null); return }
        val args = argsJson ?: "undefined"
        querySeq += 1
        val id = querySeq.toString()
        pendingQueries[id] = cb
        mainHandler.postDelayed({
            pendingQueries.remove(id)?.invoke(null)
        }, 30_000L)

        val code = "(function(){" +
            "var __id='$id';" +
            "function __done(ok,data){try{window.__dfhHost.emit('__dfhQuery',JSON.stringify({id:__id,ok:ok,data:data}))}catch(e){}}" +
            "var __n=0;" +
            "function __poll(){" +
            "var f=window.__dfhCommand;" +
            "if(typeof f!=='function'){if(++__n>40){__done(false,'__dfhCommand not ready');return}setTimeout(__poll,250);return}" +
            "try{var r=f(\"$cmd\",$args);" +
            "Promise.resolve(r).then(function(v){__done(true,v)},function(e){__done(false,String((e&&e.message)||e))});}" +
            "catch(e){__done(false,String((e&&e.message)||e))}}" +
            "try{__poll()}catch(e){__done(false,String((e&&e.message)||e))}" +
            "})()"
        try {
            wv.evaluateJavascript(code) {}
        } catch (_: Throwable) {
            pendingQueries.remove(id)
            mainHandler.post { cb(null) }
        }
    }

    /** 拉一次引擎快照（状态 / 火花天数 / 进度 / 下次发送） */
    fun querySnapshot(cb: (org.json.JSONObject?) -> Unit) {
        query("snapshot", null) { text ->
            val obj = try { text?.let { org.json.JSONObject(it) } } catch (_: Throwable) { null }
            cb(obj)
        }
    }

    fun stop() {
        webView?.let { wv ->
            webView = null
            // 有头调试模式下 WebView 可能还挂在 DebugActivity 上，先解挂再销毁
            try { (wv.parent as? ViewGroup)?.removeView(wv) } catch (_: Throwable) {}
            try { wv.destroy() } catch (_: Throwable) {}
        }
    }

    fun readCookies(): String = CookieManager.getInstance().getCookie(DOUYIN_URL) ?: ""

    fun hasSessionId(): Boolean =
        readCookies().split(';').any { it.trim().startsWith("sessionid=") }

    class Bridge {
        @JavascriptInterface
        fun emit(ev: String, json: String) {
            Engine.mainHandler.post { Engine.dispatch(ev, json) }
        }
    }
}
