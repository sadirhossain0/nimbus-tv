//! Pages that are made of words, lines and buttons. The engine says what's on them and every app draws that with its own things, so
//! such a page is written once. An answer with `plain` is one of these:
//!
//! - `{big}` `{head}` `{say}` `{bad}`: the page's name, a heading, words, and words about a problem.
//! - `{wait}`: something is being read.
//! - `{code, dots}`: letters to type somewhere else, big; with `dots`, a QR code as rows of dots ("1" is a dark one).
//!   `small: true`: it's long, an address.
//! - `{row, title, style, cards}`: cards next to each other, like a row of Home. `row` is its id.
//! - `{acts: [act]}`: buttons next to each other; with `chips: true`, choices of which one is `on`.
//! - `{id, title, about: [..], icon, part, acts, on, tap}`: a line. `part`: how far it is. `on` with `tap`: a box to tick, or with
//!   `switch: true` a switch; the act `tap` is done when it's changed.
//!
//! An act has an `id`, its `words`, maybe `main` or `off` (can't be pressed now), and one of
//! - `ask`: a call; the page is read again after it.
//! - `open`: a page.
//! - `again`: changes this page's own call.
//! - `fill`: `{title, say, yes, fields: [{key, label, was, digits, secret}], ask}`: asks for these first and puts them in the call; with
//!   `again: true` in this page's own call.
//! - `copy`: this text goes to the clipboard.
//! - `web`: an address to open in the browser.
//! - `save`: a call that answers with a `name` and `text`, for a file the person keeps where they like.
//! - `load`: a call that wants the `text` and `name` of a file they pick (JSON).
//!
//! With `sure` (`{title, say, yes}`) it asks whether that's right before it does it.
use serde_json::{json, Value};

pub struct Plain {
    name: String,
    parts: Vec<Value>,
}
pub fn act(id: &str, words: &str, does: Value) -> Value {
    let mut a = does;
    (a["id"], a["words"]) = (json!(id), json!(words));
    a
}
pub fn main(mut a: Value) -> Value {
    a["main"] = json!(true);
    a
}
/// A box to fill in.
pub fn field(key: &str, label: &str, was: &str) -> Value {
    json!({ "key": key, "label": label, "was": was })
}
pub fn fill(title: &str, say: &str, yes: &str, fields: Vec<Value>, ask: Value) -> Value {
    json!({ "fill": { "title": title, "say": say, "yes": yes, "fields": fields, "ask": ask } })
}

impl Plain {
    pub fn new(name: &str) -> Plain {
        Plain { name: name.into(), parts: vec![json!({ "big": name })] }
    }
    pub fn head(&mut self, words: &str) { self.words("head", words) }
    pub fn say(&mut self, words: &str) { self.words("say", words) }
    pub fn bad(&mut self, words: &str) { self.words("bad", words) }
    fn words(&mut self, kind: &str, words: &str) {
        if !words.is_empty() { self.parts.push(json!({ kind: words })) }
    }
    pub fn wait(&mut self, words: &str) { self.parts.push(json!({ "wait": words })) }
    /// `link`: where a phone goes when it's pointed at this.
    pub fn code(&mut self, code: &str, link: &str) {
        let dots: Vec<String> = qrcodegen::QrCode::encode_text(link, qrcodegen::QrCodeEcc::Medium).map(|c| (0..c.size()).map(|y| (0..c.size()).map(|x| if c.get_module(x, y) { '1' } else { '0' }).collect()).collect()).unwrap_or_default();
        self.parts.push(json!({ "code": code, "dots": dots }));
    }
    /// Only to scan.
    pub fn dots(&mut self, link: &str) {
        self.code("", link);
    }
    /// An address to scan or to type.
    pub fn link(&mut self, link: &str) {
        self.code(link, link);
        if let Some(p) = self.parts.last_mut() { p["small"] = json!(true) }
    }
    pub fn acts(&mut self, acts: Vec<Value>) {
        if !acts.is_empty() { self.parts.push(json!({ "acts": acts })) }
    }
    pub fn chips(&mut self, acts: Vec<Value>) {
        if !acts.is_empty() { self.parts.push(json!({ "acts": acts, "chips": true })) }
    }
    pub fn line(&mut self, id: &str, title: &str, about: &[&str], more: Value) {
        let mut l = more;
        (l["id"], l["title"]) = (json!(id), json!(title));
        l["about"] = json!(about.iter().filter(|a| !a.is_empty()).collect::<Vec<_>>());
        self.parts.push(l);
    }
    pub fn row(&mut self, id: &str, title: &str, cards: Vec<Value>) {
        self.parts.push(json!({ "row": id, "title": title, "style": "wide", "cards": cards }));
    }
    pub fn done(self) -> Value {
        json!({ "name": self.name, "plain": self.parts })
    }
}
