package top.ikee002.douyinfirehelper

import android.os.Bundle
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import top.ikee002.douyinfirehelper.ui.CardStroke
import top.ikee002.douyinfirehelper.ui.CardStrokeDark
import top.ikee002.douyinfirehelper.ui.LocalDarkTheme

/**
 * 可视化调试（有头模式）：把引擎正在操作的离屏 WebView 挂到本页实时显示，
 * 用户可亲眼看到自动搜索/发送卡在哪一步并截图反馈。复用引擎同一个 WebView
 * （登录态与自动化状态都在里面），返回本页后引擎继续离屏运行，互不影响。
 *
 * 布局：画面卡片按 1280×800 桌面视口等比贴合居中（卡片包住画面，不再
 * 撑满整屏留下大片空白），提示收成一行胶囊紧贴顶栏。
 */
class DebugActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        // 边到边由 Compose 内部处理（背景延伸到系统栏后面，内容用 insets 避让）
        setContent { DebugScreen(onBack = { finish() }) }
    }
}

private const val VIEW_W = 1280
private const val VIEW_H = 800
private const val CARD_PAD_DP = 6f

@Composable
private fun DebugScreen(onBack: () -> Unit) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    // 「重新挂载」：rev+1 解挂再挂回，AndroidView 以 rev 为 key 重建
    var rev by remember { mutableIntStateOf(0) }
    var stageSize by remember { mutableStateOf(IntSize.Zero) }
    val dark = LocalDarkTheme.current
    val density = LocalDensity.current.density
    val bg = if (dark) {
        Brush.verticalGradient(listOf(Color(0xFF141031), Color(0xFF08080F)))
    } else {
        Brush.verticalGradient(listOf(Color(0xFFEEF0FF), Color(0xFFFDFBFF)))
    }

    val attached = Engine.isRunning()
    val scale = if (stageSize.width > 0 && stageSize.height > 0) {
        minOf(
            (stageSize.width / density - CARD_PAD_DP * 2) / VIEW_W,
            (stageSize.height / density - CARD_PAD_DP * 2) / VIEW_H,
        ).coerceAtLeast(0f)
    } else 0f

    Box(
        Modifier
            .fillMaxSize()
            .background(bg),
    ) {
        Column(
            Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.statusBars)
                .padding(horizontal = 16.dp)
                .windowInsetsPadding(WindowInsets.navigationBars),
        ) {
            // 顶栏
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(60.dp)
                    .padding(top = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier
                        .size(40.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .clickable(onClick = onBack),
                    contentAlignment = Alignment.Center,
                ) {
                    Image(
                        painterResource(R.drawable.ic_back),
                        contentDescription = "返回",
                        modifier = Modifier.size(18.dp),
                        colorFilter = ColorFilter.tint(MaterialTheme.colorScheme.onSurfaceVariant),
                    )
                }
                Column(Modifier.weight(1f).padding(start = 12.dp)) {
                    Text("可视化调试", style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onBackground)
                    Text(
                        "实时显示引擎操作的抖音页面，出问题请截图",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = 2.dp),
                    )
                }
                if (attached) {
                    Box(
                        Modifier
                            .size(40.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(MaterialTheme.colorScheme.surfaceVariant)
                            .clickable { rev++ },
                        contentAlignment = Alignment.Center,
                    ) {
                        Image(
                            painterResource(R.drawable.ic_refresh),
                            contentDescription = "重新挂载画面",
                            modifier = Modifier.size(18.dp),
                            colorFilter = ColorFilter.tint(MaterialTheme.colorScheme.onSurfaceVariant),
                        )
                    }
                }
            }

            // 提示胶囊：一行收住，给画面舞台腾空间
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(top = 6.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .padding(horizontal = 12.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Image(
                    painterResource(R.drawable.ic_tip),
                    contentDescription = null,
                    modifier = Modifier.size(15.dp),
                    colorFilter = ColorFilter.tint(MaterialTheme.colorScheme.primary),
                )
                Text(
                    "保持本页打开即可实时观看；返回后引擎继续离屏运行。",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 8.dp),
                )
            }

            // 画面舞台：卡片按视口比例贴合居中，上下不再留大白边
            Box(
                Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .padding(top = 10.dp)
                    .onSizeChanged { stageSize = it },
                contentAlignment = Alignment.Center,
            ) {
                if (!attached) {
                    Text(
                        "引擎未运行，画面待挂载",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else if (scale > 0f) {
                    Box(
                        Modifier
                            .width((VIEW_W * scale + CARD_PAD_DP * 2).dp)
                            .height((VIEW_H * scale + CARD_PAD_DP * 2).dp)
                            .clip(RoundedCornerShape(18.dp))
                            .background(MaterialTheme.colorScheme.onBackground)
                            .border(1.dp, if (dark) CardStrokeDark else CardStroke, RoundedCornerShape(18.dp))
                            .padding(CARD_PAD_DP.dp),
                    ) {
                        // WebView 挂载点：视口 1280×800 px 等比缩放到卡片内部；rev 变化时整体重挂
                        androidx.compose.runtime.key(rev) {
                            AndroidView(
                                modifier = Modifier.fillMaxSize(),
                                factory = { _ ->
                                    val wv = Engine.peek() ?: android.view.View(ctx)
                                    (wv.parent as? android.view.ViewGroup)?.removeView(wv)
                                    wv.layoutParams = FrameLayout.LayoutParams(VIEW_W, VIEW_H)
                                    wv.pivotX = 0f
                                    wv.pivotY = 0f
                                    wv.scaleX = scale * density
                                    wv.scaleY = scale * density
                                    wv
                                },
                                update = { v ->
                                    v.pivotX = 0f
                                    v.pivotY = 0f
                                    v.scaleX = scale * density
                                    v.scaleY = scale * density
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}
