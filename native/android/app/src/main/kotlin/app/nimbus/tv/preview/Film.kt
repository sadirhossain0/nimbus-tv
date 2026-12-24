package app.nimbus.tv.preview

import android.media.audiofx.DynamicsProcessing
import android.graphics.Bitmap
import android.os.Build
import androidx.annotation.RequiresApi
import android.app.Activity
import android.app.Application
import android.content.pm.ActivityInfo
import android.view.KeyEvent
import android.view.SurfaceView
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.animation.*
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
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
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.*
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import org.videolan.libvlc.RendererItem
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

/** One video being played, from the address the engine gives: by Android's own player, or by the app's when that can't, or on a TV. */
@OptIn(UnstableApi::class)
class Deck(private val app: Application, private val url: String, private val key: String, name: String, line: String, private val from: Double, private var speed: Float, private var want: String, to: RendererItem?, private val picked: (String) -> Unit, private val ended: () -> Unit, private val outside: Outside) : Player.Listener {
    private val item = MediaItem.Builder().setUri(url).setMediaMetadata(MediaMetadata.Builder().setTitle(name).setArtist(line).build()).build()
    /** The videos Android couldn't play last time: they start with the other player at once. */
    private val odd = app.getSharedPreferences("odd", 0)
    var player by mutableStateOf(made(from, to != null || odd.getBoolean(key, false), to)); private set
    /** The remote's play keys, headphones, and "OK Google, pause". */
    private val session = MediaSession.Builder(app, Asked(player, outside)).setId("film").build()
    private var on2 = to
    private fun made(from: Double, other: Boolean, to: RendererItem?): Player {
        if (other) return Odd(app, url, item, from, speed, to) { heard() }
        return ExoPlayer.Builder(app, DefaultRenderersFactory(app).setEnableDecoderFallback(true).setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON))
            // Stops for calls and other apps' sound, and when the headphones are pulled out.
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
            .setHandleAudioBecomingNoisy(true).setWakeMode(C.WAKE_MODE_NETWORK).build()
            .apply { setMediaItem(item, (from * 1000).toLong()); setPlaybackSpeed(speed); prepare() }
    }
    /** The other player goes on from here; or a TV does ([to]), or this device again. */
    private fun swap(other: Boolean, to: RendererItem?, play: Boolean) {
        val old = player
        old.removeListener(this)
        runCatching { effect?.release() }; effect = null
        on2 = to
        trouble = null; filling = true; sounds = emptyList()
        // Started before the old one is let go of: the session is never without one.
        player = made(at, other, to)
        session.player = Asked(player, outside)
        old.release()
        player.addListener(this)
        if (play) player.play() else player.pause()
        on = play
        toned()
    }
    fun move(to: RendererItem?) = swap(to != null || odd.getBoolean(key, false), to, to != null)
    /** Android's player can't: the app's own tries, unless it did already. Not inside the player's own call. */
    private fun other() {
        val was = player
        android.os.Handler(android.os.Looper.getMainLooper()).post { if (!closed && player === was && was !is Odd) { look(); odd.edit().putBoolean(key, true).apply(); swap(true, null, was.playWhenReady) } }
    }
    fun paced(r: Float) { speed = r; player.setPlaybackSpeed(r) }
    /** The person wants it to play; it may still be waiting for more of the file. */
    var on by mutableStateOf(false); private set
    var filling by mutableStateOf(true); private set
    var at by mutableDoubleStateOf(from); private set
    var long by mutableDoubleStateOf(0.0); private set
    var trouble by mutableStateOf<String?>(null); private set
    var shape by mutableFloatStateOf(16 / 9f); private set
    /** Its sound tracks: what each is called, and which one is on. */
    var sounds by mutableStateOf<List<Triple<String, Boolean, () -> Unit>>>(emptyList()); private set
    private var closed = false

    init {
        player.addListener(this)
        player.play()
    }
    /** Night mode or Clear voices, on the sound's way out (Android 9 and newer). */
    var tone = "normal"
        set(v) { field = v; toned() }
    private var effect: DynamicsProcessing? = null
    override fun onAudioSessionIdChanged(id: Int) = toned()
    private fun toned() {
        runCatching { effect?.release() }
        effect = null
        val id = when (val p = player) { is ExoPlayer -> p.audioSessionId; is Odd -> if (on2 == null) p.session else 0; else -> 0 }
        // 0 would be the whole device's sound.
        if (closed || tone == "normal" || id == 0 || id == C.AUDIO_SESSION_ID_UNSET || Build.VERSION.SDK_INT < 28) return
        // A device that refuses it plays the sound as it is.
        effect = runCatching { made(id, tone == "voices") }.getOrNull()
    }
    @RequiresApi(28)
    private fun made(id: Int, voices: Boolean): DynamicsProcessing {
        val set = DynamicsProcessing.Config.Builder(DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION, 2, voices, if (voices) 4 else 0, true, 1, false, 0, true).build()
        if (voices) listOf(200f to -6f, 1000f to 0f, 4000f to 6f, 20000f to 0f).forEachIndexed { i, (hz, db) -> set.setPreEqBandAllChannelsTo(i, DynamicsProcessing.EqBand(true, hz, db)) }
        // Up to which Hz, attack and release in ms, ratio, threshold, knee, noise gate, expander, gain before and after: a quiet part
        // comes up about 13 dB at night and 8 dB with clear voices, a loud one stays put.
        set.setMbcBandAllChannelsTo(0, if (voices) DynamicsProcessing.MbcBand(true, 20000f, 5f, 250f, 3f, -27f, 12f, -90f, 1f, 0f, 8f) else DynamicsProcessing.MbcBand(true, 20000f, 3f, 250f, 8f, -31f, 12f, -90f, 1f, 0f, 13f))
        set.setLimiterAllChannelsTo(DynamicsProcessing.Limiter(true, true, 0, 1f, 60f, 10f, -2f, 0f))
        return DynamicsProcessing(0, id, set).apply { enabled = true }
    }
    fun look() {
        // Before it's ready the player is at the start, whatever it was asked.
        if (player.playbackState == Player.STATE_READY || player.playbackState == Player.STATE_ENDED) at = player.currentPosition / 1000.0
        long = player.duration.takeIf { it != C.TIME_UNSET }?.let { it / 1000.0 } ?: long
    }
    fun toggle() { if (on) player.pause() else player.play() }
    /** Not before it says how long it is: it would start again from the beginning. */
    fun jump(to: Double) { if (long <= 0) return; player.seekTo((to.coerceIn(0.0, maxOf(0.0, long - 0.1)) * 1000).toLong()); at = player.currentPosition / 1000.0 }
    fun close() { closed = true; toned(); session.release(); player.release() }

    override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
        on = playWhenReady && player.playbackState != Player.STATE_ENDED
        // A call, another app's sound, or the headphones were pulled out.
        if (!playWhenReady && (reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS || reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY)) outside.stopped()
    }
    override fun onPlaybackStateChanged(state: Int) {
        if (closed) return
        filling = state == Player.STATE_BUFFERING
        on = player.playWhenReady && state != Player.STATE_ENDED
        look()
        if (state == Player.STATE_ENDED) ended()
    }
    override fun onVideoSizeChanged(size: VideoSize) { if (size.height > 0) shape = size.width * size.pixelWidthHeightRatio / size.height }
    override fun onTracksChanged(t: Tracks) {
        if (t.isEmpty || player is Odd) return
        // A picture it doesn't know isn't an error to it, nor is a sound: it would play the rest.
        if (!t.isTypeSupported(C.TRACK_TYPE_VIDEO) || t.containsType(C.TRACK_TYPE_AUDIO) && !t.isTypeSupported(C.TRACK_TYPE_AUDIO)) return other()
        val all = t.groups.filter { it.type == C.TRACK_TYPE_AUDIO && it.isSupported }
        fun lang(g: Tracks.Group) = g.getTrackFormat(0).language?.takeIf { it != "und" } ?: ""
        offers(all.mapIndexed { n, g ->
            val f = g.getTrackFormat(0)
            Track(f.label ?: f.language?.takeIf { it != "und" }?.let { java.util.Locale.forLanguageTag(it).displayLanguage } ?: "Track ${n + 1}", lang(g), g.isSelected) { player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0)).build() }
        })
    }
    private fun heard() { (player as? Odd)?.let { offers(it.tracks()) } }
    private fun offers(all: List<Track>) {
        // Its language is remembered, as names change between episodes; its name when another track shares that.
        sounds = all.map { t -> Triple(t.name, t.on) { t.hear(); picked(t.lang.takeIf { l -> l != "" && all.count { it.lang == l } == 1 } ?: t.name) } }
        // The one they had for this show before.
        if (want != "" && all.isNotEmpty()) {
            val w = want
            want = ""
            (all.firstOrNull { it.name.equals(w, true) } ?: all.firstOrNull { it.lang.equals(w, true) })?.takeIf { !it.on }?.hear?.invoke()
        }
    }
    override fun onPlayerError(e: PlaybackException) {
        // What's wrong is the file's form, its picture or its sound; not that it didn't arrive.
        if (player !is Odd && e.errorCode in 3000..4999) return other()
        filling = false
        if (player is Odd && on2 == null) odd.edit().remove(key).apply()
        trouble = on2?.let { "${it.called} can't play this video, or the connection to it was lost." } ?: if (e.errorCode in 2000..2999) "The film didn't arrive. Check the connection and try again." else "This device can't play this video."
    }
}

/** What's done to the film from outside the app. */
interface Outside {
    fun play()
    fun pause()
    fun go(to: Double)
    fun next()
    /** It stopped for something else. */
    fun stopped()
}
/** The player as Android sees it. Headphones, the lock screen and "OK Google" press the film's own buttons, so a party hears of it, and what's asked goes away. */
@OptIn(UnstableApi::class)
private class Asked(player: Player, private val f: Outside) : ForwardingPlayer(player) {
    override fun play() = f.play()
    override fun pause() = f.pause()
    override fun setPlayWhenReady(playWhenReady: Boolean) = if (playWhenReady) f.play() else f.pause()
    override fun seekTo(positionMs: Long) = f.go(positionMs / 1000.0)
    override fun seekTo(mediaItemIndex: Int, positionMs: Long) = f.go(positionMs / 1000.0)
    override fun seekForward() = f.go(currentPosition / 1000.0 + 30)
    override fun seekBack() = f.go(currentPosition / 1000.0 - 10)
    override fun seekToNext() = f.next()
    override fun seekToNextMediaItem() = f.next()
    override fun getAvailableCommands(): Player.Commands = super.getAvailableCommands().buildUpon().add(COMMAND_SEEK_TO_NEXT).build()
    override fun isCommandAvailable(command: Int) = command == COMMAND_SEEK_TO_NEXT || super.isCommandAvailable(command)
}

class Track(val name: String, val lang: String, val on: Boolean, val hear: () -> Unit)
data class Said(val from: Double, val to: Double, val text: String)

/** Which film, how far it is, and what's said in it. */
class Film(private val app: Application, internal val m: Model) {
    var on by mutableStateOf(false); private set
    var deck by mutableStateOf<Deck?>(null); private set
    var now by mutableStateOf<JSONObject?>(null); private set
    var trouble by mutableStateOf<String?>(null); private set
    var speed by mutableFloatStateOf(1f); private set
    /** The TVs on this Wi-Fi, and the one it plays on. */
    val tvs = Tvs(app)
    var casting by mutableStateOf<RendererItem?>(null); private set
    fun castTo(r: RendererItem) { casting = r; Casting.start(app, r.called) { stopCasting() }; deck?.move(r) }
    /** Back to this phone, stopped where the TV was. */
    fun stopCasting() { if (casting == null) return; casting = null; Casting.stop(app); deck?.move(null) }
    /** What's beside the film: a page in a narrow panel over its right edge. */
    var side by mutableStateOf<Page?>(null); private set
    fun beside(call: JSONObject?) { side = call?.let(::Page); side?.let(m::fill) }
    /** Subtitles that are the film's from now on: shown at once. */
    fun found(key: String, name: String) {
        beside(null)
        if (now == null) return
        if (known.none { it.first == key }) known = known + (key to name)
        speaks("sub" to name)
        read(key)
    }
    var known by mutableStateOf<List<Pair<String, String>>>(emptyList()); private set
    var using by mutableStateOf(""); private set
    var lines by mutableStateOf<List<Said>>(emptyList()); private set
    /** How they look, how late they come and what can be chosen. */
    var look by mutableStateOf<JSONObject?>(null); private set
    fun looks(vararg change: Pair<String, Any?>) { val key = using; m.later { runCatching { val a = Engine.ask("tvCaptions", "key" to key, *change) as JSONObject; if (key == using) look = a } } }
    /** "Not now" for the next episode; and "Watch credits". */
    var stay by mutableStateOf(false)
    var credits by mutableStateOf(false)
    /** What goes with this moment, in the corner: "intro", "credits", "next", "dozed" or nothing. */
    var offer by mutableStateOf(""); private set
    var count by mutableStateOf(""); private set
    /** What tvSkips says about it, once its length is known. */
    var skips by mutableStateOf<JSONObject?>(null); private set
    /** For someone who dozed off: where they last pressed a button. */
    var dozed by mutableStateOf<JSONObject?>(null); private set
    /** It stopped by itself, and asks. */
    var held by mutableStateOf<Held?>(null); private set
    /** When it stops by itself, or at the end of this one. Goes on from one video to the next. */
    var sleep by mutableStateOf<Long?>(null); private set
    var sleepEnd by mutableStateOf(false); private set
    /** Where the intro being marked starts. */
    var mark by mutableStateOf<Double?>(null)
    /** It's over, and only the offer of the next one is left. */
    var over by mutableStateOf(false); private set
    var words by m::said
    private var likes: JSONObject? = null
    private var looking = false
    private var skipped = false
    private var waited = 0.0
    private var saved: Job? = null
    /** The channel it's on, which also says what comes next. */
    private var channel: String? = null
    private var key = ""
    private var turn = 0
    private var clock: Job? = null
    private var watched = 0.0

    /** [start]: from the beginning, also when they were further. */
    fun open(id: String, key: String, start: Boolean, channel: String? = null, at: Double? = null, itself: Boolean = false) {
        leave()
        val mine = turn
        this.key = key; this.channel = channel
        on = true; stay = false; trouble = null
        credits = false; skipped = false; waited = 0.0; offer = ""; skips = null; looking = false; mark = null; held = null; over = false; dozed = null
        // Started by hand: a timer that already ran out, or was for the end of the last one, is forgotten.
        if (!itself && (sleepEnd || (sleep ?: Long.MAX_VALUE) <= System.currentTimeMillis())) sleepFor(null)
        m.later {
            try {
                val n = Engine.ask("tvPlaying", "id" to id.ifEmpty { null }, "key" to key, "channel" to channel, "at" to at, "byItself" to itself) as JSONObject
                likes = Engine.ask("tvSettings") as JSONObject
                val s = Engine.ask("stream", "key" to key) as JSONObject
                val set = Engine.ask("settings") as JSONObject
                if (mine != turn) return@later
                tone = likes.str("sound").ifEmpty { "normal" }
                speed = set.num("speed")?.toFloat() ?: 1f
                now = n
                dozed = n.obj("dozed")
                looks()
                known = n.all("subtitles").map { it.str("key") to it.str("language").ifEmpty { "Subtitles" } } + s.all("subtitles").filter { x -> x.yes("fits") && n.all("subtitles").none { it.str("key") == x.str("key") } }.map { it.str("key") to it.str("name") }
                deck = Deck(app, m.instead ?: s.str("url"), m.instead ?: key, n.str("name"), listOf(n.str("line"), n.str("channel")).filter { it != "" }.joinToString(" · "), if (start && at == null) 0.0 else n.num("from") ?: 0.0, speed, n.obj("speaks").str("audio"), casting, { speaks("audio" to it) }, ::ended, outside)
                deck?.tone = tone
                tick(mine)
                // The language they had for this show before, or the last one.
                n.obj("speaks").words("subs").firstNotNullOfOrNull { w -> known.firstOrNull { it.second == w } }?.let { read(it.first) }
            } catch (e: Engine.Problem) {
                if (mine != turn) return@later
                if (e.signedOut) { close(); m.guarded { throw e } } else trouble = e.message
            }
        }
    }
    private fun tick(mine: Int) {
        clock = m.later {
            var n = 0; var n0 = 0
            while (mine == turn) {
                delay(250)
                val d = deck ?: break
                d.look()
                moment(d)
                if (n0++ % 2 == 0) inStep(d, mine)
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
        saved = CoroutineScope(Dispatchers.IO).launch {
            runCatching { Engine.now("tvPosition", "key" to key, "at" to at, "of" to of, "done" to done) }
            if (seconds > 0) runCatching { Engine.now("tvWatched", "id" to id, "key" to key, "seconds" to seconds) }
        }
    }
    fun pause() { val d = deck ?: return; d.player.pause(); d.look(); if (d.at > 0) place(d.at, d.long, true) }
    /** The place is kept, and nothing plays any more. */
    fun leave() {
        turn++
        side = null
        clock?.cancel()
        deck?.let { d -> d.look(); if (d.at > 0) place(d.at, d.long, true); d.close() }
        deck = null; now = null; party = ""; known = emptyList(); using = ""; lines = emptyList(); watched = 0.0
    }
    fun close() { leave(); on = false; if (casting != null) { casting = null; Casting.stop(app) }; m.played() }
    private fun ended() {
        // At its very end, wherever the player says it is.
        deck?.let { place(it.long, it.long, true); it.close() }
        deck = null
        val next = now.obj("next") != null && !stay
        when {
            sleepEnd -> { sleepEnd = false; hold(true) }
            next && (likes.yes("autoplay") || channel != null) -> nextByItself()
            // Without playing on by itself, the next one stays on offer.
            next -> over = true
            else -> close()
        }
    }
    /** The next episode, or what's offered in its place. */
    fun next(itself: Boolean = false) {
        val next = now.obj("next")
        val n = next ?: now.obj("like") ?: return
        m.later {
            if (!itself) runCatching { Engine.ask("tvDozed", "back" to false) }
            open(n.str("id"), n.str("play"), next != null, channel, null, itself)
        }
    }
    private fun nextByItself() {
        val mine = turn
        waited = 0.0
        m.later {
            val still = runCatching { Engine.ask("tvStill", "stopped" to false) as JSONObject }.getOrNull()
            if (mine != turn) return@later
            if (still.yes("ask")) hold(false, still) else next(true)
        }
    }
    /** "Together · 2", in a watch party. */
    var party by mutableStateOf(""); private set
    fun together() = beside(want("tvPartyPage", "id" to now.str("id"), "key" to key))
    /** Says where it is, and does what the others did. */
    private suspend fun inStep(d: Deck, mine: Int) {
        val ready = d.long > 0 && held == null && !over && d.trouble == null
        val a = runCatching { Engine.ask("tvPartyHere", "id" to now.str("id"), "key" to key, "at" to d.at, "playing" to d.on, "loading" to d.filling, "ready" to ready) as JSONObject }.getOrNull() ?: return
        if (mine != turn) return
        party = a.str("words")
        if (a.str("say") != "") m.said = a.str("say")
        steps(d, a)
        a.obj("open")?.let { open(it.str("id"), it.str("key"), false) }
    }
    private fun steps(d: Deck, a: JSONObject?) {
        a.num("seek")?.let(d::jump)
        if (a != null && !a.isNull("play") && a.has("play")) { if (!a.yes("play")) d.player.pause() else if (!away || casting != null) d.player.play() }
    }
    /** The person played, paused or jumped: the party does, too. */
    private fun did(d: Deck, at: Double, playing: Boolean, played: Boolean) {
        if (party == "") return
        val mine = turn
        m.later {
            val a = runCatching { Engine.ask("tvPartyDid", "id" to now.str("id"), "key" to key, "at" to at.coerceIn(0.0, maxOf(0.0, d.long)), "playing" to playing, "ready" to (d.long > 0), "played" to played) as? JSONObject }.getOrNull()
            if (mine == turn) steps(d, a)
        }
    }
    /** The app is out of sight: nobody else in a party starts the film then. */
    var away = false
    private val outside = object : Outside {
        override fun play() { val h = held; if (h != null) { if (h.go != "") h.on() } else if (deck?.on == false) toggle() }
        override fun pause() { if (deck?.on == true) toggle() }
        override fun go(to: Double) = this@Film.go(to)
        override fun next() = this@Film.next()
        override fun stopped() { deck?.let { it.look(); did(it, it.at, false, false) } }
    }
    fun toggle() { val d = deck ?: return; val on = !d.on; d.toggle(); d.look(); did(d, d.at, on, on) }
    fun go(to: Double) { val d = deck ?: return; d.jump(to); did(d, to, d.on, false) }
    /** Someone's there. */
    fun here() {
        val n = now ?: return
        val at = deck?.at ?: 0.0
        m.later { runCatching { Engine.ask("tvAwake", "id" to n.str("id"), "key" to key, "at" to at, "channel" to channel) } }
    }
    fun sleepFor(minutes: Int?) { sleep = minutes?.let { System.currentTimeMillis() + it * 60_000L }; sleepEnd = false }
    fun sleepAtEnd() { sleep = null; sleepEnd = true }

    /** Skip intro, Skip credits, the next one or something like it, or the way back: whatever goes with where it is. */
    private fun moment(d: Deck) {
        val n = now ?: return
        if (d.long <= 0 || held != null || d.trouble != null) return
        sleep?.let { if (it <= System.currentTimeMillis()) { sleep = null; return hold(false) } }
        if (!looking) { looking = true; look(d.long) }
        fun during(k: String) = skips.obj(k)?.let { d.at >= (it.num("from") ?: 0.0) && d.at < (it.num("to") ?: 0.0) - 1 } == true
        val next = n.obj("next") != null
        val from = skips?.num(if (credits) "last" else "offer") ?: d.long
        val what = when {
            dozed != null -> "dozed"
            d.long > 60 && d.at >= from && !stay && (next || n.obj("like") != null) -> "next"
            during("intro") -> "intro"
            during("credits") && !credits -> "credits"
            else -> ""
        }
        if (what == "intro" && party == "" && likes.yes("autoSkip") && !skipped && d.on && d.at - (skips.obj("intro")?.num("from") ?: 0.0) < 3) {
            skipped = true
            d.jump(skips.obj("intro")?.num("to") ?: d.at)
            m.said = "Skipped the intro"; return
        }
        if (what != offer) { offer = what; waited = 0.0 }
        if (what != "next") return
        if (next && !sleepEnd && (likes.yes("autoplay") || channel != null)) {
            if (d.on && !d.filling) waited += .25
            count = "Next in ${kotlin.math.ceil(maxOf(0.0, WAIT - waited)).toInt()}"
            if (waited >= WAIT) nextByItself()
        } else count = if (next) "Up next" else "Watch next"
    }
    val inCredits get() = skips.obj("credits")?.let { (deck?.at ?: 0.0) >= (it.num("from") ?: 0.0) } == true
    private fun look(long: Double) {
        val mine = turn
        val n = now ?: return
        m.later { val a = runCatching { Engine.ask("tvSkips", "id" to n.str("id"), "key" to key, "of" to long) as JSONObject }.getOrNull(); if (mine == turn) skips = a }
    }
    fun skip() {
        val d = deck ?: return
        val w = skips.obj(offer) ?: return
        if (offer != "credits" || !w.yes("end")) { w.num("to")?.let(::go); return }
        // Nothing after them: it's watched.
        place(d.long, d.long, true)
        d.close()
        deck = null
        if (now.obj("next") != null) next() else close()
    }
    fun undoze() {
        val to = dozed ?: return
        leave()
        held = null
        m.later {
            // Its own place first, then what played meanwhile is unwatched again.
            saved?.join()
            runCatching { Engine.ask("tvDozed", "back" to true) }
            open(to.str("id"), to.str("key"), false, to.str("channel").ifEmpty { null }, to.num("at"))
        }
    }
    fun awake() {
        dozed = null
        if (held != null) { held = null; deck?.let { it.player.play(); did(it, it.at, true, true) } }
        m.later { runCatching { Engine.ask("tvDozed", "back" to false) } }
    }
    /** It stops: the sleep timer ran out, or was for the end of this one ([end]), or a few played in a row ([still]). */
    fun hold(end: Boolean, still: JSONObject? = null) {
        val n = now ?: return
        pause()
        offer = ""
        val ask = still != null
        val next = n.obj("next")
        held = Held(
            if (ask) "Are you still watching ${if (channel != null) n.str("channel") else n.str("name")}?" else if (!end) "Paused by the sleep timer" else if (n.yes("show")) "Stopped at the end of the episode" else "Stopped at the end",
            if (ask) "Next: ${next.str("sub")}" else if (channel != null) "Good night." else "Good night. Your place is saved.",
            if (ask) "Continue watching" else if (!end) "Keep watching" else if (next != null) "Play next episode" else "", ask,
        ) { if (ask || end) next() else awake() }
        val mine = turn
        dozed = still.obj("dozed")
        if (still == null) m.later { val a = runCatching { Engine.ask("tvStill", "stopped" to true) as JSONObject }.getOrNull(); if (mine == turn) dozed = a.obj("dozed") }
    }
    /** Marked by hand: kept with the video, for every device. */
    fun marked(call: String, words: String, vararg fields: Pair<String, Any?>) = m.later {
        if (m.guarded { Engine.ask(call, "key" to key, *fields) }) { mark = null; looking = false; m.said = words }
    }
    fun fast(r: Float) { speed = r; deck?.paced(r); m.later { runCatching { Engine.ask("settings", "set" to JSONObject().put("speed", r.toDouble())) } } }
    /** Night mode, Clear voices or neither. */
    var tone by mutableStateOf("normal"); private set
    fun toned(what: String) { tone = what; deck?.tone = what; m.later { runCatching { Engine.ask("tvSettings", "set" to JSONObject().put("sound", what)) } } }
    /** What they picked, for the next time. */
    fun speaks(what: Pair<String, Any?>) { val id = now.str("id"); if (id != "") m.later { runCatching { Engine.ask("tvSpeaks", "id" to id, what) } } }
    fun read(which: String) {
        using = which; lines = emptyList(); looks()
        if (which == "") return
        val mine = turn
        m.later {
            val a = runCatching { Engine.ask("subtitles", "key" to which) as org.json.JSONArray }.getOrNull()
            if (mine != turn || using != which) return@later
            if (a == null) using = "" else lines = a.any().filterIsInstance<JSONObject>().map { Said(it.num("from") ?: 0.0, it.num("to") ?: 0.0, it.str("text")) }
        }
    }
}

/** What it says when it stopped by itself, and what goes on from there. */
class Held(val title: String, val about: String, val go: String, val asks: Boolean, val on: () -> Unit)

/** The next one starts by itself after this many seconds on offer. */
private const val WAIT = 10.0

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
    fun leave() { f.here(); if (f.side != null) f.beside(null) else if (f.held == null && bars && s.narrow.not() && d?.on == true && f.trouble == null && view.isInTouchMode.not()) bars = false else f.close() }
    BackHandler { leave() }
    DisposableEffect(Unit) {
        val bar = screen?.window?.let { WindowCompat.getInsetsController(it, view) }
        bar?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        bar?.hide(WindowInsetsCompat.Type.systemBars())
        if (screen?.packageManager?.hasSystemFeature("android.hardware.touchscreen") == true) screen.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        onDispose { bar?.show(WindowInsetsCompat.Type.systemBars()); screen?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED }
    }
    DisposableEffect(d?.on, f.casting) { view.keepScreenOn = d?.on == true && f.casting == null; onDispose { view.keepScreenOn = false } }
    LaunchedEffect(bars, used, d?.on, d?.filling, menu, trouble, f.side) { if (f.side == null && bars && d?.on == true && !d.filling && menu == "" && trouble == null) { delay(3500); bars = false } }
    val soon = f.offer != "" && !tiny && f.held == null
    val card = soon && (f.offer == "next" || f.offer == "dozed")
    // The remote is at the line with the position, or at nothing while the bars are away.
    LaunchedEffect(bars, f.offer, d != null, f.held, f.side) { if (f.side != null) return@LaunchedEffect; if (f.held == null) delay(50); runCatching { (if (soon || f.held != null) upNext else if (bars && d != null) line else space).requestFocus() } }

    fun key(e: KeyEvent): Boolean {
        val down = e.action == KeyEvent.ACTION_DOWN
        if (down && e.repeatCount == 0) f.here()
        // Left to itself, Back would first only let go of the button the remote is at.
        if (e.keyCode == KeyEvent.KEYCODE_BACK) { if (!down && !e.isCanceled) leave(); return true }
        if (f.held != null || f.side != null) return false
        val does: (() -> Unit) = when (e.keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_SPACE, KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE -> ({ if (e.repeatCount == 0 && !(e.keyCode == KeyEvent.KEYCODE_MEDIA_PLAY && d?.on == true) && !(e.keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE && d?.on == false)) f.toggle() })
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> ({ d?.let { f.go(it.at + 30) } })
            KeyEvent.KEYCODE_MEDIA_REWIND -> ({ d?.let { f.go(it.at - 10) } })
            KeyEvent.KEYCODE_MEDIA_NEXT -> ({ if (e.repeatCount == 0) f.next() })
            KeyEvent.KEYCODE_MEDIA_STOP -> ({ f.close() })
            else -> {
                if (down) used++
                if (bars || card) return false
                // OK is for the button that's offered; left and right still go through the film.
                if (soon && (e.keyCode == KeyEvent.KEYCODE_DPAD_CENTER || e.keyCode == KeyEvent.KEYCODE_ENTER)) return false
                when (e.keyCode) {
                    KeyEvent.KEYCODE_DPAD_LEFT -> ({ d?.let { f.go(it.at - 10) } })
                    KeyEvent.KEYCODE_DPAD_RIGHT -> ({ d?.let { f.go(it.at + 10) } })
                    KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> ({ if (e.repeatCount == 0) f.toggle() })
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
            detectTapGestures(onTap = { f.here(); bars = !bars; used++ }, onDoubleTap = { p ->
                f.here()
                val by = when { p.x < size.width * .4f -> -10; p.x > size.width * .6f -> 10; else -> 0 }
                if (by == 0) { f.toggle(); bars = true } else d?.let { f.go(it.at + by) }
                used++
            })
        },
        Alignment.Center,
    ) {
        if (d != null) key(d, d.player) { val p = d.player; AndroidView(::SurfaceView, Modifier.aspectRatio(d.shape.coerceIn(.2f, 5f)), onRelease = { p.clearVideoSurfaceView(it) }) { p.setVideoSurfaceView(it) } }
        val shown = bars && !tiny && f.held == null
        f.casting?.let { t ->
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(painterResource(R.drawable.ic_cast), null, Modifier.size(48.dp), Color.White)
                Words("Playing on ${t.called}", 18.sp, FontWeight.Bold)
            }
        }
        val look = f.look; val late = look.num("late") ?: 0.0
        val said = if (d == null) "" else f.lines.filter { d.at - late >= it.from && d.at - late < it.to }.joinToString("\n") { it.text }
        val high = if (tiny) 10f else (LocalConfiguration.current.screenHeightDp * (look.num("part") ?: .042)).coerceIn(look.num("least") ?: 18.0, look.num("most") ?: 46.0).toFloat()
        if (said != "") Text(
            said, Modifier.align(Alignment.BottomCenter).padding(end = if (f.side != null && !tiny && !LocalSizes.current.narrow) 440.dp else 0.dp).padding(horizontal = 32.dp).padding(bottom = if (shown) 128.dp else if (tiny) 4.dp else 32.dp)
                .background(if (look.str("bg") == "box") Color.Black.copy(alpha = .6f) else Color.Transparent, RoundedCornerShape(8.dp)).padding(horizontal = 10.dp, vertical = 2.dp),
            if (look.str("color") == "#ffe14d") Color(0xFFFFE14D) else Color.White, high.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center,
            lineHeight = (high * 1.3f).sp, style = TextStyle(shadow = if (look.str("bg") == "box") null else Shadow(Color.Black.copy(alpha = if (look.str("bg") == "none") .55f else 1f), blurRadius = if (look.str("bg") == "none") 3f else 10f)),
        )
        if (trouble == null && !f.over && f.held == null && f.casting == null && (d == null || d.filling)) CircularProgressIndicator(color = Color.White)
        trouble?.let { Text(it, Modifier.widthIn(max = 460.dp).padding(24.dp), Color.White, 16.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center) }
        if (tiny) return@Box

        CompositionLocalProvider(LocalPage provides null) {
            AnimatedVisibility(shown || trouble != null, Modifier.matchParentSize(), enter = fadeIn(), exit = fadeOut()) {
                Box(Modifier.fillMaxSize()) {
                    Row(Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = .78f), Color.Transparent))).displayCutoutPadding().padding(16.dp, 12.dp, 16.dp, 34.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                        Round("back", "back", "Back", bare = true) { f.close() }
                        Column(Modifier.weight(1f)) { Words(f.now.str("name"), 19.sp, FontWeight.ExtraBold); Words(f.now.str("line"), 13.sp, colour = Dim) }
                        if (d != null && !f.m.tv) {
                            val act = androidx.compose.ui.platform.LocalContext.current as? MainActivity
                            if (act?.shrinks == true) Round("small", "small", "Small window", bare = true) { act.shrink() }
                            Round("cast", "cast", "Play on a TV", bare = true) { f.m.form = { OnTv(f) } }
                        }
                    }
                    if (d != null) Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = .86f)))).displayCutoutPadding().padding(24.dp, 40.dp, 24.dp, 12.dp)) {
                        Position(f, d, Modifier.focusRequester(line)) { used++ }
                        Row(Modifier.fillMaxWidth().padding(top = 4.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                            Round("less", "less", "Back 10 seconds", bare = true) { f.go(d.at - 10) }
                            Round("playing", if (d.on) "pause" else "play", if (d.on) "Pause" else "Play", size = 52.dp) { f.toggle() }
                            Round("more", "more", "On 10 seconds", bare = true) { f.go(d.at + 10) }
                            if (f.now.obj("next") != null) Round("next", "next", "Next episode", bare = true) { f.next() }
                            Spacer(Modifier.weight(1f))
                            Pick("sound", d.sounds.size > 1 || Build.VERSION.SDK_INT >= 28, menu, { menu = it }, "Sound", (if (d.sounds.size > 1) d.sounds else emptyList())
                                + if (Build.VERSION.SDK_INT < 28) emptyList() else listOf("normal" to "Normal", "night" to "Night mode: loud scenes quieter", "voices" to "Clear voices: dialogue lifted").map { (k, w) -> Triple(w, k == f.tone) { f.toned(k) } })
                            Pick("subs", f.known.isNotEmpty() || f.now.yes("findSubs"), menu, { menu = it }, "Subtitles", (listOf("" to "Off") + f.known).map { (k, w) -> Triple(w, k == f.using) { f.speaks("sub" to if (k == "") "" else w); f.read(k) } }
                                // Each press goes on to the next choice, and the menu stays.
                                + (if (f.using == "") emptyList() else listOf(-.25 to "Earlier", .25 to "Later", 0.0 to "Reset").map { (by, w) -> Triple(if (by == 0.0) "Reset the timing (${f.look.str("words").replaceFirstChar { it.lowercase() }})" else w, false) { f.looks("by" to by); menu = "subs" } })
                                + f.look.all("choices").map { c ->
                                    val all = c.all("all"); val n = all.indexOfFirst { it.str("is") == c.str("on") }
                                    Triple("${c.str("name")}: ${all.getOrNull(n).str("name")}", false) { f.looks("look" to JSONObject().put(c.str("what"), all[(n + 1) % all.size].str("is"))); menu = "subs" }
                                } + (if (f.now.yes("findSubs")) listOf(Triple("Find subtitles online…", false) { f.beside(want("tvSubs", "key" to f.now.str("key"))) }) else emptyList()))
                            if (f.party != "") Chip("party", f.party, true) { f.together() }
                            else if (f.now.str("together") != "") Round("together", "together", "Watch together", bare = true) { f.together() }
                            if (f.sleep != null || f.sleepEnd) Words(if (f.sleepEnd) "At the end" else "${((f.sleep!! - System.currentTimeMillis()).coerceAtLeast(0) + 59_999) / 60_000} min", 12.sp, FontWeight.Bold)
                            Pick("moon", true, menu, { menu = it }, "Sleep timer", listOf(Triple("Off", f.sleep == null && !f.sleepEnd) { f.sleepFor(null) })
                                + listOf(15, 30, 45, 60, 90).map { n -> Triple(if (n < 60) "$n minutes" else if (n == 60) "1 hour" else "1 hour ${n - 60} minutes", false) { f.sleepFor(n) } }
                                + Triple(if (f.now.yes("show")) "End of episode" else "End of movie", f.sleepEnd) { f.sleepAtEnd() })
                            Pick("skip", f.skips != null, menu, { menu = it }, "Intro and credits", marks(f, d))
                            Box {
                                Chip("speed", speedWords(f.speed)) { menu = "speed" }
                                Choices(menu == "speed", { menu = "" }, speeds.map { r -> Triple(speedWords(r), r == f.speed) { f.fast(r) } })
                            }
                        }
                    }
                }
            }
            AnimatedVisibility(soon, Modifier.align(Alignment.BottomEnd).padding(end = 24.dp, bottom = if (shown) 140.dp else 28.dp), enter = fadeIn() + slideInHorizontally { it / 3 }, exit = fadeOut()) {
                // It keeps saying what it said while it goes away.
                val what = remember { mutableStateOf(f.offer) }.also { if (soon) it.value = f.offer }.value
                val first = Modifier.focusRequester(upNext)
                if (what == "intro" || what == "credits") { Box(first) { Worded("skip this", "skip", if (what == "intro") "Skip intro" else "Skip credits", true) { f.here(); f.skip() } }; return@AnimatedVisibility }
                if (what == "dozed") {
                    Column(Modifier.background(Paper.copy(alpha = .96f), RoundedCornerShape(18.dp)).padding(18.dp).widthIn(max = 380.dp), Arrangement.spacedBy(8.dp)) {
                        Words("Did you doze off?", 18.sp, FontWeight.ExtraBold)
                        Text("You last pressed a button at ${f.dozed.str("text")}.", color = Dim, fontSize = 13.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Box(first) { Worded("back there", null, "Go back there", true) { f.undoze() } }
                            Worded("not", null, "Not now") { f.awake() }
                        }
                    }
                    return@AnimatedVisibility
                }
                val next = f.now.obj("next")
                val n = next ?: f.now.obj("like") ?: return@AnimatedVisibility
                Row(Modifier.background(Paper.copy(alpha = .96f), RoundedCornerShape(18.dp)).padding(12.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                    Face(n, 190.dp, false, Modifier.width(190.dp).clip(RoundedCornerShape(14.dp)))
                    Column(Modifier.widthIn(max = 260.dp)) {
                        Words(f.count, 13.sp, FontWeight.ExtraBold, Color(0xFFD9C7FF))
                        Words(n.str(if (next != null) "sub" else "name"), 15.sp, FontWeight.SemiBold, lines = 2, modifier = Modifier.padding(top = 2.dp, bottom = 10.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Box(first) { Worded("now", null, "Play now", true) { f.here(); f.next() } }
                            if (f.inCredits && !f.over) Worded("not", null, "Watch credits") { f.here(); f.credits = true } else Worded("not", null, if (f.over) "Close" else "Not now") { f.here(); if (f.over) f.close() else f.stay = true }
                        }
                    }
                }
            }
            f.side?.let { p ->
                val s = LocalSizes.current
                CompositionLocalProvider(LocalPage provides p, LocalSizes provides Sizes(true, s.card, s.poster, 18.dp)) {
                    Column(Modifier.align(Alignment.CenterEnd).fillMaxHeight().width(if (s.narrow) 380.dp else 440.dp).background(Paper.copy(alpha = .97f)).pointerInput(Unit) { detectTapGestures {} }.displayCutoutPadding().focusGroup()) {
                        Row(Modifier.fillMaxWidth().padding(18.dp, 12.dp, 10.dp, 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            Words(p.answer.str("name"), 20.sp, FontWeight.ExtraBold, modifier = Modifier.weight(1f))
                            Round("close side", "close", "Close", bare = true) { f.beside(null) }
                        }
                        val a = p.answer
                        if (a == null) Box(Modifier.fillMaxWidth().padding(40.dp), Alignment.Center) { p.trouble?.let { Text(it, color = MaterialTheme.colorScheme.error) } ?: CircularProgressIndicator() }
                        else LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(bottom = 24.dp)) { plain(f.m, a, false) }
                    }
                }
            }
            f.words?.let {
                LaunchedEffect(it) { delay(4000); f.words = null }
                Snackbar(Modifier.align(Alignment.TopCenter).padding(16.dp).widthIn(max = 480.dp)) { Text(it) }
            }
            f.held?.let { h ->
                Column(Modifier.matchParentSize().background(Color.Black.copy(alpha = .92f)).pointerInput(Unit) { detectTapGestures {} }.padding(32.dp), Arrangement.spacedBy(12.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
                    if (!h.asks) Icon(painterResource(R.drawable.ic_moon), null, Modifier.size(48.dp), Color.White)
                    Text(h.title, color = Color.White, fontSize = 26.sp, lineHeight = 32.sp, fontWeight = FontWeight.ExtraBold, textAlign = TextAlign.Center)
                    Text(h.about, color = Dim, fontSize = 15.sp, textAlign = TextAlign.Center)
                    f.dozed?.let { Text("Dozed off? You last pressed a button at ${it.str("text")}.", color = Dim, fontSize = 15.sp, textAlign = TextAlign.Center) }
                    Row(Modifier.padding(top = 10.dp), Arrangement.spacedBy(10.dp)) {
                        if (h.go != "") Box(Modifier.focusRequester(upNext)) { Worded("go on", null, h.go, true) { f.here(); h.on() } }
                        if (f.dozed != null) Worded("back there", null, "Go back there") { f.undoze() }
                        Box(if (h.go == "") Modifier.focusRequester(upNext) else Modifier) { Worded("done", null, if (h.asks) "I'm done" else "Close") { f.close() } }
                    }
                }
            }
        }
    }
}
/** What's known about its intro and credits, and marking them by hand. */
private fun marks(f: Film, d: Deck): List<Triple<String, Boolean, () -> Unit>> = buildList {
    val s = f.skips
    fun line(words: String, act: () -> Unit = {}) = add(Triple(words, false, act))
    fun said(k: String, name: String) = line(s.obj(k)?.let { "$name: ${clock(it.num("from") ?: 0.0)}–${clock(it.num("to") ?: 0.0)} · ${it.str("how")}" } ?: "$name: not found yet")
    if (f.now.yes("show")) {
        said("intro", "Intro")
        if (s.yes("canMark")) {
            line("Intro starts here") { f.mark = kotlin.math.floor(d.at) }
            f.mark?.let { from -> line("Intro ends here (from ${clock(from)})") { f.marked("tvMarkIntro", "Intro marked. “Skip intro” now shows in every episode", "from" to from, "to" to d.at) } }
            if (s.yes("myIntro")) line("Remove this intro mark") { f.marked("tvMarkIntro", "Intro mark removed") }
        }
    }
    said("credits", "Credits")
    if (s.yes("canMark")) {
        if (d.long > d.at + 5) line("Credits start here") { f.marked("tvMarkCredits", "Credits marked", "last" to d.long - d.at) }
        if (s.yes("myCredits")) line("Remove this credits mark") { f.marked("tvMarkCredits", "Credits mark removed") }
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
/** Where it is. A finger pulls it; left and right on a remote go ten seconds each and it jumps once they stop; OK pauses. */
@Composable
private fun Position(f: Film, d: Deck, modifier: Modifier, used: () -> Unit) {
    var pulled by remember(d) { mutableStateOf<Float?>(null) }
    var on by remember { mutableStateOf(false) }
    var byKeys by remember(d) { mutableIntStateOf(0) }
    if (byKeys > 0) LaunchedEffect(byKeys) { delay(500); pulled?.let { f.go(it.toDouble()) }; pulled = null; byKeys = 0 }
    var room by remember { mutableIntStateOf(0) }
    val long = d.long.toFloat().coerceAtLeast(1f)
    val at = pulled ?: d.at.toFloat()
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Words(clock(at.toDouble()), 13.sp, FontWeight.SemiBold)
        Box(
            modifier.weight(1f).height(36.dp).onFocusChanged { on = it.isFocused }.onPreviewKeyEvent { e ->
                val k = e.nativeKeyEvent
                val does: () -> Unit = when (k.keyCode) {
                    KeyEvent.KEYCODE_DPAD_LEFT -> ({ pulled = ((pulled ?: d.at.toFloat()) - 10).coerceAtLeast(0f); byKeys++ })
                    KeyEvent.KEYCODE_DPAD_RIGHT -> ({ pulled = ((pulled ?: d.at.toFloat()) + 10).coerceAtMost(d.long.toFloat()); byKeys++ })
                    KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> ({ if (k.repeatCount == 0) { pulled?.let { f.go(it.toDouble()) }; pulled = null; byKeys = 0; f.toggle() } })
                    else -> return@onPreviewKeyEvent false
                }
                if (k.action == KeyEvent.ACTION_DOWN) { does(); used() }
                true
            }.focusable().pointerInput(d) {
                awaitPointerEventScope {
                    while (true) {
                        val c = awaitPointerEvent().changes.first()
                        val to = (c.position.x / size.width).coerceIn(0f, 1f) * d.long.toFloat()
                        if (c.pressed) { pulled = to; used() } else if (pulled != null) { f.go(to.toDouble()); pulled = null }
                        c.consume()
                    }
                }
            }.semantics { contentDescription = "Position" }.onSizeChanged { room = it.width }, Alignment.CenterStart,
        ) {
            val of = (at / long).coerceIn(0f, 1f)
            Box(Modifier.fillMaxWidth().height(if (on) 6.dp else 4.dp).background(Color.White.copy(alpha = .28f), CircleShape)) { Box(Modifier.fillMaxHeight().fillMaxWidth(of).background(Warm, CircleShape)) }
            Row(Modifier.fillMaxWidth()) { if (of > 0f) Spacer(Modifier.weight(of)); Box(Modifier.size(if (on) 18.dp else 13.dp).background(Color.White, CircleShape)); if (of < 1f) Spacer(Modifier.weight(1 - of)) }
            if (pulled != null) Peek(f, at, (of * room).toInt(), room)
        }
        Words("-" + clock(long - at.toDouble()), 13.sp, FontWeight.SemiBold)
    }
}
/** What the film shows at that place, over the bar. */
@Composable
private fun Peek(f: Film, at: Float, x: Int, room: Int) {
    val t = f.now.obj("tile") ?: return
    fun n(k: String) = (t.num(k) ?: 1.0).coerceAtLeast(1.0)
    val (wide, high) = n("wide").toInt() to n("high").toInt()
    val which = Math.round(at / n("every")).toInt().coerceIn(0, n("n").toInt() - 1)
    val cols = n("cols").toInt()
    val each = cols * n("rows").toInt()
    val key = f.now.words("sheets").getOrNull(which / each) ?: return
    val sheet by produceState<Bitmap?>(null, key) { value = Pictures.get("art:$key", 4000) }
    val here = which % each
    Box(Modifier.layout { m, c ->
        val p = m.measure(Constraints())
        layout(0, 0) { p.place((x - p.width / 2).coerceIn(0, maxOf(0, room - p.width)), -p.height - 22.dp.roundToPx()) }
    }) {
        val shape = RoundedCornerShape(8.dp)
        Canvas(Modifier.width(200.dp).aspectRatio(wide / high.toFloat()).clip(shape).background(Color.Black).border(2.dp, Color.White, shape)) {
            sheet?.let { drawImage(it.asImageBitmap(), IntOffset(here % cols * wide, here / cols * high), IntSize(wide, high), dstSize = IntSize(size.width.toInt(), size.height.toInt())) }
        }
    }
}
