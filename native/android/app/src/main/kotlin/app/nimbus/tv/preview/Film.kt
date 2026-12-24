package app.nimbus.tv.preview

import android.app.Activity
import android.app.Application
import android.content.pm.ActivityInfo
import android.view.KeyEvent
import android.view.SurfaceView
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.animation.*
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.*
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.*
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import app.nimbus.tv.core.Engine
import kotlinx.coroutines.*
import org.json.JSONObject

val speeds = listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f)
fun speedWords(r: Float) = (if (r % 1f == 0f) "${r.toInt()}" else "$r") + "×"
fun clock(seconds: Double): String {
    val s = seconds.toLong().coerceAtLeast(0)
    return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s / 60 % 60, s % 60) else "%d:%02d".format(s / 60, s % 60)
}

/** One video being played, from the address the engine gives. */
@OptIn(UnstableApi::class)
class Deck(app: Application, url: String, name: String, line: String, private val from: Double, speed: Float, private val ended: () -> Unit) : Player.Listener {
    val player: ExoPlayer = ExoPlayer.Builder(app)
        // Stops for calls and other apps' sound, and when the headphones are pulled out.
        .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
        .setHandleAudioBecomingNoisy(true).setWakeMode(C.WAKE_MODE_NETWORK).build()
    /** The remote's play keys, headphones, and "OK Google, pause". */
    private val session = MediaSession.Builder(app, player).setId("film").build()
    /** The person wants it to play; it may still be waiting for more of the file. */
    var on by mutableStateOf(false); private set
    var filling by mutableStateOf(true); private set
    var at by mutableDoubleStateOf(from); private set
    var long by mutableDoubleStateOf(0.0); private set
    var trouble by mutableStateOf<String?>(null); private set
    var silent by mutableStateOf(false); private set
    var shape by mutableFloatStateOf(16 / 9f); private set
    /** Its sound tracks: what each is called, and which one is on. */
    var sounds by mutableStateOf<List<Triple<String, Boolean, () -> Unit>>>(emptyList()); private set
    private var closed = false

    init {
        player.addListener(this)
        player.setMediaItem(MediaItem.Builder().setUri(url).setMediaMetadata(MediaMetadata.Builder().setTitle(name).setArtist(line).build()).build(), (from * 1000).toLong())
        player.setPlaybackSpeed(speed)
        player.prepare()
        player.play()
    }
    fun look() {
        // Before it's ready the player is at the start, whatever it was asked.
        if (player.playbackState == Player.STATE_READY || player.playbackState == Player.STATE_ENDED) at = player.currentPosition / 1000.0
        long = player.duration.takeIf { it != C.TIME_UNSET }?.let { it / 1000.0 } ?: long
    }
    fun toggle() { if (on) player.pause() else player.play() }
    fun jump(to: Double) { player.seekTo((to.coerceIn(0.0, maxOf(0.0, long - 0.1)) * 1000).toLong()); at = player.currentPosition / 1000.0 }
    fun close() { closed = true; session.release(); player.release() }

    override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) { on = playWhenReady && player.playbackState != Player.STATE_ENDED }
    override fun onPlaybackStateChanged(state: Int) {
        if (closed) return
        filling = state == Player.STATE_BUFFERING
        on = player.playWhenReady && state != Player.STATE_ENDED
        look()
        if (state == Player.STATE_ENDED) ended()
    }
    override fun onVideoSizeChanged(size: VideoSize) { if (size.height > 0) shape = size.width * size.pixelWidthHeightRatio / size.height }
    override fun onTracksChanged(t: Tracks) {
        fun cannot(kind: Int) = t.containsType(kind) && !t.isTypeSupported(kind)
        if (cannot(C.TRACK_TYPE_VIDEO)) { trouble = "This device can't show this kind of video."; player.pause() }
        silent = cannot(C.TRACK_TYPE_AUDIO)
        sounds = t.groups.filter { it.type == C.TRACK_TYPE_AUDIO && it.isSupported }.mapIndexed { n, g ->
            val f = g.getTrackFormat(0)
            val name = f.label ?: f.language?.takeIf { it != "und" }?.let { java.util.Locale.forLanguageTag(it).displayLanguage } ?: "Track ${n + 1}"
            Triple(name, g.isSelected) { player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0)).build() }
        }
    }
    override fun onPlayerError(e: PlaybackException) {
        filling = false
        trouble = if (e.errorCode in 2000..2999) "The film didn't arrive. Check the connection and try again." else "This device can't play this video."
    }
}

data class Said(val from: Double, val to: Double, val text: String)

/** Which film, how far it is, and what's said in it. */
class Film(private val app: Application, private val m: Model) {
    var on by mutableStateOf(false); private set
    var deck by mutableStateOf<Deck?>(null); private set
    var now by mutableStateOf<JSONObject?>(null); private set
    var trouble by mutableStateOf<String?>(null); private set
    var speed by mutableFloatStateOf(1f); private set
    var known by mutableStateOf<List<Pair<String, String>>>(emptyList()); private set
    var using by mutableStateOf(""); private set
    var lines by mutableStateOf<List<Said>>(emptyList()); private set
    /** "Not now" for the next episode. */
    var stay by mutableStateOf(false)
    /** The channel it's on, which also says what comes next. */
    private var channel: String? = null
    private var key = ""
    private var turn = 0
    private var clock: Job? = null
    private var watched = 0.0

    /** [start]: from the beginning, also when they were further. */
    fun open(id: String, key: String, start: Boolean, channel: String? = null) {
        leave()
        val mine = turn
        this.key = key; this.channel = channel
        on = true; stay = false; trouble = null
        m.later {
            try {
                val n = Engine.ask("tvPlaying", "id" to id.ifEmpty { null }, "key" to key, "channel" to channel) as JSONObject
                val s = Engine.ask("stream", "key" to key) as JSONObject
                val set = Engine.ask("settings") as JSONObject
                if (mine != turn) return@later
                speed = set.num("speed")?.toFloat() ?: 1f
                now = n
                known = n.all("subtitles").map { it.str("key") to it.str("language").ifEmpty { "Subtitles" } } + s.all("subtitles").filter { x -> x.yes("fits") && n.all("subtitles").none { it.str("key") == x.str("key") } }.map { it.str("key") to it.str("name") }
                deck = Deck(app, s.str("url"), n.str("name"), listOf(n.str("line"), n.str("channel")).filter { it != "" }.joinToString(" · "), if (start) 0.0 else n.num("from") ?: 0.0, speed, ::ended)
                tick(mine)
                known.firstOrNull()?.let { read(it.first) }
            } catch (e: Engine.Problem) {
                if (mine != turn) return@later
                if (e.signedOut) { close(); m.guarded { throw e } } else trouble = e.message
            }
        }
    }
    private fun tick(mine: Int) {
        clock = m.later {
            var n = 0
            while (mine == turn) {
                delay(250)
                val d = deck ?: break
                d.look()
                if (d.on && !d.filling) { watched += .25; if (++n % 20 == 0) place(d.at, d.long, false) }
            }
        }
    }
    /** Tells the engine how far it is. [done]: it's left, and the other devices may know. */
    private fun place(at: Double, of: Double, done: Boolean) {
        val id = now.str("id")
        if (now == null || of <= 0) return
        val (key, seconds) = key to if (watched >= (if (done) 1 else 60)) watched.toLong() else 0L
        if (seconds > 0) watched = 0.0
        // Not of this screen, which may be on its way out.
        CoroutineScope(Dispatchers.IO).launch {
            runCatching { Engine.now("tvPosition", "key" to key, "at" to at, "of" to of, "done" to done) }
            if (seconds > 0) runCatching { Engine.now("tvWatched", "id" to id, "key" to key, "seconds" to seconds) }
        }
    }
    fun pause() { val d = deck ?: return; d.player.pause(); d.look(); if (d.at > 0) place(d.at, d.long, true) }
    /** The place is kept, and nothing plays any more. */
    fun leave() {
        turn++
        clock?.cancel()
        deck?.let { d -> d.look(); if (d.at > 0) place(d.at, d.long, true); d.close() }
        deck = null; now = null; known = emptyList(); using = ""; lines = emptyList(); watched = 0.0
    }
    fun close() { leave(); on = false; m.played() }
    private fun ended() {
        // At its very end, wherever the player says it is.
        deck?.let { place(it.long, it.long, true); it.close() }
        deck = null
        if (now.obj("next") != null && !stay) next() else close()
    }
    fun next() { now.obj("next")?.let { open(it.str("id"), it.str("play"), channel != null, channel) } }
    fun fast(r: Float) { speed = r; deck?.player?.setPlaybackSpeed(r); m.later { runCatching { Engine.ask("settings", "set" to JSONObject().put("speed", r.toDouble())) } } }
    fun read(which: String) {
        using = which; lines = emptyList()
        if (which == "") return
        val mine = turn
        m.later {
            val a = runCatching { Engine.ask("subtitles", "key" to which) as org.json.JSONArray }.getOrNull()
            if (mine != turn || using != which) return@later
            if (a == null) using = "" else lines = a.any().filterIsInstance<JSONObject>().map { Said(it.num("from") ?: 0.0, it.num("to") ?: 0.0, it.str("text")) }
        }
    }
}

/** How long before the end the next episode is offered. */
private const val SOON = 20

@Composable
fun FilmView(f: Film, tiny: Boolean) {
    val s = LocalSizes.current
    val view = LocalView.current
    val screen = view.context as? Activity
    val d = f.deck
    val trouble = f.trouble ?: d?.trouble
    var bars by remember { mutableStateOf(true) }
    /** Counts touches and keys: each keeps the bars for a few more seconds. */
    var used by remember { mutableIntStateOf(0) }
    var menu by remember { mutableStateOf("") }
    val (space, line, upNext) = remember { listOf(FocusRequester(), FocusRequester(), FocusRequester()) }
    BackHandler { if (bars && s.narrow.not() && d?.on == true && f.trouble == null && view.isInTouchMode.not()) bars = false else f.close() }
    DisposableEffect(Unit) {
        val bar = screen?.window?.let { WindowCompat.getInsetsController(it, view) }
        bar?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        bar?.hide(WindowInsetsCompat.Type.systemBars())
        if (screen?.packageManager?.hasSystemFeature("android.hardware.touchscreen") == true) screen.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        onDispose { bar?.show(WindowInsetsCompat.Type.systemBars()); screen?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED }
    }
    DisposableEffect(d?.on) { view.keepScreenOn = d?.on == true; onDispose { view.keepScreenOn = false } }
    LaunchedEffect(bars, used, d?.on, d?.filling, menu, trouble) { if (bars && d?.on == true && !d.filling && menu == "" && trouble == null) { delay(3500); bars = false } }
    val soon = d != null && f.now.obj("next") != null && d.long > 60 && d.long - d.at < SOON && !f.stay && !tiny
    // The remote is at the line with the position, or at nothing while the bars are away.
    LaunchedEffect(bars, soon, d != null) { delay(50); runCatching { (if (soon) upNext else if (bars && d != null) line else space).requestFocus() } }

    fun key(e: KeyEvent): Boolean {
        val down = e.action == KeyEvent.ACTION_DOWN
        val does: (() -> Unit) = when (e.keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_SPACE, KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE -> ({ if (e.repeatCount == 0 && !(e.keyCode == KeyEvent.KEYCODE_MEDIA_PLAY && d?.on == true) && !(e.keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE && d?.on == false)) d?.toggle() })
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> ({ d?.jump(d.at + 30) })
            KeyEvent.KEYCODE_MEDIA_REWIND -> ({ d?.jump(d.at - 10) })
            KeyEvent.KEYCODE_MEDIA_NEXT -> ({ if (e.repeatCount == 0) f.next() })
            KeyEvent.KEYCODE_MEDIA_STOP -> ({ f.close() })
            else -> {
                if (down) used++
                if (bars || soon) return false
                when (e.keyCode) {
                    KeyEvent.KEYCODE_DPAD_LEFT -> ({ d?.jump(d.at - 10) })
                    KeyEvent.KEYCODE_DPAD_RIGHT -> ({ d?.jump(d.at + 10) })
                    KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> ({ if (e.repeatCount == 0) d?.toggle() })
                    KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> ({})
                    else -> return false
                }
            }
        }
        if (down) { does(); used++; bars = true }
        return true
    }

    Box(
        Modifier.fillMaxSize().background(Color.Black).onPreviewKeyEvent { key(it.nativeKeyEvent) }.focusRequester(space).focusable().pointerInput(d) {
            detectTapGestures(onTap = { bars = !bars; used++ }, onDoubleTap = { p ->
                val by = when { p.x < size.width * .4f -> -10; p.x > size.width * .6f -> 10; else -> 0 }
                if (by == 0) { d?.toggle(); bars = true } else d?.jump(d.at + by)
                used++
            })
        },
        Alignment.Center,
    ) {
        if (d != null) key(d) { AndroidView(::SurfaceView, Modifier.aspectRatio(d.shape.coerceIn(.2f, 5f)), onRelease = { d.player.clearVideoSurfaceView(it) }) { d.player.setVideoSurfaceView(it) } }
        val shown = bars && !tiny
        val said = if (d == null) "" else f.lines.filter { d.at >= it.from && d.at < it.to }.joinToString("\n") { it.text }
        if (said != "") Text(
            said, Modifier.align(Alignment.BottomCenter).padding(horizontal = 32.dp).padding(bottom = if (shown) 128.dp else if (tiny) 4.dp else 32.dp), Color.White, if (tiny) 10.sp else 24.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center,
            lineHeight = if (tiny) 12.sp else 31.sp, style = TextStyle(shadow = Shadow(Color.Black, blurRadius = 8f)),
        )
        if (trouble == null && (d == null || d.filling)) CircularProgressIndicator(color = Color.White)
        trouble?.let { Text(it, Modifier.widthIn(max = 460.dp).padding(24.dp), Color.White, 16.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center) }
        if (tiny) return@Box

        CompositionLocalProvider(LocalPage provides null) {
            AnimatedVisibility(shown || trouble != null, Modifier.matchParentSize(), enter = fadeIn(), exit = fadeOut()) {
                Box(Modifier.fillMaxSize()) {
                    Row(Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = .78f), Color.Transparent))).displayCutoutPadding().padding(16.dp, 12.dp, 16.dp, 34.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                        Round("back", "back", "Back", bare = true) { f.close() }
                        Column { Words(f.now.str("name"), 19.sp, FontWeight.ExtraBold); Words(f.now.str("line"), 13.sp, colour = Dim) }
                    }
                    if (d != null) Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = .86f)))).displayCutoutPadding().padding(24.dp, 40.dp, 24.dp, 12.dp)) {
                        Position(d, Modifier.focusRequester(line)) { used++ }
                        Row(Modifier.fillMaxWidth().padding(top = 4.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                            Round("less", "less", "Back 10 seconds", bare = true) { d.jump(d.at - 10) }
                            Round("playing", if (d.on) "pause" else "play", if (d.on) "Pause" else "Play", size = 52.dp) { d.toggle() }
                            Round("more", "more", "On 10 seconds", bare = true) { d.jump(d.at + 10) }
                            if (f.now.obj("next") != null) Round("next", "next", "Next episode", bare = true) { f.next() }
                            Text(if (d.silent) "This device can't play this video's sound." else "", Modifier.weight(1f), Dim, 12.sp, textAlign = TextAlign.Center)
                            Pick("sound", d.sounds.size > 1, menu, { menu = it }, "Sound", d.sounds)
                            Pick("subs", f.known.isNotEmpty(), menu, { menu = it }, "Subtitles", (listOf("" to "Off") + f.known).map { (k, w) -> Triple(w, k == f.using) { f.read(k) } })
                            Box {
                                Chip("speed", speedWords(f.speed)) { menu = "speed" }
                                Choices(menu == "speed", { menu = "" }, speeds.map { r -> Triple(speedWords(r), r == f.speed) { f.fast(r) } })
                            }
                        }
                    }
                }
            }
            AnimatedVisibility(soon, Modifier.align(Alignment.BottomEnd).padding(end = 24.dp, bottom = if (shown) 140.dp else 28.dp), enter = fadeIn() + slideInHorizontally { it / 3 }, exit = fadeOut()) {
                val n = f.now.obj("next") ?: return@AnimatedVisibility
                Row(Modifier.background(Paper.copy(alpha = .96f), RoundedCornerShape(18.dp)).padding(12.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                    Face(n, 190.dp, false, Modifier.width(190.dp).clip(RoundedCornerShape(14.dp)))
                    Column(Modifier.widthIn(max = 230.dp)) {
                        Words("Up next", 13.sp, FontWeight.ExtraBold, Color(0xFFD9C7FF))
                        Words(n.str("sub"), 15.sp, FontWeight.SemiBold, lines = 2, modifier = Modifier.padding(top = 2.dp, bottom = 10.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Box(Modifier.focusRequester(upNext)) { Worded("now", null, "Play now", true) { f.next() } }
                            Worded("not", null, "Not now") { f.stay = true }
                        }
                    }
                }
            }
        }
    }
}
@Composable
private fun Choices(open: Boolean, close: () -> Unit, all: List<Triple<String, Boolean, () -> Unit>>) = DropdownMenu(open, close) {
    all.forEach { (words, on, act) -> DropdownMenuItem({ Text(words) }, { close(); act() }, trailingIcon = if (on) ({ Icon(painterResource(R.drawable.ic_done), "Chosen", Modifier.size(18.dp)) }) else null) }
}
@Composable
private fun Pick(name: String, has: Boolean, menu: String, open: (String) -> Unit, words: String, all: List<Triple<String, Boolean, () -> Unit>>) {
    if (has) Box { Round(name, name, words, bare = true) { open(name) }; Choices(menu == name, { open("") }, all) }
}
/** Where it is. A finger pulls it, left and right on a remote go ten seconds, and OK pauses. */
@Composable
private fun Position(d: Deck, modifier: Modifier, used: () -> Unit) {
    var pulled by remember(d) { mutableStateOf<Float?>(null) }
    var on by remember { mutableStateOf(false) }
    val long = d.long.toFloat().coerceAtLeast(1f)
    val at = pulled ?: d.at.toFloat()
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Words(clock(at.toDouble()), 13.sp, FontWeight.SemiBold)
        Box(
            modifier.weight(1f).height(36.dp).onFocusChanged { on = it.isFocused }.onPreviewKeyEvent { e ->
                val k = e.nativeKeyEvent
                val does: () -> Unit = when (k.keyCode) {
                    KeyEvent.KEYCODE_DPAD_LEFT -> ({ d.jump(d.at - 10) })
                    KeyEvent.KEYCODE_DPAD_RIGHT -> ({ d.jump(d.at + 10) })
                    KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> ({ if (k.repeatCount == 0) d.toggle() })
                    else -> return@onPreviewKeyEvent false
                }
                if (k.action == KeyEvent.ACTION_DOWN) { does(); used() }
                true
            }.focusable().pointerInput(d) {
                awaitPointerEventScope {
                    while (true) {
                        val c = awaitPointerEvent().changes.first()
                        val to = (c.position.x / size.width).coerceIn(0f, 1f) * d.long.toFloat()
                        if (c.pressed) { pulled = to; used() } else if (pulled != null) { d.jump(to.toDouble()); pulled = null }
                        c.consume()
                    }
                }
            }.semantics { contentDescription = "Position" }, Alignment.CenterStart,
        ) {
            val of = (at / long).coerceIn(0f, 1f)
            Box(Modifier.fillMaxWidth().height(if (on) 6.dp else 4.dp).background(Color.White.copy(alpha = .28f), CircleShape)) { Box(Modifier.fillMaxHeight().fillMaxWidth(of).background(Warm, CircleShape)) }
            Row(Modifier.fillMaxWidth()) { if (of > 0f) Spacer(Modifier.weight(of)); Box(Modifier.size(if (on) 18.dp else 13.dp).background(Color.White, CircleShape)); if (of < 1f) Spacer(Modifier.weight(1 - of)) }
        }
        Words("-" + clock(long - at.toDouble()), 13.sp, FontWeight.SemiBold)
    }
}
