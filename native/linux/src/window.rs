//! The window: starting, the bar at the top, and going from page to page. What's on a page is in pages.rs.
use crate::cards::{letter, look};
use crate::engine::{ask, cache, keep, simple, text, Problem};
use crate::pages::Page;
use crate::sign::Sign;
use crate::style::{image, round, words};
use adw::prelude::*;
use gtk::{gio, glib};
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::rc::Rc;

pub struct Ui {
    pub window: adw::ApplicationWindow,
    /// loading, sign-in, who, app or film.
    pub stages: gtk::Stack,
    pub toasts: adw::ToastOverlay,
    pub sign: Sign,
    pub who: gtk::Box,
    pub film: crate::film::Film,
    pub outside: crate::outside::Outside,
    pub places: gtk::Stack,
    /// Carries a title's picture between its card and its page.
    pub air: crate::flight::Flight,
    /// The card that was chosen just now.
    pub lifted: RefCell<Option<crate::cards::Lifted>>,
    /// The watch party, under the pages; and what it says now.
    party: gtk::Box,
    going: gtk::Label,
    party_was: RefCell<Value>,
    pub pages: RefCell<Vec<Rc<Page>>>,
    bar: adw::HeaderBar,
    links: Vec<(gtk::Button, Value)>,
    /// The links in the bar, and the name before them.
    wide: Vec<gtk::Widget>,
    pub split: adw::OverlaySplitView,
    /// Where things came from, in the sidebar.
    from: gtk::Box,
    sources: RefCell<Value>,
    pub kid: Cell<bool>,
    beside: Cell<bool>,
    narrow: Cell<bool>,
    me: gtk::MenuButton,
    set: gtk::Button,
    pub demo: bool,
    refreshing: Cell<bool>,
    listening: Cell<bool>,
    told_keyring: Cell<bool>,
    /// The problem that's being shown: the same one again isn't put over it.
    telling: RefCell<String>,
    made: Cell<u32>,
}

const LINKS: [(&str, &str, &str); 6] = [("home", "Home", ""), ("movies", "Movies", "movies"), ("shows", "Shows", "series"), ("anime", "Anime", "anime"), ("list", "My List", ""), ("downloaded", "Downloads", "")];
fn place(name: &str, cat: &str) -> Value {
    match name {
        "home" => json!({ "call": "tvHome" }),
        "list" => json!({ "call": "tvMyListPage" }),
        "downloaded" => json!({ "call": "tvDownloads" }),
        _ => json!({ "call": "tvBrowse", "cat": cat }),
    }
}

impl Ui {
    pub fn new(app: &adw::Application, demo: bool) -> Rc<Ui> {
        let bar = adw::HeaderBar::builder().show_title(false).css_classes(["overhead", "clear"]).build();
        let logo = gtk::Image::builder().pixel_size(28).margin_start(8).build();
        if let Ok(t) = gtk::gdk::Texture::from_bytes(&glib::Bytes::from_static(include_bytes!("../../../public/icon-192.png"))) {
            logo.set_paintable(Some(&t));
        }
        bar.pack_start(&logo);
        let brand = words("Nimbus TV", "brand");
        brand.set_margin_end(14);
        bar.pack_start(&brand);
        let low = gtk::Box::builder().homogeneous(true).css_classes(["overhead", "solid"]).build();
        let mut links = vec![];
        let mut wide: Vec<gtk::Widget> = vec![logo.upcast(), brand.upcast()];
        // The sidebar, for the look that has one.
        let side = gtk::Box::builder().orientation(gtk::Orientation::Vertical).css_classes(["aside"]).build();
        let top = gtk::Box::builder().spacing(10).margin_start(18).margin_top(14).margin_bottom(14).build();
        let mark = gtk::Image::builder().pixel_size(32).build();
        mark.set_paintable(wide[0].downcast_ref::<gtk::Image>().and_then(|l| l.paintable()).as_ref());
        top.append(&mark);
        top.append(&words("Nimbus TV", "brand"));
        side.append(&top);
        let beside = |icon: &str, name: &str| {
            let inside = gtk::Box::builder().spacing(14).build();
            inside.append(&image(icon, 20));
            inside.append(&gtk::Label::new(Some(name)));
            gtk::Button::builder().child(&inside).css_classes(["aside-link"]).build()
        };
        for (icon, name, cat) in LINKS {
            let b = gtk::Button::builder().label(name).css_classes(["goto"]).build();
            bar.pack_start(&b);
            wide.push(b.clone().upcast());
            links.push((b, place(icon, cat)));
            // No room for a sixth one at the bottom; Settings leads there.
            if icon == "downloaded" { continue }
            let inside = gtk::Box::builder().orientation(gtk::Orientation::Vertical).spacing(2).build();
            inside.append(&image(icon, 24));
            inside.append(&gtk::Label::new(Some(name)));
            let b = gtk::Button::builder().child(&inside).css_classes(["tab"]).build();
            low.append(&b);
            links.push((b, place(icon, cat)));
        }
        for (icon, name, cat) in LINKS {
            let b = beside(icon, name);
            side.append(&b);
            links.push((b, place(icon, cat)));
        }
        let from = gtk::Box::builder().orientation(gtk::Orientation::Vertical).vexpand(true).margin_top(18).build();
        side.append(&from);
        let also = beside("settings", "Settings");
        also.set_margin_bottom(12);
        side.append(&also);
        let me = gtk::MenuButton::builder().css_classes(["flat"]).tooltip_text("Profile").valign(gtk::Align::Center).build();
        bar.pack_end(&me);
        let settings = round("settings", "Settings", 22);
        let search = round("search", "Search (Ctrl+F)", 22);
        bar.pack_end(&settings);
        bar.pack_end(&search);

        let places = gtk::Stack::builder().transition_type(gtk::StackTransitionType::Crossfade).transition_duration(160).build();
        let party = gtk::Box::builder().spacing(14).css_classes(["party"]).visible(false).build();
        let over = gtk::Box::builder().orientation(gtk::Orientation::Vertical).build();
        // What's being added or downloaded, over the corner of the pages.
        let going = gtk::Label::builder().css_classes(["going"]).halign(gtk::Align::End).valign(gtk::Align::End).margin_end(20).margin_bottom(18).visible(false).can_target(false).ellipsize(gtk::pango::EllipsizeMode::End).max_width_chars(48).build();
        let under = gtk::Overlay::builder().child(&places).build();
        let air = crate::flight::Flight::new();
        under.add_overlay(&air);
        under.add_overlay(&going);
        over.append(&under);
        over.append(&party);
        let all = adw::ToolbarView::builder().content(&over).extend_content_to_top_edge(true).build();
        all.add_top_bar(&bar);
        all.add_bottom_bar(&low);
        all.set_reveal_bottom_bars(false);
        let toasts = adw::ToastOverlay::new();
        let aside = gtk::ScrolledWindow::builder().hscrollbar_policy(gtk::PolicyType::Never).child(&side).build();
        let split = adw::OverlaySplitView::builder().content(&all).sidebar(&aside).show_sidebar(false).min_sidebar_width(230.0).max_sidebar_width(230.0).enable_show_gesture(false).enable_hide_gesture(false).build();
        let stages = gtk::Stack::builder().transition_type(gtk::StackTransitionType::Crossfade).transition_duration(260).build();
        let sign = Sign::new();
        let who = gtk::Box::builder().orientation(gtk::Orientation::Vertical).css_classes(["welcome"]).build();
        let film = crate::film::Film::new();
        stages.add_named(&sign.all, Some("sign-in"));
        stages.add_named(&who, Some("who"));
        stages.add_named(&split, Some("app"));
        // Also what's said during a film.
        toasts.set_child(Some(&stages));
        stages.add_named(&film.all, Some("film"));
        let window = adw::ApplicationWindow::builder().application(app).title(crate::engine::NAME).default_width(1280).default_height(760).width_request(360).height_request(320).content(&toasts).build();
        // Narrow, the links are at the bottom, like on a phone.
        let narrow = adw::Breakpoint::new(adw::BreakpointCondition::parse("max-width: 940sp").expect("a condition"));
        narrow.add_setter(&all, "reveal-bottom-bars", Some(&true.to_value()));
        window.add_breakpoint(narrow.clone());

        let ui = Rc::new(Ui { window, stages, toasts, sign, who, film, outside: Default::default(), places, air, lifted: RefCell::default(), party, going, party_was: RefCell::default(), pages: RefCell::default(), bar, links, wide, split, from, sources: RefCell::default(), kid: Cell::new(false), beside: Cell::new(false), narrow: Cell::new(false), me, set: settings.clone(), demo, refreshing: Cell::new(false), listening: Cell::new(false), told_keyring: Cell::new(false), telling: RefCell::default(), made: Cell::new(0) });
        for (b, to) in &ui.links {
            let (me, to) = (Rc::downgrade(&ui), to.clone());
            b.connect_clicked(move |_| if let Some(ui) = me.upgrade() { ui.section(to.clone()) });
        }
        for on in [true, false] {
            let me = Rc::downgrade(&ui);
            let then = move |_: &adw::Breakpoint| if let Some(ui) = me.upgrade() { ui.narrow.set(on); ui.frame() };
            if on { narrow.connect_apply(then); } else { narrow.connect_unapply(then); }
        }
        ui.pressed(&also, |ui| ui.section(json!({ "call": "tvSettings" })));
        ui.pressed(&search, |ui| ui.search());
        ui.pressed(&settings, |ui| ui.open(json!({ "call": "tvSettings" })));
        ui.action("search", |ui| if ui.at("app") { ui.search() });
        ui.action("refresh", |ui| ui.refresh());
        ui.action("back", |ui| ui.back());
        ui.action("sign-out", |ui| ui.ask_sign_out());
        ui.action("profiles", |ui| ui.open(json!({ "call": "tvProfiles" })));
        ui.action("settings", |ui| if ui.at("app") && !ui.kid.get() && !ui.pages.borrow().last().is_some_and(|p| p.call.borrow()["call"] == "tvSettings") { ui.open(json!({ "call": "tvSettings" })) });
        ui.action("switch", |ui| ui.act(json!({ "call": "tvSwitch" }), |ui| ui.who()));
        let act = gio::SimpleAction::new("do", Some(glib::VariantTy::STRING));
        let me = Rc::downgrade(&ui);
        act.connect_activate(move |_, v| {
            let (Some(ui), Some(what)) = (me.upgrade(), v.and_then(|v| v.str()).and_then(|v| serde_json::from_str::<Value>(v).ok())) else { return };
            if what["words"].is_string() { return ui.does(&what) }
            if what["open"].is_object() { return ui.open(what["open"].clone()) }
            let Some(about) = what["sure"].as_str() else { return ui.act(what, |ui| ui.redraw()) };
            let name = text(&what, "name");
            let mut call = what.clone();
            call.as_object_mut().map(|o| { o.remove("sure"); o.remove("name") });
            // Its page is about nothing then.
            ui.sure(&format!("Remove “{name}”?"), about, "Remove", move |ui| ui.act(call.clone(), |ui| { ui.say("Removed"); ui.back() }));
        });
        ui.window.add_action(&act);
        let keys = gtk::EventControllerKey::builder().propagation_phase(gtk::PropagationPhase::Bubble).build();
        let me = Rc::downgrade(&ui);
        keys.connect_key_pressed(move |_, key, _, state| {
            let Some(ui) = me.upgrade() else { return glib::Propagation::Proceed };
            if ui.at("film") { return ui.film_key(key) }
            // (A field that's typed in uses Backspace itself, so it doesn't get here.)
            let back = key == gtk::gdk::Key::Escape || key == gtk::gdk::Key::BackSpace && !gtk::prelude::GtkWindowExt::focus(&ui.window).is_some_and(|w| w.is::<gtk::Text>());
            if back && ui.at("app") { ui.back(); return glib::Propagation::Stop }
            // Not while something is being typed: a field keeps its own keys, and an accelerator wouldn't leave it this one.
            if key == gtk::gdk::Key::question && ui.at("app") && ui.window.visible_dialog().is_none() {
                if ui.pages.borrow().last().is_none_or(|p| p.call.borrow()["call"] != "tvKeys") { ui.open(json!({ "call": "tvKeys" })) }
                return glib::Propagation::Stop;
            }
            if key == gtk::gdk::Key::slash && ui.at("app") && ui.window.visible_dialog().is_none() { let _ = WidgetExt::activate_action(&ui.window, "win.search", None); return glib::Propagation::Stop }
            // Ctrl and a number: the places, in the order they're in (each is there twice, for wide and narrow windows).
            if let Some(n) = key.to_unicode().and_then(|c| c.to_digit(10)).filter(|n| *n > 0 && state.contains(gtk::gdk::ModifierType::CONTROL_MASK) && ui.at("app")) {
                if let Some((_, to)) = ui.links.get((n as usize - 1) * 2) { ui.section(to.clone()); return glib::Propagation::Stop }
            }
            glib::Propagation::Proceed
        });
        ui.window.add_controller(keys);
        // A message that's shown takes Escape for itself, and people mean the page: so that's looked at first. Menus and dialogs keep theirs.
        let out = gtk::EventControllerKey::builder().propagation_phase(gtk::PropagationPhase::Capture).build();
        let me = Rc::downgrade(&ui);
        out.connect_key_pressed(move |c, key, _, _| {
            let Some(ui) = me.upgrade().filter(|ui| key == gtk::gdk::Key::Escape && ui.window.visible_dialog().is_none()) else { return glib::Propagation::Proceed };
            // (An open menu is a small window of its own.)
            if c.current_event().and_then(|e| e.surface()) != ui.window.surface() || gtk::prelude::GtkWindowExt::focus(&ui.window).is_some_and(|f| f.ancestor(gtk::Popover::static_type()).is_some()) { return glib::Propagation::Proceed }
            if ui.at("film") { return ui.film_key(key) }
            if ui.at("app") { ui.back(); return glib::Propagation::Stop }
            glib::Propagation::Proceed
        });
        ui.window.add_controller(out);
        let mouse = gtk::GestureClick::builder().button(8).build();
        let me = Rc::downgrade(&ui);
        mouse.connect_pressed(move |_, _, _, _| if let Some(ui) = me.upgrade() { ui.back() });
        ui.window.add_controller(mouse);
        for n in ["default-width", "default-height", "maximized", "fullscreened"] { ui.window.connect_notify_local(Some(n), |_, _| look()); }
        let me = Rc::downgrade(&ui);
        // The place in a film is on its way before the window is gone.
        ui.window.connect_close_request(move |_| { if let Some(ui) = me.upgrade() { ui.leave_film() } glib::Propagation::Proceed });
        ui.connect_sign_in();
        ui.connect_film();
        ui
    }

    pub fn at(&self, stage: &str) -> bool {
        self.stages.visible_child_name().as_deref() == Some(stage)
    }
    pub fn pressed(self: &Rc<Self>, b: &gtk::Button, f: impl Fn(&Rc<Ui>) + 'static) {
        let me = Rc::downgrade(self);
        b.connect_clicked(move |_| if let Some(ui) = me.upgrade() { f(&ui) });
    }
    fn action(self: &Rc<Self>, name: &str, f: impl Fn(&Rc<Ui>) + 'static) {
        let a = gio::SimpleAction::new(name, None);
        let me = Rc::downgrade(self);
        a.connect_activate(move |_, _| if let Some(ui) = me.upgrade() { f(&ui) });
        self.window.add_action(&a);
    }
    pub fn say(&self, words: &str) {
        self.toasts.add_toast(adw::Toast::new(&glib::markup_escape_text(words)));
    }
    /// Shows a problem, with its code for whoever is asked about it.
    pub fn trouble(self: &Rc<Self>, p: Problem) {
        if p.signed_out { self.signed_out() }
        if p.code == "CANCELLED" || *self.telling.borrow() == p.text { return }
        self.telling.replace(p.text.clone());
        let d = adw::AlertDialog::new(None, Some(&p.text));
        d.add_responses(&[("copy", "Copy details"), ("ok", "OK")]);
        d.set_default_response(Some("ok"));
        d.set_close_response("ok");
        let me = Rc::downgrade(self);
        d.connect_closed(move |_| if let Some(ui) = me.upgrade() { ui.telling.take(); });
        let clipboard = self.window.clipboard();
        d.connect_response(Some("copy"), move |_, _| clipboard.set_text(&format!("{}\n{} (Linux): {}", p.text, crate::engine::NAME, p.code)));
        d.present(Some(&self.window));
    }
    /// Asks before something that can't be taken back.
    pub fn sure(self: &Rc<Self>, title: &str, about: &str, yes: &str, then: impl Fn(&Rc<Ui>) + 'static) {
        let d = adw::AlertDialog::new(Some(title), Some(about));
        d.add_responses(&[("cancel", "Cancel"), ("yes", yes)]);
        d.set_response_appearance("yes", adw::ResponseAppearance::Destructive);
        d.set_close_response("cancel");
        let me = Rc::downgrade(self);
        d.connect_response(Some("yes"), move |_, _| if let Some(ui) = me.upgrade() { then(&ui) });
        d.present(Some(&self.window));
    }
    /// Asks the engine to do something, and shows what goes wrong.
    pub fn act(self: &Rc<Self>, what: Value, then: impl FnOnce(&Rc<Ui>) + 'static) {
        let ui = self.clone();
        glib::spawn_future_local(async move {
            match ask(what).await {
                Ok(a) => {
                    if let Some(words) = a["say"].as_str() { ui.say(words) }
                    if a["subs"].is_object() { ui.subtitles_found(&a["subs"]) }
                    then(&ui)
                }
                Err(p) => { ui.side_fill(); ui.trouble(p) }
            }
        });
    }

    // ---- starting ------------------------------------------------------------------------------

    pub fn start(self: &Rc<Self>) {
        self.sign.welcome.wait();
        self.listen_to_phones();
        let ui = self.clone();
        glib::spawn_future_local(async move {
            let _ = ask(json!({ "call": "settings", "at": glib::user_config_dir().join(crate::engine::ID).join("settings.json") })).await;
            let saved = if ui.demo { None } else { gio::spawn_blocking(keep::read).await.ok().flatten() };
            let saved = match saved {
                None if !ui.demo => ui.take_over().await.unwrap_or_else(|p| {
                    ui.sign_in();
                    ui.trouble(p);
                    None
                }),
                s => s,
            };
            let had = saved.is_some();
            let mut r = ui.begin(saved).await;
            if r.is_err() && had {
                // An unreadable saved sign-in shouldn't stop a new one.
                r = ui.begin(None).await;
            }
            match r {
                Ok(true) => ui.enter(),
                Ok(_) => ui.sign_in(),
                Err(p) => { ui.sign_in(); ui.trouble(p) }
            }
        });
    }
    /// The sign-in, settings and the rest of the app this one replaces.
    async fn take_over(&self) -> Result<Option<String>, Problem> {
        if ask(json!({ "call": "carryOver", "app": "tv" })).await? != true { return Ok(None) }
        let earlier = gio::spawn_blocking(|| crate::earlier::find("Nimbus TV")).await.unwrap_or_default();
        if earlier.is_null() { return Ok(None) }
        Ok(ask(json!({ "call": "carryOver", "app": "tv", "earlier": earlier, "cache": cache() })).await?.as_str().map(Into::into))
    }
    /// Whether someone is signed in.
    async fn begin(&self, saved: Option<String>) -> Result<bool, Problem> {
        let name = glib::os_info("PRETTY_NAME").unwrap_or_else(|| "Linux".into());
        let a = ask(json!({ "call": "start", "app": "tv", "device": format!("Nimbus TV on {name}"), "saved": saved, "cache": cache(), "demo": self.demo })).await?;
        Ok(a["signedIn"] == true)
    }
    pub fn save(self: &Rc<Self>, saved: String) {
        if self.demo || saved.is_empty() { return }
        let ui = self.clone();
        glib::spawn_future_local(async move {
            let kept = gio::spawn_blocking(move || keep::write(&saved)).await.unwrap_or(false);
            if !kept && !ui.told_keyring.replace(true) {
                ui.trouble(Problem { text: "This computer has no keyring to keep your sign-in safe, so you'll need to sign in again next time.".into(), code: "NO_KEYRING".into(), signed_out: false });
            }
        });
    }
    pub fn enter(self: &Rc<Self>) {
        let ui = self.clone();
        glib::spawn_future_local(async move {
            // Who's watching comes before the app, not after a glance at it.
            let people = simple("tvProfiles").await.unwrap_or_default();
            ui.section(json!({ "call": "tvHome" }));
            if people["ask"] == true { ui.who_of(&people) } else {
                crate::welcome::enter(&ui.split, &ui.sign.welcome.all);
                ui.stages.set_visible_child_name("app");
            }
            ui.refresh();
            ui.listen();
        });
    }
    /// Reads what's new in Telegram.
    pub fn refresh(self: &Rc<Self>) {
        if self.refreshing.replace(true) { return }
        let ui = self.clone();
        glib::spawn_future_local(async move {
            let r = async { let a = simple("ready").await?; ui.save(text(&a, "saved")); simple("refresh").await }.await;
            ui.refreshing.set(false);
            match r {
                Err(p) if p.signed_out => ui.trouble(p),
                // Home says what's wrong while there's nothing to show.
                Err(p) if ui.pages.borrow().last().is_some_and(|x| x.shows_something()) && p.code != "CANCELLED" => ui.say(&p.text),
                _ => {}
            }
            ui.redraw();
        });
    }
    /// Draws again whenever the engine knows something new.
    fn listen(self: &Rc<Self>) {
        if self.listening.replace(true) { return }
        let (tell, news) = async_channel::bounded(1);
        std::thread::spawn(move || {
            let mut seen = json!(0);
            loop {
                match crate::engine::now(json!({ "call": "tvWait", "seen": seen })) {
                    Ok(v) if v != seen => seen = v,
                    Ok(_) => continue,
                    // Signed out: it starts again with the next account.
                    Err(_) => { seen = json!(0); std::thread::sleep(std::time::Duration::from_secs(1)) }
                }
                if tell.send_blocking(()).is_err() { return }
                std::thread::sleep(std::time::Duration::from_millis(250));
            }
        });
        let me = Rc::downgrade(self);
        glib::spawn_future_local(async move {
            while news.recv().await.is_ok() {
                let Some(ui) = me.upgrade() else { return };
                ui.redraw();
            }
        });
        let me = Rc::downgrade(self);
        let going = Rc::downgrade(self);
        glib::timeout_add_seconds_local(2, move || { let Some(ui) = going.upgrade() else { return glib::ControlFlow::Break }; glib::spawn_future_local(async move { ui.show_going().await }); glib::ControlFlow::Continue });
        glib::timeout_add_seconds_local(300, move || { let Some(ui) = me.upgrade() else { return glib::ControlFlow::Break }; if ui.at("app") { ui.refresh() } glib::ControlFlow::Continue });
    }
    pub fn redraw(self: &Rc<Self>) {
        self.side_fill();
        if !self.at("app") && !self.at("who") { return }
        let ui = self.clone();
        glib::spawn_future_local(async move {
            if let Ok(p) = simple("tvProfiles").await {
                if p["ask"] == true { return ui.who_of(&p) }
                if ui.at("who") { ui.stages.set_visible_child_name("app") }
                ui.show_me(&p);
            }
            let page = ui.pages.borrow().last().cloned();
            if let Some(page) = page { ui.fill(&page) }
            ui.party_bar().await;
        });
    }
    /// Every other second: what's being added or downloaded.
    async fn show_going(self: &Rc<Self>) {
        let a = if self.at("app") { simple("tvGoing").await.unwrap_or_default() } else { Value::Null };
        if a.is_object() { self.going.set_text(&match a["part"].as_f64() { Some(p) if !text(&a, "words").contains('%') => format!("{} · {}%", text(&a, "words"), (p * 100.0) as u32), _ => text(&a, "words") }) }
        self.going.set_visible(a.is_object());
    }
    /// The watch party this is in, or could be in; and its video, when that comes on.
    async fn party_bar(self: &Rc<Self>) {
        if !self.at("app") { return }
        let Ok(a) = simple("tvParty").await else { return };
        if let Some(w) = a["say"].as_str() { self.say(w) }
        if let Some(key) = a["open"]["key"].as_str() { if !self.at("film") && !self.film.is_small() { self.play_on(a["open"]["id"].as_str(), key, false, None, None, false) } }
        let b = &a["bar"];
        if *self.party_was.borrow() == *b { return }
        self.party_was.replace(b.clone());
        while let Some(c) = self.party.first_child() { self.party.remove(&c) }
        self.party.set_visible(b.is_object());
        if !b.is_object() { return }
        self.party.append(&image("together", 24));
        let say = gtk::Box::builder().orientation(gtk::Orientation::Vertical).valign(gtk::Align::Center).build();
        for (what, class) in [("words", "facts"), ("bad", "error")] {
            if let Some(w) = b[what].as_str() { let l = words(w, class); l.set_wrap(true); l.set_xalign(0.0); l.set_hexpand(true); say.append(&l) }
        }
        self.party.append(&say);
        for x in b["acts"].as_array().into_iter().flatten() {
            let w = crate::more::button(&text(x, "words"), if x["main"] == true { "play" } else { "other" });
            w.set_valign(gtk::Align::Center);
            w.set_widget_name(&format!("party {}", text(x, "id")));
            let x = x.clone();
            self.pressed(&w, move |ui| ui.does(&x));
            self.party.append(&w);
        }
    }
    fn show_me(self: &Rc<Self>, p: &Value) {
        let Some(who) = p["list"].as_array().and_then(|l| l.iter().find(|x| x["id"] == p["active"])) else { return };
        let face = gtk::Label::builder().label(letter(&text(who, "name"))).width_request(32).height_request(32).css_classes(["avatar", "mini", &format!("a{}", who["picture"].as_i64().unwrap_or(0) % 8)]).build();
        self.me.set_child(Some(&face));
        self.me.set_tooltip_text(Some(&text(who, "name")));
        let menu = gio::Menu::new();
        if p["list"].as_array().is_some_and(|l| l.len() > 1) { menu.append(Some("Switch profile"), Some("win.switch")) }
        menu.append(Some("Look for new videos"), Some("win.refresh"));
        // Kids can't change profiles, settings or sign out.
        self.kid.set(who["kid"] == true);
        self.beside.set(p["layout"] == "sidebar");
        if *self.sources.borrow() != p["sources"] {
            self.sources.replace(p["sources"].clone());
            while let Some(c) = self.from.first_child() { self.from.remove(&c) }
            let all: Vec<_> = p["sources"].as_array().into_iter().flatten().collect();
            if !all.is_empty() { self.from.append(&words("SOURCES", "aside-title")) }
            for s in all {
                let inside = gtk::Box::builder().spacing(8).build();
                let name = gtk::Label::builder().label(text(s, "name")).xalign(0.0).hexpand(true).ellipsize(gtk::pango::EllipsizeMode::End).build();
                inside.append(&name);
                inside.append(&words(&s["count"].to_string(), "aside-count"));
                let b = gtk::Button::builder().child(&inside).css_classes(["aside-link", "from"]).build();
                let id = s["id"].clone();
                b.set_widget_name(id.as_str().unwrap_or_default());
                self.pressed(&b, move |ui| ui.section(json!({ "call": "tvSource", "id": id })));
                self.from.append(&b);
            }
            if let Some(p) = self.pages.borrow().last() { self.mark(p) }
        }
        self.frame();
        if who["kid"] != true { menu.append(Some("Profiles…"), Some("win.profiles")) }
        if who["kid"] != true { menu.append(Some("Sign out"), Some("win.sign-out")) }
        self.me.set_menu_model(Some(&menu));
    }
    /// What's around the pages: the bar's links, the ones below, or the sidebar.
    fn frame(&self) {
        let (narrow, side) = (self.narrow.get(), self.beside.get() && !self.narrow.get());
        for w in &self.wide { w.set_visible(!side && (!narrow || !w.has_css_class("goto"))) }
        self.set.set_visible(!self.kid.get() && !side);
        if let Some(b) = self.from.next_sibling() { b.set_visible(!self.kid.get()) }
        self.split.set_show_sidebar(side);
    }
    fn ask_sign_out(self: &Rc<Self>) {
        self.sure("Sign out of this computer?", "Your videos stay in Telegram.", "Sign out", |ui| {
            let ui = ui.clone();
            ui.sign.welcome.wait();
            ui.stages.set_visible_child_name("sign-in");
            glib::spawn_future_local(async move {
                let _ = simple("signOut").await;
                ui.signed_out();
            });
        });
    }
    pub fn signed_out(self: &Rc<Self>) {
        let ui = self.clone();
        self.leave_film();
        self.clear();
        crate::cards::forget_pictures();
        glib::spawn_future_local(async move {
            if !ui.demo { let _ = gio::spawn_blocking(keep::clear).await; }
            let _ = ui.begin(None).await;
            ui.sign_in();
        });
    }

    // ---- going around --------------------------------------------------------------------------

    pub fn clear(&self) {
        for p in self.pages.take() { self.places.remove(&p.root) }
    }
    /// One of the main places: nothing to go back to.
    pub fn section(self: &Rc<Self>, call: Value) {
        if self.pages.borrow().len() == 1 && self.pages.borrow()[0].call.borrow()["call"] == call["call"] && self.pages.borrow()[0].call.borrow()["cat"] == call["cat"] && self.pages.borrow()[0].call.borrow()["id"] == call["id"] {
            return self.pages.borrow()[0].to_top();
        }
        let old = self.pages.take();
        self.open(call);
        for p in old { self.forget_later(p) }
    }
    /// Once it has faded away.
    fn forget_later(self: &Rc<Self>, p: Rc<Page>) {
        let places = self.places.clone();
        glib::timeout_add_local_once(std::time::Duration::from_millis(400), move || if p.root.parent().is_some() { places.remove(&p.root) });
    }
    pub fn search(self: &Rc<Self>) {
        let there = self.pages.borrow().last().filter(|p| p.call.borrow()["call"] == "tvSearch").cloned();
        match there { Some(p) => p.focus(), None => self.open(json!({ "call": "tvSearch", "query": "" })) }
    }
    pub fn open(self: &Rc<Self>, call: Value) {
        self.made.set(self.made.get() + 1);
        if let Some(p) = self.pages.borrow().last() { p.leaves(gtk::prelude::RootExt::focus(&self.window)) }
        let page = Page::new(self, call);
        let name = format!("page {}", self.made.get());
        self.places.add_named(&page.root, Some(&name));
        self.places.set_visible_child(&page.root);
        self.pages.borrow_mut().push(page.clone());
        self.arrived(&page);
        self.fill(&page);
        // Worked out now, rather than one every few seconds.
        if page.call.borrow()["call"] == "tvSort" { glib::spawn_future_local(async { let _ = simple("tvSortNow").await; }); }
    }
    pub fn back(self: &Rc<Self>) {
        if self.at("film") { return self.close_film() }
        if self.pages.borrow().len() < 2 { return }
        let gone = self.pages.borrow_mut().pop();
        let Some(page) = self.pages.borrow().last().cloned() else { return };
        let back = gone.as_ref().and_then(|p| self.lowered(p));
        self.places.set_visible_child(&page.root);
        self.arrived(&page);
        self.fill(&page);
        page.returns();
        if let Some(go) = back { go() }
        if let Some(p) = gone { self.forget_later(p) }
    }
    fn arrived(&self, page: &Rc<Page>) {
        self.mark(page);
        self.cover(page);
        if page.call.borrow()["call"] == "tvHome" { self.window.set_title(Some("Home")) }
        look();
    }
    /// The link of where it is.
    fn mark(&self, page: &Rc<Page>) {
        let (root, here) = (self.pages.borrow().first().cloned(), page.call.borrow().clone());
        let was = self.links.iter().position(|l| l.0.has_css_class("on") && l.0.has_css_class("goto"));
        for (n, (b, to)) in self.links.iter().enumerate() {
            let on = root.as_ref().is_some_and(|r| { let c = r.call.borrow(); c["call"] == to["call"] && c["cat"] == to["cat"] }) && here["call"] != "tvSearch" && here["call"] != "tvSettings";
            if on && was != Some(n) {
                b.remove_css_class("hop-on");
                b.remove_css_class("hop-back");
                if let Some(was) = was { b.add_css_class(if was < n { "hop-on" } else { "hop-back" }) }
            }
            if on { b.add_css_class("on") } else { b.remove_css_class("on") }
        }
        let mut b = self.from.first_child();
        while let Some(w) = b {
            if here["call"] == "tvSource" && here["id"] == w.widget_name().as_str() { w.add_css_class("on") } else { w.remove_css_class("on") }
            b = w.next_sibling();
        }
    }
    /// The bar is clear over a big picture, and solid once that's scrolled away.
    pub fn cover(&self, page: &Page) {
        let clear = page.under.get() && page.scrolled() < 24.0;
        self.bar.remove_css_class(if clear { "solid" } else { "clear" });
        self.bar.add_css_class(if clear { "clear" } else { "solid" });
    }
}
