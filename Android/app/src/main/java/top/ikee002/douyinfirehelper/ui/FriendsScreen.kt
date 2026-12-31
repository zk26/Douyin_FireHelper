package top.ikee002.douyinfirehelper.ui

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
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import top.ikee002.douyinfirehelper.FriendStore
import top.ikee002.douyinfirehelper.R

/** 好友页：登录状态条 + 单列名单管理（搜索 / 勾选 / 全选清空 / 获取） */
@Composable
fun FriendsScreen(
    s: AppVm.State,
    friends: List<FriendStore.Friend>,
    onLogin: () -> Unit,
    onSaveCookie: (String) -> Unit,
    onClearLogin: () -> Unit,
    onSaveTargets: (List<String>) -> Unit,
    onFetchUsers: () -> Unit,
) {
    var query by rememberSaveable { mutableStateOf("") }
    var showCookieInput by rememberSaveable { mutableStateOf(false) }
    var cookieText by rememberSaveable { mutableStateOf("") }

    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Spacer(Modifier.height(4.dp))
        LoginPanel(s, showCookieInput, { showCookieInput = it }, cookieText, { cookieText = it }, onLogin, onSaveCookie, onClearLogin)

        // 头像异步下载完成后 revision 变化 → 列表重组换上真头像
        val avatarRev = Avatars.revision
        Panel {
            Row(verticalAlignment = Alignment.CenterVertically) {
                RowTitle(
                    "目标好友",
                    if (friends.isEmpty()) "还没获取过列表" else "已选 ${s.targets.size} / ${friends.size} 人",
                )
                Spacer(Modifier.weight(1f))
                Box(
                    Modifier
                        .size(36.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .bounceClick(scaleDown = 0.85f, onClick = onFetchUsers),
                    contentAlignment = Alignment.Center,
                ) {
                    Image(
                        painterResource(R.drawable.ic_refresh),
                        contentDescription = "获取好友",
                        modifier = Modifier.size(17.dp),
                        colorFilter = ColorFilter.tint(MaterialTheme.colorScheme.primary),
                    )
                }
            }
            if (friends.isNotEmpty()) {
                DfhInput(
                    value = query,
                    onValueChange = { query = it },
                    hint = "搜索好友",
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 12.dp),
                    id = "friend_search",
                )
                val filtered = if (query.isBlank()) friends else friends.filter { it.name.contains(query, ignoreCase = true) }
                if (filtered.isEmpty()) {
                    EmptyHint("没有匹配的好友", Modifier.padding(top = 12.dp))
                } else {
                    Column(Modifier.padding(top = 4.dp)) {
                        filtered.forEach { f ->
                            FriendRow(
                                name = f.name,
                                avatar = Avatars.bitmap(f.avatar, f.name),
                                checked = s.targets.contains(f.name),
                                onToggle = {
                                    val next = if (s.targets.contains(f.name)) s.targets - f.name else s.targets + f.name
                                    onSaveTargets(next)
                                },
                            )
                        }
                    }
                }
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(top = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Chip("全选", { onSaveTargets(friends.map { it.name }) })
                    Chip("清空", { onSaveTargets(emptyList()) })
                }
            } else {
                EmptyHint(
                    "点右上角刷新按钮，从会话列表获取好友",
                    Modifier
                        .fillMaxWidth()
                        .padding(top = 16.dp),
                )
            }
        }
        Spacer(Modifier.height(8.dp))
    }
}

/** 登录状态条：已登录显示状态，未登录给扫码 + 手动粘贴 Cookie */
@Composable
private fun LoginPanel(
    s: AppVm.State,
    showCookieInput: Boolean,
    onToggleShow: (Boolean) -> Unit,
    cookieText: String,
    onCookieChange: (String) -> Unit,
    onLogin: () -> Unit,
    onSaveCookie: (String) -> Unit,
    onClearLogin: () -> Unit,
) {
    Panel {
        if (s.cookieSaved) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(
                        if (s.cookieExpired) "登录已过期" else "登录成功",
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        color = if (s.cookieExpired) Danger else Ok,
                    )
                    Text(
                        if (s.cookieExpired) "请重新扫码登录" else "凭证保存在本机，可随时清除",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = 2.dp),
                    )
                }
                TextButton("清除登录", onClearLogin, color = Danger)
            }
        } else {
            RowTitle("还没有登录", "扫码后自动写入凭证，无需手动抓包")
            PrimaryButton(
                "扫码登录",
                onLogin,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 12.dp),
            )
            Box(
                Modifier
                    .fillMaxWidth()
                    .padding(top = 10.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .bounceClick(scaleDown = 0.95f) { onToggleShow(!showCookieInput) },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    if (showCookieInput) "收起手动粘贴" else "手动粘贴 Cookie",
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (showCookieInput) {
                DfhInput(
                    value = cookieText,
                    onValueChange = onCookieChange,
                    hint = "粘贴 douyin.com 的完整 Cookie…",
                    minLines = 3,
                    maxLines = 3,
                    modifier = Modifier.fillMaxWidth(),
                    id = "cookie_input",
                )
                SecondaryButton(
                    "保存 Cookie",
                    { onSaveCookie(cookieText); onCookieChange("") },
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 10.dp),
                )
            }
        }
    }
}

/** 单列好友行：头像 + 昵称 + 勾选 */
@Composable
private fun FriendRow(name: String, avatar: android.graphics.Bitmap, checked: Boolean, onToggle: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .bounceClick(scaleDown = 0.93f, onClick = onToggle)
            .padding(horizontal = 4.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Image(
            avatar.asImageBitmap(),
            contentDescription = null,
            modifier = Modifier
                .size(38.dp)
                .clip(RoundedCornerShape(999.dp)),
        )
        Text(
            name,
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            modifier = Modifier
                .weight(1f)
                .padding(horizontal = 12.dp),
        )
        Checkbox(
            checked = checked,
            onCheckedChange = { onToggle() },
            colors = CheckboxDefaults.colors(checkedColor = MaterialTheme.colorScheme.primary),
            modifier = Modifier.size(24.dp),
        )
    }
}
