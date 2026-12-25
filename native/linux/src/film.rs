//! Playing: over everything, with the bars going away by themselves.
use crate::cards::face;
use crate::deck::{clock, Deck, Word};
use crate::engine::{ask, now, text};
use crate::style::{icon, image, round, words};
use crate::window::Ui;
use adw::prelude::*;
use gtk::{gdk, gdk_pixbuf, gio, glib};
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use nimbus_tv_core::sound::{Mode, Sound};
use std::rc::Rc;
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const SPEEDS: [f64; 7] = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0];
/// The next one starts by itself after this many seconds on offer.
const WAIT: f64 = 10.0;
/// Minutes until it stops.
const SLEEP: [u32; 5] = [15, 30, 45, 60, 90];

/// Night mode and Clear voices, as the engine names them.
const SOUNDS: [(&str, &str); 3] = [("normal", "Normal"), ("night", "Night mode: loud scenes quieter, quiet voices louder"), ("voices", "Clear voices: dialogue lifted over music and effects")];
/// Which one is on: read where the sound goes by.
static SOUND: AtomicUsize = AtomicUsize::new(0);
/// The sound goes through this after what keeps voices' pitch: the engine works on it here.
pub fn through(pitch: gst::Element) -> gst::Element {
    use gst::prelude::*;
    let made = || -> Option<gst::Element> {
        let make = |name: &str| gst::ElementFactory::make(name).build().ok();
        let (turn, form, out) = (make("audioconvert")?, make("capsfilter")?, make("audioconvert")?);
        form.set_property("caps", gst::Caps::builder("audio/x-raw").field("format", if cfg!(target_endian = "little") { "F32LE" } else { "F32BE" }).field("layout", "interleaved").build());
        let bin = gst::Bin::new();
        bin.add_many([&pitch, &turn, &form, &out]).ok()?;
        gst::Element::link_many([&pitch, &turn, &form, &out]).ok()?;
        bin.add_pad(&gst::GhostPad::with_target(&pitch.static_pad("sink")?).ok()?).ok()?;
        bin.add_pad(&gst::GhostPad::with_target(&out.static_pad("src")?).ok()?).ok()?;
        let sound: Mutex<Option<Sound>> = Mutex::default();
        form.static_pad("src")?.add_probe(gst::PadProbeType::BUFFER, move |pad, info| {
            let Ok(mut sound) = sound.lock() else { return gst::PadProbeReturn::Ok };
            let mode = Mode::of(SOUNDS[SOUND.load(Relaxed)].0);
            if mode == Mode::Normal { *sound = None; return gst::PadProbeReturn::Ok }
            let Some(caps) = pad.current_caps() else { return gst::PadProbeReturn::Ok };
            let Some((rate, channels)) = caps.structure(0).and_then(|s| Some((s.get::<i32>("rate").ok()? as u32, s.get::<i32>("channels").ok()? as usize))) else { return gst::PadProbeReturn::Ok };
            if !sound.as_ref().is_some_and(|s| (s.mode, s.rate, s.channels) == (mode, rate, channels)) { *sound = Some(Sound::new(mode, rate, channels)) }
            if let (Some(s), Some(b)) = (sound.as_mut(), info.buffer_mut()) {
                if let Ok(mut map) = b.make_mut().map_writable() {
                    // The player's memory is aligned for floats; were it not, the sound would go through unchanged.
                    let (before, all, _) = unsafe { map.as_mut_slice().align_to_mut::<f32>() };
                    if before.is_empty() { s.go(all) }
                }
            }
            gst::PadProbeReturn::Ok
        });
        Some(bin.upcast())
    };
    made().unwrap_or(pitch)
}

/// The film in a small window of its own, while the app does something else.
struct Small {
    window: adw::Window,
    words: gtk::Label,
    play: gtk::Button,
    tools: gtk::Revealer,
}
impl Small {
    fn new(big: &gtk::Picture, acts: &gio::SimpleActionGroup) -> Small {
        let picture = gtk::Picture::builder().content_fit(gtk::ContentFit::Contain).hexpand(true).vexpand(true).focusable(true).build();
        big.bind_property("paintable", &picture, "paintable").sync_create().build();
        let words = gtk::Label::builder().css_classes(["subtitles", "small"]).visible(false).wrap(true).justify(gtk::Justification::Center).halign(gtk::Align::Center).valign(gtk::Align::End).margin_bottom(12).margin_start(12).margin_end(12).build();
        let act = |name: &str, tip: &str, what: &str, size: i32| { let b = round(name, tip, size); b.set_action_name(Some(&format!("film.{what}"))); b.set_focusable(false); b };
        let play = act("pause", "Pause (Space)", "play", 34);
        let top = gtk::CenterBox::builder().valign(gtk::Align::Start).hexpand(true).build();
        top.set_start_widget(Some(&act("full", "Back to the big window (I)", "small", 20)));
        top.set_end_widget(Some(&act("close", "Close (Escape)", "close", 20)));
        let row = gtk::Box::builder().spacing(12).halign(gtk::Align::Center).valign(gtk::Align::Center).vexpand(true).build();
        for w in [&act("less", "Back 10 seconds (Left)", "less", 24), &play, &act("more", "On 10 seconds (Right)", "more", 24)] { row.append(w) }
        let all = gtk::Box::builder().orientation(gtk::Orientation::Vertical).css_classes(["small-tools"]).build();
        all.append(&top);
        all.append(&row);
        let tools = gtk::Revealer::builder().transition_type(gtk::RevealerTransitionType::Crossfade).child(&all).build();
        let over = gtk::Overlay::builder().child(&picture).build();
        over.add_overlay(&words);
        over.add_overlay(&tools);
        // It's moved by its picture and resized at its edges.
        let window = adw::Window::builder().default_width(420).default_height(236).width_request(260).height_request(146).css_classes(["film"]).content(&gtk::WindowHandle::builder().child(&over).build()).build();
        window.insert_action_group("film", Some(acts));
        let motion = gtk::EventControllerMotion::new();
        let (a, b) = (tools.clone(), tools.clone());
        motion.connect_enter(move |_, _, _| a.set_reveal_child(true));
        motion.connect_leave(move |_| b.set_reveal_child(false));
        window.add_controller(motion);
        Small { window, words, play, tools }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Sleep { Off, At(Instant), End }

pub struct Film {
    pub all: gtk::Overlay,
    pub side: crate::side::Side,
    picture: gtk::Picture,
    name: gtk::Label,
    about: gtk::Label,
    pub said: gtk::Label,
    wait: gtk::Spinner,
    sorry: gtk::Box,
    sorry_words: gtk::Label,
    top: gtk::Revealer,
    low: gtk::Revealer,
    play: gtk::Button,
    next: gtk::Button,
    place: gtk::Scale,
    /// The small picture over the bar, its time, and the sheets of them read so far.
    peek: gtk::Box,
    peek_picture: gtk::Picture,
    peek_time: gtk::Label,
    sheets: RefCell<std::collections::HashMap<usize, Option<gdk_pixbuf::Pixbuf>>>,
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
    /// The subtitles there are: which file, and what it's called.
    names: RefCell<Vec<(String, String)>>,
    /// How they look, how late they come and what can be chosen.
    look: RefCell<Value>,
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
    /// They're watching the credits: it's offered at their very end only.
    credits: Cell<bool>,
    /// What tvSkips says about it, once its length is known; and the settings that go with it.
    skips: RefCell<Value>,
    likes: RefCell<Value>,
    /// What's in the corner now, and how long the next one has been on offer.
    offer: RefCell<String>,
    waited: Cell<f64>,
    count: gtk::Label,
    /// It was left at credits that run to its end: watched.
    done: Cell<bool>,
    skipped: Cell<bool>,
    /// The sound track they had for this show before was looked for.
    heard: Cell<bool>,
    /// Goes on from one video to the next.
    sleep: Cell<Sleep>,
    moon: gtk::Label,
    /// "Together · 2", in a watch party.
    party: gtk::Button,
    stepped: Cell<Instant>,
    /// Where the intro being marked starts.
    mark: Cell<Option<f64>>,
    tools: gtk::MenuButton,
    /// Over everything: nobody seems to be there.
    hold: gtk::Box,
    channel: RefCell<Option<String>>,
    awake: Cell<u32>,
    small: Small,
    open: Cell<bool>,
    /// The next one comes in the small window, too.
    stays: Cell<bool>,
    /// How loud it was before it was muted.
    loud_was: Cell<f64>,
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
        let out = act("small", "Small window (I)", "small", 24);
        for b in [loud.upcast_ref::<gtk::Widget>(), fast.upcast_ref(), subs.upcast_ref()] { b.set_focusable(false); b.set_valign(gtk::Align::Center); b.add_css_class("flat") }
        let second = gtk::CenterBox::new();
        let middle = gtk::Box::builder().spacing(14).build();
        for w in [&act("less", "Back 10 seconds (Left)", "less", 28), &play, &act("more", "On 10 seconds (Right)", "more", 28), &next] { middle.append(w) }
        let right = gtk::Box::builder().spacing(6).build();
        let moon = words("", "time");
        moon.set_visible(false);
        let tools = gtk::MenuButton::builder().child(&image("settings", 24)).tooltip_text("Sleep timer and skipping").focusable(false).valign(gtk::Align::Center).css_classes(["flat"]).build();
        let party = gtk::Button::builder().css_classes(["film-party"]).tooltip_text("The watch party").action_name("film.party").focusable(false).valign(gtk::Align::Center).visible(false).build();
        for w in [party.upcast_ref::<gtk::Widget>(), moon.upcast_ref(), subs.upcast_ref(), fast.upcast_ref(), tools.upcast_ref(), out.upcast_ref(), full.upcast_ref()] { right.append(w) }
        second.set_start_widget(Some(&loud));
        second.set_center_widget(Some(&middle));
        second.set_end_widget(Some(&right));
        let bottom = gtk::Box::builder().orientation(gtk::Orientation::Vertical).spacing(6).css_classes(["film-low"]).build();
        bottom.append(&first);
        bottom.append(&second);
        let low = gtk::Revealer::builder().child(&bottom).transition_type(gtk::RevealerTransitionType::Crossfade).valign(gtk::Align::End).reveal_child(true).build();
        let soon_inside = gtk::Box::builder().spacing(16).build();
        let hold = gtk::Box::builder().css_classes(["film-hold"]).visible(false).build();
        let soon = gtk::Revealer::builder().child(&soon_inside).transition_type(gtk::RevealerTransitionType::SlideLeft).halign(gtk::Align::End).valign(gtk::Align::End).margin_end(28).margin_bottom(150).build();
        let side = crate::side::Side::new();
        let (peek_picture, peek_time) = (gtk::Picture::builder().css_classes(["film-peek"]).overflow(gtk::Overflow::Hidden).build(), words("", "time"));
        let peek = gtk::Box::builder().orientation(gtk::Orientation::Vertical).spacing(6).halign(gtk::Align::Start).valign(gtk::Align::End).margin_bottom(120).visible(false).can_target(false).build();
        peek.append(&peek_picture);
        peek_time.set_halign(gtk::Align::Center);
        peek.append(&peek_time);
        for w in [said.upcast_ref::<gtk::Widget>(), wait.upcast_ref(), top.upcast_ref(), low.upcast_ref(), sorry.upcast_ref(), soon.upcast_ref(), peek.upcast_ref(), side.all.upcast_ref(), hold.upcast_ref()] { all.add_overlay(w) }
        let acts = gio::SimpleActionGroup::new();
        all.insert_action_group("film", Some(&acts));
        let t = Instant::now();
        let small = Small::new(&picture, &acts);
        Film { all, small, open: Cell::new(false), stays: Cell::new(false), loud_was: Cell::new(1.0), side, picture, name, about, said, wait, sorry, sorry_words, top, low, play, next, place, peek, peek_picture, peek_time, sheets: RefCell::default(), at_words, left_words, loud, subs, fast, full, soon, soon_inside, acts, deck: RefCell::default(), now: RefCell::default(), names: RefCell::default(), look: RefCell::default(), lines: RefCell::default(), turn: Cell::new(0), used: Cell::new(t), kept: Cell::new(t), watched: Cell::new(0.0), counted: Cell::new(t), stay: Cell::new(false), credits: Cell::new(false), skips: RefCell::default(), likes: RefCell::default(), offer: RefCell::default(), waited: Cell::new(0.0), count: words("", "kicker"), done: Cell::new(false), skipped: Cell::new(false), heard: Cell::new(false), sleep: Cell::new(Sleep::Off), moon, party, stepped: Cell::new(t), mark: Cell::new(None), tools, hold, channel: RefCell::default(), awake: Cell::new(0) }
    }
    pub fn focus(&self) {
        self.picture.grab_focus();
    }
    /// Whether it plays, and what a phone used as a remote shows about it.
    pub fn is_small(&self) -> bool { self.small.window.is_visible() }
    /// Something is on, also between two of them.
    pub fn busy(&self) -> bool { self.open.get() }
    pub fn goes(&self) -> bool { self.deck().is_some_and(|d| d.on.get()) }
    pub fn told(&self) -> Value { json!({ "title": self.name.text().as_str(), "sub": self.about.text().as_str(), "playing": self.goes() }) }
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
        let _ = now(json!({ "call": "tvPosition", "key": n["key"], "at": if self.done.get() { d.long() } else { d.at() }, "of": d.long(), "done": done }));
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
        if let Some(i) = self.small.play.child().and_downcast::<gtk::Image>() { if i.icon_name().as_deref() != Some(&shows) { i.set_icon_name(Some(&shows)); self.small.play.set_tooltip_text(Some(if d.on.get() { "Pause (Space)" } else { "Play (Space)" })) } }
        self.wait.set_visible(d.waiting() && !self.sorry.is_visible());
        let look = self.look.borrow();
        let late = look["late"].as_f64().unwrap_or(0.0);
        let said = self.lines.borrow().iter().filter(|l| l.0 + late <= at && at < l.1 + late).map(|l| l.2.as_str()).collect::<Vec<_>>().join("\n");
        self.said.set_visible(!said.is_empty());
        self.small.words.set_visible(!said.is_empty() && !self.small.tools.reveals_child());
        if self.small.words.label() != said { self.small.words.set_label(&said) }
        self.said.set_margin_bottom(if self.low.reveals_child() { 150 } else { 48 });
        if self.said.label() != said { self.said.set_label(&said) }
        let high = (f64::from(self.all.height()) * look["part"].as_f64().unwrap_or(0.042)).clamp(look["least"].as_f64().unwrap_or(18.0), look["most"].as_f64().unwrap_or(46.0));
        let form = gtk::pango::AttrList::new();
        form.insert(gtk::pango::AttrSize::new_size_absolute((high * f64::from(gtk::pango::SCALE)) as i32));
        if self.said.attributes().as_ref() != Some(&form) { self.said.set_attributes(Some(&form)) }
        for (class, on) in [("boxed", look["bg"] != "shadow" && look["bg"] != "none"), ("shadowed", look["bg"] == "shadow"), ("yellow", look["color"] == "#ffe14d")] { if on != self.said.has_css_class(class) { if on { self.said.add_css_class(class) } else { self.said.remove_css_class(class) } } }
        drop(look);
        let sleep = match self.sleep.get() { Sleep::Off => String::new(), Sleep::At(t) => format!("☾ {} min", (t.saturating_duration_since(Instant::now()).as_secs() + 59) / 60), Sleep::End => "☾ At the end".into() };
        self.moon.set_visible(!sleep.is_empty());
        if self.moon.label() != sleep { self.moon.set_label(&sleep) }
        // Closing a menu isn't leaving: the buttons stay a moment longer.
        if self.fast.is_active() || self.tools.is_active() || self.subs.is_active() || self.loud.is_active() || self.side.there() { self.used.set(Instant::now()) }
        if d.on.get() && !d.waiting() && self.used.get().elapsed() > Duration::from_secs(3) { self.bars(false) }
        if d.on.get() && self.kept.get().elapsed() > Duration::from_secs(5) { self.keep(false) }
    }
}

impl Ui {
    /// What the film shows at this place of the bar, over it.
    fn peek(self: &Rc<Self>, x: Option<f64>) {
        let f = &self.film;
        let Some((x, long)) = x.zip(f.deck().map(|d| d.long()).filter(|l| *l > 0.0)) else { return f.peek.set_visible(false) };
        let line = f.place.range_rect();
        let at = ((x - f64::from(line.x())) / f64::from(line.width().max(1))).clamp(0.0, 1.0) * long;
        f.peek_time.set_label(&clock(at));
        let n = f.now.borrow();
        let t = |k: &str| n["tile"][k].as_f64().unwrap_or(0.0);
        let (wide, high) = (t("wide") as i32, t("high") as i32);
        f.peek_picture.set_visible(wide > 0);
        if wide > 0 {
            let which = ((at / t("every")).round().min(t("n") - 1.0)).max(0.0) as usize;
            let (cols, each) = (t("cols") as usize, (t("cols") * t("rows")) as usize);
            let (sheet, here) = (which / each, which % each);
            f.peek_picture.set_size_request(wide, high);
            let cut = f.sheets.borrow().get(&sheet).cloned().flatten().and_then(|p| {
                let (x, y) = ((here % cols) as i32 * wide, (here / cols) as i32 * high);
                (x + wide <= p.width() && y + high <= p.height()).then(|| gdk::Texture::for_pixbuf(&p.new_subpixbuf(x, y, wide, high)))
            });
            f.peek_picture.set_paintable(cut.as_ref());
            let known = f.sheets.borrow().contains_key(&sheet);
            if let (false, Some(key)) = (known, n["sheets"][sheet].as_str()) { self.read_sheet(sheet, key.to_string()) }
        }
        let room = wide.max(60);
        let left = f.place.compute_point(&f.all, &gtk::graphene::Point::new(x as f32, 0.0)).map_or(0, |p| p.x() as i32);
        f.peek.set_margin_start((left - room / 2).clamp(12, (f.all.width() - room - 12).max(12)));
        f.peek.set_visible(true);
    }
    fn read_sheet(self: &Rc<Self>, n: usize, key: String) {
        self.film.sheets.borrow_mut().insert(n, None);
        let (ui, turn) = (self.clone(), self.film.turn.get());
        glib::spawn_future_local(async move {
            let Ok(Value::String(at)) = ask(json!({ "call": "tvPicture", "pictures": [format!("art:{key}")] })).await else { return };
            // The pixels cross threads as bytes: a pixbuf itself stays on the one it's made on.
            let Ok(Some((b, a, w, h, r))) = gio::spawn_blocking(move || gdk_pixbuf::Pixbuf::from_file(&at).ok().map(|p| (p.read_pixel_bytes(), p.has_alpha(), p.width(), p.height(), p.rowstride()))).await else { return };
            if ui.film.turn.get() == turn { ui.film.sheets.borrow_mut().insert(n, Some(gdk_pixbuf::Pixbuf::from_bytes(&b, gdk_pixbuf::Colorspace::Rgb, a, 8, w, h, r))); }
        });
    }
    /// `start`: from the beginning, also when they were further.
    pub fn play(self: &Rc<Self>, id: Option<&str>, key: &str, start: bool) {
        self.play_on(id, key, start, None, None, false);
    }
    /// `channel`: it's on one, which also says what comes next. `at`: from there. `itself`: nobody pressed anything.
    pub fn play_on(self: &Rc<Self>, id: Option<&str>, key: &str, start: bool, channel: Option<&str>, at: Option<f64>, itself: bool) {
        let f = &self.film;
        self.side_close();
        f.open.set(true);
        f.keep(true);
        f.turn.set(f.turn.get() + 1);
        let turn = f.turn.get();
        f.deck.take();
        f.lines.take();
        f.now.take();
        // The small pictures over the bar are of the one before.
        f.sheets.take();
        for c in [&f.stay, &f.credits, &f.done, &f.skipped, &f.heard] { c.set(false) }
        f.waited.set(0.0);
        f.mark.set(None);
        f.skips.take();
        *f.likes.borrow_mut() = now(json!({ "call": "tvSettings" })).unwrap_or_default();
        // Started by hand: a timer that already ran out, or was for the end of the last one, is forgotten.
        if !itself && match f.sleep.get() { Sleep::At(t) => t <= Instant::now(), s => s == Sleep::End } { f.sleep.set(Sleep::Off) }
        f.hold.set_visible(false);
        f.offer.borrow_mut().clear();
        f.watched.set(0.0);
        f.picture.set_paintable(gdk::Paintable::NONE);
        for w in [f.said.upcast_ref::<gtk::Widget>(), f.sorry.upcast_ref(), f.next.upcast_ref()] { w.set_visible(false) }
        f.soon.set_reveal_child(false);
        f.wait.set_visible(true);
        f.name.set_label("");
        f.about.set_label("");
        self.subtitle_menu(&[], "");
        if f.stays.take() && f.is_small() {} else {
            f.small.window.set_visible(false);
            self.stages.set_visible_child_name("film");
            f.used();
            f.picture.grab_focus();
        }
        *f.channel.borrow_mut() = channel.map(str::to_string);
        let (ui, id, key, channel) = (self.clone(), id.map(str::to_string), key.to_string(), channel.map(str::to_string));
        glib::spawn_future_local(async move {
            let about = ask(json!({ "call": "tvPlaying", "id": id, "key": key, "channel": channel, "at": at, "byItself": itself })).await;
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
            if f.is_small() { f.small.window.set_title(Some(&text(&n, "name"))) } else { ui.window.set_title(Some(&text(&n, "name"))) }
            f.next.set_visible(n["next"].is_object());
            let from = if start && at.is_none() { 0.0 } else { n["from"].as_f64().unwrap_or(0.0) };
            let speed = now(json!({ "call": "settings" })).ok().and_then(|s| s["speed"].as_f64()).unwrap_or(1.0);
            ui.show_speed(speed);
            let mut subs: Vec<(String, String)> = n["subtitles"].as_array().into_iter().flatten().map(|s| (text(s, "key"), s["language"].as_str().unwrap_or("Subtitles").to_string())).collect();
            for x in s["subtitles"].as_array().into_iter().flatten() { let k = text(x, "key"); if !subs.iter().any(|s| s.0 == k) && x["fits"] == true { subs.push((k, text(x, "name"))) } }
            *f.now.borrow_mut() = n.clone();
            ui.watch_playing(&n);
            let me = Rc::downgrade(&ui);
            let sound = text(&ui.film.likes.borrow(), "sound");
            SOUND.store(SOUNDS.iter().position(|s| s.0 == sound).unwrap_or(0), Relaxed);
            if let Some(a) = ui.film.acts.lookup_action("sound").and_downcast::<gio::SimpleAction>() { a.set_state(&SOUNDS[SOUND.load(Relaxed)].0.to_variant()) }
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
            ui.tools_menu();
            ui.awake(true);
            // The language they had for this show before, or the last one.
            let want = ui.film.now.borrow()["speaks"]["subs"].clone();
            let first = want.as_array().into_iter().flatten().find_map(|w| subs.iter().find(|s| w == s.1.as_str())).map(|s| s.0.clone()).unwrap_or_default();
            *ui.film.names.borrow_mut() = subs.clone();
            ui.subtitle_menu(&subs, &first);
            if !first.is_empty() { ui.read_subtitles(&first) }
            // As often as a line of subtitles needs.
            glib::timeout_add_local(Duration::from_millis(200), move || {
                if ui.film.turn.get() != turn { return glib::ControlFlow::Break }
                ui.film.draw();
                ui.in_step();
                ui.moment();
                glib::ControlFlow::Continue
            });
        });
    }
    /// Watching together: says where it is, and does what the others did.
    fn in_step(self: &Rc<Self>) {
        let f = &self.film;
        if f.stepped.get().elapsed() < Duration::from_millis(380) { return }
        f.stepped.set(Instant::now());
        let (Some(d), n) = (f.deck(), f.now.borrow().clone()) else { return };
        let ready = d.ready.get() && d.long() > 0.0 && !f.hold.is_visible() && !f.sorry.is_visible();
        let Ok(a) = now(json!({ "call": "tvPartyHere", "id": n["id"], "key": n["key"], "at": d.at(), "playing": d.on.get(), "loading": d.waiting(), "ready": ready })) else { return };
        let on = a["words"].is_string();
        if on != f.party.is_visible() { f.party.set_visible(on); self.tools_menu() }
        if on { f.party.set_label(&text(&a, "words")) }
        if let Some(w) = a["say"].as_str() { self.say(w) }
        self.steps(&d, &a);
        if let Some(key) = a["open"]["key"].as_str() { f.stays.set(true); self.play_on(a["open"]["id"].as_str(), key, false, None, None, false) }
    }
    fn steps(&self, d: &Rc<Deck>, a: &Value) {
        if let Some(to) = a["seek"].as_f64() { d.jump(to) }
        if let Some(on) = a["play"].as_bool() { d.play(on); self.awake(on) }
    }
    /// The person played, paused or jumped: the party does, too.
    fn did(&self, at: f64, played: bool) {
        let f = &self.film;
        if !f.party.is_visible() { return }
        let (Some(d), n) = (f.deck(), f.now.borrow()) else { return };
        if let Ok(a) = now(json!({ "call": "tvPartyDid", "id": n["id"], "key": n["key"], "at": at.clamp(0.0, d.long().max(0.0)), "playing": d.on.get(), "ready": d.ready.get(), "played": played })) { self.steps(&d, &a) }
    }
    /// The person goes to another place in it.
    pub fn go(&self, to: f64) {
        let Some(d) = self.film.deck() else { return };
        d.jump(to);
        self.did(to, false);
    }
    /// Skip intro, Skip credits, the next one or something like it, or the way back for someone who dozed off: what goes with this
    /// moment, in the corner.
    fn moment(self: &Rc<Self>) {
        let f = &self.film;
        let Some(d) = f.deck() else { return };
        let (at, long) = (d.at(), d.long());
        if !d.ready.get() || long <= 0.0 || f.hold.is_visible() || f.sorry.is_visible() { return }
        if let Sleep::At(t) = f.sleep.get() { if t <= Instant::now() { f.sleep.set(Sleep::Off); return self.hold(false) } }
        let n = f.now.borrow().clone();
        if f.skips.borrow().is_null() {
            *f.skips.borrow_mut() = now(json!({ "call": "tvSkips", "id": n["id"], "key": n["key"], "of": long })).unwrap_or_else(|_| json!({}));
            self.tools_menu();
        }
        if !f.heard.replace(true) && d.tracks.borrow().len() > 1 {
            // Its name, else its language.
            let want = text(&n["speaks"], "audio").to_lowercase();
            let id = { let all = d.tracks.borrow(); all.iter().find(|t| t.1.to_lowercase() == want).or_else(|| all.iter().find(|t| t.2.to_lowercase() == want)).map(|t| t.0.clone()) };
            if let Some(id) = id.filter(|id| !want.is_empty() && *id != *d.heard.borrow()) { *d.heard.borrow_mut() = id.clone(); d.hear(&id) }
            self.tools_menu();
        }
        let s = f.skips.borrow().clone();
        let is = |k: &str| s[k]["from"].as_f64().is_some_and(|a| at >= a) && s[k]["to"].as_f64().is_some_and(|b| at < b - 1.0);
        let from = s[if f.credits.get() { "last" } else { "offer" }].as_f64().unwrap_or(long);
        let what = if n["dozed"].is_object() { "dozed" } else if long > 60.0 && at >= from && !f.stay.get() && (n["next"].is_object() || n["like"].is_object()) { "next" }
            else if is("intro") { "intro" } else if is("credits") && !f.credits.get() { "credits" } else { "" };
        if what == "intro" && !f.party.is_visible() && f.likes.borrow()["autoSkip"] == true && !f.skipped.get() && d.on.get() && at - s["intro"]["from"].as_f64().unwrap_or(0.0) < 3.0 {
            f.skipped.set(true);
            d.jump(s["intro"]["to"].as_f64().unwrap_or(at));
            return self.say("Skipped the intro");
        }
        if *f.offer.borrow() != what {
            *f.offer.borrow_mut() = what.into();
            f.waited.set(0.0);
            let had = f.soon_inside.focus_child().is_some();
            self.offer(what, &n, is("credits"));
            f.soon.set_reveal_child(!what.is_empty());
            if what.is_empty() && had { f.picture.grab_focus(); }
        }
        if what == "next" && n["next"].is_object() && (f.likes.borrow()["autoplay"] != false || f.channel.borrow().is_some()) && f.sleep.get() != Sleep::End {
            if d.on.get() && !d.waiting() { f.waited.set(f.waited.get() + 0.2) }
            f.count.set_label(&format!("Next in {}", (WAIT - f.waited.get()).max(0.0).ceil()));
            if f.waited.get() >= WAIT { self.next_by_itself() }
        } else if what == "next" { f.count.set_label(if n["next"].is_object() { "Up next" } else { "Watch next" }) }
    }
    fn offer(self: &Rc<Self>, what: &str, n: &Value, credits: bool) {
        let b = &self.film.soon_inside;
        // The count is used again.
        if let Some(p) = self.film.count.parent().and_downcast::<gtk::Box>() { p.remove(&self.film.count) }
        while let Some(c) = b.first_child() { b.remove(&c) }
        b.set_css_classes(if matches!(what, "next" | "dozed") { &["upnext"] } else { &[] });
        let t = gtk::Box::builder().orientation(gtk::Orientation::Vertical).spacing(10).valign(gtk::Align::Center).build();
        let act = gtk::Box::builder().spacing(8).build();
        let button = |name: &str, class: &str, what: &str| gtk::Button::builder().label(name).css_classes([class]).action_name(what).build();
        let first = match what {
            "" => return,
            "intro" | "credits" => button(if what == "intro" { "Skip intro" } else { "Skip credits" }, "skip", "film.skip"),
            "dozed" => {
                t.append(&words("Did you doze off?", "film-name"));
                t.append(&words(&format!("You last pressed a button at {}.", text(&n["dozed"], "text")), "dim"));
                act.append(&button("Go back there", "play", "film.undoze"));
                act.append(&button("Not now", "other", "film.awake"));
                button("", "", "")
            }
            _ => {
                let c = if n["next"].is_object() { &n["next"] } else { &n["like"] };
                b.append(&face(c, false));
                t.append(&self.film.count);
                let l = words(&if n["next"].is_object() { text(c, "sub") } else { text(c, "name") }, "facts");
                l.set_wrap(true);
                l.set_max_width_chars(24);
                t.append(&l);
                act.append(&button("Play now", "play", "film.next"));
                act.append(&if credits { button("Watch credits", "other", "film.credits") } else { button("Not now", "other", "film.stay") });
                button("", "", "")
            }
        };
        if matches!(what, "intro" | "credits") { b.append(&first); first.grab_focus(); return }
        t.append(&act);
        b.append(&t);
        if let Some(p) = act.first_child() { p.grab_focus(); }
    }
    /// It stopped by itself: the sleep timer ran out (`end`: it was for the end of this one), or a few played in a row.
    fn hold(self: &Rc<Self>, end: bool) {
        self.held(now(json!({ "call": "tvStill", "stopped": true })).unwrap_or_default(), end);
    }
    fn held(self: &Rc<Self>, still: Value, end: bool) {
        let f = &self.film;
        if f.is_small() { self.small_film() }
        if let Some(d) = f.deck() { d.play(false) }
        f.keep(false);
        self.awake(false);
        let n = f.now.borrow().clone();
        let (ask, next, show) = (still["ask"] == true, n["next"].is_object(), n["show"] == true);
        while let Some(c) = f.hold.first_child() { f.hold.remove(&c) }
        let all = gtk::Box::builder().orientation(gtk::Orientation::Vertical).spacing(12).hexpand(true).halign(gtk::Align::Center).valign(gtk::Align::Center).build();
        if !ask { all.append(&image("moon", 56)) }
        let title = match (ask, end) { (true, _) => format!("Are you still watching {}?", if n["channel"].is_string() { text(&n, "channel") } else { text(&n, "name") }), (_, true) if show => "Stopped at the end of the episode".into(), (_, true) => "Stopped at the end".into(), _ => "Paused by the sleep timer".to_string() };
        let line = |w: &str, class: &str| { let l = words(w, class); l.set_wrap(true); l.set_justify(gtk::Justification::Center); l.set_halign(gtk::Align::Center); all.append(&l) };
        line(&title, "hold-title");
        if ask { line(&format!("Next: {}", text(&n["next"], "sub")), "dim") } else { line(if n["channel"].is_string() { "Good night." } else { "Good night. Your place is saved." }, "dim") }
        let dozed = still["dozed"].is_object();
        if dozed { line(&format!("Dozed off? You last pressed a button at {}.", text(&still["dozed"], "text")), "dim") }
        let act = gtk::Box::builder().spacing(12).halign(gtk::Align::Center).margin_top(12).build();
        let add = |name: &str, class: &str, what: &str| act.append(&gtk::Button::builder().label(name).css_classes([class]).action_name(what).build());
        match (ask, end) { (true, _) => add("Continue watching", "play", "film.next"), (_, true) if next => add("Play next episode", "play", "film.next"), (_, true) => (), _ => add("Keep watching", "play", "film.awake") }
        if dozed { add("Go back there", "other", "film.undoze") }
        add(if ask { "I'm done" } else { "Close" }, "other", "film.close");
        all.append(&act);
        f.hold.append(&all);
        if let Some(o) = f.now.borrow_mut().as_object_mut() { o.insert("dozed".into(), still["dozed"].clone()); }
        f.offer.borrow_mut().clear();
        f.soon.set_reveal_child(false);
        f.bars(false);
        f.all.set_cursor_from_name(None);
        f.hold.set_visible(true);
        if let Some(p) = act.first_child() { p.grab_focus(); }
    }
    fn next_by_itself(self: &Rc<Self>) {
        let still = now(json!({ "call": "tvStill" })).unwrap_or_default();
        if still["ask"] == true { self.held(still, false) } else { self.next_episode(true) }
    }
    /// The sleep timer, and marking what can be skipped.
    fn tools_menu(self: &Rc<Self>) {
        let f = &self.film;
        let (s, n) = (f.skips.borrow(), f.now.borrow());
        let menu = gio::Menu::new();
        let sleep = gio::Menu::new();
        let item = |m: &gio::Menu, name: &str, what: &str| { let i = gio::MenuItem::new(Some(name), None); i.set_action_and_target_value(Some("film.sleep"), Some(&what.to_variant())); m.append_item(&i) };
        item(&sleep, "Off", "off");
        for m in SLEEP { item(&sleep, &if m < 60 { format!("{m} minutes") } else if m == 60 { "1 hour".into() } else { format!("1 hour {} minutes", m - 60) }, &m.to_string()) }
        item(&sleep, if n["show"] == true { "End of episode" } else { "End of movie" }, "end");
        menu.append_submenu(Some("Sleep timer"), &sleep);
        let said = |k: &str, name: &str| match s[k]["from"].as_f64() { Some(a) => format!("{name}: {}–{} · {}", clock(a), clock(s[k]["to"].as_f64().unwrap_or(a)), text(&s[k], "how")), None => format!("{name}: not found yet") };
        if let Some(d) = f.deck().filter(|d| d.tracks.borrow().len() > 1) {
            let sound = gio::Menu::new();
            for (id, name, _) in d.tracks.borrow().iter() {
                let i = gio::MenuItem::new(Some(&name.replace('_', "__")), None);
                i.set_action_and_target_value(Some("film.track"), Some(&id.to_variant()));
                sound.append_item(&i);
            }
            menu.append_submenu(Some("Sound"), &sound);
            if let Some(a) = f.acts.lookup_action("track").and_downcast::<gio::SimpleAction>() { a.set_state(&d.heard.borrow().to_variant()) }
        }
        let sound = gio::Menu::new();
        for (what, name) in SOUNDS {
            let i = gio::MenuItem::new(Some(name), None);
            i.set_action_and_target_value(Some("film.sound"), Some(&what.to_variant()));
            sound.append_item(&i);
        }
        menu.append_submenu(Some("Night mode and voices"), &sound);
        let marks = gio::Menu::new();
        if n["show"] == true {
            marks.append(Some(&said("intro", "Intro")), Some("film.none"));
            if s["canMark"] == true {
                marks.append(Some("Intro starts here"), Some("film.intro-from"));
                marks.append(Some(&f.mark.get().map_or("Intro ends here".into(), |m| format!("Intro ends here (from {})", clock(m)))), Some("film.intro-to"));
                if s["myIntro"] == true { marks.append(Some("Remove this intro mark"), Some("film.intro-none")) }
            }
        }
        marks.append(Some(&said("credits", "Credits")), Some("film.none"));
        if s["canMark"] == true {
            marks.append(Some("Credits start here"), Some("film.credits-from"));
            if s["myCredits"] == true { marks.append(Some("Remove this credits mark"), Some("film.credits-none")) }
        }
        menu.append_section(Some("Skipping"), &marks);
        if let Some(w) = n["together"].as_str() {
            let more = gio::Menu::new();
            more.append(Some(if f.party.is_visible() { "Watch party…" } else { w }), Some("film.party"));
            menu.append_section(None, &more);
        }
        f.tools.set_menu_model(Some(&menu));
        if let Some(a) = f.acts.lookup_action("sleep").and_downcast::<gio::SimpleAction>() { if f.sleep.get() == Sleep::Off { a.set_state(&"off".to_variant()) } }
        if let Some(a) = f.acts.lookup_action("intro-to").and_downcast::<gio::SimpleAction>() { a.set_enabled(f.mark.get().is_some()) }
    }
    /// Marked by hand: kept with the video, for every device.
    fn marked(self: &Rc<Self>, what: Value, words: &str) {
        let words = words.to_string();
        self.act(what, move |ui| {
            ui.film.mark.set(None);
            ui.film.skips.take();
            ui.say(&words);
        });
    }
    fn film_broken(self: &Rc<Self>, why: &str) {
        let f = &self.film;
        if f.is_small() { self.small_film() }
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
        if f.sleep.get() == Sleep::End { f.sleep.set(Sleep::Off); return self.hold(true) }
        if f.now.borrow()["next"].is_object() && !f.stay.get() {
            // Without playing on by itself, its last picture stays, with the next one on offer.
            if f.likes.borrow()["autoplay"] != false || f.channel.borrow().is_some() { self.next_by_itself() }
            return;
        }
        self.close_film();
    }
    /// The next episode, or what's offered in its place.
    fn next_episode(self: &Rc<Self>, itself: bool) {
        let n = self.film.now.borrow().clone();
        let next = if n["next"].is_object() { &n["next"] } else { &n["like"] };
        if let Some(key) = next["play"].as_str() {
            if !itself { let _ = now(json!({ "call": "tvDozed", "back": false })); }
            let channel = self.film.channel.borrow().clone();
            self.film.stays.set(true);
            self.play_on(next["id"].as_str(), key, n["next"].is_object(), channel.as_deref(), None, itself)
        }
    }
    /// Someone's there.
    fn here(&self) {
        let f = &self.film;
        let at = f.deck().map_or(0.0, |d| d.at());
        let n = f.now.borrow();
        if n["key"].is_string() { let _ = now(json!({ "call": "tvAwake", "id": n["id"], "key": n["key"], "at": at, "channel": *f.channel.borrow() })); }
    }
    /// The place is kept, and nothing plays any more.
    pub fn leave_film(self: &Rc<Self>) {
        let f = &self.film;
        f.small.window.set_visible(false);
        f.open.set(false);
        f.keep(true);
        f.turn.set(f.turn.get() + 1);
        f.deck.take();
        f.now.take();
        f.lines.take();
        f.sheets.take();
        f.peek.set_visible(false);
        f.picture.set_paintable(gdk::Paintable::NONE);
        self.awake(false);
        self.tell_outside();
    }
    /// Out into a small window, or back.
    fn small_film(self: &Rc<Self>) {
        let f = &self.film;
        if f.is_small() {
            f.small.window.set_visible(false);
            self.stages.set_visible_child_name("film");
            self.window.set_title(Some(&f.name.text()));
            f.used();
            f.picture.grab_focus();
            return self.window.present();
        }
        if !f.busy() || f.sorry.is_visible() || f.hold.is_visible() { return }
        self.side_close();
        self.window.set_fullscreened(false);
        // As wide as the film: no black beside it.
        if let Some((w, h)) = f.picture.paintable().map(|p| (p.intrinsic_width(), p.intrinsic_height())).filter(|s| s.0 > 0 && s.1 > 0) {
            let wide = (420.0 * (f64::from(w) / f64::from(h) / (16.0 / 9.0)).sqrt()).clamp(260.0, 560.0);
            f.small.window.set_default_size(wide as i32, (wide * f64::from(h) / f64::from(w)) as i32);
        }
        f.small.window.set_title(Some(&f.name.text()));
        self.stages.set_visible_child_name("app");
        self.redraw();
        if let Some(p) = self.pages.borrow().last() { p.focus() }
        f.small.window.present();
    }
    /// One of the film's own buttons, pressed from somewhere else.
    pub fn film_act(&self, what: &str) {
        let _ = self.film.acts.activate_action(what, None);
    }
    /// For the rest of the computer.
    pub fn playing(&self) -> Option<crate::outside::Now> {
        let (f, n) = (&self.film, self.film.now.borrow());
        let d = f.deck()?;
        let speed = f.acts.lookup_action("speed").and_then(|a| a.state()).and_then(|s| s.get::<f64>()).unwrap_or(1.0);
        Some(crate::outside::Now { key: n["key"].as_str()?.into(), title: text(&n, "name"), line: text(&n, "line"), on: d.on.get(), long: d.long(), speed, loud: f.loud.value(), after: n["next"].is_object() })
    }
    pub fn playing_at(&self) -> f64 { self.film.deck().map_or(0.0, |d| d.at()) }
    pub fn close_film(self: &Rc<Self>) {
        if self.film.is_small() {
            // The pages are as they were left.
            self.leave_film();
            return self.redraw();
        }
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
        let of = now(json!({ "call": "tvCaptions", "key": on })).unwrap_or_default();
        let whole = gio::Menu::new();
        whole.append_section(None, &menu);
        if !on.is_empty() {
            let time = gio::Menu::new();
            for (name, by) in [("Earlier", -0.25), ("Later", 0.25), ("Reset", 0.0)] {
                let i = gio::MenuItem::new(Some(name), None);
                i.set_action_and_target_value(Some("film.late"), Some(&f64::to_variant(&by)));
                time.append_item(&i);
            }
            whole.append_section(Some(&format!("Timing: {}", text(&of, "words"))), &time);
        }
        let style = gio::Menu::new();
        for c in of["choices"].as_array().into_iter().flatten() {
            let one = gio::Menu::new();
            for x in c["all"].as_array().into_iter().flatten() {
                let i = gio::MenuItem::new(Some(&text(x, "name")), None);
                i.set_action_and_target_value(Some(&format!("film.look-{}", text(c, "what"))), Some(&text(x, "is").to_variant()));
                one.append_item(&i);
            }
            if let Some(a) = f.acts.lookup_action(&format!("look-{}", text(c, "what"))).and_downcast::<gio::SimpleAction>() { a.set_state(&text(c, "on").to_variant()) }
            style.append_submenu(Some(&text(c, "name")), &one);
        }
        whole.append_section(Some("Style"), &style);
        let finds = f.now.borrow()["findSubs"] == true;
        if finds {
            let more = gio::Menu::new();
            more.append(Some("Find subtitles online…"), Some("film.find-subs"));
            whole.append_section(None, &more);
        }
        *f.look.borrow_mut() = of;
        f.subs.set_menu_model(Some(&whole));
        f.subs.set_visible(!all.is_empty() || finds);
        if let Some(a) = f.acts.lookup_action("subtitles").and_downcast::<gio::SimpleAction>() { a.set_state(&on.to_variant()) }
    }
    /// Subtitles that are the film's from now on: shown at once.
    pub fn subtitles_found(self: &Rc<Self>, s: &Value) {
        if !self.at("film") { return }
        let (key, name) = (text(s, "key"), text(s, "name"));
        self.side_close();
        { let mut all = self.film.names.borrow_mut(); if !all.iter().any(|n| n.0 == key) { all.push((key.clone(), name)) } }
        let _ = self.film.acts.activate_action("subtitles", Some(&key.to_variant()));
    }
    fn read_subtitles(self: &Rc<Self>, key: &str) {
        let (ui, turn, key) = (self.clone(), self.film.turn.get(), key.to_string());
        glib::spawn_future_local(async move {
            let r = ask(json!({ "call": "subtitles", "key": key.clone() })).await;
            let f = &ui.film;
            // Others may have been chosen while these were on their way, or none.
            let on = f.acts.lookup_action("subtitles").and_then(|a| a.state()).and_then(|s| s.get::<String>());
            if f.turn.get() != turn || on.as_deref() != Some(&key) { return }
            match r {
                Ok(a) => *f.lines.borrow_mut() = a.as_array().into_iter().flatten().map(|l| (l["from"].as_f64().unwrap_or(0.0), l["to"].as_f64().unwrap_or(0.0), text(l, "text"))).collect(),
                Err(p) => {
                    // They aren't on, whatever was picked. The next film tries what was picked again.
                    let all = f.names.borrow().clone();
                    ui.subtitle_menu(&all, "");
                    if p.code != "CANCELLED" { ui.say("These subtitles couldn't be read") }
                }
            }
        });
    }
    pub fn connect_film(self: &Rc<Self>) {
        let f = &self.film;
        let add = |name: &str, act: fn(&Rc<Ui>)| {
            let a = gio::SimpleAction::new(name, None);
            let me = Rc::downgrade(self);
            a.connect_activate(move |_, _| if let Some(ui) = me.upgrade() { ui.here(); if !ui.film.hold.is_visible() { ui.film.used() } act(&ui); ui.film.draw() });
            f.acts.add_action(&a);
        };
        add("close", |ui| ui.close_film());
        add("small", |ui| ui.small_film());
        add("mute", |ui| { let f = &ui.film; let v = f.loud.value(); if v > 0.0 { f.loud_was.set(v) } f.loud.set_value(if v > 0.0 { 0.0 } else { f.loud_was.get() }) });
        add("keys", |ui| ui.side_open(json!({ "call": "tvKeys", "film": true })));
        add("play", |ui| if ui.film.hold.is_visible() { if let Some(b) = ui.film.hold.last_child().and_then(|c| c.last_child()).and_then(|c| c.first_child()).and_downcast::<gtk::Button>() { b.emit_clicked() } } else if let Some(d) = ui.film.deck() { d.play(!d.on.get()); if !d.on.get() { ui.film.keep(false) } ui.did(d.at(), d.on.get()) });
        add("less", |ui| if let Some(d) = ui.film.deck() { ui.go(d.at() - 10.0) });
        add("more", |ui| if let Some(d) = ui.film.deck() { ui.go(d.at() + 10.0) });
        add("next", |ui| ui.next_episode(false));
        add("credits", |ui| { ui.film.credits.set(true); ui.film.picture.grab_focus(); });
        add("skip", |ui| {
            let f = &ui.film;
            let (what, s) = (f.offer.borrow().clone(), f.skips.borrow().clone());
            f.picture.grab_focus();
            if what != "credits" || s["credits"]["end"] != true { return if let Some(to) = s[what.as_str()]["to"].as_f64() { ui.go(to) } }
            // Nothing after them: it's watched.
            f.done.set(true);
            if f.now.borrow()["next"].is_object() { ui.next_episode(false) } else { ui.close_film() }
        });
        add("undoze", |ui| {
            let to = ui.film.now.borrow()["dozed"].clone();
            let Some(key) = to["key"].as_str() else { return };
            // Its own place first, then what played meanwhile is unwatched again.
            ui.film.keep(true);
            ui.film.now.take();
            let _ = now(json!({ "call": "tvDozed", "back": true }));
            ui.play_on(to["id"].as_str(), key, false, to["channel"].as_str(), to["at"].as_f64(), false);
        });
        add("awake", |ui| {
            let f = &ui.film;
            let _ = now(json!({ "call": "tvDozed", "back": false }));
            if let Some(o) = f.now.borrow_mut().as_object_mut() { o.insert("dozed".into(), Value::Null); }
            if f.hold.is_visible() { f.hold.set_visible(false); f.used(); ui.awake(true); if let Some(d) = f.deck() { d.play(true); ui.did(d.at(), true) } }
            f.picture.grab_focus();
        });
        add("intro-from", |ui| if let Some(d) = ui.film.deck() { ui.film.mark.set(Some(d.at().floor())); ui.tools_menu(); ui.say("Now go to its end, and choose “Intro ends here”") });
        add("intro-to", |ui| if let (Some(d), Some(from)) = (ui.film.deck(), ui.film.mark.get()) {
            let key = ui.film.now.borrow()["key"].clone();
            ui.marked(json!({ "call": "tvMarkIntro", "key": key, "from": from, "to": d.at() }), "Intro marked. “Skip intro” now shows in every episode")
        });
        add("intro-none", |ui| { let key = ui.film.now.borrow()["key"].clone(); ui.marked(json!({ "call": "tvMarkIntro", "key": key }), "Intro mark removed") });
        add("credits-from", |ui| if let Some(d) = ui.film.deck().filter(|d| d.long() > d.at() + 5.0) {
            let key = ui.film.now.borrow()["key"].clone();
            ui.marked(json!({ "call": "tvMarkCredits", "key": key, "last": d.long() - d.at() }), "Credits marked")
        });
        add("credits-none", |ui| { let key = ui.film.now.borrow()["key"].clone(); ui.marked(json!({ "call": "tvMarkCredits", "key": key }), "Credits mark removed") });
        let a = gio::SimpleAction::new_stateful("sleep", Some(glib::VariantTy::STRING), &"off".to_variant());
        let me = Rc::downgrade(self);
        a.connect_activate(move |a, v| if let (Some(ui), Some(v)) = (me.upgrade(), v) {
            a.set_state(v);
            ui.film.sleep.set(match v.str() { Some("end") => Sleep::End, Some(m) => m.parse().map_or(Sleep::Off, |m: u64| Sleep::At(Instant::now() + Duration::from_secs(m * 60))), None => Sleep::Off });
            ui.film.draw();
        });
        f.acts.add_action(&a);
        add("stay", |ui| ui.film.stay.set(true));
        add("full", |ui| if ui.film.is_small() { ui.small_film(); ui.window.fullscreen() } else { ui.window.set_fullscreened(!ui.window.is_fullscreen()) });
        let a = gio::SimpleAction::new_stateful("speed", Some(glib::VariantTy::DOUBLE), &1.0.to_variant());
        let me = Rc::downgrade(self);
        a.connect_activate(move |_, v| if let (Some(ui), Some(r)) = (me.upgrade(), v.and_then(|v| v.get::<f64>())) {
            if let Some(d) = ui.film.deck() { d.speed(r) }
            ui.show_speed(r);
            ui.act(json!({ "call": "settings", "set": { "speed": r } }), |_| ());
        });
        f.acts.add_action(&a);
        let a = gio::SimpleAction::new_stateful("sound", Some(glib::VariantTy::STRING), &"normal".to_variant());
        let me = Rc::downgrade(self);
        a.connect_activate(move |a, v| if let (Some(ui), Some(v)) = (me.upgrade(), v) {
            a.set_state(v);
            let what = v.str().unwrap_or_default();
            SOUND.store(SOUNDS.iter().position(|s| s.0 == what).unwrap_or(0), Relaxed);
            ui.act(json!({ "call": "tvSettings", "set": { "sound": what } }), |_| ());
        });
        f.acts.add_action(&a);
        let a = gio::SimpleAction::new_stateful("track", Some(glib::VariantTy::STRING), &"".to_variant());
        let me = Rc::downgrade(self);
        a.connect_activate(move |a, v| if let (Some(ui), Some(v)) = (me.upgrade(), v) {
            let (Some(d), Some(id)) = (ui.film.deck(), v.str()) else { return };
            a.set_state(v);
            *d.heard.borrow_mut() = id.into();
            d.hear(id);
            // Its language, as names change between episodes; its name when another track shares that.
            let all = d.tracks.borrow();
            let Some(t) = all.iter().find(|t| t.0 == id) else { return };
            let what = if t.2.is_empty() || all.iter().filter(|x| x.2 == t.2).count() > 1 { &t.1 } else { &t.2 };
            let _ = now(json!({ "call": "tvSpeaks", "id": ui.film.now.borrow()["id"], "audio": what }));
        });
        f.acts.add_action(&a);
        // Their timing and their look: said to the engine, and drawn as it says.
        let after = |me: &std::rc::Weak<Ui>, more: Value| {
            let Some(ui) = me.upgrade() else { return };
            let key = ui.film.acts.lookup_action("subtitles").and_then(|a| a.state()).and_then(|s| s.get::<String>()).unwrap_or_default();
            let mut call = json!({ "call": "tvCaptions", "key": key });
            for (k, v) in more.as_object().into_iter().flatten() { call[k] = v.clone() }
            let _ = now(call);
            let all = ui.film.names.borrow().clone();
            ui.subtitle_menu(&all, &key);
            ui.film.draw();
        };
        let a = gio::SimpleAction::new("party", None);
        let me = Rc::downgrade(self);
        a.connect_activate(move |_, _| if let Some(ui) = me.upgrade() { let n = ui.film.now.borrow().clone(); ui.side_open(json!({ "call": "tvPartyPage", "id": n["id"], "key": n["key"] })) });
        f.acts.add_action(&a);
        let a = gio::SimpleAction::new("find-subs", None);
        let me = Rc::downgrade(self);
        a.connect_activate(move |_, _| if let Some(ui) = me.upgrade() { let key = ui.film.now.borrow()["key"].clone(); ui.side_open(json!({ "call": "tvSubs", "key": key })) });
        f.acts.add_action(&a);
        self.connect_side();
        let a = gio::SimpleAction::new("late", Some(glib::VariantTy::DOUBLE));
        let me = Rc::downgrade(self);
        a.connect_activate(move |_, v| if let Some(by) = v.and_then(|v| v.get::<f64>()) { after(&me, json!({ "by": by })) });
        f.acts.add_action(&a);
        for what in ["size", "bg", "color"] {
            let a = gio::SimpleAction::new_stateful(&format!("look-{what}"), Some(glib::VariantTy::STRING), &"".to_variant());
            let me = Rc::downgrade(self);
            a.connect_activate(move |_, v| if let Some(to) = v.and_then(|v| v.get::<String>()) { after(&me, json!({ "look": { what: to } })) });
            f.acts.add_action(&a);
        }
        let a = gio::SimpleAction::new_stateful("subtitles", Some(glib::VariantTy::STRING), &"".to_variant());
        let me = Rc::downgrade(self);
        a.connect_activate(move |a, v| if let (Some(ui), Some(v)) = (me.upgrade(), v) {
            a.set_state(v);
            ui.film.lines.take();
            let key = v.str().unwrap_or_default();
            let name = ui.film.names.borrow().iter().find(|n| n.0 == key).map(|n| n.1.clone()).unwrap_or_default();
            let _ = now(json!({ "call": "tvSpeaks", "id": ui.film.now.borrow()["id"], "sub": name }));
            let all = ui.film.names.borrow().clone();
            ui.subtitle_menu(&all, key);
            if !key.is_empty() { ui.read_subtitles(key) }
        });
        f.acts.add_action(&a);
        let me = Rc::downgrade(self);
        f.place.connect_change_value(move |_, _, to| { if let Some(ui) = me.upgrade() { ui.film.used(); ui.go(to) } glib::Propagation::Proceed });
        let over = gtk::EventControllerMotion::new();
        let me = Rc::downgrade(self);
        over.connect_motion(move |_, x, _| if let Some(ui) = me.upgrade() { ui.peek(Some(x)) });
        let me = Rc::downgrade(self);
        over.connect_leave(move |_| if let Some(ui) = me.upgrade() { ui.peek(None) });
        f.place.add_controller(over);
        let me = Rc::downgrade(self);
        f.loud.connect_value_changed(move |_, v| if let Some(d) = me.upgrade().and_then(|ui| ui.film.deck()) { d.bin.set_property("volume", v) });
        let me = Rc::downgrade(self);
        self.window.connect_fullscreened_notify(move |w| if let Some(i) = me.upgrade().and_then(|ui| ui.film.full.child()).and_downcast::<gtk::Image>() { i.set_icon_name(Some(&icon(if w.is_fullscreen() { "unfull" } else { "full" }))) });
        // Moving the mouse brings the bars back; it's also "moved" when something under it changes.
        let (motion, last) = (gtk::EventControllerMotion::new(), Cell::new((0.0, 0.0)));
        let me = Rc::downgrade(self);
        motion.connect_motion(move |_, x, y| if last.replace((x, y)) != (x, y) { if let Some(ui) = me.upgrade() { ui.film.used() } });
        f.all.add_controller(motion);
        // So does a click, also where a button was that's gone.
        let any = gtk::GestureClick::builder().propagation_phase(gtk::PropagationPhase::Capture).build();
        let me = Rc::downgrade(self);
        any.connect_pressed(move |_, _, _, _| if let Some(ui) = me.upgrade() { ui.film.used() });
        f.all.add_controller(any);
        let click = gtk::GestureClick::new();
        let me = Rc::downgrade(self);
        click.connect_pressed(move |_, n, _, _| if let Some(ui) = me.upgrade() { let _ = ui.film.acts.activate_action(if n == 2 { "full" } else { "play" }, None); });
        f.picture.add_controller(click);
        let keys = gtk::EventControllerKey::builder().propagation_phase(gtk::PropagationPhase::Capture).build();
        let me = Rc::downgrade(self);
        keys.connect_key_pressed(move |_, key, _, _| me.upgrade().map_or(glib::Propagation::Proceed, |ui| ui.film_key(key)));
        f.small.window.add_controller(keys);
        let me = Rc::downgrade(self);
        f.small.window.connect_close_request(move |_| { if let Some(ui) = me.upgrade() { ui.close_film() } glib::Propagation::Stop });
    }
    pub fn film_key(self: &Rc<Self>, key: gdk::Key) -> glib::Propagation {
        self.here();
        // On the screen that asks, and between two buttons in the corner, the arrows and Enter are for the buttons.
        if self.film.hold.is_visible() {
            if matches!(key, gdk::Key::Escape | gdk::Key::BackSpace) { self.close_film(); return glib::Propagation::Stop }
            return glib::Propagation::Proceed;
        }
        if self.film.soon_inside.focus_child().is_some() && matches!(self.film.offer.borrow().as_str(), "next" | "dozed") {
            match key {
                gdk::Key::Left | gdk::Key::Right => { self.film.soon_inside.child_focus(if key == gdk::Key::Left { gtk::DirectionType::Left } else { gtk::DirectionType::Right }); return glib::Propagation::Stop }
                gdk::Key::Return | gdk::Key::KP_Enter => return glib::Propagation::Proceed,
                _ => {}
            }
        }
        if self.film.side.there() {
            if key == gdk::Key::Escape { self.side_close(); return glib::Propagation::Stop }
            return glib::Propagation::Proceed;
        }
        let what = match key {
            gdk::Key::Escape if self.window.is_fullscreen() => "full",
            gdk::Key::Escape | gdk::Key::BackSpace => "close",
            gdk::Key::space | gdk::Key::k | gdk::Key::AudioPlay => "play",
            gdk::Key::Left | gdk::Key::j => "less",
            gdk::Key::Right | gdk::Key::l => "more",
            gdk::Key::n => "next",
            gdk::Key::m => "mute",
            gdk::Key::i => "small",
            gdk::Key::question => "keys",
            gdk::Key::f | gdk::Key::F11 => "full",
            gdk::Key::Up | gdk::Key::Down => { self.film.used(); let v = &self.film.loud; v.set_value((v.value() + if key == gdk::Key::Up { 0.05 } else { -0.05 }).clamp(0.0, 1.0)); return glib::Propagation::Stop }
            _ => return glib::Propagation::Proceed,
        };
        let _ = self.film.acts.activate_action(what, None);
        glib::Propagation::Stop
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use gst::prelude::*;
    /// How loud a quiet tone comes out of it, in dB.
    fn heard(mode: usize) -> f64 {
        SOUND.store(mode, Relaxed);
        let make = |n: &str| gst::ElementFactory::make(n).build().unwrap();
        let (from, level, end) = (make("audiotestsrc"), make("level"), make("fakesink"));
        from.set_property("num-buffers", 100i32);
        from.set_property("freq", 600.0f64);
        from.set_property("volume", 0.0056f64);
        let mid = through(make("scaletempo"));
        assert!(mid.is::<gst::Bin>());
        let line = gst::Pipeline::new();
        line.add_many([&from, &mid, &level, &end]).unwrap();
        gst::Element::link_many([&from, &mid, &level, &end]).unwrap();
        line.set_state(gst::State::Playing).unwrap();
        let mut last = 0.0;
        for m in line.bus().unwrap().iter_timed(gst::ClockTime::from_seconds(20)) {
            match m.view() {
                gst::MessageView::Element(e) => if let Some(v) = e.structure().and_then(|s| s.get::<glib::ValueArray>("peak").ok()) { last = v[0].get::<f64>().unwrap() },
                gst::MessageView::Eos(_) => break,
                gst::MessageView::Error(e) => panic!("{e:?}"),
                _ => (),
            }
        }
        line.set_state(gst::State::Null).unwrap();
        last
    }
    #[test]
    fn quiet_sound_comes_up() {
        gst::init().unwrap();
        let (normal, night, voices) = (heard(0), heard(1), heard(2));
        assert!((normal + 45.0).abs() < 1.0 && (night - normal - 13.0).abs() < 2.0 && (voices - normal - 8.0).abs() < 2.0, "{normal} {night} {voices}");
    }
}
