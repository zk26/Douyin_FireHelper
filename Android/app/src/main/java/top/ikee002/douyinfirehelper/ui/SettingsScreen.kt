package top.ikee002.douyinfirehelper.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import top.ikee002.douyinfirehelper.R

/** 设置页：分组列表（发送 / 提醒 / 外观 / 通用），取代旧卡片堆 */
@Composable
fun SettingsScreen(
    s: AppVm.State,
    version: String,
    updateStatus: String,
    onOpenLogs: () -> Unit,
    onOpenDebug: () -> Unit,
    onCheckUpdate: () -> Unit,
    onOpenUrl: (String) -> Unit,
    onSaveSendTime: (String) -> Unit,
    onSaveMsg: (String, String) -> Unit,
    onSaveRemind: (Boolean, String) -> Unit,
    onSetTheme: (String) -> Unit,
) {
    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 18.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Spacer(Modifier.height(4.dp))

        // ---- 发送 ----
        Column {
            PanelLabel("发送")
            Panel {
                RowTitle("发送时间", "每天到点自动开跑，留空用默认")
                DfhInput(
                    value = s.sendTime,
                    onValueChange = onSaveSendTime,
                    hint = "00:01:00（留空用默认）",
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 12.dp),
                    id = "time_input",
                )
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(top = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    listOf("00:01:00", "07:30:00", "12:00:00", "21:00:00").forEach { t ->
                        Box(Modifier.weight(1f)) { Chip(t, { onSaveSendTime(t) }) }
                    }
                }
                Spacer(Modifier.height(14.dp))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    TemplateSection("正常状态", s.msgCustom, "续火！！续火！！ 🔥火花已续 [天数] 天", "custom", listOf("[天数]"), onSaveMsg)
                    TemplateSection("重燃中（火花断过）", s.msgReignite, "续火！！！ 🔥火花已断 重燃中 [重燃进度]", "reignite", listOf("[重燃进度]", "[重燃当前]", "[重燃总数]"), onSaveMsg)
                    TemplateSection("即将消失", s.msgExpiring, "快点续火！！！ 火花还有 [剩余天数]消失了！", "expiring", listOf("[剩余天数]"), onSaveMsg)
                }
            }
        }

        // ---- 提醒 ----
        Column {
            PanelLabel("提醒")
            Panel {
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        RowTitle("每日提醒", "到点发一条系统通知，别让火花断在忘记上")
                    }
                    Switch(
                        checked = s.remindEnabled,
                        onCheckedChange = { onSaveRemind(it, s.remindTime) },
                        colors = SwitchDefaults.colors(checkedTrackColor = MaterialTheme.colorScheme.primary),
                    )
                }
                if (s.remindEnabled) {
                    DfhInput(
                        value = s.remindTime,
                        onValueChange = { onSaveRemind(true, it) },
                        hint = "08:30",
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 12.dp),
                        id = "remind_time",
                    )
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(top = 10.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        listOf("07:30", "09:00", "12:00", "21:00").forEach { t ->
                            Box(Modifier.weight(1f)) { Chip(t, { onSaveRemind(true, t) }) }
                        }
                    }
                }
            }
        }

        // ---- 外观 ----
        Column {
            PanelLabel("外观")
            Panel {
                RowTitle("主题")
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(top = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    listOf("auto" to "跟随系统", "light" to "亮色", "dark" to "暗色").forEach { (value, label) ->
                        val active = s.theme == value
                        Box(
                            Modifier
                                .weight(1f)
                                .height(42.dp)
                                .clip(RoundedCornerShape(16.dp))
                                .background(if (active) MaterialTheme.colorScheme.primary.copy(alpha = 0.14f) else MaterialTheme.colorScheme.surfaceVariant)
                                .bounceClick(scaleDown = 0.94f) { onSetTheme(value) },
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                label,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                                color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        }

        // ---- 通用 ----
        Column {
            PanelLabel("通用")
            Panel(contentPadding = PaddingValues(horizontal = 18.dp, vertical = 8.dp)) {
                SettingRow("运行日志", "引擎实时输出", onClick = onOpenLogs)
                SettingRow("可视化调试", "查看页面结构排查问题", onClick = onOpenDebug, top = 4.dp)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        RowTitle("版本更新", "$updateStatus · 当前 v$version")
                    }
                    TextButton("检查更新", onCheckUpdate)
                }
                SettingRow("我的主页", "ikee002.top · 使用说明与更新", onClick = { onOpenUrl("https://www.ikee002.top/") }, top = 4.dp)
                SettingRow("开源地址", "github.com/zk26/Douyin_FireHelper", onClick = { onOpenUrl("https://github.com/zk26/Douyin_FireHelper") }, top = 4.dp)
                SponsorRow(top = 4.dp)
            }
        }

        Text(
            "仅限个人本地使用 · 请遵守平台规则",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier
                .fillMaxWidth()
                .padding(bottom = 8.dp),
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        )
    }
}

/** 可展开模板：标题行显示当前值（留空 = 默认），点开编辑 + 插入占位符 */
@Composable
private fun TemplateSection(
    title: String,
    value: String,
    defaultHint: String,
    kind: String,
    placeholders: List<String>,
    onSaveMsg: (String, String) -> Unit,
) {
    var expanded by rememberSaveable("tpl_$kind") { mutableStateOf(false) }
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .bounceClick(scaleDown = 0.96f) { expanded = !expanded }
            .padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(title, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f))
            Text(
                if (expanded) "收起" else "展开",
                fontSize = 11.sp,
                color = MaterialTheme.colorScheme.primary,
                fontWeight = FontWeight.Bold,
            )
        }
        if (!expanded) {
            Text(
                value.ifBlank { "默认：$defaultHint" },
                fontSize = 11.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                modifier = Modifier.padding(top = 4.dp),
            )
        }
    }
    AnimatedVisibility(visible = expanded) {
        Column(Modifier.padding(top = 8.dp)) {
            DfhInput(
                value = value,
                onValueChange = { onSaveMsg(kind, it) },
                hint = "留空用默认：$defaultHint",
                modifier = Modifier.fillMaxWidth(),
                id = "msg_$kind",
            )
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(top = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                placeholders.forEach { p ->
                    Chip("插入 $p", { onSaveMsg(kind, value + p) })
                }
            }
        }
    }
}

/** 通用行：标题 + 副标题 + 右箭头 */
@Composable
private fun SettingRow(title: String, sub: String, onClick: () -> Unit, top: androidx.compose.ui.unit.Dp = 0.dp) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = top)
            .clip(RoundedCornerShape(14.dp))
            .bounceClick(scaleDown = 0.96f, onClick = onClick)
            .padding(vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            RowTitle(title, sub)
        }
        Text("›", fontSize = 20.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** 赞助行：点开展开二维码 */
@Composable
private fun SponsorRow(top: androidx.compose.ui.unit.Dp = 0.dp) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    Column(
        Modifier
            .fillMaxWidth()
            .padding(top = top)
            .clip(RoundedCornerShape(14.dp))
            .bounceClick(scaleDown = 0.96f) { expanded = !expanded }
            .padding(vertical = 12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                RowTitle("赞助一下作者", "如果这个项目对你有帮助")
            }
            Text(if (expanded) "收起" else "展开", fontSize = 11.sp, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)
        }
        AnimatedVisibility(visible = expanded) {
            Image(
                painterResource(R.drawable.dfh_sponsor),
                contentDescription = "赞助二维码",
                modifier = Modifier
                    .padding(top = 12.dp)
                    .size(140.dp)
                    .clip(RoundedCornerShape(14.dp)),
            )
        }
    }
}
