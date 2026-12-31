package top.ikee002.douyinfirehelper

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import java.util.Calendar

/**
 * 每日提醒：到点弹一条系统通知（横幅/ heads-up，各厂商 ROM 走各自的高优通知通道）。
 * - 时间在「配置 → 每日提醒」设置，AlarmManager 精确闹钟（无权限时退化为窗口闹钟）
 * - 重启 / 改时间 / 改时区后自动重排（BootReceiver 监听 BOOT_COMPLETED/TIME_SET/TIMEZONE_CHANGED）
 */
object Reminder {

    const val CHANNEL_ID = "dfh_reminder"
    private const val REQUEST_CODE = 9100

    fun ensureChannel(ctx: Context) {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID,
            "每日续火提醒",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "到点提醒你去续火，防止火花断在忘记上"
            enableVibration(true)
            // 高优通道：各厂商（MIUI/ColorOS/OriginOS/HarmonyOS 等）按系统规则弹横幅
            setBypassDnd(false)
        }
        nm.createNotificationChannel(channel)
    }

    /** 立即排下一个提醒时刻（若时刻已过则排明天） */
    fun schedule(ctx: Context) {
        val time = ConfigStore.getRemindTime(ctx)
        val parts = time.split(":").map { it.trim().toIntOrNull() ?: 0 }
        val hour = parts.getOrNull(0)?.coerceIn(0, 23) ?: 8
        val minute = parts.getOrNull(1)?.coerceIn(0, 59) ?: 30

        val cal = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, hour)
            set(Calendar.MINUTE, minute)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
            if (timeInMillis <= System.currentTimeMillis()) add(Calendar.DAY_OF_YEAR, 1)
        }

        val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = pending(ctx)
        val canExact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()
        if (canExact) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cal.timeInMillis, pi)
        } else {
            // 无精确闹钟权限：退化为一小时窗口内的近似触发
            am.setWindow(AlarmManager.RTC_WAKEUP, cal.timeInMillis, 60 * 60 * 1000L, pi)
        }
    }

    fun cancel(ctx: Context) {
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        am.cancel(pending(ctx))
    }

    private fun pending(ctx: Context): PendingIntent {
        val intent = Intent(ctx, ReminderReceiver::class.java)
        return PendingIntent.getBroadcast(
            ctx,
            REQUEST_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}

/** 到点弹通知 */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        Reminder.ensureChannel(ctx)
        val open = PendingIntent.getActivity(
            ctx,
            100,
            Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notif = NotificationCompat.Builder(ctx, Reminder.CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_fire)
            .setContentTitle("抖音续火助手")
            .setContentText("到续火时间啦！打开 App 查看今日进度 →")
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setContentIntent(open)
            .build()
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(9001, notif)
        // 排明天的提醒
        Reminder.schedule(ctx)
    }
}

/** 重启 / 改时间 / 改时区后重新排闹钟 */
class ReminderBootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED -> {
                if (ConfigStore.getRemindEnabled(ctx)) Reminder.schedule(ctx)
            }
        }
    }
}
