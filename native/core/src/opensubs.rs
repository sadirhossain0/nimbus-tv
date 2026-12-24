//! Subtitles from OpenSubtitles.com (src/opensubs.ts): looked for by the movie's or episode's number at TMDB, else its name, those
//! made for this very file first. The one that's taken is kept in Telegram with the video, so every device has it from then on.
use crate::app::{lock, Res, Tv};
use crate::info::Sort;
use crate::library::{Kind, Title, Video};
use crate::plain::{act, field, fill, main, Plain};
use crate::store::Store;
use crate::tmdb::Net;
use nimbus_core::ffi::{client, wait, Fail};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

const API: &str = "https://api.opensubtitles.com/api/v1";
const KEY: &str = "nimbustv-os-key";
const SHOWN: usize = 30;
const LANGS: [(&str, &str); 34] = [
    ("en", "English"), ("es", "Spanish"), ("fr", "French"), ("de", "German"), ("it", "Italian"), ("pt-pt", "Portuguese"), ("pt-br", "Portuguese (Brazil)"), ("nl", "Dutch"), ("pl", "Polish"), ("ru", "Russian"),
    ("tr", "Turkish"), ("ar", "Arabic"), ("hi", "Hindi"), ("bn", "Bengali"), ("id", "Indonesian"), ("ja", "Japanese"), ("ko", "Korean"), ("zh-cn", "Chinese (simplified)"), ("zh-tw", "Chinese (traditional)"), ("sv", "Swedish"),
    ("da", "Danish"), ("no", "Norwegian"), ("fi", "Finnish"), ("el", "Greek"), ("he", "Hebrew"), ("ro", "Romanian"), ("hu", "Hungarian"), ("cs", "Czech"), ("uk", "Ukrainian"), ("vi", "Vietnamese"), ("th", "Thai"), ("fa", "Persian"),
    ("ms", "Malay"), ("ta", "Tamil"),
];
const POPULAR: [&str; 10] = ["en", "es", "fr", "de", "pt-br", "ar", "hi", "bn", "id", "tr"];

fn name(lang: &str) -> &str {
    LANGS.iter().find(|l| l.0 == lang).map_or(lang, |l| l.1)
}
/// A language as OpenSubtitles writes it: "eng", "pt_BR", "en-US" and "English" are "en", "pt-br", "en" and "en".
fn lang(of: &str) -> Option<&'static str> {
    let c = of.trim().to_lowercase().replace('_', "-");
    let known = |c: &str| LANGS.iter().find(|l| l.0 == c || l.1.to_lowercase() == c).map(|l| l.0);
    if let Some(l) = known(&c) { return Some(l) }
    if c.starts_with("zh") || c == "chi" { return Some(if ["tw", "hk", "hant"].iter().any(|x| c.contains(x)) { "zh-tw" } else { "zh-cn" }) }
    let three = match c.as_str() {
        "pt" | "por" => "pt-pt", "eng" => "en", "spa" => "es", "fre" | "fra" => "fr", "ger" | "deu" => "de", "ita" => "it", "dut" | "nld" => "nl", "pol" => "pl", "rus" => "ru", "tur" => "tr", "ara" => "ar", "hin" => "hi",
        "ben" | "bangla" => "bn", "ind" => "id", "jpn" => "ja", "kor" => "ko", "swe" => "sv", "dan" => "da", "nor" | "nob" | "nb" => "no", "fin" => "fi", "gre" | "ell" => "el", "heb" => "he", "rum" | "ron" => "ro", "hun" => "hu",
        "cze" | "ces" => "cs", "ukr" => "uk", "vie" => "vi", "tha" => "th", "per" | "fas" => "fa", "may" | "msa" => "ms", "tam" => "ta", _ => "",
    };
    known(three).or_else(|| known(c.split('-').next()?).filter(|_| c.contains('-')))
}

#[derive(Clone)]
struct Found { file: i64, lang: String, release: String, downloads: i64, hearing: bool, exact: bool, machine: bool, trusted: bool }
#[derive(Default)]
struct Look {
    /// The video they're for.
    key: String,
    langs: Vec<String>,
    every: bool,
    found: Option<Vec<Found>>,
    trouble: String,
    taking: Option<i64>,
    /// An answer to an older question is dropped.
    turn: u64,
}
pub struct Subs {
    net: Box<dyn Net>,
    built_in: Option<String>,
    s: Mutex<Look>,
}
impl Subs {
    pub fn new(net: impl Net + 'static, built_in: Option<String>) -> Subs {
        Subs { net: Box::new(net), built_in: built_in.filter(|k| !k.trim().is_empty()), s: Mutex::default() }
    }
}
pub fn built_in() -> Option<String> {
    option_env!("NIMBUS_OPENSUBTITLES_KEY").map(str::to_string)
}
#[derive(Clone, Default, serde::Deserialize)]
#[serde(default)]
pub struct Wish {
    /// Look in this language too, or not any more.
    lang: Option<String>,
    /// All languages to choose from.
    every: Option<bool>,
}

/// The search as it has to be: names in the order of the alphabet, all in small letters, and spaces as "+".
fn query(mut all: Vec<(&str, String)>) -> String {
    all.retain(|a| !a.1.is_empty());
    all.sort();
    all.iter().map(|(k, v)| format!("{k}={}", crate::tmdb::encoded(&v.to_lowercase()))).collect::<Vec<_>>().join("&")
}
/// How OpenSubtitles knows a file: its size and its first and last 64 KB, added up as 64-bit numbers.
fn sum(size: u64, ends: [&[u8]; 2]) -> String {
    let all = ends.iter().flat_map(|b| b.chunks_exact(8)).fold(size, |n, c| n.wrapping_add(u64::from_le_bytes(c.try_into().unwrap_or_default())));
    format!("{all:016x}")
}

impl Tv {
    fn subs_key(&self) -> Option<String> {
        self.device.get::<String>(KEY).filter(|k| !k.is_empty()).or_else(|| self.subs.built_in.clone())
    }
    pub fn subs_there(&self) -> bool {
        self.subs_key().is_some()
    }
    fn subs_ask(&self, path: &str, what: Option<Value>) -> Result<Value, String> {
        let key = self.subs_key().ok_or("Finding subtitles needs an OpenSubtitles key (Settings, Subtitles online).")?;
        let who = concat!("NimbusTV v", env!("CARGO_PKG_VERSION"));
        let body = what.as_ref().map(Value::to_string);
        let (n, text) = self.subs.net.send(if body.is_some() { "POST" } else { "GET" }, &format!("{API}{path}"), &[("api-key", &key), ("user-agent", who), ("accept", "application/json"), ("content-type", "application/json")], body.as_deref())
            .ok_or("OpenSubtitles can't be reached right now. Check the internet connection.")?;
        let v: Value = serde_json::from_str(&text).unwrap_or_default();
        let said = v["message"].as_str().or(v["errors"][0].as_str()).unwrap_or_default().trim().to_string();
        match n {
            200..=299 => Ok(v),
            401 | 403 => Err("OpenSubtitles didn't accept the key. Look at it in Settings, Subtitles online.".into()),
            406 | 429 if said.is_empty() => Err("Too many questions to OpenSubtitles. Try again later.".into()),
            406 | 429 => Err(format!("No downloads left for today. {said}")),
            _ if said.is_empty() => Err(format!("OpenSubtitles answered with an error ({n}).")),
            _ => Err(said),
        }
    }
    /// The languages somebody has used for this title, else English.
    fn subs_langs(&self, t: &Title) -> Vec<String> {
        let shows = self.device.get::<Value>("nimbustv-show-langs").unwrap_or_default();
        let last = self.device.get::<String>("nimbustv-sub-lang").unwrap_or_default();
        let mut all: Vec<String> = vec![];
        for l in [shows[&t.id]["sub"].as_str().unwrap_or_default(), &last, &std::env::var("LANG").unwrap_or_default().split('.').next().unwrap_or_default(), "en"] {
            if let Some(l) = lang(l) { if !all.iter().any(|a| a == l) { all.push(l.into()) } }
        }
        all.truncate(2);
        all
    }
    fn subs_video<'a>(titles: &'a [Title], key: &str) -> Res<(&'a Title, &'a Video, &'a Video)> {
        titles.iter().find_map(|t| t.find(key).map(|(v, m)| (t, v, m))).ok_or_else(|| "This video isn't in your library any more.".into())
    }

    /// What there is for this video. Looked for in the background.
    pub fn subs_page(self: &Arc<Self>, key: &str) -> Res<Value> {
        let titles = self.titles()?;
        let (t, _, _) = Self::subs_video(&titles, key)?;
        let mut s = lock(&self.subs.s);
        if s.key != key {
            *s = Look { key: key.into(), langs: self.subs_langs(t), turn: s.turn, ..Default::default() };
            self.subs_look(&mut s);
        }
        let mut p = Plain::new("Subtitles online");
        p.say("From OpenSubtitles.com. The one you pick is kept with this video, on all your devices.");
        let set = |k: &str, v: Value| { let mut a = json!({ "call": "tvSubsSet" }); a[k] = v; json!({ "ask": a }) };
        let shown: Vec<&str> = if s.every { LANGS.iter().map(|l| l.0).collect() } else { let mut all: Vec<&str> = s.langs.iter().map(String::as_str).collect(); for l in POPULAR { if !all.contains(&l) { all.push(l) } } all };
        p.chips(shown.into_iter().map(|l| { let mut a = act(l, name(l), set("lang", json!(l))); a["on"] = json!(s.langs.iter().any(|x| x == l)); a })
            .chain([act("every", if s.every { "Fewer languages" } else { "More languages" }, set("every", json!(!s.every)))]).collect());
        if !s.trouble.is_empty() {
            p.bad(&s.trouble);
            p.acts(vec![act("again", "Try again", json!({ "ask": { "call": "tvSubsSet" } }))]);
        }
        match &s.found {
            None if s.trouble.is_empty() => p.wait("Searching…"),
            Some(f) if f.is_empty() => p.say(&format!("Nothing found in {}. Try other languages.", s.langs.iter().map(|l| name(l)).collect::<Vec<_>>().join(" or "))),
            f => for r in f.iter().flatten().take(SHOWN) {
                let facts: Vec<String> = [r.exact.then(|| "Made for this file".into()), Some(format!("{} download{}", thousands(r.downloads), if r.downloads == 1 { "" } else { "s" })), r.machine.then(|| "Machine translated".into())].into_iter().flatten().collect();
                let mut take = act("take", if s.taking == Some(r.file) { "Getting it…" } else { "Use" }, json!({ "ask": { "call": "tvSubsTake", "key": s.key, "file": r.file } }));
                if s.taking.is_some() { take["off"] = json!(true) }
                p.line(&r.file.to_string(), &format!("{}{}", name(&r.lang), if r.hearing { " · SDH" } else { "" }), &[&r.release, &facts.join(" · ")], json!({ "acts": [take] }));
            },
        }
        Ok(p.done())
    }
    pub fn subs_set(self: &Arc<Self>, w: Wish) {
        let mut s = lock(&self.subs.s);
        if let Some(e) = w.every { s.every = e; return }
        if let Some(l) = w.lang.as_deref().and_then(lang) {
            if !s.langs.iter().any(|x| x == l) { s.langs.push(l.into()) } else if s.langs.len() > 1 { s.langs.retain(|x| x != l) } else { return }
        }
        self.subs_look(&mut s);
    }
    fn subs_look(self: &Arc<Self>, s: &mut Look) {
        s.turn += 1;
        s.found = None;
        s.trouble.clear();
        let (me, turn, key, langs) = (self.clone(), s.turn, s.key.clone(), s.langs.clone());
        std::thread::spawn(move || {
            // Several languages picked one after the other are one question.
            std::thread::sleep(std::time::Duration::from_millis(350));
            if lock(&me.subs.s).turn != turn { return }
            let got = me.subs_search(&key, &langs);
            let mut s = lock(&me.subs.s);
            if s.turn != turn { return }
            match got { Ok(f) => s.found = Some(f), Err(e) => s.trouble = e }
            drop(s);
            me.stir();
        });
    }
    fn subs_search(&self, key: &str, langs: &[String]) -> Result<Vec<Found>, String> {
        let titles = self.titles().map_err(|e| e.text)?;
        let (t, v, m) = Self::subs_video(&titles, key).map_err(|e| e.text)?;
        let known = self.known().matches.get(&t.id).cloned().flatten();
        let (season, episode) = (m.season.unwrap_or(1), m.episode);
        let film = t.kind == Kind::Movie;
        let mut ask: Vec<(&str, String)> = match &known {
            Some(x) if film && x.kind == Sort::Movie => vec![("tmdb_id", x.id.to_string())],
            Some(x) if !film && x.kind == Sort::Tv && episode.is_some() => vec![("parent_tmdb_id", x.id.to_string())],
            _ => vec![("query", t.name.clone()), ("type", if film { "movie" } else { "episode" }.into()), ("year", t.year.filter(|_| film).map(|y| y.to_string()).unwrap_or_default())],
        };
        let by_id = !ask.iter().any(|a| a.0 == "query");
        if !film { ask.extend([("season_number", season.to_string()), ("episode_number", episode.map(|e| e.to_string()).unwrap_or_default())]) }
        let mut l = langs.to_vec();
        l.sort();
        ask.push(("languages", l.join(",")));
        if let Some(h) = self.file_sum(v) { ask.push(("moviehash", h)) }
        let r = self.subs_ask(&format!("/subtitles?{}", query(ask)), None)?;
        // Files with the same numbers can be other videos.
        let right = |f: &Value| {
            if film { return !by_id || f["tmdb_id"].as_i64() == known.as_ref().map(|k| k.id) }
            f["season_number"].as_i64() == Some(season) && f["episode_number"].as_i64() == episode && (!by_id || f["parent_tmdb_id"].as_i64() == known.as_ref().map(|k| k.id))
        };
        let mut all: Vec<Found> = r["data"].as_array().into_iter().flatten().filter_map(|d| {
            let a = &d["attributes"];
            // In parts for CDs: not for one video.
            if a["nb_cd"].as_i64().unwrap_or(1) > 1 || !a["feature_details"].is_object() || !right(&a["feature_details"]) { return None }
            let f = &a["files"][0];
            let yes = |k: &str| a[k] == true;
            Some(Found {
                file: f["file_id"].as_i64()?, lang: a["language"].as_str().unwrap_or_default().to_lowercase(), release: a["release"].as_str().filter(|r| !r.trim().is_empty()).or(f["file_name"].as_str()).unwrap_or("Subtitles").trim().into(),
                downloads: a["download_count"].as_i64().unwrap_or(0), hearing: yes("hearing_impaired"), exact: yes("moviehash_match"), machine: yes("machine_translated") || yes("ai_translated"), trusted: yes("from_trusted"),
            })
        }).collect();
        // Made for this file, then by people, then the ones most use.
        all.sort_by_key(|f| std::cmp::Reverse((i64::from(f.exact) * 4 + i64::from(!f.machine) * 2 + i64::from(f.trusted), f.downloads)));
        Ok(all)
    }
    /// Which movie or episode this very file is, by its numbers. An error: ask again later.
    pub(crate) fn subs_match(&self, v: &Video) -> Result<Option<crate::within::Match>, String> {
        let Some(h) = self.file_sum(v) else { return Ok(None) };
        Ok(crate::within::matched(&self.subs_ask(&format!("/subtitles?{}", query(vec![("moviehash", h)])), None)?))
    }
    fn file_sum(&self, v: &Video) -> Option<String> {
        const N: u64 = 65_536;
        let size = u64::try_from(v.file.size).ok().filter(|s| *s >= N * 2)?;
        let c = client().ok()?;
        let (a, b) = (wait(c.read(&v.file.key, 0, N)).ok()?, wait(c.read(&v.file.key, size - N, size)).ok()?);
        (a.len() as u64 == N && b.len() as u64 == N).then(|| sum(size, [&a, &b]))
    }
    /// Gets one and keeps it with the video. `subs`: what the player can show now.
    pub fn subs_take(&self, key: &str, file: i64) -> Res<Value> {
        let one = {
            let mut s = lock(&self.subs.s);
            if s.taking.is_some() { return Ok(Value::Null) }
            let one = s.found.iter().flatten().find(|f| f.file == file && s.key == key).cloned().ok_or("Look for subtitles again.")?;
            s.taking = Some(file);
            s.trouble.clear();
            one
        };
        self.stir();
        let got = self.subs_get(key, &one);
        lock(&self.subs.s).taking = None;
        self.stir();
        got
    }
    fn subs_get(&self, key: &str, one: &Found) -> Res<Value> {
        let titles = self.titles()?;
        let (_, v, _) = Self::subs_video(&titles, key)?;
        let d = self.subs_ask("/download", Some(json!({ "file_id": one.file })))?;
        let bytes = d["link"].as_str().and_then(|l| self.subs.net.picture(l)).ok_or("The subtitles couldn't be downloaded. Try again, or pick others.")?;
        let text = String::from_utf8_lossy(&bytes);
        let text = text.trim_start_matches('\u{feff}');
        if text.trim().is_empty() { return Err("That file is empty. Pick another.".into()) }
        let end = if text.starts_with("WEBVTT") { "vtt" } else { "srt" };
        let label = format!("{}{} · OpenSubtitles", name(&one.lang), if one.hearing { " SDH" } else { "" });
        let base = v.file.name.rsplit_once('.').map_or(v.file.name.as_str(), |x| x.0);
        let c = client()?;
        let at = c.cache().join("found");
        std::fs::create_dir_all(&at).map_err(|e| Fail::from(e.to_string()))?;
        let to = crate::adding::small(&c, &at, format!("{base}.{}.opensubtitles.{end}", one.lang), &v.file.folder, text.as_bytes(), json!({ "of": v.id, "k": "sub", "lang": one.lang, "label": label }))?;
        let left = d["remaining"].as_i64().map(|n| format!(" {n} more today.")).unwrap_or_default();
        Ok(json!({ "subs": { "key": to["key"], "name": label }, "say": format!("Subtitles added.{left}") }))
    }

    /// Settings: the key.
    pub fn subs_settings(&self) -> Value {
        let own = self.device.get::<String>(KEY).is_some_and(|k| !k.is_empty());
        let built = self.subs.built_in.is_some();
        let mut p = Plain::new("Subtitles online");
        p.say(if own || built { "While a video plays, open Subtitles and choose “Find subtitles online”: OpenSubtitles.com's subtitles for it, the ones made for your file first. The one you pick is kept with the video, on all your devices." }
            else { "Add a free OpenSubtitles.com key to find subtitles for any movie or episode while it plays." });
        p.say(if own { "Your own key is used." } else if built { "This app has a key already. Your own only matters if that one is busy or at its limit." } else { "" });
        let mut key = field("subsKey", "OpenSubtitles key", "");
        key["secret"] = json!(true);
        let mut set = act("key", if own { "Change the key" } else { "Use my own key" }, fill("OpenSubtitles key", "At opensubtitles.com: sign in, then Profile, API consumers, New consumer.", "Save", vec![key], json!({ "call": "tvSubsKey" })));
        if !built && !own { set = main(set) }
        let mut acts = vec![set];
        if own { acts.push(act("remove", "Remove my key", json!({ "ask": { "call": "tvSubsKey", "subsKey": "" } }))) }
        p.acts(acts);
        p.say("OpenSubtitles sees which movie or episode you look up and a fingerprint of the video file (to find subtitles made for it), never the file itself. Downloads are limited per day.");
        p.done()
    }
    pub fn subs_use_key(&self, key: &str) {
        set_key(&self.device, key);
        *lock(&self.subs.s) = Look::default();
        self.stir();
    }
}
fn set_key(device: &Store, key: &str) {
    if key.trim().is_empty() { device.remove(KEY) } else { device.set(KEY, &key.trim()) }
}
fn thousands(n: i64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 { out.push(',') }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn languages_and_questions() {
        assert_eq!(["eng", "pt_BR", "en-US", "Bangla", "zh-Hant", "por", "und", ""].map(lang), [Some("en"), Some("pt-br"), Some("en"), Some("bn"), Some("zh-tw"), Some("pt-pt"), None, None]);
        assert_eq!(query(vec![("query", "The Long Tide".into()), ("languages", "en,es".into()), ("year", String::new())]), "languages=en%2Ces&query=the+long+tide");
        assert_eq!((thousands(7), thousands(1234), thousands(1_234_567)), ("7".into(), "1,234".into(), "1,234,567".into()));
    }
    #[test]
    fn a_file_in_a_number() {
        let (mut a, b) = (vec![0u8; 65_536], vec![1u8; 65_536]);
        a[0] = 5;
        // 8192 times 0x0101010101010101, and 5 and the size.
        assert_eq!(sum(200_000, [&a, &b]), format!("{:016x}", 0x0101_0101_0101_0101u64.wrapping_mul(8192).wrapping_add(200_005)));
    }
}
