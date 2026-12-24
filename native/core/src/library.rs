//! The media library: turns stored files into titles (movies and shows) with episodes, artwork, subtitles and watch progress
//! (src/model.ts).
//!
//! Folders in the Telegram channel are Nimbus folders, kept in each file's caption:
//!   /Movies/<Title (Year)>/<file>     /TV Series/<Show>/Season 1/<file>     /Anime/<Show>/<file>
//! Anything else (like /Downloads) is "Unsorted" until it's moved. Artwork and trickplay sheets are in /.art and point at
//! their video with "as" in their details.
use crate::js::{by_name, norm};
use crate::names::{is_video_name, parse_name, season_from_folder, subtitle_language, title_from_folder, Language};
use crate::pattern;
use crate::versions::{self, details, of_media, pick, same_episode, same_movie, Pick};
use nimbus_core::meta::{Category, CloudFile, Meta};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

pub type File = Arc<CloudFile>;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Cat {
    Movies,
    Series,
    Anime,
    Unsorted,
}
impl Cat {
    pub fn id(self) -> &'static str {
        match self { Cat::Movies => "movies", Cat::Series => "series", Cat::Anime => "anime", Cat::Unsorted => "unsorted" }
    }
    /// Where new ones of this kind go.
    pub fn folder(self) -> &'static str {
        match self { Cat::Movies => "/Movies", Cat::Series => "/TV Series", Cat::Anime => "/Anime", Cat::Unsorted => "/Downloads" }
    }
    fn of(folder: &str) -> Cat {
        match folder.split('/').find(|s| !s.is_empty()).unwrap_or("").to_lowercase().as_str() {
            "movie" | "movies" | "film" | "films" => Cat::Movies,
            "tvseries" | "tv series" | "tvshow" | "tvshows" | "tv show" | "tv shows" | "series" | "shows" | "tv" => Cat::Series,
            "anime" => Cat::Anime,
            _ => Cat::Unsorted,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Movie,
    Show,
}

/// Position and duration (s), and when it was saved (ms).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Progress {
    pub t: f64,
    pub d: f64,
    pub at: i64,
}
impl Progress {
    pub fn finished(&self) -> bool {
        self.d > 0.0 && (self.t / self.d > 0.92 || self.d - self.t < 30.0)
    }
    pub fn started(&self) -> bool {
        self.t > 20.0 && !self.finished()
    }
    /// Something watched or started, as opposed to an "unwatched" mark: that saves an empty position (no duration) newer than the
    /// old one, so it also wins on other devices.
    pub fn watched(&self) -> bool {
        self.at != 0 && self.d > 0.0
    }
    fn stored(v: &Value) -> Option<Progress> {
        let v = v.as_array()?;
        let n = |i: usize| v.get(i).and_then(Value::as_f64);
        Some(Progress { t: n(0)?, d: n(1)?, at: n(2).unwrap_or(0.0) as i64 })
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Art {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumb: Option<File>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backdrop: Option<File>,
    pub trick: Vec<File>,
    pub subs: Vec<File>,
    /// Picture fingerprint of the start and end, for finding intros and credits.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fp: Option<File>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Sidecar {
    pub file: File,
    #[serde(flatten)]
    pub language: Language,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Video {
    pub file: File,
    /// Stable id used by artwork: the details' id, or the file key.
    #[serde(rename = "ref")]
    pub id: String,
    pub season: Option<i64>,
    pub episode: Option<i64>,
    pub name: String,
    pub art: Arc<Art>,
    /// Subtitle files stored next to the video.
    pub sidecars: Vec<Sidecar>,
    pub progress: Option<Progress>,
    /// Other copies of this movie or episode; this one plays here. `progress` is the newest of all of them (watching belongs to
    /// the movie, not the file), and `own` is where this file itself was left.
    pub versions: Vec<Video>,
    pub own: Option<Progress>,
}
impl Video {
    pub fn copies(&self) -> impl Iterator<Item = &Video> {
        std::iter::once(self).chain(&self.versions)
    }
    pub fn finished(&self) -> bool {
        self.progress.is_some_and(|p| p.finished())
    }
    pub fn started(&self) -> bool {
        self.progress.is_some_and(|p| p.started())
    }
    pub fn watched(&self) -> bool {
        self.progress.is_some_and(|p| p.watched())
    }
    /// How long it runs (s), when known. Watched marks for files never played store 1 s, which isn't a length.
    pub fn runtime(&self) -> f64 {
        self.progress.map(|p| p.d).filter(|d| *d > 1.0).or_else(|| of_media(&self.file, "dur")).unwrap_or(0.0)
    }
    /// "S1:E5"
    pub fn label(&self) -> String {
        self.episode.map(|e| format!("S{}:E{e}", self.season.unwrap_or(1))).unwrap_or_default()
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Title {
    pub id: String,
    pub cat: Cat,
    pub name: String,
    pub year: Option<i64>,
    pub kind: Kind,
    pub videos: Vec<Video>,
    pub seasons: Vec<i64>,
    pub added: i64,
    /// Most recent watch activity in this title.
    pub last_watched: i64,
    /// Ids from before copies of a movie were grouped (things kept under them are still found).
    pub legacy_ids: Vec<String>,
    /// Grouped movies: each copy's own id from before grouping, by file key (the id it falls back to if the others go).
    pub copy_ids: Vec<(String, String)>,
}
impl Title {
    /// Every file of it, every copy included.
    pub fn all(&self) -> impl Iterator<Item = &Video> {
        self.videos.iter().flat_map(Video::copies)
    }
    pub fn ids(&self) -> impl Iterator<Item = &str> {
        std::iter::once(self.id.as_str()).chain(self.legacy_ids.iter().map(String::as_str))
    }
    /// Every movie or episode of it finished.
    pub fn finished(&self) -> bool {
        !self.videos.is_empty() && self.videos.iter().all(Video::finished)
    }
    /// Where a choice of copy is kept: the movie, or one episode of a show.
    pub fn version_key(&self, v: &Video) -> String {
        match self.kind {
            Kind::Movie => self.id.clone(),
            Kind::Show => format!("{}#{}:{}", self.id, v.season.unwrap_or(1), v.episode.map_or_else(|| v.file.key.clone(), |e| e.to_string())),
        }
    }
    /// The video with this file key (any copy), and the movie or episode it's a copy of.
    pub fn find(&self, key: &str) -> Option<(&Video, &Video)> {
        self.videos.iter().find_map(|main| main.copies().find(|c| c.file.key == key).map(|c| (c, main)))
    }
}

/// This device's say, and whose progress.
#[derive(Clone, Debug, Default)]
pub struct Options {
    /// Copies picked by hand, by `version_key`.
    pub chosen: HashMap<String, String>,
    pub can_hevc: bool,
    /// Kept on this device, and offline now (then a kept copy plays).
    pub kept: Option<HashSet<String>>,
    pub offline: bool,
    /// The first profile is "main".
    pub profile: String,
}
impl Options {
    fn pick<'a>(&'a self, key: &str) -> Pick<'a> {
        Pick { chosen: self.chosen.get(key).map(String::as_str), can_hevc: self.can_hevc, kept: self.kept.as_ref(), offline: self.offline }
    }
}

pub(crate) fn meta(f: &CloudFile) -> Option<&Meta> {
    f.parts.first()?.meta.as_ref()
}
/// What an artwork or subtitle file is for.
pub fn asset(f: &CloudFile) -> Option<&Meta> {
    meta(f)?.get("as")?.as_object()
}
fn text<'a>(m: Option<&'a Meta>, k: &str) -> Option<&'a str> {
    m?.get(k)?.as_str().filter(|s| !s.is_empty())
}
fn number(m: Option<&Meta>, k: &str) -> Option<i64> {
    let v = m?.get(k)?;
    v.as_i64().or_else(|| v.as_f64().map(|f| f as i64))
}

/// The position saved on this device or the one synced through Telegram, whichever is newer.
fn progress_of(f: &CloudFile, here: &HashMap<String, Progress>, profile: &str) -> Option<Progress> {
    let m = meta(f);
    let synced = if matches!(profile, "" | "main") { m.and_then(|m| m.get("wp")) } else { m.and_then(|m| m.get("wpp")?.get(profile)) }.and_then(Progress::stored);
    match (here.get(&f.key).copied(), synced) {
        (Some(l), Some(r)) => Some(if r.at > l.at { r } else { l }),
        (l, r) => l.or(r),
    }
}

fn is_video(f: &CloudFile) -> bool {
    f.category == Category::Video || is_video_name(&f.name)
}

pub fn build(files: &[File], here: &HashMap<String, Progress>, o: &Options) -> Vec<Title> {
    let live: Vec<&File> = files.iter().filter(|f| !f.trashed.is_some_and(|t| t != 0)).collect();

    // Artwork and subtitles by the video they belong to; loose subtitle files, and how many videos there are, by folder.
    let (mut assets, mut loose, mut beside) = (HashMap::<&str, Vec<&File>>::new(), HashMap::<&str, Vec<&File>>::new(), HashMap::<&str, usize>::new());
    for f in &live {
        if let Some(of) = asset(f) {
            if let Some(of) = of.get("of").and_then(Value::as_str) {
                assets.entry(of).or_default().push(f);
            }
        } else if pattern!(r"(?i)\.(srt|vtt)$").is_match(&f.name) {
            loose.entry(&f.folder).or_default().push(f);
        }
        if is_video(f) {
            *beside.entry(&f.folder).or_default() += 1;
        }
    }

    let mut titles: Vec<Title> = Vec::new();
    let mut at: HashMap<String, usize> = HashMap::new();
    // Many files share a folder, and reading names is most of the work.
    let mut folders: HashMap<&str, (String, Option<i64>)> = HashMap::new();
    for f in &live {
        if asset(f).is_some() || f.folder.starts_with("/.") || !is_video(f) || !f.missing.is_empty() && f.part_count > 1 && f.missing.len() as i64 == f.part_count {
            continue;
        }
        let cat = Cat::of(&f.folder);
        let md = details(f);
        let parsed = parse_name(&f.name);
        let segs: Vec<&str> = f.folder.split('/').filter(|s| !s.is_empty()).collect();
        // The folder right under the category names the title ("/TV Series/Dark/Season 1" is "Dark").
        let from_folder = segs.get(1).filter(|_| cat != Cat::Unsorted).map(|s| folders.entry(s).or_insert_with(|| title_from_folder(s)).clone());
        let season_folder = (segs.len() > 2).then(|| season_from_folder(segs[segs.len() - 1])).flatten();

        let season = number(md, "s").or(parsed.season).or(season_folder);
        let episode = number(md, "e").or(parsed.episode);
        let kind = if matches!(cat, Cat::Series | Cat::Anime) || episode.is_some() && cat != Cat::Movies { Kind::Show } else { Kind::Movie };
        let name = [text(md, "t"), from_folder.as_ref().map(|f| f.0.as_str()), Some(parsed.title.as_str()), Some(f.name.as_str())].into_iter().flatten().find(|n| !n.is_empty()).unwrap_or("").to_string();
        let year = number(md, "y").or(from_folder.as_ref().and_then(|f| f.1)).or(parsed.year.filter(|_| kind == Kind::Movie));

        let id_of = text(md, "id");
        let reference = id_of.unwrap_or(&f.key).to_string();
        let id = match kind {
            Kind::Movie => format!("{}:m:{}:{}:{reference}", cat.id(), norm(&name), year_text(year)),
            Kind::Show => format!("{}:s:{}", cat.id(), norm(&name)),
        };
        let i = *at.entry(id.clone()).or_insert_with(|| {
            titles.push(Title { id, cat, name: name.clone(), year, kind, videos: vec![], seasons: vec![], added: f.date, last_watched: 0, legacy_ids: vec![], copy_ids: vec![] });
            titles.len() - 1
        });
        let t = &mut titles[i];
        t.added = t.added.max(f.date);
        if t.year.unwrap_or(0) == 0 && year.unwrap_or(0) != 0 {
            t.year = year;
        }

        let mut art = Art::default();
        for a in assets.get(reference.as_str()).into_iter().chain(id_of.and_then(|_| assets.get(f.key.as_str()))).flatten() {
            let a = File::clone(a);
            match asset(&a).and_then(|m| m.get("k")).and_then(Value::as_str) {
                Some("thumb") => art.thumb = Some(a),
                Some("backdrop") => art.backdrop = Some(a),
                Some("trick") => art.trick.push(a),
                Some("sub") => art.subs.push(a),
                Some("fp") => art.fp = Some(a),
                _ => {}
            }
        }
        art.trick.sort_by_key(|a| number(asset(a), "i").unwrap_or(0));

        // Subtitles with the same name, or any when it's the only video in its folder.
        let base = pattern!(r"\.[^.]+$").replace(&f.name, "").to_lowercase();
        let sidecars = loose.get(f.folder.as_str()).into_iter().flatten()
            .filter(|s| s.name.to_lowercase().starts_with(&base) || beside.get(f.folder.as_str()) == Some(&1))
            .map(|s| Sidecar { file: File::clone(s), language: subtitle_language(&s.name) }).collect();

        let progress = progress_of(f, here, &o.profile);
        if let Some(p) = progress.filter(Progress::watched) {
            t.last_watched = t.last_watched.max(p.at);
        }
        let own_name = text(md, "en").map(str::to_string).or(parsed.episode_name).unwrap_or_else(|| match (kind, episode) {
            (Kind::Show, Some(e)) => format!("Episode {e}"),
            (Kind::Show, None) => nimbus_core::meta::norm_path(&f.name).rsplit('/').next().unwrap_or("").to_string(),
            _ => name,
        });
        t.videos.push(Video {
            file: File::clone(f), id: reference, name: own_name, art: Arc::new(art), sidecars, progress, own: progress, versions: vec![],
            season: (kind == Kind::Show).then(|| season.unwrap_or(1)), episode: episode.filter(|_| kind == Kind::Show),
        });
    }

    let mut out = group(titles, o);
    for t in &mut out {
        t.videos.sort_by(|a, b| a.season.unwrap_or(0).cmp(&b.season.unwrap_or(0)).then(a.episode.unwrap_or(1_000_000_000).cmp(&b.episode.unwrap_or(1_000_000_000))).then_with(|| by_name(&a.file.name, &b.file.name)));
        t.seasons = t.videos.iter().filter_map(|v| v.season).collect();
        t.seasons.sort_unstable();
        t.seasons.dedup();
    }
    out.sort_by_key(|t| std::cmp::Reverse(t.added));
    out
}

fn year_text(y: Option<i64>) -> String {
    y.filter(|y| *y != 0).map(|y| y.to_string()).unwrap_or_default()
}

fn age(v: &Video) -> (i64, &str) {
    (v.file.date, &v.file.key)
}

/// Copies of one movie become one title, copies of one episode one entry (Unsorted stays as it is: sorting works file by file).
/// A grouped movie keeps the id its oldest copy always had, so a film stored once keeps its id, and adding a copy changes nothing.
fn group(list: Vec<Title>, o: &Options) -> Vec<Title> {
    let mut out = Vec::new();
    let mut bases: Vec<Vec<Vec<Title>>> = Vec::new();
    let mut at: HashMap<String, usize> = HashMap::new();
    for t in list {
        if t.kind != Kind::Movie || t.cat == Cat::Unsorted {
            out.push(t);
            continue;
        }
        let i = *at.entry(format!("{}:m:{}:{}", t.cat.id(), norm(&t.name), year_text(t.year))).or_insert_with(|| {
            bases.push(vec![]);
            bases.len() - 1
        });
        let same = bases[i].iter_mut().find(|c| c.iter().all(|x| x.videos.iter().all(|a| t.videos.iter().all(|b| same_movie(&a.file, &b.file)))));
        match same {
            Some(c) => c.push(t),
            None => bases[i].push(vec![t]),
        }
    }
    for mut clusters in bases {
        let first = |c: &[Title]| { let v = c.iter().flat_map(|t| &t.videos).min_by(|a, b| age(a).cmp(&age(b))).expect("a title has a video"); (v.file.date, v.file.key.clone()) };
        clusters.sort_by(|a, b| { let (a, b) = (first(a), first(b)); a.0.cmp(&b.0).then_with(|| by_name(&a.1, &b.1)) });
        for c in clusters {
            if c.len() == 1 {
                out.extend(c);
                continue;
            }
            let oldest = first(&c).1;
            let lead = c.iter().position(|t| t.videos.iter().any(|v| v.file.key == oldest)).unwrap_or(0);
            let mut t = Title { videos: vec![], ..c[lead].clone() };
            t.added = c.iter().map(|x| x.added).max().unwrap_or(0);
            t.last_watched = c.iter().map(|x| x.last_watched).max().unwrap_or(0);
            t.year = t.year.or_else(|| c.iter().find_map(|x| x.year.filter(|y| *y != 0)));
            for (i, x) in c.into_iter().enumerate() {
                t.copy_ids.extend(x.videos.iter().map(|v| (v.file.key.clone(), x.id.clone())));
                if i != lead {
                    t.legacy_ids.push(x.id);
                }
                t.videos.extend(x.videos);
            }
            out.push(t);
        }
    }
    for t in &mut out {
        if t.cat == Cat::Unsorted || t.videos.len() < 2 {
            continue;
        }
        // Movies: every file is a copy (grouped above). Shows: files of the same episode number.
        let mut slots: Vec<Vec<Video>> = Vec::new();
        let videos = std::mem::take(&mut t.videos);
        if t.kind == Kind::Movie {
            slots.push(videos);
        } else {
            let mut numbered: Vec<Vec<Vec<Video>>> = Vec::new();
            let mut at: HashMap<(i64, i64), usize> = HashMap::new();
            for v in videos {
                let Some(e) = v.episode else {
                    slots.push(vec![v]);
                    continue;
                };
                let i = *at.entry((v.season.unwrap_or(1), e)).or_insert_with(|| {
                    numbered.push(vec![]);
                    numbered.len() - 1
                });
                match numbered[i].iter_mut().find(|g| g.iter().all(|y| same_episode(&y.file, &v.file))) {
                    Some(g) => g.push(v),
                    None => numbered[i].push(vec![v]),
                }
            }
            slots.extend(numbered.into_iter().flatten());
        }
        t.videos = slots.into_iter().map(|mut slot| {
            if slot.len() == 1 {
                return slot.remove(0);
            }
            let i = pick(&slot.iter().map(|v| &*v.file).collect::<Vec<_>>(), &o.pick(&t.version_key(&slot[0])));
            // The newest of all; of two as new, the first.
            let newest = slot.iter().filter_map(|v| v.progress.filter(|p| p.at != 0)).reduce(|a, b| if b.at > a.at { b } else { a });
            let mut main = slot.remove(i);
            main.progress = newest.or(main.progress);
            main.versions = slot;
            main
        }).collect();
    }
    out
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum How {
    /// Continue this video.
    Resume,
    /// The episode after the last one finished.
    Next,
    /// From the top.
    Start,
    /// All watched.
    Done,
}

/// Where to pick up a title.
pub fn next_up(t: &Title) -> (&Video, How) {
    let last = t.videos.iter().enumerate().filter(|(_, v)| v.watched()).reduce(|a, b| if b.1.progress.unwrap().at > a.1.progress.unwrap().at { b } else { a });
    match last {
        Some((_, v)) if v.started() => (v, How::Resume),
        Some((i, v)) if v.finished() => t.videos[i + 1..].iter().find(|v| !v.finished()).map_or((&t.videos[0], How::Done), |v| (v, How::Next)),
        Some((_, v)) => (v, How::Start),
        None => (&t.videos[0], How::Start),
    }
}

/// The "Continue watching" row: unfinished videos and next episodes, the most recent first.
pub fn continue_watching<'a>(titles: &'a [Title], hidden: impl Fn(&Title) -> bool) -> Vec<(&'a Title, &'a Video, How)> {
    let mut out: Vec<_> = titles.iter().filter(|t| t.last_watched != 0 && !hidden(t)).map(|t| { let (v, how) = next_up(t); (t, v, how) }).filter(|x| matches!(x.2, How::Resume | How::Next)).collect();
    out.sort_by_key(|x| std::cmp::Reverse(x.0.last_watched));
    out
}

/// "1h 5m"
pub fn duration(sec: f64) -> String {
    if sec == 0.0 || !sec.is_finite() {
        return String::new();
    }
    let (h, m) = ((sec / 3600.0).floor(), ((sec % 3600.0) / 60.0 + 0.5).floor());
    if h != 0.0 { format!("{h}h {m}m") } else { format!("{m}m") }
}

pub use versions::{quality, Quality};
