//! JavaScript's own rules where names and ids depend on them.
use regex::Regex;
use std::cmp::Ordering;
use unicode_normalization::UnicodeNormalization;

/// A pattern as src/*.ts has it: there, \b, \d and \w know only ASCII. (No lookahead in Rust: patterns that have one are
/// written so that what follows is part of the match, and only their groups are used.)
pub fn re(pattern: &str) -> Regex {
    let (mut out, mut class, mut chars) = (String::new(), false, pattern.chars());
    while let Some(c) = chars.next() {
        match c {
            '\\' => match (chars.next().expect("something after \\"), class) {
                ('b', false) => out += r"(?-u:\b)",
                ('d', false) => out += "[0-9]",
                ('d', true) => out += "0-9",
                ('D', false) => out += "[^0-9]",
                ('w', false) => out += "[0-9A-Za-z_]",
                ('w', true) => out += "0-9A-Za-z_",
                (e, _) => out.extend(['\\', e]),
            },
            '[' if class => out += r"\[",
            _ => {
                class = c == '[' || class && c != ']';
                out.push(c);
            }
        }
    }
    Regex::new(&out).expect("a pattern of this app")
}

/// A pattern made once, the first time it's needed.
#[macro_export]
macro_rules! pattern {
    ($p:expr) => {{
        static P: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| $crate::js::re($p));
        &*P
    }};
}

/// Without accents: "Shōgun" = "Shogun".
pub fn bare(s: &str) -> String {
    s.nfkd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect()
}

/// For telling titles apart: case, accents and punctuation don't count. Ids are made of it.
pub fn norm(s: &str) -> String {
    let s = bare(s).to_lowercase().replace('&', " and ");
    s.split(|c: char| !(c.is_ascii_lowercase() || c.is_ascii_digit())).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

/// Order for names as people expect it, and as localeCompare has it for the letters most names use: punctuation, digits,
/// letters; then accents; then small letters before capitals.
pub fn by_name(a: &str, b: &str) -> Ordering {
    // Two plain names of the same kind are the common case.
    if a == b {
        return Ordering::Equal;
    }
    const SIGNS: &str = "_-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";
    let letters = |s: &str| -> Vec<(u8, u32)> {
        s.nfkd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).flat_map(char::to_lowercase).map(|c| {
            if c.is_whitespace() { (0, c as u32) }
            else if let Some(i) = SIGNS.find(c) { (1, i as u32) }
            else if c.is_ascii_digit() { (3, c as u32) }
            else if c.is_alphabetic() { (4, c as u32) }
            else { (2, c as u32) }
        }).collect()
    };
    let marks = |s: &str| -> Vec<u32> {
        let mut out = Vec::new();
        for c in s.nfkd() {
            if ('\u{300}'..='\u{36f}').contains(&c) { *out.last_mut().unwrap_or(&mut 0) = c as u32 } else { out.push(0) }
        }
        out
    };
    let capitals = |s: &str| -> Vec<bool> { s.nfkd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).map(char::is_uppercase).collect() };
    letters(a).cmp(&letters(b)).then_with(|| marks(a).cmp(&marks(b))).then_with(|| capitals(a).cmp(&capitals(b)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn patterns_know_only_ascii() {
        assert!(re(r"\bel\b").is_match("é el") && re(r"^[\w-]+$").is_match("a-b_1") && !re(r"^\w$").is_match("é") && !re(r"^\d$").is_match("٣"));
        assert!(re(r"^[[(]$").is_match("["));
    }

    #[test]
    fn names_in_order() {
        let mut v = vec!["b", "a", "B", "A", "á", "10", "2", "_x", "-x", "a b", "ab"];
        v.sort_by(|a, b| by_name(a, b));
        assert_eq!(v, ["_x", "-x", "10", "2", "a", "A", "á", "a b", "ab", "b", "B"]);
    }
}
