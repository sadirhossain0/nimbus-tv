package app.nimbus.tv.preview

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import android.view.KeyEvent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.*
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.nimbus.tv.core.Engine
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

val Night = Color(0xFF0B0A10)
val Paper = Color(0xFF17151F)
val Dim = Color.White.copy(alpha = .74f)
val Purple = Color(0xFF6F4EE0)
val Gold = Color(0xFFFFB020)
val Warm = Brush.horizontalGradient(listOf(Color(0xFF8B5CFF), Color(0xFFFF4D7D)))
private val colours = darkColorScheme(
    primary = Color(0xFFBBA4FF), onPrimary = Color(0xFF20104F), secondaryContainer = Purple, onSecondaryContainer = Color.White, background = Night, onBackground = Color(0xFFF4F2FB), surface = Night, onSurface = Color(0xFFF4F2FB),
    surfaceContainer = Paper, surfaceContainerHigh = Color(0xFF211E2C), surfaceContainerHighest = Color(0xFF2A2636),
)

/** Sizes: a TV is far away and has few dots to give, a phone is small. */
class Sizes(val narrow: Boolean, val card: Dp, val poster: Dp, val side: Dp)
val LocalSizes = staticCompositionLocalOf { Sizes(true, 200.dp, 116.dp, 16.dp) }
/** With a remote: where there's nothing further that way, it stays where it is. Android itself would start again at some other end of the screen. */
@Composable
private fun Modifier.stays(): Modifier {
    val focus = LocalFocusManager.current
    val inside = remember { booleanArrayOf(false) }
    return onFocusChanged { inside[0] = it.hasFocus }.onKeyEvent { e ->
        val to = when (e.nativeKeyEvent.keyCode) {
            KeyEvent.KEYCODE_DPAD_UP -> FocusDirection.Up; KeyEvent.KEYCODE_DPAD_DOWN -> FocusDirection.Down
            KeyEvent.KEYCODE_DPAD_LEFT -> FocusDirection.Left; KeyEvent.KEYCODE_DPAD_RIGHT -> FocusDirection.Right
            else -> return@onKeyEvent false
        }
        if (!inside[0]) return@onKeyEvent false
        if (e.nativeKeyEvent.action == KeyEvent.ACTION_DOWN) focus.moveFocus(to)
        true
    }
}
/** The page these things are on, which remembers where the remote was. */
val LocalPage = compositionLocalOf<Page?> { null }
/** Something is asked over the page. */
val LocalOpened = compositionLocalOf { false }

@Composable
fun Look(content: @Composable () -> Unit) = MaterialTheme(colours) { CompositionLocalProvider(LocalContentColor provides Color(0xFFF4F2FB)) { BoxWithConstraints(Modifier.stays().fillMaxSize().background(Night)) {
    // Kept while it's as wide as it was: everything would be drawn again.
    val wide = maxWidth
    val s = remember(wide) { when { wide < 700.dp -> Sizes(true, 210.dp, 120.dp, 16.dp); wide < 1100.dp -> Sizes(false, 200.dp, 128.dp, 40.dp); else -> Sizes(false, 256.dp, 168.dp, 48.dp) } }
    CompositionLocalProvider(LocalSizes provides s, content = content)
} } }

fun icon(name: String): Int = when (name) {
    "go" -> R.drawable.ic_go
    "add" -> R.drawable.ic_add; "again" -> R.drawable.ic_again; "anime" -> R.drawable.ic_anime; "back" -> R.drawable.ic_back; "done" -> R.drawable.ic_done; "filter" -> R.drawable.ic_filter; "home" -> R.drawable.ic_home
    "less" -> R.drawable.ic_less; "list" -> R.drawable.ic_list; "listadd" -> R.drawable.ic_listadd; "lock" -> R.drawable.ic_lock; "menu" -> R.drawable.ic_menu; "more" -> R.drawable.ic_more; "movies" -> R.drawable.ic_movies; "next" -> R.drawable.ic_next
    "pause" -> R.drawable.ic_pause; "play" -> R.drawable.ic_play; "search" -> R.drawable.ic_search; "settings" -> R.drawable.ic_settings; "shows" -> R.drawable.ic_shows; "shuffle" -> R.drawable.ic_shuffle; "sort" -> R.drawable.ic_sort
    "small" -> R.drawable.ic_small; "sound" -> R.drawable.ic_sound; "star" -> R.drawable.ic_star; "subs" -> R.drawable.ic_subs; "trailer" -> R.drawable.ic_trailer
    "share" -> R.drawable.ic_share; "chat" -> R.drawable.ic_chat; "close" -> R.drawable.ic_close; "cloud" -> R.drawable.ic_cloud; "download" -> R.drawable.ic_download; "downloaded" -> R.drawable.ic_downloaded; "downloading" -> R.drawable.ic_downloading; "full" -> R.drawable.ic_full; "into" -> R.drawable.ic_into; "moon" -> R.drawable.ic_moon; "muted" -> R.drawable.ic_muted; "notdone" -> R.drawable.ic_notdone; "people" -> R.drawable.ic_people; "skip" -> R.drawable.ic_skip; "small" -> R.drawable.ic_small; "together" -> R.drawable.ic_together; "unfull" -> R.drawable.ic_unfull
    else -> R.drawable.ic_info
}

@Composable
fun Words(text: String, size: TextUnit = 14.sp, weight: FontWeight? = null, colour: Color = Color.Unspecified, lines: Int = 1, modifier: Modifier = Modifier) =
    Text(text, modifier, colour, size, fontWeight = weight, maxLines = lines, overflow = TextOverflow.Ellipsis, lineHeight = size * 1.35)

/** Where the remote is: a white line around it, a little larger. A long press, or the remote's menu key, does [more]. */
@OptIn(ExperimentalFoundationApi::class)
fun Modifier.press(name: String, shape: Shape, grow: Float = 1.05f, more: (() -> Unit)? = null, tilt: Boolean = false, corners: Boolean = false, seen: ((Boolean) -> Unit)? = null, act: () -> Unit): Modifier = composed {
    val page = LocalPage.current
    var on by remember { mutableStateOf(false) }
    val to = remember { FocusRequester() }
    val size by animateFloatAsState(if (on) grow else 1f, label = "size")
    var held by remember { mutableStateOf(false) }
    if (page != null && page.wants && page.at == name) LaunchedEffect(Unit) { runCatching { to.requestFocus() }; page.wants = false }
    focusRequester(to)
        .onFocusChanged { on = it.isFocused; seen?.invoke(on); if (it.isFocused) page?.at = name }
        // A card comes up a little aslant.
        .graphicsLayer { scaleX = size; scaleY = size; if (tilt) { val up = (size - 1f) / .05f; rotationX = -5f * up; translationY = -4.dp.toPx() * up; cameraDistance = 12f * density } }
        .ring(on, shape, corners)
        .clip(shape)
        .onPreviewKeyEvent { e ->
            val k = e.nativeKeyEvent
            val middle = k.keyCode == KeyEvent.KEYCODE_DPAD_CENTER || k.keyCode == KeyEvent.KEYCODE_ENTER
            when {
                more == null -> false
                k.keyCode == KeyEvent.KEYCODE_MENU -> { if (k.action == KeyEvent.ACTION_UP) more(); true }
                middle && k.action == KeyEvent.ACTION_DOWN && k.isLongPress -> { held = true; more(); true }
                // Let go after a long press: that wasn't a press too.
                middle && held -> { if (k.action == KeyEvent.ACTION_UP) held = false; true }
                else -> false
            }
        }
        .combinedClickable(onLongClick = more, onClick = act)
}

@Composable
fun Worded(name: String, icon: String?, words: String, main: Boolean = false, arrow: Boolean = false, act: () -> Unit) {
    val ink = if (main) Night else Color.White
    var on by remember { mutableStateOf(false) }
    var pressed by remember { mutableStateOf(false) }
    val open = pressed && LocalOpened.current
    LaunchedEffect(LocalOpened.current) { if (!open) pressed = false }
    Row(Modifier.press(name, RoundedCornerShape(10.dp), seen = { on = it }) { pressed = true; act() }.background(if (main) Color.White else Color.White.copy(alpha = .16f)).padding(18.dp, 10.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        icon?.let { Turning(it, 20.dp, ink, on, open) }
        if (main) Roll(words, 15.sp, ink, on) else Words(words, 15.sp, FontWeight.Bold, ink)
        if (arrow) Relay(18.dp, on)
    }
}
@Composable
fun Round(name: String, icon: String, words: String, on: Boolean = false, bare: Boolean = false, size: Dp = 42.dp, act: () -> Unit) =
    Box(Modifier.press(name, CircleShape, act = act).size(size).background(if (on) Purple else if (bare) Color.Transparent else Color.White.copy(alpha = .16f)).semantics { contentDescription = words; role = Role.Button }, Alignment.Center) {
        Turning(icon, size * .52f, Color.White)
    }
@Composable
fun Chip(name: String, words: String, on: Boolean = false, act: () -> Unit) =
    Box(Modifier.press(name, CircleShape, act = act).background(if (on) Purple else Color.White.copy(alpha = .1f)).semantics { selected = on; role = Role.Button }.padding(15.dp, 8.dp)) { Words(words, 14.sp, FontWeight.SemiBold, Color.White) }

// ---- pictures ------------------------------------------------------------------------------------

/** Read as large as they're shown, away from the screen's thread, and the last ones kept. */
object Pictures {
    private val seen = object : LruCache<String, Bitmap>((Runtime.getRuntime().maxMemory() / 4).toInt()) { override fun sizeOf(key: String, value: Bitmap) = value.byteCount }
    fun forget() = seen.evictAll()
    fun known(from: String, wide: Int): Bitmap? = seen.get("$wide $from")
    suspend fun get(from: String, wide: Int): Bitmap? {
        known(from, wide)?.let { return it }
        return try {
            val path = Engine.ask("tvPicture", "pictures" to JSONArray(from)) as? String ?: return null
            withContext(Dispatchers.IO) {
                val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeFile(path, o)
                o.inSampleSize = 1
                while (o.outWidth / (o.inSampleSize * 2) >= wide) o.inSampleSize *= 2
                o.inJustDecodeBounds = false
                BitmapFactory.decodeFile(path, o)
            }?.also { seen.put("$wide $from", it) }
        } catch (e: CancellationException) { throw e } catch (e: Exception) { null }
    }
}
/** A colour of its own for each title without a picture. */
fun field(name: String): Brush {
    var h = 0
    for (c in name) h = h * 31 + c.code
    val hue = (kotlin.math.abs(h.toLong()) % 360).toFloat()
    return Brush.linearGradient(listOf(Color.hsl((hue + 40) % 360, .7f, .32f), Color.hsl(hue, .55f, .2f), Color.hsl((hue + 300) % 360, .45f, .09f)))
}
@Composable
fun Picture(from: JSONArray?, name: String, wide: Dp, modifier: Modifier) {
    val dots = with(LocalDensity.current) { wide.roundToPx() }
    val key = from?.takeIf { it.length() > 0 }?.toString()
    val p by produceState(key?.let { Pictures.known(it, dots) }, key, dots) {
        // The internet may have been away for a moment: it's asked for again after 5, 20 and 80 seconds, while it's there.
        for (wait in listOf(5, 20, 80, 0)) {
            value = key?.let { Pictures.get(it, dots) }
            if (key == null || value != null || wait == 0) break
            delay(wait * 1000L)
        }
    }
    val field = remember(name) { field(name) }
    // One that took a moment comes up over its colour.
    val late = remember(key, dots) { p == null }
    val seen by animateFloatAsState(if (p != null) 1f else 0f, if (late) androidx.compose.animation.core.tween(200) else androidx.compose.animation.core.snap(), label = "picture")
    Box(modifier.background(field)) { p?.let { Image(remember(it) { it.asImageBitmap() }, null, Modifier.fillMaxSize().graphicsLayer { alpha = if (late) seen else 1f }, contentScale = ContentScale.Crop) } }
}

private val coats = listOf(0xFF7C5CFF to 0xFF3D2BD1, 0xFFFF6B8B to 0xFFC3245A, 0xFF35D0A5 to 0xFF0F8A6C, 0xFFFFC44D to 0xFFE08A00, 0xFF4DB8FF to 0xFF1866C9, 0xFFFF8A4D to 0xFFD0461B, 0xFFB4E05A to 0xFF5E9B1A, 0xFFD77CFF to 0xFF8A2CC4)
@Composable
fun Avatar(who: JSONObject, size: Dp) {
    val n = (who.num("picture") ?: 0.0).toInt() and 7
    Box(Modifier.size(size).clip(RoundedCornerShape(size * .2f)).background(Brush.linearGradient(listOf(Color(coats[n].first), Color(coats[n].second)))), Alignment.Center) {
        Text(who.str("name").trim().take(1).uppercase().ifEmpty { "?" }, color = if (n in listOf(2, 3, 6)) Color.Black.copy(alpha = .8f) else Color.White, fontSize = (size.value * .42f).sp, fontWeight = FontWeight.ExtraBold)
    }
}

// ---- cards ---------------------------------------------------------------------------------------

@Composable
fun Tick(modifier: Modifier) = Box(modifier.padding(8.dp).size(20.dp).background(Color.White, CircleShape).semantics { contentDescription = "Watched" }, Alignment.Center) { Icon(painterResource(R.drawable.ic_done), null, Modifier.size(14.dp), Color.Black) }
@Composable
fun Far(of: Double, modifier: Modifier) = Box(modifier.fillMaxWidth().height(4.dp).background(Color.White.copy(alpha = .24f))) { Box(Modifier.fillMaxHeight().fillMaxWidth(of.toFloat().coerceIn(0f, 1f)).background(Warm)) }

/** What's on a card: its picture, name and how far it is. */
@Composable
fun Face(c: JSONObject, wide: Dp, tall: Boolean, modifier: Modifier) {
    val poster = tall && c.str("poster") != ""
    Box(modifier.aspectRatio(if (tall) 2 / 3f else 16 / 9f)) {
        Picture(if (poster) remember(c) { JSONArray().put(c.str("poster")) } else c.optJSONArray("pictures"), c.str("name"), wide, Modifier.fillMaxSize())
        // A poster has its name on it already.
        if (!poster) Column(Modifier.align(Alignment.BottomStart).fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = .86f)))).padding(start = 11.dp, end = 11.dp, top = 26.dp, bottom = 10.dp)) {
            Words(c.str("name"), 15.sp, FontWeight.ExtraBold)
            if (c.str("sub") != "") Words(c.str("sub"), 12.sp, colour = Dim)
        }
        if (c.str("badge") != "") Text(c.str("badge"), Modifier.padding(8.dp).background(Gold, CircleShape).padding(7.dp, 1.dp), Color.Black, 10.sp, fontWeight = FontWeight.Black)
        if (c.yes("watched")) Tick(Modifier.align(Alignment.TopEnd))
        c.num("progress")?.let { Far(it, Modifier.align(Alignment.BottomStart)) }
    }
}
@Composable
fun Card(m: Model, c: JSONObject, name: String, wide: Dp, tall: Boolean = false, modifier: Modifier = Modifier.width(wide)) {
    var menu by remember { mutableStateOf(false) }
    val has = c.str("id") != "" && !c.yes("collection") && !c.yes("person") && !c.yes("channel")
    val quick = has && !m.tv && LocalSizes.current.narrow && c.str("play") == "" && !c.isNull("id") && m.film.side == null
    val spot = "${LocalPage.current?.id} card $name"
    val dots = with(LocalDensity.current) { wide.roundToPx() }
    fun press() {
        val poster = tall && c.str("poster") != ""
        val from = if (poster) JSONArray().put(c.str("poster")) else c.optJSONArray("pictures")
        if (has && c.str("play") == "" && m.film.side == null) m.lifted = Pictures.known(from.toString(), dots)?.let { Lifted(spot, it, poster) }
        m.chosen(c)
        m.lifted = null
    }
    Box(modifier) {
        Face(c, wide, tall, Modifier.spot(spot).press(name, RoundedCornerShape(if (tall) 14.dp else 18.dp), more = if (has) ({ menu = true }) else null, tilt = true) { if (quick) m.glance(c) else press() }.semantics(mergeDescendants = true) { contentDescription = listOf(c.str("name"), c.str("sub")).filter { it != "" }.joinToString(", ") })
        DropdownMenu(menu, { menu = false }) {
            fun close(act: () -> Unit) = { menu = false; act() }
            DropdownMenuItem({ Text("Open") }, close { m.open(want("tvTitle", "id" to c.get("id"))) })
            DropdownMenuItem({ Text("Add to My List") }, close { m.act("tvMyList", "id" to c.get("id"), "on" to true) })
            if (c.str("play") != "") DropdownMenuItem({ Text("Take off Continue watching") }, close { m.act("tvHide", "id" to c.get("id"), "on" to true) })
        }
    }
}
