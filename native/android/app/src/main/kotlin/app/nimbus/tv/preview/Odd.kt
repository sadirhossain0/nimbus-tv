package app.nimbus.tv.preview

import androidx.core.content.ContextCompat
import android.app.*
import android.content.*
import android.content.pm.ServiceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Looper
import android.os.PowerManager
import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.annotation.OptIn
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.media3.common.*
import androidx.media3.common.util.UnstableApi
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.delay
import org.videolan.libvlc.LibVLC
import org.videolan.libvlc.Media
import org.videolan.libvlc.MediaPlayer
import org.videolan.libvlc.RendererDiscoverer
import org.videolan.libvlc.RendererItem
import java.util.Locale

// The app's own video engine (libVLC, as in the app people use now): films this device's decoders can't show, and films on a TV.

val RendererItem.called: String get() = displayName?.takeIf { it != "" } ?: name

/** To everything else it's a player like Android's own. Subtitles aren't its business: they're drawn over the film. */
@OptIn(UnstableApi::class)
class Odd(app: Application, url: String, private val item: MediaItem, from: Double, private var speed: Float, private val to: RendererItem?, private val heard: () -> Unit) : SimpleBasePlayer(Looper.getMainLooper()) {
    private val audio = app.getSystemService(AudioManager::class.java)
    /** Its sound, for night mode. */
    val session: Int = audio.generateAudioSessionId()
    private val own = to == null
    private val vlc = if (own) LibVLC(app, arrayListOf("--aout=audiotrack", "--audiotrack-session-id=$session") + quiet) else Tvs.vlc(app)
    private val mp = MediaPlayer(vlc)
    private var state = STATE_BUFFERING
    private var wants = false
    private var begun = false
    private var gone = false
    private var pos = (from * 1000).toLong()
    private var long = 0L
    private var size = VideoSize.UNKNOWN
    private var wrong: PlaybackException? = null

    // Someone else's sound, a call, or the headphones pulled out.
    private val others = AudioManager.OnAudioFocusChangeListener { if (it == AudioManager.AUDIOFOCUS_LOSS || it == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) pause() }
    private val focus = if (Build.VERSION.SDK_INT < 26) null else AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_MEDIA).setContentType(android.media.AudioAttributes.CONTENT_TYPE_MOVIE).build())
        .setOnAudioFocusChangeListener(others).build()
    private val app: Context = app
    private val noisy = object : BroadcastReceiver() { override fun onReceive(c: Context?, i: Intent?) = pause() }

    init {
        android.util.Log.i("nimbus", "The app's own player: ${to?.called ?: "here"}")
        if (own) app.registerReceiver(noisy, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)) else mp.setRenderer(to)
        mp.setEventListener(::happened)
        val m = Media(vlc, Uri.parse(url))
        // The device's decoder where it can, its own otherwise.
        m.setHWDecoderEnabled(true, false)
        if (pos > 0) m.addOption(":start-time=${pos / 1000.0}")
        mp.media = m
        m.release()
        mp.rate = speed
    }
    private fun happened(e: MediaPlayer.Event) {
        if (gone) return
        when (e.type) {
            MediaPlayer.Event.Buffering -> if (state != STATE_ENDED) state = if (e.buffering < 100f) STATE_BUFFERING else STATE_READY
            // Told to wait before it had begun, it doesn't listen: it's told again.
            MediaPlayer.Event.Playing -> { state = STATE_READY; if (!wants) mp.pause(); heard() }
            MediaPlayer.Event.LengthChanged -> long = e.lengthChanged
            MediaPlayer.Event.TimeChanged -> { pos = e.timeChanged; if (state == STATE_BUFFERING) state = STATE_READY; listen() }
            MediaPlayer.Event.ESAdded, MediaPlayer.Event.ESSelected, MediaPlayer.Event.ESDeleted -> { heard(); return }
            MediaPlayer.Event.Vout -> { android.util.Log.i("nimbus", "Pictures on the screen: ${e.voutCount}"); return }
            MediaPlayer.Event.EndReached -> { state = STATE_ENDED; if (long > 0) pos = long }
            MediaPlayer.Event.EncounteredError -> wrong = PlaybackException("The film can't be read", null, PlaybackException.ERROR_CODE_DECODING_FAILED)
            else -> return
        }
        invalidateState()
    }
    private var listened = 0L
    private var known: List<Pair<String, Boolean>>? = null
    /** Its list of sounds can come later than what says there's a new one: it's looked at again while the film plays. */
    private fun listen() {
        val now = android.os.SystemClock.elapsedRealtime()
        if (now - listened < 2000) return
        listened = now
        val all = tracks().map { it.name to it.on }
        if (all == known) return
        known = all
        android.util.Log.i("nimbus", "Its sounds: $all")
        heard()
    }
    override fun getState(): State = State.Builder().setAvailableCommands(can)
        .setPlayWhenReady(wants, PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST).setPlaybackState(if (wrong != null) STATE_IDLE else state).setPlayerError(wrong)
        .setPlaybackParameters(PlaybackParameters(speed)).setVideoSize(size)
        .setPlaylist(listOf(MediaItemData.Builder("film").setMediaItem(item).setMediaMetadata(item.mediaMetadata).setDurationUs(if (long > 0) long * 1000 else C.TIME_UNSET).setIsSeekable(true).build()))
        .setContentPositionMs { pos }.build()

    /** The first time only once there's something to draw on; a TV draws by itself. */
    private fun begin() { if (!begun && wants && (!own || mp.vlcVout.areViewsAttached())) { begun = true; mp.play() } }
    private fun afresh(at: Long) { state = STATE_BUFFERING; mp.stop(); mp.play(); mp.time = at }
    override fun handleSetPlayWhenReady(on: Boolean): ListenableFuture<*> {
        wants = on
        if (on && own) { if (Build.VERSION.SDK_INT >= 26) audio.requestAudioFocus(focus!!) else @Suppress("DEPRECATION") audio.requestAudioFocus(others, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN) }
        if (on && state == STATE_ENDED) { pos = 0; afresh(0) } else if (!begun) begin() else if (on) mp.play() else mp.pause()
        return done()
    }
    override fun handleSeek(n: Int, to: Long, how: Int): ListenableFuture<*> {
        pos = if (to == C.TIME_UNSET) 0 else to
        if (state == STATE_ENDED) afresh(pos) else mp.time = pos
        return done()
    }
    override fun handleSetPlaybackParameters(p: PlaybackParameters): ListenableFuture<*> { speed = p.speed; mp.rate = speed; return done() }

    private var on: SurfaceView? = null
    private val surface = object : SurfaceHolder.Callback {
        override fun surfaceCreated(h: SurfaceHolder) {}
        override fun surfaceChanged(h: SurfaceHolder, format: Int, wide: Int, high: Int) {
            if (gone || wide == 0) return
            // Another app was in front: what it drew on was taken away, and it lost its picture with it.
            if (!mp.vlcVout.areViewsAttached()) { attach(); if (begun) mp.setVideoTrackEnabled(true) }
            mp.vlcVout.setWindowSize(wide, high)
            begin()
        }
        override fun surfaceDestroyed(h: SurfaceHolder) {}
    }
    private fun attach() {
        val v = on ?: return
        mp.vlcVout.setVideoView(v)
        mp.vlcVout.attachViews { _, _, _, wide, high, a, b ->
            if (gone || wide <= 0 || high <= 0) return@attachViews
            if (size == VideoSize.UNKNOWN) android.util.Log.i("nimbus", "The film is $wide x $high")
            size = VideoSize(wide, high, if (a > 0 && b > 0) a.toFloat() / b else 1f)
            invalidateState()
        }
    }
    override fun handleSetVideoOutput(o: Any): ListenableFuture<*> {
        val v = o as? SurfaceView ?: return done()
        if (v === on) return done()
        handleClearVideoOutput(null)
        on = v
        attach()
        v.holder.addCallback(surface)
        if (v.width > 0) mp.vlcVout.setWindowSize(v.width, v.height)
        begin()
        return done()
    }
    override fun handleClearVideoOutput(o: Any?): ListenableFuture<*> {
        on?.holder?.removeCallback(surface)
        on = null
        if (!gone) mp.vlcVout.detachViews()
        return done()
    }
    override fun handleRelease(): ListenableFuture<*> {
        if (gone) return done()
        handleClearVideoOutput(null)
        gone = true
        mp.setEventListener(null)
        if (own) { if (Build.VERSION.SDK_INT >= 26) audio.abandonAudioFocusRequest(focus!!) else @Suppress("DEPRECATION") audio.abandonAudioFocus(others); app.unregisterReceiver(noisy) }
        // Stopping can take a while.
        Thread { runCatching { mp.stop(); mp.release(); if (own) vlc.release() } }.start()
        return done()
    }
    /** "Track 2 - [French]" is French to everyone. */
    fun tracks(): List<Track> {
        if (gone) return emptyList()
        val now = mp.audioTrack
        return mp.audioTracks.orEmpty().filter { it.id >= 0 }.mapIndexed { n, t ->
            val word = Regex("\\[([^\\]]+)\\]").find(t.name ?: "")?.groupValues?.get(1)?.trim() ?: ""
            val name = (t.name ?: "").replace(Regex("^Track \\d+\\s*-?\\s*"), "").replace(Regex("[\\[\\]]"), "").trim()
            Track(name.ifEmpty { "Track ${n + 1}" }, Locale.getISOLanguages().firstOrNull { it.equals(word, true) || Locale(it).getDisplayLanguage(Locale.ENGLISH).equals(word, true) } ?: "", t.id == now) { mp.audioTrack = t.id; heard() }
        }
    }
    companion object {
        val quiet = listOf("--no-spu", "--no-sub-autodetect-file", "--network-caching=4000", "--http-reconnect", "--no-stats", "--no-lua")
        private val can = Player.Commands.Builder().addAll(COMMAND_PLAY_PAUSE, COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM, COMMAND_SEEK_TO_DEFAULT_POSITION, COMMAND_SEEK_BACK, COMMAND_SEEK_FORWARD, COMMAND_SET_SPEED_AND_PITCH, COMMAND_SET_VIDEO_SURFACE,
            COMMAND_GET_CURRENT_MEDIA_ITEM, COMMAND_GET_TIMELINE, COMMAND_GET_METADATA, COMMAND_RELEASE).build()
        private fun done(): ListenableFuture<*> = Futures.immediateVoidFuture()
    }
}

/** The Chromecasts and Google TVs on this Wi-Fi, looked for while the list is open. */
class Tvs(private val app: Application) {
    val all = mutableStateListOf<RendererItem>()
    private var looking = emptyList<RendererDiscoverer>()
    private var lock: WifiManager.MulticastLock? = null
    fun look(on: Boolean) {
        if (on == (lock != null)) return
        if (!on) {
            // The ones that were found stay: a TV belongs to the engine that found it.
            looking.forEach { runCatching { it.stop(); it.release() } }
            looking = emptyList()
            runCatching { lock?.release() }
            lock = null
            return
        }
        // Many phones don't hear such answers otherwise.
        lock = app.getSystemService(WifiManager::class.java).createMulticastLock("nimbustv").apply { setReferenceCounted(false); runCatching { acquire() } }
        looking = runCatching { RendererDiscoverer.list(vlc(app)).orEmpty().map { d ->
            RendererDiscoverer(vlc(app), d.name).apply { setEventListener(::found); start() }
        } }.getOrElse { emptyList() }
    }
    private fun found(e: RendererDiscoverer.Event) {
        val r = e.item ?: return
        if (e.type == RendererDiscoverer.Event.ItemAdded) { if (all.none { it.name == r.name } && r.retain()) all.add(r) }
        else if (e.type == RendererDiscoverer.Event.ItemDeleted) all.firstOrNull { it.name == r.name }?.let { all.remove(it) }
    }
    companion object {
        private var made: LibVLC? = null
        fun vlc(app: Application) = made ?: LibVLC(app, Odd.quiet).also { made = it }
    }
}

/** "Play on a TV", over the film. */
@Composable
fun OnTv(f: Film) {
    val m = f.m
    var waited by remember { mutableStateOf(false) }
    DisposableEffect(Unit) { f.tvs.look(true); onDispose { f.tvs.look(false) } }
    LaunchedEffect(Unit) { delay(8000); waited = true }
    val others = f.tvs.all.filter { it.name != f.casting?.name }
    AlertDialog(
        { m.form = null }, { TextButton({ m.form = null }) { Text("Close") } }, title = { Text("Play on a TV") },
        dismissButton = f.casting?.let { { TextButton({ m.form = null; f.stopCasting() }) { Text("Stop casting") } } },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                f.casting?.let { Words("Playing on ${it.called}") }
                others.forEach { r ->
                    TextButton({ m.form = null; f.castTo(r) }, Modifier.fillMaxWidth()) { Icon(painterResource(R.drawable.ic_tv), null); Spacer(Modifier.width(12.dp)); Text(r.called, Modifier.weight(1f), fontSize = 16.sp) }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    val none = waited && f.tvs.all.isEmpty()
                    if (!none) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                    Text(if (none) "No Chromecast or Google TV found. Check that your phone and the TV are on the same Wi-Fi, and that the TV is on." else if (f.tvs.all.isEmpty()) "Looking for Chromecasts and Google TVs on your Wi-Fi…" else "Still looking…", color = Dim, fontSize = 14.sp)
                }
                Text("Your phone sends the film to the TV, so keep it on the same Wi-Fi; it can be locked. Films the TV can't play are converted on the way, which uses more battery. Subtitles don't show on the TV yet.", color = Dim, fontSize = 13.sp)
            }
        },
    )
}

/** Keeps the film going to the TV with the phone locked: it still comes from Telegram through here. */
class Casting : Service() {
    private var awake: PowerManager.WakeLock? = null
    private var wifi: WifiManager.WifiLock? = null
    override fun onBind(i: Intent?) = null
    override fun onStartCommand(i: Intent?, flags: Int, id: Int): Int {
        if (i?.action == STOP) { onStop?.invoke(); stopSelf(); return START_NOT_STICKY }
        val all = getSystemService(NotificationManager::class.java)
        try {
            kindOfNotice(this, "casting", "Casting", NotificationManager.IMPORTANCE_LOW)
            val n = notice(i?.getStringExtra("to") ?: "your TV")
            if (Build.VERSION.SDK_INT >= 29) startForeground(2, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK) else startForeground(2, n)
        } catch (e: RuntimeException) { stopSelf(); return START_NOT_STICKY }
        // A long film, at most.
        awake = awake ?: getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "nimbustv:casting").apply { setReferenceCounted(false); acquire(6 * 3600_000L) }
        @Suppress("DEPRECATION")
        wifi = wifi ?: runCatching { applicationContext.getSystemService(WifiManager::class.java).createWifiLock(if (Build.VERSION.SDK_INT >= 29) WifiManager.WIFI_MODE_FULL_LOW_LATENCY else WifiManager.WIFI_MODE_FULL_HIGH_PERF, "nimbustv:casting").apply { setReferenceCounted(false); acquire() } }.getOrNull()
        return START_NOT_STICKY
    }
    private fun notice(to: String): Notification {
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return noticeOf(this, "casting").setSmallIcon(R.drawable.ic_cast).setContentTitle("Casting to $to").setContentText("The film goes on while your phone is locked.").setOngoing(true)
            .setContentIntent(PendingIntent.getActivity(this, 2, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flags))
            .addAction(Notification.Action.Builder(null, "Stop casting", PendingIntent.getService(this, 3, Intent(this, Casting::class.java).setAction(STOP), flags)).build())
            .apply { if (Build.VERSION.SDK_INT >= 31) setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE) }.build()
    }
    override fun onDestroy() { awake?.takeIf { it.isHeld }?.release(); wifi?.takeIf { it.isHeld }?.release(); super.onDestroy() }
    companion object {
        private const val STOP = "stop"
        private var onStop: (() -> Unit)? = null
        fun start(app: Application, to: String, stop: () -> Unit) { onStop = stop; runCatching { ContextCompat.startForegroundService(app, Intent(app, Casting::class.java).putExtra("to", to)) } }
        fun stop(app: Application) { onStop = null; app.stopService(Intent(app, Casting::class.java)) }
    }
}
