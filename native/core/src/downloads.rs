//! Movies and episodes kept on this device, to watch without internet, as in the web app (src/downloads.ts, downloadRules.ts,
//! autoDownload.ts, nextEpisodes.ts). A video is kept with its subtitle files, pictures and seek previews. The list survives closing
//! the app, a stopped one goes on from where it was, one that fails is set aside, and nothing starts past the limit or on a full device.
use crate::app::{lock, now, Res, Tv};
use crate::library::{Kind, Title, Video};
use crate::pages::{cat_words, Lib};
use crate::plain::{act, main, Plain};
use nimbus_core::client::{Client, Op};
use nimbus_core::ffi::{client, wait};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{Arc, Mutex};

const GB: i64 = 1_000_000_000;
/// This much stays free on the device for everything else.
const RESERVE: i64 = GB;
/// How long it waits before it looks again whether it can go on, in milliseconds.
const AGAIN: i64 = 20_000;
const LIST: &str = "nimbustv-downloads";
const PREFS: &str = "nimbustv-download-prefs";
const AUTO: &str = "nimbustv-autodl";
const AUTO_KEYS: &str = "nimbustv-autodl-keys";
const NO_NET: &str = "Waiting for internet";

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct List {
    /// Waiting or downloading, in order.
    queue: Vec<String>,
    /// Set aside, and what went wrong.
    failed: BTreeMap<String, String>,
    paused: bool,
}
#[derive(Clone, Copy, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Prefs {
    /// In bytes. 0: no limit.
    limit: i64,
    /// Episodes kept of a show. 0: no limit.
    per_show: usize,
}
#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(default)]
struct Auto { on: bool, count: usize }
impl Default for Auto {
    fn default() -> Self { Auto { on: false, count: 2 } }
}
struct Now {
    key: String,
    op: Arc<Op>,
    /// Of the files before the one on its way, and of all of them.
    done: i64,
    all: i64,
}
impl Now {
    fn part(&self) -> f64 {
        if self.all <= 0 { 0.0 } else { ((self.done + self.op.done.load(Relaxed) as i64) as f64 / self.all as f64).min(1.0) }
    }
}
#[derive(Default)]
struct Going {
    list: Option<List>,
    now: Option<Now>,
    /// Why it waits, and when it looks again.
    held: Option<(String, i64)>,
    /// Finished episodes whose next ones wait for Wi-Fi.
    pending: Vec<String>,
    /// What the screens said last, and when.
    told: (i64, i64),
    tidied: bool,
}
#[derive(Default)]
pub struct Downloads {
    going: Mutex<Going>,
    /// The connection costs by the megabyte: a phone says so.
    pub metered: AtomicBool,
}

// ---- The rules

/// None when it can start; otherwise why it waits.
fn why_wait(used: i64, need: i64, limit: i64, free: Option<i64>) -> Option<String> {
    if limit > 0 && used + need > limit { return Some(format!("Over your {} download limit", size(limit))) }
    free.filter(|f| need + RESERVE > *f).map(|_| "This device is almost full".into())
}
pub fn size(n: i64) -> String {
    if n < GB { return format!("{} MB", (n as f64 / 1e6).round()) }
    let g = n as f64 / GB as f64;
    if g >= 10.0 || n % GB == 0 { format!("{g:.0} GB") } else { format!("{g:.1} GB") }
}
/// Over its limit, a show's watched episodes go, the earliest first. Ones nobody has watched never do.
fn over<'a>(kept: &[(&'a Video, bool)], limit: usize) -> Vec<&'a Video> {
    if limit == 0 { return vec![] }
    kept.iter().filter(|k| k.1).take(kept.len().saturating_sub(limit)).map(|k| k.0).collect()
}
/// The next `n` after this one that haven't been watched.
fn next_ones(t: &Title, at: usize, n: usize) -> Vec<&Video> {
    t.videos.iter().skip(at + 1).filter(|v| !v.finished()).take(n).collect()
}
fn episode_of<'a>(all: &'a [Title], key: &str) -> Option<(&'a Title, usize)> {
    all.iter().filter(|t| t.kind == Kind::Show).find_map(|t| Some((t, t.videos.iter().position(|v| v.copies().any(|c| c.file.key == key))?)))
}
fn find<'a>(all: &'a [Title], key: &str) -> Option<(&'a Title, &'a Video)> {
    all.iter().find_map(|t| Some((t, t.all().find(|v| v.file.key == key)?)))
}
/// Everything it needs to play and look like itself.
fn files_of(v: &Video) -> Vec<(String, i64)> {
    let mut seen = HashSet::new();
    std::iter::once(&v.file).chain(v.sidecars.iter().map(|s| &s.file)).chain(&v.art.subs).chain(&v.art.thumb).chain(&v.art.backdrop).chain(&v.art.trick)
        .filter(|f| seen.insert(f.key.clone())).map(|f| (f.key.clone(), f.size.max(0))).collect()
}
/// The copy that's kept or on its way; without one, the one that plays here.
fn slot<'a>(v: &'a Video, has: impl Fn(&str) -> bool) -> &'a Video {
    v.copies().find(|c| has(&c.file.key)).unwrap_or(v)
}
fn named(t: &Title, v: &Video) -> String {
    let label = v.label();
    if t.kind == Kind::Show { [t.name.as_str(), if label.is_empty() { &v.name } else { &label }].join(" · ") } else { t.name.clone() }
}
fn n_of(n: usize, one: &str) -> String {
    format!("{n} {one}{}", if n == 1 { "" } else { "s" })
}

impl Tv {
    fn going<T>(&self, f: impl FnOnce(&mut Going) -> T) -> T {
        let mut g = lock(&self.downloads.going);
        if g.list.is_none() { g.list = Some(self.kept.get(LIST).unwrap_or_default()) }
        f(&mut g)
    }
    /// The videos on the list, by file.
    pub fn download_queue(&self) -> Vec<String> {
        self.list().queue
    }
    fn list(&self) -> List {
        self.going(|g| g.list.clone().unwrap_or_default())
    }
    /// Changes the list, and what's kept of it.
    fn relist<T>(&self, f: impl FnOnce(&mut List) -> T) -> T {
        let x = self.going(|g| {
            let l = g.list.get_or_insert_default();
            let x = f(l);
            self.kept.set(LIST, l);
            x
        });
        self.stir();
        x
    }
    fn prefs(&self) -> Prefs {
        self.device.get(PREFS).unwrap_or_default()
    }
    fn auto(&self) -> Auto {
        self.device.get(AUTO).unwrap_or_default()
    }
    /// The screens show how far it is: another number every second or so.
    pub fn downloads_tell(&self) {
        let new = {
            let mut g = lock(&self.downloads.going);
            let part = g.now.as_ref().map_or(-1, |n| (n.part() * 100.0) as i64);
            let new = part >= 0 && part != g.told.0 && now() - g.told.1 > 900;
            if new { g.told = (part, now()) }
            new
        };
        if new { self.stir() }
    }
    pub fn downloads_stop(&self) {
        if let Some(n) = &lock(&self.downloads.going).now { n.op.cancelled.store(true, Relaxed) }
    }
    /// What's on its way, for a system that wants to be told why an app goes on behind others.
    pub fn download_now(&self) -> Option<Value> {
        let (key, part) = self.going(|g| g.now.as_ref().map(|n| (n.key.clone(), n.part())))?;
        let all = self.all().ok()?;
        let (t, v) = find(&all, &key)?;
        Some(json!({ "words": format!("Downloading {}", named(t, v)), "part": part }))
    }

    // ---- What's asked

    /// Puts them on the list, or says why they can't be: then none of them is.
    pub fn download(&self, id: &str, keys: &[String]) -> Res<()> {
        let t = self.title(id)?;
        let videos: Vec<&Video> = t.all().filter(|v| keys.contains(&v.file.key)).collect();
        if videos.is_empty() { return Err("That video isn't in your library any more.".into()) }
        self.queue_up(&*client()?, &videos)
    }
    fn queue_up(&self, c: &Client, videos: &[&Video]) -> Res<()> {
        let here = c.all_here();
        let p = self.prefs();
        let mut need: HashMap<String, i64> = videos.iter().flat_map(|v| files_of(v)).collect();
        // Those on the list already need their room too.
        if let Ok(all) = self.all() { need.extend(self.list().queue.iter().filter_map(|k| find(&all, k)).flat_map(|(_, v)| files_of(v))) }
        let need = need.iter().filter(|(k, _)| !here.contains_key(*k)).map(|(k, n)| n - c.half_here(k)).sum();
        if let Some(why) = why_wait(here.values().sum(), need, p.limit, c.free_room().map(|f| f as i64)) {
            return Err(format!("{why}. Remove some downloads{} in Downloads.", if p.limit > 0 { " or raise the limit" } else { "" }).into());
        }
        self.going(|g| g.held = None);
        self.relist(|l| for v in videos {
            let k = &v.file.key;
            if files_of(v).iter().all(|f| here.contains_key(&f.0)) { continue }
            l.failed.remove(k);
            if !l.queue.contains(k) { l.queue.push(k.clone()) }
        });
        Ok(())
    }
    pub fn download_pause(&self, on: bool) {
        self.relist(|l| l.paused = on);
        self.going(|g| g.held = None);
        if on { self.downloads_stop() }
    }
    pub fn download_again(&self, key: &str) {
        self.going(|g| g.held = None);
        self.relist(|l| if l.failed.remove(key).is_some() && !l.queue.iter().any(|k| k == key) { l.queue.push(key.into()) });
    }
    /// Off this device, or off the list. A file another kept video uses stays.
    pub fn download_drop(&self, keys: &[String]) -> Res<()> {
        let c = client()?;
        self.going(|g| if let Some(n) = g.now.as_ref().filter(|n| keys.contains(&n.key)) { n.op.cancelled.store(true, Relaxed) });
        self.relist(|l| { l.queue.retain(|k| !keys.contains(k)); l.failed.retain(|k, _| !keys.contains(k)) });
        let (all, here, queue) = (self.all()?, c.all_here(), self.list().queue);
        let stay: HashSet<String> = all.iter().flat_map(Title::all).filter(|v| !keys.contains(&v.file.key) && (here.contains_key(&v.file.key) || queue.contains(&v.file.key))).flat_map(files_of).map(|f| f.0).collect();
        let go: Vec<String> = all.iter().flat_map(Title::all).filter(|v| keys.contains(&v.file.key)).flat_map(files_of).map(|f| f.0).filter(|k| !stay.contains(k)).collect();
        c.drop_offline(Some(&go))?;
        self.going(|g| g.held = None);
        self.tidy_halves(&c);
        self.library_moved();
        Ok(())
    }
    /// What stopped copies aren't on the list any more. One that's just being stopped is let go of by the next look.
    fn tidy_halves(&self, c: &Client) {
        let Ok(all) = self.all() else { return };
        let l = self.list();
        let stay: Vec<String> = l.queue.iter().chain(l.failed.keys()).filter_map(|k| find(&all, k)).flat_map(|(_, v)| files_of(v)).map(|f| f.0).collect();
        c.drop_halves(&stay);
        self.going(|g| g.tidied = true);
    }
    pub fn download_set(&self, limit: Option<i64>, per_show: Option<usize>, auto: Option<bool>, ahead: Option<usize>) -> Res<()> {
        let mut p = self.prefs();
        if let Some(l) = limit { p.limit = l.clamp(0, 10_000) * GB }
        if let Some(n) = per_show { p.per_show = n }
        self.device.set(PREFS, &p);
        let mut a = self.auto();
        if let Some(on) = auto { a.on = on }
        if let Some(n) = ahead { a.count = n.clamp(1, 2) }
        self.device.set(AUTO, &a);
        self.going(|g| g.held = None);
        self.stir();
        if per_show.is_some() { self.keep_within(None)? }
        Ok(())
    }
    /// Past the limit of episodes a show has, its earliest watched ones go.
    fn keep_within(&self, done: Option<&str>) -> Res<()> {
        let limit = self.prefs().per_show;
        if limit == 0 { return Ok(()) }
        let (all, here) = (self.all()?, client()?.all_here());
        let go: Vec<String> = all.iter().filter(|t| t.kind == Kind::Show && done.is_none_or(|k| t.all().any(|v| v.file.key == k))).flat_map(|t| {
            let kept: Vec<(&Video, bool)> = t.videos.iter().flat_map(|v| v.copies().filter(|c| here.contains_key(&c.file.key)).map(|c| (c, v.finished()))).collect();
            over(&kept, limit)
        }).map(|v| v.file.key.clone()).collect();
        if go.is_empty() { Ok(()) } else { self.download_drop(&go) }
    }

    // ---- The next episodes by themselves

    /// These were watched to their end just now.
    pub fn finished_now(&self, keys: Vec<String>) {
        // Marking a whole season isn't finishing an episode.
        if keys.is_empty() || keys.len() > 3 || !self.auto().on { return }
        self.going(|g| g.pending.extend(keys));
    }
    fn fetch_next(&self, c: &Client) {
        if self.downloads.metered.load(Relaxed) || self.away() { return }
        let keys = self.going(|g| std::mem::take(&mut g.pending));
        if keys.is_empty() { return }
        let Ok(all) = self.all() else { return };
        let (a, limit, here, queue) = (self.auto(), self.prefs().per_show, c.all_here(), self.list().queue);
        if a.on {
            let has = |k: &str| here.contains_key(k) || queue.iter().any(|q| q == k);
            let mut want: Vec<&Video> = vec![];
            for (t, at) in keys.iter().filter_map(|k| episode_of(&all, k)) {
                let room = if limit == 0 { usize::MAX } else { limit.saturating_sub(t.all().filter(|v| has(&v.file.key)).count()) };
                let next = next_ones(t, at, a.count).into_iter().filter(|v| !v.copies().any(|x| has(&x.file.key)) && !want.iter().any(|w| w.file.key == v.file.key)).take(room).collect::<Vec<_>>();
                want.extend(next);
            }
            // No room for them: nothing is fetched, and there's nothing to clear later.
            if !want.is_empty() && self.queue_up(c, &want).is_ok() {
                let mut mine: HashSet<String> = self.kept.get(AUTO_KEYS).unwrap_or_default();
                mine.extend(want.iter().map(|v| v.file.key.clone()));
                self.kept.set(AUTO_KEYS, &mine);
            }
        }
        // The one just finished may still be open.
        self.clear_watched(c, &all, &keys);
    }
    /// Those that came by themselves go once they're watched. Never ones that were asked for.
    fn clear_watched(&self, c: &Client, all: &[Title], but: &[String]) {
        let mine: HashSet<String> = self.kept.get(AUTO_KEYS).unwrap_or_default();
        if mine.is_empty() { return }
        let (here, l) = (c.all_here(), self.list());
        let gone: Vec<String> = all.iter().filter(|t| t.kind == Kind::Show).flat_map(|t| &t.videos).filter(|v| v.finished()).flat_map(Video::copies).map(|v| v.file.key.clone()).filter(|k| mine.contains(k) && !but.contains(k)).collect();
        // Taken off by hand counts too: what's asked for later is theirs.
        let left: HashSet<&String> = mine.iter().filter(|k| !gone.contains(k) && (here.contains_key(*k) || l.queue.contains(k) || l.failed.contains_key(*k))).collect();
        if left.len() != mine.len() { self.kept.set(AUTO_KEYS, &left) }
        if !gone.is_empty() { let _ = self.download_drop(&gone); }
    }

    // ---- Downloading

    /// One look at the list: downloads what's first on it, and comes back when that's here, failed, stopped or has to wait.
    pub fn downloads_go_on(&self) {
        let Ok(c) = client() else { return };
        // Not before the library has been read: what isn't there then isn't gone.
        if c.fresh() && !self.going(|g| g.tidied) {
            self.tidy_halves(&c);
            if let Ok(all) = self.all() { self.clear_watched(&c, &all, &[]) }
        }
        self.fetch_next(&c);
        let (l, held) = (self.list(), self.going(|g| g.held.as_ref().is_some_and(|h| now() < h.1)));
        let Some(key) = l.queue.first().filter(|_| !l.paused && !held).cloned() else { return };
        let hold = |why: &str| {
            let new = self.going(|g| { let new = g.held.as_ref().is_none_or(|h| h.0 != why); g.held = Some((why.into(), now() + AGAIN)); new });
            if new { self.stir() }
        };
        if self.away() { return hold(NO_NET) }
        let Ok(all) = self.all() else { return };
        let Some((_, v)) = find(&all, &key) else {
            // Deleted meanwhile.
            if c.fresh() { self.relist(|l| l.queue.retain(|k| *k != key)); }
            return;
        };
        let here = c.all_here();
        let todo: Vec<(String, i64)> = files_of(v).into_iter().filter(|f| !here.contains_key(&f.0)).collect();
        let need = todo.iter().map(|f| f.1 - c.half_here(&f.0)).sum();
        if let Some(why) = why_wait(here.values().sum(), need, self.prefs().limit, c.free_room().map(|f| f as i64)) { return hold(&why) }
        let size = todo.iter().map(|f| f.1).sum();
        let mut done = 0;
        for (file, long) in todo {
            let op = Arc::new(Op::default());
            self.going(|g| { g.held = None; g.now = Some(Now { key: key.clone(), op: op.clone(), done, all: size }) });
            // Stopped just before this one began.
            let l = self.list();
            if l.paused || !l.queue.contains(&key) || self.closed() { op.cancelled.store(true, Relaxed) }
            self.stir();
            if let Err(e) = wait(c.keep_on(&file, &op)) {
                self.going(|g| g.now = None);
                match e.code.as_str() {
                    // Off the list, it leaves nothing behind.
                    "CANCELLED" => self.tidy_halves(&c),
                    "OFFLINE" => hold(NO_NET),
                    // Signed out: that's for the app to say.
                    _ if e.signed_out => hold("Sign in again to go on"),
                    n if n.starts_with("FLOOD") => hold(e.text.trim_end_matches('.')),
                    _ => self.relist(|l| { l.queue.retain(|k| *k != key); l.failed.insert(key.clone(), e.text.clone()); }),
                }
                self.stir();
                return;
            }
            done += long;
        }
        self.going(|g| g.now = None);
        let wanted = self.relist(|l| { let n = l.queue.len(); l.queue.retain(|k| *k != key); l.queue.len() < n });
        // Taken off just as its last piece came: it goes again.
        if !wanted {
            let _ = self.download_drop(&[key]);
            return self.stir();
        }
        self.library_moved();
        let _ = self.keep_within(Some(&key));
    }

    // ---- On the screens

    /// The button of a film, a season or one episode. None: nothing to do with it now.
    pub fn download_act(&self, t: &Title, videos: &[&Video], what: &str) -> Option<Value> {
        let c = client().ok()?;
        let (l, here) = (self.list(), c.all_here());
        let busy = |k: &str| l.queue.iter().any(|q| q == k);
        let videos: Vec<&Video> = videos.iter().map(|v| slot(v, |k| here.contains_key(k) || busy(k))).collect();
        let done: Vec<&&Video> = videos.iter().filter(|v| here.contains_key(&v.file.key) && !busy(&v.file.key)).collect();
        let keys = |all: Vec<&&Video>| all.iter().map(|v| v.file.key.clone()).collect::<Vec<_>>();
        if videos.is_empty() { return None }
        let going: Vec<&&Video> = videos.iter().filter(|v| busy(&v.file.key)).collect();
        let one = videos.len() == 1;
        let mut a = if done.len() == videos.len() {
            let mut a = act("download", "Downloaded", json!({ "ask": { "call": "tvDownloadDrop", "keys": keys(done) } }));
            a["sure"] = json!({ "title": if one { "Remove this download?" } else { "Remove these downloads?" }, "say": format!("{} stays in Telegram: only the {} on this device {}.", if one { "The video" } else { "Everything" }, if one { "copy" } else { "copies" }, if one { "goes" } else { "go" }), "yes": "Remove" });
            a["state"] = "done".into();
            a["tip"] = "Remove download".into();
            a
        } else if !going.is_empty() {
            let part = self.going(|g| g.now.as_ref().filter(|n| going.iter().any(|v| v.file.key == n.key)).map(Now::part));
            let mut a = act("download", &part.map_or("Waiting…".into(), |p| format!("Downloading {}%", (p * 100.0) as i64)), json!({ "ask": { "call": "tvDownloadDrop", "keys": keys(going) } }));
            (a["state"], a["part"], a["tip"]) = ("busy".into(), json!(part), "Cancel download".into());
            a
        } else {
            if self.away() { return None }
            let some = if !one && !done.is_empty() { format!(" ({} of {} done)", done.len(), videos.len()) } else { String::new() };
            let words = format!("Download{}{what}{some}", if what.is_empty() { "" } else { " " });
            let mut a = act("download", &words, json!({ "ask": { "call": "tvDownload", "id": t.id, "keys": keys(videos.iter().collect()) } }));
            (a["state"], a["tip"]) = ("none".into(), words.into());
            a
        };
        a["id"] = "download".into();
        Some(a)
    }
    /// Those on this device, by title, for whoever is watching.
    fn kept_here(&self) -> Res<Vec<(Title, Vec<Video>)>> {
        let here = client()?.all_here();
        Ok(self.titles()?.iter().map(|t| (t, t.all().filter(|v| here.contains_key(&v.file.key)).cloned().collect::<Vec<_>>())).filter(|x| !x.1.is_empty()).map(|(t, v)| (t.clone(), v)).collect())
    }
    /// Cards of them that play.
    pub fn download_cards(&self) -> Res<Vec<Value>> {
        let known = self.known();
        let lib = Lib { titles: &[], known: &known };
        Ok(self.kept_here()?.iter().flat_map(|(t, vs)| vs.iter().map(|v| lib.plays(t, v, if t.kind == Kind::Show { format!("{} · {}", v.label(), v.name) } else { cat_words(t) }))).collect())
    }
    pub fn downloads_page(&self) -> Res<Value> {
        let c = client()?;
        let (l, prefs, auto, here, away) = (self.list(), self.prefs(), self.auto(), c.all_here(), self.away());
        let all = self.titles()?;
        let kept = self.kept_here()?;
        let n: usize = kept.iter().map(|k| k.1.len()).sum();
        let used: i64 = here.values().sum();
        let mut p = Plain::new("Downloads");
        p.say(&if n == 0 { "Download movies and episodes to watch them without internet.".to_string() } else { format!("{} on this device · {}", n_of(n, "video"), size(used)) });
        let rows: Vec<(&String, &Title, &Video)> = l.queue.iter().chain(l.failed.keys().filter(|k| !l.queue.contains(k))).filter_map(|k| find(&all, k).map(|(t, v)| (k, t, v))).collect();
        if !rows.is_empty() {
            let count = rows.iter().filter(|r| l.queue.contains(r.0)).count();
            p.head(&if count > 0 { format!("Downloading {count}") } else { "Couldn't download".into() });
            let (now, held) = self.going(|g| (g.now.as_ref().map(|n| (n.key.clone(), n.part())), g.held.as_ref().map(|h| h.0.clone())));
            if let Some(why) = held.filter(|_| !l.paused && count > 0) { p.bad(&format!("{why}. Downloads go on by themselves when they can.")) }
            if count > 0 { p.acts(vec![act("pause", if l.paused { "Resume" } else { "Pause" }, json!({ "ask": { "call": "tvDownloadPause", "on": !l.paused } }))]) }
            for (k, t, v) in rows {
                let part = now.as_ref().filter(|n| n.0 == *k).map(|n| n.1);
                let words = if let Some(e) = l.failed.get(k) { format!("Failed: {e}") } else if let Some(p) = part { format!("{}% of {}", (p * 100.0) as i64, size(files_of(v).iter().map(|f| f.1).sum())) } else if l.paused { "Paused".into() } else { "Waiting".into() };
                let mut acts = vec![];
                if l.failed.contains_key(k) { acts.push(main(act("again", "Try again", json!({ "ask": { "call": "tvDownloadAgain", "key": k } })))) }
                acts.push(act("drop", if l.failed.contains_key(k) { "Remove" } else { "Cancel" }, json!({ "ask": { "call": "tvDownloadDrop", "keys": [k] } })));
                p.line(k, &named(t, v), &[&words], json!({ "acts": acts, "part": part }));
            }
        }
        if n > 0 {
            let known = self.known();
            let lib = Lib { titles: &all, known: &known };
            let films: Vec<Value> = kept.iter().filter(|k| k.0.kind == Kind::Movie).flat_map(|(t, vs)| vs.iter().map(|v| lib.plays(t, v, cat_words(t)))).collect();
            if !films.is_empty() { p.row("movies", "Movies", films) }
            for (t, vs) in kept.iter().filter(|k| k.0.kind == Kind::Show) {
                p.row(&t.id, &t.name, vs.iter().map(|v| lib.plays(t, v, format!("{} · {}", v.label(), v.name))).collect());
            }
        }
        if !away && !self.profile()?.is_kid() {
            p.head("How it downloads");
            p.line("auto", "Download next episodes", &[&format!("When you finish an episode, the next {} on Wi-Fi, ready to watch offline. Watched ones are removed to save space.", if auto.count == 1 { "one downloads" } else { "two download" })],
                json!({ "switch": true, "on": auto.on, "tap": { "ask": { "call": "tvDownloadSet", "auto": !auto.on } } }));
            let chip = |id: String, words: String, on: bool, ask: Value| { let mut a = act(&id, &words, json!({ "ask": ask })); a["on"] = on.into(); a };
            if auto.on { p.chips([1, 2].map(|n| chip(format!("ahead {n}"), n_of(n, "episode"), auto.count == n, json!({ "call": "tvDownloadSet", "ahead": n }))).into()) }
            p.say(&if prefs.limit > 0 { format!("Most room downloads may take: {} of {} used", size(used), size(prefs.limit)) } else { "Most room downloads may take".into() });
            p.chips([0, 5, 10, 20, 50].map(|g| chip(format!("limit {g}"), if g == 0 { "No limit".into() } else { format!("{g} GB") }, prefs.limit == g * GB, json!({ "call": "tvDownloadSet", "limit": g }))).into());
            p.say("Episodes kept per show (watched ones go first)");
            p.chips([0, 3, 5, 10].map(|n| chip(format!("show {n}"), if n == 0 { "No limit".into() } else { n.to_string() }, prefs.per_show == n, json!({ "call": "tvDownloadSet", "perShow": n }))).into());
        }
        if n > 0 {
            p.head("On this device");
            for (t, vs) in &kept {
                let keys: Vec<&String> = vs.iter().map(|v| &v.file.key).collect();
                let bytes: i64 = vs.iter().flat_map(files_of).filter_map(|f| here.get(&f.0)).sum();
                let about = if t.kind == Kind::Show { format!("{} · {}", n_of(vs.len(), "episode"), size(bytes)) } else { size(bytes) };
                let mut a = act("remove", "Remove", json!({ "ask": { "call": "tvDownloadDrop", "keys": keys } }));
                a["sure"] = json!({ "title": format!("Remove the download of “{}”?", t.name), "say": "It stays in Telegram: only the copy on this device goes.", "yes": "Remove" });
                p.line(&format!("kept {}", t.id), &t.name, &[&about], json!({ "acts": [a] }));
            }
        }
        Ok(p.done())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn when_it_waits() {
        assert_eq!(why_wait(4 * GB, GB, 0, None), None);
        assert_eq!(why_wait(4 * GB, GB, 5 * GB, None), None);
        assert_eq!(why_wait(4 * GB, GB + 1, 5 * GB, None).as_deref(), Some("Over your 5 GB download limit"));
        assert_eq!(why_wait(0, GB, 0, Some(2 * GB)), None);
        assert_eq!(why_wait(0, GB + 1, 0, Some(2 * GB)).as_deref(), Some("This device is almost full"));
        assert_eq!([size(0), size(1_499_999), size(2 * GB), size(2_440_000_000), size(12_600_000_000)], ["0 MB", "1 MB", "2 GB", "2.4 GB", "13 GB"]);
    }
}
