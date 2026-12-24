//! Upload links, the settings' backup, library health, this version and reporting a problem, on the made-up account.
#![cfg(feature = "demo")]
use serde_json::{json, Value};
use std::time::Duration;

fn ask(v: Value) -> Value {
    serde_json::from_str(&nimbus_tv_core::ffi::call(&v.to_string())).unwrap()
}
fn ok(v: Value) -> Value {
    let a = ask(v.clone());
    assert!(a.get("error").is_none(), "{v}: {a}");
    a["ok"].clone()
}
fn page(call: &str) -> Value {
    ok(json!({ "call": call }))
}
fn until(what: &str, fits: impl Fn() -> bool) {
    for _ in 0..400 {
        if fits() { return }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("never {what}");
}
/// The act with this id, wherever it is on the page.
fn act(p: &Value, id: &str) -> Value {
    p["plain"].as_array().unwrap().iter().flat_map(|x| x["acts"].as_array().cloned().unwrap_or_default()).find(|a| a["id"] == id).unwrap_or_else(|| panic!("no {id} in {p}"))
}
const KEY: &str = "123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw8";

#[test]
fn looking_after_it() {
    let room = std::env::temp_dir().join(format!("nimbustv-upkeep-{}", std::process::id()));
    ok(json!({ "call": "settings", "at": room.join("home/settings.json"), "set": {} }));
    ok(json!({ "call": "start", "demo": true, "cache": room.join("cache"), "app": "tv", "device": "Test", "saved": "yes", "api": null }));
    ok(json!({ "call": "ready" }));
    ok(json!({ "call": "refresh" }));
    ok(json!({ "call": "tvProfile", "id": "main" }));

    // What Android TV's own home screen gets.
    let n = page("tvPlayNext");
    assert!(n[0]["title"].is_string() && n[0]["seen"].as_i64() > Some(0) && n.as_array().unwrap().iter().any(|x| x["show"] == true && x["e"].is_i64()), "{n}");

    // An empty library offers what's in Telegram already.
    ok(json!({ "call": "tvEmpty", "on": true }));
    assert_eq!(page("tvHome")["state"], "empty");
    until("found some", || page("tvHome")["plain"].to_string().contains("We found "));
    let h = page("tvHome");
    let first = h["plain"].as_array().unwrap().iter().find(|x| x["tap"].is_object()).unwrap().clone();
    ok(first["tap"]["ask"].clone());
    assert_ne!(act(&page("tvHome"), "finds-go")["words"], act(&h, "finds-go")["words"]);
    ok(json!({ "call": "tvFindsGo" }));
    assert!(page("tvGoing")["words"].as_str().is_some_and(|w| w.starts_with("Importing")));
    until("imported", || page("tvParty")["say"].as_str().is_some_and(|s| { assert!(!s.contains("didn't come"), "{s}"); s.contains("imported") }));
    assert_eq!(page("tvHome")["plain"], json!([]));
    ok(json!({ "call": "tvEmpty", "on": false }));
    ok(json!({ "call": "refresh" }));

    // Upload links.
    let p = page("tvUploads");
    assert_eq!(act(&p, "connect")["fill"]["fields"][0]["secret"], true);
    assert!(ask(json!({ "call": "tvUploadsConnect", "token": "hello" }))["error"].as_str().unwrap().contains("doesn't look like"));
    ok(json!({ "call": "tvUploadsConnect", "token": KEY }));
    let p = page("tvUploads");
    assert!(p.to_string().contains("@my_uploads_bot") && !p.to_string().contains("AAHdq"));
    let new = act(&p, "make")["open"].clone();
    ok(new.clone());
    ok(json!({ "call": "tvUploadsPick", "folder": "/Elsewhere", "days": 5 }));
    ok(json!({ "call": "tvUploadsPick", "folder": "/Anime", "days": 0 }));
    let p = ok(new.clone());
    assert!(p["plain"].as_array().unwrap().iter().flat_map(|x| x["acts"].as_array().cloned().unwrap_or_default()).filter(|a| a["on"] == true).map(|a| a["words"].clone()).eq([json!("Anime"), json!("Until I turn it off")]));
    ok(act(&p, "make")["ask"].clone());
    let p = ok(new);
    assert!(p["name"].as_str().unwrap().contains("Anime") && p.to_string().contains("https://t.me/my_uploads_bot?start=t7_"), "{p}");
    assert_eq!(act(&p, "copy")["copy"].as_str().map(|u| u.starts_with("https://t.me/")), Some(true));
    // Opened again, it's a new one, as before.
    assert_eq!(ok(act(&page("tvUploads"), "make")["open"].clone())["name"], "Make an upload link");
    until("arrived", || page("tvParty")["say"].as_str().is_some_and(|s| s.contains("arrived in Anime")));
    ok(json!({ "call": "tvUploadsCheck" }));
    let p = page("tvUploads");
    assert_eq!(p.to_string().matches("\"icon\":\"done\"").count(), 4, "{p}");
    ok(act(&p, "turn")["ask"].clone());
    let p = page("tvUploads");
    assert_eq!((&act(&p, "turn")["words"], &act(&p, "show")["off"]), (&json!("Turn on"), &json!(true)));
    ok(act(&p, "delete")["ask"].clone());
    ok(act(&page("tvUploads"), "disconnect")["ask"].clone());
    act(&page("tvUploads"), "connect");

    // The backup: to Telegram, then something changes, and back again.
    ok(json!({ "call": "tvSettings", "set": { "layout": "sidebar", "autoSkip": true } }));
    ok(json!({ "call": "tvCaptions", "key": "main:1", "look": { "size": 1.4 } }));
    let show = "series:s:northbound";
    let first = ok(json!({ "call": "tvTitle", "id": show }));
    let key = first["play"]["key"].clone();
    ok(json!({ "call": "tvWatched", "id": show, "key": key, "seconds": 3600 }));
    let hour = page("tvTime");
    ok(json!({ "call": "tvBackupNow" }));
    let file = page("tvBackupFile");
    assert!(file["name"].as_str().unwrap().starts_with("Nimbus-TV-settings-20"));
    let text: Value = serde_json::from_str(file["text"].as_str().unwrap()).unwrap();
    assert_eq!((&text["app"], &text["l"]["layout"], &text["l"]["auto-skip"], text["l"]["sub-style"].is_string()), (&json!("tv"), &json!("sidebar"), &json!("1"), true), "{text}");
    ok(json!({ "call": "tvSettings", "set": { "layout": "pills", "autoSkip": false } }));
    let p = page("tvBackup");
    let restore = act(&p, "restore");
    assert!(restore["sure"]["say"].as_str().unwrap().contains("2 settings will change"), "{restore}");
    ok(restore["ask"].clone());
    let s = page("tvSettings");
    assert_eq!((&s["layout"], &s["autoSkip"]), (&json!("sidebar"), &json!(true)), "{s}");
    // As often as it's restored, the evening counts once.
    for k in ["stats", "months"] { assert_eq!(page("tvTime")[k], hour[k], "{k}") }
    assert!(act(&page("tvBackup"), "restore")["sure"]["say"].as_str().unwrap().contains("already match"));
    // From a file, and what isn't one.
    ok(json!({ "call": "tvSettings", "set": { "layout": "pills" } }));
    ok(json!({ "call": "tvBackupRead", "text": file["text"], "name": "mine.json" }));
    let p = page("tvBackup");
    assert!(p.to_string().contains("mine.json") && p.to_string().contains("1 setting will change"));
    ok(json!({ "call": "tvBackupRestore" }));
    assert_eq!(page("tvSettings")["layout"], "sidebar");
    for (text, why) in [("{}", "isn't a settings backup"), (r#"{"nimbusSettingsBackup":1,"app":"nimbus","s":{},"l":{}}"#, "from Nimbus")] {
        assert!(ask(json!({ "call": "tvBackupRead", "text": text }))["error"].as_str().unwrap().contains(why));
    }

    // Health, versions and a report.
    let p = page("tvHealth");
    assert!(p.to_string().contains("Connected to Telegram") && p.to_string().contains("Library checked just now"), "{p}");
    ok(json!({ "call": "tvHealthClear" }));
    // What's here more than once: which one plays is picked, and one goes.
    let p = page("tvCopies");
    assert!(p.to_string().contains("Glass Harbor (2021)") && !p.to_string().contains("exact cop"), "{p}");
    ok(act(&p, "pick")["ask"].clone());
    let p = page("tvCopies");
    assert!(p.to_string().contains("Picked for this device"));
    ok(act(&p, "best")["ask"].clone());
    ok(json!({ "call": "tvCopiesSame" }));
    let p = page("tvCopies");
    let n = |p: &Value| p["plain"].as_array().unwrap().iter().filter(|x| x["id"].as_str().is_some_and(|i| i.starts_with("copy "))).count();
    let before = n(&p);
    ok(act(&p, "gone")["ask"].clone());
    until("one version less", || n(&page("tvCopies")) == before - 2);
    // The bot that downloads.
    assert!(page("tvBot").to_string().contains("NIMBUS_FOLDER=Movies"));
    ok(json!({ "call": "tvBotAllow", "username": "@my_downloader_bot" }));
    assert!(ask(json!({ "call": "tvBotAllow", "username": "alexmorgan" }))["error"].as_str().unwrap().contains("isn't a bot"));
    let p = ok(json!({ "call": "tvKeys", "film": true }));
    assert_eq!(p["plain"][1]["head"], "Player");
    let p = page("tvAbout");
    assert!(p["plain"].as_array().unwrap().iter().any(|x| x["say"].as_str().is_some_and(|s| s.starts_with("•  "))), "no notes: {p}");
    ok(json!({ "call": "tvAboutCheck" }));
    until("answered", || page("tvAbout").to_string().contains("Nimbus TV 99.1.0 is out"));
    let p = page("tvAbout");
    assert!(act(&p, "get")["web"].as_str().unwrap().starts_with("https://github.com/sadirhossain0/nimbus-tv/"));
    ok(act(&p, "skip")["ask"].clone());
    let p = ok(json!({ "call": "tvReport", "note": "It said no" }));
    let web = act(&p, "open")["web"].as_str().unwrap().to_string();
    assert!(web.starts_with("https://github.com/sadirhossain0/nimbus-tv/issues/new?") && web.contains("It%20said%20no"), "{web}");
    let _ = std::fs::remove_dir_all(room);
}
