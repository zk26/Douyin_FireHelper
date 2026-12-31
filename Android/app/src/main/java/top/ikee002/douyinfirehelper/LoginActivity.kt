package top.ikee002.douyinfirehelper

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import top.ikee002.douyinfirehelper.ui.CardStroke
import top.ikee002.douyinfirehelper.ui.CardStrokeDark
import top.ikee002.douyinfirehelper.ui.DfhTheme
import top.ikee002.douyinfirehelper.ui.LocalDarkTheme

/**
 * 登录页：内嵌 WebView 打开抖音「专用扫码登录页」（与 Windows 端同一 URL），
 * 用户扫码/手机号登录后自动检测 sessionid Cookie 并回传。
 * CookieManager 为应用级共享，登录得到的 sessionid 会被引擎 WebView 复用。
 */
private const val LOGIN_URL =
    "https://www.douyin.com/login_page?service=https%3A%2F%2Fwww.douyin.com&next_url=https%3A%2F%2Fwww.douyin.com%2F&type=2"

class LoginActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        // 边到边由 Compose 内部处理；视觉全部来自 Compose 主题
        setContent {
            DfhTheme("auto") {
                LoginScreen(
                    onDone = { setResult(RESULT_OK); finish() },
                    onBack = { finish() },
                )
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun LoginScreen(onDone: () -> Unit, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val dark = LocalDarkTheme.current
    var hint by remember { mutableStateOf("正在加载扫码登录页…") }
    var webView by remember { mutableStateOf<WebView?>(null) }
    var done by remember { mutableStateOf(false) }

    BackHandler(enabled = webView?.canGoBack() == true) { webView?.goBack() }

    val bg = if (dark) {
        androidx.compose.ui.graphics.Brush.verticalGradient(listOf(Color(0xFF141031), Color(0xFF08080F)))
    } else {
        androidx.compose.ui.graphics.Brush.verticalGradient(listOf(Color(0xFFEEF0FF), Color(0xFFFDFBFF)))
    }

    Box(Modifier.fillMaxSize().background(bg)) {
        Column(
            Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.statusBars)
                .padding(horizontal = 16.dp)
                .windowInsetsPadding(WindowInsets.navigationBars)
                .padding(bottom = 12.dp),
        ) {
            // 顶栏
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(60.dp)
                    .padding(top = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier
                        .size(40.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .clickable(onClick = onBack),
                    contentAlignment = Alignment.Center,
                ) {
                    androidx.compose.foundation.Image(
                        painterResource(R.drawable.ic_back),
                        contentDescription = "返回",
                        modifier = Modifier.size(18.dp),
                        colorFilter = ColorFilter.tint(MaterialTheme.colorScheme.onSurfaceVariant),
                    )
                }
                Column(Modifier.weight(1f).padding(start = 12.dp)) {
                    Text("登录抖音", style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onBackground)
                    Text(
                        hint,
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = 2.dp),
                    )
                }
            }

            // 扫码登录 WebView：玻璃外框 + 内嵌页面
            Box(
                Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .padding(top = 6.dp)
                    .clip(RoundedCornerShape(24.dp))
                    .background(MaterialTheme.colorScheme.surface)
                    .border(1.dp, if (dark) CardStrokeDark else CardStroke, RoundedCornerShape(24.dp))
                    .padding(6.dp),
            ) {
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { wctx ->
                        WebView(wctx).apply {
                            settings.javaScriptEnabled = true
                            settings.domStorageEnabled = true
                            // 登录页同样用桌面 UA：移动 UA 下 passport 会切到手机版介绍页而不出二维码
                            settings.userAgentString = Engine.DESKTOP_UA
                            settings.useWideViewPort = true
                            settings.loadWithOverviewMode = true
                            setBackgroundColor(android.graphics.Color.TRANSPARENT)
                            webView = this

                            Engine.applyCookie(ConfigStore.getCookie(ctx))

                            webViewClient = object : WebViewClient() {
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
                                    hint =
                                        if (u.contains("login_page") || u.contains("passport"))
                                            "用手机抖音 App 扫码，或手机号验证码登录"
                                        else "正在跳转…"
                                }

                                override fun onPageFinished(view: WebView, url: String) {
                                    if (!done && checkLogin(ctx)) {
                                        done = true
                                        onDone()
                                        return
                                    }
                                    fitLoginPage(view)
                                    // 抖音是 SPA，渲染完成前宽度会变，多补两轮校正
                                    view.postDelayed({ fitLoginPage(view) }, 800)
                                    view.postDelayed({ fitLoginPage(view) }, 2500)
                                    view.postDelayed({ if (!done && checkLogin(ctx)) { done = true; onDone() } }, 1200)
                                }
                            }
                            loadUrl(LOGIN_URL)
                        }
                    },
                )
            }

            // 隐私提示
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(top = 12.dp, bottom = 12.dp)
                    .clip(RoundedCornerShape(20.dp))
                    .background(MaterialTheme.colorScheme.surface)
                    .padding(14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                androidx.compose.foundation.Image(
                    painterResource(R.drawable.ic_tip),
                    contentDescription = null,
                    modifier = Modifier.size(18.dp),
                    colorFilter = ColorFilter.tint(MaterialTheme.colorScheme.onSurfaceVariant),
                )
                Text(
                    "登录凭证仅加密保存在本机，只用于自动续火，请勿分享给他人。",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 10.dp),
                )
            }
        }
    }
}

private fun checkLogin(ctx: android.content.Context): Boolean {
    val cookies = CookieManager.getInstance().getCookie("https://www.douyin.com") ?: ""
    val hasSession = cookies.split(';').any { it.trim().startsWith("sessionid=") }
    if (hasSession) ConfigStore.saveCookie(ctx, cookies)
    return hasSession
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
