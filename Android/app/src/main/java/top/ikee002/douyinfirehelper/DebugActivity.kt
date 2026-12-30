package top.ikee002.douyinfirehelper

import android.annotation.SuppressLint
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/**
 * 可视化调试（有头模式）：把引擎正在操作的离屏 WebView 挂到本页实时显示，
 * 用户可亲眼看到自动搜索/发送卡在哪一步并截图反馈。复用引擎同一个 WebView
 * （登录态与自动化状态都在里面），返回本页后引擎继续离屏运行，互不影响。
 */
class DebugActivity : AppCompatActivity() {

    private lateinit var container: FrameLayout
    private var attached: android.webkit.WebView? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        setContentView(R.layout.activity_debug)

        val root = findViewById<View>(R.id.debug_root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        findViewById<ImageView>(R.id.btn_debug_back).setOnClickListener { finish() }
        container = findViewById(R.id.debug_web_container)
        // 容器尺寸变化（首次布局 / 旋转）时重新等比缩放居中
        container.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> fit() }
    }

    override fun onResume() {
        super.onResume()
        attach()
    }

    override fun onDestroy() {
        detach()
        super.onDestroy()
    }

    private fun attach() {
        if (!Engine.isRunning()) return
        val wv = Engine.peek() ?: return
        if (attached === wv && wv.parent === container) { fit(); return }
        detach()
        attached = wv
        (wv.parent as? ViewGroup)?.removeView(wv)
        container.addView(wv, FrameLayout.LayoutParams(Engine.VIEW_W, Engine.VIEW_H))
        fit()
    }

    private fun detach() {
        val wv = attached ?: return
        attached = null
        (wv.parent as? ViewGroup)?.removeView(wv)
    }

    /** 桌面视口 1280×800 等比缩放到容器内并居中（pivot 0,0 + translation） */
    private fun fit() {
        val wv = attached ?: return
        val cw = container.width
        val ch = container.height
        if (cw == 0 || ch == 0) return
        val s = minOf(cw.toFloat() / Engine.VIEW_W, ch.toFloat() / Engine.VIEW_H)
        wv.pivotX = 0f
        wv.pivotY = 0f
        wv.scaleX = s
        wv.scaleY = s
        wv.translationX = (cw - Engine.VIEW_W * s) / 2f
        wv.translationY = (ch - Engine.VIEW_H * s) / 2f
    }
}
