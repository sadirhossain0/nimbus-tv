//! Rows and lists worked out from the library: Home's rows (src/homeRows.ts), filters (src/libraryFilters.ts), search
//! (src/search.ts, with the shared app's src/core/finder.ts), and what's like what (src/recommend.ts).
use crate::info::{local_day, newest, Info};
use crate::js::{bare, by_name};
use crate::library::{meta, Cat, Kind, Title, Video};
use crate::pattern;
use crate::versions::quality;
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};

const DAY: i64 = 86_400_000;

/// The profile's most watched titles, and whether that's "this week": videos watched in the last 7 days count first (six episodes
/// beat one film), then the most recent. With fewer than three this week, everything ever watched fills it.
/// Unsorted videos aren't titles yet; they have a row of their own.
pub fn top_ten(titles: &[Title], now: i64) -> (Vec<&Title>, bool) {
    let mut all: Vec<(usize, &Title)> = titles.iter().filter(|t| t.last_watched > 0 && t.cat != Cat::Unsorted).map(|t| (t.videos.iter().filter(|v| v.progress.is_some_and(|p| p.watched() && now - p.at < 7 * DAY)).count(), t)).collect();
    all.sort_by_key(|x| (Reverse(x.0), Reverse(x.1.last_watched)));
    let recent = all.iter().filter(|x| x.0 > 0).count();
    let take = if recent >= 3 { recent } else { all.len() }.min(10);
    (all[..take].iter().map(|x| x.1).collect(), recent >= 3 && (recent >= 10 || recent == all.len()))
}

/// Shows with unwatched episodes added in the last 14 days: the newest of each, and how many. The newest first.
pub fn new_episodes(titles: &[Title], now: i64) -> Vec<(&Title, &Video, usize)> {
    let mut out: Vec<(&Title, &Video, usize)> = titles.iter().filter(|t| t.kind == Kind::Show && t.cat != Cat::Unsorted).filter_map(|t| {
        let fresh: Vec<&Video> = t.videos.iter().filter(|v| now - v.file.date < 14 * DAY && !v.watched()).collect();
        // Only "new" when the show was there before them (a whole season at once is "recently added").
        if fresh.len() == t.videos.len() && t.videos.len() > 3 {
            return None;
        }
        Some((t, fresh.iter().copied().reduce(|a, b| if b.file.date > a.file.date { b } else { a })?, fresh.len()))
    }).collect();
    out.sort_by_key(|x| Reverse(x.1.file.date));
    out
}

/// "added today", "yesterday", "3 days ago"
pub fn added_ago(ms: i64, now: i64) -> String {
    match (local_day(now) - local_day(ms)).num_days() { ..=0 => "added today".into(), 1 => "yesterday".into(), d => format!("{d} days ago") }
}

fn sorted_newest<'a>(titles: &'a [Title], test: impl Fn(&Title) -> bool) -> Vec<&'a Title> {
    let mut out: Vec<&Title> = titles.iter().filter(|t| t.cat != Cat::Unsorted && test(t)).collect();
    out.sort_by_key(|t| newest(t));
    out
}
pub fn recent_movies(titles: &[Title]) -> Vec<&Title> {
    sorted_newest(titles, |t| t.kind == Kind::Movie)
}
/// Nothing of it watched yet.
pub fn unwatched(titles: &[Title]) -> Vec<&Title> {
    sorted_newest(titles, |t| !t.videos.iter().any(Video::watched))
}

/// Where a video came from: an id and what to call it. A shared library is named by whoever knows its owner.
pub fn source_of(v: &Video) -> Option<(String, String)> {
    if v.file.src == "saved" {
        return Some(("saved".into(), "Saved Messages".into()));
    }
    if let Some(id) = v.file.src.strip_prefix("share:").and_then(|s| s.split(':').next()).filter(|s| !s.is_empty()) {
        return Some((format!("share:{id}"), String::new()));
    }
    // "Chat · topic · …"
    let chat = meta(&v.file)?.get("hn")?.as_str()?.split(" · ").next()?.trim();
    (!chat.is_empty()).then(|| (format!("chat:{}", chat.to_lowercase()), chat.into()))
}
pub struct Source<'a> {
    pub id: String,
    pub label: String,
    pub titles: Vec<&'a Title>,
}
/// Where things came from, the biggest first.
pub fn sources<'a>(titles: &'a [Title], share: impl Fn(&str) -> String) -> Vec<Source<'a>> {
    let mut out: Vec<Source> = Vec::new();
    for t in titles {
        let mut seen = HashSet::new();
        for (id, label) in t.videos.iter().filter_map(source_of) {
            if !seen.insert(id.clone()) {
                continue;
            }
            match out.iter_mut().find(|s| s.id == id) {
                Some(s) => s.titles.push(t),
                None => out.push(Source { label: id.strip_prefix("share:").map_or(label, &share), id, titles: vec![t] }),
            }
        }
    }
    out.sort_by_key(|s| Reverse(s.titles.len()));
    out
}

// ---- Filters for Movies, Series and Anime. One is only offered when some title has what it asks about.

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Filters {
    /// 4k, 1080 or 720 (and lower).
    pub quality: Option<String>,
    /// unwatched, progress or watched.
    pub watched: Option<String>,
    /// The first year of a decade.
    pub decade: Option<i64>,
    pub genre: Option<String>,
    pub subs: bool,
    /// From `sources`.
    pub source: Option<String>,
}

/// The sharpest copy of anything in it.
fn sharpness(t: &Title) -> Option<&'static str> {
    match t.all().filter_map(|v| quality(&v.file).res).max()? { 2160.. => Some("4k"), 1080.. => Some("1080"), _ => Some("720") }
}
pub fn watch_state(t: &Title) -> &'static str {
    if t.videos.iter().all(Video::finished) { "watched" } else if t.videos.iter().any(|v| v.started() || v.finished()) { "progress" } else { "unwatched" }
}
fn has_subs(t: &Title) -> bool {
    t.videos.iter().any(|v| !v.sidecars.is_empty() || !v.art.subs.is_empty())
}
/// From the library, else TMDB.
pub fn year(t: &Title, info: Option<&Info>) -> Option<i64> {
    t.year.or(info.and_then(|i| i.year)).filter(|y| *y != 0)
}
impl Filters {
    pub fn count(&self) -> usize {
        [self.quality.is_some(), self.watched.is_some(), self.decade.is_some(), self.genre.is_some(), self.subs, self.source.is_some()].iter().filter(|x| **x).count()
    }
    pub fn fits(&self, t: &Title, info: Option<&Info>) -> bool {
        self.quality.as_deref().is_none_or(|q| sharpness(t) == Some(q))
            && self.watched.as_deref().is_none_or(|w| watch_state(t) == w)
            && self.decade.is_none_or(|d| year(t, info).is_some_and(|y| y / 10 * 10 == d))
            && self.genre.as_ref().is_none_or(|g| info.is_some_and(|i| i.genres.contains(g)))
            && (!self.subs || has_subs(t))
            && self.source.as_ref().is_none_or(|s| t.videos.iter().filter_map(source_of).any(|x| x.0 == *s))
    }
}
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Offered {
    pub quality: Vec<&'static str>,
    pub watched: Vec<&'static str>,
    pub decades: Vec<i64>,
    pub genres: Vec<String>,
    /// none, some or all of the titles have subtitles.
    pub subs: &'static str,
}
pub fn offered<'a>(list: &[&'a Title], info: impl Fn(&Title) -> Option<&'a Info>) -> Offered {
    let of = |all: [&'static str; 3], have: HashSet<&str>| all.into_iter().filter(|x| have.contains(x)).collect();
    let (mut decades, mut genres) = (Vec::new(), Vec::new());
    for t in list {
        decades.extend(year(t, info(t)).map(|y| y / 10 * 10));
        genres.extend(info(t).into_iter().flat_map(|i| i.genres.iter().cloned()));
    }
    decades.sort_unstable_by(|a, b| b.cmp(a));
    decades.dedup();
    genres.sort_by(|a, b| by_name(a, b));
    genres.dedup();
    let subs = list.iter().filter(|t| has_subs(t)).count();
    Offered {
        quality: of(["4k", "1080", "720"], list.iter().filter_map(|t| sharpness(t)).collect()), watched: of(["unwatched", "progress", "watched"], list.iter().map(|t| watch_state(t)).collect()),
        decades, genres, subs: if subs == 0 { "none" } else if subs == list.len() { "all" } else { "some" },
    }
}

// ---- Search.

/// Letters and digits in lower case, without accents, with single spaces.
pub fn plain(s: &str) -> String {
    pattern!(r"[^\p{L}\p{N}]+").replace_all(&bare(&s.to_lowercase()), " ").trim().to_string()
}
/// One letter missing, extra, changed or two swapped ("setings", "udpate").
fn nearly(a: &[char], b: &[char]) -> bool {
    if a == b {
        return true;
    }
    if a.len().abs_diff(b.len()) > 1 {
        return false;
    }
    let i = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let from = |s: &[char], i: usize| s.get(i..).unwrap_or(&[]).to_vec();
    match a.len().cmp(&b.len()) {
        std::cmp::Ordering::Equal => from(a, i + 1) == from(b, i + 1) || (a.get(i) == b.get(i + 1) && a.get(i + 1) == b.get(i) && from(a, i + 2) == from(b, i + 2)),
        std::cmp::Ordering::Greater => from(a, i + 1) == from(b, i),
        std::cmp::Ordering::Less => from(a, i) == from(b, i + 1),
    }
}
/// How well a query fits a name and other words for it; 0 is not at all. Every word has to fit something: the start of the name
/// scores most, then of a word in it, then of a keyword, then letters inside the name, then a near miss (one typo, 4 letters or more).
pub fn score(query: &str, label: &str, keywords: &[&str]) -> i64 {
    let query = plain(query);
    let words: Vec<&str> = query.split(' ').filter(|w| !w.is_empty()).collect();
    if words.is_empty() {
        return 0;
    }
    let label = plain(label);
    let kw: Vec<String> = keywords.iter().map(|k| plain(k)).collect();
    let kw: Vec<&str> = kw.iter().flat_map(|k| k.split(' ')).collect();
    let mut total = 0;
    for (i, w) in words.iter().enumerate() {
        let n = w.chars().count();
        let typo = || {
            let w: Vec<char> = w.chars().collect();
            label.split(' ').any(|x| {
                let x: Vec<char> = x.chars().collect();
                nearly(&w, &x) || x.len() > n && [n, n + 1, n - 1].iter().any(|to| nearly(&w, &x[..(*to).min(x.len())]))
            })
        };
        let s = if i == 0 && label.starts_with(w) { 10 }
            else if label.split(' ').any(|x| x.starts_with(w)) { 7 }
            else if kw.contains(w) { 6 }
            else if kw.iter().any(|x| x.starts_with(w)) { if n >= 2 { 5 } else { 0 } }
            else if n >= 3 && label.contains(w) { 3 }
            else if n >= 4 && typo() { 1 }
            else { 0 };
        if s == 0 {
            return 0;
        }
        total += s;
    }
    if label == words.join(" ") { total + 5 } else { total }
}

/// TMDB names some genres differently for shows and films; each finds the other.
fn also(genre: &str) -> &'static [&'static str] {
    match genre {
        "Sci-Fi & Fantasy" => &["Science Fiction", "Fantasy"],
        "Science Fiction" => &["Sci-Fi"],
        "Action & Adventure" => &["Action", "Adventure"],
        "War & Politics" => &["War"],
        "Kids" => &["Family"],
        _ => &[],
    }
}
fn with_also(genres: &[String]) -> Vec<&str> {
    genres.iter().flat_map(|g| std::iter::once(g.as_str()).chain(also(g).iter().copied())).collect()
}

/// Titles by name, year, genre or cast, the best first, each with why it's there when it isn't the name: "With Ana Reyes", "Drama".
pub fn titles<'a>(all: &'a [Title], query: &str, info: impl Fn(&Title) -> Option<&'a Info>) -> Vec<(&'a Title, Option<String>)> {
    let q = plain(query);
    let words: Vec<&str> = q.split(' ').filter(|w| !w.is_empty()).collect();
    let starts = |text: &str| { let t = plain(text); words.iter().all(|w| t.split(' ').any(|p| p.starts_with(w))) };
    let any_starts = |text: &str| { let t = plain(text); words.iter().any(|w| t.split(' ').any(|p| p.starts_with(w))) };
    let mut out: Vec<(i64, &Title, Option<String>)> = Vec::new();
    for t in all.iter().filter(|_| !words.is_empty()) {
        let info = info(t);
        let known = info.map(|i| i.title.as_str()).unwrap_or("");
        let other: &[&str] = if !known.is_empty() && plain(known) != plain(&t.name) { &[known] } else { &[] };
        let mut s = score(query, &t.name, other) * 10;
        let mut why = None;
        if s == 0 {
            // Year, kind and genre, also mixed with the name: "comedy 2019", "anime action".
            let y = t.year.or(info.and_then(|i| i.year)).filter(|y| *y != 0).map(|y| y.to_string()).unwrap_or_default();
            let mut words = vec![known, &y];
            words.extend(match t.cat { Cat::Movies => &["movie", "movies", "film", "films"][..], Cat::Series => &["tv series", "tv show", "shows"], Cat::Anime => &["anime"], Cat::Unsorted => &["unsorted"] });
            words.extend(info.map(|i| with_also(&i.genres)).unwrap_or_default());
            s = score(query, &t.name, &words);
            if s != 0 {
                let g: Vec<&str> = info.into_iter().flat_map(|i| &i.genres).filter(|g| any_starts(g) || also(g).iter().any(|x| any_starts(x))).map(String::as_str).collect();
                why = (!g.is_empty()).then(|| g.join(", "));
            }
        }
        if s == 0 {
            if let Some(p) = info.and_then(|i| i.cast.iter().find(|c| starts(&c.name))) {
                (s, why) = (3, Some(format!("With {}", p.name)));
            }
        }
        // A file's or an episode's name.
        if s == 0 && words.iter().map(|w| w.encode_utf16().count()).sum::<usize>() >= 3 && t.videos.iter().any(|v| { let n = plain(&format!("{} {}", v.name, v.file.name)); words.iter().all(|w| n.contains(w)) }) {
            s = 1;
        }
        if s != 0 {
            out.push((s, t, why));
        }
    }
    out.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.last_watched.cmp(&a.1.last_watched)).then_with(|| by_name(&a.1.name, &b.1.name)));
    out.into_iter().map(|x| (x.1, x.2)).collect()
}

/// Season and episode in a query, and the words around them: "office s2e3", "2x03", "season 2 episode 3".
pub fn episode_query(query: &str) -> Option<(i64, i64, String)> {
    let q = pattern!(r"(?i)\bseason\s+(\d+)\s+episode\s+(\d+)\b").replace(query, "s${1}e${2}");
    let m = pattern!(r"(?i)\b(?:s(?:eason)?\s*(\d{1,2})\s*(?:e(?:pisode)?|ep|x)\s*(\d{1,4})|(\d{1,2})x(\d{1,3}))\b").captures(&q)?;
    let n = |a, b| m.get(a).or(m.get(b))?.as_str().parse().ok();
    let all = m.get(0)?;
    Some((n(1, 3)?, n(2, 4)?, format!("{} {}", &q[..all.start()], &q[all.end()..]).trim().to_string()))
}
/// Episodes by number, with or without the show's name, or by their own name. `name_of`: an episode's TMDB name.
pub fn episodes<'a>(all: &'a [Title], query: &str, name_of: impl Fn(&Title, &Video) -> Option<String>, limit: usize) -> Vec<(&'a Title, &'a Video, String)> {
    let name = |t: &Title, v: &Video| name_of(t, v).filter(|n| !n.is_empty()).unwrap_or_else(|| v.name.clone());
    let shows = all.iter().filter(|t| t.kind == Kind::Show);
    if let Some((s, e, rest)) = episode_query(query) {
        return shows.filter(|t| rest.is_empty() || score(&rest, &t.name, &[]) != 0)
            .filter_map(|t| t.videos.iter().find(|v| v.season.unwrap_or(1) == s && v.episode == Some(e)).map(|v| (t, v, name(t, v)))).take(limit).collect();
    }
    if plain(query).split(' ').map(|w| w.encode_utf16().count()).sum::<usize>() < 3 {
        return vec![];
    }
    shows.flat_map(|t| t.videos.iter().map(move |v| (t, v))).map(|(t, v)| (t, v, name(t, v)))
        .filter(|(_, _, n)| !pattern!(r"(?i)^episode \d+$").is_match(n) && score(query, n, &[]) > 0).take(limit).collect()
}
/// Genres across the library, those of most titles first.
pub fn genres<'a>(all: &[Title], info: impl Fn(&Title) -> Option<&'a Info>) -> Vec<String> {
    let mut n: HashMap<&str, usize> = HashMap::new();
    for g in all.iter().filter_map(info).flat_map(|i| &i.genres) {
        *n.entry(g).or_default() += 1;
    }
    let mut out: Vec<_> = n.into_iter().collect();
    out.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| by_name(a.0, b.0)));
    out.into_iter().map(|x| x.0.to_string()).collect()
}

// ---- What's like what: genres, the same collection, shared cast, the same director or creator, and how close the years are.

struct Traits {
    genres: HashSet<String>,
    collection: Option<i64>,
    cast: HashSet<String>,
    makers: HashSet<String>,
    year: Option<i64>,
    cat: Cat,
}
fn traits_of(t: &Title, i: &Info) -> Traits {
    let who = |p: &crate::info::Person| p.id.map_or_else(|| p.name.to_lowercase(), |id| format!("#{id}"));
    Traits {
        genres: with_also(&i.genres).into_iter().map(str::to_string).collect(),
        collection: i.collection.as_ref().map(|c| c.id).filter(|c| *c != 0),
        cast: i.cast.iter().take(10).map(who).collect(),
        makers: i.crew.iter().filter(|p| p.job.as_deref().is_some_and(|j| { let j = j.to_lowercase(); j.contains("director") || j.contains("creator") })).map(who).collect(),
        year: t.year.or(i.year).filter(|y| *y != 0),
        cat: t.cat,
    }
}
/// About 0 (nothing shared) to 5 or more (the same collection, the same people).
fn likeness(a: &Traits, b: &Traits) -> f64 {
    let mut s = 0.0;
    let both = a.genres.intersection(&b.genres).count();
    let union = a.genres.len() + b.genres.len() - both;
    if union > 0 { s += (2 * both) as f64 / union as f64 }
    if a.collection.is_some() && a.collection == b.collection { s += 2.0 }
    s += a.cast.intersection(&b.cast).count().min(3) as f64 * 0.35;
    if !a.makers.is_disjoint(&b.makers) { s += 0.8 }
    if a.cat == b.cat && a.cat != Cat::Unsorted { s += 0.25 }
    if let (Some(x), Some(y)) = (a.year, b.year) { s += 0.3 * f64::max(0.0, 1.0 - (x - y).abs() as f64 / 25.0) }
    s
}
/// Without TMDB there's nothing to go by, so nothing is suggested.
pub struct Alike<'a> {
    titles: &'a [Title],
    traits: HashMap<&'a str, Traits>,
}
impl<'a> Alike<'a> {
    pub fn new(titles: &'a [Title], info: impl Fn(&Title) -> Option<&'a Info>) -> Alike<'a> {
        Alike { titles, traits: titles.iter().filter(|t| t.cat != Cat::Unsorted).filter_map(|t| Some((t.id.as_str(), traits_of(t, info(t)?)))).collect() }
    }
    /// The most alike first. `fresh`: only ones not started yet; else watched ones still count, a little lower. Only what really
    /// shares something (a genre or two, or people), not just a year.
    pub fn like(&self, t: &Title, n: usize, fresh: bool, skip: impl Fn(&Title) -> bool) -> Vec<&'a Title> {
        let Some(a) = self.traits.get(t.id.as_str()) else { return vec![] };
        let mut out: Vec<(f64, &Title)> = self.titles.iter().filter(|b| b.id != t.id && !skip(b) && !(fresh && b.last_watched != 0))
            .filter_map(|b| Some((likeness(a, self.traits.get(b.id.as_str())?), b))).filter(|x| x.0 >= 0.9).map(|(s, b)| (if b.finished() { s * 0.7 } else { s }, b)).collect();
        out.sort_by(|a, b| b.0.total_cmp(&a.0).then(b.1.added.cmp(&a.1.added)));
        out.into_iter().take(n).map(|x| x.1).collect()
    }
    /// A title's page: "More like this". The other movies of its collection have their own row.
    pub fn more(&self, t: &Title) -> Vec<&'a Title> {
        let of = |t: &Title| self.traits.get(t.id.as_str()).and_then(|x| x.collection);
        let mine = of(t);
        self.like(t, 12, false, |b| mine.is_some() && of(b) == mine)
    }
    /// Home: "Because you watched X", from the last titles watched. A title is offered once, under the first row it fits.
    pub fn because(&self, rows: usize) -> Vec<(&'a Title, Vec<&'a Title>)> {
        let mut seeds: Vec<&Title> = self.titles.iter().filter(|t| t.last_watched != 0 && self.traits.contains_key(t.id.as_str())).collect();
        seeds.sort_by_key(|t| Reverse(t.last_watched));
        let (mut out, mut used) = (Vec::new(), HashSet::new());
        for seed in seeds.into_iter().take(8) {
            let list = self.like(seed, 12, true, |t| used.contains(t.id.as_str()));
            if list.len() < 2 {
                continue;
            }
            used.extend(list.iter().map(|t| t.id.as_str()));
            out.push((seed, list));
            if out.len() >= rows {
                break;
            }
        }
        out
    }
}
