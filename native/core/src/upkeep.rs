//! How the library and the app are doing: the health page (src/HealthCard.tsx in the web app), which version this is and what's new,
//! "Report a problem", and the words that come up when something long is done.
use crate::app::{lock, now, Res, Tv};
use crate::filing::waiting;
use crate::plain::{act, field, main, Plain};
use nimbus_core::client::Op;
use nimbus_core::ffi::{client, Fail};
use nimbus_core::{about, update};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::Arc;

const HALF_A_DAY: i64 = 12 * 60 * 60 * 1000;
/// Words nobody was there to see are dropped after this.
const STALE: i64 = 10 * 60 * 1000;

#[derive(Default)]
pub struct Upkeep {
    /// To say once, and since when.
    say: Vec<(String, i64)>,
    arrived: u64,
    /// The videos of the downloads and the adding that go on, as long as any does.
    downloads: BTreeSet<String>,
    adding: BTreeSet<u64>,
    /// GitHub's answer, and whether it's being asked.
    versions: Option<Result<Value, String>>,
    asking: bool,
    asked: i64,
    got: Option<Got>,
}
/// A new version that's fetched to install itself.
enum Got {
    Coming(Arc<Op>),
    /// The file the app starts, or hands to Android. None: it's in this one's place already (an AppImage, and the made-up one).
    Ready { version: String, file: Option<String> },
    Not(String),
}
pub fn this_app() {
    about::made(about::Made { app: "Nimbus TV", repo: "sadirhossain0/nimbus-tv", package: include_str!("../../../package.json"), notes: include_str!("../../../RELEASE_NOTES.md") });
}
fn many(n: usize, word: &str) -> String {
    format!("{n} {word}{}", if n == 1 { "" } else { "s" })
}
fn ago(t: i64) -> String {
    let m = (now() - t + 30_000) / 60_000;
    let (h, d) = ((m + 30) / 60, (m + 720) / 1440);
    if m < 2 { "just now".into() } else if m < 60 { format!("{m} minutes ago") } else if h < 24 { format!("{} ago", many(h as usize, "hour")) } else { format!("{} ago", many(d as usize, "day")) }
}
fn room(n: u64) -> String {
    if n >= 1_000_000_000 { format!("{:.1} GB", n as f64 / 1e9) } else if n >= 1_000_000 { format!("{} MB", (n as f64 / 1e6).round()) } else { "Under 1 MB".into() }
}
fn size(at: &std::path::Path) -> u64 {
    std::fs::read_dir(at).into_iter().flatten().flatten().map(|e| match e.metadata() { Ok(m) if m.is_dir() => size(&e.path()), Ok(m) => m.len(), Err(_) => 0 }).sum()
}
/// The notes of a version: what the shared engine made of them.
fn notes(p: &mut Plain, all: &Value) {
    for n in all.as_array().into_iter().flatten() {
        let words: String = n["parts"].as_array().into_iter().flatten().filter_map(|x| x["text"].as_str()).collect();
        p.say(&if n["item"] == true { format!("•  {words}") } else { words });
    }
}
/// Whether this app installs new versions itself. On a Mac the person drags it over the old one, also in the made-up account.
fn can() -> bool {
    update::can() && std::env::consts::OS != "macos"
}
fn system() -> String {
    let said = |program: &str, args: &[&str]| std::process::Command::new(program).args(args).output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).filter(|s| !s.is_empty() && s.len() < 60);
    match std::env::consts::OS {
        "macos" => format!("macOS {}", said("/usr/bin/sw_vers", &["-productVersion"]).unwrap_or_default()),
        "android" => format!("Android {}", said("/system/bin/getprop", &["ro.build.version.release"]).unwrap_or_default()),
        "windows" => "Windows".into(),
        _ => std::fs::read_to_string("/etc/os-release").ok().and_then(|t| t.lines().find_map(|l| Some(l.strip_prefix("PRETTY_NAME=")?.trim_matches('"').to_string()))).unwrap_or_else(|| "Linux".into()),
    }.trim().to_string()
}

impl Tv {
    /// Everyone but a kid.
    pub fn grown(&self, or: &str) -> Res<()> {
        if self.profile()?.is_kid() { Err(or.into()) } else { Ok(()) }
    }

    // ---- words that come up

    pub fn tell(&self, words: &str) {
        lock(&self.upkeep).say.push((words.into(), now()));
        self.stir();
    }
    /// What there is to say now, once.
    pub fn told_now(&self) -> Option<String> {
        let all = std::mem::take(&mut lock(&self.upkeep).say);
        let all: Vec<String> = all.into_iter().filter(|(_, at)| now() - at < STALE).map(|w| w.0).collect();
        (!all.is_empty()).then(|| all.join(" · "))
    }
    /// Every few seconds: says what's done, and looks for a new version now and then.
    pub fn upkeep(self: &Arc<Self>) {
        let Ok(c) = client() else { return };
        let (n, words) = c.arrived();
        let news = { let mut u = lock(&self.upkeep); std::mem::replace(&mut u.arrived, n) != n };
        if news && !words.is_empty() { self.tell(&words) }

        let queue: BTreeSet<String> = self.download_queue().into_iter().collect();
        let over = { let mut u = lock(&self.upkeep); if queue.is_empty() { std::mem::take(&mut u.downloads) } else { u.downloads.extend(queue); BTreeSet::new() } };
        if !over.is_empty() {
            // Cancelled ones leave the list without being kept.
            let here = c.all_here();
            let kept: Vec<&String> = over.iter().filter(|k| here.contains_key(*k)).collect();
            let name = self.all().ok().and_then(|all| all.iter().find_map(|t| t.find(kept.first()?).map(|_| t.name.clone())));
            if kept.len() == over.len() { self.tell(&match (kept.len(), name) { (1, Some(n)) => format!("{n} is downloaded"), (n, _) => format!("{} finished", many(n, "download")) }) }
        }

        let jobs = self.adding();
        let jobs: Vec<&Value> = jobs.as_array().into_iter().flatten().collect();
        let on: BTreeSet<u64> = jobs.iter().filter(|j| j["done"] != true && j["failed"] != true).filter_map(|j| j["id"].as_u64()).collect();
        let over = { let mut u = lock(&self.upkeep); if on.is_empty() { std::mem::take(&mut u.adding) } else { u.adding.extend(on); BTreeSet::new() } };
        let done: Vec<&&Value> = jobs.iter().filter(|j| j["done"] == true && j["id"].as_u64().is_some_and(|i| over.contains(&i))).collect();
        if !done.is_empty() { self.tell(&if done.len() == 1 { format!("{} is added", done[0]["name"].as_str().unwrap_or("The video")) } else { format!("{} added", many(done.len(), "video")) }) }

        let s = about::settings();
        let due = s.auto_update && now() - s.checked > HALF_A_DAY && { let u = lock(&self.upkeep); !u.asking && now() - u.asked > HALF_A_DAY / 12 };
        // The made-up GitHub always has a new one; there it's only asked for on the page.
        if due && !cfg!(feature = "demo") { self.ask_versions(false) }
    }
    /// Once, when the app opens: that this version is new here.
    pub fn upkeep_begin(&self) {
        static ONCE: AtomicBool = AtomicBool::new(false);
        if !ONCE.swap(true, Relaxed) && about::about(true)["updated"] == true { self.tell(&format!("Updated to Nimbus TV {}. Settings, About says what's new", about::version())) }
    }

    // ---- library health

    pub fn health_page(&self) -> Res<Value> {
        self.grown("Kids can't change the library.")?;
        let titles = self.all()?;
        let c = client()?;
        let (busy, trouble) = self.standing();
        let read = c.last_read();
        let mut p = Plain::new("Library health");
        let mut line = |id: &str, icon: &str, title: &str, about: &str, a: Option<Value>| p.line(id, title, &[about], json!({ "icon": icon, "acts": a.into_iter().collect::<Vec<_>>() }));
        let (icon, title, detail) = if self.away() { ("info", "Offline", "Showing the saved library. Only downloaded videos play until you're back online.".to_string()) }
            else if let Some((t, _)) = trouble { ("info", "Can't reach Telegram", t) }
            else if busy { ("cloud", "Checking Telegram…", if read > 0 { format!("Last checked {}.", ago(read)) } else { "Getting your library.".into() }) }
            else if read > 0 { ("done", "Connected to Telegram", format!("Library checked {}.", ago(read))) }
            else { ("cloud", "Connecting to Telegram…", String::new()) };
        line("telegram", icon, title, &detail, (!busy).then(|| act("check", "Check now", json!({ "ask": { "call": "refresh" } }))));
        let broken = c.every().iter().filter(|f| f.trashed.is_none() && !f.missing.is_empty() && !f.folder.starts_with("/.")).count();
        if broken == 0 { line("files", "done", "Every video is complete", "", None) }
        else { line("files", "info", &format!("{} missing parts", if broken == 1 { "1 file is".into() } else { format!("{broken} files are") }), "Upload those files again to play them.", None) }
        let sort = waiting(&titles).len();
        if sort == 0 { line("sort", "done", "Nothing waiting to be sorted", "", None) }
        else { line("sort", "info", &format!("{} to sort", many(sort, "download")), "", Some(act("sort", "Sort", json!({ "open": { "call": "tvSort" } })))) }
        let kept = c.kept(false)["bytes"].as_u64().unwrap_or(0) + self.told.iter().map(|f| size(f)).sum::<u64>();
        line("cache", "download", &if kept == 0 { "Nothing cached yet".to_string() } else { format!("{} of pictures and video", room(kept)) }, "Kept on this device so things open faster. Clearing it is safe.", (kept > 0).then(|| act("clear", "Clear", json!({ "ask": { "call": "tvHealthClear" } }))));
        Ok(p.done())
    }
    pub fn health_clear(&self) -> Res<()> {
        client()?.kept(true);
        // Only the pictures: what TMDB said is needed without internet too.
        let _ = std::fs::remove_dir_all(&self.told[1]);
        self.stir();
        Ok(())
    }

    // ---- this version, and new ones

    fn ask_versions(self: &Arc<Self>, asked: bool) {
        {
            let mut u = lock(&self.upkeep);
            if u.asking { return }
            (u.asking, u.asked) = (true, now());
        }
        let me = self.clone();
        std::thread::spawn(move || {
            let a = update::look();
            let new = a.as_ref().ok().filter(|a| a["newer"] == true && a["skipped"] != true).and_then(|a| a["version"].as_str()).map(str::to_string);
            {
                let mut u = lock(&me.upkeep);
                u.asking = false;
                if asked || a.is_ok() { u.versions = Some(a) }
            }
            if let Some(v) = new.filter(|_| !asked) {
                // Most install themselves the next time the app is closed or opened. Android asks first, so there it waits for the person.
                if update::quietly() { me.fetch_version(Some(v)) } else { me.tell(&format!("Nimbus TV {v} is out. See Settings, About")) }
            }
            me.stir();
        });
    }
    /// `quietly`: the version, when nobody asked for it.
    fn fetch_version(self: &Arc<Self>, quietly: Option<String>) {
        let op = Arc::new(Op::default());
        {
            let mut u = lock(&self.upkeep);
            match &u.got {
                Some(Got::Coming(_)) => return,
                Some(Got::Ready { version, .. }) if quietly.as_ref().is_none_or(|v| v == version) => return,
                _ => u.got = Some(Got::Coming(op.clone())),
            }
        }
        self.stir();
        let (me, on) = (self.clone(), op.clone());
        std::thread::spawn(move || {
            let r = update::update(&on);
            let mut words = None;
            {
                let mut u = lock(&me.upkeep);
                u.got = match r {
                    Ok(a) => {
                        let version = a["version"].as_str().unwrap_or_default().to_string();
                        if quietly.is_some() { words = Some(format!("Nimbus TV {version} is ready for the next time you open it")) }
                        Some(Got::Ready { version, file: a["file"].as_str().filter(|_| update::kind() != Some(update::Kind::AppImage)).map(str::to_string) })
                    }
                    Err(update::Wrong::Cancelled) => None,
                    Err(update::Wrong::Said(t)) => {
                        if let Some(v) = &quietly { words = Some(format!("Nimbus TV {v} is out. See Settings, About")) }
                        Some(Got::Not(t))
                    }
                };
            }
            if let Some(w) = words { me.tell(&w) }
            me.stir();
        });
        // How far it is, for whoever looks at the page.
        let me = self.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_millis(700));
            if !matches!(&lock(&me.upkeep).got, Some(Got::Coming(o)) if Arc::ptr_eq(o, &op)) { return }
            me.stir();
        });
    }
    pub fn about_get(self: &Arc<Self>) -> Res<()> {
        if !can() { return Err("New versions can't install themselves here.".into()) }
        self.fetch_version(None);
        Ok(())
    }
    pub fn about_stop(&self) {
        if let Some(Got::Coming(o)) = &lock(&self.upkeep).got { o.cancelled.store(true, Relaxed) }
    }
    /// The installer of a version that's ready, for an app that's closing.
    pub fn about_ready(&self) -> Value {
        match &lock(&self.upkeep).got { Some(Got::Ready { file, .. }) => json!(file), _ => Value::Null }
    }
    pub fn about_page(&self) -> Res<Value> {
        let a = about::about(false);
        let s = about::settings();
        let u = lock(&self.upkeep);
        let mut p = Plain::new("About");
        p.line("version", &format!("Nimbus TV {}", about::version()), &["Your movies and shows, from your own Telegram"], json!({}));
        let mut check = act("check", "Check for a new version", json!({ "ask": { "call": "tvAboutCheck" } }));
        if u.asking { check["off"] = json!(true) }
        p.acts(vec![check, act("report", "Report a problem…", json!({ "open": { "call": "tvReport" } })), act("source", "Source code", json!({ "web": "https://github.com/sadirhossain0/nimbus-tv" }))]);
        p.line("auto", "Look for new versions", &["Twice a day, on GitHub"], json!({ "switch": true, "on": s.auto_update, "tap": act("tap", "Look for new versions", json!({ "ask": { "call": "tvAboutAuto", "on": !s.auto_update } })) }));
        if u.asking { p.wait("Asking GitHub…") }
        match &u.versions {
            Some(Err(e)) => p.bad(e),
            Some(Ok(v)) if v["newer"] == true => {
                let new = v["version"].as_str().unwrap_or_default();
                p.head(&format!("Nimbus TV {new} is out"));
                let mut acts = vec![];
                let here = matches!(&u.got, Some(Got::Coming(_) | Got::Ready { .. }));
                match &u.got {
                    Some(Got::Coming(o)) => {
                        let (done, all) = (o.done.load(Relaxed), o.total.load(Relaxed));
                        let far = if all > 0 { (done as f64 / all as f64).min(1.0) } else { 0.0 };
                        p.line("getting", "Getting the new version", &[&format!("{}%", (far * 100.0) as u32)], json!({ "icon": "download", "part": far }));
                        acts.push(act("stop", "Cancel", json!({ "ask": { "call": "tvAboutStop" } })));
                    }
                    Some(Got::Ready { version, file }) => {
                        let droid = std::env::consts::OS == "android";
                        p.line("ready", &format!("Nimbus TV {version} is ready"), &[if droid { "Android asks before it installs it." } else { "Nimbus TV closes for a moment and opens again." }], json!({ "icon": "done" }));
                        acts.push(main(act("install", if droid { "Install" } else { "Restart" }, json!({ "install": { "file": file } }))));
                    }
                    got => {
                        if let Some(Got::Not(t)) = got { p.bad(t) }
                        if can() { acts.push(main(act("get", "Install", json!({ "ask": { "call": "tvAboutGet" } })))) }
                        else if let Some(at) = v["download"].as_str().or(v["page"].as_str()) { acts.push(main(act("get", "Download", json!({ "web": at })))) }
                    }
                }
                if v["skipped"] != true && !here { acts.push(act("skip", "Skip this version", json!({ "ask": { "call": "tvAboutSkip", "version": new } }))) }
                p.acts(acts);
                for c in v["changes"].as_array().into_iter().flatten() {
                    let date = c["date"].as_i64().and_then(chrono::DateTime::from_timestamp_millis).map(|d| format!(" · {}", d.with_timezone(&chrono::Local).format("%-d %b %Y"))).unwrap_or_default();
                    p.head(&format!("{}{date}", c["version"].as_str().unwrap_or_default()));
                    notes(&mut p, &c["notes"]);
                }
            }
            Some(Ok(_)) => p.say("This is the newest version."),
            None => {}
        }
        p.head("What's new in this version");
        notes(&mut p, &a["notes"]);
        Ok(p.done())
    }
    pub fn about_check(self: &Arc<Self>) {
        self.ask_versions(true)
    }
    pub fn about_auto(&self, on: bool) -> Res<()> {
        about::set(None, [("autoUpdate".to_string(), json!(on))].into_iter().collect()).map(|_| ()).map_err(Fail::from)
    }
    pub fn about_skip(&self, version: &str) -> Res<()> {
        about::set(None, [("skipped".to_string(), json!(version))].into_iter().collect()).map_err(Fail::from)?;
        lock(&self.upkeep).versions = None;
        Ok(())
    }
    /// A GitHub issue for the person to read, change and send themselves. `note`: what happened, in their words.
    pub fn report_page(&self, note: &str) -> Res<Value> {
        let (system, language) = (system(), std::env::var("LANG").unwrap_or_default().split('.').next().unwrap_or_default().replace('_', "-"));
        let r = about::report(note, &system, &language);
        let mut p = Plain::new("Report a problem");
        p.say("The report opens on GitHub with the details filled in. Nothing is sent until you submit it there. File and people names are taken out.");
        if let Some(e) = r["error"].as_str() { p.line("last", "The last problem", &[e], json!({ "icon": "info" })) }
        let mut ask = crate::plain::fill("What happened?", "What were you doing, and what went wrong?", "Done", vec![field("note", "In your words", note)], json!({}));
        ask["fill"]["again"] = json!(true);
        p.line("note", "What happened", &[if note.is_empty() { "Not filled in yet" } else { note }], json!({ "acts": [act("note", if note.is_empty() { "Describe it…" } else { "Change…" }, ask)] }));
        p.acts(vec![main(act("open", "Open on GitHub", json!({ "web": r["url"] }))), act("copy", "Copy the report", json!({ "copy": r["text"] }))]);
        p.head("Or on your phone");
        p.say("Scan this, and the report opens there.");
        // A code with more in it can't be read from across a room.
        p.dots(about::report_in(note, &system, &language, 600)["url"].as_str().unwrap_or_default());
        Ok(p.done())
    }
}
