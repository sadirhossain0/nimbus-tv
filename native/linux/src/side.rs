//! What's beside the film: a page the engine describes itself (plain.rs), in a narrow panel over its right edge.
use crate::engine::{ask, text};
use crate::plain::parts;
use crate::style::{round, words};
use crate::window::Ui;
use adw::prelude::*;
use gtk::glib;
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::rc::Rc;

pub struct Side {
    pub all: gtk::Revealer,
    name: gtk::Label,
    inside: gtk::Box,
    close: gtk::Button,
    /// What the engine is asked for it, while it's there; and what it answered.
    call: RefCell<Option<Value>>,
    was: RefCell<Vec<(String, Value, gtk::Widget)>>,
    turn: Cell<u32>,
}
impl Side {
    pub fn new() -> Side {
        let (name, close) = (words("", "film-name"), round("close", "Close (Escape)", 22));
        name.set_hexpand(true);
        name.set_xalign(0.0);
        let head = gtk::Box::builder().spacing(8).margin_start(20).margin_end(12).margin_top(14).margin_bottom(6).build();
        head.append(&name);
        head.append(&close);
        let inside = gtk::Box::builder().orientation(gtk::Orientation::Vertical).margin_bottom(20).build();
        let scroll = gtk::ScrolledWindow::builder().hscrollbar_policy(gtk::PolicyType::Never).vexpand(true).child(&inside).build();
        let whole = gtk::Box::builder().orientation(gtk::Orientation::Vertical).width_request(440).css_classes(["film-side"]).build();
        whole.append(&head);
        whole.append(&scroll);
        let all = gtk::Revealer::builder().child(&whole).transition_type(gtk::RevealerTransitionType::SlideLeft).halign(gtk::Align::End).visible(false).build();
        Side { all, name, inside, close, call: RefCell::default(), was: RefCell::default(), turn: Cell::new(0) }
    }
    pub fn there(&self) -> bool {
        self.call.borrow().is_some()
    }
}
/// The pages' wide edges are too much for a narrow one.
fn closer(w: &gtk::Widget) {
    if w.margin_start() == 48 { w.set_margin_start(20); w.set_margin_end(20) }
    let mut c = w.first_child();
    while let Some(x) = c { if x.margin_start() == 48 { closer(&x) } c = x.next_sibling() }
}
fn first(w: &gtk::Widget) -> Option<gtk::Widget> {
    if w.is::<gtk::Button>() && w.is_sensitive() { return Some(w.clone()) }
    let mut c = w.first_child();
    while let Some(x) = c { if let Some(f) = first(&x) { return Some(f) } c = x.next_sibling() }
    None
}
fn called(w: &gtk::Widget, name: &str) -> Option<gtk::Widget> {
    if w.widget_name() == name { return Some(w.clone()) }
    let mut c = w.first_child();
    while let Some(x) = c { if let Some(f) = called(&x, name) { return Some(f) } c = x.next_sibling() }
    None
}

impl Ui {
    pub fn connect_side(self: &Rc<Self>) {
        self.pressed(&self.film.side.close, |ui| ui.side_close());
    }
    pub fn side_open(self: &Rc<Self>, call: Value) {
        let s = &self.film.side;
        self.side_clear();
        *s.call.borrow_mut() = Some(call);
        s.all.set_visible(true);
        s.all.set_reveal_child(true);
        // What's said stays readable, in the middle of what's left.
        self.film.said.set_margin_end(40 + 440);
        s.close.grab_focus();
        self.side_fill();
    }
    fn side_clear(&self) {
        let s = &self.film.side;
        s.turn.set(s.turn.get() + 1);
        for (_, _, w) in s.was.take() { s.inside.remove(&w) }
        s.name.set_label("");
    }
    pub fn side_close(&self) {
        let s = &self.film.side;
        if s.call.take().is_none() { return }
        s.all.set_reveal_child(false);
        self.film.said.set_margin_end(40);
        s.all.set_visible(false);
        self.side_clear();
        self.film.focus();
    }
    pub fn side_again(self: &Rc<Self>, change: impl FnOnce(&mut Value)) {
        if let Some(c) = self.film.side.call.borrow_mut().as_mut() { change(c) }
        self.side_fill();
    }
    pub fn side_fill(self: &Rc<Self>) {
        let s = &self.film.side;
        let Some(call) = s.call.borrow().clone() else { return };
        s.turn.set(s.turn.get() + 1);
        let (ui, turn) = (self.clone(), s.turn.get());
        glib::spawn_future_local(async move {
            let r = ask(call).await;
            let s = &ui.film.side;
            if s.turn.get() != turn { return }
            let a = match r {
                Ok(a) => a,
                Err(p) if p.signed_out => return ui.trouble(p),
                Err(p) => json!({ "plain": [{ "bad": p.text }] }),
            };
            if !text(&a, "name").is_empty() { s.name.set_label(&text(&a, "name")) }
            let at = gtk::prelude::RootExt::focus(&ui.window).filter(|w| w.is_ancestor(&s.inside)).map(|w| w.widget_name());
            let mut old = s.was.take();
            let mut new = vec![];
            for (id, data) in parts(&a).into_iter().filter(|p| p.0 != "title head") {
                let w = match old.iter().position(|o| o.0 == id && o.1 == data) {
                    Some(i) => old.remove(i).2,
                    None => { let w = ui.part(&id, &data); closer(&w); w }
                };
                new.push((id, data, w));
            }
            for o in &old { s.inside.remove(&o.2) }
            let mut before: Option<gtk::Widget> = None;
            for (_, _, w) in &new {
                if w.parent().is_none() { s.inside.insert_child_after(w, before.as_ref()) } else { s.inside.reorder_child_after(w, before.as_ref()) }
                before = Some(w.clone());
            }
            *s.was.borrow_mut() = new;
            // Back to what the keyboard was at, else to the first thing to press.
            let inside: gtk::Widget = s.inside.clone().upcast();
            let now = gtk::prelude::RootExt::focus(&ui.window);
            if now.as_ref().is_some_and(|w| w.is_ancestor(&inside)) { return }
            let to = at.and_then(|n| called(&inside, &n)).filter(|w| w.is_sensitive()).or_else(|| first(&inside));
            if let Some(w) = to { w.grab_focus(); }
        });
    }
}
