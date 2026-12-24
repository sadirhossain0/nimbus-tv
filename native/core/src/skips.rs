//! Skip intro and Skip credits, found by themselves, the same way as the web app (src/skips.ts, autoskips.ts): from the chapters
//! an MKV names, by comparing the pictures of a show's episodes, and credits on a dark screen. What's found is kept with the
//! video in Telegram (`md.sk`), so it's worked out once for every device. A mark made by hand (`md.ii`, `md.oc`) comes first.
use crate::app::{lock, now, Res, Tv};
use crate::library::{meta, next_up, How, Kind, Title, Video};
use crate::pattern;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use nimbus_core::client::{Op, Upload};
use nimbus_core::ffi::{client, wait, Fail};
use nimbus_core::meta::Meta;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;

/// Goes up when finding them gets better, and earlier answers should be worked out again.
const VERSION: i64 = 1;
/// The pictures that are looked at.
pub const WIDE: usize = 160;
pub const HIGH: usize = 90;

pub type Span = (f64, f64);

// ---- What a video looks like, a picture a second ---------------------------------------------------

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Win {
    pub from: f64,
    pub step: f64,
    /// Which of 8×8 places are darker than the one to their right.
    pub h: Vec<u64>,
    /// How much the brightness differs (0: no picture there), how bright it is, how much of it is bright, and how sharp that is.
    pub sd: Vec<u8>,
    pub lum: Vec<u8>,
    pub ink: Vec<u8>,
    pub sharp: Vec<u8>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Chapter {
    pub start: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end: Option<f64>,
    #[serde(default)]
    pub title: String,
}
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Fingerprint {
    pub d: f64,
    pub head: Option<Win>,
    pub tail: Option<Win>,
    pub ch: Vec<Chapter>,
}

impl Win {
    pub fn new(from: f64, to: f64) -> Win {
        let n = (to - from).max(0.0) as usize;
        Win { from, step: 1.0, h: vec![0; n], sd: vec![0; n], lum: vec![0; n], ink: vec![0; n], sharp: vec![0; n] }
    }
    fn n(&self) -> usize {
        self.h.len()
    }
    /// The picture of its second `k`, as RGB.
    pub fn look(&mut self, k: usize, px: &[u8]) {
        if k >= self.n() || px.len() < WIDE * HIGH * 3 {
            return;
        }
        let l: Vec<f32> = px.chunks_exact(3).map(|p| 0.2126 * f32::from(p[0]) + 0.7152 * f32::from(p[1]) + 0.0722 * f32::from(p[2])).collect();
        let n = (WIDE * HIGH) as f64;
        let (sum, sq) = l.iter().fold((0.0, 0.0), |(s, q), &x| (s + f64::from(x), q + f64::from(x) * f64::from(x)));
        let bright = l.iter().filter(|x| **x > 140.0).count() as f64;
        let mean = sum / n;
        let (mut cells, mut count, mut sharp) = ([0f32; 72], [0f32; 72], 0.0);
        for y in 0..HIGH {
            for x in 0..WIDE {
                let c = y * 8 / HIGH * 9 + x * 9 / WIDE;
                let v = l[y * WIDE + x];
                cells[c] += v;
                count[c] += 1.0;
                if x + 1 < WIDE && (l[y * WIDE + x + 1] - v).abs() > 70.0 { sharp += 1.0 }
            }
        }
        let at = |i: usize| cells[i] / count[i];
        self.h[k] = (0..64).filter(|b| at(b / 8 * 9 + b % 8) < at(b / 8 * 9 + b % 8 + 1)).fold(0, |h, b| h | 1 << b);
        let byte = |v: f64| v.round().clamp(0.0, 255.0) as u8;
        self.sd[k] = byte((sq / n - mean * mean).max(0.0).sqrt()).max(1);
        self.lum[k] = byte(mean);
        self.ink[k] = byte(bright / n * 1000.0);
        self.sharp[k] = byte(sharp / bright.max(1.0) * 100.0);
    }
    fn packed(&self) -> Value {
        let h: Vec<u8> = self.h.iter().flat_map(|h| h.to_le_bytes()).collect();
        json!({ "from": self.from, "step": self.step, "n": self.n(), "h": B64.encode(h), "sd": B64.encode(&self.sd), "lum": B64.encode(&self.lum), "ink": B64.encode(&self.ink), "sharp": B64.encode(&self.sharp) })
    }
    fn unpacked(v: &Value) -> Option<Win> {
        let bytes = |k: &str| B64.decode(v[k].as_str()?).ok();
        let h: Vec<u64> = bytes("h")?.chunks_exact(8).map(|b| u64::from_le_bytes(b.try_into().unwrap())).collect();
        let w = Win { from: v["from"].as_f64()?, step: v["step"].as_f64().filter(|s| *s > 0.0)?, sd: bytes("sd")?, lum: bytes("lum")?, ink: bytes("ink")?, sharp: bytes("sharp")?, h };
        // Anyone can write these: only a whole one, and none that takes forever to compare.
        ([&w.sd, &w.lum, &w.ink, &w.sharp].iter().all(|l| l.len() == w.n()) && w.n() <= 4000).then_some(w)
    }
}
impl Fingerprint {
    pub fn packed(&self) -> String {
        let mut v = json!({ "v": 1, "d": self.d });
        for (k, w) in [("head", &self.head), ("tail", &self.tail)] {
            if let Some(w) = w { v[k] = w.packed() }
        }
        if !self.ch.is_empty() { v["ch"] = json!(self.ch) }
        v.to_string()
    }
    pub fn unpacked(b: &[u8]) -> Option<Fingerprint> {
        let v: Value = serde_json::from_slice(b).ok()?;
        if v["v"] != 1 {
            return None;
        }
        Some(Fingerprint { d: v["d"].as_f64()?, head: Win::unpacked(&v["head"]), tail: Win::unpacked(&v["tail"]), ch: serde_json::from_value(v["ch"].clone()).unwrap_or_default() })
    }
}
/// The parts of a video that are looked at: a show's start and end, a movie's end.
pub fn windows(d: f64, kind: Kind) -> (Option<Span>, Span) {
    let show = kind == Kind::Show;
    let last = if show { f64::min(480.0, d * 0.3) } else { f64::min(600.0, d * 0.2) };
    (show.then(|| (0.0, f64::min(600.0, d * 0.4))), ((d - last).floor().max(0.0), d))
}

// ---- Finding them ------------------------------------------------------------------------------------

fn valid(w: &Win, i: usize) -> bool {
    w.sd[i] >= 12
}
fn apart(a: u64, b: u64) -> u32 {
    (a ^ b).count_ones()
}
/// The longest stretch both have (the same pictures in the same order), in seconds of the first. Short gaps are fine; a still
/// picture doesn't count.
pub fn common(a: &Win, b: &Win, least: usize, most: usize) -> Option<Span> {
    let (an, bn) = (a.n() as i64, b.n() as i64);
    let mut best: Option<(usize, usize)> = None;
    // A second's difference in where the pictures were taken is fine.
    let near = |i: usize, j: i64| (j - 1..=j + 1).filter(|j| (0..bn).contains(j) && valid(b, *j as usize)).map(|j| apart(a.h[i], b.h[j as usize])).min().unwrap_or(64);
    for off in 1 - bn..an {
        let (mut run, mut hits): (Option<(i64, i64)>, usize) = (None, 0);
        let mut close = |run: &mut Option<(i64, i64)>, hits: &mut usize| {
            let (Some((from, to)), h) = (run.take(), std::mem::take(hits)) else { return };
            let len = (to - from + 1) as usize;
            let moves = (from as usize + 1..=to as usize).filter(|&i| valid(a, i) && valid(a, i - 1) && apart(a.h[i], a.h[i - 1]) > 2).count();
            if len >= least && h as f64 >= len as f64 * 0.6 && moves >= 3 && best.is_none_or(|b| len > b.1) { best = Some((from as usize, len)) }
        };
        for i in off.max(0)..an.min(bn + off) {
            let since = run.map_or(0, |r| i - r.1);
            if !valid(a, i as usize) || !valid(b, (i - off) as usize) {
                if since > 6 { close(&mut run, &mut hits) }
            } else if near(i as usize, i - off) <= 10 {
                run = Some((run.map_or(i, |r| r.0), i));
                hits += 1;
            } else if since > 3 {
                close(&mut run, &mut hits);
            }
        }
        close(&mut run, &mut hits);
    }
    // Longer than an intro can be: the same video twice.
    best.filter(|b| b.1 <= most).map(|(i, len)| (a.from + i as f64 * a.step, a.from + (i + len) as f64 * a.step))
}
/// Credits on a dark screen: dark pictures with sharp, sparse, bright words, lasting a while.
pub fn dark_credits(w: &Win, d: f64) -> Option<Span> {
    let credit = |i: usize| w.sd[i] > 0 && w.lum[i] < 45 && (2..=250).contains(&w.ink[i]) && w.sharp[i] >= 25;
    let neutral = |i: usize| w.sd[i] == 0 || w.lum[i] < 20 && w.ink[i] < 2;
    let mut best: Option<(usize, usize, usize)> = None;
    let mut i = w.n();
    while i > 0 {
        i -= 1;
        if !credit(i) {
            continue;
        }
        let (e, mut s, mut hits, mut gap) = (i, i, 0, 0);
        loop {
            if credit(i) {
                (hits, s, gap) = (hits + 1, i, 0);
            } else if !neutral(i) {
                gap += 1;
                if gap > 4 { break }
            }
            if i == 0 { break }
            i -= 1;
        }
        if hits >= 20 && hits as f64 >= (e - s + 1) as f64 * 0.6 && best.is_none_or(|b| hits > b.2) { best = Some((s, e, hits)) }
    }
    let (s, e, _) = best?;
    let end = w.from + (e + 1) as f64 * w.step;
    // They come at the end.
    (end >= d - 90.0).then(|| (w.from + s as f64 * w.step, if end >= d - 15.0 { d } else { end }))
}
/// What the file's chapters call an intro and credits, if they look right.
pub fn from_chapters(ch: &[Chapter], d: f64, kind: Kind) -> (Option<Span>, Option<Span>) {
    let show = kind == Kind::Show;
    let (mut intro, mut credits) = (None, None);
    for (k, c) in ch.iter().enumerate().filter(|_| d > 0.0) {
        let end = d.min(c.end.filter(|e| *e > c.start).or(ch.get(k + 1).map(|n| n.start)).unwrap_or(d));
        let (len, t) = (end - c.start, c.title.replace(['_', '.'], " "));
        if intro.is_none() && show && c.start < d * 0.4 && (5.0..=300.0).contains(&len)
            && pattern!(r"(?i)\b(op|op\d+|opening|intro|introduction|main titles?|title sequence|theme song|opening credits)\b").is_match(&t)
            && !pattern!(r"(?i)\b(scene|prologue|cold open|recap|previously|avant)\b").is_match(&t) {
            intro = Some((c.start, end));
        }
        // In movies "Ending" or "Closing" is as likely a scene as the credits.
        let names = if show { pattern!(r"(?i)\b(ed|ed\d+|ending|end credits|credits|outro|closing|end titles?|ending theme)\b") } else { pattern!(r"(?i)\b(ed|ed\d+|end credits|credits|end titles?|ending theme|ending credits|closing credits)\b") };
        if credits.is_none() && c.start > d * (if show { 0.6 } else { 0.7 }) && (10.0..=900.0).contains(&len) && names.is_match(&t) && !pattern!(r"(?i)\b(scene|post|mid|stinger|preview|next)\b").is_match(&t) {
            credits = Some((c.start, if end >= d - 2.0 { d } else { end }));
        }
    }
    (intro, credits)
}
/// The stretch most of them agree on, or the longest.
fn agreed(all: &[Span]) -> Option<Span> {
    let over = |x: &Span, y: &Span| (x.1.min(y.1) - x.0.max(y.0)).max(0.0) / (x.1 - x.0).min(y.1 - y.0);
    let mut best: Option<(Span, usize)> = None;
    for c in all {
        let votes = all.iter().filter(|o| over(c, o) >= 0.5).count();
        if best.is_none_or(|(b, v)| votes > v || votes == v && c.1 - c.0 > b.1 - b.0) { best = Some((*c, votes)) }
    }
    best.map(|b| (b.0 .0.round(), b.0 .1.round()))
}

/// As it's kept with the video: `i`, `c` with how each was found in `ib`, `cb`, and with how many others it was compared.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Found {
    #[serde(default)]
    pub v: i64,
    #[serde(default)]
    pub n: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub i: Option<Span>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ib: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub c: Option<Span>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cb: Option<String>,
}
pub fn detect(me: &Fingerprint, others: &[Fingerprint], kind: Kind) -> Found {
    let show = kind == Kind::Show;
    let round = |s: Span| (s.0.round(), s.1.round());
    let mut out = Found { v: VERSION, n: others.len(), ..Default::default() };
    let (i, c) = from_chapters(&me.ch, me.d, kind);
    let mut set = |intro: bool, s: Option<Span>, by: &str| {
        let (at, how) = if intro { (&mut out.i, &mut out.ib) } else { (&mut out.c, &mut out.cb) };
        if at.is_none() && s.is_some() { (*at, *how) = (s, Some(by.into())) }
        at.is_some()
    };
    if !set(true, i.map(round), "ch") && show {
        if let Some(h) = &me.head { set(true, agreed(&others.iter().filter_map(|p| common(h, p.head.as_ref()?, 12, 240)).collect::<Vec<_>>()), "ep"); }
    }
    if !set(false, c.map(round), "ch") {
        if let Some(t) = &me.tail {
            let same: Vec<Span> = if show { others.iter().filter_map(|p| common(t, p.tail.as_ref()?, 15, 600)).collect() } else { vec![] };
            let end = agreed(&same).map(|s| (s.0, if s.1 >= me.d - 4.0 { me.d.round() } else { s.1 }));
            if !set(false, end, "ep") { set(false, dark_credits(t, me.d).map(round), "look"); }
        }
    }
    out
}

// ---- The chapters of an MKV --------------------------------------------------------------------------

/// A number at `at`: its value and how many bytes it takes. `id`: with its length mark. None as a value: unknown.
fn number(b: &[u8], at: usize, id: bool) -> Option<(Option<u64>, usize)> {
    let first = *b.get(at)?;
    let n = first.leading_zeros() as usize + 1;
    if n > 8 || b.len() < at + n {
        return None;
    }
    let all = b[at + 1..at + n].iter().fold(u64::from(if id { first } else { first & (0xffu16 >> n) as u8 }), |v, x| v << 8 | u64::from(*x));
    Some(((id || all != (1 << (7 * n)) - 1).then_some(all), n))
}
/// What's inside: each part's kind, where its bytes start, and how many there are (more than are here, maybe).
pub(crate) fn parts(b: &[u8]) -> impl Iterator<Item = (u64, usize, u64)> + '_ {
    let mut at = Some(0);
    std::iter::from_fn(move || {
        let (id, n) = number(b, at?, true)?;
        let (size, m) = number(b, at? + n, false)?;
        let from = at? + n + m;
        at = size.and_then(|s| from.checked_add(usize::try_from(s).ok()?));
        Some((id?, from, size.unwrap_or(u64::MAX)))
    })
}
pub(crate) fn inside(b: &[u8], from: usize, size: u64) -> &[u8] {
    b.get(from..from.saturating_add(usize::try_from(size).unwrap_or(usize::MAX)).min(b.len())).unwrap_or_default()
}
pub(crate) fn whole(b: &[u8]) -> u64 {
    b.iter().take(8).fold(0, |v, x| v << 8 | u64::from(*x))
}
fn chapters_in(b: &[u8]) -> Vec<Chapter> {
    // The first edition is enough.
    let Some((_, at, n)) = parts(b).find(|p| p.0 == 0x45b9) else { return vec![] };
    let edition = inside(b, at, n);
    let mut out: Vec<Chapter> = parts(edition).filter(|p| p.0 == 0xb6).take(500).filter_map(|(_, at, n)| {
        let atom = inside(edition, at, n);
        let get = |k: u64| parts(atom).find(|p| p.0 == k).map(|p| inside(atom, p.1, p.2));
        let title = parts(atom).filter(|p| p.0 == 0x80).find_map(|p| { let d = inside(atom, p.1, p.2); parts(d).find(|p| p.0 == 0x85).map(|p| String::from_utf8_lossy(inside(d, p.1, p.2)).trim_matches(['\0', ' ']).to_string()) });
        (get(0x98).map(whole) != Some(1)).then(|| Chapter { start: get(0x91).map_or(0.0, |t| whole(t) as f64 / 1e9), end: get(0x92).map(|t| whole(t) as f64 / 1e9), title: title.unwrap_or_default() })
    }).collect();
    out.sort_by(|a, b| a.start.total_cmp(&b.start));
    out
}
/// `read`: bytes of the file, from … to. Only its start is read, and the list itself when that's after the film.
pub fn chapters(size: u64, read: impl Fn(u64, u64) -> Option<Vec<u8>>) -> Vec<Chapter> {
    let find = || -> Option<Vec<Chapter>> {
        let start = read(0, size.min(512 << 10))?;
        let mut top = parts(&start);
        let head = top.next().filter(|p| p.0 == 0x1a45_dfa3)?;
        let (_, segment, _) = parts(&start[head.1.checked_add(usize::try_from(head.2).ok()?)?.min(start.len())..]).next().filter(|p| p.0 == 0x1853_8067)?;
        let from = head.1 + head.2 as usize + segment;
        let list = |at: u64, id: u64| -> Option<Vec<Chapter>> {
            let b = read(at, size.min(at + 16))?;
            let (_, n, long) = parts(&b).next().filter(|p| p.0 == id)?;
            Some(chapters_in(&read(at + n as u64, size.min(at + n as u64 + long.min(4 << 20)))?))
        };
        let rest = start.get(from..)?;
        let mut later = None;
        for (id, at, n) in parts(rest) {
            match id {
                0x1043_a770 if at as u64 + n <= rest.len() as u64 => return Some(chapters_in(inside(rest, at, n))),
                0x114d_9b74 => {
                    let seeks = inside(rest, at, n);
                    for (_, at, n) in parts(seeks).filter(|p| p.0 == 0x4dbb) {
                        let one = inside(seeks, at, n);
                        let get = |k: u64| parts(one).find(|p| p.0 == k).map(|p| whole(inside(one, p.1, p.2)));
                        if get(0x53ab) == Some(0x1043_a770) { later = get(0x53ac) }
                    }
                }
                // The film itself starts.
                0x1f43_b675 => break,
                _ => {}
            }
        }
        list(from as u64 + later?, 0x1043_a770)
    };
    find().unwrap_or_default()
}

// ---- What the player uses ------------------------------------------------------------------------------

fn details(v: &Video) -> Option<&Meta> {
    meta(&v.file)?.get("md")?.as_object()
}
fn found(v: &Video) -> Option<Found> {
    serde_json::from_value(details(v)?.get("sk")?.clone()).ok()
}
fn marked_intro(v: &Video) -> Option<Span> {
    serde_json::from_value(details(v)?.get("ii")?.clone()).ok()
}
fn marked_credits(v: &Video) -> Option<f64> {
    details(v)?.get("oc")?.as_f64().filter(|s| *s > 0.0)
}
/// The others of its show, the same season first, then the nearest.
fn others<'a>(t: &'a Title, v: &Video) -> Vec<&'a Video> {
    let mut all: Vec<&Video> = t.videos.iter().filter(|x| x.file.key != v.file.key).collect();
    all.sort_by_key(|x| if x.season == v.season { 0 } else { 1000 } + (x.episode.unwrap_or(0) - v.episode.unwrap_or(0)).abs());
    all
}
#[derive(Clone, Debug, PartialEq)]
pub struct Skip {
    pub at: Span,
    pub by: String,
}
/// Marked on this one, found by itself, or marked on another episode.
pub fn skips(t: &Title, v: &Video, d: f64) -> (Option<Skip>, Option<Skip>) {
    let show = t.kind == Kind::Show;
    let sk = found(v).unwrap_or_default();
    let skip = |at: Span, by: &str| Some(Skip { at, by: by.into() });
    let real = |s: Option<Skip>| s.filter(|s| s.at.0 >= 0.0 && s.at.1 > s.at.0);
    let intro = if !show { None } else if let Some(i) = marked_intro(v) { skip(i, "you") } else if let Some(i) = sk.i { skip(i, sk.ib.as_deref().unwrap_or("ep")) } else { others(t, v).iter().find_map(|x| marked_intro(x)).and_then(|i| skip(i, "other")) };
    let credits = if let Some(oc) = marked_credits(v).filter(|_| d > 0.0) { skip(((d - oc).max(0.0), d), "you") }
        else if let Some(c) = sk.c { skip(c, sk.cb.as_deref().unwrap_or("ep")) }
        else if show && d > 0.0 { others(t, v).iter().find_map(|x| marked_credits(x)).filter(|oc| *oc < d * 0.5).and_then(|oc| skip((d - oc, d), "other")) }
        else { None };
    (real(intro), real(credits))
}
/// Credits that were only seen as a dark screen with small bright marks could be a night scene: those just get a button.
fn sure(by: &str) -> bool {
    by != "look"
}
fn how(by: &str) -> &'static str {
    match by { "you" => "marked by you", "ch" => "from the file's chapters", "look" => "found automatically", "other" => "marked on another episode", _ => "found by comparing episodes" }
}
fn has_print(v: &Video) -> bool {
    v.art.fp.is_some()
}
fn needs(t: &Title, v: &Video) -> bool {
    if !has_print(v) || v.file.src.starts_with("share:") {
        return false;
    }
    match found(v) {
        Some(sk) if sk.v >= VERSION => t.kind == Kind::Show && (sk.i.is_none() || sk.c.is_none()) && others(t, v).into_iter().filter(|x| has_print(x)).count().min(3) > sk.n,
        _ => true,
    }
}
/// The videos worth looking at: that reads their start and end from Telegram once. Of a show being watched the next episode, two
/// after it and the one before; of one added lately the first two; of a movie being watched, its credits.
fn wanted(titles: &[Title]) -> Vec<(&Title, &Video)> {
    let mut all: Vec<&Title> = titles.iter().collect();
    all.sort_by_key(|t| std::cmp::Reverse((t.last_watched, t.added)));
    let mut out = vec![];
    for t in all {
        if t.last_watched == 0 {
            if t.kind == Kind::Show && now() - t.added < 14 * 86_400_000 { out.extend(t.videos.iter().take(2).map(|v| (t, v))) }
            continue;
        }
        let (up, how) = next_up(t);
        if t.kind == Kind::Movie {
            if how == How::Resume { out.push((t, up)) }
        } else if how != How::Done {
            let i = t.videos.iter().position(|v| v.file.key == up.file.key).unwrap_or(0);
            out.extend([Some(i), Some(i + 1), Some(i + 2), i.checked_sub(1), Some(i + 3)].into_iter().flatten().filter_map(|k| t.videos.get(k)).take(4).map(|v| (t, v)));
        }
    }
    out
}

impl Tv {
    /// For the player, once it knows how long the video is.
    pub fn skips_of(&self, id: Option<&str>, key: &str, of: f64) -> Res<Value> {
        let titles = self.titles()?;
        let (t, v, main) = titles.iter().filter(|t| id.is_none_or(|i| t.ids().any(|x| x == i))).find_map(|t| t.find(key).map(|(v, m)| (t, v, m))).ok_or_else(|| Fail::from("This video isn't in your library any more."))?;
        // Another copy may be cut differently: only its own marks, or those of the episode it's a copy of when it's as long.
        let same = (v.runtime() - main.runtime()).abs() < 3.0;
        let (mut intro, mut credits) = skips(t, v, of);
        if same && v.file.key != main.file.key {
            let m = skips(t, main, of);
            (intro, credits) = (intro.or(m.0), credits.or(m.1));
        }
        let end = credits.as_ref().is_some_and(|c| c.at.1 >= of - 2.0);
        let known = credits.as_ref().filter(|c| end && sure(&c.by)).map(|c| c.at.0);
        *lock(&self.ends) = known.map(|k| (key.to_string(), k));
        let line = |s: &Skip| json!({ "from": s.at.0, "to": s.at.1, "how": how(&s.by) });
        Ok(json!({
            "intro": intro.as_ref().map(line), "credits": credits.as_ref().map(|c| { let mut l = line(c); l["end"] = json!(end); l }),
            // From when the next one is offered, and from when after "Watch credits".
            "offer": known.unwrap_or(of - (of * 0.05).clamp(8.0, 40.0)), "last": of - 8.0,
            "canMark": !v.file.src.starts_with("share:"), "myIntro": marked_intro(v).is_some(), "myCredits": marked_credits(v).is_some(),
        }))
    }
    fn mark_skip(&self, key: &str, k: &'static str, to: Option<Value>) -> Res<Value> {
        wait(client()?.rewrite(&[key.to_string()], &Op::default(), |_, part, m| {
            if part != 0 { return false }
            let mut md: Meta = m.get("md").and_then(Value::as_object).cloned().unwrap_or_default();
            match &to { Some(v) => md.insert(k.into(), v.clone()), None => md.shift_remove(k) };
            m.insert("md".into(), md.into());
            true
        }))?;
        self.stir();
        Ok(Value::Null)
    }
    pub fn mark_intro(&self, key: &str, at: Option<Span>) -> Res<Value> {
        if at.is_some_and(|a| a.1 <= a.0 + 3.0) {
            return Err("The intro has to end after it starts.".into());
        }
        self.mark_skip(key, "ii", at.map(|a| json!([a.0.floor(), a.1.ceil()])))
    }
    /// `last`: how many seconds before the end they start.
    pub fn mark_credits(&self, key: &str, last: Option<f64>) -> Res<Value> {
        self.mark_skip(key, "oc", last.map(|l| json!(l.round())))
    }
    /// "Intro found in 4 of 9 episodes · credits in 5 of 14 videos."
    pub fn skips_found(&self) -> String {
        let Ok(titles) = self.all() else { return String::new() };
        let (mut eps, mut intros, mut all, mut credits) = (0, 0, 0, 0);
        for t in titles.iter() {
            for v in &t.videos {
                let sk = found(v).unwrap_or_default();
                all += 1;
                credits += usize::from(marked_credits(v).is_some() || sk.c.is_some());
                if t.kind == Kind::Show {
                    eps += 1;
                    intros += usize::from(marked_intro(v).is_some() || sk.i.is_some());
                }
            }
        }
        let s = |n: usize| if n == 1 { "" } else { "s" };
        if all == 0 { return String::new() }
        format!("{}redits in {credits} of {all} video{}.", if eps > 0 { format!("Intro found in {intros} of {eps} episode{} · c", s(eps)) } else { "C".into() }, s(all))
    }

    /// One step of finding them, while nothing plays: working one out from what's there, or looking at one video.
    pub fn find_skips(&self) -> Option<()> {
        let c = client().ok()?;
        if !c.fresh() || self.standing().0 || self.standing().1.is_some() {
            return None;
        }
        let titles = self.all().ok()?;
        let again = |key: &str, wait: i64| lock(&self.tried).get(key).is_none_or(|at| now() - at > wait);
        let print = |v: &Video| Fingerprint::unpacked(&wait(c.read(&v.art.fp.as_ref()?.key, 0, 4 << 20)).ok()?);
        for t in titles.iter() {
            for v in t.videos.iter().filter(|v| needs(t, v) && again(&v.file.key, 600_000)) {
                lock(&self.tried).insert(v.file.key.clone(), now());
                let me = print(v)?;
                let near: Vec<Fingerprint> = if t.kind == Kind::Show { others(t, v).into_iter().filter(|x| has_print(x)).take(3).filter_map(print).collect() } else { vec![] };
                self.mark_skip(&v.file.key, "sk", Some(json!(detect(&me, &near, t.kind)))).ok()?;
                lock(&self.tried).remove(&v.file.key);
                return Some(());
            }
        }
        if !self.on("find-skips", true) {
            return None;
        }
        // Tried and nothing came of it: not again for a week.
        let mut tried: HashMap<String, i64> = self.kept.get("nimbustv-fp-tried").unwrap_or_default();
        let (t, v) = wanted(&titles).into_iter().find(|(_, v)| !has_print(v) && found(v).is_none() && v.file.missing.is_empty() && !v.file.src.starts_with("share:") && tried.get(&v.file.key).is_none_or(|at| now() - at > 7 * 86_400_000))?;
        tried.insert(v.file.key.clone(), now());
        tried.retain(|_, at| now() - *at < 7 * 86_400_000);
        let size = v.file.size.max(0) as u64;
        let mkv = pattern!(r"(?i)\.mkv$").is_match(&v.file.name);
        let ch = if mkv { chapters(size, |a, b| wait(c.read(&v.file.key, a, b)).ok()) } else { vec![] };
        let busy = || self.playing.load(std::sync::atomic::Ordering::Relaxed);
        match wait::<_, Fail>(async { Ok(c.film_long(&v.file.key).await) }).ok()? {
            // This computer can look at its pictures.
            Some(d) => {
                let look = |s: Span| -> Option<Win> {
                    let mut w = Win::new(s.0, s.1);
                    let n = w.n();
                    let mut k = 0;
                    wait::<_, Fail>(async { Ok(c.glances(&v.file.key, s.0, n, (WIDE, HIGH), |px| { w.look(k, px); k += 1; !busy() }).await) }).ok()?.then_some(w)
                };
                let (head, tail) = windows(d, t.kind);
                let made = (|| Some(Fingerprint { d, head: match head { Some(h) => Some(look(h)?), None => None }, tail: Some(look(tail)?), ch }))();
                if made.is_none() && busy() {
                    return None;
                }
                self.kept.set("nimbustv-fp-tried", &tried);
                let to = c.cache().join("print.json");
                std::fs::write(&to, made?.packed()).ok()?;
                let mut u = Upload { path: to.clone(), name: format!("{}.fp.json", pattern!(r"[^A-Za-z0-9_-]+").replace_all(&v.id, "_")), folder: "/.art".into(), ..Default::default() };
                u.more = json!({ "as": { "of": v.id, "k": "fp" } }).as_object().cloned().unwrap_or_default();
                (u.thumbnail, u.checksum) = (Some(false), Some(false));
                let done = wait(c.upload(u, &Op::default()));
                let _ = std::fs::remove_file(to);
                done.ok()?;
            }
            // It can't, but the file may say.
            None => {
                self.kept.set("nimbustv-fp-tried", &tried);
                let sk = detect(&Fingerprint { d: v.runtime(), ch, ..Default::default() }, &[], t.kind);
                if sk.i.is_some() || sk.c.is_some() { self.mark_skip(&v.file.key, "sk", Some(json!(sk))).ok()?; }
            }
        }
        Some(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Pictures that differ by their number.
    fn film(ids: &[u64]) -> Win {
        let mut w = Win::new(0.0, ids.len() as f64);
        for (k, id) in ids.iter().enumerate() {
            w.h[k] = id.wrapping_mul(0x9e37_79b9_7f4a_7c15) ^ id.rotate_left(31);
            w.sd[k] = 40;
            w.lum[k] = 90;
        }
        w
    }
    #[test]
    fn episodes_share_an_intro() {
        let one: Vec<u64> = (1..20).chain(500..560).chain(100..180).collect();
        let two: Vec<u64> = (2000..2005).chain(500..560).chain(3000..3090).collect();
        assert_eq!(common(&film(&one), &film(&two), 12, 240), Some((19.0, 79.0)));
        assert_eq!(common(&film(&one), &film(&(7000..7100).collect::<Vec<_>>()), 12, 240), None);
        assert_eq!(common(&film(&(1..300).collect::<Vec<_>>()), &film(&(1..300).collect::<Vec<_>>()), 12, 240), None, "the same video twice");
        let me = Fingerprint { d: 1400.0, head: Some(film(&one)), ..Default::default() };
        let f = detect(&me, &[Fingerprint { head: Some(film(&two)), ..me.clone() }], Kind::Show);
        assert_eq!((f.i, f.ib.as_deref(), f.c, f.n), (Some((19.0, 79.0)), Some("ep"), None, 1));
        assert_eq!(Fingerprint::unpacked(me.packed().as_bytes()), Some(me));
        assert_eq!(Fingerprint::unpacked(br#"{"v":1,"d":3,"head":{"from":0,"step":1,"h":"AAAAAAAAAAA=","sd":"","lum":"","ink":"","sharp":""}}"#).unwrap().head, None);
    }
    #[test]
    fn credits_on_a_dark_screen() {
        let mut w = film(&(0..300).collect::<Vec<_>>());
        w.from = 1000.0;
        for k in 200..298 { (w.lum[k], w.ink[k], w.sharp[k]) = (20, 30, 60) }
        assert_eq!(dark_credits(&w, 1300.0), Some((1200.0, 1300.0)));
        assert_eq!(dark_credits(&w, 1500.0), None, "not at the end");
    }
    #[test]
    fn a_picture_in_numbers() {
        // Black on the left, white on the right.
        let px: Vec<u8> = (0..WIDE * HIGH).flat_map(|i| [if i % WIDE < WIDE / 2 { 0 } else { 255 }; 3]).collect();
        let mut w = Win::new(0.0, 1.0);
        w.look(0, &px);
        assert_eq!((w.lum[0], w.ink[0], w.sd[0]), (128, 255, 128));
        assert_eq!(w.h[0].count_ones(), 16, "darker than the next in two places of every line");
    }
    #[test]
    fn chapters_say_it() {
        let part = |id: &[u8], b: &[u8]| [id, &[0x10 | (b.len() >> 24) as u8, (b.len() >> 16) as u8, (b.len() >> 8) as u8, b.len() as u8], b].concat();
        let atom = |from: u64, title: &str| part(&[0xb6], &[part(&[0x91], &(from * 1_000_000_000).to_be_bytes()), part(&[0x80], &part(&[0x85], title.as_bytes()))].concat());
        let list = part(&[0x10, 0x43, 0xa7, 0x70], &part(&[0x45, 0xb9], &[atom(0, "Prologue"), atom(60, "Opening"), atom(150, "Part A"), atom(1300, "Ending"), atom(1390, "Preview")].concat()));
        let head = part(&[0x1a, 0x45, 0xdf, 0xa3], &[]);
        let film = part(&[0x1f, 0x43, 0xb6, 0x75], &[7; 900]);
        // Right at the start, or after the film with a note of where.
        let near = [&head[..], &part(&[0x18, 0x53, 0x80, 0x67], &[&list[..], &film].concat())].concat();
        let seek = |at: u32| part(&[0x11, 0x4d, 0x9b, 0x74], &part(&[0x4d, 0xbb], &[part(&[0x53, 0xab], &[0x10, 0x43, 0xa7, 0x70]), part(&[0x53, 0xac], &at.to_be_bytes())].concat()));
        let at = (seek(0).len() + film.len()) as u32;
        let far = [&head[..], &part(&[0x18, 0x53, 0x80, 0x67], &[&seek(at)[..], &film, &list].concat())].concat();
        for b in [near, far] {
            let ch = chapters(b.len() as u64, |a, z| Some(b[a as usize..z as usize].to_vec()));
            assert_eq!(ch.iter().map(|c| c.title.as_str()).collect::<Vec<_>>(), ["Prologue", "Opening", "Part A", "Ending", "Preview"]);
            assert_eq!(from_chapters(&ch, 1420.0, Kind::Show), (Some((60.0, 150.0)), Some((1300.0, 1390.0))));
            assert_eq!(from_chapters(&ch, 1420.0, Kind::Movie), (None, None));
        }
        assert_eq!(chapters(9, |_, _| Some(b"not an mk".to_vec())), []);
    }
}
