//! Movies and episodes that are here more than once: a page with all of them, where files that are the same byte for byte can go in
//! one step (src/VersionScreens.tsx in the web app). And the bot that puts its own downloads into the library.
use crate::app::{Res, Tv};
use crate::library::{Kind, Title, Video};
use crate::pages::{size, versions};
use crate::plain::{act, field, fill, main, Plain};
use crate::versions::same_bytes;
use nimbus_core::ffi::client;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;

/// Copies that are the same file as another one, uploaded twice. The one that plays stays, else the oldest.
/// A copy shared by a friend can go any time, so it never stands in for an own one.
pub fn exact(of: &Video) -> Vec<&Video> {
    let mut left: Vec<&Video> = of.copies().filter(|v| !v.file.src.starts_with("share:")).collect();
    let mut out = vec![];
    while !left.is_empty() {
        let a = left.remove(0);
        let (same, others): (Vec<&Video>, Vec<&Video>) = left.into_iter().partition(|b| same_bytes(&a.file, &b.file));
        left = others;
        let all: Vec<&Video> = std::iter::once(a).chain(same).collect();
        let keep = all.iter().find(|v| v.file.key == of.file.key).or_else(|| all.iter().min_by(|x, y| (x.file.date, &x.file.key).cmp(&(y.file.date, &y.file.key)))).map(|v| v.file.key.clone());
        out.extend(all.into_iter().filter(|v| Some(&v.file.key) != keep.as_ref()));
    }
    out
}
fn twice(all: &[Title]) -> impl Iterator<Item = (&Title, &Video)> {
    all.iter().flat_map(|t| t.videos.iter().filter(|v| !v.versions.is_empty()).map(move |v| (t, v)))
}
fn exact_copies(n: usize) -> String {
    if n == 1 { "1 exact copy".into() } else { format!("{n} exact copies") }
}

impl Tv {
    pub fn copies_page(&self) -> Res<Value> {
        self.grown("Kids can't change the library.")?;
        let all = self.all()?;
        let away = self.away();
        let mut p = Plain::new("Versions");
        p.say("Movies and episodes you have more than one copy of. They show up once in your library; each device plays the best copy it can, or the one you pick.");
        let same: Vec<&Video> = twice(&all).flat_map(|(_, v)| exact(v)).collect();
        if !same.is_empty() {
            let n = same.len();
            let mut names: Vec<String> = same.iter().take(8).map(|v| format!("•  {}", v.file.name)).collect();
            if n > names.len() { names.push(format!("and {} more", n - names.len())) }
            let mut go = act("same", "Remove exact copies…", json!({ "ask": { "call": "tvCopiesSame" } }));
            go["sure"] = json!({ "title": format!("Remove {}?", exact_copies(n)), "yes": "Remove", "say": format!("Each is the same file as one that stays. Deleted from your Telegram; this can't be undone.\n\n{}", names.join("\n")) });
            if away { go["off"] = json!(true) }
            p.line("exact", &format!("{} · {}", exact_copies(n), size(same.iter().map(|v| v.file.size).sum::<i64>())), &["The same file uploaded more than once. One of each stays."], json!({ "icon": "info", "acts": [go] }));
        }
        let chosen: HashMap<String, String> = self.device.get("nimbustv-versions").unwrap_or_default();
        let mut any = false;
        for (t, v) in twice(&all) {
            any = true;
            let more = if t.kind == Kind::Show { v.season.zip(v.episode).map(|(s, e)| format!(" · S{s}:E{e}")).unwrap_or_default() } else { t.year.map(|y| format!(" ({y})")).unwrap_or_default() };
            p.head(&format!("{}{more}", t.name));
            let all = versions(t, v, &chosen);
            for c in all["list"].as_array().into_iter().flatten() {
                let (picked, here, shared) = (c["picked"] == true, c["here"] == true, c["shared"] == true);
                let state = if picked { "Picked for this device" } else if here { "Plays on this device" } else { "" };
                let mut acts = vec![if picked { act("best", "Let the app choose", json!({ "ask": { "call": "tvVersion", "slot": all["slot"], "key": null } })) } else { act("pick", "Play this one here", json!({ "ask": { "call": "tvVersion", "slot": all["slot"], "key": c["key"] } })) }];
                if !shared {
                    let mut gone = act("gone", "Remove", json!({ "ask": { "call": "tvRemoveCopy", "id": t.id, "key": c["key"] } }));
                    gone["sure"] = json!({ "title": "Remove this version?", "yes": "Remove", "say": c["remove"] });
                    if away { gone["off"] = json!(true) }
                    acts.push(gone);
                }
                p.line(&format!("copy {}", c["key"].as_str().unwrap_or_default()), c["label"].as_str().unwrap_or_default(), &[c["facts"].as_str().unwrap_or_default(), c["name"].as_str().unwrap_or_default(), if shared { "Shared with you" } else { "" }, state], json!({ "icon": if here { "done" } else { "movies" }, "acts": acts }));
            }
        }
        if !any { p.say("Nothing is here twice.") }
        Ok(p.done())
    }
    /// All the exact copies go, one after the other: each time by what is there then, so that one of each always stays.
    pub fn copies_same(self: &Arc<Self>) -> Res<()> {
        self.grown("Kids can't change the library.")?;
        let keys: Vec<(String, i64)> = twice(&self.all()?).flat_map(|(_, v)| exact(v)).map(|v| (v.file.key.clone(), v.file.size)).collect();
        let (mut n, mut freed) = (0, 0);
        for (key, bytes) in &keys {
            let all = self.all()?;
            let Some((t, main, copy)) = twice(&all).find_map(|(t, v)| exact(v).into_iter().find(|c| &c.file.key == key).map(|c| (t, v, c))) else { continue };
            self.remove_copy(t, main, copy, None)?;
            (n, freed) = (n + 1, freed + bytes);
        }
        if n > 0 { self.tell(&format!("Removed {}, {} freed", exact_copies(n), size(freed))) }
        Ok(())
    }

    // ---- a bot that puts its own downloads here

    pub fn bot_page(&self) -> Res<Value> {
        self.grown("Kids can't change the library.")?;
        let env = nimbus_core::ffi::wait(client()?.downloader_bot(None))?;
        let env = format!("{}\nNIMBUS_FOLDER=Movies", env["env"].as_str().unwrap_or_default());
        let mut p = Plain::new("Downloader bot");
        p.say("Let your Telegram downloader bot post movies and episodes straight into Nimbus TV. First it needs to be allowed to post there.");
        let mut a = main(act("allow", "Let a bot post…", fill("Which bot?", "It may post into your Nimbus TV channel, and nothing else.", "Allow", vec![field("username", "Bot username, like @my_downloader_bot", "")], json!({ "call": "tvBotAllow" }))));
        if self.away() { a["off"] = json!(true) }
        p.acts(vec![a]);
        p.head("What the bot needs to know");
        p.say("Put these in the bot's .env and restart it:");
        for l in env.lines() { p.say(l) }
        p.acts(vec![act("copy", "Copy", json!({ "copy": env }))]);
        p.say("Use NIMBUS_FOLDER=TV Series or Anime for shows, or leave it out to sort downloads yourself from “Unsorted”.");
        Ok(p.done())
    }
    pub fn bot_allow(&self, username: &str) -> Res<()> {
        self.grown("Kids can't change the library.")?;
        let a = nimbus_core::ffi::wait(client()?.downloader_bot(Some(username)))?;
        self.tell(&format!("{} can now post into Nimbus TV", a["added"].as_str().unwrap_or("The bot")));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn video(key: &str, src: &str, hash: &str, date: i64, missing: Vec<i64>) -> Video {
        let file = serde_json::from_value(json!({ "key": key, "src": src, "name": format!("{key}.mkv"), "size": 5, "mime": "video/x-matroska", "category": "video", "folder": "/Movies", "date": date, "hash": hash, "fav": false, "tags": [], "parts": [], "partCount": 1, "missing": missing })).unwrap();
        Video { file: Arc::new(file), id: key.into(), season: None, episode: None, name: key.into(), art: Default::default(), sidecars: vec![], progress: None, versions: vec![], own: None }
    }
    fn go(first: Video, others: Vec<Video>) -> Vec<String> {
        exact(&Video { versions: others, ..first }).iter().map(|v| v.file.key.clone()).collect()
    }
    #[test]
    fn one_of_each_stays() {
        let v = |k: &str, h: &str, d: i64| video(k, "channel", h, d, vec![]);
        // The one that plays stays though it's newer; of the others the oldest.
        assert_eq!(go(v("a", "x", 9), vec![v("b", "x", 1), v("c", "y", 5), v("d", "y", 2), v("e", "z", 1)]), ["b", "c"]);
        // One with a part missing, and one that's a friend's, never stand in for an own one.
        assert!(go(v("a", "x", 9), vec![video("b", "channel", "x", 1, vec![2]), video("c", "share:1", "x", 1, vec![])]).is_empty());
        assert!(go(video("a", "share:1", "x", 1, vec![]), vec![v("b", "x", 2)]).is_empty());
    }
}
