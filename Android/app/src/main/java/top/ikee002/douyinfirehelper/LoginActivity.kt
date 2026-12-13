package top.ikee002.douyinfirehelper

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ImageView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/**
 * 登录页：内嵌 WebView 打开抖音「专用扫码登录页」（与 Windows 端同一 URL），
 * 用户扫码/手机号登录后自动检测 sessionid Cookie 并回传。
 * CookieManager 为应用级共享，登录得到的 sessionid 会被引擎 WebView 复用。
 */
class LoginActivity : AppCompatActivity() {

    companion object {
        // douyin.com 首页的登录浮层在移动 WebView 会被重定向到手机版介绍页，
        // 必须用这个 passport 专用登录页才会出二维码（与 Windows 端 LOGIN_PAGE_URL 一致）
        private const val LOGIN_URL =
            "https://www.douyin.com/login_page?service=https%3A%2F%2Fwww.douyin.com&next_url=https%3A%2F%2Fwww.douyin.com%2F&type=2"
    }

    private lateinit var webView: WebView
    private lateinit var hintView: TextView
    private var done = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        setContentView(R.layout.activity_login)

        val root = findViewById<View>(R.id.login_root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        findViewById<ImageView>(R.id.btn_login_back).setOnClickListener { finish() }
        hintView = findViewById(R.id.login_hint)

        webView = findViewById(R.id.login_web)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        // 登录页同样用桌面 UA：移动 UA 下 passport 会切到手机版介绍页而不出二维码
        webView.settings.userAgentString = Engine.DESKTOP_UA
        webView.settings.useWideViewPort = true
        webView.settings.loadWithOverviewMode = true
        webView.setBackgroundColor(android.graphics.Color.TRANSPARENT)

        Engine.applyCookie(ConfigStore.getCookie(this))

        webView.webViewClient = object : WebViewClient() {
            // 只放行 http(s)；bytedance:// 等外部唤起一律拦掉，避免 WebView 卡死
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val scheme = request.url.scheme ?: return false
                return !(scheme.equals("http", true) || scheme.equals("https", true))
            }

            override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean {
                val scheme = try { Uri.parse(url).scheme } catch (_: Throwable) { null } ?: return false
                return !(scheme.equals("http", true) || scheme.equals("https", true))
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                val u = url ?: ""
                hintView.text =
                    if (u.contains("login_page") || u.contains("passport"))
                        "用手机抖音 App 扫码，或手机号验证码登录"
                    else "正在跳转…"
            }

            override fun onPageFinished(view: WebView, url: String) {
                checkLogin()
                centerQrCode(view)
                // SPA 后续渲染可能重置滚动位置，延迟再校正一轮
                view.postDelayed({ if (!isFinishing && !done) centerQrCode(view) }, 1500)
                // 二维码浮层可能在跨域 iframe 里，JS 够不到内部滚动；
                // 直接把整个页面等比缩小到大致适配屏宽，保证二维码完整可见
                view.postDelayed({
                    if (!isFinishing && !done) view.zoomBy(0.55f)
                }, 2500)
            }
        }
        webView.loadUrl(LOGIN_URL)
    }

    /**
     * 桌面版登录页比手机屏宽，二维码浮层初始会偏在左侧被切一半。
     * 抖音是 SPA，内容在 finish 之后才陆续渲染，所以在页面里开一个短周期
     * 校正循环：持续禁掉横向溢出并把可横向滚动容器滚到中间，直到宽度适配。
     */
    private fun centerQrCode(view: WebView) {
        view.evaluateJavascript(
            "(function(){try{" +
                "var n=0;" +
                "var t=setInterval(function(){" +
                "n++;" +
                "var de=document.documentElement,se=document.scrollingElement||de;" +
                "if(de)de.style.overflowX='hidden';" +
                "var w=se?se.clientWidth:0,sw=se?se.scrollWidth:0;" +
                "if(se&&sw>w+20)se.scrollLeft=(sw-w)/2;" +
                "var els=document.querySelectorAll('div,section');" +
                "for(var i=0;i<els.length&&i<200;i++){var el=els[i];" +
                "if(el.scrollWidth>el.clientWidth+20)el.scrollLeft=(el.scrollWidth-el.clientWidth)/2;}" +
                "if(n>=6||(w>0&&sw<=w+20)){clearInterval(t);}" +
                "},500);" +
            "}catch(e){}})()",
            null
        )
    }

    private fun checkLogin() {
        if (done) return
        val cookies = CookieManager.getInstance().getCookie("https://www.douyin.com") ?: ""
        if (cookies.split(';').any { it.trim().startsWith("sessionid=") }) {
            done = true
            ConfigStore.saveCookie(this, cookies)
            setResult(RESULT_OK)
            finish()
        }
    }

    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }
}
