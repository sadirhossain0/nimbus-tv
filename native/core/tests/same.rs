//! The same answers as the web app's own code (native/same/make.ts wrote them down).
use nimbus_tv_core::{find, info::{self, Found, Info}, js, library::{self, File, Options, Progress, Title}, lists, names, sort, versions};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap, HashSet};

fn answers() -> Value {
    serde_json::from_str(include_str!("same.json")).unwrap()
}
fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}
/// 5 and 5.0 are the same number.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => (a.as_f64().unwrap() - b.as_f64().unwrap()).abs() < 1e-9,
        (Value::Array(a), Value::Array(b)) => a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b)),
        (Value::Object(a), Value::Object(b)) => a.len() == b.len() && a.iter().all(|(k, a)| b.get(k).is_some_and(|b| same(a, b))),
        _ => a == b,
    }
}
#[track_caller]
fn all(what: &str, pairs: impl IntoIterator<Item = (String, Value, Value)>) {
    let (mut n, mut wrong) = (0, 0);
    for (of, want, got) in pairs {
        n += 1;
        if !same(&want, &got) {
            wrong += 1;
            if wrong <= 12 {
                println!("{what}: {of}\n  want {want}\n  got  {got}");
            }
        }
    }
    assert!(n > 0 && wrong == 0, "{what}: {wrong} of {n} differ");
}

#[test]
fn names_are_read_the_same() {
    let a = answers();
    let year = a["thisYear"].as_i64().unwrap();
    all("name", list(&a["names"]).iter().map(|x| {
        let n = x["n"].as_str().unwrap();
        (n.into(), x["p"].clone(), json!(names::parse_in(n, year)))
    }));
    all("about a name", list(&a["names"]).iter().map(|x| {
        let n = x["n"].as_str().unwrap();
        let f: File = serde_json::from_value(json!({ "key": "k", "src": "main", "name": n, "size": 1_000_000_000, "mime": "", "category": "video", "folder": "/", "date": 0, "fav": false, "tags": [], "parts": [], "partCount": 1, "missing": [] })).unwrap();
        let q = versions::quality(&f);
        (n.into(), json!([x["tags"], x["se"], x["extra"], x["norm"], x["v"], x["s"]]),
            json!([names::has_release_tags(n), names::has_season_episode(n), versions::is_extra(n), js::norm(n), [json!(q.res), json!(q.codec), json!(q.hdr), json!(q.source), json!(q.ten_bit), json!(q.label)], [versions::score(&f, true), versions::score(&f, false)]]))
    }));
    all("subtitle", list(&a["subs"]).iter().map(|x| (x["n"].to_string(), x["l"].clone(), json!(names::subtitle_language(x["n"].as_str().unwrap())))));
    all("folder", list(&a["folders"]).iter().map(|x| (x["n"].to_string(), x["s"].clone(), json!(names::season_from_folder(x["n"].as_str().unwrap())))));
    all("length", list(&a["lengths"]).iter().map(|x| (x[0].to_string(), x[1].clone(), json!(library::duration(x[0].as_f64().unwrap())))));
}

#[test]
fn names_have_the_same_order() {
    let a = answers();
    let mut mine: Vec<&str> = list(&a["order"]["words"]).iter().map(|w| w.as_str().unwrap()).collect();
    mine.sort_by(|a, b| js::by_name(a, b));
    all("order", list(&a["order"]["sorted"]).iter().zip(&mine).enumerate().map(|(i, (want, got))| (i.to_string(), want.clone(), json!(got))));
}

#[test]
fn libraries_are_the_same() {
    for l in list(&answers()["libraries"]) {
        let files: Vec<File> = serde_json::from_value(l["files"].clone()).unwrap();
        let here: HashMap<String, Progress> = serde_json::from_value(l["here"].clone()).unwrap();
        for a in list(&l["answers"]) {
            let o = &a["o"];
            let options = Options {
                chosen: serde_json::from_value(o["chosen"].clone()).unwrap_or_default(), can_hevc: o["canHevc"] == true, offline: o["offline"] == true,
                kept: serde_json::from_value(o["downloaded"].clone()).ok(), profile: o["profile"].as_str().unwrap_or("main").into(),
            };
            let titles = library::build(&files, &here, &options);
            let keys = |v: &[File]| v.iter().map(|f| f.key.clone()).collect::<Vec<_>>();
            let key = |f: &Option<File>| f.as_ref().map(|f| f.key.clone());
            let mine: Vec<Value> = titles.iter().map(|t| json!({
                "id": t.id, "cat": t.cat, "name": t.name, "year": t.year, "kind": t.kind, "seasons": t.seasons, "added": t.added, "last": t.last_watched, "legacy": t.legacy_ids, "copies": t.copy_ids,
                "videos": t.videos.iter().map(|v| json!({ "key": v.file.key, "ref": v.id, "s": v.season, "e": v.episode, "name": v.name, "p": v.progress.map(|p| json!([p.t, p.d, p.at])), "choice": t.version_key(v), "run": v.runtime(), "copies": v.versions.iter().map(|c| &c.file.key).collect::<Vec<_>>(),
                    "art": [json!(key(&v.art.thumb)), json!(key(&v.art.backdrop)), json!(key(&v.art.fp)), json!(keys(&v.art.trick)), json!(keys(&v.art.subs))], "subs": v.sidecars.iter().map(|s| json!([s.file.key, s.language.lang, s.language.label])).collect::<Vec<_>>() })).collect::<Vec<_>>(),
            })).collect();
            assert_eq!(list(&a["titles"]).len(), mine.len());
            all("title", list(&a["titles"]).iter().zip(mine).map(|(w, m)| (w["id"].to_string(), w.clone(), m)));
            assert_eq!(a["next"], json!(library::continue_watching(&titles, |_| false).iter().map(|(t, v, how)| json!([t.id, v.file.key, how])).collect::<Vec<_>>()));
        }
    }
}

fn read<T: serde::de::DeserializeOwned>(v: &Value) -> T {
    serde_json::from_value(v.clone()).unwrap()
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap()
}

#[test]
fn rows_and_lists_are_the_same() {
    let a = answers();
    let a = &a["rows"];
    let titles = library::build(&read::<Vec<File>>(&a["files"]), &read(&a["here"]), &Options::default());
    let infos: HashMap<String, Info> = read(&a["infos"]);
    let info = |t: &Title| infos.get(&t.id);
    let ids = |l: &[&Title]| l.iter().map(|t| t.id.clone()).collect::<Vec<_>>();
    let (now, today) = (a["now"].as_i64().unwrap(), text(&a["today"]));
    let one = |what: &str, want: &Value, got: Value| all(what, [("all".to_string(), want.clone(), got)]);

    let top = find::top_ten(&titles, now);
    one("top ten", &a["top"], json!([ids(&top.0), top.1]));
    one("new episodes", &a["fresh"], json!(find::new_episodes(&titles, now).iter().map(|(t, v, n)| json!([t.id, v.file.key, n])).collect::<Vec<_>>()));
    one("recent movies", &a["movies"], json!(ids(&find::recent_movies(&titles))));
    one("unwatched", &a["unwatched"], json!(ids(&find::unwatched(&titles))));
    one("added", &a["ago"], json!([0, 1, 2, 9].map(|d| find::added_ago(now - d * 86_400_000, now))));
    one("sources", &a["sources"], json!(find::sources(&titles, |id| format!("share {id}")).iter().map(|s| json!([s.id, s.label, ids(&s.titles)])).collect::<Vec<_>>()));
    all("filter", list(&a["filters"]).iter().map(|x| {
        let f: find::Filters = read(&x[0]);
        (x[0].to_string(), x[1].clone(), json!(ids(&titles.iter().filter(|t| f.fits(t, info(t))).collect::<Vec<_>>())))
    }));
    one("offered", &a["offered"], json!(find::offered(&titles.iter().collect::<Vec<_>>(), info)));
    all("search", list(&a["found"]).iter().map(|x| {
        let q = text(&x[0]);
        (q.into(), json!([x[1], x[2], x[3]]), json!([
            find::titles(&titles, q, info).iter().map(|(t, why)| json!([t.id, why])).collect::<Vec<_>>(),
            find::episodes(&titles, q, |_, v| a["epNames"][&v.file.key].as_str().map(String::from), 12).iter().map(|(t, v, n)| json!([t.id, v.file.key, n])).collect::<Vec<_>>(),
            find::episode_query(q).map(|(s, e, r)| json!({ "season": s, "episode": e, "rest": r })),
        ]))
    }));
    one("genres", &a["genres"], json!(find::genres(&titles, info)));
    let alike = find::Alike::new(&titles, info);
    all("like", list(&a["like"]).iter().map(|x| {
        let t = titles.iter().find(|t| t.id == x[0]).unwrap();
        (t.id.clone(), json!([x[1], x[2], x[3]]), json!([ids(&alike.like(t, 12, false, |_| false)), ids(&alike.like(t, 12, true, |_| false)), ids(&alike.more(t))]))
    }));
    all("because", list(&a["because"]).iter().map(|x| (x[0].to_string(), x[1].clone(), json!(alike.because(x[0].as_u64().unwrap() as usize).iter().map(|(s, l)| json!([s.id, ids(l)])).collect::<Vec<_>>()))));
    let up = info::upcoming(titles.iter().filter(|t| t.kind == library::Kind::Show).filter_map(|t| Some((t, info(t)?))), today);
    one("coming up", &a["up"], json!({
        "out": up.out.iter().map(|e| json!([e.title.id, e.when, e.days, e.have.map(|v| &v.file.key), e.missing])).collect::<Vec<_>>(),
        "soon": up.soon.iter().map(|e| json!([e.title.id, e.when, e.days])).collect::<Vec<_>>(), "returning": ids(&up.returning),
    }));
    all("when", list(&a["when"]).iter().map(|x| (x[0].to_string(), json!([x[1], x[2]]), json!([info::when(text(&x[0]), today), info::days_between(today, text(&x[0]))]))));

    let (allow, block): (HashSet<String>, HashSet<String>) = (read(&a["allow"]), read(&a["block"]));
    let empty = Info::default();
    assert_eq!(list(&a["each"]).len(), titles.len());
    all("a title", list(&a["each"]).iter().zip(&titles).map(|(x, t)| {
        let i = info(t);
        let m = info::missing(t, i.unwrap_or(&empty), today);
        let ages = [6, 10, 13].map(|age| i.and_then(|i| info::rated_for(i, age)));
        (t.id.clone(), x.clone(), json!([
            t.id, m.gaps, m.seasons, m.gaps_text(), m.seasons_text(), info::facts(t, i), versions::badges(&t.all().map(|v| &*v.file).collect::<Vec<_>>()),
            i.map(|i| i.makers()).unwrap_or_default().iter().map(|(l, p)| json!([l, p.iter().map(|p| &p.name).collect::<Vec<_>>()])).collect::<Vec<_>>(),
            ages, info::kids_may(t, i, &allow, &block, 10),
            lists::key(t), lists::keys(t).into_iter().collect::<BTreeSet<_>>(), t.videos.iter().map(info::episodes_in).collect::<Vec<_>>(),
        ]))
    }));

    let channel: lists::Channel = read(&a["channel"]);
    let mut dice = list(&a["dice"]).iter().map(|d| d.as_f64().unwrap());
    let mut at: Option<(String, String)> = None;
    all("channel", list(&a["plays"]).iter().enumerate().map(|(i, want)| {
        let (t, v) = channel.next(&titles, at.as_ref().map(|a| (a.0.as_str(), a.1.as_str())), || dice.next().unwrap()).unwrap();
        at = Some((t.id.clone(), v.id.clone()));
        (i.to_string(), want.clone(), json!([t.id, v.file.key]))
    }));
}

#[test]
fn small_things_are_the_same() {
    let a = answers();
    all("height", list(&a["sizes"]).iter().map(|x| {
        let f: File = read(&json!({ "key": "k", "src": "main", "name": "a.mkv", "size": 1, "mime": "", "category": "video", "folder": "/", "date": 0, "fav": false, "tags": [], "parts": [], "partCount": 1, "missing": [], "media": { "w": x["w"], "h": x["h"] } }));
        (x.to_string(), x["res"].clone(), json!(versions::quality(&f).res))
    }));
    all("double episode", list(&a["doubles"]).iter().map(|x| {
        let f: File = read(&json!({ "key": "k", "src": "main", "name": x["n"], "size": 1, "mime": "", "category": "video", "folder": "/TV Series", "date": 0, "fav": false, "tags": [], "parts": [{ "src": "main", "id": 1, "meta": { "md": { "e": 1 } } }], "partCount": 1, "missing": [] }));
        (x["n"].to_string(), x["e"].clone(), json!(info::episodes_in(&library::build(&[f], &HashMap::new(), &Options::default())[0].videos[0])))
    }));
    all("missing", list(&a["gapped"]).iter().map(|x| {
        let m = info::missing(&library::build(&read::<Vec<File>>(&x["files"]), &HashMap::new(), &Options::default())[0], &read(&x["info"]), text(&a["rows"]["today"]));
        (json!([x["files"].as_array().unwrap().iter().map(|f| &f["name"]).collect::<Vec<_>>(), x["info"]]).to_string(), x["got"].clone(), json!([m.gaps, m.seasons, m.gaps_text(), m.seasons_text()]))
    }));
    let s = &a["small"];
    all("hash", list(&s["hash"]).iter().map(|x| (x[0].to_string(), x[1].clone(), json!(lists::hash(text(&x[0]))))));
    all("query", list(&s["clean"]).iter().map(|x| (x[0].to_string(), x[1].clone(), json!(info::clean_query(text(&x[0]))))));
    all("recent", list(&s["recent"]).iter().map(|x| (x[0].to_string(), x[2].clone(), json!(lists::add_recent(&read::<Vec<String>>(&x[1]), text(&x[0]))))));
    all("channel name", list(&s["channel"]).iter().map(|x| (x[0].to_string(), x[1].clone(), json!(lists::channel_name(&list(&x[0]).iter().map(text).collect::<Vec<_>>())))));
    all("match", list(&a["matches"]).iter().map(|x| {
        let w = &x["want"];
        (x.to_string(), x["got"].clone(), json!(info::pick_match(&read::<Vec<Found>>(&x["res"]), text(&w["name"]), w["year"].as_i64(), w["anime"] == true).map(|p| json!([p.result.id, p.confident, p.score]))))
    }));
}

#[test]
fn watch_time_adds_up_the_same() {
    let a = answers();
    let y = &a["year"];
    let mut log = lists::WatchLog::default();
    for w in list(&y["watched"]) {
        log.add(lists::Watched { id: text(&w["id"]), name: text(&w["name"]), kind: read(&w["kind"]), ep: text(&w["ep"]), secs: w["secs"].as_i64().unwrap(), at: w["at"].as_i64().unwrap() });
    }
    assert!(same(&y["log"], &json!(log)), "the log differs");
    assert_eq!(read::<lists::WatchLog>(&y["log"]), log);
    assert_eq!(y["years"], json!(log.years()));
    all("year", list(&y["of"]).iter().zip([2023, 2024, 2025, 2026]).map(|(want, n)| (n.to_string(), want.clone(), json!(log.summary(n)))));
    all("how long", list(&y["long"]).iter().map(|x| (x[0].to_string(), x[1].clone(), json!(lists::how_long(x[0].as_i64().unwrap())))));
}

struct Tmdb { answers: HashMap<String, Vec<Found>>, seasons: Option<Vec<sort::Season>> }
impl sort::Ask for Tmdb {
    fn search(&self, q: &str, kind: info::Sort, year: Option<i64>) -> Result<Vec<Found>, String> {
        let key = format!("{}:{q}:{}", if kind == info::Sort::Tv { "tv" } else { "movie" }, year.map(|y| y.to_string()).unwrap_or_default());
        Ok(self.answers.get(&key).unwrap_or_else(|| panic!("the web app never asked for {key}")).clone())
    }
    fn seasons(&self, _: i64) -> Option<Vec<sort::Season>> {
        self.seasons.clone()
    }
}

#[test]
fn downloads_are_sorted_the_same() {
    let a = answers();
    let (rows, s) = (&a["rows"], &a["sorting"]);
    let titles = library::build(&read::<Vec<File>>(&rows["files"]), &read(&rows["here"]), &Options::default());
    let known = HashMap::new();
    let with = |on: bool| Tmdb { answers: read(&s["db"]), seasons: on.then(|| read(&s["seasons"])) };
    let (plain, seasons) = (with(false), with(true));
    let video = |key: &str| titles.iter().find_map(|t| t.find(key)).unwrap().0;
    // Not said and "no" are the same.
    let neat = |v: &Value| { let mut v = v.clone(); if let Some(o) = v.as_object_mut() { o.retain(|k, x| !x.is_null() && !(k == "untagged" && x == false)); } v };
    all("guess", list(&s["sorted"]).iter().map(|x| {
        let n = text(&x[0]);
        let how = sort::How { trusted: x[1]["trusted"] == true, need_tmdb: x[1]["needTmdb"] == true };
        let g = sort::identify(n, Some(if x[2] == true { &seasons } else { &plain }), how).unwrap();
        let settled = g.clone().map(|g| sort::settle(sort::Guess { checked: x[5] == true, ..g }, &titles, &known));
        let place = settled.as_ref().map(|g| { let (folder, md) = sort::place(g, &video(text(&x[7])).file, &titles, &known); json!({ "folder": folder, "md": md }) });
        (n.into(), json!([neat(&x[3]), neat(&x[4]), neat(&x[6]), x[8]]), json!([sort::identify(n, None, how).unwrap(), g, settled, place]))
    }));
    let guesses: HashMap<String, Option<sort::Guess>> = list(&s["loose"]).iter().filter_map(|k| Some((text(k).to_string(), s["guesses"].get(text(k))?))).map(|(k, v)| (k, (!v.is_null()).then(|| read(v)))).collect();
    let groups = sort::groups(list(&s["loose"]).iter().map(|k| video(text(k))), &guesses);
    all("groups", [("all".into(), s["groups"].clone(), json!(groups.iter().map(|g| json!([g.key, g.videos.iter().map(|v| &v.file.key).collect::<Vec<_>>()])).collect::<Vec<_>>()))]);
    all("in a group", list(&s["members"]).iter().map(|x| {
        let g = groups.iter().find(|g| g.key == x[0]).unwrap();
        let base = g.guess.unwrap().as_ref().unwrap();
        let mine: Vec<Value> = g.videos.iter().map(|v| { let own = guesses.get(&v.file.key).and_then(Option::as_ref); json!([sort::member(base, v, own, None), sort::member(base, v, own, Some(7))]) }).collect();
        (g.key.clone(), json!(list(&x[1]).iter().map(|p| json!([neat(&p[0]), neat(&p[1])])).collect::<Vec<_>>()), json!(mine))
    }));
    all("left", list(&s["skipped"]).iter().map(|x| (x.to_string(), x[2].clone(), json!(sort::skipped(x[0].as_u64().unwrap() as usize, x[1].as_u64().unwrap() as usize)))));
    all("inbox", list(&s["inbox"]).iter().map(|x| (x[0].to_string(), x[1].clone(), json!(sort::is_inbox(text(&x[0]))))));
}
