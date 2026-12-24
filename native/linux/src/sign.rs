//! Signing in, and "Who's watching?".
use crate::cards::letter;
use crate::engine::{ask, simple, text};
use crate::style::image;
use crate::window::Ui;
use adw::prelude::*;
use gtk::glib;
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::rc::Rc;

#[derive(Clone, Copy, PartialEq)]
enum Step { Phone, Qr, Code, Password }

pub struct Sign {
    pub all: adw::ToolbarView,
    page: adw::StatusPage,
    form: gtk::ListBox,
    plain: adw::EntryRow,
    secret: adw::PasswordEntryRow,
    next: gtk::Button,
    other: gtk::Button,
    step: Cell<Step>,
    /// The code to scan: rows of dots.
    code: gtk::DrawingArea,
    dots: Rc<RefCell<Vec<String>>>,
    /// Asking whether the code was scanned stops when this goes up.
    scan: Cell<u32>,
}
/// A QR code.
pub fn dotted(size: i32, dots: Rc<RefCell<Vec<String>>>) -> gtk::DrawingArea {
    let code = gtk::DrawingArea::builder().content_width(size).content_height(size).halign(gtk::Align::Center).valign(gtk::Align::Center).css_classes(["code"]).build();
    code.update_property(&[gtk::accessible::Property::Label("QR code")]);
    code.set_draw_func(move |_, cr, w, _| {
        let d = dots.borrow();
        // Whole points, so there are no thin lines between the dots.
        let one = (f64::from(w) / (d.len() as f64 + 6.0)).floor();
        let edge = ((f64::from(w) - one * d.len() as f64) / 2.0).floor();
        cr.set_source_rgb(0.0, 0.0, 0.0);
        for (y, row) in d.iter().enumerate() {
            for (x, _) in row.bytes().enumerate().filter(|b| b.1 == b'1') { cr.rectangle(edge + x as f64 * one, edge + y as f64 * one, one, one) }
        }
        let _ = cr.fill();
    });
    code
}
impl Sign {
    pub fn new() -> Sign {
        let plain = adw::EntryRow::new();
        let secret = adw::PasswordEntryRow::builder().title("Telegram password").build();
        let form = gtk::ListBox::builder().selection_mode(gtk::SelectionMode::None).css_classes(["boxed-list"]).build();
        form.append(&plain);
        form.append(&secret);
        let next = gtk::Button::builder().css_classes(["suggested-action", "pill"]).halign(gtk::Align::Center).build();
        let other = gtk::Button::builder().css_classes(["flat"]).halign(gtk::Align::Center).build();
        let dots: Rc<RefCell<Vec<String>>> = Rc::default();
        let code = dotted(232, dots.clone());
        let column = gtk::Box::new(gtk::Orientation::Vertical, 18);
        for w in [code.upcast_ref::<gtk::Widget>(), form.upcast_ref(), next.upcast_ref(), other.upcast_ref()] { column.append(w) }
        let page = adw::StatusPage::builder().child(&adw::Clamp::builder().maximum_size(420).child(&column).build()).css_classes(["welcome"]).build();
        if let Ok(t) = gtk::gdk::Texture::from_bytes(&glib::Bytes::from_static(include_bytes!("../../../public/icon-192.png"))) { page.set_paintable(Some(&t)) }
        let all = adw::ToolbarView::builder().content(&page).extend_content_to_top_edge(true).build();
        all.add_top_bar(&adw::HeaderBar::builder().show_title(false).css_classes(["flat"]).build());
        Sign { all, page, form, plain, secret, next, other, step: Cell::new(Step::Phone), code, dots, scan: Cell::new(0) }
    }
}

impl Ui {
    pub fn connect_sign_in(self: &Rc<Self>) {
        self.pressed(&self.sign.next, |ui| ui.submit());
        self.pressed(&self.sign.other, |ui| ui.show_step(if ui.sign.step.get() == Step::Phone { Step::Qr } else { Step::Phone }, None));
        let me = Rc::downgrade(self);
        self.sign.plain.connect_entry_activated(move |_| if let Some(ui) = me.upgrade() { ui.submit() });
        let me = Rc::downgrade(self);
        self.sign.secret.connect_entry_activated(move |_| if let Some(ui) = me.upgrade() { ui.submit() });
    }
    pub fn sign_in(self: &Rc<Self>) {
        self.show_step(Step::Phone, None);
    }
    fn show_step(self: &Rc<Self>, step: Step, hint: Option<&str>) {
        let s = &self.sign;
        s.step.set(step);
        let (title, about, field) = match step {
            Step::Phone => ("Sign in to Nimbus TV", "Your movies and shows, from your own Telegram. Use the phone number of your account.".to_string(), "Phone number, like +1 555 0100"),
            Step::Qr => ("Sign in with your phone", "In Telegram on your phone, open Settings, Devices, Link Desktop Device, and point it at this code.".into(), ""),
            Step::Code => ("Enter the code", "Telegram sent a code to your Telegram app.".into(), "Code"),
            Step::Password => ("Enter your password", format!("Your account has two-step verification.{}", hint.map(|h| format!(" Hint: {h}")).unwrap_or_default()), ""),
        };
        s.page.set_title(title);
        s.page.set_description(Some(&glib::markup_escape_text(&about)));
        s.next.set_label(if step == Step::Phone { "Next" } else { "Sign in" });
        s.other.set_label(match step { Step::Phone => "Use a QR code", Step::Qr => "Use a phone number", _ => "Use another number" });
        s.form.set_visible(step != Step::Qr);
        s.next.set_visible(step != Step::Qr);
        s.code.set_visible(step == Step::Qr);
        s.scan.set(s.scan.get() + 1);
        if step == Step::Qr {
            s.dots.borrow_mut().clear();
            s.code.queue_draw();
            self.wait_for_scan();
        }
        s.plain.set_visible(step != Step::Password);
        s.secret.set_visible(step == Step::Password);
        if step != Step::Password { s.plain.set_title(field) }
        s.plain.set_text("");
        s.secret.set_text("");
        self.stages.set_visible_child_name("sign-in");
        match step { Step::Password => s.secret.grab_focus(), Step::Qr => s.other.grab_focus(), _ => s.plain.grab_focus() };
    }
    /// Shows the code, and asks every few seconds whether it was scanned. Each code works for half a minute.
    fn wait_for_scan(self: &Rc<Self>) {
        let (ui, turn) = (self.clone(), self.sign.scan.get());
        glib::spawn_future_local(async move {
            loop {
                let r = simple("qr").await;
                if ui.sign.scan.get() != turn { return }
                match r {
                    Ok(a) if a["step"] == "qr" => {
                        *ui.sign.dots.borrow_mut() = a["dots"].as_array().into_iter().flatten().filter_map(|d| d.as_str().map(Into::into)).collect();
                        ui.sign.code.queue_draw();
                    }
                    Ok(a) => return ui.next_step(&a),
                    Err(p) => { ui.show_step(Step::Phone, None); return ui.trouble(p) }
                }
                glib::timeout_future_seconds(3).await;
                if ui.sign.scan.get() != turn { return }
            }
        });
    }
    fn next_step(self: &Rc<Self>, a: &Value) {
        match a["step"].as_str() {
            Some("code") => self.show_step(Step::Code, None),
            Some("password") => self.show_step(Step::Password, a["hint"].as_str()),
            _ => { self.save(text(a, "saved")); self.enter() }
        }
    }
    fn submit(self: &Rc<Self>) {
        let (s, step) = (&self.sign, self.sign.step.get());
        let value = if step == Step::Password { s.secret.text() } else { s.plain.text() };
        if step == Step::Qr || value.trim().is_empty() || !s.next.is_sensitive() { return }
        let request = match step {
            Step::Qr => return,
            Step::Phone => json!({ "call": "sendCode", "phone": value.as_str() }),
            Step::Code => json!({ "call": "code", "code": value.as_str() }),
            Step::Password => json!({ "call": "password", "password": value.as_str() }),
        };
        let busy = |ui: &Rc<Ui>, on: bool| {
            let s = &ui.sign;
            for w in [s.next.upcast_ref::<gtk::Widget>(), s.other.upcast_ref(), s.form.upcast_ref()] { w.set_sensitive(!on) }
            s.next.set_label(if on { "One moment…" } else if s.step.get() == Step::Phone { "Next" } else { "Sign in" });
        };
        busy(self, true);
        let ui = self.clone();
        glib::spawn_future_local(async move {
            let r = ask(request).await;
            busy(&ui, false);
            match r { Ok(a) => ui.next_step(&a), Err(p) => ui.trouble(p) }
        });
    }

    // ---- who's watching ------------------------------------------------------------------------

    pub fn who(self: &Rc<Self>) {
        let ui = self.clone();
        glib::spawn_future_local(async move {
            match simple("tvProfiles").await { Ok(p) => ui.who_of(&p), Err(p) => ui.trouble(p) }
        });
    }
    pub fn who_of(self: &Rc<Self>, p: &Value) {
        let there = self.who.widget_name();
        if self.at("who") && there == p["list"].to_string() { return }
        self.who.set_widget_name(&p["list"].to_string());
        while let Some(c) = self.who.first_child() { self.who.remove(&c) }
        self.who.append(&adw::HeaderBar::builder().show_title(false).css_classes(["flat"]).build());
        let all = gtk::Box::builder().orientation(gtk::Orientation::Vertical).spacing(36).valign(gtk::Align::Center).vexpand(true).margin_bottom(60).build();
        all.append(&gtk::Label::builder().label("Who's watching?").css_classes(["huge", "long"]).build());
        let faces = crate::style::flowing(20);
        faces.set_halign(gtk::Align::Center);
        for x in p["list"].as_array().into_iter().flatten() {
            let name = text(x, "name");
            let b = gtk::Box::builder().orientation(gtk::Orientation::Vertical).spacing(12).build();
            let face = gtk::Overlay::builder().child(&gtk::Label::builder().label(letter(&name)).width_request(128).height_request(128).css_classes(["avatar", "large", &format!("a{}", x["picture"].as_i64().unwrap_or(0) % 8)]).build()).build();
            if x["kid"] == true { face.add_overlay(&gtk::Label::builder().label("KIDS").css_classes(["badge"]).halign(gtk::Align::Center).valign(gtk::Align::End).build()) }
            b.append(&face);
            let line = gtk::Box::builder().spacing(6).halign(gtk::Align::Center).build();
            line.append(&gtk::Label::builder().label(&name).css_classes(["facts"]).build());
            if x["pin"] == true { line.append(&image("lock", 14)) }
            b.append(&line);
            let b = gtk::Button::builder().child(&b).css_classes(["card"]).build();
            let (id, pin) = (text(x, "id"), x["pin"] == true);
            self.pressed(&b, move |ui| if pin { ui.ask_pin(&id, &name) } else { ui.watch_as(&id, "") });
            faces.append(&b);
        }
        all.append(&faces);
        self.who.append(&all);
        // It would go on counting for whoever is next.
        self.leave_film();
        self.stages.set_visible_child_name("who");
        if let Some(b) = faces.first_child() { b.grab_focus(); }
    }
    fn watch_as(self: &Rc<Self>, id: &str, pin: &str) {
        self.act(json!({ "call": "tvProfile", "id": id, "pin": pin }), |ui| {
            ui.stages.set_visible_child_name("app");
            ui.clear();
            ui.section(json!({ "call": "tvHome" }));
            ui.redraw();
        });
    }
    fn ask_pin(self: &Rc<Self>, id: &str, name: &str) {
        let id = id.to_string();
        self.pin_of(&format!("{name}'s PIN"), "Watch", move |ui, pin| ui.watch_as(&id, pin));
    }
    pub fn pin_of(self: &Rc<Self>, title: &str, yes: &str, then: impl Fn(&Rc<Ui>, &str) + 'static) {
        let pin = gtk::PasswordEntry::builder().placeholder_text("PIN").activates_default(true).show_peek_icon(false).build();
        let d = adw::AlertDialog::new(Some(title), None);
        d.set_extra_child(Some(&pin));
        d.add_responses(&[("cancel", "Cancel"), ("ok", yes)]);
        d.set_default_response(Some("ok"));
        d.set_close_response("cancel");
        d.set_response_appearance("ok", adw::ResponseAppearance::Suggested);
        let (me, p) = (Rc::downgrade(self), pin.clone());
        d.connect_response(Some("ok"), move |_, _| if let Some(ui) = me.upgrade() { then(&ui, &p.text()) });
        d.present(Some(&self.window));
        pin.grab_focus();
    }
}
