package top.ikee002.douyinfirehelper

import android.annotation.SuppressLint
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/**
 * 可视化调试（有头模式）：把引擎正在操作的离屏 WebView 挂到本页实时显示，
 * 用户可亲眼看到自动搜索/发送卡在哪一步并截图反馈。复用引擎同一个 WebView
 * （登录态与自动化状态都在里面），返回本页后引擎继续离屏运行，互不影响。
 *
 * 布局：画面卡片按 1280×800 桌面视口等比贴合居中（卡片包住画面，不再
 * 撑满整屏留下大片空白），提示收成一行胶囊紧贴顶栏。
 */
class DebugActivity : AppCompatActivity() {

    private lateinit var stage: FrameLayout
    private lateinit var card: FrameLayout
    private lateinit var container: FrameLayout
    private lateinit var emptyView: TextView
    private lateinit var refreshBtn: ImageView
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
        refreshBtn = findViewById(R.id.btn_debug_refresh)
        refreshBtn.setOnClickListener { attach(force = true) }
        stage = findViewById(R.id.debug_stage)
        card = findViewById(R.id.debug_web_card)
        container = findViewById(R.id.debug_web_container)
        emptyView = findViewById(R.id.debug_empty)
        // 卡片按圆角裁切 WebView，避免画面角顶出玻璃卡描边
        card.clipToOutline = true
        // 卡片/舞台尺寸变化（首次布局 / 旋转）时重新等比缩放居中
        container.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> fit() }
        stage.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> fit() }
    }

    override fun onResume() {
        super.onResume()
        attach()
    }

    override fun onDestroy() {
        detach()
        super.onDestroy()
    }

    private fun attach(force: Boolean = false) {
        if (!Engine.isRunning()) {
            emptyView.visibility = View.VISIBLE
            card.visibility = View.GONE
            refreshBtn.visibility = View.GONE
            return
        }
        val wv = Engine.peek() ?: return
        emptyView.visibility = View.GONE
        card.visibility = View.VISIBLE
        refreshBtn.visibility = View.VISIBLE
        if (attached === wv && wv.parent === container && !force) { fit(); return }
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

    /** 桌面视口 1280×800 等比缩放，并把画面卡片收缩到正好包住画面后居中 */
    private fun fit() {
        val wv = attached ?: return
        val sw = stage.width
        val sh = stage.height
        if (sw == 0 || sh == 0) return
        val s = minOf(sw.toFloat() / Engine.VIEW_W, sh.toFloat() / Engine.VIEW_H)
        val w = (Engine.VIEW_W * s).toInt()
        val h = (Engine.VIEW_H * s).toInt()
        // 卡片 = 画面 + 自身 6dp 内边距，让玻璃卡贴合画面而不是撑满舞台
        val lp = card.layoutParams as FrameLayout.LayoutParams
        val targetW = w + card.paddingLeft + card.paddingRight
        val targetH = h + card.paddingTop + card.paddingBottom
        if (lp.width != targetW || lp.height != targetH) {
            lp.width = targetW
            lp.height = targetH
            card.layoutParams = lp
        }
        wv.pivotX = 0f
        wv.pivotY = 0f
        wv.scaleX = s
        wv.scaleY = s
        wv.translationX = 0f
        wv.translationY = 0f
    }
}
