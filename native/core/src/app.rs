//! The running app: the library as titles, who's watching, how far they got, and what they change. The screens are in pages.rs.
use crate::filing::Filing;
use crate::info::{self, Info};
use crate::library::{build, Cat, File, Kind, Options, Progress, Title, Video};
use crate::lists::{self, Channel, WatchLog};
use crate::people::{self, Positions, Profile, Profiles, MAIN};
use crate::store::Store;
use crate::tmdb::{self, Known, Tmdb, Web};
use nimbus_core::client::{Client, Op};
use nimbus_core::ffi::{client, wait, Fail};
use nimbus_core::meta::Meta;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

pub type Res<T> = Result<T, Fail>;

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}
pub fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
fn random_id() -> String {
    // Eight letters and digits, like the web app's.
    let seed = std::collections::hash_map::RandomState::new();
    let mut n = std::hash::BuildHasher::hash_one(&seed, now());
    (0..8).map(|_| { let c = b"0123456789abcdefghijklmnopqrstuvwxyz"[(n % 36) as usize] as char; n /= 36; c }).collect()
}

/// The titles, and what they were built from.
struct Built {
    of: (u64, u64),
    titles: Arc<Vec<Title>>,
}
/// Those a kids profile may see.
struct Seen {
    of: (Arc<Vec<Title>>, u64, String),
    titles: Arc<Vec<Title>>,
}
#[derive(Default)]
struct State {
    account: String,
    profiles: Profiles,
    /// The library the profiles were read from.
    read: Option<u64>,
    active: String,
    chosen: bool,
    settled: bool,
    /// As saved, a playing video's latest place included; `shown` has what the screens go by.
    latest: Positions,
    shown: Arc<Positions>,
    /// Goes up with everything here that changes the titles.
    turn: u64,
    built: Option<Built>,
    seen: Option<Seen>,
    /// Places and marks that aren't in Telegram yet, by profile and file.
    waiting: HashMap<String, Positions>,
    trouble: Option<(String, bool)>,
    /// The last try didn't get through to Telegram.
    away: bool,
    refreshing: bool,
}

fn people_ages() -> Value {
    json!([(6, "Up to 6", "US G, TV-Y, TV-G; UK U"), (10, "Up to 10", "US G, PG, TV-Y to TV-PG; UK U, PG"), (13, "Up to 13", "US up to PG-13 (not TV-14); UK up to 12A")].map(|(age, label, rated)| json!({ "age": age, "label": label, "rated": rated })))
}
pub struct Tv {
    #[cfg(feature = "demo")]
    pub demo: bool,
    /// This account's, gone when it signs out.
    pub kept: Store,
    /// This device's: how the app looks, the key for TMDB.
    pub device: Store,
    pub tmdb: Arc<Tmdb>,
    pub filing: Filing,
    pub trakt: crate::trakt::Trakt,
    pub subs: crate::opensubs::Subs,
    pub downloads: crate::downloads::Downloads,
    state: Mutex<State>,
    changed: AtomicU64,
    sending: Mutex<()>,
    /// A video is playing: nothing else edits or looks things up.
    pub playing: AtomicBool,
    /// What was last played on a channel: that leaves the person's own place in the show alone.
    pub on_channel: Mutex<std::collections::HashSet<String>>,
    /// Where the credits that run to the end of a video start: leaving it there, it's watched.
    pub ends: Mutex<Option<(String, f64)>>,
    /// Videos whose intro was worked out, or couldn't be, and when.
    pub tried: Mutex<HashMap<String, i64>>,
    pub adding: Mutex<Vec<crate::adding::Job>>,
    pub draft: Mutex<Option<crate::adding::Draft>>,
    pub from: Mutex<crate::from::Elsewhere>,
    pub watching: Mutex<crate::watching::Watching>,
    pub party: Mutex<crate::party::Together>,
    pub shares: Mutex<crate::shares::Shares>,
    closed: AtomicBool,
    /// Answers and pictures from elsewhere.
    pub told: [std::path::PathBuf; 2],
    pub upkeep: Mutex<crate::upkeep::Upkeep>,
    pub finds: Mutex<crate::finds::Finds>,
    pub making: Mutex<crate::uploads::Making>,
    pub backup: Mutex<crate::backup::Backup>,
}

impl Tv {
    /// `demo`: with the made-up library's own answers in place of TMDB's.
    pub fn new(cache: &Path, device: Store, demo: bool) -> Arc<Tv> {
        // Someone who had subtitles on the last time.
        #[cfg(feature = "demo")]
        if demo && device.get::<String>("nimbustv-sub-lang").is_none() { device.set("nimbustv-sub-lang", &"English") }
        // Not in the cache: systems empty that when they need room.
        let kept = Store::new(&nimbus_core::about::home().filter(|_| !demo).map_or_else(|| cache.join("tv"), |h| h.join("tv-account")));
        let active = kept.get("nimbustv-profile").unwrap_or_else(|| MAIN.to_string());
        let latest: Positions = kept.get(&positions_name(&active)).unwrap_or_default();
        let answers = Store::new(&cache.join("tmdb"));
        #[cfg(feature = "demo")]
        let made_up = demo.then(|| Tmdb::new(crate::demo::Net, answers.clone(), Some("demo".into()), now));
        #[cfg(not(feature = "demo"))]
        let made_up: Option<Tmdb> = demo.then_some(None).flatten();
        let tmdb = Arc::new(made_up.unwrap_or_else(|| Tmdb::new(Web, answers, key(&device), now)));
        #[cfg(feature = "demo")]
        let made_up = demo.then(|| crate::trakt::Trakt::new(crate::demo::Trakt::default(), Some("demo".into()), &kept));
        #[cfg(not(feature = "demo"))]
        let made_up = None;
        let trakt = made_up.unwrap_or_else(|| crate::trakt::Trakt::new(Web, crate::trakt::built_in(), &kept));
        #[cfg(feature = "demo")]
        let made_up = demo.then(|| crate::opensubs::Subs::new(crate::demo::Subs, Some("demo".into())));
        #[cfg(not(feature = "demo"))]
        let made_up = None;
        let subs = made_up.unwrap_or_else(|| crate::opensubs::Subs::new(Web, crate::opensubs::built_in()));
        let state = State {
            account: kept.get("account").unwrap_or_default(), active, shown: Arc::new(latest.clone()), latest, waiting: kept.get("nimbustv-watch-pending").unwrap_or_default(),
            profiles: Profiles { list: vec![Profile { id: MAIN.into(), n: "Me".into(), ..Default::default() }], ..Default::default() }, ..Default::default()
        };
        Arc::new(Tv {
            #[cfg(feature = "demo")]
            demo,
            trakt, subs, downloads: Default::default(), kept, device, tmdb, filing: Filing::default(), state: Mutex::new(state), changed: AtomicU64::new(1), sending: Mutex::default(), playing: AtomicBool::new(false), on_channel: Mutex::default(), ends: Mutex::default(), tried: Mutex::default(), adding: Mutex::default(), draft: Mutex::default(), from: Mutex::default(), watching: Mutex::default(), party: Mutex::default(), shares: Mutex::default(), upkeep: Mutex::default(), making: Mutex::default(), finds: Mutex::default(), backup: Mutex::default(), closed: AtomicBool::new(false), told: [cache.join("tmdb"), cache.join("tv-pictures")] })
    }
    /// What goes on by itself while the app is open.
    pub fn begin(self: &Arc<Self>) {
        let me = Arc::downgrade(self);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_millis(500));
            let Some(me) = me.upgrade() else { return };
            if me.closed() { return }
            me.downloads_go_on();
        });
        let me = Arc::downgrade(self);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(3));
            let Some(me) = me.upgrade() else { return };
            if me.closed.load(Relaxed) {
                return;
            }
            me.trakt_goes_on();
            me.look_for_internet();
            me.upkeep();
            if !me.playing.load(Relaxed) { me.shares_go_on() }
            if !me.playing.load(Relaxed) {
                me.file_next();
                me.find_skips();
                // The made-up films keep their made-up pictures.
                if !cfg!(feature = "demo") { me.find_looks(); }
            }
        });
    }
    pub fn stop(&self) {
        self.closed.store(true, Relaxed);
        self.downloads_stop();
        self.stir();
    }
    pub fn closed(&self) -> bool {
        self.closed.load(Relaxed)
    }
    pub fn close(&self) {
        self.stop();
        self.kept.clear();
        // What TMDB said about them and their pictures also tell what's in the library.
        for f in &self.told { let _ = std::fs::remove_dir_all(f); }
    }
    /// Something the screens show is different.
    pub fn stir(&self) {
        self.changed.fetch_add(1, Relaxed);
    }
    fn touch(&self, s: &mut State) {
        s.turn += 1;
        s.built = None;
        self.stir();
    }
    /// Goes up when a screen may look different.
    pub fn version(&self) -> u64 {
        self.changed.load(Relaxed) + self.tmdb.known().version + client().map_or(0, |c| c.changes()) + crate::remote::changes()
    }
    /// Waits until it's another one than `seen`, half a minute at most.
    pub fn changes(&self, seen: u64) -> u64 {
        for _ in 0..120 {
            self.downloads_tell();
            if self.version() != seen || self.closed.load(Relaxed) {
                break;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        self.version()
    }

    // ---- The library

    pub fn named(&self, account: &str) {
        self.kept.set("account", &account);
        let mut s = lock(&self.state);
        s.account = account.into();
        s.read = None;
        self.stir();
    }
    pub fn refresh_begins(&self) {
        lock(&self.state).refreshing = true;
        self.stir();
    }
    /// `trouble`: what went wrong, and whether signing in again is what helps.
    pub fn refreshed(self: &Arc<Self>, trouble: Option<(String, bool)>, away: bool) {
        {
            let mut s = lock(&self.state);
            s.refreshing = false;
            s.trouble = trouble;
            // Without internet, the copy that's on the device plays.
            if s.away != away { (s.away, s.turn) = (away, s.turn + 1) }
        }
        self.stir();
        self.send_soon();
    }
    /// No internet, as far as is known.
    pub fn away(&self) -> bool {
        lock(&self.state).away
    }
    /// Without it, looks every half a minute whether it's back.
    fn look_for_internet(self: &Arc<Self>) {
        static LAST: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);
        if !self.away() || now() - LAST.load(Relaxed) < 30_000 { return }
        LAST.store(now(), Relaxed);
        let Ok(c) = client() else { return };
        if nimbus_core::ffi::wait(c.refresh(&nimbus_core::client::Op::default())).is_ok() { self.refreshed(None, false) }
    }
    /// Something came to this device, or went.
    pub fn library_moved(&self) {
        self.touch(&mut lock(&self.state));
    }
    pub fn standing(&self) -> (bool, Option<(String, bool)>) {
        let s = lock(&self.state);
        (s.refreshing, s.trouble.clone())
    }
    fn read_profiles(&self, s: &mut State, c: &Client) {
        let at = c.changes();
        if s.read == Some(at) {
            return;
        }
        let items = c.stored();
        s.profiles = Profiles::read(&items, &s.account);
        s.read = Some(at);
        let known = s.profiles.list.iter().any(|p| p.id == s.active);
        let one = s.profiles.list.len() < 2;
        if !s.settled {
            if items.is_empty() && !c.fresh() {
                return;
            }
            // Asks only when there are two or more; one added elsewhere later asks the next time the app opens.
            s.settled = true;
            s.chosen = one;
        } else if !known {
            // Deleted on another device.
            s.chosen = one;
        }
        if !known {
            self.watch_as(s, MAIN);
        }
    }
    fn watch_as(&self, s: &mut State, id: &str) {
        if s.active != id {
            s.latest = self.kept.get(&positions_name(id)).unwrap_or_default();
            s.shown = Arc::new(s.latest.clone());
            s.active = id.into();
            self.kept.set("nimbustv-profile", &id);
        }
        self.touch(s);
    }
    fn with<T>(&self, f: impl FnOnce(&mut State, &Client) -> T) -> Res<T> {
        let c = client()?;
        let mut s = lock(&self.state);
        self.read_profiles(&mut s, &c);
        Ok(f(&mut s, &c))
    }
    /// Every title, whoever is watching.
    pub fn all(&self) -> Res<Arc<Vec<Title>>> {
        self.with(|s, c| {
            let of = (c.changes(), s.turn);
            if let Some(b) = s.built.as_ref().filter(|b| b.of == of) {
                return b.titles.clone();
            }
            let files: Vec<File> = c.every().into_iter().chain(c.shared()).map(Arc::new).collect();
            let o = Options { chosen: self.device.get("nimbustv-versions").unwrap_or_default(), can_hevc: true, kept: s.away.then(|| c.all_here().into_keys().collect()), offline: s.away, profile: s.active.clone() };
            let titles = Arc::new(build(&files, &s.shown, &o));
            s.built = Some(Built { of, titles: titles.clone() });
            titles
        })
    }
    /// Those the profile watching may see.
    pub fn titles(&self) -> Res<Arc<Vec<Title>>> {
        let all = self.all()?;
        let (profiles, active) = self.with(|s, _| (s.profiles.clone(), s.active.clone()))?;
        let p = profiles.get(&active);
        if !p.is_kid() {
            return Ok(all);
        }
        let known = self.tmdb.known();
        let of = (all, known.version, active.clone());
        if let Some(x) = lock(&self.state).seen.as_ref().filter(|x| Arc::ptr_eq(&x.of.0, &of.0) && (x.of.1, &x.of.2) == (of.1, &of.2)) {
            return Ok(x.titles.clone());
        }
        let (allow, block): (HashSet<String>, HashSet<String>) = (profiles.allow.iter().cloned().collect(), profiles.block.iter().cloned().collect());
        let titles: Arc<Vec<Title>> = Arc::new(of.0.iter().filter(|t| info::kids_may(t, known.any(t), &allow, &block, p.up_to())).cloned().collect());
        lock(&self.state).seen = Some(Seen { of, titles: titles.clone() });
        Ok(titles)
    }
    /// Looks up what isn't known yet about them, in the background.
    pub fn look_up(&self) {
        if let Ok(all) = self.all() {
            self.tmdb.resolve_all(&all);
        }
    }

    // ---- Who's watching

    pub fn profile(&self) -> Res<Profile> {
        self.with(|s, _| s.profiles.get(&s.active).clone())
    }
    pub fn active(&self) -> String {
        lock(&self.state).active.clone()
    }
    pub fn profile_ids(&self) -> Vec<String> {
        lock(&self.state).profiles.list.iter().map(|p| p.id.clone()).collect()
    }
    /// The settings came from somewhere else.
    pub fn settings_moved(&self) {
        self.tmdb.use_key(key(&self.device));
        self.look_up();
        self.stir();
    }
    pub fn profiles(&self) -> Res<Value> {
        self.with(|s, _| json!({
            "list": s.profiles.list.iter().map(|p| json!({ "id": p.id, "name": p.n, "picture": p.a, "kid": p.is_kid(), "age": if p.is_kid() { json!(p.up_to()) } else { Value::Null }, "pin": p.pin.as_ref().is_some_and(|p| !p.is_empty()), "first": p.id == MAIN })).collect::<Vec<_>>(),
            "active": s.active, "ask": s.settled && s.profiles.list.len() > 1 && !s.chosen, "most": people::MOST,
            "ages": people_ages(), "layout": self.layout(),
        })).map(|mut v| { v["sources"] = json!(if self.layout() == "sidebar" { self.side_sources() } else { vec![] }); v })
    }
    /// Whether this is the profile's PIN, before it's changed.
    pub fn check_pin(&self, id: &str, pin: &str) -> Res<Value> {
        self.with(|s, _| if s.profiles.list.iter().any(|p| p.id == id && !p.pin_ok(pin)) { Err(Fail::from("That PIN isn't right.")) } else { Ok(Value::Null) })?
    }
    pub fn choose_profile(&self, id: &str, pin: &str) -> Res<Value> {
        self.with(|s, _| {
            let Some(p) = s.profiles.list.iter().find(|p| p.id == id) else { return Err(Fail::from("That profile is gone. It may have been deleted on another device.")) };
            if !p.pin_ok(pin) {
                return Err("That PIN isn't right.".into());
            }
            s.chosen = true;
            self.watch_as(s, id);
            Ok(Value::Null)
        })?
    }
    /// Back to "Who's watching?".
    pub fn switch_profile(&self) {
        lock(&self.state).chosen = false;
        self.stir();
    }
    fn change_profiles(&self, f: impl FnOnce(&mut Profiles) -> Result<(), String>) -> Res<Value> {
        let c = client()?;
        let _one = lock(&self.sending);
        let mut p = self.with(|s, _| s.profiles.clone())?;
        f(&mut p)?;
        let m = p.meta(now())?;
        wait(c.keep_marker(&m, &Profiles::markers(&c.stored())))?;
        self.stir();
        self.profiles()
    }
    pub fn add_profile(&self, c: &people::Change) -> Res<Value> {
        self.change_profiles(|p| p.add(&random_id(), c))
    }
    pub fn change_profile(&self, id: &str, c: &people::Change) -> Res<Value> {
        self.change_profiles(|p| p.change(id, c))
    }
    /// How far they got isn't wiped from every video; it's just never read again.
    pub fn delete_profile(&self, id: &str) -> Res<Value> {
        let out = self.change_profiles(|p| p.delete(id))?;
        for name in ["watch.", "time-", "channels-", "doze-", "continue-hidden-"] {
            self.kept.remove(&format!("nimbustv-{name}{id}"));
        }
        let c = client()?;
        wait::<_, Fail>(async { c.drop_markers(&people::my_list_markers(&c.stored(), id)).await; Ok(()) })?;
        Ok(out)
    }
    pub fn for_kids(&self, title: &str, how: Option<bool>) -> Res<Value> {
        self.change_profiles(|p| { p.for_kids(title, how); Ok(()) })
    }
    pub fn kid_ages(&self) -> Res<Vec<i64>> {
        self.with(|s, _| s.profiles.list.iter().filter(|p| p.is_kid()).map(Profile::up_to).collect())
    }
    /// Whether kids up to this age may see it, and why.
    pub fn kids_say(&self, t: &Title, i: Option<&Info>, age: i64) -> Res<(bool, &'static str)> {
        self.with(|s, _| {
            let on = |l: &[String]| t.ids().any(|i| l.iter().any(|x| x == i));
            if on(&s.profiles.block) { (false, "hidden") } else if on(&s.profiles.allow) { (true, "allowed") } else {
                match i.and_then(|i| info::rated_for(i, age)) { None => (false, "unrated"), Some(true) => (true, "rated"), Some(false) => (false, "rating") }
            }
        })
    }

    // ---- How far they got

    /// While a video plays, its place is only kept on the device; leaving it (`done`) puts it on the screens and on its way to
    /// Telegram.
    pub fn position(self: &Arc<Self>, key: &str, at: f64, of: f64, done: bool) {
        let at = if lock(&self.ends).as_ref().is_some_and(|e| e.0 == key && at >= e.1) { of } else { at };
        let p = Progress { t: (at.max(0.0) * 10.0).round() / 10.0, d: (of.max(0.0) * 10.0).round() / 10.0, at: now() };
        let new = done && p.finished() && !lock(&self.state).shown.get(key).is_some_and(|b| b.finished());
        self.keep([(key.to_string(), p)], done);
        if new { self.finished_now(vec![key.into()]) }
        if done {
            let who = self.active();
            lock(&self.state).waiting.entry(who).or_default().insert(key.into(), p);
            self.keep_waiting();
            self.send_soon();
        }
    }
    pub fn keep(&self, new: impl IntoIterator<Item = (String, Progress)>, show: bool) {
        let mut s = lock(&self.state);
        people::merge(&mut s.latest, new);
        self.kept.set(&positions_name(&s.active), &s.latest);
        if show {
            s.shown = Arc::new(s.latest.clone());
            self.touch(&mut s);
        }
    }
    fn keep_waiting(&self) {
        let s = lock(&self.state);
        self.kept.set("nimbustv-watch-pending", &s.waiting);
    }
    pub fn place_of(&self, key: &str) -> Option<Progress> {
        lock(&self.state).latest.get(key).copied()
    }
    /// By hand. Only what changes: finished ones stay as they were, and "unwatched" clears anything started or finished.
    pub fn mark(self: &Arc<Self>, videos: &[&Video], on: bool) {
        let at = now();
        let marks: Vec<(String, Progress)> = videos.iter().filter(|v| if on { !v.finished() } else { v.watched() }).enumerate().map(|(i, v)| {
            let d = v.runtime().round().max(1.0);
            // A millisecond apart, as if watched in order, so what's next is the episode after the last one.
            (v.file.key.clone(), if on { Progress { t: d, d, at: at + i as i64 } } else { Progress { t: 0.0, d: 0.0, at: at + i as i64 } })
        }).collect();
        if marks.is_empty() {
            return;
        }
        let who = self.active();
        lock(&self.state).waiting.entry(who).or_default().extend(marks.iter().cloned());
        let done = if on { marks.iter().map(|m| m.0.clone()).collect() } else { vec![] };
        self.keep(marks, true);
        self.finished_now(done);
        self.keep_waiting();
        self.send_soon();
    }
    fn send_soon(self: &Arc<Self>) {
        let me = self.clone();
        std::thread::spawn(move || me.send());
    }
    /// To Telegram, for the other devices, one at a time. Not before the list has come from there: one older than what another
    /// device has saved since is dropped. What fails goes after the next time the library is read.
    fn send(&self) {
        let _one = lock(&self.sending);
        loop {
            let Ok(c) = client() else { return };
            if !c.fresh() || self.closed.load(Relaxed) {
                return;
            }
            let next = lock(&self.state).waiting.iter().find_map(|(who, all)| all.iter().next().map(|(k, p)| (who.clone(), k.clone(), *p)));
            let Some((who, key, p)) = next else { return };
            // Put on the way to Telegram; or it's gone, and there's nothing to say about it any more.
            let gone = !c.every().iter().any(|f| f.key == key);
            if !gone && wait(c.rewrite(std::slice::from_ref(&key), &Op::default(), |_, part, m| part == 0 && people::carry(m, &who, p))).is_err() {
                return;
            }
            let mut s = lock(&self.state);
            if let Some(all) = s.waiting.get_mut(&who) {
                if all.get(&key) == Some(&p) {
                    all.remove(&key);
                }
                if all.is_empty() {
                    s.waiting.remove(&who);
                }
            }
            drop(s);
            self.keep_waiting();
        }
    }
    pub fn all_sent(&self) -> bool {
        lock(&self.state).waiting.is_empty()
    }

    // ---- Lists

    pub fn my_list(&self) -> Res<Vec<String>> {
        self.with(|s, c| people::my_list(&c.stored(), &s.active))
    }
    pub fn set_my_list(&self, t: &Title, on: bool) -> Res<Value> {
        let c = client()?;
        let _one = lock(&self.sending);
        let (who, items) = (self.active(), c.stored());
        let old = people::my_list_markers(&items, &who);
        match people::my_list_meta(&who, &lists::changed(&people::my_list(&items, &who), t, on), now())? {
            Some(m) => { wait(c.keep_marker(&m, &old))?; }
            None => wait::<_, Fail>(async { c.drop_markers(&old).await; Ok(()) })?,
        }
        self.stir();
        Ok(Value::Null)
    }
    fn hidden_name(&self) -> String {
        format!("nimbustv-continue-hidden-{}", self.active())
    }
    pub fn hidden(&self) -> HashMap<String, i64> {
        self.kept.get(&self.hidden_name()).unwrap_or_default()
    }
    /// Off Continue watching until it's watched again. The place in it is kept.
    pub fn hide(&self, t: &Title, hide: bool) {
        let mut h = self.hidden();
        if hide { h.insert(lists::key(t), t.last_watched); } else { h.remove(&lists::key(t)); }
        while h.len() > 200 {
            let Some(old) = h.iter().min_by_key(|x| x.1).map(|x| x.0.clone()) else { break };
            h.remove(&old);
        }
        self.kept.set(&self.hidden_name(), &h);
        self.stir();
    }
    pub fn recent(&self) -> Vec<String> {
        self.kept.get(&format!("nimbustv-recent-searches-{}", self.active())).unwrap_or_default()
    }
    pub fn set_recent(&self, list: &[String]) {
        self.kept.set(&format!("nimbustv-recent-searches-{}", self.active()), &list);
    }
    pub fn channels(&self) -> Vec<Channel> {
        self.kept.get(&format!("nimbustv-channels-{}", self.active())).unwrap_or_default()
    }
    /// Without telling the screens: only what was on has changed.
    pub fn kept_channels(&self, list: &[Channel]) {
        self.kept.set(&format!("nimbustv-channels-{}", self.active()), &list);
    }
    pub fn set_channels(&self, list: &[Channel]) {
        self.kept_channels(list);
        self.stir();
    }
    pub fn watch_time(&self) -> WatchLog {
        self.kept.get(&format!("nimbustv-time-{}", self.active())).unwrap_or_default()
    }
    pub fn watched_for(&self, t: &Title, v: &Video, secs: i64) {
        if secs <= 0 {
            return;
        }
        let mut log = self.watch_time();
        log.add(lists::Watched { id: &lists::key(t), name: &t.name, kind: t.kind, ep: &lists::hash(&v.id), secs, at: now() });
        self.kept.set(&format!("nimbustv-time-{}", self.active()), &log);
    }

    // ---- Settings

    /// As the web app has them: "1" and "0" for on and off.
    pub fn on(&self, name: &str, unless_set: bool) -> bool {
        self.device.get::<String>(&format!("nimbustv-{name}")).map_or(unless_set, |v| v == "1")
    }
    pub fn text(&self, name: &str) -> String {
        self.device.get(&format!("nimbustv-{name}")).unwrap_or_default()
    }
    pub fn layout(&self) -> &'static str {
        match self.text("layout").as_str() { "billboard" => "billboard", "sidebar" => "sidebar", "pills" => "pills", _ => "top10" }
    }
    pub fn settings(&self) -> Value {
        json!({
            "layout": self.layout(), "sound": match self.text("sound").as_str() { "night" => "night", "voices" => "voices", _ => "normal" }, "autoSort": self.on("auto-sort", true), "tmdb": !self.on("tmdb-off", false), "tmdbKey": !self.text("tmdb-key").is_empty(), "tmdbBuiltIn": built_in().is_some(),
            "tmdbStatus": self.tmdb.known().status,
            "autoplay": self.on("autoplay", true), "askStill": self.on("still-watching", true), "autoSkip": self.on("auto-skip", false), "onTop": self.on("on-top", false), "findSkips": self.on("find-skips", true), "skipsFound": self.skips_found(),
            // Pages that aren't written into each app: what leads to them.
            "more": self.more_settings(),
        })
    }
    fn more_settings(&self) -> Vec<Value> {
        let mut all = vec![];
        let mut add = |title: &str, about: &str, call: &str| all.push(json!({ "title": title, "about": about, "open": { "call": call } }));
        add("Downloads", "Movies and episodes kept on this device, to watch without internet", "tvDownloads");
        if self.trakt_there() { add("Trakt", "What you watch, your watched marks and your watchlist, in step with trakt.tv", "tvTrakt") }
        if self.party_there() { add("Watch together", "With friends, each on their own screen, in step", "tvPartyPage") }
        if self.profile().is_ok_and(|p| !p.is_kid()) {
            add("Share your library", "Movies and shows you pick, for friends to watch in their own Nimbus TV", "tvSharePage");
            add("Shared with you", "Libraries friends share with you: join one, or leave", "tvSharedPage");
        }
        let grown = self.profile().is_ok_and(|p| !p.is_kid());
        if grown { add("Upload links", "Friends send you movies and episodes through your own Telegram bot", "tvUploads") }
        add("Phone remote", "Steer it from your phone and type with its keyboard, with nothing to install", "tvRemote");
        add("Subtitles online", "Find them while a video plays, from OpenSubtitles.com", "tvSubsOnline");
        if grown {
            add("Library health", "Telegram, missing parts, downloads to sort, and what this device caches", "tvHealth");
            add("Versions", "Movies and episodes you have more than one copy of", "tvCopies");
            add("Downloader bot", "Your Telegram downloader bot puts movies and episodes straight in here", "tvBot");
            add("Backup and restore", "Your settings and how long you watched, for a new device", "tvBackup");
        }
        if crate::keys::HERE { add("Keyboard shortcuts", "Every key that does something, also while a film plays", "tvKeys") }
        add("About", "This version, what's new, and reporting a problem", "tvAbout");
        all
    }
    pub fn set(&self, what: &str, v: &Value) -> Res<()> {
        let name = match what {
            "layout" => "layout",
            "sound" => "sound",
            "autoSort" => "auto-sort",
            "autoplay" => "autoplay",
            "askStill" => "still-watching",
            "autoSkip" => "auto-skip",
            "onTop" => "on-top",
            "findSkips" => "find-skips",
            "tmdb" => "tmdb-off",
            "tmdbKey" => "tmdb-key",
            _ => return Err("There's no such setting.".into()),
        };
        let v = match v {
            Value::Bool(b) => if *b == (what != "tmdb") { "1" } else { "0" }.to_string(),
            Value::String(s) => s.trim().to_string(),
            _ => return Err("That setting needs another value.".into()),
        };
        let name = format!("nimbustv-{name}");
        if v.is_empty() { self.device.remove(&name) } else { self.device.set(&name, &v) }
        if what.starts_with("tmdb") {
            self.tmdb.use_key(key(&self.device));
            self.look_up();
        }
        self.stir();
        Ok(())
    }

    // ---- Changes to a title

    pub fn choose_version(&self, slot: &str, key: Option<&str>) {
        let mut all: HashMap<String, String> = self.device.get("nimbustv-versions").unwrap_or_default();
        match key { Some(k) => all.insert(slot.into(), k.into()), None => all.remove(slot) };
        self.device.set("nimbustv-versions", &all);
        self.touch(&mut lock(&self.state));
    }
    /// Every copy of a movie gets the match (copies with different ones would be two films); of a show its first video.
    pub fn choose_match(&self, t: &Title, id: Option<i64>) -> Res<Value> {
        let own = |v: &&Video| !v.file.src.starts_with("share:");
        let keys: Vec<String> = match t.kind { Kind::Movie => t.all().filter(own).map(|v| v.file.key.clone()).collect(), Kind::Show => t.videos.iter().filter(own).take(1).map(|v| v.file.key.clone()).collect() };
        wait(client()?.rewrite(&keys, &Op::default(), |_, part, m| {
            let mut md: Meta = m.get("md").and_then(Value::as_object).cloned().unwrap_or_default();
            if part != 0 || md.get("tm").and_then(Value::as_i64) == id {
                return false;
            }
            match id { Some(id) => md.insert("tm".into(), id.into()), None => md.shift_remove("tm") };
            m.insert("md".into(), md.into());
            true
        }))?;
        self.tmdb.choose(t, id).map_err(|e| Fail::from(e.words()))?;
        Ok(Value::Null)
    }
    /// Everything stored for these videos: the videos, their subtitles and artwork, but nothing another video still uses.
    fn belongings(&self, c: &Client, going: &[&Video], all: &[Title]) -> Vec<String> {
        let gone: HashSet<&str> = going.iter().map(|v| v.file.key.as_str()).collect();
        let staying: Vec<&Video> = all.iter().flat_map(Title::all).filter(|v| !gone.contains(v.file.key.as_str())).collect();
        let kept_ids: HashSet<&str> = staying.iter().flat_map(|v| [v.id.as_str(), v.file.key.as_str()]).collect();
        let kept_subs: HashSet<&str> = staying.iter().flat_map(|v| v.sidecars.iter().map(|s| s.file.key.as_str())).collect();
        let ids: HashSet<&str> = going.iter().flat_map(|v| [v.id.as_str(), v.file.key.as_str()]).filter(|i| !kept_ids.contains(i)).collect();
        let mut out: Vec<String> = going.iter().map(|v| v.file.key.clone()).collect();
        out.extend(going.iter().flat_map(|v| &v.sidecars).map(|s| s.file.key.clone()).filter(|k| !kept_subs.contains(k.as_str())));
        out.extend(c.every().into_iter().filter(|f| f.parts.first().and_then(|p| p.meta.as_ref()?.get("as")?.get("of")?.as_str()).is_some_and(|of| ids.contains(of))).map(|f| f.key));
        let mut seen = HashSet::new();
        out.retain(|k| seen.insert(k.clone()));
        out
    }
    /// From Telegram, for good.
    pub fn remove(&self, t: &Title, op: Option<String>) -> Res<Value> {
        let (c, all) = (client()?, self.all()?);
        let going: Vec<&Video> = t.all().filter(|v| !v.file.src.starts_with("share:")).collect();
        self.erase(&c, &going, &all, op)
    }
    fn erase(&self, c: &Client, going: &[&Video], all: &[Title], op: Option<String>) -> Res<Value> {
        let keys = self.belongings(c, going, all);
        let running = nimbus_core::ffi::begin(op);
        wait(c.trash(&keys, &running.op))?;
        wait(c.delete_forever(Some(&keys), &running.op))?;
        {
            let mut s = lock(&self.state);
            going.iter().for_each(|v| { s.latest.remove(&v.file.key); });
            self.kept.set(&positions_name(&s.active), &s.latest);
            s.shown = Arc::new(s.latest.clone());
            self.touch(&mut s);
        }
        Ok(Value::Null)
    }
    /// One copy of a movie or an episode, never the last. Watching belongs to the movie: a newest place kept with the copy that
    /// goes moves to those left, and a movie known by it takes the id of the oldest one left.
    pub fn remove_copy(self: &Arc<Self>, t: &Title, main: &Video, copy: &Video, op: Option<String>) -> Res<Value> {
        let (c, all) = (client()?, self.all()?);
        let left: Vec<&Video> = main.copies().filter(|v| v.file.key != copy.file.key).collect();
        if left.is_empty() || copy.file.src.starts_with("share:") {
            return Err("That's the only copy.".into());
        }
        if let Some(p) = main.progress.filter(|p| !left.iter().any(|o| o.own.or(if o.versions.is_empty() { o.progress } else { None }).is_some_and(|q| q.at >= p.at))) {
            self.keep(left.iter().map(|o| (o.file.key.clone(), Progress { at: now(), ..p })).collect::<Vec<_>>(), true);
            lock(&self.state).waiting.entry(self.active_now()).or_default().insert(left[0].file.key.clone(), Progress { at: now(), ..p });
            self.keep_waiting();
        }
        let slot = t.version_key(main);
        if self.device.get::<HashMap<String, String>>("nimbustv-versions").unwrap_or_default().get(&slot) == Some(&copy.file.key) {
            self.choose_version(&slot, None);
        }
        if t.kind == Kind::Movie {
            let oldest = left.iter().min_by(|a, b| (a.file.date, &a.file.key).cmp(&(b.file.date, &b.file.key)));
            if let Some((_, to)) = oldest.and_then(|o| t.copy_ids.iter().find(|c| c.0 == o.file.key)) {
                self.tmdb.moved(&t.id, to);
            }
        }
        let out = self.erase(&c, &[copy], &all, op);
        self.send_soon();
        out
    }
    fn active_now(&self) -> String {
        self.kept.get("nimbustv-profile").unwrap_or_else(|| MAIN.into())
    }
    /// From Unsorted into Movies, TV Series or Anime.
    pub fn move_to(&self, t: &Title, cat: Cat, op: Option<String>) -> Res<Value> {
        let year = t.year.filter(|_| cat == Cat::Movies).map(|y| format!(" ({y})")).unwrap_or_default();
        let keys: Vec<String> = t.videos.iter().flat_map(|v| std::iter::once(&v.file).chain(v.sidecars.iter().map(|s| &s.file))).filter(|f| !f.src.starts_with("share:")).map(|f| f.key.clone()).collect();
        let running = nimbus_core::ffi::begin(op);
        wait(client()?.move_files(&keys, &format!("{}/{}{year}", cat.folder(), t.name), &running.op))?;
        self.stir();
        Ok(Value::Null)
    }
    pub fn known(&self) -> std::sync::RwLockReadGuard<'_, Known> {
        self.tmdb.known()
    }
}

fn positions_name(profile: &str) -> String {
    if profile == MAIN { "nimbustv-watch".into() } else { format!("nimbustv-watch.{profile}") }
}
fn built_in() -> Option<&'static str> {
    option_env!("NIMBUS_TMDB_TOKEN").map(str::trim).filter(|k| !k.is_empty())
}
/// Typed in Settings, or built in. None: switched off, or there's none.
fn key(device: &Store) -> Option<String> {
    if device.get::<String>(tmdb::OFF).is_some_and(|v| v == "1") {
        return None;
    }
    device.get::<String>(tmdb::KEY).filter(|k| !k.is_empty()).or_else(|| built_in().map(str::to_string))
}
