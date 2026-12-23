//! What's written to Telegram and kept on the device, and what's made of TMDB's answers, is what the web app writes and makes
//! (native/same/keep.ts wrote it down).
use nimbus_core::meta::{assemble, Meta, RawItem};
use nimbus_tv_core::info::{Info, Match, Sort};
use nimbus_tv_core::library::{self, Options, Progress, Title};
use nimbus_tv_core::people::{self, Change, Profiles};
use nimbus_tv_core::store::Store;
use nimbus_tv_core::tmdb::{fresh, sort_of, Net, Tmdb};
use nimbus_tv_core::lists;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::Relaxed};
use std::sync::{Arc, LazyLock, Mutex};

static KEPT: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(include_str!("keep.json")).unwrap());
const NOW: i64 = 1_790_000_000_000;

fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}
/// 5 and 5.0 are the same number; what's left out in JavaScript is null here.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => (a.as_f64().unwrap() - b.as_f64().unwrap()).abs() < 1e-9,
        (Value::Array(a), Value::Array(b)) => a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b)),
        (Value::Object(x), Value::Object(y)) => x.keys().chain(y.keys()).all(|k| same(&a[k.as_str()], &b[k.as_str()])),
        _ => a == b,
    }
}
#[track_caller]
fn check(what: &str, want: &Value, got: &Value) {
    assert!(same(want, got), "{what}\n  want {want}\n  got  {got}");
}
/// What's stored has to be the same text, in the same order.
#[track_caller]
fn check_text(what: &str, want: &Value, got: Option<&Meta>) {
    assert_eq!(want.to_string(), got.map_or("null".into(), |m| json!(m).to_string()), "{what}");
}
fn marker(id: i64, m: Meta) -> RawItem {
    serde_json::from_value(json!({ "src": "main", "id": id, "meta": m, "folderMarker": true })).unwrap()
}

#[test]
fn profiles_are_written_the_same() {
    let mut items: Vec<RawItem> = vec![];
    for (n, s) in list(&KEPT["steps"]).iter().enumerate() {
        let what = format!("step {n}: {} {}", s["what"], s["args"]);
        let mut p = Profiles::read(&items, "Maya Lind");
        let arg = |i: usize| &s["args"][i];
        let id = arg(0).as_str().unwrap_or_default();
        let made = s["now"]["list"].as_array().unwrap().last().unwrap()["id"].as_str().unwrap();
        let done = match s["what"].as_str().unwrap() {
            "add" => p.add(made, &serde_json::from_value::<Change>(arg(0).clone()).unwrap()),
            "change" => p.change(id, &serde_json::from_value::<Change>(arg(1).clone()).unwrap()),
            "delete" => p.delete(id),
            _ => {
                p.for_kids(id, arg(1).as_str().map(|h| h == "allow"));
                Ok(())
            }
        };
        let m = done.and_then(|()| p.meta(s["at"].as_i64().unwrap()));
        check(&what, &s["error"], &json!(m.as_ref().err()));
        check_text(&what, &s["wrote"], m.as_ref().ok());
        if let Ok(m) = m {
            // Older ones left behind don't count.
            assert_eq!(Profiles::markers(&items).len(), items.len());
            items.insert(0, marker(1000 + n as i64, m));
        }
        let now = Profiles::read(&items, "Maya Lind");
        check(&what, &s["now"], &json!({ "list": now.list, "allow": now.allow, "block": now.block }));
    }
    let p = Profiles::read(&items, "");
    let zoe = p.list.iter().find(|p| p.pin.is_some()).unwrap();
    assert!(zoe.pin_ok("1234") && !zoe.pin_ok("1235") && p.get("nobody").id == people::MAIN && p.get("nobody").pin_ok("x"));
    // A newer version's own details stay.
    let old: Meta = serde_json::from_value(json!({ "k": "profiles", "pr": [{ "id": "main", "n": "A", "a": 1, "color": "red" }], "at": 5 })).unwrap();
    assert!(json!(Profiles::read(&[marker(1, old)], "").meta(1).unwrap()).to_string().contains("\"color\":\"red\""));
}

fn titles(items: &[Value]) -> Vec<Title> {
    let items: Vec<RawItem> = items.iter().map(|i| serde_json::from_value(i.clone()).unwrap()).collect();
    let files: Vec<_> = assemble(&items).files.into_iter().map(Arc::new).collect();
    library::build(&files, &HashMap::new(), &Options::default())
}

#[test]
fn my_list_is_written_the_same() {
    let titles = titles(list(&KEPT["films"]));
    let mut items: Vec<RawItem> = vec![];
    for (n, s) in list(&KEPT["lists"]).iter().enumerate() {
        let t = titles.iter().find(|t| t.id == s["title"]).unwrap();
        let new = lists::changed(&people::my_list(&items, "main"), t, s["on"] == true);
        let m = people::my_list_meta("main", &new, s["at"].as_i64().unwrap()).unwrap();
        check_text(&format!("change {n}"), &s["wrote"], m.as_ref());
        items = m.map(|m| marker(n as i64, m)).into_iter().collect();
        assert!(people::my_list(&items, "kid").is_empty());
    }
    assert!(people::my_list_meta("main", &vec!["12345678".into(); 301], 1).is_err());
}

#[test]
fn positions_are_written_the_same() {
    for (n, c) in list(&KEPT["carried"]).iter().enumerate() {
        let mut m: Meta = serde_json::from_value(c["meta"].clone()).unwrap();
        let p = Progress { t: c["wp"][0].as_f64().unwrap(), d: c["wp"][1].as_f64().unwrap(), at: c["wp"][2].as_i64().unwrap() };
        let ok = people::carry(&mut m, c["profile"].as_str().unwrap(), p);
        // (The web app also keeps the file's name there when the message has none.)
        check_text(&format!("position {n}"), &c["wrote"], ok.then_some(&m));
        if ok {
            assert!(!people::carry(&mut m, c["profile"].as_str().unwrap(), p), "the same one again");
        }
    }
    let places = |v: &Value| serde_json::from_value::<HashMap<String, Progress>>(v.clone()).unwrap();
    let mut all = HashMap::new();
    for r in list(&KEPT["positions"]["rounds"]) {
        people::merge(&mut all, places(r));
    }
    assert_eq!(all, places(&KEPT["positions"]["all"]));
}

// ---- TMDB

/// Made-up answers, and what was asked.
#[derive(Clone, Default)]
struct Pretend(Arc<(Mutex<Vec<String>>, AtomicBool, AtomicU32)>);
fn decoded(s: &str) -> String {
    let (mut out, b) = (vec![], s.as_bytes());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' => { out.push(u8::from_str_radix(&s[i + 1..i + 3], 16).unwrap()); i += 3 }
            b'+' => { out.push(b' '); i += 1 }
            c => { out.push(c); i += 1 }
        }
    }
    String::from_utf8(out).unwrap()
}
impl Net for Pretend {
    fn get(&self, url: &str, headers: &[(&str, &str)]) -> Option<(u16, String)> {
        if self.0.1.load(Relaxed) {
            return None;
        }
        let refuse = self.0.2.load(Relaxed);
        if refuse != 0 {
            return Some((refuse as u16, "{}".into()));
        }
        let (path, q) = url.strip_prefix("https://api.themoviedb.org").unwrap().split_once('?').unwrap();
        let mut q: Vec<(String, String)> = q.split('&').map(|p| p.split_once('=').unwrap()).map(|(k, v)| (decoded(k), decoded(v))).collect();
        q.sort();
        let auth = headers.iter().find(|h| h.0 == "Authorization").map(|h| format!(" {}", h.1)).unwrap_or_default();
        self.0.0.lock().unwrap().push(format!("{path}?{}{auth}", q.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&")));
        let of = |k: &str| q.iter().find(|x| x.0 == k).map(|x| x.1.clone());
        let p = &path[2..];
        if p.starts_with("/search/") {
            let (name, y) = (of("query").unwrap(), of("year").or(of("first_air_date_year")));
            let n = name.encode_utf16().count();
            let date = format!("{}-01-01", y.clone().unwrap_or("2011".into()));
            let found = if y.is_some() && n % 2 == 1 || n % 5 == 0 { json!([]) } else {
                json!([{ "id": 1 + n % 60, "title": name, "name": name, "release_date": date, "first_air_date": date, "vote_count": 900, "genre_ids": [16], "original_language": "ja" }, { "id": 7, "title": "Else", "vote_count": 3 }])
            };
            return Some((200, json!({ "results": found }).to_string()));
        }
        Some(KEPT["answers"].get(p).map_or((404, "{}".into()), |d| (200, d.to_string())))
    }
}
struct Here(std::path::PathBuf);
impl Drop for Here {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn here(name: &str) -> Here {
    let h = Here(std::env::temp_dir().join(format!("tv-keep-{name}-{}", std::process::id())));
    let _ = std::fs::remove_dir_all(&h.0);
    h
}
const SHORT: &str = "0123456789abcdef0123456789abcdef";

#[test]
fn tmdb_is_read_the_same() {
    let (dir, net) = (here("read"), Pretend::default());
    let t = Tmdb::new(net.clone(), Store::new(&dir.0), Some(SHORT.into()), || NOW + 91_000);
    let took = |f: &dyn Fn() -> Result<Value, String>| {
        let n = net.0.0.lock().unwrap().len();
        let got = f().unwrap_or_else(|e| json!({ "error": e }));
        (got, net.0.0.lock().unwrap()[n..].to_vec())
    };
    let sort = |v: &Value| serde_json::from_value::<Sort>(v.clone()).unwrap();
    let strip = |what: String, want: &Value, (mut got, asked): (Value, Vec<String>)| {
        check(&what, &want["asked"], &json!(asked));
        let mut want = want["got"].clone();
        for v in [&mut want, &mut got] {
            if let Some(o) = v.as_object_mut() { o.remove("at"); }
        }
        check(&what, &want, &got);
    };
    for i in list(&KEPT["infos"]) {
        let m = Match { kind: sort(&i["type"]), id: i["id"].as_i64().unwrap(), manual: false };
        strip(format!("{} {}", i["type"], m.id), i, took(&|| t.load(&m).map(|i| json!(i)).map_err(|e| e.words())));
        // From the device the second time, and still the same. (Not where the next episode's day has passed.)
        if serde_json::from_value::<Info>(i["got"].clone()).is_ok_and(|i| fresh(&i, NOW + 91_000)) && i["got"]["error"].is_null() {
            let (again, asked) = took(&|| t.load(&m).map(|i| json!(i)).map_err(|e| e.words()));
            assert!(asked.is_empty() && again["title"] == i["got"]["title"]);
        }
    }
    t.use_key(Some(" a long read access token ".into()));
    for r in list(&KEPT["rest"]) {
        let id = r["id"].as_i64().unwrap_or(0);
        let got = took(&|| match r["what"].as_str().unwrap() {
            "collection" => t.collection(id),
            "person" => t.person(id),
            "season" => t.episodes(id, 1).map(|e| json!(e)),
            "seasons" => t.seasons_of(id).map(|s| json!(s)),
            _ => t.search_for(r["query"].as_str().unwrap(), sort(&r["kind"]), r["year"].as_i64()).map(|f| json!(f.iter().map(|f| f.id).collect::<Vec<_>>())),
        }.map_err(|e| e.words()));
        strip(format!("{} {id}{}", r["what"], r["query"]), r, got);
    }
}

#[test]
fn what_is_kept_lasts_as_long() {
    let (dir, net) = (here("ages"), Pretend::default());
    let store = Store::new(&dir.0);
    let (mut old, mut anew) = (0, 0);
    for a in list(&KEPT["ages"]) {
        let was: Info = serde_json::from_value(a["was"].clone()).unwrap();
        let kind = was.kind.unwrap();
        store.set(&format!("i:{}:{}", if kind == Sort::Movie { "movie" } else { "tv" }, was.id), &was);
        net.0.1.store(a["away"] == true, Relaxed);
        let t = Tmdb::new(net.clone(), Store::new(&dir.0), Some(SHORT.into()), || NOW);
        let n = net.0.0.lock().unwrap().len();
        let got = t.load(&Match { kind, id: was.id, manual: false }).unwrap();
        assert_eq!((json!(got.title), json!(net.0.0.lock().unwrap().len() - n)), (a["title"].clone(), a["asked"].clone()), "{was:?}");
        if fresh(&was, NOW) { old += 1 } else { anew += 1 }
    }
    assert!(old > 5 && anew > 5);
    // A refused key isn't hidden behind what's kept.
    net.0.1.store(false, Relaxed);
    net.0.2.store(401, Relaxed);
    let t = Tmdb::new(net, Store::new(&dir.0), Some(SHORT.into()), || NOW + 30 * 86_400_000);
    assert!(t.load(&Match { kind: Sort::Movie, id: 1, manual: false }).is_err() && !t.check());
    assert_eq!(t.known().status, nimbus_tv_core::tmdb::Status::BadKey);
}

#[test]
fn titles_get_the_same_entry() {
    let m = &KEPT["matched"];
    let files: Vec<_> = list(&m["files"]).iter().map(|f| serde_json::from_value(f.clone()).unwrap()).map(Arc::new).collect();
    let titles = library::build(&files, &HashMap::new(), &Options::default());
    let dir = here("matched");
    let store = Store::new(&dir.0);
    for (k, v) in m["before"].as_object().unwrap() {
        store.set(k, v);
    }
    let t = Arc::new(Tmdb::new(Pretend::default(), Store::new(&dir.0), Some(SHORT.into()), || NOW));
    t.resolve_all(&titles);
    for _ in 0..500 {
        if t.known().matches.len() == titles.len() { break }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    let want = m["matches"].as_object().unwrap();
    assert_eq!(want.len(), titles.len());
    for x in &titles {
        check(&x.id, &want[&x.id], &json!(t.known().matches[&x.id]));
        assert_eq!(t.known().info(x).is_some(), !want[&x.id].is_null(), "{}", x.id);
        let (a, b) = (m["kept"].get(format!("m:{}", x.id)).map(|v| v["m"].clone()), store.get::<Value>(&format!("m:{}", x.id)).map(|v| v["m"].clone()));
        check(&x.id, &json!(a), &json!(b));
    }
    // Chosen by hand, none of them, and off.
    let x = &titles[0];
    t.choose(x, Some(20)).unwrap();
    assert_eq!(t.known().info(x).unwrap().kind, Some(sort_of(x)));
    t.choose(x, None).unwrap();
    assert!(t.known().info(x).is_none() && t.known().matches[&x.id].is_none());
    t.choose(x, Some(20)).unwrap();
    t.moved(&x.id, "new");
    assert_eq!(t.known().matches["new"].as_ref().unwrap().id, 20);
    t.use_key(None);
    assert!(!t.on() && t.known().info(x).is_none());
}

#[test]
fn the_store_keeps_names_apart() {
    let dir = here("store");
    let s = Store::new(&dir.0);
    let long = "x".repeat(300);
    for (i, n) in ["a:b", "a_b", "A:b", "a/../b", "é", "", &long, &format!("{long}y")].iter().enumerate() {
        s.set(n, &i);
    }
    for (i, n) in ["a:b", "a_b", "A:b", "a/../b", "é", "", &long, &format!("{long}y")].iter().enumerate() {
        assert_eq!(s.get::<usize>(n), Some(i), "{n}");
    }
    assert_eq!(std::fs::read_dir(&dir.0).unwrap().count(), 8);
    s.remove("a:b");
    assert!(s.get::<usize>("a:b").is_none() && s.get::<String>("a_b").is_none());
}
