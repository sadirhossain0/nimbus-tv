package app.nimbus.tv.preview

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.nimbus.tv.core.Engine
import org.json.JSONArray
import org.json.JSONObject

// Sorting downloads, channels, your year, the right info for a title, and who the profiles are.

private val Ground = Color.White.copy(alpha = .06f)
private fun joined(vararg all: String) = all.filter { it != "" }.joinToString(" · ")

internal fun LazyListScope.more(m: Model, p: Page, a: JSONObject) {
    fun title(words: String) = item("title $words") { Words(words, 20.sp, FontWeight.ExtraBold, lines = 2, modifier = Modifier.padding(LocalSizes.current.side, 18.dp, LocalSizes.current.side, 8.dp)) }
    fun big(words: String) = item("big") { Words(words, 32.sp, FontWeight.Black, lines = 2, modifier = Modifier.padding(LocalSizes.current.side, 6.dp)) }
    fun said(words: String) = item("said $words") { Text(words, Modifier.padding(LocalSizes.current.side, 4.dp).widthIn(max = 820.dp), Dim, 14.sp) }
    if (a.has("plain")) return plain(m, a)
    when (p.kind) {
        "tvAddPage" -> {
            big("Add movies & shows")
            said(a.str("about"))
            adding(m, a)
        }
        "tvSort" -> {
            val (n, busy) = (a.num("waiting") ?: 0.0).toInt() to a.obj("batch").yes("running")
            big("Sort downloads")
            item("auto") {
                Row(Modifier.padding(LocalSizes.current.side, 5.dp).fillMaxWidth().press("card 0", RoundedCornerShape(14.dp), 1.01f) { m.act("tvSettings", "set" to JSONObject().put("autoSort", !a.yes("auto"))) }.background(Ground).padding(16.dp, 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Words("Sort downloads automatically", 15.sp, FontWeight.SemiBold, lines = 2)
                        Text("Videos that arrive in the top folder or /Downloads go into Movies, TV Series or Anime when their name and TMDB clearly agree. The rest wait here.", color = Dim, fontSize = 13.sp)
                    }
                    Switch(a.yes("auto"), null)
                }
            }
            a.obj("batch")?.let { b -> item("batch") { Batch(m, b) } }
            title(if (n > 0) "Waiting for a look ($n)" else "Nothing waiting")
            if (n == 0) said("Downloads that can't be sorted automatically show up here.")
            val ready = a.all("groups").filter { it.yes("ready") }.flatMap { it.words("keys") }
            if (ready.size > 1 && !busy) item("all") { Box(Modifier.padding(LocalSizes.current.side, 4.dp)) { Worded("file all", "done", "File all ${ready.size} as suggested") { m.act("tvSortFile", "keys" to JSONArray(ready)) } } }
            a.all("groups").forEach { g -> item("group ${g.str("id")}") { Group(m, g, busy) } }
            if (a.all("sorted").isNotEmpty()) {
                title("Sorted automatically")
                said("Undo puts a video back where it arrived and leaves it there.")
                a.all("sorted").forEach { v -> item("done ${v.str("key")}") { Slab(null, v.str("title"), listOf("${v.str("name")} → ${v.str("folder")}")) { Small("undo ${v.str("key")}", "Undo") { m.act("tvSortBack", "key" to v.str("key")) } } } }
            }
        }
        "tvChannels" -> {
            big("Channels")
            said("Pick a few shows and they play non-stop, in random order. Your place in each show stays as it is.")
            a.all("channels").forEachIndexed { n, c ->
                item("channel ${c.str("id")}") {
                    Slab(null, c.str("name"), listOf(joined(c.str("sub"), c.str("names")))) {
                        Small("card $n", "Play", true, c.str("names") != "") { m.channel(c.str("id")) }
                        Small("edit ${c.str("id")}", "Edit") { m.form = { ChannelForm(m, c, a.all("shows")) } }
                    }
                }
            }
            if (a.all("shows").isEmpty()) said("Add a show first, then you can make a channel.")
            else item("new") { Box(Modifier.padding(LocalSizes.current.side, 8.dp)) { Worded(if (a.all("channels").isEmpty()) "card 0" else "new", "add", "New channel") { m.form = { ChannelForm(m, null, a.all("shows")) } } } }
        }
        "tvTime" -> {
            big(a.str("name"))
            if (a.str("empty") != "") { said(a.str("empty")); return }
            said(a.str("about"))
            val years = a.optJSONArray("years").any()
            if (years.size > 1) item("years") { Flow { years.forEach { y -> Chip("year $y", "$y", a.num("year") == (y as Number).toDouble()) { m.again("year" to y) } } } }
            item("stats") { Stats(a.all("stats")) }
            title("Month by month")
            item("months") { Months(a.all("months")) }
            title("Most watched")
            item("top") { Cards(m, "card", a.all("top")) }
        }
        "tvFind" -> {
            val all = a.all("list")
            all.forEachIndexed { n, r ->
                item("find ${r.opt("id")}") {
                    Slab({ Picture(remember(r) { JSONArray().apply { if (r.str("poster") != "") put(r.str("poster")) } }, r.str("name"), 72.dp, Modifier.width(72.dp).aspectRatio(2 / 3f).clip(RoundedCornerShape(8.dp))) }, r.str("name"), listOf(r.num("year")?.toInt()?.toString() ?: "", r.str("overview"))) {
                        Small("card $n", if (r.yes("now")) "This is it now" else "This one", !r.yes("now"), !r.yes("now")) { matched(m, p, r.get("id")) }
                    }
                }
            }
            if (all.isEmpty()) item("nothing") { Nothing("search", "Nothing found", "Try the name without the year, or its name in English.") }
            if (a.yes("matched")) item("none") { Box(Modifier.padding(LocalSizes.current.side, 8.dp)) { Worded("none", null, "None of these: use the file's own name") { matched(m, p, null) } } }
        }
        "tvProfiles" -> {
            val (all, ages) = a.all("list") to a.all("ages")
            big("Profiles")
            said("Everyone has their own Continue watching, My List and watched marks.")
            all.forEachIndexed { n, x ->
                item("profile ${x.str("id")}") {
                    val age = ages.firstOrNull { x.yes("kid") && it.num("age") == x.num("age") }?.let { "Kids, ${it.str("label").lowercase()}" } ?: ""
                    Slab({ Avatar(x, 52.dp) }, x.str("name"), listOf(joined(age, if (x.yes("pin")) "PIN" else ""))) {
                        // A locked one asks for its PIN before it's changed.
                        Small("card $n", "Edit") { m.form = { if (x.yes("pin")) PinForm(m, x) { m.form = { ProfileForm(m, x, ages, 0) } } else ProfileForm(m, x, ages, 0) } }
                    }
                }
            }
            if (all.size < (a.num("most") ?: 0.0)) item("new") { Box(Modifier.padding(LocalSizes.current.side, 8.dp)) { Worded("new", "add", "Add a profile") { m.form = { ProfileForm(m, null, ages, all.size) } } } }
        }
    }
}
/** Its page is right again; the search for it is over. */
private fun matched(m: Model, p: Page, tmdb: Any?) { m.later { if (m.guarded { Engine.ask("tvMatch", "id" to p.call.str("id"), "tmdb" to tmdb) }) m.back() } }

@Composable
internal fun Small(name: String, words: String, main: Boolean = false, can: Boolean = true, act: () -> Unit) =
    Box(Modifier.alpha(if (can) 1f else .5f).press(name, RoundedCornerShape(10.dp)) { if (can) act() }.background(if (main) Color.White else Color.White.copy(alpha = .16f)).padding(14.dp, 8.dp)) { Words(words, 14.sp, FontWeight.Bold, if (main) Night else Color.White) }

/** A picture (or none), words, and what can be done with it: beside them, or below on a narrow screen. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun Slab(picture: (@Composable () -> Unit)?, title: String, about: List<String>, buttons: @Composable () -> Unit) {
    val s = LocalSizes.current
    Column(Modifier.padding(s.side, 5.dp).fillMaxWidth().background(Ground, RoundedCornerShape(16.dp)).padding(14.dp), Arrangement.spacedBy(12.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            picture?.invoke()
            Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
                Words(title, 16.sp, FontWeight.Bold, lines = 2)
                about.filter { it != "" }.forEach { Words(it, 13.sp, colour = Dim, lines = if (s.narrow) 3 else 2) }
            }
            if (!s.narrow) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { buttons() }
        }
        if (s.narrow) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { buttons() }
    }
}

// ---- sorting -------------------------------------------------------------------------------------

@Composable
private fun Batch(m: Model, b: JSONObject) = Column {
    Slab(null, b.str("text"), listOf(if (b.str("stopped") != "") "Stopped: ${b.str("stopped")}" else "", b.str("skipped"))) {
        if (b.yes("running")) Small("stop", "Stop") { m.act("tvSortStop") }
        else {
            val n = (b.num("undo") ?: 0.0).toInt()
            if (n > 0) Small("undo all", if (n == 1) "Undo" else "Undo all $n") { m.act("tvSortUndo") }
            Small("close", "Close") { m.act("tvSortClose") }
        }
    }
    if (b.yes("running")) Far((b.num("done") ?: 0.0) / maxOf(1.0, b.num("total") ?: 1.0), Modifier.padding(horizontal = LocalSizes.current.side))
}
@Composable
private fun Group(m: Model, g: JSONObject, busy: Boolean) = Column {
    val s = LocalSizes.current
    val (id, to, keys) = Triple(g.str("id"), g.str("to"), g.getJSONArray("keys"))
    val many = keys.length()
    val videos = g.all("videos")
    val about = joined(listOf(g.str("count"), if (to == "") "" else "→ $to").filter { it != "" }.joinToString(" "), if (g.str("via") == "") "" else "Found from ${g.str("via")}", g.str("why"))
    Slab({
        val shape = Modifier.width(60.dp).aspectRatio(2 / 3f).clip(RoundedCornerShape(8.dp))
        if (g.str("poster") != "") Picture(remember(g) { JSONArray().put(g.str("poster")) }, g.str("title"), 60.dp, shape)
        else Box(shape.background(Paper), Alignment.Center) { Icon(painterResource(icon(if (g.yes("show")) "shows" else "movies")), null, Modifier.size(26.dp), Dim) }
    }, g.str("title"), listOf(about, if (many == 1) videos.first().str("name") else "")) {
        if (g.yes("ready")) Small("file $id", if (many > 1) "File all $many in $to" else "File it in $to", true, !busy) { m.act("tvSortFile", "keys" to keys) }
        if (g.yes("askSeason")) Small("season $id", "Choose season…", true, !busy) { seasons(m, g, null) }
        Box {
            var open by remember { mutableStateOf(false) }
            Small("other $id", if (to == "") "Movie, series or anime…" else "Something else…", can = !busy) { open = true }
            DropdownMenu(open, { open = false }) {
                listOf("movies" to "Movies", "series" to "TV Series", "anime" to "Anime").forEach { (cat, w) ->
                    DropdownMenuItem({ Text(w) }, { open = false; if (cat != "movies" && g.yes("askSeason")) seasons(m, g, cat) else m.act("tvSortFile", "keys" to keys, "cat" to cat) })
                }
            }
        }
        Small("leave $id", if (many > 1) "Leave them here" else "Leave it here", can = !busy) { m.act("tvSortLeave", "keys" to keys) }
    }
    videos.filter { it.str("failed") != "" }.forEach { Text("${it.str("name")}: ${it.str("failed")}", Modifier.padding(s.side + 14.dp, 2.dp), MaterialTheme.colorScheme.error, 13.sp) }
    if (many > 1) {
        var all by remember { mutableStateOf(false) }
        Box(Modifier.padding(s.side, 2.dp)) { Chip("all $id", if (all) "Hide episodes" else "Show episodes") { all = !all } }
        if (all) videos.forEach { Words(joined(it.str("guess"), it.str("name")), 13.sp, colour = Dim, modifier = Modifier.padding(s.side + 14.dp, 2.dp)) }
    }
}
private fun seasons(m: Model, g: JSONObject, cat: String?) {
    m.later {
        var all = emptyList<JSONObject>()
        if (!m.guarded { all = (Engine.ask("tvSeasons", "tmdb" to g.get("tmdb")) as JSONArray).any().filterIsInstance<JSONObject>() }) return@later
        m.form = {
            Form(m, if (g.str("part") != "") "Which season is “${g.str("part")}”?" else "Which season?", null) {
                all.forEach { s -> Pick(s.str("name"), s.str("sub")) { m.form = null; m.act("tvSortFile", "keys" to g.get("keys"), "cat" to cat, "season" to s.get("n")) } }
            }
        }
    }
}

// ---- things to fill in ---------------------------------------------------------------------------

/** It stays open until it could be saved. [other]: something else to do with it, like deleting. */
@Composable
internal fun Form(m: Model, title: String, yes: String?, can: Boolean = true, other: Pair<String, () -> Unit>? = null, save: suspend () -> Boolean = { true }, inside: @Composable ColumnScope.() -> Unit) {
    var busy by remember { mutableStateOf(false) }
    AlertDialog(
        { m.form = null }, title = { Text(title) },
        confirmButton = { if (yes != null) TextButton({ busy = true; m.later { if (save()) m.form = null; busy = false } }, enabled = can && !busy) { Text(yes) } },
        dismissButton = { Row { other?.let { (w, act) -> TextButton(act, enabled = !busy) { Text(w, color = MaterialTheme.colorScheme.error) } }; TextButton({ m.form = null }) { Text("Cancel") } } },
        text = { Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp), content = inside) },
    )
}
@Composable
private fun Pick(words: String, about: String, end: (@Composable () -> Unit)? = null, act: () -> Unit) =
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable(onClick = act).padding(10.dp, 9.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) { Words(words, 15.sp, FontWeight.SemiBold, lines = 2); if (about != "") Text(about, color = Dim, fontSize = 13.sp) }
        end?.invoke()
    }
@Composable
internal fun Field(value: String, label: String, digits: Boolean = false, secret: Boolean = digits, change: (String) -> Unit) = OutlinedTextField(
    value, change, Modifier.fillMaxWidth().typed(label, value, secret, digits, change), singleLine = true, label = { Text(label) }, visualTransformation = if (secret) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
    keyboardOptions = KeyboardOptions(keyboardType = if (digits) if (secret) KeyboardType.NumberPassword else KeyboardType.Number else if (secret) KeyboardType.Password else KeyboardType.Text),
)

@Composable
private fun ChannelForm(m: Model, c: JSONObject?, shows: List<JSONObject>) {
    val was = remember { c.words("shows") }
    var on by remember { mutableStateOf(was) }
    var name by remember { mutableStateOf(c.str("name")) }
    Form(m, if (c == null) "New channel" else "Edit channel", "Save", on.isNotEmpty(), c?.let { "Delete channel" to { m.form = null; m.act("tvChannelDelete", "id" to it.str("id")); Unit } }, {
        // Named after its shows, until it's given a name of its own.
        m.did("tvChannelSave", "id" to c?.str("id"), "name" to if (c.yes("made") && name.trim() == c.str("name")) "" else name.trim(), "shows" to JSONArray(on))
    }) {
        Field(name, "Name (optional)") { name = it }
        // The ones already in it first.
        shows.sortedBy { it.str("show") !in was }.forEach { s ->
            val id = s.str("show")
            Pick(s.str("name"), s.str("episodes"), { Checkbox(id in on, null) }) { on = if (id in on) on - id else on + id }
        }
    }
}
@Composable
private fun PinForm(m: Model, x: JSONObject, then: () -> Unit) {
    var pin by remember { mutableStateOf("") }
    Form(m, "${x.str("name")}'s PIN, to change the profile", "Go on", pin != "", save = { if (m.guarded { Engine.ask("tvPin", "id" to x.str("id"), "pin" to pin) }) then(); false }) { Field(pin, "PIN", true) { pin = it } }
}
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProfileForm(m: Model, x: JSONObject?, ages: List<JSONObject>, n: Int) {
    var name by remember { mutableStateOf(x.str("name")) }
    var picture by remember { mutableIntStateOf((x.num("picture")?.toInt() ?: n) and 7) }
    var kid by remember { mutableStateOf(x.yes("kid")) }
    var age by remember { mutableIntStateOf(x.num("age")?.toInt()?.takeIf { x.yes("kid") } ?: 10) }
    var pin by remember { mutableStateOf("") }
    var off by remember { mutableStateOf(false) }
    val main = x.yes("first")
    Form(m, if (x == null) "Add a profile" else "Edit profile", if (x == null) "Add" else "Save", name.isNotBlank(), x?.takeIf { !main }?.let {
        "Delete" to { m.form = null; m.sure = Sure("Delete ${it.str("name")}?", "Their Continue watching and watched marks go with it, on every device.", "Delete") { m.act("tvProfileDelete", "id" to it.str("id")) } }
    }, {
        val all = mutableListOf<Pair<String, Any?>>("id" to x?.str("id"), "name" to name, "avatar" to picture)
        if (!main) { all += "kid" to kid; all += "age" to age }
        if (off) all += "pin" to "" else if (pin != "") all += "pin" to pin
        m.did("tvProfileSave", *all.toTypedArray())
    }) {
        Field(name, "Name") { if (it.length <= 20) name = it }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (i in 0..7) Box(Modifier.clip(RoundedCornerShape(12.dp)).clickable { picture = i }.background(if (i == picture) Color.White else Color.Transparent).padding(3.dp).semantics { contentDescription = "Picture ${i + 1}" }) { Avatar(remember(i, name) { JSONObject().put("name", name.ifBlank { "A" }).put("picture", i) }, 42.dp) }
        }
        if (!main) {
            Pick("Kids profile", "Only movies and shows rated for children, and no settings.", { Switch(kid, null) }) { kid = !kid }
            if (kid) {
                Words("Rated for ages", 13.sp, FontWeight.SemiBold, Dim)
                ages.forEach { g -> val at = g.num("age")!!.toInt(); Pick(g.str("label"), g.str("rated"), { RadioButton(age == at, null) }) { age = at } }
            }
        }
        Words("PIN lock", 15.sp, FontWeight.SemiBold)
        Text("Asks for 4 digits before this profile opens. It keeps others in your home out of it; it isn't a password.", color = Dim, fontSize = 13.sp)
        if (!off) Field(pin, if (x.yes("pin")) "New PIN (empty: stays as it is)" else "4 digits (empty: no PIN)", true) { if (it.length <= 4) pin = it }
        if (x.yes("pin")) Pick("Remove the PIN", "", { Switch(off, null) }) { off = !off }
    }
}
@Composable
internal fun KeyForm(m: Model, has: Boolean, about: String) {
    var key by remember { mutableStateOf("") }
    Form(m, "TMDB key", "Save", key.isNotBlank() || has, save = {
        val fine = m.did("tvSettings", "set" to JSONObject().put("tmdbKey", key.trim()))
        if (fine && key.isNotBlank()) m.said = if (runCatching { Engine.ask("tvTmdbCheck") }.getOrNull() == true) "TMDB accepts this key" else "TMDB doesn't accept this key, or can't be reached"
        fine
    }) {
        Text(about, color = Dim)
        Field(key, if (has) "Another key (empty: none of your own)" else "Your own key", secret = true) { key = it }
    }
}

// ---- your year -----------------------------------------------------------------------------------

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Stats(all: List<JSONObject>) {
    val s = LocalSizes.current
    FlowRow(Modifier.padding(s.side, 6.dp), Arrangement.spacedBy(12.dp), Arrangement.spacedBy(12.dp), if (s.narrow) 2 else 4) {
        all.forEach { x ->
            Column(Modifier.weight(1f).heightIn(min = 96.dp).background(Ground, RoundedCornerShape(16.dp)).padding(14.dp), Arrangement.spacedBy(2.dp)) {
                Words(x.str("label"), 13.sp, colour = Dim)
                Words(x.str("value"), if (s.narrow) 20.sp else 24.sp, FontWeight.ExtraBold, lines = 2)
                if (x.str("sub") != "") Words(x.str("sub"), 12.sp, colour = Dim, lines = 2)
            }
        }
    }
}
@Composable
private fun Months(all: List<JSONObject>) {
    val s = LocalSizes.current
    val most: Dp = 130.dp
    Row(Modifier.padding(horizontal = s.side).fillMaxWidth().widthIn(max = 900.dp), Arrangement.spacedBy(if (s.narrow) 3.dp else 10.dp), Alignment.Bottom) {
        all.forEach { x ->
            val of = (x.num("of") ?: 0.0).toFloat()
            Column(Modifier.weight(1f).semantics(mergeDescendants = true) { contentDescription = x.str("about") }, horizontalAlignment = Alignment.CenterHorizontally) {
                // Twelve of these don't fit beside each other on a phone.
                if (!s.narrow) Words(x.str("label"), 12.sp, colour = Dim)
                if (of > 0) Box(Modifier.padding(top = 4.dp).widthIn(max = 34.dp).fillMaxWidth().height((most * of).coerceAtLeast(3.dp)).background(Brush.verticalGradient(listOf(Color(0xFFA37BFF), Purple)), RoundedCornerShape(5.dp, 5.dp)))
                Box(Modifier.fillMaxWidth().height(1.dp).background(Color.White.copy(alpha = .2f)))
                Text(if (s.narrow) x.str("name").take(1) else x.str("name"), Modifier.padding(top = 4.dp), Dim, 12.sp, textAlign = TextAlign.Center)
            }
        }
    }
}
