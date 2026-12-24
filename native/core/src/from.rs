//! Adding videos that are in Telegram already (src/importer.ts): from Nimbus's own storage, or any group, channel or chat of this
//! account. Telegram copies them, so nothing is uploaded again, and the originals stay where they are.
//!
//! Not copied: what's in Nimbus's vault or trash, earlier versions, and files over 2 GB (they're stored in parts, and a copy can't say
//! how those go together).
use crate::adding::folder;
use crate::app::{lock, Res, Tv};
use crate::library::Cat;
use crate::names::{is_video_name, parse_name};
use crate::pattern;
use crate::plain::{act, field, fill, main, Plain};
use nimbus_core::client::{Client, Copied, Op, Turn};
use nimbus_core::ffi::{client, wait, Fail};
use nimbus_core::meta::{CloudFile, Meta};
use nimbus_core::telegram::Kind;
use serde_json::{json, Value};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// How many of a list are shown at first, and with each "more".
const SHOWN: usize = 100;

#[derive(Clone, Default)]
pub struct Place { pub chat: String, pub title: String, pub nimbus: bool, pub words: String }
#[derive(Clone)]
pub struct Video { pub key: String, pub name: String, pub size: i64, pub folder: String, pub date: i64 }
#[derive(Default)]
struct Open {
    place: Place,
    cat: Option<Cat>,
    topics: Vec<(i64, String)>,
    topic: Option<i64>,
    show: String,
    q: String,
    videos: Vec<Video>,
    /// Too large to be copied.
    split: usize,
    /// Where older videos, and older files that are videos, start.
    next: [Option<i64>; 2],
    limit: usize,
    picked: HashSet<String>,
    /// Being read, or copied from.
    reading: bool,
    copying: Option<Arc<Op>>,
    trouble: String,
    said: String,
    /// Which reading it is: a slow answer for what isn't open any more is dropped.
    turn: u64,
}
#[derive(Default)]
pub struct Elsewhere {
    places: Vec<Place>,
    read: bool,
    reading: bool,
    trouble: String,
    open: Open,
}
/// What's different about the open chat.
#[derive(Clone, Default, serde::Deserialize)]
#[serde(default)]
pub struct Wish {
    /// 0: all of them.
    topic: Option<i64>,
    q: Option<String>,
    show: Option<String>,
    more: bool,
    /// Taken or not, the other way around.
    key: Option<String>,
    all: bool,
}

fn gb(n: i64) -> String {
    if n >= 1_000_000_000 { format!("{:.1} GB", n as f64 / 1e9) } else { format!("{} MB", ((n as f64 / 1e6).round() as i64).max(1)) }
}
pub fn count(n: usize) -> String {
    format!("{n} video{}", if n == 1 { "" } else { "s" })
}
fn is_video(f: &CloudFile) -> bool {
    f.mime.starts_with("video/") || is_video_name(&f.name)
}
fn meta_of(f: &CloudFile) -> Meta {
    f.parts.first().and_then(|p| p.meta.clone()).unwrap_or_default()
}
fn usable(f: &CloudFile) -> bool {
    let m = meta_of(f);
    f.part_count == 1 && f.missing.is_empty() && !f.folder.starts_with("/.") && !["vk", "vo", "as", "x"].iter().any(|k| m.get(*k).is_some_and(|v| !v.is_null()))
}
fn video(f: &CloudFile, folder: bool) -> Video {
    Video { key: f.key.clone(), name: f.name.clone(), size: f.size, folder: if folder { f.folder.clone() } else { String::new() }, date: f.date }
}
/// By name, with 2 before 10.
fn by_name(a: &str, b: &str) -> Ordering {
    let cut = |s: &str| -> Vec<(u64, String)> { pattern!(r"\d+|\D+").find_iter(&s.to_lowercase()).map(|m| (m.as_str().parse().unwrap_or(u64::MAX), m.as_str().into())).collect() };
    cut(a).cmp(&cut(b))
}
/// The details a copy gets: where it goes, and what its name says it is.
pub fn details(cat: Cat, show: &str, name: &str) -> Meta {
    let p = parse_name(name);
    let shows = cat != Cat::Movies;
    let title = if shows && !show.trim().is_empty() { show.trim().to_string() } else { p.title };
    let season = shows.then(|| p.season.unwrap_or(1));
    let mut md = json!({ "id": crate::adding::id(), "t": title });
    for (k, v) in [("y", p.year), ("s", season), ("e", p.episode.filter(|_| shows))] { if let Some(v) = v { md[k] = json!(v) } }
    if let Some(n) = p.episode_name.filter(|n| shows && !n.is_empty()) { md["en"] = json!(n) }
    Meta::from_iter([("p".to_string(), json!(folder(cat, &title, p.year, season))), ("md".to_string(), md)])
}
/// For copying everything, when nobody looks at the names: one that says nothing, or an episode without a number, goes to the
/// downloads with where it came from, and is worked out there.
fn placed(extra: &Value, c: Copied<'_>) -> Meta {
    let cat = serde_json::from_value(extra["cat"].clone()).unwrap_or(Cat::Movies);
    let show = match extra["show"].as_str() { Some(s) if !s.is_empty() => s, _ => c.topic.filter(|_| c.per_topic).unwrap_or("") };
    let p = parse_name(c.name);
    let nameless = !pattern!(r"(?i)[a-z]{3}").is_match(&pattern!(r"(?i)^[a-z]-").replace(&p.title, ""));
    if show.is_empty() && nameless || cat != Cat::Movies && p.episode.is_none() {
        let line = c.text.lines().map(str::trim).find(|l| !l.is_empty() && !pattern!(r"(?i)^(https?:|@|#)").is_match(l)).unwrap_or("");
        let hint: String = [c.chat, c.topic.unwrap_or(""), line].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · ").chars().take(160).collect();
        return Meta::from_iter([("p".to_string(), json!("/Downloads")), ("hn".to_string(), json!(hint))]);
    }
    details(cat, show, c.name)
}

impl Tv {
    pub fn place_copies(&self, c: &Client) {
        c.place_copies(Arc::new(placed));
    }
    fn grown_up(&self) -> Res<()> {
        if self.profile()?.is_kid() { Err("Kids can't add videos.".into()) } else { Ok(()) }
    }

    /// Where videos can come from: Nimbus first, then the chats. Read in the background the first time.
    pub fn from_page(self: &Arc<Self>, cat: Cat, q: &str) -> Res<Value> {
        self.grown_up()?;
        let mut s = lock(&self.from);
        if !s.read && !s.reading && s.trouble.is_empty() {
            s.reading = true;
            let me = self.clone();
            std::thread::spawn(move || {
                let got = client().and_then(|c| wait::<_, Fail>(async move { Ok(c.chats().await?) }));
                let mut s = lock(&me.from);
                s.reading = false;
                match got {
                    Ok(all) => { s.places = places(&all); s.read = true }
                    Err(e) => s.trouble = e.text,
                }
                drop(s);
                me.stir();
            });
        }
        let q = q.trim().to_string();
        let mut p = Plain::new("Add from Telegram");
        p.say("Telegram copies the videos into your Nimbus TV channel, so nothing is uploaded again. The originals stay where they are.");
        if s.reading { p.wait("Reading your chats…") }
        if !s.trouble.is_empty() {
            p.bad(&s.trouble);
            p.acts(vec![act("again", "Try again", json!({ "ask": { "call": "tvFromAgain" } }))]);
        }
        let of = |nimbus: bool| s.places.iter().filter(|p| p.nimbus == nimbus && (nimbus || q.is_empty() || p.title.to_lowercase().contains(&q.to_lowercase()))).collect::<Vec<_>>();
        let (mine, chats) = (of(true), of(false));
        let line = |out: &mut Plain, x: &Place| out.line(&format!("from {}", x.chat), &x.title, &[&x.words], json!({ "icon": if x.nimbus { "cloud" } else { "chat" }, "acts": [act("open", "Choose videos…", json!({ "open": { "call": "tvFromChat", "chat": x.chat, "cat": cat } }))] }));
        if !mine.is_empty() { p.head("Nimbus") }
        for x in mine { line(&mut p, x) }
        if s.read {
            p.head("Chats");
            if s.places.len() > 8 { p.acts(find(&q, json!({ "again": { "q": "" } }), json!({ "again": {} }))) }
            if chats.is_empty() { p.say(if q.is_empty() { "There are no chats to copy from in this Telegram account." } else { "No chat has that name." }) }
        }
        for x in chats { line(&mut p, x) }
        let jobs = jobs(None)?;
        if !jobs.is_empty() { p.head("Importing") }
        for j in jobs { job(&mut p, &j) }
        Ok(p.done())
    }
    /// After it couldn't be read.
    pub fn from_again(&self) {
        let mut s = lock(&self.from);
        s.trouble.clear();
        s.read = false;
        s.open.place.chat.clear();
        drop(s);
        self.stir();
    }

    /// The videos in one of them.
    pub fn from_chat(self: &Arc<Self>, chat: &str, cat: Cat) -> Res<Value> {
        self.grown_up()?;
        if cat == Cat::Unsorted { return Err("Pick Movies, TV Series or Anime first.".into()) }
        let mut s = lock(&self.from);
        let Some(place) = s.places.iter().find(|p| p.chat == chat).cloned() else { return Err("That chat isn't there any more. Open the list of chats again.".into()) };
        if s.open.place.chat != chat || s.open.cat != Some(cat) {
            let turn = s.open.turn + 1;
            s.open = Open { place, cat: Some(cat), limit: SHOWN, reading: true, turn, ..Default::default() };
            self.read_place(turn, false);
        }
        let o = &s.open;
        let titles = self.all()?;
        let have = had_of(&titles);
        let had = |v: &Video| have.contains(&(v.size, v.name.as_str()));
        let q = o.q.to_lowercase();
        let fits: Vec<&Video> = o.videos.iter().filter(|v| q.is_empty() || format!("{}/{}", v.folder, v.name).to_lowercase().contains(&q)).collect();
        let picked: Vec<&Video> = o.videos.iter().filter(|v| o.picked.contains(&v.key) && !had(v)).collect();
        let older = o.next.iter().any(Option::is_some);
        let wher = if o.place.nimbus { o.place.title.clone() } else { "this chat".into() };
        let shows = cat != Cat::Movies;
        let topic = o.topic.and_then(|t| o.topics.iter().find(|x| x.0 == t));
        let set = |w: Value| { let mut w = w; w["call"] = json!("tvFromSet"); json!({ "ask": w }) };

        let mut p = Plain::new(&o.place.title);
        p.say(&format!("Into {}.", cat.folder().trim_start_matches('/')));
        if !o.topics.is_empty() {
            p.chips(std::iter::once((0, "All".to_string())).chain(o.topics.iter().cloned()).map(|(id, name)| { let mut a = act(&format!("topic {id}"), &name, set(json!({ "topic": id }))); a["on"] = json!(o.topic.unwrap_or(0) == id); a }).collect());
        }
        if shows {
            let words = if !o.show.is_empty() { &o.show } else if o.topics.is_empty() || topic.is_some() { "Read from each file's name" } else { "The topic's name, or read from each file's name" };
            p.line("show", "Show name", &[words], json!({ "acts": [act("name", "Change…", fill("What's the show called?", "Leave it empty to read it from each file's name.", "Save", vec![field("show", "Show name", &o.show)], json!({ "call": "tvFromSet" })))] }));
        }
        if o.reading && o.videos.is_empty() { p.wait(&format!("Reading {}…", o.place.title)) } else if o.videos.is_empty() { p.say(&format!("No videos in {wher} that can be copied.")) } else {
            p.say(&format!("{}{} in {wher}", count(o.videos.len()), if older { " so far" } else { "" }));
        }
        if o.split > 0 { p.say(&format!("{} over 2 GB can't be copied: add {} from the file instead.", o.split, if o.split == 1 { "it" } else { "them" })) }
        p.bad(&o.trouble);
        p.say(&o.said);
        if o.copying.is_some() { p.wait("Copying…") }
        let free = fits.iter().filter(|v| !had(v)).count();
        let mut acts = vec![];
        if !picked.is_empty() {
            let mut a = main(act("copy", &format!("Copy {} · {}", count(picked.len()), gb(picked.iter().map(|v| v.size).sum())), json!({ "ask": { "call": "tvFromCopy" } })));
            if o.copying.is_some() { a["off"] = json!(true) }
            acts.push(a);
        }
        if free > 1 { acts.push(act("all", if fits.iter().all(|v| had(v) || o.picked.contains(&v.key)) { "Clear" } else if q.is_empty() { "Select all" } else { "Select all shown" }, set(json!({ "all": true })))) }
        if o.videos.len() > 8 || !q.is_empty() { acts.extend(find(&o.q, set(json!({ "q": "" })), set(json!({})))) }
        if !o.place.nimbus && !o.videos.is_empty() {
            let what = topic.map_or("this chat", |t| t.1.as_str());
            let mut a = act("every", &format!("Import every video from {what}"), json!({ "ask": { "call": "tvFromEvery" } }));
            a["sure"] = json!({ "title": format!("Import every video from {what}?"), "say": "Also the ones that aren't listed yet. It goes on in the background, and you can stop it at any time.", "yes": "Import" });
            acts.push(a);
        }
        p.acts(acts);
        for j in jobs(Some(chat))? { job(&mut p, &j) }
        for v in fits.iter().take(o.limit) {
            let on = o.picked.contains(&v.key);
            if had(v) { p.line(&v.key, &v.name, &["Already in Nimbus TV"], json!({ "icon": "done" })); continue }
            let about = if on { format!("→ {}", details(cat, &o.show, &v.name)["p"].as_str().unwrap_or_default()) } else if v.folder.is_empty() { gb(v.size) } else { format!("{} · {}", v.folder, gb(v.size)) };
            p.line(&v.key, &v.name, &[&about], json!({ "on": on, "tap": act("tap", &v.name, set(json!({ "key": v.key }))) }));
        }
        let more = if fits.len() > o.limit { format!("Show {} more", (fits.len() - o.limit).min(SHOWN)) } else if older { "Load older videos".into() } else { String::new() };
        if o.reading && !o.videos.is_empty() { p.wait("Reading older videos…") } else if !more.is_empty() { p.acts(vec![act("more", &more, set(json!({ "more": true })))]) }
        Ok(p.done())
    }
    /// Those that aren't in the library yet, each once.
    pub fn new_ones(&self, mut all: Vec<Video>) -> Vec<Video> {
        let titles = if self.looks_empty() { Arc::default() } else { self.all().unwrap_or_default() };
        let have = had_of(&titles);
        let mut twice = HashSet::new();
        all.retain(|v| !have.contains(&(v.size, v.name.as_str())) && twice.insert(v.key.clone()));
        all
    }
    /// Reads what's open, or the older ones too.
    fn read_place(self: &Arc<Self>, turn: u64, more: bool) {
        let me = self.clone();
        std::thread::spawn(move || {
            let (place, topic, next) = { let s = lock(&me.from); (s.open.place.clone(), s.open.topic, s.open.next) };
            let got = client().and_then(|c| wait::<_, Fail>(async move { videos_in(&c, &place, topic, more.then_some(next)).await }));
            let mut s = lock(&me.from);
            let o = &mut s.open;
            if o.turn != turn { return }
            o.reading = false;
            match got {
                Err(e) => o.trouble = e.text,
                Ok((topics, videos, split, next)) => {
                    if !more { o.videos.clear() }
                    let known: HashSet<String> = o.videos.iter().map(|v| v.key.clone()).collect();
                    let mut new: Vec<Video> = videos.into_iter().filter(|v| !known.contains(&v.key)).collect();
                    let mut twice = HashSet::new();
                    new.retain(|v| twice.insert(v.key.clone()));
                    o.videos.extend(new);
                    if !o.place.nimbus { o.videos.sort_by_key(|v| std::cmp::Reverse(v.date)) }
                    (o.topics, o.split, o.next) = (topics, split, next);
                }
            }
            drop(s);
            me.stir();
        });
    }
    /// A topic, a word to look for, the show's name, more of them, or one that's taken.
    pub fn from_set(self: &Arc<Self>, w: Wish) {
        let mut s = lock(&self.from);
        let o = &mut s.open;
        if let Some(t) = w.topic {
            (o.topic, o.next, o.reading) = (Some(t).filter(|t| *t != 0), [None, None], true);
            (o.limit, o.turn) = (SHOWN, o.turn + 1);
            o.videos.clear();
            o.picked.clear();
            o.trouble.clear();
            self.read_place(o.turn, false);
        }
        if let Some(q) = w.q { (o.q, o.limit) = (q.trim().into(), SHOWN) }
        if let Some(n) = w.show { o.show = n.trim().into() }
        if let Some(k) = w.key { if !o.picked.remove(&k) { o.picked.insert(k); } }
        let q = o.q.to_lowercase();
        let fits = |v: &&Video| q.is_empty() || format!("{}/{}", v.folder, v.name).to_lowercase().contains(&q);
        if w.all {
            let all: Vec<String> = o.videos.iter().filter(fits).map(|v| v.key.clone()).collect();
            let every = all.iter().all(|k| o.picked.contains(k));
            for k in all { if every { o.picked.remove(&k); } else { o.picked.insert(k); } }
        }
        if w.more {
            if o.videos.iter().filter(fits).count() > o.limit { o.limit += SHOWN } else if !o.reading && o.next.iter().any(Option::is_some) {
                (o.reading, o.limit) = (true, o.limit + SHOWN);
                self.read_place(o.turn, true);
            }
        }
        drop(s);
        self.stir();
    }
    /// Copies the ones that are taken.
    pub fn from_copy(self: &Arc<Self>) -> Res<()> {
        self.grown_up()?;
        let op: Arc<Op> = Arc::default();
        let (keys, cat, show, turn) = {
            let mut s = lock(&self.from);
            let o = &mut s.open;
            let (Some(cat), None) = (o.cat, &o.copying) else { return Ok(()) };
            // In the order they're listed.
            let keys: Vec<String> = o.videos.iter().filter(|v| o.picked.contains(&v.key)).map(|v| v.key.clone()).collect();
            if keys.is_empty() { return Ok(()) }
            o.copying = Some(op.clone());
            o.trouble.clear();
            o.said.clear();
            (keys, cat, o.show.clone(), o.turn)
        };
        self.stir();
        let me = self.clone();
        std::thread::spawn(move || {
            let end = client().and_then(|c| wait::<_, Fail>(async { Ok(c.chat_take_as(&keys, |name| details(cat, &show, name), &op).await?) }));
            let mut s = lock(&me.from);
            if s.open.copying.as_ref().is_some_and(|o| Arc::ptr_eq(o, &op)) {
                let o = &mut s.open;
                o.copying = None;
                if o.turn == turn { o.picked.clear() }
                match end {
                    Ok((n, of, _)) if n == of => o.said = format!("Added {}. Pictures are made in the background.", count(n)),
                    Ok((n, of, _)) => o.said = format!("Added {n} of {of}. Telegram couldn't copy the rest."),
                    Err(e) => o.trouble = format!("The copy stopped: {} What arrived is in your library or under Downloads; try again for the rest.", dot(&e.text)),
                }
            }
            drop(s);
            me.stir();
        });
        Ok(())
    }
    /// Everything in this chat or topic, also what isn't listed yet. It goes on after a restart.
    pub fn from_every(&self) -> Res<()> {
        self.grown_up()?;
        let s = lock(&self.from);
        let o = &s.open;
        let Some(cat) = o.cat.filter(|_| !o.place.nimbus) else { return Ok(()) };
        let topic = o.topic.and_then(|t| o.topics.iter().find(|x| x.0 == t)).filter(|t| t.0 != 1 && cat != Cat::Movies);
        let show = if o.show.is_empty() { topic.map(|t| t.1.clone()).unwrap_or_default() } else { o.show.clone() };
        let (chat, topic) = (o.place.chat.clone(), o.topic);
        drop(s);
        // Videos and files both: only what's a video is taken.
        wait::<_, Fail>(async move { client()?.chat_take_all(&chat, Kind::All, "", topic, "/", cat != Cat::Movies, json!({ "cat": cat, "show": show })).await?; Ok(()) })?;
        self.stir();
        Ok(())
    }
    pub fn from_job(&self, id: &str, to: Turn) -> Res<()> {
        client()?.chat_copy_set(id, to);
        self.stir();
        Ok(())
    }
}
/// What's in the library, by size and name.
fn had_of(titles: &[crate::library::Title]) -> HashSet<(i64, &str)> {
    titles.iter().flat_map(|t| &t.videos).flat_map(|v| v.copies()).flat_map(|c| [(c.file.size, c.file.name.as_str()), (c.file.size, c.file.parts.first().map_or("", |p| p.name.as_str()))]).collect()
}
type Read = (Vec<(i64, String)>, Vec<Video>, usize, [Option<i64>; 2]);
/// The videos somewhere: a chat's topics, those that can be copied, how many are too large, and where older ones start. Of a chat one
/// page at a time: the first, or the one that starts at `next`.
pub async fn videos_in(c: &Client, place: &Place, topic: Option<i64>, next: Option<[Option<i64>; 2]>) -> Res<Read> {
    if place.nimbus {
        let files: Vec<CloudFile> = c.chat_library(&place.chat).await?.into_iter().filter(|f| is_video(f) && f.trashed.is_none()).collect();
        let split = files.iter().filter(|f| f.part_count > 1 && !["vk", "vo"].iter().any(|k| meta_of(f).contains_key(*k))).count();
        let mut videos: Vec<Video> = files.iter().filter(|f| usable(f)).map(|f| video(f, true)).collect();
        videos.sort_by(|a, b| by_name(&a.folder, &b.folder).then_with(|| by_name(&a.name, &b.name)));
        return Ok((vec![], videos, split, [None, None]));
    }
    let topics = c.chat_topics(&place.chat).await?;
    let (mut found, mut after) = (vec![], [None, None]);
    // Videos, and files that are videos: many films are sent that way.
    for (i, kind) in [Kind::Video, Kind::File].into_iter().enumerate() {
        if next.is_some_and(|n| n[i].is_none()) { continue }
        let (files, then) = c.chat_page(&place.chat, kind, topic, next.and_then(|n| n[i])).await?;
        found.extend(files.iter().filter(|f| is_video(f)).map(|f| video(f, false)));
        after[i] = then;
    }
    Ok((topics, found, 0, after))
}
/// Looking for something in a long list: `none` empties it again.
fn find(q: &str, none: Value, by: Value) -> Vec<Value> {
    // What's asked again is the page itself, or a call with the word in it.
    let mut look = fill("Find", "", "Find", vec![field("q", "Name", q)], by["ask"].clone());
    if by["again"].is_object() { look["fill"]["again"] = json!(true) }
    let mut all = vec![act("find", &if q.is_empty() { "Find…".to_string() } else { format!("“{q}”") }, look)];
    if !q.is_empty() { all.push(act("none", "Clear search", none)) }
    all
}
fn jobs(chat: Option<&str>) -> Res<Vec<Value>> {
    Ok(client()?.chat_copies()["list"].as_array().into_iter().flatten().filter(|j| chat.is_none_or(|c| j["chat"] == c)).cloned().collect())
}
fn job(p: &mut Plain, j: &Value) {
    let (id, state) = (j["id"].as_str().unwrap_or_default(), j["state"].as_str().unwrap_or_default());
    let to = |words: &str, to: &str| act(to, words, json!({ "ask": { "call": "tvFromJob", "id": id, "to": to } }));
    let acts = match state { "done" => vec![to("Hide", "stop")], "paused" | "error" => vec![to("Go on", "go"), to("Stop", "stop")], _ => vec![to("Pause", "pause"), to("Stop", "stop")] };
    let about = j["about"].as_str().unwrap_or_default().replace("left in My files, without a folder", "left under Downloads");
    p.line(&format!("job {id}"), &format!("Every video from {}", j["from"].as_str().unwrap_or_default()), &[&about], json!({ "icon": match state { "done" => "done", "error" => "info", _ => "add" }, "part": if state == "done" { Value::Null } else { j["part"].clone() }, "acts": acts }));
}
fn dot(s: &str) -> String {
    format!("{}.", s.trim_end_matches('.'))
}
pub fn places(all: &Value) -> Vec<Place> {
    let mut seen = HashMap::new();
    let mut out: Vec<Place> = all.as_array().into_iter().flatten().filter_map(|c| {
        let text = |k: &str| c[k].as_str().unwrap_or_default().to_string();
        let nimbus = c["kind"] == "saved" || c["mine"] == true && pattern!(r"(?i)nimbus").is_match(&text("title"));
        // Nimbus also keeps files in Saved Messages.
        let words = if c["kind"] == "saved" { "Your cloud notes; Nimbus can keep files there too".into() } else if nimbus { "Your files in Nimbus".into() } else if c["kind"] == "user" { "Chat".into() } else { text("words") };
        seen.insert(text("id"), ()).is_none().then(|| Place { chat: text("id"), title: text("title"), nimbus, words })
    }).collect();
    // Nimbus's own channel, Saved Messages, and the chats as Telegram has them.
    out.sort_by_key(|p| if !p.nimbus { 2 } else { u8::from(p.chat == "self") });
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn where_copies_go() {
        let d = |cat, show: &str, name: &str| { let m = details(cat, show, name); (m["p"].as_str().unwrap().to_string(), m["md"]["e"].as_i64()) };
        assert_eq!(d(Cat::Movies, "ignored", "Lantern.Road.2023.1080p.mkv"), ("/Movies/Lantern Road (2023)".into(), None));
        assert_eq!(d(Cat::Series, "", "Tide.Lines.S02E05.mkv"), ("/TV Series/Tide Lines/Season 2".into(), Some(5)));
        assert_eq!(d(Cat::Anime, "Moon Courier", "[Sub] MC - 07.mkv"), ("/Anime/Moon Courier/Season 1".into(), Some(7)));
        let every = |cat: &str, show: &str, name: &str, topic: Option<&str>| placed(&json!({ "cat": cat, "show": show }), Copied { name, text: "#new\nThe second one", chat: "Film club", topic, per_topic: true });
        assert_eq!(every("movies", "", "N-4294968973.mp4", None), Meta::from_iter([("p".to_string(), json!("/Downloads")), ("hn".to_string(), json!("Film club · The second one"))]));
        assert_eq!(every("series", "", "S01E03.mkv", Some("Tide Lines"))["p"], "/TV Series/Tide Lines/Season 1");
        assert_eq!(every("series", "Tide Lines", "Behind the scenes.mkv", None)["p"], "/Downloads");
    }
    #[test]
    fn two_comes_before_ten() {
        let mut all = ["E10", "E2", "e1"];
        all.sort_by(|a, b| by_name(a, b));
        assert_eq!(all, ["e1", "E2", "E10"]);
    }
}
