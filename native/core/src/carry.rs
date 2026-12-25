//! What a native Nimbus TV takes over from the one before it, beside what both apps have (`nimbus_core`'s `carryOver`). The web
//! app writes it down in src/carry.ts, by the names both use; here it goes where this app keeps each.
use crate::store::Store;
use serde_json::{json, Map, Value};
use std::path::Path;

/// Of this device, whoever is signed in. The rest is the account's.
const DEVICE: [&str; 19] = [
    "device", "versions", "show-langs", "sub-lang", "sub-style", "sub-offsets", "sound", "layout", "tmdb-key", "tmdb-off", "os-key", "autoplay", "auto-skip", "find-skips", "auto-sort",
    "still-watching", "on-top", "download-prefs", "autodl",
];
/// Kept as plain words there, also when they look like a number.
const WORDS: [&str; 14] = ["device", "profile", "sub-lang", "sound", "layout", "tmdb-key", "tmdb-off", "os-key", "autoplay", "auto-skip", "find-skips", "auto-sort", "still-watching", "on-top"];

pub fn take(note: &Value) {
    if let Some(home) = nimbus_core::about::home() {
        take_to(note, &home);
    }
}
pub fn take_to(note: &Value, home: &Path) {
    let (device, kept) = (Store::new(&home.join("tv")), Store::new(&home.join("tv-account")));
    let mut list = Value::Null;
    for (name, text) in note["tv"].as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.as_str(), v.as_str()?))) {
        let to = format!("nimbustv-{name}");
        if WORDS.contains(&name) {
            if !text.is_empty() { if DEVICE.contains(&name) { device.set(&to, &text) } else { kept.set(&to, &text) } }
            continue;
        }
        let Ok(mut v) = serde_json::from_str::<Value>(text) else { continue };
        match name {
            // No subtitles is said another way here.
            "show-langs" => v.as_object_mut().into_iter().flatten().for_each(|(_, l)| if l["sub"].is_null() && l.get("sub").is_some() { l["sub"] = json!("") }),
            "watch-pending" => v = pending(&v),
            // One entry that can't be read here would take the rest along.
            _ if name == "watch" || name.starts_with("watch.") => v = v.as_object().into_iter().flatten().filter_map(|(k, p)| Some((k.clone(), place(&p["t"], &p["d"], &p["at"])?))).collect::<Map<_, _>>().into(),
            _ if name.starts_with("time-") => time(&mut v),
            "downloads" => { list = v; continue }
            "remote" => {
                // Without a code there's nothing to go on with.
                if v["token"] != "" { device.set(&to, &v) }
                continue;
            }
            "first-finds-dismissed" => { device.set(&to, &true); continue }
            _ => {}
        }
        if DEVICE.contains(&name) { device.set(&to, &v) } else { kept.set(&to, &v) }
    }
    if note["shared"].as_array().is_some_and(|s| !s.is_empty()) { kept.set("nimbustv-shared-with-me", &note["shared"]) }
    downloads(&kept, list, &note["downloaded"]);
    if let Some(a) = note["account"].as_str() { kept.set("account-id", &a) }
}

fn place(t: &Value, d: &Value, at: &Value) -> Option<Value> {
    Some(json!({ "t": t.as_f64()?, "d": d.as_f64()?, "at": at.as_f64()? as i64 }))
}
/// Watch time in whole seconds, and nothing without a name.
fn time(log: &mut Value) {
    fn whole(v: &mut Value, k: &str) { v[k] = json!(v[k].as_f64().unwrap_or(0.0).round() as i64) }
    let go = |b: &Value| b["id"].is_string() && b["n"].is_string() && b["eps"].as_array().is_some_and(|e| e.iter().all(Value::is_string));
    let Some(all) = log.as_object_mut() else { return };
    if all.get("now").is_some_and(|n| !go(n)) { all.remove("now"); }
    if let Some(n) = all.get_mut("now") { whole(n, "s"); whole(n, "at") }
    for y in all.get_mut("years").and_then(Value::as_object_mut).into_iter().flat_map(|y| y.values_mut()) {
        let Some(y) = y.as_object_mut() else { continue };
        for part in ["d", "t"] { if !y.get(part).is_some_and(Value::is_object) { y.insert(part.into(), json!({})); } }
        if y.get("b").is_some_and(|b| !go(b)) { y.remove("b"); }
        if let Some(b) = y.get_mut("b") { whole(b, "s"); whole(b, "at") }
        let t = y["t"].as_object_mut().unwrap();
        t.retain(|_, t| t["n"].is_string() && (t["k"] == "movie" || t["k"] == "show"));
        t.values_mut().for_each(|t| whole(t, "s"));
    }
}

/// [position, duration, when] there, for each file of each profile; before there were profiles, for each file.
fn pending(all: &Value) -> Value {
    let one = |v: &Value| place(&v[0], &v[1], &v[2]);
    let mut out: Map<String, Value> = Map::new();
    for (who, v) in all.as_object().into_iter().flatten() {
        let (profile, some): (&str, Vec<(String, Value)>) = match v.as_object() {
            Some(files) => (who, files.iter().filter_map(|(k, v)| Some((k.clone(), one(v)?))).collect()),
            None => (crate::people::MAIN, one(v).map(|v| (who.clone(), v)).into_iter().collect()),
        };
        for (k, v) in some { out.entry(profile).or_insert_with(|| json!({}))[k] = v }
    }
    out.into()
}

/// The videos themselves can't come along. They wait in the list, so a big download is only made again by someone who wants it.
fn downloads(kept: &Store, list: Value, had: &Value) {
    let mut queue: Vec<&str> = vec![];
    for k in had.as_array().into_iter().chain(list["queue"].as_array()).flatten().filter_map(Value::as_str) {
        if !queue.contains(&k) { queue.push(k) }
    }
    let failed = if list["failed"].is_object() { list["failed"].clone() } else { json!({}) };
    if !queue.is_empty() || failed != json!({}) {
        kept.set("nimbustv-downloads", &json!({ "queue": queue, "failed": failed, "paused": !had.as_array().is_none_or(Vec::is_empty) || list["paused"] == true }));
    }
}
