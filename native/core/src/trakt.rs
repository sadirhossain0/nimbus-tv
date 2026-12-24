//! Trakt (trakt.tv): what's watched here is told there, watched marks go both ways, and its watchlist is a row on Home
//! (src/trakt.ts). Signing in is a code that's typed on a phone. Each device connects for itself, and Trakt is one account, so
//! it goes with the first profile only.
use crate::app::{lock, now, Res, Tv};
use crate::library::{Cat, Kind, Progress, Title, Video};
use crate::people::MAIN;
use crate::plain::{act, main, Plain};
use crate::info::Sort;
use crate::tmdb::Net;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::sync::atomic::Ordering::Relaxed;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const API: &str = "https://api.trakt.tv";
const AUTH: &str = "https://auth.trakt.tv";
const REDIRECT: &str = "urn:ietf:wg:oauth:2.0:oob";
const NAME: &str = "nimbustv-trakt";
const DAY: i64 = 86_400_000;
const HOUR: i64 = 3_600_000;
/// A playing video says where it is every few seconds. After this long without that, it's paused.
const QUIET: i64 = 12_000;

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    access: String,
    refresh: String,
    /// When `access` runs out.
    expires: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    user: Option<String>,
    scrobble: bool,
    history: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_sync: Option<i64>,
}
#[derive(Clone)]
struct Code { device: String, user: String, site: String, every: u64, until: i64 }
#[derive(Clone, Copy, PartialEq, Default)]
enum Said { #[default] Nothing, Playing, Paused, Stopped }
/// What Trakt was last told about the video that plays.
#[derive(Default)]
struct Playing { key: String, said: Said, item: Option<Value>, far: f64, at: i64 }

#[derive(Default)]
struct State {
    saved: Option<Saved>,
    /// Signing in: goes up when it's started or stopped, so an older one gives up.
    turn: u64,
    asking: bool,
    code: Option<Code>,
    expired: bool,
    syncing: bool,
    trouble: String,
    watchlist: Option<HashSet<(Sort, i64)>>,
    /// Looked at when the app opened.
    opened: bool,
    /// When to bring the marks in step, a moment after one changed here.
    sync_at: Option<i64>,
    playing: Playing,
    tell: VecDeque<(&'static str, Value)>,
}
pub struct Trakt {
    net: Box<dyn Net>,
    id: Option<String>,
    s: Mutex<State>,
    /// One at a time: telling, and getting a new key.
    telling: Mutex<()>,
    renewing: Mutex<()>,
}
impl Trakt {
    pub fn new(net: impl Net + 'static, id: Option<String>, kept: &crate::store::Store) -> Trakt {
        Trakt { net: Box::new(net), id: id.map(|i| i.trim().to_string()).filter(|i| !i.is_empty()), s: Mutex::new(State { saved: kept.get(NAME), ..Default::default() }), telling: Mutex::default(), renewing: Mutex::default() }
    }
}
/// This app's own number at Trakt, when it was built with one.
pub fn built_in() -> Option<String> {
    option_env!("NIMBUS_TRAKT_ID").map(str::to_string)
}

fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}
fn time(v: &Value) -> i64 {
    v.as_str().and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok()).map_or(0, |t| t.timestamp_millis())
}
fn iso(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms).unwrap_or_default().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
fn away() -> String {
    "Trakt can't be reached. Check the internet connection.".into()
}
fn refused(n: u16) -> String {
    format!("Trakt answered {n}.")
}

impl Tv {
    pub fn trakt_there(&self) -> bool {
        self.trakt.id.is_some()
    }
    /// Connected and working, and the first profile is watching.
    fn trakt_on(&self) -> bool {
        let s = lock(&self.trakt.s);
        self.trakt_there() && s.saved.is_some() && !s.expired && self.active() == MAIN
    }
    fn trakt_save(&self, s: &mut State) {
        // Signed out: nothing of theirs is written again.
        if self.closed() { return }
        match &s.saved { Some(x) => self.kept.set(NAME, x), None => self.kept.remove(NAME) }
    }
    fn trakt_post(&self, path: &str, what: Value) -> Option<(u16, Value)> {
        let (n, text) = self.trakt.net.send("POST", &format!("{AUTH}{path}"), &[("content-type", "application/json")], Some(&what.to_string()))?;
        Some((n, serde_json::from_str(&text).unwrap_or_default()))
    }
    fn trakt_keys(&self, r: &Value) {
        let mut s = lock(&self.trakt.s);
        let was = s.saved.clone().unwrap_or(Saved { scrobble: true, history: true, ..Default::default() });
        let text = |k: &str| r[k].as_str().unwrap_or_default().to_string();
        let made = r["created_at"].as_i64().map_or_else(now, |t| t * 1000);
        s.saved = Some(Saved { access: text("access_token"), refresh: text("refresh_token"), expires: made + r["expires_in"].as_i64().unwrap_or(7 * 86_400) * 1000, ..was });
        s.expired = false;
        s.trouble.clear();
        self.trakt_save(&mut s);
    }

    // ---- Signing in

    pub fn trakt_connect(self: &Arc<Self>) {
        let turn = {
            let mut s = lock(&self.trakt.s);
            if s.asking { return }
            s.turn += 1;
            (s.asking, s.code) = (true, None);
            s.trouble.clear();
            s.turn
        };
        let me = self.clone();
        std::thread::spawn(move || {
            let how = me.trakt_sign_in(turn);
            let mut s = lock(&me.trakt.s);
            if s.turn != turn { return }
            (s.asking, s.code) = (false, None);
            let fine = how.is_ok();
            if let Err(e) = how { s.trouble = e }
            drop(s);
            me.stir();
            if fine { me.trakt_sync() }
        });
    }
    fn trakt_sign_in(&self, turn: u64) -> Result<(), String> {
        let id = self.trakt.id.clone().unwrap_or_default();
        let (n, r) = self.trakt_post("/oauth/device/code", json!({ "client_id": id })).ok_or_else(away)?;
        match n { 200 => (), 401 | 403 => return Err("Trakt didn't accept this app's ID.".into()), n => return Err(refused(n)) }
        let text = |k: &str| r[k].as_str().unwrap_or_default().to_string();
        let code = Code { device: text("device_code"), user: text("user_code"), site: text("verification_url"), every: r["interval"].as_u64().unwrap_or(5).max(1), until: now() + r["expires_in"].as_i64().unwrap_or(600) * 1000 };
        {
            let mut s = lock(&self.trakt.s);
            if s.turn != turn { return Ok(()) }
            s.code = Some(code.clone());
        }
        self.stir();
        let mut every = Duration::from_secs(code.every);
        while now() < code.until {
            std::thread::sleep(every);
            if self.closed() || lock(&self.trakt.s).turn != turn { return Ok(()) }
            // Not approved yet, or asked too often. Without a connection for a moment, it goes on.
            let Some((n, r)) = self.trakt_post("/oauth/device/token", json!({ "code": code.device, "client_id": id })) else { continue };
            // Stopped while it was asked.
            if lock(&self.trakt.s).turn != turn { return Ok(()) }
            match n {
                200 => {
                    self.trakt_keys(&r);
                    if let Ok(me) = self.trakt_ask("/users/settings", None) {
                        let mut s = lock(&self.trakt.s);
                        let user = [&me["user"]["name"], &me["user"]["username"]].into_iter().filter_map(Value::as_str).find(|n| !n.is_empty()).map(str::to_string);
                        if let Some(x) = &mut s.saved { x.user = user }
                        self.trakt_save(&mut s);
                    }
                    return Ok(());
                }
                400 => (),
                429 => every += Duration::from_secs(1),
                409 => return Err("That code was already used. Try again.".into()),
                410 => break,
                418 => return Err("The code was declined on Trakt.".into()),
                n => return Err(refused(n)),
            }
        }
        Err("The code ran out. Try again.".into())
    }
    pub fn trakt_cancel(&self) {
        let mut s = lock(&self.trakt.s);
        s.turn += 1;
        (s.asking, s.code) = (false, None);
        s.trouble.clear();
    }
    pub fn trakt_leave(self: &Arc<Self>) {
        self.trakt_cancel();
        let was = {
            let mut s = lock(&self.trakt.s);
            (s.watchlist, s.expired) = (None, false);
            s.tell.clear();
            let was = s.saved.take();
            self.trakt_save(&mut s);
            was
        };
        self.stir();
        if let Some(was) = was {
            let me = self.clone();
            std::thread::spawn(move || me.trakt_post("/oauth/revoke", json!({ "token": was.access, "client_id": me.trakt.id })));
        }
    }
    pub fn trakt_set(&self, scrobble: Option<bool>, history: Option<bool>) {
        let mut s = lock(&self.trakt.s);
        if let Some(x) = &mut s.saved {
            x.scrobble = scrobble.unwrap_or(x.scrobble);
            x.history = history.unwrap_or(x.history);
        }
        self.trakt_save(&mut s);
    }

    // ---- Asking

    /// A new key in place of `old`. False: it stays as it is.
    fn trakt_renew(&self, old: &str) -> bool {
        let _one = lock(&self.trakt.renewing);
        let Some(was) = lock(&self.trakt.s).saved.clone() else { return false };
        // Somebody else just did.
        if was.access != old { return true }
        match self.trakt_post("/oauth/token", json!({ "refresh_token": was.refresh, "client_id": self.trakt.id, "redirect_uri": REDIRECT, "grant_type": "refresh_token" })) {
            Some((200, r)) => {
                // Disconnected while it was asked.
                if lock(&self.trakt.s).saved.is_none() { return false }
                self.trakt_keys(&r);
                true
            }
            Some((400 | 401, _)) => { lock(&self.trakt.s).expired = true; self.stir(); false }
            _ => false,
        }
    }
    fn trakt_ask(&self, path: &str, what: Option<&Value>) -> Result<Value, String> {
        let key = || lock(&self.trakt.s).saved.clone().ok_or_else(|| "Not connected to Trakt.".to_string());
        let mut k = key()?;
        if k.expires - now() < DAY && self.trakt_renew(&k.access) { k = key()? }
        for again in [true, false] {
            let bearer = format!("Bearer {}", k.access);
            let head = [("content-type", "application/json"), ("trakt-api-version", "2"), ("trakt-api-key", self.trakt.id.as_deref().unwrap_or_default()), ("authorization", bearer.as_str())];
            let text = what.map(Value::to_string);
            let (n, said) = self.trakt.net.send(if what.is_some() { "POST" } else { "GET" }, &format!("{API}{path}"), &head, text.as_deref()).ok_or_else(away)?;
            match n {
                200..=299 => return Ok(serde_json::from_str(&said).unwrap_or_default()),
                401 if again && self.trakt_renew(&k.access) => k = key()?,
                401 => { lock(&self.trakt.s).expired = true; self.stir(); return Err(refused(401)) }
                n => return Err(refused(n)),
            }
        }
        Err(refused(401))
    }

    // ---- What's playing

    /// The movie, or the show and the episode, as Trakt names it.
    fn trakt_item(&self, t: &Title, v: &Video) -> Option<Value> {
        if t.cat == Cat::Unsorted { return None }
        let ids = match self.known().matches.get(&t.id) {
            Some(Some(m)) => json!({ "ids": { "tmdb": m.id } }),
            _ => { let mut i = json!({ "title": t.name }); if let Some(y) = t.year { i["year"] = json!(y) } i }
        };
        if t.kind == Kind::Movie { return Some(json!({ "movie": ids })) }
        Some(json!({ "show": ids, "episode": { "season": v.season.unwrap_or(1), "number": v.episode? } }))
    }
    /// It's opened, so what was said about it before doesn't count.
    pub fn trakt_opened(&self) {
        let mut s = lock(&self.trakt.s);
        if s.playing.said == Said::Stopped { s.playing = Playing::default() }
    }
    /// It's this far. `left`: it isn't playing now.
    pub fn trakt_at(self: &Arc<Self>, key: &str, left: bool) {
        if !self.trakt_on() { return }
        let Some(p) = self.place_of(key).filter(|p| p.d > 0.0) else { return };
        let far = (p.t / p.d * 10_000.0).round().clamp(0.0, 10_000.0) / 100.0;
        let known = { let s = lock(&self.trakt.s); if !s.saved.as_ref().is_some_and(|x| x.scrobble) { return } s.playing.key == key };
        let item = if known { None } else {
            self.trakt_quiet(true);
            let Ok(all) = self.all() else { return };
            all.iter().find_map(|t| t.find(key).and_then(|(_, v)| self.trakt_item(t, v)))
        };
        let mut s = lock(&self.trakt.s);
        if !known { s.playing = Playing { key: key.into(), item, ..Default::default() } }
        (s.playing.far, s.playing.at) = (far, now());
        // From 80% Trakt takes a stop as watched. One that's left there without being finished here keeps its place on both.
        let next = match (s.playing.said, left) {
            (Said::Stopped, _) | (Said::Nothing, true) => return,
            (_, true) if p.finished() => Said::Stopped,
            (Said::Playing, true) => Said::Paused,
            (Said::Nothing | Said::Paused, false) => Said::Playing,
            _ => return,
        };
        self.trakt_tell(s, next);
    }
    fn trakt_tell(self: &Arc<Self>, mut s: std::sync::MutexGuard<'_, State>, next: Said) {
        s.playing.said = next;
        let Some(mut what) = s.playing.item.clone() else { return };
        (what["progress"], what["app_version"]) = (json!(s.playing.far), json!(env!("CARGO_PKG_VERSION")));
        s.tell.push_back((match next { Said::Playing => "start", Said::Paused => "pause", _ => "stop" }, what));
        drop(s);
        let me = self.clone();
        std::thread::spawn(move || {
            let _one = lock(&me.trakt.telling);
            let Some((how, what)) = lock(&me.trakt.s).tell.pop_front() else { return };
            let _ = me.trakt_ask(&format!("/scrobble/{how}"), Some(&what));
        });
    }
    /// Nothing was heard of the video that plays: it's paused. `now`: another one starts.
    fn trakt_quiet(self: &Arc<Self>, at_once: bool) {
        let s = lock(&self.trakt.s);
        if s.playing.said == Said::Playing && (at_once || now() - s.playing.at > QUIET) { self.trakt_tell(s, Said::Paused) }
    }

    // ---- Watched marks and the watchlist

    /// What goes on by itself, every few seconds.
    pub fn trakt_goes_on(self: &Arc<Self>) {
        self.trakt_quiet(false);
        if !self.trakt_on() || self.playing.load(Relaxed) { return }
        let due = {
            let mut s = lock(&self.trakt.s);
            let due = s.sync_at.is_some_and(|t| t <= now());
            if due { s.sync_at = None }
            due
        };
        if due { return self.trakt_sync() }
        if lock(&self.trakt.s).opened || !self.known().matches.values().any(Option::is_some) { return }
        let last = { let mut s = lock(&self.trakt.s); s.opened = true; s.saved.as_ref().and_then(|x| x.last_sync).unwrap_or(0) };
        if now() - last > 6 * HOUR { return self.trakt_sync() }
        let me = self.clone();
        std::thread::spawn(move || { let _ = me.trakt_watchlist(); });
    }
    /// Something was marked by hand: Trakt gets to know a moment later.
    pub fn trakt_marked(&self) {
        if self.trakt_on() { lock(&self.trakt.s).sync_at = Some(now() + 3000) }
    }
    pub fn trakt_sync(self: &Arc<Self>) {
        if !self.trakt_on() { return }
        {
            let mut s = lock(&self.trakt.s);
            if s.syncing { return }
            (s.syncing, s.opened) = (true, true);
            s.trouble.clear();
        }
        self.stir();
        let me = self.clone();
        std::thread::spawn(move || {
            let how = me.trakt_step().and_then(|()| me.trakt_watchlist());
            let mut s = lock(&me.trakt.s);
            s.syncing = false;
            match how {
                Err(e) => s.trouble = e,
                Ok(()) => { if let Some(x) = &mut s.saved { x.last_sync = Some(now()) } me.trakt_save(&mut s) }
            }
            drop(s);
            me.stir();
        });
    }
    /// Watched there and not here becomes watched here, and the other way around.
    fn trakt_step(self: &Arc<Self>) -> Result<(), String> {
        if !lock(&self.trakt.s).saved.as_ref().is_some_and(|x| x.history) { return Ok(()) }
        let (films, shows) = (self.trakt_ask("/sync/watched/movies", None)?, self.trakt_ask("/sync/watched/shows", None)?);
        let film_at: HashMap<i64, i64> = list(&films).iter().filter_map(|x| Some((x["movie"]["ids"]["tmdb"].as_i64()?, time(&x["last_watched_at"])))).collect();
        let mut at: HashMap<(i64, i64, i64), i64> = HashMap::new();
        for x in list(&shows) {
            let Some(id) = x["show"]["ids"]["tmdb"].as_i64() else { continue };
            for s in list(&x["seasons"]) {
                for e in list(&s["episodes"]) {
                    let Some(k) = s["number"].as_i64().zip(e["number"].as_i64()) else { continue };
                    at.insert((id, k.0, k.1), match time(&e["last_watched_at"]) { 0 => time(&x["last_watched_at"]), t => t });
                }
            }
        }
        // Another profile was chosen while Trakt was asked: these marks aren't theirs.
        if !self.trakt_on() { return Ok(()) }
        let all = self.all().map_err(|e| e.text)?;
        let matches = self.known().matches.clone();
        let mut here: Vec<(String, Progress)> = vec![];
        let mut send_films: Vec<Value> = vec![];
        let mut send: BTreeMap<i64, BTreeMap<i64, Vec<Value>>> = BTreeMap::new();
        for t in all.iter().filter(|t| t.cat != Cat::Unsorted) {
            let Some(Some(m)) = matches.get(&t.id) else { continue };
            for v in &t.videos {
                let film = t.kind == Kind::Movie;
                if !film && v.episode.is_none() { continue }
                let (s, e) = (v.season.unwrap_or(1), v.episode.unwrap_or(0));
                let there = match (film, m.kind) { (true, Sort::Movie) => film_at.get(&m.id), (false, Sort::Tv) => at.get(&(m.id, s, e)), _ => None }.copied();
                match there {
                    Some(there) if !v.finished() && v.progress.is_none_or(|p| p.at < there) => {
                        let d = v.runtime().round().max(1.0);
                        here.push((v.file.key.clone(), Progress { t: d, d, at: if there > 0 { there } else { now() } }));
                    }
                    None if v.finished() => {
                        let when = iso(v.progress.map(|p| p.at).filter(|a| *a > 0).unwrap_or_else(now));
                        if film { send_films.push(json!({ "ids": { "tmdb": m.id }, "watched_at": when })) }
                        else { send.entry(m.id).or_default().entry(s).or_default().push(json!({ "number": e, "watched_at": when })) }
                    }
                    _ => (),
                }
            }
        }
        if !here.is_empty() { self.keep(here, true) }
        if !send_films.is_empty() || !send.is_empty() {
            let shows: Vec<Value> = send.into_iter().map(|(id, s)| json!({ "ids": { "tmdb": id }, "seasons": s.into_iter().map(|(n, e)| json!({ "number": n, "episodes": e })).collect::<Vec<_>>() })).collect();
            self.trakt_ask("/sync/history", Some(&json!({ "movies": send_films, "shows": shows })))?;
        }
        Ok(())
    }
    fn trakt_watchlist(&self) -> Result<(), String> {
        let mut all = HashSet::new();
        for (path, one, kind) in [("movies", "movie", Sort::Movie), ("shows", "show", Sort::Tv)] {
            let got = self.trakt_ask(&format!("/sync/watchlist/{path}"), None)?;
            all.extend(list(&got).iter().filter_map(|x| x[one]["ids"]["tmdb"].as_i64()).map(|id| (kind, id)));
        }
        let mut s = lock(&self.trakt.s);
        if s.saved.is_some() { s.watchlist = Some(all) }
        drop(s);
        self.stir();
        Ok(())
    }
    /// Whether it's on the watchlist. None: that can't be said, or there's none.
    pub fn trakt_wants(&self, t: &Title) -> Option<bool> {
        if !self.trakt_on() || t.cat == Cat::Unsorted { return None }
        let m = self.known().matches.get(&t.id).cloned()??;
        lock(&self.trakt.s).watchlist.as_ref().map(|w| w.contains(&(m.kind, m.id)))
    }
    pub fn trakt_want(&self, t: &Title, on: bool) -> Res<()> {
        let Some(Some(m)) = self.known().matches.get(&t.id).cloned() else { return Err("Trakt doesn't know this title.".into()) };
        self.trakt_ask(if on { "/sync/watchlist" } else { "/sync/watchlist/remove" }, Some(&json!({ if m.kind == Sort::Movie { "movies" } else { "shows" }: [{ "ids": { "tmdb": m.id } }] })))?;
        if let Some(w) = &mut lock(&self.trakt.s).watchlist { if on { w.insert((m.kind, m.id)); } else { w.remove(&(m.kind, m.id)); } }
        self.stir();
        Ok(())
    }

    // ---- Its page

    pub fn trakt_page(&self) -> Res<Value> {
        let mut p = Plain::new("Trakt");
        if self.active() != MAIN {
            let first = self.profiles()?["list"][0]["name"].as_str().unwrap_or("the first").to_string();
            p.say(&format!("Trakt is one account, so it stays with {first}'s profile: what's watched in this profile isn't sent to Trakt."));
            return Ok(p.done());
        }
        let ask = |call: &str, more: Value| { let mut a = Map::new(); a.insert("call".into(), json!(call)); a.extend(more.as_object().cloned().unwrap_or_default()); json!({ "ask": a }) };
        let s = lock(&self.trakt.s);
        if s.asking {
            match &s.code {
                None => p.wait("Asking Trakt for a code…"),
                Some(c) => {
                    let site = c.site.trim_start_matches("https://").trim_start_matches("http://");
                    p.say(&format!("On your phone or computer, go to {site} and enter this code:"));
                    p.code(&c.user, &c.site);
                    p.wait("Waiting for you to approve it on Trakt…");
                }
            }
            p.acts(vec![act("cancel", "Cancel", ask("tvTraktCancel", Value::Null))]);
            return Ok(p.done());
        }
        p.say("Keep trakt.tv in step: what you watch here is sent there, watched marks go both ways, and your Trakt watchlist shows up on Home. Each device connects for itself.");
        match s.saved.as_ref().filter(|_| !s.expired) {
            None => {
                if s.expired { p.bad("Trakt signed this device out. Connect again to keep syncing.") }
                p.bad(&s.trouble);
                p.acts(vec![main(act("connect", "Connect Trakt", ask("tvTraktConnect", Value::Null)))]);
            }
            Some(x) => {
                p.head(&x.user.as_ref().map_or("Connected".into(), |u| format!("Connected as {u}")));
                p.line("scrobble", "Send what I watch", &["Trakt shows what's playing, and marks it watched when you finish."], json!({ "on": x.scrobble, "switch": true, "tap": ask("tvTraktSet", json!({ "scrobble": !x.scrobble })) }));
                p.line("history", "Sync watched marks", &["Watched on Trakt counts as watched here, and what you finish here is added to your Trakt history."], json!({ "on": x.history, "switch": true, "tap": ask("tvTraktSet", json!({ "history": !x.history })) }));
                let mut sync = act("sync", if s.syncing { "Syncing…" } else { "Sync now" }, ask("tvTraktSync", Value::Null));
                if s.syncing { sync["off"] = json!(true) }
                p.acts(vec![sync, act("leave", "Disconnect", ask("tvTraktLeave", Value::Null))]);
                if let Some(t) = x.last_sync.and_then(chrono::DateTime::from_timestamp_millis) { p.say(&format!("Last synced {}", t.with_timezone(&chrono::Local).format("%B %-d, %H:%M"))) }
                p.bad(&s.trouble);
            }
        }
        Ok(p.done())
    }
}
