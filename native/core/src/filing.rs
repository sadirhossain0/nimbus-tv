//! Sorting downloads: what waits in the inbox is worked out one at a time in the background, and filed when it's sure. The rest
//! waits on "Sort downloads", where a batch can be filed as suggested, as something else, or left, and undone.
use crate::app::{lock, now, Res, Tv};
use crate::info::{Found, Sort};
use crate::library::{Cat, Kind, Title, Video};
use crate::names::parse_name;
use crate::sort::{groups, identify, is_inbox, member, place, settle, skipped, Ask, Guess, How, Season};
use crate::tmdb::Status;
use nimbus_core::client::Op;
use nimbus_core::ffi::{client, wait, Fail};
use nimbus_core::meta::Meta;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::Ordering::Relaxed;
use std::sync::{Arc, Mutex};
use std::time::Duration;

type Guesses = HashMap<String, Option<Guess>>;

#[derive(Default)]
pub struct Filing {
    at: Mutex<At>,
    /// One edit at a time: the background's step or the batch.
    one: Mutex<()>,
    searches: Mutex<HashMap<String, Vec<Found>>>,
    seasons: Mutex<HashMap<i64, Vec<Season>>>,
    /// What was found inside files (kept on this device: reading them again would take as long).
    within: Mutex<Option<Vec<Within>>>,
}
const WITHIN: &str = "nimbustv-within";
#[derive(Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(default)]
struct Within {
    key: String,
    titles: crate::within::Titles,
    /// OpenSubtitles was asked, and what it knew.
    asked: bool,
    known: Option<crate::within::Match>,
}
#[derive(Default)]
struct At {
    guesses: Guesses,
    /// By file, when it last couldn't be filed.
    failed: HashMap<String, i64>,
    /// Put back by Undo: not filed by itself again this time.
    held: HashSet<String>,
    paused_until: i64,
    backoff: i64,
    batch: Batch,
}
#[derive(Clone, Default)]
struct Batch {
    kind: &'static str,
    running: bool,
    op: Option<Arc<Op>>,
    total: usize,
    done: usize,
    failed: Vec<(String, String)>,
    /// Why the whole batch ended early.
    stopped: Option<String>,
    skipped: String,
    /// What Undo puts back.
    filed: Vec<Filed>,
}
#[derive(Clone)]
struct Filed {
    key: String,
    from: String,
    md: Option<Meta>,
    subs: Vec<String>,
}

/// TMDB, asked once per name: a season's episodes ask the same thing.
struct Once<'a>(&'a Tv);
impl Ask for Once<'_> {
    fn search(&self, query: &str, kind: Sort, year: Option<i64>) -> Result<Vec<Found>, String> {
        let k = format!("{kind:?}|{query}|{year:?}");
        if let Some(had) = lock(&self.0.filing.searches).get(&k) {
            return Ok(had.clone());
        }
        let found = self.0.tmdb.search(query, kind, year)?;
        lock(&self.0.filing.searches).insert(k, found.clone());
        Ok(found)
    }
    fn seasons(&self, show: i64) -> Option<Vec<Season>> {
        if let Some(had) = lock(&self.0.filing.seasons).get(&show) {
            return Some(had.clone());
        }
        let found = self.0.tmdb.seasons(show)?;
        lock(&self.0.filing.seasons).insert(show, found.clone());
        Some(found)
    }
}

/// About this one file: the rest can still be filed.
fn file_problem(e: &Fail) -> bool {
    regex::Regex::new(r"(?i)caption|too much text|vault|MESSAGE_(ID_INVALID|EDIT_TIME_EXPIRED|AUTHOR_REQUIRED)|shared with you|can't be").is_ok_and(|r| r.is_match(&e.text) || r.is_match(&e.code)) && !e.signed_out && !matches!(e.code.as_str(), "OFFLINE" | "NETWORK")
}
fn details(v: &Video) -> Option<&Meta> {
    v.file.parts.first()?.meta.as_ref()?.get("md")?.as_object()
}
fn flag(m: &Meta, k: &str) -> bool {
    m.get(k).is_some_and(|v| !matches!(v, Value::Null | Value::Bool(false)) && v.as_i64() != Some(0))
}
/// In the inbox, and not left there on purpose.
pub fn waiting(titles: &[Title]) -> Vec<&Video> {
    titles.iter().filter(|t| t.cat == Cat::Unsorted).flat_map(|t| &t.videos)
        .filter(|v| !details(v).is_some_and(|m| flag(m, "ks")) && is_inbox(&v.file.folder) && v.file.missing.is_empty() && !v.file.src.starts_with("share:")).collect()
}
fn subs(v: &Video) -> Vec<String> {
    v.sidecars.iter().map(|s| s.file.key.clone()).collect()
}
fn season_text(g: &Guess) -> String {
    let n = g.season.unwrap_or(1);
    if g.season_ask {
        return format!("Season ?{}", g.part.as_ref().filter(|p| !p.is_empty()).map(|p| format!(" (“{p}”)")).unwrap_or_default());
    }
    let own = g.season_name.as_ref().filter(|s| !s.is_empty() && !s.to_lowercase().strip_prefix("season ").is_some_and(|r| r.parse::<i64>().is_ok()));
    format!("Season {n}{}", own.map(|s| format!(" · {s}")).unwrap_or_default())
}
fn describe(g: &Guess) -> String {
    match g.kind {
        Kind::Show => format!("{} · {}{}", g.title, season_text(g), g.episode.map(|e| format!(", episode {e}")).unwrap_or_default()),
        Kind::Movie => format!("{}{}", g.title, g.year.map(|y| format!(" ({y})")).unwrap_or_default()),
    }
}
/// The guess for a video filed as `cat` by hand, keeping what the name says.
fn as_cat(v: &Video, g: Option<&Guess>, cat: Cat) -> Guess {
    let p = parse_name(&v.file.name);
    let kind = if cat == Cat::Movies { Kind::Movie } else { Kind::Show };
    let base = g.filter(|g| g.kind == kind);
    let title = base.map(|b| b.title.clone()).filter(|t| !t.is_empty()).unwrap_or_else(|| if p.title.is_empty() { v.file.name.clone() } else { p.title.clone() });
    let show = kind == Kind::Show;
    Guess {
        kind, cat, title, named: None, year: base.and_then(|b| b.year).or(if show { None } else { p.year }), season: show.then(|| p.season.unwrap_or(1)), season_ask: false, part: None, season_name: None,
        episode: p.episode.filter(|_| show), episode_name: p.episode_name.filter(|_| show), tm: base.and_then(|b| b.tm), poster: None, sure: true, untagged: false, why: None, checked: false, via: None,
    }
}

/// "Chat · Topic · first line" back into its parts.
fn hint(hn: &str) -> (Option<&str>, Option<&str>, String) {
    let p: Vec<&str> = hn.split(" · ").collect();
    match p.len() { 0 | 1 => (p.first().copied(), None, String::new()), 2 => (Some(p[0]), None, p[1].into()), _ => (Some(p[0]), Some(p[1]), p[2..].join(" · ")) }
}
fn clean_line(line: &str) -> String {
    let out = regex::Regex::new(r"https?://\S+|[@#][\w.]+|[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}]").map(|r| r.replace_all(line, " ").into_owned()).unwrap_or_default();
    out.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(120).collect()
}
fn episode_in(text: &str) -> Option<i64> {
    let r = regex::Regex::new(r"(?i)\b(?:episode|ep\.?|e)\s*(\d{1,4})\b|#\s?(\d{1,4})\b|\s-\s(\d{1,4})(?:\s|$|v\d)").ok()?;
    let c = r.captures(text)?;
    c.iter().skip(1).flatten().next()?.as_str().parse().ok().filter(|n| (1..2000).contains(n))
}

impl Tv {
    fn asking(&self) -> bool {
        self.tmdb.on() && self.known().status != Status::BadKey
    }
    /// What's written in the file, kept from when it was read. `read`: now, when it wasn't yet.
    fn within(&self, v: &Video, read: bool) -> Option<Within> {
        if let Some(w) = self.known_within(&v.file.key) { return Some(w) }
        let c = client().ok().filter(|_| read)?;
        let size = u64::try_from(v.file.size).ok()?;
        let titles = crate::within::titles(&v.file.name, size, |a, b| wait(c.read(&v.file.key, a, b)).ok())?;
        let w = Within { key: v.file.key.clone(), titles, ..Default::default() };
        self.remember_within(w.clone());
        Some(w)
    }
    fn known_within(&self, key: &str) -> Option<Within> {
        lock(&self.filing.within).get_or_insert_with(|| self.device.get(WITHIN).unwrap_or_default()).iter().find(|w| w.key == key).cloned()
    }
    fn remember_within(&self, w: Within) {
        let mut all = lock(&self.filing.within);
        let all = all.get_or_insert_with(Vec::new);
        all.retain(|x| x.key != w.key);
        all.push(w);
        if all.len() > 1000 { all.drain(..all.len() - 1000); }
        self.device.set(WITHIN, &*all);
    }
    /// Not sure from its name, and what's inside wasn't looked at yet.
    fn unread(&self, key: &str) -> bool {
        self.known_within(key).is_none_or(|w| !w.asked && self.subs_there())
    }
    /// From its name, then from what's written inside it, the message it came with, and its fingerprint. `read`: the file is looked
    /// into, which takes a moment; otherwise only what's known from an earlier look counts.
    fn work_out(&self, v: &Video, read: bool) -> Result<Option<Guess>, String> {
        let once = Once(self);
        let ask: Option<&dyn Ask> = if self.asking() { Some(&once) } else { None };
        let mut best = identify(&v.file.name, ask, How::default())?;
        let unsure = |b: &Option<Guess>| b.as_ref().is_none_or(|g| !g.sure);
        // One that's found inside is worth more than the name's when it's sure, or when only it is known to TMDB.
        let better = |best: &mut Option<Guess>, g: Option<Guess>, via: String| if let Some(g) = g {
            if best.as_ref().is_none_or(|b| !b.sure && (g.sure || (b.tm.is_none() && g.tm.is_some()))) { *best = Some(Guess { via: Some(via), ..g }) }
        };
        let within = if unsure(&best) { self.within(v, read) } else { None };
        let inside = How { trusted: true, need_tmdb: false };
        if let Some(t) = within.as_ref().map(|w| &w.titles) {
            if let (Some(show), Some(e)) = (&t.show, t.episode) {
                let name = format!("{show} S{:02}E{e:02}{}", t.season.unwrap_or(1), t.episode_name.as_ref().map(|n| format!(" {n}")).unwrap_or_default());
                better(&mut best, identify(&name, ask, inside)?, "the file's own show and episode tags".into());
            }
            if let Some(title) = t.title.as_ref().filter(|_| unsure(&best)) {
                better(&mut best, identify(title, ask, inside)?, format!("the title inside the file (“{}”)", title.chars().take(60).collect::<String>()));
            }
        }
        if unsure(&best) {
            let hn = v.file.parts.first().and_then(|p| p.meta.as_ref()?.get("hn")?.as_str()).unwrap_or_default();
            let (chat, topic, line) = hint(hn);
            let line = clean_line(&line);
            let mut tries = Vec::new();
            if let (Some(t), Some(e)) = (topic, episode_in(&line)) {
                tries.push(format!("{t} - {e:02}"));
            }
            if !line.is_empty() {
                tries.push(line);
            }
            for name in tries {
                let Some(g) = identify(&name, ask, How { trusted: true, need_tmdb: true })? else { continue };
                if best.as_ref().is_none_or(|b| g.sure && !b.sure) {
                    best = Some(Guess { via: Some(format!("the message it came with ({}{})", chat.unwrap_or("a chat"), topic.map(|t| format!(" · {t}")).unwrap_or_default())), ..g });
                }
                if best.as_ref().is_some_and(|g| g.sure) {
                    break;
                }
            }
        }
        if let Some(w) = within.filter(|_| unsure(&best)) {
            let mut known = w.known;
            if !w.asked && read && self.subs_there() {
                // No answer (too many questions, say): asked again later.
                if let Ok(m) = self.subs_match(v) {
                    self.remember_within(Within { asked: true, known: m.clone(), key: w.key, titles: w.titles });
                    known = m;
                }
            }
            if let Some(m) = known {
                let name = if m.show { format!("{} S{:02}E{:02}", m.title, m.season.unwrap_or(1), m.episode.unwrap_or(1)) } else { format!("{}{}", m.title, m.year.map(|y| format!(" ({y})")).unwrap_or_default()) };
                // It names the very title at TMDB: sure when TMDB's answer is the same one, or isn't there.
                let g = identify(&name, ask, inside)?.map(|g| Guess { sure: g.sure || (m.tm.is_some() && (g.tm.is_none() || g.tm == m.tm)), tm: g.tm.or(m.tm), episode_name: g.episode_name.clone().or(m.episode_name), ..g });
                better(&mut best, g, "its fingerprint (OpenSubtitles)".into());
            }
        }
        Ok(best.map(|g| Guess { checked: ask.is_some(), ..g }))
    }
    fn settled(&self, titles: &[Title]) -> Guesses {
        let known = self.known();
        lock(&self.filing.at).guesses.iter().map(|(k, g)| (k.clone(), g.clone().map(|g| settle(g, titles, &known.matches)))).collect()
    }

    /// One video a step: what it is, and into its place when that's sure.
    pub fn file_next(&self) {
        let Ok(c) = client() else { return };
        // Not while the list is being read, or files are on their way up.
        if !c.fresh() || self.standing().0 || self.standing().1.is_some() {
            return;
        }
        let Ok(_one) = self.filing.one.try_lock() else { return };
        let Ok(titles) = self.all() else { return };
        let (asking, auto) = (self.asking(), self.on("auto-sort", true));
        let list = waiting(&titles);
        let settled = self.settled(&titles);
        let target = {
            let at = lock(&self.filing.at);
            if at.batch.running || now() < at.paused_until {
                return;
            }
            let fresh = |v: &&&Video| at.failed.get(&v.file.key).is_none_or(|f| *f < now() - 600_000) && !at.held.contains(&v.file.key);
            let sure = |v: &&&Video| matches!(settled.get(&v.file.key), Some(Some(g)) if g.sure);
            let new = |v: &&&Video| match settled.get(&v.file.key) { None => true, Some(Some(g)) => asking && !g.checked, _ => false };
            // The rest is known from their names: now a look into those that didn't say.
            let deep = |v: &&&Video| settled.get(&v.file.key).is_some_and(|g| g.as_ref().is_none_or(|g| !g.sure)) && self.unread(&v.file.key);
            list.iter().filter(fresh).find(|v| auto && sure(v)).or_else(|| list.iter().filter(fresh).find(new)).or_else(|| list.iter().filter(fresh).find(deep)).copied()
        };
        let Some(v) = target else { return };
        let key = v.file.key.clone();
        let known = settled.get(&key).cloned().flatten().filter(|g| g.sure && (g.checked || !asking));
        let deep = settled.contains_key(&key);
        let work = || -> Result<(), Fail> {
            let g = match known {
                Some(g) => Some(g),
                None => {
                    let g = self.work_out(v, deep).map_err(|e| Fail::from(e.as_str()))?;
                    {
                        let mut at = lock(&self.filing.at);
                        at.guesses.insert(key.clone(), g.clone());
                        // It couldn't be read, or OpenSubtitles didn't answer: the others first.
                        if deep && g.as_ref().is_none_or(|g| !g.sure) && self.unread(&key) { at.failed.insert(key.clone(), now()); }
                    }
                    self.stir();
                    let known = self.known();
                    g.map(|g| settle(g, &titles, &known.matches))
                }
            };
            if let Some(g) = g.filter(|g| auto && g.sure) {
                self.put_in_place(v, &g, &titles, &Op::default())?;
            }
            Ok(())
        };
        let done = work();
        let mut at = lock(&self.filing.at);
        match done {
            Ok(()) => at.backoff = 60_000,
            Err(e) => {
                at.failed.insert(key.clone(), now());
                if file_problem(&e) {
                    // It waits for a look instead.
                    if let Some(Some(g)) = at.guesses.get_mut(&key).filter(|g| g.as_ref().is_some_and(|g| g.sure)) {
                        g.sure = false;
                        g.untagged = false;
                        g.why = Some(format!("Couldn't file it: {}", e.text));
                    }
                } else {
                    // Not this file's fault: later, the others first.
                    let b = at.backoff.max(60_000);
                    at.paused_until = now() + b;
                    at.backoff = (b * 2).min(1_800_000);
                }
                drop(at);
                self.stir();
            }
        }
    }

    fn put_in_place(&self, v: &Video, g: &Guess, titles: &[Title], op: &Op) -> Res<()> {
        let (folder, md) = place(g, &v.file, titles, &self.known().matches);
        self.moved_with(&v.file.key, &folder, Some(&md), &subs(v), op)?;
        lock(&self.filing.at).guesses.remove(&v.file.key);
        self.stir();
        Ok(())
    }
    /// To a folder with these details, and its subtitles with it.
    fn moved_with(&self, key: &str, folder: &str, md: Option<&Meta>, subs: &[String], op: &Op) -> Res<()> {
        let c = client()?;
        wait(c.rewrite(&[key.to_string()], op, |_, part, m| {
            m.insert("p".into(), json!(folder));
            if part == 0 {
                match md { Some(md) => { m.insert("md".into(), json!(md)); } None => { m.shift_remove("md"); } }
            }
            true
        }))?;
        if !subs.is_empty() {
            // The video is where it belongs either way.
            let _ = wait(c.move_files(subs, folder, op));
        }
        Ok(())
    }

    // ---- The page

    /// Works out what's waiting now, rather than one every few seconds.
    pub fn guess_now(&self) -> Res<()> {
        let titles = self.all()?;
        let asking = self.asking();
        for v in waiting(&titles) {
            let had = lock(&self.filing.at).guesses.get(&v.file.key).is_some_and(|g| !asking || g.as_ref().is_none_or(|g| g.checked));
            if had {
                continue;
            }
            // Offline: tried again when the page is opened again.
            if let Ok(g) = self.work_out(v, false) {
                lock(&self.filing.at).guesses.insert(v.file.key.clone(), g);
                self.stir();
            }
        }
        Ok(())
    }
    pub fn waiting_count(&self, titles: &[Title]) -> usize {
        waiting(titles).len()
    }
    pub fn sort_page(&self) -> Res<Value> {
        let titles = self.all()?;
        let guesses = self.settled(&titles);
        let list = waiting(&titles);
        let b = lock(&self.filing.at).batch.clone();
        let failed: HashMap<&str, &str> = b.failed.iter().map(|(k, w)| (k.as_str(), w.as_str())).collect();
        let row = |v: &Video| {
            let g = guesses.get(&v.file.key);
            json!({ "key": v.file.key, "name": v.file.name, "guess": g.map(|g| g.as_ref().map_or("Not sure what this is".to_string(), describe)).unwrap_or("Working it out…".into()), "failed": failed.get(v.file.key.as_str()) })
        };
        let groups: Vec<Value> = groups(list.iter().copied(), &guesses).into_iter().map(|g| {
            let own = g.guess.and_then(Option::as_ref);
            let many = g.videos.len() > 1;
            let mut eps: Vec<i64> = g.videos.iter().filter_map(|v| guesses.get(&v.file.key)?.as_ref()?.episode).collect();
            eps.sort_unstable();
            let range = match (eps.first(), eps.last()) { (Some(a), Some(b)) if a == b => format!(" (episode {a})"), (Some(a), Some(b)) => format!(" (episodes {a}–{b})"), _ => String::new() };
            let title = match (own, g.guess) { (Some(o), _) if many => format!("{} · {}", o.title, season_text(o)), (Some(o), _) => describe(o), (None, Some(_)) => "Not sure what this is".into(), _ => "Working it out…".into() };
            json!({
                "id": g.key, "title": title, "keys": g.videos.iter().map(|v| &v.file.key).collect::<Vec<_>>(), "poster": own.and_then(|o| o.poster.as_ref()).map(|p| format!("tmdb:w342{p}")), "show": own.is_some_and(|o| o.kind == Kind::Show),
                "to": own.map(|o| o.cat.folder().trim_start_matches('/')), "count": if many { json!(format!("{} episodes{range}", g.videos.len())) } else { Value::Null }, "via": own.and_then(|o| o.via.clone()), "why": own.and_then(|o| o.why.clone()),
                "ready": own.is_some_and(|o| !o.season_ask), "askSeason": own.is_some_and(|o| o.season_ask), "part": own.and_then(|o| o.part.clone()), "tmdb": own.and_then(|o| o.tm), "videos": g.videos.iter().map(|v| row(v)).collect::<Vec<_>>(),
            })
        }).collect();
        let mut sorted: Vec<(&Title, &Video)> = titles.iter().flat_map(|t| t.videos.iter().map(move |v| (t, v))).filter(|(_, v)| details(v).is_some_and(|m| m.contains_key("of"))).collect();
        sorted.sort_by_key(|x| std::cmp::Reverse(x.1.file.date));
        let sorted: Vec<Value> = sorted.into_iter().take(60).map(|(t, v)| json!({
            "key": v.file.key, "name": v.file.name, "folder": v.file.folder,
            "title": match (t.kind, v.episode) { (Kind::Show, Some(e)) => format!("{} · S{} E{e}", t.name, v.season.unwrap_or(1)), _ => format!("{}{}", t.name, t.year.map(|y| format!(" ({y})")).unwrap_or_default()) },
        })).collect();
        let bad = b.failed.len();
        let batch = (b.total > 0).then(|| {
            let done = b.done - bad;
            let text = if b.running {
                format!("{} {} of {}", match b.kind { "undo" => "Putting back", "leave" => "Leaving", _ => "Filing" }, (b.done + 1).min(b.total), b.total)
            } else {
                let more = if bad > 0 { format!(" · {bad} couldn't be filed") } else { String::new() };
                match b.kind { "undo" => format!("Put back {done} of {}{more}", b.total), "leave" => format!("Left {done} where they are{more}"), _ => format!("Filed {done} of {}{more}", b.total) }
            };
            json!({ "running": b.running, "text": text, "done": b.done, "total": b.total, "stopped": b.stopped, "skipped": b.skipped, "undo": if b.running { 0 } else { b.filed.len() } })
        });
        Ok(json!({ "auto": self.on("auto-sort", true), "waiting": list.len(), "groups": groups, "sorted": sorted, "batch": batch }))
    }
    pub fn season_names(&self, show: Option<i64>) -> Vec<Value> {
        let known = show.and_then(|id| Once(self).seasons(id)).map(|l| l.into_iter().filter(|s| s.n > 0).collect::<Vec<_>>()).filter(|l| !l.is_empty());
        let list = known.unwrap_or_else(|| (1..=30).map(|n| Season { n, name: String::new(), episodes: 0 }).collect());
        list.iter().map(|s| {
            let plain = s.name.to_lowercase().strip_prefix("season ").is_some_and(|r| r.parse::<i64>().is_ok());
            json!({ "n": s.n, "name": if s.name.is_empty() || plain { format!("Season {}", s.n) } else { format!("Season {} · {}", s.n, s.name) }, "sub": if s.episodes > 0 { json!(format!("{} episodes", s.episodes)) } else { Value::Null } })
        }).collect()
    }

    // ---- By hand

    fn chosen<'a>(&self, titles: &'a [Title], keys: &[String]) -> Vec<&'a Video> {
        waiting(titles).into_iter().filter(|v| keys.contains(&v.file.key)).collect()
    }
    /// As suggested, or as `cat` and season `season`. In the background: the page shows how it goes.
    pub fn file_these(self: &Arc<Self>, keys: &[String], cat: Option<Cat>, season: Option<i64>) -> Res<Value> {
        if cat == Some(Cat::Unsorted) {
            return Err("Pick Movies, TV Series or Anime.".into());
        }
        let titles = self.all()?;
        let mut guesses = self.settled(&titles);
        let videos = self.chosen(&titles, keys);
        for v in &videos {
            // Still being worked out: that first, rather than count it as "no guess".
            if cat.is_none() && !guesses.contains_key(&v.file.key) {
                let g = self.work_out(v, false).map_err(|e| Fail::from(e.as_str()))?;
                lock(&self.filing.at).guesses.insert(v.file.key.clone(), g.clone());
                guesses.insert(v.file.key.clone(), g);
            }
        }
        let (mut items, mut none, mut ask) = (Vec::new(), 0, 0);
        for v in videos {
            let own = guesses.get(&v.file.key).and_then(Option::as_ref);
            let g = match (cat, own) {
                (Some(c), _) => {
                    let g = as_cat(v, own, c);
                    // A season in question that's now known; the rest keep what their name says.
                    if g.kind == Kind::Show && season.is_some() { member(&g, v, own, season) } else { g }
                }
                (None, None) => { none += 1; continue; }
                (None, Some(g)) if g.season_ask && season.is_none() => { ask += 1; continue; }
                (None, Some(g)) => if season.is_some() { member(g, v, Some(g), season) } else { Guess { sure: true, ..g.clone() } },
            };
            items.push((v.clone(), g));
        }
        let me = self.clone();
        self.batch("file", items.len(), skipped(none, ask), move |op| {
            for (v, g) in &items {
                let undo = Filed { key: v.file.key.clone(), from: if v.file.folder.is_empty() { "/".into() } else { v.file.folder.clone() }, md: details(v).cloned(), subs: subs(v) };
                // The ones before may have started the show this belongs to.
                let titles = me.all()?;
                if me.one_of_many(&v.file.key, me.put_in_place(v, g, &titles, op))? {
                    lock(&me.filing.at).batch.filed.push(undo);
                }
                if op.cancelled.load(Relaxed) { break }
            }
            Ok(())
        })
    }
    pub fn leave_these(self: &Arc<Self>, keys: &[String]) -> Res<Value> {
        let titles = self.all()?;
        let list: Vec<Video> = self.chosen(&titles, keys).into_iter().cloned().collect();
        let me = self.clone();
        self.batch("leave", list.len(), String::new(), move |op| {
            for v in &list {
                let r = wait(client()?.rewrite(std::slice::from_ref(&v.file.key), op, |_, part, m| {
                    let mut md: Meta = m.get("md").and_then(Value::as_object).cloned().unwrap_or_default();
                    md.insert("ks".into(), json!(1));
                    m.insert("md".into(), json!(md));
                    part == 0
                }));
                me.one_of_many(&v.file.key, r)?;
                if op.cancelled.load(Relaxed) { break }
            }
            Ok(())
        })
    }
    /// Every video of the last batch back where it was, with the details it had.
    pub fn undo_batch(self: &Arc<Self>) -> Res<Value> {
        let left = std::mem::take(&mut lock(&self.filing.at).batch.filed);
        let me = self.clone();
        self.batch("undo", left.len(), String::new(), move |op| {
            for (i, f) in left.iter().enumerate() {
                lock(&me.filing.at).held.insert(f.key.clone());
                let r = me.one_of_many(&f.key, me.moved_with(&f.key, &f.from, f.md.as_ref(), &f.subs, op));
                if r.is_err() || op.cancelled.load(Relaxed) {
                    // What wasn't put back can still be.
                    lock(&me.filing.at).batch.filed = left[if r.is_err() { i } else { i + 1 }..].to_vec();
                    r?;
                    break;
                }
            }
            Ok(())
        })
    }
    /// Counts it. A problem with just this file is noted and the rest go on; any other ends the batch.
    fn one_of_many(&self, key: &str, r: Res<()>) -> Res<bool> {
        let fine = match r {
            Ok(()) => true,
            Err(e) if file_problem(&e) => { lock(&self.filing.at).batch.failed.push((key.into(), e.text)); false }
            Err(e) => return Err(e),
        };
        lock(&self.filing.at).batch.done += 1;
        self.stir();
        Ok(fine)
    }
    fn batch(self: &Arc<Self>, kind: &'static str, total: usize, skipped: String, work: impl FnOnce(&Op) -> Res<()> + Send + 'static) -> Res<Value> {
        let op = Arc::new(Op::default());
        {
            let mut at = lock(&self.filing.at);
            if at.batch.running {
                return Err("Other videos are still being filed.".into());
            }
            at.batch = Batch { kind, running: true, op: Some(op.clone()), total, skipped, ..Default::default() };
        }
        self.stir();
        let me = self.clone();
        std::thread::spawn(move || {
            let r = {
                let _one = lock(&me.filing.one);
                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| work(&op))).unwrap_or_else(|_| Err("Something went wrong inside Nimbus TV.".into()))
            };
            {
                let mut at = lock(&me.filing.at);
                at.batch.running = false;
                at.batch.stopped = r.err().filter(|_| !op.cancelled.load(Relaxed)).map(|e| e.text);
            }
            me.stir();
        });
        Ok(Value::Null)
    }
    pub fn stop_batch(&self) {
        if let Some(op) = &lock(&self.filing.at).batch.op {
            op.cancelled.store(true, Relaxed);
        }
    }
    pub fn close_batch(&self) {
        let mut at = lock(&self.filing.at);
        if !at.batch.running {
            at.batch = Batch::default();
        }
        drop(at);
        self.stir();
    }
    /// One that was sorted by itself: back where it arrived, and left there from now on.
    pub fn undo_sorted(&self, key: &str) -> Res<Value> {
        let titles = self.all()?;
        let v = titles.iter().flat_map(Title::all).find(|v| v.file.key == key).ok_or_else(|| Fail::from("That video isn't there any more."))?;
        let mut md = details(v).cloned().unwrap_or_default();
        let back = md.get("of").and_then(Value::as_str).unwrap_or("/").to_string();
        for k in ["of", "t", "y", "s", "e", "en", "tm"] {
            md.shift_remove(k);
        }
        md.insert("ks".into(), json!(1));
        let _one = lock(&self.filing.one);
        self.moved_with(key, &back, Some(&md), &subs(v), &Op::default())?;
        self.stir();
        Ok(Value::Null)
    }
    /// For the tests: until the batch is through.
    pub fn batch_done(&self) -> bool {
        for _ in 0..400 {
            if !lock(&self.filing.at).batch.running {
                return true;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        false
    }
}
