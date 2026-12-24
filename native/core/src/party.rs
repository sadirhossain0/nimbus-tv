//! Watching together, the same way as the web app (src/party.ts, src/partyMeta.ts), so people on either are in one party.
//!
//! A party is a small Telegram group, made by whoever starts it. Each device in it writes a line when someone plays, pauses or
//! jumps, and everyone's player follows. Lines are taken in Telegram's order, so two people acting at once settle on the later one.
//! Only what people do is sent, never what a player does by itself (loading, the sleep timer, "Are you still watching?"). Whoever
//! started it also sends where it's playing every 15 seconds, so a player that drifted catches up.
//!
//! An app's player says a few times a second where it is (`here`), and gets what to do about it; and says what the person did
//! (`did`). Outside the player `bar` has what to show, and what to open.
use crate::app::{lock, now, Res, Tv};
use crate::info::Sort;
use crate::library::{next_up, Kind, Title, Video};
use crate::plain::{act, field, fill, main, Plain};
use crate::tmdb::Known;
use crate::versions::details;
use crate::watching::clock;
use nimbus_core::ffi::{client, wait, Fail};
use nimbus_core::telegram::{Error, Party as Group};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::sync::{Arc, MutexGuard};
use std::time::Duration;

const TAG: &str = "nimbus-party:";
/// Parties you started are ended after this long (a forgotten one doesn't stay forever).
const STALE: i64 = 12 * 3600 * 1000;
const HEARTBEAT: i64 = 15_000;
/// Time for a line to get here, added to a playing position (s).
const LATENCY: f64 = 0.4;
const SAVED: &str = "nimbustv-party";
#[cfg(feature = "demo")]
static BY_HAND: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

// ---- Lines

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Ev {
    /// Joined: asks for the state.
    Hi,
    /// Playing or paused, and where; `w`: which video.
    St,
    /// Still playing here, only to correct drift.
    Hb,
    Bye,
    End,
    /// The first line.
    About,
}
/// Which video: the sender's file, and what else lets someone else's app find its own copy.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct What {
    /// The sender's file key. (Only unique in its account: "m:main:4" is someone else's too.)
    k: String,
    /// The sender's Telegram account.
    #[serde(skip_serializing_if = "Option::is_none")]
    u: Option<String>,
    /// The original message ("main:123"): a shared copy's origin, or the sender's own file.
    #[serde(skip_serializing_if = "Option::is_none")]
    so: Option<String>,
    /// Shared libraries this video is in on the sender's side.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    ch: Vec<String>,
    /// TMDB's number, and whether it's a movie or a show.
    #[serde(skip_serializing_if = "Option::is_none")]
    tm: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tt: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    s: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    e: Option<i64>,
    /// Length (s).
    #[serde(skip_serializing_if = "Option::is_none")]
    d: Option<i64>,
    n: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    y: Option<i64>,
}
#[derive(Clone, Debug, Serialize)]
struct Event {
    v: i64,
    ev: Ev,
    /// The sender's device and name.
    d: String,
    n: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pl: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    at: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    w: Option<What>,
    /// In answer to this device's hi.
    #[serde(skip_serializing_if = "Option::is_none")]
    to: Option<String>,
}

fn short(v: &Value, most: usize) -> Option<String> {
    v.as_str().filter(|s| s.encode_utf16().count() <= most).map(Into::into)
}
fn number(v: &Value) -> Option<f64> {
    v.as_f64().filter(|n| (0.0..1e6).contains(n))
}
/// These are other people's words: read field by field, and what doesn't fit isn't there.
fn read_what(x: &Value) -> Option<What> {
    let whole = |k: &str| number(&x[k]).map(|n| n as i64);
    Some(What {
        k: short(&x["k"], 120).filter(|k| !k.is_empty())?, n: short(&x["n"], 200)?,
        u: short(&x["u"], 40).filter(|s| !s.is_empty()), so: short(&x["so"], 60).filter(|s| !s.is_empty()),
        ch: x["ch"].as_array().into_iter().flatten().filter_map(|c| short(c, 20)).filter(|c| !c.is_empty() && c.bytes().all(|b| b.is_ascii_digit())).take(20).collect(),
        tm: whole("tm").filter(|n| *n > 0), tt: match x["tt"].as_str() { Some("movie") => Some("movie"), Some("tv") => Some("tv"), _ => None },
        s: whole("s"), e: whole("e"), d: whole("d"), y: whole("y"),
    })
}
fn read_line(text: &str) -> Option<Event> {
    let x: Value = serde_json::from_str(text[text.rfind(TAG)? + TAG.len()..].trim()).ok()?;
    let ev = match x["ev"].as_str()? { "hi" => Ev::Hi, "st" => Ev::St, "hb" => Ev::Hb, "bye" => Ev::Bye, "end" => Ev::End, "about" => Ev::About, _ => return None };
    let name = short(&x["n"], 60).map(|n| n.trim().to_string()).filter(|n| !n.is_empty()).unwrap_or_else(|| "Someone".into());
    let e = Event { v: 1, ev, d: short(&x["d"], 40).filter(|d| !d.is_empty())?, n: name, pl: x["pl"].as_bool(), at: number(&x["at"]), w: read_what(&x["w"]), to: short(&x["to"], 40).filter(|s| !s.is_empty()) };
    (x["v"] == 1 && !(matches!(ev, Ev::St | Ev::Hb) && (e.at.is_none() || e.pl.is_none()))).then_some(e)
}
/// With Telegram's own words for what went wrong.
fn asked<T>(f: impl std::future::Future<Output = Result<T, Error>>) -> Result<T, Error> {
    wait::<_, Fail>(async { Ok(f.await) }).unwrap_or(Err(Error::Offline))
}
/// What people see if they open the group in Telegram, then the app's part.
fn written(e: &Event) -> String {
    let label = |w: &What| match (w.s, w.e, w.y) { (Some(s), Some(e), _) => format!("{} S{s}E{e}", w.n), (_, _, Some(y)) => format!("{} ({y})", w.n), _ => w.n.clone() };
    let (n, at) = (&e.n, clock(e.at.unwrap_or(0.0)));
    let line = match e.ev {
        Ev::About => format!("🍿 {n} started a watch party{}. Join it in Nimbus TV with this group's invite link; Nimbus TV keeps everyone's video in step.", e.w.as_ref().map(|w| format!(": {}", label(w))).unwrap_or_default()),
        Ev::Hi => format!("👋 {n} joined"),
        Ev::Bye => format!("👋 {n} left"),
        Ev::End => format!("🛑 {n} ended the watch party"),
        Ev::Hb => format!("⏱ {at}"),
        Ev::St if e.pl == Some(true) => format!("▶️ {n}: {}from {at}", e.w.as_ref().map(|w| format!("{} ", label(w))).unwrap_or_default()),
        Ev::St => format!("⏸ {n} paused at {at}"),
    };
    format!("{line}\n{TAG}{}", serde_json::to_string(e).unwrap_or_default())
}

// ---- Which video

fn origin(v: &Video) -> Option<String> {
    let p = v.file.parts.first()?;
    if !p.src.starts_with("share:") { return Some(format!("{}:{}", p.src, p.id)) }
    p.meta.as_ref()?.get("so")?.as_str().map(Into::into)
}
fn share(v: &Video) -> Option<&str> {
    v.file.src.strip_prefix("share:")
}
/// The same video described twice (a key alone repeats across accounts).
fn same(a: &What, b: &What) -> bool {
    a.k == b.k && a.u == b.u && a.so == b.so && a.n == b.n && a.s == b.s && a.e == b.e
}
/// How a video is described to the others. `mine`: the libraries this account shares.
fn describe(t: &Title, v: &Video, mine: &[String], known: &Known, account: Option<&str>) -> What {
    let i = known.info(t);
    let of = v.runtime();
    What {
        k: v.file.key.clone(), u: account.map(Into::into), so: origin(v), ch: share(v).map_or_else(|| mine.iter().take(20).cloned().collect(), |c| vec![c.into()]),
        tm: i.map(|i| i.id), tt: i.map(|i| if i.kind == Some(Sort::Tv) { "tv" } else { "movie" }), s: v.season, e: v.episode, d: (of > 0.0).then(|| of.round() as i64), n: t.name.clone(), y: t.year,
    }
}
/// Your copy of the video a line means, among those the watching profile may see: the same file (in one shared library, or your
/// own sent from another of your devices); your own original of a copy you share; a copy of the same original in a library shared
/// with you; the same movie or episode on TMDB of about the same length.
fn find<'a>(w: &What, titles: &'a [Title], mine: &[String], known: &Known, account: Option<&str>) -> Option<(&'a Title, &'a Video)> {
    let all: Vec<(&Title, &Video)> = titles.iter().flat_map(|t| t.all().map(move |v| (t, v))).collect();
    let me = account.is_some() && w.u.as_deref() == account;
    if let Some(x) = all.iter().find(|x| x.1.file.key == w.k && (me || share(x.1).is_some())) { return Some(*x) }
    if w.so.is_some() {
        let ours = me || w.ch.iter().any(|c| mine.contains(c));
        if let Some(x) = all.iter().find(|x| ours && share(x.1).is_none() && origin(x.1) == w.so) { return Some(*x) }
        if let Some(x) = all.iter().find(|x| share(x.1).is_some_and(|s| w.ch.iter().any(|c| c == s)) && origin(x.1) == w.so) { return Some(*x) }
    }
    let near = |v: &Video| { let (a, b) = (v.runtime(), w.d.unwrap_or(0) as f64); a <= 0.0 || b <= 0.0 || (a - b).abs() <= (b * 0.03).max(5.0) };
    let tm = w.tm?;
    let by_hand = |t: &Title| t.all().find_map(|v| details(&v.file)?.get("tm")?.as_i64()).filter(|n| *n != 0);
    all.into_iter().find(|(t, v)| (known.info(t).map(|i| i.id).or_else(|| by_hand(t)) == Some(tm)) && (w.s.is_none() || v.season == w.s && v.episode == w.e) && near(v))
}

// ---- Following

/// Where the party is: at `at` when it was heard, moving on if it plays.
#[derive(Clone, Copy, Debug)]
struct Target {
    plays: bool,
    at: f64,
    heard: i64,
    /// Someone did something: followed exactly. Else a heartbeat: only a big drift is fixed.
    exact: bool,
}
impl Target {
    fn now(&self, now: i64) -> f64 {
        if self.plays { self.at + LATENCY + (now - self.heard).max(0) as f64 / 1000.0 } else { self.at }
    }
}
/// When a line was sent, by this device's clock: Telegram's time for it (whole seconds: the middle of that one), unless this clock
/// is far off from Telegram's (then when it was read).
fn sent_at(date: i64, now: i64) -> i64 {
    (now - 3000).max(now.min(date + 500))
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Here {
    pub id: String,
    pub key: String,
    pub at: f64,
    pub playing: bool,
    /// It waits for more of the video.
    pub loading: bool,
    /// Far enough to be moved.
    pub ready: bool,
}
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Steps {
    seek: Option<f64>,
    play: Option<bool>,
}
/// Someone's action is followed exactly (within a second); a heartbeat only fixes a drift over 3 s, never while it's still loading
/// here, and at most once every 20 s (a jump on a slow connection loads again; chasing would never end).
fn follow(h: &Here, t: &Target, now: i64, fixed: i64) -> Steps {
    let (want, off) = (t.now(now), (h.at - t.now(now)).abs());
    if t.exact {
        return Steps { seek: (off > if t.plays { 1.0 } else { 0.3 }).then_some(want), play: (h.playing != t.plays).then_some(t.plays) };
    }
    Steps { seek: (t.plays && h.playing && !h.loading && now - fixed >= 20_000 && off > 3.0).then_some(want), play: None }
}

// ---- The party this device is in

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Info {
    group: Group,
    title: String,
    link: Option<String>,
    /// You started it: you end it, and your app sends the heartbeat.
    host: bool,
    since: i64,
}
/// A video of this library.
type Mine = (String, String);
#[derive(Default)]
pub struct Together {
    on: Option<Info>,
    /// Which one this is: an older one's thread stops.
    turn: u64,
    /// Joined, and waiting to hear what's on.
    waiting: bool,
    what: Option<What>,
    target: Option<Target>,
    /// Who else is in it, by device.
    people: BTreeMap<String, String>,
    /// What someone just did, to say once.
    note: Option<(String, i64)>,
    /// It plays a video that isn't in this library.
    missing: Option<String>,
    trouble: bool,
    /// Parties this account is in on Telegram but not here.
    invites: Vec<Group>,
    /// The newest line read, and the newest one about playing: heartbeats before it are old news.
    last: i64,
    last_st: i64,
    fixed: i64,
    /// Your own line, sent but not read back yet. Someone else's read before it came earlier in the group, so yours wins for
    /// everyone: that one isn't followed (or the two of you would swap places).
    mine: i64,
    /// The video this device put on, by its description.
    own: Option<(What, Mine)>,
    /// The video the party opens here (so that isn't taken for someone picking another one), and whether the app was told.
    opening: Option<String>,
    open: Option<Mine>,
    /// The player, and when it said so.
    here: Option<(Here, i64)>,
    /// Something was heard that the player hasn't done yet.
    due: bool,
    out: VecDeque<Event>,
    /// The next one about playing, and from when it goes: a newer one takes its place.
    next: Option<(Event, i64)>,
    /// Who said hi, and from when anyone answers if whoever started it doesn't.
    asked: HashMap<String, i64>,
    flood: i64,
}
impl Together {
    fn say(&mut self, words: String) {
        self.note = Some((words, now()));
    }
    fn mine_waits(&self) -> bool {
        self.mine > 0 && now() - self.mine < 15_000
    }
    /// Where the player is now.
    fn here_now(&self) -> Option<Here> {
        let (h, when) = self.here.as_ref()?;
        let mut h = h.clone();
        if h.playing && !h.loading { h.at += (now() - when).clamp(0, 2000) as f64 / 1000.0 }
        Some(h)
    }
}

impl Tv {
    fn together(&self) -> MutexGuard<'_, Together> {
        lock(&self.party)
    }
    pub fn in_party(&self) -> bool {
        self.together().on.is_some()
    }
    fn party_device(&self) -> String {
        self.device.get("nimbustv-device").unwrap_or_else(|| {
            let d = crate::remote::random_word(10);
            self.device.set("nimbustv-device", &d);
            d
        })
    }
    /// What the others see: the watching profile's name, or your Telegram first name.
    fn party_name(&self) -> String {
        let first = |s: &str| s.chars().take(40).collect::<String>();
        match self.profile() {
            Ok(p) if !(p.id == crate::people::MAIN && p.n == "Me") => first(&p.n),
            _ => self.kept.get::<String>("account").and_then(|a| a.split(' ').next().filter(|n| !n.is_empty()).map(first)).unwrap_or_else(|| "Someone".into()),
        }
    }
    fn party_account(&self) -> Option<String> {
        #[cfg(feature = "demo")]
        if self.demo { return None }
        self.kept.get("account-id")
    }
    fn event(&self, ev: Ev) -> Event {
        Event { v: 1, ev, d: self.party_device(), n: self.party_name(), pl: None, at: None, w: None, to: None }
    }
    /// This library's copy of what the party watches.
    fn party_copy(&self, p: &Together) -> Option<Mine> {
        let w = p.what.as_ref()?;
        if let Some((_, m)) = p.own.as_ref().filter(|o| o.0 == *w) { return Some(m.clone()) }
        let titles = self.titles().ok()?;
        find(w, &titles, &self.my_shares(), &self.known(), self.party_account().as_deref()).map(|(t, v)| (t.id.clone(), v.file.key.clone()))
    }
    fn put_on(&self, p: &mut Together, id: &str, key: &str) -> Res<()> {
        let t = self.title(id)?;
        let v = t.find(key).ok_or("This video isn't in your library any more.")?.0;
        let w = describe(&t, v, &self.my_shares(), &self.known(), self.party_account().as_deref());
        p.own = Some((w.clone(), (t.id.clone(), key.into())));
        (p.what, p.missing) = (Some(w), None);
        Ok(())
    }
    /// The player shows the party's video (not, say, still the old one when someone put on something you don't have): only then does
    /// what you do go to the party.
    fn on_it(&self, p: &Together, key: &str) -> bool {
        p.what.is_none() || self.party_copy(p).is_some_and(|m| m.1 == key)
    }
    fn send_state(&self, p: &mut Together, h: &Here, to: Option<String>, from: i64) {
        let e = Event { pl: Some(h.playing), at: Some((h.at * 10.0).round() / 10.0), w: p.what.clone(), to, ..self.event(Ev::St) };
        p.mine = now();
        p.next = Some((e, from));
    }

    // ---- The player

    /// The player is here. Answers with what it should do, in a party or just out of one.
    pub fn party_here(&self, h: Here) -> Value {
        let mut p = self.together();
        let say = self.party_said(&mut p);
        if p.on.is_none() {
            p.here = None;
            return json!({ "say": say });
        }
        let new = p.here.as_ref().is_none_or(|(old, _)| old.key != h.key);
        let mut steps = Steps::default();
        if h.ready {
            p.here = Some((h.clone(), now()));
            if new {
                let by_party = p.opening.take().is_some_and(|k| k == h.key);
                p.open = None;
                if (by_party || p.what.is_some() && self.on_it(&p, &h.key)) && p.target.is_some() {
                    p.due = false;
                    (p.waiting, p.missing) = (false, None);
                    if let Some(t) = p.target { steps = follow(&h, &Target { exact: true, ..t }, now(), 0) }
                } else if self.put_on(&mut p, &h.id, &h.key).is_ok() {
                    // Started, picked by hand, or the next episode came on: the party watches this now.
                    p.waiting = false;
                    // (What's opened plays by itself, even if it hasn't begun this very moment.)
                    let h = Here { playing: true, ..h };
                    p.target = Some(Target { plays: true, at: h.at, heard: now(), exact: true });
                    self.send_state(&mut p, &h, None, 0);
                }
            } else if p.due {
                p.due = false;
                if let Some(t) = p.target.filter(|_| self.on_it(&p, &h.key)) {
                    steps = follow(&h, &t, now(), p.fixed);
                    if !t.exact && steps.seek.is_some() { p.fixed = now() }
                }
            }
        }
        let open = p.open.take();
        let people = p.people.len() + 1;
        json!({
            "say": say, "words": if people > 1 { format!("Together · {people}") } else { "Together".into() }, "seek": steps.seek, "play": steps.play,
            "open": open.map(|(id, key)| json!({ "id": id, "key": key })),
        })
    }
    /// The person played, paused or jumped; `h` has how it is then. Played while the party plays: it goes to where that is instead.
    pub fn party_did(&self, h: Here, played: bool) -> Value {
        let mut p = self.together();
        if p.on.is_none() || !h.ready || !self.on_it(&p, &h.key) { return Value::Null }
        if let Some(t) = p.target.filter(|t| played && t.plays) {
            let s = follow(&h, &Target { exact: true, ..t }, now(), 0);
            return json!({ "seek": s.seek, "play": s.play });
        }
        p.here = Some((h.clone(), now()));
        p.target = Some(Target { plays: h.playing, at: h.at, heard: now(), exact: true });
        // A quarter of a second later, so a jump and a play go as one.
        self.send_state(&mut p, &h, None, now() + 250);
        Value::Null
    }
    /// The player closed.
    pub fn party_left_player(&self, key: &str) {
        let mut p = self.together();
        if p.here.as_ref().is_some_and(|(h, _)| h.key == key) { p.here = None }
    }
    /// Where a video the party opens starts.
    pub fn party_start_at(&self, key: &str) -> Option<f64> {
        let p = self.together();
        p.on.as_ref()?;
        p.target.filter(|_| p.opening.as_deref() == Some(key)).map(|t| t.now(now()))
    }
    fn party_said(&self, p: &mut Together) -> Option<String> {
        p.note.take().filter(|(_, when)| now() - when < 8000).map(|n| n.0)
    }

    // ---- Reading the group

    /// Does what was heard. `open`: opens the party's video if it isn't on.
    fn party_goes(&self, p: &mut Together, open: bool) {
        let copy = self.party_copy(p);
        if let (Some((h, _)), Some(m)) = (&p.here, &copy) {
            if h.key == m.1 {
                (p.waiting, p.missing, p.due) = (false, None, true);
                return;
            }
        }
        if !open { return }
        match copy {
            Some(m) => { (p.missing, p.waiting) = (None, false); p.opening = Some(m.1.clone()); p.open = Some(m) }
            None => p.missing = p.what.as_ref().map(|w| w.n.clone()),
        }
    }
    /// One line. `old`: read on joining, from before you were here: nothing is done about it. Answers whether it ended.
    fn party_hears(&self, p: &mut Together, id: i64, date: i64, e: Event, old: bool) -> bool {
        if e.ev == Ev::St { p.last_st = p.last_st.max(id) }
        if e.d == self.party_device() {
            if e.ev == Ev::St && p.next.is_none() { p.mine = 0 }
            return false;
        }
        if matches!(e.ev, Ev::Bye | Ev::End) { p.people.remove(&e.d); } else { p.people.insert(e.d.clone(), e.n.clone()); }
        let heard = if old { date } else { sent_at(date, now()) };
        match e.ev {
            Ev::About => if p.what.is_none() { p.what = e.w },
            Ev::Hi if !old => {
                p.say(format!("{} joined", e.n));
                let host = p.on.as_ref().is_some_and(|o| o.host);
                // Whoever started it may be away from the player: then someone else answers.
                p.asked.insert(e.d, now() + if host { 0 } else { 4000 });
            }
            Ev::Bye if !old => p.say(format!("{} left", e.n)),
            Ev::End => {
                self.party_stop(p, Some(if old { "That watch party has ended.".into() } else { format!("{} ended the watch party.", e.n) }));
                return true;
            }
            Ev::Hb if id >= p.last_st && (old || !p.mine_waits()) => {
                // A heartbeat doesn't start or stop anyone: it only says where the video is.
                let had = p.target.replace(Target { plays: true, at: e.at.unwrap_or(0.0), heard, exact: false }).is_some();
                if !old && had { self.party_goes(p, false) }
            }
            Ev::St if old || !p.mine_waits() => {
                if let Some(to) = &e.to { p.asked.remove(to); }
                let t = Target { plays: e.pl == Some(true), at: e.at.unwrap_or(0.0), heard, exact: true };
                let changed = e.w.as_ref().is_some_and(|w| p.what.as_ref().is_none_or(|b| !same(b, w)));
                let before = p.target.replace(t);
                if e.w.is_some() { p.what = e.w }
                if old { return false }
                let name = p.what.as_ref().map(|w| w.n.clone()).unwrap_or_default();
                if changed { p.say(format!("{} put on {name}", e.n)) }
                // An answer to someone joining: nothing to say.
                else if e.to.is_some() {}
                else if before.is_some_and(|b| b.plays == t.plays) { p.say(format!("{} jumped to {}", e.n, clock(t.at))) }
                else { p.say(format!("{} {}", e.n, if t.plays { "pressed play" } else { "paused" })) }
                let waited = p.waiting;
                self.party_goes(p, changed || waited);
                if changed && p.missing.is_some() { p.say(format!("{} put on {name}, which isn't in your library", e.n)) }
            }
            _ => {}
        }
        false
    }
    /// Out of the party on this device.
    fn party_stop(&self, p: &mut Together, why: Option<String>) {
        let (turn, invites) = (p.turn + 1, std::mem::take(&mut p.invites));
        *p = Together { turn, invites, note: why.map(|w| (w, now())), ..Default::default() };
        self.kept.remove(SAVED);
        self.stir();
    }
    /// Reads and writes the group's lines until this party is over.
    fn party_begin(self: &Arc<Self>, p: &mut Together, on: Info, hello: bool) {
        p.turn += 1;
        (p.last, p.last_st, p.fixed, p.mine, p.missing, p.trouble) = (0, 0, 0, 0, None, false);
        p.invites.retain(|i| i.id != on.group.id);
        self.kept.set(SAVED, &on);
        let (id, host, turn) = (on.group.id.clone(), on.host, p.turn);
        p.on = Some(on);
        self.stir();
        let me = Arc::downgrade(self);
        std::thread::spawn(move || {
            let (mut read, mut beat, mut failing, mut hello) = (0, now() + HEARTBEAT, 0, hello);
            loop {
                std::thread::sleep(Duration::from_millis(60));
                let Some(me) = me.upgrade().filter(|t| !t.closed()) else { return };
                let Ok(c) = client() else { return };
                let tg = c.telegram();
                if now() >= read {
                    let last = { let p = me.together(); if p.turn != turn { return } p.last };
                    let got = asked(tg.party_lines(&id, last));
                    let mut p = me.together();
                    if p.turn != turn { return }
                    match got {
                        Ok(lines) => {
                            failing = 0;
                            if std::mem::take(&mut p.trouble) { me.stir() }
                            let some = !lines.is_empty();
                            for l in lines {
                                p.last = p.last.max(l.id);
                                let Some(e) = read_line(&l.text) else { continue };
                                if me.party_hears(&mut p, l.id, l.date, e, last == 0) {
                                    drop(p);
                                    if !host { let _ = asked(tg.leave_party(&id)); }
                                    return;
                                }
                            }
                            if some { me.stir() }
                            if std::mem::take(&mut hello) { let e = me.event(Ev::Hi); p.out.push_back(e) }
                        }
                        Err(e) if e.party_over() => return me.party_stop(&mut p, Some("The watch party ended.".into())),
                        Err(e) => {
                            if let Some(s) = e.flood() { p.flood = now() + s * 1000 }
                            if failing == 0 { failing = now() } else if now() - failing > 30_000 && !p.trouble { p.trouble = true; me.stir() }
                        }
                    }
                    read = now().max(p.flood) + if p.here.is_some() { 1200 } else { 3000 };
                }
                let e = {
                    let mut p = me.together();
                    if p.turn != turn { return }
                    let h = p.here_now().filter(|h| me.on_it(&p, &h.key));
                    if let Some(to) = p.asked.iter().find(|a| now() >= *a.1).map(|a| a.0.clone()) {
                        p.asked.remove(&to);
                        if let Some(h) = h.as_ref().filter(|_| p.next.is_none()) { me.send_state(&mut p, h, Some(to), 0) }
                    }
                    if now() >= beat {
                        beat = now() + HEARTBEAT;
                        if let Some(h) = h.filter(|h| host && h.playing && !h.loading && p.next.is_none() && now() >= p.flood) {
                            let e = Event { pl: Some(true), at: Some((h.at * 10.0).round() / 10.0), ..me.event(Ev::Hb) };
                            p.out.push_back(e);
                        }
                    }
                    if now() < p.flood { continue }
                    match p.out.pop_front() {
                        Some(e) => e,
                        None => match p.next.take() { Some((e, from)) if now() >= from => e, x => { p.next = x; continue } },
                    }
                };
                let sent = asked(tg.party_say(&id, &written(&e)));
                let mut p = me.together();
                if p.turn != turn { return }
                match sent {
                    // What it says comes back when the group is read.
                    Ok(_) => if e.ev == Ev::St { read = read.min(now() + 400) },
                    Err(x) if x.party_over() => return me.party_stop(&mut p, Some("The watch party ended.".into())),
                    Err(x) => {
                        // Telegram says slow down: heartbeats stop for that long; what someone did waits and goes then.
                        p.flood = now() + x.flood().unwrap_or(2) * 1000;
                        if e.ev == Ev::St && p.next.is_none() { p.next = Some((e, 0)) } else if e.ev == Ev::Hi { p.out.push_back(e) }
                    }
                }
            }
        });
    }

    // ---- Joining and leaving

    fn party_online(&self) -> Res<()> {
        if self.away() { Err("You're offline. Connect to the internet to watch together.".into()) } else { Ok(()) }
    }
    /// Starts one for a video.
    pub fn party_start(self: &Arc<Self>, id: &str, key: &str) -> Res<Value> {
        self.party_online()?;
        self.party_leave()?;
        let t = self.title(id)?;
        let mut fresh = Together::default();
        self.put_on(&mut fresh, id, key)?;
        let about = Event { w: fresh.what.clone(), ..self.event(Ev::About) };
        let (group, link) = wait::<_, Fail>(async { Ok(client()?.telegram().make_party(&t.name, &written(&about)).await?) })?;
        let mut p = self.together();
        (p.what, p.own, p.target, p.waiting) = (fresh.what, fresh.own, None, false);
        p.people.clear();
        // Playing already: the party watches it from here.
        if let Some(h) = p.here_now().filter(|h| h.key == key) { p.target = Some(Target { plays: h.playing, at: h.at, heard: now(), exact: true }) }
        self.party_begin(&mut p, Info { group, title: t.name, link: Some(link), host: true, since: now() }, false);
        #[cfg(feature = "demo")]
        if self.demo { self.party_company() }
        Ok(Value::Null)
    }
    pub fn party_join(self: &Arc<Self>, link: &str) -> Res<Value> {
        self.party_online()?;
        let group = wait::<_, Fail>(async { Ok(client()?.telegram().join_party(link).await?) })?;
        let title = group.title.clone();
        if self.together().on.as_ref().is_none_or(|o| o.group.id != group.id) { self.party_enter(group, Some(link.trim().into()))? }
        Ok(json!({ "say": format!("Joined {title}. It plays here when they press play.") }))
    }
    fn party_enter(self: &Arc<Self>, group: Group, link: Option<String>) -> Res<()> {
        self.party_leave()?;
        let mut p = self.together();
        (p.what, p.own, p.target, p.waiting) = (None, None, None, true);
        p.people.clear();
        let on = Info { title: group.title.clone(), host: group.mine, group, link, since: now() };
        self.party_begin(&mut p, on, true);
        Ok(())
    }
    /// One this account is in on Telegram: joined here, or left there.
    pub fn party_invite(self: &Arc<Self>, id: &str, join: bool) -> Res<Value> {
        let Some(g) = self.together().invites.iter().find(|i| i.id == id).cloned() else { return Ok(Value::Null) };
        if join { self.party_online()?; self.party_enter(g, None)? } else {
            self.together().invites.retain(|i| i.id != id);
            self.stir();
            wait::<_, Fail>(async { Ok(client()?.telegram().leave_party(id).await?) })?;
        }
        Ok(Value::Null)
    }
    /// Leaves it, or, if you started it, ends it for everyone.
    pub fn party_leave(self: &Arc<Self>) -> Res<()> {
        let Some(on) = ({ let p = self.together(); p.on.clone() }) else { return Ok(()) };
        // Said in the group first, so the others hear it even before Telegram removes the group.
        let e = written(&self.event(if on.host { Ev::End } else { Ev::Bye }));
        let id = on.group.id.clone();
        let _ = wait::<_, Fail>(async { Ok(client()?.telegram().party_say(&id, &e).await?) });
        self.party_stop(&mut self.together(), None);
        std::thread::spawn(move || {
            // A few seconds later, so the others read "ended" first (a forgotten one goes after 12 hours).
            if on.host { std::thread::sleep(Duration::from_secs(5)) }
            let _ = wait::<_, Fail>(async { let c = client()?; Ok(if on.host { c.telegram().end_party(&id).await } else { c.telegram().leave_party(&id).await }?) });
        });
        Ok(())
    }
    /// The party's video, from outside the player.
    pub fn party_back(&self) {
        let mut p = self.together();
        self.party_goes(&mut p, true);
        self.stir();
    }
    /// The app opened: goes on with the party it was in, and looks for others.
    pub fn party_ready(self: &Arc<Self>) {
        let had = self.kept.get::<Info>(SAVED);
        if let Some(on) = had.filter(|_| !self.in_party()) {
            if now() - on.since < STALE {
                if let Ok(c) = client() { c.telegram().party_known(&on.group) }
                let mut p = self.together();
                p.waiting = !on.host;
                self.party_begin(&mut p, on, true);
            } else { self.kept.remove(SAVED) }
        }
        let me = self.clone();
        std::thread::spawn(move || me.party_look());
    }
    /// Parties this account is in on Telegram but not here (a link opened on the phone). Its own from long ago are ended.
    pub fn party_look(&self) {
        let Ok(all) = wait::<_, Fail>(async { Ok(client()?.telegram().parties().await?) }) else { return };
        let here = self.together().on.as_ref().map(|o| o.group.id.clone());
        let (mine, others): (Vec<Group>, Vec<Group>) = all.into_iter().filter(|g| Some(&g.id) != here.as_ref()).partition(|g| g.mine);
        for g in mine.iter().filter(|g| now() - g.date > STALE) {
            let _ = wait::<_, Fail>(async { Ok(client()?.telegram().end_party(&g.id).await?) });
        }
        let invites: Vec<Group> = others.into_iter().filter(|g| now() - g.date < STALE).collect();
        let mut p = self.together();
        if p.invites != invites { p.invites = invites; self.stir() }
    }

    // ---- What's shown

    fn party_people(p: &Together) -> String {
        let all: Vec<&str> = std::iter::once("You").chain(p.people.values().map(String::as_str)).collect();
        match all.split_last() { Some((last, rest)) if !rest.is_empty() => format!("{} and {last}", rest.join(", ")), _ => "You".into() }
    }
    fn party_leave_act(on: &Info) -> Value {
        let (words, title, yes) = if on.host { ("End the party", "End the watch party?", "End") } else { ("Leave", "Leave the watch party?", "Leave") };
        let mut a = act("leave", words, json!({ "ask": { "call": "tvPartyLeave" } }));
        a["sure"] = json!({ "title": title, "say": if on.host { "It ends for everyone in it." } else { "The others go on watching." }, "yes": yes });
        a
    }
    /// Outside the player: `bar` with words and buttons, or null; `open`: the party's video, to open now; `say`: a message.
    pub fn party_bar(&self) -> Value {
        let mut p = self.together();
        let open = p.open.take().map(|(id, key)| json!({ "id": id, "key": key }));
        let bar = if let Some(on) = &p.on {
            let mut acts = vec![];
            if p.what.is_some() && p.missing.is_none() && !p.waiting { acts.push(main(act("back", "Back to the party", json!({ "ask": { "call": "tvPartyBack" } })))) }
            acts.push(Self::party_leave_act(on));
            json!({
                "words": if let Some(m) = &p.missing { format!("The party is watching {m}, which isn't in your library. Ask them to share it with you.") }
                    else if p.waiting { format!("Joined {}. It plays here when someone presses play.", on.title) }
                    else { format!("Watch party: {} · {}", p.what.as_ref().map_or(&on.title, |w| &w.n), Self::party_people(&p)) },
                "bad": p.trouble.then_some("Can't reach Telegram right now. Still trying…"), "acts": acts,
            })
        } else if let Some(i) = p.invites.first() {
            json!({ "words": format!("{}: a watch party you're in on Telegram", i.title), "bad": null, "acts": Self::invite_acts(i) })
        } else { Value::Null };
        let say = self.party_said(&mut p);
        json!({ "bar": bar, "open": open, "say": say })
    }
    fn invite_acts(i: &Group) -> Vec<Value> {
        vec![main(act("join", "Join", json!({ "ask": { "call": "tvPartyInvite", "id": i.id, "join": true } }))), act("not-now", "Not now", json!({ "ask": { "call": "tvPartyInvite", "id": i.id, "join": false } }))]
    }
    /// Whether it's offered: a kids profile doesn't start one.
    pub fn party_there(&self) -> bool {
        self.in_party() || self.profile().is_ok_and(|p| !p.is_kid())
    }
    /// For a title or, in the player, a video; or the one in Settings. `playing`: it's beside the film.
    pub fn party_page(self: &Arc<Self>, id: Option<&str>, key: Option<&str>) -> Res<Value> {
        let mut page = Plain::new("Watch together");
        let t = id.map(|i| self.title(i)).transpose()?;
        let p = self.together();
        if let Some(on) = &p.on {
            page.head(&format!("Watch party: {}", on.title));
            page.say(&format!("{}{}", Self::party_people(&p), if p.people.is_empty() { " (nobody else yet)" } else { "" }));
            if p.trouble { page.bad("Can't reach Telegram right now. Still trying…") }
            if let Some(m) = &p.missing { page.bad(&format!("The party is watching {m}, which isn't in your library. Ask them to share it with you.")) }
            let mut acts = vec![];
            if key.is_none() && p.what.is_some() && p.missing.is_none() && !p.waiting { acts.push(main(act("play", if p.target.is_some() { "Back to the party" } else { "Play" }, json!({ "ask": { "call": "tvPartyBack" } })))) }
            if let Some(l) = &on.link { acts.push(act("copy", "Copy link", json!({ "copy": l }))) }
            acts.push(Self::party_leave_act(on));
            page.acts(acts);
            if let Some(l) = &on.link {
                page.say("Send this link to who you're watching with. On a phone it opens in Telegram; on a TV, scan the code with a phone. Then they open Nimbus TV with that Telegram account, or paste the link in Settings, Watch together.");
                page.link(l);
            }
            return Ok(page.done());
        }
        if let Some(t) = &t {
            let key = match key { Some(k) => k.to_string(), None => next_up(t).0.file.key.clone() };
            page.say(&format!("Watch {} with friends, each on their own screen: when anyone plays, pauses or skips, everyone does. It makes a small Telegram group for the party; send its link to who you're watching with.", t.name));
            page.say(&format!("They need it in their library too: their own copy of the same {} works. Everyone in the party can see each other's Telegram accounts.", if t.kind == Kind::Show { "episode" } else { "movie" }));
            if self.away() { page.bad("You're offline. Connect to the internet to watch together.") } else {
                page.acts(vec![main(act("start", "Start a watch party", json!({ "ask": { "call": "tvPartyStart", "id": t.id, "key": key } })))]);
            }
            return Ok(page.done());
        }
        page.say("Watch with friends, each on their own screen, in step: when anyone plays, pauses or skips, everyone does. Start a party from a movie or show (Watch together), or while it plays.");
        for i in &p.invites { page.line(&i.id, &i.title, &["A watch party you're in on Telegram"], json!({ "acts": Self::invite_acts(i) })) }
        page.acts(vec![main(act("link", "Join with a link", fill("Join a watch party", "Paste the party's invite link.", "Join", vec![field("link", "https://t.me/+…", "")], json!({ "call": "tvPartyJoin" }))))]);
        Ok(page.done())
    }

    /// In a party of the made-up account a friend comes in, pauses at 1:00 and plays again. Not when a test does that itself.
    #[cfg(feature = "demo")]
    fn party_company(self: &Arc<Self>) {
        let me = Arc::downgrade(self);
        std::thread::spawn(move || for (wait, does, at) in [(4, "join", 0.0), (9, "pause", 60.0), (6, "play", 60.0)] {
            std::thread::sleep(Duration::from_secs(wait));
            let Some(me) = me.upgrade() else { return };
            if !BY_HAND.load(std::sync::atomic::Ordering::Relaxed) { let _ = me.party_friend(does, Some(at), None); }
        });
    }
    #[cfg(feature = "demo")]
    pub fn party_friend(self: &Arc<Self>, does: &str, at: Option<f64>, name: Option<String>) -> Res<Value> {
        static WHO: std::sync::Mutex<Option<(Arc<nimbus_core::telegram::Telegram>, String)>> = std::sync::Mutex::new(None);
        let e = |ev: Ev| Event { v: 1, ev, d: "friend".into(), n: "Sam".into(), pl: None, at, w: None, to: None };
        let film = |name: &str| -> Res<What> {
            let titles = self.titles()?;
            let t = titles.iter().find(|t| t.name == name);
            // Theirs is another file in another account: only TMDB says it's the same one.
            Ok(t.map_or_else(|| What { k: "m:main:1".into(), u: Some("7".into()), n: name.into(), ..Default::default() }, |t| {
                let mut w = describe(t, &t.videos[0], &[], &self.known(), None);
                (w.k, w.u, w.so) = ("m:main:1".into(), Some("7".into()), None);
                w
            }))
        };
        if does == "wait" { BY_HAND.store(true, std::sync::atomic::Ordering::Relaxed); return Ok(Value::Null) }
        let new = || Ok::<_, Fail>(Arc::new(client()?.telegram().another()));
        match does {
            "join" => {
                let link = self.together().on.as_ref().and_then(|o| o.link.clone()).ok_or("There's no party.")?;
                let tg = new()?;
                let g = wait::<_, Fail>(async { let g = tg.join_party(&link).await?; tg.party_say(&g.id, &written(&e(Ev::Hi))).await?; Ok(g) })?;
                *lock(&WHO) = Some((tg, g.id));
            }
            "start" => {
                let tg = new()?;
                let name = name.unwrap_or_default();
                let first = written(&Event { w: Some(film(&name)?), ..e(Ev::About) });
                let (g, link) = wait::<_, Fail>(async { Ok(tg.make_party(&name, &first).await?) })?;
                *lock(&WHO) = Some((tg, g.id));
                return Ok(json!(link));
            }
            _ => {
                let (tg, id) = lock(&WHO).clone().ok_or("Sam isn't in a party.")?;
                let w = name.as_deref().map(film).transpose()?.or_else(|| self.together().what.clone());
                let said = match does { "play" | "pause" => Event { pl: Some(does == "play"), w, ..e(Ev::St) }, "beat" => Event { pl: Some(true), ..e(Ev::Hb) }, "leave" => e(Ev::Bye), _ => e(Ev::End) };
                wait::<_, Fail>(async { Ok(tg.party_say(&id, &written(&said)).await?) })?;
            }
        }
        Ok(Value::Null)
    }

    /// The libraries this account shares, by their channels.
    fn my_shares(&self) -> Vec<String> {
        vec![]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_are_read_field_by_field() {
        let w = What { k: "m:main:4".into(), u: Some("42".into()), so: Some("main:4".into()), n: "Harbor Lights".into(), s: Some(1), e: Some(2), d: Some(1500), ..Default::default() };
        let e = Event { v: 1, ev: Ev::St, d: "abc".into(), n: "Alex".into(), pl: Some(true), at: Some(75.5), w: Some(w.clone()), to: None };
        let line = written(&e);
        assert!(line.starts_with("▶️ Alex: Harbor Lights S1E2 from 1:15\nnimbus-party:{\"v\":1,\"ev\":\"st\","), "{line}");
        let back = read_line(&line).unwrap();
        assert!(back.ev == Ev::St && back.w == Some(w) && back.at == Some(75.5) && back.pl == Some(true));
        // The web app's own.
        assert!(read_line("👋 Sam joined\nnimbus-party:{\"v\":1,\"d\":\"x1\",\"n\":\"Sam\",\"ev\":\"hi\"}").is_some_and(|e| e.ev == Ev::Hi && e.n == "Sam"));
        for bad in ["hello", "nimbus-party:{", r#"nimbus-party:{"v":2,"ev":"hi","d":"a"}"#, r#"nimbus-party:{"v":1,"ev":"st","d":"a","pl":true}"#, r#"nimbus-party:{"v":1,"ev":"st","d":"a","pl":true,"at":-4}"#, r#"nimbus-party:{"v":1,"ev":"hi"}"#] {
            assert!(read_line(bad).is_none(), "{bad}");
        }
        let odd = read_line(r#"nimbus-party:{"v":1,"ev":"about","d":"a","n":"  ","w":{"k":"x","n":"N","ch":["12","a b",3],"tt":"else","s":"1"}}"#).unwrap();
        let w = odd.w.unwrap();
        assert!(odd.n == "Someone" && w.ch == ["12"] && w.tt.is_none() && w.s.is_none());
    }
    #[test]
    fn a_player_follows() {
        let h = |at: f64, playing: bool| Here { at, playing, ready: true, ..Default::default() };
        let t = |plays: bool, at: f64, exact: bool| Target { plays, at, heard: 100_000, exact };
        // Two seconds after it was said, a playing party is 2.4 s further.
        assert_eq!(follow(&h(12.0, true), &t(true, 10.0, true), 102_000, 0), Steps::default());
        assert_eq!(follow(&h(5.0, false), &t(true, 10.0, true), 102_000, 0), Steps { seek: Some(12.4), play: Some(true) });
        assert_eq!(follow(&h(10.1, true), &t(false, 10.0, true), 102_000, 0), Steps { seek: None, play: Some(false) });
        assert_eq!(follow(&h(10.5, false), &t(false, 10.0, true), 102_000, 0).seek, Some(10.0));
        // A heartbeat only fixes a big drift, not while it loads, and not all the time.
        assert_eq!(follow(&h(10.0, true), &t(true, 10.0, false), 102_000, 0), Steps::default());
        assert_eq!(follow(&h(20.0, true), &t(true, 10.0, false), 102_000, 0).seek, Some(12.4));
        assert_eq!(follow(&h(20.0, false), &t(true, 10.0, false), 102_000, 0), Steps::default());
        assert_eq!(follow(&Here { loading: true, ..h(20.0, true) }, &t(true, 10.0, false), 102_000, 0), Steps::default());
        assert_eq!(follow(&h(20.0, true), &t(true, 10.0, false), 102_000, 90_000), Steps::default());
        assert_eq!((sent_at(9_000, 10_000), sent_at(1_000, 10_000), sent_at(99_000, 10_000)), (9_500, 7_000, 10_000));
    }
}
