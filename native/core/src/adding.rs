//! Adding videos from this device (src/adder.ts): what their names say, where they go, the upload, and with it pictures, the
//! subtitles beside and inside them. Pictures are also made for videos that came without any (src/autoart.ts).
use crate::app::{lock, now, Res, Tv};
use crate::library::Cat;
use crate::names::{is_video_name, parse_name, subtitle_language};
use crate::pattern;
use nimbus_core::client::{Client, Film, Looks, Op, Upload};
use nimbus_core::ffi::{client, wait, Fail};
use nimbus_core::meta::Meta;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::Ordering::Relaxed;
use std::sync::Arc;

/// A file somebody picked. Android hands over an open one (`fd`) instead of a path.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Picked {
    pub name: String,
    pub path: PathBuf,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fd: Option<i32>,
    /// From an app that looks at films itself (Android): a JPEG, and the film's width, height and length.
    pub thumb: Option<PathBuf>,
    pub video: Option<(i32, i32, f64)>,
}
impl Picked {
    /// One more way to read it: the first stays for the upload.
    fn again(&self) -> Option<std::fs::File> {
        #[cfg(unix)]
        if let Some(fd) = self.fd {
            // Still open: the upload, which takes it over, waits for this one.
            return unsafe { std::os::fd::BorrowedFd::borrow_raw(fd) }.try_clone_to_owned().ok().map(Into::into);
        }
        std::fs::File::open(&self.path).ok()
    }
    fn let_go(&self) {
        #[cfg(unix)]
        if let Some(fd) = self.fd { drop(unsafe { <std::fs::File as std::os::fd::FromRawFd>::from_raw_fd(fd) }) }
    }
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Item {
    pub file: Picked,
    pub subs: Vec<Picked>,
    pub title: String,
    pub year: Option<i64>,
    pub season: Option<i64>,
    pub episode: Option<i64>,
    pub episode_name: Option<String>,
}
impl Item {
    fn let_go(&self) { for f in std::iter::once(&self.file).chain(&self.subs) { f.let_go() } }
}
/// What was picked, before it's added.
pub struct Draft { cat: Cat, show: String, items: Vec<Item> }
#[derive(Clone, Copy, PartialEq)]
enum Stage { Waiting, Reading, Uploading, Pictures, Done, Failed }
pub struct Job {
    id: u64,
    cat: Cat,
    item: Item,
    stage: Stage,
    op: Arc<Op>,
    /// How far the pictures are, 0 to 1.
    looked: f64,
    note: String,
}
impl Job {
    fn over(&self) -> bool { matches!(self.stage, Stage::Done | Stage::Failed) }
}

/// Where it goes.
pub fn folder(cat: Cat, title: &str, year: Option<i64>, season: Option<i64>) -> String {
    let name = title.replace(['/', '\\'], "-");
    let name = if name.trim().is_empty() { "Untitled" } else { name.trim() };
    if cat == Cat::Movies { format!("{}/{name}{}", cat.folder(), year.map(|y| format!(" ({y})")).unwrap_or_default()) } else { format!("{}/{name}/Season {}", cat.folder(), season.unwrap_or(1)) }
}
fn stem(n: &str) -> String {
    n.rsplit_once('.').map_or(n, |x| x.0).to_lowercase()
}
/// What the names of these files say. Subtitles go with the video they're named after, or with the only one.
pub fn look(cat: Cat, files: Vec<Picked>) -> Vec<Item> {
    let (videos, rest): (Vec<Picked>, Vec<Picked>) = files.into_iter().partition(|f| is_video_name(&f.name));
    let subs: Vec<Picked> = rest.into_iter().filter(|f| pattern!(r"(?i)\.(srt|vtt|ass|ssa)$").is_match(&f.name)).collect();
    let one = videos.len() == 1;
    let mut all: Vec<Item> = videos.into_iter().map(|f| {
        let p = parse_name(&f.name);
        let base = stem(&f.name);
        // "Show S01E1.srt" isn't for "Show S01E1", when it's for "Show S01E10".
        let mine = |s: &&Picked| one || s.name.to_lowercase().strip_prefix(&base).is_some_and(|r| r.starts_with(['.', ' ', '_', '-', '[', '(']));
        Item { subs: subs.iter().filter(mine).cloned().collect(), title: p.title, year: p.year, season: p.season.or((cat != Cat::Movies).then_some(1)), episode: p.episode, episode_name: p.episode_name, file: f }
    }).collect();
    all.sort_by_key(|i| (i.season.unwrap_or(0), i.episode.unwrap_or(0)));
    all
}
pub(crate) fn id() -> String {
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    crate::people::sha(&format!("{:?}{}{}", std::time::SystemTime::now(), std::process::id(), N.fetch_add(1, Relaxed)))
}

impl Tv {
    /// The one being added now, for a system that wants to be told.
    pub fn adding_said(&self) -> Option<Value> {
        let j = self.adding();
        let j = j.as_array()?.iter().find(|j| j["done"] != true && j["failed"] != true)?;
        Some(json!({ "words": format!("{}: {}", j["words"].as_str()?, j["name"].as_str()?), "part": j["part"] }))
    }
    /// The page: what's picked and not added yet, and what's on its way.
    pub fn add_page(&self) -> Res<Value> {
        if self.profile()?.is_kid() { return Err("Kids can't add videos.".into()) }
        let draft = lock(&self.draft);
        let draft = draft.as_ref().map(|d| {
            let show = d.cat != Cat::Movies;
            let n = d.items.len();
            let items: Vec<Value> = d.items.iter().enumerate().map(|(i, x)| {
                let title = if show { &d.show } else { &x.title };
                let what = if show { format!("Season {} · {}", x.season.unwrap_or(1), x.episode.map_or("no episode number".into(), |e| format!("Episode {e}"))) } else { format!("{title}{}", x.year.map(|y| format!(" ({y})")).unwrap_or_default()) };
                let subs = match x.subs.len() { 0 => String::new(), 1 => "+1 subtitle file".into(), n => format!("+{n} subtitle files") };
                json!({ "i": i, "file": x.file.name, "what": what, "subs": subs, "where": folder(d.cat, title, x.year.filter(|y| *y > 0), x.season), "title": x.title, "year": x.year, "season": x.season, "episode": x.episode })
            }).collect();
            json!({ "cat": d.cat, "show": show.then_some(&d.show), "items": items, "button": format!("Add {n} video{}", if n == 1 { "" } else { "s" }) })
        });
        let jobs = self.adding();
        let over = jobs.as_array().is_some_and(|j| j.iter().any(|j| j["done"] == true || j["failed"] == true));
        Ok(json!({
            "about": "Previews are made on this device, then everything is uploaded to your private “Nimbus TV” channel in Telegram.",
            "cats": [
                { "id": "movies", "name": "Movies", "about": "One video per movie. Subtitle files with the same name come along." },
                { "id": "series", "name": "TV Series", "about": "Pick the episodes; names like Show.S01E02 are understood." },
                { "id": "anime", "name": "Anime", "about": "Pick the episodes; names like [Group] Title - 05 are understood." },
            ],
            "draft": draft, "jobs": jobs, "over": over,
        }))
    }
    /// Files somebody picked: what their names say, and which subtitles go with which video.
    pub fn add_pick(&self, cat: Cat, files: Vec<Picked>) -> Res<()> {
        if cat == Cat::Unsorted { return Err("Pick Movies, TV Series or Anime first.".into()) }
        let items = look(cat, files);
        if items.is_empty() { return Err("There's no video in what you picked.".into()) }
        let show = items.first().map(|i| i.title.clone()).unwrap_or_default();
        self.add_forget();
        *lock(&self.draft) = Some(Draft { cat, show, items });
        self.stir();
        Ok(())
    }
    /// What it's called, typed by hand. Without `i`: the show they're all from.
    pub fn add_edit(&self, i: Option<usize>, change: &Meta) {
        if let Some(d) = lock(&self.draft).as_mut() {
            let text = change.get("title").and_then(Value::as_str).map(|t| t.trim().to_string());
            let n = |k: &str| change.get(k).map(|v| v.as_i64().filter(|n| *n >= 0));
            match i {
                None => if let Some(t) = text { d.show = t },
                Some(i) => if let Some(x) = d.items.get_mut(i) {
                    if let Some(t) = text { x.title = t }
                    if let Some(y) = n("year") { x.year = y }
                    if let Some(s) = n("season") { x.season = s }
                    if let Some(e) = n("episode") { x.episode = e }
                },
            }
        }
        self.stir();
    }
    pub fn add_leave(&self, i: usize) {
        let mut draft = lock(&self.draft);
        if let Some(d) = draft.as_mut().filter(|d| i < d.items.len()) {
            d.items.remove(i).let_go();
            if d.items.is_empty() { *draft = None }
        }
        drop(draft);
        self.stir();
    }
    /// None of what was picked.
    pub fn add_forget(&self) {
        if let Some(d) = lock(&self.draft).take() { for i in &d.items { i.let_go() } }
        self.stir();
    }
    pub fn add_start(self: &Arc<Self>) -> Res<Value> {
        let Some(d) = lock(&self.draft).take() else { return Ok(Value::Null) };
        self.add(d.cat, Some(d.show), d.items)
    }
    fn add(self: &Arc<Self>, cat: Cat, show: Option<String>, items: Vec<Item>) -> Res<Value> {
        if cat == Cat::Unsorted || items.is_empty() { return Err("There's nothing to add.".into()) }
        let mut all = lock(&self.adding);
        let mut n = all.iter().map(|j| j.id).max().unwrap_or(0);
        let still = all.iter().any(|j| !j.over());
        for mut item in items {
            if let Some(s) = show.as_deref().map(str::trim).filter(|s| !s.is_empty() && cat != Cat::Movies) { item.title = s.into() }
            n += 1;
            all.push(Job { id: n, cat, item, stage: Stage::Waiting, op: Arc::default(), looked: 0.0, note: String::new() });
        }
        drop(all);
        self.stir();
        if !still {
            let me = self.clone();
            std::thread::spawn(move || me.add_all());
        }
        Ok(Value::Null)
    }
    pub fn adding_now(&self) -> bool {
        lock(&self.adding).iter().any(|j| !j.over())
    }
    pub fn adding(&self) -> Value {
        let all = lock(&self.adding);
        json!(all.iter().map(|j| {
            let sent = j.op.done.load(Relaxed) as f64 / (j.op.total.load(Relaxed).max(1)) as f64;
            let part = match j.stage { Stage::Uploading => Some(sent.min(1.0)), Stage::Pictures => Some(j.looked), _ => None };
            let word = match j.stage { Stage::Waiting => "Waiting", Stage::Reading => "Looking at it", Stage::Uploading => "Uploading", Stage::Pictures => "Making previews", Stage::Done => "Added", Stage::Failed => "Failed" };
            json!({ "id": j.id, "name": j.item.file.name, "words": part.map_or(word.to_string(), |p| format!("{word} · {}%", (p * 100.0) as u32)), "part": part, "note": j.note, "done": j.stage == Stage::Done, "failed": j.stage == Stage::Failed, "again": j.stage == Stage::Failed && j.item.file.fd.is_none() })
        }).collect::<Vec<_>>())
    }
    /// The finished ones leave the list.
    pub fn add_clear(&self) {
        lock(&self.adding).retain(|j| !j.over());
        self.stir();
    }
    pub fn add_stop(&self, id: u64) {
        let mut all = lock(&self.adding);
        if let Some(j) = all.iter_mut().find(|j| j.id == id && !j.over()) {
            j.op.cancelled.store(true, Relaxed);
            // One that hasn't begun just goes.
            if j.stage == Stage::Waiting { j.item.let_go() }
        }
        all.retain(|j| !(j.id == id && j.stage == Stage::Waiting));
        drop(all);
        self.stir();
    }
    /// Goes on from where it stopped.
    pub fn add_again(self: &Arc<Self>, id: u64) -> Res<Value> {
        let mut all = lock(&self.adding);
        let Some(i) = all.iter().position(|j| j.id == id && j.stage == Stage::Failed && j.item.file.fd.is_none()) else { return Ok(Value::Null) };
        let j = all.remove(i);
        drop(all);
        self.add(j.cat, None, vec![j.item])
    }
    fn job(&self, id: u64, change: impl FnOnce(&mut Job)) {
        if let Some(j) = lock(&self.adding).iter_mut().find(|j| j.id == id) { change(j) }
        self.stir();
    }
    fn add_all(self: Arc<Self>) {
        loop {
            let next = lock(&self.adding).iter_mut().find(|j| j.stage == Stage::Waiting).map(|j| { j.stage = Stage::Reading; (j.id, j.cat, j.item.clone(), j.op.clone()) });
            let Some((id, cat, item, op)) = next else { return };
            self.stir();
            let end = self.add_one(id, cat, &item, &op);
            if op.cancelled.load(Relaxed) || self.closed() {
                lock(&self.adding).retain(|j| j.id != id);
                self.stir();
                if self.closed() { return }
                continue;
            }
            self.job(id, |j| match end {
                Ok(()) => j.stage = Stage::Done,
                Err(e) => (j.stage, j.note) = (Stage::Failed, e.text),
            });
        }
    }
    fn add_one(self: &Arc<Self>, job: u64, cat: Cat, item: &Item, op: &Arc<Op>) -> Res<()> {
        let c = client()?;
        let title = if item.title.trim().is_empty() { "Untitled" } else { item.title.trim() };
        let of = id();
        let mut md: Meta = json!({ "id": of, "t": title }).as_object().cloned().unwrap_or_default();
        let show = cat != Cat::Movies;
        for (k, v) in [("y", item.year.filter(|y| *y > 0)), ("s", show.then_some(item.season.unwrap_or(1))), ("e", item.episode.filter(|_| show))] {
            if let Some(v) = v { md.insert(k.into(), json!(v)); }
        }
        if let Some(n) = item.episode_name.as_deref().filter(|n| show && !n.is_empty()) { md.insert("en".into(), json!(n)); }
        let to = folder(cat, title, item.year.filter(|y| *y > 0), item.season);
        let go = || !op.cancelled.load(Relaxed) && !self.closed();

        // A look at the film first, for the picture Telegram shows with it.
        let film = if item.file.fd.is_none() { wait::<_, Fail>(async { Ok(c.look_at(Film::Here(&item.file.path)).await) })? } else { None };
        let thumb = match &film { Some(f) => wait::<_, Fail>(async { Ok(f.thumb().await) })?, None => None };
        let inner = if pattern!(r"(?i)\.mkv$").is_match(&item.file.name) { item.file.again().map(|mut f| crate::mkv::subtitles(&mut f, go)).unwrap_or_default() } else { vec![] };
        let folder = c.cache().join(format!("adding-{of}"));
        std::fs::create_dir_all(&folder).map_err(|e| Fail::from(e.to_string().as_str()))?;
        let _gone = Gone(folder.clone());
        if !go() { return Ok(()) }
        self.job(job, |j| {
            j.stage = Stage::Uploading;
            j.note = match inner.len() { 0 => String::new(), 1 => "1 subtitle track found inside".into(), n => format!("{n} subtitle tracks found inside") };
        });

        let mut u = Upload { path: item.file.path.clone(), fd: item.file.fd, name: item.file.name.clone(), folder: to.clone(), ..Default::default() };
        u.more.insert("md".into(), md.into());
        (u.video, u.thumb) = (item.file.video, item.file.thumb.clone());
        if let Some(f) = &film { u.video = Some((f.wide as i32, f.high as i32, f.long)) }
        if let Some(t) = &thumb {
            let at = folder.join("thumb.jpg");
            if std::fs::write(&at, t).is_ok() { u.thumb = Some(at) }
        }
        wait(c.upload(u, op))?;

        // What belongs to it: linked by its id, so the order doesn't matter.
        let base = item.file.name.rsplit_once('.').map_or(item.file.name.as_str(), |x| x.0);
        for (i, s) in inner.iter().enumerate() {
            small(&c, &folder, format!("{base}.{}.{}.vtt", s.lang, i + 1), &to, s.vtt.as_bytes(), json!({ "of": of, "k": "sub", "lang": s.lang, "label": s.label }))?;
        }
        let mut lost = 0;
        for s in &item.subs {
            let l = subtitle_language(&s.name);
            let mut u = Upload { path: s.path.clone(), fd: s.fd, name: s.name.clone(), folder: to.clone(), ..Default::default() };
            u.more = json!({ "as": { "of": of, "k": "sub", "lang": l.lang, "label": l.label } }).as_object().cloned().unwrap_or_default();
            lost += usize::from(wait(c.upload(u, &Op::default())).is_err());
        }
        if lost > 0 { self.job(job, |j| j.note = format!("{lost} subtitle file{} couldn't be added", if lost == 1 { "" } else { "s" })) }
        if let (Some(f), Some(t)) = (film, thumb) {
            self.job(job, |j| j.stage = Stage::Pictures);
            let made = wait::<_, Fail>(async { Ok(f.all(t, |p| { self.job(job, |j| j.looked = p); go() }).await) })?;
            // The film is there: without pictures it's still added, and they can be made later.
            if let Some(l) = made { let _ = keep_looks(&c, &folder, &of, &l); }
        }
        self.stir();
        Ok(())
    }

    /// Pictures for one that came without: from a downloader, from Nimbus, or added on a phone.
    pub fn find_looks(self: &Arc<Self>) -> Option<()> {
        let c = client().ok()?;
        if !c.fresh() || self.standing().0 || self.standing().1.is_some() || self.adding_now() { return None }
        let (id, key) = self.plain()?;
        let film = wait::<_, Fail>(async { Ok(c.look_at(Film::Stored(&key)).await) }).ok()?;
        let busy = || self.playing.load(Relaxed) || self.closed() || self.adding_now();
        let made = film.and_then(|f| wait::<_, Fail>(async { let Some(t) = f.thumb().await else { return Ok(None) }; Ok(f.all(t, |_| !busy()).await) }).ok()?);
        if made.is_none() && busy() { return None }
        self.looked(&key, &id, made).ok()
    }
    /// The next without pictures: its id and key. One that was tried waits a week.
    fn plain(&self) -> Option<(String, String)> {
        let tried: HashMap<String, i64> = self.kept.get("nimbustv-art-tried").unwrap_or_default();
        let titles = self.all().ok()?;
        // The newest first.
        let v = titles.iter().flat_map(|t| &t.videos).filter(|v| v.art.thumb.is_none() && v.file.missing.is_empty() && !v.file.src.starts_with("share:") && tried.get(&v.file.key).is_none_or(|at| now() - at > 7 * 86_400_000)).max_by_key(|v| v.file.date)?;
        Some((v.id.clone(), v.file.key.clone()))
    }
    /// For an app that looks at films itself: the next one without pictures.
    pub fn look_next(&self) -> Value {
        let c = client();
        if !c.is_ok_and(|c| c.fresh()) || self.standing().0 || self.standing().1.is_some() || self.adding_now() || self.playing.load(Relaxed) { return Value::Null }
        self.plain().map_or(Value::Null, |(id, key)| json!({ "id": id, "key": key }))
    }
    /// `made`: nothing when it couldn't be looked at.
    pub fn looked(&self, key: &str, id: &str, made: Option<Looks>) -> Res<()> {
        let mut tried: HashMap<String, i64> = self.kept.get("nimbustv-art-tried").unwrap_or_default();
        tried.insert(key.into(), now());
        tried.retain(|_, at| now() - *at < 7 * 86_400_000);
        self.kept.set("nimbustv-art-tried", &tried);
        let Some(l) = made else { return Ok(()) };
        let c = client()?;
        let folder = c.cache().join("looks");
        std::fs::create_dir_all(&folder).map_err(|e| Fail::from(e.to_string().as_str()))?;
        let _gone = Gone(folder.clone());
        keep_looks(&c, &folder, id, &l)?;
        self.stir();
        Ok(())
    }
}
/// A folder that's only needed for a while.
struct Gone(PathBuf);
impl Drop for Gone {
    fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
}
/// One small file that belongs to a video.
pub fn small(c: &Arc<Client>, at: &std::path::Path, name: String, folder: &str, bytes: &[u8], of: Value) -> Res<Value> {
    let path = at.join("one");
    std::fs::write(&path, bytes).map_err(|e| Fail::from(e.to_string().as_str()))?;
    let mut u = Upload { path, name, folder: folder.into(), ..Default::default() };
    u.more.insert("as".into(), of);
    (u.thumbnail, u.checksum) = (Some(false), Some(false));
    wait(c.upload(u, &Op::default()))
}
fn keep_looks(c: &Arc<Client>, at: &std::path::Path, of: &str, l: &Looks) -> Res<()> {
    let base: String = pattern!(r"(?i)[^a-z0-9]+").replace_all(of, "-").chars().take(40).collect();
    small(c, at, format!("{base}.backdrop.jpg"), "/.art", &l.backdrop, json!({ "of": of, "k": "backdrop" }))?;
    let (tw, th, cols, rows, iv, n) = l.tile;
    for (i, s) in l.sheets.iter().enumerate() {
        small(c, at, format!("{base}.trick{i}.jpg"), "/.art", s, json!({ "of": of, "k": "trick", "i": i, "iv": iv, "tw": tw, "th": th, "cols": cols, "rows": rows, "n": n }))?;
    }
    // Last: a video with this one isn't looked at again.
    small(c, at, format!("{base}.thumb.jpg"), "/.art", &l.thumb, json!({ "of": of, "k": "thumb" }))?;
    Ok(())
}
