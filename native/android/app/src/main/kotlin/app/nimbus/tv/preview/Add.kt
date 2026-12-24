package app.nimbus.tv.preview

import android.app.*
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.nimbus.tv.core.Engine
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

// Adding videos from this device: the page, the pictures (Android makes those itself), and going on in the background.

internal fun LazyListScope.adding(m: Model, a: JSONObject) {
    val d = a.obj("draft")
    val movies = d.str("cat") == "movies"
    if (d != null) {
        item("add top") {
            val show = d.str("show")
            Slab(null, if (movies) "Ready to add" else show.ifEmpty { "No show name yet" }, listOf(if (movies) "Check the names first: they say where each one goes." else "The show these episodes are from")) {
                Small("card 0", d.str("button"), true) { m.adds("tvAddStart") }
                if (!movies) Small("add rename", "Rename…") { m.form = { AddedForm(m, null, listOf(Triple("title", "Show name", show))) } }
                Small("add cancel", "Cancel") { m.act("tvAddForget") }
            }
        }
        d.all("items").forEachIndexed { n, i ->
            item("add item $n") {
                fun whole(k: String) = i.num(k)?.toInt()?.toString() ?: ""
                Slab(null, i.str("what"), listOf(listOf(i.str("file"), i.str("subs")).filter { it != "" }.joinToString(" · "), "→ ${i.str("where")}")) {
                    Small("change $n", "Change…") { m.form = { AddedForm(m, n, if (movies) listOf(Triple("title", "Title", i.str("title")), Triple("year", "Year", whole("year"))) else listOf(Triple("season", "Season", whole("season")), Triple("episode", "Episode", whole("episode")))) } }
                    Small("leave $n", "Leave out") { m.act("tvAddLeave", "i" to n) }
                }
            }
        }
    } else a.all("cats").forEachIndexed { n, c ->
        item("add ${c.str("id")}") {
            val pick = picker(m, c.str("id"))
            Slab({ Icon(painterResource(icon(when (c.str("id")) { "series" -> "shows"; else -> c.str("id") })), null, Modifier.size(30.dp), Color.White) }, c.str("name"), listOf(c.str("about"))) { Small("card $n", "Choose videos…", n == 0, act = pick); Small("from $n", "From Telegram…") { m.open(want("tvFrom", "cat" to c.str("id"))) } }
        }
    }
    if (a.all("jobs").isEmpty()) return
    item("adding") {
        Row(Modifier.padding(LocalSizes.current.side, 18.dp, LocalSizes.current.side, 8.dp).fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            Words("Adding", 20.sp, FontWeight.ExtraBold)
            if (a.yes("over")) Small("clear", "Clear finished") { m.act("tvAddClear") }
        }
    }
    a.all("jobs").forEach { j ->
        val id = j.num("id")?.toLong() ?: 0
        item("job $id") {
            Column {
                Slab({ Icon(painterResource(icon(if (j.yes("done")) "done" else if (j.yes("failed")) "info" else "add")), null, Modifier.size(24.dp), Color.White) }, j.str("name"), listOf(j.str("words"), j.str("note"))) {
                    if (j.yes("again")) Small("again $id", "Try again") { m.adds("tvAddAgain", "id" to id) }
                    if (!j.yes("done") && !j.yes("failed")) Small("stop $id", "Stop") { m.act("tvAddStop", "id" to id) }
                }
                j.num("part")?.let { Far(it, Modifier.padding(horizontal = LocalSizes.current.side)) }
            }
        }
    }
}

@Composable
private fun AddedForm(m: Model, i: Int?, fields: List<Triple<String, String, String>>) {
    val now = remember { mutableStateMapOf(*fields.map { it.first to it.third }.toTypedArray()) }
    Form(m, if (i == null) "What's the show called?" else "What is it?", "Save", save = {
        val set = JSONObject()
        now.forEach { (k, v) -> set.put(k, if (k == "title") v.trim() else v.trim().toLongOrNull() ?: JSONObject.NULL) }
        m.did("tvAddEdit", "i" to i, "set" to set)
    }) { fields.forEach { (k, name, _) -> Field(now[k] ?: "", name, digits = k != "title", secret = false) { now[k] = it } } }
}

@Composable
private fun picker(m: Model, cat: String): () -> Unit {
    val c = LocalContext.current
    val say = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { all ->
        if (all.isEmpty()) return@rememberLauncherForActivityResult
        m.picked(cat, all)
        // For what it says while it goes on in the background; it also goes on without.
        if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) say.launch(android.Manifest.permission.POST_NOTIFICATIONS)
    }
    return {
        // Many file apps don't know what an MKV or a subtitle file is: everything can be picked, and the engine looks at the names.
        try { pick.launch(arrayOf("video/*", "application/octet-stream", "application/x-subrip", "text/*", "application/x-matroska")) }
        catch (e: ActivityNotFoundException) { m.said = "This device has no app for choosing files" }
    }
}

/** Opens what was picked, and has a first look: how long it is, how large, and a picture. */
internal fun opened(c: Context, all: List<Uri>): JSONArray {
    val out = JSONArray()
    val folder = File(c.cacheDir, "picked").apply { mkdirs() }
    val now = System.currentTimeMillis()
    folder.listFiles()?.filter { now - it.lastModified() > 86_400_000 }?.forEach { it.delete() }
    all.forEachIndexed { n, uri ->
        val name = runCatching { c.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } }.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/') ?: return@forEachIndexed
        val file = runCatching { c.contentResolver.openFileDescriptor(uri, "r") }.getOrNull() ?: return@forEachIndexed
        val one = JSONObject().put("name", name)
        if (!Regex("(?i).*\\.(srt|vtt|ass|ssa)").matches(name)) looking({ it.setDataSource(file.fileDescriptor) }) { r, look ->
            one.put("video", JSONArray(listOf(look.wide, look.high, look.long)))
            best(r, look, listOf(.12, .2, .3, .45), 480)?.let { p -> File(folder, "$now-$n.jpg").let { f -> save(p, f, 82); one.put("thumb", f.path) } }
        }
        out.put(one.put("fd", file.detachFd()))
    }
    return out
}

private class Look(val long: Double, val wide: Int, val high: Int)
private fun MediaMetadataRetriever.n(k: Int) = extractMetadata(k)?.toDoubleOrNull() ?: 0.0
private inline fun <T> looking(open: (MediaMetadataRetriever) -> Unit, then: (MediaMetadataRetriever, Look) -> T): T? {
    val r = MediaMetadataRetriever()
    return try {
        open(r)
        val (w, h) = r.n(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH).toInt() to r.n(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT).toInt()
        val turned = r.n(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION).toInt() % 180 != 0
        val look = Look(r.n(MediaMetadataRetriever.METADATA_KEY_DURATION) / 1000, if (turned) h else w, if (turned) w else h)
        if (look.long > 0 && look.wide > 0 && look.high > 0) then(r, look) else null
    } catch (e: Exception) { null } finally { runCatching { r.release() } }
}
/** The picture at [at] seconds, [wide] pixels wide. [near]: the closest one that's quick to get will do. */
private fun frame(r: MediaMetadataRetriever, l: Look, at: Double, wide: Int, near: Boolean = false): Bitmap? {
    val high = maxOf(2, wide * l.high / l.wide)
    val (us, how) = (at.coerceIn(0.0, maxOf(0.0, l.long - .1)) * 1e6).toLong() to if (near) MediaMetadataRetriever.OPTION_CLOSEST_SYNC else MediaMetadataRetriever.OPTION_CLOSEST
    val p = runCatching { if (Build.VERSION.SDK_INT >= 27) r.getScaledFrameAtTime(us, how, wide, high) else r.getFrameAtTime(us, how) }.getOrNull() ?: return null
    return if (p.width == wide && p.height == high) p else Bitmap.createScaledBitmap(p, wide, high, true)
}
/** Mostly black or mostly white ones (fades, credits) don't show what a film is. */
private fun interesting(p: Bitmap): Boolean {
    val s = Bitmap.createScaledBitmap(p, 32, 18, true).copy(Bitmap.Config.ARGB_8888, false)
    val px = IntArray(32 * 18).also { s.getPixels(it, 0, 32, 0, 0, 32, 18) }.map { .2126 * (it shr 16 and 255) + .7152 * (it shr 8 and 255) + .0722 * (it and 255) }
    val mean = px.average()
    return mean > 24 && mean < 235 && kotlin.math.sqrt(maxOf(0.0, px.sumOf { it * it } / px.size - mean * mean)) > 12
}
private fun best(r: MediaMetadataRetriever, l: Look, parts: List<Double>, wide: Int): Bitmap? {
    var first: Bitmap? = null
    for (f in parts) {
        val p = frame(r, l, maxOf(.5, l.long * f), wide) ?: continue
        if (interesting(p)) return p
        first = first ?: p
    }
    return first
}
private fun save(p: Bitmap, to: File, quality: Int) = to.outputStream().use { p.compress(Bitmap.CompressFormat.JPEG, quality, it) }

/** Pictures for the next video that came without any, from Telegram: about sixty small ones too, for finding a place in it. */
internal suspend fun makeLooks(c: Context, busy: () -> Boolean): Boolean {
    val next = Engine.ask("tvLookNext") as? JSONObject ?: return false
    val url = (Engine.ask("stream", "key" to next.str("key")) as JSONObject).str("url")
    val folder = File(c.cacheDir, "looks").apply { deleteRecursively(); mkdirs() }
    var left = false
    val made = withContext(Dispatchers.IO) {
        looking({ it.setDataSource(url, emptyMap()) }) { r, l ->
            val (thumb, wide) = File(folder, "thumb.jpg") to File(folder, "wide.jpg")
            save(best(r, l, listOf(.12, .2, .3, .45), 480) ?: return@looking null, thumb, 82)
            save(best(r, l, listOf(.33, .5, .25, .6), 1280) ?: return@looking null, wide, 80)
            val every = Math.round(maxOf(10.0, l.long / 60) * 10) / 10.0
            val n = (l.long / every).toInt() + 1
            val high = maxOf(2, 240 * l.high / l.wide)
            val sheets = JSONArray()
            var last: Bitmap? = null
            for (from in 0 until n step 100) {
                val here = minOf(100, n - from)
                val sheet = Bitmap.createBitmap(240 * minOf(10, here), high * ((here + 9) / 10), Bitmap.Config.ARGB_8888)
                val on = Canvas(sheet)
                for (k in 0 until here) {
                    if (busy()) { left = true; return@looking null }
                    last = frame(r, l, (from + k) * every, 240, true) ?: last
                    last?.let { on.drawBitmap(it, 240f * (k % 10), high * (k / 10).toFloat(), null) }
                }
                val f = File(folder, "sheet${from / 100}.jpg")
                save(sheet, f, 60)
                sheets.put(f.path)
            }
            arrayOf("thumb" to thumb.path, "backdrop" to wide.path, "sheets" to sheets, "tile" to JSONArray(listOf(240, high, 10, 10, every, n)))
        }
    }
    // Something started playing: again another time.
    if (!left) Engine.ask("tvLooked", "id" to next.str("id"), "key" to next.str("key"), *(made ?: emptyArray()))
    folder.deleteRecursively()
    return !left
}

/** Keeps adding while another app is in front, or the screen is off. Android wants a notification for that. */
class Adding : Service() {
    private val scope = MainScope()
    private var awake: PowerManager.WakeLock? = null
    override fun onBind(i: Intent?) = null
    override fun onStartCommand(i: Intent?, flags: Int, id: Int): Int {
        val all = getSystemService(NotificationManager::class.java)
        try {
            all.createNotificationChannel(NotificationChannel("adding", "Adding videos", NotificationManager.IMPORTANCE_LOW))
            if (Build.VERSION.SDK_INT >= 29) startForeground(1, notice("Adding videos", null), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC) else startForeground(1, notice("Adding videos", null))
        } catch (e: RuntimeException) { stopSelf(); return START_NOT_STICKY }
        scope.coroutineContext.cancelChildren()
        scope.launch {
            var seen = ""
            while (true) {
                val job = runCatching { Engine.ask("tvAddPage") as JSONObject }.getOrNull()?.all("jobs")?.firstOrNull { !it.yes("done") && !it.yes("failed") } ?: break
                val now = job.str("name") + job.str("words")
                // Stuck for ten minutes: then the device may sleep.
                if (now != seen) {
                    seen = now
                    awake = awake ?: getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "nimbustv:adding").apply { setReferenceCounted(false) }
                    awake?.acquire(600_000)
                    all.notify(1, notice("${job.str("words")}: ${job.str("name")}", job.num("part")))
                }
                delay(1000)
            }
            stopSelf()
        }
        return START_NOT_STICKY
    }
    private fun notice(words: String, far: Double?) = Notification.Builder(this, "adding").setSmallIcon(R.drawable.ic_add).setContentTitle(words).setOnlyAlertOnce(true).setOngoing(true).setProgress(100, ((far ?: 0.0) * 100).toInt(), far == null)
        .setContentIntent(PendingIntent.getActivity(this, 1, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)).build()
    /** Android 15 gives this kind of work six hours a day, and calls this then. It overrides nothing in the version this is built with. */
    @Suppress("unused") fun onTimeout(id: Int, type: Int) = stopSelf()
    override fun onDestroy() { scope.cancel(); awake?.takeIf { it.isHeld }?.release(); super.onDestroy() }
}
