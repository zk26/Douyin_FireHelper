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

    private const val VIEW_W = 1280
    private const val VIEW_H = 800

    private val listeners = CopyOnWriteArrayList<(String, String?) -> Unit>()
    private val mainHandler = Handler(Looper.getMainLooper())

    private var webView: WebView? = null
    private var injectionScript: String? = null

    fun addListener(l: (String, String?) -> Unit) { listeners.add(l) }
    fun removeListener(l: (String, String?) -> Unit) { listeners.remove(l) }

    fun isRunning(): Boolean = webView != null

    private fun dispatch(ev: String, json: String?) {
        for (l in listeners) {
            try { l(ev, json) } catch (_: Throwable) {}
        }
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

    fun applyCookie(ctx: Context) {
        applyCookie(ConfigStore.getCookie(ctx))
    }

    fun applyCookie(cookieStr: String) {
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
        wv.loadUrl(CHAT_URL)
    }

    fun command(cmd: String, argsJson: String?) {
        val wv = webView ?: return
        val args = argsJson ?: "undefined"
        val code = "(window.__dfhCommand && window.__dfhCommand(\"$cmd\", $args)) || null"
        wv.evaluateJavascript(code) {}
    }

    /**
     * 带返回值的指令：把 __dfhCommand 的结果序列化成 JSON 字符串回调到主线程。
     * evaluateJavascript 回传的是「JS 值的 JSON 表示」，字符串会被再包一层引号，
     * 所以这里统一返回解码后的 JSON 文本，由调用方决定怎么解析。
     */
    fun query(cmd: String, argsJson: String?, cb: (String?) -> Unit) {
        val wv = webView
        if (wv == null) { cb(null); return }
        val args = argsJson ?: "undefined"
        val code = "JSON.stringify((window.__dfhCommand && window.__dfhCommand(\"$cmd\", $args)) || null)"
        try {
            wv.evaluateJavascript(code) { result ->
                val text = decodeJsString(result)
                mainHandler.post { cb(text) }
            }
        } catch (_: Throwable) {
            cb(null)
        }
    }

    /** 把 evaluateJavascript 的字符串字面量解码成原始文本；null / "null" 归一成 null */
    private fun decodeJsString(raw: String?): String? {
        if (raw.isNullOrBlank() || raw == "null") return null
        return try {
            val v = org.json.JSONTokener(raw).nextValue()
            when (v) {
                is String -> if (v == "null") null else v
                null -> null
                else -> v.toString()
            }
        } catch (_: Throwable) {
            null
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
