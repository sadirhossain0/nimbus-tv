//! Right after signing in the library is empty (src/firstFinds.ts): instead of a bare page, the videos this account already has in
//! Telegram are looked for, in Nimbus and the latest chats, and offered. Copies go under Downloads and are sorted from there.
//!
//! Only the newest page of each chat is looked at: a channel can hold thousands, and what's offered should be a known number.
use crate::app::{lock, Res, Tv};
use crate::from::{count, places, videos_in, Place, Video};
use crate::plain::{act, main, Plain};
use nimbus_core::client::Op;
use nimbus_core::ffi::{client, wait, Fail};
use nimbus_core::meta::Meta;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::atomic::Ordering::Relaxed;
use std::sync::Arc;

const CHATS: usize = 6;
const NO: &str = "nimbustv-first-finds-dismissed";
/// The made-up library is never empty; this makes it look so.
#[cfg(feature = "demo")]
pub static EMPTY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[derive(Clone)]
struct Find { place: Place, videos: Vec<Video>, more: bool }
#[derive(Default, PartialEq)]
enum Phase { #[default] New, Looking, Found, Copying }
#[derive(Default)]
pub struct Finds {
    phase: Phase,
    /// Where it's looking now.
    at: String,
    all: Vec<Find>,
    left: HashSet<String>,
    said: String,
}
/// "23 videos in Saved Messages and 41 in 3 of your chats".
fn line(all: &[Find]) -> String {
    let (mine, chats): (Vec<&Find>, Vec<&Find>) = all.iter().partition(|f| f.place.nimbus);
    let sum = |l: &[&Find]| l.iter().map(|f| f.videos.len()).sum::<usize>();
    let mut out = match mine[..] { [] => String::new(), [f] => format!("{} in {}", count(f.videos.len()), f.place.title), _ => format!("{} in Nimbus and Saved Messages", count(sum(&mine))) };
    if !chats.is_empty() {
        let n = sum(&chats);
        if out.is_empty() { out = count(n) } else { out.push_str(&format!(" and {n}")) }
        out.push_str(&match chats[..] { [f] => format!(" in {}", f.place.title), _ => format!(" in {} of your chats", chats.len()) });
    }
    out
}

impl Tv {
    pub fn looks_empty(&self) -> bool {
        #[cfg(feature = "demo")]
        if EMPTY.load(Relaxed) || std::env::var_os("NIMBUS_EMPTY").is_some() { return true }
        false
    }
    /// What the empty Home says under "Your library is empty". It starts looking the first time.
    pub fn finds_page(self: &Arc<Self>) -> Value {
        let mut s = lock(&self.finds);
        let mut p = Plain::new("");
        if self.device.get::<bool>(NO).unwrap_or(false) || self.away() { return json!([]) }
        if s.phase == Phase::New {
            s.phase = Phase::Looking;
            let me = self.clone();
            std::thread::spawn(move || me.find_first());
        }
        match s.phase {
            Phase::New | Phase::Looking => p.wait(&format!("Looking for videos you already have in Telegram{}…", if s.at.is_empty() { String::new() } else { format!(" · {}", s.at) })),
            Phase::Copying => p.wait(&s.words()),
            Phase::Found if !s.said.is_empty() => {
                p.say(&s.said);
                p.acts(vec![main(act("finds-no", "OK", json!({ "ask": { "call": "tvFindsNo" } })))]);
            }
            Phase::Found if s.all.is_empty() => {}
            Phase::Found => {
                let n: usize = s.all.iter().map(|f| f.videos.len()).sum();
                p.head(&format!("We found {}", count(n)));
                p.say(&format!("{}. Bring them in? They're copied, not moved, and sorted into Movies, TV Series and Anime for you.", line(&s.all)));
                let taken: usize = s.taken().map(|f| f.videos.len()).sum();
                let mut go = main(act("finds-go", &format!("Import {}", count(taken)), json!({ "ask": { "call": "tvFindsGo" } })));
                if taken == 0 { go["off"] = json!(true) }
                p.acts(vec![go, act("finds-no", "Not now", json!({ "ask": { "call": "tvFindsNo" } }))]);
                for f in &s.all {
                    let n = f.videos.len();
                    let words = if f.more { format!("The {} newest video{}", n, if n == 1 { "" } else { "s" }) } else { count(n) };
                    p.line(&format!("find {}", f.place.chat), &f.place.title, &[&words], json!({ "on": !s.left.contains(&f.place.chat), "tap": act("tap", &f.place.title, json!({ "ask": { "call": "tvFindsSet", "chat": f.place.chat } })) }));
                }
                p.say("Later: Settings, Add movies & shows, From Telegram.");
            }
        }
        p.done()["plain"].as_array().map(|a| a[1..].to_vec()).unwrap_or_default().into()
    }
    fn find_first(self: Arc<Self>) {
        // A chat that can't be read is just left out.
        let mut all = client().and_then(|c| wait::<_, Fail>(async move { Ok(places(&c.chats().await?)) })).unwrap_or_default();
        let mut chats = 0;
        all.retain(|p| p.nimbus || { chats += 1; chats <= CHATS });
        for place in all {
            lock(&self.finds).at = place.title.clone();
            self.stir();
            let of = place.clone();
            let Ok((_, videos, _, next)) = client().and_then(|c| wait::<_, Fail>(async move { videos_in(&c, &of, None, None).await })) else { continue };
            let videos = self.new_ones(videos);
            if !videos.is_empty() { lock(&self.finds).all.push(Find { place, videos, more: next.iter().any(Option::is_some) }) }
        }
        let mut s = lock(&self.finds);
        s.phase = Phase::Found;
        s.at.clear();
        drop(s);
        self.stir();
    }
    pub fn finds_set(&self, chat: &str) {
        let mut s = lock(&self.finds);
        if !s.left.remove(chat) { s.left.insert(chat.into()); }
    }
    pub fn finds_no(&self) {
        self.device.set(NO, &true);
        *lock(&self.finds) = Finds::default();
        self.stir();
    }
    pub fn finds_go(self: &Arc<Self>) -> Res<()> {
        self.grown("Kids can't add videos.")?;
        let op = Op::default();
        let all: Vec<Find> = {
            let mut s = lock(&self.finds);
            if s.phase != Phase::Found { return Ok(()) }
            let all: Vec<Find> = s.taken().cloned().collect();
            if all.is_empty() { return Ok(()) }
            s.phase = Phase::Copying;
            all
        };
        self.stir();
        let me = self.clone();
        std::thread::spawn(move || {
            let (mut done, mut wrong) = (0, vec![]);
            for f in all {
                lock(&me.finds).at = f.place.title.clone();
                let keys: Vec<String> = f.videos.iter().map(|v| v.key.clone()).collect();
                let r = client().and_then(|c| wait::<_, Fail>(async { Ok(c.chat_take_as(&keys, |_| Meta::from_iter([("p".to_string(), json!("/Downloads"))]), &op).await?) }));
                match r { Ok((n, _, _)) => done += n, Err(e) => wrong.push(format!("{}: {}", f.place.title, e.text)) }
                me.stir();
            }
            let words = format!("{} imported", count(done));
            let mut s = lock(&me.finds);
            s.phase = Phase::Found;
            s.all.clear();
            if wrong.is_empty() { me.device.set(NO, &true) } else { s.said = format!("{words}. Some didn't come over: {}", wrong.join(" · ")) }
            let said = if wrong.is_empty() { words } else { s.said.clone() };
            drop(s);
            me.tell(&said);
        });
        Ok(())
    }
    /// For the corner of the pages while they're copied.
    pub fn finds_said(&self) -> Option<Value> {
        let s = lock(&self.finds);
        (s.phase == Phase::Copying).then(|| json!({ "words": s.words(), "part": null }))
    }
}
impl Finds {
    fn taken(&self) -> impl Iterator<Item = &Find> {
        self.all.iter().filter(|f| !self.left.contains(&f.place.chat))
    }
    fn words(&self) -> String {
        format!("Importing {}{}", count(self.taken().map(|f| f.videos.len()).sum()), if self.at.is_empty() { String::new() } else { format!(" · {}", self.at) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn it_says_where_they_are() {
        let f = |title: &str, nimbus: bool, n: usize| Find { place: Place { chat: title.into(), title: title.into(), nimbus, words: String::new() }, videos: vec![Video { key: String::new(), name: String::new(), size: 0, folder: String::new(), date: 0 }; n], more: false };
        assert_eq!(line(&[f("Saved Messages", true, 23), f("a", false, 40), f("b", false, 1)]), "23 videos in Saved Messages and 41 in 2 of your chats");
        assert_eq!(line(&[f("Nimbus", true, 1), f("Saved Messages", true, 2)]), "3 videos in Nimbus and Saved Messages");
        assert_eq!(line(&[f("Film club", false, 1)]), "1 video in Film club");
    }
}
