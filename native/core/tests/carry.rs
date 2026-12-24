//! What comes along from the web app's Nimbus TV: as src/carry.ts writes it, read by everything that keeps it here.
use nimbus_tv_core::lists::WatchLog;
use nimbus_tv_core::people::Positions;
use nimbus_tv_core::{carry, store::Store};
use serde_json::{json, Value};

#[test]
fn everything_lands_where_its_looked_for() {
    let home = std::env::temp_dir().join(format!("nimbustv-carry-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home);
    let (device, kept) = (Store::new(&home.join("tv")), Store::new(&home.join("tv-account")));
    // An empty or odd note changes nothing.
    carry::take_to(&json!({}), &home);
    carry::take_to(&json!({ "tv": { "watch": "{", "sound": "" }, "shared": [], "downloaded": "x" }), &home);
    assert!(!home.join("tv").exists() && !home.join("tv-account").exists());

    let note = json!({
        "account": "77",
        "tv": {
            "watch": r#"{"main:5":{"t":61.5,"d":3000,"at":1700000000000}}"#,
            "watch.kid": r#"{"main:6":{"t":10,"d":20,"at":5}}"#,
            "watch-pending": r#"{"kid":{"main:6":[10,20,5]},"main:7":[1,2,3]}"#,
            "profile": "kid", "device": "123456",
            "time-main": r#"{"years":{"2026":{"d":{"12-22":60},"t":{"b":{"n":"Low Tide","k":"movie","s":60},"a":{"n":"Harbor","k":"show","s":5}}}}}"#,
            "channels-main": r#"[{"id":"c","name":"Evenings","shows":["a"],"seen":[]}]"#,
            "recent-searches-main": r#"["tide"]"#, "continue-hidden-main": r#"{"a":9}"#,
            "versions": r#"{"m1":"main:5"}"#, "show-langs": r#"{"x":{"sub":null,"at":1},"y":{"sub":"en","audio":"ja","at":2},"z":{"audio":"ja","at":2}}"#,
            "sub-lang": "English", "tmdb-key": "0123", "autoplay": "0", "sound": "stereo", "first-finds-dismissed": "1",
            "sub-offsets": r#"{"main:8":[0.5,1]}"#, "download-prefs": r#"{"limit":5000000000,"perShow":3}"#, "autodl": r#"{"on":true,"count":1}"#,
            "remote": r#"{"on":true,"token":"abcdefghijklmnopqrst","port":8679,"used":4}"#,
            "downloads": r#"{"queue":["main:9","main:5"],"failed":{"main:3":"Gone"},"paused":false}"#,
            "trakt": r#"{"access":"a","refresh":"r","expires":5,"scrobble":true,"history":false,"lastSync":3}"#,
        },
        "shared": [{ "id": "9", "hash": "-4", "title": "Films", "owner": "Alex", "items": [] }],
        "downloaded": ["main:5", "main:6"],
    });
    carry::take_to(&note, &home);
    let d = |k: &str| device.get::<Value>(&format!("nimbustv-{k}")).unwrap_or_else(|| panic!("{k} isn't there"));
    let k = |k: &str| kept.get::<Value>(&format!("nimbustv-{k}")).unwrap_or_else(|| panic!("{k} isn't there"));
    let p: Positions = kept.get("nimbustv-watch").unwrap();
    assert_eq!((p["main:5"].t, p["main:5"].at), (61.5, 1700000000000));
    assert!(kept.get::<Positions>("nimbustv-watch.kid").unwrap().contains_key("main:6"));
    let waits: std::collections::HashMap<String, Positions> = kept.get("nimbustv-watch-pending").unwrap();
    assert_eq!((waits["kid"]["main:6"].d, waits["main"]["main:7"].at), (20.0, 3));
    assert_eq!(kept.get::<String>("nimbustv-profile").unwrap(), "kid");
    let log: WatchLog = kept.get("nimbustv-time-main").unwrap();
    assert_eq!(log.years["2026"].t[0].0, "b", "in the order they were first watched");
    assert_eq!((&k("channels-main")[0]["name"], &k("recent-searches-main")[0], &k("continue-hidden-main")["a"]), (&json!("Evenings"), &json!("tide"), &json!(9)));
    assert_eq!(d("show-langs"), json!({ "x": { "sub": "", "at": 1 }, "y": { "sub": "en", "audio": "ja", "at": 2 }, "z": { "audio": "ja", "at": 2 } }));
    for (name, v) in [("sub-lang", "English"), ("tmdb-key", "0123"), ("autoplay", "0"), ("sound", "stereo"), ("device", "123456")] { assert_eq!(d(name), v, "{name}") }
    assert_eq!((d("first-finds-dismissed"), &d("versions")["m1"], &d("sub-offsets")["main:8"][0]), (json!(true), &json!("main:5"), &json!(0.5)));
    assert_eq!((&d("download-prefs")["perShow"], &d("autodl")["on"], &d("remote")["port"]), (&json!(3), &json!(true), &json!(8679)));
    assert_eq!(k("trakt")["lastSync"], 3);
    assert_eq!(k("shared-with-me")[0]["owner"], "Alex");
    assert_eq!(k("downloads"), json!({ "queue": ["main:5", "main:6", "main:9"], "failed": { "main:3": "Gone" }, "paused": true }), "nothing big is fetched again by itself");
    let _ = std::fs::remove_dir_all(&home);
}
