//! Sharing the library with a made-up friend, and theirs with this account, called the way the apps call it.
#![cfg(feature = "demo")]
use nimbus_core::ffi::{client, wait, Fail};
use nimbus_core::meta::RawItem;
use nimbus_tv_core::ffi::call;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

fn raw(what: Value) -> Value {
    serde_json::from_str(&call(&what.to_string())).unwrap()
}
#[track_caller]
fn ask(what: Value) -> Value {
    let v = raw(what.clone());
    assert!(v.get("error").is_none(), "{what}\n{v}");
    v["ok"].clone()
}
#[track_caller]
fn until<T>(what: &str, mut f: impl FnMut() -> Option<T>) -> T {
    let from = Instant::now();
    loop {
        if let Some(x) = f() { return x }
        assert!(from.elapsed() < Duration::from_secs(25), "still waiting for {what}");
        std::thread::sleep(Duration::from_millis(80));
    }
}
fn page(name: &str) -> Value {
    ask(json!({ "call": name }))
}
/// An act of a page, in a line or a row of buttons.
#[track_caller]
fn act(page: &Value, id: &str) -> Value {
    page["plain"].as_array().unwrap().iter().flat_map(|p| p["acts"].as_array().into_iter().flatten().chain(p["tap"].is_object().then(|| &p["tap"]))).find(|a| a["id"] == id).unwrap_or_else(|| panic!("no {id} in {page}")).clone()
}
fn id_of(cat: &str, name: &str) -> Option<String> {
    ask(json!({ "call": "tvBrowse", "cat": cat }))["cards"].as_array()?.iter().find(|c| c["name"] == name)?["id"].as_str().map(str::to_string)
}
fn start(at: &std::path::Path) {
    ask(json!({ "call": "settings", "at": at.join("settings.json") }));
    ask(json!({ "call": "start", "app": "tv", "device": "Test", "cache": at.join("cache"), "demo": true, "saved": "yes" }));
}

#[test]
fn between_friends() {
    let at = std::env::temp_dir().join(format!("nimbus-tv-shares-{}", std::process::id()));
    start(&at);
    page("ready");
    page("refresh");
    ask(json!({ "call": "tvProfile", "id": "main" }));

    // ---- Mine: one film and a whole section.
    let list = page("tvSharePage");
    let edit = act(&list, "new")["open"].clone();
    let p = ask(edit.clone());
    assert_eq!(act(&p, "save")["off"], true);
    let error = raw(json!({ "call": "tvShareSave" }));
    assert!(error["error"].as_str().unwrap().contains("Pick a section"), "{error}");
    let road = id_of("movies", "Lantern Road").unwrap();
    ask(json!({ "call": "tvShareSet", "title": road }));
    ask(json!({ "call": "tvShareSet", "cat": "anime" }));
    ask(json!({ "call": "tvShareSet", "name": "Film night" }));
    let p = ask(edit.clone()).to_string();
    assert!(p.contains("1 picked") && p.contains("Film night") && !p.contains("Moon Courier"), "{p}");
    page("tvShareSave");
    // Then its link is there; and the next "New share" starts from nothing.
    let invite = ask(edit);
    let link = act(&invite, "copy")["copy"].as_str().unwrap().to_string();
    assert!(link.starts_with("https://t.me/+") && invite["name"] == "Invite to “Film night”", "{invite}");
    let again = ask(act(&page("tvSharePage"), "new")["open"].clone());
    assert!(!again.to_string().contains("picked") && !again.to_string().contains("Film night"));
    until("the copies", || page("tvSharePage").to_string().contains("Up to date").then_some(()));

    let friend = client().unwrap_or_else(|e| panic!("{}", e.text)).telegram().another();
    let theirs = |id: &str| -> Result<Vec<RawItem>, bool> { wait::<_, Fail>(async { Ok(friend.share_items(id).await.map_err(|e| e.party_over())) }).unwrap_or(Err(false)) };
    let share = wait::<_, Fail>(async { Ok(friend.join_share(&link).await?) }).unwrap_or_else(|e| panic!("{}", e.text));
    assert_eq!(share.title, "Film night · Nimbus TV");
    let items = theirs(&share.id).unwrap();
    let (owner, name) = nimbus_tv_core::shares::about(&items).unwrap();
    assert!(owner.is_some() && name.as_deref() == Some("Film night"));
    let copies = nimbus_tv_core::shares::copies(&items);
    // Fox Letters has 4 episodes, Moon Courier 10.
    assert_eq!((copies.len(), items.len()), (15, 16));
    // Nothing of what's watched comes along, or of who sent it.
    for i in items.iter().filter(|i| !i.folder_marker) {
        let m = i.meta.as_ref().unwrap();
        assert!(m.keys().all(|k| ["v", "p", "n", "h", "md", "as", "so", "g", "i", "c", "t"].contains(&k.as_str())), "{m:?}");
    }

    // Changed: the section goes, and so do its copies. What was the same stays the same message.
    let film = copies.iter().find(|c| c.name.contains("Lantern")).unwrap().id;
    let edit = act(&page("tvSharePage"), "change")["open"].clone();
    let p = ask(edit.clone());
    assert!(p["name"] == "Change “Film night”" && p.to_string().contains("1 picked"));
    ask(json!({ "call": "tvShareSet", "cat": "anime" }));
    page("tvShareSave");
    assert!(ask(edit).to_string().contains("Saved."));
    let left = until("the section to go", || theirs(&share.id).ok().map(|i| nimbus_tv_core::shares::copies(&i)).filter(|c| c.len() == 1));
    assert_eq!(left[0].id, film);
    // Something of a shared title that changes in the library changes there.
    let keys: Vec<String> = ask(json!({ "call": "tvTitle", "id": road }))["play"]["key"].as_str().map(str::to_string).into_iter().collect();
    wait(client().unwrap_or_else(|e| panic!("{}", e.text)).rewrite(&keys, &Default::default(), |_, _, m| { m.insert("md".into(), json!({ "t": "Lantern Road", "sk": { "v": 1, "i": [3, 9] } })); true })).unwrap_or_else(|e| panic!("{}", e.text));
    until("the marks", || theirs(&share.id).ok().filter(|i| i.iter().any(|i| i.id == film && i.meta.as_ref().is_some_and(|m| m["md"]["sk"]["i"] == json!([3, 9])))));

    let stop = act(&page("tvSharePage"), "stop");
    assert!(stop["sure"]["title"] == "Stop sharing “Film night”?");
    ask(stop["ask"].clone());
    assert!(!page("tvSharePage").to_string().contains("Film night"));
    assert_eq!(theirs(&share.id), Err(true));

    // ---- Sam's, with the link.
    assert!(page("tvSharedPage").to_string().contains("Nothing yet."));
    let v = raw(json!({ "call": "tvSharedJoin", "link": "https://t.me/+nothing" }));
    assert!(v["error"].is_string());
    assert!(id_of("movies", "The Paper Lighthouse").is_none());
    ask(json!({ "call": "tvSharedJoin", "link": "https://t.me/+samlibrary" }));
    let p = page("tvSharedPage").to_string();
    assert!(p.contains("Joined: Sam's library.") && p.contains("Shared by Sam · 3 titles"), "{p}");
    let light = id_of("movies", "The Paper Lighthouse").unwrap();
    let t = ask(json!({ "call": "tvTitle", "id": light }));
    assert!(t["badges"].to_string().contains("From Sam") && t["subtitles"] == true && t["remove"].is_null() && t["left"].is_null(), "{t}");
    let rows = page("tvHome")["rows"].clone();
    let row = rows.as_array().unwrap().iter().find(|r| r["title"] == "From Sam").unwrap_or_else(|| panic!("{rows}")).clone();
    // Night Shift plays from its own copy here.
    assert_eq!(row["cards"].as_array().unwrap().len(), 2);
    // One that's here too is one title with both copies, and only the own one can go.
    let shift = ask(json!({ "call": "tvTitle", "id": id_of("movies", "Night Shift").unwrap() }));
    let versions = shift["versions"]["list"].as_array().unwrap();
    assert!(versions.len() == 2 && versions.iter().filter(|v| v["shared"] == true).count() == 1 && !shift["badges"].to_string().contains("From") && shift["remove"].is_string(), "{shift}");
    // It opens, and the place in it is kept here.
    let key = t["play"]["key"].as_str().unwrap().to_string();
    let played = ask(json!({ "call": "tvPlaying", "id": light, "key": key }));
    assert!(played["name"] == "The Paper Lighthouse", "{played}");
    assert!(ask(json!({ "call": "stream", "key": key })).to_string().contains("http"));
    ask(json!({ "call": "tvPosition", "key": key, "at": 100.0, "of": 480.0, "done": true }));
    assert!(ask(json!({ "call": "tvTitle", "id": light }))["left"].is_object());

    // The next start shows it before Telegram has answered.
    start(&at);
    assert_eq!(nimbus_tv_core::shares::copies(&client().unwrap_or_else(|e| panic!("{}", e.text)).shared().iter().flat_map(|f| f.parts.clone()).collect::<Vec<_>>()).len(), 6);
    ask(json!({ "call": "signOut" }));
    let _ = std::fs::remove_dir_all(at);
}
