package app.nimbus.tv.preview

import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.animation.core.Animatable
import android.os.Build
import android.app.PictureInPictureParams
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Bundle
import android.util.Rational
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.foundation.focusGroup
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.json.JSONObject

class MainActivity : ComponentActivity() {
    private val model: Model by viewModels()
    /** In a small window over other apps. */
    private var tiny by mutableStateOf(false)

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        SystemBarStyle.dark(android.graphics.Color.TRANSPARENT).let { enableEdgeToEdge(it, it) }
        // Only test builds of the engine have the demo library; others answer with an error.
        model.start(intent.getBooleanExtra("demo", false))
        if (state == null) opened(intent)
        setContent {
            val film = model.film.on && model.film.casting == null
            LaunchedEffect(film) { smooth(film) }
            Look {
                AnimatedContent(when (model.stage) { Stage.Loading -> Stage.SignIn; else -> model.stage }, transitionSpec = { Arrives }, label = "stage") { if (it == Stage.SignIn) SignIn(model) else if (it == Stage.Who) Who(model)
                    else if (model.film.on) FilmView(model.film, tiny) else CompositionLocalProvider(LocalOpened provides (model.form != null)) { Shell(model) }
                }
                Asked(model)
                Listens(model)
            }
        }
    }
    override fun onNewIntent(i: android.content.Intent) { super.onNewIntent(i); if (i.getBooleanExtra("try", false)) model.tryAdding(); opened(i) }
    private fun opened(i: android.content.Intent) {
        i.getStringExtra("film")?.let(model::tryFilm)
        if (i.hasExtra("empty")) model.tryEmpty(i.getBooleanExtra("empty", false))
        model.asked = i.getStringExtra("open")?.takeIf { it.startsWith("play:") }
            ?: if (i.action == android.content.Intent.ACTION_SEARCH || i.action == "com.google.android.gms.actions.SEARCH_ACTION") "search:" + (i.getStringExtra(android.app.SearchManager.QUERY) ?: "") else return
        model.redraw()
    }
    /** The remote's search key: the search, listening at once. */
    override fun onSearchRequested(e: android.view.SearchEvent?) = searchKey()
    override fun onSearchRequested() = searchKey()
    private fun searchKey(): Boolean {
        if (model.stage != Stage.App) return true
        if (model.here?.kind != "tvSearch" || model.film.on) model.search("")
        model.listening++
        return true
    }
    /** Going home during a film leaves it in a corner. On a TV it stops, as people expect there. */
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (model.film.deck?.on == true) shrink()
    }
    /** Whether a film can go into a corner here. */
    val shrinks get() = !model.tv && model.film.casting == null && packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
    fun shrink() {
        val d = model.film.deck ?: return
        if (shrinks) runCatching { if (Build.VERSION.SDK_INT >= 26) enterPictureInPictureMode(PictureInPictureParams.Builder().setAspectRatio(Rational((d.shape.coerceIn(.45f, 2.3f) * 1000).toInt(), 1000)).build()) }
    }
    override fun onPictureInPictureModeChanged(on: Boolean, c: Configuration) { super.onPictureInPictureModeChanged(on, c); tiny = on }
    /** Out of sight: it stops, and the other devices may know how far it is. */
    override fun onStop() { super.onStop(); model.film.away = true; if (model.film.casting == null) model.film.pause(); phones?.cancel() }
    private var phones: kotlinx.coroutines.Job? = null
    override fun onStart() { super.onStart(); model.film.away = false; phones = model.listenToPhones() }
}

// ---- getting in ------------------------------------------------------------------------------------

private val Glow = Brush.linearGradient(listOf(Color(0x3D8B5CFF), Color.Transparent, Color(0x2BFF4D7D)))

@Composable
private fun SignIn(m: Model) {
    var phone by rememberSaveable { mutableStateOf("") }
    // Not saved: the system would write a password to disk.
    var secret by remember(m.step) { mutableStateOf("") }
    // While this page goes, it stays as it was.
    var step by remember { mutableStateOf(m.step) }
    var open by remember { mutableStateOf(false) }
    if (m.stage == Stage.SignIn) { open = true; step = m.step } else if (m.stage == Stage.Loading) open = false
    fun words(s: Step) = when (s) {
        Step.Qr -> Triple("Sign in with your phone", "In Telegram on your phone, open Settings, Devices, Link Desktop Device, and point it at this code.", "")
        Step.Code -> Triple("Enter the code", "Telegram sent a code to your Telegram app.", "Code")
        Step.Password -> Triple("Enter your password", "Your account has two-step verification." + (m.hint?.let { " Hint: $it" } ?: ""), "Telegram password")
        Step.Phone -> Triple("Sign in to Nimbus TV", "Your movies and shows, from your own Telegram. Use the phone number of your account.", "Phone number, like +1 555 0100")
    }
    val value = if (step == Step.Phone) phone else secret
    val focus = remember { FocusRequester() }
    BackHandler(open && step != Step.Phone && !(m.tv && step == Step.Qr)) { if (m.tv) m.useQr() else m.otherNumber() }
    // A TV has less room above the code.
    val logo by animateDpAsState(if (open && m.tv && step == Step.Qr) 56.dp else 96.dp, tween(420), label = "logo")
    Box(Modifier.fillMaxSize().background(Glow).safeDrawingPadding(), Alignment.Center) {
        if (!open) Waiting(Modifier.padding(top = 190.dp))
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp), Arrangement.Center, Alignment.CenterHorizontally) {
            Image(painterResource(R.mipmap.ic_launcher_fg), null, Modifier.size(logo))
            Folds(open, long = true) {
                Column(Modifier.widthIn(max = 420.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Turns(step) { s ->
                        val (title, text) = words(s)
                        Column(Modifier.fillMaxWidth().padding(top = 10.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
                            Text(title, fontSize = 26.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
                            Text(text, color = Dim, textAlign = TextAlign.Center)
                        }
                    }
                    Folds(step == Step.Qr) {
                        // The screen stays on: whoever scans it doesn't touch this one.
                        val view = LocalView.current
                        DisposableEffect(view) { view.keepScreenOn = true; onDispose { view.keepScreenOn = false } }
                        Spacer(Modifier.height(14.dp))
                        Dots(m.dots)
                    }
                    Folds(step != Step.Qr) {
                        val label = words(step).third
                        OutlinedTextField(
                            // It keeps the keyboard while it waits: the key that sent the code would press the button the focus went to otherwise.
                            value, { if (step == Step.Phone) phone = it else secret = it }, Modifier.fillMaxWidth().padding(top = 14.dp).typed(label, value, step == Step.Password, step != Step.Password) { if (step == Step.Phone) phone = it else secret = it }.focusRequester(focus), readOnly = m.busy, singleLine = true, label = { Text(label) },
                            visualTransformation = if (step == Step.Password) PasswordVisualTransformation() else VisualTransformation.None,
                            keyboardOptions = KeyboardOptions(keyboardType = when (step) { Step.Phone -> KeyboardType.Phone; Step.Code -> KeyboardType.Number; else -> KeyboardType.Password }, imeAction = ImeAction.Done),
                            keyboardActions = KeyboardActions(onDone = { m.submit(value) }),
                        )
                        LaunchedEffect(step) { if (step != Step.Qr) focus.requestFocus() }
                        Spacer(Modifier.height(14.dp))
                        SendButton(if (step == Step.Phone || step == Step.Qr) "Next" else "Sign in", m.busy, value.isNotBlank()) { m.submit(value) }
                    }
                    TextButton(if (step == Step.Phone) m::useQr else m::otherNumber, Modifier.padding(top = 10.dp), enabled = !m.busy || step == Step.Qr) {
                        Text(when (step) { Step.Phone -> "Use a QR code"; Step.Qr -> "Use a phone number"; else -> "Use another number" })
                    }
                }
            }
        }
    }
}
@Composable
internal fun Dots(rows: List<String>, across: androidx.compose.ui.unit.Dp = 230.dp) = Canvas(Modifier.size(across).background(Color.White, RoundedCornerShape(16.dp)).padding(16.dp).semantics { contentDescription = "QR code" }) {
    if (rows.isEmpty()) return@Canvas
    // Whole dots, so there are no thin lines between them.
    val one = kotlin.math.floor(size.width / rows.size)
    val left = (size.width - one * rows.size) / 2
    rows.forEachIndexed { y, r -> r.forEachIndexed { x, c -> if (c == '1') drawRect(Color.Black, androidx.compose.ui.geometry.Offset(left + x * one, left + y * one), androidx.compose.ui.geometry.Size(one, one)) } }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Who(m: Model) {
    var pin by remember { mutableStateOf<JSONObject?>(null) }
    val first = remember { FocusRequester() }
    val all = m.people.all("list")
    Column(Modifier.fillMaxSize().background(Glow).safeDrawingPadding().verticalScroll(rememberScrollState()).padding(20.dp), Arrangement.spacedBy(28.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
        Text("Who's watching?", fontSize = 34.sp, fontWeight = FontWeight.Black)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(20.dp, Alignment.CenterHorizontally), verticalArrangement = Arrangement.spacedBy(18.dp)) {
            all.forEachIndexed { n, x ->
                Column((if (n == 0) Modifier.focusRequester(first) else Modifier).press("who $n", RoundedCornerShape(24.dp)) { if (x.yes("pin")) pin = x else m.watch(x.str("id"), "") }.padding(8.dp), Arrangement.spacedBy(10.dp), Alignment.CenterHorizontally) {
                    Box { Avatar(x, 112.dp); if (x.yes("kid")) Text("KIDS", Modifier.align(Alignment.BottomCenter).padding(bottom = 8.dp).background(Gold, RoundedCornerShape(9.dp)).padding(8.dp, 1.dp), Color.Black, 11.sp, fontWeight = FontWeight.Black) }
                    Row(verticalAlignment = Alignment.CenterVertically) { Words(x.str("name"), 15.sp, FontWeight.SemiBold); if (x.yes("pin")) Icon(painterResource(R.drawable.ic_lock), "Has a PIN", Modifier.padding(start = 6.dp).size(14.dp)) }
                }
            }
        }
        LaunchedEffect(all.isNotEmpty()) { if (all.isNotEmpty()) runCatching { first.requestFocus() } }
    }
    pin?.let { x ->
        var digits by remember(x) { mutableStateOf("") }
        val at = remember { FocusRequester() }
        val go = { pin = null; m.watch(x.str("id"), digits); Unit }
        AlertDialog(
            { pin = null }, title = { Text("${x.str("name")}'s PIN") }, confirmButton = { TextButton(go, enabled = digits != "") { Text("Watch") } }, dismissButton = { TextButton({ pin = null }) { Text("Cancel") } },
            text = {
                OutlinedTextField(digits, { digits = it }, Modifier.typed("PIN", digits, secret = true, digits = true) { digits = it }.focusRequester(at), singleLine = true, label = { Text("PIN") }, visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { go() }))
                LaunchedEffect(Unit) { at.requestFocus() }
            },
        )
    }
}

// ---- the pages and what's around them ------------------------------------------------------------

private val places = listOf(Triple("home", "Home", want("tvHome")), Triple("movies", "Movies", want("tvBrowse", "cat" to "movies")), Triple("shows", "Shows", want("tvBrowse", "cat" to "series")), Triple("anime", "Anime", want("tvBrowse", "cat" to "anime")), Triple("list", "My List", want("tvMyListPage")), Triple("downloaded", "Downloads", want("tvDownloads")))

@Composable
private fun Shell(m: Model) {
    val s = LocalSizes.current
    val p = m.here ?: return
    var scrolled by remember(p.id) { mutableStateOf(false) }
    val root = m.pages[0].call
    // The page's own call changes with its sorting and filters.
    fun on(to: JSONObject) = root.str("call") == to.str("call") && root.str("cat") == to.str("cat") && p.kind != "tvSearch" && p.kind != "tvSettings"
    val side = !s.narrow && m.people.str("layout") == "sidebar"
    val kept = rememberSaveableStateHolder()
    val chosen = remember { FocusRequester() }
    val spots = remember { mutableStateMapOf<Int, Pair<Float, Float>>() }
    BackHandler(m.pages.size > 1) { m.back() }
    // Back on another place goes Home first, as everywhere on Android.
    BackHandler(m.pages.size == 1 && root.str("call") != "tvHome") { m.section(places[0].third) }
    Row {
    if (side) CompositionLocalProvider(LocalPage provides null) { Aside(m, p, ::on) }
    Column(Modifier.weight(1f)) {
        Box(Modifier.weight(1f)) {
            // The next page comes up a little while the picture is on its way there.
            val comes = remember(p.id) { Animatable(0f) }
            LaunchedEffect(p.id) { comes.animateTo(1f, tween(180)) }
            Box(Modifier.graphicsLayer { alpha = comes.value }) { kept.SaveableStateProvider(p.id) { key(p.id) { PageView(m, p) { scrolled = it } } } }
            Air(m)
            val under = (p.kind == "tvHome" && p.answer.obj("hero") != null || p.kind == "tvTitle") && !scrolled
            Row(Modifier.entersAt(chosen.takeIf { !s.narrow && !side && places.any { on(it.third) } }).fillMaxWidth().background(if (under) Brush.verticalGradient(listOf(Night.copy(alpha = .8f), Color.Transparent)) else Brush.verticalGradient(listOf(Night, Night.copy(alpha = .97f)))).statusBarsPadding().height(if (s.narrow) 56.dp else 60.dp).padding(horizontal = if (s.narrow) 8.dp else s.side - 8.dp), Arrangement.spacedBy(if (s.narrow) 0.dp else 4.dp), Alignment.CenterVertically) {
                CompositionLocalProvider(LocalPage provides null) {
                    if (m.pages.size > 1 && !m.tv) Round("back", "back", "Back", bare = true) { m.back() } else if (!side) Image(painterResource(R.mipmap.ic_launcher_fg), null, Modifier.size(40.dp))
                    // The name gives way on a small phone, never the buttons after it.
                    val named = s.narrow && m.pages.size == 1
                    if (s.narrow) { if (named) Words("Nimbus TV", 17.sp, FontWeight.ExtraBold, modifier = Modifier.weight(1f)) }
                    else if (!side) Row(Modifier.hops(spots, places.indexOfFirst { on(it.third) }), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) { places.forEachIndexed { n, (_, name, to) ->
                        Column((if (on(to)) Modifier.focusRequester(chosen) else Modifier).onPlaced { spots[n] = it.positionInParent().x to it.size.width.toFloat() }.press("place $name", RoundedCornerShape(10.dp)) { m.section(to) }.padding(12.dp, 6.dp).width(IntrinsicSize.Max), horizontalAlignment = Alignment.CenterHorizontally) {
                            Words(name, 15.sp, FontWeight.SemiBold, if (on(to)) Color.White else Dim)
                            Spacer(Modifier.height(6.dp))
                        }
                    } }
                    if (!named) Spacer(Modifier.weight(1f))
                    // No room for a sixth one at the bottom of a phone.
                    if (named) Round("downloads", "downloaded", "Downloads", bare = true) { m.open(want("tvDownloads")) }
                    Round("search", "search", "Search", bare = true) { if (p.kind != "tvSearch") m.open(want("tvSearch", "query" to "")) }
                    if (!side && m.me?.yes("kid") != true) Round("settings", "settings", "Settings", bare = true) { if (p.kind != "tvSettings") m.open(want("tvSettings")) }
                    Me(m)
                }
            }
            if (m.going != "") Text(m.going, Modifier.align(Alignment.BottomEnd).padding(16.dp).background(Color(0xF52A2636), RoundedCornerShape(50)).padding(14.dp, 7.dp).widthIn(max = 320.dp), fontSize = 13.sp, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
            m.said?.let {
                LaunchedEffect(it) { delay(4000); m.said = null }
                Snackbar(Modifier.align(Alignment.BottomCenter).padding(16.dp)) { Text(it) }
            }
        }
        m.party?.let { b ->
            CompositionLocalProvider(LocalPage provides null) {
                val words = @Composable { mod: Modifier -> Column(mod) { Text(b.str("words"), fontSize = 14.sp, fontWeight = FontWeight.SemiBold); if (b.str("bad") != "") Text(b.str("bad"), color = MaterialTheme.colorScheme.error, fontSize = 13.sp) } }
                val acts = @Composable { b.all("acts").forEach { a -> Worded("party ${a.str("id")}", null, a.str("words"), a.yes("main")) { m.does(a) } } }
                Column(Modifier.fillMaxWidth().background(Paper).padding(16.dp, 10.dp), Arrangement.spacedBy(8.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(painterResource(icon("together")), null, Modifier.size(24.dp))
                        words(Modifier.weight(1f))
                        if (!s.narrow) acts()
                    }
                    if (s.narrow) Flow { acts() }
                }
            }
        }
        if (s.narrow) NavigationBar(containerColor = Paper) { places.take(5).forEach { (icon, name, to) -> NavigationBarItem(on(to), { m.section(to) }, { Icon(painterResource(icon(icon)), null, Modifier.size(24.dp)) }, label = { Text(name, maxLines = 1) }) } }
    }
    }
}
/** With a remote, going up to these lands on the one that's open, whatever is right above. Further up stays there: one of them that reaches a little higher isn't above the others. */
@OptIn(ExperimentalComposeUiApi::class)
private fun Modifier.entersAt(chosen: FocusRequester?) = onPreviewKeyEvent { it.key == Key.DirectionUp }.focusProperties { enter = { if (it == FocusDirection.Up && chosen != null) chosen else FocusRequester.Default } }.focusGroup()
/** The places beside the pages, for the look that has them there. */
@Composable
private fun Aside(m: Model, p: Page, on: (JSONObject) -> Boolean) = Column(Modifier.width(230.dp).fillMaxHeight().background(Color(0xFF131219)).verticalScroll(rememberScrollState()).statusBarsPadding().padding(vertical = 12.dp)) {
    @Composable fun line(name: String, icon: String?, words: String, here: Boolean, count: String = "", act: () -> Unit) =
        Row(Modifier.fillMaxWidth().press(name, RoundedCornerShape(0.dp), 1f, act = act).background(if (here) Color.White.copy(alpha = .08f) else Color.Transparent).height(if (icon == null) 36.dp else 46.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.width(3.dp).fillMaxHeight(.7f).then(if (here) Modifier.background(Warm) else Modifier))
            Spacer(Modifier.width(17.dp))
            icon?.let { Icon(painterResource(icon(it)), null, Modifier.size(22.dp), if (here) Color.White else Dim); Spacer(Modifier.width(14.dp)) }
            Words(words, if (icon == null) 14.sp else 15.sp, if (icon == null) null else FontWeight.SemiBold, if (here) Color.White else Dim, modifier = Modifier.weight(1f))
            if (count != "") Words(count, 12.sp, colour = Dim, modifier = Modifier.padding(horizontal = 16.dp))
        }
    Row(Modifier.padding(14.dp, 0.dp, 14.dp, 10.dp), verticalAlignment = Alignment.CenterVertically) { Image(painterResource(R.mipmap.ic_launcher_fg), null, Modifier.size(44.dp)); Words("Nimbus TV", 17.sp, FontWeight.ExtraBold) }
    places.forEach { (icon, name, to) -> line("place $name", icon, name, on(to)) { m.section(to) } }
    val from = m.people.all("sources")
    if (from.isNotEmpty()) Words("SOURCES", 11.sp, FontWeight.ExtraBold, Dim, modifier = Modifier.padding(20.dp, 18.dp, 16.dp, 6.dp))
    from.forEach { x -> line("from ${x.str("id")}", null, x.str("name"), p.kind == "tvSource" && p.call.str("id") == x.str("id"), "${x.num("count")?.toInt() ?: ""}") { m.section(want("tvSource", "id" to x.str("id"))) } }
    Spacer(Modifier.height(18.dp))
    if (m.me?.yes("kid") != true) line("settings", "settings", "Settings", p.kind == "tvSettings") { m.section(want("tvSettings")) }
}
@Composable
private fun Me(m: Model) = Box {
    var open by remember { mutableStateOf(false) }
    val me = m.me ?: return@Box
    Box(Modifier.press("me", RoundedCornerShape(10.dp)) { open = true }.semantics { contentDescription = "Profile, ${me.str("name")}" }.padding(4.dp)) { Avatar(me, 32.dp) }
    DropdownMenu(open, { open = false }) {
        if (m.people.all("list").size > 1) DropdownMenuItem({ Text("Switch profile") }, { open = false; m.switch() })
        DropdownMenuItem({ Text("Look for new videos") }, { open = false; m.refresh() })
        // Kids can't change profiles or sign out.
        if (!me.yes("kid")) DropdownMenuItem({ Text("Profiles…") }, { open = false; m.open(want("tvProfiles")) })
        if (!me.yes("kid")) DropdownMenuItem({ Text("Sign out") }, { open = false; m.sure = Sure("Sign out of this device?", "Your videos stay in Telegram.", "Sign out") { m.signOut() } })
    }
}

/** What's asked or told over everything. */
@Composable
private fun Asked(m: Model) {
    val clipboard = LocalClipboardManager.current
    m.form?.invoke()
    Files(m)
    m.trouble?.let { t ->
        AlertDialog({ m.trouble = null }, text = { Text(t.text) }, confirmButton = { TextButton({ m.trouble = null }) { Text("OK") } }, dismissButton = { TextButton({ clipboard.setText(AnnotatedString("${t.text}\n${t.details}")) }) { Text("Copy details") } })
    }
    m.sure?.let { q ->
        AlertDialog({ m.sure = null }, title = { Text(q.title) }, text = { Text(q.about) }, confirmButton = { TextButton({ m.sure = null; q.act() }) { Text(q.yes) } }, dismissButton = { TextButton({ m.sure = null }) { Text("Cancel") } })
    }
    m.peek?.let { (c, t) -> Peek(m, c, t) }
    m.about?.let { c ->
        AlertDialog({ m.about = null }, title = { Text(c.str("name")) }, text = { Text(listOf(c.str("sub"), c.str("overview"), "It isn't in your library.").filter { it != "" }.joinToString("\n\n")) }, confirmButton = { TextButton({ m.about = null }) { Text("Close") } })
    }
}
