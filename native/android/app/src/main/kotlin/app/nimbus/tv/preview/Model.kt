package app.nimbus.tv.preview

import androidx.core.content.ContextCompat
import android.app.Application
import android.content.res.Configuration
import android.os.Build
import androidx.compose.runtime.*
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.nimbus.tv.core.Engine
import java.io.File
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject

fun JSONObject?.str(k: String): String = if (this == null || isNull(k)) "" else opt(k) as? String ?: ""
fun JSONObject?.yes(k: String): Boolean = this?.opt(k) == true
fun JSONObject?.num(k: String): Double? = (this?.opt(k) as? Number)?.toDouble()
fun JSONObject?.obj(k: String): JSONObject? = this?.optJSONObject(k)
fun JSONArray?.any(): List<Any> = if (this == null) emptyList() else (0 until length()).map { get(it) }
fun JSONObject?.all(k: String): List<JSONObject> = this?.optJSONArray(k).any().filterIsInstance<JSONObject>()
fun JSONObject?.words(k: String): List<String> = this?.optJSONArray(k).any().filterIsInstance<String>()
fun want(call: String, vararg fields: Pair<String, Any?>) = JSONObject().put("call", call).apply { fields.forEach { (k, v) -> put(k, v) } }
fun JSONObject.pairs() = keys().asSequence().filter { it != "call" }.map { it to get(it) }.toList().toTypedArray()

enum class Stage { Loading, SignIn, Who, App }
enum class Step { Phone, Qr, Code, Password }
class Trouble(val text: String, val details: String)
class Sure(val title: String, val about: String, val yes: String, val act: () -> Unit)

/** One page: what the engine is asked for it, and what it answered. */
class Page(call: JSONObject) {
    var call by mutableStateOf(call)
    var answer by mutableStateOf<JSONObject?>(null)
    var trouble by mutableStateOf<String?>(null)
    val kind: String get() = call.str("call")
    /** Its place among the pages, for what the system remembers about it (how far it's scrolled). */
    val id = ++made
    /** What the keyboard or remote was at last, and whether it should go back there. */
    var at = if (kind == "tvHome" || kind == "tvTitle") "play" else if (kind == "tvSearch" && call.str("query") != "") "titles 0" else "card 0"
    var wants by mutableStateOf(true)
    internal var turn = 0
    internal var words = ""
    /** How many of its parts have come in. Null: it's been there for a moment, and nothing moves any more. */
    internal var came: Int? = 0
    /** The card its picture came from: it goes back there. */
    internal var card: Lifted? = null
    private companion object { var made = 0 }
}

class Model(private val app: Application) : AndroidViewModel(app) {
    private val keep = Keep(app)
    private var demo = false
    private var started = false
    val tv = app.resources.configuration.uiMode and Configuration.UI_MODE_TYPE_MASK == Configuration.UI_MODE_TYPE_TELEVISION
    var stage by mutableStateOf(Stage.Loading); private set
    var step by mutableStateOf(Step.Phone); private set
    var hint by mutableStateOf<String?>(null); private set
    var dots by mutableStateOf<List<String>>(emptyList()); private set
    var busy by mutableStateOf(false); private set
    var trouble by mutableStateOf<Trouble?>(null)
    var sure by mutableStateOf<Sure?>(null)
    /** A phone's quick look at a title: its card, and what its page says. */
    var peek by mutableStateOf<Pair<JSONObject, JSONObject>?>(null)
    /** Things to fill in, over the page. */
    var form by mutableStateOf<(@Composable () -> Unit)?>(null)
    var said by mutableStateOf<String?>(null)
    internal var filing by mutableStateOf<Filing?>(null)
    /** What's being added or downloaded, over the corner of the pages. */
    var going by mutableStateOf(""); private set
    private suspend fun watchGoing() {
        while (true) {
            val a = if (stage == Stage.App && !film.on) runCatching { Engine.ask("tvGoing") as? JSONObject }.getOrNull() else null
            val part = a.num("part")
            going = a.str("words") + if (part != null && '%' !in a.str("words")) " · ${(part * 100).toInt()}%" else ""
            delay(2000)
        }
    }
    /** Something not in the library: only what it's about. */
    var about by mutableStateOf<JSONObject?>(null)
    var people by mutableStateOf<JSONObject?>(null); private set
    val me: JSONObject? get() = people.all("list").firstOrNull { it.str("id") == people.str("active") }
    val pages = mutableStateListOf<Page>()
    /** What the buttons are on: the page, or the panel beside the film. */
    val here get() = film.side ?: pages.lastOrNull()
    val film = Film(app, this)

    fun later(work: suspend CoroutineScope.() -> Unit) = viewModelScope.launch(block = work)
    override fun onCleared() = film.leave()

    // ---- start and problems --------------------------------------------------------------------

    fun start(demo: Boolean) {
        if (started) return
        started = true
        this.demo = demo
        runCatching { Engine.now("settings", "at" to File(app.filesDir, "settings.json").path) }
        later {
            var saved = if (demo) null else withContext(Dispatchers.IO) { keep.signIn }
            if (saved != null) viewModelScope.launch(Dispatchers.IO) { runCatching { keep.clearEarlier() } }
            if (saved == null && !demo) guarded { saved = withContext(Dispatchers.IO) { keep.takeOver(app.cacheDir.path) } }
            // An unreadable saved sign-in shouldn't stop a new one.
            if (!begin(saved) && saved != null) begin(null)
            if (stage == Stage.Loading) signIn()
        }
        viewModelScope.launch(Dispatchers.IO) { listen() }
        later { watchGoing() }
        // Pictures for videos that came without, one after another, while nothing plays. The made-up ones have theirs.
        if (!demo) later { while (true) { delay(5000); if (stage == Stage.App && !film.on) runCatching { while (makeLooks(app) { film.on }) delay(2000) } } }
        later { while (true) { delay(5 * 60_000); if (stage == Stage.App) refresh() } }
    }
    private suspend fun begin(saved: String?): Boolean = guarded {
        val a = Engine.ask("start", "app" to "tv", "device" to "Nimbus TV on ${Build.MODEL}", "saved" to saved, "cache" to app.cacheDir.path, "demo" to demo) as JSONObject
        if (a.yes("signedIn")) enter() else signIn()
    }
    private fun save(saved: String) { if (!demo && saved != "") keep.signIn = saved }

    /** Shows what went wrong instead of throwing. */
    suspend fun guarded(work: suspend () -> Unit): Boolean = try {
        work()
        true
    } catch (e: Engine.Problem) {
        if (e.signedOut) signedOut()
        if (e.code != "CANCELLED") trouble = Trouble(e.message!!, "${app.applicationInfo.loadLabel(app.packageManager)} (Android ${Build.VERSION.RELEASE}): ${e.code}")
        false
    }
    private suspend fun enter() {
        watchNet()
        // Who's watching comes before the app, not after a glance at it.
        val p = runCatching { Engine.ask("tvProfiles") as JSONObject }.getOrNull()
        if (p != null) people = p
        section(want("tvHome"))
        stage = if (p.yes("ask")) Stage.Who else Stage.App
        refresh()
    }
    private var refreshing = false
    /** Reads what's new in Telegram. */
    fun refresh() {
        if (refreshing) return
        refreshing = true
        later {
            try {
                save((Engine.ask("ready") as? JSONObject).str("saved"))
                Engine.ask("refresh")
            } catch (e: Engine.Problem) {
                if (e.signedOut) guarded { throw e }
                // Home says what's wrong while there's nothing to show.
                else if (e.code != "CANCELLED" && here?.answer.all("rows").isNotEmpty()) said = e.message
            }
            refreshing = false
            redraw()
        }
    }
    /** Draws again whenever the engine knows something new. */
    private suspend fun listen() {
        var seen = 0L
        while (currentCoroutineContext().isActive) {
            try {
                val now = (Engine.now("tvWait", "seen" to seen) as Number).toLong()
                if (now == seen) { yield(); continue }
                seen = now
            } catch (e: Engine.Problem) { seen = 0; delay(1000) } // Signed out: it starts again with the next account.
            withContext(Dispatchers.Main) { redraw(); goesOn() }
            delay(250)
        }
    }
    private var told = false
    /** A download, also one that began by itself, goes on behind other apps: the service says so. It can only start from the front. */
    private fun goesOn() = later {
        val on = runCatching { Engine.ask("tvGoing") as? JSONObject }.getOrNull() != null
        if (on && !told) runCatching { ContextCompat.startForegroundService(app, android.content.Intent(app, Adding::class.java)) }.onSuccess { told = true }
        if (!on) told = false
    }
    private var watching = false
    /** Whether the connection costs by the megabyte: nothing downloads by itself then. */
    private fun watchNet() {
        val net = app.getSystemService(android.net.ConnectivityManager::class.java)
        fun tell(metered: Boolean) { later { runCatching { Engine.ask("tvNet", "metered" to metered) } } }
        tell(net.isActiveNetworkMetered)
        if (watching) return
        watching = true
        runCatching {
            net.registerDefaultNetworkCallback(object : android.net.ConnectivityManager.NetworkCallback() {
                override fun onCapabilitiesChanged(n: android.net.Network, c: android.net.NetworkCapabilities) = tell(!c.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_NOT_METERED))
            })
        }
    }
    /** Only for trying it with the made-up account: this file in the place of any film. */
    var instead: String? = null; private set
    fun tryFilm(at: String) { if (demo) instead = at.ifEmpty { null } }
    fun tryEmpty(on: Boolean) = later { if (demo) guarded { Engine.ask("tvEmpty", "on" to on); redraw() } }
    /** What the app was opened for: "search:" and what was said, or "play:" and a title. It waits for the library. */
    var asked = ""
    /** Goes up each time the device should listen. */
    var listening by mutableIntStateOf(0)
    var listened = 0
    fun search(words: String) {
        if (film.on) film.close()
        val line = words.split(Regex("\\s+")).filter { it != "" }.joinToString(" ").take(200)
        if (here?.kind == "tvSearch") again("query" to line) else open(want("tvSearch", "query" to line))
    }
    private suspend fun answer() {
        val a = asked
        if (stage != Stage.App || a == "") return
        if (a.startsWith("search:")) { asked = ""; search(a.drop(7)); return }
        val p = runCatching { Engine.ask("tvTitle", "id" to a.drop(5)) as JSONObject }.getOrNull().obj("play") ?: return
        asked = ""
        film.open(a.drop(5), p.str("key"), p.yes("start"))
    }
    private var next = ""
    /** The "Play next" row of Android TV's own home screen. */
    private suspend fun playNext() {
        if (!tv || stage != Stage.App) return
        val all = runCatching { Engine.ask("tvPlayNext") as JSONArray }.getOrNull() ?: return
        if (all.toString() == next) return
        next = all.toString()
        withContext(Dispatchers.IO) { runCatching { showNext(app, all); android.util.Log.i("nimbus", "Play next has ${all.length()}") }.onFailure { android.util.Log.w("nimbus", "Play next: $it") } }
    }
    fun redraw() {
        if (stage != Stage.App && stage != Stage.Who) return
        later {
            val p = runCatching { Engine.ask("tvProfiles") as JSONObject }.getOrNull()
            if (p != null && (stage == Stage.App || stage == Stage.Who)) {
                if (p.toString() != people.toString()) people = p
                stage = if (p.yes("ask")) Stage.Who else Stage.App
            }
            here?.let(::fill)
            lookForParty()
            answer()
            playNext()
        }
    }
    /** The watch party this is in, or could be in: what's under the pages. */
    var party by mutableStateOf<JSONObject?>(null); private set
    private suspend fun lookForParty() {
        if (stage != Stage.App || film.on) return
        val a = runCatching { Engine.ask("tvParty") as JSONObject }.getOrNull() ?: return
        if (a.str("say") != "") said = a.str("say")
        val bar = a.obj("bar")
        if (bar.toString() != party.toString()) party = bar
        a.obj("open")?.let { if (!film.on) film.open(it.str("id"), it.str("key"), false) }
    }
    /** Something to hand to another app. */
    fun copy(words: String) {
        (getApplication<Application>().getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager).setPrimaryClip(android.content.ClipData.newPlainText("", words))
        said = "Link copied"
    }
    fun signOut() {
        stage = Stage.Loading
        later { runCatching { Engine.ask("signOut") }; signedOut() }
    }
    private suspend fun signedOut() {
        // Nothing of whoever was here stays on the screen, nor a film without its account.
        if (film.on) film.close()
        pages.clear()
        people = null; party = null; about = null; peek = null; sure = null; form = null; filing = null; going = ""; asked = ""
        Pictures.forget()
        if (!demo) keep.signIn = null
        begin(null)
    }

    // ---- sign-in -------------------------------------------------------------------------------

    private var scan: Job? = null
    /** A TV has no keyboard to speak of: there it starts with the code to scan. */
    private fun signIn() { stage = Stage.SignIn; if (tv) useQr() else show(Step.Phone) }
    private fun show(s: Step, about: String? = null) { scan?.cancel(); step = s; hint = about; dots = emptyList() }
    fun otherNumber() = show(Step.Phone)
    private fun next(a: JSONObject) {
        when (a.str("step")) {
            "code" -> show(Step.Code)
            "password" -> show(Step.Password, a.str("hint").ifEmpty { null })
            else -> { save(a.str("saved")); later { enter() } }
        }
    }
    fun submit(value: String) {
        if (busy || value.isBlank()) return
        val (call, field) = when (step) { Step.Phone -> "sendCode" to "phone"; Step.Code -> "code" to "code"; Step.Password -> "password" to "password"; else -> return }
        busy = true
        later { guarded { next(Engine.ask(call, field to value) as JSONObject) }; busy = false }
    }
    /** Shows a code, and asks every few seconds whether it was scanned. Each code works for half a minute. */
    fun useQr() {
        show(Step.Qr)
        scan = later {
            val fine = guarded {
                while (true) {
                    val a = Engine.ask("qr") as JSONObject
                    ensureActive()
                    // What comes next isn't part of the scanning, which ends here.
                    if (a.str("step") != "qr") { later { next(a) }; return@guarded }
                    dots = a.words("dots")
                    delay(3000)
                }
            }
            if (!fine && step == Step.Qr) show(Step.Phone)
        }
    }

    // ---- who's watching ------------------------------------------------------------------------

    fun watch(id: String, pin: String) = later {
        guarded {
            Engine.ask("tvProfile", "id" to id, "pin" to pin)
            stage = Stage.App
            pages.clear()
            section(want("tvHome"))
            redraw()
        }
    }
    fun switch() = later { if (guarded { Engine.ask("tvSwitch") }) redraw() }

    // ---- going around --------------------------------------------------------------------------

    /** Asks what's on this page now, and shows it. */
    fun fill(p: Page) {
        val mine = ++p.turn
        later {
            try {
                val a = withContext(Dispatchers.IO) { (Engine.ask(p.kind, *p.call.pairs()) as JSONObject).let { it to it.toString() } }
                if (mine != p.turn) return@later
                p.trouble = null
                // The same words are the same page: nothing to draw again.
                // Without a large picture there's no Play to start at.
                if (p.at == "play" && p.wants && p.kind == "tvHome" && a.first.obj("hero") == null) p.at = if (a.first.str("toSort") != "") "note" else "${a.first.all("rows").firstOrNull().str("id")} 0"
                if (p.at == "titles 0" && p.wants && a.first.all("titles").isEmpty()) p.at = "episodes 0"
                if (a.second != p.words) { p.words = a.second; p.answer = a.first }
            } catch (e: Engine.Problem) {
                if (mine != p.turn) return@later
                if (e.signedOut) guarded { throw e } else { p.trouble = e.message; p.words = "" }
            }
        }
    }
    /** It goes on while another app is in front. */
    fun adds(call: String, vararg fields: Pair<String, Any?>) = later { if (did(call, *fields)) runCatching { ContextCompat.startForegroundService(app, android.content.Intent(app, Adding::class.java)) } }
    /** For trying it with the made-up account: an episode from this device, which is a copy of a made-up one. */
    fun tryAdding() = later {
        if (!demo) return@later
        guarded {
            val key = (Engine.ask("tvTitle", "id" to "series:s:northbound") as JSONObject).all("episodes").first().str("key")
            val from = (Engine.ask("stream", "key" to key) as JSONObject).str("url")
            val to = File(app.cacheDir, "Paper.Lanterns.S01E01.The.Long.Way.mp4")
            withContext(Dispatchers.IO) { java.net.URL(from).openStream().use { i -> to.outputStream().use { i.copyTo(it) } } }
            picked("series", listOf(android.net.Uri.fromFile(to))).join()
            // Once it's added, its pictures.
            while ((Engine.ask("tvAddPage") as JSONObject).all("jobs").none { it.yes("done") }) delay(500)
            makeLooks(app) { film.on }
            said = "Its pictures are there"; android.util.Log.i("nimbus", "Its pictures are there")
        }
    }
    val kid get() = me.yes("kid")
    fun picked(cat: String, files: List<android.net.Uri>) = later {
        said = "Looking at them…"
        val all = withContext(Dispatchers.IO) { opened(app, files) }
        guarded { Engine.ask("tvAddPick", "cat" to cat, "files" to all) }
        redraw()
    }
    /** A title's picture on its way between its card and its page. */
    var flight by mutableStateOf<Flight?>(null)
    /** The card that's pressed right now. */
    var lifted: Lifted? = null
    fun open(call: JSONObject) {
        if (film.side != null) { film.beside(call); return }
        val p = Page(call)
        val (l, from) = (lifted to lifted?.let { Spots.of(it.card) }).also { lifted = null }
        flight = if (l != null && from != null && p.kind == "tvTitle") { p.card = l; Flight(l, from, l.goal(p), false) } else null
        pages.add(p)
        fill(p)
        // Worked out now, rather than one every few seconds.
        if (call.str("call") == "tvSort") later { runCatching { Engine.ask("tvSortNow") } }
    }
    /** One of the main places: nothing to go back to. */
    fun section(call: JSONObject) {
        if (pages.size == 1 && pages[0].call.toString() == call.toString()) return
        pages.clear()
        open(call)
    }
    fun back() {
        if (pages.size < 2) return
        val gone = pages.last()
        flight = gone.card?.let { l -> Spots.of(l.goal(gone))?.let { Flight(l, it, l.card, true) } }
        pages.removeAt(pages.lastIndex)
        here?.let { it.wants = true; fill(it) }
    }
    /** The same page, asked for differently. */
    fun again(vararg change: Pair<String, Any?>) { here?.let { p ->
        // Who types stays where they type.
        if (change.any { it.first == "query" }) p.wants = false
        p.call = JSONObject(p.call.toString()).apply { change.forEach { (k, v) -> put(k, v) } }; fill(p)
    } }
    /** Asks the engine to do something, and shows the page as it is then. */
    fun act(call: String, vararg fields: Pair<String, Any?>) = later {
        guarded {
            val a = Engine.ask(call, *fields) as? JSONObject
            if (a.str("say") != "") said = a.str("say")
            a.obj("subs")?.let { film.found(it.str("key"), it.str("name")) }
        }
        here?.let(::fill)
    }

    /** The same, and whether it worked. */
    suspend fun did(call: String, vararg fields: Pair<String, Any?>): Boolean = guarded { (Engine.ask(call, *fields) as? JSONObject).str("say").let { if (it != "") said = it } }.also { if (it) redraw() }
    fun channel(id: String) = later { guarded { val a = Engine.ask("tvChannelNext", "id" to id) as JSONObject; film.open(a.str("id"), a.str("key"), true, id) } }
    /** A card was pressed: it plays, or its page opens. */
    fun chosen(c: JSONObject) = when {
        c.yes("channel") -> { channel(c.str("id")); Unit }
        c.str("play") != "" -> film.open(c.str("id"), c.str("play"), false)
        c.yes("person") -> open(want("tvPerson", "id" to c.get("id")))
        c.yes("collection") -> open(want("tvCollection", "id" to c.get("id")))
        c.isNull("id") -> about = c
        else -> open(want("tvTitle", "id" to c.get("id")))
    }
    /** On a phone a poster opens a sheet first, with Play in it. What isn't sorted yet goes to its page. */
    fun glance(c: JSONObject) = later {
        guarded {
            val t = Engine.ask("tvTitle", "id" to c.get("id")) as JSONObject
            if (t.str("cat") == "unsorted" || t.str("cat") == "") open(want("tvTitle", "id" to c.get("id"))) else peek = c to t
        }
    }
    /** The film is over: the pages again, as they are now. */
    fun played() { here?.wants = true; redraw() }
}
