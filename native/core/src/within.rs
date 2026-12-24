//! What a video says about itself when its name doesn't (src/libraryScan.ts and the end of src/mkv.ts): the titles written inside
//! MKV and MP4 files, and which video OpenSubtitles knows by the same fingerprint.
use crate::pattern;
use crate::skips::{inside, parts, whole};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Titles {
    /// The file's own: often "Show - 05", or the film's name.
    pub title: Option<String>,
    pub show: Option<String>,
    pub season: Option<i64>,
    pub episode: Option<i64>,
    pub episode_name: Option<String>,
    pub year: Option<i64>,
}
/// Bytes of the file, from … to. None: it can't be read now.
pub trait Bytes: Fn(u64, u64) -> Option<Vec<u8>> {}
impl<T: Fn(u64, u64) -> Option<Vec<u8>>> Bytes for T {}

const HEAD: u64 = 256 << 10;
const MOST: u64 = 8 << 20;

fn words(b: &[u8]) -> Option<String> {
    Some(String::from_utf8_lossy(b).trim_end_matches('\0').trim().to_string()).filter(|s| !s.is_empty())
}
fn small(s: &str) -> Option<i64> {
    pattern!(r"^[0-9]{1,4}$").is_match(s).then(|| s.parse().ok()).flatten()
}

/// None: it couldn't be read. What it doesn't say is left out.
pub fn titles(name: &str, size: u64, read: impl Bytes) -> Option<Titles> {
    if pattern!(r"(?i)\.(mkv|webm|mka)$").is_match(name) { mkv(size, read) } else if pattern!(r"(?i)\.(mp4|m4v|mov)$").is_match(name) { mp4(size, read) } else { Some(Titles::default()) }
}

fn tags(b: &[u8], out: &mut Titles) {
    for (_, at, n) in parts(b).filter(|p| p.0 == 0x7373) {
        let tag = inside(b, at, n);
        let (mut level, mut said) = (50, std::collections::HashMap::new());
        for (id, at, n) in parts(tag) {
            let d = inside(tag, at, n);
            let get = |k: u64| parts(d).find(|p| p.0 == k).map(|p| inside(d, p.1, p.2));
            match id {
                0x63c0 => level = get(0x68ca).map_or(level, whole),
                0x67c8 => if let (Some(k), Some(v)) = (get(0x45a3).and_then(words), get(0x4487).and_then(words)) { said.insert(k.to_uppercase(), v); },
                _ => {}
            }
        }
        let get = |k: &str| said.get(k).cloned();
        let put = |to: &mut Option<String>, v: Option<String>| if to.is_none() { *to = v };
        let num = |to: &mut Option<i64>, v: Option<String>| if to.is_none() { *to = v.and_then(|v| small(&v)) };
        if level >= 70 { put(&mut out.show, get("TITLE")) } else if level == 60 { num(&mut out.season, get("PART_NUMBER")) } else {
            num(&mut out.episode, get("PART_NUMBER"));
            if out.show.is_some() { put(&mut out.episode_name, get("TITLE")) }
            num(&mut out.year, get("DATE_RELEASED").map(|d| d.chars().take(4).collect()));
            // Some tools put the show on the episode's tag.
            put(&mut out.show, get("SHOW").or_else(|| get("COLLECTION")));
            if out.show.is_none() { put(&mut out.title, get("TITLE")) }
        }
    }
}
fn mkv(size: u64, read: impl Bytes) -> Option<Titles> {
    let start = read(0, size.min(HEAD))?;
    let mut out = Titles::default();
    let find = || -> Option<usize> {
        let head = parts(&start).next().filter(|p| p.0 == 0x1a45_dfa3)?;
        let from = head.1.checked_add(usize::try_from(head.2).ok()?)?;
        let (_, segment, _) = parts(start.get(from..)?).next().filter(|p| p.0 == 0x1853_8067)?;
        Some(from + segment)
    };
    let Some(from) = find() else { return Some(out) };
    let Some(rest) = start.get(from..) else { return Some(out) };
    // A part of the segment, from its place in it: also one that goes on after what's here.
    let whole_part = |at: u64, id: u64| -> Option<Vec<u8>> {
        let at = (from as u64).checked_add(at).filter(|a| *a < size)?;
        let b = read(at, size.min(at + 16))?;
        let (_, n, long) = parts(&b).next().filter(|p| p.0 == id)?;
        read(at + n as u64, size.min((at + n as u64).saturating_add(long.min(1 << 20))))
    };
    let (mut later, mut done, mut before) = (vec![], false, 0u64);
    for (id, at, n) in parts(rest) {
        let mut b = inside(rest, at, n);
        let more;
        if [0x1549_a966, 0x1254_c367].contains(&id) && (b.len() as u64) < n {
            more = whole_part(before, id).unwrap_or_default();
            b = &more;
        }
        match id {
            0x1549_a966 => if let Some(p) = parts(b).find(|p| p.0 == 0x7ba9) { out.title = words(inside(b, p.1, p.2)) },
            0x1254_c367 => { tags(b, &mut out); done = true }
            0x114d_9b74 => for (_, at, n) in parts(b).filter(|p| p.0 == 0x4dbb) {
                let one = inside(b, at, n);
                let get = |k: u64| parts(one).find(|p| p.0 == k).map(|p| whole(inside(one, p.1, p.2)));
                if get(0x53ab) == Some(0x1254_c367) { later.extend(get(0x53ac)) }
            },
            // The film itself starts.
            0x1f43_b675 => break,
            _ => {}
        }
        before = (at as u64).saturating_add(n);
    }
    if !done { for at in later { if let Some(b) = whole_part(at, 0x1254_c367) { tags(&b, &mut out) } } }
    Some(out)
}

/// Boxes: their kind, and where what's in them starts and ends.
fn boxes(b: &[u8], from: usize, to: usize) -> impl Iterator<Item = (&[u8], usize, usize)> {
    let mut at = from;
    std::iter::from_fn(move || {
        let h = b.get(at..at + 8).filter(|_| at + 8 <= to)?;
        let n = u32::from_be_bytes(h[..4].try_into().ok()?) as usize;
        if n < 8 || at + n > to { return None }
        let was = at;
        at += n;
        Some((&h[4..], was + 8, was + n))
    })
}
fn mp4(size: u64, read: impl Bytes) -> Option<Titles> {
    let mut out = Titles::default();
    // The list can be before or after the film.
    let (mut at, mut list) = (0u64, None);
    for _ in 0..64 {
        if at + 8 > size { break }
        let h = read(at, size.min(at + 16))?;
        if h.len() < 8 { break }
        let (mut n, mut head) = (u64::from(u32::from_be_bytes([h[0], h[1], h[2], h[3]])), 8);
        if n == 1 && h.len() >= 16 { (n, head) = (u64::from_be_bytes(h[8..16].try_into().unwrap_or_default()), 16) } else if n == 0 { n = size - at }
        if n < head { break }
        if &h[4..8] == b"moov" { list = Some((at + head, (n - head).min(MOST))); break }
        let Some(next) = at.checked_add(n) else { break };
        at = next;
    }
    let Some((from, n)) = list else { return Some(out) };
    let b = read(from, size.min(from.saturating_add(n)))?;
    let data = |d: usize, e: usize| boxes(&b, d, e).filter(|x| x.0 == b"data" && x.2 - x.1 >= 8).last().map(|x| &b[x.1 + 8..x.2]);
    for (_, d, e) in boxes(&b, 0, b.len()).filter(|x| x.0 == b"udta") {
        for (kind, d, e) in boxes(&b, d, e) {
            if kind == b"meta" {
                // 4 bytes of version and flags first.
                for (_, d, e) in boxes(&b, d + 4, e).filter(|x| x.0 == b"ilst") {
                    for (kind, d, e) in boxes(&b, d, e) {
                        let Some(v) = data(d, e) else { continue };
                        let num = || (!v.is_empty()).then(|| whole(v) as i64);
                        match kind {
                            b"\xa9nam" => out.title = out.title.take().or_else(|| words(v)),
                            b"tvsh" => out.show = out.show.take().or_else(|| words(v)),
                            b"tven" => out.episode_name = out.episode_name.take().or_else(|| words(v)),
                            b"tvsn" => out.season = out.season.or_else(num),
                            b"tves" => out.episode = out.episode.or_else(num),
                            b"\xa9day" => out.year = out.year.or_else(|| small(&words(v)?.chars().take(4).collect::<String>())),
                            _ => {}
                        }
                    }
                }
            } else if kind == b"\xa9nam" && e - d > 4 && out.title.is_none() {
                // As QuickTime writes it: how long, the language, the words.
                out.title = words(&b[d + 4..e]);
            }
        }
    }
    Some(out)
}

/// The video OpenSubtitles knows by this file's numbers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Match {
    pub show: bool,
    pub title: String,
    pub tm: Option<i64>,
    pub season: Option<i64>,
    pub episode: Option<i64>,
    pub episode_name: Option<String>,
    pub year: Option<i64>,
}
/// Only when every subtitle made for these numbers says the same: they can bring up other videos too.
pub fn matched(r: &Value) -> Option<Match> {
    let mut seen: Vec<(String, Match)> = vec![];
    for d in r["data"].as_array().into_iter().flatten() {
        let a = &d["attributes"];
        let f = &a["feature_details"];
        if a["moviehash_match"] != true || !f.is_object() { continue }
        let text = |k: &str| f[k].as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
        let id = |k: &str| f[k].as_i64().filter(|n| *n > 0);
        let show = f["feature_type"].as_str().is_some_and(|t| t.to_lowercase().contains("episode")) || !f["episode_number"].is_null();
        let Some(title) = (if show { text("parent_title").or_else(|| text("title")) } else { text("title").or_else(|| text("movie_name")) }) else { continue };
        let m = if show { Match { show, title, tm: id("parent_tmdb_id"), season: Some(f["season_number"].as_i64().unwrap_or(1)), episode: f["episode_number"].as_i64(), episode_name: text("title"), year: None } }
            else { Match { show, title, tm: id("tmdb_id"), season: None, episode: None, episode_name: None, year: id("year") } };
        let who = m.tm.map_or_else(|| m.title.to_lowercase(), |t| t.to_string());
        let key = format!("{show}:{who}:{:?}:{:?}", m.season, m.episode);
        if !seen.iter().any(|s| s.0 == key) { seen.push((key, m)) }
    }
    if seen.len() == 1 { seen.pop().map(|s| s.1) } else { None }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn el(id: u32, d: &[u8]) -> Vec<u8> {
        let mut out: Vec<u8> = id.to_be_bytes().into_iter().skip_while(|b| *b == 0).collect();
        out.extend((d.len() as u32 | 0x1000_0000).to_be_bytes());
        out.extend(d);
        out
    }
    fn tag(level: u8, all: &[(&str, &str)]) -> Vec<u8> {
        let mut d = el(0x63c0, &el(0x68ca, &[level]));
        for (k, v) in all { d.extend(el(0x67c8, &[el(0x45a3, k.as_bytes()), el(0x4487, v.as_bytes())].concat())) }
        el(0x7373, &d)
    }
    fn file(inner: &[Vec<u8>]) -> Vec<u8> { [el(0x1a45_dfa3, b"x"), el(0x1853_8067, &inner.concat())].concat() }
    fn read(name: &str, b: &[u8]) -> Titles { titles(name, b.len() as u64, |x, y| b.get(x as usize..y as usize).map(<[u8]>::to_vec)).unwrap() }
    fn atom(k: &[u8], d: &[u8]) -> Vec<u8> { [&(d.len() as u32 + 8).to_be_bytes()[..], k, d].concat() }

    #[test]
    fn an_mkv_says_it() {
        let info = |t: &str| el(0x1549_a966, &el(0x7ba9, t.as_bytes()));
        let film = el(0x1f43_b675, &[0; 400_000]);
        assert_eq!(read("a.mkv", &file(&[info("  Arrival  "), film.clone()])), Titles { title: Some("Arrival".into()), ..Default::default() });
        let all = el(0x1254_c367, &[tag(70, &[("TITLE", "Dark")]), tag(60, &[("PART_NUMBER", "2")]), tag(50, &[("title", "Ghosts"), ("PART_NUMBER", "3"), ("DATE_RELEASED", "2019-06-21")])].concat());
        let want = Titles { title: Some("Dark - 03".into()), show: Some("Dark".into()), season: Some(2), episode: Some(3), episode_name: Some("Ghosts".into()), year: Some(2019) };
        assert_eq!(read("a.mkv", &file(&[info("Dark - 03"), all.clone(), film.clone()])), want);
        // At the end, found through the list at the start; the list's own length doesn't change with the number in it.
        let list = |at: u32| el(0x114d_9b74, &el(0x4dbb, &[el(0x53ab, &0x1254_c367u32.to_be_bytes()), el(0x53ac, &at.to_be_bytes())].concat()));
        let at = (list(0).len() + info("Dark - 03").len() + film.len()) as u32;
        assert_eq!(read("a.mkv", &file(&[list(at), info("Dark - 03"), film, all])), want);
        assert_eq!((read("a.mkv", b"nothing like it"), read("a.avi", b"x")), Default::default());
        assert!(titles("a.mkv", 10, |_, _| None).is_none());
    }
    #[test]
    fn an_mp4_says_it() {
        let d = |k: &[u8], v: &[u8]| atom(k, &atom(b"data", &[&[0; 8][..], v].concat()));
        let list = atom(b"ilst", &[d(b"\xa9nam", b"Ghosts"), d(b"tvsh", b"Dark"), d(b"tvsn", &[0, 0, 0, 2]), d(b"tves", &[0, 0, 0, 3]), d(b"\xa9day", b"2019-06-21")].concat());
        let f = [atom(b"ftyp", b"isom"), atom(b"mdat", &[0; 50]), atom(b"moov", &atom(b"udta", &atom(b"meta", &[&[0; 4][..], &list].concat())))].concat();
        assert_eq!(read("a.M4V", &f), Titles { title: Some("Ghosts".into()), show: Some("Dark".into()), season: Some(2), episode: Some(3), episode_name: None, year: Some(2019) });
        let f = atom(b"moov", &atom(b"udta", &atom(b"\xa9nam", b"\0\x0a\x55\xc4Home movie")));
        assert_eq!(read("a.mov", &f).title.as_deref(), Some("Home movie"));
    }
    #[test]
    fn known_by_its_numbers() {
        let one = |hit: bool, f: Value| json!({ "attributes": { "moviehash_match": hit, "feature_details": f } });
        let dark = json!({ "feature_type": "Episode", "parent_title": "Dark", "parent_tmdb_id": 70523, "season_number": 2, "episode_number": 3, "title": "Ghosts" });
        let film = json!({ "feature_type": "Movie", "title": "Arrival", "tmdb_id": 329865, "year": 2016 });
        let m = matched(&json!({ "data": [one(true, dark.clone()), one(true, dark.clone()), one(false, film.clone())] })).unwrap();
        assert_eq!((m.title.as_str(), m.tm, m.season, m.episode), ("Dark", Some(70523), Some(2), Some(3)));
        // Two different answers are none.
        assert!(matched(&json!({ "data": [one(true, dark), one(true, film)] })).is_none());
    }
}
