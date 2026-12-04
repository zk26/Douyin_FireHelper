package top.ikee002.douyinfirehelper

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.text.style.ForegroundColorSpan
import android.widget.Button
import android.widget.EditText
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : AppCompatActivity() {
    private lateinit var cookieInput: EditText
    private lateinit var usersInput: EditText
    private lateinit var timeInput: EditText
    private lateinit var msgInput: EditText
    private lateinit var statusText: TextView
    private lateinit var logText: TextView
    private lateinit var logScroll: ScrollView
    private lateinit var btnEngine: Button

    private val levelColors = mapOf(
        "DEBUG" to 0xFF8E8E93.toInt(),
        "INFO" to 0xFFF5F5FF.toInt(),
        "SUCCESS" to 0xFF30D158.toInt(),
        "WARNING" to 0xFFFF9F0A.toInt(),
        "ERROR" to 0xFFFF453A.toInt()
    )

    private val eventListener: (String, String?) -> Unit = { ev, json -> onEvent(ev, json) }

    private val loginLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == RESULT_OK) {
            cookieInput.setText(ConfigStore.getCookie(this))
            Engine.applyCookie(this)
            log("SUCCESS", "已获取并保存 Cookie")
        }
    }

    private val notifPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        log(if (granted) "SUCCESS" else "WARNING", if (granted) "通知权限已授予" else "未授予通知权限，后台进度通知可能不显示")
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        cookieInput = findViewById(R.id.cookie_input)
        usersInput = findViewById(R.id.users_input)
        timeInput = findViewById(R.id.time_input)
        msgInput = findViewById(R.id.msg_input)
        statusText = findViewById(R.id.status_text)
        logText = findViewById(R.id.log_text)
        logScroll = findViewById(R.id.log_scroll)
        btnEngine = findViewById(R.id.btn_engine)

        cookieInput.setText(ConfigStore.getCookie(this))

        findViewById<Button>(R.id.btn_save_cookie).setOnClickListener {
            val c = cookieInput.text.toString()
            if (c.isBlank()) { toast("请先填写 Cookie"); return@setOnClickListener }
            ConfigStore.saveCookie(this, c)
            Engine.applyCookie(this)
            log("SUCCESS", "Cookie 已保存")
        }
        findViewById<Button>(R.id.btn_login).setOnClickListener {
            loginLauncher.launch(Intent(this, LoginActivity::class.java))
        }
        findViewById<Button>(R.id.btn_apply_config).setOnClickListener { applyConfig() }
        btnEngine.setOnClickListener { toggleEngine() }

        requestNotifPermissionIfNeeded()
        updateEngineButton()
    }

    override fun onResume() {
        super.onResume()
        Engine.addListener(eventListener)
    }

    override fun onPause() {
        Engine.removeListener(eventListener)
        super.onPause()
    }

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
            EngineService.stop(this)
            log("INFO", "引擎已停止")
        } else {
            if (ConfigStore.getCookie(this).isBlank()) {
                toast("请先填写或登录获取 Cookie")
                return
            }
            EngineService.start(this)
            log("INFO", "引擎启动中…")
        }
        updateEngineButton()
    }

    private fun updateEngineButton() {
        btnEngine.text = if (Engine.isRunning()) "停止引擎" else "启动引擎"
    }

    private fun applyConfig() {
        val users = usersInput.text.toString()
        val time = timeInput.text.toString().trim()
        val msg = msgInput.text.toString()

        if (users.isNotBlank()) {
            Engine.command("setTargetUsers", JSONObject().put("list", users).toString())
        }
        val cfg = JSONObject()
        if (time.isNotBlank()) cfg.put("sendTime", time)
        if (msg.isNotBlank()) cfg.put("customMessage", msg)
        if (cfg.length() > 0) Engine.command("setConfig", cfg.toString())
        log("INFO", "配置已下发")
    }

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
                statusText.text = stateLabel(to)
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
                statusText.text = "已完成"
                updateEngineButton()
            }
            "ready" -> log("INFO", "引擎就绪")
            "notification" -> {
                val title = data?.optString("title") ?: "抖音续火助手"
                val text = data?.optString("text") ?: ""
                log("INFO", "[通知] $title：$text")
            }
            "error" -> log("ERROR", data?.optString("msg") ?: "未知错误")
        }
    }

    private fun stateLabel(s: String): String = when (s) {
        "Idle" -> "等待中"
        "Searching" -> "搜索用户中"
        "Sending" -> "发送中"
        "Retrying" -> "重试中"
        "Done" -> "已完成"
        "Paused" -> "已暂停"
        else -> s
    }

    private fun parseJson(json: String?): JSONObject? {
        if (json.isNullOrBlank()) return null
        return try { JSONObject(json) } catch (_: Throwable) { null }
    }

    private fun now(): String = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date())

    private fun log(level: String, msg: String) = log(level, msg, now())

    private fun log(level: String, msg: String, time: String) {
        val color = levelColors[level] ?: Color.LTGRAY
        val line = SpannableStringBuilder("[${time}] [${level}] ${msg}\n")
        line.setSpan(ForegroundColorSpan(color), 0, line.length, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
        logText.append(line)
        logScroll.post { logScroll.fullScroll(ScrollView.FOCUS_DOWN) }
    }

    private fun toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
}
