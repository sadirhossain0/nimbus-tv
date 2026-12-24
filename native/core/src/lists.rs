//! What each profile keeps: My List (src/mylist.ts), what's taken off Continue watching, recent searches, channels, and watch
//! time with the year it adds up to (src/watchTime.ts, src/yearStats.ts). Only the rules; keeping them is up to the caller.
use crate::info::{local_day, month_day};
use crate::js::{by_name, norm};
use crate::library::{Kind, Title, Video};
use chrono::Datelike;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};

pub const MAX_LIST: usize = 300;

/// Eight characters that tell a library's titles apart (cyrb53, cut to about 41 bits).
pub fn hash(s: &str) -> String {
    let (mut a, mut b) = (0xdead_beef_u32, 0x41c6_ce57_u32);
    for c in s.encode_utf16() {
        a = (a ^ u32::from(c)).wrapping_mul(2_654_435_761);
        b = (b ^ u32::from(c)).wrapping_mul(1_597_334_677);
    }
    a = (a ^ (a >> 16)).wrapping_mul(2_246_822_507) ^ (b ^ (b >> 13)).wrapping_mul(3_266_489_909);
    b = (b ^ (b >> 16)).wrapping_mul(2_246_822_507) ^ (a ^ (a >> 13)).wrapping_mul(3_266_489_909);
    let mut n = 4_294_967_296 * u64::from(b & 2_097_151) + u64::from(a);
    let mut out = [b'0'; 8];
    for c in out.iter_mut().rev() {
        *c = b"0123456789abcdefghijklmnopqrstuvwxyz"[(n % 36) as usize];
        n /= 36;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Everything a title may be known by in a list: every copy's file (movies), the name (shows).
pub fn keys(t: &Title) -> Vec<String> {
    if t.kind == Kind::Show {
        return vec![hash(&format!("s:{}", norm(&t.name)))];
    }
    t.all().flat_map(|v| [hash(&format!("r:{}", v.id)), hash(&format!("r:{}", v.file.key))]).collect()
}
/// What a title is added under: its oldest copy, which every device agrees on.
pub fn key(t: &Title) -> String {
    match t.kind {
        Kind::Show => hash(&format!("s:{}", norm(&t.name))),
        Kind::Movie => t.all().min_by(|a, b| (a.file.date, &a.file.key).cmp(&(b.file.date, &b.file.key))).map(|v| hash(&format!("r:{}", v.id))).unwrap_or_default(),
    }
}

/// The titles on a list (as it's stored: the last added at the end), the last added first.
pub fn on_list<'a>(titles: &'a [Title], list: &[String]) -> Vec<&'a Title> {
    let order: HashMap<&str, usize> = list.iter().rev().enumerate().map(|(i, h)| (h.as_str(), i)).collect();
    let mut out: Vec<(usize, &Title)> = titles.iter().filter_map(|t| Some((keys(t).iter().filter_map(|k| order.get(k.as_str())).min().copied()?, t))).collect();
    out.sort_by_key(|x| x.0);
    out.into_iter().map(|x| x.1).collect()
}
/// The list with a title put on it or taken off.
pub fn changed(list: &[String], t: &Title, on: bool) -> Vec<String> {
    let drop: HashSet<String> = keys(t).into_iter().collect();
    let mut out: Vec<String> = list.iter().filter(|h| !drop.contains(*h)).cloned().collect();
    if on {
        out.push(key(t));
    }
    out
}

/// Taken off Continue watching: hidden as of when it was last watched, so watching it again brings it back.
pub fn is_hidden(hidden: &HashMap<String, i64>, t: &Title) -> bool {
    hidden.get(&key(t)).is_some_and(|at| *at >= t.last_watched)
}

/// `query` goes first (once, whatever its capitals); the newest eight stay.
pub fn add_recent(list: &[String], query: &str) -> Vec<String> {
    let q = query.split_whitespace().collect::<Vec<_>>().join(" ");
    if q.encode_utf16().count() < 2 {
        return list.to_vec();
    }
    let low = q.to_lowercase();
    std::iter::once(q).chain(list.iter().filter(|x| x.to_lowercase() != low).cloned()).take(8).collect()
}

/// A few shows that play non-stop, one random episode after another. What it plays doesn't count as watched.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Channel {
    pub id: String,
    pub name: String,
    /// Its shows (`key`).
    pub shows: Vec<String>,
    /// Episodes it has played, the latest last, so it doesn't repeat itself.
    pub seen: Vec<String>,
}
impl Channel {
    pub fn shows_in<'a>(&self, titles: &'a [Title]) -> Vec<&'a Title> {
        let mut out: Vec<&Title> = titles.iter().filter(|t| t.kind == Kind::Show && self.shows.contains(&key(t))).collect();
        out.sort_by(|a, b| by_name(&a.name, &b.name));
        out
    }
    pub fn played(&mut self, v: &Video) {
        let k = hash(&v.id);
        self.seen.retain(|x| *x != k);
        self.seen.push(k);
        let over = self.seen.len().saturating_sub(1000);
        self.seen.drain(..over);
    }
    /// What it plays next: a random show (another one than last time, when it can), then a random episode of it that hasn't been
    /// on. Picking the show first keeps a long show from taking over. A show that was on from start to end goes round again,
    /// longest ago first. `random` gives numbers from 0 up to 1.
    pub fn next<'a>(&self, titles: &'a [Title], now: Option<(&str, &str)>, mut random: impl FnMut() -> f64) -> Option<(&'a Title, &'a Video)> {
        let mut any = |n: usize| ((random() * n as f64) as usize).min(n - 1);
        let pools: Vec<(&Title, Vec<&Video>)> = self.shows_in(titles).into_iter().map(|t| (t, t.videos.iter().filter(|v| now.is_none_or(|n| n.1 != v.id) && v.file.missing.is_empty()).collect::<Vec<_>>())).filter(|p| !p.1.is_empty()).collect();
        let others: Vec<_> = pools.iter().filter(|p| now.is_none_or(|n| n.0 != p.0.id)).collect();
        let (t, eps) = if others.is_empty() { if pools.is_empty() { return None } &pools[any(pools.len())] } else { others[any(others.len())] };
        let at: HashMap<&str, usize> = self.seen.iter().enumerate().map(|(i, k)| (k.as_str(), i)).collect();
        let when = |v: &Video| at.get(hash(&v.id).as_str()).copied();
        let fresh: Vec<&&Video> = eps.iter().filter(|v| when(v).is_none()).collect();
        if !fresh.is_empty() {
            return Some((t, fresh[any(fresh.len())]));
        }
        let mut oldest = eps.clone();
        oldest.sort_by_key(|v| when(v));
        let n = oldest.len().div_ceil(2);
        Some((t, oldest[any(n)]))
    }
}
/// "Harbor Lights, Low Tide & 2 more"
pub fn channel_name(names: &[&str]) -> String {
    if names.len() < 3 { names.join(" & ") } else { format!("{}, {} & {} more", names[0], names[1], names.len() - 2) }
}

// ---- Watch time: how long a video really played, per day and per title, and the longest binge.

/// One go at a show: its episodes, with breaks of up to half an hour. In seconds.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Binge {
    pub id: String,
    pub n: String,
    pub s: i64,
    pub eps: Vec<String>,
    pub at: i64,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TitleTime {
    pub n: String,
    pub k: Kind,
    pub s: i64,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Year {
    /// Seconds watched, by day ("12-22").
    pub d: Map<String, Value>,
    /// In the order they were first watched.
    #[serde(with = "in_order")]
    pub t: Vec<(String, TitleTime)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub b: Option<Binge>,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct WatchLog {
    #[serde(default)]
    pub years: std::collections::BTreeMap<String, Year>,
    /// The show being watched now, for the binge.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub now: Option<Binge>,
}
/// A JSON object whose order counts.
mod in_order {
    use super::*;
    pub fn serialize<S: serde::Serializer>(v: &[(String, TitleTime)], s: S) -> Result<S::Ok, S::Error> {
        s.collect_map(v.iter().map(|(k, t)| (k, t)))
    }
    pub fn deserialize<'d, D: serde::Deserializer<'d>>(d: D) -> Result<Vec<(String, TitleTime)>, D::Error> {
        Map::deserialize(d)?.into_iter().map(|(k, v)| serde_json::from_value(v).map(|t| (k, t)).map_err(serde::de::Error::custom)).collect()
    }
}

pub struct Watched<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub kind: Kind,
    /// Which episode, hashed.
    pub ep: &'a str,
    pub secs: i64,
    pub at: i64,
}
impl WatchLog {
    pub fn add(&mut self, w: Watched) {
        let day = local_day(w.at);
        let y = self.years.entry(day.year().to_string()).or_default();
        let d = month_day(day);
        let had = y.d.get(&d).and_then(Value::as_i64).unwrap_or(0);
        y.d.insert(d, (had + w.secs).into());
        match y.t.iter_mut().find(|t| t.0 == w.id) {
            Some((_, t)) => *t = TitleTime { n: w.name.into(), k: w.kind, s: t.s + w.secs },
            None => {
                y.t.push((w.id.into(), TitleTime { n: w.name.into(), k: w.kind, s: w.secs }));
                // The least watched go first when there are many.
                if y.t.len() > 400 {
                    if let Some(i) = (0..y.t.len() - 1).reduce(|a, b| if y.t[b].1.s < y.t[a].1.s { b } else { a }) {
                        y.t.remove(i);
                    }
                }
            }
        }
        if w.kind != Kind::Show {
            return;
        }
        let mut now = self.now.take().filter(|n| n.id == w.id && w.at - w.secs * 1000 - n.at <= 30 * 60_000).unwrap_or_else(|| Binge { id: w.id.into(), n: w.name.into(), s: 0, eps: vec![], at: w.at });
        now.s += w.secs;
        now.at = w.at;
        if !now.eps.iter().any(|e| e == w.ep) {
            now.eps.push(w.ep.into());
        }
        if now.eps.len() > 1 && now.s > y.b.as_ref().map_or(0, |b| b.s) {
            y.b = Some(now.clone());
        }
        self.now = Some(now);
    }

    /// Years with anything to show, the newest first.
    pub fn years(&self) -> Vec<i64> {
        let mut out: Vec<i64> = self.years.iter().filter(|(y, v)| y.len() == 4 && v.d.values().any(|s| s.as_i64() >= Some(60))).filter_map(|(y, _)| y.parse().ok()).collect();
        out.sort_unstable_by(|a, b| b.cmp(a));
        out
    }

    /// What "Your year" shows. A minute or more counts as having watched something.
    pub fn summary(&self, year: i64) -> Option<Value> {
        let years = self.years();
        let y = self.years.get(&year.to_string()).filter(|_| years.contains(&year))?;
        let mut days: Vec<(&str, i64)> = y.d.iter().filter_map(|(d, s)| Some((d.as_str(), s.as_i64()?))).filter(|d| d.1 >= 60).collect();
        days.sort();
        let mut months = [0_i64; 12];
        for (d, s) in &days {
            if let Some(m) = d.get(..2).and_then(|m| m.parse::<usize>().ok()).and_then(|m| months.get_mut(m.wrapping_sub(1))) {
                *m += s;
            }
        }
        let best = days.iter().copied().reduce(|a, b| if b.1 > a.1 { b } else { a })?;
        let mut top: Vec<&(String, TitleTime)> = y.t.iter().filter(|t| t.1.s >= 60).collect();
        top.sort_by_key(|t| std::cmp::Reverse(t.1.s));
        let of = |k| top.iter().filter(|t| t.1.k == k).count();
        let mut out = serde_json::json!({
            "year": year, "secs": days.iter().map(|d| d.1).sum::<i64>(), "months": months, "days": days.len(), "best": { "day": best.0, "secs": best.1 },
            "movies": of(Kind::Movie), "shows": of(Kind::Show), "top": top.iter().map(|(id, t)| serde_json::json!({ "id": id, "n": t.n, "k": t.k, "s": t.s })).collect::<Vec<_>>(),
        });
        if let Some(b) = y.b.as_ref().filter(|b| b.eps.len() > 1) {
            out["binge"] = serde_json::json!({ "id": b.id, "name": b.n, "secs": b.s, "episodes": b.eps.len() });
        }
        // Counting began during this year. From the first days of January on, it's simply the whole year.
        if years.last() == Some(&year) && days[0].0 > "01-07" {
            out["since"] = days[0].0.into();
        }
        Some(out)
    }
}

/// "45 min", "3 h 20 min", "1,200 h"
pub fn how_long(secs: i64) -> String {
    let min = secs / 60;
    let h = min / 60;
    match min {
        0..=59 => format!("{min} min"),
        _ if h >= 100 || min % 60 == 0 => format!("{} h", if h >= 1000 { format!("{},{:03}", h / 1000, h % 1000) } else { h.to_string() }),
        _ => format!("{h} h {} min", min % 60),
    }
}
