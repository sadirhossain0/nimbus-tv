//! The text subtitles inside an MKV (SRT, ASS/SSA, WebVTT), as WebVTT files of their own (src/mkv.ts). Pictures as subtitles
//! (PGS, VobSub) are left out. Video and sound are skipped over.
use crate::names::subtitle_language;
use crate::pattern;
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};

#[derive(Clone, Debug, PartialEq)]
pub struct Inner {
    pub lang: String,
    pub label: String,
    pub vtt: String,
    pub cues: usize,
}
/// The biggest one that's believed, and the most there can be.
const LINE: u64 = 1 << 20;
const LINES: usize = 200_000;

struct Reader<'a, F> { f: &'a mut F, size: u64, at: u64, buf: Vec<u8> }
impl<F: Read + Seek> Reader<'_, F> {
    fn get(&mut self, at: u64, n: usize) -> Option<&[u8]> {
        if at < self.at || at + n as u64 > self.at + self.buf.len() as u64 {
            if at + n as u64 > self.size { return None }
            let len = (self.size - at).min((n as u64).max(128 << 10));
            self.f.seek(SeekFrom::Start(at)).ok()?;
            self.buf.resize(len as usize, 0);
            self.at = at;
            if self.f.read_exact(&mut self.buf).is_err() { self.buf.clear(); return None }
        }
        let i = (at - self.at) as usize;
        self.buf.get(i..i + n)
    }
    /// A number: its value (none: unknown) and how long it is. `id`: with its length mark.
    fn number(&mut self, at: u64, id: bool) -> Option<(Option<u64>, u64)> {
        let first = self.get(at, 1)?[0];
        let n = first.leading_zeros() as usize + 1;
        if n > 8 { return None }
        let all = self.get(at, n)?[1..].iter().fold(u64::from(if id { first } else { first & (0xffu16 >> n) as u8 }), |v, x| v << 8 | u64::from(*x));
        Some(((id || all != (1u64 << (7 * n)) - 1).then_some(all), n as u64))
    }
}
#[derive(Clone, Debug, Default)]
struct Track { number: u64, kind: u64, codec: String, lang: String, name: String, forced: bool }
struct Cue { from: f64, to: Option<f64>, text: String }

fn whole(b: &[u8]) -> u64 { b.iter().take(8).fold(0, |v, x| v << 8 | u64::from(*x)) }
fn words(b: &[u8]) -> String { String::from_utf8_lossy(b).trim_end_matches('\0').to_string() }
fn time(ms: f64) -> String {
    let ms = ms.max(0.0) as u64;
    format!("{:02}:{:02}:{:02}.{:03}", ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60, ms % 1000)
}
fn clean(codec: &str, text: &str) -> String {
    let mut t = text.to_string();
    if codec.contains("ASS") || codec.contains("SSA") {
        // "ReadOrder,Layer,Style,Name,MarginL,MarginR,MarginV,Effect,Text"
        if let Some(x) = text.splitn(9, ',').nth(8) { t = x.into() }
        t = pattern!(r"\{[^}]*\}").replace_all(&t, "").replace("\\N", "\n").replace("\\n", "\n").replace("\\h", " ");
    }
    // An empty line would end it.
    pattern!(r"\n\s*\n+").replace_all(t.replace('\r', "").replace("-->", "→").trim(), "\n").into_owned()
}

/// `go`: whether to go on.
pub fn subtitles(f: &mut (impl Read + Seek), go: impl Fn() -> bool) -> Vec<Inner> {
    let Ok(size) = f.seek(SeekFrom::End(0)) else { return vec![] };
    let mut r = Reader { f, size, at: 0, buf: vec![] };
    let (mut tracks, mut tick, mut cluster): (Vec<Track>, f64, u64) = (vec![], 1e6, 0);
    let mut cues: HashMap<u64, Vec<Cue>> = HashMap::new();
    let (mut known, mut last, mut pos, mut all) = (false, None::<u64>, 0, 0);
    if r.number(0, true).and_then(|n| n.0) != Some(0x1a45_dfa3) { return vec![] }
    while pos < size && go() {
        let Some((Some(id), n)) = r.number(pos, true) else { break };
        let Some((len, m)) = r.number(pos + n, false) else { break };
        let from = pos + n + m;
        let len = len.unwrap_or(size - from.min(size));
        let Some(end) = from.checked_add(len) else { break };
        match id {
            0xae => tracks.push(Track { lang: "eng".into(), ..Default::default() }),
            0x1f43_b675 if !known => {
                known = true;
                for t in tracks.iter().filter(|t| t.kind == 17 && ["S_TEXT/UTF8", "S_TEXT/ASS", "S_TEXT/SSA", "S_TEXT/WEBVTT"].iter().any(|c| t.codec.starts_with(c))) { cues.insert(t.number, vec![]); }
                // No text in it: no need to read the rest.
                if cues.is_empty() { return vec![] }
            }
            _ => (),
        }
        // Segment, Info, Tracks, one track, Cluster, BlockGroup: what's inside comes next.
        if [0x1853_8067, 0x1549_a966, 0x1654_ae6b, 0xae, 0x1f43_b675, 0xa0].contains(&id) {
            if id == 0xa0 { last = None }
            pos = from;
            continue;
        }
        if len <= 1024 && ![0xa1, 0xa3].contains(&id) {
            let Some(b) = r.get(from, len as usize) else { break };
            match id {
                0x2a_d7b1 => tick = whole(b) as f64,
                0xe7 => cluster = whole(b),
                0x9b => if let Some(c) = last.and_then(|t| cues.get_mut(&t)?.last_mut()) { c.to = Some(c.from + whole(b) as f64 * tick / 1e6) },
                _ => if let Some(t) = tracks.last_mut().filter(|_| !known) {
                    match id {
                        0xd7 => t.number = whole(b), 0x83 => t.kind = whole(b), 0x86 => t.codec = words(b), 0x22_b59c | 0x22_b59d => t.lang = words(b), 0x536e => t.name = words(b).trim().into(), 0x55aa => t.forced = whole(b) == 1,
                        _ => (),
                    }
                },
            }
        } else if (id == 0xa1 || id == 0xa3) && len <= LINE && all < LINES {
            if let Some((Some(track), n)) = r.number(from, false) {
                if let Some(list) = cues.get_mut(&track) {
                    let Some(b) = r.get(from, len as usize) else { break };
                    let b = &b[n as usize..];
                    if b.len() > 3 {
                        let at = cluster as f64 + f64::from(i16::from_be_bytes([b[0], b[1]]));
                        list.push(Cue { from: at * tick / 1e6, to: None, text: words(&b[3..]) });
                        all += 1;
                        last = (id == 0xa1).then_some(track);
                    }
                }
            }
        }
        pos = end;
    }
    tracks.into_iter().filter_map(|t| {
        let mut list = cues.remove(&t.number)?;
        list.sort_by(|a, b| a.from.total_cmp(&b.from));
        let (mut vtt, mut n) = ("WEBVTT\n\n".to_string(), 0);
        for (i, c) in list.iter().enumerate() {
            let to = c.to.unwrap_or_else(|| (c.from + 4000.0).min(list.get(i + 1).map_or(f64::MAX, |n| n.from)));
            let text = clean(&t.codec, &c.text);
            if text.is_empty() { continue }
            vtt += &format!("{} --> {}\n{text}\n\n", time(c.from), time(to.max(c.from + 300.0)));
            n += 1;
        }
        if n == 0 { return None }
        let lang = if t.lang.is_empty() { "und".into() } else { t.lang.to_lowercase() };
        let l = subtitle_language(&format!("x.{lang}.srt"));
        let label = if !t.name.is_empty() { t.name } else { format!("{}{}", if l.lang == "und" && lang != "und" { &lang } else { &l.label }, if t.forced { " (forced)" } else { "" }) };
        Some(Inner { lang, label, vtt, cues: n })
    }).collect()
}
