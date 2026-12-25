//! What's on each page. The engine says what there is to show; a page is parts below each other, and only the parts that changed
//! are made again, so nothing jumps while the rest comes in.
use crate::cards::{face, frame, look, person, sideways, star};
use crate::engine::{ask, text};
use crate::style::{flowing, image, round, story, words, worded};
use crate::window::Ui;
use adw::prelude::*;
use gtk::{gio, glib};
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::time::Duration;

pub struct Page {
    pub root: gtk::Box,
    /// What the engine is asked for this page.
    pub call: RefCell<Value>,
    scroll: gtk::ScrolledWindow,
    pub column: gtk::Box,
    parts: RefCell<Vec<(String, Value, gtk::Widget)>>,
    /// A long list of titles, of which only those on the screen are made.
    grid: Option<(gtk::GridView, gio::ListStore, gtk::Stack)>,
    pub entry: Option<gtk::SearchEntry>,
    /// Its picture goes up under the bar.
    pub under: Cell<bool>,
    turn: Cell<u32>,
    fresh: Cell<bool>,
    /// There was nothing to press yet for the keyboard: what comes later gets it.
    adrift: Cell<bool>,
    /// The card its picture came from: it goes back there.
    pub card: RefCell<glib::WeakRef<gtk::Overlay>>,
    /// What had the keyboard when another page came over it, and how far down it was.
    left: RefCell<(glib::WeakRef<gtk::Widget>, f64)>,
}

fn column(space: i32) -> gtk::Box {
    gtk::Box::builder().orientation(gtk::Orientation::Vertical).spacing(space).build()
}
fn line(space: i32) -> gtk::Box {
    gtk::Box::builder().spacing(space).build()
}
fn list(v: &Value) -> impl Iterator<Item = &Value> {
    v.as_array().into_iter().flatten()
}
/// What a page is when there's nothing on it.
fn nothing(icon: &str, title: &str, about: &str) -> gtk::Widget {
    let b = column(10);
    b.set_valign(gtk::Align::Center);
    b.set_margin_top(150);
    let i = image(icon, 72);
    i.add_css_class("dim");
    b.append(&i);
    b.append(&gtk::Label::builder().label(title).css_classes(["row-title"]).build());
    b.append(&gtk::Label::builder().label(about).css_classes(["dim"]).wrap(true).max_width_chars(60).justify(gtk::Justification::Center).build());
    b.upcast()
}

impl Page {
    pub fn new(ui: &Rc<Ui>, call: Value) -> Rc<Page> {
        let kind = text(&call, "call");
        let under = matches!(kind.as_str(), "tvHome" | "tvTitle");
        let root = column(0);
        let mut entry = None;
        if !under {
            root.set_margin_top(56);
        }
        if matches!(kind.as_str(), "tvSearch" | "tvFind") {
            let e = gtk::SearchEntry::builder().text(text(&call, "query")).placeholder_text(if kind == "tvFind" { "The movie's or show's name" } else { "Movies, shows, episodes, people, genres" }).hexpand(true).search_delay(180).build();
            root.append(&adw::Clamp::builder().maximum_size(720).child(&e).margin_top(16).margin_bottom(8).margin_start(24).margin_end(24).build());
            entry = Some(e);
        }
        let inside = column(0);
        inside.set_margin_bottom(48);
        let scroll = gtk::ScrolledWindow::builder().focusable(false).hscrollbar_policy(gtk::PolicyType::Never).vexpand(true).build();
        let is_grid = matches!(kind.as_str(), "tvBrowse" | "tvSource" | "tvMyListPage");
        let mut grid = None;
        if is_grid {
            let head = column(0);
            root.append(&head);
            let store = gio::ListStore::new::<glib::BoxedAnyObject>();
            let make = gtk::SignalListItemFactory::new();
            let me = Rc::downgrade(ui);
            make.connect_bind(move |_, i| {
                let Some(i) = i.downcast_ref::<gtk::ListItem>() else { return };
                let Some(c) = i.item().and_downcast::<glib::BoxedAnyObject>() else { return };
                let c = c.borrow::<Value>();
                let f = face(&c, false);
                let press = gtk::GestureClick::builder().button(3).build();
                let (me, card, at) = (me.clone(), c.clone(), f.downgrade());
                press.connect_pressed(move |_, _, _, _| if let (Some(ui), Some(f)) = (me.upgrade(), at.upgrade()) { ui.card_menu(&card, f.upcast_ref()) });
                f.add_controller(press);
                i.set_child(Some(&f));
                i.set_accessible_label(&format!("{}, {}", text(&c, "name"), text(&c, "sub")));
            });
            make.connect_unbind(|_, i| if let Some(i) = i.downcast_ref::<gtk::ListItem>() { i.set_child(gtk::Widget::NONE) });
            let g = gtk::GridView::builder().model(&gtk::NoSelection::new(Some(store.clone()))).factory(&make).max_columns(10).single_click_activate(true).build();
            let (me, s) = (Rc::downgrade(ui), store.clone());
            g.connect_activate(move |g, n| if let (Some(ui), Some(c)) = (me.upgrade(), s.item(n).and_downcast::<glib::BoxedAnyObject>()) { let c = c.borrow::<Value>().clone(); ui.lifts(g.focus_child().and_then(|x| x.first_child()).and_downcast(), &c); ui.chosen(&c) });
            scroll.set_child(Some(&g));
            let stack = gtk::Stack::builder().vexpand(true).build();
            stack.add_named(&scroll, Some("grid"));
            stack.add_named(&inside, Some("empty"));
            root.append(&stack);
            grid = Some((g, store, stack));
            // The parts of a grid's page are its head: what's above the titles.
            let page = Rc::new(Page { root, call: RefCell::new(call), scroll, column: head, parts: RefCell::default(), grid, entry, under: Cell::new(false), turn: Cell::new(0), fresh: Cell::new(true), adrift: Cell::new(false), card: RefCell::default(), left: RefCell::default() });
            page.follow(ui);
            return page;
        }
        scroll.set_child(Some(&inside));
        root.append(&scroll);
        let page = Rc::new(Page { root, call: RefCell::new(call), scroll, column: inside, parts: RefCell::default(), grid, entry, under: Cell::new(under), turn: Cell::new(0), fresh: Cell::new(true), adrift: Cell::new(false), card: RefCell::default(), left: RefCell::default() });
        page.follow(ui);
        page
    }
    fn follow(self: &Rc<Self>, ui: &Rc<Ui>) {
        let (me, page) = (Rc::downgrade(ui), Rc::downgrade(self));
        self.scroll.vadjustment().connect_value_changed(move |_| {
            look();
            if let (Some(ui), Some(p)) = (me.upgrade(), page.upgrade()) { ui.cover(&p) }
        });
        self.scroll.vadjustment().connect_changed(|_| look());
        // Up and down go to the next line, also where nothing is right above or below: a remote would skip it otherwise.
        let keys = gtk::EventControllerKey::new();
        let page = Rc::downgrade(self);
        keys.connect_key_pressed(move |_, key, _, state| {
            let down = key == gtk::gdk::Key::Down;
            let Some(p) = page.upgrade().filter(|p| p.grid.is_none() && state.is_empty() && (down || key == gtk::gdk::Key::Up)) else { return glib::Propagation::Proceed };
            if p.step(down) { glib::Propagation::Stop } else { glib::Propagation::Proceed }
        });
        self.column.add_controller(keys);
        if let Some(e) = &self.entry {
            let (me, page) = (Rc::downgrade(ui), Rc::downgrade(self));
            e.connect_search_changed(move |e| if let (Some(ui), Some(p)) = (me.upgrade(), page.upgrade()) {
                p.call.borrow_mut()["query"] = e.text().as_str().into();
                ui.fill(&p);
            });
            let me = Rc::downgrade(ui);
            e.connect_stop_search(move |_| if let Some(ui) = me.upgrade() { ui.back() });
        }
    }
    fn step(&self, down: bool) -> bool {
        let way = if down { gtk::DirectionType::Down } else { gtk::DirectionType::Up };
        let parts: Vec<gtk::Widget> = self.parts.borrow().iter().map(|p| p.2.clone()).collect();
        let Some(at) = parts.iter().position(|w| w.focus_child().is_some() || w.has_focus()) else { return false };
        if parts[at].child_focus(way) { return true }
        let next: Vec<&gtk::Widget> = if down { parts[at + 1..].iter().collect() } else { parts[..at].iter().rev().collect() };
        next.into_iter().any(|w| w.child_focus(way) || w.child_focus(gtk::DirectionType::TabForward))
    }
    pub fn scrolled(&self) -> f64 {
        self.scroll.vadjustment().value()
    }
    pub fn to_top(&self) {
        self.scroll.vadjustment().set_value(0.0);
    }
    pub fn shows_something(&self) -> bool {
        self.parts.borrow().len() > 1 || self.grid.is_some()
    }
    /// Another page comes over it.
    pub fn leaves(&self, focus: Option<gtk::Widget>) {
        let w = glib::WeakRef::new();
        w.set(focus.filter(|w| w.is_ancestor(&self.root)).as_ref());
        *self.left.borrow_mut() = (w, self.scrolled());
    }
    /// It's on screen again: as it was.
    pub fn returns(&self) {
        let (w, at) = self.left.take();
        match w.upgrade().filter(|w| w.is_ancestor(&self.root)) {
            Some(w) => { w.grab_focus(); self.scroll.vadjustment().set_value(at) }
            None => self.focus(),
        }
    }
    pub fn focus(&self) {
        if let Some(e) = &self.entry { e.grab_focus(); } else if let Some((g, _, _)) = self.grid.as_ref().filter(|g| g.1.n_items() > 0) { g.grab_focus(); } else if let Some(w) = ["title play", "hero play"].iter().find_map(|n| named(self.column.upcast_ref(), n)) { w.grab_focus(); } else if self.root.focus_child().is_none() { self.root.child_focus(gtk::DirectionType::TabForward); }
    }
    /// What's below the top comes in one after the other, once.
    fn arrives(&self) {
        let all: Vec<gtk::Widget> = self.parts.borrow().iter().skip(1).take(6).map(|p| p.2.clone()).collect();
        for (n, w) in all.iter().enumerate() { w.add_css_class("arrives"); w.add_css_class(&format!("n{n}")) }
        glib::timeout_add_local_once(Duration::from_millis(700), move || for (n, w) in all.iter().enumerate() { w.remove_css_class("arrives"); w.remove_css_class(&format!("n{n}")) });
    }
    /// Shows these parts: the same ones stay as they are.
    fn show(&self, ui: &Rc<Ui>, parts: Vec<(String, Value)>) {
        let had = gtk::prelude::RootExt::focus(&ui.window).filter(|w| w.is_ancestor(&self.column)).map(|w| w.widget_name());
        let kept = self.scrolled();
        let mut old = self.parts.take();
        let mut new: Vec<(String, Value, gtk::Widget)> = vec![];
        for (id, data) in parts {
            let w = match old.iter().position(|o| o.0 == id && o.1 == data) {
                Some(i) => old.remove(i).2,
                None => ui.part(&id, &data),
            };
            new.push((id, data, w));
        }
        let lost = old.iter().any(|o| gtk::prelude::RootExt::focus(&ui.window).is_some_and(|f| f.is_ancestor(&o.2)));
        for o in &old { self.column.remove(&o.2) }
        let mut before: Option<gtk::Widget> = None;
        for (_, _, w) in &new {
            if w.parent().is_none() { self.column.insert_child_after(w, before.as_ref()) } else { self.column.reorder_child_after(w, before.as_ref()) }
            before = Some(w.clone());
        }
        *self.parts.borrow_mut() = new;
        if let Some(name) = had.filter(|_| lost) {
            match named(self.column.upcast_ref(), &name) {
                Some(w) => { w.grab_focus(); }
                // It's gone: on to the first thing there is now. Without any, not even Escape would arrive.
                None => { self.root.set_focus_child(gtk::Widget::NONE); self.focus() }
            }
            // The page stays where it was.
            let (at, bar) = (kept, self.scroll.vadjustment());
            glib::idle_add_local_once(move || bar.set_value(at));
        }
        look();
    }
}
/// The part of the page with this name, to go on from where the person was.
pub fn named(from: &gtk::Widget, name: &str) -> Option<gtk::Widget> {
    if from.widget_name() == name { return Some(from.clone()) }
    let mut c = from.first_child();
    while let Some(w) = c {
        if let Some(x) = named(&w, name) { return Some(x) }
        c = w.next_sibling();
    }
    None
}

impl Ui {
    /// Asks what's on this page now, and shows it.
    pub fn fill(self: &Rc<Self>, page: &Rc<Page>) {
        page.turn.set(page.turn.get() + 1);
        let (turn, ui, page) = (page.turn.get(), self.clone(), page.clone());
        let call = page.call.borrow().clone();
        // Something to look at while a page that takes long is on its way.
        if page.fresh.get() {
            let p = page.clone();
            let ui = ui.clone();
            glib::timeout_add_local_once(Duration::from_millis(250), move || if p.fresh.get() && p.parts.borrow().is_empty() { p.show(&ui, vec![("wait".into(), Value::Null)]) });
        }
        glib::spawn_future_local(async move {
            let r = ask(call.clone()).await;
            if page.turn.get() != turn { return }
            let a = match r {
                Ok(a) => a,
                Err(p) if p.signed_out => return ui.trouble(p),
                Err(p) => { page.fresh.set(false); return page.show(&ui, vec![("failed".into(), json!({ "text": p.text }))]) }
            };
            let first = page.fresh.replace(false);
            let kind = text(&call, "call");
            if ui.pages.borrow().last().is_some_and(|p| Rc::ptr_eq(p, &page)) {
                let name = a["name"].as_str().unwrap_or(match kind.as_str() { "tvHome" => "Home", "tvSearch" => "Search", "tvSettings" => "Settings", "tvCollections" => "Collections", "tvUpcoming" => "New & coming up", "tvSort" => "Sort downloads", "tvAddPage" => "Add movies & shows", "tvChannels" => "Channels", "tvProfiles" => "Profiles", _ => "Nimbus TV" });
                ui.window.set_title(Some(name));
            }
            if page.grid.is_some() { ui.grid(&page, &kind, &a) } else {
                if kind == "tvHome" { page.under.set(a["hero"].is_object()) }
                page.show(&ui, parts(&kind, &a));
                if first && kind == "tvTitle" { ui.lands(&page) }
                if first { page.arrives() }
            }
            page.root.set_margin_top(if page.under.get() { 0 } else { 56 });
            ui.cover(&page);
            // A button that went away or can't be pressed takes the keyboard with it, and not even Escape arrives then.
            let nowhere = gtk::prelude::RootExt::focus(&ui.window).is_none_or(|w| w.root().is_none()) && ui.at("app") && ui.pages.borrow().last().is_some_and(|p| Rc::ptr_eq(p, &page));
            if nowhere { page.root.set_focus_child(gtk::Widget::NONE); page.focus() }
            // A remote or keyboard starts at the first thing there is to do.
            if first || page.adrift.get() {
                page.adrift.set(false);
                page.focus();
                // And stays there once the page before it has faded away.
                glib::timeout_future(std::time::Duration::from_millis(280)).await;
                let there = gtk::prelude::RootExt::focus(&ui.window).is_some_and(|w| w.is_ancestor(&page.root) && w.is_mapped());
                if !there && page.root.is_mapped() && ui.at("app") { page.root.set_focus_child(gtk::Widget::NONE); page.focus() }
                page.adrift.set(!gtk::prelude::RootExt::focus(&ui.window).is_some_and(|w| w.is_ancestor(&page.root)));
            }
        });
    }
    /// The answer comes from the page's own question, and a part of it was changed.
    pub fn again(self: &Rc<Self>, change: impl FnOnce(&mut Value)) {
        if self.film.side.there() { return self.side_again(change) }
        let Some(p) = self.pages.borrow().last().cloned() else { return };
        change(&mut p.call.borrow_mut());
        self.fill(&p);
    }

    fn grid(self: &Rc<Self>, page: &Rc<Page>, kind: &str, a: &Value) {
        let Some((_, store, stack)) = &page.grid else { return };
        let new: Vec<&Value> = list(&a["cards"]).collect();
        let same = |n: u32, c: &Value| store.item(n).and_downcast::<glib::BoxedAnyObject>().is_some_and(|o| *o.borrow::<Value>() == *c);
        let from = new.iter().enumerate().take_while(|(n, c)| same(*n as u32, c)).count();
        let end = new.iter().rev().zip((0..store.n_items()).rev()).take_while(|(c, n)| *n as usize >= from && same(*n, c)).count().min(new.len() - from);
        let fresh: Vec<glib::BoxedAnyObject> = new[from..new.len() - end].iter().map(|c| glib::BoxedAnyObject::new((*c).clone())).collect();
        store.splice(from as u32, store.n_items() - from as u32 - end as u32, &fresh);
        let mut head = a.clone();
        head.as_object_mut().map(|o| o.remove("cards"));
        head["call"] = page.call.borrow().clone();
        page.show(self, vec![(format!("head {kind}"), head)]);
        let empty = new.is_empty();
        if empty {
            let inside = stack.child_by_name("empty").and_downcast::<gtk::Box>();
            if let Some(b) = inside {
                while let Some(c) = b.first_child() { b.remove(&c) }
                let filtered = a["filters"].as_i64().unwrap_or(0) > 0;
                b.append(&if filtered { nothing("filter", "Nothing fits these filters", "Take one off to see more.") } else { nothing(match page.call.borrow()["cat"].as_str() { Some("movies") => "movies", Some("series") => "shows", Some("anime") => "anime", _ => "list" }, a["empty"]["title"].as_str().unwrap_or("Nothing here"), a["empty"]["text"].as_str().unwrap_or_default()) });
                if let (Some(name), Some(x), false) = (a["empty"]["add"].as_str(), b.last_child().and_downcast::<gtk::Box>(), filtered) { self.adds(name, &x) }
            }
        }
        stack.set_visible_child_name(if empty { "empty" } else { "grid" });
    }

    fn adds(self: &Rc<Self>, name: &str, to: &gtk::Box) {
        let b = gtk::Button::builder().label(name).css_classes(["play"]).halign(gtk::Align::Center).margin_top(12).build();
        self.pressed(&b, |ui| ui.open(json!({ "call": "tvAddPage" })));
        to.append(&b);
    }
    /// One part of a page.
    pub fn part(self: &Rc<Self>, id: &str, a: &Value) -> gtk::Widget {
        match id.split(' ').next().unwrap_or_default() {
            "wait" => gtk::Spinner::builder().spinning(true).width_request(36).height_request(36).halign(gtk::Align::Center).margin_top(260).build().upcast(),
            "failed" => {
                let w = nothing("info", "That didn't work", &text(a, "text"));
                let b = gtk::Button::builder().label("Try again").css_classes(["other"]).halign(gtk::Align::Center).margin_top(12).build();
                self.pressed(&b, |ui| { ui.refresh(); ui.again(|_| ()) });
                if let Some(x) = w.downcast_ref::<gtk::Box>() { x.append(&b) }
                w
            }
            "nothing" => {
                let w = nothing(a["icon"].as_str().unwrap_or("info"), &text(a, "title"), &text(a, "text"));
                if let (Some(name), Some(x)) = (a["add"].as_str(), w.downcast_ref::<gtk::Box>()) {
                    self.adds(name, x);
                }
                w
            }
            "hero" => self.hero(a),
            "note" => {
                let b = worded("sort", &text(a, "text"), "note");
                if let Some(x) = b.child().and_downcast::<gtk::Box>() { x.append(&crate::style::relay(18)) }
                b.set_halign(gtk::Align::Start);
                b.set_margin_start(48);
                b.set_margin_top(10);
                let to = a["to"].clone();
                self.pressed(&b, move |ui| ui.open(to.clone()));
                b.upcast()
            }
            "row" => self.row(a),
            "title" => {
                let l = words(a.as_str().unwrap_or_default(), "row-title");
                l.set_margin_start(48);
                l.set_margin_top(18);
                l.set_margin_bottom(6);
                l.upcast()
            }
            "cards" => self.cards(a),
            "chips" => self.chips(a),
            "people" => {
                let b = line(8);
                b.set_margin_start(40);
                b.set_margin_end(40);
                b.set_margin_top(10);
                for c in list(a) {
                    let x = gtk::Button::builder().child(&person(c)).css_classes(["episode"]).build();
                    x.set_widget_name(&format!("person {}", c["id"]));
                    let to = json!({ "call": "tvPerson", "id": c["id"] });
                    self.pressed(&x, move |ui| ui.open(to.clone()));
                    b.append(&x);
                }
                sideways(&b).upcast()
            }
            "about" => self.about_person(a),
            "head" => self.grid_head(a),
            "top" => self.title_top(a),
            "seasons" => self.seasons(a),
            "pills" => self.pills(a),
            "episodes" => self.episodes(a),
            "file" => {
                let b = column(2);
                b.set_margin_start(48);
                b.set_margin_top(18);
                b.append(&words("File", "row-title"));
                b.append(&story(a.as_str().unwrap_or_default(), "dim", 0));
                b.upcast()
            }
            "settings" => self.settings(a),
            _ => self.more_part(id, a).or_else(|| self.plain_part(id, a)).unwrap_or_else(|| column(0).upcast()),
        }
    }

    fn hero(self: &Rc<Self>, h: &Value) -> gtk::Widget {
        let high = (self.window.height() * 62 / 100).clamp(380, 640);
        let f = frame(&h["pictures"], &text(h, "name"), 1, high, "back");
        f.remove_css_class("frame");
        // As wide as the window; the picture is read big enough for most.
        f.add_overlay(&gtk::Box::builder().css_classes(["hero-shade"]).can_target(false).build());
        let b = column(10);
        b.set_halign(gtk::Align::Start);
        b.set_valign(gtk::Align::End);
        b.set_margin_start(48);
        b.set_margin_end(48);
        b.set_margin_bottom(28);
        b.append(&words(&text(h, "kicker"), "kicker"));
        let name = text(h, "name");
        let big = story(&name, "huge", 2);
        if name.chars().count() > 24 { big.add_css_class("long") }
        b.append(&big);
        b.append(&words(&text(h, "line"), "facts"));
        if let Some(o) = h["overview"].as_str() {
            let l = story(o, "story", 3);
            l.set_max_width_chars(62);
            b.append(&l);
        }
        let act = line(12);
        act.set_margin_top(8);
        let play = worded("play", h["play"]["label"].as_str().unwrap_or("Play"), "play");
        play.set_widget_name("hero play");
        let (id, key, start) = (text(h, "id"), text(&h["play"], "key"), h["play"]["start"] == true);
        let of = id.clone();
        self.pressed(&play, move |ui| ui.play(Some(&of), &key, start));
        let info = worded("info", "More info", "other");
        info.set_widget_name("hero info");
        self.pressed(&info, move |ui| ui.open(json!({ "call": "tvTitle", "id": id })));
        act.append(&play);
        act.append(&info);
        b.append(&act);
        f.add_overlay(&b);
        f.upcast()
    }
    /// Cards next to and below each other: as many in a line as fit.
    fn cards(self: &Rc<Self>, a: &Value) -> gtk::Widget {
        let f = flowing(14);
        f.set_margin_start(48);
        f.set_margin_end(48);
        f.set_margin_top(6);
        for c in list(a) {
            f.append(&self.card(c, "wide", None));
        }
        f.upcast()
    }
    /// Words to press: earlier searches and genres.
    fn chips(self: &Rc<Self>, a: &Value) -> gtk::Widget {
        let f = flowing(8);
        f.set_margin_start(48);
        f.set_margin_end(48);
        f.set_margin_top(6);
        for c in list(a) {
            let t = c.as_str().unwrap_or_default().to_string();
            let b = gtk::Button::builder().label(&t).css_classes(["chip"]).build();
            self.pressed(&b, move |ui| if let Some(e) = ui.pages.borrow().last().and_then(|p| p.entry.clone()) { e.set_text(&t); e.set_position(-1) });
            f.append(&b);
        }
        f.upcast()
    }
    fn about_person(self: &Rc<Self>, a: &Value) -> gtk::Widget {
        let b = line(28);
        b.set_margin_start(48);
        b.set_margin_end(48);
        b.set_margin_top(28);
        if list(&a["pictures"]).next().is_some() { b.append(&frame(&a["pictures"], &text(a, "name"), 180, 240, "poster")) }
        let t = column(8);
        t.set_valign(gtk::Align::Center);
        t.append(&story(&text(a, "name"), "huge", 2));
        t.append(&words(&text(a, "facts"), "facts"));
        let bio = story(&text(a, "bio"), "story", 7);
        bio.set_max_width_chars(80);
        t.append(&bio);
        b.append(&t);
        b.upcast()
    }

    // ---- a list of titles ----------------------------------------------------------------------

    fn grid_head(self: &Rc<Self>, a: &Value) -> gtk::Widget {
        let all = column(8);
        all.set_margin_start(48);
        all.set_margin_end(48);
        all.set_margin_top(18);
        all.set_margin_bottom(4);
        let top = line(10);
        let name = words(&text(a, "name"), "huge");
        name.add_css_class("long");
        name.set_hexpand(true);
        top.append(&name);
        if let Some(c) = a["count"].as_str() { let l = words(c, "dim"); l.set_valign(gtk::Align::Center); top.append(&l) }
        let call = &a["call"];
        if call["call"] == "tvBrowse" && call["cat"] != "unsorted" && a["all"].as_i64().unwrap_or(0) > 0 && !self.kid.get() {
            let b = gtk::Button::builder().label("Add").tooltip_text("Add movies & shows").css_classes(["chip"]).valign(gtk::Align::Center).build();
            self.pressed(&b, |ui| ui.open(json!({ "call": "tvAddPage" })));
            top.append(&b);
        }
        if call["call"] == "tvBrowse" && a["all"].as_i64().unwrap_or(0) > 0 {
            for (has, words, to) in [("collections", "Collections", json!({ "call": "tvCollections" })), ("upcoming", "New & coming up", json!({ "call": "tvUpcoming" })), ("channels", "Channels", json!({ "call": "tvChannels" }))] {
                if a[has] == true {
                    let b = gtk::Button::builder().label(words).css_classes(["chip"]).valign(gtk::Align::Center).build();
                    self.pressed(&b, move |ui| ui.open(to.clone()));
                    top.append(&b);
                }
            }
            let sorts = [("", "Newest first"), ("name", "By name"), ("year", "By year")];
            let d = gtk::DropDown::from_strings(&sorts.map(|s| s.1));
            d.set_selected(sorts.iter().position(|s| call["sort"] == s.0).unwrap_or(0) as u32);
            d.set_valign(gtk::Align::Center);
            d.update_property(&[gtk::accessible::Property::Label("Order")]);
            let me = Rc::downgrade(self);
            d.connect_selected_notify(move |d| if let Some(ui) = me.upgrade() { let s = sorts[d.selected() as usize % 3].0; ui.again(|c| c["sort"] = s.into()) });
            top.append(&d);
            top.append(&self.filters(&a["offered"], &call["filters"], a["filters"].as_i64().unwrap_or(0)));
        }
        all.append(&top);
        all.upcast()
    }
    /// The choices the engine offers for these titles.
    fn filters(self: &Rc<Self>, offered: &Value, on: &Value, n: i64) -> gtk::MenuButton {
        let b = gtk::MenuButton::builder().valign(gtk::Align::Center).build();
        let l = line(6);
        l.append(&image("filter", 18));
        l.append(&gtk::Label::new(Some(&if n > 0 { format!("Filters ({n})") } else { "Filters".into() })));
        b.set_child(Some(&l));
        b.set_css_classes(if n > 0 { &["on"] } else { &[] });
        let all = column(12);
        all.set_width_request(380);
        all.set_margin_top(8);
        all.set_margin_bottom(8);
        all.set_margin_start(8);
        all.set_margin_end(8);
        let group = |title: &str, field: &'static str, choices: Vec<(Value, String)>| {
            if choices.is_empty() { return }
            all.append(&words(title, "facts"));
            let f = flowing(6);
            for (v, label) in choices {
                let set = on[field] == v;
                let c = gtk::ToggleButton::builder().label(label).active(set).css_classes(["chip"]).build();
                let me = Rc::downgrade(self);
                c.connect_toggled(move |c| if let Some(ui) = me.upgrade() {
                    let v = if c.is_active() { v.clone() } else { Value::Null };
                    ui.again(|q| { if !q["filters"].is_object() { q["filters"] = json!({}) } if v.is_null() { q["filters"].as_object_mut().map(|o| o.remove(field)); } else { q["filters"][field] = v } });
                });
                f.append(&c);
            }
            all.append(&f);
        };
        let plain = |k: &str, name: fn(&Value) -> String| list(&offered[k]).map(|v| (v.clone(), name(v))).collect::<Vec<_>>();
        group("Watched", "watched", plain("watched", |v| match v.as_str() { Some("unwatched") => "Unwatched", Some("progress") => "In progress", _ => "Watched" }.into()));
        group("Genre", "genre", plain("genres", |v| v.as_str().unwrap_or_default().into()));
        group("Years", "decade", plain("decades", |v| format!("{}s", v)));
        group("Quality", "quality", plain("quality", |v| match v.as_str() { Some("2160") => "4K".into(), Some(q) => format!("{q}p"), None => String::new() }));
        if offered["subs"] == "some" { group("Subtitles", "subs", vec![(json!(true), "With subtitles".into())]) }
        if n > 0 {
            let c = gtk::Button::builder().label("Clear all").css_classes(["flat"]).build();
            self.pressed(&c, |ui| ui.again(|q| q["filters"] = json!({})));
            all.append(&c);
        }
        let s = gtk::ScrolledWindow::builder().focusable(false).child(&adw::Clamp::builder().maximum_size(400).child(&all).build()).hscrollbar_policy(gtk::PolicyType::Never).propagate_natural_height(true).max_content_height(460).propagate_natural_width(false).min_content_width(410).build();
        b.set_popover(Some(&gtk::Popover::builder().child(&s).build()));
        b
    }

    // ---- one title -----------------------------------------------------------------------------

    fn title_top(self: &Rc<Self>, t: &Value) -> gtk::Widget {
        let f = frame(&t["pictures"], &text(t, "name"), 1, 470, "back");
        f.set_widget_name("title back");
        f.remove_css_class("frame");
        f.add_overlay(&gtk::Box::builder().css_classes(["title-shade"]).can_target(false).build());
        let all = line(32);
        all.set_margin_start(48);
        all.set_margin_end(48);
        all.set_margin_top(76);
        all.set_margin_bottom(12);
        if t["poster"].is_string() && self.window.width() > 900 { all.append(&{ let p = frame(&json!([t["poster"]]), &text(t, "name"), 220, 330, "poster"); p.set_widget_name("title poster"); p.set_valign(gtk::Align::End); p }) }
        let b = column(10);
        b.set_valign(gtk::Align::End);
        b.set_hexpand(true);
        let name = text(t, "name");
        let big = story(&name, "huge", 2);
        if name.chars().count() > 24 { big.add_css_class("long") }
        b.append(&big);
        let facts = line(10);
        if let Some(r) = t["rating"].as_str() { facts.append(&star(r)) }
        facts.append(&words(&list(&t["facts"]).filter_map(Value::as_str).collect::<Vec<_>>().join(" · "), "facts"));
        for x in list(&t["badges"]) { facts.append(&words(x.as_str().unwrap_or_default(), "tag")) }
        if t["subtitles"] == true { facts.append(&words("CC", "tag")) }
        b.append(&facts);
        if let Some(o) = t["overview"].as_str() { let l = story(o, "story", 4); l.set_max_width_chars(84); b.append(&l) }
        for c in list(&t["crew"]) {
            b.append(&words(&format!("{}: {}", text(c, "label"), list(&c["people"]).map(|p| text(p, "name")).collect::<Vec<_>>().join(", ")), "dim"));
        }
        for k in ["next", "airing", "missing"] { if let Some(x) = t[k].as_str() { b.append(&story(x, "facts", 2)) } }
        if let Some(l) = t["left"]["text"].as_str() {
            let x = line(10);
            x.append(&gtk::ProgressBar::builder().fraction(t["left"]["progress"].as_f64().unwrap_or(0.0)).css_classes(["far"]).width_request(180).valign(gtk::Align::Center).build());
            x.append(&words(l, "dim"));
            b.append(&x);
        }
        let act = line(10);
        act.set_margin_top(6);
        let id = text(t, "id");
        if t["play"].is_object() {
            let p = worded("play", t["play"]["label"].as_str().unwrap_or("Play"), "play");
            p.set_widget_name("title play");
            let (id, key, start) = (id.clone(), text(&t["play"], "key"), t["play"]["start"] == true);
            self.pressed(&p, move |ui| ui.play(Some(&id), &key, start));
            act.append(&p);
        }
        if let Some(key) = t["startOver"].as_str() {
            let p = worded("again", "Start over", "other");
            let (id, key) = (id.clone(), key.to_string());
            self.pressed(&p, move |ui| ui.play(Some(&id), &key, true));
            act.append(&p);
        }
        if t["shuffle"] == true {
            let p = round("shuffle", "Shuffle", 22);
            let id = id.clone();
            self.pressed(&p, move |ui| {
                let (ui, id) = (ui.clone(), id.clone());
                glib::spawn_future_local(async move { match ask(json!({ "call": "tvShuffle", "id": id })).await { Ok(a) => ui.play(a["id"].as_str(), &text(&a, "key"), true), Err(p) => ui.trouble(p) } });
            });
            act.append(&p);
        }
        let turn = |icon: &str, tip: &str, on: bool, what: Value| {
            let p = round(icon, tip, 22);
            if on { p.add_css_class("on") }
            p.set_widget_name(&format!("title {}", text(&what, "call")));
            self.pressed(&p, move |ui| ui.act(what.clone(), |ui| ui.again(|_| ())));
            act.append(&p);
        };
        let mine = t["myList"] == true;
        turn(if mine { "list" } else { "listadd" }, if mine { "Take off My List" } else { "Add to My List" }, mine, json!({ "call": "tvMyList", "id": id, "on": !mine }));
        let seen = &t["watched"];
        if list(&seen["keys"]).next().is_some() {
            turn(if seen["on"] == true { "done" } else { "notdone" }, &text(seen, "label"), seen["on"] == true, json!({ "call": "tvMark", "id": id, "keys": seen["keys"], "on": seen["on"] != true }));
        }
        if t["download"].is_object() {
            let (d, on) = (t["download"].clone(), t["download"]["state"] == "done");
            let p = worded(match d["state"].as_str() { Some("done") => "downloaded", Some("busy") => "downloading", _ => "download" }, &text(&d, "words"), "other");
            p.set_tooltip_text(d["tip"].as_str());
            if on { p.add_css_class("on") }
            if crate::style::just_done(&format!("{id} {}", t["season"]), d["state"].as_str().unwrap_or_default()) { p.add_css_class("sent") }
            p.set_widget_name("title download");
            self.pressed(&p, move |ui| ui.does(&d));
            act.append(&p);
        }
        if let Some(url) = t["trailer"]["url"].as_str() {
            let p = round("trailer", "Watch the trailer", 22);
            let url = url.to_string();
            self.pressed(&p, move |ui| gtk::UriLauncher::new(&url).launch(Some(&ui.window), gio::Cancellable::NONE, |_| ()));
            act.append(&p);
        }
        act.append(&self.title_menu(t));
        b.append(&act);
        all.append(&b);
        f.add_overlay(&all);
        // As high as its words need.
        f.set_measure_overlay(&all, true);
        f.upcast()
    }
    /// What's done less often.
    fn title_menu(self: &Rc<Self>, t: &Value) -> gtk::MenuButton {
        let menu = gio::Menu::new();
        let add = |to: &gio::Menu, words: &str, what: Value| {
            let i = gio::MenuItem::new(Some(&words.replace('_', "__")), None);
            i.set_action_and_target_value(Some("win.do"), Some(&what.to_string().to_variant()));
            to.append_item(&i);
        };
        let id = &t["id"];
        if t["versions"].is_object() {
            let v = gio::Menu::new();
            for x in list(&t["versions"]["list"]) {
                add(&v, &format!("{}{} · {}", if x["here"] == true { "✓ " } else { "" }, text(x, "label"), text(x, "facts")), json!({ "call": "tvVersion", "slot": t["versions"]["slot"], "key": x["key"] }));
            }
            menu.append_submenu(Some(&text(&t["versions"], "title")), &v);
        }
        if t["kids"].is_object() {
            let v = gio::Menu::new();
            for (words, may) in [("Show to kids", json!(true)), ("Hide from kids", json!(false)), ("As its rating says", Value::Null)] { add(&v, words, json!({ "call": "tvKids", "id": id, "may": may })) }
            menu.append_submenu(Some(&format!("{} · {}", text(&t["kids"], "label"), text(&t["kids"], "why"))), &v);
        }
        if let Some(w) = t["findInfo"].as_str() { add(&menu, &format!("{w}…"), json!({ "open": { "call": "tvFind", "id": id, "query": t["name"] } })) }
        for x in list(&t["extras"]) { add(&menu, &text(x, "words"), x.clone()) }
        if t["hidden"] == true { add(&menu, "Show in Continue watching again", json!({ "call": "tvHide", "id": id, "on": false })) }
        let v = gio::Menu::new();
        for (cat, name) in [("movies", "Movies"), ("series", "TV Series"), ("anime", "Anime")] { if t["cat"] != cat { add(&v, name, json!({ "call": "tvMove", "id": id, "to": cat })) } }
        menu.append_submenu(Some("Move to"), &v);
        if t["remove"].is_string() { add(&menu, "Remove from Telegram…", json!({ "sure": t["remove"], "name": t["name"], "call": "tvRemove", "id": id })) }
        let b = gtk::MenuButton::builder().child(&image("menu", 22)).tooltip_text("More").menu_model(&menu).valign(gtk::Align::Center).build();
        if let Some(x) = b.first_child() { x.set_css_classes(&["round"]) }
        b
    }
    /// What Home is about, in the look that has them.
    fn pills(self: &Rc<Self>, a: &Value) -> gtk::Widget {
        let b = line(8);
        b.set_margin_start(48);
        b.set_margin_end(48);
        b.set_margin_top(16);
        b.set_margin_bottom(6);
        for p in list(&a["list"]) {
            let x = gtk::Button::builder().label(text(p, "name")).css_classes(if a["on"] == p["id"] { vec!["chip", "on"] } else { vec!["chip"] }).build();
            x.set_widget_name(&format!("pill {}", text(p, "id")));
            let id = p["id"].clone();
            self.pressed(&x, move |ui| ui.again(|q| q["pill"] = id.clone()));
            b.append(&x);
        }
        sideways(&b).upcast()
    }
    fn seasons(self: &Rc<Self>, a: &Value) -> gtk::Widget {
        let b = line(8);
        b.set_margin_start(48);
        b.set_margin_end(48);
        b.set_margin_top(18);
        b.set_margin_bottom(6);
        for s in list(&a["seasons"]) {
            let n = s.as_i64().unwrap_or(0);
            let x = gtk::Button::builder().label(if n == 0 { "Specials".into() } else { format!("Season {n}") }).css_classes(if a["season"] == *s { vec!["chip", "on"] } else { vec!["chip"] }).build();
            x.set_widget_name(&format!("season {n}"));
            self.pressed(&x, move |ui| ui.again(|q| q["season"] = n.into()));
            b.append(&x);
        }
        sideways(&b).upcast()
    }
    fn episodes(self: &Rc<Self>, a: &Value) -> gtk::Widget {
        let all = column(4);
        all.set_margin_start(38);
        all.set_margin_end(38);
        all.set_margin_top(12);
        for e in list(&a["list"]) {
            let b = line(18);
            let f = frame(&e["pictures"], &text(e, "name"), 208, 117, "wide");
            if e["watched"] == true { f.add_overlay(&gtk::Label::builder().label("✓").css_classes(["tick"]).halign(gtk::Align::End).valign(gtk::Align::Start).build()) }
            if let Some(p) = e["progress"].as_f64() { f.add_overlay(&gtk::ProgressBar::builder().fraction(p).css_classes(["far"]).valign(gtk::Align::End).build()) }
            b.append(&f);
            let t = column(4);
            t.set_valign(gtk::Align::Center);
            t.set_hexpand(true);
            t.append(&story(&match e["n"].as_i64() { Some(n) => format!("{n}. {}", text(e, "name")), None => text(e, "name") }, "name", 2));
            t.append(&words(&[text(e, "facts"), e["versions"].as_str().unwrap_or_default().into()].into_iter().filter(|x: &String| !x.is_empty()).collect::<Vec<_>>().join(" · "), "dim"));
            if let Some(o) = e["overview"].as_str() { t.append(&story(o, "dim", 2)) }
            b.append(&t);
            let x = gtk::Button::builder().child(&b).css_classes(["episode"]).build();
            x.set_widget_name(&format!("episode {}", text(e, "key")));
            let (id, key) = (text(a, "id"), text(e, "key"));
            self.pressed(&x, move |ui| ui.play(Some(&id), &key, false));
            let press = gtk::GestureClick::builder().button(3).build();
            let (me, what) = (Rc::downgrade(self), json!({ "call": "tvMark", "id": a["id"], "keys": [e["key"]], "on": e["watched"] != true }));
            press.connect_pressed(move |_, _, _, _| if let Some(ui) = me.upgrade() { ui.act(what.clone(), |ui| ui.again(|_| ())) });
            x.add_controller(press);
            x.set_tooltip_text(Some(if e["watched"] == true { "Right-click: not watched yet" } else { "Right-click: watched" }));
            x.set_hexpand(true);
            let l = line(6);
            l.append(&x);
            if e["download"].is_object() {
                let d = e["download"].clone();
                let p = round(match d["state"].as_str() { Some("done") => "downloaded", Some("busy") => "downloading", _ => "download" }, &text(&d, if d["state"] == "none" { "tip" } else { "words" }), 20);
                if d["state"] == "done" { p.add_css_class("on") }
                if crate::style::just_done(&text(e, "key"), d["state"].as_str().unwrap_or_default()) { p.add_css_class("sent") }
                p.set_widget_name(&format!("download {}", text(e, "key")));
                self.pressed(&p, move |ui| ui.does(&d));
                l.append(&p);
            }
            all.append(&l);
        }
        all.upcast()
    }

    // ---- settings ------------------------------------------------------------------------------

    /// A line in Settings that opens a page.
    fn leads(self: &Rc<Self>, title: &str, about: &str, to: Value) -> adw::ActionRow {
        let r = adw::ActionRow::builder().title(glib::markup_escape_text(title)).subtitle(about).activatable(true).build();
        r.add_suffix(&image("into", 18));
        let me = Rc::downgrade(self);
        r.connect_activated(move |_| if let Some(ui) = me.upgrade() { ui.open(to.clone()) });
        r
    }
    fn settings(self: &Rc<Self>, a: &Value) -> gtk::Widget {
        let all = column(24);
        all.set_margin_top(28);
        let look = adw::PreferencesGroup::builder().title("Appearance").build();
        let layouts = [("top10", "Top 10"), ("billboard", "Billboard"), ("sidebar", "Sidebar"), ("pills", "Category pills")];
        let r = adw::ComboRow::builder().title("Home").subtitle("How Home looks on this computer").model(&gtk::StringList::new(&layouts.map(|l| l.1))).selected(layouts.iter().position(|l| a["layout"] == l.0).unwrap_or(0) as u32).build();
        let me = Rc::downgrade(self);
        r.connect_selected_notify(move |r| if let Some(ui) = me.upgrade() { ui.act(json!({ "call": "tvSettings", "set": { "layout": layouts[r.selected() as usize % 4].0 } }), |_| ()) });
        look.add(&r);
        all.append(&look);
        let lib = adw::PreferencesGroup::builder().title("Library").build();
        for (k, title, about) in [("autoSort", "Sort downloads by themselves", "Into Movies, TV Series and Anime, when the name says clearly what they are"), ("tmdb", "Movie and show info", "Posters, stories and ratings from TMDB")] {
            let r = adw::SwitchRow::builder().title(title).subtitle(about).active(a[k] == true).build();
            let me = Rc::downgrade(self);
            r.connect_active_notify(move |r| if let Some(ui) = me.upgrade() { ui.act(json!({ "call": "tvSettings", "set": { k: r.is_active() } }), |_| ()) });
            lib.add(&r);
        }
        for (title, about, to) in [("Add movies & shows", "Videos from this computer, with their subtitles", "tvAddPage"), ("Sort downloads", "What's waiting, and what was sorted by itself", "tvSort"), ("Channels", "A few shows that play non-stop, in random order", "tvChannels")] { lib.add(&self.leads(title, about, json!({ "call": to }))) }
        all.append(&lib);
        let you = adw::PreferencesGroup::builder().title("Watching").build();
        for (title, about, to) in [("Profiles", "Names, pictures, kids and PINs", "tvProfiles"), ("Your year", "How long you watched, month by month, and what you watched most", "tvTime")] { you.add(&self.leads(title, about, json!({ "call": to }))) }
        all.append(&you);
        let play = adw::PreferencesGroup::builder().title("Playing").description(text(a, "skipsFound").as_str()).build();
        for (k, title, about) in [
            ("autoplay", "Play the next episode by itself", "Ten seconds after the credits start, or near the end"),
            ("askStill", "Ask “Are you still watching?”", "After three episodes in a row with no button pressed"),
            ("autoSkip", "Skip intros without asking", "Once in every episode; go back to watch it"),
            ("findSkips", "Look for intros and credits", "In the next few episodes of what you're watching, while nothing plays. Their start and end are read from Telegram once"),
        ] {
            let r = adw::SwitchRow::builder().title(title).subtitle(about).active(a[k] == true).build();
            let me = Rc::downgrade(self);
            r.connect_active_notify(move |r| if let Some(ui) = me.upgrade() { ui.act(json!({ "call": "tvSettings", "set": { k: r.is_active() } }), |_| ()) });
            play.add(&r);
        }
        all.append(&play);
        if list(&a["more"]).next().is_some() {
            let more = adw::PreferencesGroup::builder().title("More").build();
            for x in list(&a["more"]) { more.add(&self.leads(&text(x, "title"), &text(x, "about"), x["open"].clone())) }
            all.append(&more);
        }
        let key = adw::PreferencesGroup::builder().title("TMDB key").description(match (a["tmdbStatus"].as_str(), a["tmdbKey"] == true, a["tmdbBuiltIn"] == true) {
            (Some("badKey"), _, _) => "TMDB doesn't accept this key.",
            (_, true, _) => "Your own key is used.",
            (_, _, true) => "This app has one already. Your own only matters if that one ever stops working.",
            _ => "Posters, stories and ratings need a free key from themoviedb.org.",
        }).build();
        let e = adw::PasswordEntryRow::builder().title(if a["tmdbKey"] == true { "Another key (empty: none of your own)" } else { "Your own key" }).show_apply_button(true).build();
        let me = Rc::downgrade(self);
        e.connect_apply(move |e| if let Some(ui) = me.upgrade() {
            let has = !e.text().trim().is_empty();
            ui.act(json!({ "call": "tvSettings", "set": { "tmdbKey": e.text().as_str() } }), move |ui| {
                let ui = ui.clone();
                glib::spawn_future_local(async move {
                    if has { let ok = ask(json!({ "call": "tvTmdbCheck" })).await; ui.say(if ok.is_ok_and(|v| v == true) { "TMDB accepts this key" } else { "TMDB doesn't accept this key, or can't be reached" }) }
                    ui.again(|_| ());
                });
            });
        });
        key.add(&e);
        all.append(&key);
        adw::Clamp::builder().maximum_size(680).child(&all).margin_start(24).margin_end(24).build().upcast()
    }
}

/// What a page is made of, from top to bottom.
fn parts(kind: &str, a: &Value) -> Vec<(String, Value)> {
    let mut out: Vec<(String, Value)> = vec![];
    match kind {
        "tvHome" => {
            match a["state"].as_str() {
                Some("loading") => return vec![("wait".into(), Value::Null)],
                Some("failed") => return vec![("failed".into(), a["trouble"].clone())],
                Some("empty") => return std::iter::once(("nothing".into(), json!({ "icon": "movies", "title": "Your library is empty", "text": "Movies and shows you add to Nimbus TV on any of your devices show up here.", "add": if a["kid"] == true { Value::Null } else { "Add movies & shows".into() } }))).chain(crate::plain::parts(a)).collect(),
                _ => {}
            }
            if a["hero"].is_object() { out.push(("hero".into(), a["hero"].clone())) }
            if list(&a["pills"]).count() > 1 { out.push(("pills".into(), json!({ "on": a["pill"], "list": a["pills"] }))) }
            if a["away"].is_string() { out.push(("words away".into(), a["away"].clone())) }
            if a["toSort"].is_string() { out.push(("note".into(), json!({ "text": a["toSort"], "to": { "call": "tvSort" } }))) }
            out.extend(list(&a["rows"]).map(|r| (format!("row {}", text(r, "id")), r.clone())));
        }
        "tvTitle" => {
            let mut top = a.clone();
            for k in ["episodes", "season", "seasons", "cast", "more", "collection", "file"] { top.as_object_mut().map(|o| o.remove(k)); }
            out.push(("top".into(), top));
            if list(&a["seasons"]).count() > 1 { out.push(("seasons".into(), json!({ "season": a["season"], "seasons": a["seasons"] }))) }
            if list(&a["episodes"]).next().is_some() { out.push(("episodes".into(), json!({ "id": a["id"], "list": a["episodes"] }))) }
            if a["collection"].is_object() { out.push(("row collection".into(), json!({ "title": format!("{} · {}", text(&a["collection"], "name"), text(&a["collection"], "count")), "style": "posters", "cards": a["collection"]["films"] }))) }
            if list(&a["cast"]).next().is_some() { out.push(("title cast".into(), "Cast & crew".into())); out.push(("people".into(), a["cast"].clone())) }
            if list(&a["more"]).next().is_some() { out.push(("row more".into(), json!({ "title": "More like this", "style": "wide", "cards": a["more"] }))) }
            if a["file"].is_string() { out.push(("file".into(), a["file"].clone())) }
        }
        "tvSearch" => {
            for (k, name) in [("recent", "Searched lately"), ("genres", "Genres")] { if list(&a[k]).next().is_some() { out.push((format!("title {k}"), name.into())); out.push((format!("chips {k}"), a[k].clone())) } }
            for (k, name) in [("titles", "Movies & shows"), ("episodes", "Episodes")] { if list(&a[k]).next().is_some() { out.push((format!("title {k}"), name.into())); out.push((format!("cards {k}"), a[k].clone())) } }
            if list(&a["people"]).next().is_some() { out.push(("title people".into(), "People".into())); out.push(("people".into(), a["people"].clone())) }
            if out.is_empty() { out.push(("nothing".into(), json!({ "icon": "search", "title": "Nothing found", "text": "Try fewer words, or the name of someone in it." }))) }
        }
        "tvPerson" => {
            out.push(("about".into(), json!({ "name": a["name"], "facts": a["facts"], "bio": a["bio"], "pictures": a["pictures"] })));
            if list(&a["mine"]).next().is_some() { out.push(("title mine".into(), "In your library".into())); out.push(("cards mine".into(), a["mine"].clone())) }
            let others: Vec<Value> = list(&a["others"]).map(|o| { let mut c = o.clone(); c["pictures"] = json!([]); c }).collect();
            if !others.is_empty() { out.push(("row others".into(), json!({ "title": "Also known for", "style": "posters", "cards": others }))) }
        }
        "tvCollections" => {
            out.push(("title head".into(), "Collections".into()));
            out.push(("cards".into(), list(&a["collections"]).map(|c| { let mut c = c.clone(); c["collection"] = true.into(); c }).collect::<Vec<_>>().into()));
        }
        "tvCollection" => {
            out.push(("title head".into(), a["name"].clone()));
            if a["overview"].is_string() { out.push(("file".into(), a["overview"].clone())) }
            out.push(("row films".into(), json!({ "title": a["count"], "style": "posters", "cards": a["films"] })));
        }
        "tvUpcoming" => {
            for p in list(&a["parts"]) { let n = text(p, "title"); out.push((format!("title {n}"), n.clone().into())); out.push((format!("cards {n}"), p["cards"].clone())) }
            if out.is_empty() { out.push(("nothing".into(), json!({ "icon": "shows", "title": "New & coming up", "text": a["empty"] }))) }
        }
        "tvSettings" => out.push(("settings".into(), a.clone())),
        _ => return crate::more::parts(kind, a),
    }
    out
}
