package top.ikee002.douyinfirehelper

import android.os.Bundle
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import kotlinx.coroutines.delay
import top.ikee002.douyinfirehelper.ui.DfhTheme
import top.ikee002.douyinfirehelper.ui.bounceClick

/**
 * 可视化调试（有头模式）：把引擎正在操作的离屏 WebView 挂到本页实时显示。
 *
 * 两个约束（来自实际使用反馈）：
 *  1. 只允许观看：画面上盖一层吞掉所有触摸的监听，点、滑、长按都不会传到抖音页面，
 *     避免手滑把引擎的自动化操作打断或误触；
 *  2. 不留大片空白：画面按宽度等比铺满，卡片下方剩余空间用来显示实时日志，
 *     正好能看到脚本此刻在做什么，不用来回切页面。
 */
class DebugActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val theme = ConfigStore.getTheme(this)
        setContent {
            DfhTheme(theme) { DebugScreen(onBack = { finish() }) }
        }
    }
}

@Composable
private fun DebugScreen(onBack: () -> Unit) {
    // 「重新挂载」：rev+1 解挂再挂回，AndroidView 以 rev 为 key 重建
    var rev by remember { mutableIntStateOf(0) }
    val density = LocalDensity.current
    val attached = Engine.isRunning()

    // 实时日志：填空画面下方剩余空间，卡在哪一步一眼看到
    var logs by remember { mutableStateOf(Engine.recentLogs()) }
    LaunchedEffect(attached) {
        while (true) {
            logs = Engine.recentLogs()
            delay(1000)
        }
    }
    val logScroll = rememberScrollState()
    LaunchedEffect(logs.size) { logScroll.scrollTo(logScroll.maxValue) }

    // 离开本页时撤掉「吞触摸」监听，避免影响引擎后续在别处的页面交互
    DisposableEffect(Unit) {
        onDispose { Engine.peek()?.setOnTouchListener(null) }
    }

    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .windowInsetsPadding(WindowInsets.navigationBars)
            .padding(horizontal = 14.dp),
    ) {
        // 顶栏：返回 + 说明（只看不点）+ 重新挂载
        Row(
            Modifier
                .fillMaxWidth()
                .height(54.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier
                    .size(38.dp)
                    .clip(RoundedCornerShape(13.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .bounceClick(onClick = onBack),
                contentAlignment = Alignment.Center,
            ) {
                Image(
                    painterResource(R.drawable.ic_back),
                    contentDescription = "返回",
                    modifier = Modifier.size(17.dp),
                    colorFilter = ColorFilter.tint(MaterialTheme.colorScheme.onSurfaceVariant),
                )
            }
            Column(Modifier.weight(1f).padding(start = 10.dp)) {
                Text("可视化调试", fontSize = 17.sp, color = MaterialTheme.colorScheme.onBackground)
                Text(
                    "只看不点 · 画面会自动操作",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (attached) {
                Box(
                    Modifier
                        .size(38.dp)
                        .clip(RoundedCornerShape(13.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .bounceClick { rev++ },
                    contentAlignment = Alignment.Center,
                ) {
                    Image(
                        painterResource(R.drawable.ic_refresh),
                        contentDescription = "重新挂载",
                        modifier = Modifier.size(17.dp),
                        colorFilter = ColorFilter.tint(MaterialTheme.colorScheme.onSurfaceVariant),
                    )
                }
            }
        }

        if (!attached) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(
                    "引擎未运行，画面待挂载",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            return@Column
        }

        // 画面按宽度铺满；剩余高度交给日志面板，页面上不再留大片空底
        BoxWithConstraints(
            Modifier
                .fillMaxWidth()
                .weight(1f)
                .padding(top = 6.dp),
        ) {
            val ratio = Engine.VIEW_H.toFloat() / Engine.VIEW_W
            val cardW = maxWidth
            val cardH = (cardW.value * ratio).dp
            val leftover = maxHeight - cardH
            val pxScale = with(density) { cardW.toPx() } / Engine.VIEW_W

            Column(Modifier.fillMaxSize()) {
                Box(
                    Modifier
                        .width(cardW)
                        .height(cardH)
                        .clip(RoundedCornerShape(14.dp))
                        .background(Color.Black),
                ) {
                    androidx.compose.runtime.key(rev) {
                        AndroidView(
                            modifier = Modifier.fillMaxSize(),
                            factory = { hostCtx ->
                                val wv = Engine.peek() ?: android.view.View(hostCtx)
                                (wv.parent as? android.view.ViewGroup)?.removeView(wv)
                                wv.layoutParams = FrameLayout.LayoutParams(Engine.VIEW_W, Engine.VIEW_H)
                                wv.pivotX = 0f
                                wv.pivotY = 0f
                                wv.scaleX = pxScale
                                wv.scaleY = pxScale
                                // 只允许观看：拦住一切触摸，不传给抖音页面
                                if (wv is android.webkit.WebView) wv.setOnTouchListener { _, _ -> true }
                                wv
                            },
                            update = { v ->
                                v.pivotX = 0f
                                v.pivotY = 0f
                                v.scaleX = pxScale
                                v.scaleY = pxScale
                            },
                        )
                    }
                }

                if (leftover > 80.dp) {
                    Spacer(Modifier.height(8.dp))
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .height(leftover - 8.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(MaterialTheme.colorScheme.surface)
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                    ) {
                        Text(
                            "实时日志",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .weight(1f)
                                .padding(top = 4.dp)
                                .verticalScroll(logScroll),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            if (logs.isEmpty()) {
                                Text(
                                    "暂无日志",
                                    fontSize = 11.sp,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            } else {
                                logs.takeLast(80).forEach { line ->
                                    Text(
                                        line,
                                        fontSize = 11.sp,
                                        lineHeight = 15.sp,
                                        color = MaterialTheme.colorScheme.onSurface,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
