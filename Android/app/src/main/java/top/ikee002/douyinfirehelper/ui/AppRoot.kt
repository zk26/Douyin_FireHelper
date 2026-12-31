package top.ikee002.douyinfirehelper.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import top.ikee002.douyinfirehelper.R

/** 主框架：暖色底 + 顶栏 + 三页容器（续火/好友/设置）+ 底部导航 + 日志全屏覆盖层 */
@Composable
fun AppRoot(vm: AppVm, version: String, onOpenLogin: () -> Unit) {
    val s by vm.state.collectAsState()
    val logs by vm.logs.collectAsState()
    val friends by vm.friends.collectAsState()
    val ctx = LocalContext.current
    val dark = LocalDarkTheme.current
    var showLogs by rememberSaveable { mutableStateOf(false) }

    // 主题切换只走 Compose 重组（无 Activity 重建闪烁），这里同步系统栏图标明暗
    LaunchedEffect(dark) {
        (ctx as? android.app.Activity)?.window?.let { window ->
            val controller = androidx.core.view.WindowCompat.getInsetsController(window, window.decorView)
            controller.isAppearanceLightStatusBars = !dark
            controller.isAppearanceLightNavigationBars = !dark
        }
    }

    Box(
        Modifier
            .fillMaxSize()
            .background(
                if (dark) Brush.verticalGradient(listOf(Color(0xFF141021), Color(0xFF0D0A18)))
                else Brush.verticalGradient(listOf(Color(0xFFF4F0FB), Color(0xFFFBF9FF)))
            ),
    ) {
        Column(
            Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.statusBars),
        ) {
            Header(s.sent, s.total, onOpenLogs = { showLogs = true })
            Box(
                Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .padding(bottom = 96.dp),
            ) {
                AnimatedContent(
                    targetState = s.tab,
                    transitionSpec = {
                        val dir = if (targetState > initialState) 1 else -1
                        (slideInHorizontally(tween(320)) { it * dir } + fadeIn(tween(320))) togetherWith
                            (slideOutHorizontally(tween(320)) { it * -dir / 2 } + fadeOut(tween(200)))
                    },
                    label = "page",
                ) { tab ->
                    when (tab) {
                        0 -> HomeScreen(
                            s,
                            friends = friends,
                            onSendNow = { vm.sendNow(ctx) },
                            onTogglePause = { vm.togglePause(ctx) },
                            onResetDay = { vm.resetDay(ctx) },
                            onGoFriends = { vm.setTab(1) },
                        )
                        1 -> FriendsScreen(
                            s = s,
                            friends = friends,
                            onLogin = onOpenLogin,
                            onSaveCookie = { vm.saveCookie(ctx, it) },
                            onClearLogin = { vm.clearLogin(ctx) },
                            onSaveTargets = { vm.saveTargets(ctx, it) },
                            onFetchUsers = { vm.fetchUsers(ctx) },
                        )
                        else -> SettingsScreen(
                            s = s,
                            version = version,
                            updateStatus = s.updateStatus,
                            onOpenLogs = { showLogs = true },
                            onOpenDebug = { vm.openDebug(ctx) },
                            onCheckUpdate = { vm.manualCheckUpdate(ctx) },
                            onOpenUrl = { vm.openUrl(ctx, it) },
                            onSaveSendTime = { vm.saveSendTime(ctx, it) },
                            onSaveMsg = { kind, text -> vm.saveMsg(ctx, kind, text) },
                            onSaveRemind = { en, t -> vm.saveRemind(ctx, en, t) },
                            onSetTheme = { vm.saveTheme(ctx, it) },
                        )
                    }
                }
            }
        }

        BottomBar(s.tab, vm::setTab, Modifier.align(Alignment.BottomCenter))
    }

    if (showLogs) {
        LogOverlay(logs, { vm.copyLogs(ctx) }, { vm.clearLogs() }, { showLogs = false })
    }

    s.updateRelease?.let { release ->
        UpdateDialog(
            release = release,
            localVersion = version,
            s = s,
            onLater = { vm.dismissUpdate(ctx, release) },
            onNow = { (ctx as? android.app.Activity)?.let { vm.startUpdate(it, release) } },
            onGithub = { vm.openUrl(ctx, "https://github.com/zk26/Douyin_FireHelper/releases/latest") },
        )
    }
}

/** 顶栏：logo + 应用名 + 今日进度简报 + 日志入口 */
@Composable
private fun Header(sent: Int, total: Int, onOpenLogs: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 18.dp)
            .height(58.dp)
            .padding(top = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Image(
            painterResource(R.drawable.dfh_logo),
            contentDescription = null,
            modifier = Modifier.size(40.dp),
        )
        Column(Modifier.weight(1f).padding(start = 11.dp)) {
            Text("续火助手", style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onBackground)
            Text(
                if (total > 0) "今日已发 $sent / $total" else "今日还没开始",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 2.dp),
            )
        }
        Box(
            Modifier
                .size(40.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant)
                .bounceClick(scaleDown = 0.88f, onClick = onOpenLogs),
            contentAlignment = Alignment.Center,
        ) {
            Image(
                painterResource(R.drawable.ic_nav_log),
                contentDescription = "运行日志",
                modifier = Modifier.size(18.dp),
                colorFilter = ColorFilter.tint(MaterialTheme.colorScheme.onSurfaceVariant),
            )
        }
    }
}

/** 底部导航：焰橙渐变滑动胶囊指示器，切换时胶囊滑到对应项 */
@Composable
private fun BottomBar(selected: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    val dark = LocalDarkTheme.current
    val items = listOf(
        Triple(R.drawable.ic_fire, "续火", 0),
        Triple(R.drawable.ic_users, "好友", 1),
        Triple(R.drawable.ic_nav_config, "设置", 2),
    )
    Box(modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 18.dp)
                .windowInsetsPadding(WindowInsets.navigationBars)
                .padding(bottom = 8.dp)
                .height(64.dp)
                .clip(RoundedCornerShape(26.dp))
                .background(if (dark) MaterialTheme.colorScheme.surface else Color.White)
                .padding(7.dp),
        ) {
            BoxWithConstraints(Modifier.fillMaxSize()) {
                val itemWidth = maxWidth / items.size
                val indicatorX by animateDpAsState(
                    targetValue = itemWidth * selected,
                    animationSpec = spring(dampingRatio = 0.75f, stiffness = 380f),
                    label = "navIndicator",
                )
                Box(
                    Modifier
                        .offset(x = indicatorX)
                        .width(itemWidth)
                        .fillMaxHeight()
                        .padding(horizontal = 11.dp, vertical = 5.dp)
                        .shadow(
                            10.dp,
                            RoundedCornerShape(18.dp),
                            spotColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.45f),
                            ambientColor = Color.Transparent,
                        )
                        .clip(RoundedCornerShape(18.dp))
                        .background(Brush.horizontalGradient(listOf(Ember, Flame))),
                )
                Row(Modifier.fillMaxSize()) {
                    items.forEach { (icon, label, idx) ->
                        val active = selected == idx
                        val tint = if (active) Color.White else MaterialTheme.colorScheme.onSurfaceVariant
                        Box(
                            Modifier
                                .weight(1f)
                                .fillMaxSize()
                                .bounceClick(scaleDown = 0.88f) { onSelect(idx) },
                            contentAlignment = Alignment.Center,
                        ) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Image(
                                    painterResource(icon),
                                    contentDescription = label,
                                    modifier = Modifier.size(21.dp),
                                    colorFilter = ColorFilter.tint(tint),
                                )
                                Text(
                                    label,
                                    fontSize = 10.5.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = tint,
                                    modifier = Modifier.padding(top = 3.dp),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
