//! The screens, ready to draw: rows of cards with their words and pictures. A picture is a list to try in order (`picture` turns
//! it into a file on this device); without any, the app draws the title's name on a colour.
use crate::plain::act;
use crate::app::{lock, now, Res, Tv};
use crate::find::{self, Alike, Filters};
use crate::info::{self, Air, Info, Sort};
use crate::library::{continue_watching, duration, next_up, Cat, How, Kind, Title, Video};
use crate::lists::{self, Channel};
use crate::people::sha;
use crate::tmdb::{Episode, Known, Status};
use crate::versions::{badges, quality};
use nimbus_core::ffi::{client, wait, Fail};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

const ROW: usize = 30;

pub fn cat_name(c: Cat) -> &'static str {
    match c { Cat::Movies => "Movies", Cat::Series => "TV Series", Cat::Anime => "Anime", Cat::Unsorted => "Unsorted" }
}
fn gone() -> Fail {
    "This title isn't in your library any more.".into()
}
fn counted(n: usize, one: &str, more: &str) -> String {
    if n == 1 { format!("1 {one}") } else { format!("{n} {more}") }
}
pub(crate) fn size(n: i64) -> String {
    if n >= 1_000_000_000 { format!("{:.1} GB", n as f64 / 1e9) } else { format!("{} MB", (n as f64 / 1e6).round().max(1.0)) }
}
/// "S1:E5"
fn air_label(a: &Air) -> String {
    format!("S{}:E{}", a.s, a.e)
}

fn own_pictures(v: &Video, wide: bool) -> Vec<String> {
    let art = [&v.art.thumb, &v.art.backdrop];
    let art: Vec<_> = if wide { art.into_iter().rev().collect() } else { art.into_iter().collect() };
    art.into_iter().flatten().map(|f| format!("art:{}", f.key)).take(1).chain(std::iter::once(format!("thumb:{}", v.file.key))).collect()
}
/// The video a title's own picture comes from.
fn face(t: &Title) -> &Video {
    t.all().find(|v| v.art.backdrop.is_some() || v.art.thumb.is_some()).unwrap_or(&t.videos[0])
}
fn pictures(t: &Title, v: Option<&Video>, i: Option<&Info>, wide: bool) -> Vec<String> {
    let there = i.and_then(|i| i.backdrop.as_ref()).map(|p| format!("tmdb:{}{p}", if wide { "w1280" } else { "w780" }));
    there.into_iter().chain(own_pictures(v.unwrap_or_else(|| face(t)), wide)).collect()
}
fn poster(i: Option<&Info>, wide: &str) -> Option<String> {
    i?.poster.as_ref().map(|p| format!("tmdb:{wide}{p}"))
}
/// How far, from 0 to 1, while it's not finished.
fn far(v: &Video) -> Option<f64> {
    v.progress.filter(|p| p.d > 0.0 && !p.finished() && p.t > 0.0).map(|p| p.t / p.d)
}
fn many(t: &Title) -> String {
    if t.seasons.len() > 1 { format!("{} seasons", t.seasons.len()) } else { counted(t.videos.len(), "episode", "episodes") }
}
/// "2010 · 2h 28m · Movie"
fn meta_line(t: &Title) -> String {
    let mut bits: Vec<String> = t.year.filter(|y| *y != 0).map(|y| y.to_string()).into_iter().collect();
    if t.kind == Kind::Show { bits.push(many(t)) } else { bits.extend(t.videos.first().map(|v| duration(v.runtime())).filter(|d| !d.is_empty())) }
    bits.push(match t.cat { Cat::Movies => "Movie", Cat::Series => "TV series", Cat::Anime => "Anime", Cat::Unsorted => "Unsorted" }.into());
    bits.join(" · ")
}
/// The same with what TMDB knows.
fn info_line(t: &Title, i: Option<&Info>) -> String {
    let Some(i) = i else { return meta_line(t) };
    let mut bits: Vec<String> = find::year(t, Some(i)).map(|y| y.to_string()).into_iter().collect();
    bits.extend(i.rating.map(|r| format!("★ {r:.1}")));
    if !i.genres.is_empty() { bits.push(i.genres.iter().take(2).cloned().collect::<Vec<_>>().join(", ")) }
    if t.kind == Kind::Show { bits.push(many(t)) } else { bits.extend(i.runtime.filter(|r| *r > 0.0).map(|r| duration(r * 60.0))) }
    bits.join(" · ")
}
fn play_label(t: &Title) -> String {
    let (v, how) = next_up(t);
    match how {
        How::Resume if t.kind == Kind::Show => format!("Resume {}", v.label()),
        How::Resume => "Resume".into(),
        How::Next => format!("Play {}", v.label()),
        _ => "Play".into(),
    }
}

/// A page's view of the library.
pub(crate) struct Lib<'a> {
    pub titles: &'a [Title],
    pub known: &'a Known,
}
impl<'a> Lib<'a> {
    fn info(&self, t: &Title) -> Option<&'a Info> {
        self.known.info(t)
    }
    /// `v`: the picture and place of this video of it.
    fn card(&self, t: &Title, v: Option<&Video>, sub: String) -> Value {
        let i = self.info(t);
        json!({
            "id": t.id, "name": t.name, "sub": sub, "pictures": pictures(t, v, i, false), "poster": poster(i, "w342"),
            "watched": v.map_or(t.finished(), Video::finished), "progress": v.and_then(far),
        })
    }
    fn plain(&self, t: &Title) -> Value {
        self.card(t, None, meta_line(t))
    }
    fn placed(&self, t: &Title) -> Value {
        let mut c = self.plain(t);
        c["progress"] = json!(far(next_up(t).0));
        c
    }
    /// One that plays when it's chosen.
    pub fn plays(&self, t: &Title, v: &Video, sub: String) -> Value {
        let mut c = self.card(t, Some(v), sub);
        c["play"] = json!(v.file.key);
        c
    }
    fn shows(&self) -> Vec<(&'a Title, &'a Info)> {
        self.titles.iter().filter(|t| t.kind == Kind::Show).filter_map(|t| Some((t, self.info(t).filter(|i| i.kind == Some(Sort::Tv))?))).collect()
    }
    fn by_tmdb(&self) -> HashMap<i64, &'a Title> {
        self.titles.iter().filter(|t| t.cat != Cat::Unsorted).filter_map(|t| Some((self.known.matches.get(&t.id)?.as_ref().filter(|m| m.kind == Sort::Movie)?.id, t))).collect()
    }
}
pub(crate) fn cat_words(t: &Title) -> String {
    meta_line(t)
}
fn row(id: &str, title: impl Into<String>, style: &str, cards: Vec<Value>, more: Option<Value>) -> Option<Value> {
    (!cards.is_empty()).then(|| json!({ "id": id, "title": title.into(), "style": style, "cards": cards, "more": more }))
}
fn see_all(n: usize, to: Value) -> Option<Value> {
    (n > ROW).then(|| { let mut m = to; m["count"] = n.into(); m })
}
fn out_sub(x: &info::Aired) -> String {
    [air_label(&x.air), x.when.clone(), if x.have.is_some() { "In your library" } else if x.missing == Some(true) { "Not in your library yet" } else { "New episode" }.into()].join(" · ")
}
fn soon_sub(x: &info::Aired) -> String {
    format!("{} · {}", air_label(&x.air), x.when)
}

/// How the sheets with small pictures are cut up; none when that isn't known.
fn tile(v: &Video) -> Value {
    let Some(a) = v.art.trick.first().and_then(|f| crate::library::asset(f)) else { return Value::Null };
    let n = |k: &str| a.get(k).and_then(Value::as_f64).filter(|n| *n > 0.0);
    match (n("tw"), n("th"), n("cols"), n("rows"), n("iv"), n("n")) {
        (Some(w), Some(h), Some(c), Some(r), Some(every), Some(all)) => json!({ "wide": w, "high": h, "cols": c, "rows": r, "every": every, "n": all }),
        _ => Value::Null,
    }
}

impl Tv {
    fn page(&self, f: impl FnOnce(Lib) -> Value) -> Res<Value> {
        let titles = self.titles()?;
        let known = self.known();
        Ok(f(Lib { titles: &titles, known: &known }))
    }
    /// The title with this id, also one it had before.
    pub fn title(&self, id: &str) -> Res<Title> {
        let all = self.titles()?;
        all.iter().find(|t| t.id == id).or_else(|| all.iter().find(|t| t.ids().any(|i| i == id))).cloned().ok_or_else(gone)
    }
    /// Android TV's own home screen: what they're in the middle of, and the next episodes (src/watchNext.ts).
    pub fn play_next(&self) -> Res<Value> {
        let (all, hidden, known) = (self.titles()?, self.hidden(), self.known());
        let lib = Lib { titles: &all, known: &known };
        Ok(continue_watching(&all, |t| lists::is_hidden(&hidden, t)).into_iter().take(12).map(|(t, v, how)| {
            let (i, show) = (lib.info(t), t.kind == Kind::Show);
            // The TV reads the picture itself: only one from the internet will do.
            let at = |size: &str, p: &str| format!("https://image.tmdb.org/t/p/{size}{p}");
            let wide = i.and_then(|i| i.backdrop.as_ref()).filter(|_| show).map(|p| at("w780", p));
            let p = v.progress.filter(|_| how == How::Resume);
            json!({ "id": t.id, "show": show, "next": how == How::Next, "title": t.name, "episode": show.then_some(&v.name), "s": show.then(|| v.season.unwrap_or(1)), "e": v.episode.filter(|_| show), "wide": wide.is_some(),
                "picture": wide.or_else(|| i.and_then(|i| i.poster.as_ref()).map(|p| at("w500", p))), "at": p.map_or(0, |p| (p.t * 1000.0) as i64), "of": p.map_or(0, |p| (p.d * 1000.0) as i64), "seen": t.last_watched })
        }).collect::<Vec<_>>().into())
    }
    fn asking_tmdb(&self) -> bool {
        !matches!(self.known().status, Status::Off | Status::BadKey)
    }

    // ---- Home

    pub fn home(self: &std::sync::Arc<Self>, pill: &str) -> Res<Value> {
        let all = self.titles()?;
        let kid = self.profile()?.is_kid();
        let (busy, trouble) = self.standing();
        let trouble = trouble.map(|(text, out)| json!({ "text": text, "signedOut": out }));
        let c = client()?;
        if all.is_empty() || self.looks_empty() {
            let state = if trouble.is_some() { "failed" } else if busy || !c.fresh() { "loading" } else { "empty" };
            return Ok(json!({ "state": state, "trouble": trouble, "kid": kid, "rows": [], "plain": if state == "empty" && !kid { self.finds_page() } else { json!([]) } }));
        }
        let away = self.away().then_some("You're offline: your downloads play; other videos need internet.");
        self.tmdb.resolve_all(&all);
        let layout = self.layout();
        let pills = self.pills(&all)?;
        // The one picked may have nothing behind it any more.
        let pill = if pills.iter().any(|p| p["id"] == pill) { pill } else { "all" };
        let picked: Vec<Title>;
        let titles: &[Title] = if layout == "pills" && pill != "all" { picked = self.under(&all, pill)?; &picked } else { &all };
        let hidden = self.hidden();
        let (mine, channels) = (self.my_list()?, self.channels());
        let waiting = if kid { 0 } else { self.waiting_count(&self.all()?) };
        let known = self.known();
        let lib = Lib { titles, known: &known };
        let now = now();
        let going = continue_watching(titles, |t| lists::is_hidden(&hidden, t));
        let (top, week) = find::top_ten(titles, now);
        let newest = titles.iter().filter(|t| t.cat != Cat::Unsorted).max_by(|a, b| a.added.cmp(&b.added).then(std::cmp::Ordering::Greater)).or(titles.first());
        let pick = if layout == "sidebar" { None } else if layout == "top10" && top.len() >= 3 {
            Some((top[0], format!("#1 in your library{}", if week { " this week" } else { "" }), true))
        } else if let Some(x) = going.first() { Some((x.0, "Continue watching".into(), false)) } else { newest.map(|t| (t, "New in your library".into(), false)) };
        let hero = pick.map(|(t, kicker, tag)| {
            let i = lib.info(t);
            json!({ "id": t.id, "name": t.name, "kicker": kicker, "top": tag, "line": info_line(t, i), "overview": i.map(|i| &i.overview).filter(|o| !o.is_empty()), "pictures": pictures(t, None, i, true), "poster": poster(i, "w500"),
                "play": { "label": play_label(t), "key": next_up(t).0.file.key, "start": next_up(t).1 == How::Done } })
        });

        let mut rows: Vec<Option<Value>> = vec![];
        if self.away() { rows.push(row("downloads", "Downloads", "wide", self.download_cards()?, None)) }
        if layout == "top10" && top.len() >= 3 {
            rows.push(row("top", if week { "Top 10 in your library this week" } else { "Top 10 in your library" }, "numbers", top.iter().map(|t| lib.plain(t)).collect(), None));
        }
        rows.push(row("continue", "Continue watching", "wide", going.iter().map(|(t, v, how)| {
            let sub = if t.kind == Kind::Show { format!("{}{} · {}", if *how == How::Next { "Next: " } else { "" }, v.label(), v.name) } else { v.progress.map(|p| format!("{} left", duration((p.d - p.t).max(60.0)))).unwrap_or_default() };
            lib.plays(t, v, sub)
        }).collect(), None));
        rows.push(row("new", "New episodes", "wide", find::new_episodes(titles, now).into_iter().take(ROW).map(|(t, v, n)| {
            let mut c = lib.plays(t, v, format!("{} · {}{}", v.label(), find::added_ago(v.file.date, now), if n > 1 { format!(" · {n} new") } else { String::new() }));
            c["badge"] = json!("NEW");
            c
        }).collect(), None));
        let posters = |id: &str, title: &str, list: Vec<&Title>, more: Option<Value>| row(id, title, "posters", list.iter().take(ROW).map(|t| lib.plain(t)).collect(), more);
        let movies = find::recent_movies(titles);
        let n = movies.len();
        rows.push(posters("movies", "Recently added movies", movies, see_all(n, json!({ "browse": "movies" }))));
        rows.push(row("mylist", "My List", "wide", lists::on_list(titles, &mine).iter().take(ROW).map(|t| lib.placed(t)).collect(), None));
        rows.push(row("channels", "Channels", "channels", channels.iter().filter_map(|c| lib.channel(c)).collect(), None));
        let alike = Alike::new(titles, |t| lib.info(t));
        for (seed, list) in alike.because(3) {
            rows.push(row(&format!("because:{}", seed.id), format!("Because you watched {}", seed.name), "wide", list.iter().take(ROW).map(|t| lib.plain(t)).collect(), None));
        }
        for (cat, label) in [(Cat::Series, "Shows"), (Cat::Anime, "Anime")] {
            let list: Vec<_> = titles.iter().filter(|t| t.cat == cat).collect();
            rows.push(row(cat.id(), label, "wide", list.iter().take(ROW).map(|t| lib.plain(t)).collect(), see_all(list.len(), json!({ "browse": cat.id() }))));
        }
        rows.push(posters("unwatched", "Unwatched in your library", find::unwatched(titles), None));
        let from: Vec<_> = find::sources(titles, |_| String::new()).into_iter().filter(|s| s.titles.len() >= 2 && !s.id.starts_with("share:")).take(6).collect();
        for s in find::sources(titles, |id| self.share_name(id)).iter().filter(|s| s.id.starts_with("share:")) {
            rows.push(row(&s.id, format!("From {}", s.label), "wide", s.titles.iter().take(ROW).map(|t| lib.placed(t)).collect(), see_all(s.titles.len(), json!({ "source": s.id }))));
        }
        // One place holding everything says nothing about where things came from.
        for s in from.iter().filter(|_| from.len() > 1) {
            rows.push(row(&format!("from:{}", s.id), format!("From {}", s.label), "wide", s.titles.iter().take(ROW).map(|t| lib.placed(t)).collect(), see_all(s.titles.len(), json!({ "source": s.id }))));
        }
        let u = info::upcoming(lib.shows(), &info::today());
        rows.push(row("upcoming", "New & coming up", "wide", u.out.iter().filter(|x| x.days >= -7).map(|x| lib.aired(x)).chain(u.soon.iter().filter(|x| x.days <= 14).map(|x| lib.card(x.title, None, soon_sub(x)))).collect(), None));
        rows.push(row("watchlist", "On your Trakt watchlist", "wide", titles.iter().filter(|t| self.trakt_wants(t) == Some(true)).take(ROW).map(|t| lib.placed(t)).collect(), None));
        let loose: Vec<_> = titles.iter().filter(|t| t.cat == Cat::Unsorted).collect();
        rows.push(row("unsorted", "Unsorted · from your downloads", "wide", loose.iter().take(ROW).map(|t| lib.card(t, None, "Open to sort into Movies, TV Series or Anime".into())).collect(), see_all(loose.len(), json!({ "browse": "unsorted" }))));
        Ok(json!({
            "state": "ready", "away": away, "layout": layout, "pills": pills, "pill": pill, "kid": kid, "trouble": trouble, "busy": busy, "hero": hero, "empty": titles.is_empty(),
            "toSort": if waiting > 0 { json!(if waiting == 1 { "1 download to sort".into() } else { format!("{waiting} downloads to sort") }) } else { Value::Null }, "rows": rows.into_iter().flatten().collect::<Vec<_>>(),
        }))
    }
    /// Where things came from, for the list beside the pages.
    pub fn side_sources(&self) -> Vec<Value> {
        let all = self.titles().unwrap_or_default();
        find::sources(&all, |_| String::new()).iter().filter(|s| !s.id.starts_with("share:")).take(6).map(|s| json!({ "id": s.id, "name": s.label, "count": s.titles.len() })).collect()
    }
    fn under(&self, all: &[Title], pill: &str) -> Res<Vec<Title>> {
        Ok(match pill {
            "movies" => all.iter().filter(|t| t.cat == Cat::Movies).cloned().collect(),
            "shows" => all.iter().filter(|t| t.cat == Cat::Series).cloned().collect(),
            "anime" => all.iter().filter(|t| t.cat == Cat::Anime).cloned().collect(),
            "unwatched" => all.iter().filter(|t| t.cat != Cat::Unsorted && !t.videos.iter().any(Video::watched)).cloned().collect(),
            "kids" => {
                let known = self.known();
                let rated: Vec<Option<&Info>> = all.iter().map(|t| known.any(t)).collect();
                let mut out = vec![];
                for (t, i) in all.iter().zip(rated) {
                    if self.kids_say(t, i, 10)?.0 { out.push(t.clone()) }
                }
                out
            }
            _ => all.to_vec(),
        })
    }
    /// Only those with something behind them.
    fn pills(&self, all: &[Title]) -> Res<Vec<Value>> {
        if self.layout() != "pills" {
            return Ok(vec![]);
        }
        let mut out = vec![json!({ "id": "all", "name": "All" })];
        for (id, name) in [("movies", "Movies"), ("shows", "Shows"), ("anime", "Anime"), ("kids", "Kids"), ("unwatched", "Unwatched")] {
            if !self.under(all, id)?.is_empty() { out.push(json!({ "id": id, "name": name })) }
        }
        Ok(out)
    }

    // ---- Lists of titles

    pub fn browse(&self, cat: Cat, sort: &str, filters: &Filters) -> Res<Value> {
        let kid = self.profile()?.is_kid();
        let on = self.asking_tmdb();
        self.page(|lib| {
            let mut list: Vec<&Title> = lib.titles.iter().filter(|t| t.cat == cat).collect();
            match sort {
                "name" => list.sort_by(|a, b| crate::js::by_name(&a.name, &b.name)),
                "year" => list.sort_by_key(|t| std::cmp::Reverse(t.year.unwrap_or(0))),
                _ => {}
            }
            let shown: Vec<Value> = list.iter().filter(|t| filters.fits(t, lib.info(t))).map(|t| lib.plain(t)).collect();
            let (what, text) = match cat {
                Cat::Movies => ("movies", "Movies you add show up here, with posters and details."),
                Cat::Series => ("shows", "Shows you add show up here, sorted into seasons and episodes."),
                Cat::Anime => ("anime", "Anime you add shows up here, sorted into seasons and episodes."),
                Cat::Unsorted => ("unsorted videos", "Videos that aren't in a category yet show up here."),
            };
            let owned: Vec<Title> = list.iter().map(|t| (*t).clone()).collect();
            let sources: Vec<Value> = find::sources(&owned, |id| self.share_name(id)).iter().map(|s| json!({ "id": s.id, "name": s.label })).collect();
            json!({
                "name": cat_name(cat), "cards": shown, "all": list.len(), "filters": filters.count(), "offered": find::offered(&list, |t| lib.info(t)), "sources": if sources.len() > 1 { sources } else { vec![] },
                "count": if filters.count() > 0 { json!(format!("{} of {} titles", shown.len(), list.len())) } else { Value::Null },
                "empty": if list.is_empty() { json!({ "title": format!("No {what} yet"), "text": text, "add": (cat != Cat::Unsorted && !kid).then(|| format!("Add {what}")) }) } else { Value::Null },
                "collections": on && cat == Cat::Movies, "upcoming": on && matches!(cat, Cat::Series | Cat::Anime), "channels": matches!(cat, Cat::Series | Cat::Anime) && !list.is_empty(),
            })
        })
    }
    pub fn source(&self, id: &str) -> Res<Value> {
        self.page(|lib| {
            let s = find::sources(lib.titles, |id| self.share_name(id)).into_iter().find(|s| s.id == id);
            json!({ "name": s.as_ref().map_or("Nothing here any more".into(), |s| format!("From {}", s.label)), "cards": s.iter().flat_map(|s| &s.titles).map(|t| lib.placed(t)).collect::<Vec<_>>() })
        })
    }
    pub fn my_list_page(&self) -> Res<Value> {
        let mine = self.my_list()?;
        self.page(|lib| {
            let cards: Vec<Value> = lists::on_list(lib.titles, &mine).iter().map(|t| lib.placed(t)).collect();
            json!({ "name": "My List", "empty": if cards.is_empty() { json!({ "title": "Nothing on your list yet", "text": "Add titles from their page with My List." }) } else { Value::Null }, "cards": cards })
        })
    }
    pub fn upcoming(&self) -> Res<Value> {
        let kid = self.profile()?.is_kid();
        let on = self.asking_tmdb();
        self.tmdb.refresh_airing(&self.titles()?);
        self.page(|lib| {
            let today = info::today();
            let shows = lib.shows();
            let u = info::upcoming(shows.iter().copied(), &today);
            let mut lacking: Vec<(&Title, String)> = shows.iter().filter(|_| !kid).map(|(t, i)| (*t, info::missing(t, i, &today).gaps_text())).filter(|x| !x.1.is_empty()).collect();
            lacking.sort_by(|a, b| crate::js::by_name(&a.0.name, &b.0.name));
            let part = |title: &str, note: &str, cards: Vec<Value>| (!cards.is_empty()).then(|| json!({ "title": title, "note": note, "cards": cards }));
            let parts: Vec<Value> = [
                part("Out now", "", u.out.iter().map(|x| lib.aired(x)).collect()),
                part("Coming up", "", u.soon.iter().map(|x| lib.card(x.title, None, soon_sub(x))).collect()),
                part("Coming back", "Another season is planned; no date yet.", u.returning.iter().map(|t| lib.card(t, None, "Date not announced".into())).collect()),
                part("Missing episodes", "Already out, but not in your library.", lacking.into_iter().map(|(t, sub)| lib.card(t, None, sub)).collect()),
            ].into_iter().flatten().collect();
            let empty = if !on { "Episode dates come from TMDB: turn on movie & show info in Settings to see them." } else if !parts.is_empty() { "" }
                else if lib.titles.iter().any(|t| t.kind == Kind::Show) { "Nothing new or coming up for your shows right now." } else { "Add a show and its new episodes show up here." };
            json!({ "on": on, "parts": parts, "empty": empty })
        })
    }

    // ---- One title

    pub fn title_page(&self, id: &str, season: Option<i64>) -> Res<Value> {
        let t = self.title(id)?;
        let (all, p) = (self.titles()?, self.profile()?);
        let kid = p.is_kid();
        self.tmdb.resolve(&t);
        let i = self.known().info(&t).cloned();
        let i = i.as_ref();
        let (up, how) = next_up(&t);
        let cur = season.filter(|s| t.seasons.contains(s)).or(up.season).or(t.seasons.first().copied()).unwrap_or(1);
        // Names, stories and pictures of its episodes; anime's numbers may be others there.
        let named: Vec<Episode> = i.filter(|i| i.kind == Some(Sort::Tv)).and_then(|i| self.tmdb.episodes(i.id, cur).ok()).unwrap_or_default();
        let collection = i.filter(|i| i.kind == Some(Sort::Movie)).and_then(|i| i.collection.as_ref()).and_then(|c| self.tmdb.collection(c.id).ok());
        let kids = self.kids_line(&t)?;
        let party = self.party_there();
        let my = lists::on_list(std::slice::from_ref(&t), &self.my_list()?).len() == 1;
        let hidden = lists::is_hidden(&self.hidden(), &t);
        let on = self.asking_tmdb();
        let chosen: HashMap<String, String> = self.device.get("nimbustv-versions").unwrap_or_default();
        let known = self.known();
        let lib = Lib { titles: &all, known: &known };
        let show = t.kind == Kind::Show;
        let these: Vec<&Video> = t.videos.iter().filter(|v| !show || v.season.unwrap_or(1) == cur).collect();
        let own = |v: &&Video| !v.file.src.starts_with("share:");
        let mine = t.all().filter(own).count();
        let what = if !show { String::new() } else if t.seasons.len() > 1 { format!("season {cur} ") } else { "all ".into() };
        let done = these.iter().all(|v| v.finished());
        let line = |v: &Video| {
            let e = named.iter().find(|e| Some(e.e) == v.episode);
            let facts = [v.progress.map(|p| p.d).filter(|d| *d > 1.0).or(e.and_then(|e| e.runtime).map(|r| r * 60.0)).map(duration).unwrap_or_default(), if v.sidecars.len() + v.art.subs.len() > 0 { "Subtitles".into() } else { String::new() }];
            json!({
                "key": v.file.key, "n": v.episode, "name": e.map(|e| &e.name).filter(|n| !n.is_empty()).unwrap_or(&v.name), "overview": e.map(|e| &e.overview).filter(|o| !o.is_empty()),
                "pictures": e.and_then(|e| e.still.as_ref()).map(|s| format!("tmdb:w300{s}")).into_iter().chain(own_pictures(v, false)).collect::<Vec<_>>(),
                "progress": far(v), "watched": v.finished(), "facts": facts.into_iter().filter(|f| !f.is_empty()).collect::<Vec<_>>().join(" · "),
                "versions": if v.versions.is_empty() { Value::Null } else { versions(&t, v, &chosen) }, "download": self.download_act(&t, &[v], ""),
            })
        };
        let today = info::today();
        let tv = i.filter(|i| i.kind == Some(Sort::Tv));
        let film_count = |n: usize, of: usize| format!("{n} of {of} in your library");
        let person = |p: &info::Person, sub: Option<&String>| json!({ "id": p.id, "name": p.name, "sub": sub, "pictures": p.photo.iter().map(|f| format!("tmdb:w185{f}")).collect::<Vec<_>>() });
        let crew: Vec<Value> = i.map(|i| i.makers().into_iter().map(|(l, who)| json!({ "label": l, "people": who.iter().map(|p| json!({ "id": if kid { None } else { p.id }, "name": p.name })).collect::<Vec<_>>() })).collect()).unwrap_or_default();
        Ok(json!({
            "id": t.id, "name": t.name, "show": show, "cat": t.cat.id(), "catName": cat_name(t.cat), "pictures": pictures(&t, None, i, true), "poster": poster(i, "w500"),
            "badges": badges(&if show { vec![&*up.file] } else { t.all().map(|v| &*v.file).collect() }).into_iter().map(Into::into).chain(self.share_of(&t)).collect::<Vec<String>>(), "subtitles": t.videos.iter().any(|v| v.sidecars.len() + v.art.subs.len() > 0),
            "rating": i.and_then(|i| i.rating).map(|r| format!("{r:.1}")), "facts": info::facts(&t, i), "overview": i.map(|i| &i.overview).filter(|o| !o.is_empty()), "crew": crew,
            "next": (show && how != How::Done).then(|| format!("{}: {} · {}", if how == How::Resume { "Resume" } else { "Up next" }, up.label(), up.name)),
            "left": up.progress.filter(|_| how == How::Resume).map(|p| json!({ "progress": p.t / p.d, "text": format!("{} left", duration((p.d - p.t).max(60.0))) })),
            "play": { "label": play_label(&t), "key": up.file.key, "start": how == How::Done }, "startOver": (how == How::Resume).then_some(&up.file.key), "shuffle": show && t.videos.len() > 1,
            "extras": self.extras(&t, party), "download": self.download_act(&t, &these, &if show { if t.seasons.len() > 1 { format!("season {cur}") } else { "all episodes".into() } } else { String::new() }), "myList": my, "watched": { "on": done, "label": format!("Mark {what}{}", if done { "unwatched" } else { "watched" }), "keys": these.iter().map(|v| &v.file.key).collect::<Vec<_>>() },
            "trailer": i.and_then(|i| i.trailer.as_ref()).map(|t| json!({ "name": t.name, "url": format!("https://www.youtube.com/watch?v={}", t.key) })),
            "hidden": (t.last_watched != 0 && matches!(how, How::Resume | How::Next)).then_some(hidden),
            "unsorted": !kid && t.cat == Cat::Unsorted && mine > 0,
            "remove": (!kid && mine > 0).then(|| format!("{}, its artwork and subtitles are deleted from your Telegram. This can't be undone.{}",
                if mine == 1 { "The video".into() } else { format!("All {mine} videos{}", if mine > t.videos.len() { " (every version)" } else { "" }) }, if mine < t.all().count() { " Copies shared with you stay." } else { "" })),
            "kids": if kid { Value::Null } else { kids }, "findInfo": (!kid && on && t.cat != Cat::Unsorted).then_some(if i.is_some() { "Wrong info?" } else { "Find info" }),
            "airing": tv.and_then(|i| airing(&t, i, &today)), "missing": tv.filter(|_| !kid).map(|i| { let m = info::missing(&t, i, &today); [m.gaps_text(), m.seasons_text()].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · ") }).filter(|x| !x.is_empty()),
            "season": show.then_some(cur), "seasons": if show && t.seasons.len() > 1 { t.seasons.clone() } else { vec![] }, "episodes": if show { these.iter().map(|v| line(v)).collect() } else { vec![] },
            "file": (!show && t.videos[0].versions.is_empty()).then_some(&t.videos[0].file.name), "versions": if !show && !t.videos[0].versions.is_empty() { versions(&t, &t.videos[0], &chosen) } else { Value::Null },
            "collection": collection.as_ref().filter(|c| c["parts"].as_array().is_some_and(|p| p.len() > 1)).map(|c| { let (films, have) = lib.films(c, Some(&t)); json!({ "id": c["id"], "name": c["name"], "count": film_count(have, films.len()), "films": films }) }),
            "starring": i.map(|i| i.cast.iter().take(3).map(|p| p.name.as_str()).collect::<Vec<_>>().join(", ")),
            "cast": i.filter(|_| !kid).map(|i| i.crew.iter().map(|p| person(p, p.job.as_ref())).chain(i.cast.iter().map(|p| person(p, p.character.as_ref()))).collect::<Vec<_>>()).unwrap_or_default(),
            "more": Alike::new(&all, |t| lib.info(t)).more(&t).into_iter().map(|t| lib.placed(t)).collect::<Vec<_>>(),
        }))
    }
    /// More that can be done with it: acts like those of a plain page.
    fn extras(&self, t: &Title, party: bool) -> Vec<Value> {
        self.trakt_wants(t).map(|on| act("watchlist", if on { "Remove from Trakt watchlist" } else { "Add to Trakt watchlist" }, json!({ "ask": { "call": "tvTraktWant", "id": t.id, "on": !on } }))).into_iter()
            .chain(party.then(|| act("together", "Watch together", json!({ "open": { "call": "tvPartyPage", "id": t.id } })))).collect()
    }
    /// What the kids profiles there are may see of it. The oldest one speaks for all, unless they differ.
    fn kids_line(&self, t: &Title) -> Res<Value> {
        let mut ages = self.kid_ages()?;
        ages.sort_unstable();
        ages.dedup();
        let Some(oldest) = ages.last().copied() else { return Ok(Value::Null) };
        let i = self.known().any(t).cloned();
        let each = ages.iter().map(|a| Ok(self.kids_say(t, i.as_ref(), *a)?.0)).collect::<Res<Vec<bool>>>()?;
        let (on, why) = self.kids_say(t, i.as_ref(), oldest)?;
        let some = each.contains(&true) && each.contains(&false);
        let words = match why { "rated" => "Rated for children", "rating" => "Not rated for children", "allowed" => "Allowed by hand", "hidden" => "Hidden by hand", _ => "No age rating: hidden from kids" };
        Ok(json!({ "on": on, "label": if some { "Older kids can watch" } else if on { "Kids can watch" } else { "Hidden from kids" }, "why": words, "byHand": matches!(why, "allowed" | "hidden") }))
    }

    // ---- Search and people

    pub fn search(&self, query: &str) -> Res<Value> {
        let q = query.trim();
        let kid = self.profile()?.is_kid();
        let recent = if q.is_empty() && !kid { self.recent() } else { vec![] };
        self.page(|lib| {
            let info = |t: &Title| lib.info(t);
            if q.is_empty() {
                return json!({ "recent": recent, "genres": find::genres(lib.titles, info).into_iter().take(12).collect::<Vec<_>>() });
            }
            let name_of = |t: &Title, v: &Video| {
                let m = lib.known.matches.get(&t.id)?.as_ref().filter(|m| m.kind == Sort::Tv)?;
                lib.known.season(m.id, v.season.unwrap_or(1))?.iter().find(|e| Some(e.e) == v.episode).map(|e| e.name.clone())
            };
            let titles: Vec<Value> = find::titles(lib.titles, q, info).into_iter().map(|(t, why)| lib.card(t, None, why.map_or_else(|| meta_line(t), |w| format!("{w} · {}", meta_line(t))))).collect();
            let episodes: Vec<Value> = find::episodes(lib.titles, q, name_of, 12).into_iter().map(|(t, v, n)| {
                let mut c = lib.plays(t, v, t.name.clone());
                c["name"] = json!(format!("{} · {n}", v.label()));
                c
            }).collect();
            let mut people: Vec<(i64, Value)> = vec![];
            if q.chars().count() >= 2 && !kid {
                let mut seen = HashSet::new();
                for i in lib.titles.iter().filter_map(|t| lib.info(t)) {
                    for p in i.crew.iter().chain(&i.cast) {
                        let score = find::score(q, &p.name, &[]);
                        if score > 0 && p.id.is_some_and(|id| seen.insert(id)) {
                            people.push((score, json!({ "id": p.id, "name": p.name, "sub": p.job.as_deref().unwrap_or("Cast"), "pictures": p.photo.iter().map(|f| format!("tmdb:w185{f}")).collect::<Vec<_>>() })));
                        }
                    }
                }
                people.sort_by_key(|p| std::cmp::Reverse(p.0));
                people.truncate(8);
            }
            json!({ "titles": titles, "episodes": episodes, "people": people.into_iter().map(|p| p.1).collect::<Vec<_>>() })
        })
    }
    pub fn person(&self, id: i64) -> Res<Value> {
        let p = self.tmdb.person(id).map_err(|e| Fail::from(e.words()))?;
        self.page(|lib| {
            let empty = vec![];
            let credits = p["credits"].as_array().unwrap_or(&empty);
            let mut mine: Vec<(&Title, Option<String>)> = vec![];
            let mut here = HashSet::new();
            for t in lib.titles {
                let Some(m) = lib.known.matches.get(&t.id).and_then(Option::as_ref) else { continue };
                let kind = if m.kind == Sort::Movie { "movie" } else { "tv" };
                let c = credits.iter().find(|c| c["type"] == kind && c["id"] == m.id);
                let listed = lib.info(t).and_then(|i| i.cast.iter().chain(&i.crew).find(|x| x.id == Some(id)));
                if c.is_some() || listed.is_some() {
                    here.insert((kind, m.id));
                    mine.push((t, c.and_then(|c| c["role"].as_str().map(str::to_string)).or_else(|| listed.and_then(|l| l.character.clone().or(l.job.clone())))));
                }
            }
            mine.sort_by_key(|x| std::cmp::Reverse(x.0.year.unwrap_or(0)));
            let date = |k: &str| p[k].as_str().and_then(|d| chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").ok()).map(|d| d.format("%B %-d, %Y").to_string());
            let facts = [p["known"].as_str().map(str::to_string), date("born").map(|d| format!("Born {d}{}", p["place"].as_str().map(|x| format!(" in {x}")).unwrap_or_default())), date("died").map(|d| format!("Died {d}"))];
            let others: Vec<Value> = credits.iter().filter(|c| !here.contains(&(c["type"].as_str().unwrap_or_default(), c["id"].as_i64().unwrap_or(0)))).take(18).map(|c| json!({
                "name": c["title"], "sub": ([c["year"].as_i64().map(|y| y.to_string()), c["role"].as_str().map(str::to_string)].into_iter().flatten().collect::<Vec<_>>().join(" · ")), "overview": c["overview"], "poster": c["poster"].as_str().map(|p| format!("tmdb:w342{p}")),
            })).collect();
            json!({
                "id": id, "name": p["name"], "pictures": p["photo"].as_str().map(|f| format!("tmdb:w300{f}")).into_iter().collect::<Vec<_>>(), "facts": facts.into_iter().flatten().collect::<Vec<_>>().join(" · "), "bio": p["bio"],
                "mine": mine.into_iter().map(|(t, role)| lib.card(t, None, role.filter(|r| !r.is_empty()).unwrap_or_else(|| meta_line(t)))).collect::<Vec<_>>(), "others": others,
            })
        })
    }
    pub fn collections(&self) -> Res<Value> {
        self.page(|lib| {
            let mut groups: Vec<(&info::Collection, Vec<&Title>)> = vec![];
            for (id, t) in lib.by_tmdb() {
                let Some(c) = lib.info(t).filter(|i| i.id == id).and_then(|i| i.collection.as_ref()) else { continue };
                match groups.iter_mut().find(|g| g.0.id == c.id) { Some(g) => g.1.push(t), None => groups.push((c, vec![t])) }
            }
            groups.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then_with(|| crate::js::by_name(&a.0.name, &b.0.name)));
            json!({ "collections": groups.into_iter().map(|(c, l)| json!({ "id": c.id, "name": c.name, "sub": format!("{} in your library", counted(l.len(), "movie", "movies")),
                "pictures": c.backdrop.iter().map(|b| format!("tmdb:w780{b}")).chain(own_pictures(face(l[0]), false)).collect::<Vec<_>>() })).collect::<Vec<_>>() })
        })
    }
    pub fn collection(&self, id: i64) -> Res<Value> {
        let c = self.tmdb.collection(id).map_err(|e| Fail::from(e.words()))?;
        self.page(|lib| {
            let (films, have) = lib.films(&c, None);
            json!({ "id": id, "name": c["name"], "overview": c["overview"], "pictures": c["backdrop"].as_str().map(|b| format!("tmdb:w1280{b}")).into_iter().collect::<Vec<_>>(), "count": format!("{have} of {} in your library", films.len()), "films": films })
        })
    }
    /// "Find info": what TMDB has by this name.
    pub fn look_for(&self, t: &Title, query: &str) -> Res<Value> {
        let found = self.tmdb.search_for(query, crate::tmdb::sort_of(t), None).map_err(|e| Fail::from(e.words()))?;
        let matches = self.known();
        let now = matches.info(t).map(|i| i.id);
        Ok(json!({ "name": t.name, "query": query, "matched": now.is_some(), "list": found.iter().take(10).map(|r| json!({ "id": r.id, "name": r.title.as_ref().or(r.name.as_ref()), "year": r.year(), "overview": r.overview, "poster": r.poster_path.as_ref().map(|p| format!("tmdb:w185{p}")), "now": Some(r.id) == now })).collect::<Vec<_>>() }))
    }

    // ---- Channels

    pub fn channel_page(&self) -> Res<Value> {
        let list = self.channels();
        self.page(|lib| {
            let mut shows: Vec<&Title> = lib.titles.iter().filter(|t| t.kind == Kind::Show && t.cat != Cat::Unsorted).collect();
            shows.sort_by(|a, b| crate::js::by_name(&a.name, &b.name));
            json!({ "channels": list.iter().map(|c| { let mut x = lib.channel(c).unwrap_or_else(|| json!({ "id": c.id, "name": c.name, "sub": "None of its shows are in your library", "pictures": [] })); x["shows"] = json!(c.shows); x["made"] = json!(c.name == lists::channel_name(&c.shows_in(lib.titles).iter().map(|t| t.name.as_str()).collect::<Vec<_>>())); x["names"] = json!(c.shows_in(lib.titles).iter().map(|t| t.name.as_str()).collect::<Vec<_>>().join(", ")); x }).collect::<Vec<_>>(),
                "shows": shows.into_iter().map(|t| { let mut c = lib.plain(t); c["show"] = json!(lists::key(t)); c["episodes"] = json!(counted(t.videos.len(), "episode", "episodes")); c }).collect::<Vec<_>>() })
        })
    }
    pub fn save_channel(&self, id: Option<&str>, name: &str, shows: &[String]) -> Res<Value> {
        if shows.is_empty() {
            return Err("Pick at least one show.".into());
        }
        let titles = self.titles()?;
        let mut names: Vec<&str> = titles.iter().filter(|t| shows.contains(&lists::key(t))).map(|t| t.name.as_str()).collect();
        names.sort_by(|a, b| crate::js::by_name(a, b));
        let name = if name.trim().is_empty() { lists::channel_name(&names) } else { name.trim().chars().take(60).collect() };
        let mut list = self.channels();
        match list.iter_mut().find(|c| Some(c.id.as_str()) == id) {
            Some(c) => { c.name = name; c.shows = shows.to_vec(); }
            None => list.push(Channel { id: format!("{:x}", now()), name, shows: shows.to_vec(), seen: vec![] }),
        }
        self.set_channels(&list);
        self.channel_page()
    }
    pub fn drop_channel(&self, id: &str) -> Res<Value> {
        let mut list = self.channels();
        list.retain(|c| c.id != id);
        self.set_channels(&list);
        self.channel_page()
    }
    /// What it plays next, after `on` (a video's key). It counts as played by the channel, not as watched.
    pub fn channel_next(&self, id: &str, on: Option<&str>) -> Res<Value> {
        let titles = self.titles()?;
        let mut list = self.channels();
        let c = list.iter_mut().find(|c| c.id == id).ok_or_else(|| Fail::from("That channel is gone."))?;
        let playing = on.and_then(|k| titles.iter().find_map(|t| t.find(k).map(|(_, main)| (t.id.as_str(), main.id.as_str()))));
        let (t, v) = c.next(&titles, playing, random).ok_or_else(|| Fail::from("None of this channel's shows are in your library."))?;
        c.played(v);
        let out = json!({ "id": t.id, "key": v.file.key, "channel": c.name });
        self.set_channels(&list);
        Ok(out)
    }

    // ---- The player

    /// What plays: its names, where to start, the one after it, and the pictures along its length.
    /// On a channel, that's what comes next instead, and it starts at its beginning.
    pub fn playing(&self, id: Option<&str>, key: &str, channel: Option<&str>, by_itself: bool, at: Option<f64>) -> Res<Value> {
        let at = self.party_start_at(key).or(at);
        // Asked before what's known is held: the party looks there too.
        let together = self.party_there().then_some(if self.in_party() { "Watch party…" } else { "Watch together…" });
        let titles = self.titles()?;
        let (t, v, main) = titles.iter().filter(|t| id.is_none_or(|i| t.ids().any(|x| x == i))).find_map(|t| t.find(key).map(|(v, m)| (t, v, m))).ok_or_else(gone)?;
        let mut channels = self.channels();
        let on = channels.iter_mut().find(|c| Some(c.id.as_str()) == channel);
        let random_one = on.as_ref().and_then(|c| c.next(&titles, Some((&t.id, &main.id)), random));
        let on = on.map(|c| { c.played(main); c.name.clone() });
        if on.is_some() {
            self.kept_channels(&channels);
        }
        if on.is_some() { lock(&self.on_channel).insert(key.to_string()); } else { lock(&self.on_channel).remove(key); }
        let after = if t.kind == Kind::Show { t.videos.iter().position(|x| x.file.key == main.file.key).and_then(|i| t.videos.get(i + 1)) } else { None };
        let known = self.known();
        let i = known.info(t);
        let lib = Lib { titles: &titles, known: &known };
        let named = |v: &Video| i.filter(|i| i.kind == Some(Sort::Tv)).and_then(|i| known.season(i.id, v.season.unwrap_or(1))?.iter().find(|e| Some(e.e) == v.episode)).map(|e| e.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| v.name.clone());
        let line = |v: &Video| if t.kind == Kind::Show { format!("{}{}", if v.episode.is_some() { format!("{} · ", v.label()) } else { String::new() }, named(v)) } else { t.year.map(|y| y.to_string()).unwrap_or_default() };
        let from = self.place_of(&v.file.key).into_iter().chain(main.progress).max_by_key(|p| p.at).filter(|p| p.started() && on.is_none()).map(|p| p.t);
        let dozed = self.opened(&titles, t, v, channel, by_itself, at, from.unwrap_or(0.0));
        // Nothing comes after it: something like it, then.
        let like = if on.is_none() && after.is_none() { let a = Alike::new(&titles, |t| known.info(t)); a.like(t, 1, true, |_| false).first().map(|t| lib.plays(t, next_up(t).0, info_line(t, known.info(t)))) } else { None };
        let subs = crate::watching::subtitles(v);
        Ok(json!({
            "channel": on, "id": t.id, "key": v.file.key, "name": t.name, "line": line(v), "show": t.kind == Kind::Show, "from": at.or(from), "dozed": dozed, "like": like, "speaks": self.languages(&t.id, &subs), "together": together.filter(|_| on.is_none()), "findSubs": self.subs_there() && !v.file.src.starts_with("share:"), "length": v.runtime(), "pictures": pictures(t, None, i, true), "poster": poster(i, "w500"),
            "subtitles": subs.iter().map(|s| json!({ "key": s.key, "language": s.label })).collect::<Vec<_>>(),
            "pictures": lib.plays(t, main, String::new())["pictures"],
            "sheets": v.art.trick.iter().map(|f| &f.key).collect::<Vec<_>>(), "tile": tile(v),
            "next": if on.is_some() { json!(random_one.map(|(t, n)| { let mut c = lib.plays(t, n, format!("{}{}", if n.episode.is_some() { format!("{} · ", n.label()) } else { String::new() }, n.name)); c["name"] = json!(t.name); c["progress"] = Value::Null; c })) }
                else { json!(after.map(|n| { let mut c = lib.plays(t, n, line(n)); c["name"] = json!(t.name); c })) },
            "versions": if main.versions.is_empty() { Value::Null } else { json!(main.copies().map(|c| json!({ "key": c.file.key, "label": quality(&c.file).label, "size": size(c.file.size) })).collect::<Vec<_>>()) },
        }))
    }
    /// One nobody has watched, else any.
    pub fn shuffled(&self, t: &Title) -> Value {
        let new: Vec<&Video> = t.videos.iter().filter(|v| !v.watched()).collect();
        let from = if new.is_empty() { t.videos.iter().collect() } else { new };
        json!({ "id": t.id, "key": from[((random() * from.len() as f64) as usize).min(from.len() - 1)].file.key })
    }

    // ---- Pictures

    /// The first of these there is, as a file on this device.
    pub fn picture(&self, from: &[String]) -> Res<Value> {
        let c = client()?;
        let folder = c.cache().join("tv-pictures");
        for p in from {
            let Some((kind, what)) = p.split_once(':') else { continue };
            if kind == "thumb" {
                if let Ok(at @ Value::String(_)) = wait(c.thumbnail(what)) {
                    return Ok(at);
                }
                continue;
            }
            let to = folder.join(format!("{}.jpg", sha(p)));
            if to.exists() {
                return Ok(json!(to));
            }
            let one = { lock(&FETCHING).entry(p.clone()).or_default().clone() };
            let _one = lock(&one);
            if !to.exists() {
                let bytes = match kind {
                    "tmdb" => self.tmdb.picture(what),
                    "art" => wait(c.read(what, 0, 8 << 20)).ok(),
                    _ => None,
                };
                lock(&FETCHING).remove(p);
                let Some(bytes) = bytes.filter(|b| !b.is_empty()) else { continue };
                // Whole or not at all: another call may be waiting for it.
                let part = to.with_extension("part");
                if std::fs::create_dir_all(&folder).and_then(|()| std::fs::write(&part, bytes)).and_then(|()| std::fs::rename(&part, &to)).is_err() {
                    continue;
                }
            }
            return Ok(json!(to));
        }
        Ok(Value::Null)
    }
    /// Your year in Nimbus TV, in words.
    pub fn time(&self, year: Option<i64>) -> Res<Value> {
        #[allow(unused_mut)]
        let mut log = self.watch_time();
        #[cfg(feature = "demo")]
        if self.demo {
            log = crate::demo::year(&self.titles()?, log);
        }
        let years = log.years();
        let y = year.or(years.first().copied()).and_then(|y| log.summary(y));
        self.page(|lib| {
            let Some(y) = &y else { return json!({ "name": "Your year", "years": [], "empty": "Nothing counted yet. Watch something, and how long you watched shows up here." }) };
            let n = |k: &str| y[k].as_i64().unwrap_or(0);
            let long = |v: &Value| lists::how_long(v.as_i64().unwrap_or(0));
            let of: HashMap<String, &Title> = lib.titles.iter().map(|t| (lists::key(t), t)).collect();
            let kinds = [("movies", "movie", "movies"), ("shows", "show", "shows")].iter().filter(|k| n(k.0) > 0).map(|k| counted(n(k.0) as usize, k.1, k.2)).collect::<Vec<_>>().join(", ");
            let mut stats = vec![
                json!({ "label": "Time watched", "value": long(&y["secs"]), "sub": kinds }),
                json!({ "label": "Days you watched", "value": n("days").to_string(), "sub": "" }),
                json!({ "label": "Most in a day", "value": long(&y["best"]["secs"]), "sub": day(y["best"]["day"].as_str().unwrap_or_default()) }),
            ];
            if let Some(b) = y.get("binge") {
                let name = b["id"].as_str().and_then(|i| of.get(i)).map_or_else(|| b["name"].as_str().unwrap_or_default(), |t| &t.name);
                stats.push(json!({ "label": "Longest binge", "value": counted(b["episodes"].as_u64().unwrap_or(0) as usize, "episode", "episodes"), "sub": format!("{name}, {}", long(&b["secs"])) }));
            }
            let months: Vec<i64> = y["months"].as_array().into_iter().flatten().filter_map(Value::as_i64).collect();
            let most = months.iter().copied().max().unwrap_or(0).max(1);
            let months: Vec<Value> = months.iter().zip(MONTHS).map(|(s, m)| json!({
                "name": &m[..3], "of": *s as f64 / most as f64, "label": match s { 0 => String::new(), 1..=3599 => format!("{} m", s / 60), _ => format!("{} h", (s + 1800) / 3600) },
                "about": format!("{m}: {}", if *s > 0 { lists::how_long(*s) } else { "nothing".into() }),
            })).collect();
            let top: Vec<Value> = y["top"].as_array().into_iter().flatten().take(10).map(|t| match t["id"].as_str().and_then(|i| of.get(i)) {
                Some(x) => { let mut c = lib.plain(x); c["sub"] = json!(long(&t["s"])); c }
                None => json!({ "id": null, "name": t["n"], "sub": format!("{}, no longer in your library", long(&t["s"])), "pictures": [] }),
            }).collect();
            json!({
                "name": format!("Your {}", n("year")), "years": years, "year": y["year"], "stats": stats, "months": months, "top": top,
                "about": y["since"].as_str().map_or("Counted on this device.".to_string(), |d| format!("Counted on this device since {}.", day(d))),
            })
        })
    }
}
const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/// "12-22" as "22 December".
fn day(d: &str) -> String {
    let (m, d) = d.split_once('-').and_then(|(m, d)| Some((m.parse::<usize>().ok()?, d.parse::<u32>().ok()?))).unwrap_or((0, 0));
    MONTHS.get(m.wrapping_sub(1)).map_or(String::new(), |m| format!("{d} {m}"))
}
static FETCHING: std::sync::LazyLock<Mutex<HashMap<String, std::sync::Arc<Mutex<()>>>>> = std::sync::LazyLock::new(Mutex::default);

fn random() -> f64 {
    let n = std::hash::BuildHasher::hash_one(&std::collections::hash_map::RandomState::new(), 0);
    (n >> 11) as f64 / (1u64 << 53) as f64
}
/// Every copy of a movie or an episode.
pub(crate) fn versions(t: &Title, main: &Video, chosen: &HashMap<String, String>) -> Value {
    let slot = t.version_key(main);
    let picked = chosen.get(&slot);
    let n = main.versions.len();
    json!({ "slot": slot, "title": format!("{} versions", n + 1), "list": main.copies().map(|v| {
        let label = quality(&v.file).label;
        let label = if label.is_empty() { "Video".to_string() } else { label };
        let here = v.file.key == main.file.key;
        json!({ "key": v.file.key, "label": label, "facts": ([size(v.file.size), duration(crate::versions::of_media(&v.file, "dur").unwrap_or(0.0))].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · ")), "name": v.file.name,
            "here": here, "picked": picked == Some(&v.file.key), "shared": v.file.src.starts_with("share:"),
            "remove": format!("{label} · {}. It's deleted from your Telegram with its own subtitles and artwork; the other {}, and so does where you are in it. This can't be undone.", size(v.file.size), if n == 1 { "version stays".into() } else { format!("{n} versions stay") }) })
    }).collect::<Vec<_>>() })
}
fn airing(t: &Title, i: &Info, today: &str) -> Option<String> {
    let u = info::upcoming([(t, i)], today);
    if let Some(x) = u.soon.first() {
        let name = Some(x.air.name.as_str()).filter(|n| !n.is_empty() && !crate::pattern!(r"^Episode \d+$").is_match(n)).map(|n| format!(" “{n}”")).unwrap_or_default();
        return Some(format!("Next episode: {}{name} · {}", air_label(&x.air), x.when));
    }
    if let Some(x) = u.out.first().filter(|x| x.days >= -7) {
        return Some(format!("New episode {} · {}{}", air_label(&x.air), x.when, if x.missing == Some(true) { " · not in your library yet" } else { "" }));
    }
    Some(match i.status.as_deref()? { "Ended" => "This show has ended.", "Canceled" => "This show was cancelled.", "Returning Series" => "Another season is planned; no date yet.", _ => return None }.into())
}
impl Lib<'_> {
    /// Out and here: it plays; otherwise the show opens.
    fn aired(&self, x: &info::Aired) -> Value {
        match x.have { Some(v) => self.plays(x.title, v, out_sub(x)), None => self.card(x.title, None, out_sub(x)) }
    }
    fn channel(&self, c: &Channel) -> Option<Value> {
        let shows = c.shows_in(self.titles);
        let first = shows.first()?;
        Some(json!({ "id": c.id, "name": c.name, "sub": format!("{} · {}", counted(shows.len(), "show", "shows"), counted(shows.iter().map(|t| t.videos.len()).sum(), "episode", "episodes")), "pictures": pictures(first, None, self.info(first), false), "channel": true }))
    }
    /// A collection's films, and how many of them are here.
    fn films(&self, c: &Value, now: Option<&Title>) -> (Vec<Value>, usize) {
        let (here, today, mut have) = (self.by_tmdb(), info::today(), 0);
        let films = c["parts"].as_array().into_iter().flatten().map(|p| {
            let mine = p["id"].as_i64().and_then(|id| here.get(&id));
            have += usize::from(mine.is_some());
            let on = mine.is_some_and(|t| now.is_some_and(|n| n.id == t.id));
            let year = p["year"].as_i64().map(|y| y.to_string()).unwrap_or_default();
            let sub = if on { "You're here".into() } else if mine.is_some() { "In your library".into() } else if p["date"].as_str().is_some_and(|d| *d > *today) { format!("Coming {year}").trim().into() } else { year };
            json!({ "id": mine.map(|t| &t.id), "here": on, "name": p["title"], "sub": sub, "overview": p["overview"], "poster": p["poster"].as_str().map(|p| format!("tmdb:w342{p}")) })
        }).collect();
        (films, have)
    }
}
