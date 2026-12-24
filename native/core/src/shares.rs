//! Shared libraries. Yours (src/sharing.ts): each is a private Telegram channel holding copies of the titles you picked, whole sections
//! or single ones. Telegram copies them, so nothing is uploaded again, and while the app is open each channel is kept in step with the
//! library. What a copy says about itself is a short list of fields: no watch history, profiles, My List, notes or tags.
//!
//! And other people's (src/shared.ts): channels this account is in. Their titles show in the library and play, and stay theirs. What's
//! known of them is kept on this device.
//!
//! What copies say has to be exactly what the web app writes (src/shareMeta.ts): both keep the same channels in step.
use crate::app::{lock, now, Res, Tv};
use crate::library::{build, Cat, File, Options, Title};
use crate::lists::{hash, key, keys};
use crate::pages::cat_name;
use crate::plain::{act, field, fill, main, Plain};
use nimbus_core::ffi::{client, wait, Fail};
use nimbus_core::meta::{assemble, CloudFile, Meta, RawItem};
use nimbus_core::telegram::{Copy, Error, Share};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// Single titles one share can list: they're kept as short hashes in one message.
const MAX_TITLES: usize = 250;
const MAX_SHARES: usize = 10;
/// Copied with one request.
const BATCH: usize = 50;
/// How often one is looked at when nothing changed here, and other people's are read.
const RECHECK: i64 = 30 * 60_000;
const REREAD: i64 = 15 * 60_000;
/// After a change to the library, in case there are more; but not longer than `ENOUGH` when they keep coming (pictures being made).
#[cfg(not(feature = "demo"))]
const QUIET: i64 = 15_000;
#[cfg(not(feature = "demo"))]
const ENOUGH: i64 = 120_000;
#[cfg(feature = "demo")]
const QUIET: i64 = 1000;
#[cfg(feature = "demo")]
const ENOUGH: i64 = 4000;
const FOUND: usize = 40;
const WITH_ME: &str = "nimbustv-shared-with-me";
const GONE: &str = "Its channel was deleted in Telegram. Stop sharing to remove it here.";

// ---- What copies say

fn text(v: Option<&Value>, max: usize) -> Option<Value> {
    v.filter(|v| v.as_str().is_some_and(|s| s.encode_utf16().count() <= max)).cloned()
}
fn some_text(v: Option<&Value>, max: usize) -> Option<Value> {
    text(v, max).filter(|v| v != "")
}
fn number(v: Option<&Value>) -> Option<Value> {
    v.filter(|v| v.is_number()).cloned()
}
fn pair(v: Option<&Value>) -> Option<Value> {
    v.filter(|v| v.as_array().is_some_and(|a| a.len() == 2 && a.iter().all(Value::is_number))).cloned()
}
/// Those there are, in this order.
fn fields<const N: usize>(all: [(&str, Option<Value>); N]) -> Meta {
    all.into_iter().filter_map(|(k, v)| Some((k.to_string(), v?))).collect()
}
fn clean_skips(v: Option<&Value>) -> Option<Value> {
    let s = v?.as_object()?;
    let out = fields([("v", number(s.get("v")).or(Some(json!(0)))), ("i", pair(s.get("i"))), ("ib", text(s.get("ib"), 8)), ("c", pair(s.get("c"))), ("cb", text(s.get("cb"), 8)), ("n", number(s.get("n")))]);
    (out.contains_key("i") || out.contains_key("c")).then(|| out.into())
}
fn clean_details(v: Option<&Value>) -> Option<Value> {
    let m = v?.as_object()?;
    let (t, n) = (|k: &str| text(m.get(k), 300), |k: &str| number(m.get(k)));
    let out = fields([("id", text(m.get("id"), 120)), ("t", t("t")), ("y", n("y")), ("s", n("s")), ("e", n("e")), ("en", t("en")), ("tm", n("tm")), ("ii", pair(m.get("ii"))), ("oc", n("oc")), ("sk", clean_skips(m.get("sk")))]);
    (!out.is_empty()).then(|| out.into())
}
/// Of artwork and subtitles. Fingerprints are only for finding intros, which a copy has already.
fn clean_art(v: Option<&Value>) -> Option<Value> {
    let a = v?.as_object()?;
    let of = some_text(a.get("of"), 120)?;
    let kind = a.get("k").filter(|k| ["thumb", "backdrop", "trick", "sub"].iter().any(|x| *k == x))?.clone();
    let n = |k: &str| number(a.get(k));
    Some(fields([("of", Some(of)), ("k", Some(kind)), ("i", n("i")), ("iv", n("iv")), ("tw", n("tw")), ("th", n("th")), ("cols", n("cols")), ("rows", n("rows")), ("n", n("n")), ("lang", text(a.get("lang"), 20)), ("label", text(a.get("label"), 80))]).into())
}
fn is_set(v: Option<&Value>) -> bool {
    v.is_some_and(|v| !(v.is_null() || v == "" || v == false || v.as_f64() == Some(0.0)))
}
/// A copy's details, field by field: what's in a share's channel is somebody else's text. None: it isn't one of its copies.
pub fn clean(m: &Meta) -> Option<Meta> {
    if m.get("v").and_then(Value::as_f64) != Some(1.0) { return None }
    if m.get("k").is_some_and(|k| k == "about") {
        return Some(fields([("v", Some(json!(1))), ("k", Some(json!("about"))), ("p", Some(json!("/"))), ("o", text(m.get("o"), 80)), ("n", text(m.get("n"), 120)), ("at", number(m.get("at")))]));
    }
    let so = some_text(m.get("so"), 40).filter(|_| !is_set(m.get("k")))?;
    let place = m.get("p")?.as_str()?;
    let place: String = if place.encode_utf16().count() > 300 { String::from_utf16_lossy(&place.encode_utf16().take(300).collect::<Vec<_>>()) } else { place.into() };
    let mut out = fields([("v", Some(json!(1))), ("p", Some(json!(place))), ("n", some_text(m.get("n"), 300))]);
    if let (Some(g), Some(i), Some(c)) = (some_text(m.get("g"), 40), number(m.get("i")), number(m.get("c"))) {
        out.extend(fields([("g", Some(g)), ("i", Some(i)), ("c", Some(c)), ("t", number(m.get("t")))]));
    }
    out.extend(fields([("h", some_text(m.get("h"), 64)), ("md", clean_details(m.get("md"))), ("as", clean_art(m.get("as"))), ("so", Some(so))]));
    Some(out)
}
fn is_about(i: &RawItem) -> bool {
    i.meta.as_ref().and_then(|m| m.get("k")).is_some_and(|k| k == "about")
}
fn origin(m: &Meta) -> String {
    m.get("so").and_then(Value::as_str).unwrap_or_default().into()
}
fn in_order(items: &[RawItem]) -> Vec<&RawItem> {
    let mut all: Vec<&RawItem> = items.iter().collect();
    all.sort_by_key(|i| i.id);
    all
}
/// Whose it is, and what it's called. None: a channel with a name like a share's, but not one.
pub fn about(items: &[RawItem]) -> Option<(Option<String>, Option<String>)> {
    let first = in_order(items).into_iter().find(|i| is_about(i))?;
    let m = first.meta.as_ref().and_then(clean).unwrap_or_default();
    let word = |k: &str| m.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
    Some((word("o"), word("n")))
}
/// The copies in somebody's share, one of each.
pub fn copies(items: &[RawItem]) -> Vec<RawItem> {
    let mut seen = HashSet::new();
    in_order(items).into_iter().filter(|i| !i.folder_marker).filter_map(|i| {
        let m = clean(i.meta.as_ref()?).filter(|m| !m.contains_key("k"))?;
        seen.insert(origin(&m)).then(|| RawItem { meta: Some(m), raw: None, ..i.clone() })
    }).collect()
}
/// What the copy of a part of a file says, and the name that goes with it. `of`: the video it is or belongs to. A video's copy keeps
/// that as its own id, and artwork and subtitles point at it, so they stay together though every copy is another message.
pub fn copy_of(part: &RawItem, f: &CloudFile, of: Option<&str>) -> (Meta, String) {
    let none = Meta::new();
    let base = part.meta.as_ref().unwrap_or(&none);
    let get = |k: &str| base.get(k).filter(|v| is_set(Some(v))).cloned();
    let n = get("n").or_else(|| (f.part_count == 1 && f.name != part.name).then(|| json!(f.name)));
    let mut out = fields([("v", Some(json!(1))), ("p", get("p").or_else(|| Some(json!(f.folder)))), ("n", n.clone())]);
    if let Some(g) = get("g").filter(|_| base.get("c").and_then(Value::as_f64).unwrap_or(1.0) > 1.0) {
        out.extend(fields([("g", Some(g)), ("i", get("i").or(Some(json!(0)))), ("c", get("c")), ("t", get("t"))]));
    }
    if let Some(h) = get("h") { out.insert("h".into(), h); }
    let first = f.parts.first().is_some_and(|p| (&p.src, p.id) == (&part.src, part.id));
    if let Some(Value::Object(mut a)) = get("as") {
        if let Some(of) = of { a.insert("of".into(), json!(of)); }
        if let Some(a) = clean_art(Some(&a.into())) { out.insert("as".into(), a); }
    } else if first {
        let mut d = base.get("md").and_then(Value::as_object).cloned().unwrap_or_default();
        if let Some(of) = of { d.insert("id".into(), json!(of)); }
        if let Some(d) = clean_details(Some(&d.into())) { out.insert("md".into(), d); }
    }
    out.insert("so".into(), json!(format!("{}:{}", part.src, part.id)));
    (clean(&out).unwrap_or(out), n.and_then(|n| n.as_str().map(str::to_string)).unwrap_or_else(|| part.name.clone()))
}
#[derive(Default)]
pub struct Plan {
    pub add: Vec<Copy>,
    /// The copy, and what it has to say.
    pub edit: Vec<(i64, Copy)>,
    pub remove: Vec<i64>,
}
/// What makes a channel hold exactly these: missing ones added, others' words changed, and the rest removed (not shared any more, copied
/// by two devices at once, or left without words by a copy that was cut off).
pub fn plan(wanted: &[Copy], there: &[RawItem]) -> Plan {
    let by: HashMap<String, &Copy> = wanted.iter().map(|w| (origin(&w.meta), w)).collect();
    let mut p = Plan::default();
    let mut have: HashMap<String, (i64, Meta)> = HashMap::new();
    for i in in_order(there).into_iter().filter(|i| !is_about(i)) {
        match i.meta.as_ref().and_then(clean).map(|m| (origin(&m), m)).filter(|(so, _)| by.contains_key(so) && !have.contains_key(so)) {
            Some((so, m)) => { have.insert(so, (i.id, m)); }
            None => p.remove.push(i.id),
        }
    }
    for w in wanted {
        match have.get(&origin(&w.meta)) {
            None => p.add.push(w.clone()),
            Some((id, m)) => if *m != w.meta { p.edit.push((*id, w.clone())) },
        }
    }
    // The videos first, then pictures and subtitles, the seek bar's little pictures last.
    p.add.sort_by_key(|w| match w.meta.get("as").and_then(|a| a["k"].as_str()) { None => 0, Some("thumb" | "backdrop") => 1, Some("sub") => 2, _ => 3 });
    p
}

// ---- Your shares

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Def {
    pub id: String,
    pub n: String,
    /// The channel.
    pub ch: String,
    pub ah: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lk: Option<String>,
    /// Whole sections, and single titles by the hash of their key.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub cs: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub ti: Vec<String>,
    pub t: i64,
}
/// Each with its messages, the newest one first: that's the one that counts.
pub fn shares_in(items: &[RawItem]) -> Vec<(Def, Vec<RawItem>)> {
    let mut by: HashMap<String, Vec<(Def, i64, &RawItem)>> = HashMap::new();
    for i in items.iter().filter(|i| i.folder_marker && i.src == "main") {
        let Some(m) = i.meta.as_ref().filter(|m| m.get("k").is_some_and(|k| k == "share")) else { continue };
        let Some(d) = m.get("sd").and_then(|d| serde_json::from_value::<Def>(d.clone()).ok()).filter(|d| !d.id.is_empty() && !d.ch.is_empty()) else { continue };
        by.entry(d.id.clone()).or_default().push((d, m.get("at").and_then(Value::as_i64).unwrap_or(0), i));
    }
    let mut out: Vec<_> = by.into_values().map(|mut all| {
        all.sort_by_key(|x| std::cmp::Reverse((x.1, x.2.id)));
        (all[0].0.clone(), all.iter().map(|x| x.2.clone()).collect::<Vec<_>>())
    }).collect();
    out.sort_by_key(|x| (x.0.t, x.0.id.clone()));
    out
}
pub fn holds(d: &Def, t: &Title) -> bool {
    d.cs.iter().any(|c| c == t.cat.id()) || !d.ti.is_empty() && keys(t).iter().any(|k| d.ti.contains(&hash(k)))
}
/// Yours to share: not other people's, and nothing from the vault.
fn own(f: &CloudFile) -> bool {
    (f.src == "main" || f.src == "saved") && f.parts.iter().all(|p| p.raw.is_none() && !p.meta.as_ref().is_some_and(|m| m.contains_key("vk") || m.contains_key("vo")))
}
/// What its channel should hold: every copy of each title with its artwork and subtitles. And how many titles that is.
pub fn wanted(d: &Def, files: &[File]) -> (Vec<Copy>, usize) {
    let mine: Vec<File> = files.iter().filter(|f| own(f)).cloned().collect();
    let titles = build(&mine, &HashMap::new(), &Options { can_hevc: true, profile: "main".into(), ..Default::default() });
    let mut out: Vec<Copy> = vec![];
    let mut at: HashMap<String, usize> = HashMap::new();
    let mut add = |f: &File, of: Option<&str>| for p in f.parts.iter().filter(|p| p.src == "main" || p.src == "saved") {
        let (meta, name) = copy_of(p, f, of);
        let c = Copy { src: p.src.clone(), id: p.id, name, meta };
        let so = origin(&c.meta);
        match at.get(&so) { Some(i) => out[*i] = c, None => { at.insert(so, out.len()); out.push(c) } }
    };
    let mut n = 0;
    for t in titles.iter().filter(|t| holds(d, t)) {
        n += 1;
        for v in t.all() {
            let of = Some(v.id.as_str());
            add(&v.file, of);
            for f in v.art.thumb.iter().chain(&v.art.backdrop).chain(&v.art.subs) { add(f, of) }
            for s in &v.sidecars { add(&s.file, None) }
            for f in &v.art.trick { add(f, of) }
        }
    }
    (out, n)
}
fn signature(w: &[Copy]) -> String {
    let mut all: Vec<String> = w.iter().map(|c| json!(c.meta).to_string()).collect();
    all.sort_unstable();
    hash(&all.join("\n"))
}

/// How far its channel is.
#[derive(Default)]
struct Stand {
    state: &'static str,
    titles: usize,
    done: usize,
    of: usize,
    trouble: String,
    /// What it held when it was right, and the library that was read from.
    sig: Option<String>,
    looked: u64,
    /// Not before this, whatever happens; and at this time also if nothing does.
    until: i64,
    next: i64,
}
/// Another person's library.
#[derive(Clone, Serialize, Deserialize)]
pub struct Theirs {
    #[serde(flatten)]
    share: Share,
    owner: Option<String>,
    name: Option<String>,
    items: Vec<RawItem>,
}
impl Theirs {
    fn called(&self) -> &str {
        self.name.as_deref().unwrap_or(&self.share.title)
    }
}
/// What's being chosen, for a new one or (`id`) one there is.
#[derive(Default)]
struct Draft {
    turn: u64,
    id: Option<String>,
    name: String,
    cs: Vec<String>,
    picked: HashSet<String>,
    q: String,
    /// Made or changed: which one it is.
    done: Option<String>,
}
#[derive(Default)]
pub struct Shares {
    stands: HashMap<String, Stand>,
    /// To be looked at now.
    want: HashSet<String>,
    busy: bool,
    /// The library it was, when that last changed, and the first change nothing was done about.
    seen: u64,
    moved: i64,
    since: i64,
    theirs: Vec<Theirs>,
    /// When they were read, and whether that's going on.
    read: i64,
    reading: bool,
    trouble: String,
    said: String,
    draft: Option<Draft>,
    turn: u64,
}
#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Wish {
    name: Option<String>,
    /// Taken or not, the other way around.
    cat: Option<Cat>,
    title: Option<String>,
    q: Option<String>,
}

fn many(n: usize, one: &str) -> String {
    format!("{n} {one}{}", if n == 1 { "" } else { "s" })
}
fn is_picked(p: &HashSet<String>, t: &Title) -> bool {
    p.contains(&hash(&key(t))) || keys(t).iter().any(|k| p.contains(&hash(k)))
}
/// "tvShareSet" with this.
fn set(w: Value) -> Value {
    let mut w = w;
    w["call"] = json!("tvShareSet");
    json!({ "ask": w })
}

impl Tv {
    fn sharer(&self) -> Res<()> {
        if self.profile()?.is_kid() { Err("Kids can't share. Switch to another profile first.".into()) } else { Ok(()) }
    }
    fn first_name(&self) -> Option<String> {
        self.kept.get::<String>("account").and_then(|a| a.split_whitespace().next().map(|n| n.chars().take(40).collect()))
    }
    fn my_defs(&self) -> Vec<(Def, Vec<RawItem>)> {
        client().map(|c| shares_in(&c.stored())).unwrap_or_default()
    }
    /// The libraries this account shares, by their channels.
    pub fn my_shares(&self) -> Vec<String> {
        self.my_defs().into_iter().map(|d| d.0.ch).collect()
    }

    // ---- Making, changing and stopping one

    fn save_share(&self, d: &Def, old: &[RawItem]) -> Res<()> {
        let mut m = Meta::from_iter([("v", json!(1)), ("k", json!("share")), ("p", json!("/")), ("sd", json!(d))].map(|(k, v)| (k.to_string(), v)));
        m.insert("at".into(), json!(now()));
        if crate::people::length(&m) > crate::people::MARKER_MAX { return Err("Too many single titles for one share. Share a whole section instead, or take a few off.".into()) }
        wait(client()?.keep_marker(&m, old))?;
        Ok(())
    }
    /// What was chosen becomes a share, or what one holds.
    pub fn share_save(self: &Arc<Self>) -> Res<()> {
        self.sharer()?;
        if self.away() { return Err("You're offline. Connect to the internet to share.".into()) }
        let (id, name, cs, ti) = {
            let s = lock(&self.shares);
            let d = s.draft.as_ref().filter(|d| d.done.is_none()).ok_or("Open Share your library again.")?;
            (d.id.clone(), d.name.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect::<String>(), d.cs.clone(), self.singles(d)?)
        };
        if name.is_empty() { return Err("Give the share a name.".into()) }
        if cs.is_empty() && ti.is_empty() { return Err(if id.is_some() { "Pick a section or at least one title, or stop sharing instead." } else { "Pick a section or at least one title." }.into()) }
        if ti.len() > MAX_TITLES { return Err(format!("A share lists up to {MAX_TITLES} single titles. Share a whole section instead.").into()) }
        let all = self.my_defs();
        let done = if let Some(id) = id {
            let (d, old) = all.into_iter().find(|x| x.0.id == id).ok_or("This share was stopped on another device.")?;
            self.save_share(&Def { cs, ti, ..d }, &old)?;
            id
        } else {
            if all.len() >= MAX_SHARES { return Err(format!("You can have up to {MAX_SHARES} shares. Stop one first.").into()) }
            let about = fields([("v", Some(json!(1))), ("k", Some(json!("about"))), ("p", Some(json!("/"))), ("o", self.first_name().map(Into::into)), ("n", Some(json!(name))), ("at", Some(json!(now())))]);
            let (ch, link) = wait::<_, Fail>(async { Ok(client()?.telegram().make_share(&name, &about).await?) })?;
            let d = Def { id: crate::adding::id(), n: name, ch: ch.id.clone(), ah: ch.hash, lk: Some(link), cs, ti, t: now() };
            if let Err(e) = self.save_share(&d, &[]) {
                let _ = wait::<_, Fail>(async { Ok(client()?.telegram().delete_share(&ch.id).await?) });
                return Err(e);
            }
            d.id
        };
        let mut s = lock(&self.shares);
        if let Some(d) = &mut s.draft { d.done = Some(done.clone()) }
        s.want.insert(done);
        drop(s);
        self.stir();
        self.shares_go_on();
        Ok(())
    }
    /// Its channel is deleted, so everyone in it loses it.
    pub fn share_stop(&self, id: &str) -> Res<()> {
        self.sharer()?;
        let Some((d, old)) = self.my_defs().into_iter().find(|x| x.0.id == id) else { return Ok(()) };
        let c = client()?;
        c.telegram().share_known(&d.ch, &d.ah);
        wait::<_, Fail>(async { c.telegram().delete_share(&d.ch).await?; c.drop_markers(&old).await; Ok(()) })?;
        lock(&self.shares).stands.remove(id);
        self.stir();
        Ok(())
    }

    // ---- Keeping them in step

    /// Every few seconds: looks at those that may have to change, one after the other, and reads other people's again.
    pub fn shares_go_on(self: &Arc<Self>) {
        let Ok(c) = client() else { return };
        if self.away() || !c.fresh() { return }
        let mut s = lock(&self.shares);
        if !s.reading && now() - s.read > REREAD {
            s.reading = true;
            let (me, look) = (self.clone(), s.read == 0);
            std::thread::spawn(move || me.read_theirs(look));
        }
        let at = c.changes();
        if at != s.seen {
            (s.seen, s.moved) = (at, now());
            if s.since == 0 { s.since = now() }
        }
        if s.busy { return }
        let quiet = now() - s.moved >= QUIET || s.since > 0 && now() - s.since >= ENOUGH;
        let due: Vec<Def> = shares_in(&c.stored()).into_iter().map(|d| d.0).filter(|d| {
            let st = s.stands.get(&d.id);
            s.want.contains(&d.id) || st.map_or(quiet, |x| now() >= x.until && (quiet && x.looked != at || now() >= x.next))
        }).collect();
        if quiet { s.since = 0 }
        if due.is_empty() { return }
        s.busy = true;
        drop(s);
        let me = self.clone();
        std::thread::spawn(move || {
            for d in due {
                if me.closed() { break }
                me.bring_up(&d);
            }
            lock(&me.shares).busy = false;
        });
    }
    fn stand(&self, id: &str, f: impl FnOnce(&mut Stand)) {
        f(lock(&self.shares).stands.entry(id.into()).or_default());
        self.stir();
    }
    /// Makes its channel hold what it should.
    fn bring_up(self: &Arc<Self>, d: &Def) {
        let Ok(c) = client() else { return };
        let asked = lock(&self.shares).want.remove(&d.id);
        let at = c.changes();
        let (want, titles) = wanted(d, &c.every().into_iter().map(Arc::new).collect::<Vec<_>>());
        let sig = signature(&want);
        {
            let mut s = lock(&self.shares);
            let x = s.stands.entry(d.id.clone()).or_default();
            x.looked = at;
            if !asked && now() < x.next && x.sig.as_ref() == Some(&sig) { return }
        }
        self.stand(&d.id, |x| (x.state, x.titles) = ("checking", titles));
        let tg = c.telegram();
        tg.share_known(&d.ch, &d.ah);
        let src = format!("share:{}", d.ch);
        let done = wait::<_, Fail>(async {
            Ok(async {
                let p = plan(&want, &tg.share_items(&d.ch).await?);
                let of = p.add.len() + p.edit.len() + p.remove.len();
                let mut done = p.remove.len();
                let copying = |done: usize| self.stand(&d.id, |x| (x.state, x.done, x.of) = ("copying", done, of));
                if !p.remove.is_empty() { tg.remove(&src, &p.remove).await? }
                let mut missed = 0;
                for some in p.add.chunks(BATCH) {
                    copying(done);
                    if self.closed() { return Err(Error::Offline) }
                    missed += tg.copy_to_share(&d.ch, some).await?;
                    done += some.len();
                }
                for (id, w) in &p.edit {
                    if done % 10 == 0 { copying(done) }
                    tg.update_meta(&src, *id, &w.name, &w.meta).await?;
                    done += 1;
                }
                Ok(missed)
            }.await)
        }).unwrap_or(Err(Error::Offline));
        self.stand(&d.id, |x| match done {
            // Copies that didn't arrive are tried again the next time.
            Ok(missed) => (x.state, x.sig, x.next) = ("ok", (missed == 0).then_some(sig), now() + RECHECK),
            Err(e) if e.party_over() => (x.state, x.trouble, x.next) = ("gone", GONE.into(), now() + RECHECK),
            Err(e) => {
                let wait = e.flood().map(|s| s.max(1));
                (x.state, x.next) = ("trouble", now() + wait.map_or(5 * 60_000, |s| (s + 2) * 1000));
                // Telegram limits how fast messages are sent.
                if let Some(s) = wait { x.until = x.next; x.trouble = format!("Telegram asked to wait {}; copying carries on then.", if s < 120 { format!("{s} s") } else { format!("{} min", (s + 59) / 60) }) } else { x.trouble = e.to_string() }
            }
        });
    }

    // ---- What other people share

    /// Those known from the last time, before Telegram answers.
    pub fn shares_begin(&self) {
        let Ok(c) = client() else { return };
        let had: Vec<Theirs> = self.kept.get(WITH_ME).unwrap_or_default();
        for t in &had { c.telegram().share_known(&t.share.id, &t.share.hash) }
        lock(&self.shares).theirs = had;
        self.show_theirs(false);
    }
    fn show_theirs(&self, keep: bool) {
        let Ok(c) = client() else { return };
        let s = lock(&self.shares);
        if self.closed() { return }
        if keep { self.kept.set(WITH_ME, &s.theirs) }
        c.set_shared(s.theirs.iter().flat_map(|t| assemble(&t.items).files).collect());
        drop(s);
        self.stir();
    }
    fn read_one(&self, share: &Share) -> Result<Option<Theirs>, Error> {
        let items = wait::<_, Fail>(async { let c = client()?; c.telegram().share_known(&share.id, &share.hash); Ok(c.telegram().share_items(&share.id).await) }).unwrap_or(Err(Error::Offline))?;
        Ok(about(&items).map(|(owner, name)| Theirs { share: share.clone(), owner, name, items: copies(&items) }))
    }
    /// `look`: also for new ones, joined in Telegram.
    fn read_theirs(&self, look: bool) {
        self.stir();
        let mut known: Vec<Share> = lock(&self.shares).theirs.iter().map(|t| t.share.clone()).collect();
        let had: HashSet<String> = known.iter().map(|s| s.id.clone()).collect();
        let mut trouble = None;
        if look {
            match wait::<_, Fail>(async { Ok(client()?.telegram().shares().await?) }) {
                Ok(found) => known.extend(found.into_iter().filter(|f| !had.contains(&f.id))),
                Err(e) => trouble = Some(e.text),
            }
        }
        let mut changed = false;
        for k in &known {
            let got = self.read_one(k);
            let mut s = lock(&self.shares);
            let place = s.theirs.iter().position(|t| t.share.id == k.id);
            match (got, place) {
                (Ok(Some(new)), Some(i)) => { changed |= s.theirs[i].items != new.items || s.theirs[i].called() != new.called() || s.theirs[i].owner != new.owner; s.theirs[i] = new }
                // Left meanwhile.
                (Ok(Some(_)), None) if had.contains(&k.id) => {}
                (Ok(Some(new)), None) => { s.theirs.push(new); changed = true }
                // Stopped by its owner, or this account was removed.
                (Ok(None), Some(i)) => { s.theirs.remove(i); changed = true }
                (Err(e), Some(i)) if e.party_over() => { s.theirs.remove(i); changed = true }
                (Err(e), _) if !e.party_over() => trouble = Some(e.to_string()),
                _ => {}
            }
        }
        if changed { self.show_theirs(true) }
        let mut s = lock(&self.shares);
        // After trouble, again in two minutes.
        s.read = if trouble.is_some() { (now() - REREAD + 120_000).max(1) } else { now() };
        (s.reading, s.trouble) = (false, trouble.unwrap_or_default());
        drop(s);
        self.stir();
    }
    /// Looks for new ones now.
    pub fn shared_check(self: &Arc<Self>) -> Res<()> {
        if self.away() { return Err("You're offline. Connect to the internet first.".into()) }
        let mut s = lock(&self.shares);
        if !s.reading {
            (s.reading, s.said) = (true, String::new());
            let me = self.clone();
            std::thread::spawn(move || me.read_theirs(true));
        }
        Ok(())
    }
    pub fn shared_join(&self, link: &str) -> Res<()> {
        self.sharer()?;
        if self.away() { return Err("You're offline. Connect to the internet to join.".into()) }
        let share = wait::<_, Fail>(async { Ok(client()?.telegram().join_share(link).await?) })?;
        let Some(new) = self.read_one(&share)? else {
            // Joined, but it isn't a shared library after all.
            let _ = wait::<_, Fail>(async { Ok(client()?.telegram().leave_share(&share.id).await?) });
            return Err("That link isn't for a shared library, or it was stopped.".into());
        };
        let mut s = lock(&self.shares);
        s.said = format!("Joined: {}. Its titles are in your library.", new.called());
        s.theirs.retain(|t| t.share.id != share.id);
        s.theirs.push(new);
        drop(s);
        self.show_theirs(true);
        Ok(())
    }
    pub fn shared_leave(&self, id: &str) -> Res<()> {
        self.sharer()?;
        if self.away() { return Err("You're offline. Connect to the internet to leave.".into()) }
        wait::<_, Fail>(async { Ok(client()?.telegram().leave_share(id).await?) })?;
        let mut s = lock(&self.shares);
        s.said.clear();
        s.theirs.retain(|t| t.share.id != id);
        drop(s);
        self.show_theirs(true);
        Ok(())
    }
    /// Its owner's name or its own, for "From …".
    pub fn share_name(&self, id: &str) -> String {
        lock(&self.shares).theirs.iter().find(|t| t.share.id == id).map_or_else(|| "a shared library".into(), |t| t.owner.clone().unwrap_or_else(|| t.called().into()))
    }
    /// "From Alex", when every video of it plays from one such library.
    pub fn share_of(&self, t: &Title) -> Option<String> {
        let from: HashSet<Option<&str>> = t.videos.iter().map(|v| v.file.src.strip_prefix("share:")).collect();
        let id = from.iter().next().copied().flatten().filter(|_| from.len() == 1)?;
        Some(format!("From {}", self.share_name(id)))
    }

    // ---- The pages

    /// Your shares.
    pub fn share_page(&self) -> Res<Value> {
        self.sharer()?;
        let titles = self.all()?;
        let away = self.away();
        let s = lock(&self.shares);
        let mut p = Plain::new("Share your library");
        p.say("Share movies and shows with friends: whole sections, or titles you pick. They watch in Nimbus TV with their own Telegram account. They don't see what you watched, your profiles or My List, and nothing is uploaded again.");
        let off = |mut a: Value, no: bool| { if no { a["off"] = json!(true) } a };
        p.acts(vec![off(main(act("new", "New share…", json!({ "open": { "call": "tvShareEdit", "turn": s.turn } }))), away || titles.is_empty())]);
        let all = self.my_defs();
        for (d, _) in &all {
            let what = d.cs.iter().map(|c| serde_json::from_value(json!(c)).map_or_else(|_| c.clone(), |c| cat_name(c).to_string())).chain((!d.ti.is_empty()).then(|| many(d.ti.len(), "single title"))).collect::<Vec<_>>().join(" · ");
            let mine = || titles.iter().filter(|t| holds(d, t) && t.all().any(|v| !v.file.src.starts_with("share:"))).count();
            let (state, part) = match s.stands.get(&d.id) {
                None => (many(mine(), "title"), None),
                Some(x) => match x.state {
                    "checking" => (format!("{} · Checking…", many(x.titles, "title")), None),
                    "copying" => (format!("{} · Copying {} of {}…", many(x.titles, "title"), x.done, x.of), Some(x.done as f64 / x.of.max(1) as f64)),
                    "ok" => (format!("{} · Up to date", many(x.titles, "title")), None),
                    _ => (x.trouble.clone(), None),
                },
            };
            let mut stop = act("stop", "Stop sharing", json!({ "ask": { "call": "tvShareStop", "id": d.id } }));
            stop["sure"] = json!({ "title": format!("Stop sharing “{}”?", d.n), "yes": "Stop sharing", "say": "Its Telegram channel is deleted, so everyone you invited loses it. Your own library doesn't change. Anything they downloaded to their devices stays there." });
            p.line(&format!("share {}", d.id), &d.n, &[&what, &state], json!({ "icon": "share", "part": part, "acts": [
                off(act("invite", "Invite…", json!({ "open": { "call": "tvShareInvite", "id": d.id } })), d.lk.is_none()),
                off(act("change", "Change…", json!({ "open": { "call": "tvShareEdit", "id": d.id, "turn": s.turn } })), away), off(stop, away),
            ] }));
        }
        if !all.is_empty() { p.say("New movies and episodes in a shared section are added while Nimbus TV is open on one of your devices. Friends can also open a share's channel in Telegram itself.") }
        if away { p.bad("You're offline. Connect to the internet to share.") }
        Ok(p.done())
    }
    /// The link, for whoever may see it.
    pub fn share_invite(&self, id: &str) -> Res<Value> {
        self.sharer()?;
        let d = self.my_defs().into_iter().find(|d| d.0.id == id).ok_or("This share was stopped on another device.")?.0;
        let mut p = Plain::new(&format!("Invite to “{}”", d.n));
        let link = d.lk.unwrap_or_default();
        p.say("Scan it with your phone and send it to the friends you share with. They open it, join in Telegram, then open Nimbus TV with that Telegram account: the titles are in their library. (Or they paste it in Settings, Shared with you.)");
        p.acts(vec![main(act("copy", "Copy link", json!({ "copy": link })))]);
        p.link(&link);
        p.say("Anyone with the link can join, so send it only to people you share with.");
        Ok(p.done())
    }
    /// The titles taken that aren't in a section that's taken, as they're kept.
    fn singles(&self, d: &Draft) -> Res<Vec<String>> {
        Ok(self.all()?.iter().filter(|t| t.cat != Cat::Unsorted && !d.cs.iter().any(|c| c == t.cat.id()) && is_picked(&d.picked, t)).map(|t| hash(&key(t))).collect())
    }
    /// Choosing what a new one holds, or one there is. `turn`: which opening of this page it is.
    pub fn share_edit(&self, id: Option<&str>, turn: u64) -> Res<Value> {
        self.sharer()?;
        let titles = self.all()?;
        let had = id.map(|i| self.my_defs().into_iter().find(|d| d.0.id == i).ok_or("This share was stopped on another device.")).transpose()?.map(|d| d.0);
        let mut s = lock(&self.shares);
        if s.draft.as_ref().is_none_or(|d| d.turn != turn || d.id.as_deref() != id) {
            s.turn += 1;
            s.draft = Some(match &had {
                Some(h) => Draft { turn, id: Some(h.id.clone()), name: h.n.clone(), cs: h.cs.clone(), picked: titles.iter().filter(|t| holds(&Def { ti: h.ti.clone(), ..Default::default() }, t)).map(|t| hash(&key(t))).collect(), ..Default::default() },
                None => Draft { turn, name: self.first_name().map_or("My library".into(), |n| format!("{n}'s library")), ..Default::default() },
            });
        }
        let Some(d) = s.draft.as_ref() else { return Err("Open Share your library again.".into()) };
        if let Some(done) = d.done.clone() {
            if id.is_none() { drop(s); return self.share_invite(&done) }
            let mut p = Plain::new(&format!("Change “{}”", d.name));
            p.say("Saved. Its channel is brought up to date in the background.");
            return Ok(p.done());
        }
        let mut p = Plain::new(&had.as_ref().map_or("New share".into(), |h| format!("Change “{}”", h.n)));
        if had.is_none() {
            p.line("name", "Name", &[&d.name, "Your friends see it"], json!({ "acts": [act("rename", "Change…", fill("What's it called?", "Your friends see this name.", "Save", vec![field("name", "Name", &d.name)], json!({ "call": "tvShareSet" })))] }));
        }
        let singles = self.singles(d)?;
        let mut save = main(act("save", if had.is_some() { "Save" } else { "Share" }, json!({ "ask": { "call": "tvShareSave" } })));
        if d.cs.is_empty() && singles.is_empty() { save["off"] = json!(true) }
        p.head("Whole sections");
        p.say("What you add to them later is shared too.");
        for c in [Cat::Movies, Cat::Series, Cat::Anime, Cat::Unsorted] {
            let (n, on) = (titles.iter().filter(|t| t.cat == c).count(), d.cs.iter().any(|x| x == c.id()));
            if n == 0 && !on { continue }
            p.line(&format!("cat {}", c.id()), cat_name(c), &[&many(n, "title")], json!({ "on": on, "tap": act("tap", cat_name(c), set(json!({ "cat": c.id() }))) }));
        }
        p.head(&format!("Or single titles{}", if singles.is_empty() { String::new() } else { format!(" · {} picked", singles.len()) }));
        let words = crate::js::norm(&d.q);
        let fits = |t: &Title| { let n = crate::js::norm(&format!("{} {}", t.name, t.year.map(|y| y.to_string()).unwrap_or_default())); words.split(' ').all(|w| n.contains(w)) };
        let mut list: Vec<(&Title, bool)> = titles.iter().filter(|t| t.cat != Cat::Unsorted && !d.cs.iter().any(|c| c == t.cat.id()) && fits(t)).map(|t| (t, is_picked(&d.picked, t))).collect();
        list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| crate::js::by_name(&a.0.name, &b.0.name)));
        let mut acts = vec![save, act("find", &if d.q.is_empty() { "Find a title…".to_string() } else { format!("“{}”", d.q) }, fill("Find a title", "", "Find", vec![field("q", "Name", &d.q)], json!({ "call": "tvShareSet" })))];
        if !d.q.is_empty() { acts.push(act("none", "Clear search", set(json!({ "q": "" })))) }
        p.acts(acts);
        if singles.len() > MAX_TITLES { p.bad(&format!("Up to {MAX_TITLES} single titles: share a whole section instead.")) }
        if list.is_empty() { p.say(if d.q.is_empty() { "Every title is in a picked section." } else { "No title matches." }) }
        for (t, on) in list.iter().take(FOUND) {
            p.line(&t.id, &t.name, &[&t.year.map(|y| y.to_string()).unwrap_or_default()], json!({ "on": on, "tap": act("tap", &t.name, set(json!({ "title": t.id }))) }));
        }
        if list.len() > FOUND { p.say(&format!("And {} more: find them by name.", list.len() - FOUND)) }
        Ok(p.done())
    }
    pub fn share_set(&self, w: Wish) -> Res<()> {
        let titles = self.all()?;
        let mut s = lock(&self.shares);
        let Some(d) = &mut s.draft else { return Ok(()) };
        if let Some(n) = w.name { d.name = n.trim().chars().take(60).collect() }
        if let Some(q) = w.q { d.q = q.trim().into() }
        if let Some(c) = w.cat {
            if d.cs.iter().any(|x| x == c.id()) { d.cs.retain(|x| x != c.id()) } else { d.cs.push(c.id().into()) }
        }
        if let Some(t) = w.title.and_then(|id| titles.iter().find(|t| t.id == id)) {
            if is_picked(&d.picked, t) {
                for k in keys(t).iter().chain([&key(t)]) { d.picked.remove(&hash(k)); }
            } else { d.picked.insert(hash(&key(t))); }
        }
        drop(s);
        self.stir();
        Ok(())
    }
    /// Other people's.
    pub fn shared_page(&self) -> Res<Value> {
        self.sharer()?;
        let titles = self.all()?;
        let away = self.away();
        let s = lock(&self.shares);
        let mut p = Plain::new("Shared with you");
        p.say("Libraries friends share with you. Their titles show in your library and play like your own, but stay theirs: you can't change or delete them. What you watch stays yours.");
        let off = |mut a: Value| { if away { a["off"] = json!(true) } a };
        for t in &s.theirs {
            let src = format!("share:{}", t.share.id);
            let n = titles.iter().filter(|x| x.all().any(|v| v.file.src == src)).count();
            let mut leave = act("leave", "Leave", json!({ "ask": { "call": "tvSharedLeave", "id": t.share.id } }));
            leave["sure"] = json!({ "title": format!("Leave “{}”?", t.called()), "yes": "Leave", "say": "Its titles go from your library. To watch them again, you'd need the invite link again." });
            let who = t.owner.as_ref().map(|o| format!("Shared by {o} · ")).unwrap_or_default();
            p.line(&src, t.called(), &[&format!("{who}{}", many(n, "title"))], json!({ "icon": "share", "acts": [act("see", "See its titles", json!({ "open": { "call": "tvSource", "id": src } })), off(leave)] }));
        }
        if s.theirs.is_empty() { p.say("Nothing yet. When someone shares their library with you, open their invite link on your phone and join in Telegram: it shows up here.") }
        let mut check = off(act("check", "Check again", json!({ "ask": { "call": "tvSharedCheck" } })));
        if s.reading { check["off"] = json!(true) }
        p.acts(vec![off(main(act("join", "Join with a link…", fill("Join a shared library", "Paste its invite link.", "Join", vec![field("link", "https://t.me/+…", "")], json!({ "call": "tvSharedJoin" }))))), check]);
        if s.reading { p.wait("Checking…") }
        p.bad(&s.trouble);
        p.say(&s.said);
        Ok(p.done())
    }
}
