//! The whole engine on the made-up library, called the way the apps call it. One account at a time, so it's one long evening.
#![cfg(feature = "demo")]
use nimbus_tv_core::ffi::call;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

#[track_caller]
fn ask(what: Value) -> Value {
    let v: Value = serde_json::from_str(&call(&what.to_string())).unwrap();
    assert!(v.get("error").is_none(), "{what}\n{v}");
    v["ok"].clone()
}
fn no(what: Value) -> String {
    serde_json::from_str::<Value>(&call(&what.to_string())).unwrap()["error"].as_str().unwrap_or("it worked").into()
}
#[track_caller]
fn until(what: &str, f: impl Fn() -> bool) {
    let from = Instant::now();
    while !f() {
        assert!(from.elapsed() < Duration::from_secs(40), "still waiting for {what}");
        std::thread::sleep(Duration::from_millis(60));
    }
}
fn list(v: &Value) -> Vec<Value> {
    v.as_array().cloned().unwrap_or_default()
}
fn names(cards: &Value) -> Vec<String> {
    list(cards).iter().map(|c| c["name"].as_str().unwrap_or_default().to_string()).collect()
}
fn home(pill: &str) -> Value {
    ask(json!({ "call": "tvHome", "pill": pill }))
}
fn row(h: &Value, id: &str) -> Value {
    list(&h["rows"]).into_iter().find(|r| r["id"] == id).unwrap_or(Value::Null)
}
fn browse(cat: &str) -> Vec<String> {
    names(&ask(json!({ "call": "tvBrowse", "cat": cat, "sort": "name" }))["cards"])
}
fn id(cat: &str, name: &str) -> String {
    list(&ask(json!({ "call": "tvBrowse", "cat": cat }))["cards"]).iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no {name} in {cat}"))["id"].as_str().unwrap().into()
}
fn title(cat: &str, name: &str) -> Value {
    ask(json!({ "call": "tvTitle", "id": id(cat, name) }))
}
/// Every file under it, by its path.
fn files(at: &std::path::Path) -> Vec<String> {
    let mut out = vec![];
    for f in std::fs::read_dir(at).into_iter().flatten().flatten() {
        if f.path().is_dir() { out.extend(files(&f.path())) } else { out.push(f.path().display().to_string()) }
    }
    out
}
fn start(at: &std::path::Path, saved: &str) {
    ask(json!({ "call": "settings", "at": at.join("settings.json") }));
    ask(json!({ "call": "start", "app": "tv", "device": "Test", "cache": at.join("cache"), "demo": true, "saved": saved }));
    ask(json!({ "call": "ready" }));
    ask(json!({ "call": "refresh" }));
}

/// Adding a film from this device. It needs ffmpeg and a real MKV with two subtitle tracks (ADD_FILM).
/// Kept on this device: the list, a stop, no room, no internet, and the next episodes by themselves.
fn downloads() {
    let page = || ask(json!({ "call": "tvDownloads" }));
    let words = || page().to_string();
    let act = |cat: &str, name: &str| title(cat, name)["download"].clone();
    let does = |a: &Value| ask(a["ask"].clone());
    let state = |cat: &str, name: &str, is: &str| act(cat, name)["state"] == is;
    let episode = |n: usize| title("series", "Northbound")["episodes"][n].clone();
    assert_eq!(act("movies", "Glass Harbor")["words"], "Download");
    assert!(words().contains("Download movies and episodes") && ask(json!({ "call": "tvGoing" })).is_null());

    // Paused, both wait; one is taken off, and the other one comes.
    ask(json!({ "call": "tvDownloadPause", "on": true }));
    does(&act("movies", "Glass Harbor"));
    does(&act("movies", "Copper Valley"));
    assert!(words().contains("Downloading 2") && words().contains("\"Paused\"") && act("movies", "Glass Harbor")["words"] == "Waiting…", "{}", page());
    does(&act("movies", "Copper Valley"));
    assert!(state("movies", "Copper Valley", "none"));
    press(&page(), "pause");
    until("Glass Harbor", || state("movies", "Glass Harbor", "done"));
    let p = page();
    assert!(p.to_string().contains("1 video on this device") && list(&p["plain"]).iter().any(|r| r["row"] == "movies" && names(&r["cards"]) == ["Glass Harbor"]), "{p}");

    // An episode by its own button, then the rest of its season.
    assert_eq!(act("series", "Harbor Lights")["words"], "Download season 2");
    does(&episode(0)["download"]);
    until("the episode", || episode(0)["download"]["state"] == "done");
    let n = list(&title("series", "Northbound")["episodes"]).len();
    assert!(act("series", "Northbound")["words"].as_str().unwrap().ends_with(&format!("(1 of {n} done)")), "{}", act("series", "Northbound"));
    does(&act("series", "Northbound"));
    until("the season", || state("series", "Northbound", "done"));

    // No more than three of a show stay; only watched ones go, the first one first.
    let keys: Vec<Value> = list(&title("series", "Northbound")["episodes"]).iter().map(|e| e["key"].clone()).collect();
    let was: Vec<bool> = list(&title("series", "Northbound")["episodes"]).iter().map(|e| e["watched"] == true).collect();
    let here = || list(&title("series", "Northbound")["episodes"]).iter().map(|e| e["download"]["state"] == "done").collect::<Vec<_>>();
    let id = title("series", "Northbound")["id"].clone();
    ask(json!({ "call": "tvMark", "id": id, "keys": keys, "on": false }));
    ask(json!({ "call": "tvDownloadSet", "perShow": n - 1 }));
    assert_eq!(here().iter().filter(|h| **h).count(), n, "one that nobody watched went");
    ask(json!({ "call": "tvMark", "id": id, "keys": keys[..2], "on": true }));
    ask(json!({ "call": "tvDownloadSet", "perShow": n - 1 }));
    assert!(!here()[0] && here()[1..].iter().all(|h| *h), "{:?}", here());
    ask(json!({ "call": "tvDownloadSet", "perShow": 0 }));

    // Without internet: what's here plays, and Home begins with it. The rest has no button.
    ask(json!({ "call": "tvAway", "on": true }));
    no(json!({ "call": "refresh" }));
    let h = home("");
    assert_eq!((h["rows"][0]["id"].as_str(), h["state"].as_str()), (Some("downloads"), Some("ready")));
    assert!(h["away"].as_str().unwrap().starts_with("You're offline: your downloads play"), "{}", h["away"]);
    assert!(act("movies", "Copper Valley").is_null() && state("movies", "Glass Harbor", "done"));
    let key = act("movies", "Glass Harbor")["ask"]["keys"][0].clone();
    ask(json!({ "call": "tvPlaying", "key": key }));
    ask(json!({ "call": "stream", "key": key }));
    ask(json!({ "call": "tvDownloadDrop", "keys": [keys[1]] }));
    ask(json!({ "call": "tvAway", "on": false }));
    ask(json!({ "call": "refresh" }));
    assert!(home("")["away"].is_null() && row(&home(""), "downloads").is_null());

    // Off by itself in the middle of one: it says so, and goes on.
    ask(json!({ "call": "tvAway", "on": true }));
    ask(json!({ "call": "tvDownload", "id": id, "keys": [keys[0]] }));
    until("it says why", || words().contains("Waiting for internet"));
    ask(json!({ "call": "tvAway", "on": false }));
    ask(json!({ "call": "tvDownloadPause", "on": false }));
    until("it goes on", || here()[0]);

    // The next one by itself, but not when it costs by the megabyte; it goes when it's watched, one that was asked for doesn't.
    ask(json!({ "call": "tvDownloadDrop", "keys": keys[1..] }));
    ask(json!({ "call": "tvMark", "id": id, "keys": keys, "on": false }));
    ask(json!({ "call": "tvDownloadSet", "auto": true, "ahead": 1 }));
    ask(json!({ "call": "tvNet", "metered": true }));
    let end = |k: &Value| ask(json!({ "call": "tvPosition", "key": k, "at": 480.0, "of": 480.0, "done": true }));
    end(&keys[0]);
    std::thread::sleep(std::time::Duration::from_millis(1500));
    assert!(here()[0] && !here()[1]);
    ask(json!({ "call": "tvNet", "metered": false }));
    until("the next one", || here()[1]);
    end(&keys[1]);
    until("the one after", || here()[2]);
    assert!(here()[0] && here()[1], "the one just watched may still be open");
    end(&keys[2]);
    until("the first one that came by itself goes", || !here()[1]);
    assert!(here()[0] && here()[2]);
    ask(json!({ "call": "tvDownloadSet", "auto": false, "ahead": 2 }));

    // Everything as it was.
    ask(json!({ "call": "tvDownloadDrop", "keys": keys }));
    ask(json!({ "call": "tvDownloadDrop", "keys": [key] }));
    assert!(words().contains("Download movies and episodes"), "{}", page());
    ask(json!({ "call": "tvMark", "id": id, "keys": keys, "on": false }));
    let seen: Vec<&Value> = keys.iter().zip(&was).filter(|k| *k.1).map(|k| k.0).collect();
    ask(json!({ "call": "tvMark", "id": id, "keys": seen, "on": true }));
}

#[test]
#[ignore]
fn a_film_is_added() {
    let film = std::path::PathBuf::from(std::env::var("ADD_FILM").expect("ADD_FILM"));
    let at = std::env::temp_dir().join(format!("nimbustv-add-{}", std::process::id()));
    std::fs::create_dir_all(&at).unwrap();
    start(&at, "signed");
    until("the films", || !browse("movies").is_empty());
    let (video, sub) = (at.join("Paper.Lanterns.S02E03.The.Long.Way.1080p.WEB.mkv"), at.join("Paper.Lanterns.S02E03.The.Long.Way.1080p.WEB.fr.srt"));
    std::fs::copy(&film, &video).unwrap();
    std::fs::write(&sub, "1\n00:00:01,000 --> 00:00:02,000\nBonjour\n").unwrap();
    let files: Vec<Value> = [&video, &sub].iter().map(|p| json!({ "name": p.file_name().unwrap().to_str(), "path": p })).collect();
    let page = || ask(json!({ "call": "tvAddPage" }));
    assert!(no(json!({ "call": "tvAddPick", "cat": "series", "files": [files[1]] })).contains("no video"));
    ask(json!({ "call": "tvAddPick", "cat": "series", "files": files }));
    let l = page()["draft"].clone();
    assert_eq!((l["show"].as_str(), l["items"][0]["season"].as_i64(), l["items"][0]["episode"].as_i64(), l["items"][0]["subs"].as_str()), (Some("Paper Lanterns"), Some(2), Some(3), Some("+1 subtitle file")), "{l}");
    ask(json!({ "call": "tvAddEdit", "set": { "title": "Paper/Lamps" } }));
    ask(json!({ "call": "tvAddEdit", "i": 0, "set": { "season": 4, "episode": null } }));
    assert_eq!((&page()["draft"]["items"][0]["where"], &page()["draft"]["items"][0]["episode"]), (&json!("/TV Series/Paper-Lamps/Season 4"), &Value::Null));
    ask(json!({ "call": "tvAddEdit", "set": { "title": "Paper Lanterns" } }));
    ask(json!({ "call": "tvAddEdit", "i": 0, "set": { "season": 2, "episode": 3 } }));
    ask(json!({ "call": "tvAddStart" }));
    assert_eq!(page()["draft"], Value::Null);
    until("the film", || { let j = page()["jobs"].clone(); assert_ne!(j[0]["failed"], true, "{j}"); j[0]["done"] == true });
    let t = title("series", "Paper Lanterns");
    let key = t["seasons"][0]["episodes"][0]["key"].as_str().or(t["episodes"][0]["key"].as_str()).unwrap_or_else(|| panic!("{t}")).to_string();
    let p = ask(json!({ "call": "tvPlaying", "id": id("series", "Paper Lanterns"), "key": key }));
    let subs = list(&p["subtitles"]);
    assert_eq!(subs.len(), 1 + std::env::var("ADD_INSIDE").ok().and_then(|n| n.parse::<usize>().ok()).unwrap_or(0), "{p}");
    let read = |key: &str| nimbus_core::ffi::wait::<_, nimbus_core::ffi::Fail>(async { Ok(nimbus_core::ffi::client()?.read(key, 0, 8 << 20).await?) }).ok().unwrap();
    for s in &subs { println!("{}\n{}", s["language"], String::from_utf8_lossy(&read(s["key"].as_str().unwrap()))); }
    if let Ok(to) = std::env::var("ADD_SHOW") {
        for (n, k) in [("sheet", p["sheets"][0].as_str().unwrap()), ("wide", p["pictures"][0].as_str().unwrap().trim_start_matches("art:"))] { std::fs::write(format!("{to}/{n}.jpg"), read(k)).unwrap(); }
    }
    assert!(!list(&p["sheets"]).is_empty(), "{p}");
    ask(json!({ "call": "tvAddClear" }));
    assert_eq!(page()["jobs"], json!([]));
    let _ = std::fs::remove_dir_all(at);
}

/// Videos that are in Telegram already.
fn from_telegram() {
    // A page of lines and buttons: its lines, a line or button by its id, and what pressing something does.
    let lines = |p: &Value| list(&p["plain"]).into_iter().filter(|x| x["title"].is_string()).collect::<Vec<_>>();
    let titles = |p: &Value| lines(p).iter().map(|l| l["title"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    let line = |p: &Value, name: &str| lines(p).into_iter().find(|l| l["title"] == name).unwrap_or_else(|| panic!("no {name} in {p}"));
    let has = |p: &Value, words: &str| list(&p["plain"]).iter().any(|x| ["say", "bad", "wait"].iter().any(|k| x[k].as_str().is_some_and(|t| t.contains(words))));
    let button = |p: &Value, id: &str| list(&p["plain"]).iter().flat_map(|x| list(&x["acts"])).find(|a| a["id"] == id).unwrap_or(Value::Null);
    let press = |a: &Value| { assert!(a["ask"].is_object(), "{a}"); ask(a["ask"].clone()) };
    let from = |q: &str| ask(json!({ "call": "tvFrom", "cat": "series", "q": q }));
    from("");
    until("the chats", || !has(&from(""), "Reading"));
    let p = from("");
    let l = titles(&p);
    assert!(l[..2] == ["Nimbus Cloud", "Saved Messages"] && l.contains(&"Film club".to_string()), "{p}");
    assert_eq!(titles(&from("film"))[2..], ["Film club"]);
    let open = |chat: &str, cat: &str| { let mut c = line(&p, chat)["acts"][0]["open"].clone(); c["cat"] = json!(cat); ask(c) };
    let read = |chat: &str, cat: &str| { until(chat, || !has(&open(chat, cat), "Reading")); open(chat, cat) };

    // From Nimbus: what's thrown away or no video isn't there, what's here already can't be taken, and names go by number.
    let p1 = read("Nimbus Cloud", "series");
    assert_eq!(titles(&p1), ["Show name", "Night.Shift.2024.1080p.WEB.H264.mp4", "Winter.Harbor.2019.1080p.mp4", "Tide Lines S01E01 Salt Air.mp4", "Tide Lines S01E02 The Ferry.mp4", "Tide Lines S01E10 Home Water.mp4"], "{p1}");
    assert!(lines(&p1)[1]["about"] == json!(["Already in Nimbus TV"]) && lines(&p1)[1]["tap"].is_null() && button(&p1, "copy").is_null() && button(&p1, "every").is_null(), "{p1}");
    ask(json!({ "call": "tvFromSet", "q": "tide" }));
    press(&button(&open("Nimbus Cloud", "series"), "all"));
    press(&line(&p1, "Tide Lines S01E10 Home Water.mp4")["tap"]);
    let p1 = open("Nimbus Cloud", "series");
    assert!(button(&p1, "copy")["words"].as_str().unwrap().starts_with("Copy 2 videos · "), "{p1}");
    assert_eq!(line(&p1, "Tide Lines S01E01 Salt Air.mp4")["about"], json!(["→ /TV Series/Tide Lines/Season 1"]));
    press(&button(&p1, "copy"));
    until("the copies", || { let p = open("Nimbus Cloud", "series"); assert!(!has(&p, "stopped"), "{p}"); has(&p, "Added 2 videos.") });
    assert_eq!(list(&title("series", "Tide Lines")["episodes"]).len(), 2);

    // From a chat: one picked. It isn't offered again.
    let p2 = read("Film club", "movies");
    let kite = "The.Glass.Kite.2020.1080p.WEB.mp4";
    assert_eq!(lines(&p2).len(), 3, "{p2}");
    press(&line(&p2, kite)["tap"]);
    press(&button(&open("Film club", "movies"), "copy"));
    until("the copy", || has(&open("Film club", "movies"), "Added 1 video."));
    assert!(browse("movies").contains(&"The Glass Kite".to_string()));
    assert!(line(&open("Film club", "movies"), kite)["tap"].is_null());

    // A group with topics: everything in one of them, whose name is the show's.
    let p3 = read("Street recordings", "series");
    let rain = list(&p3["plain"]).iter().find(|x| x["chips"] == true).map(|x| list(&x["acts"])).unwrap();
    assert_eq!(rain.iter().map(|t| t["words"].as_str().unwrap()).collect::<Vec<_>>(), ["All", "General", "Rain", "Trains"]);
    press(&rain[2]);
    let p3 = read("Street recordings", "series");
    assert_eq!(button(&p3, "every")["words"], "Import every video from Rain", "{p3}");
    press(&button(&p3, "every"));
    until("all of them", || lines(&open("Street recordings", "series")).iter().any(|l| l["icon"] == "done" && l["acts"].is_array()));
    until("the show", || browse("series").contains(&"Rain".to_string()) && list(&title("series", "Rain")["episodes"]).len() == 3);
}

/// A button or switch of a page of lines, pressed.
fn press(page: &Value, id: &str) {
    let line = list(&page["plain"]).into_iter().find(|l| l["id"] == id).map(|l| l["tap"].clone());
    let does = line.or_else(|| list(&page["plain"]).iter().flat_map(|x| list(&x["acts"])).find(|a| a["id"] == id)).unwrap_or_else(|| panic!("no {id} in {page}"));
    ask(does["ask"].clone());
}
/// Connecting to Trakt with a code, what it's told while something plays, watched marks both ways, and its watchlist.
fn trakt() {
    let page = || ask(json!({ "call": "tvTrakt" }));
    let told = |what: &str| nimbus_tv_core::demo::TOLD.lock().unwrap().iter().filter(|t| t.starts_with(what)).cloned().collect::<Vec<_>>();
    assert!(list(&ask(json!({ "call": "tvSettings" }))["more"]).iter().any(|m| m["open"]["call"] == "tvTrakt"));
    assert!(!title("movies", "A Quiet Orbit")["extras"].to_string().contains("watchlist") && row(&home(""), "watchlist").is_null());
    // Stopped before it was approved: nobody is connected.
    press(&page(), "connect");
    until("a code", || page().to_string().contains("7F3K92QA"));
    press(&page(), "cancel");
    std::thread::sleep(std::time::Duration::from_millis(1500));
    press(&page(), "connect");
    until("a code", || list(&page()["plain"]).iter().any(|p| p["code"] == "7F3K92QA" && list(&p["dots"]).len() > 20));
    until("the name", || page().to_string().contains("Connected as Alex"));
    // Watched there is watched here, and the other way around.
    until("a sync", || page().to_string().contains("Last synced"));
    assert_eq!(title("movies", "Copper Valley")["watched"]["on"], true);
    let sent = told("/sync/history ");
    assert!(sent.len() == 1 && sent[0].contains("{\"tmdb\":103}") && !sent[0].contains("{\"tmdb\":108}") && sent[0].contains("\"shows\":[{"), "{sent:?}");
    let w = row(&home(""), "watchlist");
    assert_eq!(names(&w["cards"]), ["Fern & Frost", "A Quiet Orbit"]);
    let quiet = title("movies", "A Quiet Orbit");
    assert_eq!(quiet["extras"][0]["words"], "Remove from Trakt watchlist");
    ask(quiet["extras"][0]["ask"].clone());
    assert_eq!(names(&row(&home(""), "watchlist")["cards"]), ["Fern & Frost"]);
    assert_eq!(title("movies", "A Quiet Orbit")["extras"][0]["words"], "Add to Trakt watchlist");
    // It plays, is paused, goes on and ends. Said again, nothing is told twice.
    let at = |key: &Value, at: f64, done: bool| ask(json!({ "call": "tvPosition", "key": key, "at": at, "of": 480.0, "done": done }));
    let key = quiet["play"]["key"].clone();
    ask(json!({ "call": "tvPlaying", "key": key }));
    for (t, done) in [(120.0, false), (125.0, false), (240.0, true), (241.0, false), (480.0, true), (480.0, true)] { at(&key, t, done); }
    until("four of them", || told("/scrobble/").len() >= 4);
    let s: Vec<String> = told("/scrobble/");
    assert!(s.len() == 4 && s[0].starts_with("/scrobble/start {\"movie\":{\"ids\":{\"tmdb\":107}},\"progress\":25.0") && s[1].starts_with("/scrobble/pause ") && s[2].starts_with("/scrobble/start ") && s[3].starts_with("/scrobble/stop ") && s[3].contains("\"progress\":100.0"), "{s:?}");
    // An episode, left in the middle.
    let ep = title("series", "Northbound")["episodes"][1]["key"].clone();
    at(&ep, 60.0, false);
    at(&ep, 70.0, true);
    until("the episode", || told("/scrobble/pause ").iter().any(|t| t.contains("\"show\":{\"ids\":{\"tmdb\":202}},\"episode\":{\"season\":1,\"number\":2}")));
    // Not when it's switched off, nor on somebody else's profile.
    press(&page(), "scrobble");
    let n = told("/scrobble/").len();
    at(&key, 60.0, false);
    press(&page(), "scrobble");
    ask(json!({ "call": "tvProfile", "id": "maya0001", "pin": "1234" }));
    at(&key, 60.0, false);
    assert!(page().to_string().contains("stays with Alex's profile") && row(&home(""), "watchlist").is_null());
    ask(json!({ "call": "tvPosition", "key": key, "at": 0.0, "of": 0.0 }));
    ask(json!({ "call": "tvProfile", "id": "main" }));
    std::thread::sleep(std::time::Duration::from_millis(300));
    assert_eq!(told("/scrobble/").len(), n);
    for (name, cat) in [("A Quiet Orbit", "movies"), ("Copper Valley", "movies"), ("Northbound", "series")] {
        let t = title(cat, name);
        ask(json!({ "call": "tvMark", "id": t["id"], "keys": if cat == "movies" { json!([t["play"]["key"]]) } else { json!([ep]) }, "on": false }));
    }
    press(&page(), "leave");
    assert!(page().to_string().contains("Connect Trakt") && row(&home(""), "watchlist").is_null());
    ask(json!({ "call": "tvSwitch" }));
}

#[test]
fn an_evening() {
    let at = std::env::temp_dir().join(format!("nimbustv-live-{}", std::process::id()));
    std::fs::remove_dir_all(&at).ok();
    assert_eq!(no(json!({ "call": "tvHome" })), "The app hasn't started yet.");
    start(&at, "yes");

    // Home, with what TMDB knows once it has answered.
    until("info", || home("")["hero"]["overview"].is_string());
    until("the download that files itself", || list(&row(&home(""), "unsorted")["cards"]).len() == 2);
    let h = home("");
    assert_eq!((h["state"].as_str(), h["hero"]["name"].as_str(), h["hero"]["kicker"].as_str()), (Some("ready"), Some("Harbor Lights"), Some("#1 in your library this week")));
    assert_eq!(h["hero"]["play"]["label"], "Play S2:E2");
    assert_eq!(names(&row(&h, "top")["cards"]).len(), 7, "those watched this week");
    let going = row(&h, "continue");
    assert_eq!(going["cards"][0]["name"], "Glass Harbor");
    assert_eq!(going["cards"][0]["sub"], "5m left");
    assert!((going["cards"][0]["progress"].as_f64().unwrap() - 204.0 / 480.0).abs() < 0.001, "{going}");
    assert!(list(&going["cards"]).iter().any(|c| c["name"] == "Moon Courier" && c["sub"].as_str().unwrap().starts_with("Next: S1:E3 · ") && c["progress"].is_null()), "{going}");
    assert_eq!(names(&row(&h, "mylist")["cards"]), ["Northbound", "Fox Letters"]);
    assert_eq!(h["toSort"], "2 downloads to sort");
    for r in ["movies", "series", "anime", "unwatched", "upcoming"] {
        assert!(row(&h, r).is_object(), "no {r} in {}", list(&h["rows"]).iter().map(|r| r["id"].to_string()).collect::<String>());
    }
    let soon = row(&h, "upcoming");
    assert!(soon["cards"][0]["sub"].as_str().unwrap().starts_with("S2:E4 · "), "{soon}");
    assert!(soon["cards"][0]["sub"].as_str().unwrap().ends_with(" · In your library"), "{soon}");
    // Pictures: the first one there is, on this device.
    for from in [json!(["tmdb:w1280/nothing.jpg", "tmdb:w342/glass.jpg"]), h["hero"]["pictures"].clone()] {
        let p = ask(json!({ "call": "tvPicture", "pictures": from }));
        assert!(std::fs::metadata(p.as_str().unwrap()).unwrap().len() > 3000, "{p}");
    }
    assert_eq!(ask(json!({ "call": "tvPicture", "pictures": ["tmdb:w342/nothing.jpg", "nonsense"] })), Value::Null);

    // Categories.
    assert_eq!(browse("movies"), ["A Quiet Orbit", "Copper Valley", "Glass Harbor", "Lantern Road", "Night Shift", "Paper Planets", "The Long Tide", "The Long Tide Slack Water"]);
    assert_eq!(browse("series"), ["Fern & Frost", "Harbor Lights", "Northbound"]);
    assert_eq!(browse("anime"), ["Fox Letters", "Moon Courier"]);
    let some = ask(json!({ "call": "tvBrowse", "cat": "movies", "filters": { "genre": "Family" } }));
    assert_eq!((names(&some["cards"]), some["count"].as_str()), (vec!["Paper Planets".to_string()], Some("1 of 8 titles")));

    // A movie.
    let g = title("movies", "Glass Harbor");
    assert_eq!(g["play"]["label"], "Resume");
    assert_eq!((g["left"]["text"].as_str(), g["rating"].as_str()), (Some("5m left"), Some("7.9")));
    assert_eq!((g["versions"]["title"].as_str(), list(&g["versions"]["list"]).len()), (Some("2 versions"), 2));
    assert!(g["file"].is_null() && g["subtitles"] == true, "{g}");
    assert!(names(&g["cast"]).contains(&"Mara Ellison".to_string()));
    assert_eq!(g["trailer"]["url"], "https://www.youtube.com/watch?v=demo-trailer");
    assert_eq!(g["remove"], "All 2 videos (every version), its artwork and subtitles are deleted from your Telegram. This can't be undone.");
    let (label, by_hand) = (g["kids"]["label"].as_str(), g["kids"]["byHand"].as_bool());
    assert_eq!((label, by_hand), (Some("Hidden from kids"), Some(false)));
    let tide = title("movies", "The Long Tide");
    assert_eq!((tide["collection"]["count"].as_str(), tide["watched"]["on"].as_bool()), (Some("2 of 3 in your library"), Some(true)));
    let subs: Vec<Value> = list(&tide["collection"]["films"]).iter().map(|f| f["sub"].clone()).collect();
    assert_eq!((&subs[0], &subs[1], subs[2].as_str().unwrap().starts_with("Coming ")), (&json!("You're here"), &json!("In your library"), true));
    let c = ask(json!({ "call": "tvCollection", "id": tide["collection"]["id"] }));
    assert_eq!(c["name"], "The Long Tide Collection");
    assert_eq!(ask(json!({ "call": "tvCollections" }))["collections"][0]["sub"], "2 movies in your library");

    // A show: the new episode came in from Downloads by itself.
    let s = title("series", "Harbor Lights");
    assert_eq!((s["season"].as_i64(), s["next"].as_str().unwrap().starts_with("Up next: S2:E2 · ")), (Some(2), true));
    let eps = list(&s["episodes"]);
    assert_eq!(eps.len(), 4);
    assert_eq!((eps[0]["name"].as_str(), eps[0]["watched"].as_bool(), eps[1]["watched"].as_bool()), (Some("Low Tide"), Some(true), Some(false)));
    assert!(s["airing"].as_str().unwrap().starts_with("Next episode: S2:E5"), "{}", s["airing"]);
    assert_eq!(s["watched"]["label"], "Mark season 2 watched");
    let first = ask(json!({ "call": "tvTitle", "id": s["id"], "season": 1 }));
    assert_eq!((list(&first["episodes"]).len(), first["watched"]["label"].as_str()), (6, Some("Mark season 1 unwatched")));
    assert_eq!(no(json!({ "call": "tvTitle", "id": "nothing" })), "This title isn't in your library any more.");
    let missing = title("anime", "Moon Courier");
    assert!(missing["missing"].as_str().unwrap().contains("11"), "{}", missing["missing"]);

    // Watching: how far it got is there again, and reaches Telegram, so another device has it.
    let shift = title("movies", "Night Shift");
    let key = shift["play"]["key"].clone();
    let p = ask(json!({ "call": "tvPlaying", "id": shift["id"], "key": key }));
    assert_eq!((p["name"].as_str(), p["from"].as_f64(), p["next"].is_null()), (Some("Night Shift"), None, true));
    let seen = ask(json!({ "call": "tvWait", "seen": 0 }));
    ask(json!({ "call": "tvPosition", "key": key, "at": 112.0, "of": 480.0 }));
    ask(json!({ "call": "tvPosition", "key": key, "at": 185.5, "of": 480.0, "done": true }));
    assert_ne!(ask(json!({ "call": "tvWait", "seen": seen })), seen);
    assert_eq!(ask(json!({ "call": "tvPlaying", "key": key }))["from"], 185.5);
    assert_eq!(row(&home(""), "continue")["cards"][0]["name"], "Night Shift");
    ask(json!({ "call": "tvWatched", "id": shift["id"], "key": key, "seconds": 90 }));
    let year = ask(json!({ "call": "tvTime" }));
    assert!(list(&year["months"]).len() == 12 && !list(&year["stats"]).is_empty() && year["name"].as_str().unwrap().starts_with("Your 20"), "{year}");
    let stored = |k: &Value| nimbus_core::ffi::client().ok().unwrap().every().into_iter().find(|f| *k == *f.key).and_then(|f| f.parts.first()?.meta.as_ref().map(|m| json!(m))).unwrap_or_default();
    until("the place in Telegram", || stored(&key)["wp"][0] == 185.5);
    ask(json!({ "call": "tvHide", "id": shift["id"], "on": true }));
    assert_ne!(row(&home(""), "continue")["cards"][0]["name"], "Night Shift");
    assert_eq!(title("movies", "Night Shift")["hidden"], true);
    ask(json!({ "call": "tvHide", "id": shift["id"], "on": false }));
    assert_eq!(row(&home(""), "continue")["cards"][0]["name"], "Night Shift");
    // An episode knows the one after it.
    let play = ask(json!({ "call": "tvPlaying", "id": s["id"], "key": eps[1]["key"] }));
    assert_eq!((play["line"].as_str(), play["next"]["play"].clone()), (Some("S2:E2 · The Keeper"), eps[2]["key"].clone()));

    // Marks and My List.
    ask(json!({ "call": "tvMark", "id": s["id"], "keys": s["watched"]["keys"], "on": true }));
    let s = ask(json!({ "call": "tvTitle", "id": s["id"], "season": 2 }));
    assert_eq!((s["watched"]["label"].as_str(), s["watched"]["on"].as_bool()), (Some("Mark season 2 unwatched"), Some(true)));
    ask(json!({ "call": "tvMark", "id": s["id"], "keys": [s["episodes"][3]["key"]], "on": false }));
    assert_eq!(title("series", "Harbor Lights")["play"]["label"], "Play S2:E4");
    let already = names(&ask(json!({ "call": "tvMyListPage" }))["cards"]);
    ask(json!({ "call": "tvMyList", "id": shift["id"], "on": true }));
    assert_eq!(names(&row(&home(""), "mylist")["cards"])[0], "Night Shift");
    assert_eq!(names(&ask(json!({ "call": "tvMyListPage" }))["cards"]), [vec!["Night Shift".to_string()], already].concat());
    assert_eq!(title("movies", "Night Shift")["myList"], true);
    ask(json!({ "call": "tvMyList", "id": shift["id"], "on": false }));
    assert_eq!(title("movies", "Night Shift")["myList"], false);

    // Search.
    let r = ask(json!({ "call": "tvSearch", "query": "harbor" }));
    assert!(names(&r["titles"]).contains(&"Glass Harbor".into()) && names(&r["titles"]).contains(&"Harbor Lights".into()), "{r}");
    let r = ask(json!({ "call": "tvSearch", "query": "the keeper" }));
    assert!(names(&r["episodes"]).iter().any(|n| n.ends_with(" · The Keeper")), "{r}");
    let r = ask(json!({ "call": "tvSearch", "query": "yuki" }));
    assert_eq!(names(&r["people"]), ["Yuki Tanabe"]);
    let p = ask(json!({ "call": "tvPerson", "id": r["people"][0]["id"] }));
    assert_eq!(p["facts"], "Acting · Born May 12, 1984 in Porto, Portugal");
    assert!(names(&p["mine"]).contains(&"Paper Planets".into()) && names(&p["others"]) == ["The Winter Ferry"], "{p}");
    ask(json!({ "call": "tvSearched", "query": "yuki" }));
    let r = ask(json!({ "call": "tvSearch" }));
    assert_eq!(r["recent"], json!(["yuki"]));
    assert!(!list(&r["genres"]).is_empty());
    ask(json!({ "call": "tvForgetSearch" }));
    assert_eq!(ask(json!({ "call": "tvSearch" }))["recent"], json!([]));
    let u = ask(json!({ "call": "tvUpcoming" }));
    let parts: Vec<Value> = list(&u["parts"]).iter().map(|p| p["title"].clone()).collect();
    assert_eq!(json!(parts), json!(["Out now", "Coming up", "Coming back", "Missing episodes"]), "{u}");

    // The right info, chosen by hand.
    let q = ask(json!({ "call": "tvFind", "id": shift["id"], "query": "copper" }));
    assert_eq!(q["list"][0]["name"], "Copper Valley");
    ask(json!({ "call": "tvMatch", "id": shift["id"], "tmdb": q["list"][0]["id"] }));
    until("the other info", || title("movies", "Night Shift")["rating"] == "7.0");
    ask(json!({ "call": "tvMatch", "id": shift["id"], "tmdb": null }));
    assert_eq!(title("movies", "Night Shift")["findInfo"], "Find info");
    ask(json!({ "call": "tvMatch", "id": shift["id"], "tmdb": 105 }));

    // Its intro and credits, and marking them by hand.
    let n = title("series", "Northbound");
    let eps: Vec<Value> = list(&n["episodes"]).iter().map(|e| e["key"].clone()).collect();
    let play = |i: usize, itself: bool| ask(json!({ "call": "tvPlaying", "id": n["id"], "key": eps[i], "byItself": itself }));
    let skips = |i: usize| ask(json!({ "call": "tvSkips", "key": eps[i], "of": 480.0 }));
    let s = skips(0);
    assert_eq!((&s["intro"], &s["credits"]["from"], &s["credits"]["end"], &s["offer"]), (&json!({ "from": 15.0, "to": 60.0, "how": "found by comparing episodes" }), &json!(420.0), &json!(true), &json!(420.0)), "{s}");
    ask(json!({ "call": "tvMarkIntro", "key": eps[0], "from": 20.4, "to": 50.2 }));
    ask(json!({ "call": "tvMarkCredits", "key": eps[0], "last": 30.0 }));
    let s = skips(0);
    assert_eq!((&s["intro"], &s["credits"]["from"], &s["myIntro"]), (&json!({ "from": 20.0, "to": 51.0, "how": "marked by you" }), &json!(450.0), &json!(true)), "{s}");
    ask(json!({ "call": "tvMarkIntro", "key": eps[0] }));
    ask(json!({ "call": "tvMarkCredits", "key": eps[0] }));
    assert_eq!(skips(0)["intro"]["from"], 15.0);
    assert_eq!(ask(json!({ "call": "tvSkips", "key": key, "of": 480.0 }))["offer"], 456.0, "nothing known: near the end");
    // Someone there, then nobody: it asks before the third, and offers the way back.
    play(0, false);
    ask(json!({ "call": "tvAwake", "id": n["id"], "key": eps[0], "at": 100.0 }));
    assert_eq!(ask(json!({ "call": "tvStill" })), json!({ "ask": false, "dozed": null }));
    skips(0);
    ask(json!({ "call": "tvPosition", "key": eps[0], "at": 430.0, "of": 480.0, "done": true }));
    play(1, true);
    ask(json!({ "call": "tvPosition", "key": eps[1], "at": 480.0, "of": 480.0, "done": true }));
    play(2, true);
    ask(json!({ "call": "tvPosition", "key": eps[2], "at": 80.0, "of": 480.0, "done": true }));
    ask(json!({ "call": "tvSlept", "minutes": 20 }));
    let still = ask(json!({ "call": "tvStill" }));
    assert_eq!((&still["ask"], &still["dozed"]["text"], &still["dozed"]["at"]), (&json!(true), &json!("S1:E1 · 1:40"), &json!(100.0)), "{still}");
    assert_eq!(play(3, false)["dozed"]["text"], "S1:E1 · 1:40", "once more when it's opened again");
    let seen = || list(&title("series", "Northbound")["episodes"]).iter().map(|e| e["watched"] == true).collect::<Vec<_>>();
    until("the first two are watched", || seen() == [true, true, false, false]);
    ask(json!({ "call": "tvDozed", "back": true }));
    until("what they slept through isn't", || seen() == [true, false, false, false]);
    assert_eq!(play(2, false)["dozed"], Value::Null);
    assert_eq!(ask(json!({ "call": "tvPlaying", "id": n["id"], "key": eps[0], "at": 100.0 }))["from"], 100.0);
    assert!(ask(json!({ "call": "tvPlaying", "key": key }))["like"]["play"].is_string());
    ask(json!({ "call": "tvMark", "id": n["id"], "keys": eps, "on": false }));

    // The languages picked for a show, and the last ones for the others.
    let speaks = |id: &Value, i: &Value| ask(json!({ "call": "tvPlaying", "id": id, "key": i }))["speaks"].clone();
    let found = ask(json!({ "call": "tvBrowse", "cat": "movies" })).to_string();
    let start = found.find("glass").map(|i| found[..i].rfind('"').unwrap() + 1).expect("no Glass Harbor");
    let glass = &found[start..start + found[start..].find('"').unwrap()];
    let film = ask(json!({ "call": "tvTitle", "id": glass }))["play"]["key"].clone();
    assert_eq!(ask(json!({ "call": "tvPlaying", "id": glass, "key": film }))["subtitles"][0]["language"], "English");
    // By its language, which the others may call something else.
    ask(json!({ "call": "tvSpeaks", "id": glass, "sub": "English" }));
    let r = ask(json!({ "call": "tvPlaying", "id": glass, "key": film }));
    assert_eq!(r["speaks"]["subs"][0], "English", "{r}");
    assert_eq!(speaks(&n["id"], &eps[0])["subs"], json!(["en"]));
    ask(json!({ "call": "tvSpeaks", "id": n["id"], "sub": "Bangla", "audio": "ja" }));
    assert_eq!(speaks(&n["id"], &eps[1]), json!({ "subs": ["Bangla", "Bangla"], "audio": "ja" }));
    ask(json!({ "call": "tvSpeaks", "id": n["id"], "sub": "" }));
    assert_eq!(speaks(&n["id"], &eps[1]), json!({ "subs": [], "audio": "ja" }));
    assert_eq!(speaks(&shift["id"], &key), json!({ "subs": [], "audio": null }));

    // Subtitles: too late by a second and a half, for this file; larger and yellow, for all.
    let c = ask(json!({ "call": "tvCaptions", "key": "a" }));
    assert_eq!((&c["words"], &c["part"], &c["bg"], &c["color"], &c["choices"][0]["on"]), (&json!("In sync"), &json!(0.042), &json!("box"), &json!("#ffffff"), &json!("m")));
    ask(json!({ "call": "tvCaptions", "key": "a", "by": 1.25 }));
    let c = ask(json!({ "call": "tvCaptions", "key": "a", "by": 0.25, "look": { "size": "l", "color": "yellow", "bg": "plaid" } }));
    assert_eq!((&c["words"], &c["late"], &c["least"], &c["bg"], &c["color"]), (&json!("1.5 s later"), &json!(1.5), &json!(22), &json!("box"), &json!("#ffe14d")));
    assert_eq!(ask(json!({ "call": "tvCaptions", "key": "b", "by": -500 }))["words"], "120 s earlier");
    assert_eq!(ask(json!({ "call": "tvCaptions", "key": "a", "by": 0 }))["words"], "In sync");
    ask(json!({ "call": "tvCaptions", "key": "", "look": { "size": "m", "color": "white" } }));

    downloads();
    trakt();

    // Subtitles from elsewhere: the one made for this file first, one language more, and kept with the video.
    let subs = || ask(json!({ "call": "tvSubs", "key": key }));
    assert!(subs().to_string().contains("Searching"));
    let lines = |p: &Value| list(&p["plain"]).into_iter().filter(|x| x["title"].is_string()).map(|l| l["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    until("subtitles", || lines(&subs()).len() == 3);
    assert_eq!(lines(&subs()), ["3", "2", "1"], "{}", subs());
    ask(json!({ "call": "tvSubsSet", "lang": "bn" }));
    until("more subtitles", || lines(&subs()).len() == 6);
    for l in ["fr", "bn", "en"] { ask(json!({ "call": "tvSubsSet", "lang": l })); }
    until("none in French", || subs().to_string().contains("Nothing found in French."));
    ask(json!({ "call": "tvSubsSet", "lang": "en" }));
    until("subtitles", || lines(&subs()).len() == 3);
    let got = ask(json!({ "call": "tvSubsTake", "key": key, "file": 2 }));
    assert_eq!((&got["subs"]["name"], &got["say"]), (&json!("English SDH · OpenSubtitles"), &json!("Subtitles added. 98 more today.")));
    assert_eq!(list(&ask(json!({ "call": "subtitles", "key": got["subs"]["key"] }))).len(), 120);
    until("them with the film", || list(&ask(json!({ "call": "tvPlaying", "key": key }))["subtitles"]).iter().any(|s| s["key"] == got["subs"]["key"]));
    assert!(ask(json!({ "call": "tvSubsOnline" })).to_string().contains("has a key already"));
    ask(json!({ "call": "tvSubsKey", "subsKey": " mine " }));
    assert!(ask(json!({ "call": "tvSubsOnline" })).to_string().contains("Your own key is used."));
    ask(json!({ "call": "tvSubsKey", "subsKey": "" }));

    // Channels.
    let page = ask(json!({ "call": "tvChannels" }));
    let two: Vec<Value> = list(&page["shows"]).iter().take(2).map(|s| s["show"].clone()).collect();
    assert_eq!(no(json!({ "call": "tvChannelSave", "shows": [] })), "Pick at least one show.");
    let page = ask(json!({ "call": "tvChannelSave", "name": "Rainy days", "shows": two }));
    let ch = page["channels"][0].clone();
    assert!(ch["name"] == "Rainy days" && ch["sub"].as_str().unwrap().starts_with("2 shows · "), "{ch}");
    let a = ask(json!({ "call": "tvChannelNext", "id": ch["id"] }));
    let b = ask(json!({ "call": "tvChannelNext", "id": ch["id"], "after": a["key"] }));
    assert_ne!(a["key"], b["key"]);
    let on = ask(json!({ "call": "tvPlaying", "id": b["id"], "key": b["key"], "channel": ch["id"] }));
    assert_eq!(on["channel"], "Rainy days");
    assert_eq!(on["from"], Value::Null);
    ask(json!({ "call": "tvPosition", "key": b["key"], "at": 77.0, "of": 480.0, "done": true }));
    assert_ne!(ask(json!({ "call": "tvPlaying", "key": b["key"] }))["from"], 77.0, "a channel leaves the place alone");
    assert!(on["next"]["play"].is_string() && on["next"]["play"] != b["key"], "{on}");
    assert_eq!(names(&row(&home(""), "channels")["cards"]), ["Rainy days"]);
    assert!(list(&ask(json!({ "call": "tvChannelDelete", "id": ch["id"] }))["channels"]).is_empty());

    // Which copy this device plays.
    let other = list(&g["versions"]["list"]).into_iter().find(|v| v["here"] == false).unwrap();
    ask(json!({ "call": "tvVersion", "slot": g["versions"]["slot"], "key": other["key"] }));
    let g2 = title("movies", "Glass Harbor");
    assert_eq!(g2["play"]["key"], other["key"]);
    assert_eq!(g2["play"]["label"], "Resume", "the place belongs to every copy");
    ask(json!({ "call": "tvRemoveCopy", "id": g2["id"], "key": g["play"]["key"] }));
    let g3 = title("movies", "Glass Harbor");
    assert_eq!(no(json!({ "call": "tvRemoveCopy", "id": g3["id"], "key": g3["play"]["key"] })), "That's the only copy.");
    assert!(g3["versions"].is_null() && g3["play"]["label"] == "Resume", "{g3}");

    // Profiles: each their own place and list; kids see what's rated for them.
    let p = ask(json!({ "call": "tvProfiles" }));
    assert_eq!(names(&p["list"]), ["Alex", "Maya", "Kids"], "{p}");
    let who = |n: usize| p["list"][n]["id"].clone();
    assert!(no(json!({ "call": "tvProfile", "id": who(1), "pin": "0000" })).contains("PIN"), "{}", no(json!({ "call": "tvProfile", "id": who(1), "pin": "0000" })));
    assert_eq!(p["ask"], true, "nobody said who is watching");
    ask(json!({ "call": "tvProfile", "id": who(1), "pin": "1234" }));
    assert_eq!(ask(json!({ "call": "tvProfiles" }))["ask"], false);
    ask(json!({ "call": "tvSwitch" }));
    assert_eq!(ask(json!({ "call": "tvProfiles" }))["ask"], true);
    ask(json!({ "call": "tvProfile", "id": who(1), "pin": "1234" }));
    assert!(row(&home(""), "continue").is_null() && row(&home(""), "mylist").is_null());
    ask(json!({ "call": "tvPosition", "key": key, "at": 300.0, "of": 480.0, "done": true }));
    until("Maya's place in Telegram, beside Alex's", || stored(&key)["wpp"]["maya0001"][0] == 300 && stored(&key)["wp"][0] == 185.5);
    ask(json!({ "call": "tvProfile", "id": who(2) }));
    assert_eq!((browse("movies"), browse("series")), (vec!["A Quiet Orbit".to_string(), "Paper Planets".into()], vec!["Fern & Frost".to_string(), "Northbound".into()]));
    let k = title("movies", "Paper Planets");
    assert!(k["remove"].is_null() && k["kids"].is_null() && k["findInfo"].is_null() && list(&k["cast"]).is_empty(), "{k}");
    assert!(home("")["toSort"].is_null());
    ask(json!({ "call": "tvProfile", "id": who(0) }));
    assert_eq!(ask(json!({ "call": "tvPlaying", "key": key }))["from"], 185.5, "Alex's own place");
    ask(json!({ "call": "tvKids", "id": shift["id"], "may": true }));
    assert_eq!(title("movies", "Night Shift")["kids"]["why"], "Allowed by hand");
    ask(json!({ "call": "tvProfile", "id": who(2) }));
    assert_eq!(browse("movies"), ["A Quiet Orbit", "Night Shift", "Paper Planets"]);
    ask(json!({ "call": "tvProfile", "id": who(0) }));
    ask(json!({ "call": "tvProfileSave", "name": "Guest", "avatar": 3 }));
    assert_eq!(names(&ask(json!({ "call": "tvProfiles" }))["list"]), ["Alex", "Maya", "Kids", "Guest"]);
    let guest = ask(json!({ "call": "tvProfiles" }))["list"][3]["id"].clone();
    ask(json!({ "call": "tvProfile", "id": guest }));
    ask(json!({ "call": "tvPosition", "key": key, "at": 60.0, "of": 480.0, "done": true }));
    let its = || files(&at).iter().filter(|f| f.contains(guest.as_str().unwrap())).count();
    assert!(its() > 0, "{:?}", files(&at));
    ask(json!({ "call": "tvProfile", "id": who(0) }));
    ask(json!({ "call": "tvProfileDelete", "id": guest }));
    assert_eq!(its(), 0, "{:?}", files(&at));

    // Sorting downloads, and taking it back.
    assert_eq!(no(json!({ "call": "tvPin", "id": "maya0001", "pin": "1111" })), "That PIN isn't right.");
    ask(json!({ "call": "tvPin", "id": "maya0001", "pin": "1234" }));
    ask(json!({ "call": "tvSortNow" }));
    until("a guess", || list(&ask(json!({ "call": "tvSort" }))["groups"]).len() == 2);
    let page = ask(json!({ "call": "tvSort" }));
    let one = list(&page["groups"]).into_iter().find(|g| g["title"].as_str().unwrap_or_default().contains("Sea Glass")).unwrap_or_else(|| panic!("{page}"));
    ask(json!({ "call": "tvSortFile", "keys": one["keys"], "cat": "movies" }));
    until("the move", || browse("movies").iter().any(|n| n == "Sea Glass Summer"));
    until("the batch", || ask(json!({ "call": "tvSort" }))["batch"]["running"] == false);
    assert_eq!(ask(json!({ "call": "tvSort" }))["batch"]["text"], "Filed 1 of 1");
    ask(json!({ "call": "tvSortUndo" }));
    until("the way back", || !browse("movies").iter().any(|n| n == "Sea Glass Summer"));
    ask(json!({ "call": "tvSortClose" }));

    // Moved and removed.
    ask(json!({ "call": "tvMove", "id": id("anime", "Fox Letters"), "to": "series" }));
    assert!(browse("series").contains(&"Fox Letters".into()));
    ask(json!({ "call": "tvRemove", "id": id("movies", "Copper Valley") }));
    assert!(!browse("movies").contains(&"Copper Valley".into()));
    let trash = ask(json!({ "call": "list", "view": "trash" }));
    assert!(!trash.to_string().contains("Copper"), "it's gone for good: {trash}");
    ask(json!({ "call": "tvMove", "id": id("unsorted", "Sea Glass Summer"), "to": "movies" }));
    assert!(nimbus_core::ffi::client().ok().unwrap().every().iter().any(|f| f.folder == "/Movies/Sea Glass Summer (2018)"));

    // The look.
    ask(json!({ "call": "tvSettings", "set": { "layout": "pills" } }));
    let h = home("kids");
    assert_eq!(names(&h["pills"]), ["All", "Movies", "Shows", "Anime", "Kids", "Unwatched"]);
    assert!(h["pill"] == "kids" && names(&row(&h, "movies")["cards"]) == ["A Quiet Orbit", "Night Shift", "Paper Planets"], "{h}");
    assert_eq!(home("nothing like it")["pill"], "all");
    ask(json!({ "call": "tvSettings", "set": { "layout": "sidebar" } }));
    assert!(home("")["hero"].is_null());
    let side = ask(json!({ "call": "tvProfiles" }));
    assert!(side["layout"] == "sidebar" && side["sources"].as_array().is_some_and(|s| s.iter().all(|x| x["count"].as_i64() > Some(0))), "{side}");

    from_telegram();

    // Signing out leaves nothing of this account behind.
    let (before, about) = (files(&at), |all: &[String]| all.iter().any(|f| f.contains("nimbustv-watch") || f.contains("/tmdb/")));
    assert!(about(&before) && before.iter().any(|f| f.contains("tv-pictures")), "{before:?}");
    ask(json!({ "call": "signOut" }));
    assert_eq!(no(json!({ "call": "tvHome" })), "The app hasn't started yet.");
    let left = files(&at);
    assert!(!about(&left) && !left.iter().any(|f| f.contains("tv-pictures")), "{left:?}");
    std::fs::remove_dir_all(&at).ok();
}
