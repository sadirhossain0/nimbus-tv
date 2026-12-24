//! Sorting downloads, channels, your year, the right info for a title, and who the profiles are.
use crate::cards::{frame, letter};
use crate::engine::{ask, text};
use crate::style::{flowing, image, story, words, worded};
use crate::window::Ui;
use adw::prelude::*;
use gtk::glib;
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::rc::Rc;

fn list(v: &Value) -> impl Iterator<Item = &Value> {
    v.as_array().into_iter().flatten()
}
pub fn column(space: i32) -> gtk::Box {
    gtk::Box::builder().orientation(gtk::Orientation::Vertical).spacing(space).build()
}
/// As wide as is good to read, at the page's own left edge.
pub fn wide(w: &impl IsA<gtk::Widget>) -> gtk::Widget {
    w.set_margin_start(48);
    w.set_margin_end(48);
    w.set_margin_top(6);
    w.set_margin_bottom(6);
    w.as_ref().clone()
}
/// A picture (or none), words, and what can be done with it.
pub fn line(picture: Option<gtk::Widget>, title: &str, about: &[String], buttons: &[gtk::Button]) -> gtk::Widget {
    let b = gtk::Box::builder().spacing(16).css_classes(["line"]).build();
    if let Some(p) = picture { b.append(&p) }
    let t = column(3);
    t.set_hexpand(true);
    t.set_valign(gtk::Align::Center);
    t.append(&story(title, "strong", 2));
    for a in about.iter().filter(|a| !a.is_empty()) { t.append(&story(a, "dim", 2)) }
    b.append(&t);
    let all = flowing(8);
    all.set_valign(gtk::Align::Center);
    for x in buttons { all.append(x) }
    b.append(&all);
    wide(&b)
}
pub fn button(words: &str, class: &str) -> gtk::Button {
    gtk::Button::builder().label(words).css_classes([class]).valign(gtk::Align::Center).build()
}
/// A window over the page with these things below each other.
fn sheet(title: &str) -> (adw::Dialog, gtk::Box, adw::HeaderBar) {
    let inside = column(18);
    for f in [gtk::Widget::set_margin_top, gtk::Widget::set_margin_bottom, gtk::Widget::set_margin_start, gtk::Widget::set_margin_end] { f(inside.upcast_ref(), 18) }
    let bar = adw::HeaderBar::new();
    let all = adw::ToolbarView::builder().content(&gtk::ScrolledWindow::builder().focusable(false).hscrollbar_policy(gtk::PolicyType::Never).propagate_natural_height(true).child(&inside).build()).build();
    all.add_top_bar(&bar);
    (adw::Dialog::builder().title(title).content_width(480).child(&all).build(), inside, bar)
}

pub fn parts(kind: &str, a: &Value) -> Vec<(String, Value)> {
    if a["plain"].is_array() { return crate::plain::parts(a) }
    let mut out: Vec<(String, Value)> = vec![];
    let mut put = |id: String, v: Value| out.push((id, v));
    match kind {
        "tvAddPage" => {
            put("title head".into(), "Add movies & shows".into());
            put("words".into(), a["about"].clone());
            let d = &a["draft"];
            if d.is_object() {
                put("add-top".into(), json!({ "show": d["show"], "button": d["button"] }));
                for i in list(&d["items"]) { put(format!("add-item {}", i["i"]), json!({ "item": i, "cat": d["cat"] })) }
            } else { for c in list(&a["cats"]) { put(format!("add-cat {}", text(c, "id")), c.clone()) } }
            if list(&a["jobs"]).next().is_some() {
                put("add-jobs".into(), a["over"].clone());
                for j in list(&a["jobs"]) { put(format!("add-job {}", j["id"]), j.clone()) }
            }
        }
        "tvSort" => {
            put("title head".into(), "Sort downloads".into());
            put("sort-auto".into(), a["auto"].clone());
            if a["batch"].is_object() { put("sort-batch".into(), a["batch"].clone()) }
            let (n, busy) = (a["waiting"].as_i64().unwrap_or(0), a["batch"]["running"] == true);
            let ready: Vec<&Value> = list(&a["groups"]).filter(|g| g["ready"] == true).flat_map(|g| list(&g["keys"])).collect();
            put("sort-head".into(), json!({ "words": if n > 0 { format!("Waiting for a look ({n})") } else { "Nothing waiting".into() }, "ready": if busy { vec![] } else { ready }, "about": if n > 0 { "" } else { "Downloads that can't be sorted automatically show up here." } }));
            for g in list(&a["groups"]) { let mut g = g.clone(); g["busy"] = busy.into(); put(format!("sort-group {}", text(&g, "id")), g) }
            if list(&a["sorted"]).next().is_some() {
                put("title sorted".into(), "Sorted automatically".into());
                put("words".into(), "Undo puts a video back where it arrived and leaves it there.".into());
                for v in list(&a["sorted"]) { put(format!("sort-done {}", text(v, "key")), v.clone()) }
            }
        }
        "tvChannels" => {
            put("title head".into(), "Channels".into());
            put("words".into(), "Pick a few shows and they play non-stop, in random order. Your place in each show stays as it is.".into());
            for c in list(&a["channels"]) { put(format!("channel {}", text(c, "id")), json!({ "channel": c, "shows": a["shows"] })) }
            put("channel-new".into(), a["shows"].clone());
        }
        "tvTime" => {
            put("title head".into(), a["name"].clone());
            if a["empty"].is_string() { put("words".into(), a["empty"].clone()); return out }
            put("words".into(), a["about"].clone());
            if list(&a["years"]).count() > 1 { put("years".into(), json!({ "years": a["years"], "year": a["year"] })) }
            put("stats".into(), a["stats"].clone());
            put("title months".into(), "Month by month".into());
            put("months".into(), a["months"].clone());
            put("title most".into(), "Most watched".into());
            put("cards top".into(), a["top"].clone());
        }
        "tvFind" => {
            for r in list(&a["list"]) { put(format!("find {}", r["id"]), r.clone()) }
            if list(&a["list"]).next().is_none() { put("nothing".into(), json!({ "icon": "search", "title": "Nothing found", "text": "Try the name without the year, or its name in English." })) }
            if a["matched"] == true { put("find-none".into(), Value::Null) }
        }
        "tvProfiles" => {
            put("title head".into(), "Profiles".into());
            put("words".into(), "Everyone has their own Continue watching, My List and watched marks.".into());
            for p in list(&a["list"]) { put(format!("profile {}", text(p, "id")), json!({ "who": p, "ages": a["ages"] })) }
            if (list(&a["list"]).count() as i64) < a["most"].as_i64().unwrap_or(0) { put("profile-new".into(), json!({ "ages": a["ages"], "n": list(&a["list"]).count() })) }
        }
        _ => {}
    }
    out
}

impl Ui {
    pub fn more_part(self: &Rc<Self>, id: &str, a: &Value) -> Option<gtk::Widget> {
        Some(match id.split(' ').next().unwrap_or_default() {
            "words" => { let l = story(a.as_str().unwrap_or_default(), "dim", 0); l.set_max_width_chars(90); wide(&l) }
            "sort-auto" => {
                let r = adw::SwitchRow::builder().title("Sort downloads automatically").subtitle("Videos that arrive in the top folder or /Downloads go into Movies, TV Series or Anime when their name and TMDB clearly agree. The rest wait here.").active(*a == true).build();
                let me = Rc::downgrade(self);
                r.connect_active_notify(move |r| if let Some(ui) = me.upgrade() { ui.act(json!({ "call": "tvSettings", "set": { "autoSort": r.is_active() } }), |ui| ui.redraw()) });
                let g = adw::PreferencesGroup::new();
                g.add(&r);
                wide(&g)
            }
            "sort-batch" => self.sort_batch(a),
            "sort-head" => {
                let b = gtk::Box::builder().spacing(12).margin_top(16).build();
                let t = column(2);
                t.set_hexpand(true);
                t.append(&words(&text(a, "words"), "row-title"));
                if !text(a, "about").is_empty() { t.append(&story(&text(a, "about"), "dim", 0)) }
                b.append(&t);
                let n = list(&a["ready"]).count();
                if n > 1 {
                    let x = button(&format!("File all {n} as suggested"), "other");
                    let keys = a["ready"].clone();
                    self.pressed(&x, move |ui| ui.act(json!({ "call": "tvSortFile", "keys": keys }), |ui| ui.redraw()));
                    b.append(&x);
                }
                wide(&b)
            }
            "sort-group" => self.sort_group(a),
            "sort-done" => {
                let x = button("Undo", "other");
                let key = a["key"].clone();
                self.pressed(&x, move |ui| ui.act(json!({ "call": "tvSortBack", "key": key }), |ui| ui.redraw()));
                line(None, &text(a, "title"), &[format!("{} → {}", text(a, "name"), text(a, "folder"))], &[x])
            }
            "channel" => {
                let (c, play, edit) = (&a["channel"], button("Play", "play"), button("Edit", "other"));
                let id = text(c, "id");
                play.set_sensitive(!text(c, "names").is_empty());
                self.pressed(&play, move |ui| ui.play_channel(&id));
                let (c2, shows) = (c.clone(), a["shows"].clone());
                self.pressed(&edit, move |ui| ui.edit_channel(Some(&c2), &shows));
                line(None, &text(c, "name"), &[[text(c, "sub"), text(c, "names")].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · ")], &[play, edit])
            }
            "channel-new" => {
                if list(a).next().is_none() { return Some(wide(&story("Add a show first, then you can make a channel.", "dim", 0))) }
                let (x, shows) = (worded("add", "New channel", "other"), a.clone());
                x.set_halign(gtk::Align::Start);
                self.pressed(&x, move |ui| ui.edit_channel(None, &shows));
                wide(&x)
            }
            "years" => {
                let f = flowing(8);
                for y in list(&a["years"]) {
                    let b = gtk::Button::builder().label(y.to_string()).css_classes(if a["year"] == *y { vec!["chip", "on"] } else { vec!["chip"] }).build();
                    let y = y.clone();
                    self.pressed(&b, move |ui| ui.again(|q| q["year"] = y.clone()));
                    f.append(&b);
                }
                wide(&f)
            }
            "stats" => {
                let f = flowing(14);
                for s in list(a) {
                    let b = column(2);
                    b.set_css_classes(&["stat"]);
                    b.set_size_request(230, -1);
                    b.append(&words(&text(s, "label"), "dim"));
                    b.append(&words(&text(s, "value"), "large"));
                    b.append(&story(&text(s, "sub"), "dim", 2));
                    f.append(&b);
                }
                wide(&f)
            }
            "months" => {
                let b = gtk::Box::builder().spacing(12).homogeneous(true).build();
                for m in list(a) {
                    let c = column(0);
                    let of = m["of"].as_f64().unwrap_or(0.0);
                    c.append(&gtk::Label::builder().label(text(m, "label")).css_classes(["dim"]).vexpand(true).valign(gtk::Align::End).height_request(150 - (of * 130.0) as i32 + 18).yalign(1.0).margin_bottom(4).build());
                    if of > 0.0 { c.append(&gtk::Box::builder().css_classes(["bar"]).height_request(((of * 130.0) as i32).max(3)).halign(gtk::Align::Center).width_request(36).build()) }
                    c.append(&gtk::Separator::new(gtk::Orientation::Horizontal));
                    c.append(&gtk::Label::builder().label(text(m, "name")).css_classes(["dim"]).margin_top(4).build());
                    c.set_tooltip_text(Some(&text(m, "about")));
                    b.append(&c);
                }
                wide(&b)
            }
            "add-cat" => {
                let id = text(a, "id");
                let icon = image(if id == "series" { "shows" } else { &id }, 30);
                let x = button("Choose videos…", if id == "movies" { "play" } else { "other" });
                let (y, cat) = (button("From Telegram…", "other"), a["id"].clone());
                self.pressed(&x, move |ui| ui.pick_videos(&id));
                self.pressed(&y, move |ui| ui.open(json!({ "call": "tvFrom", "cat": cat })));
                line(Some(icon.upcast()), &text(a, "name"), &[text(a, "about")], &[x, y])
            }
            "add-top" => {
                let (go, no) = (button(&text(a, "button"), "play"), button("Cancel", "other"));
                self.pressed(&go, |ui| ui.act(json!({ "call": "tvAddStart" }), |ui| ui.redraw()));
                self.pressed(&no, |ui| ui.act(json!({ "call": "tvAddForget" }), |ui| ui.redraw()));
                let Some(show) = a["show"].as_str().map(str::to_string) else { return Some(line(None, "Ready to add", &["Check the names first: they say where each one goes.".into()], &[go, no])) };
                let x = button("Rename…", "other");
                let name = if show.is_empty() { "No show name yet".to_string() } else { show.clone() };
                self.pressed(&x, move |ui| ui.edit_added(Value::Null, &[("title", "Show name", show.clone())]));
                line(None, &name, &["The show these episodes are from".into()], &[go, x, no])
            }
            "add-item" => {
                let (i, x, no) = (a["item"].clone(), button("Change…", "other"), button("Leave out", "other"));
                let n = |k: &str| i[k].as_i64().map(|n| n.to_string()).unwrap_or_default();
                let fields = if a["cat"] == "movies" { vec![("title", "Title", text(&i, "title")), ("year", "Year", n("year"))] } else { vec![("season", "Season", n("season")), ("episode", "Episode", n("episode"))] };
                let (which, gone) = (i["i"].clone(), i["i"].clone());
                self.pressed(&x, move |ui| ui.edit_added(which.clone(), &fields));
                self.pressed(&no, move |ui| ui.act(json!({ "call": "tvAddLeave", "i": gone }), |ui| ui.redraw()));
                line(None, &text(&i, "what"), &[[text(&i, "file"), text(&i, "subs")].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · "), format!("→ {}", text(&i, "where"))], &[x, no])
            }
            "add-jobs" => {
                let b = gtk::Box::builder().spacing(12).margin_top(14).build();
                let t = words("Adding", "row-title");
                t.set_hexpand(true);
                b.append(&t);
                if a == true { let x = button("Clear finished", "other"); self.pressed(&x, |ui| ui.act(json!({ "call": "tvAddClear" }), |ui| ui.redraw())); b.append(&x) }
                wide(&b)
            }
            "add-job" => {
                let (id, all) = (a["id"].clone(), column(0));
                let mut buttons = vec![];
                let mut add = |words: &str, call: &'static str| { let (x, id) = (button(words, "other"), id.clone()); self.pressed(&x, move |ui| ui.act(json!({ "call": call, "id": id }), |ui| ui.redraw())); buttons.push(x) };
                if a["again"] == true { add("Try again", "tvAddAgain") }
                if a["done"] != true && a["failed"] != true { add("Stop", "tvAddStop") }
                let icon = image(if a["done"] == true { "done" } else if a["failed"] == true { "info" } else { "add" }, 22);
                all.append(&line(Some(icon.upcast()), &text(a, "name"), &[text(a, "words"), text(a, "note")], &buttons));
                if let Some(p) = a["part"].as_f64() { all.append(&wide(&gtk::ProgressBar::builder().fraction(p).css_classes(["far"]).build())) }
                all.upcast()
            }
            "find" => {
                let year = a["year"].as_i64().map(|y| y.to_string()).unwrap_or_default();
                let picture = frame(&a["poster"].as_str().map_or(json!([]), |p| json!([p])), &text(a, "name"), 72, 108, "poster");
                let x = button(if a["now"] == true { "This is it now" } else { "This one" }, if a["now"] == true { "other" } else { "play" });
                x.set_sensitive(a["now"] != true);
                let id = a["id"].clone();
                self.pressed(&x, move |ui| ui.matched(id.clone()));
                line(Some(picture.upcast()), &text(a, "name"), &[year, text(a, "overview")], &[x])
            }
            "find-none" => {
                let x = button("None of these: use the file's own name", "other");
                x.set_halign(gtk::Align::Start);
                self.pressed(&x, |ui| ui.matched(Value::Null));
                wide(&x)
            }
            "profile" => {
                let (p, x) = (&a["who"], button("Edit", "other"));
                let face = gtk::Label::builder().label(letter(&text(p, "name"))).width_request(52).height_request(52).css_classes(["avatar", "middle", &format!("a{}", p["picture"].as_i64().unwrap_or(0) % 8)]).build();
                let age = list(&a["ages"]).find(|g| g["age"] == p["age"]).map(|g| format!("Kids, {}", text(g, "label").to_lowercase())).unwrap_or_default();
                let (p2, ages) = (p.clone(), a["ages"].clone());
                self.pressed(&x, move |ui| if p2["pin"] == true { ui.unlock(&p2, &ages) } else { ui.edit_profile(Some(&p2), &ages, 0) });
                line(Some(face.upcast()), &text(p, "name"), &[[age, if p["pin"] == true { "PIN".into() } else { String::new() }].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · ")], &[x])
            }
            "profile-new" => {
                let (x, ages, n) = (worded("add", "Add a profile", "other"), a["ages"].clone(), a["n"].as_i64().unwrap_or(0));
                x.set_halign(gtk::Align::Start);
                self.pressed(&x, move |ui| ui.edit_profile(None, &ages, n));
                wide(&x)
            }
            _ => return None,
        })
    }

    // ---- sorting -------------------------------------------------------------------------------

    fn sort_batch(self: &Rc<Self>, b: &Value) -> gtk::Widget {
        let all = column(10);
        all.set_css_classes(&["stat"]);
        let top = gtk::Box::builder().spacing(12).build();
        let t = column(2);
        t.set_hexpand(true);
        t.set_valign(gtk::Align::Center);
        t.append(&words(&text(b, "text"), "strong"));
        if let Some(w) = b["stopped"].as_str() { t.append(&story(&format!("Stopped: {w}"), "bad", 3)) }
        if !text(b, "skipped").is_empty() { t.append(&story(&text(b, "skipped"), "dim", 2)) }
        top.append(&t);
        let add = |words: &str, call: &'static str| { let x = button(words, "other"); self.pressed(&x, move |ui| ui.act(json!({ "call": call }), |ui| ui.redraw())); top.append(&x) };
        if b["running"] == true { add("Stop", "tvSortStop") } else {
            let n = b["undo"].as_i64().unwrap_or(0);
            if n > 0 { add(&if n == 1 { "Undo".into() } else { format!("Undo all {n}") }, "tvSortUndo") }
            add("Close", "tvSortClose");
        }
        all.append(&top);
        if b["running"] == true { all.append(&gtk::ProgressBar::builder().fraction(b["done"].as_f64().unwrap_or(0.0) / b["total"].as_f64().unwrap_or(1.0).max(1.0)).css_classes(["far"]).build()) }
        wide(&all)
    }
    fn sort_group(self: &Rc<Self>, g: &Value) -> gtk::Widget {
        let many = list(&g["keys"]).count();
        let to = text(g, "to");
        let mut about = vec![[text(g, "count"), if to.is_empty() { String::new() } else { format!("→ {to}") }].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" ")];
        if let Some(l) = about.first_mut() { for more in [g["via"].as_str().map(|v| format!("Found from {v}")), g["why"].as_str().map(Into::into)].into_iter().flatten() { *l = if l.is_empty() { more } else { format!("{l} · {more}") } } }
        if many == 1 { about.push(text(&g["videos"][0], "name")) }
        let mut buttons = vec![];
        if g["ready"] == true {
            let x = button(&if many > 1 { format!("File all {many} in {to}") } else { format!("File it in {to}") }, "play");
            let keys = g["keys"].clone();
            self.pressed(&x, move |ui| ui.act(json!({ "call": "tvSortFile", "keys": keys }), |ui| ui.redraw()));
            buttons.push(x);
        }
        if g["askSeason"] == true {
            let x = button("Choose season…", "play");
            let g = g.clone();
            self.pressed(&x, move |ui| ui.which_season(&g, Value::Null));
            buttons.push(x);
        }
        let x = button(if to.is_empty() { "Movie, series or anime…" } else { "Something else…" }, "other");
        let h = g.clone();
        self.pressed(&x, move |ui| ui.file_as(&h));
        buttons.push(x);
        let x = button(if many > 1 { "Leave them here" } else { "Leave it here" }, "other");
        let keys = g["keys"].clone();
        self.pressed(&x, move |ui| ui.act(json!({ "call": "tvSortLeave", "keys": keys }), |ui| ui.redraw()));
        buttons.push(x);
        for x in &buttons { x.set_sensitive(g["busy"] != true) }
        let poster = g["poster"].as_str().map(|p| frame(&json!([p]), "", 64, 96, "poster").upcast());
        let icon = || { let i = image(if g["show"] == true { "shows" } else { "movies" }, 28); i.set_size_request(64, 96); i.set_css_classes(&["frame", "poster", "dim"]); i.upcast() };
        let all = column(0);
        all.append(&line(Some(poster.unwrap_or_else(icon)), &text(g, "title"), &about, &buttons));
        let failed = list(&g["videos"]).filter_map(|v| Some(format!("{}: {}", text(v, "name"), v["failed"].as_str()?))).collect::<Vec<_>>();
        for f in failed { all.append(&wide(&story(&f, "bad", 3))) }
        if many > 1 {
            let inside = column(4);
            for v in list(&g["videos"]) { inside.append(&story(&format!("{} · {}", text(v, "guess"), text(v, "name")), "dim", 1)) }
            let e = gtk::Expander::builder().label("Show episodes").child(&inside).build();
            all.append(&wide(&e));
        }
        all.upcast()
    }
    fn file_as(self: &Rc<Self>, g: &Value) {
        let many = list(&g["keys"]).count();
        let d = adw::AlertDialog::new(Some(&if many == 1 { "What is it?".into() } else { format!("File {many} videos as…") }), if many == 1 { g["videos"][0]["name"].as_str() } else { None });
        d.add_responses(&[("movies", "Movies"), ("series", "TV Series"), ("anime", "Anime"), ("cancel", "Cancel")]);
        d.set_close_response("cancel");
        let (me, g) = (Rc::downgrade(self), g.clone());
        d.connect_response(None, move |_, to| {
            let Some(ui) = me.upgrade().filter(|_| to != "cancel") else { return };
            if to != "movies" && g["askSeason"] == true { return ui.which_season(&g, to.into()) }
            ui.act(json!({ "call": "tvSortFile", "keys": g["keys"], "cat": to }), |ui| ui.redraw());
        });
        d.present(Some(&self.window));
    }
    fn which_season(self: &Rc<Self>, g: &Value, cat: Value) {
        let (ui, g) = (self.clone(), g.clone());
        glib::spawn_future_local(async move {
            let all = match ask(json!({ "call": "tvSeasons", "tmdb": g["tmdb"] })).await { Ok(a) => a, Err(p) => return ui.trouble(p) };
            let (d, inside, _) = sheet(&match g["part"].as_str() { Some(p) => format!("Which season is “{p}”?"), None => "Which season?".into() });
            let rows = adw::PreferencesGroup::new();
            for s in list(&all) {
                let r = adw::ActionRow::builder().title(glib::markup_escape_text(&text(s, "name"))).subtitle(text(s, "sub")).activatable(true).build();
                let (me, d, what) = (Rc::downgrade(&ui), d.downgrade(), json!({ "call": "tvSortFile", "keys": g["keys"], "cat": cat, "season": s["n"] }));
                r.connect_activated(move |_| { if let Some(d) = d.upgrade() { d.close(); } if let Some(ui) = me.upgrade() { ui.act(what.clone(), |ui| ui.redraw()) } });
                rows.add(&r);
            }
            inside.append(&rows);
            d.present(Some(&ui.window));
        });
    }

    // ---- channels ------------------------------------------------------------------------------

    pub fn play_channel(self: &Rc<Self>, id: &str) {
        let (ui, id) = (self.clone(), id.to_string());
        glib::spawn_future_local(async move {
            match ask(json!({ "call": "tvChannelNext", "id": id })).await { Ok(a) => ui.play_on(a["id"].as_str(), &text(&a, "key"), true, Some(&id), None, false), Err(p) => ui.trouble(p) }
        });
    }
    fn edit_channel(self: &Rc<Self>, c: Option<&Value>, shows: &Value) {
        let (d, inside, _) = sheet(if c.is_some() { "Edit channel" } else { "New channel" });
        let on: Rc<RefCell<Vec<String>>> = Rc::new(RefCell::new(c.map(|c| list(&c["shows"]).filter_map(|s| s.as_str().map(Into::into)).collect()).unwrap_or_default()));
        let save = button("Save", "suggested-action");
        let name = adw::EntryRow::builder().title("Name (optional)").build();
        let own = adw::PreferencesGroup::new();
        own.add(&name);
        inside.append(&own);
        let all = adw::PreferencesGroup::builder().title("Its shows").build();
        // The ones already in it first.
        let was = on.borrow().clone();
        let has = |s: &&Value| was.contains(&text(s, "show"));
        for s in list(shows).filter(has).chain(list(shows).filter(|s| !has(s))) {
            let check = gtk::CheckButton::builder().active(has(&s)).valign(gtk::Align::Center).build();
            let r = adw::ActionRow::builder().title(glib::markup_escape_text(&text(s, "name"))).subtitle(text(s, "episodes")).activatable_widget(&check).build();
            r.add_prefix(&check);
            let (on, key, save) = (on.clone(), text(s, "show"), save.clone());
            check.connect_toggled(move |c| { let mut l = on.borrow_mut(); l.retain(|x| *x != key); if c.is_active() { l.push(key.clone()) } save.set_sensitive(!l.is_empty()) });
            all.add(&r);
        }
        inside.append(&all);
        save.set_sensitive(!was.is_empty());
        if let Some(c) = c { name.set_text(&text(c, "name")) }
        let (id, had) = (c.map_or(Value::Null, |c| c["id"].clone()), c.filter(|c| c["made"] == true).map(|c| text(c, "name")));
        let (d2, on2, id2) = (d.downgrade(), on.clone(), id.clone());
        self.pressed(&save, move |ui| {
            // Named after its shows, until it's given a name of its own.
            let own = name.text().trim().to_string();
            let made = had.as_deref() == Some(own.as_str());
            let (named, d) = (if made { String::new() } else { own }, d2.clone());
            ui.act(json!({ "call": "tvChannelSave", "id": id2, "name": named, "shows": *on2.borrow() }), move |ui| { if let Some(d) = d.upgrade() { d.close(); } ui.redraw() });
        });
        let low = gtk::Box::builder().spacing(10).halign(gtk::Align::End).build();
        if c.is_some() {
            let x = button("Delete channel", "destructive-action");
            let d = d.downgrade();
            self.pressed(&x, move |ui| { let d = d.clone(); ui.act(json!({ "call": "tvChannelDelete", "id": id }), move |ui| { if let Some(d) = d.upgrade() { d.close(); } ui.redraw() }) });
            low.append(&x);
        }
        low.append(&save);
        inside.append(&low);
        d.present(Some(&self.window));
    }

    // ---- adding videos -------------------------------------------------------------------------

    fn pick_videos(self: &Rc<Self>, cat: &str) {
        let (me, cat) = (Rc::downgrade(self), cat.to_string());
        let chosen = move |paths: Vec<std::path::PathBuf>| {
            let Some(ui) = me.upgrade().filter(|_| !paths.is_empty()) else { return };
            let files: Vec<Value> = paths.iter().map(|p| json!({ "name": p.file_name().map(|n| n.to_string_lossy()), "path": p })).collect();
            ui.act(json!({ "call": "tvAddPick", "cat": cat, "files": files }), |ui| ui.redraw());
        };
        // For trying it without anyone to pick.
        if let Some(p) = std::env::var_os("NIMBUSTV_PICK").filter(|_| self.demo) { return chosen(std::env::split_paths(&p).collect()) }
        let kinds = gtk::FileFilter::new();
        kinds.set_name(Some("Videos and subtitles"));
        kinds.add_mime_type("video/*");
        for e in ["mkv", "mp4", "m4v", "webm", "mov", "avi", "wmv", "flv", "ts", "m2ts", "mpg", "mpeg", "3gp", "srt", "vtt", "ass", "ssa"] { kinds.add_suffix(e) }
        let all = gtk::gio::ListStore::new::<gtk::FileFilter>();
        all.append(&kinds);
        let d = gtk::FileDialog::builder().title("Choose videos").accept_label("Choose").modal(true).filters(&all).build();
        d.open_multiple(Some(&self.window), gtk::gio::Cancellable::NONE, move |r| if let Ok(l) = r { chosen(l.iter::<gtk::gio::File>().flatten().filter_map(|f| f.path()).collect()) });
    }
    /// `i`: which video, or null for the show. `fields`: their names, what they're called, and what they are.
    fn edit_added(self: &Rc<Self>, i: Value, fields: &[(&'static str, &str, String)]) {
        let d = adw::AlertDialog::new(Some(if i.is_null() { "What's the show called?" } else { "What is it?" }), None);
        let all = adw::PreferencesGroup::new();
        let mut rows = vec![];
        for (key, name, was) in fields {
            let r = adw::EntryRow::builder().title(*name).text(was).activates_default(true).build();
            if *key != "title" { r.set_input_purpose(gtk::InputPurpose::Digits) }
            all.add(&r);
            rows.push((*key, r));
        }
        d.set_extra_child(Some(&all));
        d.add_responses(&[("cancel", "Cancel"), ("ok", "Save")]);
        d.set_response_appearance("ok", adw::ResponseAppearance::Suggested);
        d.set_default_response(Some("ok"));
        d.set_close_response("cancel");
        let (me, first) = (Rc::downgrade(self), rows[0].1.clone());
        d.connect_response(Some("ok"), move |_, _| {
            let Some(ui) = me.upgrade() else { return };
            let set: serde_json::Map<String, Value> = rows.iter().map(|(k, r)| (k.to_string(), if *k == "title" { r.text().trim().into() } else { json!(r.text().trim().parse::<i64>().ok()) })).collect();
            ui.act(json!({ "call": "tvAddEdit", "i": i, "set": set }), |ui| ui.redraw());
        });
        d.present(Some(&self.window));
        first.grab_focus();
    }

    // ---- the right info ------------------------------------------------------------------------

    fn matched(self: &Rc<Self>, tmdb: Value) {
        let Some(id) = self.pages.borrow().last().map(|p| p.call.borrow()["id"].clone()) else { return };
        self.act(json!({ "call": "tvMatch", "id": id, "tmdb": tmdb }), |ui| ui.back());
    }

    // ---- profiles ------------------------------------------------------------------------------

    /// A locked one asks for its PIN before it's changed.
    fn unlock(self: &Rc<Self>, p: &Value, ages: &Value) {
        let (p2, ages) = (p.clone(), ages.clone());
        self.pin_of(&format!("{}'s PIN, to change the profile", text(p, "name")), "Go on", move |ui, pin| {
            let (p, ages) = (p2.clone(), ages.clone());
            ui.act(json!({ "call": "tvPin", "id": p["id"], "pin": pin }), move |ui| ui.edit_profile(Some(&p), &ages, 0));
        });
    }
    fn edit_profile(self: &Rc<Self>, p: Option<&Value>, ages: &Value, n: i64) {
        let (d, inside, _) = sheet(if p.is_some() { "Edit profile" } else { "Add a profile" });
        let picture = Rc::new(Cell::new(p.map_or(n % 8, |p| p["picture"].as_i64().unwrap_or(0) % 8)));
        let name = adw::EntryRow::builder().title("Name").text(p.map(|p| text(p, "name")).unwrap_or_default()).build();
        let g = adw::PreferencesGroup::new();
        g.add(&name);
        inside.append(&g);
        let faces = flowing(8);
        let mut first: Option<gtk::ToggleButton> = None;
        for i in 0..8 {
            let b = gtk::ToggleButton::builder().child(&gtk::Label::builder().label(p.map_or("A".into(), |p| letter(&text(p, "name")))).width_request(38).height_request(38).css_classes(["avatar", "middle", &format!("a{i}")]).build()).css_classes(["pick"]).tooltip_text(format!("Picture {}", i + 1)).build();
            match &first { Some(f) => b.set_group(Some(f)), None => first = Some(b.clone()) }
            b.set_active(i == picture.get());
            let to = picture.clone();
            b.connect_toggled(move |b| if b.is_active() { to.set(i) });
            faces.append(&b);
        }
        let f = adw::PreferencesGroup::builder().title("Picture").build();
        f.add(&faces);
        inside.append(&f);
        let main = p.is_some_and(|p| p["first"] == true);
        let kid = adw::SwitchRow::builder().title("Kids profile").subtitle("Only movies and shows rated for children, and no settings").active(p.is_some_and(|p| p["kid"] == true)).build();
        let years: Vec<Value> = list(ages).cloned().collect();
        let labels: Vec<String> = years.iter().map(|a| text(a, "label")).collect();
        let at = years.iter().position(|a| p.is_some_and(|p| a["age"] == p["age"])).or_else(|| years.iter().position(|a| a["age"] == 10)).unwrap_or(0);
        let age = adw::ComboRow::builder().title("Rated for ages").model(&gtk::StringList::new(&labels.iter().map(String::as_str).collect::<Vec<_>>())).selected(at as u32).build();
        let say = { let years = years.clone(); move |r: &adw::ComboRow| if let Some(a) = years.get(r.selected() as usize) { r.set_subtitle(&text(a, "rated")) } };
        say(&age);
        age.connect_selected_notify(say);
        kid.bind_property("active", &age, "visible").sync_create().build();
        if !main {
            let g = adw::PreferencesGroup::new();
            g.add(&kid);
            g.add(&age);
            inside.append(&g);
        }
        let had = p.is_some_and(|p| p["pin"] == true);
        let lock = adw::PreferencesGroup::builder().title("PIN lock").description("Asks for 4 digits before this profile opens. It keeps others in your home out of it; it isn't a password.").build();
        let pin = adw::PasswordEntryRow::builder().title(if had { "New PIN (empty: stays as it is)" } else { "4 digits (empty: no PIN)" }).build();
        lock.add(&pin);
        let off = adw::SwitchRow::builder().title("Remove the PIN").build();
        if had { lock.add(&off) }
        inside.append(&lock);
        let save = button(if p.is_some() { "Save" } else { "Add" }, "suggested-action");
        let id = p.map_or(Value::Null, |p| p["id"].clone());
        let (d2, id2) = (d.downgrade(), id.clone());
        self.pressed(&save, move |ui| {
            let digits = pin.text().to_string();
            let mut ask = json!({ "call": "tvProfileSave", "id": id2, "name": name.text().as_str(), "avatar": picture.get() });
            if !main { ask["kid"] = kid.is_active().into(); ask["age"] = years.get(age.selected() as usize).map_or(Value::Null, |a| a["age"].clone()) }
            if off.is_active() { ask["pin"] = "".into() } else if !digits.is_empty() { ask["pin"] = digits.into() }
            let d = d2.clone();
            ui.act(ask, move |ui| { if let Some(d) = d.upgrade() { d.close(); } ui.redraw() });
        });
        let low = gtk::Box::builder().spacing(10).halign(gtk::Align::End).build();
        if p.is_some() && !main {
            let x = button("Delete profile", "destructive-action");
            let (d, who) = (d.downgrade(), p.map(|p| text(p, "name")).unwrap_or_default());
            self.pressed(&x, move |ui| {
                let (d, id) = (d.clone(), id.clone());
                ui.sure(&format!("Delete {who}?"), "Their Continue watching and watched marks go with it, on every device.", "Delete", move |ui| { let d = d.clone(); ui.act(json!({ "call": "tvProfileDelete", "id": id }), move |ui| { if let Some(d) = d.upgrade() { d.close(); } ui.redraw() }) });
            });
            low.append(&x);
        }
        low.append(&save);
        inside.append(&low);
        d.present(Some(&self.window));
    }
}
