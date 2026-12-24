//! What TMDB says about a title (src/tmdb.ts has the same shapes), and what's worked out from it: which search result is the
//! right one (src/tmdbMatch.ts), new and coming episodes (src/airing.ts), missing ones (src/missingEpisodes.ts), the facts on a
//! title's page (src/titleFacts.ts), and whether kids may see it (src/kids.ts).
use crate::js::{by_name, norm as full_norm};
use crate::library::{duration, Cat, Kind, Title, Video};
use crate::pattern;
use chrono::{Datelike, NaiveDate};
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet, HashSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Sort {
    Movie,
    Tv,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Match {
    #[serde(rename = "type")]
    pub kind: Sort,
    pub id: i64,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub manual: bool,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Person {
    pub id: Option<i64>,
    pub name: String,
    pub character: Option<String>,
    pub job: Option<String>,
    pub photo: Option<String>,
}
/// An episode's air date (YYYY-MM-DD, as TMDB gives it).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Air {
    pub s: i64,
    pub e: i64,
    pub name: String,
    pub date: String,
    pub still: Option<String>,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Collection {
    pub id: i64,
    pub name: String,
    pub poster: Option<String>,
    pub backdrop: Option<String>,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Trailer {
    pub key: String,
    pub name: String,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Info {
    #[serde(rename = "type")]
    pub kind: Option<Sort>,
    pub id: i64,
    pub title: String,
    pub year: Option<i64>,
    pub overview: String,
    pub rating: Option<f64>,
    pub genres: Vec<String>,
    pub runtime: Option<f64>,
    pub poster: Option<String>,
    pub backdrop: Option<String>,
    pub cast: Vec<Person>,
    /// Director and writers (movies), creators (shows).
    pub crew: Vec<Person>,
    pub seasons: Option<i64>,
    /// Movies: "The Dark Knight Collection".
    pub collection: Option<Collection>,
    /// Shows: "Returning Series", "Ended"…, and the latest and next episode (TMDB gives one of each).
    pub status: Option<String>,
    pub last: Option<Air>,
    pub next: Option<Air>,
    /// Shows: how many episodes each season has (specials are 0), those not out yet included.
    pub eps: Option<BTreeMap<i64, i64>>,
    /// Age ratings by country ("US": "PG-13").
    pub certs: Option<serde_json::Map<String, serde_json::Value>>,
    pub trailer: Option<Trailer>,
    pub at: i64,
    /// Format of the kept entry; older ones are fetched again.
    pub v: i64,
}

// ---- Which search result is the right one.

pub const ANIMATION: i64 = 16;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Found {
    pub id: i64,
    pub title: Option<String>,
    pub name: Option<String>,
    pub original_title: Option<String>,
    pub original_name: Option<String>,
    pub release_date: Option<String>,
    pub first_air_date: Option<String>,
    pub genre_ids: Vec<i64>,
    pub original_language: Option<String>,
    pub origin_country: Vec<String>,
    pub vote_count: Option<f64>,
    pub poster_path: Option<String>,
    pub backdrop_path: Option<String>,
    pub overview: Option<String>,
}
/// The year a date starts with.
pub(crate) fn year_of(date: Option<&str>) -> Option<i64> {
    date?.get(..4)?.parse().ok().filter(|y| *y != 0)
}
fn there(s: &Option<String>) -> Option<&str> {
    s.as_deref().filter(|s| !s.is_empty())
}
impl Found {
    pub(crate) fn names(&self) -> impl Iterator<Item = &str> {
        [&self.title, &self.name, &self.original_title, &self.original_name].into_iter().filter_map(there)
    }
    pub fn year(&self) -> Option<i64> {
        year_of(there(&self.release_date).or(there(&self.first_air_date)))
    }
}

/// Lower case, without accents, punctuation or a leading article; "&" is "and".
pub fn norm(s: &str) -> String {
    let n = full_norm(s);
    ["the ", "a ", "an "].iter().find_map(|a| n.strip_prefix(a)).map(str::to_string).unwrap_or(n)
}

/// What to search for: the title without leftovers like "Season 2".
pub fn clean_query(name: &str) -> String {
    let s = pattern!(r"(?i)\b(season|series|s)\s*\d+\b.*$").replace(name, "");
    let s = pattern!(r"\((19|20)\d{2}\)").replace_all(&s, "");
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if s.is_empty() { name.into() } else { s }
}

fn alike(a: &str, b: &str) -> f64 {
    let (x, y) = (norm(a), norm(b));
    if x.is_empty() || y.is_empty() {
        return 0.0;
    }
    if x == y {
        return 1.0;
    }
    if x.starts_with(&format!("{y} ")) || y.starts_with(&format!("{x} ")) {
        return 0.85;
    }
    let (a, b): (HashSet<&str>, HashSet<&str>) = (x.split(' ').collect(), y.split(' ').collect());
    a.intersection(&b).count() as f64 / a.len().max(b.len()) as f64
}

#[derive(Clone, Debug)]
pub struct Pick {
    pub result: Found,
    pub score: f64,
    /// Safe to use without asking.
    pub confident: bool,
}

pub fn pick_match(results: &[Found], name: &str, year: Option<i64>, anime: bool) -> Option<Pick> {
    let mut scored: Vec<(f64, f64, &Found)> = results.iter().take(12).enumerate().map(|(rank, r)| {
        let sim = r.names().map(|n| alike(n, name)).fold(f64::NEG_INFINITY, f64::max);
        let mut score = sim;
        if let (Some(want), Some(y)) = (year.filter(|y| *y != 0), r.year()) {
            score += if y == want { 0.3 } else if (y - want).abs() == 1 { 0.15 } else { -0.25 };
        }
        if anime {
            score += if r.genre_ids.contains(&ANIMATION) || r.original_language.as_deref() == Some("ja") { 0.15 } else { -0.1 };
        }
        score += f64::max(0.0, 0.08 - rank as f64 * 0.02); // TMDB's own order means something
        score += f64::min(0.05, (r.vote_count.unwrap_or(0.0) + 1.0).log10() / 80.0);
        (score, sim, r)
    }).collect();
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let best = scored.first()?;
    let close = |r: &Found, y: i64| r.year().is_none_or(|b| (b - y).abs() <= 1);
    let first = |r: &Found| norm(r.names().next().unwrap_or(""));
    let year = year.filter(|y| *y != 0);
    let clear = scored.get(1).is_none_or(|s| best.0 - s.0 > 0.12 || first(s.2) != first(best.2));
    Some(Pick { result: best.2.clone(), score: best.0, confident: best.1 >= 0.85 && year.is_none_or(|y| close(best.2, y)) && (clear || year.is_some()) })
}

// ---- New and coming episodes. Dates are calendar days here, never times, so an episode doesn't move a day in another time zone.

fn day(d: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(d.get(..10)?, "%Y-%m-%d").ok()
}
pub fn days_between(a: &str, b: &str) -> Option<i64> {
    Some((day(b)? - day(a)?).num_days())
}
pub fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}
/// "Today", "Tomorrow", "Friday", "3 days ago", "Fri, Dec 12".
pub fn when(date: &str, today: &str) -> String {
    let (Some(d), Some(at)) = (days_between(today, date), day(date)) else { return date.into() };
    match d {
        0 => "Today".into(),
        1 => "Tomorrow".into(),
        -1 => "Yesterday".into(),
        2..=6 => at.format("%A").to_string(),
        -13..=-2 => format!("{} days ago", -d),
        _ if date.get(..4) == today.get(..4) => at.format("%a, %b %-d").to_string(),
        _ => at.format("%a, %b %-d, %Y").to_string(),
    }
}

pub struct Aired<'a> {
    pub title: &'a Title,
    pub air: Air,
    pub when: String,
    /// Days from today (negative: already out).
    pub days: i64,
    /// Out now: the episode in the library, if it's there.
    pub have: Option<&'a Video>,
    /// Out now and not here. None when it can't be told: the library doesn't have that season, so the numbers may not line up
    /// (anime numbered 1–148 in one season).
    pub missing: Option<bool>,
}
#[derive(Default)]
pub struct Upcoming<'a> {
    /// Out in the last 30 days, the newest first.
    pub out: Vec<Aired<'a>>,
    /// Coming, the soonest first.
    pub soon: Vec<Aired<'a>>,
    /// Still being made, the next episode not announced yet.
    pub returning: Vec<&'a Title>,
}

pub fn upcoming<'a>(shows: impl IntoIterator<Item = (&'a Title, &'a Info)>, today: &str) -> Upcoming<'a> {
    let mut u = Upcoming::default();
    for (t, info) in shows {
        let eps: Vec<(i64, &Air)> = [&info.last, &info.next].into_iter().flatten().filter(|a| a.s > 0).filter_map(|a| Some((days_between(today, &a.date)?, a))).collect();
        // The next episode's date may already have come (dates kept from an earlier look): it's out.
        let aired = eps.iter().filter(|a| a.0 <= 0).reduce(|a, b| if b.0 > a.0 { b } else { a });
        let coming = eps.iter().filter(|a| a.0 > 0).reduce(|a, b| if b.0 < a.0 { b } else { a });
        let recent = aired.filter(|a| a.0 >= -30);
        if let Some((days, a)) = recent {
            let in_season = |v: &&Video| v.season.unwrap_or(1) == a.s;
            let have = t.videos.iter().find(|v| in_season(v) && v.episode == Some(a.e));
            let season_here = t.videos.iter().any(|v| in_season(&v) && v.episode.is_some());
            u.out.push(Aired { title: t, air: (*a).clone(), when: when(&a.date, today), days: *days, have, missing: if have.is_some() { Some(false) } else { season_here.then_some(true) } });
        }
        if let Some((days, a)) = coming {
            u.soon.push(Aired { title: t, air: (*a).clone(), when: when(&a.date, today), days: *days, have: None, missing: None });
        } else if recent.is_none() && matches!(info.status.as_deref(), Some("Returning Series" | "In Production")) {
            u.returning.push(t);
        }
    }
    u.out.sort_by(|a, b| b.days.cmp(&a.days).then_with(|| by_name(&a.title.name, &b.title.name)));
    u.soon.sort_by(|a, b| a.days.cmp(&b.days).then_with(|| by_name(&a.title.name, &b.title.name)));
    u.returning.sort_by(|a, b| by_name(&a.name, &b.name));
    u
}

// ---- Episodes that are out but not here. A wrong "missing" is worse than none: whenever the numbers don't line up, nothing.

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Missing {
    /// Seasons that are partly here, with the episodes they lack.
    pub gaps: Vec<(i64, Vec<i64>)>,
    /// Seasons that are out with none of their episodes here.
    pub seasons: Vec<i64>,
}

/// Every episode a video holds: its own, and the rest of a double one ("S01E01E02", "S01E01-E03", "1x01-02").
pub fn episodes_in(v: &Video) -> BTreeSet<i64> {
    let mut out = BTreeSet::new();
    let Some(own) = v.episode else { return out };
    out.insert(own);
    for c in v.copies() {
        // No lookahead in Rust: what follows the numbers is matched too.
        let Some(m) = pattern!(r"(?i)(?:s\d{1,3}[ ._-]?e|\d{1,2}x)(\d{1,4})((?:[ ._]?[-&+]?[ ._]?ep?\d{1,4})+|-\d{1,4})(?:\D|$)").captures(&c.file.name) else { continue };
        if m[1].parse() != Ok(own) {
            continue;
        }
        let end = pattern!(r"\d+").find_iter(&m[2]).filter_map(|n| n.as_str().parse::<i64>().ok()).max().unwrap_or(own);
        // Further apart than this, the second number is something else.
        if end - own <= 10 {
            out.extend(own + 1..=end);
        }
    }
    out
}

pub fn missing(t: &Title, info: &Info, today: &str) -> Missing {
    let none = Missing::default();
    let Some(counts) = info.eps.as_ref().filter(|_| t.kind == Kind::Show) else { return none };
    // How many episodes of a season are out; None: can't tell.
    let out_of = |s: i64| {
        let n = counts.get(&s).copied().filter(|n| *n != 0)?;
        match &info.last {
            Some(l) if l.s > 0 => if s < l.s { Some(n) } else if s > l.s { Some(0) } else { (l.e <= n).then_some(l.e) },
            _ => matches!(info.status.as_deref(), Some("Ended" | "Canceled")).then_some(n),
        }
    };
    let (mut here, mut unsure) = (BTreeMap::<i64, BTreeSet<i64>>::new(), HashSet::new());
    for v in &t.videos {
        let s = v.season.unwrap_or(1);
        if s < 1 {
            continue; // specials
        }
        here.entry(s).or_default().extend(episodes_in(v));
        if v.episode.is_none() {
            unsure.insert(s);
        }
    }
    // A season TMDB doesn't have, or an episode past its end: this show is numbered another way.
    if here.iter().any(|(s, e)| counts.get(s).is_none_or(|n| *n == 0 || e.last().copied().unwrap_or(0) > *n)) {
        return none;
    }
    // The latest episode is left to the "New episode" line for a week.
    let is_new = |s, e| info.last.as_ref().is_some_and(|l| (l.s, l.e) == (s, e) && days_between(&l.date, today).is_some_and(|d| d <= 7));
    let mut out = none;
    for &s in counts.keys().filter(|s| **s > 0) {
        let Some(n) = out_of(s).filter(|n| *n != 0 && !unsure.contains(&s)) else { continue };
        let mine = here.get(&s);
        let eps: Vec<i64> = (1..=n).filter(|e| !mine.is_some_and(|m| m.contains(e)) && !is_new(s, *e)).collect();
        match mine {
            _ if eps.is_empty() => {}
            Some(_) => out.gaps.push((s, eps)),
            None => out.seasons.push(s),
        }
    }
    out
}

/// "4", "4 and 7", "2–5, 8 and 10"
pub fn numbers(ns: &[i64]) -> String {
    let mut runs: Vec<(i64, i64)> = Vec::new();
    for &n in ns {
        match runs.last_mut() {
            Some(r) if n == r.1 + 1 => r.1 = n,
            _ => runs.push((n, n)),
        }
    }
    let parts: Vec<String> = runs.into_iter().flat_map(|(a, b)| match b - a { 0 => vec![a.to_string()], 1 => vec![a.to_string(), b.to_string()], _ => vec![format!("{a}–{b}")] }).collect();
    match parts.split_last() {
        Some((last, rest)) if !rest.is_empty() => format!("{} and {last}", rest.join(", ")),
        _ => parts.concat(),
    }
}
impl Missing {
    /// "Season 2: missing 4 and 7", for the first few seasons.
    pub fn gaps_text(&self) -> String {
        let mut parts: Vec<String> = self.gaps.iter().take(3).map(|(s, eps)| format!("Season {s}: missing {}", numbers(eps))).collect();
        if self.gaps.len() > 3 {
            let more = self.gaps.len() - 3;
            parts.push(format!("{more} more season{}", if more == 1 { "" } else { "s" }));
        }
        parts.join(" · ")
    }
    /// "Season 3 isn't in your library", or nothing.
    pub fn seasons_text(&self) -> String {
        match self.seasons.len() {
            0 => String::new(),
            1 => format!("Season {} isn't in your library", self.seasons[0]),
            _ => format!("Seasons {} aren't in your library", numbers(&self.seasons)),
        }
    }
}

// ---- The facts on a title's page.

impl Info {
    fn cert(&self, country: &str) -> Option<&str> {
        self.certs.as_ref()?.get(country)?.as_str().filter(|s| !s.is_empty())
    }
    /// An age rating to show: the US one, else the UK one, else any.
    pub fn age_rating(&self) -> Option<&str> {
        self.cert("US").or(self.cert("GB")).or_else(|| self.certs.as_ref()?.values().find_map(|v| v.as_str().filter(|s| !s.is_empty())))
    }
    /// Who made it, grouped: "Director", "Writers"…
    pub fn makers(&self) -> Vec<(&'static str, Vec<&Person>)> {
        let of = |one, more, jobs: &[&str]| {
            let who: Vec<&Person> = self.crew.iter().filter(|p| p.job.as_deref().unwrap_or("").split(", ").any(|j| jobs.contains(&j))).collect();
            (!who.is_empty()).then_some((if who.len() > 1 { more } else { one }, who))
        };
        [of("Director", "Directors", &["Director"]), of("Creator", "Creators", &["Creator"]), of("Writer", "Writers", &["Writer", "Novel", "Author"])].into_iter().flatten().collect()
    }
}

/// "2010", "2h 28m" or "3 seasons", "PG-13", "Action, Science Fiction".
pub fn facts(t: &Title, info: Option<&Info>) -> Vec<String> {
    let mut bits = Vec::new();
    if let Some(y) = t.year.filter(|y| *y != 0).or(info.and_then(|i| i.year).filter(|y| *y != 0)) {
        bits.push(y.to_string());
    }
    if t.kind == Kind::Show {
        bits.push(match (t.seasons.len(), t.videos.len()) { (n, _) if n > 1 => format!("{n} seasons"), (_, 1) => "1 episode".into(), (_, n) => format!("{n} episodes") });
    } else {
        let d = info.and_then(|i| i.runtime).filter(|r| *r != 0.0).map(|r| r * 60.0).unwrap_or_else(|| t.videos.first().map_or(0.0, Video::runtime));
        if d != 0.0 {
            bits.push(duration(d));
        }
    }
    bits.extend(info.and_then(Info::age_rating).map(str::to_string));
    bits.push(match info.filter(|i| !i.genres.is_empty()) {
        Some(i) => i.genres.iter().take(3).cloned().collect::<Vec<_>>().join(", "),
        None => match t.cat { Cat::Movies => "Movie", Cat::Series => "TV series", Cat::Anime => "Anime", Cat::Unsorted => "Unsorted" }.into(),
    });
    bits
}

// ---- Kids: movies and shows rated for their age (up to 6, 10 or 13).

/// Rated for children of this age? None: no rating to go by. The US rating, else the UK's, else other countries' ages.
pub fn rated_for(info: &Info, age: i64) -> Option<bool> {
    let up = |c| info.cert(c).map(str::to_uppercase);
    let us = up("US").and_then(|r| Some(match r.as_str() { "G" | "TV-Y" | "TV-G" => 0, "TV-Y7" | "TV-Y7-FV" => 7, "PG" | "TV-PG" => 8, "PG-13" => 13, "TV-14" => 14, "R" | "TV-MA" => 17, "NC-17" => 18, _ => return None }));
    let gb = || up("GB").and_then(|r| Some(match r.as_str() { "U" => 0, "PG" => 8, "12" | "12A" => 12, "15" => 15, "18" | "R18" => 18, _ => return None }));
    // Elsewhere: ratings that are an age ("6", "12", "16+", "M18").
    let other = || info.certs.as_ref()?.values().filter_map(|v| pattern!(r"^\D{0,3}(\d{1,2})\+?$").captures(v.as_str()?)?[1].parse().ok()).max();
    us.or_else(gb).or_else(other).map(|a: i64| a <= age)
}

/// Whether a kids profile sees this title: allowed or hidden by hand, else by its rating. Without one (home videos) it stays
/// hidden until someone allows it.
pub fn kids_may(t: &Title, info: Option<&Info>, allow: &HashSet<String>, block: &HashSet<String>, age: i64) -> bool {
    if t.ids().any(|i| block.contains(i)) {
        return false;
    }
    t.ids().any(|i| allow.contains(i)) || info.and_then(|i| rated_for(i, age)) == Some(true)
}

/// For sorting by what's newest.
pub(crate) fn newest(t: &Title) -> Reverse<i64> {
    Reverse(t.added)
}
/// The local calendar day of a time (ms).
pub(crate) fn local_day(ms: i64) -> NaiveDate {
    use chrono::TimeZone;
    chrono::Local.timestamp_millis_opt(ms).single().map_or(NaiveDate::MIN, |t| t.date_naive())
}
pub(crate) fn month_day(d: NaiveDate) -> String {
    format!("{:02}-{:02}", d.month(), d.day())
}
