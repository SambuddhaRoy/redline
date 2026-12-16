package app.redline.remote

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.lerp
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlin.math.cos
import kotlin.math.sin

/** Light or dark. Every color below reads [t], so flipping the mode cross-fades the whole app. */
object Theme {
    var mode by mutableStateOf("auto") // auto | light | dark
    var systemDark by mutableStateOf(true)
    val dark get() = if (mode == "auto") systemDark else mode == "dark"
    var t by mutableFloatStateOf(1f) // 1 = dark, 0 = light, animated between
}
private fun pick(dark: Long, light: Long) = lerp(Color(light), Color(dark), Theme.t)

// Redline's palette: one canvas, one ink in three strengths, one lime accent.
val Paper get() = pick(0xFF000000, 0xFFFFFFFF)
val Ink get() = pick(0xFFFFFFFF, 0xFF0A0A0A)
val Ink2 get() = pick(0xFF8C8C8C, 0xFF6B6B6B)
val Ink3 get() = pick(0xFF5C5C5C, 0xFF9A9A9A)
val Line get() = pick(0xFF1C1C1C, 0xFFE6E6E6)
val Well get() = pick(0xFF0E0E0E, 0xFFF3F3F3) // code, diffs, cards
val Lime get() = pick(0xFFC6FF3D, 0xFF4A7A00) // accent as ink: darkened on white so it stays readable
val Volt = Color(0xFFC6FF3D) // accent as fill, both modes: black sits on it
val Hot get() = pick(0xFFFF5A4E, 0xFFD5372C)

@OptIn(ExperimentalTextApi::class) // FontVariation is still marked experimental
// One variable file; each entry pins the weight axis (the weight alone only picks the entry, it doesn't set the axis)
val Inter = FontFamily(listOf(200, 300, 400, 500, 600).map {
    Font(R.font.inter, FontWeight(it), variationSettings = FontVariation.Settings(FontVariation.weight(it)))
})
val Mono = FontFamily.Monospace // code and diffs only

@Composable
fun T(
    text: String, size: TextUnit = 16.sp, weight: Int = 400, color: Color = Ink, modifier: Modifier = Modifier,
    lines: Int = Int.MAX_VALUE, spacing: TextUnit = TextUnit.Unspecified, family: FontFamily = Inter, lineHeight: TextUnit = TextUnit.Unspecified,
) = BasicText(
    text, modifier, TextStyle(color = color, fontSize = size, fontWeight = FontWeight(weight), fontFamily = family, letterSpacing = spacing, lineHeight = lineHeight),
    maxLines = lines, overflow = TextOverflow.Ellipsis,
)

/** Display type, as in the Redline app: Inter 200, lowercase, tight. */
@Composable
fun Display(text: String, size: TextUnit, color: Color = Ink, modifier: Modifier = Modifier) =
    T(text.lowercase(), size, 200, color, modifier, spacing = (-0.04).em, lineHeight = size * 0.95f)

/** Press feedback without the platform ripple: a quick spring squash, and an outline under keyboard focus. [label]: what a symbol says aloud. */
fun Modifier.tap(enabled: Boolean = true, label: String? = null, onClick: () -> Unit): Modifier = composed {
    val src = remember { MutableInteractionSource() }
    val pressed by src.collectIsPressedAsState()
    val focused by src.collectIsFocusedAsState()
    val s by animateFloatAsState(if (pressed) 0.93f else 1f, spring(0.45f, 900f), label = "tap")
    graphicsLayer { scaleX = s; scaleY = s; alpha = if (enabled) 1f else 0.35f }
        .then(if (focused) Modifier.drawBehind {
            val m = 5.dp.toPx() // outside the word, not through it
            drawRoundRect(Lime, Offset(-m, -m), Size(size.width + 2 * m, size.height + 2 * m), CornerRadius(m * 2), Stroke(1.5.dp.toPx()))
        } else Modifier)
        .then(if (label != null) Modifier.semantics { contentDescription = label } else Modifier)
        .clickable(src, indication = null, enabled = enabled, role = Role.Button, onClick = onClick)
}

/** An action: a word, with room around it for a thumb. */
@Composable
fun Word(text: String, size: TextUnit = 16.sp, color: Color = Ink2, modifier: Modifier = Modifier, weight: Int = 400, enabled: Boolean = true, onClick: () -> Unit) =
    Box(modifier.tap(enabled, onClick = onClick).heightIn(min = 48.dp), contentAlignment = Alignment.CenterStart) { T(text, size, weight, color) }

/** The top of every screen under home: back, a title, a line about it, and at most one action. */
@Composable
fun Bar(title: String, sub: AnnotatedString? = null, onBack: () -> Unit, action: @Composable () -> Unit = {}) =
    Row(Modifier.padding(start = 10.dp, end = 24.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(48.dp).tap(label = "back", onClick = onBack), contentAlignment = Alignment.Center) { T("‹", 34.sp, 200, Ink) }
        Column(Modifier.weight(1f).padding(end = 14.dp)) {
            T(title, 22.sp, 300, lines = 1)
            if (sub != null) BasicText(sub, style = TextStyle(Ink2, 13.sp, fontFamily = Inter), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        action()
    }

/**
 * The mark: a tach whose needle lives past the redline. On first draw it swings up from rest and overshoots
 * into the lime zone; while [revving] (connecting, an agent working) it shivers at the limit.
 */
@Composable
fun Logo(size: Dp, revving: Boolean = false, modifier: Modifier = Modifier) {
    val needle = remember { Animatable(150f) }
    LaunchedEffect(Unit) { needle.animateTo(374f, spring(dampingRatio = 0.32f, stiffness = 55f)) }
    // an endless animation asks for every frame even when nothing reads it, so it only exists while revving
    val t = if (revving) rememberInfiniteTransition(label = "rev") else null
    val shiver = t?.animateFloat(-1f, 1f, infiniteRepeatable(tween(55, easing = LinearEasing), RepeatMode.Reverse), label = "shiver")
    val glow = t?.animateFloat(0.55f, 1f, infiniteRepeatable(tween(420), RepeatMode.Reverse), label = "glow")
    Canvas(modifier.size(size)) {
        val w = this.size.width
        val c = Offset(w * 0.5f, w * 0.56f)
        val r = w * 0.4f
        val tl = Offset(c.x - r, c.y - r)
        val box = Size(r * 2, r * 2)
        drawArc(Ink.copy(alpha = 0.35f), 150f, 195f, false, tl, box, style = Stroke(w * 0.045f, cap = StrokeCap.Round))
        // the zone lights up as the needle reaches it
        val heat = ((needle.value - 330f) / 30f).coerceIn(0f, 1f) * (glow?.value ?: 1f)
        drawArc(Lime.copy(alpha = 0.25f + 0.75f * heat), 350f, 40f, false, tl, box, style = Stroke(w * 0.1f, cap = StrokeCap.Round))
        val a = Math.toRadians((needle.value + (shiver?.value ?: 0f) * 2.5f).toDouble())
        val tip = Offset(c.x + (r * 0.92f * cos(a)).toFloat(), c.y + (r * 0.92f * sin(a)).toFloat())
        drawLine(Ink, c, tip, w * 0.07f, StrokeCap.Round)
        drawCircle(Ink, w * 0.065f, c)
    }
}

/** A lime streak racing across a hairline: the "working" signal. */
@Composable
fun Streak(active: Boolean, modifier: Modifier = Modifier) {
    val on by animateFloatAsState(if (active) 1f else 0f, tween(300), label = "on")
    val moving by remember { derivedStateOf { on > 0f } }
    val x = if (moving) rememberInfiniteTransition(label = "streak").animateFloat(-0.4f, 1.4f, infiniteRepeatable(tween(850, easing = LinearEasing)), label = "x") else null
    Canvas(modifier.fillMaxWidth().height(2.dp)) {
        drawRect(Line)
        if (x != null) {
            val w = size.width
            val start = w * x.value
            drawRect(
                Brush.horizontalGradient(listOf(Color.Transparent, Lime.copy(alpha = on), Color.Transparent), start, start + w * 0.35f),
                Offset(start, 0f), Size(w * 0.35f, size.height),
            )
        }
    }
}

/** A small spinner arc for tools in flight. */
@Composable
fun Spin(size: Dp, color: Color = Lime) {
    val t = rememberInfiniteTransition(label = "spin")
    val a by t.animateFloat(0f, 360f, infiniteRepeatable(tween(700, easing = LinearEasing)), label = "a")
    Canvas(Modifier.size(size)) {
        drawArc(color, a, 100f, false, style = Stroke(this.size.width * 0.16f, cap = StrokeCap.Round))
    }
}
