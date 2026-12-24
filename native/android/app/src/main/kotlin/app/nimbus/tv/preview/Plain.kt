package app.nimbus.tv.preview

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject

// Pages the engine describes itself: words, lines and buttons (native/core/src/plain.rs says what can be on them).

@OptIn(ExperimentalLayoutApi::class, androidx.compose.foundation.ExperimentalFoundationApi::class)
internal fun LazyListScope.plain(m: Model, a: JSONObject, big: Boolean = true) {
    // The remote starts at the first thing there is to press.
    var first = true
    fun name(id: String) = if (first) { first = false; "card 0" } else id
    a.all("plain").forEachIndexed { n, p ->
        val id = p.str("id")
        when {
            p.has("big") -> if (big) item("big") { Words(p.str("big"), 32.sp, FontWeight.Black, lines = 2, modifier = Modifier.padding(LocalSizes.current.side, 6.dp)) }
            p.has("head") -> item("head $n") { Words(p.str("head"), 20.sp, FontWeight.ExtraBold, lines = 2, modifier = Modifier.padding(LocalSizes.current.side, 18.dp, LocalSizes.current.side, 8.dp)) }
            p.has("say") -> item("say $n") { Text(p.str("say"), Modifier.padding(LocalSizes.current.side, 4.dp).widthIn(max = 820.dp), Dim, 14.sp) }
            p.has("bad") -> item("bad $n") { Text(p.str("bad"), Modifier.padding(LocalSizes.current.side, 4.dp).widthIn(max = 820.dp), MaterialTheme.colorScheme.error, 14.sp) }
            p.has("code") -> item("code") {
                FlowRow(Modifier.padding(LocalSizes.current.side, 10.dp), Arrangement.spacedBy(28.dp), Arrangement.spacedBy(12.dp)) {
                    if (p.words("dots").isNotEmpty()) Dots(p.words("dots"), 180.dp)
                    Text(p.str("code"), fontSize = if (p.yes("small")) 15.sp else 38.sp, fontWeight = FontWeight.Bold, fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace)
                }
            }
            p.has("wait") -> item("wait $n") {
                Row(Modifier.padding(LocalSizes.current.side, 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp); Words(p.str("wait"), colour = Dim) }
            }
            p.has("row") -> { val at = p.str("row"); item("row $at") { Row(m, at, p.str("title"), p.str("style"), p.all("cards"), null, LocalBringIntoViewSpec.current) } }
            id == "" -> {
                val all = p.all("acts").map { it to name("act ${it.str("id")}") }
                item("acts $n") {
                    // On a low screen, many choices are one line to go along: what they're for stays in sight.
                    if (p.yes("chips") && all.size > 4 && androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp < 600) Row(Modifier.padding(vertical = 6.dp).horizontalScroll(rememberScrollState()).padding(horizontal = LocalSizes.current.side), Arrangement.spacedBy(8.dp)) { all.forEach { (x, at) -> Chip(at, x.str("words"), x.yes("on")) { m.does(x) } } }
                    else Box(Modifier.padding(vertical = 6.dp)) { Flow { all.forEach { (x, at) -> if (p.yes("chips")) Chip(at, x.str("words"), x.yes("on")) { m.does(x) } else Small(at, x.str("words"), x.yes("main"), !x.yes("off")) { m.does(x) } } } }
                }
            }
            p.obj("tap") != null -> { val at = name("tap $id"); item("line $id") { Ticked(m, p, at) } }
            else -> {
                val all = p.all("acts").map { it to name("$id ${it.str("id")}") }
                val icon = p.str("icon")
                item("line $id") {
                    Column {
                        Slab(if (icon == "") null else ({ Icon(painterResource(icon(icon)), null, Modifier.size(24.dp), Color.White) }), p.str("title"), p.words("about")) { all.forEach { (x, at) -> Small(at, x.str("words"), x.yes("main"), !x.yes("off")) { m.does(x) } } }
                        p.num("part")?.let { Far(it, Modifier.padding(horizontal = LocalSizes.current.side)) }
                    }
                }
            }
        }
    }
}
/** A line that's on or off: all of it can be pressed. */
@Composable
private fun Ticked(m: Model, p: JSONObject, at: String) {
    val on = p.yes("on")
    Row(
        Modifier.padding(LocalSizes.current.side, 5.dp).fillMaxWidth().press(at, RoundedCornerShape(16.dp), 1.01f) { p.obj("tap")?.let(m::does) }.semantics { toggleableState = ToggleableState(on) }.background(Color.White.copy(alpha = .06f)).padding(14.dp),
        Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
    ) {
        if (!p.yes("switch")) Checkbox(on, null)
        Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
            Words(p.str("title"), 16.sp, FontWeight.Bold, lines = 2)
            p.words("about").forEach { Words(it, 13.sp, colour = Dim, lines = 3) }
        }
        if (p.yes("switch")) Switch(on, null)
    }
}
private fun JSONObject.fields() = keys().asSequence().map { it to get(it) }.toList().toTypedArray()

/** Does what a button of such a page says. */
internal fun Model.does(act: JSONObject) {
    act.obj("sure")?.let { s ->
        val then = JSONObject(act.toString()).apply { remove("sure") }
        sure = Sure(s.str("title"), s.str("say"), s.str("yes")) { does(then) }
        return
    }
    act.obj("ask")?.let { act(it.str("call"), *it.pairs()) }
        ?: act.obj("open")?.let { open(it) }
        ?: act.obj("again")?.let { again(*it.fields()) }
        ?: act.str("copy").takeIf { it != "" }?.let(::copy)
        ?: act.obj("fill")?.let { f -> form = { Filled(this, f) } }
}
@Composable
private fun Filled(m: Model, f: JSONObject) {
    val fields = remember(f) { f.all("fields") }
    val now = remember(f) { mutableStateMapOf(*fields.map { it.str("key") to it.str("was") }.toTypedArray()) }
    Form(m, f.str("title"), f.str("yes"), save = {
        val set = now.map { (k, v) -> k to v.trim() }.toTypedArray()
        if (f.yes("again")) { m.again(*set); true } else f.obj("ask")!!.let { m.did(it.str("call"), *it.pairs(), *set) }
    }) {
        if (f.str("say") != "") Text(f.str("say"), color = Dim)
        fields.forEach { x -> val k = x.str("key"); Field(now[k] ?: "", x.str("label"), digits = x.yes("digits"), secret = x.yes("secret")) { now[k] = it } }
    }
}
