//! Sorting downloads: what a video is, whether it can be filed without asking, and where it goes (src/sortGuess.ts,
//! src/sortBatch.ts). No Telegram here; TMDB is asked through what's passed in.
use crate::info::{clean_query, norm as short_norm, pick_match, Found, Match, Pick, Sort, ANIMATION};
use crate::js::norm;
use crate::library::{Cat, Kind, Title, Video};
use crate::names::{has_release_tags, has_season_episode, parse_name};
use crate::pattern;
use crate::versions::details;
use nimbus_core::meta::{CloudFile, Meta};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{HashMap, HashSet};

/// Where downloads arrive: the top folder and /Downloads. Other folders are left as they are.
pub fn is_inbox(folder: &str) -> bool {
    let f = folder.to_lowercase();
    matches!(f.as_str(), "" | "/" | "/downloads") || f.starts_with("/downloads/")
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Guess {
    pub kind: Kind,
    pub cat: Cat,
    pub title: String,
    /// The title as the file name has it (TMDB's can differ: "Frieren" / "Frieren: Beyond Journey's End").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub named: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub year: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub season: Option<i64>,
    /// The season couldn't be worked out: `season` is only a suggestion, and the person is asked.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub season_ask: bool,
    /// What followed the show's name ("DP Galactic Battles"), and TMDB's name for that season.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub season_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub episode: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub episode_name: Option<String>,
    /// TMDB's id, when TMDB agreed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tm: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub poster: Option<String>,
    /// Safe to file without asking.
    pub sure: bool,
    /// An S01E02 episode that only lacks release details: fine once its show is in the library.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub untagged: bool,
    /// Why not, for the review list.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    /// TMDB was asked (a guess from the name alone is worked out again once TMDB is on).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub checked: bool,
    /// Worked out from inside the file, not its name: its own titles, the message it came with, or its fingerprint.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub via: Option<String>,
}

/// A TMDB season: its number (0: specials), name and how many episodes it has.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Season {
    pub n: i64,
    pub name: String,
    pub episodes: i64,
}

/// Where answers come from. Errors (offline) end the guess: it's tried again later.
pub trait Ask {
    fn search(&self, query: &str, kind: Sort, year: Option<i64>) -> Result<Vec<Found>, String>;
    /// A show's seasons, to place episodes whose name doesn't say the season.
    fn seasons(&self, _show: i64) -> Option<Vec<Season>> {
        None
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct How {
    /// The name comes from the file's own titles or a release's message, not a phone or camera: it counts as release details.
    pub trusted: bool,
    /// Only sure when TMDB agrees (a message's wording is loose).
    pub need_tmdb: bool,
}

fn words(s: &str) -> Vec<String> {
    short_norm(s).split(' ').filter(|w| !matches!(*w, "" | "season" | "series" | "part" | "the" | "and" | "of")).map(str::to_string).collect()
}
/// The season a name's subtitle means: "DP Galactic Battles" and "Galactic Battles" are "DP: Galactic Battles". Words of the
/// show's own name don't count. Two seasons that fit equally: none, so it asks.
pub fn match_season<'a>(part: &str, seasons: &'a [Season], show: &str) -> Option<&'a Season> {
    let own: HashSet<String> = words(show).into_iter().collect();
    let k = |s: &str| words(s).into_iter().filter(|w| !own.contains(w)).collect::<Vec<_>>();
    let want = k(part);
    if want.is_empty() {
        return None;
    }
    let list: Vec<(&Season, Vec<String>)> = seasons.iter().filter(|s| s.n > 0).map(|s| (s, k(&s.name))).collect();
    let mut same = list.iter().filter(|x| x.1 == want);
    if let Some(one) = same.next() {
        return same.next().is_none().then_some(one.0);
    }
    // Every word of one is in the other.
    let mut fits = list.iter().filter(|(_, w)| !w.is_empty() && (want.iter().all(|t| w.contains(t)) || w.iter().all(|t| want.contains(t))));
    let one = fits.next()?;
    fits.next().is_none().then_some(one.0)
}

/// An episode counted from the start of the show: its season and episode there (specials left out).
pub fn from_absolute(n: i64, seasons: &[Season]) -> Option<(i64, i64)> {
    let mut list: Vec<&Season> = seasons.iter().filter(|s| s.n > 0).collect();
    list.sort_by_key(|s| s.n);
    let mut left = n;
    for s in list {
        if s.episodes == 0 {
            return None;
        }
        if left <= s.episodes {
            return Some((s.n, left));
        }
        left -= s.episodes;
    }
    None
}

const HOME_VIDEO: &str = "Could be a home video: no release details (WEB-DL, BluRay, x265…) in the name";

/// TMDB's entry has the name in the file, not just a similar one: "The Office" for "The.Office.US", "Frieren: Beyond Journey's
/// End" for "Frieren", but not "Kids' Choice Awards" for "Kids".
pub fn same_name(parsed: &str, r: &Found) -> bool {
    let k = |s: &str| pattern!(r" (us|uk|au|nz|ca)$").replace(&short_norm(s), "").into_owned();
    let a = k(parsed);
    !a.is_empty() && r.names().any(|n| k(n) == a || k(n.split(':').next().unwrap_or("")) == a)
}
fn is_anime(r: &Found) -> bool {
    r.genre_ids.contains(&ANIMATION) && (r.original_language.as_deref() == Some("ja") || r.origin_country.iter().any(|c| c == "JP"))
}

/// What a video is, from its name, and from TMDB when it's on.
pub fn identify(file_name: &str, tmdb: Option<&dyn Ask>, how: How) -> Result<Option<Guess>, String> {
    let mut g = by_name(file_name, tmdb, how)?;
    if let Some(g) = g.as_mut().filter(|_| how.need_tmdb && tmdb.is_none()) {
        g.sure = false;
    }
    Ok(g)
}

fn by_name(file_name: &str, tmdb: Option<&dyn Ask>, how: How) -> Result<Option<Guess>, String> {
    let p = parse_name(file_name);
    if p.title.encode_utf16().count() < 2 {
        return Ok(None);
    }
    // Release details: the file came from a release, not a phone or a camera. Never filed without them: "Holiday 2019
    // 1080p.mp4" could be anyone's.
    let tags = how.trusted || has_release_tags(file_name);
    let year = p.year.filter(|y| *y != 0);
    let base = Guess {
        kind: Kind::Movie, cat: Cat::Movies, title: p.title.clone(), named: Some(p.title.clone()), year, season: None, season_ask: false, part: None, season_name: None,
        episode: None, episode_name: None, tm: None, poster: None, sure: false, untagged: false, why: None, checked: false, via: None,
    };
    let query = clean_query(&p.title);
    let Some(episode) = p.episode else {
        return film(base, &query, tags, tmdb);
    };
    // "S01E02", or "Title - 05" from an anime release group.
    let strong = has_season_episode(file_name);
    let base = Guess { kind: Kind::Show, cat: if strong { Cat::Series } else { Cat::Anime }, season: Some(p.season.unwrap_or(1)), episode: Some(episode), episode_name: p.episode_name.clone(), ..base };
    let Some(tmdb) = tmdb else {
        // (A show that isn't in the library yet still asks: TV series or anime? See `settle`.)
        let why = if !strong { Some("Turn on TMDB (Settings) to check names like this one") } else if !tags { Some(HOME_VIDEO) } else { None };
        return Ok(Some(Guess { sure: strong && tags, untagged: strong && !tags, why: why.map(Into::into), ..base }));
    };
    let mut named = p.title.clone();
    let mut pick = pick_match(&tmdb.search(&query, Sort::Tv, year)?, &query, year, !strong);
    let good = |p: &Option<Pick>, name: &str| p.as_ref().is_some_and(|p| p.confident && same_name(name, &p.result));
    let mut part = None;
    // "Pokemon DP Galactic Battles - 02": no show by the whole name. The show's name, then which part of it (a season's name): try
    // shorter and shorter beginnings.
    if !p.season_said && !good(&pick, &query) {
        let w: Vec<&str> = query.split(' ').collect();
        for n in (w.len().saturating_sub(4).max(1)..w.len()).rev() {
            let head = w[..n].join(" ");
            if short_norm(&head).len() < 3 {
                break;
            }
            let other = pick_match(&tmdb.search(&head, Sort::Tv, year)?, &head, year, !strong);
            if good(&other, &head) {
                (pick, named, part) = (other, head, Some(w[n..].join(" ")));
                break;
            }
        }
    }
    let Some(Pick { result: r, confident, .. }) = pick else { return Ok(Some(Guess { why: Some("Not found on TMDB".into()), ..base })) };
    let same = same_name(&clean_query(&named), &r);
    let title = [&r.name, &r.title].into_iter().flatten().find(|n| !n.is_empty()).cloned().unwrap_or(p.title);
    // Which season, when the name doesn't say: a part's name, else the episode number has to fit in season 1. Otherwise it asks
    // (never season 1 by default: one press could file 200 episodes into the wrong season).
    let (mut season, mut episode, mut season_name, mut ask) = (base.season, episode, None, None);
    if !p.season_said {
        let list = tmdb.seasons(r.id);
        match (&part, &list) {
            (Some(part), _) => match list.as_ref().and_then(|l| match_season(part, l, &title)) {
                Some(m) => (season, season_name) = (Some(m.n), Some(m.name.clone())),
                None => ask = Some(if list.is_some() { format!("Which season? TMDB has no season called “{part}”") } else { format!("Which season is “{part}”?") }),
            },
            (None, Some(list)) => {
                let first = list.iter().find(|s| s.n == 1).map_or(0, |s| s.episodes);
                if list.iter().filter(|s| s.n > 0).count() > 1 && first != 0 && episode > first {
                    // "One Piece - 1050": counted from the start of the show. A suggestion only.
                    if let Some((s, e)) = from_absolute(episode, list) {
                        (season, episode) = (Some(s), e);
                    }
                    ask = Some(format!("Which season? Season 1 has {first} episodes"));
                }
            }
            _ => {}
        }
    }
    let why = if !confident { Some("TMDB isn't sure which show this is".into()) } else if !same { Some("TMDB only has a show with a similar name".into()) } else { ask.clone().or_else(|| (!tags).then(|| HOME_VIDEO.into())) };
    Ok(Some(Guess {
        title, named: Some(named), year: crate::info::year_of(r.first_air_date.as_deref()).or(year), tm: Some(r.id), poster: r.poster_path.clone(), season, episode: Some(episode), part, season_name,
        season_ask: ask.is_some(), cat: if is_anime(&r) { Cat::Anime } else { Cat::Series }, sure: confident && same && tags && ask.is_none(), untagged: confident && same && strong && !tags, why, ..base
    }))
}

/// A film: its year is in the name.
fn film(base: Guess, query: &str, tags: bool, tmdb: Option<&dyn Ask>) -> Result<Option<Guess>, String> {
    let name = |r: &Found| [&r.title, &r.name].into_iter().flatten().find(|n| !n.is_empty()).cloned().unwrap_or(base.title.clone());
    let released = |r: &Found| crate::info::year_of(r.release_date.as_deref());
    let Some(year) = base.year else {
        // No year: only worth a guess if TMDB knows a film by exactly that name ("Wedding" isn't "Wedding Crashers"). Never filed
        // without asking.
        let Some(tmdb) = tmdb else { return Ok(None) };
        let pick = pick_match(&tmdb.search(query, Sort::Movie, None)?, query, None, false);
        let Some(r) = pick.filter(|p| p.confident && [&p.result.title, &p.result.original_title, &p.result.name].into_iter().flatten().any(|n| !n.is_empty() && short_norm(n) == short_norm(&base.title))).map(|p| p.result) else { return Ok(None) };
        return Ok(Some(Guess { title: name(&r), year: released(&r), tm: Some(r.id), poster: r.poster_path, why: Some("No year in the name".into()), ..base }));
    };
    let home = || (!tags).then(|| HOME_VIDEO.to_string());
    let Some(tmdb) = tmdb else { return Ok(Some(Guess { sure: tags, why: home(), ..base })) };
    let Some(Pick { result: r, confident, .. }) = pick_match(&tmdb.search(query, Sort::Movie, Some(year))?, query, Some(year), false) else {
        return Ok(Some(Guess { why: Some("Not found on TMDB".into()), ..base }));
    };
    let same = same_name(query, &r);
    let why = if !confident { Some("TMDB isn't sure which film this is".into()) } else if !same { Some("TMDB only has a film with a similar name".into()) } else { home() };
    Ok(Some(Guess { title: name(&r), year: released(&r).or(Some(year)), tm: Some(r.id), poster: r.poster_path, sure: confident && same && tags, why, ..base }))
}

type Matches = HashMap<String, Option<Match>>;

/// The title already in the library that a guess belongs to: the same TMDB entry, else the same name, TMDB's or the file's,
/// unless that title is known to be another TMDB entry ("The Office" of two countries).
pub fn existing<'a>(g: &Guess, titles: &'a [Title], matches: &Matches) -> Option<&'a Title> {
    let sorted = || titles.iter().filter(|t| t.cat != Cat::Unsorted && t.kind == g.kind);
    let id = |t: &Title| t.all().find_map(|v| details(&v.file)?.get("tm")?.as_i64().filter(|n| *n != 0)).or_else(|| matches.get(&t.id)?.as_ref().map(|m| m.id));
    let names: Vec<String> = [Some(&g.title), g.named.as_ref()].into_iter().flatten().filter(|n| !n.is_empty()).map(|n| norm(n)).collect();
    g.tm.and_then(|tm| sorted().find(|t| id(t) == Some(tm))).or_else(|| sorted().find(|t| {
        names.contains(&norm(&t.name)) && !matches!((g.tm, id(t)), (Some(a), Some(b)) if a != b)
            && (g.kind == Kind::Show || match (g.year, t.year.filter(|y| *y != 0)) { (Some(a), Some(b)) => a == b, _ => true })
    }))
}

/// Whether it can be filed without asking, given what's in the library now. "Breaking.Bad.S05E14.720p" (no release details) is
/// when Breaking Bad is already there. Without TMDB, a new show could be a TV series or anime: it waits for a tap, and its next
/// episodes then join it by themselves.
pub fn settle(g: Guess, titles: &[Title], matches: &Matches) -> Guess {
    if g.kind != Kind::Show {
        return g;
    }
    let have = existing(&g, titles, matches).is_some();
    if !g.sure && g.untagged && have {
        return Guess { sure: true, why: None, ..g };
    }
    if g.sure && !g.checked && !have {
        return Guess { sure: false, why: Some("A new show: TV series or anime? (With TMDB on, this is worked out by itself)".into()), ..g };
    }
    g
}

/// A name that can be a folder's.
fn as_folder(s: &str) -> String {
    let s = s.replace(['\\', '/'], "-").split_whitespace().collect::<Vec<_>>().join(" ");
    if s.is_empty() { "Untitled".into() } else { s }
}

/// The folder and details a video gets. Episodes join a show that's there, in its folder and under its name.
pub fn place(g: &Guess, file: &CloudFile, titles: &[Title], matches: &Matches) -> (String, Meta) {
    let mut md = details(file).cloned().unwrap_or_default();
    let mut set = |k: &str, v: serde_json::Value| { md.insert(k.into(), v); };
    set("of", json!(if file.folder.is_empty() { "/" } else { &file.folder }));
    let have = existing(g, titles, matches);
    let name = have.map_or(&g.title, |t| &t.name);
    set("t", json!(name));
    if let Some(y) = g.year {
        set("y", json!(have.and_then(|t| t.year).filter(|y| *y != 0).unwrap_or(y)));
    }
    if let Some(tm) = g.tm {
        set("tm", json!(tm));
    }
    let folder = if g.kind == Kind::Show {
        let s = g.season.unwrap_or(1);
        set("s", json!(s));
        if let Some(e) = g.episode {
            set("e", json!(e));
        }
        if let Some(n) = g.episode_name.as_ref().filter(|n| !n.is_empty()) {
            set("en", json!(n));
        }
        // The show's own folder, whatever its spelling, else a new one.
        let segs: Vec<&str> = have.and_then(|t| t.videos.first()).map(|v| v.file.folder.split('/').filter(|s| !s.is_empty()).collect()).unwrap_or_default();
        let root = if segs.len() >= 2 { format!("/{}/{}", segs[0], segs[1]) } else { format!("{}/{}", have.map_or(g.cat, |t| t.cat).folder(), as_folder(name)) };
        format!("{root}/Season {s}")
    } else {
        have.and_then(|t| t.videos.first()).map(|v| v.file.folder.clone()).unwrap_or_else(|| {
            let y = md.get("y").and_then(serde_json::Value::as_i64).filter(|y| *y != 0).map(|y| format!(" ({y})")).unwrap_or_default();
            format!("{}/{}{y}", Cat::Movies.folder(), as_folder(name))
        })
    };
    md.shift_remove("ks");
    (folder, md)
}

/// Waiting videos of one show and season (fixing it once fixes them all), or one film or video without a guess.
pub struct Group<'a> {
    pub key: String,
    pub videos: Vec<&'a Video>,
    /// The first one's. None: still working it out; Some(None): no idea.
    pub guess: Option<&'a Option<Guess>>,
}
pub fn groups<'a>(list: impl IntoIterator<Item = &'a Video>, guesses: &'a HashMap<String, Option<Guess>>) -> Vec<Group<'a>> {
    let mut out: Vec<Group> = Vec::new();
    for v in list {
        let guess = guesses.get(&v.file.key);
        let key = match guess {
            Some(Some(g)) if g.kind == Kind::Show => format!("show:{}:{}:{}", g.tm.map_or_else(|| norm(&g.title), |t| t.to_string()), g.cat.id(),
                if g.season_ask { format!("?{}", norm(g.part.as_deref().unwrap_or(""))) } else { g.season.unwrap_or(1).to_string() }),
            _ => format!("v:{}", v.file.key),
        };
        match out.iter_mut().find(|g| g.key == key) {
            Some(g) => g.videos.push(v),
            None => out.push(Group { key, videos: vec![v], guess }),
        }
    }
    out
}

/// What one video of a group gets when the group is filed as `base`: the group's show, category and season, and its own episode.
/// `season`: it was chosen by hand, so the episode is the name's own number, not one counted from the start of the show.
pub fn member(base: &Guess, v: &Video, own: Option<&Guess>, season: Option<i64>) -> Guess {
    let mut g = Guess { sure: true, ..base.clone() };
    if base.kind != Kind::Show {
        return g;
    }
    (g.episode, g.episode_name) = match own {
        Some(o) if o.kind == Kind::Show && o.season == base.season && season.is_none() => (o.episode, o.episode_name.clone()),
        _ => {
            let p = parse_name(&v.file.name);
            (p.episode.or(own.and_then(|o| o.episode)), p.episode_name.or(own.and_then(|o| o.episode_name.clone())))
        }
    };
    g.season = season.or(base.season);
    g.season_ask = false;
    g
}

/// "3 had no guess and 2 need a season, so they're still here."
pub fn skipped(no_guess: usize, need_season: usize) -> String {
    let mut parts = Vec::new();
    if no_guess > 0 {
        parts.push(format!("{no_guess} had no guess"));
    }
    if need_season > 0 {
        parts.push(format!("{need_season} need{} a season", if need_season == 1 { "s" } else { "" }));
    }
    if parts.is_empty() { String::new() } else { format!("{}, so {} still here.", parts.join(" and "), if no_guess + need_season == 1 { "it's" } else { "they're" }) }
}
