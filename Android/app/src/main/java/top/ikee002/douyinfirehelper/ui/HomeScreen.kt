package top.ikee002.douyinfirehelper.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import top.ikee002.douyinfirehelper.FriendStore
import top.ikee002.douyinfirehelper.R

/** 续火页（主控）：整页只讲「今天的火」——进度环 / 引擎状态 / 数据 / 操作 / 引导 */
@Composable
fun HomeScreen(
    s: AppVm.State,
    friends: List<FriendStore.Friend>,
    onSendNow: () -> Unit,
    onTogglePause: () -> Unit,
    onResetDay: () -> Unit,
    onGoFriends: () -> Unit,
) {
    // 弹窗必须盖住整页：不能放进 verticalScroll 的 Column（会跟着滚动、
    // 被渲染成页面底部的一个条目），外层 Box + 全屏遮罩才是真弹窗
    var showTargets by remember { mutableStateOf(false) }
    var showFailed by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxSize()) {
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Spacer(Modifier.height(4.dp))
            ProgressRing(s)
            StatusBanner(s)
            StatRow(
                s,
                onShowTargets = { showTargets = true },
                onShowFailed = { showFailed = true },
            )
            Controls(s, onSendNow, onTogglePause, onResetDay)
            Guide(s, onGoFriends)
            Spacer(Modifier.height(8.dp))
        }
        if (showTargets) DetailDialog("目标好友", s.targets, Flame, friends) { showTargets = false }
        if (showFailed) DetailDialog("发送失败", s.failedList, Danger, friends) { showFailed = false }
    }
}

/** 中央进度环：今日已发送 / 目标，环心即引擎状态 */
@Composable
private fun ProgressRing(s: AppVm.State) {
    val dark = LocalDarkTheme.current
    val track = if (dark) Color(0xFF2A2440) else Color(0xFFECE7F6)
    Box(contentAlignment = Alignment.Center, modifier = Modifier.size(232.dp)) {
        Canvas(Modifier.size(232.dp)) {
            val stroke = 18.dp.toPx()
            val inset = stroke / 2 + 2.dp.toPx()
            val arcSize = size.minDimension - inset * 2
            drawArc(
                color = track,
                startAngle = 0f,
                sweepAngle = 360f,
                useCenter = false,
                topLeft = Offset(inset, inset),
                size = androidx.compose.ui.geometry.Size(arcSize, arcSize),
                style = Stroke(width = stroke, cap = StrokeCap.Round),
            )
            if (s.total > 0 && s.sent > 0) {
                drawArc(
                    brush = Brush.linearGradient(listOf(Ember, Flame)),
                    startAngle = 0f,
                    sweepAngle = 360f * (s.sent.toFloat() / s.total).coerceIn(0f, 1f),
                    useCenter = false,
                    topLeft = Offset(inset, inset),
                    size = androidx.compose.ui.geometry.Size(arcSize, arcSize),
                    style = Stroke(width = stroke, cap = StrokeCap.Round),
                )
            }
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                s.sent.toString(),
                fontSize = 58.sp,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurface,
            )
            Text(
                "/ ${s.total} 人",
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                PulsingDot(s.statusColor)
                Spacer(Modifier.width(6.dp))
                Text(
                    s.engineTile,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    color = s.statusColor,
                )
            }
        }
    }
}

/** 引擎状态横幅：运行状态 + 下次发送时间 */
@Composable
private fun StatusBanner(s: AppVm.State) {
    Panel(contentPadding = PaddingValues(horizontal = 18.dp, vertical = 14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier
                    .size(34.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(s.statusColor.copy(alpha = 0.14f)),
                contentAlignment = Alignment.Center,
            ) {
                androidx.compose.foundation.Image(
                    painterResource(R.drawable.ic_fire),
                    contentDescription = null,
                    modifier = Modifier.size(17.dp),
                    colorFilter = ColorFilter.tint(s.statusColor),
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    if (s.engineRunning) "引擎运行中" else "引擎未启动",
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Text(
                    if (s.paused) "已暂停，点「继续」恢复" else if (s.engineRunning) s.statusLabel else "启动后自动按时间发送",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 2.dp),
                )
            }
            Text(
                if (s.nextTime.isBlank()) "未设时间" else "下次 ${nextTimeShort(s.nextTime)}",
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

private fun nextTimeShort(t: String): String = if (t.length >= 8) t.substring(0, 5) else t

/** 三项数据：连续火花 / 目标 / 失败（固定等高 78dp，目标与失败可点开详情） */
@Composable
private fun StatRow(s: AppVm.State, onShowTargets: () -> Unit, onShowFailed: () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        StatCell("连续火花", if (s.fireDays > 0) "${s.fireDays} 天" else "--", Modifier.weight(1f).height(78.dp), accent = Flame)
        StatCell("目标好友", "${s.total} 人", Modifier.weight(1f).height(78.dp), onClick = onShowTargets)
        StatCell(
            "失败",
            s.failed.toString(),
            Modifier.weight(1f).height(78.dp),
            accent = if (s.failed > 0) Danger else MaterialTheme.colorScheme.onSurface,
            onClick = onShowFailed,
        )
    }
}

/** 详情弹窗：头像小卡片网格（3 列），失败名单用强调色描边 */
@Composable
private fun DetailDialog(title: String, items: List<String>, accent: Color, friends: List<FriendStore.Friend>, onClose: () -> Unit) {
    Box(
        Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.45f))
            .bounceClick { onClose() },
        contentAlignment = Alignment.Center,
    ) {
        Panel(
            contentPadding = PaddingValues(20.dp),
            modifier = Modifier
                .padding(horizontal = 26.dp)
                .fillMaxWidth()
                .bounceClick(enabled = false) {},
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, fontSize = 16.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f))
                Text("${items.size} 人", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = accent)
            }
            if (items.isEmpty()) {
                Text(
                    "暂无记录",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 12.dp),
                )
            } else {
                Column(
                    Modifier
                        .padding(top = 14.dp)
                        .height(320.dp)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    items.chunked(3).forEach { rowItems ->
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            rowItems.forEach { name ->
                                val f = friends.firstOrNull { it.name == name }
                                val bitmap = Avatars.bitmap(f?.avatar ?: "", name)
                                Column(
                                    Modifier
                                        .weight(1f)
                                        .clip(RoundedCornerShape(14.dp))
                                        .background(if (title == "发送失败") accent.copy(alpha = 0.10f) else MaterialTheme.colorScheme.surfaceVariant)
                                        .border(1.dp, if (title == "发送失败") accent.copy(alpha = 0.45f) else Color.Transparent, RoundedCornerShape(14.dp))
                                        .padding(vertical = 10.dp, horizontal = 4.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                ) {
                                    Image(
                                        bitmap.asImageBitmap(),
                                        contentDescription = name,
                                        modifier = Modifier
                                            .size(44.dp)
                                            .clip(CircleShape),
                                    )
                                    Text(
                                        name,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = if (title == "发送失败") accent else MaterialTheme.colorScheme.onSurface,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.padding(top = 6.dp),
                                    )
                                }
                            }
                            repeat(3 - rowItems.size) { Spacer(Modifier.weight(1f)) }
                        }
                    }
                }
            }
            TextButton("关闭", onClose, modifier = Modifier.align(Alignment.CenterHorizontally).padding(top = 12.dp))
        }
    }
}

/** 操作区：大按钮立即发送 + 暂停/重置 */
@Composable
private fun Controls(
    s: AppVm.State,
    onSendNow: () -> Unit,
    onTogglePause: () -> Unit,
    onResetDay: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        PrimaryButton(
            "立即发送",
            onSendNow,
            modifier = Modifier.fillMaxWidth(),
            icon = painterResource(R.drawable.ic_send),
            enabled = s.engineRunning,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SecondaryButton(
                if (s.paused) "继续" else "暂停",
                onTogglePause,
                modifier = Modifier.weight(1f),
            )
            SecondaryButton("重置今日", onResetDay, modifier = Modifier.weight(1f))
        }
    }
}

/** 引导卡：没登录 / 没选好友时给出下一步 */
@Composable
private fun Guide(s: AppVm.State, onGoFriends: () -> Unit) {
    if (s.cookieSaved && s.total > 0) return
    Panel(contentPadding = PaddingValues(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(
                    if (!s.cookieSaved) "还没有登录" else "还没选择目标好友",
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Text(
                    if (!s.cookieSaved) "先去「好友」页扫码登录，再回来启动" else "去「好友」页获取列表并勾选要续火的人",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 3.dp),
                )
            }
            TextButton("去好友页", onGoFriends)
        }
    }
}
