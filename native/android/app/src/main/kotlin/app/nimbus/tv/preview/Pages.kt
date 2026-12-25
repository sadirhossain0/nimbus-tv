package app.nimbus.tv.preview

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

private val Shade = Brush.verticalGradient(.35f to Color.Transparent, 1f to Night)
private val Side = Brush.horizontalGradient(listOf(Night.copy(alpha = .9f), Color.Transparent))

/** What's on a page. The engine says what there is to show. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun PageView(m: Model, p: Page, scrolled: (Boolean) -> Unit) {
    val s = LocalSizes.current
    val a = p.answer
    val under = p.kind == "tvTitle" || p.kind == "tvHome" && a.obj("hero") != null
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding() + if (s.narrow) 56.dp else 68.dp
    // Where the remote goes stays clear of the bar, with the title of its row above it.
    val dots = LocalDensity.current
    val clear = remember(dots, top) {
        object : BringIntoViewSpec {
            override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float {
                val (above, below) = with(dots) { (top + 46.dp).toPx() to 28.dp.toPx() }
                return when { size > containerSize - above - below -> 0f; offset < above -> offset - above; offset + size > containerSize - below -> offset + size - (containerSize - below); else -> 0f }
            }
        }
    }
    val plain = LocalBringIntoViewSpec.current
    LaunchedEffect(a != null) { if (a != null) { delay(600); p.came = null } }
    CompositionLocalProvider(LocalPage provides p, LocalBringIntoViewSpec provides clear) {
        Column {
            if (p.kind == "tvSearch" || p.kind == "tvFind") SearchField(m, p, top)
            when {
                p.trouble != null && a == null -> Failed(m, p.trouble!!)
                a == null -> Wait()
                p.kind in listOf("tvBrowse", "tvSource", "tvMyListPage") -> {
                    val at = rememberLazyGridState()
                    LaunchedEffect(at) { snapshotFlow { at.firstVisibleItemIndex > 0 || at.firstVisibleItemScrollOffset > 24 }.collect(scrolled) }
                    LazyVerticalGrid(GridCells.Adaptive(if (s.narrow) 160.dp else s.card), Modifier.fillMaxSize(), at, PaddingValues(s.side, top, s.side, 40.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                        val all: LazyGridItemSpanScope.() -> GridItemSpan = { GridItemSpan(maxLineSpan) }
                        item(span = all) { Head(m, p, a) }
                        val cards = a.all("cards")
                        if (cards.isEmpty()) item(span = all) {
                            if ((a.num("filters") ?: 0.0) > 0) Nothing("filter", "Nothing fits these filters", "Take one off to see more.")
                            else Column { Nothing(when (p.call.str("cat")) { "movies" -> "movies"; "series" -> "shows"; "anime" -> "anime"; else -> "list" }, a.obj("empty").str("title").ifEmpty { "Nothing here" }, a.obj("empty").str("text")); a.obj("empty").str("add").let { w -> if (w != "") Adds(m, w) } }
                        }
                        itemsIndexed(cards, { n, c -> c.str("id").ifEmpty { "$n" } + n }) { n, c -> Card(m, c, "card $n", s.card, modifier = Modifier.fillMaxWidth()) }
                    }
                }
                else -> {
                    val at = rememberLazyListState()
                    LaunchedEffect(at) { snapshotFlow { at.firstVisibleItemIndex > 0 || at.firstVisibleItemScrollOffset > 24 }.collect(scrolled) }
                    LazyColumn(Modifier.fillMaxSize(), at, PaddingValues(top = if (under || p.kind == "tvSearch" || p.kind == "tvFind") 0.dp else top, bottom = 40.dp)) {
                        parts(m, p, a, plain)
                    }
                }
            }
        }
    }
}

@Composable
private fun Wait() = Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator() }
@Composable
private fun Adds(m: Model, words: String) = Box(Modifier.fillMaxWidth(), Alignment.Center) { Worded("play", "add", words) { m.open(want("tvAddPage")) } }
@Composable
internal fun Nothing(icon: String, title: String, about: String) = Column(Modifier.fillMaxWidth().padding(24.dp, 90.dp), Arrangement.spacedBy(10.dp), Alignment.CenterHorizontally) {
    Icon(painterResource(icon(icon)), null, Modifier.size(56.dp), Dim)
    Words(title, 20.sp, FontWeight.ExtraBold, lines = 2)
    Text(about, color = Dim, textAlign = TextAlign.Center)
}
@Composable
private fun Failed(m: Model, why: String) = Column(Modifier.fillMaxWidth().padding(24.dp, 120.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
    Words("That didn't work", 20.sp, FontWeight.ExtraBold)
    Text(why, color = Dim, textAlign = TextAlign.Center)
    Worded("play", "again", "Try again") { m.refresh(); m.here?.let(m::fill) }
}

/** What a page is made of, from top to bottom. Only what's on the screen is made. */
@OptIn(ExperimentalFoundationApi::class)
private fun LazyListScope.parts(m: Model, p: Page, a: JSONObject, plain: BringIntoViewSpec) {
    fun title(words: String) = item("title $words") { Words(words, 20.sp, FontWeight.ExtraBold, modifier = Modifier.arrives().padding(LocalSizes.current.side, 18.dp, LocalSizes.current.side, 8.dp)) }
    fun big(words: String) = item("big") { Words(words, 32.sp, FontWeight.Black, lines = 2, modifier = Modifier.padding(LocalSizes.current.side, 6.dp)) }
    fun row(id: String, title: String, style: String, cards: List<JSONObject>, more: JSONObject? = null) { if (cards.isNotEmpty()) item("row $id") { Box(Modifier.arrives()) { Row(m, id, title, style, cards, more, plain) } } }
    fun cards(name: String, id: String, all: List<JSONObject>) { if (all.isNotEmpty()) { title(name); item("cards $id") { Box(Modifier.arrives()) { Cards(m, id, all) } } } }
    fun people(name: String, all: List<JSONObject>) { if (all.isNotEmpty()) { title(name); item("people") { Box(Modifier.arrives()) { People(m, all, plain) } } } }
    fun chips(name: String, id: String, all: List<String>) { if (all.isNotEmpty()) { title(name); item("chips $id") { Flow { all.forEachIndexed { n, w -> Chip("$id $n", w) { m.again("query" to w) } } } } } }
    when (p.kind) {
        "tvHome" -> when (a.str("state")) {
            "loading" -> item { Box(Modifier.fillMaxWidth().height(420.dp), Alignment.Center) { CircularProgressIndicator() } }
            "failed" -> item { Failed(m, a.obj("trouble").str("text")) }
            "empty" -> { item { Column { Nothing("movies", "Your library is empty", "Movies and shows you add to Nimbus TV on any of your devices show up here."); if (!a.yes("kid")) Adds(m, "Add movies & shows") } }; plain(m, a) }
            else -> {
                a.obj("hero")?.let { h -> item("hero") { Hero(m, h) } }
                val pills = a.all("pills")
                if (pills.size > 1) item("pills") { Box(Modifier.padding(top = 6.dp)) { Line(plain, 8.dp) { items(pills.size) { i -> val x = pills[i]; Chip("pill ${x.str("id")}", x.str("name"), a.str("pill") == x.str("id")) { m.again("pill" to x.str("id")) } } } } }
                if (a.str("away") != "") item("away") { Text(a.str("away"), Modifier.padding(LocalSizes.current.side, 10.dp), Gold, 14.sp) }
                if (a.str("toSort") != "") item("note") { Box(Modifier.padding(LocalSizes.current.side, 12.dp)) { Worded("note", "sort", a.str("toSort"), arrow = true) { m.open(want("tvSort")) } } }
                a.all("rows").forEach { r -> row(r.str("id"), r.str("title"), r.str("style"), r.all("cards"), r.obj("more")) }
            }
        }
        "tvTitle" -> {
            item("top") { Top(m, a) }
            val seasons = a.optJSONArray("seasons").any()
            if (seasons.size > 1) item("seasons") { Box(Modifier.padding(top = 14.dp)) { Line(plain) { items(seasons.size) { i -> val n = (seasons[i] as Number).toInt(); Chip("season $n", if (n == 0) "Specials" else "Season $n", a.num("season")?.toInt() == n) { m.again("season" to n) } } } } }
            items(a.all("episodes"), { "episode ${it.str("key")}" }) { Episode(m, a.str("id"), it) }
            a.obj("collection")?.let { c -> row("collection", "${c.str("name")} · ${c.str("count")}", "posters", c.all("films")) }
            people("Cast & crew", a.all("cast"))
            row("more", "More like this", "wide", a.all("more"))
            if (a.str("file") != "") { title("File"); item("file") { Text(a.str("file"), Modifier.padding(LocalSizes.current.side, 0.dp), Dim, 13.sp) } }
        }
        "tvSearch" -> {
            chips("Searched lately", "recent", a.words("recent"))
            chips("Genres", "genres", a.words("genres"))
            cards("Movies & shows", "titles", a.all("titles"))
            cards("Episodes", "episodes", a.all("episodes"))
            people("People", a.all("people"))
            if (listOf("recent", "genres", "titles", "episodes", "people").all { a.optJSONArray(it).any().isEmpty() }) item { Nothing("search", "Nothing found", "Try fewer words, or the name of someone in it.") }
        }
        "tvPerson" -> {
            item("about") { About(a) }
            cards("In your library", "mine", a.all("mine"))
            row("others", "Also known for", "posters", a.all("others"))
        }
        "tvCollections" -> { big("Collections"); item { Cards(m, "card", a.all("collections").onEach { it.put("collection", true) }) } }
        "tvCollection" -> {
            big(a.str("name"))
            if (a.str("overview") != "") item { Text(a.str("overview"), Modifier.padding(LocalSizes.current.side, 4.dp).widthIn(max = 820.dp), Dim) }
            row("films", a.str("count"), "posters", a.all("films"))
        }
        "tvUpcoming" -> {
            big("New & coming up")
            a.all("parts").forEach { cards(it.str("title"), it.str("title"), it.all("cards")) }
            if (a.all("parts").none { it.all("cards").isNotEmpty() }) item { Nothing("shows", "Nothing yet", a.str("empty")) }
        }
        "tvSettings" -> { big("Settings"); item { Settings(m, a) } }
        else -> more(m, p, a)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun Flow(content: @Composable () -> Unit) = FlowRow(Modifier.padding(horizontal = LocalSizes.current.side), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) { content() }

/** A line that goes sideways. Coming back to it, the remote is where it was. */
@OptIn(ExperimentalFoundationApi::class, ExperimentalComposeUiApi::class)
@Composable
private fun Line(plain: BringIntoViewSpec, space: Dp = 14.dp, content: LazyListScope.() -> Unit) = CompositionLocalProvider(LocalBringIntoViewSpec provides plain) {
    // Room for what grows under the remote.
    LazyRow(Modifier.fillMaxWidth().focusRestorer(), contentPadding = PaddingValues(LocalSizes.current.side, 8.dp), horizontalArrangement = Arrangement.spacedBy(space), content = content)
}
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun Row(m: Model, id: String, title: String, style: String, cards: List<JSONObject>, more: JSONObject?, plain: BringIntoViewSpec) = Column(Modifier.padding(top = 12.dp)) {
    val s = LocalSizes.current
    val tall = style == "posters" || style == "numbers"
    val wide = if (tall) s.poster else s.card
    Words(title, 20.sp, FontWeight.ExtraBold, modifier = Modifier.padding(horizontal = s.side))
    Line(plain) {
        itemsIndexed(cards) { n, c ->
            if (style != "numbers") Card(m, c, "$id $n", wide, tall)
            else Row(verticalAlignment = Alignment.Bottom) {
                // The place in the list, large and half behind the poster.
                Text("${n + 1}", Modifier.offset(x = 10.dp, y = 22.dp), Color.White.copy(alpha = .24f), 104.sp, fontWeight = FontWeight.Black, letterSpacing = (-8).sp)
                Card(m, c, "$id $n", wide, true)
            }
        }
        if (style == "channels") item { Box(Modifier.height(wide * 9f / 16f), Alignment.Center) { Worded("$id edit", "settings", "Edit channels") { m.open(want("tvChannels")) } } }
        more?.num("count")?.toInt()?.let { count ->
            item {
                var on by remember { mutableStateOf(false) }
                Box(Modifier.width(s.poster).height(if (tall) wide * 1.5f else wide * 9f / 16f).press("$id all", RoundedCornerShape(18.dp), tilt = true, seen = { on = it }) { m.open(if (more.str("source") != "") want("tvSource", "id" to more.str("source")) else want("tvBrowse", "cat" to more.str("browse"))) }.background(Color(0xFF1D1A27)), Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) { Text("See all\n$count", fontWeight = FontWeight.ExtraBold, fontSize = 17.sp, textAlign = TextAlign.Center); Relay(22.dp, on) }
                }
            }
        }
    }
}
@Composable
internal fun Cards(m: Model, id: String, all: List<JSONObject>) = Flow { val s = LocalSizes.current; all.forEachIndexed { n, c -> Card(m, c, "$id $n", if (s.narrow) (LocalConfiguration.current.screenWidthDp.dp - 40.dp) / 2 else s.card) } }
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun People(m: Model, all: List<JSONObject>, plain: BringIntoViewSpec) = Line(plain, 6.dp) {
    items(all) { c ->
        var on by remember { mutableStateOf(false) }
        Column(Modifier.width(108.dp).press("person ${c.opt("id")}", RoundedCornerShape(12.dp), seen = { on = it }) { m.open(want("tvPerson", "id" to c.get("id"))) }.padding(6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            if (c.optJSONArray("pictures").any().isNotEmpty()) Picture(c.optJSONArray("pictures"), c.str("name"), 84.dp, Modifier.size(84.dp).clip(CircleShape))
            else Box(Modifier.size(84.dp).background(Color(0xFF2A2636), CircleShape), Alignment.Center) { Words(c.str("name").take(1), 30.sp, FontWeight.Bold) }
            Words(c.str("name"), 13.sp, FontWeight.Bold, modifier = Modifier.padding(top = 8.dp))
            Pen(on, Modifier.padding(horizontal = 8.dp).fillMaxWidth())
            Words(c.str("sub"), 12.sp, colour = Dim)
        }
    }
}

// ---- large parts ---------------------------------------------------------------------------------

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Hero(m: Model, h: JSONObject) {
    val s = LocalSizes.current
    val c = LocalConfiguration.current
    Box(Modifier.fillMaxWidth().height((c.screenHeightDp * if (s.narrow) .58f else .72f).dp.coerceIn(340.dp, 640.dp))) {
        Picture(h.optJSONArray("pictures"), h.str("name"), c.screenWidthDp.dp, Modifier.fillMaxSize())
        Box(Modifier.fillMaxSize().background(Side)); Box(Modifier.fillMaxSize().background(Shade))
        Column(Modifier.align(Alignment.BottomStart).padding(s.side, 0.dp, s.side, 18.dp)) {
            Words(h.str("kicker"), 13.sp, FontWeight.ExtraBold, Color(0xFFD9C7FF))
            Words(h.str("name"), if (s.narrow || h.str("name").length > 24) 32.sp else 44.sp, FontWeight.Black, lines = 2)
            Words(h.str("line"), 14.sp, FontWeight.SemiBold, Dim, modifier = Modifier.padding(vertical = 4.dp))
            if (h.str("overview") != "") Text(h.str("overview"), Modifier.widthIn(max = 560.dp), maxLines = 3, fontSize = 14.sp, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
            FlowRow(Modifier.padding(top = 14.dp), Arrangement.spacedBy(10.dp), Arrangement.spacedBy(8.dp)) {
                val play = h.obj("play")
                Worded("play", "play", play.str("label").ifEmpty { "Play" }, true) { m.film.open(h.str("id"), play.str("key"), play.yes("start")) }
                Worded("info", "info", "More info") { m.open(want("tvTitle", "id" to h.get("id"))) }
            }
        }
    }
}
@Composable
private fun About(a: JSONObject) = Row(Modifier.padding(LocalSizes.current.side, 12.dp), Arrangement.spacedBy(20.dp)) {
    val s = LocalSizes.current
    if (a.optJSONArray("pictures").any().isNotEmpty()) (if (s.narrow) 100.dp else 160.dp).let { Picture(a.optJSONArray("pictures"), a.str("name"), it, Modifier.width(it).aspectRatio(.75f).clip(RoundedCornerShape(14.dp))) }
    Column {
        Words(a.str("name"), if (s.narrow) 26.sp else 38.sp, FontWeight.Black, lines = 2)
        Words(a.str("facts"), 14.sp, FontWeight.SemiBold, Dim, 2, Modifier.padding(vertical = 4.dp))
        Text(a.str("bio"), Modifier.widthIn(max = 700.dp), maxLines = 8, fontSize = 14.sp, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
    }
}
@Composable
private fun Tag(words: String) = Text(words, Modifier.border(1.dp, Color.White.copy(alpha = .4f), RoundedCornerShape(5.dp)).padding(6.dp, 1.dp), fontSize = 12.sp, fontWeight = FontWeight.Bold)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Top(m: Model, t: JSONObject) {
    val s = LocalSizes.current
    val c = LocalConfiguration.current
    val context = LocalContext.current
    val id = t.str("id")
    val name = t.str("name")
    Box(Modifier.fillMaxWidth().heightIn(min = if (s.narrow) 460.dp else 400.dp)) {
        Picture(t.optJSONArray("pictures"), name, c.screenWidthDp.dp, Modifier.matchParentSize().spot("${LocalPage.current?.id} back"))
        Box(Modifier.matchParentSize().background(Night.copy(alpha = .35f))); Box(Modifier.matchParentSize().background(Side)); Box(Modifier.matchParentSize().background(Shade))
        Row(Modifier.align(Alignment.BottomStart).padding(s.side, if (s.narrow) 170.dp else 84.dp, s.side, 10.dp), Arrangement.spacedBy(28.dp), Alignment.Bottom) {
            if (t.str("poster") != "" && !s.narrow) Picture(remember(t) { JSONArray().put(t.str("poster")) }, name, 180.dp, Modifier.spot("${LocalPage.current?.id} poster").width(180.dp).aspectRatio(2 / 3f).clip(RoundedCornerShape(14.dp)))
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Words(name, if (s.narrow || name.length > 24) 32.sp else 44.sp, FontWeight.Black, lines = 3)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (t.str("rating") != "") Row(verticalAlignment = Alignment.CenterVertically) { Icon(painterResource(R.drawable.ic_star), null, Modifier.size(16.dp), Gold); Words(" ${t.str("rating")}", 14.sp, FontWeight.SemiBold) }
                    Text(t.words("facts").joinToString(" · "), color = Dim, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                    t.words("badges").forEach { Tag(it) }
                    if (t.yes("subtitles")) Tag("CC")
                }
                if (t.str("overview") != "") Text(t.str("overview"), Modifier.widthIn(max = 680.dp), fontSize = 14.sp, maxLines = if (s.narrow) 6 else 4, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                t.all("crew").forEach { w -> Words("${w.str("label")}: ${w.all("people").joinToString { it.str("name") }}", 13.sp, colour = Dim, lines = 2) }
                listOf("next", "airing", "missing").map { t.str(it) }.filter { it != "" }.forEach { Words(it, 14.sp, FontWeight.SemiBold, lines = 2) }
                t.obj("left")?.takeIf { it.str("text") != "" }?.let { Row(verticalAlignment = Alignment.CenterVertically) { Far(it.num("progress") ?: 0.0, Modifier.widthIn(max = 160.dp)); Words(it.str("text"), 13.sp, colour = Dim, modifier = Modifier.padding(start = 10.dp)) } }
                FlowRow(Modifier.padding(top = 8.dp), Arrangement.spacedBy(9.dp), Arrangement.spacedBy(9.dp)) {
                    t.obj("play")?.let { p -> Worded("play", "play", p.str("label").ifEmpty { "Play" }, true) { m.film.open(id, p.str("key"), p.yes("start")) } }
                    if (t.str("startOver") != "") Worded("again", "again", "Start over") { m.film.open(id, t.str("startOver"), true) }
                    if (t.yes("shuffle")) Round("shuffle", "shuffle", "Shuffle") { m.later { m.guarded { val x = app.nimbus.tv.core.Engine.ask("tvShuffle", "id" to id) as JSONObject; m.film.open(x.str("id"), x.str("key"), true) } } }
                    val mine = t.yes("myList")
                    Round("my list", if (mine) "done" else "listadd", if (mine) "Take off My List" else "Add to My List", mine) { m.act("tvMyList", "id" to id, "on" to !mine) }
                    t.obj("watched")?.takeIf { it.words("keys").isNotEmpty() }?.let { w -> Round("watched", "done", w.str("label"), w.yes("on")) { m.act("tvMark", "id" to id, "keys" to w.getJSONArray("keys"), "on" to !w.yes("on")) } }
                    t.obj("download")?.let { d -> Worded("download", saved(d), d.str("words")) { m.does(d) } }
                    t.obj("trailer").str("url").takeIf { it.startsWith("https://") }?.let { url ->
                        Round("trailer", "trailer", "Watch the trailer") { try { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (e: ActivityNotFoundException) { m.said = "There's no app on this device to show it with." } }
                    }
                    More(m, t)
                }
            }
        }
    }
}
/** A quick look on a phone: what it is, and Play. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Peek(m: Model, c: JSONObject, t: JSONObject) {
    val id = t.str("id")
    val close = { m.peek = null }
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), shape = RoundedCornerShape(18.dp, 18.dp), containerColor = Color(0xFF17151F), dragHandle = null) {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Box(Modifier.fillMaxWidth().aspectRatio(16 / 9f)) {
                Picture(t.optJSONArray("pictures"), t.str("name"), 480.dp, Modifier.matchParentSize())
                Box(Modifier.matchParentSize().background(Brush.verticalGradient(.55f to Color.Transparent, 1f to Color(0xFF17151F))))
                Box(Modifier.align(Alignment.TopEnd).padding(10.dp).background(Color.Black.copy(alpha = .5f), CircleShape)) { Round("close", "close", "Close", act = close) }
            }
            Column(Modifier.padding(16.dp, 0.dp, 16.dp, 24.dp), Arrangement.spacedBy(8.dp)) {
                Words(t.str("name"), 26.sp, FontWeight.Black, lines = 3)
                Text((listOf(t.str("rating")).filter { it != "" }.map { "★ $it" } + t.words("facts")).joinToString(" · "), color = Dim, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                val mine = t.yes("myList")
                t.obj("play")?.let { p -> Wide("play", p.str("label").ifEmpty { "Play" }, true) { close(); m.film.open(id, p.str("key"), p.yes("start")) } }
                Wide("info", if (t.yes("show")) "Episodes & info" else "More info") { close(); m.open(want("tvTitle", "id" to c.get("id"))) }
                Wide(if (mine) "done" else "listadd", if (mine) "Take off My List" else "Add to My List") { m.later { if (m.did("tvMyList", "id" to id, "on" to !mine) && m.peek != null) m.glance(c) } }
                if (t.str("overview") != "") Text(t.str("overview"), fontSize = 15.sp, lineHeight = 22.sp)
                if (t.str("starring") != "") Words("Starring: ${t.str("starring")}", 13.sp, colour = Dim, lines = 2)
                t.all("crew").forEach { w -> Words("${w.str("label")}: ${w.all("people").joinToString { it.str("name") }}", 13.sp, colour = Dim, lines = 2) }
            }
        }
    }
}
@Composable
private fun Wide(icon: String, words: String, main: Boolean = false, act: () -> Unit) {
    val ink = if (main) Night else Color.White
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(if (main) Color.White else Color.White.copy(alpha = .1f)).clickable(role = androidx.compose.ui.semantics.Role.Button, onClick = act).padding(18.dp, 12.dp), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
        Icon(painterResource(icon(icon)), null, Modifier.size(20.dp), ink)
        Words(words, 16.sp, FontWeight.Bold, ink)
    }
}
/** What's done less often. */
@Composable
private fun More(m: Model, t: JSONObject) = Box {
    var open by remember { mutableStateOf(false) }
    val id = t.str("id")
    Round("menu", "menu", "More") { open = true }
    DropdownMenu(open, { open = false }) {
        @Composable fun title(words: String) = Words(words, 13.sp, FontWeight.SemiBold, Dim, modifier = Modifier.padding(14.dp, 6.dp))
        @Composable fun does(words: String, on: Boolean = false, act: () -> Unit) = DropdownMenuItem({ Text(words) }, { open = false; act() }, trailingIcon = if (on) ({ Icon(painterResource(R.drawable.ic_done), "Chosen", Modifier.size(18.dp)) }) else null)
        t.obj("versions")?.let { v ->
            title(v.str("title"))
            v.all("list").forEach { x -> does("${x.str("label")} · ${x.str("facts")}", x.yes("here")) { m.act("tvVersion", "slot" to v.get("slot"), "key" to x.str("key")) } }
        }
        t.obj("kids")?.let { k ->
            title("${k.str("label")} · ${k.str("why")}")
            listOf("Show to kids" to true, "Hide from kids" to false, "As its rating says" to null).forEach { (w, may) -> does(w) { m.act("tvKids", "id" to id, "may" to may) } }
        }
        title("Move to")
        listOf("movies" to "Movies", "series" to "TV Series", "anime" to "Anime").filter { it.first != t.str("cat") }.forEach { (cat, w) -> does(w) { m.act("tvMove", "id" to id, "to" to cat) } }
        if (t.str("findInfo") != "") does("${t.str("findInfo")}…") { m.open(want("tvFind", "id" to id, "query" to t.str("name"))) }
        t.all("extras").forEach { x -> does(x.str("words")) { m.does(x) } }
        if (t.yes("hidden")) does("Show in Continue watching again") { m.act("tvHide", "id" to id, "on" to false) }
        if (t.str("remove") != "") does("Remove from Telegram…") {
            m.sure = Sure("Remove “${t.str("name")}”?", t.str("remove"), "Remove") { m.later { if (m.guarded { app.nimbus.tv.core.Engine.ask("tvRemove", "id" to id) }) { m.said = "Removed"; m.back() } } }
        }
    }
}
private fun saved(d: JSONObject) = when (d.str("state")) { "done" -> "downloaded"; "busy" -> "downloading"; else -> "download" }
@Composable
private fun Episode(m: Model, of: String, e: JSONObject) {
    val s = LocalSizes.current
    var menu by remember { mutableStateOf(false) }
    val key = e.str("key")
    val n = e.num("n")?.toInt()
    Row(Modifier.padding(horizontal = (s.side - 10.dp).coerceAtLeast(6.dp), vertical = 2.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) {
        Row(Modifier.fillMaxWidth().press("episode $key", RoundedCornerShape(6.dp), 1.01f, { menu = true }, corners = true) { m.film.open(of, key, false) }.padding(10.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
            val wide = if (s.narrow) 128.dp else 176.dp
            Box(Modifier.width(wide).aspectRatio(16 / 9f).clip(RoundedCornerShape(12.dp))) {
                Picture(e.optJSONArray("pictures"), e.str("name"), wide, Modifier.fillMaxSize())
                if (e.yes("watched")) Tick(Modifier.align(Alignment.TopEnd))
                e.num("progress")?.let { Far(it, Modifier.align(Alignment.BottomStart)) }
            }
            Column {
                Words((if (n != null) "$n. " else "") + e.str("name"), 15.sp, FontWeight.Bold, lines = 2)
                Words(listOf(e.str("facts"), e.str("versions")).filter { it != "" }.joinToString(" · "), 13.sp, colour = Dim)
                if (e.str("overview") != "") Words(e.str("overview"), 13.sp, colour = Dim, lines = 2, modifier = Modifier.widthIn(max = 700.dp))
            }
        }
        DropdownMenu(menu, { menu = false }) {
            DropdownMenuItem({ Text("Play from the start") }, { menu = false; m.film.open(of, key, true) })
            DropdownMenuItem({ Text(if (e.yes("watched")) "Mark as not watched" else "Mark as watched") }, { menu = false; m.act("tvMark", "id" to of, "keys" to JSONArray().put(key), "on" to !e.yes("watched")) })
        }
        }
        e.obj("download")?.let { d -> Round("download $key", saved(d), if (d.str("state") == "none") d.str("tip") else d.str("words"), d.str("state") == "done", bare = d.str("state") == "none") { m.does(d) } }
    }
}

// ---- a list of titles, search and settings ---------------------------------------------------------

private val sorts = listOf("" to "Newest first", "name" to "By name", "year" to "By year")
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Head(m: Model, p: Page, a: JSONObject) = Column(Modifier.padding(top = 6.dp, bottom = 4.dp), Arrangement.spacedBy(10.dp)) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Words(a.str("name"), 32.sp, FontWeight.Black, modifier = Modifier.weight(1f))
        Words(a.str("count"), 13.sp, colour = Dim)
    }
    if (p.kind == "tvBrowse" && (a.num("all") ?: 0.0) > 0) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        var sorting by remember { mutableStateOf(false) }
        var filtering by remember { mutableStateOf(false) }
        val now = sorts.firstOrNull { it.first == p.call.str("sort") } ?: sorts[0]
        val count = (a.num("filters") ?: 0.0).toInt()
        Box {
            Chip("sort", now.second) { sorting = true }
            DropdownMenu(sorting, { sorting = false }) { sorts.forEach { (id, w) -> DropdownMenuItem({ Text(w) }, { sorting = false; m.again("sort" to id) }, trailingIcon = if (id == now.first) ({ Icon(painterResource(R.drawable.ic_done), "Chosen", Modifier.size(18.dp)) }) else null) } }
        }
        Chip("filters", if (count > 0) "Filters ($count)" else "Filters", count > 0) { filtering = true }
        if (p.call.str("cat") != "unsorted" && !m.kid) Chip("add", "Add") { m.open(want("tvAddPage")) }
        if (a.yes("collections")) Chip("collections", "Collections") { m.open(want("tvCollections")) }
        if (p.call.str("cat") in listOf("series", "anime")) Chip("channels", "Channels") { m.open(want("tvChannels")) }
        if (a.yes("upcoming")) Chip("upcoming", "New & coming up") { m.open(want("tvUpcoming")) }
        if (filtering) Filters(m, p.call.obj("filters") ?: JSONObject(), a.obj("offered"), count) { filtering = false }
    }
}
/** The choices the engine offers for these titles. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Filters(m: Model, on: JSONObject, offered: JSONObject?, count: Int, close: () -> Unit) = AlertDialog(
    close, title = { Text("Filters") },
    confirmButton = { TextButton(close) { Text("Done") } },
    dismissButton = { if (count > 0) TextButton({ m.again("filters" to JSONObject()) }) { Text("Clear all") } },
    text = {
        // Not of the page behind it: the remote's place there stays.
        CompositionLocalProvider(LocalPage provides null) { Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(10.dp)) {
            @Composable fun group(title: String, field: String, all: List<Pair<Any, String>>) {
                if (all.isEmpty()) return
                Words(title, 14.sp, FontWeight.SemiBold, Dim)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    all.forEach { (v, w) ->
                        val set = on.opt(field)?.toString() == v.toString()
                        Chip("$field $v", w, set) { m.again("filters" to JSONObject(on.toString()).apply { if (set) remove(field) else put(field, v) }) }
                    }
                }
            }
            group("Watched", "watched", offered.words("watched").map { it to when (it) { "unwatched" -> "Unwatched"; "progress" -> "In progress"; else -> "Watched" } })
            group("Genre", "genre", offered.words("genres").map { it to it })
            group("Years", "decade", offered?.optJSONArray("decades").any().map { it to "${it}s" })
            group("Quality", "quality", offered.words("quality").map { it to if (it == "2160") "4K" else "${it}p" })
            if (offered.str("subs") == "some") group("Subtitles", "subs", listOf(true to "With subtitles"))
        } }
    },
)
@Composable
private fun SearchField(m: Model, p: Page, top: Dp) {
    val to = remember { FocusRequester() }
    val now = p.call.str("query")
    val c = androidx.compose.ui.platform.LocalContext.current
    val talks = remember { p.kind == "tvSearch" && canListen(c) }
    OutlinedTextField(
        now, { m.again("query" to it) }, Modifier.padding(LocalSizes.current.side, top, LocalSizes.current.side, 4.dp).fillMaxWidth().widthIn(max = 720.dp).typed("Search", now) { m.again("query" to it) }.focusRequester(to), singleLine = true,
        label = { Text(if (p.kind == "tvFind") "The movie's or show's name" else "Movies, shows, episodes, people, genres") }, leadingIcon = { Icon(painterResource(R.drawable.ic_search), null) },
        trailingIcon = if (now == "" && !talks) null else ({ Row {
            if (now != "") IconButton({ m.again("query" to "") }) { Icon(painterResource(R.drawable.ic_close), "Clear") }
            if (talks) IconButton({ m.listening++ }) { Icon(painterResource(R.drawable.ic_mic), "Search by voice") }
        } }), shape = RoundedCornerShape(14.dp),
    )
    LaunchedEffect(Unit) { if (now == "") to.requestFocus() }
}

private val layouts = listOf("top10" to "Top 10", "billboard" to "Billboard", "sidebar" to "Sidebar", "pills" to "Category pills")
@Composable
private fun Settings(m: Model, a: JSONObject) = Column(Modifier.padding(LocalSizes.current.side, 4.dp).widthIn(max = 720.dp), Arrangement.spacedBy(6.dp)) {
    fun set(k: String, v: Any) { m.act("tvSettings", "set" to JSONObject().put(k, v)) }
    @Composable fun line(name: String, title: String, about: String, act: () -> Unit, end: @Composable () -> Unit) = Row(Modifier.fillMaxWidth().press(name, RoundedCornerShape(12.dp), 1.01f, act = act).background(Color.White.copy(alpha = .07f)).padding(16.dp, 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) { Words(title, 15.sp, FontWeight.SemiBold, lines = 2); Text(about, color = Dim, fontSize = 13.sp) }
        end()
    }
    var picking by remember { mutableStateOf(false) }
    Words("Appearance", 14.sp, FontWeight.Bold, Dim, modifier = Modifier.padding(top = 10.dp))
    Box {
        line("card 0", "Home", "How Home looks on this device", { picking = true }) { Words((layouts.firstOrNull { it.first == a.str("layout") } ?: layouts[0]).second, colour = Dim) }
        DropdownMenu(picking, { picking = false }) { layouts.forEach { (id, w) -> DropdownMenuItem({ Text(w) }, { picking = false; set("layout", id) }) } }
    }
    Words("Library", 14.sp, FontWeight.Bold, Dim, modifier = Modifier.padding(top = 12.dp))
    listOf(Triple("autoSort", "Sort downloads by themselves", "Into Movies, TV Series and Anime, when the name says clearly what they are"), Triple("tmdb", "Movie and show info", "Posters, stories and ratings from TMDB")).forEach { (k, title, about) ->
        line(k, title, about, { set(k, !a.yes(k)) }) { Switch(a.yes(k), null) }
    }
    @Composable fun leads(to: String, title: String, about: String) = line(to, title, about, { m.open(want(to)) }) { Icon(painterResource(R.drawable.ic_into), null, Modifier.size(20.dp), Dim) }
    leads("tvAddPage", "Add movies & shows", "Videos from this device, with their subtitles")
    leads("tvSort", "Sort downloads", "What's waiting, and what was sorted by itself")
    leads("tvChannels", "Channels", "A few shows that play non-stop, in random order")
    val key = when {
        a.str("tmdbStatus") == "badKey" -> "TMDB doesn't accept this key."
        a.yes("tmdbKey") -> "Your own key is used."
        a.yes("tmdbBuiltIn") -> "This app has one already. Your own only matters if that one ever stops working."
        else -> "Posters, stories and ratings need a free key from themoviedb.org."
    }
    line("key", "TMDB key", key, { m.form = { KeyForm(m, a.yes("tmdbKey"), key) } }) { Icon(painterResource(R.drawable.ic_into), null, Modifier.size(20.dp), Dim) }
    Words("Watching", 14.sp, FontWeight.Bold, Dim, modifier = Modifier.padding(top = 12.dp))
    leads("tvProfiles", "Profiles", "Names, pictures, kids and PINs")
    leads("tvTime", "Your year", "How long you watched, month by month, and what you watched most")
    if (a.all("more").isNotEmpty()) Words("More", 14.sp, FontWeight.Bold, Dim, modifier = Modifier.padding(top = 12.dp))
    a.all("more").forEach { leads(it.obj("open")!!.str("call"), it.str("title"), it.str("about")) }
    Words("Playing", 14.sp, FontWeight.Bold, Dim, modifier = Modifier.padding(top = 12.dp))
    if (a.str("skipsFound") != "") Text(a.str("skipsFound"), color = Dim, fontSize = 13.sp)
    listOf(
        Triple("autoplay", "Play the next episode by itself", "Ten seconds after the credits start, or near the end"),
        Triple("askStill", "Ask “Are you still watching?”", "After three episodes in a row with no button pressed"),
        Triple("autoSkip", "Skip intros without asking", "Once in every episode; go back to watch it"),
        Triple("findSkips", "Look for intros and credits", "In the next few episodes of what you're watching, while nothing plays. Their start and end are read from Telegram once"),
    ).forEach { (k, title, about) -> line(k, title, about, { set(k, !a.yes(k)) }) { Switch(a.yes(k), null) } }
}
