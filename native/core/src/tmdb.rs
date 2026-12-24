//! Movie and show info from TMDB (src/tmdb.ts): posters, stories, ratings, cast, episode names. An overlay: titles keep their
//! own ids and names. What was looked up is kept on this device; a match fixed by hand goes with the title, for every device.
//! "This product uses the TMDB API but is not endorsed or certified by TMDB."
use crate::info::{clean_query, pick_match, year_of, Air, Collection, Found, Info, Match, Person, Sort, Trailer};
use crate::library::{Cat, Kind, Title};
use crate::sort::{Ask, Season};
use crate::store::Store;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, PoisonError, RwLock, RwLockReadGuard};

const DAY: i64 = 86_400_000;
const INFO_V: i64 = 5;
/// Their next episode's date can change.
const AIRING: [&str; 4] = ["Returning Series", "In Production", "Planned", "Pilot"];
const CREW: [&str; 5] = ["Director", "Screenplay", "Writer", "Novel", "Story"];
pub const KEY: &str = "nimbustv-tmdb-key";
pub const OFF: &str = "nimbustv-tmdb-off";

/// The way to TMDB.
pub trait Net: Send + Sync {
    /// The answer's status and text. None: no connection.
    fn get(&self, url: &str, headers: &[(&str, &str)]) -> Option<(u16, String)>;
    fn picture(&self, _url: &str) -> Option<Vec<u8>> {
        None
    }
    /// The same with more to say, for others than TMDB.
    fn send(&self, _method: &str, _url: &str, _headers: &[(&str, &str)], _body: Option<&str>) -> Option<(u16, String)> {
        None
    }
}
pub struct Web;
impl Net for Web {
    fn get(&self, url: &str, headers: &[(&str, &str)]) -> Option<(u16, String)> {
        nimbus_core::web::ask("GET", url, headers, None)
    }
    fn picture(&self, url: &str) -> Option<Vec<u8>> {
        nimbus_core::web::fetch(url)
    }
    fn send(&self, method: &str, url: &str, headers: &[(&str, &str)], body: Option<&str>) -> Option<(u16, String)> {
        nimbus_core::web::ask(method, url, headers, body)
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    /// Without a key, or switched off.
    #[default]
    Off,
    Ok,
    BadKey,
    Offline,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trouble {
    BadKey,
    Offline,
    /// TMDB's own number for it.
    Refused(u16),
}
impl Trouble {
    pub fn words(self) -> String {
        match self {
            Trouble::BadKey => "TMDB didn't accept the key".into(),
            Trouble::Offline => "TMDB can't be reached. Check the internet connection.".into(),
            Trouble::Refused(n) => format!("TMDB {n}"),
        }
    }
}
type Res<T> = Result<T, Trouble>;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Episode {
    pub e: i64,
    pub name: String,
    pub overview: String,
    pub still: Option<String>,
    pub runtime: Option<f64>,
}
/// What's known now.
#[derive(Default)]
pub struct Known {
    /// None: looked for, and nothing sure enough.
    pub matches: HashMap<String, Option<Match>>,
    info: HashMap<(Sort, i64), Info>,
    seasons: HashMap<(i64, i64), Vec<Episode>>,
    pub status: Status,
    pub version: u64,
}
impl Known {
    /// Switched off, or the key was refused: only the app's own pictures and names.
    pub fn info(&self, t: &Title) -> Option<&Info> {
        if matches!(self.status, Status::Off | Status::BadKey) {
            return None;
        }
        self.any(t)
    }
    /// For kids' ratings, which count also then.
    pub fn any(&self, t: &Title) -> Option<&Info> {
        let m = self.matches.get(&t.id)?.as_ref()?;
        self.info.get(&(m.kind, m.id))
    }
    pub fn season(&self, show: i64, n: i64) -> Option<&[Episode]> {
        self.seasons.get(&(show, n)).map(Vec::as_slice)
    }
}

pub struct Tmdb {
    net: Box<dyn Net>,
    cache: Store,
    key: Mutex<String>,
    known: RwLock<Known>,
    busy: Mutex<HashSet<String>>,
    clock: fn() -> i64,
}

fn text(v: &Value) -> Option<String> {
    v.as_str().filter(|s| !s.is_empty()).map(str::to_string)
}
fn some(v: &Value) -> Option<f64> {
    v.as_f64().filter(|n| *n != 0.0)
}
fn all(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}
fn number(v: &Value) -> i64 {
    v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)).unwrap_or(0)
}
fn year(v: &Value) -> Option<i64> {
    year_of(v["release_date"].as_str().filter(|s| !s.is_empty()).or(v["first_air_date"].as_str()))
}
fn air(a: &Value) -> Option<Air> {
    Some(Air { date: text(&a["air_date"])?, s: number(&a["season_number"]), e: number(&a["episode_number"]), name: text(&a["name"]).unwrap_or_default(), still: text(&a["still_path"]) })
}
/// Letters, digits and "-_.*" stay, a space is a plus.
pub fn encoded(s: &str) -> String {
    s.bytes().map(|b| match b {
        b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'*' => (b as char).to_string(),
        b' ' => "+".into(),
        _ => format!("%{b:02X}"),
    }).collect()
}
fn path(k: Sort) -> &'static str {
    match k { Sort::Movie => "movie", Sort::Tv => "tv" }
}
pub fn sort_of(t: &Title) -> Sort {
    if t.kind == Kind::Movie { Sort::Movie } else { Sort::Tv }
}

/// The best trailer TMDB lists: an official one first, then any, then a teaser.
fn trailer(d: &Value) -> Option<Trailer> {
    let score = |v: &Value| match v["type"].as_str() { Some("Trailer") => 4, Some("Teaser") => 1, _ => -9 } + if v["official"] == true { 2 } else { 0 } + i32::from(v["iso_639_1"] == "en");
    let day = |v: &Value| v["published_at"].as_str().unwrap_or("undefined").to_string();
    let mut good: Vec<&Value> = all(&d["videos"]["results"]).iter().filter(|v| v["site"] == "YouTube" && crate::pattern!(r"^[\w\-]{6,20}$").is_match(v["key"].as_str().unwrap_or("")) && score(v) > 0).collect();
    good.sort_by(|a, b| score(b).cmp(&score(a)).then_with(|| day(b).cmp(&day(a))));
    good.first().map(|v| Trailer { key: text(&v["key"]).unwrap_or_default(), name: text(&v["name"]).unwrap_or_else(|| "Trailer".into()) })
}
/// Age ratings by country: a show's, or a film's (its cinema release first).
fn ratings(d: &Value) -> Map<String, Value> {
    let mut out = Map::new();
    let trimmed = |v: &Value| v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    for r in all(&d["content_ratings"]["results"]) {
        if let (Some(c), Some(x)) = (r["iso_3166_1"].as_str(), trimmed(&r["rating"])) {
            out.insert(c.into(), x.into());
        }
    }
    for r in all(&d["release_dates"]["results"]) {
        let mut dates: Vec<&Value> = all(&r["release_dates"]).iter().collect();
        dates.sort_by_key(|x| x["type"] != 3);
        if let (Some(c), Some(x)) = (r["iso_3166_1"].as_str(), dates.iter().find_map(|x| trimmed(&x["certification"]))) {
            out.insert(c.into(), x.into());
        }
    }
    out
}
/// Who made it: a film's director and writers, a show's creators. Each once, with all their jobs.
fn makers(kind: Sort, d: &Value) -> Vec<Person> {
    let mut out: Vec<Person> = vec![];
    let mut add = |c: &Value, job: &str| {
        let id = c["id"].as_i64();
        match out.iter_mut().find(|p| p.id == id) {
            Some(p) => {
                let had = p.job.get_or_insert_default();
                if !had.split(", ").any(|j| j == job) {
                    *had += &format!(", {job}");
                }
            }
            None => out.push(Person { id, name: text(&c["name"]).unwrap_or_default(), job: Some(job.into()), photo: text(&c["profile_path"]), character: None }),
        }
    };
    if kind == Sort::Tv {
        all(&d["created_by"]).iter().for_each(|c| add(c, "Creator"));
    }
    for job in CREW {
        for c in all(&d["credits"]["crew"]).iter().filter(|c| c["job"] == job) {
            add(c, if matches!(job, "Screenplay" | "Story") { "Writer" } else { job });
        }
    }
    out.truncate(6);
    out
}
/// TMDB's answer about one movie or show, as it's kept.
pub fn read_info(kind: Sort, id: i64, d: &Value, now: i64) -> Info {
    let tv = kind == Sort::Tv;
    let c = &d["belongs_to_collection"];
    Info {
        kind: Some(kind), id, title: text(&d["title"]).or_else(|| text(&d["name"])).unwrap_or_default(), year: year(d), overview: text(&d["overview"]).unwrap_or_default(),
        rating: (d["vote_count"].as_f64().unwrap_or(0.0) > 20.0).then(|| (d["vote_average"].as_f64().unwrap_or(0.0) * 10.0 + 0.5).floor() / 10.0),
        genres: all(&d["genres"]).iter().filter_map(|g| text(&g["name"])).collect(),
        runtime: some(&d["runtime"]).or_else(|| all(&d["episode_run_time"]).first().and_then(Value::as_f64)),
        poster: text(&d["poster_path"]), backdrop: text(&d["backdrop_path"]), seasons: d["number_of_seasons"].as_i64(),
        cast: all(&d["credits"]["cast"]).iter().take(14).map(|c| Person { id: c["id"].as_i64(), name: text(&c["name"]).unwrap_or_default(), character: text(&c["character"]), photo: text(&c["profile_path"]), job: None }).collect(),
        crew: makers(kind, d),
        collection: c["id"].as_i64().filter(|i| *i != 0).map(|id| Collection { id, name: text(&c["name"]).unwrap_or_default(), poster: text(&c["poster_path"]), backdrop: text(&c["backdrop_path"]) }),
        status: text(&d["status"]).filter(|_| tv), last: air(&d["last_episode_to_air"]).filter(|_| tv), next: air(&d["next_episode_to_air"]).filter(|_| tv),
        eps: tv.then(|| all(&d["seasons"]).iter().map(|s| (number(&s["season_number"]), number(&s["episode_count"]))).collect()),
        certs: Some(ratings(d)), trailer: trailer(d), at: now, v: INFO_V,
    }
}
/// Kept a week; shows still airing a day, or until their next episode's date has come.
pub fn fresh(i: &Info, now: i64) -> bool {
    let tv = i.kind == Some(Sort::Tv);
    if i.v != INFO_V || (tv && i.eps.is_none()) {
        return false;
    }
    let age = now - i.at;
    if tv && i.status.as_deref().is_some_and(|s| AIRING.contains(&s)) {
        let today = crate::info::local_day(now).format("%Y-%m-%d").to_string();
        return age < DAY && i.next.as_ref().is_none_or(|n| n.date > today);
    }
    age < 7 * DAY
}

/// A film of someone's, or in a collection.
fn credit(c: &Value, kind: &str, role: Option<String>) -> Value {
    json!({ "type": kind, "id": c["id"], "title": text(&c["title"]).or_else(|| text(&c["name"])), "year": year(c), "poster": text(&c["poster_path"]), "backdrop": text(&c["backdrop_path"]), "role": role, "votes": number(&c["vote_count"]) })
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Tmdb {
    /// `key`: a 32-character key or the long "read access token". None: it's off.
    pub fn new(net: impl Net + 'static, cache: Store, key: Option<String>, clock: fn() -> i64) -> Tmdb {
        let t = Tmdb { net: Box::new(net), cache, key: Mutex::default(), known: RwLock::default(), busy: Mutex::default(), clock };
        t.use_key(key);
        t
    }
    pub fn use_key(&self, key: Option<String>) {
        let key = key.map(|k| k.trim().to_string()).unwrap_or_default();
        self.change(|k| {
            k.status = if key.is_empty() { Status::Off } else { Status::Ok };
            k.matches.clear();
        });
        *lock(&self.key) = key;
    }
    pub fn on(&self) -> bool {
        !lock(&self.key).is_empty()
    }
    pub fn known(&self) -> RwLockReadGuard<'_, Known> {
        self.known.read().unwrap_or_else(PoisonError::into_inner)
    }
    fn change(&self, f: impl FnOnce(&mut Known)) {
        let mut k = self.known.write().unwrap_or_else(PoisonError::into_inner);
        f(&mut k);
        k.version += 1;
    }

    fn api(&self, path: &str, params: &[(&str, String)]) -> Res<Value> {
        let key = lock(&self.key).clone();
        let short = key.len() == 32 && key.bytes().all(|b| b.is_ascii_hexdigit());
        let mut url = format!("https://api.themoviedb.org/3{path}?");
        for (k, v) in params.iter().filter(|p| !p.1.is_empty()) {
            url += &format!("{k}={}&", encoded(v));
        }
        url += "language=en-US";
        let bearer = format!("Bearer {key}");
        let mut headers = vec![("accept", "application/json")];
        if short { url += &format!("&api_key={key}") } else { headers.push(("Authorization", &bearer)) }
        let (status, body) = self.net.get(&url, &headers).ok_or(Trouble::Offline)?;
        match status {
            200..=299 => serde_json::from_str(&body).map_err(|_| Trouble::Refused(status)),
            401 => {
                self.change(|k| k.status = Status::BadKey);
                Err(Trouble::BadKey)
            }
            n => Err(Trouble::Refused(n)),
        }
    }
    /// A poster, a scene or a face: "w342/abc.jpg".
    pub fn picture(&self, path: &str) -> Option<Vec<u8>> {
        self.net.picture(&format!("https://image.tmdb.org/t/p/{path}"))
    }
    /// Whether TMDB accepts the key.
    pub fn check(&self) -> bool {
        let ok = self.api("/configuration", &[]).is_ok();
        if ok {
            self.change(|k| k.status = Status::Ok);
        }
        ok
    }

    pub fn search_for(&self, query: &str, kind: Sort, year: Option<i64>) -> Res<Vec<Found>> {
        let ask = |year: Option<i64>| -> Res<Vec<Found>> {
            let d = self.api(&format!("/search/{}", path(kind)), &[("query", clean_query(query)), ("include_adult", "false".into()),
                (if kind == Sort::Movie { "year" } else { "first_air_date_year" }, year.map(|y| y.to_string()).unwrap_or_default())])?;
            Ok(all(&d["results"]).iter().filter_map(|r| serde_json::from_value(r.clone()).ok()).collect())
        };
        let found = ask(year)?;
        if found.is_empty() && year.is_some() { ask(None) } else { Ok(found) }
    }

    /// Kept for a week. When it can't be looked up again, the older copy is used rather than nothing; but a refused key isn't
    /// hidden behind it.
    fn kept(&self, name: &str, ask: impl FnOnce() -> Res<Value>) -> Res<Value> {
        let now = (self.clock)();
        let hit: Option<Value> = self.cache.get(name);
        if let Some(h) = hit.as_ref().filter(|h| now - number(&h["at"]) < 7 * DAY) {
            return Ok(h.clone());
        }
        match ask() {
            Ok(mut v) => {
                v["at"] = now.into();
                self.cache.set(name, &v);
                Ok(v)
            }
            Err(e) if e != Trouble::BadKey => hit.ok_or(e),
            Err(e) => Err(e),
        }
    }
    pub fn load(&self, m: &Match) -> Res<Info> {
        let now = (self.clock)();
        let name = format!("i:{}:{}", path(m.kind), m.id);
        let hit = self.known().info.get(&(m.kind, m.id)).cloned().or_else(|| self.cache.get::<Info>(&name));
        if let Some(h) = hit.as_ref().filter(|h| fresh(h, now)) {
            return Ok(h.clone());
        }
        let more = if m.kind == Sort::Movie { "credits,release_dates,videos" } else { "credits,content_ratings,videos" };
        match self.api(&format!("/{}/{}", path(m.kind), m.id), &[("append_to_response", more.into())]) {
            Ok(d) => {
                let i = read_info(m.kind, m.id, &d, now);
                self.cache.set(&name, &i);
                Ok(i)
            }
            Err(e) if e != Trouble::BadKey => hit.ok_or(e),
            Err(e) => Err(e),
        }
    }
    /// A film collection: its name, story, pictures and `parts` in release order, those without a date last.
    pub fn collection(&self, id: i64) -> Res<Value> {
        self.kept(&format!("c:{id}"), || {
            let d = self.api(&format!("/collection/{id}"), &[])?;
            let mut parts: Vec<Value> = all(&d["parts"]).iter().filter(|p| p["adult"] != true).map(|p| {
                let mut c = credit(p, "movie", None);
                c["date"] = json!(text(&p["release_date"]));
                c
            }).collect();
            parts.sort_by_key(|p| p["date"].as_str().unwrap_or("9999").to_string());
            Ok(json!({ "id": id, "name": d["name"], "overview": text(&d["overview"]).unwrap_or_default(), "poster": text(&d["poster_path"]), "backdrop": text(&d["backdrop_path"]), "parts": parts }))
        })
    }
    /// Someone, and what they're known for.
    pub fn person(&self, id: i64) -> Res<Value> {
        self.kept(&format!("p:{id}"), || {
            let d = self.api(&format!("/person/{id}"), &[("append_to_response", "combined_credits".into())])?;
            let mut out: Vec<Value> = vec![];
            let mut add = |c: &Value, role: Option<String>| {
                let Some(kind) = c["media_type"].as_str().filter(|k| matches!(*k, "movie" | "tv")) else { return };
                // Talk shows, award shows and the news list everyone; real roles stay.
                if kind == "tv" && all(&c["genre_ids"]).iter().any(|g| *g == 10767 || *g == 10763) {
                    return;
                }
                match out.iter_mut().find(|p| p["type"] == kind && p["id"] == c["id"]) {
                    None => out.push(credit(c, kind, role)),
                    Some(p) => if let Some(r) = role {
                        match p["role"].as_str() {
                            Some(had) if had.contains(&r) => {}
                            Some(had) => p["role"] = format!("{had}, {r}").into(),
                            None => p["role"] = r.into(),
                        }
                    },
                }
            };
            all(&d["combined_credits"]["cast"]).iter().for_each(|c| add(c, text(&c["character"])));
            for c in all(&d["combined_credits"]["crew"]) {
                if let Some(job) = c["job"].as_str().filter(|j| CREW.contains(j) || *j == "Creator") {
                    add(c, Some(if job == "Screenplay" { "Writer" } else { job }.into()));
                }
            }
            out.sort_by_key(|c| std::cmp::Reverse(number(&c["votes"])));
            Ok(json!({ "id": id, "name": d["name"], "photo": text(&d["profile_path"]), "bio": text(&d["biography"]).unwrap_or_default(), "known": text(&d["known_for_department"]),
                "born": text(&d["birthday"]), "died": text(&d["deathday"]), "place": text(&d["place_of_birth"]), "credits": out }))
        })
    }
    /// Names, stories and pictures of a season's episodes.
    pub fn episodes(&self, show: i64, n: i64) -> Res<Vec<Episode>> {
        if let Some(e) = self.known().season(show, n) {
            return Ok(e.to_vec());
        }
        let v = self.kept(&format!("s:{show}:{n}"), || {
            let d = self.api(&format!("/tv/{show}/season/{n}"), &[])?;
            Ok(json!({ "eps": all(&d["episodes"]).iter().map(|e| Episode { e: number(&e["episode_number"]), name: text(&e["name"]).unwrap_or_default(), overview: text(&e["overview"]).unwrap_or_default(), still: text(&e["still_path"]), runtime: some(&e["runtime"]) }).collect::<Vec<_>>() }))
        })?;
        let eps: Vec<Episode> = serde_json::from_value(v["eps"].clone()).unwrap_or_default();
        self.change(|k| { k.seasons.insert((show, n), eps.clone()); });
        Ok(eps)
    }
    pub fn seasons_of(&self, show: i64) -> Res<Vec<Season>> {
        let v = self.kept(&format!("ss:{show}"), || {
            let d = self.api(&format!("/tv/{show}"), &[])?;
            Ok(json!({ "list": all(&d["seasons"]).iter().map(|s| json!({ "n": number(&s["season_number"]), "name": text(&s["name"]).unwrap_or_default(), "episodes": number(&s["episode_count"]) })).collect::<Vec<_>>() }))
        })?;
        Ok(all(&v["list"]).iter().map(|s| Season { n: number(&s["n"]), name: text(&s["name"]).unwrap_or_default(), episodes: number(&s["episodes"]) }).collect())
    }

    fn put(&self, id: &str, m: Option<Match>, info: Option<Info>) {
        self.change(|k| {
            k.matches.insert(id.into(), m);
            if let Some(i) = info {
                k.info.insert((i.kind.unwrap_or(Sort::Movie), i.id), i);
            }
        });
    }
    fn settled(&self, t: &Title) -> bool {
        let k = self.known();
        k.matches.get(&t.id).is_some_and(|m| m.as_ref().is_none_or(|m| k.info.contains_key(&(m.kind, m.id))))
    }
    /// Finds (or loads) a title's entry and its info. One it isn't sure of is left for the person.
    pub fn resolve(&self, t: &Title) {
        if !self.on() || self.settled(t) || !lock(&self.busy).insert(t.id.clone()) {
            return;
        }
        let done = self.matched(t).and_then(|m| {
            let info = m.as_ref().map(|m| self.load(m)).transpose()?;
            self.put(&t.id, m, info);
            Ok(())
        });
        match done {
            Ok(()) => if self.known().status == Status::Offline { self.change(|k| k.status = Status::Ok) },
            Err(Trouble::Offline) => if self.known().status == Status::Ok { self.change(|k| k.status = Status::Offline) },
            Err(_) => {}
        }
        lock(&self.busy).remove(&t.id);
    }
    fn matched(&self, t: &Title) -> Res<Option<Match>> {
        // Fixed by hand: with any of its videos.
        let by_hand = t.all().find_map(|v| crate::versions::details(&v.file)?.get("tm")?.as_i64().filter(|i| *i != 0));
        if let Some(id) = by_hand {
            return Ok(Some(Match { kind: sort_of(t), id, manual: true }));
        }
        let now = (self.clock)();
        let mut nothing = false;
        // Under its id, else under one its copies had before they were grouped.
        for id in t.ids() {
            let Some(c) = self.cache.get::<Value>(&format!("m:{id}")) else { continue };
            match serde_json::from_value::<Match>(c["m"].clone()) {
                Ok(m) => return Ok(Some(m)),
                Err(_) => nothing |= now - number(&c["at"]) < 7 * DAY,
            }
        }
        if nothing {
            return Ok(None);
        }
        let m = if t.cat == Cat::Unsorted { None } else {
            let found = self.search_for(&t.name, sort_of(t), t.year)?;
            pick_match(&found, &clean_query(&t.name), t.year, t.cat == Cat::Anime).filter(|p| p.confident).map(|p| Match { kind: sort_of(t), id: p.result.id, manual: false })
        };
        self.cache.set(&format!("m:{}", t.id), &json!({ "m": m, "at": now }));
        Ok(m)
    }
    /// The person's own choice, once it's stored with the title. None: it isn't any of them.
    pub fn choose(&self, t: &Title, id: Option<i64>) -> Res<()> {
        let m = id.map(|id| Match { kind: sort_of(t), id, manual: true });
        self.cache.set(&format!("m:{}", t.id), &json!({ "m": m, "at": (self.clock)() }));
        let info = m.as_ref().map(|m| self.load(m)).transpose()?;
        self.put(&t.id, m, info);
        Ok(())
    }
    /// A movie's id changed (the copy it was known by was removed): its match goes with it.
    pub fn moved(&self, from: &str, to: &str) {
        let (a, b) = (format!("m:{from}"), format!("m:{to}"));
        if from == to {
            return;
        }
        if let (Some(m), None) = (self.cache.get::<Value>(&a), self.cache.get::<Value>(&b)) {
            self.cache.set(&b, &m);
        }
        self.change(|k| if let (Some(m), None) = (k.matches.get(from).cloned(), k.matches.get(to)) { k.matches.insert(to.into(), m); });
    }
    /// Looks up every title in the background, a few at a time.
    pub fn resolve_all(self: &Arc<Self>, titles: &[Title]) {
        self.each(titles.iter().filter(|t| !self.settled(t)).cloned().collect(), |me, t| me.resolve(t));
    }
    /// Shows still airing: their latest and next episode again when it's due, also when the app has been open for days.
    pub fn refresh_airing(self: &Arc<Self>, titles: &[Title]) {
        let now = (self.clock)();
        let due = |t: &&Title| t.kind == Kind::Show && self.known().any(t).is_some_and(|i| i.kind == Some(Sort::Tv) && !fresh(i, now));
        self.each(titles.iter().filter(due).cloned().collect(), |me, t| {
            let m = me.known().matches.get(&t.id).cloned().flatten();
            if let Some((m, i)) = m.and_then(|m| me.load(&m).ok().map(|i| (m, i))) {
                me.put(&t.id, Some(m), Some(i));
            }
        });
    }
    fn each(self: &Arc<Self>, list: Vec<Title>, f: fn(&Tmdb, &Title)) {
        if !self.on() || list.is_empty() {
            return;
        }
        let list = Arc::new(Mutex::new(list.into_iter().rev().collect::<Vec<_>>()));
        for _ in 0..3 {
            let (me, list) = (self.clone(), list.clone());
            std::thread::spawn(move || loop {
                let Some(t) = lock(&list).pop() else { return };
                f(&me, &t);
                // Every other one would fail the same way.
                if matches!(me.known().status, Status::Off | Status::BadKey) {
                    return;
                }
            });
        }
    }
}

impl Ask for Tmdb {
    fn search(&self, query: &str, kind: Sort, year: Option<i64>) -> Result<Vec<Found>, String> {
        self.search_for(query, kind, year).map_err(Trouble::words)
    }
    fn seasons(&self, show: i64) -> Option<Vec<Season>> {
        self.seasons_of(show).ok()
    }
}
