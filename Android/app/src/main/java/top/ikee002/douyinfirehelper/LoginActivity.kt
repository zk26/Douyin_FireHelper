package top.ikee002.douyinfirehelper

import android.annotation.SuppressLint
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity

/**
 * 登录页：内嵌 WebView 打开抖音，用户手动登录后自动检测 sessionid Cookie 并回传。
 * CookieManager 为应用级共享，登录得到的 sessionid 会被引擎 WebView 复用。
 */
class LoginActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private var done = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        webView = WebView(this)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        // 登录页用默认移动 UA，更易在手机上操作；cookie 与引擎（桌面 UA）共享
        Engine.applyCookie(ConfigStore.getCookie(this))
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
                checkLogin()
            }
        }
        setContentView(webView)
        webView.loadUrl(Engine.DOUYIN_URL)
    }

    private fun checkLogin() {
        if (done) return
        val cookies = CookieManager.getInstance().getCookie(Engine.DOUYIN_URL) ?: ""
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
