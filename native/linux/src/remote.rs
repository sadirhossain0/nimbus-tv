//! What a phone used as a remote sends (native/core/src/remote.rs), turned into what the keyboard does here, and what it's told
//! about the screen.
use crate::engine::text;
use crate::window::Ui;
use adw::prelude::*;
use gtk::{gdk::Key, glib};
use serde_json::{json, Value};
use std::rc::Rc;

impl Ui {
    /// Goes on from the start of the app to its end: signing in can be done with the phone, too.
    pub fn listen_to_phones(self: &Rc<Self>) {
        let (tell, news) = async_channel::bounded(1);
        std::thread::spawn(move || loop {
            match crate::engine::now(json!({ "call": "tvRemoteWait" })) {
                Ok(v) => if v["phones"] != 0 || v["commands"].as_array().is_some_and(|c| !c.is_empty()) { if tell.send_blocking(v).is_err() { return } }
                Err(_) => std::thread::sleep(std::time::Duration::from_secs(5)),
            }
        });
        let me = Rc::downgrade(self);
        glib::spawn_future_local(async move {
            while let Ok(v) = news.recv().await {
                let Some(ui) = me.upgrade() else { return };
                for c in v["commands"].as_array().into_iter().flatten() {
                    if let Some(t) = c["text"].as_str() { ui.phone_types(t) } else if let Some(k) = c["key"].as_str() { ui.phone_presses(k) }
                }
                let shown = ui.on_screen();
                let _ = gtk::gio::spawn_blocking(move || crate::engine::now(shown)).await;
            }
        });
    }
    /// The box that's typed in, when there's one.
    fn typed_in(&self) -> Option<gtk::Text> {
        gtk::prelude::GtkWindowExt::focus(&self.window)?.downcast::<gtk::Text>().ok()
    }
    fn phone_types(self: &Rc<Self>, t: &str) {
        let line = t.split_whitespace().collect::<Vec<_>>().join(" ");
        if let Some(e) = self.typed_in() { e.set_text(&line); e.set_position(-1); return }
        if !self.at("app") { return }
        self.search();
        if let Some(e) = self.pages.borrow().last().and_then(|p| p.entry.clone()) { e.set_text(&line); e.set_position(-1); }
    }
    fn phone_presses(self: &Rc<Self>, k: &str) {
        let film = self.at("film");
        let focus = gtk::prelude::GtkWindowExt::focus(&self.window);
        let menu = focus.as_ref().and_then(|f| f.ancestor(gtk::Popover::static_type())).and_downcast::<gtk::Popover>();
        let does = |key: Key| self.film_key(key) == glib::Propagation::Stop;
        let way = match k { "ArrowUp" => Some((gtk::DirectionType::Up, Key::Up)), "ArrowDown" => Some((gtk::DirectionType::Down, Key::Down)), "ArrowLeft" => Some((gtk::DirectionType::Left, Key::Left)), "ArrowRight" => Some((gtk::DirectionType::Right, Key::Right)), _ => None };
        if let Some((way, key)) = way {
            if film && menu.is_none() && does(key) { return }
            // The first press shows where it is.
            GtkWindowExt::set_focus_visible(&self.window, true);
            match menu { Some(m) => { m.child_focus(way); } _ => self.window.emit_move_focus(way) }
            return;
        }
        match k {
            "Enter" => match focus.filter(|f| f.is_mapped()) {
                Some(f) if !film || menu.is_some() || f.ancestor(gtk::Button::static_type()).is_some() || f.is::<gtk::Button>() => { f.activate(); }
                _ if film => { does(Key::space); }
                _ => {}
            },
            "Escape" => match menu {
                Some(m) => m.popdown(),
                _ if self.window.visible_dialog().is_some() => { if let Some(d) = self.window.visible_dialog() { d.close(); } }
                _ if film => { if !does(Key::Escape) { self.back() } }
                _ if self.at("app") => self.back(),
                _ => {}
            },
            "Home" => {
                if film { self.close_film() }
                if self.at("app") { self.section(json!({ "call": "tvHome" })) }
            }
            "PlayPause" if film => { does(Key::space); }
            "MediaPlay" | "MediaPause" if film && self.film.goes() != (k == "MediaPlay") => { does(Key::space); }
            "MediaRewind" if film => { does(Key::Left); }
            "MediaFastForward" if film => { does(Key::Right); }
            _ => {}
        }
    }
    fn on_screen(&self) -> Value {
        let stage = self.stages.visible_child_name().unwrap_or_default();
        let mut a = json!({ "call": "tvRemoteShown", "screen": if stage == "app" { self.pages.borrow().last().map(|p| text(&p.call.borrow(), "call")).unwrap_or_default() } else { stage.to_string() } });
        if let Some(e) = self.typed_in() {
            let label = e.ancestor(adw::PreferencesRow::static_type()).and_downcast::<adw::PreferencesRow>().map(|r| r.title().to_string()).or_else(|| e.placeholder_text().map(Into::into)).unwrap_or_else(|| "Text".into());
            a["field"] = json!({ "label": label, "value": e.text().as_str(), "secret": !e.is_visible_text(), "digits": matches!(e.input_purpose(), gtk::InputPurpose::Digits | gtk::InputPurpose::Phone | gtk::InputPurpose::Pin | gtk::InputPurpose::Number) });
        }
        if stage == "film" { a["player"] = self.film.told() }
        a
    }
}
trait Visible { fn is_visible_text(&self) -> bool; }
impl Visible for gtk::Text { fn is_visible_text(&self) -> bool { gtk::Text::is_visible(self) } }
