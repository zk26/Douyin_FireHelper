package top.ikee002.douyinfirehelper

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import androidx.core.app.NotificationCompat
import org.json.JSONObject

/**
 * 前台服务：承载后台运行，常驻通知展示进度（Android 端对「灵动岛」的近似实现）。
 * 引擎 WebView 归本服务所有，Activity 退到后台也不中断。
 */
class EngineService : Service() {
    companion object {
        private const val CHANNEL_ID = "dfh_engine"
        private const val NOTIF_ID = 1

        fun start(ctx: Context) {
            ctx.startForegroundService(Intent(ctx, EngineService::class.java))
        }

        fun stop(ctx: Context) {
            ctx.stopService(Intent(ctx, EngineService::class.java))
        }
    }

    private var statusText = "正在加载抖音…"
    private var progress = 0
    private var progressMax = 0
    private var progressIndeterminate = true
    private var lastDate: java.time.LocalDate = java.time.LocalDate.now()

    /** 跨天看门狗：每分钟对一次日期，过了 12 点立即重置引擎今日数据（暂停与否都生效） */
    private val midnightTicker = object : Runnable {
        private val handler = android.os.Handler(android.os.Looper.getMainLooper())
        override fun run() {
            val today = java.time.LocalDate.now()
            if (today != lastDate) {
                lastDate = today
                if (Engine.isRunning()) {
                    Engine.command("resetDay", null)
                }
                eventListener("log", """{"level":"INFO","msg":"已过午夜，自动重置今日数据"}""")
            }
            handler.postDelayed(this, 60_000L)
        }
    }

    private val eventListener: (String, String?) -> Unit = { ev, json -> onEvent(ev, json) }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
        Engine.addListener(eventListener)
        midnightTicker.run()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(NOTIF_ID, buildNotification())
        // 延迟半秒再拉起 WebView，避免引擎初始化与 Activity 首帧抢主线程导致 ANR
        android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
            Engine.load(this)
        }, 500)
        return START_STICKY
    }

    private fun onEvent(ev: String, json: String?) {
        val data = parseJson(json)
        when (ev) {
            "log" -> {
                val msg = data?.optString("msg") ?: return
                statusText = msg
            }
            "state" -> {
                val to = data?.optString("to") ?: return
                val user = data?.optString("user") ?: ""
                val name = if (user.length > 8) user.take(8) + "…" else user
                statusText = when (to) {
                    "SendMessage" -> if (name.isNotBlank()) "正在发给 $name" else "发送中"
                    "SearchingUser" -> if (name.isNotBlank()) "正在找 $name" else "搜索用户中"
                    else -> stateLabel(to)
                }
            }
            "sent" -> {
                val u = data?.optString("username") ?: "?"
                progress += 1
                statusText = "已发送给 $u"
            }
            "done" -> {
                val st = data?.optString("status") ?: "success"
                statusText = when (st) {
                    "all_failed" -> "本轮全部失败"
                    "partial" -> "本轮部分完成"
                    else -> "本轮完成"
                }
                progress = 0
                progressMax = 0
                progressIndeterminate = false
            }
            "ready" -> {
                progress = data?.optInt("sentCount") ?: 0
                progressMax = data?.optInt("totalUsers") ?: 0
                progressIndeterminate = progressMax <= 0
                statusText = "引擎就绪"
            }
            "error" -> {
                statusText = data?.optString("msg") ?: "出错"
            }
        }
        notifyUpdate()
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

    private fun parseJson(json: String?): JSONObject? {
        if (json.isNullOrBlank()) return null
        return try { JSONObject(json) } catch (_: Throwable) { null }
    }

    private fun notifyUpdate() {
        val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_ID, buildNotification())
    }

    private fun buildNotification(): Notification {
        val pi = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val b = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_fire)
            .setContentTitle("抖音续火助手")
            .setContentText(statusText)
            .setContentIntent(pi)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
        if (progressIndeterminate) {
            b.setProgress(0, 0, true)
        } else {
            b.setProgress(progressMax, progress, false)
        }
        return b.build()
    }

    private fun createChannel() {
        val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        val ch = NotificationChannel(CHANNEL_ID, "续火引擎", NotificationManager.IMPORTANCE_LOW)
        ch.description = "抖音续火助手后台运行状态与进度"
        nm.createNotificationChannel(ch)
    }

    override fun onDestroy() {
        midnightTicker.let { r ->
            android.os.Handler(android.os.Looper.getMainLooper()).removeCallbacks(r)
        }
        Engine.removeListener(eventListener)
        Engine.stop()
        super.onDestroy()
    }
}
