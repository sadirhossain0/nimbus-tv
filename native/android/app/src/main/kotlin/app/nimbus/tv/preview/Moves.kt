package app.nimbus.tv.preview

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.*
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.material3.LocalTextStyle
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

// Small answers to where the remote is, or what's pressed. With animations off in Android's settings they're all there at once.
// What moves is read while drawing: nothing is laid out or composed again for it.

private val Out = CubicBezierEasing(.3f, .7f, .2f, 1f)

/** The line around where the remote is, drawn round; or only its corners, which open. */
@Composable
fun Modifier.ring(on: Boolean, shape: Shape, corners: Boolean): Modifier {
    val far = animateFloatAsState(if (on) 1f else 0f, if (on) tween(if (corners) 180 else 240, easing = Out) else snap(), label = "ring")
    return drawWithCache {
        val wide = 2.5.dp.toPx()
        val stroke = Stroke(wide, cap = StrokeCap.Round)
        val whole = Path().apply { addOutline(shape.createOutline(size, layoutDirection, this@drawWithCache)) }
        val measure = PathMeasure().apply { setPath(whole, false) }
        val part = Path()
        onDrawWithContent {
            drawContent()
            val f = far.value
            if (f > 0f) {
                if (corners) {
                    val l = 18.dp.toPx() * f
                    val r = Rect(Offset(wide / 2, wide / 2), Offset(size.width - wide / 2, size.height - wide / 2))
                    for ((x, h) in arrayOf(r.left to l, r.right to -l)) for ((y, v) in arrayOf(r.top to l, r.bottom to -l)) {
                        drawLine(Color.White, Offset(x, y), Offset(x + h, y), wide, StrokeCap.Round)
                        drawLine(Color.White, Offset(x, y), Offset(x, y + v), wide, StrokeCap.Round)
                    }
                } else if (f >= 1f) drawPath(whole, Color.White, style = stroke)
                else { part.reset(); measure.getSegment(0f, measure.length * f, part, true); drawPath(part, Color.White, style = stroke) }
            }
        }
    }
}
/** What's below the top of a page comes in one after the other, once. */
fun Modifier.arrives() = composed {
    val page = LocalPage.current
    val n = remember { page?.came?.also { page.came = it + 1 } }
    if (n == null || n > 6) return@composed Modifier
    val far = remember { Animatable(0f) }
    LaunchedEffect(Unit) { far.animateTo(1f, tween(340, n * 45, CubicBezierEasing(.2f, .8f, .2f, 1f))) }
    graphicsLayer { alpha = far.value; translationY = (1 - far.value) * 18.dp.toPx() }
}
/** Letters that roll over, one after the other. */
@Composable
fun Roll(words: String, size: TextUnit, ink: Color, on: Boolean) {
    val far = List(words.length) { n -> animateFloatAsState(if (on) 1f else 0f, tween(260, n * 16, Out), label = "roll") }
    val measurer = rememberTextMeasurer()
    val style = LocalTextStyle.current.copy(color = ink, fontSize = size, fontWeight = FontWeight.Bold)
    // One line of text, seen through a gap for each letter: they stay as far apart as in any other words.
    val text = remember(words, style) { measurer.measure(words, style, softWrap = false, maxLines = 1) }
    val density = LocalDensity.current
    Spacer(Modifier.size(with(density) { text.size.width.toDp() }, with(density) { text.size.height.toDp() }).semantics { contentDescription = words }.drawBehind {
        if (far.all { it.value == 0f }) { drawText(text); return@drawBehind }
        val high = this.size.height
        words.indices.forEach { n ->
            val at = text.getBoundingBox(n)
            clipRect(at.left, 0f, at.right, high) {
                translate(top = -high * far[n].value) { drawText(text) }
                translate(top = high * (1 - far[n].value)) { drawText(text) }
            }
        }
    })
}
/** An arrow that leaves while the next one comes. */
@Composable
fun Relay(size: Dp, on: Boolean) {
    val far = animateFloatAsState(if (on) 1f else 0f, tween(260, easing = Out), label = "relay")
    Box(Modifier.size(size).clipToBounds()) {
        Icon(painterResource(R.drawable.ic_go), null, Modifier.size(size).graphicsLayer { translationX = this.size.width * 1.3f * far.value }, Color.White)
        Icon(painterResource(R.drawable.ic_go), null, Modifier.size(size).graphicsLayer { translationX = this.size.width * 1.3f * (far.value - 1) }, Color.White)
    }
}
/** A line drawn under a name, as with a pen. */
@Composable
fun Pen(on: Boolean, modifier: Modifier) {
    val far = animateFloatAsState(if (on) 1f else 0f, tween(260, easing = Out), label = "pen")
    Box(modifier.height(2.dp).graphicsLayer { scaleX = far.value; transformOrigin = TransformOrigin(0f, .5f) }.background(Warm, RoundedCornerShape(1.dp)))
}
/** A button's icon: a plus turns, and is a cross while what it opened is there; an arrow that's done comes back as a tick. */
@Composable
fun Turning(icon: String, size: Dp, ink: Color, on: Boolean = false, open: Boolean = false) {
    val turn = animateFloatAsState(if (icon != "add" && icon != "listadd") 0f else if (open) 135f else if (on) 90f else 0f, spring(.6f, Spring.StiffnessMediumLow), label = "turn")
    AnimatedContent(icon, transitionSpec = {
        (fadeIn(tween(140)) + scaleIn(spring(.55f, Spring.StiffnessMediumLow), .4f) + slideInVertically(tween(260, easing = Out)) { -it / 2 }) togetherWith (fadeOut(tween(100)) + scaleOut(tween(140)))
    }, label = "icon") { Icon(painterResource(icon(it)), null, Modifier.size(size).graphicsLayer { rotationZ = turn.value }, ink) }
}
/** A box that fills from its middle. */
@Composable
fun Filled(on: Boolean) {
    val far = animateFloatAsState(if (on) 1f else 0f, tween(180, easing = Out), label = "box")
    Box(Modifier.padding(4.dp).size(20.dp).border(2.dp, if (on) Purple else Color.White.copy(alpha = .5f), RoundedCornerShape(5.dp)), Alignment.Center) {
        Box(Modifier.fillMaxSize().graphicsLayer { scaleX = far.value; scaleY = far.value }.background(Purple, RoundedCornerShape(5.dp)))
        Icon(painterResource(R.drawable.ic_done), null, Modifier.size(15.dp).graphicsLayer { alpha = far.value }, Color.White)
    }
}
/** The line under the place that's open, which comes over from the last one. [spots]: where each is, and how wide. */
@Composable
fun Modifier.hops(spots: Map<Int, Pair<Float, Float>>, at: Int): Modifier {
    val x = remember { Animatable(0f) }
    val wide = remember { Animatable(0f) }
    val spot = spots[at]
    LaunchedEffect(spot) {
        if (spot == null) { wide.snapTo(0f); return@LaunchedEffect }
        // The first time it's only there.
        if (wide.value == 0f) { x.snapTo(spot.first); wide.snapTo(spot.second); return@LaunchedEffect }
        launch { x.animateTo(spot.first, spring(.72f, Spring.StiffnessMediumLow)) }
        launch { wide.animateTo(spot.second, spring(.9f, Spring.StiffnessMediumLow)) }
    }
    return drawWithContent {
        drawContent()
        val (room, high) = 12.dp.toPx() to 3.dp.toPx()
        if (wide.value > room * 2) translate(x.value + room, size.height - 9.dp.toPx()) { drawRoundRect(Warm, size = Size(wide.value - room * 2, high), cornerRadius = CornerRadius(high / 2)) }
    }
}
