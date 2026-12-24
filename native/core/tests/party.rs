//! Watching together with a made-up friend, called the way the apps call it.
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
#[track_caller]
fn until<T>(what: &str, mut f: impl FnMut() -> Option<T>) -> T {
    let from = Instant::now();
    loop {
        if let Some(x) = f() { return x }
        assert!(from.elapsed() < Duration::from_secs(20), "still waiting for {what}");
        std::thread::sleep(Duration::from_millis(80));
    }
}
fn film(name: &str) -> (String, String) {
    let all = ask(json!({ "call": "tvBrowse", "cat": "movies" }));
    let id = all["cards"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap()["id"].as_str().unwrap().to_string();
    let p = ask(json!({ "call": "tvTitle", "id": id }));
    let key = p["play"]["key"].as_str().unwrap_or_else(|| panic!("{}", p["play"])).to_string();
    (id, key)
}
fn here(f: &(String, String), at: f64, playing: bool) -> Value {
    ask(json!({ "call": "tvPartyHere", "id": f.0, "key": f.1, "at": at, "playing": playing, "ready": true }))
}
fn did(f: &(String, String), at: f64, playing: bool, played: bool) -> Value {
    ask(json!({ "call": "tvPartyDid", "id": f.0, "key": f.1, "at": at, "playing": playing, "ready": true, "played": played }))
}
fn friend(does: &str, at: f64) {
    ask(json!({ "call": "tvPartyFriend", "does": does, "at": at }));
}
fn bar() -> Value {
    ask(json!({ "call": "tvParty" }))
}
fn words(v: &Value) -> String {
    v.to_string()
}

#[test]
fn an_evening_together() {
    let at = std::env::temp_dir().join(format!("nimbus-tv-party-{}", std::process::id()));
    ask(json!({ "call": "settings", "at": at.join("settings.json") }));
    ask(json!({ "call": "start", "app": "tv", "device": "Test", "cache": at.join("cache"), "demo": true, "saved": "yes" }));
    ask(json!({ "call": "ready" }));
    ask(json!({ "call": "refresh" }));
    ask(json!({ "call": "tvProfile", "id": "main" }));
    ask(json!({ "call": "tvPartyFriend", "does": "wait" }));
    let harbor = film("Glass Harbor");
    let road = film("Lantern Road");
    until("TMDB", || ask(json!({ "call": "tvTitle", "id": road.0 }))["rating"].as_str().map(|_| ()).or(Some(())));
    assert!(bar()["bar"].is_null() && here(&harbor, 5.0, true).get("words").is_none());

    // Started from the film's page; a friend comes in with the link, and hears where it is.
    let page = ask(json!({ "call": "tvPartyPage", "id": harbor.0 }));
    assert!(words(&page).contains("Start a watch party"));
    ask(json!({ "call": "tvPartyStart", "id": harbor.0, "key": harbor.1 }));
    let page = ask(json!({ "call": "tvPartyPage", "id": harbor.0 }));
    assert!(words(&page).contains("nobody else yet") && words(&page).contains("t.me/+") && words(&page).contains("\"copy\""), "{page}");
    assert_eq!(here(&harbor, 0.0, false)["words"], "Together");
    friend("join", 0.0);
    until("Sam", || (here(&harbor, 1.0, true)["words"] == "Together · 2").then_some(()));
    assert!(words(&bar()).contains("You and Sam"));

    // What Sam does is followed; what's done here isn't overruled by what Sam did before.
    until("the player to be the party's", || { std::thread::sleep(Duration::from_millis(700)); Some(()) });
    friend("pause", 60.0);
    let mut said = String::new();
    let s = until("the pause", || { let s = here(&harbor, 20.0, true); if let Some(x) = s["say"].as_str() { said = x.into() } s["play"].is_boolean().then_some(s) });
    assert!(s["play"] == false && s["seek"] == 60.0 && said == "Sam paused", "{s} {said}");
    friend("play", 90.0);
    let s = until("the play", || Some(here(&harbor, 60.0, false)).filter(|s| s["play"] == true));
    assert!((90.0..96.0).contains(&s["seek"].as_f64().unwrap()), "{s}");
    // Played here while the party plays: to where that is, and nobody else is moved.
    let s = did(&harbor, 60.0, true, true);
    assert!(s["seek"].as_f64().unwrap() > 90.0, "{s}");
    assert!(did(&harbor, 30.0, false, false).is_null());
    here(&harbor, 30.0, false);
    // A heartbeat never starts a player that's paused here.
    std::thread::sleep(Duration::from_secs(3));
    friend("beat", 200.0);
    std::thread::sleep(Duration::from_secs(2));
    let s = here(&harbor, 30.0, false);
    assert!(s["seek"].is_null() && s["play"].is_null(), "{s}");

    // Another film: opened here, where Sam has it; one that isn't here is said to be missing.
    ask(json!({ "call": "tvPartyFriend", "does": "play", "at": 40.0, "name": "Lantern Road" }));
    let open = until("the other film", || Some(here(&harbor, 30.0, false)["open"].clone()).filter(|o| !o.is_null()));
    assert_eq!(open["key"], road.1);
    let p = ask(json!({ "call": "tvPlaying", "id": road.0, "key": road.1 }));
    assert!((40.0..48.0).contains(&p["from"].as_f64().unwrap()) && p["together"] == "Watch party…", "{}", p["from"]);
    let s = here(&road, 41.0, false);
    assert!(s["play"] == true && s["open"].is_null(), "{s}");
    ask(json!({ "call": "tvPartyFriend", "does": "play", "at": 1.0, "name": "Nowhere Film" }));
    until("what's missing", || words(&bar()).contains("isn't in your library").then_some(()));
    // This player still shows the old one: what's done with it stays here.
    assert!(did(&road, 100.0, false, false).is_null());
    // Something put on here is what the party watches now.
    here(&harbor, 3.0, true);
    until("the way back", || words(&bar()).contains("Glass Harbor").then_some(()));
    // Nobody is asked whether they're still there.
    assert_eq!(ask(json!({ "call": "tvStill", "stopped": true })), json!({ "ask": false, "dozed": null }));

    friend("leave", 0.0);
    until("Sam to be gone", || (here(&harbor, 9.0, true)["words"] == "Together").then_some(()));
    ask(json!({ "call": "tvPartyLeave" }));
    assert!(bar()["bar"].is_null());

    // Somebody else's, with its link; and it ends.
    let link = ask(json!({ "call": "tvPartyFriend", "does": "start", "name": "Lantern Road" }));
    ask(json!({ "call": "tvPosition", "key": harbor.1, "at": 9.0, "of": 480.0, "done": true }));
    let v: Value = serde_json::from_str(&call(&json!({ "call": "tvPartyJoin", "link": "hello" }).to_string())).unwrap();
    assert!(v["error"].as_str().unwrap().contains("isn't an invite link"));
    assert!(words(&ask(json!({ "call": "tvPartyJoin", "link": link }))).contains("Joined Lantern Road"));
    until("to be waiting", || words(&bar()).contains("when someone presses play").then_some(()));
    std::thread::sleep(Duration::from_secs(1));
    friend("play", 12.0);
    let open = until("their film", || Some(bar()["open"].clone()).filter(|o| !o.is_null()));
    assert_eq!(open["key"], road.1);
    friend("end", 0.0);
    until("the end", || (bar()["say"] == "Sam ended the watch party.").then_some(()));
    ask(json!({ "call": "signOut" }));
    let _ = std::fs::remove_dir_all(at);
}
