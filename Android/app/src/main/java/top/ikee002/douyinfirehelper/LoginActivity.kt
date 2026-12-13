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
                fitLoginPage(view)
                // 抖音是 SPA，渲染完成前宽度会变，多补两轮校正
                view.postDelayed({ if (!isFinishing && !done) fitLoginPage(view) }, 800)
                view.postDelayed({ if (!isFinishing && !done) fitLoginPage(view) }, 2500)
            }
        }
        webView.loadUrl(LOGIN_URL)
    }

    /**
     * 桌面版登录页按 PC 宽度排版，直接塞进手机屏会把二维码切掉一半。
     * 这里在页面里做持续校正：内容比视口宽时按比例用 CSS zoom 缩到适配，
     * 同时把可横向滚动的容器滚到中间。多次注入以覆盖 SPA 的反复重排。
     */
    private fun fitLoginPage(view: WebView) {
        view.evaluateJavascript(
            "(function(){try{" +
                "var de=document.documentElement;" +
                "if(!de)return;" +
                "if(window.__dfhT)clearInterval(window.__dfhT);" +
                "var n=0;" +
                "window.__dfhT=setInterval(function(){" +
                "n++;" +
                "var se=document.scrollingElement||de;" +
                "var vw=window.innerWidth||de.clientWidth;" +
                "var z=window.__dfhZ||1;" +
                "var cw=Math.max(de.scrollWidth, document.body?document.body.scrollWidth:0);" +
                // 桌面版登录页实际排版宽度约 1500，先按基准缩放，再按溢出继续收紧
                "if(!window.__dfhZ&&vw<1500){z=Math.max(0.58,(vw-10)/1500);}" +
                "if(cw>vw+24){z=Math.max(0.42, Math.min(z, z*(vw-4)/cw));}" +
                "if(z<0.999){de.style.zoom=z;window.__dfhZ=z;}" +
                "de.style.overflowX='hidden';" +
                "if(se)se.scrollLeft=(se.scrollWidth-se.clientWidth)/2;" +
                "var els=document.querySelectorAll('div,section');" +
                "for(var i=0;i<els.length&&i<160;i++){var el=els[i];" +
                "if(el.scrollWidth>el.clientWidth+20)el.scrollLeft=(el.scrollWidth-el.clientWidth)/2;}" +
                "if(n>=16)clearInterval(window.__dfhT);" +
                "},300);" +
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
