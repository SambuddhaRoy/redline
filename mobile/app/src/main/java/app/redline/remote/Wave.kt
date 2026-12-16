package app.redline.remote

import android.animation.ValueAnimator
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Shader
import android.graphics.Typeface
import androidx.activity.ComponentActivity
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.pow
import kotlin.math.sin
import kotlin.random.Random

private const val RAMP = " .:/+%$#@"
private const val FRAME_MS = 110L
private const val INK = 0.2f // how strong the characters are: a background, not a picture

/**
 * The website's wave (site/wave.js) behind a screen: a mass of light in monospace characters, green at its crest and
 * red underneath. One brightness and one heat per character cell, worked out on a background thread nine times a second
 * and drawn in one call from a strip of glyphs. It stops while the app isn't in front or [on] is false, and holds still
 * when the phone has animations turned off.
 */
@Composable
fun Wave(on: Boolean) {
    val shown by animateFloatAsState(if (on) 1f else 0f, tween(400), label = "wave")
    val visible by remember { derivedStateOf { shown > 0f } }
    if (!on && !visible) return
    val activity = LocalContext.current as ComponentActivity
    val density = LocalDensity.current
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val field = remember(constraints.maxWidth, constraints.maxHeight, density.density) {
            with(density) { Field(constraints.maxWidth, constraints.maxHeight, 8.dp.roundToPx(), 12.dp.roundToPx()) }
        }
        var frame by remember { mutableIntStateOf(0) }
        val light = !Theme.dark
        LaunchedEffect(field, light) {
            activity.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                var dt = 1f // the first frame has nothing to ease from
                do {
                    withContext(Dispatchers.Default) { field.step(dt, light) }
                    frame++
                    dt = FRAME_MS / 1000f
                    delay(FRAME_MS)
                } while (ValueAnimator.areAnimatorsEnabled())
            }
        }
        androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) {
            if (frame > 0) drawIntoCanvas { field.draw(it.nativeCanvas, shown) }
        }
    }
}

private class Field(width: Int, height: Int, cellWidth: Int, cellHeight: Int) {
    // indices are 16 bit, four corners to a cell: huge screens get bigger cells
    private val k = generateSequence(1) { it + 1 }.first { (width / (cellWidth * it) + 1) * (height / (cellHeight * it) + 1) <= 16_000 }
    private val cw = cellWidth * k
    private val ch = cellHeight * k
    private val cols = width / cw + 1
    private val rows = height / ch + 1
    private val aspect = width.toFloat() / height
    private val bright = FloatArray(cols * rows)
    private val heat = FloatArray(cols * rows)
    private val at = FloatArray(cols * rows * 8)
    private val tex = FloatArray(cols * rows * 8)
    private val tint = IntArray(cols * rows * 4)
    private val index = ShortArray(cols * rows * 6)
    private var cells = 0
    private var t = 20f
    private var flow = 0f
    private val paint = Paint().apply { shader = glyphs() }

    init {
        for (c in 0 until cols * rows) intArrayOf(0, 1, 2, 2, 1, 3).forEachIndexed { i, v -> index[c * 6 + i] = (c * 4 + v).toShort() }
    }

    private fun glyphs(): BitmapShader {
        val strip = Bitmap.createBitmap(cw * RAMP.length, ch, Bitmap.Config.ARGB_8888)
        val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = -1; textSize = ch * 0.86f; typeface = Typeface.MONOSPACE; textAlign = Paint.Align.CENTER }
        val c = Canvas(strip)
        RAMP.forEachIndexed { i, g -> c.drawText(g.toString(), (i + 0.5f) * cw, ch * 0.54f - (p.ascent() + p.descent()) / 2, p) }
        return BitmapShader(strip, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
    }

    /** The shader's field pass, cell by cell, then the quads for the cells that show something. */
    fun step(dt: Float, light: Boolean) {
        t += dt * 0.75f
        flow += dt * 0.12f
        val ease = 1 - exp(-dt * 9)
        var n = 0
        for (row in 0 until rows) {
            val y = 1 - (row + 0.5f) / rows // up, as in the shader
            for (col in 0 until cols) {
                val x = (col + 0.5f) / cols
                val px = x * aspect
                val wx = fbm(px * 1.6f + t * 0.09f, y * 1.6f - t * 0.05f) - 0.5f
                val wy = fbm(px * 1.6f + 5.2f - t * 0.07f, y * 1.6f + t * 0.06f) - 0.5f
                // the crest rolls: two long sines and some noise
                val crest = CREST + 0.05f * sin(x * 5.6f - t * 0.42f + 0.6f) + 0.03f * sin(x * 3.1f + t * 0.27f) + 0.16f * (fbm(px * 1.3f - t * 0.11f, t * 0.08f) - 0.5f)
                val d = (crest - y + wy * 0.16f) / DEPTH // 0 at the crest, 1 at the bottom of the mass
                var b = 0f
                var h = 0f
                if (d > -0.015f) {
                    val off = (x - 0.62f + wx * 0.5f) / 0.7f
                    val grain = fbm(px * 6f + y * 3f + wx * 1.6f, y * 6f - px * 3f + flow + wy * 1.6f)
                    b = (exp(-off * off * 1.5f) * (1 - smooth(0.55f, 1.3f, d + wx * 0.5f)) * smooth(-0.015f, 0.16f, d) * (0.1f + 1.15f * grain)).coerceIn(0f, 1f)
                    h = (d * 0.98f + (grain - 0.5f) * 0.22f).coerceIn(0f, 1f)
                }
                val c = row * cols + col
                bright[c] += (b - bright[c]) * ease
                heat[c] += (h - heat[c]) * ease
                val g = floor(bright[c].pow(0.62f) * (RAMP.length - 0.01f)).toInt()
                if (g > 0) quad(n++, col, row, g, color(heat[c], bright[c], light))
            }
        }
        cells = n
    }

    private fun quad(n: Int, col: Int, row: Int, glyph: Int, color: Int) {
        for (i in 0..3) {
            val right = i and 1
            val low = i shr 1
            at[n * 8 + i * 2] = ((col + right) * cw).toFloat()
            at[n * 8 + i * 2 + 1] = ((row + low) * ch).toFloat()
            tex[n * 8 + i * 2] = ((glyph + right) * cw).toFloat()
            tex[n * 8 + i * 2 + 1] = (low * ch).toFloat()
            tint[n * 4 + i] = color
        }
    }

    // ponytail: a frame drawn late can mix two steps' cells; they're 110 ms apart, so nobody sees it
    fun draw(c: Canvas, alpha: Float) {
        paint.alpha = (alpha * 255).toInt()
        c.drawVertices(Canvas.VertexMode.TRIANGLES, cells * 8, at, 0, tex, 0, tint, 0, index, 0, cells * 6, paint)
    }

    private companion object {
        const val CREST = 0.46f
        const val DEPTH = 0.52f
        val LATTICE = Random(7).let { r -> FloatArray(4096) { r.nextFloat() } }

        fun smooth(a: Float, b: Float, x: Float): Float { val s = ((x - a) / (b - a)).coerceIn(0f, 1f); return s * s * (3 - 2 * s) }
        fun node(i: Int, j: Int) = LATTICE[(i and 63) or ((j and 63) shl 6)]
        fun noise(x: Float, y: Float): Float {
            val ix = floor(x).toInt()
            val iy = floor(y).toInt()
            val u = smooth(0f, 1f, x - ix)
            val v = smooth(0f, 1f, y - iy)
            val a = node(ix, iy) + (node(ix + 1, iy) - node(ix, iy)) * u
            val b = node(ix, iy + 1) + (node(ix + 1, iy + 1) - node(ix, iy + 1)) * u
            return a + (b - a) * v
        }
        fun fbm(x: Float, y: Float) = 0.55f * noise(x, y) + 0.3f * noise(x * 2.03f + 7.1f, y * 2.03f + 7.1f) + 0.15f * noise(x * 4.1f + 3.7f, y * 4.1f + 3.7f)

        // the shader's ramp(): green, yellow, orange, red, dark red
        val STOPS = floatArrayOf(0f, 0.28f, 0.5f, 0.68f, 1f)
        val COLORS = arrayOf(floatArrayOf(.46f, .86f, .25f), floatArrayOf(.80f, .88f, .24f), floatArrayOf(.98f, .64f, .18f), floatArrayOf(1f, .23f, .12f), floatArrayOf(.62f, .07f, .06f))
        fun color(heat: Float, bright: Float, light: Boolean): Int {
            var i = 0
            while (i < 3 && heat > STOPS[i + 1]) i++
            val m = (heat - STOPS[i]) / (STOPS[i + 1] - STOPS[i])
            fun part(c: Int) = ((COLORS[i][c] + (COLORS[i + 1][c] - COLORS[i][c]) * m) * (if (light) 204 else 255)).toInt()
            return ((minOf(1f, bright * 1.05f + 0.05f) * INK * 255).toInt() shl 24) or (part(0) shl 16) or (part(1) shl 8) or part(2)
        }
    }
}
