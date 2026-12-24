//! Playing: over everything, with the bars going away by themselves.
use crate::cards::face;
use crate::deck::{clock, Deck, Word};
use crate::engine::{ask, now, text};
use crate::style::{icon, image, round, words};
use crate::window::Ui;
use adw::prelude::*;
use gtk::{gdk, gio, glib};
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::time::{Duration, Instant};

const SPEEDS: [f64; 7] = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0];
/// How long before the end the next episode is offered.
const SOON: f64 = 20.0;

pub struct Film {
    pub all: gtk::Overlay,
    picture: gtk::Picture,
    name: gtk::Label,
    about: gtk::Label,
    said: gtk::Label,
    wait: gtk::Spinner,
    sorry: gtk::Box,
    sorry_words: gtk::Label,
    top: gtk::Revealer,
    low: gtk::Revealer,
    play: gtk::Button,
    next: gtk::Button,
    place: gtk::Scale,
    at_words: gtk::Label,
    left_words: gtk::Label,
    loud: gtk::ScaleButton,
    subs: gtk::MenuButton,
    fast: gtk::MenuButton,
    full: gtk::Button,
    soon: gtk::Revealer,
    soon_inside: gtk::Box,
    acts: gio::SimpleActionGroup,
    deck: RefCell<Option<Rc<Deck>>>,
    /// What the engine says about it: tvPlaying.
    now: RefCell<Value>,
    lines: RefCell<Vec<(f64, f64, String)>>,
    /// Which one was asked for last.
    turn: Cell<u32>,
    used: Cell<Instant>,
    kept: Cell<Instant>,
    /// Watched since it was last counted, and up to when that is.
    watched: Cell<f64>,
    counted: Cell<Instant>,
    /// The person doesn't want the next one.
    stay: Cell<bool>,
    channel: RefCell<Option<String>>,
    awake: Cell<u32>,
}

impl Film {
    pub fn new() -> Film {
        let picture = gtk::Picture::builder().content_fit(gtk::ContentFit::Contain).hexpand(true).vexpand(true).focusable(true).build();
        let all = gtk::Overlay::builder().child(&picture).css_classes(["film"]).build();
        let said = gtk::Label::builder().css_classes(["subtitles"]).visible(false).can_target(false).wrap(true).justify(gtk::Justification::Center).halign(gtk::Align::Center).valign(gtk::Align::End).margin_start(40).margin_end(40).build();
        let wait = gtk::Spinner::builder().spinning(true).width_request(48).height_request(48).halign(gtk::Align::Center).valign(gtk::Align::Center).can_target(false).build();
        let sorry = gtk::Box::builder().orientation(gtk::Orientation::Vertical).spacing(18).visible(false).halign(gtk::Align::Center).valign(gtk::Align::Center).margin_start(48).margin_end(48).build();
        let sorry_words = gtk::Label::builder().wrap(true).justify(gtk::Justification::Center).css_classes(["facts"]).build();
        sorry.append(&sorry_words);

        let act = |name: &str, tip: &str, what: &str, size: i32| { let b = round(name, tip, size); b.set_action_name(Some(&format!("film.{what}"))); b.set_focusable(false); b };
        let (name, about) = (words("", "film-name"), words("", "dim"));
        for l in [&name, &about] { l.set_ellipsize(gtk::pango::EllipsizeMode::End) }
        let names = gtk::Box::builder().orientation(gtk::Orientation::Vertical).valign(gtk::Align::Center).build();
        names.append(&name);
        names.append(&about);
        let bar = gtk::Box::builder().spacing(12).css_classes(["film-top"]).build();
        bar.append(&act("back", "Back (Escape)", "close", 24));
        bar.append(&names);
        let top = gtk::Revealer::builder().child(&gtk::WindowHandle::builder().child(&bar).build()).transition_type(gtk::RevealerTransitionType::Crossfade).valign(gtk::Align::Start).reveal_child(true).build();

        let place = gtk::Scale::with_range(gtk::Orientation::Horizontal, 0.0, 1.0, 1.0);
        place.set_hexpand(true);
        place.set_draw_value(false);
        place.set_focusable(false);
        place.update_property(&[gtk::accessible::Property::Label("Position")]);
        let (at_words, left_words) = (words("0:00", "time"), words("0:00", "time"));
        let first = gtk::Box::builder().spacing(10).build();
        for w in [at_words.upcast_ref::<gtk::Widget>(), place.upcast_ref(), left_words.upcast_ref()] { first.append(w) }
        let (play, next) = (act("pause", "Pause (Space)", "play", 34), act("next", "Next episode (N)", "next", 26));
        let loud = gtk::ScaleButton::new(0.0, 1.0, 0.05, &["audio-volume-muted-symbolic", "audio-volume-high-symbolic", "audio-volume-low-symbolic", "audio-volume-medium-symbolic"]);
        loud.set_value(1.0);
        loud.set_tooltip_text(Some("Volume"));
        let fast = gtk::MenuButton::builder().label("1×").tooltip_text("Speed").build();
        let menu = gio::Menu::new();
        for r in SPEEDS { let i = gio::MenuItem::new(Some(&format!("{r}×")), None); i.set_action_and_target_value(Some("film.speed"), Some(&r.to_variant())); menu.append_item(&i) }
        fast.set_menu_model(Some(&menu));
        let subs = gtk::MenuButton::builder().child(&image("subs", 24)).tooltip_text("Subtitles").build();
        let full = act("full", "Fullscreen (F)", "full", 24);
        for b in [loud.upcast_ref::<gtk::Widget>(), fast.upcast_ref(), subs.upcast_ref()] { b.set_focusable(false); b.set_valign(gtk::Align::Center); b.add_css_class("flat") }
        let second = gtk::CenterBox::new();
        let middle = gtk::Box::builder().spacing(14).build();
        for w in [&act("less", "Back 10 seconds (Left)", "less", 28), &play, &act("more", "On 10 seconds (Right)", "more", 28), &next] { middle.append(w) }
        let right = gtk::Box::builder().spacing(6).build();
        for w in [subs.upcast_ref::<gtk::Widget>(), fast.upcast_ref(), full.upcast_ref()] { right.append(w) }
        second.set_start_widget(Some(&loud));
        second.set_center_widget(Some(&middle));
        second.set_end_widget(Some(&right));
        let tools = gtk::Box::builder().orientation(gtk::Orientation::Vertical).spacing(6).css_classes(["film-low"]).build();
        tools.append(&first);
        tools.append(&second);
        let low = gtk::Revealer::builder().child(&tools).transition_type(gtk::RevealerTransitionType::Crossfade).valign(gtk::Align::End).reveal_child(true).build();
        let soon_inside = gtk::Box::builder().spacing(16).css_classes(["upnext"]).build();
        let soon = gtk::Revealer::builder().child(&soon_inside).transition_type(gtk::RevealerTransitionType::SlideLeft).halign(gtk::Align::End).valign(gtk::Align::End).margin_end(28).margin_bottom(150).build();
        for w in [said.upcast_ref::<gtk::Widget>(), wait.upcast_ref(), top.upcast_ref(), low.upcast_ref(), sorry.upcast_ref(), soon.upcast_ref()] { all.add_overlay(w) }
        let acts = gio::SimpleActionGroup::new();
        all.insert_action_group("film", Some(&acts));
        let t = Instant::now();
        Film { all, picture, name, about, said, wait, sorry, sorry_words, top, low, play, next, place, at_words, left_words, loud, subs, fast, full, soon, soon_inside, acts, deck: RefCell::default(), now: RefCell::default(), lines: RefCell::default(), turn: Cell::new(0), used: Cell::new(t), kept: Cell::new(t), watched: Cell::new(0.0), counted: Cell::new(t), stay: Cell::new(false), channel: RefCell::default(), awake: Cell::new(0) }
    }
    fn deck(&self) -> Option<Rc<Deck>> {
        self.deck.borrow().clone()
    }
    fn used(&self) {
        self.used.set(Instant::now());
        self.bars(true);
    }
    fn bars(&self, on: bool) {
        self.top.set_reveal_child(on);
        self.low.set_reveal_child(on);
        self.all.set_cursor_from_name(if on { None } else { Some("none") });
    }
    /// Tells the engine how far it is. `done`: it's left, and the other devices may know.
    fn keep(&self, done: bool) {
        self.kept.set(Instant::now());
        let (n, Some(d)) = (self.now.borrow(), self.deck()) else { return };
        if !n["key"].is_string() || !d.ready.get() || d.long() <= 0.0 { return }
        let _ = now(json!({ "call": "tvPosition", "key": n["key"], "at": d.at(), "of": d.long(), "done": done }));
        let seconds = self.watched.get();
        if seconds >= if done { 1.0 } else { 60.0 } {
            self.watched.set(0.0);
            let _ = now(json!({ "call": "tvWatched", "id": n["id"], "key": n["key"], "seconds": seconds as i64 }));
        }
    }
    /// The bars, the time and the line being said, as they are now.
    fn draw(&self) {
        let since = self.counted.replace(Instant::now()).elapsed().as_secs_f64();
        let Some(d) = self.deck() else { return };
        let (at, long) = (d.at(), d.long());
        if d.on.get() && !d.waiting() { self.watched.set(self.watched.get() + since.min(2.0)) }
        self.place.set_range(0.0, long.max(1.0));
        self.place.set_value(at);
        self.at_words.set_label(&clock(at));
        self.left_words.set_label(&format!("-{}", clock(long - at)));
        let shows = icon(if d.on.get() { "pause" } else { "play" });
        if let Some(i) = self.play.child().and_downcast::<gtk::Image>() { if i.icon_name().as_deref() != Some(&shows) { i.set_icon_name(Some(&shows)); self.play.set_tooltip_text(Some(if d.on.get() { "Pause (Space)" } else { "Play (Space)" })) } }
        self.wait.set_visible(d.waiting() && !self.sorry.is_visible());
        let said = self.lines.borrow().iter().filter(|l| l.0 <= at && at < l.1).map(|l| l.2.as_str()).collect::<Vec<_>>().join("\n");
        self.said.set_visible(!said.is_empty());
        self.said.set_margin_bottom(if self.low.reveals_child() { 150 } else { 48 });
        if self.said.label() != said { self.said.set_label(&said) }
        self.soon.set_reveal_child(long > 60.0 && long - at < SOON && !self.stay.get() && self.now.borrow()["next"].is_object());
        if d.on.get() && !d.waiting() && self.used.get().elapsed() > Duration::from_secs(3) && !self.fast.is_active() && !self.subs.is_active() && !self.loud.is_active() { self.bars(false) }
        if d.on.get() && self.kept.get().elapsed() > Duration::from_secs(5) { self.keep(false) }
    }
}

impl Ui {
    /// `start`: from the beginning, also when they were further.
    pub fn play(self: &Rc<Self>, id: Option<&str>, key: &str, start: bool) {
        self.play_on(id, key, start, None);
    }
    /// `channel`: it's on one, which also says what comes next.
    pub fn play_on(self: &Rc<Self>, id: Option<&str>, key: &str, start: bool, channel: Option<&str>) {
        let f = &self.film;
        f.keep(true);
        f.turn.set(f.turn.get() + 1);
        let turn = f.turn.get();
        f.deck.take();
        f.lines.take();
        f.now.take();
        f.stay.set(false);
        f.watched.set(0.0);
        f.picture.set_paintable(gdk::Paintable::NONE);
        for w in [f.said.upcast_ref::<gtk::Widget>(), f.sorry.upcast_ref(), f.next.upcast_ref()] { w.set_visible(false) }
        f.soon.set_reveal_child(false);
        f.wait.set_visible(true);
        f.name.set_label("");
        f.about.set_label("");
        self.subtitle_menu(&[], "");
        self.stages.set_visible_child_name("film");
        f.used();
        f.picture.grab_focus();
        *f.channel.borrow_mut() = channel.map(str::to_string);
        let (ui, id, key, channel) = (self.clone(), id.map(str::to_string), key.to_string(), channel.map(str::to_string));
        glib::spawn_future_local(async move {
            let about = ask(json!({ "call": "tvPlaying", "id": id, "key": key, "channel": channel })).await;
            let stream = ask(json!({ "call": "stream", "key": key })).await;
            let f = &ui.film;
            if f.turn.get() != turn { return }
            let (n, s) = match (about, stream) {
                (Ok(n), Ok(s)) => (n, s),
                (Err(p), _) | (_, Err(p)) if p.signed_out => return ui.trouble(p),
                (Err(p), _) | (_, Err(p)) => return ui.film_broken(&p.text),
            };
            f.name.set_label(&text(&n, "name"));
            f.about.set_label(&[text(&n, "line"), text(&n, "channel")].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · "));
            ui.window.set_title(Some(&text(&n, "name")));
            f.next.set_visible(n["next"].is_object());
            ui.offer(&n["next"]);
            let from = if start { 0.0 } else { n["from"].as_f64().unwrap_or(0.0) };
            let speed = now(json!({ "call": "settings" })).ok().and_then(|s| s["speed"].as_f64()).unwrap_or(1.0);
            ui.show_speed(speed);
            let mut subs: Vec<(String, String)> = n["subtitles"].as_array().into_iter().flatten().map(|s| (text(s, "key"), s["language"].as_str().unwrap_or("Subtitles").to_string())).collect();
            for x in s["subtitles"].as_array().into_iter().flatten() { let k = text(x, "key"); if !subs.iter().any(|s| s.0 == k) && x["fits"] == true { subs.push((k, text(x, "name"))) } }
            *f.now.borrow_mut() = n;
            let me = Rc::downgrade(&ui);
            let deck = Deck::new(&text(&s, "url"), Some(&f.picture), from, speed, move |w| {
                let Some(ui) = me.upgrade() else { return };
                match w {
                    Word::News => ui.film.draw(),
                    // Not from inside the player's own message.
                    Word::Ended => drop(glib::spawn_future_local(async move { ui.film_ended() })),
                    Word::Broken => ui.film_broken("This computer can't play this video. It may be a kind it has no player parts for, or be damaged."),
                }
            });
            let Some(deck) = deck else { return ui.film_broken("This computer is missing the parts to play videos (GStreamer).") };
            deck.bin.set_property("volume", f.loud.value());
            *f.deck.borrow_mut() = Some(deck);
            f.counted.set(Instant::now());
            ui.awake(true);
            let first = subs.first().map(|s| s.0.clone()).unwrap_or_default();
            ui.subtitle_menu(&subs, &first);
            if !first.is_empty() { ui.read_subtitles(&first) }
            // As often as a line of subtitles needs.
            glib::timeout_add_local(Duration::from_millis(200), move || {
                if ui.film.turn.get() != turn { return glib::ControlFlow::Break }
                ui.film.draw();
                glib::ControlFlow::Continue
            });
        });
    }
    fn offer(self: &Rc<Self>, next: &Value) {
        let b = &self.film.soon_inside;
        while let Some(c) = b.first_child() { b.remove(&c) }
        if !next.is_object() { return }
        b.append(&face(next, false));
        let t = gtk::Box::builder().orientation(gtk::Orientation::Vertical).spacing(10).valign(gtk::Align::Center).build();
        t.append(&words("Up next", "kicker"));
        let l = words(&text(next, "sub"), "facts");
        l.set_wrap(true);
        l.set_max_width_chars(24);
        t.append(&l);
        let act = gtk::Box::builder().spacing(8).build();
        for (name, class, what) in [("Play now", "play", "film.next"), ("Not now", "other", "film.stay")] { act.append(&gtk::Button::builder().label(name).css_classes([class]).action_name(what).build()) }
        t.append(&act);
        b.append(&t);
    }
    fn film_broken(self: &Rc<Self>, why: &str) {
        let f = &self.film;
        f.wait.set_visible(false);
        f.sorry_words.set_label(why);
        f.sorry.set_visible(true);
        f.bars(true);
        self.awake(false);
    }
    fn film_ended(self: &Rc<Self>) {
        let f = &self.film;
        // At its very end, wherever the player says it is.
        if let (Some(d), n) = (f.deck(), f.now.borrow()) { let _ = now(json!({ "call": "tvPosition", "key": n["key"], "at": d.long(), "of": d.long(), "done": true })); }
        let next = f.now.borrow()["next"].clone();
        if next.is_object() && !f.stay.get() { return self.next_episode() }
        self.close_film();
    }
    fn next_episode(self: &Rc<Self>) {
        let next = self.film.now.borrow()["next"].clone();
        if let Some(key) = next["play"].as_str() {
            let channel = self.film.channel.borrow().clone();
            self.play_on(next["id"].as_str(), key, channel.is_some(), channel.as_deref())
        }
    }
    /// The place is kept, and nothing plays any more.
    pub fn leave_film(&self) {
        let f = &self.film;
        f.keep(true);
        f.turn.set(f.turn.get() + 1);
        f.deck.take();
        f.now.take();
        f.lines.take();
        f.picture.set_paintable(gdk::Paintable::NONE);
        self.awake(false);
    }
    pub fn close_film(self: &Rc<Self>) {
        self.leave_film();
        self.window.set_fullscreened(false);
        self.stages.set_visible_child_name("app");
        self.redraw();
        if let Some(p) = self.pages.borrow().last() { p.focus() }
    }
    /// The screen doesn't go dark during a film.
    fn awake(&self, on: bool) {
        let f = &self.film;
        let Some(app) = self.window.application() else { return };
        if on && f.awake.get() == 0 { f.awake.set(app.inhibit(Some(&self.window), gtk::ApplicationInhibitFlags::IDLE, Some("A video is playing"))) }
        else if !on && f.awake.get() != 0 { app.uninhibit(f.awake.replace(0)) }
    }
    fn show_speed(&self, r: f64) {
        let f = &self.film;
        f.fast.set_label(&format!("{r}×"));
        if let Some(a) = f.acts.lookup_action("speed").and_downcast::<gio::SimpleAction>() { a.set_state(&r.to_variant()) }
    }
    fn subtitle_menu(&self, all: &[(String, String)], on: &str) {
        let f = &self.film;
        let menu = gio::Menu::new();
        for (key, name) in std::iter::once(&(String::new(), "Off".to_string())).chain(all) {
            let i = gio::MenuItem::new(Some(&name.replace('_', "__")), None);
            i.set_action_and_target_value(Some("film.subtitles"), Some(&key.to_variant()));
            menu.append_item(&i);
        }
        f.subs.set_menu_model(Some(&menu));
        f.subs.set_visible(!all.is_empty());
        if let Some(a) = f.acts.lookup_action("subtitles").and_downcast::<gio::SimpleAction>() { a.set_state(&on.to_variant()) }
    }
    fn read_subtitles(self: &Rc<Self>, key: &str) {
        let (ui, turn, key) = (self.clone(), self.film.turn.get(), key.to_string());
        glib::spawn_future_local(async move {
            let r = ask(json!({ "call": "subtitles", "key": key })).await;
            let f = &ui.film;
            if f.turn.get() != turn { return }
            if let Ok(a) = r { *f.lines.borrow_mut() = a.as_array().into_iter().flatten().map(|l| (l["from"].as_f64().unwrap_or(0.0), l["to"].as_f64().unwrap_or(0.0), text(l, "text"))).collect() }
        });
    }
    pub fn connect_film(self: &Rc<Self>) {
        let f = &self.film;
        let add = |name: &str, act: fn(&Rc<Ui>)| {
            let a = gio::SimpleAction::new(name, None);
            let me = Rc::downgrade(self);
            a.connect_activate(move |_, _| if let Some(ui) = me.upgrade() { ui.film.used(); act(&ui); ui.film.draw() });
            f.acts.add_action(&a);
        };
        add("close", |ui| ui.close_film());
        add("play", |ui| if let Some(d) = ui.film.deck() { d.play(!d.on.get()); if !d.on.get() { ui.film.keep(false) } });
        add("less", |ui| if let Some(d) = ui.film.deck() { d.jump(d.at() - 10.0) });
        add("more", |ui| if let Some(d) = ui.film.deck() { d.jump(d.at() + 10.0) });
        add("next", |ui| ui.next_episode());
        add("stay", |ui| ui.film.stay.set(true));
        add("full", |ui| ui.window.set_fullscreened(!ui.window.is_fullscreen()));
        let a = gio::SimpleAction::new_stateful("speed", Some(glib::VariantTy::DOUBLE), &1.0.to_variant());
        let me = Rc::downgrade(self);
        a.connect_activate(move |_, v| if let (Some(ui), Some(r)) = (me.upgrade(), v.and_then(|v| v.get::<f64>())) {
            if let Some(d) = ui.film.deck() { d.speed(r) }
            ui.show_speed(r);
            ui.act(json!({ "call": "settings", "set": { "speed": r } }), |_| ());
        });
        f.acts.add_action(&a);
        let a = gio::SimpleAction::new_stateful("subtitles", Some(glib::VariantTy::STRING), &"".to_variant());
        let me = Rc::downgrade(self);
        a.connect_activate(move |a, v| if let (Some(ui), Some(v)) = (me.upgrade(), v) {
            a.set_state(v);
            ui.film.lines.take();
            if let Some(key) = v.str().filter(|k| !k.is_empty()) { ui.read_subtitles(key) }
        });
        f.acts.add_action(&a);
        let me = Rc::downgrade(self);
        f.place.connect_change_value(move |_, _, to| { if let Some(ui) = me.upgrade() { ui.film.used(); if let Some(d) = ui.film.deck() { d.jump(to) } } glib::Propagation::Proceed });
        let me = Rc::downgrade(self);
        f.loud.connect_value_changed(move |_, v| if let Some(d) = me.upgrade().and_then(|ui| ui.film.deck()) { d.bin.set_property("volume", v) });
        let me = Rc::downgrade(self);
        self.window.connect_fullscreened_notify(move |w| if let Some(i) = me.upgrade().and_then(|ui| ui.film.full.child()).and_downcast::<gtk::Image>() { i.set_icon_name(Some(&icon(if w.is_fullscreen() { "unfull" } else { "full" }))) });
        // Moving the mouse brings the bars back; it's also "moved" when something under it changes.
        let (motion, last) = (gtk::EventControllerMotion::new(), Cell::new((0.0, 0.0)));
        let me = Rc::downgrade(self);
        motion.connect_motion(move |_, x, y| if last.replace((x, y)) != (x, y) { if let Some(ui) = me.upgrade() { ui.film.used() } });
        f.all.add_controller(motion);
        let click = gtk::GestureClick::new();
        let me = Rc::downgrade(self);
        click.connect_pressed(move |_, n, _, _| if let Some(ui) = me.upgrade() { let _ = ui.film.acts.activate_action(if n == 2 { "full" } else { "play" }, None); });
        f.picture.add_controller(click);
    }
    pub fn film_key(self: &Rc<Self>, key: gdk::Key) -> glib::Propagation {
        let what = match key {
            gdk::Key::Escape if self.window.is_fullscreen() => "full",
            gdk::Key::Escape | gdk::Key::BackSpace => "close",
            gdk::Key::space | gdk::Key::k | gdk::Key::AudioPlay => "play",
            gdk::Key::Left | gdk::Key::j => "less",
            gdk::Key::Right | gdk::Key::l => "more",
            gdk::Key::n => "next",
            gdk::Key::f | gdk::Key::F11 => "full",
            gdk::Key::Up | gdk::Key::Down => { self.film.used(); let v = &self.film.loud; v.set_value((v.value() + if key == gdk::Key::Up { 0.05 } else { -0.05 }).clamp(0.0, 1.0)); return glib::Propagation::Stop }
            _ => return glib::Propagation::Proceed,
        };
        let _ = self.film.acts.activate_action(what, None);
        glib::Propagation::Stop
    }
}
