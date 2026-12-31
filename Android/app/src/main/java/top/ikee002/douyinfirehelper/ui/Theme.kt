package top.ikee002.douyinfirehelper.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/**
 * 炉火主题 v3（全新设计语言，替换旧极光紫玻璃风）：
 * - 焰橙主色系（深焰 #F0502A / 焰橙 #FF7A3D / 琥珀 #FFB020）
 * - 亮色 = 暖纸底，暗色 = 暖炭底；面板靠底色对比分层，扁平无描边阴影
 * - 半径体系：面板 24 / 数据格 18 / 按钮 20 / 胶囊 999
 */

// ---------- 品牌色（与 logo 同源：紫罗兰 → 玫粉） ----------
val Flame = Color(0xFFEC4899)
val Ember = Color(0xFF8B5CF6)
val Amber = Color(0xFFC4B5FD)
val Ok = Color(0xFF22C55E)
val Warn = Color(0xFFF59E0B)
val Danger = Color(0xFFEF4444)
val Neutral = Color(0xFF8F8AA3)

// ---------- 描边（LoginActivity / DebugActivity 等独立页面使用） ----------
val CardStroke = Color(0x14000000)
val CardStrokeDark = Color(0x24FFFFFF)

// ---------- 亮色（淡紫纸） ----------
private val LightScheme = lightColorScheme(
    primary = Ember,
    onPrimary = Color.White,
    secondary = Flame,
    onSecondary = Color.White,
    background = Color(0xFFFAF8FF),
    onBackground = Color(0xFF211B33),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF211B33),
    surfaceVariant = Color(0xFFF1EDF8),
    onSurfaceVariant = Color(0xFF6E6A85),
    outline = Color(0xFFE9E3F3),
    error = Danger,
)

// ---------- 暗色（紫夜） ----------
private val DarkScheme = darkColorScheme(
    primary = Color(0xFFB49CFF),
    onPrimary = Color(0xFF170E38),
    secondary = Color(0xFFF97FB8),
    onSecondary = Color(0xFF0B0B18),
    background = Color(0xFF0F0C1C),
    onBackground = Color(0xFFF0EFFB),
    surface = Color(0xFF191532),
    onSurface = Color(0xFFF0EFFB),
    surfaceVariant = Color(0xFF241F3D),
    onSurfaceVariant = Color(0xFFA5A1BE),
    outline = Color(0xFF322B50),
    error = Color(0xFFFF5B55),
)

val DfhTypography = Typography(
    titleLarge = TextStyle(fontSize = 21.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.2.sp),
    titleMedium = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold),
    bodyMedium = TextStyle(fontSize = 13.sp, lineHeight = 19.sp),
    bodySmall = TextStyle(fontSize = 12.sp),
    labelMedium = TextStyle(fontSize = 11.sp),
    labelSmall = TextStyle(fontSize = 10.sp),
)

/** 当前是否暗色（DfhTheme 注入，非 scheme 色读取） */
val LocalDarkTheme = staticCompositionLocalOf { false }

/** themeMode: auto / light / dark */
@Composable
fun DfhTheme(themeMode: String, content: @Composable () -> Unit) {
    val dark = when (themeMode) {
        "light" -> false
        "dark" -> true
        else -> isSystemInDarkTheme()
    }
    CompositionLocalProvider(LocalDarkTheme provides dark) {
        MaterialTheme(
            colorScheme = if (dark) DarkScheme else LightScheme,
            typography = DfhTypography,
            content = content,
        )
    }
}
