package top.ikee002.douyinfirehelper.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * 好友头像：网络头像带内存缓存（群聊拼贴 2x2），无网/未加载时用
 * 名字首字 + 稳定哈希色的徽章头像。下载完成后 bump 版本号触发 Compose 重绘。
 */
object Avatars {

    private val pool = Executors.newFixedThreadPool(4)
    private val cache = HashMap<String, Bitmap>()
    private val badgeCache = HashMap<String, Bitmap>()

    /** 版本号：任一头像下载完成即 +1，读方 collect 它触发重组 */
    var revision by mutableIntStateOf(0)
        private set

    /** 组合期调用：命中缓存返回真头像，否则返回徽章并异步拉取 */
    fun bitmap(url: String, name: String): Bitmap {
        synchronized(cache) { cache[url]?.let { return it } }
        if (url.isNotBlank()) fetch(url)
        return badge(name)
    }

    fun badge(name: String): Bitmap {
        synchronized(badgeCache) { badgeCache[name]?.let { return it } }
        val size = 96
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        val palette = listOf(
            0xFFA78BFA.toInt(), 0xFFF472B6.toInt(), 0xFF60A5FA.toInt(),
            0xFF34D399.toInt(), 0xFFFBBF24.toInt(),
        )
        val hash = name.sumOf { it.code }
        canvas.drawCircle(
            size / 2f, size / 2f, size / 2f,
            Paint().apply { color = palette[hash % palette.size]; isAntiAlias = true },
        )
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFFFFFFFF.toInt()
            textSize = size * 0.45f
            textAlign = Paint.Align.CENTER
            isFakeBoldText = true
        }
        val first = String(charArrayOf(name.firstOrNull() ?: '?'))
        canvas.drawText(first, size / 2f, size / 2f - (paint.descent() + paint.ascent()) / 2f, paint)
        synchronized(badgeCache) { badgeCache[name] = bmp }
        return bmp
    }

    private fun fetch(url: String) {
        pool.execute {
            val bmp = load(url)
            if (bmp != null) {
                synchronized(cache) { if (cache.size < 300) cache[url] = bmp }
                revision++
            }
        }
    }

    /** 群聊拼贴："url1|url2|..." → 2 张左右对半，3~4 张 2x2；缺图灰底补齐 */
    private fun load(url: String): Bitmap? {
        val urls = url.split('|').filter { it.startsWith("http") }
        val parts = urls.take(4).map { fetchBitmap(it) }.filterNotNull()
        if (parts.isEmpty()) return null
        if (urls.size <= 1) return parts.firstOrNull()
        val size = 96
        val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        canvas.drawColor(android.graphics.Color.rgb(224, 224, 224))
        val cells = if (parts.size == 2) listOf(0 to 0, size / 2 to 0)
        else listOf(0 to 0, size / 2 to 0, 0 to size / 2, size / 2 to size / 2)
        parts.take(4).forEachIndexed { i, b ->
            val (x, y) = cells[i]
            val half = size / 2
            canvas.drawBitmap(b, null, android.graphics.Rect(x, y, x + half, y + half), Paint(Paint.FILTER_BITMAP_FLAG))
        }
        return out
    }

    private fun fetchBitmap(url: String): Bitmap? = try {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 8000
        conn.readTimeout = 8000
        conn.setRequestProperty("Cache-Control", "no-cache")
        if (conn.responseCode != 200) null else BitmapFactory.decodeStream(conn.inputStream)
    } catch (_: Throwable) {
        null
    }
}
