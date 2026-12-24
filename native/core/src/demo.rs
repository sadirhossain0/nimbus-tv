//! A made-up library with its movie info and pictures, for the tests and for walks through the apps. Never in what people install.
use crate::app::now;
use crate::people::{my_list_meta, pin_hash, Profile, Profiles, MAIN};
use nimbus_core::client::Client;
use nimbus_core::config::App;
use nimbus_core::demo::{made, Made, NIMBUS, SHARED};
use nimbus_core::meta::Meta;
use serde_json::{json, Value};
use std::path::Path;

/// The one film they all are, eight minutes of it.
const FILM: &[u8] = include_bytes!("../demo/film.mp4");
const LONG: f64 = 480.0;

struct Entry {
    id: i64,
    pic: &'static str,
    name: &'static str,
    /// The first day out.
    date: &'static str,
    genres: &'static [&'static str],
    rating: f64,
    /// Minutes of a movie or an episode.
    long: i64,
    /// The US age rating.
    age: &'static str,
    story: &'static str,
    cast: &'static [i64],
    maker: i64,
    /// Episodes in each season; empty for a movie.
    seasons: &'static [i64],
    anime: bool,
}
const fn film(id: i64, pic: &'static str, name: &'static str, date: &'static str, genres: &'static [&'static str], rating: f64, long: i64, age: &'static str, cast: &'static [i64], maker: i64, story: &'static str) -> Entry {
    Entry { id, pic, name, date, genres, rating, long, age, story, cast, maker, seasons: &[], anime: false }
}
const PEOPLE: [(i64, &str); 9] = [
    (901, "Mara Ellison"), (902, "Theo Varga"), (903, "Ines Calloway"), (904, "Jonah Reyes"), (905, "Priya Nand"), (906, "Oskar Lind"), (907, "Lena Hartwig"), (908, "Sam Okoro"), (909, "Yuki Tanabe"),
];
const COLLECTION: i64 = 700;
static ALL: [Entry; 13] = [
    film(101, "glass", "Glass Harbor", "2021-09-17", &["Drama", "Mystery"], 7.9, 128, "PG-13", &[901, 902, 903], 906, "A harbor pilot comes home to find the lighthouse dark and the town pretending it never was lit. Every ship that night left a different story behind."),
    film(102, "lantern", "Lantern Road", "2023-03-10", &["Thriller", "Crime"], 7.4, 112, "R", &[904, 905], 907, "Two strangers share a ride through one long night, and only one of them knows where the road ends."),
    film(103, "tide", "The Long Tide", "2019-06-21", &["Adventure", "Drama"], 8.1, 139, "PG-13", &[902, 905, 908], 906, "A family sails north to scatter a letter that was never sent."),
    film(104, "slack", "The Long Tide: Slack Water", "2022-07-08", &["Adventure", "Drama"], 7.6, 131, "PG-13", &[902, 905, 908], 906, "Three years on, the same boat, a smaller crew, and an answer to the letter."),
    film(105, "shift", "Night Shift", "2024-10-04", &["Comedy", "Drama"], 7.2, 97, "PG-13", &[908, 903], 907, "The last night at an all-night diner, one customer at a time."),
    film(106, "paper", "Paper Planets", "2020-11-20", &["Animation", "Family"], 8.3, 88, "G", &[909, 901], 909, "A girl folds a new solar system out of old maps, and one morning it starts to turn."),
    film(107, "orbit", "A Quiet Orbit", "2025-02-14", &["Science Fiction", "Drama"], 7.8, 121, "PG", &[903, 906], 907, "Alone on a relay station, a technician answers a call that left Earth forty years ago."),
    film(108, "copper", "Copper Valley", "2022-05-06", &["Western", "Drama"], 7.0, 118, "R", &[904, 901], 906, "When the mine closes, the town's only sheriff has one season to find it a new reason to stay."),
    Entry { seasons: &[6, 5], ..film(201, "lights", "Harbor Lights", "2024-01-12", &["Drama", "Mystery"], 8.4, 47, "TV-14", &[901, 904, 907], 907, "In a small port town, the keeper of the lights keeps everyone's secrets as well.") },
    Entry { seasons: &[4], ..film(202, "north", "Northbound", "2023-09-08", &["Adventure"], 7.7, 52, "TV-PG", &[905, 906], 906, "Four friends, one old van and a bet about how far the road really goes.") },
    Entry { seasons: &[3], ..film(203, "fern", "Fern & Frost", "2022-04-02", &["Family", "Animation"], 8.0, 24, "TV-Y", &[909, 908], 909, "Two forest spirits share one tree and can't agree on the weather.") },
    Entry { seasons: &[12], anime: true, ..film(204, "moon", "Moon Courier", "2023-04-07", &["Animation", "Adventure"], 8.6, 24, "TV-PG", &[909], 909, "The only post office on the moon has one courier, one bicycle and a great many letters.") },
    Entry { seasons: &[4], anime: true, ..film(205, "fox", "Fox Letters", "2021-10-01", &["Animation", "Mystery"], 8.2, 24, "TV-14", &[909, 903], 909, "A letter writer for hire finds that some of her clients cast no shadow.") },
];
const EPISODES: [&str; 12] = ["Low Tide", "The Keeper", "Salt and Smoke", "What the Fog Took", "Two Bells", "The Far Side of the Bay", "Return Post", "Undertow", "First Light", "A Borrowed Coat", "The Longest Night", "Home Port"];

fn day(from_now: i64) -> String {
    (chrono::Local::now().date_naive() + chrono::Days::new(400) - chrono::Days::new((400 - from_now) as u64)).format("%Y-%m-%d").to_string()
}
fn person(id: i64) -> &'static str {
    PEOPLE.iter().find(|p| p.0 == id).map_or("", |p| p.1)
}
impl Entry {
    fn show(&self) -> bool {
        !self.seasons.is_empty()
    }
    fn poster(&self) -> String {
        format!("/{}.jpg", self.pic)
    }
    fn wide(&self) -> String {
        format!("/{}-wide.jpg", self.pic)
    }
    /// In a list of results.
    fn short(&self) -> Value {
        json!({
            "id": self.id, if self.show() { "name" } else { "title" }: self.name, if self.show() { "first_air_date" } else { "release_date" }: self.date, "overview": self.story, "poster_path": self.poster(), "backdrop_path": self.wide(),
            "vote_count": 900, "vote_average": self.rating, "genre_ids": if self.anime { vec![16] } else { vec![] }, "original_language": if self.anime { "ja" } else { "en" }, "origin_country": if self.anime { ["JP"] } else { ["US"] },
            "media_type": if self.show() { "tv" } else { "movie" },
        })
    }
    fn whole(&self) -> Value {
        let mut v = self.short();
        let maker = json!({ "id": self.maker, "name": person(self.maker), "job": "Director" });
        let more = json!({
            "genres": self.genres.iter().map(|g| json!({ "name": g })).collect::<Vec<_>>(), "runtime": self.long, "episode_run_time": [self.long],
            "credits": { "cast": self.cast.iter().enumerate().map(|(i, c)| json!({ "id": c, "name": person(*c), "character": (["Wren", "Callum", "Odette"][i % 3]) })).collect::<Vec<_>>(), "crew": if self.show() { json!([]) } else { json!([maker]) } },
            "created_by": if self.show() { json!([maker]) } else { json!([]) },
            "release_dates": { "results": [{ "iso_3166_1": "US", "release_dates": [{ "type": 3, "certification": self.age }] }] }, "content_ratings": { "results": [{ "iso_3166_1": "US", "rating": self.age }] },
            "videos": { "results": if self.id < 200 { json!([{ "site": "YouTube", "key": "demo-trailer", "type": "Trailer", "official": true, "name": "Official trailer" }]) } else { json!([]) } },
        });
        v.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        if matches!(self.id, 103 | 104) {
            v["belongs_to_collection"] = json!({ "id": COLLECTION, "name": "The Long Tide Collection", "poster_path": "/tide.jpg", "backdrop_path": "/tide-wide.jpg" });
        }
        if self.show() {
            let last = self.seasons.len() as i64;
            v["seasons"] = self.seasons.iter().enumerate().map(|(i, n)| json!({ "season_number": i + 1, "name": format!("Season {}", i + 1), "episode_count": n })).collect();
            v["number_of_seasons"] = last.into();
            v["status"] = json!(match self.id { 201 | 204 => "Returning Series", _ => "Ended" });
            let air = |s: i64, e: i64, d: String| json!({ "season_number": s, "episode_number": e, "air_date": d, "name": EPISODES[(e as usize - 1) % 12] });
            match self.id {
                // A new one every week.
                201 => { v["last_episode_to_air"] = air(2, 4, day(-3)); v["next_episode_to_air"] = air(2, 5, day(4)); }
                204 => v["last_episode_to_air"] = air(1, 12, "2023-06-23".into()),
                _ => v["last_episode_to_air"] = air(last, self.seasons[last as usize - 1], self.date.into()),
            }
        }
        v
    }
}

/// Made-up subtitles for everything: three of them, one made for the file.
pub struct Subs;
impl crate::tmdb::Net for Subs {
    fn get(&self, _: &str, _: &[(&str, &str)]) -> Option<(u16, String)> {
        None
    }
    fn send(&self, _: &str, url: &str, _: &[(&str, &str)], _: Option<&str>) -> Option<(u16, String)> {
        std::thread::sleep(std::time::Duration::from_millis(400));
        let Some(q) = url.split_once("/subtitles?") else { return Some((200, json!({ "link": "https://example.com/one.srt", "remaining": 98 }).to_string())) };
        let get = |k: &str| q.1.split('&').find_map(|p| p.strip_prefix(k)?.strip_prefix('=')).and_then(|v| v.parse::<i64>().ok());
        // Nobody knows the made-up film by its numbers.
        if !q.1.contains("languages=") { return Some((200, json!({ "data": [] }).to_string())) }
        let langs = q.1.split("languages=").nth(1)?.split('&').next()?.replace("%2C", ",");
        let one = |n: i64, lang: &str, release: &str, exact: bool, machine: bool, used: i64| json!({ "attributes": { "language": lang, "release": release, "download_count": used, "moviehash_match": exact, "ai_translated": machine, "hearing_impaired": n == 2,
            "feature_details": { "tmdb_id": get("tmdb_id"), "parent_tmdb_id": get("parent_tmdb_id"), "season_number": get("season_number"), "episode_number": get("episode_number") }, "files": [{ "file_id": n }] } });
        let mut all = vec![];
        for (i, l) in langs.split(',').enumerate().filter(|l| l.1 != "fr") {
            let n = i as i64 * 10;
            all.extend([one(n + 1, l, "1080p.WEB.H264-DEMO", false, true, 91_200), one(n + 2, l, "1080p.BluRay.x264-DEMO", false, false, 48_210), one(n + 3, l, "1080p.WEB.H264-DEMO", i == 0, false, 1_204)]);
        }
        Some((200, json!({ "data": all }).to_string()))
    }
    fn picture(&self, _: &str) -> Option<Vec<u8>> {
        Some((0..120).map(|i| format!("{}\n00:{:02}:{:02},000 --> 00:{:02}:{:02},500\nFound online, line {}.\n\n", i + 1, i * 4 / 60, i * 4 % 60, (i * 4 + 3) / 60, (i * 4 + 3) % 60, i + 1)).collect::<String>().into_bytes())
    }
}
/// A made-up Trakt: the code is approved a moment later, one movie was watched there, and two titles are on the watchlist.
#[derive(Default)]
pub struct Trakt(std::sync::Mutex<(u32, Vec<i64>)>);
/// What Trakt was told, for the tests.
pub static TOLD: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(vec![]);
impl crate::tmdb::Net for Trakt {
    fn get(&self, _: &str, _: &[(&str, &str)]) -> Option<(u16, String)> {
        None
    }
    fn send(&self, method: &str, url: &str, _: &[(&str, &str)], body: Option<&str>) -> Option<(u16, String)> {
        let mut s = crate::app::lock(&self.0);
        let path = url.split_once(".tv")?.1;
        if method == "POST" && !path.starts_with("/oauth") { crate::app::lock(&TOLD).push(format!("{path} {}", body?)) }
        let show = |id: i64| json!({ if id > 200 { "show" } else { "movie" }: { "ids": { "tmdb": id } } });
        if s.1.is_empty() { s.1 = vec![107, 203] }
        let v = match path {
            "/oauth/device/code" => json!({ "device_code": "demo", "user_code": "7F3K92QA", "verification_url": "https://trakt.tv/activate", "expires_in": 600, "interval": 1 }),
            "/oauth/device/token" => { s.0 += 1; if s.0 % 6 != 0 { return Some((400, String::new())) } json!({ "access_token": "demo", "refresh_token": "demo", "expires_in": 7_776_000 }) }
            "/users/settings" => json!({ "user": { "name": "Alex", "username": "alex" } }),
            "/sync/watched/movies" => json!([{ "last_watched_at": "2026-02-01T20:00:00.000Z", "movie": { "ids": { "tmdb": 108 } } }]),
            "/sync/watched/shows" => json!([]),
            "/sync/watchlist/movies" => s.1.iter().filter(|i| **i < 200).map(|i| show(*i)).collect(),
            "/sync/watchlist/shows" => s.1.iter().filter(|i| **i > 200).map(|i| show(*i)).collect(),
            "/sync/watchlist" | "/sync/watchlist/remove" => {
                let b: Value = serde_json::from_str(body?).ok()?;
                let id = ["movies", "shows"].iter().find_map(|k| b[k][0]["ids"]["tmdb"].as_i64())?;
                s.1.retain(|i| *i != id);
                if path == "/sync/watchlist" { s.1.push(id) }
                json!({})
            }
            _ => json!({}),
        };
        Some((200, v.to_string()))
    }
}

/// The made-up answers of TMDB.
pub struct Net;
impl crate::tmdb::Net for Net {
    fn get(&self, url: &str, _: &[(&str, &str)]) -> Option<(u16, String)> {
        let (path, params) = url.split_once("/3/")?.1.split_once('?')?;
        let parts: Vec<&str> = path.split('/').collect();
        let id = |i: usize| parts.get(i).and_then(|p| p.parse::<i64>().ok());
        let one = |i: i64| ALL.iter().find(|e| e.id == i);
        let v = match (parts[0], parts.get(1).copied()) {
            ("configuration", _) => json!({}),
            ("search", kind) => {
                let q = params.split('&').find_map(|p| p.strip_prefix("query=")).unwrap_or_default().replace('+', " ").replace("%26", "&");
                let q = crate::find::plain(&q);
                json!({ "results": ALL.iter().filter(|e| e.show() == (kind == Some("tv")) && !q.is_empty() && crate::find::plain(e.name).contains(&q)).map(Entry::short).collect::<Vec<_>>() })
            }
            ("collection", _) => json!({ "id": COLLECTION, "name": "The Long Tide Collection", "overview": "One boat, one family and the sea between them.", "poster_path": "/tide.jpg", "backdrop_path": "/tide-wide.jpg", "parts": [
                one(103)?.short(), one(104)?.short(), { "id": 199, "title": "The Long Tide: Landfall", "release_date": day(200), "overview": "The last crossing." }] }),
            ("person", _) => {
                let who = id(1)?;
                let mut credits: Vec<Value> = ALL.iter().filter(|e| e.cast.contains(&who)).map(|e| { let mut c = e.short(); c["character"] = "Wren".into(); c }).collect();
                credits.push(json!({ "id": 301, "media_type": "movie", "title": "The Winter Ferry", "release_date": "2017-12-01", "character": "Captain Aldous", "vote_count": 400, "overview": "The last boat before the ice." }));
                json!({ "id": who, "name": person(who), "biography": format!("{} started on a small stage by the sea and never quite left it.", person(who)), "known_for_department": "Acting", "birthday": "1984-05-12", "place_of_birth": "Porto, Portugal", "combined_credits": { "cast": credits, "crew": [] } })
            }
            ("tv", _) if parts.get(2) == Some(&"season") => {
                let (e, s) = (one(id(1)?)?, id(3)?);
                let n = *e.seasons.get(s as usize - 1)?;
                json!({ "episodes": (1..=n).map(|i| json!({ "episode_number": i, "name": EPISODES[(i as usize - 1) % 12], "overview": "A small thing goes missing, and half the town already knows where it is.", "runtime": e.long, "still_path": e.wide() })).collect::<Vec<_>>() })
            }
            ("movie" | "tv", _) => match one(id(1)?) { Some(e) => e.whole(), None => return Some((404, "{}".into())) },
            _ => return Some((404, "{}".into())),
        };
        Some((200, v.to_string()))
    }
    fn picture(&self, url: &str) -> Option<Vec<u8>> {
        macro_rules! pictures {
            ($($n:literal)*) => { match url.rsplit('/').next()? {
                $(concat!($n, ".jpg") => include_bytes!(concat!("../demo/", $n, ".jpg")).to_vec(), concat!($n, "-wide.jpg") => include_bytes!(concat!("../demo/", $n, "-wide.jpg")).to_vec(),)*
                _ => return None,
            } };
        }
        Some(pictures!("glass" "lantern" "tide" "slack" "shift" "paper" "orbit" "copper" "lights" "north" "fern" "moon" "fox"))
    }
}

/// The library, the oldest first.
fn library() -> Vec<Made> {
    let now = now();
    let file = |folder: &str, name: &str, more: Value| {
        let mut meta: Meta = nimbus_core::client::upload_details(name, folder, "").meta;
        meta.extend(more.as_object().cloned().unwrap_or_default());
        Made { name: name.into(), bytes: FILM.to_vec(), meta, picture: None, video: Some((1920, 1080, LONG)) }
    };
    let hour = 3_600_000;
    // Where the first profile was left: seconds, length, and when.
    let left = |t: f64, ago: i64| json!({ "wp": [t, LONG, now - ago * hour] });
    let mut out = vec![
        file("/Movies/Copper Valley (2022)", "Copper.Valley.2022.1080p.BluRay.x264.mp4", json!({})),
        file("/Movies/Lantern Road (2023)", "Lantern.Road.2023.1080p.WEB-DL.DDP5.1.H.264.mp4", left(LONG, 60)),
        file("/Movies/The Long Tide (2019)", "The.Long.Tide.2019.2160p.BluRay.HDR.x264.mp4", left(LONG, 30)),
        file("/Movies/The Long Tide Slack Water (2022)", "The.Long.Tide.Slack.Water.2022.1080p.WEB-DL.mp4", json!({})),
        file("/Movies/Paper Planets (2020)", "Paper Planets (2020).mp4", json!({})),
        file("/Movies/Night Shift (2024)", "Night.Shift.2024.1080p.WEB.H264.mp4", json!({})),
        file("/Movies/A Quiet Orbit (2025)", "A.Quiet.Orbit.2025.2160p.WEB-DL.Atmos.mp4", json!({})),
        file("/Movies/Glass Harbor (2021)", "Glass.Harbor.2021.1080p.WEB-DL.H.264.mp4", json!({})),
        file("/Movies/Glass Harbor (2021)", "Glass.Harbor.2021.2160p.BluRay.HDR.DTS-HD.7.1.mp4", left(204.0, 2)),
    ];
    let show = |out: &mut Vec<Made>, root: &str, name: &str, s: i64, eps: std::ops::RangeInclusive<i64>, seen: i64| {
        for e in eps {
            let mut more = if e <= seen { left(LONG, 100 - e) } else { json!({}) };
            // Its intro and credits were found.
            if name == "Northbound" { more["md"] = json!({ "sk": { "v": 1, "n": 3, "i": [15, 60], "ib": "ep", "c": [420, 480], "cb": "ep" } }) }
            out.push(file(&format!("{root}/{name}/Season {s}"), &format!("{} S{s:02}E{e:02} 1080p WEB-DL.mp4", name.replace(" & ", " and ")), more));
        }
    };
    show(&mut out, "/TV Series", "Northbound", 1, 1..=4, 0);
    show(&mut out, "/TV Series", "Fern & Frost", 1, 1..=3, 1);
    show(&mut out, "/Anime", "Fox Letters", 1, 1..=4, 4);
    show(&mut out, "/Anime", "Moon Courier", 1, 1..=10, 2);
    show(&mut out, "/TV Series", "Harbor Lights", 1, 1..=6, 6);
    show(&mut out, "/TV Series", "Harbor Lights", 2, 1..=3, 1);
    out.push(Made { bytes: b"1\n00:00:01,000 --> 00:03:40,000\nThe lake is quiet this early.\n\n2\n00:03:41,000 --> 00:07:40,000\nBirds in the distance\n".to_vec(), video: None, ..file("/Movies/Glass Harbor (2021)", "Glass.Harbor.2021.2160p.BluRay.HDR.DTS-HD.7.1.en.srt", json!({})) });
    out.extend([
        // One that files itself, one to say yes to, and one nobody could know.
        file("/Downloads", "Harbor.Lights.S02E04.1080p.WEB-DL.x265.mp4", json!({ "hn": "Harbor watchers · New episodes" })),
        file("/Downloads", "Sea Glass Summer 2018.mp4", json!({})), file("/Downloads", "VID_20260812_181502.mp4", json!({})),
    ]);
    let kid = Profile { id: "kids0001".into(), n: "Kids".into(), a: 5, kid: Some(1), ..Default::default() };
    let second = Profile { id: "maya0001".into(), n: "Maya".into(), a: 2, pin: Some(pin_hash("maya0001", "1234")), ..Default::default() };
    let all = Profiles { list: vec![Profile { id: MAIN.into(), n: "Alex".into(), ..Default::default() }, second, kid], ..Default::default() };
    let list = |m: Meta| Made { meta: m, ..Default::default() };
    out.extend(all.meta(now - 9 * hour).ok().map(list));
    out.extend(my_list_meta(MAIN, &["s:fox letters", "s:northbound"].map(crate::lists::hash), now - 8 * hour).ok().flatten().map(list));
    out
}
/// What Nimbus stored, and what's in the chats: some of it is here already.
fn chats() -> Vec<(i64, Option<i32>, Made)> {
    let film = |folder: &str, name: &str, more: Value| {
        let mut meta: Meta = nimbus_core::client::upload_details(name, folder, "").meta;
        meta.extend(more.as_object().cloned().unwrap_or_default());
        Made { name: name.into(), bytes: FILM.to_vec(), meta, picture: None, video: Some((1920, 1080, LONG)) }
    };
    let mut out: Vec<_> = ["S01E01 Salt Air", "S01E02 The Ferry", "S01E10 Home Water"].iter().map(|n| (NIMBUS, None, film("/Shows/Tide Lines", &format!("Tide Lines {n}.mp4"), json!({})))).collect();
    out.extend([
        (NIMBUS, None, film("/Films", "Winter.Harbor.2019.1080p.mp4", json!({}))), (NIMBUS, None, film("/Films", "Night.Shift.2024.1080p.WEB.H264.mp4", json!({}))),
        (NIMBUS, None, film("/Films", "Thrown away.mp4", json!({ "x": 1 }))), (NIMBUS, None, Made { bytes: b"Milk".to_vec(), video: None, ..film("/", "Shopping.txt", json!({})) }),
        (103, None, film("/", "The.Glass.Kite.2020.1080p.WEB.mp4", json!({}))), (103, None, film("/", "Sunday.Trains.2017.720p.mp4", json!({}))), (103, None, film("/", "N-4294968973.mp4", json!({}))),
        (103, None, Made { bytes: b"Popcorn".to_vec(), video: None, ..film("/", "Club rules.txt", json!({})) }),
    ]);
    // What Sam shares: a film that's here too, one that isn't, and a show. Sam's own place in it doesn't come along.
    let shared = |n: i64, m: Made| { let mut m = m; m.meta.insert("so".into(), json!(format!("main:{n}"))); m.meta.insert("wp".into(), json!([200, 480, 1])); (SHARED, None, m) };
    out.push((SHARED, None, Made { meta: [("v", json!(1)), ("k", json!("about")), ("p", json!("/")), ("o", json!("Sam")), ("n", json!("Sam's library")), ("at", json!(1))].into_iter().map(|(k, v)| (k.into(), v)).collect(), ..Default::default() }));
    out.extend([shared(50, film("/Movies/Night Shift (2024)", "Night.Shift.2024.2160p.WEB-DL.H264.mp4", json!({ "md": { "id": "sam1" } }))), shared(51, film("/Movies/The Paper Lighthouse (2021)", "The.Paper.Lighthouse.2021.1080p.WEB-DL.mp4", json!({ "md": { "id": "sam2" } })))]);
    out.push(shared(52, Made { bytes: b"1\n00:00:01,000 --> 00:03:40,000\nThe lamp was out again.\n".to_vec(), video: None, ..film("/Movies/The Paper Lighthouse (2021)", "The.Paper.Lighthouse.2021.en.srt", json!({ "as": { "of": "sam2", "k": "sub", "lang": "en", "label": "English" } })) }));
    out.extend((1..4).map(|e| shared(60 + e, film("/TV Series/Cloud Ferry/Season 1", &format!("Cloud Ferry S01E{e:02} 1080p.mp4"), json!({ "md": { "id": format!("ferry{e}") } })))));
    out.extend((1..4).map(|e| (104, Some(10), film("/", &format!("Rain.Walkers.S01E{e:02}.1080p.mp4"), json!({})))));
    out
}
pub fn client(signed_in: bool, cache: &Path) -> Client {
    made(App::Tv, signed_in, cache, library(), chats())
}
/// A year of evenings, so that "Your year" has something to show.
pub fn year(titles: &[crate::library::Title], mut log: crate::lists::WatchLog) -> crate::lists::WatchLog {
    let (day, now) = (86_400_000, now());
    for back in (0..300).filter(|d| d % 3 == 0 || d % 7 < 2) {
        let Some(t) = titles.get((back * 7 % 11) as usize % titles.len().max(1)) else { break };
        for (i, v) in t.videos.iter().take(1 + (back % 3) as usize).enumerate() {
            let at = now - back * day + i as i64 * 1_500_000;
            log.add(crate::lists::Watched { id: &crate::lists::key(t), name: &t.name, kind: t.kind, ep: &crate::lists::hash(&v.id), secs: 1500 + (back * 37 % 60) * 60, at });
        }
    }
    log
}
