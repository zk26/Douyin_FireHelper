package top.ikee002.douyinfirehelper

import android.Manifest
import android.animation.ValueAnimator
import android.graphics.BitmapFactory
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.view.MotionEvent
import android.view.View
import android.view.animation.OvershootInterpolator
import android.view.animation.PathInterpolator
import android.widget.CheckBox
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.scwang.smart.refresh.layout.SmartRefreshLayout
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.time.Instant
import java.time.ZoneId
import java.util.Date
import java.util.Locale

class MainActivity : AppCompatActivity() {

    // ---------------- 视图 ----------------
    private lateinit var root: View
    private lateinit var heroDot: View
    private lateinit var heroStatus: TextView
    private lateinit var heroEngineState: TextView
    private lateinit var heroDays: TextView
    private lateinit var heroProgressText: TextView
    private lateinit var heroProgress: ProgressBar
    private lateinit var heroNext: TextView
    private lateinit var heroMascot: ImageView
    private lateinit var footVersion: TextView

    private lateinit var navOverview: LinearLayout
    private lateinit var navConfig: LinearLayout
    private lateinit var navLog: LinearLayout
    private lateinit var navAbout: LinearLayout
    private lateinit var navBar: FrameLayout
    private lateinit var navSelection: View
    private lateinit var pageOverview: View
    private lateinit var pageConfig: View
    private lateinit var pageLog: View
    private lateinit var pageAbout: View

    private lateinit var btnEngine: TextView
    private lateinit var btnPause: TextView
    private lateinit var btnTheme: ImageView

    private lateinit var ovState: TextView
    private lateinit var ovTargets: TextView
    private lateinit var ovSent: TextView
    private lateinit var ovFailed: TextView

    private lateinit var cookieInput: EditText
    private lateinit var cookieStatus: TextView
    private lateinit var cookieLoggedIn: View
    private lateinit var cookieLoggedOut: View
    private lateinit var btnClearLogin: TextView
    private lateinit var usersInput: EditText
    private lateinit var timeInput: EditText
    private lateinit var msgInput: EditText
    private lateinit var msgReigniteInput: EditText
    private lateinit var msgExpiringInput: EditText
    /** 占位符 chip 插入到「最后聚焦」的消息输入框 */
    private var lastMsgFocus: EditText? = null

    private lateinit var logText: TextView
    private lateinit var logScroll: ScrollView

    private lateinit var updateStatus: TextView

    private lateinit var friendGrid: LinearLayout
    private lateinit var friendScroll: androidx.core.widget.NestedScrollView
    private lateinit var friendEmpty: TextView
    private lateinit var friendCount: TextView
    private lateinit var btnFetchUsersConfig: TextView
    private val gridChecks = LinkedHashMap<String, CheckBox>()

    // ---------------- 状态 ----------------
    private var currentTab = 0
    private var paused = false
    private var lastStatusLabel = ""
    private var userStoppedEngine = false
    private var pendingFetchUsers = false
    private var downloadingUpdate = false
    private var navIndicatorAnimator: ValueAnimator? = null
    private var heroProgressAnimator: ValueAnimator? = null
    private var lastHeroProgress = 0
    private val fluidInterpolator = PathInterpolator(0.2f, 0f, 0f, 1f)
    private val popInterpolator = OvershootInterpolator(1.8f)

    // ---------------- 消息模板 ----------------
    // 默认模板与引擎（user.js Config.MSG）保持一致；配置页留空即用默认，写了就按用户写的来
    private val defaultMsgCustom = "续火！！续火！！     🔥火花已续 [天数] 天"
    private val defaultMsgReignite = "续火！！！ 🔥火花已断     重燃中 [重燃进度]"
    private val defaultMsgExpiring = "快点续火！！！ 火花还有 [剩余天数]消失了！"

    /** 旧版本遗留的默认/残留模板：读取时迁移为空（空 = 使用当前默认模板），不再当作用户配置参与发送 */
    private val legacyMsgDefaults = setOf(
        "续火 | 火花已续 [天数] 天", "续火 | 重燃中 [重燃进度]", "续火 | 火花即将消失 [剩余天数]",
        "续火！！续火！！🔥火花已续 [天数]", "续火！！续火！！🔥火花已续[天数]",
        "续火！！续火！！ 🔥火花已续 [天数]", "续火！！！ 🔥火花已断 重燃中 [重燃进度]",
        "快点续火！！！ 火花还有 [剩余天数]消失了！"
    )
    private var templatesPushed = false

    private data class LogLine(val level: String, val time: String, val msg: String)

    private val logLines = ArrayDeque<LogLine>()
    private val mainHandler = Handler(Looper.getMainLooper())

    private val snapshotTicker = object : Runnable {
        override fun run() {
            if (isFinishing || isDestroyed) return
            refreshSnapshot()
            mainHandler.postDelayed(this, 3000)
        }
    }

    private val eventListener: (String, String?) -> Unit = { ev, json -> onEvent(ev, json) }

    private val loginLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == RESULT_OK) {
            showCookieMasked()
            Engine.applyCookie(this)
            log("SUCCESS", "已获取并保存 Cookie")
            autoStartEngineIfNeeded()
        }
    }

    private val notifPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        log(if (granted) "SUCCESS" else "WARNING", if (granted) "通知权限已授予" else "未授予通知权限，后台进度通知可能不显示")
    }

    // ---------------- 生命周期 ----------------
    override fun onCreate(savedInstanceState: Bundle?) {
        applyTheme(ConfigStore.getTheme(this))
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // 关闭手势条对比度强制兜底，避免底部出现一块系统绘制的色块
            window.isNavigationBarContrastEnforced = false
        }
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        bindViews()
        applyWindowInsets()
        setupActions()
        setupNavMotion()
        restoreLocalConfig()
        fillConfigFromEngine()
        renderFriendGrid()
        updateThemeIcon()

        showCookieMasked()
        footVersion.text = "v${versionName()} · 抖音续火助手"
        findViewById<TextView>(R.id.about_version).text = "版本 v${versionName()} · Android"

        // 没 Cookie 时直接把用户带到配置页，减少一次猜测
        if (ConfigStore.getCookie(this).isBlank()) {
            selectTab(1, animate = false)
            log("WARNING", "还没有登录凭证，请先在「配置」页登录或粘贴 Cookie")
        }
        requestNotifPermissionIfNeeded()
        updateEngineUi()
        autoCheckUpdateIfNeeded()
        // 状态点呼吸灯：运行/等待时持续呼吸，空闲时像待机指示灯
        ValueAnimator.ofFloat(0.45f, 1f).apply {
            duration = 1200
            repeatMode = ValueAnimator.REVERSE
            repeatCount = ValueAnimator.INFINITE
            interpolator = fluidInterpolator
            addUpdateListener { heroDot.alpha = it.animatedValue as Float }
        }.start()
        // 吉祥物悬浮：轻微上下漂浮，让首屏更灵动
        val floatDy = 4f * resources.displayMetrics.density
        ValueAnimator.ofFloat(0f, -floatDy).apply {
            duration = 2600
            repeatMode = ValueAnimator.REVERSE
            repeatCount = ValueAnimator.INFINITE
            interpolator = fluidInterpolator
            addUpdateListener { heroMascot.translationY = it.animatedValue as Float }
            start()
        }
        // 快捷按钮按压回弹：按下微缩、松开弹性回位，和涟漪叠加
        listOf(
            findViewById<View>(R.id.btn_send_now),
            findViewById<View>(R.id.btn_fetch_users),
            findViewById<View>(R.id.btn_pause),
            findViewById<View>(R.id.btn_reset_day),
            btnEngine
        ).forEach { addPressBounce(it) }
    }

    override fun onResume() {
        super.onResume()
        Engine.addListener(eventListener)
        mainHandler.removeCallbacks(snapshotTicker)
        mainHandler.postDelayed(snapshotTicker, 600)
        autoStartEngineIfNeeded()
    }

    override fun onPause() {
        Engine.removeListener(eventListener)
        mainHandler.removeCallbacks(snapshotTicker)
        super.onPause()
    }

    private fun bindViews() {
        root = findViewById(R.id.root)
        heroDot = findViewById(R.id.hero_dot)
        heroStatus = findViewById(R.id.hero_status)
        heroEngineState = findViewById(R.id.hero_engine_state)
        heroDays = findViewById(R.id.hero_days)
        heroProgressText = findViewById(R.id.hero_progress_text)
        heroProgress = findViewById(R.id.hero_progress)
        heroNext = findViewById(R.id.hero_next)
        heroMascot = findViewById(R.id.hero_mascot)
        footVersion = findViewById(R.id.foot_version)

        navOverview = findViewById(R.id.nav_overview)
        navConfig = findViewById(R.id.nav_config)
        navLog = findViewById(R.id.nav_log)
        navAbout = findViewById(R.id.nav_about)
        navBar = findViewById(R.id.nav_bar)
        navSelection = findViewById(R.id.nav_selection)
        pageOverview = findViewById(R.id.page_overview)
        pageConfig = findViewById(R.id.page_config)
        pageLog = findViewById(R.id.page_log)
        pageAbout = findViewById(R.id.page_about)

        btnEngine = findViewById(R.id.btn_engine)
        btnPause = findViewById(R.id.btn_pause)
        btnTheme = findViewById(R.id.btn_theme)

        ovState = findViewById(R.id.ov_state)
        ovTargets = findViewById(R.id.ov_targets)
        ovSent = findViewById(R.id.ov_sent)
        ovFailed = findViewById(R.id.ov_failed)

        cookieInput = findViewById(R.id.cookie_input)
        cookieStatus = findViewById(R.id.cookie_status)
        cookieLoggedIn = findViewById(R.id.cookie_logged_in)
        cookieLoggedOut = findViewById(R.id.cookie_logged_out)
        btnClearLogin = findViewById(R.id.btn_clear_login)
        usersInput = findViewById(R.id.users_input)
        timeInput = findViewById(R.id.time_input)
        msgInput = findViewById(R.id.msg_input)
        msgReigniteInput = findViewById(R.id.msg_input_reignite)
        msgExpiringInput = findViewById(R.id.msg_input_expiring)

        logText = findViewById(R.id.log_text)
        logScroll = findViewById(R.id.log_scroll)

        updateStatus = findViewById(R.id.about_update_status)

        friendGrid = findViewById(R.id.friend_grid)
        friendScroll = findViewById(R.id.friend_scroll)
        friendEmpty = findViewById(R.id.friend_empty)
        friendCount = findViewById(R.id.friend_count)
        btnFetchUsersConfig = findViewById(R.id.btn_fetch_users_config)
    }

    /** Android 15 起强制边到边，这里手动吃掉系统栏高度，避免内容被状态栏压住 */
    private fun applyWindowInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
    }

    private fun setupActions() {
        navOverview.setOnClickListener { selectTab(0) }
        navConfig.setOnClickListener { selectTab(1) }
        navLog.setOnClickListener { selectTab(2) }
        navAbout.setOnClickListener { selectTab(3) }

        // 概览页下拉刷新：手动拉一下立刻同步引擎快照；头部透明底贴合玻璃风
        (pageOverview as? SmartRefreshLayout)?.let { refresh ->
            refresh.setEnableLoadMore(false)
            refresh.setPrimaryColorsId(
                android.R.color.transparent,
                R.color.dfh_primary,
                R.color.dfh_text_dim,
                R.color.dfh_text_mute
            )
            refresh.setOnRefreshListener {
                refreshSnapshot()
                log("INFO", "已手动刷新概览数据")
                refresh.finishRefresh(1200)
            }
        }

        findViewById<View>(R.id.btn_homepage).setOnClickListener { openUrl("https://www.ikee002.top/") }
        findViewById<View>(R.id.btn_opensource).setOnClickListener { openUrl("https://github.com/zk26/Douyin_FireHelper") }
        findViewById<View>(R.id.btn_check_update).setOnClickListener { checkUpdate(manual = true) }

        btnEngine.setOnClickListener { toggleEngine() }
        btnPause.setOnClickListener { togglePause() }
        btnTheme.setOnClickListener { cycleTheme() }

        findViewById<TextView>(R.id.btn_debug).setOnClickListener {
            if (!Engine.isRunning()) { toast("请先启动引擎"); return@setOnClickListener }
            startActivity(Intent(this, DebugActivity::class.java))
        }

        findViewById<TextView>(R.id.btn_send_now).setOnClickListener {
            if (!Engine.isRunning()) { toast("请先启动引擎"); return@setOnClickListener }
            Engine.command("start", null)
            log("INFO", "已下发「立即发送」")
        }

        findViewById<TextView>(R.id.btn_fetch_users).setOnClickListener { fetchUsers() }
        btnFetchUsersConfig.setOnClickListener { fetchUsers() }
        findViewById<TextView>(R.id.btn_pick_friends).setOnClickListener { showFriendPicker() }

        findViewById<TextView>(R.id.btn_reset_day).setOnClickListener {
            if (!Engine.isRunning()) { toast("请先启动引擎"); return@setOnClickListener }
            Engine.command("resetDay", null)
            log("INFO", "已重置今日状态")
        }

        btnClearLogin.setOnClickListener {
            ConfigStore.saveCookie(this, "")
            if (Engine.isRunning()) {
                EngineService.stop(this)
                log("INFO", "已清除登录信息，引擎已停止")
            } else {
                log("INFO", "已清除登录信息")
            }
            updateEngineUi()
            showCookieMasked()
            toast("已清除登录信息")
        }

        findViewById<TextView>(R.id.btn_login).setOnClickListener {
            loginLauncher.launch(Intent(this, LoginActivity::class.java))
        }

        findViewById<TextView>(R.id.btn_save_cookie).setOnClickListener {
            val input = cookieInput.text.toString()
            if (input.isBlank()) {
                if (ConfigStore.getCookie(this).isNotBlank()) {
                    // 输入框为空但已有凭证：直接复用已保存的 Cookie
                    Engine.applyCookie(this)
                    log("SUCCESS", "Cookie 已生效（使用已保存的登录凭证）")
                } else {
                    toast("请先扫码登录或粘贴 Cookie")
                }
                return@setOnClickListener
            }
            ConfigStore.saveCookie(this, input)
            Engine.applyCookie(this)
            showCookieMasked()
            log("SUCCESS", "Cookie 已保存")
        }

        // 配置自动保存：不再有「应用配置」按钮，改动即存（引擎运行中才即时下发）
        timeInput.setOnFocusChangeListener { _, hasFocus ->
            if (!hasFocus) autoSaveConfig()
        }
        listOf(msgInput, msgReigniteInput, msgExpiringInput).forEach { input ->
            input.setOnFocusChangeListener { v, hasFocus ->
                if (hasFocus) lastMsgFocus = v as EditText else autoSaveConfig()
            }
        }

        findViewById<ImageView>(R.id.btn_clear_log).setOnClickListener {
            logLines.clear()
            logText.text = "已清空"
            logText.setTextColor(color(R.color.dfh_text_dim))
        }

        findViewById<ImageView>(R.id.btn_copy_log).setOnClickListener {
            val cm = getSystemService(CLIPBOARD_SERVICE) as android.content.ClipboardManager
            cm.setPrimaryClip(android.content.ClipData.newPlainText("dfh-log", logText.text.toString()))
            toast("日志已复制")
        }

        // 时间快捷填充
        val timeChips = mapOf(
            R.id.chip_t1 to "00:01:00",
            R.id.chip_t2 to "07:30:00",
            R.id.chip_t3 to "12:00:00",
            R.id.chip_t4 to "21:00:00"
        )
        timeChips.forEach { (id, value) ->
            findViewById<TextView>(id).setOnClickListener { timeInput.setText(value) }
        }

        // 消息占位符插入：插到最后聚焦的模板输入框
        val msgChips = mapOf(
            R.id.chip_m1 to "[天数]",
            R.id.chip_m2 to "[重燃进度]",
            R.id.chip_m3 to "[剩余天数]",
            R.id.chip_m4 to "[重燃当前]",
            R.id.chip_m5 to "[重燃总数]"
        )
        msgChips.forEach { (id, token) ->
            findViewById<TextView>(id).setOnClickListener {
                val target = lastMsgFocus ?: msgInput
                val start = target.selectionStart.coerceAtLeast(0)
                target.text.insert(start, token)
                autoSaveConfig()
            }
        }
    }

    // ---------------- 主题 ----------------
    private fun applyTheme(theme: String) {
        val mode = when (theme) {
            "light" -> AppCompatDelegate.MODE_NIGHT_NO
            "dark" -> AppCompatDelegate.MODE_NIGHT_YES
            else -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
        }
        AppCompatDelegate.setDefaultNightMode(mode)
    }

    private fun cycleTheme() {
        val next = when (ConfigStore.getTheme(this)) {
            "auto" -> "light"
            "light" -> "dark"
            else -> "auto"
        }
        ConfigStore.saveTheme(this, next)
        applyTheme(next)
        updateThemeIcon()
        toast(
            when (next) {
                "light" -> "已切换亮色主题"
                "dark" -> "已切换暗色主题"
                else -> "已跟随系统主题"
            }
        )
    }

    private fun updateThemeIcon() {
        val icon = when (ConfigStore.getTheme(this)) {
            "light" -> R.drawable.ic_sun
            "dark" -> R.drawable.ic_moon
            else -> R.drawable.ic_theme_auto
        }
        btnTheme.setImageResource(icon)
    }

    // ---------------- 登录状态 ----------------
    /** 只展示登录状态（登录成功 / 已过期），不再把 Cookie 内容展示给用户；真实值始终存在 ConfigStore。
     *  已登录：状态 + 「清除登录」，隐藏输入区；未登录：只显示输入区 */
    private fun showCookieMasked() {
        val c = ConfigStore.getCookie(this)
        cookieInput.setText("")
        if (c.isBlank()) {
            cookieLoggedIn.visibility = View.GONE
            cookieLoggedOut.visibility = View.VISIBLE
            return
        }
        cookieLoggedOut.visibility = View.GONE
        cookieLoggedIn.visibility = View.VISIBLE
        cookieStatus.text = "✅ 登录成功"
        cookieStatus.setTextColor(ContextCompat.getColor(this, R.color.dfh_success))
    }

    // ---------------- 引擎自动启动 ----------------
    /** 已有登录凭证时自动拉起引擎，省去手动点「启动引擎」 */
    private fun autoStartEngineIfNeeded() {
        if (Engine.isRunning()) return
        if (userStoppedEngine) return
        if (ConfigStore.getCookie(this).isBlank()) return
        EngineService.start(this)
        log("INFO", "检测到已登录，已自动启动引擎")
        updateEngineUi()
    }

    // ---------------- 自动更新 ----------------
    /** 每次进入应用都检查一次：发现新版本立即弹窗提醒 */
    private fun autoCheckUpdateIfNeeded() {
        Updater.check(this) { result ->
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                val latest = result.latest
                // 每次检查前探测的代理状态写入运行日志，便于排查「为什么没弹更新」
                result.proxyNote?.let { log("INFO", "更新源探测：$it") }
                when {
                    // 自动检查失败保持静默，避免断网时每次启动都报错
                    latest == null -> Unit
                    result.newer -> {
                        updateStatus.text = withProxyNote("发现新版本 v${latest.version}", result.proxyNote)
                        // 同一版本当天点过「稍后」不再重复打扰，隔天或出新版本会重新提醒
                        if (!Updater.isDismissedToday(this, latest.version)) promptUpdate(latest)
                    }
                    else -> updateStatus.text = withProxyNote("已是最新版本 v${versionName()}", result.proxyNote)
                }
            }
        }
    }

    private fun checkUpdate(manual: Boolean) {
        updateStatus.text = "正在检查更新…"
        if (manual) toast("正在检查更新…")
        Updater.check(this) { result ->
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                val latest = result.latest
                when {
                    latest == null -> {
                        updateStatus.text = "检查更新失败 · 请检查网络"
                        if (manual) toast(listOfNotNull(result.error, result.proxyNote).joinToString("；"))
                    }
                    result.newer -> {
                        updateStatus.text = withProxyNote("发现新版本 v${latest.version}", result.proxyNote)
                        promptUpdate(latest)
                    }
                    else -> {
                        updateStatus.text = withProxyNote("已是最新版本 v${versionName()}", result.proxyNote)
                        if (manual) toast("已是最新版本")
                    }
                }
            }
        }
    }

    /** 状态行下方补一行代理探测结论，让「代理有没有问题」每次检查都可见 */
    private fun withProxyNote(base: String, note: String?): CharSequence =
        if (note == null) base else "$base\n$note"

    /** 版本对比文案：v本地 → v最新，箭头弱化、新版主色加粗 */
    private fun versionCompare(local: String, remote: String): CharSequence {
        val sb = SpannableStringBuilder()
        sb.append("v$local")
        val arrowStart = sb.length
        sb.append("  →  ")
        sb.setSpan(
            ForegroundColorSpan(color(R.color.dfh_text_mute)),
            arrowStart, sb.length, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
        )
        val newStart = sb.length
        sb.append("v$remote")
        sb.setSpan(ForegroundColorSpan(color(R.color.dfh_primary)), newStart, sb.length, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
        sb.setSpan(StyleSpan(Typeface.BOLD), newStart, sb.length, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
        return sb
    }

    /** 把 latest.json 里带 Markdown 的更新说明整理成纯文本条目（去 ** / 反引号 / 列表符号） */
    private fun cleanChangelog(raw: String): CharSequence {
        val items = raw.lines()
            .map { it.trim() }
            .map { it.replace(Regex("^[-*+·•]\\s*"), "") }
            .map { it.replace(Regex("^#+\\s*"), "") }
            .map { it.replace("**", "").replace("__", "").replace("`", "") }
            .filter { it.isNotEmpty() }
            .take(8)
        if (items.isEmpty()) return "本次更新包含若干改进与修复。"
        val sb = SpannableStringBuilder()
        items.forEachIndexed { index, item ->
            if (index > 0) sb.append("\n")
            val start = sb.length
            sb.append("•  ")
            sb.setSpan(
                ForegroundColorSpan(color(R.color.dfh_primary)),
                start, sb.length, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
            )
            sb.append(item)
        }
        return sb
    }

    private fun promptUpdate(release: Updater.Release) {
        val view = layoutInflater.inflate(R.layout.dialog_update, null)
        // 版本对比：v本地 → v最新（最新版主色加粗，一眼看出要升到哪版）
        val versionLine = view.findViewById<TextView>(R.id.update_version_line)
        versionLine.text = versionCompare(versionName(), release.version)

        val changelog = view.findViewById<TextView>(R.id.update_changelog)
        changelog.text = cleanChangelog(release.changelog)
        // 条目多时可滚动查看，避免长内容把弹窗撑太高
        changelog.movementMethod = android.text.method.ScrollingMovementMethod.getInstance()

        val choices = view.findViewById<View>(R.id.update_choices)
        val progressBox = view.findViewById<View>(R.id.update_progress_box)
        val bar = view.findViewById<ProgressBar>(R.id.update_progress)
        val progressText = view.findViewById<TextView>(R.id.update_progress_text)
        val spinner = view.findViewById<ProgressBar>(R.id.update_spinner)
        val dialog = androidx.appcompat.app.AlertDialog.Builder(this)
            .setView(view)
            .setCancelable(false)
            .create()

        view.findViewById<View>(R.id.btn_update_later).setOnClickListener {
            dialog.dismiss()
            // 同一版本当天不再重复弹窗，隔天或出新版本会再次提醒
            Updater.markDismissed(this, release.version)
            updateStatus.text = "发现新版本 v${release.version} · 已推迟"
        }
        view.findViewById<View>(R.id.btn_update_now).setOnClickListener {
            if (downloadingUpdate) return@setOnClickListener
            choices.visibility = View.GONE
            progressBox.visibility = View.VISIBLE
            spinner.visibility = View.GONE
            startUpdate(release, bar, progressText, spinner, dialog)
        }
        dialog.show()
        // 玻璃卡圆角：去掉系统默认灰底遮罩下的直角窗口背景
        dialog.window?.setBackgroundDrawableResource(android.R.color.transparent)
    }

    private fun startUpdate(
        release: Updater.Release,
        bar: ProgressBar,
        progressText: TextView,
        spinner: ProgressBar,
        dialog: androidx.appcompat.app.AlertDialog
    ) {
        // 清单偶发是旧占位态（url=发布页）：按固定资产名推导直链，依旧应用内下载，绝不跳浏览器。
        // 此时 sha256 是旧版本残留值不可信，置空让 Updater 跳过校验（GitHub 直链 + TLS 已可信）。
        var rel = release
        if (!rel.url.contains("/releases/download/")) {
            rel = rel.copy(
                url = "https://github.com/zk26/Douyin_FireHelper/releases/download/v${rel.version}/DouyinFireHelper.apk",
                sha256 = ""
            )
        }
        downloadingUpdate = true
        bar.progress = 0
        spinner.visibility = View.GONE
        progressText.text = "正在选择最快线路…"

        Updater.download(
            this,
            rel,
            onProgress = { pct ->
                runOnUiThread {
                    if (!isFinishing) {
                        bar.progress = pct
                        if (pct >= 100) {
                            // 下载满 100% 后还有 sha256 校验 + 拉起安装器的间隙，转圈提示「准备安装」
                            spinner.visibility = View.VISIBLE
                            progressText.text = "正在准备安装…"
                        } else {
                            spinner.visibility = View.GONE
                            progressText.text = "正在下载 $pct%"
                        }
                    }
                }
            },
            onDone = { apk, err ->
                runOnUiThread {
                    downloadingUpdate = false
                    if (!isFinishing && dialog.isShowing) dialog.dismiss()
                    if (apk == null) {
                        updateStatus.text = "下载失败 · " + (err ?: "未知错误")
                        toast(err ?: "下载失败")
                        log("ERROR", "更新下载失败：${err ?: "未知错误"}")
                    } else {
                        // 终极兜底：安装前读 APK 的实际 versionName，与目标版本不符一律拒绝
                        // （杜绝任何环节错位导致「通知 5.4.3、装出 5.4.2」）
                        val apkVer = try {
                            packageManager.getPackageArchiveInfo(apk.absolutePath, 0)?.versionName
                        } catch (_: Throwable) { null }
                        if (apkVer != release.version) {
                            apk.delete()
                            val msg = "安装包版本异常（得到 v$apkVer，目标 v${release.version}），已拒绝安装，请重试"
                            updateStatus.text = "更新中断 · " + msg
                            toast(msg)
                            log("ERROR", msg)
                        } else {
                            log("SUCCESS", "已下载 v${release.version} 安装包，正在拉起安装器")
                            if (Updater.install(this, apk)) {
                                updateStatus.text = "已下载 v${release.version}，请按系统提示完成安装"
                            } else {
                                updateStatus.text = "请先允许「安装未知应用」，再点「检查更新」重试"
                                toast("请允许本应用安装应用后重试")
                            }
                        }
                    }
                }
            }
        )
    }

    // ---------------- 底部导航切换 ----------------
    private fun setupNavMotion() {
        navBar.addOnLayoutChangeListener { _, left, _, right, _, oldLeft, _, oldRight, _ ->
            if (right - left != oldRight - oldLeft) moveNavSelection(currentTab, animate = false)
        }
        navBar.post { moveNavSelection(currentTab, animate = false) }
    }

    /** 选中玻璃块随点击滑动，途中轻微拉伸，避免生硬的背景瞬切 */
    private fun moveNavSelection(index: Int, animate: Boolean) {
        val targets = arrayOf(navOverview, navConfig, navLog, navAbout)
        val target = targets[index]
        if (target.width == 0 || navBar.width == 0) return
        if (navSelection.width != target.width) {
            navSelection.layoutParams.width = target.width
            navSelection.requestLayout()
        }
        navSelection.pivotX = target.width / 2f
        navSelection.pivotY = target.height / 2f
        val targetX = target.left.toFloat()
        navIndicatorAnimator?.cancel()
        if (!animate) {
            navSelection.translationX = targetX
            navSelection.scaleX = 1f
            navSelection.scaleY = 1f
            return
        }
        val startX = navSelection.translationX
        navIndicatorAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 340
            interpolator = fluidInterpolator
            addUpdateListener { animator ->
                val progress = animator.animatedValue as Float
                navSelection.translationX = startX + (targetX - startX) * progress
                val liquid = kotlin.math.sin(progress * Math.PI).toFloat()
                navSelection.scaleX = 1f + 0.045f * liquid
                navSelection.scaleY = 1f - 0.035f * liquid
            }
            start()
        }
    }

    private fun selectTab(index: Int, animate: Boolean = true) {
        val previous = currentTab
        if (index == previous && animate) return
        currentTab = index
        val pages = arrayOf(pageOverview, pageConfig, pageLog, pageAbout)
        val navs = arrayOf(navOverview, navConfig, navLog, navAbout)
        val iconIds = intArrayOf(R.id.nav_icon_overview, R.id.nav_icon_config, R.id.nav_icon_log, R.id.nav_icon_about)
        val labelIds = intArrayOf(R.id.nav_label_overview, R.id.nav_label_config, R.id.nav_label_log, R.id.nav_label_about)
        val dy = resources.displayMetrics.density

        if (animate) {
            val direction = if (index > previous) 1f else -1f
            pages.forEachIndexed { i, view ->
                view.animate().cancel()
                if (i != previous && i != index) {
                    view.visibility = View.GONE
                    view.alpha = 1f
                    view.translationX = 0f
                    view.translationY = 0f
                }
            }
            val oldPage = pages[previous]
            oldPage.visibility = View.VISIBLE
            oldPage.animate()
                .alpha(0f)
                .translationX(-direction * 16 * dy)
                .setDuration(150)
                .setInterpolator(fluidInterpolator)
                .withEndAction {
                    if (currentTab != previous) oldPage.visibility = View.GONE
                    oldPage.alpha = 1f
                    oldPage.translationX = 0f
                }
                .start()

            val newPage = pages[index]
            newPage.visibility = View.VISIBLE
            newPage.alpha = 0f
            newPage.translationX = direction * 28 * dy
            newPage.translationY = 0f
            newPage.animate()
                .alpha(1f)
                .translationX(0f)
                .setStartDelay(35)
                .setDuration(290)
                .setInterpolator(fluidInterpolator)
                .start()
        } else {
            pages.forEachIndexed { i, view ->
                view.animate().cancel()
                view.visibility = if (i == index) View.VISIBLE else View.GONE
                view.alpha = 1f
                view.translationX = 0f
                view.translationY = 0f
            }
        }

        navs.forEachIndexed { i, nav ->
            val selected = i == index
            val icon = nav.findViewById<ImageView>(iconIds[i])
            icon.setColorFilter(color(if (selected) R.color.dfh_primary else R.color.dfh_text_mute))
            icon.animate().cancel()
            if (selected && animate) {
                icon.scaleX = 0.86f
                icon.scaleY = 0.86f
                icon.animate().scaleX(1f).scaleY(1f).setDuration(280).setInterpolator(fluidInterpolator).start()
            } else {
                icon.scaleX = 1f
                icon.scaleY = 1f
            }
            val label = nav.findViewById<TextView>(labelIds[i])
            label.setTextColor(color(if (selected) R.color.dfh_primary else R.color.dfh_text_mute))
            label.setTypeface(null, if (selected) Typeface.BOLD else Typeface.NORMAL)
        }
        moveNavSelection(index, animate)
        if (index == 1) renderFriendGrid()
    }

    // ---------------- 引擎 ----------------
    private fun requestNotifPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    private fun toggleEngine() {
        if (Engine.isRunning()) {
            userStoppedEngine = true
            EngineService.stop(this)
            log("INFO", "引擎已停止")
        } else {
            if (ConfigStore.getCookie(this).isBlank()) {
                toast("请先登录或填写 Cookie")
                selectTab(1)
                return
            }
            userStoppedEngine = false
            EngineService.start(this)
            log("INFO", "引擎启动中…")
        }
        updateEngineUi()
    }

    private fun togglePause() {
        if (!Engine.isRunning()) { toast("请先启动引擎"); return@togglePause }
        Engine.command("togglePause", null)
        paused = !paused
        log("INFO", if (paused) "已暂停，点「继续」恢复" else "已继续")
        updatePauseButton(animate = true)
    }

    private fun updateEngineUi() {
        val running = Engine.isRunning()
        // 引擎开关文案 + 图标：变化时做翻转换装动画（火焰 ↔ 停止）
        val label = if (running) "停止引擎" else "启动引擎"
        val icon = if (running) R.drawable.ic_stop else R.drawable.ic_fire
        if (btnEngine.text.toString() != label) {
            flipSwap(btnEngine) {
                btnEngine.text = label
                btnEngine.setCompoundDrawablesRelativeWithIntrinsicBounds(icon, 0, 0, 0)
            }
        }
        if (running) {
            popText(ovState, "运行中")
            heroEngineState.text = "引擎运行中"
        } else {
            popText(ovState, "未启动")
            heroEngineState.text = "引擎未运行"
            setHeroStatus("未启动", R.color.dfh_text_mute)
            popText(heroDays, "--")
            popText(heroProgressText, "0 / 0")
            animateProgressBar(0)
            heroNext.text = "下次发送 · 等待设定"
            paused = false
            updatePauseButton()
        }
    }

    private fun updatePauseButton(animate: Boolean = false) {
        val label = if (paused) "继续" else "暂停"
        val icon = if (paused) R.drawable.ic_play else R.drawable.ic_pause
        if (animate) {
            flipSwap(btnPause) {
                btnPause.text = label
                btnPause.setCompoundDrawablesRelativeWithIntrinsicBounds(icon, 0, 0, 0)
            }
        } else if (btnPause.text.toString() != label) {
            btnPause.text = label
            btnPause.setCompoundDrawablesRelativeWithIntrinsicBounds(icon, 0, 0, 0)
        }
    }

    // ---------------- 动画助手 ----------------

    /** 翻转换装：视图绕 Y 轴转到 90°（侧面）时替换内容，再从 -90° 转回来，像硬币翻面 */
    private fun flipSwap(view: View, update: () -> Unit) {
        view.animate().cancel()
        view.animate()
            .rotationY(90f)
            .setDuration(110)
            .setInterpolator(fluidInterpolator)
            .withEndAction {
                update()
                view.rotationY = -90f
                view.animate()
                    .rotationY(0f)
                    .setDuration(150)
                    .setInterpolator(fluidInterpolator)
                    .start()
            }
            .start()
    }

    /** 数值变化弹跳：文本变了才动，缩小后弹性回位，一眼看出哪个数刚更新 */
    private fun popText(view: TextView, newText: String) {
        if (view.text.toString() == newText) return
        view.text = newText
        view.animate().cancel()
        view.scaleX = 0.72f
        view.scaleY = 0.72f
        view.animate()
            .scaleX(1f).scaleY(1f)
            .setDuration(260)
            .setInterpolator(popInterpolator)
            .start()
    }

    /** 进度条平滑推进：从上次进度滑到新进度，不跳变 */
    private fun animateProgressBar(target: Int) {
        if (lastHeroProgress == target) return
        heroProgressAnimator?.cancel()
        heroProgressAnimator = ValueAnimator.ofInt(lastHeroProgress, target).apply {
            duration = 520
            interpolator = fluidInterpolator
            addUpdateListener { heroProgress.progress = it.animatedValue as Int }
            start()
        }
        lastHeroProgress = target
    }

    /** 按压回弹：按下微缩提示「按到了」，松开弹性回位；不消费事件，涟漪照常触发 */
    private fun addPressBounce(v: View) {
        v.setOnTouchListener { view, ev ->
            when (ev.actionMasked) {
                MotionEvent.ACTION_DOWN -> view.animate().scaleX(0.96f).scaleY(0.96f).setDuration(80).start()
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
                    view.animate().scaleX(1f).scaleY(1f).setDuration(180).setInterpolator(fluidInterpolator).start()
            }
            false
        }
    }

    private fun refreshSnapshot() {
        // 每次快照同步刷新引擎开关文案，覆盖「自动启动后按钮文案没跟上」的情况
        updateEngineUi()
        if (!Engine.isRunning()) return
        Engine.querySnapshot { snap ->
            if (snap == null) return@querySnapshot
            paused = snap.optBoolean("paused", paused)
            updatePauseButton()

            val sent = snap.optInt("sentCount", 0)
            val total = snap.optInt("totalUsers", 0)
            popText(heroProgressText, "$sent / $total")
            animateProgressBar(if (total > 0) (sent * 100 / total).coerceIn(0, 100) else 0)
            popText(ovSent, sent.toString())
            popText(ovTargets, "$total 人")

            val failed = snap.optJSONArray("failedList")?.length() ?: 0
            popText(ovFailed, failed.toString())

            val days = snap.optInt("fireDays", 0)
            popText(heroDays, if (days > 0) days.toString() else "--")

            heroNext.text = "下次发送 · " + formatNextTime(snap.optString("nextTime", ""))

            val state = snap.optString("state", "")
            if (state.isNotBlank()) {
                setHeroStatus(stateLabel(state), stateColor(state))
                popText(ovState, if (paused) "已暂停" else stateLabel(state))
            }
        }
    }

    private fun formatNextTime(raw: String): String {
        if (raw.isBlank() || raw == "null") return "等待设定"
        return try {
            val time = Instant.parse(raw).atZone(ZoneId.systemDefault())
            String.format(Locale.getDefault(), "%02d:%02d", time.hour, time.minute)
        } catch (_: Throwable) {
            "等待设定"
        }
    }

    /** 启动时把本地持久化的配置恢复到表单（目标好友 / 发送时间 / 三条模板） */
    private fun restoreLocalConfig() {
        migrateLegacyTemplates()
        val targets = ConfigStore.getTargets(this)
        if (targets.isNotBlank() && usersInput.text.isBlank()) usersInput.setText(targets)
        val time = ConfigStore.getSendTime(this)
        if (time.isNotBlank() && timeInput.text.isBlank()) timeInput.setText(time)
        val custom = ConfigStore.getMsgCustom(this)
        if (custom.isNotBlank() && msgInput.text.isBlank()) msgInput.setText(custom)
        val reignite = ConfigStore.getMsgReignite(this)
        if (reignite.isNotBlank() && msgReigniteInput.text.isBlank()) msgReigniteInput.setText(reignite)
        val expiring = ConfigStore.getMsgExpiring(this)
        if (expiring.isNotBlank() && msgExpiringInput.text.isBlank()) msgExpiringInput.setText(expiring)
    }

    /** 配置改动即存：写本地持久化；引擎运行中时同步下发引擎 */
    private fun autoSaveConfig() {
        val users = usersInput.text.toString()
        val time = timeInput.text.toString().trim()
        val msg = msgInput.text.toString()
        val msgReignite = msgReigniteInput.text.toString()
        val msgExpiring = msgExpiringInput.text.toString()

        ConfigStore.saveTargets(this, users)
        ConfigStore.saveSendTime(this, time)
        ConfigStore.saveMsgCustom(this, msg)
        ConfigStore.saveMsgReignite(this, msgReignite)
        ConfigStore.saveMsgExpiring(this, msgExpiring)

        if (!Engine.isRunning()) return
        if (users.isNotBlank()) {
            Engine.command("setTargetUsers", JSONObject().put("list", users).toString())
        }
        val cfg = JSONObject()
        if (time.isNotBlank()) cfg.put("sendTime", time)
        if (msg.isNotBlank()) cfg.put("customMessage", msg)
        if (msgReignite.isNotBlank()) cfg.put("reigniteMessage", msgReignite)
        if (msgExpiring.isNotBlank()) cfg.put("expiringMessage", msgExpiring)
        if (cfg.length() > 0) Engine.command("setConfig", cfg.toString())
    }

    /** 旧版默认模板残留在用户配置里会一直盖着新默认值，启动时迁移为空（空 = 用当前默认模板） */
    private fun migrateLegacyTemplates() {
        val c = ConfigStore.getMsgCustom(this).trim()
        if (c.isNotBlank() && c in legacyMsgDefaults) ConfigStore.saveMsgCustom(this, "")
        val r = ConfigStore.getMsgReignite(this).trim()
        if (r.isNotBlank() && r in legacyMsgDefaults) ConfigStore.saveMsgReignite(this, "")
        val e = ConfigStore.getMsgExpiring(this).trim()
        if (e.isNotBlank() && e in legacyMsgDefaults) ConfigStore.saveMsgExpiring(this, "")
    }

    /**
     * 引擎就绪即下发消息模板：配置页留空 = 当前版本默认模板（顺带覆盖引擎 WebView 里
     * 旧版本残留的 localStorage 默认值），用户写了 = 按用户写的来。每次页面重载都发，幂等。
     */
    private fun pushMsgTemplatesToEngine() {
        val custom = ConfigStore.getMsgCustom(this).trim()
        val reignite = ConfigStore.getMsgReignite(this).trim()
        val expiring = ConfigStore.getMsgExpiring(this).trim()
        val cfg = JSONObject()
        cfg.put("customMessage", custom.ifBlank { defaultMsgCustom })
        cfg.put("reigniteMessage", reignite.ifBlank { defaultMsgReignite })
        cfg.put("expiringMessage", expiring.ifBlank { defaultMsgExpiring })
        Engine.command("setConfig", cfg.toString())
        if (!templatesPushed) {
            templatesPushed = true
            log("INFO", if (custom.isBlank()) "已下发消息模板（自定义消息留空，用默认模板）" else "已下发消息模板（按配置页设置）")
        }
    }

    /** 引擎里已有的配置回填到表单，避免用户在手机上重复输入 */
    private fun fillConfigFromEngine() {
        Engine.query("snapshot", null) { text ->
            val snap = try { text?.let { JSONObject(it) } } catch (_: Throwable) { null } ?: return@query
            val cfg = snap.optJSONObject("config") ?: return@query
            if (usersInput.text.isBlank()) {
                val users = cfg.optString("targetUsernames", "")
                if (users.isNotBlank()) {
                    usersInput.setText(users)
                    renderFriendGrid()
                }
            }
            if (timeInput.text.isBlank()) {
                val t = cfg.optString("sendTime", "")
                if (t.isNotBlank()) timeInput.setText(t)
            }
            // 消息模板不回填：配置页留空 = 使用当前版本默认模板，避免把引擎里旧版残留当作用户配置
        }
    }

    private fun fetchUsers() {
        if (!Engine.isRunning()) { toast("请先启动引擎"); return }
        if (!Engine.isPageReady()) {
            pendingFetchUsers = true
            toast("抖音页面还在加载，就绪后自动获取…")
            log("INFO", "页面仍在加载，引擎就绪后将自动获取好友列表")
            return
        }
        doFetchUsers()
    }

    private fun doFetchUsers() {
        pendingFetchUsers = false
        toast("正在读取好友列表…")
        log("INFO", "开始读取会话列表中的好友…")
        Engine.query("getUserList", null) { text ->
            val obj = try { text?.let { JSONObject(it) } } catch (_: Throwable) { null }
            if (obj == null) {
                toast("读取超时或页面未就绪，请稍后重试")
                log("WARNING", "好友列表读取失败：引擎无响应（可能页面还没加载完）")
                return@query
            }
            val arr: JSONArray? = obj.optJSONArray("users")
            if (arr == null || arr.length() == 0) {
                toast("没有读到好友，请确认已登录且会话列表已加载")
                log("WARNING", "好友列表为空 source=${obj.optString("source")} dom=${obj.optInt("domCount")} api=${obj.optInt("apiCount")}")
                return@query
            }
            val avatars = obj.optJSONObject("avatars") ?: JSONObject()
            // 与已存好友合并（按名字去重，新扫描结果补充头像/火花），多次获取累积补全
            val merged = LinkedHashMap<String, FriendStore.Friend>()
            FriendStore.load(this).forEach { f -> merged[f.name] = f }
            for (i in 0 until arr.length()) {
                val n = arr.optString(i, "").trim()
                if (n.isEmpty()) continue
                val av = avatars.optString(n, "")
                val old = merged[n]
                merged[n] = if (!av.isBlank() || old == null) FriendStore.Friend(n, av.ifBlank { old?.avatar ?: "" }) else old
            }
            val friends = merged.values.toList()
            FriendStore.save(this, friends)
            log("SUCCESS", "已获取 ${arr.length()} 位会话好友，累计 ${friends.size} 位，可在「目标好友」卡片勾选")
            runOnUiThread {
                // 移除已不在列表中的旧选择，保持发送顺序与好友列表一致
                val names = friends.map { it.name }.toSet()
                val keep = usersInput.text.toString()
                    .split('\n').map { it.trim() }
                    .filter { it.isNotEmpty() && names.contains(it) }
                usersInput.setText(keep.joinToString("\n"))
                ConfigStore.saveTargets(this, keep.joinToString("\n"))
                renderFriendGrid()
            }
        }
    }

    // ---------------- 好友列表（内联两列） ----------------
    /** 与电脑端一致：两列展示头像 + 复选框，勾选即写入 users_input 并同步引擎 */
    private fun renderFriendGrid() {
        if (!::friendGrid.isInitialized) return
        val friends = FriendStore.load(this)
        val selectedNow = usersInput.text.toString()
            .split('\n').map { it.trim() }.filter { it.isNotEmpty() }.toSet()
        val dy = resources.displayMetrics.density
        val dp = { v: Int -> (v * dy).toInt() }

        friendGrid.removeAllViews()
        gridChecks.clear()
        friendEmpty.visibility = if (friends.isEmpty()) View.VISIBLE else View.GONE
        friendScroll.visibility = if (friends.isEmpty()) View.GONE else View.VISIBLE
        btnFetchUsersConfig.text = if (friends.isEmpty()) "获取好友" else "再次获取好友"

        friends.chunked(2).forEach { pair ->
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            pair.forEach { f -> row.addView(buildFriendCell(f, selectedNow.contains(f.name))) }
            // 最后一行只有一个人时补位，保持两列等宽
            if (pair.size == 1) row.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
            friendGrid.addView(row)
        }

        updateFriendCount(friends)
        // 长列表限制在 360dp 内滚动，避免配置页被拉得过长
        friendScroll.post {
            val child = friendScroll.getChildAt(0) ?: return@post
            val maxH = (360 * dy).toInt()
            val target = if (child.height > maxH) maxH else LinearLayout.LayoutParams.WRAP_CONTENT
            if (friendScroll.layoutParams.height != target) {
                friendScroll.layoutParams = friendScroll.layoutParams.apply { height = target }
                friendScroll.requestLayout()
            }
        }
    }

    private fun buildFriendCell(friend: FriendStore.Friend, checked: Boolean): View {
        val dy = resources.displayMetrics.density
        val dp = { v: Int -> (v * dy).toInt() }
        val cell = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = android.view.Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setPadding(dp(4), dp(4), dp(4), dp(4))
            setBackgroundResource(R.drawable.ripple_friend_row)
        }
        val cb = CheckBox(this).apply {
            isChecked = checked
            minimumWidth = 0
            minimumHeight = 0
            setPadding(0, 0, 0, 0)
        }
        val avatar = ImageView(this).apply {
            val size = dp(26)
            layoutParams = LinearLayout.LayoutParams(size, size).apply { marginStart = dp(2) }
            setBackgroundResource(R.drawable.bg_avatar)
            clipToOutline = true
            setImageBitmap(badgeAvatar(friend.name))
            if (friend.avatar.isNotBlank()) loadAvatar(friend.avatar, this)
        }
        val name = TextView(this).apply {
            text = friend.name
            textSize = 13f
            setTextColor(color(R.color.dfh_text))
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(6)
                marginEnd = dp(2)
            }
        }
        cell.setOnClickListener { cb.isChecked = !cb.isChecked }
        cb.setOnCheckedChangeListener { _, _ -> syncSelectedFromGrid() }
        cell.addView(cb)
        cell.addView(avatar)
        cell.addView(name)
        gridChecks[friend.name] = cb
        return cell
    }

    /** 按好友列表顺序汇总勾选结果，写回隐藏输入框并下发引擎 */
    private fun syncSelectedFromGrid() {
        val friends = FriendStore.load(this)
        val ordered = friends.map { it.name }.filter { gridChecks[it]?.isChecked == true }
        val joined = ordered.joinToString("\n")
        usersInput.setText(joined)
        ConfigStore.saveTargets(this, joined)
        updateFriendCount(friends)
        if (Engine.isRunning()) {
            Engine.command("setTargetUsers", JSONObject().put("list", joined).toString())
        }
    }

    private fun updateFriendCount(friends: List<FriendStore.Friend>) {
        val selected = friends.count { gridChecks[it.name]?.isChecked == true }
        friendCount.text = "已选 $selected / ${friends.size} 人"
    }

    // ---------------- 好友选择弹窗 ----------------
    private val avatarCache = HashMap<String, android.graphics.Bitmap>()
    private val avatarPool = java.util.concurrent.Executors.newFixedThreadPool(4)

    private fun showFriendPicker() = showFriendPicker(FriendStore.load(this))

    private fun showFriendPicker(friends: List<FriendStore.Friend>) {
        if (friends.isEmpty()) {
            toast("还没有好友数据，请先点「获取好友」")
            return
        }
        val selectedNow = usersInput.text.toString()
            .split('\n').map { it.trim() }.filter { it.isNotEmpty() }.toSet()
        val dy = resources.displayMetrics.density
        val dp = { v: Int -> (v * dy).toInt() }

        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val checks = ArrayList<Pair<android.widget.CheckBox, String>>(friends.size)
        friends.forEach { friend ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = android.view.Gravity.CENTER_VERTICAL
                setPadding(dp(10), dp(7), dp(10), dp(7))
            }
            val cb = android.widget.CheckBox(this).apply {
                // 默认沿用上一次的选择；第一次打开时全部不勾，由用户自己挑
                isChecked = selectedNow.contains(friend.name)
            }
            val avatar = ImageView(this).apply {
                val size = dp(26)
                layoutParams = LinearLayout.LayoutParams(size, size).apply { marginStart = dp(6) }
                setBackgroundResource(R.drawable.bg_avatar)
                clipToOutline = true
                if (friend.avatar.isBlank()) {
                    setImageResource(R.drawable.ic_avatar_placeholder)
                } else {
                    setImageResource(R.drawable.ic_avatar_placeholder)
                    loadAvatar(friend.avatar, this)
                }
            }
            val name = TextView(this).apply {
                text = friend.name
                textSize = 13f
                setTextColor(color(R.color.dfh_text))
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginStart = dp(10)
                }
                maxLines = 1
            }
            row.setOnClickListener { cb.toggle() }
            row.addView(cb)
            row.addView(avatar)
            row.addView(name)
            box.addView(row)
            checks.add(cb to friend.name)
        }

        val scroll = ScrollView(this).apply {
            addView(box)
            isFillViewport = false
        }
        val dialog = androidx.appcompat.app.AlertDialog.Builder(this)
            .setTitle("选择续火好友（${friends.size} 人）")
            .setView(scroll)
            .setCancelable(true)
            .setPositiveButton("确定", null)
            .setNegativeButton("取消", null)
            .create()
        dialog.show()
        // 给对话框铺上不透明风卡片底（之前窗口背景被设成透明，整个弹窗悬空没有底）
        dialog.window?.setBackgroundDrawableResource(R.drawable.bg_dialog)
        // 高度按内容自适应：短列表不留大片空白，长列表最多占屏幕 72%
        val maxH = (resources.displayMetrics.heightPixels * 0.72f).toInt()
        box.measure(
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        )
        val targetH = minOf(box.measuredHeight + dp(150), maxH).coerceAtLeast(dp(240))
        dialog.window?.setLayout((resources.displayMetrics.widthPixels * 0.9f).toInt(), targetH)
        dialog.getButton(androidx.appcompat.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val ordered = friends.filter { f -> checks.firstOrNull { it.second == f.name }?.first?.isChecked == true }
                .map { it.name }
            if (ordered.isEmpty()) {
                toast("至少选择一位好友")
                return@setOnClickListener
            }
            val joined = ordered.joinToString("\n")
            usersInput.setText(joined)
            if (Engine.isRunning()) {
                Engine.command("setTargetUsers", JSONObject().put("list", joined).toString())
            }
            log("SUCCESS", "已选择 ${ordered.size} 位好友，发送顺序与获取顺序一致")
            toast("已选择 ${ordered.size} 位好友")
            dialog.dismiss()
        }
    }

    /** 默认头像：纯色圆底 + 名字首字，颜色按名字哈希从固定调色板取（与电脑端同色系、同名稳定） */
    private val badgeCache = HashMap<String, android.graphics.Bitmap>()
    private fun badgeAvatar(name: String): android.graphics.Bitmap {
        synchronized(badgeCache) { badgeCache[name]?.let { return it } }
        val size = 96
        val bmp = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(bmp)
        val palette = listOf(0xFFA78BFA.toInt(), 0xFFF472B6.toInt(), 0xFF60A5FA.toInt(), 0xFF34D399.toInt(), 0xFFFBBF24.toInt())
        val hash = name.sumOf { it.code }
        canvas.drawCircle(
            size / 2f, size / 2f, size / 2f,
            android.graphics.Paint().apply { color = palette[hash % palette.size]; isAntiAlias = true }
        )
        val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFFFFFFFF.toInt()
            textSize = size * 0.45f
            textAlign = android.graphics.Paint.Align.CENTER
            isFakeBoldText = true
        }
        val first = String(charArrayOf(name.firstOrNull() ?: '?'))
        canvas.drawText(first, size / 2f, size / 2f - (paint.descent() + paint.ascent()) / 2f, paint)
        synchronized(badgeCache) { badgeCache[name] = bmp }
        return bmp
    }

    private fun loadAvatar(url: String, view: ImageView) {        val cached = synchronized(avatarCache) { avatarCache[url] }
        if (cached != null) {
            view.setImageBitmap(cached)
            return
        }
        view.tag = url
        avatarPool.execute {
            // 群聊拼贴："url1|url2|..." → 下载各成员头像后本地拼成 2x2（2 张则左右对半）
            val urls = url.split('|').filter { it.startsWith("http") }
            val bmp = if (urls.size > 1) {
                val parts = urls.take(4).map { fetchBitmap(it) }
                collage(parts)
            } else {
                fetchBitmap(url)
            }
            if (bmp != null) synchronized(avatarCache) { if (avatarCache.size < 300) avatarCache[url] = bmp }
            runOnUiThread {
                if (bmp != null && view.tag == url) view.setImageBitmap(bmp)
            }
        }
    }

    private fun fetchBitmap(url: String): android.graphics.Bitmap? = try {
        val conn = java.net.URL(url).openConnection() as java.net.HttpURLConnection
        conn.connectTimeout = 8000
        conn.readTimeout = 8000
        conn.setRequestProperty("Cache-Control", "no-cache")
        if (conn.responseCode != 200) null
        else BitmapFactory.decodeStream(conn.inputStream)
    } catch (_: Throwable) {
        null
    }

    /** 成员头像拼合：2 张左右对半，3~4 张 2x2；缺图的位置用灰底补齐 */
    private fun collage(parts: List<android.graphics.Bitmap?>): android.graphics.Bitmap? {
        val ok = parts.filterNotNull()
        if (ok.isEmpty()) return null
        val size = 96
        val out = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(out)
        canvas.drawColor(android.graphics.Color.rgb(224, 224, 224))
        val cells = if (ok.size == 2) {
            listOf(0 to 0, size / 2 to 0)
        } else {
            listOf(0 to 0, size / 2 to 0, 0 to size / 2, size / 2 to size / 2)
        }
        ok.take(4).forEachIndexed { i, b ->
            val (x, y) = cells[i]
            val half = size / 2
            canvas.drawBitmap(
                b,
                null,
                android.graphics.Rect(x, y, x + half, y + half),
                android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)
            )
        }
        return out
    }

    // ---------------- 事件 ----------------
    private fun onEvent(ev: String, json: String?) {
        val data = parseJson(json)
        when (ev) {
            "log" -> {
                val lv = data?.optString("level") ?: "INFO"
                val msg = data?.optString("msg") ?: ""
                val t = data?.optString("time") ?: now()
                log(lv, msg, t)
            }
            "state" -> {
                val to = data?.optString("to") ?: ""
                val user = data?.optString("user")
                if (to.isNotBlank()) {
                    setHeroStatus(stateDisplay(to, user), stateColor(to))
                    popText(ovState, if (paused) "已暂停" else stateDisplay(to, user))
                }
            }
            "cookie_expired" -> {
                cookieLoggedIn.visibility = View.VISIBLE
                cookieLoggedOut.visibility = View.GONE
                cookieStatus.text = "⚠ 登录已过期，请重新扫码登录"
                cookieStatus.setTextColor(ContextCompat.getColor(this, R.color.dfh_error))
                log("WARNING", "登录凭证已失效，请重新扫码登录")
            }
            "sent" -> {
                val u = data?.optString("username") ?: "?"
                log("SUCCESS", "已发送给 $u")
            }
            "failed" -> {
                val u = data?.optString("username") ?: "?"
                val e = data?.optString("error") ?: ""
                log("ERROR", "发送失败 $u：$e")
            }
            "done" -> {
                val st = data?.optString("status") ?: "success"
                val sc = data?.optInt("sentCount") ?: 0
                val fc = data?.optInt("failCount") ?: 0
                log(if (st == "all_failed") "ERROR" else "SUCCESS", "本轮完成：成功 $sc 失败 $fc")
                setHeroStatus("已完成", R.color.dfh_success)
                refreshSnapshot()
            }
            "ready" -> {
                log("INFO", "引擎就绪")
                pushMsgTemplatesToEngine()
                refreshSnapshot()
                if (pendingFetchUsers) {
                    // 页面刚就绪时 DOM 可能还在渲染，稍等 1.5s 再补跑
                    mainHandler.postDelayed({
                        if (pendingFetchUsers) doFetchUsers()
                    }, 1500)
                }
            }
            "notification" -> {
                val title = data?.optString("title") ?: "抖音续火助手"
                val text = data?.optString("text") ?: ""
                log("INFO", "[通知] $title：$text")
            }
            "error" -> log("ERROR", data?.optString("msg") ?: "未知错误")
        }
    }

    private fun setHeroStatus(label: String, colorRes: Int) {
        heroStatus.text = label
        if (lastStatusLabel == label) return
        lastStatusLabel = label
        heroDot.backgroundTintList = android.content.res.ColorStateList.valueOf(color(colorRes))
        // 状态变化给个轻微呼吸，避免整屏静止
        heroStatus.animate().alpha(0.55f).setDuration(90).withEndAction {
            heroStatus.animate().alpha(1f).setDuration(140).start()
        }.start()
    }

    private fun stateColor(state: String): Int = when (state) {
        "Searching", "Sending", "SearchingUser", "SendMessage", "Retrying" -> R.color.dfh_flame_start
        "Done", "Success" -> R.color.dfh_success
        "Paused" -> R.color.dfh_warn
        else -> R.color.dfh_text_mute
    }

    private fun stateLabel(s: String): String = when (s) {
        "Idle" -> "等待中"
        "Searching", "SearchingUser" -> "搜索用户中"
        "Sending", "SendMessage" -> "发送中"
        "Retrying" -> "重试中"
        "Done", "Success" -> "发送成功"
        "Paused" -> "已暂停"
        else -> s
    }

    /** 发送中的状态显示当前用户：长名字截断加省略号，绝不露英文状态名 */
    private fun stateDisplay(to: String, user: String?): String {
        val label = stateLabel(to)
        if (user.isNullOrBlank()) return label
        val name = if (user.length > 8) user.take(8) + "…" else user
        return when (to) {
            "SearchingUser" -> "找 $name"
            "SendMessage" -> "发给 $name"
            "Success" -> "已发给 $name"
            else -> label
        }
    }

    // ---------------- 日志 ----------------
    private fun log(level: String, msg: String) = log(level, msg, now())

    private fun log(level: String, msg: String, time: String) {
        // 最新日志插到顶部，无需手动下滑就能看到
        logLines.addFirst(LogLine(level, time, msg))
        while (logLines.size > 400) logLines.removeLast()
        renderLog()
    }

    private fun renderLog() {
        val sb = SpannableStringBuilder()
        logLines.forEach { line ->
            val start = sb.length
            sb.append("${line.time}  ${line.msg}\n")
            val c = color(levelColor(line.level))
            sb.setSpan(
                ForegroundColorSpan(c),
                start + 10, sb.length - 1,
                Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
            )
            sb.setSpan(
                ForegroundColorSpan(color(R.color.dfh_text_mute)),
                0, start + 9,
                Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
            )
        }
        logText.setTextColor(color(R.color.dfh_text))
        logText.text = sb
        logScroll.post { logScroll.smoothScrollTo(0, 0) }
    }

    private fun levelColor(level: String): Int = when (level) {
        "SUCCESS" -> R.color.dfh_success
        "WARNING" -> R.color.dfh_warn
        "ERROR" -> R.color.dfh_error
        "DEBUG" -> R.color.dfh_text_mute
        else -> R.color.dfh_text
    }

    // ---------------- 小工具 ----------------
    private fun parseJson(json: String?): JSONObject? {
        if (json.isNullOrBlank()) return null
        return try { JSONObject(json) } catch (_: Throwable) { null }
    }

    private fun color(res: Int): Int = ContextCompat.getColor(this, res)

    private fun now(): String = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date())

    private fun versionName(): String = try {
        packageManager.getPackageInfo(packageName, 0).versionName ?: ""
    } catch (_: Throwable) {
        ""
    }

    private fun toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()

    private fun openUrl(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (_: Throwable) {
            toast("未找到可打开的浏览器")
        }
    }
}
