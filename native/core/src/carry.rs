//! What a native Nimbus TV takes over from the one before it, beside what both apps have (`nimbus_core`'s `carryOver`). The web
//! app writes it down in src/carry.ts, by the names both use; here it goes where this app keeps each.
use crate::store::Store;
use serde_json::{json, Map, Value};
use std::path::Path;

/// Of this device, whoever is signed in. The rest is the account's.
const DEVICE: [&str; 18] = [
    "device", "versions", "show-langs", "sub-lang", "sub-style", "sub-offsets", "sound", "layout", "tmdb-key", "tmdb-off", "os-key", "autoplay", "auto-skip", "find-skips", "auto-sort",
    "still-watching", "download-prefs", "autodl",
];
/// Kept as plain words there, also when they look like a number.
const WORDS: [&str; 13] = ["device", "profile", "sub-lang", "sound", "layout", "tmdb-key", "tmdb-off", "os-key", "autoplay", "auto-skip", "find-skips", "auto-sort", "still-watching"];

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

/// [position, duration, when] there, for each file of each profile; before there were profiles, for each file.
fn pending(all: &Value) -> Value {
    let one = |v: &Value| Some(json!({ "t": v[0].as_f64()?, "d": v[1].as_f64()?, "at": v[2].as_i64()? }));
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
