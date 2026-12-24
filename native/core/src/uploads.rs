//! Upload links: friends send movies and episodes to the person's own Telegram bot, and they land in Downloads, where they're
//! sorted like any other. The shared engine answers the bot and keeps the list (nimbus/native/core/src/client/links.rs); these are
//! the pages for it (src/UploadLinksCard.tsx in the web app).
use crate::app::{lock, Res, Tv};
use crate::plain::{act, field, fill, main, Plain};
use nimbus_core::ffi::{client, wait};
use serde_json::{json, Value};

/// Where a link's files go: the folder, what it's called here, and in the link. Downloads is what's sorted from.
const TARGETS: [(&str, &str, &str); 4] = [("/Downloads", "Downloads", "Movies & shows"), ("/Movies", "Movies", "Movies"), ("/TV Series", "TV Series", "TV Series"), ("/Anime", "Anime", "Anime")];
const LENGTHS: [(i64, &str); 4] = [(1, "1 day"), (7, "7 days"), (30, "30 days"), (0, "Until I turn it off")];

pub struct Making {
    folder: String,
    days: i64,
    /// The setup's steps, when it was looked at: `ok` and `text`.
    check: Vec<Value>,
    /// Which opening of the page for a new one this is, and the link it made.
    turn: u64,
    open: Option<u64>,
    done: Option<String>,
}
impl Default for Making {
    fn default() -> Making {
        Making { folder: TARGETS[0].0.into(), days: 7, check: vec![], turn: 0, open: None, done: None }
    }
}
fn place(folder: &str) -> &str {
    TARGETS.iter().find(|t| t.0 == folder).map_or(folder, |t| t.1)
}
fn facts(l: &Value) -> String {
    format!("Into {} · {}", place(l["folder"].as_str().unwrap_or_default()), l["ends"].as_str().unwrap_or_default())
}

impl Tv {
    pub fn uploads_page(&self) -> Res<Value> {
        self.grown("Kids can't change upload links.")?;
        let all = wait(client()?.upload_links())?;
        let mut p = Plain::new("Upload links");
        p.say("Let friends send you movies and episodes through your own Telegram bot. They only need Telegram. Videos arrive while Nimbus TV or Nimbus is open on one of your devices; Telegram holds them for up to a day.");
        let away = self.away();
        let off = |mut a: Value| { if away { a["off"] = json!(true) } a };
        if !all["bot"].is_object() {
            p.say("Connected the bot in Nimbus already? It shows up here by itself.");
            p.say("Or give it here. In Telegram, on the account that made the bot: @BotFather → /mybots → your bot → API Token.");
            let mut key = field("token", "Token", "");
            key["secret"] = json!(true);
            p.acts(vec![off(main(act("connect", "Connect a bot…", fill("Connect your bot", "Paste the token BotFather gave you.", "Connect", vec![key], json!({ "call": "tvUploadsConnect" })))))]);
            p.say("The token stays on your devices and in a note in your Saved Messages, so your other devices and Nimbus find it. It's never in settings backups.");
            return Ok(p.done());
        }
        let bot = &all["bot"];
        let mut leave = act("disconnect", "Disconnect", json!({ "ask": { "call": "tvUploadsDisconnect" } }));
        leave["sure"] = json!({ "title": "Disconnect the bot?", "yes": "Disconnect", "say": "On every device and in both apps. Your upload links stop working until you connect a bot again. Videos already sent stay." });
        p.line("bot", &format!("@{}", bot["username"].as_str().unwrap_or_default()), &[bot["words"].as_str().unwrap_or_default()], json!({ "icon": "chat", "acts": [off(act("check", "Check setup", json!({ "ask": { "call": "tvUploadsCheck" } }))), off(leave)] }));
        p.acts(vec![off(main(act("make", "Make a link…", json!({ "open": { "call": "tvUploadsNew", "turn": lock(&self.making).turn } }))))]);
        for (i, s) in lock(&self.making).check.iter().enumerate() {
            p.line(&format!("step {i}"), s["text"].as_str().unwrap_or_default(), &[], json!({ "icon": if s["ok"] == true { "done" } else { "info" } }));
        }
        for l in all["links"].as_array().into_iter().flatten() {
            let (code, label, on) = (&l["code"], l["label"].as_str().unwrap_or_default(), l["on"] == true);
            let mut show = act("show", "Show", json!({ "open": { "call": "tvUploadsLink", "code": code } }));
            if l["works"] != true { show["off"] = json!(true) }
            let mut gone = act("delete", "Delete", json!({ "ask": { "call": "tvUploadsSet", "code": code } }));
            gone["sure"] = json!({ "title": "Delete this upload link?", "yes": "Delete", "say": format!("People who have the link for “{label}” won't be able to send videos with it any more. Videos already sent stay.") });
            p.line(&format!("link {}", code.as_str().unwrap_or_default()), label, &[&facts(l)], json!({ "acts": [show, off(act("turn", if on { "Turn off" } else { "Turn on" }, json!({ "ask": { "call": "tvUploadsSet", "code": code, "on": !on } }))), off(gone)] }));
        }
        Ok(p.done())
    }
    pub fn uploads_connect(&self, token: &str) -> Res<()> {
        self.grown("Kids can't change upload links.")?;
        wait(client()?.bot_connect(token))?;
        lock(&self.making).check.clear();
        self.stir();
        Ok(())
    }
    pub fn uploads_disconnect(&self) -> Res<()> {
        self.grown("Kids can't change upload links.")?;
        wait(client()?.bot_disconnect())?;
        *lock(&self.making) = Making::default();
        self.stir();
        Ok(())
    }
    pub fn uploads_check(&self) -> Res<()> {
        let steps = wait(client()?.bot_check())?;
        lock(&self.making).check = steps.as_array().cloned().unwrap_or_default();
        Ok(())
    }
    pub fn uploads_set(&self, code: &str, on: Option<bool>) -> Res<()> {
        self.grown("Kids can't change upload links.")?;
        wait(client()?.upload_link_set(code, on))?;
        self.stir();
        Ok(())
    }
    /// `turn` comes with the act that opens it. Once it's made, the page is the link's.
    pub fn uploads_new(&self, turn: u64) -> Res<Value> {
        self.grown("Kids can't change upload links.")?;
        let mut m = lock(&self.making);
        if m.open != Some(turn) {
            *m = Making { turn: m.turn + 1, open: Some(turn), check: std::mem::take(&mut m.check), ..Default::default() };
        }
        if let Some(code) = m.done.clone() {
            drop(m);
            return self.uploads_link(&code);
        }
        let mut p = Plain::new("Make an upload link");
        p.head("Where should their videos go?");
        let chip = |id: &str, words: &str, set: Value, on: bool| { let mut a = act(id, words, json!({ "ask": set })); a["on"] = json!(on); a };
        p.chips(TARGETS.iter().map(|t| chip(t.1, t.1, json!({ "call": "tvUploadsPick", "folder": t.0 }), m.folder == t.0)).collect());
        if m.folder == TARGETS[0].0 { p.say("They're sorted into Movies, TV Series or Anime for you.") }
        p.head("The link works for");
        p.chips(LENGTHS.iter().map(|l| chip(l.1, l.1, json!({ "call": "tvUploadsPick", "days": l.0 }), m.days == l.0)).collect());
        p.acts(vec![main(act("make", "Make link", json!({ "ask": { "call": "tvUploadsMake" } })))]);
        Ok(p.done())
    }
    pub fn uploads_pick(&self, folder: Option<String>, days: Option<i64>) {
        let mut m = lock(&self.making);
        if let Some(f) = folder.filter(|f| TARGETS.iter().any(|t| t.0 == f)) { m.folder = f }
        if let Some(d) = days.filter(|d| LENGTHS.iter().any(|l| l.0 == *d)) { m.days = d }
    }
    pub fn uploads_make(&self) -> Res<()> {
        self.grown("Kids can't change upload links.")?;
        let (folder, days) = { let m = lock(&self.making); (m.folder.clone(), m.days) };
        let name = TARGETS.iter().find(|t| t.0 == folder).map_or("", |t| t.2);
        let made = wait(client()?.upload_link_make(&folder, name, days))?;
        lock(&self.making).done = made["code"].as_str().map(str::to_string);
        self.stir();
        Ok(())
    }
    /// The link, big enough to read across a room, with a code to open it on a phone and pass it on.
    pub fn uploads_link(&self, code: &str) -> Res<Value> {
        self.grown("Kids can't change upload links.")?;
        let all = wait(client()?.upload_links())?;
        let l = all["links"].as_array().into_iter().flatten().find(|l| l["code"] == code).ok_or("That upload link is gone. It may have been deleted on another device.")?;
        let mut p = Plain::new(&format!("Upload link for “{}”", l["label"].as_str().unwrap_or_default()));
        p.say(&format!("Scan it with your phone and send it to whoever should add movies or episodes. They open it in Telegram and send the videos to @{}.", all["bot"]["username"].as_str().unwrap_or("your bot")));
        let url = l["url"].as_str().unwrap_or_default();
        p.acts(vec![main(act("copy", "Copy link", json!({ "copy": url })))]);
        p.link(url);
        p.say(&facts(l));
        Ok(p.done())
    }
}
