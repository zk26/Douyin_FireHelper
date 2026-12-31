package top.ikee002.douyinfirehelper.ui

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import androidx.compose.ui.graphics.Color
import org.json.JSONArray
import org.json.JSONObject
import top.ikee002.douyinfirehelper.ConfigStore
import top.ikee002.douyinfirehelper.Engine
import top.ikee002.douyinfirehelper.EngineService
import top.ikee002.douyinfirehelper.FriendStore
import top.ikee002.douyinfirehelper.Reminder
import top.ikee002.douyinfirehelper.Updater
import java.text.SimpleDateFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Date
import java.util.Locale

/**
 * 应用状态中枢（MVI-lite）：引擎事件 / 快照轮询 / 本地配置 / 日志全部收敛为一个
 * 不可变状态流，Compose 界面只读状态 + 回调动作（状态提升）。
 */
class AppVm : ViewModel() {

    data class LogLine(val level: String, val time: String, val msg: String)

    data class State(
        val tab: Int = 0,
        val theme: String = "auto",
        // 引擎
        val engineRunning: Boolean = false,
        val paused: Boolean = false,
        val fsmState: String = "",
        val fsmUser: String = "",
        val fireDays: Int = 0,
        val sent: Int = 0,
        val total: Int = 0,
        val failed: Int = 0,
        val failedList: List<String> = emptyList(),
        val nextTime: String = "",
        // 配置
        val cookieSaved: Boolean = false,
        val cookieExpired: Boolean = false,
        val targets: List<String> = emptyList(),
        val sendTime: String = "",
        val msgCustom: String = "",
        val msgReignite: String = "",
        val msgExpiring: String = "",
        val remindEnabled: Boolean = false,
        val remindTime: String = "08:30",
        // 更新
        val updateStatus: String = "启动时自动检查更新",
        val updateRelease: Updater.Release? = null,
        val updateProgress: Int = -1,
        val updateReady: Boolean = false,
        val updateMsg: String = "",
    ) {
        val statusLabel: String
            get() = when (fsmState) {
                "Idle" -> "等待中"
                "Searching", "SearchingUser" -> fsmUser.takeIf { it.isNotBlank() }?.let { "找 ${it.take(8)}" } ?: "搜索用户中"
                "Sending", "SendMessage" -> fsmUser.takeIf { it.isNotBlank() }?.let { "发给 ${it.take(8)}" } ?: "发送中"
                "Retrying" -> "重试中"
                "Done", "Success" -> fsmUser.takeIf { it.isNotBlank() }?.let { "已发给 ${it.take(8)}" } ?: "发送成功"
                "Paused" -> "已暂停"
                else -> if (fsmState.isBlank()) "未启动" else fsmState
            }

        val statusColor: Color
            get() = when (fsmState) {
                "Searching", "Sending", "SearchingUser", "SendMessage", "Retrying" -> Flame
                "Done", "Success" -> Ok
                "Paused" -> Warn
                else -> Neutral
            }

        val engineTile: String
            get() = when {
                !engineRunning -> "未启动"
                paused -> "已暂停"
                fsmState.isNotBlank() -> statusLabel
                else -> "运行中"
            }
    }

    companion object {
        private const val DEFAULT_MSG_CUSTOM = "续火！！续火！！     🔥火花已续 [天数] 天"
        private const val DEFAULT_MSG_REIGNITE = "续火！！！ 🔥火花已断     重燃中 [重燃进度]"
        private const val DEFAULT_MSG_EXPIRING = "快点续火！！！ 火花还有 [剩余天数]消失了！"
    }

    private val _state = kotlinx.coroutines.flow.MutableStateFlow(State())
    val state: kotlinx.coroutines.flow.StateFlow<State> = _state

    private val _logs = kotlinx.coroutines.flow.MutableStateFlow<List<LogLine>>(emptyList())
    val logs: kotlinx.coroutines.flow.StateFlow<List<LogLine>> = _logs

    private val _friends = kotlinx.coroutines.flow.MutableStateFlow<List<FriendStore.Friend>>(emptyList())
    val friends: kotlinx.coroutines.flow.StateFlow<List<FriendStore.Friend>> = _friends

    /** 引擎是否被用户主动停止（本次进程内不自动拉起） */
    var userStoppedEngine: Boolean = false
        private set
    private var pendingFetchUsers = false
    private var templatesPushed = false
    private var updateDownloading = false
    private var lastDate: LocalDate = LocalDate.now()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var appContext: Context? = null

    /** 旧版本遗留的默认/残留模板：读取时迁移为空（空 = 使用当前默认模板） */
    private val legacyMsgDefaults = setOf(
        "续火 | 火花已续 [天数] 天", "续火 | 重燃中 [重燃进度]", "续火 | 火花即将消失 [剩余天数]",
        "续火！！续火！！🔥火花已续 [天数]", "续火！！续火！！🔥火花已续[天数]",
        "续火！！续火！！ 🔥火花已续 [天数]", "续火！！！ 🔥火花已断 重燃中 [重燃进度]",
        "快点续火！！！ 火花还有 [剩余天数]消失了！"
    )

    private val eventListener: (String, String?) -> Unit = { ev, json -> onEvent(ev, json) }

    init {
        Engine.addListener(eventListener)
    }

    override fun onCleared() {
        Engine.removeListener(eventListener)
        mainHandler.removeCallbacksAndMessages(null)
        super.onCleared()
    }

    fun onAppStart(ctx: Context) {
        appContext = ctx.applicationContext
        Updater.cleanupStaleApk(ctx)
        _friends.value = FriendStore.load(ctx)
        migrateLegacyTemplates(ctx)
        // 目标好友必须从本地存储回填：以前只在引擎快照里取，引擎没跑/还没就绪时
        // 勾选状态全空，用户以为「选择不持久」，其实是从没读过已保存的名单
        val savedTargets = ConfigStore.getTargets(ctx)
            .split('\n').map { it.trim() }.filter { it.isNotEmpty() }
        updateState {
            it.copy(
                theme = ConfigStore.getTheme(ctx),
                cookieSaved = ConfigStore.getCookie(ctx).isNotBlank(),
                targets = savedTargets,
                sendTime = ConfigStore.getSendTime(ctx),
                msgCustom = ConfigStore.getMsgCustom(ctx),
                msgReignite = ConfigStore.getMsgReignite(ctx),
                msgExpiring = ConfigStore.getMsgExpiring(ctx),
                remindEnabled = ConfigStore.getRemindEnabled(ctx),
                remindTime = ConfigStore.getRemindTime(ctx),
            )
        }
        fillConfigFromEngine()
        pollLoop()
        // 开启每日提醒的用户：开机/重装后自动续上闹钟
        if (ConfigStore.getRemindEnabled(ctx)) Reminder.schedule(ctx)
    }

    private fun updateState(reduce: (State) -> State) {
        _state.value = reduce(_state.value)
    }

    fun setTab(tab: Int) = updateState { it.copy(tab = tab) }

    // ---------------- 引擎控制 ----------------
    fun autoStartEngineIfNeeded(ctx: Context) {
        if (Engine.isRunning() || userStoppedEngine) return
        if (ConfigStore.getCookie(ctx).isBlank()) return
        EngineService.start(ctx)
        log("INFO", "检测到已登录，已自动启动引擎")
    }

    fun toggleEngine(ctx: Context) {
        if (Engine.isRunning()) {
            userStoppedEngine = true
            EngineService.stop(ctx)
            log("INFO", "引擎已停止")
        } else {
            if (ConfigStore.getCookie(ctx).isBlank()) {
                toast(ctx, "请先登录或填写 Cookie")
                setTab(1)
                return
            }
            userStoppedEngine = false
            EngineService.start(ctx)
            log("INFO", "引擎启动中…")
        }
    }

    fun togglePause(ctx: Context) {
        if (!Engine.isRunning()) { toast(ctx, "请先启动引擎"); return }
        Engine.command("togglePause", null)
        val next = !_state.value.paused
        log("INFO", if (next) "已暂停，点「继续」恢复" else "已继续")
    }

    fun sendNow(ctx: Context) {
        if (!Engine.isRunning()) { toast(ctx, "请先启动引擎"); return }
        // 立即发送前强制补推：好友名单与定时开关可能是在引擎没跑时改的，
        // 不补推就会出现「界面有 24 人、引擎里还是旧名单」导致漏发
        pushTargetsToEngine()
        pushMsgTemplatesToEngine()
        Engine.command("start", null)
        log("INFO", "已下发「立即发送」")
    }

    fun resetDay(ctx: Context) {
        if (!Engine.isRunning()) { toast(ctx, "请先启动引擎"); return }
        Engine.command("resetDay", null)
        log("INFO", "已重置今日状态")
    }

    // ---------------- 配置 ----------------
    // 只改 Compose 主题状态，不调 AppCompatDelegate（避免重建 Activity 导致闪烁）
    fun saveTheme(ctx: Context, theme: String) {
        ConfigStore.saveTheme(ctx, theme)
        updateState { it.copy(theme = theme) }
    }

    fun cycleTheme(ctx: Context) {
        val next = when (_state.value.theme) {
            "auto" -> "light"
            "light" -> "dark"
            else -> "auto"
        }
        saveTheme(ctx, next)
        toast(
            ctx,
            when (next) {
                "light" -> "已切换亮色主题"
                "dark" -> "已切换暗色主题"
                else -> "已跟随系统主题"
            }
        )
    }

    fun saveTargets(ctx: Context, targets: List<String>) {
        val joined = targets.joinToString("\n")
        ConfigStore.saveTargets(ctx, joined)
        updateState { it.copy(targets = targets) }
        if (Engine.isRunning() && joined.isNotBlank()) {
            Engine.command("setTargetUsers", JSONObject().put("list", joined).toString())
        }
    }

    fun saveSendTime(ctx: Context, time: String) {
        val t = time.trim()
        ConfigStore.saveSendTime(ctx, t)
        updateState { it.copy(sendTime = t) }
        if (Engine.isRunning() && t.isNotBlank()) {
            Engine.command("setConfig", JSONObject().put("sendTime", t).toString())
        }
    }

    fun saveMsg(ctx: Context, kind: String, text: String) {
        when (kind) {
            "custom" -> ConfigStore.saveMsgCustom(ctx, text)
            "reignite" -> ConfigStore.saveMsgReignite(ctx, text)
            "expiring" -> ConfigStore.saveMsgExpiring(ctx, text)
        }
        updateState {
            when (kind) {
                "custom" -> it.copy(msgCustom = text)
                "reignite" -> it.copy(msgReignite = text)
                else -> it.copy(msgExpiring = text)
            }
        }
        if (!Engine.isRunning()) return
        val cfg = JSONObject()
        val custom = _state.value.msgCustom.ifBlank { DEFAULT_MSG_CUSTOM }
        val reignite = _state.value.msgReignite.ifBlank { DEFAULT_MSG_REIGNITE }
        val expiring = _state.value.msgExpiring.ifBlank { DEFAULT_MSG_EXPIRING }
        cfg.put("customMessage", custom)
        cfg.put("reigniteMessage", reignite)
        cfg.put("expiringMessage", expiring)
        Engine.command("setConfig", cfg.toString())
    }

    /** 每日提醒设置：写存储 → 立刻重排闹钟 */
    fun saveRemind(ctx: Context, enabled: Boolean, time: String) {
        ConfigStore.saveRemindEnabled(ctx, enabled)
        ConfigStore.saveRemindTime(ctx, time)
        updateState { it.copy(remindEnabled = enabled, remindTime = time) }
        if (enabled) Reminder.schedule(ctx) else Reminder.cancel(ctx)
        log("INFO", if (enabled) "每日提醒已开启：每天 $time 通知" else "每日提醒已关闭")
    }

    private fun migrateLegacyTemplates(ctx: Context) {
        val c = ConfigStore.getMsgCustom(ctx).trim()
        if (c.isNotBlank() && c in legacyMsgDefaults) ConfigStore.saveMsgCustom(ctx, "")
        val r = ConfigStore.getMsgReignite(ctx).trim()
        if (r.isNotBlank() && r in legacyMsgDefaults) ConfigStore.saveMsgReignite(ctx, "")
        val e = ConfigStore.getMsgExpiring(ctx).trim()
        if (e.isNotBlank() && e in legacyMsgDefaults) ConfigStore.saveMsgExpiring(ctx, "")
    }

    /** 引擎就绪即下发消息模板（幂等），空 = 当前版本默认模板 */
    private fun pushMsgTemplatesToEngine() {
        val s = _state.value
        val cfg = JSONObject()
        cfg.put("customMessage", s.msgCustom.ifBlank { DEFAULT_MSG_CUSTOM })
        cfg.put("reigniteMessage", s.msgReignite.ifBlank { DEFAULT_MSG_REIGNITE })
        cfg.put("expiringMessage", s.msgExpiring.ifBlank { DEFAULT_MSG_EXPIRING })
        Engine.command("setConfig", cfg.toString())
        if (!templatesPushed) {
            templatesPushed = true
            log("INFO", if (s.msgCustom.isBlank()) "已下发消息模板（自定义消息留空，用默认模板）" else "已下发消息模板（按配置页设置）")
        }
    }

    /** 引擎就绪即同步目标好友 + 强制开启定时发送（幂等）：
     *  好友名单不推过去引擎就按旧名单发；定时开关可能是上次在网页面板里关掉的，
     *  不强制打开就永远停在「等待中」，用户怎么等都不会自动发送 */
    private fun pushTargetsToEngine() {
        val joined = _state.value.targets.joinToString("\n")
        if (joined.isNotBlank()) {
            Engine.command("setTargetUsers", JSONObject().put("list", joined).toString())
        }
        Engine.command("setAutoSend", JSONObject().put("enabled", true).toString())
    }

    /** 引擎里已有的配置回填（目标好友 / 发送时间），避免用户重复输入 */
    private fun fillConfigFromEngine() {
        Engine.query("snapshot", null) { text ->
            val snap = try { text?.let { JSONObject(it) } } catch (_: Throwable) { null } ?: return@query
            val cfg = snap.optJSONObject("config") ?: return@query
            val users = cfg.optString("targetUsernames", "")
            val t = cfg.optString("sendTime", "")
            updateState { s ->
                s.copy(
                    targets = if (s.targets.isEmpty() && users.isNotBlank()) {
                        users.split('\n').map { it.trim() }.filter { it.isNotEmpty() }
                    } else s.targets,
                    sendTime = if (s.sendTime.isBlank() && t.isNotBlank()) t else s.sendTime,
                )
            }
        }
    }

    // ---------------- 好友 ----------------
    fun fetchUsers(ctx: Context) {
        if (!Engine.isRunning()) { toast(ctx, "请先启动引擎"); return }
        if (!Engine.isPageReady()) {
            pendingFetchUsers = true
            toast(ctx, "抖音页面还在加载，就绪后自动获取…")
            log("INFO", "页面仍在加载，引擎就绪后将自动获取好友列表")
            return
        }
        doFetchUsers(ctx)
    }

    private fun doFetchUsers(ctx: Context) {
        pendingFetchUsers = false
        toast(ctx, "正在读取好友列表…")
        log("INFO", "开始读取会话列表中的好友…")
        Engine.query("getUserList", null) { text ->
            val obj = try { text?.let { JSONObject(it) } } catch (_: Throwable) { null }
            if (obj == null) {
                toast(ctx, "读取超时或页面未就绪，请稍后重试")
                log("WARNING", "好友列表读取失败：引擎无响应（可能页面还没加载完）")
                return@query
            }
            val arr: JSONArray? = obj.optJSONArray("users")
            if (arr == null || arr.length() == 0) {
                toast(ctx, "没有读到好友，请确认已登录且会话列表已加载")
                log("WARNING", "好友列表为空 source=${obj.optString("source")} dom=${obj.optInt("domCount")} api=${obj.optInt("apiCount")}")
                return@query
            }
            val avatars = obj.optJSONObject("avatars") ?: JSONObject()
            val merged = LinkedHashMap<String, FriendStore.Friend>()
            FriendStore.load(ctx).forEach { f -> merged[f.name] = f }
            for (i in 0 until arr.length()) {
                val n = arr.optString(i, "").trim()
                if (n.isEmpty()) continue
                val av = avatars.optString(n, "")
                val old = merged[n]
                merged[n] = if (av.isNotBlank() || old == null) {
                    FriendStore.Friend(n, av.ifBlank { old?.avatar ?: "" })
                } else old
            }
            val friends = merged.values.toList()
            FriendStore.save(ctx, friends)
            log("SUCCESS", "已获取 ${arr.length()} 位会话好友，累计 ${friends.size} 位")
            mainHandler.post {
                // 保留已勾选：会话列表只扫得到可见的若干条，不能因为这次没扫到
                // 就把用户之前选的人静默丢掉（表现为「选择不持久」）；
                // 顺序 = 好友列表顺序优先，其余保留在后面
                val names = friends.map { it.name }.toSet()
                val cur = _state.value.targets
                val keep = friends.map { it.name }.filter { cur.contains(it) } +
                    cur.filter { !names.contains(it) }
                ConfigStore.saveTargets(ctx, keep.joinToString("\n"))
                _friends.value = friends
                updateState { it.copy(targets = keep) }
            }
        }
    }

    // ---------------- 快照轮询（3s）+ 跨天重置 ----------------
    private fun pollLoop() {
        viewModelScope.launch {
            while (isActive) {
                tickDate()
                val running = Engine.isRunning()
                updateState { it.copy(engineRunning = running) }
                if (running) {
                    Engine.querySnapshot { snap -> snap?.let { applySnapshot(it) } }
                } else {
                    updateState { it.copy(fsmState = "", fsmUser = "", paused = false, fireDays = 0, sent = 0, total = 0, failed = 0, nextTime = "") }
                }
                delay(3000)
            }
        }
    }

    /** 跨天 12 点：轮询发现日期变化立即重置引擎今日数据（已发送/失败/进度），暂停与否都生效 */
    private fun tickDate() {
        val today = LocalDate.now()
        if (today != lastDate) {
            lastDate = today
            if (Engine.isRunning()) {
                Engine.command("resetDay", null)
                log("INFO", "已过午夜，自动重置今日数据")
            }
            updateState { it.copy(sent = 0, failed = 0) }
        }
    }

    private fun applySnapshot(snap: JSONObject) {
        updateState { s ->
            val fsm = snap.optString("state", s.fsmState)
            val paused = snap.optBoolean("paused", s.paused)
            s.copy(
                paused = paused,
                fsmState = fsm,
                fsmUser = snap.optString("currentUser", ""),
                sent = snap.optInt("sentCount", s.sent),
                total = snap.optInt("totalUsers", s.total),
                failed = snap.optJSONArray("failedList")?.length() ?: s.failed,
                failedList = snap.optJSONArray("failedList")?.let { arr ->
                    (0 until arr.length()).mapNotNull { i -> arr.optString(i).takeIf { it.isNotBlank() } }
                } ?: s.failedList,
                fireDays = snap.optInt("fireDays", s.fireDays),
                nextTime = formatNextTime(snap.optString("nextTime", "")),
            )
        }
    }

    private fun formatNextTime(raw: String): String {
        if (raw.isBlank() || raw == "null") return ""
        return try {
            val time = Instant.parse(raw).atZone(ZoneId.systemDefault())
            String.format(Locale.getDefault(), "%02d:%02d", time.hour, time.minute)
        } catch (_: Throwable) {
            ""
        }
    }

    // ---------------- 引擎事件 ----------------
    private fun onEvent(ev: String, json: String?) {
        val data = try { json?.let { JSONObject(it) } } catch (_: Throwable) { null }
        when (ev) {
            "log" -> log(
                data?.optString("level") ?: "INFO",
                data?.optString("msg") ?: "",
                data?.optString("time") ?: now(),
            )
            "state" -> updateState { s ->
                val to = data?.optString("to") ?: ""
                if (to.isBlank()) s else s.copy(fsmState = to, fsmUser = data?.optString("user") ?: "")
            }
            "cookie_expired" -> {
                updateState { it.copy(cookieExpired = true) }
                log("WARNING", "登录凭证已失效，请重新扫码登录")
            }
            "sent" -> {
                log("SUCCESS", "已发送给 ${data?.optString("username") ?: "?"}")
                // 事件即时 +1，不等快照轮询（进度环要实时跳动）
                updateState { it.copy(sent = it.sent + 1) }
            }
            "failed" -> {
                val u = data?.optString("username") ?: "?"
                log("ERROR", "发送失败 $u：${data?.optString("error") ?: ""}")
                updateState { it.copy(failed = it.failed + 1, failedList = it.failedList + u) }
            }
            "done" -> {
                val st = data?.optString("status") ?: "success"
                val sc = data?.optInt("sentCount") ?: 0
                val fc = data?.optInt("failCount") ?: 0
                log(if (st == "all_failed") "ERROR" else "SUCCESS", "本轮完成：成功 $sc 失败 $fc")
            }
            "ready" -> {
                log("INFO", "引擎就绪")
                // 引擎就绪 = 全新会话：清掉任何残留的「已暂停」展示，
                // 保证每次打开应用主控页显示「等待中」而不是「已暂停」
                updateState { it.copy(paused = false) }
                pushMsgTemplatesToEngine()
                pushTargetsToEngine()
                if (pendingFetchUsers) {
                    mainHandler.postDelayed({ appContext?.let { ctx -> if (pendingFetchUsers) doFetchUsers(ctx) } }, 1500)
                }
            }
            "notification" -> log("INFO", "[通知] ${data?.optString("title") ?: "抖音续火助手"}：${data?.optString("text") ?: ""}")
            "error" -> log("ERROR", data?.optString("msg") ?: "未知错误")
        }
    }

    // ---------------- 日志 ----------------
    fun log(level: String, msg: String, time: String = now()) {
        if (msg.isBlank()) return
        viewModelScope.launch {
            val cur = _logs.value.toMutableList()
            cur.add(0, LogLine(level, time, msg))
            while (cur.size > 400) cur.removeAt(cur.size - 1)
            _logs.value = cur
        }
    }

    fun clearLogs() {
        _logs.value = listOf(LogLine("INFO", now(), "已清空"))
    }

    // ---------------- 登录 ----------------
    fun onLoginResult(ctx: Context, ok: Boolean) {
        if (!ok) return
        Engine.applyCookie(ctx)
        updateState { it.copy(cookieSaved = true, cookieExpired = false) }
        log("SUCCESS", "已获取并保存 Cookie")
        autoStartEngineIfNeeded(ctx)
    }

    fun saveCookie(ctx: Context, input: String) {
        if (input.isBlank()) {
            if (ConfigStore.getCookie(ctx).isNotBlank()) {
                Engine.applyCookie(ctx)
                log("SUCCESS", "Cookie 已生效（使用已保存的登录凭证）")
            } else {
                toast(ctx, "请先扫码登录或粘贴 Cookie")
            }
            return
        }
        ConfigStore.saveCookie(ctx, input)
        Engine.applyCookie(ctx)
        updateState { it.copy(cookieSaved = true, cookieExpired = false) }
        log("SUCCESS", "Cookie 已保存")
    }

    fun clearLogin(ctx: Context) {
        ConfigStore.saveCookie(ctx, "")
        if (Engine.isRunning()) {
            EngineService.stop(ctx)
            log("INFO", "已清除登录信息，引擎已停止")
        } else {
            log("INFO", "已清除登录信息")
        }
        updateState { it.copy(cookieSaved = false, cookieExpired = false) }
        toast(ctx, "已清除登录信息")
    }

    // ---------------- 更新 ----------------
    fun autoCheckUpdate(ctx: Context) {
        Updater.check(ctx) { result ->
            mainHandler.post {
                result.proxyNote?.let { log("INFO", "更新源探测：$it") }
                val latest = result.latest
                when {
                    latest == null -> Unit
                    result.newer -> {
                        updateState { it.copy(updateStatus = "发现新版本 v${latest.version}") }
                        if (!Updater.isDismissedToday(ctx, latest.version)) {
                            updateState { it.copy(updateRelease = latest) }
                        }
                    }
                    else -> updateState { it.copy(updateStatus = "已是最新版本 v${versionName(ctx)}") }
                }
            }
        }
    }

    fun manualCheckUpdate(ctx: Context) {
        updateState { it.copy(updateStatus = "正在检查更新…") }
        toast(ctx, "正在检查更新…")
        Updater.check(ctx) { result ->
            mainHandler.post {
                val latest = result.latest
                when {
                    latest == null -> {
                        updateState { it.copy(updateStatus = "检查更新失败 · 请检查网络") }
                        toast(ctx, listOfNotNull(result.error, result.proxyNote).joinToString("；"))
                    }
                    result.newer -> {
                        updateState { it.copy(updateStatus = "发现新版本 v${latest.version}", updateRelease = latest) }
                    }
                    else -> {
                        updateState { it.copy(updateStatus = "已是最新版本 v${versionName(ctx)}") }
                        toast(ctx, "已是最新版本")
                    }
                }
            }
        }
    }

    fun dismissUpdate(ctx: Context, release: Updater.Release) {
        Updater.markDismissed(ctx, release.version)
        updateState { it.copy(updateRelease = null, updateStatus = "发现新版本 v${release.version} · 已推迟") }
    }

    fun startUpdate(activity: Activity, release: Updater.Release) {
        if (updateDownloading) return
        // 清单偶发是旧占位态（url=发布页）：按固定资产名推导直链，依旧应用内下载
        var rel = release
        if (!rel.url.contains("/releases/download/")) {
            rel = rel.copy(
                url = "https://github.com/zk26/Douyin_FireHelper/releases/download/v${rel.version}/DouyinFireHelper.apk",
                sha256 = "",
            )
        }
        updateDownloading = true
        updateState { it.copy(updateProgress = 0, updateReady = false, updateMsg = "正在选择最快线路…") }

        Updater.download(
            activity,
            rel,
            onProgress = { pct ->
                mainHandler.post {
                    updateState {
                        if (pct >= 100) {
                            it.copy(updateProgress = 100, updateReady = false, updateMsg = "正在准备安装…")
                        } else {
                            it.copy(updateProgress = pct, updateReady = false, updateMsg = "正在下载 $pct%")
                        }
                    }
                }
            },
            onDone = { apk, err ->
                mainHandler.post {
                    updateDownloading = false
                    if (apk == null) {
                        updateState { it.copy(updateProgress = -1, updateRelease = null, updateStatus = "下载失败 · ${err ?: "未知错误"}") }
                        log("ERROR", "更新下载失败：${err ?: "未知错误"}")
                    } else {
                        val apkVer = try {
                            activity.packageManager.getPackageArchiveInfo(apk.absolutePath, 0)?.versionName
                        } catch (_: Throwable) { null }
                        if (apkVer != release.version) {
                            apk.delete()
                            val msg = "安装包版本异常（得到 v$apkVer，目标 v${release.version}），已拒绝安装，请重试"
                            updateState { it.copy(updateProgress = -1, updateRelease = null, updateStatus = "更新中断 · $msg") }
                            log("ERROR", msg)
                        } else {
                            log("SUCCESS", "已下载 v${release.version} 安装包，正在拉起安装器")
                            if (Updater.install(activity, apk)) {
                                updateState { it.copy(updateProgress = -1, updateRelease = null, updateStatus = "已下载 v${release.version}，请按系统提示完成安装") }
                            } else {
                                updateState { it.copy(updateProgress = -1, updateRelease = null, updateStatus = "请先允许「安装未知应用」，再点「检查更新」重试") }
                                toast(activity, "请允许本应用安装应用后重试")
                            }
                        }
                    }
                }
            },
        )
    }

    // ---------------- 导航 / 杂项 ----------------
    fun openDebug(ctx: Context) {
        if (!Engine.isRunning()) { toast(ctx, "请先启动引擎"); return }
        ctx.startActivity(android.content.Intent(ctx, top.ikee002.douyinfirehelper.DebugActivity::class.java))
    }

    fun openUrl(ctx: Context, url: String) {
        try {
            ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url)))
        } catch (_: Throwable) {
            toast(ctx, "未找到可打开的浏览器")
        }
    }

    fun copyLogs(ctx: Context) {
        val text = _logs.value.joinToString("\n") { "${it.time}  ${it.msg}" }
        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        cm.setPrimaryClip(android.content.ClipData.newPlainText("dfh-log", text))
        toast(ctx, "日志已复制")
    }

    // ---------------- 小工具 ----------------
    private fun versionName(ctx: Context): String = try {
        ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName ?: ""
    } catch (_: Throwable) { "" }

    private fun now(): String = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date())

    private fun toast(ctx: Context, msg: String) {
        android.widget.Toast.makeText(ctx, msg, android.widget.Toast.LENGTH_SHORT).show()
    }
}
