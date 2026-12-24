//! The settings' backup, as in the web app (src/BackupCard.tsx, src/watchTimeBackup.ts): this device's settings and how long
//! everyone watched, as a short message in the person's own Telegram storage or as a file they keep. Both apps read both.
//!
//! Watch time is packed: whole minutes per day, the most watched titles and the longest binge. What doesn't fit is left out, the
//! least watched titles first, then the oldest years. Restoring takes the larger of the two for each day and title, so it never
//! adds an evening twice and never makes what's here smaller.
use crate::app::{lock, now, Res, Tv};
use crate::lists::{Binge, TitleTime, WatchLog, Year};
use crate::library::Kind;
use crate::people::MAIN;
use crate::plain::{act, main, Plain};
use chrono::{Datelike, Duration, NaiveDate};
use nimbus_core::ffi::{client, wait, Fail};
use nimbus_core::js::{head, len, truthy};
use serde_json::{json, Map, Value};

const MAX_TITLES: usize = 400;
const FILE_MARK: &str = "nimbusSettingsBackup";
/// Room for watch time in a file, in characters.
const FILE_ROOM: usize = 30_000;
/// What's kept by the names the web app gives it (after "nimbustv-"), and whether that's an object there.
const NAMES: [(&str, bool); 14] = [
    ("sub-lang", false), ("sub-style", true), ("tmdb-key", false), ("tmdb-off", false), ("os-key", false), ("layout", false), ("autoplay", false), ("auto-skip", false),
    ("find-skips", false), ("auto-sort", false), ("still-watching", false), ("sound", false), ("download-prefs", true), ("autodl", true),
];

// ---- watch time -------------------------------------------------------------------------------

fn clean(s: &str) -> String {
    head(crate::js::re(r"[;|~\s\x{feff}]+").replace_all(s, " ").trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}'), 60)
}
fn n36(mut n: i64) -> String {
    let mut out = vec![];
    loop {
        out.push(b"0123456789abcdefghijklmnopqrstuvwxyz"[(n % 36) as usize] as char);
        n /= 36;
        if n <= 0 { return out.iter().rev().collect() }
    }
}
fn num(s: &str, most: i64) -> i64 {
    let fits = (1..=9).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_lowercase());
    i64::from_str_radix(s, 36).ok().filter(|n| fits && *n <= most).unwrap_or(0)
}
fn day_key(year: i32, i: i64) -> String {
    NaiveDate::from_ymd_opt(year, 1, 1).map(|d| d + Duration::days(i)).map(|d| format!("{:02}-{:02}", d.month(), d.day())).unwrap_or_default()
}
/// Two characters a day (minutes); "_" and a character for a run of days without any.
fn pack_days(year: i32, d: &Map<String, Value>) -> String {
    let (mut out, mut gap) = (String::new(), 0);
    for i in 0..366 {
        let min = ((d.get(&day_key(year, i)).and_then(Value::as_f64).unwrap_or(0.0) / 60.0).floor() as i64).min(1295);
        if min <= 0 { gap += 1; continue }
        while gap > 0 { out += &format!("_{}", n36(gap.min(35))); gap -= 35 }
        gap = 0;
        out += &format!("{:0>2}", n36(min));
    }
    out
}
fn unpack_days(year: i32, s: &str) -> Map<String, Value> {
    let (all, mut d, mut i): (Vec<char>, _, i64) = (s.chars().collect(), Map::new(), 0);
    for two in all.chunks_exact(2) {
        if i >= 366 { break }
        if two[0] == '_' { i += num(&two[1].to_string(), 35); continue }
        let min = num(&two.iter().collect::<String>(), 1295);
        if min > 0 { d.insert(day_key(year, i), json!(min * 60)); }
        i += 1;
    }
    d
}
fn pack_year(profile: &str, year: &str, y: &Year, titles: usize) -> String {
    let mut top: Vec<_> = y.t.iter().filter(|t| t.1.s >= 60).collect();
    top.sort_by_key(|t| std::cmp::Reverse(t.1.s));
    let t: Vec<String> = top.iter().take(titles).map(|(id, x)| format!("{id},{},{},{}", if x.k == Kind::Show { 1 } else { 0 }, n36(x.s / 60), clean(&x.n))).collect();
    let b = y.b.as_ref().map(|b| format!("{},{},{},{},{}", b.id, n36(b.s), n36(b.eps.len() as i64), n36(b.at), clean(&b.n))).unwrap_or_default();
    [profile, year, &pack_days(year.parse().unwrap_or(0), &y.d), &b, &t.join("~")].join("|")
}
/// As much as fits in `room` characters (as JSON writes them). `logs`: the most important profile first.
pub fn pack(logs: &[(String, WatchLog)], room: usize) -> String {
    let mut years: Vec<(&str, usize, &str, &Year)> = logs.iter().enumerate().flat_map(|(i, (p, log))| log.years.iter().map(move |(y, v)| (p.as_str(), i, y.as_str(), v))).collect();
    years.sort_by_key(|y| (std::cmp::Reverse(y.2.parse::<i32>().unwrap_or(0)), y.1));
    for n in (1..=years.len()).rev() {
        for titles in [MAX_TITLES, 200, 100, 60, 40, 30, 20, 15, 10, 5].into_iter().chain((n == 1).then_some(0)) {
            let s = years[..n].iter().map(|y| pack_year(y.0, y.2, y.3, titles)).collect::<Vec<_>>().join(";");
            if len(&json!(s).to_string()) <= room { return s }
        }
    }
    String::new()
}
/// What a backup holds. It may come from any file, so everything odd in it is skipped.
pub fn unpack(s: &str) -> Vec<(String, WatchLog)> {
    let mut out: Vec<(String, WatchLog)> = vec![];
    let an_id = |id: &str| (1..=20).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_lowercase());
    for part in head(s, 200_000).split(';').take(200) {
        let f: Vec<&str> = part.split('|').collect();
        let get = |i: usize| f.get(i).copied().unwrap_or_default();
        let (p, year) = (get(0), get(1));
        if !(1..=40).contains(&p.len()) || !p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') || year.len() != 4 || !year.starts_with("20") || !year.bytes().all(|b| b.is_ascii_digit()) { continue }
        let mut y = Year { d: unpack_days(year.parse().unwrap_or(0), get(2)), ..Default::default() };
        for t in get(4).split('~').take(MAX_TITLES) {
            let f: Vec<&str> = t.splitn(4, ',').collect();
            let get = |i: usize| f.get(i).copied().unwrap_or_default();
            let s = num(get(2), 366 * 1440) * 60;
            if !an_id(get(0)) || s == 0 { continue }
            let new = TitleTime { n: clean(get(3)), k: if num(get(1), 1) == 1 { Kind::Show } else { Kind::Movie }, s };
            match y.t.iter_mut().find(|t| t.0 == get(0)) { Some(t) => t.1 = new, None => y.t.push((get(0).into(), new)) }
        }
        let f: Vec<&str> = get(3).splitn(5, ',').collect();
        let get = |i: usize| f.get(i).copied().unwrap_or_default();
        let (secs, many) = (num(get(1), 10_000_000), num(get(2), 1000));
        // Only how many episodes there were is kept, not which.
        if an_id(get(0)) && secs > 0 && many > 1 { y.b = Some(Binge { id: get(0).into(), n: clean(get(4)), s: secs, eps: vec![String::new(); many as usize], at: num(get(3), 10_000_000_000_000) }) }
        if y.d.is_empty() { continue }
        match out.iter_mut().find(|o| o.0 == p) {
            Some(o) => { o.1.years.insert(year.into(), y); }
            None => out.push((p.into(), WatchLog { years: [(year.to_string(), y)].into(), now: None })),
        }
    }
    out
}
/// `here` with what `from` has more of.
pub fn merge(here: &WatchLog, from: &WatchLog) -> WatchLog {
    let mut out = here.clone();
    for (year, b) in &from.years {
        let a = out.years.entry(year.clone()).or_default();
        for (k, s) in &b.d {
            if s.as_f64() > Some(a.d.get(k).and_then(Value::as_f64).unwrap_or(0.0)) { a.d.insert(k.clone(), s.clone()); }
        }
        for (k, x) in &b.t {
            match a.t.iter_mut().find(|t| t.0 == *k) {
                Some(t) => if x.s > t.1.s { t.1 = x.clone() },
                None => if x.s > 0 { a.t.push((k.clone(), x.clone())) },
            }
        }
        if a.t.len() > MAX_TITLES {
            a.t.sort_by_key(|t| std::cmp::Reverse(t.1.s));
            a.t.truncate(MAX_TITLES);
        }
        if b.b.as_ref().map_or(0, |b| b.s) > a.b.as_ref().map_or(0, |b| b.s) { a.b = b.b.clone() }
    }
    out
}

// ---- the backup -------------------------------------------------------------------------------

/// A backup that was picked and waits for a yes.
#[derive(Default)]
pub struct Backup {
    pick: Option<(Value, String)>,
    said: String,
}
fn check(pf: &Value) -> Res<()> {
    if !pf["s"].is_object() { return Err("This isn't a settings backup.".into()) }
    match pf["app"].as_str() {
        Some("tv") => Ok(()),
        Some("nimbus") => Err("This backup is from Nimbus. Restore it in Nimbus.".into()),
        _ => Err("This backup is from another app. Restore it in another app.".into()),
    }
}
fn when(pf: &Value) -> String {
    let at = pf["at"].as_i64().and_then(chrono::DateTime::from_timestamp_millis).map(|d| d.with_timezone(&chrono::Local));
    at.map(|d| d.format("%-d %b %Y, %H:%M").to_string()).unwrap_or_default()
}
fn short(v: &Value) -> String {
    head(v.as_str().unwrap_or_default(), 40)
}

impl Tv {
    /// This profile's first: it's what counts most when there's little room.
    fn times(&self) -> Vec<(String, WatchLog)> {
        let mut ids = vec![self.active(), MAIN.to_string()];
        ids.extend(self.profile_ids());
        let mut seen = std::collections::HashSet::new();
        ids.retain(|i| seen.insert(i.clone()));
        ids.into_iter().map(|p| { let log = self.kept.get(&format!("nimbustv-time-{p}")).unwrap_or_default(); (p, log) }).collect()
    }
    fn settings_now(&self) -> Map<String, Value> {
        NAMES.iter().filter_map(|(k, _)| {
            let v = self.device.get::<Value>(&format!("nimbustv-{k}"))?;
            Some((k.to_string(), json!(v.as_str().map_or_else(|| v.to_string(), str::to_string))))
        }).collect()
    }
    /// `room`: characters for all of it.
    fn collected(&self, room: usize) -> Value {
        let mut pf = json!({ "app": "tv", "ver": nimbus_core::about::version(), "at": now(), "dev": nimbus_core::client::device(), "s": { "autoUpdate": nimbus_core::about::settings().auto_update }, "l": self.settings_now() });
        pf["l"]["time"] = json!("");
        let free = room as i64 - len(&pf.to_string()) as i64 + 2;
        let time = if free > 2 { pack(&self.times(), free as usize) } else { String::new() };
        if time.is_empty() { if let Some(l) = pf["l"].as_object_mut() { l.remove("time"); } } else { pf["l"]["time"] = json!(time) }
        pf
    }
    fn times_changed(&self, pf: &Value) -> Vec<(String, WatchLog)> {
        unpack(pf["l"]["time"].as_str().unwrap_or_default()).into_iter().filter_map(|(p, from)| {
            let here: WatchLog = self.kept.get(&format!("nimbustv-time-{p}")).unwrap_or_default();
            let new = merge(&here, &from);
            (new != here).then_some((p, new))
        }).collect()
    }
    /// The settings a backup would change here. Odd ones are left out.
    fn differences(&self, pf: &Value) -> Vec<(&'static str, Value)> {
        let here = self.settings_now();
        NAMES.iter().filter_map(|(k, object)| {
            let v = pf["l"][k].as_str().filter(|v| len(v) <= 2000)?;
            if here.get(*k).is_some_and(|h| h == v) { return None }
            let new = if *object { serde_json::from_str::<Value>(v).ok().filter(Value::is_object)? } else { json!(v) };
            // The same details in another order aren't a change.
            (self.device.get::<Value>(&format!("nimbustv-{k}")).as_ref() != Some(&new)).then_some((*k, new))
        }).collect()
    }
    fn updates_change(pf: &Value) -> Option<bool> {
        pf["s"]["autoUpdate"].as_bool().filter(|b| *b != nimbus_core::about::settings().auto_update)
    }
    fn changes_in(&self, pf: &Value) -> usize {
        self.differences(pf).len() + usize::from(Self::updates_change(pf).is_some()) + usize::from(!self.times_changed(pf).is_empty())
    }

    pub fn backup_page(&self) -> Res<Value> {
        self.grown("Kids can't change the backup.")?;
        let all: Vec<(String, Value)> = client()?.prefs_kept();
        let b = lock(&self.backup);
        let mut p = Plain::new("Backup and restore");
        p.say("Your settings, TMDB key, subtitle style and how long you watched, for a new device or after reinstalling. Your movies, shows and where you stopped are already in Telegram.");
        p.say(&all.first().map_or("No backups in Telegram yet.".into(), |(_, pf)| format!("Last backup {} · {} · {} kept in Telegram", when(pf), short(&pf["dev"]), all.len())));
        let mut now = main(act("now", "Back up to Telegram", json!({ "ask": { "call": "tvBackupNow" } })));
        if self.away() { now["off"] = json!(true) }
        p.acts(vec![now, act("save", "Save to a file…", json!({ "save": { "call": "tvBackupFile" } })), act("load", "Restore from a file…", json!({ "load": { "call": "tvBackupRead" } }))]);
        p.say(&b.said);
        let changes = |pf: &Value| match self.changes_in(pf) {
            0 => "Your settings already match it.".to_string(),
            1 => "1 setting will change.".into(),
            n => format!("{n} settings will change."),
        };
        if let Some((pf, name)) = &b.pick {
            p.head("Restore settings?");
            p.say(&format!("From the file “{name}” ({}). {} Your library and sign-in stay as they are.", short(&pf["dev"]), changes(pf)));
            p.acts(vec![main(act("restore", "Restore", json!({ "ask": { "call": "tvBackupRestore" } }))), act("leave", "Cancel", json!({ "ask": { "call": "tvBackupLeave" } }))]);
        }
        if !all.is_empty() { p.head("Kept in Telegram") }
        for (id, pf) in &all {
            let mut a = act("restore", "Restore…", json!({ "ask": { "call": "tvBackupRestore", "id": id } }));
            a["sure"] = json!({ "title": "Restore settings?", "yes": "Restore", "say": format!("From the backup of {} ({}). {} Your library and sign-in stay as they are.", when(pf), short(&pf["dev"]), changes(pf)) });
            p.line(&format!("backup {id}"), &when(pf), &[&format!("{} · Nimbus TV {}", short(&pf["dev"]), short(&pf["ver"]))], json!({ "acts": [a] }));
        }
        Ok(p.done())
    }
    fn backup_says(&self, words: &str) {
        let mut b = lock(&self.backup);
        (b.pick, b.said) = (None, words.into());
    }
    pub fn backup_now(&self) -> Res<()> {
        wait(client()?.prefs_keep(|room| Ok(self.collected(room)))).map_err(Fail::from)?;
        self.backup_says("Backed up to Telegram.");
        Ok(())
    }
    /// A file to keep anywhere: its `name` and `text`.
    pub fn backup_file(&self) -> Res<Value> {
        let mut all: Map<String, Value> = [(FILE_MARK.to_string(), json!(1))].into_iter().collect();
        all.extend(self.collected(FILE_ROOM).as_object().cloned().unwrap_or_default());
        let text = serde_json::to_string_pretty(&all).map_err(|_| Fail::from("The settings couldn't be written."))?;
        Ok(json!({ "name": format!("Nimbus-TV-settings-{}.json", chrono::Local::now().format("%Y-%m-%d")), "text": text }))
    }
    pub fn backup_read(&self, text: &str, name: &str) -> Res<()> {
        let odd = || Fail::from("This isn't a settings backup.");
        if text.len() > 100_000 { return Err(odd()) }
        let pf = serde_json::from_str::<Value>(text).ok().filter(|v| truthy(v.get(FILE_MARK))).ok_or_else(odd)?;
        check(&pf)?;
        *lock(&self.backup) = Backup { pick: Some((pf, head(name, 80))), said: String::new() };
        Ok(())
    }
    pub fn backup_leave(&self) {
        self.backup_says("");
    }
    /// One of those in Telegram, or without `id` the file that was picked.
    pub fn backup_restore(&self, id: Option<&str>) -> Res<()> {
        let pf = match id {
            Some(id) => client()?.prefs_kept().into_iter().find(|p| p.0 == id).ok_or("That backup isn't there any more.")?.1,
            None => lock(&self.backup).pick.take().ok_or("Pick the file again.")?.0,
        };
        check(&pf)?;
        for (p, log) in self.times_changed(&pf) { self.kept.set(&format!("nimbustv-time-{p}"), &log) }
        for (k, v) in self.differences(&pf) { self.device.set(&format!("nimbustv-{k}"), &v) }
        if let Some(on) = Self::updates_change(&pf) { let _ = nimbus_core::about::set(None, [("autoUpdate".to_string(), json!(on))].into_iter().collect()); }
        self.settings_moved();
        self.backup_says("Restored.");
        Ok(())
    }
}
