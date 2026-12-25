package app.nimbus.tv.preview

import android.os.Build
import android.annotation.SuppressLint
import android.app.Activity
import android.app.Application
import android.content.ActivityNotFoundException
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.media.tv.TvContract.WatchNextPrograms as Row
import android.speech.RecognizerIntent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import org.json.JSONArray
import org.json.JSONObject

// What this app shares with the device around it: searching by voice, and "Play next" on the home screen of Android TV.

private fun listen() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_WEB_SEARCH)
    .putExtra(RecognizerIntent.EXTRA_PROMPT, "Say a title, actor or genre").putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
fun canListen(c: Context) = listen().resolveActivity(c.packageManager) != null

/** The device's own "Listening…"; the microphone is its business, not this app's. */
@Composable
fun Listens(m: Model) {
    val ear = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val said = r.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()?.trim() ?: ""
        if (said != "") m.search(said)
        else when (r.resultCode) {
            Activity.RESULT_CANCELED -> {}
            RecognizerIntent.RESULT_NETWORK_ERROR -> m.said = "Searching by voice needs an internet connection."
            else -> m.said = "Didn't catch that. Try again."
        }
    }
    LaunchedEffect(m.listening) {
        if (m.listening == m.listened) return@LaunchedEffect
        m.listened = m.listening
        try { ear.launch(listen()) } catch (e: ActivityNotFoundException) { }
    }
}

/** Makes the row the same as [all]. What someone took off it comes back only once they watch it again. */
@SuppressLint("RestrictedApi")
fun showNext(app: Application, all: JSONArray) {
    if (Build.VERSION.SDK_INT < 26) return
    val to = app.contentResolver
    val have = HashMap<String, Triple<Long, Boolean, Long>>()
    to.query(Row.CONTENT_URI, arrayOf(Row._ID, Row.COLUMN_INTERNAL_PROVIDER_ID, Row.COLUMN_BROWSABLE, Row.COLUMN_LAST_ENGAGEMENT_TIME_UTC_MILLIS), null, null, null)?.use { c ->
        while (c.moveToNext()) c.getString(1)?.let { have[it] = Triple(c.getLong(0), c.getInt(2) != 0, c.getLong(3)) }
    }
    fun at(id: Long) = ContentUris.withAppendedId(Row.CONTENT_URI, id)
    val keep = HashSet<String>()
    for (x in all.any().filterIsInstance<JSONObject>()) {
        val id = x.str("id")
        keep += id
        var old = have[id]
        if (old != null && !old.second) {
            if (x.optLong("seen") <= old.third) continue
            to.delete(at(old.first), null, null)
            old = null
        }
        if (old != null) to.update(at(old.first), values(app, x), null, null) else to.insert(Row.CONTENT_URI, values(app, x))
    }
    have.filter { (id, h) -> id !in keep && h.second }.forEach { to.delete(at(it.value.first), null, null) }
}
private fun values(app: Application, x: JSONObject) = ContentValues().apply {
    val show = x.yes("show")
    put(Row.COLUMN_TYPE, if (show) Row.TYPE_TV_EPISODE else Row.TYPE_MOVIE)
    put(Row.COLUMN_WATCH_NEXT_TYPE, if (x.yes("next")) Row.WATCH_NEXT_TYPE_NEXT else Row.WATCH_NEXT_TYPE_CONTINUE)
    put(Row.COLUMN_TITLE, x.str("title"))
    if (show) {
        put(Row.COLUMN_EPISODE_TITLE, x.str("episode"))
        x.num("s")?.let { put(Row.COLUMN_SEASON_DISPLAY_NUMBER, "${it.toInt()}") }
        x.num("e")?.let { put(Row.COLUMN_EPISODE_DISPLAY_NUMBER, "${it.toInt()}") }
    }
    if (x.str("picture") != "") {
        put(Row.COLUMN_POSTER_ART_URI, x.str("picture"))
        put(Row.COLUMN_POSTER_ART_ASPECT_RATIO, if (x.yes("wide")) Row.ASPECT_RATIO_16_9 else Row.ASPECT_RATIO_2_3)
    }
    if (x.optLong("of") > 0) { put(Row.COLUMN_LAST_PLAYBACK_POSITION_MILLIS, x.optLong("at").toInt()); put(Row.COLUMN_DURATION_MILLIS, x.optLong("of").toInt()) }
    put(Row.COLUMN_LAST_ENGAGEMENT_TIME_UTC_MILLIS, x.optLong("seen"))
    put(Row.COLUMN_INTERNAL_PROVIDER_ID, x.str("id"))
    put(Row.COLUMN_INTENT_URI, Intent(app, MainActivity::class.java).setAction(Intent.ACTION_VIEW).putExtra("open", "play:" + x.str("id")).toUri(Intent.URI_INTENT_SCHEME))
}
