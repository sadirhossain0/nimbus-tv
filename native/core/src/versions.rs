//! Versions: the same movie or episode stored more than once (1080p and 4K, a re-upload). Which files count as the same, what
//! each one is ("4K · HDR · Blu-ray · HEVC"), and which one plays (src/versions.ts).
use crate::js::{by_name, norm};
use crate::names::parse_name;
use crate::pattern;
use nimbus_core::meta::CloudFile;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Quality {
    /// Picture height class: 2160, 1080, 720, 576, 480.
    pub res: Option<i64>,
    pub codec: Option<&'static str>,
    pub hdr: bool,
    pub source: Option<&'static str>,
    /// 10-bit H.264 ("Hi10P"): few devices decode it.
    pub ten_bit: bool,
    /// "4K · HDR · Blu-ray · HEVC"
    pub label: String,
}

pub(crate) fn of_media(f: &CloudFile, k: &str) -> Option<f64> {
    f.media.as_ref()?.get(k)?.as_f64().filter(|n| *n != 0.0)
}

pub fn quality(f: &CloudFile) -> Quality {
    let n = f.name.replace(['.', '_'], " ");
    // Wide films (1920×800) are still 1080p: the width says so.
    let h = match (of_media(f, "h"), of_media(f, "w")) {
        (Some(h), Some(w)) => Some(h.max((w * 9.0 / 16.0 + 0.5).floor())),
        (h, _) => h,
    };
    let res = match h {
        Some(h) => Some(if h >= 1500.0 { 2160 } else if h >= 900.0 { 1080 } else if h >= 650.0 { 720 } else if h >= 520.0 { 576 } else { 480 }),
        None if pattern!(r"(?i)\b(2160p|4k|uhd)\b").is_match(&n) => Some(2160),
        None if pattern!(r"(?i)\b1080[pi]\b").is_match(&n) => Some(1080),
        None if pattern!(r"(?i)\b720p\b").is_match(&n) => Some(720),
        None if pattern!(r"(?i)\b576p\b").is_match(&n) => Some(576),
        None if pattern!(r"(?i)\b480p\b").is_match(&n) => Some(480),
        None => None,
    };
    let codec = if pattern!(r"(?i)\b(x265|h ?265|hevc)\b").is_match(&n) { Some("HEVC") }
        else if pattern!(r"(?i)\bav1\b").is_match(&n) { Some("AV1") }
        else if pattern!(r"(?i)\b(x264|h ?264|avc)\b").is_match(&n) { Some("H.264") }
        else { None };
    let hdr = pattern!(r"(?i)\b(hdr10\+?|hdr|dv|dovi|dolby ?vision)\b").is_match(&n);
    let source = if pattern!(r"(?i)\bremux\b").is_match(&n) { Some("REMUX") }
        else if pattern!(r"(?i)\b(blu ?ray|bdrip|brrip|bd ?rip)\b").is_match(&n) { Some("Blu-ray") }
        else if pattern!(r"(?i)\b(web ?dl|web ?rip|web)\b").is_match(&n) { Some("WEB") }
        else if pattern!(r"(?i)\bhdtv\b").is_match(&n) { Some("TV") }
        else if pattern!(r"(?i)\bdvd(rip)?\b").is_match(&n) { Some("DVD") }
        else { None };
    let ten_bit = pattern!(r"(?i)\b(10 ?bit|hi10p?)\b").is_match(&n) && codec != Some("HEVC") && codec != Some("AV1");
    let size = match res { Some(2160) => "4K".into(), Some(r) => format!("{r}p"), None => String::new() };
    let label = [size.as_str(), if hdr { "HDR" } else { "" }, source.unwrap_or(""), codec.unwrap_or(""), if ten_bit { "10-bit" } else { "" }]
        .iter().filter(|s| !s.is_empty()).copied().collect::<Vec<_>>().join(" · ");
    Quality { res, codec, hdr, source, ten_bit, label }
}

/// How good a copy is here: sharper first, but never one this device probably can't decode (HEVC in some players, 10-bit
/// H.264 almost anywhere) over one it can.
pub fn score(f: &CloudFile, can_hevc: bool) -> f64 {
    let q = quality(f);
    let mut s = q.res.unwrap_or(900) * 10;
    s += if q.hdr { 50 } else { 0 } + match q.source { Some("REMUX") => 30, Some("Blu-ray") => 20, Some("WEB") => 10, _ => 0 };
    if q.codec == Some("HEVC") && !can_hevc {
        s -= 100_000;
    }
    if q.ten_bit {
        s -= 100_000;
    }
    s as f64 + (f.size as f64 / 1e9).min(99.0) / 100.0 // a bigger file (more detail) breaks ties
}

/// Parts, samples and extras are never versions of anything ("CD1", "Part 2", "Sample", "Trailer").
pub fn is_extra(name: &str) -> bool {
    let n = name.replace(['.', '_'], " ");
    pattern!(r"(?i)\b(cd|disc|disk|part|pt)\s?-?\s?\d{1,2}\b").is_match(&n)
        || pattern!(r"(?i)\b(sample|trailer|teaser|extras?|featurettes?|behind the scenes|deleted scenes|bonus|making of|interview|recap|ova|oad|ncop|nced)\b").is_match(&n)
}

/// Lengths agree: within 2 minutes or 3%. None when one isn't known.
pub fn same_length(a: Option<f64>, b: Option<f64>) -> Option<bool> {
    let (a, b) = (a.filter(|n| *n != 0.0)?, b.filter(|n| *n != 0.0)?);
    Some((a - b).abs() <= f64::max(120.0, 0.03 * a.max(b)))
}

pub(crate) fn details(f: &CloudFile) -> Option<&serde_json::Map<String, Value>> {
    f.parts.first()?.meta.as_ref()?.get("md")?.as_object()
}
fn by_hand(f: &CloudFile) -> Option<i64> {
    details(f)?.get("tm")?.as_i64().filter(|n| *n != 0)
}

/// Two movie files (already found under the same name and year) are copies of one movie: neither is a part or extra, they don't
/// carry different TMDB matches set by hand, and their lengths agree; when a length isn't known, the titles in the file names
/// must agree too (a folder's name covers everything in it).
pub fn same_movie(a: &CloudFile, b: &CloudFile) -> bool {
    if is_extra(&a.name) || is_extra(&b.name) {
        return false;
    }
    if matches!((by_hand(a), by_hand(b)), (Some(x), Some(y)) if x != y) {
        return false;
    }
    same_length(of_media(a, "dur"), of_media(b, "dur")).unwrap_or_else(|| {
        let x = norm(&parse_name(&a.name).title);
        !x.is_empty() && x == norm(&parse_name(&b.name).title)
    })
}

/// Two files of one episode number are copies: neither is an extra, and their lengths agree when known.
pub fn same_episode(a: &CloudFile, b: &CloudFile) -> bool {
    !is_extra(&a.name) && !is_extra(&b.name) && same_length(of_media(a, "dur"), of_media(b, "dur")) != Some(false)
}

/// Byte for byte the same file (safe to remove one without asking which): the same checksum; with no checksum on one of them,
/// the same name and size. Both complete.
pub fn same_bytes(a: &CloudFile, b: &CloudFile) -> bool {
    let sum = |f: &CloudFile| f.hash.clone().filter(|h| !h.is_empty());
    a.missing.is_empty() && b.missing.is_empty() && match (sum(a), sum(b)) {
        (Some(x), Some(y)) => x == y,
        _ => a.name.to_lowercase() == b.name.to_lowercase() && a.size == b.size,
    }
}

/// This device's say in which copy plays.
#[derive(Clone, Debug, Default)]
pub struct Pick<'a> {
    /// Picked on this device for this movie or episode (a file key).
    pub chosen: Option<&'a str>,
    pub can_hevc: bool,
    /// Kept on this device, and whether it's offline now.
    pub kept: Option<&'a HashSet<String>>,
    pub offline: bool,
}

/// Which copy plays: a complete one; offline, one kept here; then the one picked here; then the best for this device.
pub fn pick(copies: &[&CloudFile], p: &Pick) -> usize {
    let mut left: Vec<usize> = (0..copies.len()).collect();
    let mut only = |test: &dyn Fn(&CloudFile) -> bool| {
        let some: Vec<usize> = left.iter().copied().filter(|i| test(copies[*i])).collect();
        if !some.is_empty() {
            left = some;
        }
    };
    only(&|f| f.missing.is_empty());
    if let (true, Some(kept)) = (p.offline, p.kept) {
        only(&|f| kept.contains(&f.key));
    }
    if let Some(i) = p.chosen.and_then(|c| left.iter().find(|i| copies[**i].key == c)) {
        return *i;
    }
    let best = left.into_iter().map(|i| (i, score(copies[i], p.can_hevc))).min_by(|(i, x), (j, y)| {
        let (a, b) = (copies[*i], copies[*j]);
        y.total_cmp(x).then(a.date.cmp(&b.date)).then_with(|| by_name(&a.key, &b.key))
    });
    best.map_or(0, |b| b.0)
}

/// Badges for the copies of a video: the best picture and sound any of them has. Only what's known.
pub fn badges(files: &[&CloudFile]) -> Vec<&'static str> {
    let all: Vec<Quality> = files.iter().map(|f| quality(f)).collect();
    let res = all.iter().filter_map(|q| q.res).max().unwrap_or(0);
    let names: Vec<String> = files.iter().map(|f| f.name.replace(['.', '_'], " ")).collect();
    let any = |p: &regex::Regex| names.iter().any(|n| p.is_match(n));
    let mut out = Vec::new();
    if res >= 2160 { out.push("4K") } else if res >= 1080 { out.push("HD") }
    if any(pattern!(r"(?i)\b(dv|dovi|dolby ?vision)\b")) { out.push("Dolby Vision") } else if all.iter().any(|q| q.hdr) { out.push("HDR") }
    // "DDP5.1", "AAC 5.1", "TrueHD.7.1" (the dot is a space by now): the channels, not a year or a number.
    if any(pattern!(r"(?:^|\D)7 1(?:$|\D)")) { out.push("7.1") } else if any(pattern!(r"(?:^|\D)5 1(?:$|\D)")) { out.push("5.1") }
    if any(pattern!(r"(?i)\batmos\b")) { out.push("Atmos") }
    out
}
