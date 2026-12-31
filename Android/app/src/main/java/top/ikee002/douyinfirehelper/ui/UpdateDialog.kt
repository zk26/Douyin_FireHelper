package top.ikee002.douyinfirehelper.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import top.ikee002.douyinfirehelper.R
import top.ikee002.douyinfirehelper.Updater

/** 应用内更新弹窗：玻璃遮罩层 + 图标 + 版本对比 + 更新内容 + 下载进度 + 双按钮 */
@Composable
fun UpdateDialog(
    release: Updater.Release,
    localVersion: String,
    s: AppVm.State,
    onLater: () -> Unit,
    onNow: () -> Unit,
    onGithub: () -> Unit,
) {
    Box(
        Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.45f))
            .clickable(enabled = s.updateProgress < 0, onClick = onLater),
        contentAlignment = Alignment.Center,
    ) {
        Panel(
            contentPadding = androidx.compose.foundation.layout.PaddingValues(22.dp),
            modifier = Modifier
                .padding(horizontal = 24.dp)
                .clickable(enabled = false) {},
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Image(
                    painterResource(R.drawable.dfh_logo),
                    contentDescription = null,
                    modifier = Modifier.size(44.dp),
                )
                Column(Modifier.weight(1f).padding(start = 12.dp)) {
                    Text("发现新版本", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
                    Text(
                        "v$localVersion  →  v${release.version}",
                        fontSize = 12.sp,
                        color = MaterialTheme.colorScheme.primary,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(top = 4.dp),
                    )
                }
            }

            Column(
                Modifier
                    .fillMaxWidth()
                    .padding(top = 18.dp)
                    .clip(RoundedCornerShape(16.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .padding(14.dp),
            ) {
                Text("更新内容", fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Column(
                    Modifier
                        .padding(top = 8.dp)
                        .height(220.dp)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    cleanChangelog(release.changelog).forEach { item ->
                        Row {
                            Text("•  ", fontSize = 13.sp, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)
                            Text(item, fontSize = 13.sp, lineHeight = 19.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }

            if (s.updateProgress >= 0) {
                Column(Modifier.fillMaxWidth().padding(top = 14.dp)) {
                    LinearProgressIndicator(
                        progress = { s.updateProgress / 100f },
                        modifier = Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(999.dp)),
                        color = MaterialTheme.colorScheme.primary,
                        trackColor = MaterialTheme.colorScheme.surfaceVariant,
                    )
                    Text(
                        if (s.updateReady) "正在准备安装…" else s.updateMsg,
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                }
            } else {
                // 两个按钮等宽撑满：此前「立即更新」包在 Box 里没有撑宽，
                // 按钮退化成包住文字的小胶囊（文字几乎顶到边缘），这里改为等分满宽
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(top = 18.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    SecondaryButton("稍后", onLater, modifier = Modifier.weight(1f))
                    PrimaryButton("立即更新", onNow, modifier = Modifier.weight(1f))
                }
                // 应用内下载走不动时（代理/网络不稳），提供 GitHub Release 页直下兜底
                Text(
                    "下载不动？去 GitHub 下载",
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.primary,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .padding(top = 10.dp)
                        .bounceClick { onGithub() }
                        .align(Alignment.CenterHorizontally),
                )
            }
        }
    }
}

/** 把 latest.json 里带 Markdown 的更新说明整理成纯文本条目 */
private fun cleanChangelog(raw: String): List<String> {
    val items = raw.lines()
        .map { it.trim() }
        .map { it.replace(Regex("^[-*+·•]\\s*"), "") }
        .map { it.replace(Regex("^#+\\s*"), "") }
        .map { it.replace("**", "").replace("__", "").replace("`", "") }
        .filter { it.isNotEmpty() }
        .take(8)
    return items.ifEmpty { listOf("本次更新包含若干改进与修复。") }
}
