package app.nimbus.tv.preview

import android.graphics.Bitmap
import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.geometry.*
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.layout.*
import androidx.compose.ui.unit.*
import kotlin.math.max

/** Where the pictures are on screen: a title's goes on from its card to its page, and back. */
object Spots {
    private val all = HashMap<String, LayoutCoordinates>()
    /** The ones that are in the air: they aren't in their places meanwhile. */
    var away by mutableStateOf(emptySet<String>())
    /** Null: not there, or mostly scrolled away. */
    fun of(key: String): Rect? = all[key]?.takeIf { it.isAttached }?.let { c -> c.boundsInWindow().takeIf { it.width > c.size.width * .6f && it.height > c.size.height * .6f && it.width > 1 } }
    fun place(key: String, at: LayoutCoordinates) { all[key] = at }
    fun gone(key: String, at: LayoutCoordinates?) { if (all[key] === at) all.remove(key) }
}
/** This is where that picture is. */
fun Modifier.spot(key: String) = composed {
    val at = remember(key) { arrayOfNulls<LayoutCoordinates>(1) }
    DisposableEffect(key) { onDispose { Spots.gone(key, at[0]) } }
    onPlaced { at[0] = it; Spots.place(key, it) }.graphicsLayer { alpha = if (key in Spots.away) 0f else 1f }
}

/** A card that was chosen. A poster goes to its place on the page; a wide picture turns into the large one there. */
class Lifted(val card: String, val picture: Bitmap, val poster: Boolean) { fun goal(p: Page) = "${p.id} ${if (poster) "poster" else "back"}" }
/** On its way: `back` is to the card. */
class Flight(val what: Lifted, val from: Rect, val to: String, val back: Boolean)

/** Over the pages: the picture on its way between them. What doesn't fit its shape is cut off, less and less. */
@Composable
fun Air(m: Model) {
    val f = m.flight ?: return
    val part = remember(f) { Animatable(0f) }
    val image = remember(f) { f.what.picture.asImageBitmap() }
    var here by remember { mutableStateOf(Offset.Zero) }
    val last = remember(f) { arrayOf(f.from) }
    LaunchedEffect(f) {
        try {
            if (f.what.poster) Spots.away = setOf(f.to) else if (f.back) Spots.away = setOf(f.what.card)
            // Until the page is there it stays where it was. One that takes long comes without it.
            var since = -1L
            while (Spots.of(f.to) == null) withFrameMillis { if (since < 0) since = it; if (it - since > 400) throw TooLate() }
            part.animateTo(1f, tween(340, easing = CubicBezierEasing(.2f, .8f, .2f, 1f)))
        } catch (_: TooLate) {} finally { Spots.away = emptySet(); if (m.flight === f) m.flight = null }
    }
    Canvas(Modifier.fillMaxSize().onPlaced { here = it.positionInWindow() }) {
        val p = part.value
        Spots.of(f.to)?.let { last[0] = it }
        val r = lerp(f.from, last[0], p).translate(-here)
        val (a, b) = if (f.what.poster) 14f to 14f else if (f.back) 0f to 18f else 18f to 0f
        val k = max(r.width / image.width, r.height / image.height)
        val (w, h) = image.width * k to image.height * k
        val seen = when { f.what.poster -> 1f; f.back -> p / .6f; else -> (1 - p) / .45f }.coerceIn(0f, 1f)
        clipPath(Path().apply { addRoundRect(RoundRect(r, CornerRadius((a + (b - a) * p).dp.toPx()))) }) {
            drawImage(image, dstOffset = IntOffset((r.center.x - w / 2).toInt(), (r.center.y - h / 2).toInt()), dstSize = IntSize(w.toInt() + 1, h.toInt() + 1), alpha = seen, filterQuality = FilterQuality.Medium)
        }
    }
}
private class TooLate : Exception()
