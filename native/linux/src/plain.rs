//! Pages the engine describes itself: words, lines and buttons (native/core/src/plain.rs says what can be on them).
use crate::engine::{ask, text, Problem};
use crate::more::{button, column, line, wide};
use crate::style::{flowing, image, story, words};
use crate::window::Ui;
use adw::prelude::*;
use gtk::glib;
use serde_json::{json, Value};
use std::rc::Rc;

/// A larger file isn't one of ours: the engine says so.
const LARGEST: i64 = 200_000;
fn list(v: &Value) -> impl Iterator<Item = &Value> {
    v.as_array().into_iter().flatten()
}
pub fn parts(a: &Value) -> Vec<(String, Value)> {
    list(&a["plain"]).enumerate().map(|(n, p)| {
        if let Some(t) = p["big"].as_str() { return ("title head".into(), t.into()) }
        if let Some(t) = p["head"].as_str() { return (format!("title {t}"), t.into()) }
        if let Some(t) = p["say"].as_str() { return (format!("words {t}"), t.into()) }
        if let Some(id) = p["row"].as_str() { return (format!("row {id}"), p.clone()) }
        let id = match p["id"].as_str() { Some(id) => format!("plain-line {id}"), _ if p["wait"].is_string() => "plain-wait".into(), _ if p["bad"].is_string() => "plain-bad".into(), _ if p["code"].is_string() => "plain-code".into(), _ => format!("plain-acts {n}") };
        (id, p.clone())
    }).collect()
}

impl Ui {
    pub fn plain_part(self: &Rc<Self>, id: &str, a: &Value) -> Option<gtk::Widget> {
        Some(match id.split(' ').next()? {
            "plain-wait" => {
                let b = gtk::Box::builder().spacing(12).build();
                b.append(&gtk::Spinner::builder().spinning(true).build());
                b.append(&words(&text(a, "wait"), "dim"));
                wide(&b)
            }
            "plain-code" => {
                let b = gtk::Box::builder().spacing(28).build();
                let dots: Vec<String> = list(&a["dots"]).filter_map(|d| Some(d.as_str()?.to_string())).collect();
                if !dots.is_empty() { b.append(&crate::sign::dotted(if dots.len() > 60 { 340 } else { 190 }, Rc::new(std::cell::RefCell::new(dots)))) }
                let w = gtk::Label::builder().label(text(a, "code")).css_classes([if a["small"] == true { "address" } else { "letters" }]).wrap(a["small"] == true).wrap_mode(gtk::pango::WrapMode::WordChar).width_chars(if a["small"] == true { 34 } else { -1 }).max_width_chars(40).xalign(0.0).selectable(true).focusable(false).build();
                b.append(&w);
                wide(&b)
            }
            "plain-bad" => { let l = story(&text(a, "bad"), "error", 0); l.set_max_width_chars(90); wide(&l) }
            "plain-acts" => {
                let b = flowing(8);
                for x in list(&a["acts"]) {
                    let w = if a["chips"] == true { gtk::Button::builder().label(text(x, "words")).css_classes(if x["on"] == true { vec!["chip", "on"] } else { vec!["chip"] }).build() } else { button(&text(x, "words"), if x["main"] == true { "play" } else { "other" }) };
                    w.set_sensitive(x["off"] != true);
                    w.set_widget_name(&format!("{id} {}", text(x, "id")));
                    let x = x.clone();
                    self.pressed(&w, move |ui| ui.does(&x));
                    b.append(&w);
                }
                wide(&b)
            }
            "plain-line" => {
                let all = column(0);
                let buttons: Vec<gtk::Button> = list(&a["acts"]).map(|x| {
                    let w = button(&text(x, "words"), if x["main"] == true { "play" } else { "other" });
                    w.set_sensitive(x["off"] != true);
                    w.set_widget_name(&format!("{id} {}", text(x, "id")));
                    let x = x.clone();
                    self.pressed(&w, move |ui| ui.does(&x));
                    w
                }).collect();
                let about: Vec<String> = list(&a["about"]).filter_map(|t| Some(t.as_str()?.to_string())).collect();
                let tap = a["tap"].is_object();
                let (switch, on) = (a["switch"] == true, a["on"] == true);
                let front: Option<gtk::Widget> = if tap && !switch {
                    // The whole line ticks it; the box shows it and is what the keyboard is at.
                    let c = gtk::CheckButton::builder().active(on).width_request(22).valign(gtk::Align::Center).build();
                    c.set_widget_name(id);
                    c.update_property(&[gtk::accessible::Property::Label(&text(a, "title"))]);
                    let (me, x) = (Rc::downgrade(self), a["tap"].clone());
                    c.connect_toggled(move |_| if let Some(ui) = me.upgrade() { ui.does(&x) });
                    Some(c.upcast())
                } else { a["icon"].as_str().map(|i| image(i, 22).upcast()) };
                let l = line(front.clone(), &text(a, "title"), &about, &buttons);
                if tap && switch {
                    let s = gtk::Switch::builder().active(on).valign(gtk::Align::Center).build();
                    s.set_widget_name(id);
                    s.update_property(&[gtk::accessible::Property::Label(&text(a, "title"))]);
                    let (me, x) = (Rc::downgrade(self), a["tap"].clone());
                    s.connect_active_notify(move |_| if let Some(ui) = me.upgrade() { ui.does(&x) });
                    if let Some(b) = l.downcast_ref::<gtk::Box>() { b.append(&s) }
                }
                if let Some(c) = front.and_downcast::<gtk::CheckButton>() {
                    let g = gtk::GestureClick::new();
                    g.connect_released(move |_, _, _, _| c.set_active(!c.is_active()));
                    l.add_controller(g);
                }
                all.append(&l);
                if let Some(p) = a["part"].as_f64() { all.append(&wide(&gtk::ProgressBar::builder().fraction(p).css_classes(["far"]).build())) }
                all.upcast()
            }
            _ => return None,
        })
    }
    /// Does what a button of such a page says.
    pub fn does(self: &Rc<Self>, act: &Value) {
        if act["sure"].is_object() {
            let (s, mut then) = (&act["sure"], act.clone());
            then["sure"] = Value::Null;
            return self.sure(&text(s, "title"), &text(s, "say"), &text(s, "yes"), move |ui| ui.does(&then));
        }
        if act["ask"].is_object() { self.act(act["ask"].clone(), |ui| ui.redraw()) }
        else if act["open"].is_object() { if self.film.side.there() { self.side_open(act["open"].clone()) } else { self.open(act["open"].clone()) } }
        else if let Some(o) = act["again"].as_object() { let o = o.clone(); self.again(|q| for (k, v) in o { q[k] = v }) }
        else if let Some(t) = act["copy"].as_str() { self.window.clipboard().set_text(t); self.say("Link copied") }
        else if act["fill"].is_object() { self.fill_in(&act["fill"]) }
        else if let Some(t) = act["web"].as_str() { gtk::UriLauncher::new(t).launch(Some(&self.window), gtk::gio::Cancellable::NONE, |_| ()) }
        // The new AppImage is in this one's place already.
        else if act["install"].is_object() { crate::AGAIN.store(true, std::sync::atomic::Ordering::Relaxed); self.window.close() }
        else if act["save"].is_object() || act["load"].is_object() {
            let (ui, act) = (self.clone(), act.clone());
            glib::spawn_future_local(async move {
                let done = if act["save"].is_object() { ui.save_as(act["save"].clone()).await } else { ui.load_from(act["load"].clone()).await };
                match done { Ok(()) => ui.redraw(), Err(p) => ui.trouble(p) }
            });
        }
    }
    async fn save_as(self: &Rc<Self>, call: Value) -> Result<(), Problem> {
        let f = ask(call).await?;
        // An error here means the person closed the window without choosing.
        let Ok(to) = gtk::FileDialog::builder().title("Save").initial_name(text(&f, "name")).build().save_future(Some(&self.window)).await else { return Ok(()) };
        to.replace_contents_future(text(&f, "text").into_bytes(), None, false, gtk::gio::FileCreateFlags::NONE).await.map_err(|e| Problem::new(&format!("The file couldn't be saved: {}", e.1.message()), "DISK"))?;
        self.say("Saved");
        Ok(())
    }
    async fn load_from(self: &Rc<Self>, mut call: Value) -> Result<(), Problem> {
        let Ok(from) = gtk::FileDialog::builder().title("Choose a file").build().open_future(Some(&self.window)).await else { return Ok(()) };
        let size = from.query_info_future("standard::size", gtk::gio::FileQueryInfoFlags::NONE, glib::Priority::DEFAULT).await.map(|i| i.size()).unwrap_or(0);
        let bytes = if size > LARGEST { vec![] } else { from.load_contents_future().await.map_err(|e| Problem::new(&format!("The file couldn't be read: {}", e.message()), "DISK"))?.0.to_vec() };
        call["text"] = json!(String::from_utf8_lossy(&bytes));
        call["name"] = json!(from.basename().unwrap_or_default().to_string_lossy());
        ask(call).await.map(|_| ())
    }
    fn fill_in(self: &Rc<Self>, f: &Value) {
        let say = text(f, "say");
        let d = adw::AlertDialog::new(Some(&text(f, "title")), Some(&*say).filter(|s| !s.is_empty()));
        let all = adw::PreferencesGroup::new();
        let mut rows: Vec<(String, gtk::Editable)> = vec![];
        for x in list(&f["fields"]) {
            let r: gtk::Editable = if x["secret"] == true { adw::PasswordEntryRow::builder().title(text(x, "label")).activates_default(true).build().upcast() } else { adw::EntryRow::builder().title(text(x, "label")).activates_default(true).build().upcast() };
            r.set_text(&text(x, "was"));
            if x["digits"] == true { if let Some(e) = r.downcast_ref::<adw::EntryRow>() { e.set_input_purpose(gtk::InputPurpose::Digits) } }
            all.add(&r);
            rows.push((text(x, "key"), r));
        }
        d.set_extra_child(Some(&all));
        d.add_responses(&[("cancel", "Cancel"), ("ok", &text(f, "yes"))]);
        d.set_response_appearance("ok", adw::ResponseAppearance::Suggested);
        d.set_default_response(Some("ok"));
        d.set_close_response("cancel");
        let first = rows.first().map(|r| r.1.clone());
        let (me, ask, again) = (Rc::downgrade(self), f["ask"].clone(), f["again"] == true);
        d.connect_response(Some("ok"), move |_, _| {
            let Some(ui) = me.upgrade() else { return };
            let set: Vec<(String, String)> = rows.iter().map(|(k, r)| (k.clone(), r.text().trim().to_string())).collect();
            if again { return ui.again(|q| for (k, v) in set { q[k] = json!(v) }) }
            let mut ask = ask.clone();
            for (k, v) in set { ask[k] = json!(v) }
            ui.act(ask, |ui| ui.redraw());
        });
        d.present(Some(&self.window));
        if let Some(r) = first { glib::idle_add_local_once(move || { r.grab_focus(); }); }
    }
}
