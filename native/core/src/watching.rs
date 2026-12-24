//! Whether someone's still there: "Are you still watching?" after a few episodes in a row that started by themselves, and where
//! a button was last pressed, for when they dozed off (src/watchPrefs.ts, doze.ts).
use crate::app::{lock, now, Res, Tv};
use crate::library::{Title, Video};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;

/// Episodes in a row (the one started by hand counts) before asking.
const ASK_AFTER: i64 = 3;
/// Without a button press for this long, they may have slept.
const DOZE_AFTER: i64 = 5 * 60_000;
/// A button this soon after it stopped: they were awake.
const STILL_UP: i64 = 2 * 60_000;
const KEEP: i64 = 3 * 86_400_000;

/// A place in a video.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Spot {
    title_id: String,
    key: String,
    at: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    channel: Option<String>,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
struct Doze {
    spot: Spot,
    /// Episodes that started by themselves after it, not watched before.
    slept: Vec<String>,
    when: i64,
}
#[derive(Default)]
pub struct Watching {
    /// Episodes that started by themselves since a button was pressed.
    run: i64,
    /// Where one last was, and what played since.
    awake: Option<Doze>,
    /// It stopped because nobody seemed to be there, and this is offered.
    held: Option<Doze>,
    stopped: Option<i64>,
}

impl Tv {
    fn doze_name(&self) -> String {
        format!("nimbustv-doze-{}", self.active())
    }
    /// Something starts to play. What to offer: going back to where they dozed off in this title.
    pub fn opened(&self, titles: &[Title], t: &Title, v: &Video, channel: Option<&str>, by_itself: bool, at: Option<f64>, from: f64) -> Value {
        let mut w = lock(&self.watching);
        w.stopped = None;
        if by_itself {
            w.run += 1;
            if channel.is_none() && !v.watched() {
                if let Some(a) = w.awake.as_mut().filter(|a| !a.slept.contains(&v.file.key)) { a.slept.push(v.file.key.clone()) }
            }
            return Value::Null;
        }
        w.run = 0;
        w.held = None;
        w.awake = Some(Doze { spot: Spot { title_id: t.id.clone(), key: v.file.key.clone(), at: at.unwrap_or(from), channel: channel.map(str::to_string) }, slept: vec![], when: now() });
        if channel.is_some() || at.is_some() {
            return Value::Null;
        }
        let Some(d) = self.kept.get::<Doze>(&self.doze_name()).filter(|d| t.ids().any(|i| i == d.spot.title_id) && now() - d.when < KEEP) else { return Value::Null };
        let said = place(titles, &d, &t.id, &v.file.key);
        w.held = Some(d);
        said
    }
    pub fn awake(&self, id: &str, key: &str, at: f64, channel: Option<String>) {
        let mut w = lock(&self.watching);
        w.run = 0;
        if let Some(when) = w.stopped {
            if now() - when < STILL_UP { self.kept.remove(&self.doze_name()) }
            return;
        }
        w.awake = Some(Doze { spot: Spot { title_id: id.into(), key: key.into(), at, channel }, slept: vec![], when: now() });
    }
    pub fn still(&self, stopped: bool) -> Res<Value> {
        // Someone in the party is awake, and going back would take everyone along.
        if self.in_party() { return Ok(json!({ "ask": false, "dozed": null })) }
        let titles = self.titles()?;
        let mut w = lock(&self.watching);
        let ask = !stopped && self.on("still-watching", true) && w.run + 1 >= ASK_AFTER;
        if !ask && !stopped {
            return Ok(json!({ "ask": false, "dozed": null }));
        }
        w.stopped = Some(now());
        w.held = w.awake.clone().filter(|a| now() - a.when >= DOZE_AFTER).map(|a| Doze { when: now(), ..a });
        // A channel starts with something new each time: only this screen offers it.
        if let Some(d) = w.held.as_ref().filter(|d| d.spot.channel.is_none()) { self.kept.set(&self.doze_name(), d) }
        let dozed = w.held.as_ref().map_or(Value::Null, |d| place(&titles, d, "", ""));
        Ok(json!({ "ask": ask, "dozed": dozed }))
    }
    /// They chose. `back`: what played while nobody watched is unwatched again.
    pub fn dozed(self: &Arc<Self>, back: bool) -> Res<Value> {
        self.kept.remove(&self.doze_name());
        let d = {
            let mut w = lock(&self.watching);
            (w.run, w.stopped) = (0, None);
            w.held.take()
        };
        if let Some(d) = d.filter(|d| back && d.spot.channel.is_none() && !d.slept.is_empty()) {
            let titles = self.titles()?;
            let slept: Vec<&Video> = titles.iter().flat_map(|t| &t.videos).filter(|v| v.copies().any(|c| d.slept.contains(&c.file.key))).collect();
            self.mark(&slept, false);
        }
        Ok(Value::Null)
    }
    #[cfg(feature = "demo")]
    pub fn slept(&self, minutes: i64) {
        if let Some(a) = &mut lock(&self.watching).awake { a.when -= minutes * 60_000 }
    }
}
/// The most shows whose languages are remembered.
const SHOWS: usize = 300;
impl Tv {
    /// What somebody picked for this show before, on this device. `subs`: the subtitle languages to look for, the best first;
    /// none when they want none. `audio`: a sound track's language, or its name.
    pub fn languages(&self, id: &str, has: &[Told]) -> Value {
        let mine = self.device.get::<Value>("nimbustv-show-langs").map_or(Value::Null, |mut all| all[id].take());
        let last = self.device.get::<String>("nimbustv-sub-lang");
        let subs: Vec<String> = if mine["sub"] == "" { vec![] } else { mine["sub"].as_str().map(String::from).into_iter().chain(last).collect() };
        // What this one calls them, when it has them.
        let subs: Vec<&str> = subs.iter().map(|w| has.iter().find(|h| h.label == *w || h.lang == *w).or_else(|| has.iter().find(|h| spelled(&h.lang).is_some_and(|l| Some(l) == spelled(w)))).map_or(w.as_str(), |h| &h.label)).collect();
        json!({ "subs": subs, "audio": mine["audio"] })
    }
    /// They picked one. `sub`: "" for none.
    pub fn speaks(&self, id: &str, sub: Option<String>, audio: Option<String>) {
        // Its language, as what they're called changes from one episode to the next.
        let sub = sub.map(|s| self.titles().ok().and_then(|all| all.iter().filter(|t| t.ids().any(|i| i == id)).flat_map(|t| t.all()).flat_map(subtitles).find(|h| h.label == s && h.lang != "und").map(|h| h.lang)).unwrap_or(s));
        let mut all = self.device.get::<serde_json::Map<String, Value>>("nimbustv-show-langs").unwrap_or_default();
        let mine = all.entry(id).or_insert_with(|| json!({}));
        mine["at"] = json!(now());
        if let Some(a) = audio { mine["audio"] = json!(a) }
        if let Some(s) = sub {
            if s.is_empty() { self.device.remove("nimbustv-sub-lang") } else { self.device.set("nimbustv-sub-lang", &s) }
            mine["sub"] = json!(s);
        }
        while all.len() > SHOWS {
            let Some(oldest) = all.iter().min_by_key(|(_, v)| v["at"].as_i64()).map(|(k, _)| k.clone()) else { break };
            all.remove(&oldest);
        }
        self.device.set("nimbustv-show-langs", &all);
    }
}
/// One file with subtitles for a video.
pub struct Told { pub key: String, pub label: String, pub lang: String }
/// The files beside it, and those that were saved with it.
pub fn subtitles(v: &Video) -> Vec<Told> {
    let beside = v.sidecars.iter().map(|s| Told { key: s.file.key.clone(), label: s.language.label.clone(), lang: s.language.lang.clone() });
    let saved = v.art.subs.iter().map(|f| {
        let of = |k: &str| crate::library::asset(f).and_then(|m| m.get(k)).and_then(Value::as_str).filter(|s| !s.is_empty()).map(String::from);
        let lang = of("lang").unwrap_or_else(|| "und".into());
        Told { key: f.key.clone(), label: of("label").or_else(|| spelled(&lang)).unwrap_or_else(|| "Subtitles".into()), lang }
    });
    beside.chain(saved).collect()
}
/// "English" for "en", "eng" and "English".
fn spelled(lang: &str) -> Option<String> {
    let l = crate::names::subtitle_language(&format!("x.{lang}.srt"));
    (l.lang != "und").then_some(l.label)
}
/// The place, and how to say it: "S1:E3 · 12:30", or only the time in the video that's open.
fn place(titles: &[Title], d: &Doze, title: &str, key: &str) -> Value {
    let Some((t, v)) = titles.iter().filter(|t| t.ids().any(|i| i == d.spot.title_id)).find_map(|t| t.find(&d.spot.key).map(|x| (t, x.1))) else { return Value::Null };
    let here = v.copies().any(|c| c.file.key == key) || v.label().is_empty();
    let name = if here { String::new() } else { format!("{}{} · ", if title.is_empty() || t.id == title { String::new() } else { format!("{} · ", t.name) }, v.label()) };
    json!({ "id": t.id, "key": d.spot.key, "at": d.spot.at, "channel": d.spot.channel, "text": format!("{name}{}", clock(d.spot.at)) })
}
pub fn clock(s: f64) -> String {
    let s = s.max(0.0) as i64;
    if s >= 3600 { format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60) } else { format!("{}:{:02}", s / 60, s % 60) }
}
