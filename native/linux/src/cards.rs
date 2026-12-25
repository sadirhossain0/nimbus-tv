//! Pictures and the cards they're on.
use crate::engine::{ask, text};
use crate::flight::{self, Melts, Under};
use crate::style::{image, words};
use crate::window::Ui;
use adw::prelude::*;
use gtk::{gdk, gdk_pixbuf, gio, glib, graphene, gsk};
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, VecDeque};
use std::rc::Rc;

struct Waiting {
    picture: glib::WeakRef<gtk::Picture>,
    from: Value,
    wide: i32,
    /// How often it was asked for in vain.
    tries: u32,
}
/// Pictures seen lately, newest last.
const KEPT: usize = 260;
thread_local! {
    static SEEN: RefCell<(HashMap<String, gdk::Texture>, VecDeque<String>)> = RefCell::default();
    static WAITING: RefCell<Vec<Waiting>> = RefCell::default();
    static LOOKING: Cell<bool> = const { Cell::new(false) };
}
pub fn forget_pictures() {
    SEEN.take();
}
fn seen(key: &str) -> Option<gdk::Texture> {
    SEEN.with_borrow(|s| s.0.get(key).cloned())
}

/// A colour of its own for each title without a picture.
fn field(name: &str) -> Option<gdk::Paintable> {
    let hue = name.chars().fold(0i32, |h, c| h.wrapping_mul(31).wrapping_add(c as i32)).unsigned_abs() % 360;
    let colour = |h: u32, s: f64, l: f64| gdk::RGBA::parse(format!("hsl({},{}%,{}%)", h % 360, s * 100.0, l * 100.0)).unwrap_or(gdk::RGBA::BLACK);
    let (snap, r) = (gtk::Snapshot::new(), graphene::Rect::new(0.0, 0.0, 320.0, 180.0));
    snap.append_linear_gradient(&r, &graphene::Point::new(0.0, 0.0), &graphene::Point::new(320.0, 180.0), &[gsk::ColorStop::new(0.0, colour(hue + 40, 0.7, 0.32)), gsk::ColorStop::new(0.5, colour(hue, 0.55, 0.2)), gsk::ColorStop::new(1.0, colour(hue + 300, 0.45, 0.09))]);
    snap.to_paintable(Some(&graphene::Size::new(320.0, 180.0)))
}

/// Shows the first of these pictures there is, once it can be seen. `wide`: how many points it takes.
pub fn put(picture: &gtk::Picture, from: &Value, name: &str, wide: i32) {
    let key = format!("{wide} {from}");
    picture.set_widget_name(&key);
    picture.remove_css_class("comes");
    if let Some(t) = seen(&key) {
        return picture.set_paintable(Some(&t));
    }
    picture.set_paintable(field(name).as_ref());
    if from.as_array().is_some_and(|a| !a.is_empty()) {
        WAITING.with_borrow_mut(|w| w.push(Waiting { picture: picture.downgrade(), from: from.clone(), wide, tries: 0 }));
        look();
    }
}
/// After scrolling or a new page: what can be seen now, or almost, is fetched.
pub fn look() {
    if LOOKING.replace(true) {
        return;
    }
    glib::timeout_add_local_once(std::time::Duration::from_millis(30), || {
        LOOKING.set(false);
        let near = WAITING.with_borrow_mut(|all| {
            let mut near = vec![];
            all.retain(|w| {
                let Some(p) = w.picture.upgrade() else { return false };
                if p.widget_name() != format!("{} {}", w.wide, w.from) { return false }
                let Some(root) = p.root().filter(|_| p.is_mapped()) else { return true };
                let Some(b) = p.compute_bounds(&root) else { return true };
                let (w_, h_) = (root.width() as f32, root.height() as f32);
                if b.x() > w_ + 300.0 || b.x() + b.width() < -300.0 || b.y() > h_ + 400.0 || b.y() + b.height() < -400.0 { return true }
                near.push((p, w.from.clone(), w.wide, w.tries));
                false
            });
            near
        });
        for (p, from, wide, tries) in near {
            fetch(p, from, wide, tries);
        }
    });
}
/// The internet may have been away for a moment: it's asked for again after 5, 20 and 80 seconds, if it's still there to be seen.
fn again(picture: glib::WeakRef<gtk::Picture>, from: Value, wide: i32, tries: u32) {
    if tries < 3 {
        glib::timeout_add_local_once(std::time::Duration::from_secs(5 << (2 * tries)), move || {
            WAITING.with_borrow_mut(|w| w.push(Waiting { picture, from, wide, tries: tries + 1 }));
            look();
        });
    }
}
fn fetch(p: gtk::Picture, from: Value, wide: i32, tries: u32) {
    let key = format!("{wide} {from}");
    let sharp = p.scale_factor().max(1) * wide;
    let p = p.downgrade();
    glib::spawn_future_local(async move {
        let t = match seen(&key) {
            Some(t) => t,
            None => {
                let Ok(Value::String(at)) = ask(json!({ "call": "tvPicture", "pictures": from })).await else { return again(p, from, wide, tries) };
                // Read as big as it's shown, away from the thread that draws.
                let read = gio::spawn_blocking(move || gdk_pixbuf::Pixbuf::from_file_at_scale(&at, sharp, -1, true).ok().map(|b| gdk::Texture::for_pixbuf(&b))).await;
                let Ok(Some(t)) = read else { return };
                SEEN.with_borrow_mut(|(all, order)| {
                    all.insert(key.clone(), t.clone());
                    order.push_back(key.clone());
                    while order.len() > KEPT { if let Some(old) = order.pop_front() { all.remove(&old); } }
                });
                t
            }
        };
        let Some(p) = p.upgrade().filter(|p| p.widget_name() == key) else { return };
        p.set_paintable(Some(&t));
        p.add_css_class("comes");
    });
}

/// A picture that fills its place, whatever its shape, with things on top.
pub fn frame(from: &Value, name: &str, wide: i32, high: i32, class: &str) -> gtk::Overlay {
    let place = gtk::Box::builder().width_request(wide).height_request(high).build();
    let picture = gtk::Picture::builder().content_fit(gtk::ContentFit::Cover).can_shrink(true).can_target(false).build();
    put(&picture, from, name, wide.max(1));
    let f = gtk::Overlay::builder().child(&place).overflow(gtk::Overflow::Hidden).css_classes(["frame", class]).valign(gtk::Align::Start).build();
    f.add_overlay(&picture);
    f
}
fn line(text: &str, class: &str) -> gtk::Label {
    let l = words(text, class);
    l.set_ellipsize(gtk::pango::EllipsizeMode::End);
    l
}

pub const WIDE: (i32, i32) = (256, 144);
pub const TALL: (i32, i32) = (168, 252);

/// What's on a card: its picture, name and how far it is.
pub fn face(c: &Value, tall: bool) -> gtk::Overlay {
    let name = text(c, "name");
    let poster = tall && c["poster"].is_string();
    let from = if poster { json!([c["poster"]]) } else { c["pictures"].clone() };
    let (w, h) = if tall { TALL } else { WIDE };
    let f = frame(&from, &name, w, h, if tall { "poster" } else { "wide" });
    // A poster has its name on it already.
    if !poster {
        let shade = gtk::Box::builder().orientation(gtk::Orientation::Vertical).css_classes(["shade"]).can_target(false).build();
        shade.append(&gtk::Box::builder().vexpand(true).build());
        shade.append(&line(&name, "name"));
        let sub = text(c, "sub");
        if !sub.is_empty() { shade.append(&line(&sub, "sub")) }
        f.add_overlay(&shade);
    }
    if let Some(b) = c["badge"].as_str() {
        f.add_overlay(&gtk::Label::builder().label(b).css_classes(["badge"]).halign(gtk::Align::Start).valign(gtk::Align::Start).build());
    }
    if c["watched"] == true {
        f.add_overlay(&gtk::Label::builder().label("✓").tooltip_text("Watched").css_classes(["tick"]).halign(gtk::Align::End).valign(gtk::Align::Start).build());
    }
    if let Some(p) = c["progress"].as_f64() {
        f.add_overlay(&gtk::ProgressBar::builder().fraction(p).css_classes(["far"]).valign(gtk::Align::End).build());
    }
    f
}

/// A card that was chosen: its picture goes on to the page it opens.
pub struct Lifted { face: gtk::Overlay, picture: gdk::Texture, from: graphene::Rect, poster: bool, since: std::time::Instant }
/// The picture itself, once it's there.
fn texture(f: &gtk::Overlay) -> Option<gdk::Texture> {
    f.observe_children().into_iter().flatten().find_map(|w| w.downcast::<gtk::Picture>().ok()).and_then(|p| p.paintable()).and_downcast()
}

impl Ui {
    pub fn lifts(&self, face: Option<gtk::Overlay>, c: &Value) {
        let opens = c["id"].is_string() && !c["play"].is_string() && ["channel", "person", "collection"].iter().all(|k| c[*k] != true);
        let l = face.filter(|_| opens).and_then(|face| Some(Lifted { picture: texture(&face)?, from: flight::place_in(&face, &self.air)?, poster: face.has_css_class("poster") && c["poster"].is_string(), since: std::time::Instant::now(), face }));
        *self.lifted.borrow_mut() = l;
    }
    /// The page is there: a poster goes to its place on it, a wide picture turns into the large one.
    pub fn lands(&self, page: &crate::pages::Page) {
        let Some(l) = self.lifted.take().filter(|l| l.since.elapsed().as_millis() < 400) else { return };
        let Some(to) = goal(page, l.poster) else { return };
        page.card.borrow().set(Some(&l.face));
        // The same picture until the sharp one is there.
        if l.poster {
            if let Some(p) = to.observe_children().into_iter().flatten().find_map(|w| w.downcast::<gtk::Picture>().ok()).filter(|p| !p.paintable().is_some_and(|x| x.is::<gdk::Texture>())) { p.set_paintable(Some(&l.picture)) }
            to.set_opacity(0.0);
        }
        // There's one of it, not two.
        l.face.set_opacity(0.0);
        let (air, at, card) = (self.air.clone(), to.clone(), l.face);
        let melts = if l.poster { Melts::No } else { Melts::Into };
        self.air.go(Under::Nothing, melts, l.picture, l.from, (if l.poster { 14.0 } else { 18.0 }, if l.poster { 14.0 } else { 0.0 }), move || flight::place_in(&at, &air), move || { to.set_opacity(1.0); card.set_opacity(1.0) });
    }
    /// Leaving a title: what brings its picture back to its card, once the page before is there.
    pub fn lowered(&self, page: &crate::pages::Page) -> Option<impl FnOnce() + use<>> {
        self.air.land();
        let face = page.card.borrow().upgrade()?;
        let poster = face.has_css_class("poster");
        let large = goal(page, poster)?;
        let (picture, from) = (texture(&face)?, flight::place_in(&large, &self.air)?);
        let air = self.air.clone();
        Some(move || {
            if flight::place_in(&face, &air).is_none() { return }
            face.set_opacity(0.0);
            if poster { large.set_opacity(0.0) }
            let (over, at) = (air.clone(), face.clone());
            air.go(Under::Nothing, if poster { Melts::No } else { Melts::OutOf }, picture, from, if poster { (14.0, 14.0) } else { (0.0, 18.0) }, move || flight::place_in(&at, &over), move || face.set_opacity(1.0));
        })
    }
    /// A card in a row. `n`: its place in the Top 10.
    pub fn card(self: &Rc<Self>, c: &Value, style: &str, n: Option<usize>) -> gtk::Widget {
        let b = gtk::Button::builder().child(&face(c, style == "posters" || style == "numbers")).css_classes(["card"]).valign(gtk::Align::Center).build();
        b.set_widget_name(&format!("card {} {}", text(c, "id"), text(c, "play")));
        b.update_property(&[gtk::accessible::Property::Label(&format!("{}, {}", text(c, "name"), text(c, "sub")))]);
        b.set_tooltip_text(Some(&text(c, "name")));
        let (ui, card) = (Rc::downgrade(self), c.clone());
        b.connect_clicked(move |b| if let Some(ui) = ui.upgrade() { ui.lifts(b.child().and_downcast(), &card); ui.chosen(&card) });
        let press = gtk::GestureClick::builder().button(3).build();
        let (ui, card, at) = (Rc::downgrade(self), c.clone(), b.downgrade());
        press.connect_pressed(move |_, _, _, _| if let (Some(ui), Some(b)) = (ui.upgrade(), at.upgrade()) { ui.card_menu(&card, b.upcast_ref()) });
        b.add_controller(press);
        let Some(n) = n else { return b.upcast() };
        let all = gtk::Box::new(gtk::Orientation::Horizontal, 0);
        all.append(&gtk::Label::builder().label((n + 1).to_string()).css_classes(["big"]).valign(gtk::Align::End).build());
        all.append(&b);
        all.upcast()
    }
    /// A card was chosen: it plays, or its page opens.
    pub fn chosen(self: &Rc<Self>, c: &Value) {
        if c["channel"] == true { return self.play_channel(&text(c, "id")) }
        match c["play"].as_str() {
            Some(key) => self.play(c["id"].as_str(), key, false),
            None if c["person"] == true => self.open(json!({ "call": "tvPerson", "id": c["id"] })),
            None if c["collection"] == true => self.open(json!({ "call": "tvCollection", "id": c["id"] })),
            // Not in the library: what it's about, and nothing to play.
            None if c["id"].is_null() => {
                let d = adw::AlertDialog::new(Some(&text(c, "name")), Some(&[text(c, "sub"), text(c, "overview"), "It isn't in your library.".into()].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join("\n\n")));
                d.add_response("ok", "Close");
                d.present(Some(&self.window));
            }
            None => self.open(json!({ "call": "tvTitle", "id": c["id"] })),
        }
    }
    pub fn card_menu(self: &Rc<Self>, c: &Value, at: &gtk::Widget) {
        if !c["id"].is_string() || c["channel"] == true { return }
        let menu = gio::Menu::new();
        let add = |words: &str, what: Value| {
            let i = gio::MenuItem::new(Some(words), None);
            i.set_action_and_target_value(Some("win.do"), Some(&what.to_string().to_variant()));
            menu.append_item(&i);
        };
        add("Open", json!({ "open": { "call": "tvTitle", "id": c["id"] } }));
        add("Add to My List", json!({ "call": "tvMyList", "id": c["id"], "on": true }));
        if c["play"].is_string() { add("Take off Continue watching", json!({ "call": "tvHide", "id": c["id"], "on": true })) }
        let p = gtk::PopoverMenu::from_model(Some(&menu));
        p.set_parent(at);
        p.connect_closed(|p| { let p = p.clone(); glib::idle_add_local_once(move || p.unparent()); });
        p.popup();
    }
    /// A line of cards that goes sideways, with its name above.
    pub fn row(self: &Rc<Self>, r: &Value) -> gtk::Widget {
        let all = gtk::Box::builder().orientation(gtk::Orientation::Vertical).margin_top(10).build();
        let title = words(&text(r, "title"), "row-title");
        title.set_margin_start(48);
        all.append(&title);
        let cards = gtk::Box::builder().spacing(16).margin_start(48).margin_end(48).margin_top(14).margin_bottom(16).build();
        let style = text(r, "style");
        for (n, c) in r["cards"].as_array().into_iter().flatten().enumerate() {
            cards.append(&self.card(c, &style, (style == "numbers").then_some(n)));
        }
        if let Some(n) = r["more"]["count"].as_i64() {
            let b = gtk::Button::builder().css_classes(["card"]).valign(gtk::Align::Center).build();
            let inside = gtk::Box::builder().orientation(gtk::Orientation::Vertical).css_classes(["frame"]).width_request(168).height_request(if style == "posters" { TALL.1 } else { WIDE.1 }).build();
            let l = gtk::Label::builder().label(format!("See all\n{n}")).justify(gtk::Justification::Center).css_classes(["row-title"]).build();
            let v = gtk::Box::builder().orientation(gtk::Orientation::Vertical).spacing(10).valign(gtk::Align::Center).vexpand(true).build();
            v.append(&l);
            v.append(&crate::style::relay(26));
            inside.append(&v);
            b.set_child(Some(&inside));
            let (ui, to) = (Rc::downgrade(self), if r["more"]["source"].is_string() { json!({ "call": "tvSource", "id": r["more"]["source"] }) } else { json!({ "call": "tvBrowse", "cat": r["more"]["browse"] }) });
            b.connect_clicked(move |_| if let Some(ui) = ui.upgrade() { ui.open(to.clone()) });
            cards.append(&b);
        }
        if style == "channels" {
            let b = crate::style::worded("settings", "Edit channels", "other");
            self.pressed(&b, |ui| ui.open(json!({ "call": "tvChannels" })));
            cards.append(&b);
        }
        all.append(&sideways(&cards));
        all.upcast()
    }
}
fn goal(page: &crate::pages::Page, poster: bool) -> Option<gtk::Overlay> {
    crate::pages::named(page.column.upcast_ref(), if poster { "title poster" } else { "title back" }).and_downcast()
}
/// Something wide that goes sideways: with the wheel and Shift, a touchpad, or the arrow keys.
pub fn sideways(what: &impl IsA<gtk::Widget>) -> gtk::ScrolledWindow {
    let s = gtk::ScrolledWindow::builder().focusable(false).hscrollbar_policy(gtk::PolicyType::External).vscrollbar_policy(gtk::PolicyType::Never).child(what).build();
    s.hadjustment().connect_value_changed(|_| look());
    // The wheel moves the page, also over a row.
    for c in s.observe_controllers().into_iter().flatten() {
        if let Some(c) = c.downcast_ref::<gtk::EventControllerScroll>() { c.set_flags(gtk::EventControllerScrollFlags::HORIZONTAL | gtk::EventControllerScrollFlags::KINETIC) }
    }
    s
}
/// The picture for a person or a profile without one: their first letter.
pub fn letter(name: &str) -> String {
    name.trim().chars().next().map_or("?".into(), |c| c.to_uppercase().collect())
}
pub fn person(c: &Value) -> gtk::Box {
    let b = gtk::Box::builder().orientation(gtk::Orientation::Vertical).spacing(4).width_request(116).css_classes(["person"]).build();
    let f = if c["pictures"].as_array().is_some_and(|p| !p.is_empty()) { frame(&c["pictures"], &text(c, "name"), 96, 96, "face") } else {
        let f = gtk::Overlay::builder().child(&gtk::Label::builder().label(letter(&text(c, "name"))).width_request(96).height_request(96).build()).css_classes(["face"]).build();
        f
    };
    f.set_halign(gtk::Align::Center);
    b.append(&f);
    for (k, class) in [("name", "name"), ("sub", "dim")] {
        let l = gtk::Label::builder().label(text(c, k)).css_classes([class]).ellipsize(gtk::pango::EllipsizeMode::End).max_width_chars(14).halign(gtk::Align::Center).build();
        b.append(&l);
    }
    b
}
pub fn star(rating: &str) -> gtk::Box {
    let b = gtk::Box::builder().spacing(3).build();
    b.append(&image("star", 16));
    b.append(&words(rating, "facts"));
    b
}
