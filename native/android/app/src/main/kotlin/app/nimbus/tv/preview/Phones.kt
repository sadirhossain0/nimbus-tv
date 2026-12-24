package app.nimbus.tv.preview

import android.app.Instrumentation
import android.os.Build
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.inspector.WindowInspector
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.focus.onFocusChanged
import app.nimbus.tv.core.Engine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import org.json.JSONObject

// What a phone used as a remote sends (native/core/src/remote.rs), turned into the keys of a TV's own remote, and what it's told
// about the screen.

class Typed(val label: String, val value: String, val secret: Boolean, val digits: Boolean, val change: (String) -> Unit) { companion object { var now: Typed? = null } }

/** A box that a phone can type in while it has the keyboard. */
fun Modifier.typed(label: String, value: String, secret: Boolean = false, digits: Boolean = false, change: (String) -> Unit) = composed {
    var on by remember { mutableStateOf(false) }
    val mine = remember { arrayOfNulls<Typed>(1) }
    fun gone() { if (Typed.now === mine[0]) Typed.now = null }
    SideEffect { if (on) { mine[0] = Typed(label, value, secret, digits, change); Typed.now = mine[0] } else gone() }
    DisposableEffect(Unit) { onDispose { gone() } }
    onFocusChanged { on = it.hasFocus }
}

private val keys = mapOf(
    "ArrowUp" to KeyEvent.KEYCODE_DPAD_UP, "ArrowDown" to KeyEvent.KEYCODE_DPAD_DOWN, "ArrowLeft" to KeyEvent.KEYCODE_DPAD_LEFT, "ArrowRight" to KeyEvent.KEYCODE_DPAD_RIGHT,
    "Escape" to KeyEvent.KEYCODE_BACK, "PlayPause" to KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, "MediaPlay" to KeyEvent.KEYCODE_MEDIA_PLAY, "MediaPause" to KeyEvent.KEYCODE_MEDIA_PAUSE,
    "MediaRewind" to KeyEvent.KEYCODE_MEDIA_REWIND, "MediaFastForward" to KeyEvent.KEYCODE_MEDIA_FAST_FORWARD,
)

/** While the app is in front. */
fun Model.listenToPhones() = later {
    withContext(Dispatchers.IO) {
        while (isActive) {
            val a = try { Engine.now("tvRemoteWait") as JSONObject } catch (e: Engine.Problem) { delay(5000); continue }
            if (!isActive) return@withContext
            for (c in a.all("commands")) {
                val k = c.str("key")
                if (c.has("text")) withContext(Dispatchers.Main) { types(c.str("text")) }
                else if (k == "Home") withContext(Dispatchers.Main) { if (film.on) film.close(); if (stage == Stage.App) section(want("tvHome")) }
                // In a box that's typed in, OK is what the phone's own Enter would do.
                else (if (k == "Enter") if (Typed.now != null) KeyEvent.KEYCODE_ENTER else KeyEvent.KEYCODE_DPAD_CENTER else keys[k])?.let { code ->
                    if (k !in setOf("PlayPause", "MediaPlay", "MediaPause", "MediaRewind", "MediaFastForward") || film.on) presses(code)
                }
            }
            if ((a.num("phones") ?: 0.0) > 0) { val shown = withContext(Dispatchers.Main) { onScreen() }; runCatching { Engine.now("tvRemoteShown", *shown) } }
        }
    }
}
/** Newer Androids don't let an app send keys, not even to itself: they're given to the window that has the keyboard, a question or a menu too. */
private suspend fun presses(code: Int) {
    if (Build.VERSION.SDK_INT < 33) { runCatching { Instrumentation().sendKeyDownUpSync(code) }; return }
    withContext(Dispatchers.Main) {
        val to = WindowInspector.getGlobalWindowViews().lastOrNull { it.hasWindowFocus() } ?: return@withContext
        val at = SystemClock.uptimeMillis()
        for (way in intArrayOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP)) to.dispatchKeyEvent(KeyEvent(at, SystemClock.uptimeMillis(), way, code, 0, 0, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD))
    }
}
private fun Model.types(t: String) {
    val line = t.split(Regex("\\s+")).filter { it != "" }.joinToString(" ")
    val box = Typed.now
    when {
        box != null -> box.change(line)
        stage != Stage.App || film.on -> {}
        here?.kind == "tvSearch" -> again("query" to line)
        else -> open(want("tvSearch", "query" to line))
    }
}
private fun Model.onScreen(): Array<Pair<String, Any?>> {
    val f = Typed.now?.let { JSONObject().put("label", it.label).put("value", if (it.secret) "" else it.value).put("secret", it.secret).put("digits", it.digits) }
    val p = if (film.on) JSONObject().put("title", film.now.str("name")).put("sub", film.now.str("line")).put("playing", film.deck?.on == true) else null
    return arrayOf("screen" to if (stage == Stage.App) (if (film.on) "film" else here?.kind ?: "") else stage.name, "field" to f, "player" to p)
}
