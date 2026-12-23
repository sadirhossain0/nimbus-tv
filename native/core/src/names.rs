//! Understands video file and folder names: "Show.Name.S01E02.1080p.mkv", "Movie (2019).mp4", "[Grp] Anime - 05.mkv" (src/parse.ts).
use crate::pattern;
use serde::Serialize;

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Parsed {
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub year: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub season: Option<i64>,
    /// The season is in the name ("S02E05", "Title S2 - 05"), not assumed.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub season_said: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub episode: Option<i64>,
    /// Words after the episode marker that look like an episode name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub episode_name: Option<String>,
}

const QUALITY: &str = r"(?i)\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10\+?|hdr|dv|dolby ?vision|x26[45]|h\.?26[45]|hevc|avc|av1|xvid|divx|10bit|8bit|web[- .]?dl|web[- .]?rip|webrip|web|bluray|blu[- .]?ray|bdrip|brrip|dvdrip|dvd|hdtv|hdrip|remux|proper|repack|extended|unrated|imax|remastered|aac(?:2\.0)?|ac3|eac3|dd[p+]?5\.1|ddp|dts(?:-hd)?|truehd|atmos|flac|opus|5\.1|7\.1|2\.0|multi|dual[- .]?audio|subbed|dubbed|esub|nf|amzn|dsnp|hmax|atvp)\b";

const VIDEO_EXT: &str = r"(?i)\.(mkv|mp4|m4v|webm|mov|avi|wmv|flv|ts|m2ts|mpg|mpeg|3gp)$";

pub fn is_video_name(n: &str) -> bool {
    pattern!(VIDEO_EXT).is_match(n)
}

/// Dots and underscores between words are spaces.
pub fn spaced(n: &str) -> String {
    pattern!(r"[._]+").replace_all(n, " ").into_owned()
}

/// The name came from a release: a source, codec or audio tag (WEB-DL, BluRay, x265, DDP5.1…), a leading [Group] or a known
/// release site. A resolution alone ("1080p", "4K") doesn't count: phones and screen recorders write that too.
pub fn has_release_tags(n: &str) -> bool {
    let s = spaced(n);
    pattern!(r"^\s*\[[^\]]+\]").is_match(n)
        || pattern!(r"(?i)\b(yts|yify|rarbg|eztv|ettv|tgx|galaxyrg|galaxytv|psa|pahe|qxr|tigole|megusta)\b").is_match(&s)
        || pattern!(QUALITY).find_iter(&s).any(|m| !pattern!(r"(?i)^(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10\+?|hdr|dv|dolby ?vision|10bit|8bit)$").is_match(m.as_str()))
}

/// A season-and-episode marker: S01E02, 1x02, "Season 1 Episode 2".
pub fn has_season_episode(n: &str) -> bool {
    pattern!(r"(?i)\bS\d{1,2}\s?E\d{1,3}\b|\b\d{1,2}x\d{2,3}\b|\bSeason\s?\d{1,2}\s?Episode\s?\d{1,3}\b").is_match(&spaced(n))
}

fn clean(s: &str) -> String {
    let s = pattern!(r"\[[^\]]*\]|\{[^}]*\}").replace_all(s, " "); // [group] {tags}
    let s = spaced(&s);
    let s = pattern!(r"\s+-\s*$").replace(&s, "");
    let s = pattern!(r"\s{2,}").replace_all(&s, " ");
    s.trim().trim_matches(|c: char| c == '-' || c == '–' || c.is_whitespace()).into()
}

fn title_case(s: &str) -> String {
    // Names that already have capitals stay ("iCarly", "WALL-E").
    if s.bytes().any(|b| b.is_ascii_uppercase()) {
        return s.into();
    }
    pattern!(r"\b([a-z])").replace_all(s, |m: &regex::Captures| m[1].to_uppercase()).into_owned()
}

/// Cuts a name at the first quality or release tag.
fn before_tags(s: &str) -> &str {
    pattern!(QUALITY).find(s).map_or(s, |m| &s[..m.start()])
}

/// Anime-style numbering: "Title - 05", "Title - 05v2", "Title Episode 5", "Title E05", "Title Ep 5", "Title - Session 05", and
/// a zero-padded number at the end: "Title 01", "Title 001 [1080p]". Where it starts, and the number.
fn anime_number(spaced: &str) -> Option<(usize, String)> {
    let whole = |c: regex::Captures| (c.get(0).unwrap().start(), c[1].to_string());
    if let Some(c) = pattern!(r"\s-\s(\d{1,4})(?:v\d)?(?:\s|$|\s*[(\[])").captures(spaced).or_else(|| pattern!(r"(?i)\b(?:Episode|Ep\.?|E)\s?(\d{1,4})\b").captures(spaced)) {
        return Some(whole(c));
    }
    // "Cowboy Bebop - Session 05", not the film "Session 9".
    if let Some(c) = pattern!(r"(?i)\bSession\s?(0\d|\d{2,3})\b").captures(spaced).filter(|c| c.get(0).unwrap().start() > 0) {
        return Some(whole(c));
    }
    // Not a date's "…2024 03 04": the number must not follow another number.
    let c = pattern!(r"(^|\D)\s(0\d{1,3})(?:v\d)?(?:\s*$|\s*[(\[])").captures(before_tags(spaced))?;
    Some((c.get(1).unwrap().end(), c[2].to_string()))
}

fn number(s: &str) -> Option<i64> {
    s.parse().ok()
}

pub fn parse_name(file_name: &str) -> Parsed {
    use chrono::Datelike;
    parse_in(file_name, i64::from(chrono::Local::now().year()))
}

pub fn parse_in(file_name: &str, this_year: i64) -> Parsed {
    let base = pattern!(VIDEO_EXT).replace(file_name, "");
    let base = pattern!(r"(?i)\.(srt|vtt|ass|ssa)$").replace(&base, "");
    // The leading [Group] of anime releases.
    let base = pattern!(r"^\s*\[[^\]]*\]\s*").replace(&base, "");
    // A site name in front: "www.Site.xyz - Title (2023)…", "Site.com - Title…".
    let base = pattern!(r"(?i)^\s*(?:www\.[\w-]+\.(?:com|org|net|xyz|to|in|me|io|cc|tv|mx|lt|se|nl|ws|pw|co|info|site|one|lol|vip|zone|biz|club|link|live|pics)\s*-?\s+|[\w-]+\.(?:com|org|net|xyz|to|in|me|io|cc|tv|mx|lt|se|nl|ws|pw|co|info|site|one|lol|vip|zone|biz|club|link|live|pics)\s+-\s+)").replace(&base, "");
    let spaced = spaced(&base);

    let ep = pattern!(r"(?i)\bS(\d{1,2})\s?E(\d{1,3})(?:\s?-?\s?E?\d{1,3})?\b").captures(&spaced)
        .or_else(|| pattern!(r"\b(\d{1,2})x(\d{2,3})\b").captures(&spaced))
        .or_else(|| pattern!(r"(?i)\bSeason\s?(\d{1,2})\s?Episode\s?(\d{1,3})\b").captures(&spaced));
    if let Some(ep) = ep {
        let at = ep.get(0).unwrap();
        let before = clean(before_tags(&spaced[..at.start()]));
        let after = clean(before_tags(&spaced[at.end()..]));
        let y = pattern!(r"\((\d{4})\)|\b(19\d\d|20\d\d)\b\s*$").captures(&before);
        let title = clean(y.as_ref().map_or(before.as_str(), |y| &before[..y.get(0).unwrap().start()]));
        return Parsed {
            title: title_case(&title),
            year: y.as_ref().and_then(|y| number(y.get(1).or(y.get(2))?.as_str())),
            season: number(&ep[1]),
            season_said: true,
            episode: number(&ep[2]),
            episode_name: Some(after).filter(|a| !a.is_empty() && !a.bytes().all(|b| b.is_ascii_digit())),
        };
    }

    if let Some((at, n)) = anime_number(&spaced).filter(|(_, n)| !(n.len() == 4 && (n.starts_with("19") || n.starts_with("20")))) {
        let mut before = clean(before_tags(&spaced[..at]));
        let s = pattern!(r"(?i)\bS(?:eason)?\s?(\d{1,2})\s*$").captures(&before).map(|s| (s.get(0).unwrap().start(), number(&s[1])));
        if let Some((i, _)) = s {
            before = clean(&before[..i]);
        }
        // "Hunter x Hunter (2011) - 148": the year tells remakes apart.
        let y = pattern!(r"\((19\d\d|20\d\d)\)\s*$").captures(&before).map(|y| (y.get(0).unwrap().start(), number(&y[1])));
        if let Some((i, _)) = y {
            before = clean(&before[..i]);
        }
        return Parsed {
            title: title_case(&before),
            year: y.and_then(|y| y.1),
            season: s.map_or(Some(1), |s| s.1),
            season_said: s.is_some(),
            episode: number(&n),
            episode_name: None,
        };
    }

    // Movie: "Title (2019)" or "Title 2019 1080p". Not a year from the future ("Blade Runner 2049"); the last year-looking
    // number is the release year ("2001 A Space Odyssey 1968").
    let tagless = before_tags(&spaced);
    let y = pattern!(r"\(?\b(19[2-9]\d|20[0-4]\d)\b\)?").captures_iter(tagless).filter(|m| number(&m[1]) <= Some(this_year + 1)).last();
    if let Some(y) = y.filter(|y| y.get(0).unwrap().start() > 0) {
        return Parsed { title: title_case(&clean(&tagless[..y.get(0).unwrap().start()])), year: number(&y[1]), ..Default::default() };
    }
    let title = title_case(&clean(tagless));
    Parsed { title: if title.is_empty() { clean(&base) } else { title }, ..Default::default() }
}

/// A folder like "Season 2", "S02", "Staffel 2" is 2.
pub fn season_from_folder(name: &str) -> Option<i64> {
    pattern!(r"(?i)^(?:season|series|staffel|saison|temporada|s)\s?(\d{1,2})$").captures(name.trim()).and_then(|m| number(&m[1]))
}

/// A folder like "Inception (2010)": title and year.
pub fn title_from_folder(name: &str) -> (String, Option<i64>) {
    let p = parse_name(&format!("{name}.mkv"));
    (p.title, p.year)
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Language {
    pub lang: String,
    pub label: String,
    pub forced: bool,
}

/// Subtitle language from "Movie.en.srt", "Movie.English.srt", "Movie.pt-BR.forced.srt".
pub fn subtitle_language(file_name: &str) -> Language {
    let base = pattern!(r"(?i)\.(srt|vtt|ass|ssa)$").replace(file_name, "");
    let parts: Vec<String> = base.split('.').map(str::to_lowercase).collect();
    let forced = parts.iter().any(|p| p == "forced");
    for k in parts.iter().skip(1).rev() {
        let name = match k.as_str() {
            "en" | "eng" | "english" => "English",
            "es" | "spa" | "spanish" => "Spanish",
            "fr" | "fre" | "fra" | "french" => "French",
            "de" | "ger" | "deu" | "german" => "German",
            "it" | "ita" | "italian" => "Italian",
            "pt" | "por" => "Portuguese",
            "pt-br" => "Portuguese (Brazil)",
            "ja" | "jpn" | "japanese" => "Japanese",
            "ko" | "kor" => "Korean",
            "zh" | "chi" | "zho" => "Chinese",
            "ar" | "ara" => "Arabic",
            "hi" | "hin" => "Hindi",
            "bn" | "ben" | "bangla" => "Bengali",
            "ru" | "rus" => "Russian",
            "tr" | "tur" => "Turkish",
            "id" | "ind" => "Indonesian",
            "nl" | "dut" => "Dutch",
            "pl" | "pol" => "Polish",
            _ => continue,
        };
        return Language { lang: if k.len() == 3 { k.clone() } else { k[..2].into() }, label: format!("{name}{}", if forced { " (forced)" } else { "" }), forced };
    }
    Language { lang: "und".into(), label: if forced { "Subtitles (forced)" } else { "Subtitles" }.into(), forced }
}
