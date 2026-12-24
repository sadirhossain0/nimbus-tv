//! What's playing, for the rest of the computer: play keys, headphone buttons, the clock's menu and the lock screen.
//! Linux systems all ask for it the same way (MPRIS).
use crate::engine::{text, ID};
use crate::window::Ui;
use adw::prelude::*;
use gio::DBusConnection;
use gtk::{gio, glib};
use serde_json::Value;
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::time::{Duration, Instant};

const AT: &str = "/org/mpris/MediaPlayer2";
const ROOT: &str = "org.mpris.MediaPlayer2";
const PLAYER: &str = "org.mpris.MediaPlayer2.Player";
const WORDS: &str = r#"<node>
<interface name="org.mpris.MediaPlayer2">
<method name="Raise"/><method name="Quit"/>
<property name="CanQuit" type="b" access="read"/><property name="CanRaise" type="b" access="read"/><property name="HasTrackList" type="b" access="read"/>
<property name="Identity" type="s" access="read"/><property name="DesktopEntry" type="s" access="read"/>
<property name="SupportedUriSchemes" type="as" access="read"/><property name="SupportedMimeTypes" type="as" access="read"/>
</interface>
<interface name="org.mpris.MediaPlayer2.Player">
<method name="Next"/><method name="Previous"/><method name="Pause"/><method name="PlayPause"/><method name="Stop"/><method name="Play"/>
<method name="Seek"><arg type="x" direction="in"/></method>
<method name="SetPosition"><arg type="o" direction="in"/><arg type="x" direction="in"/></method>
<method name="OpenUri"><arg type="s" direction="in"/></method>
<signal name="Seeked"><arg type="x"/></signal>
<property name="PlaybackStatus" type="s" access="read"/><property name="Rate" type="d" access="read"/><property name="Metadata" type="a{sv}" access="read"/>
<property name="Volume" type="d" access="read"/><property name="Position" type="x" access="read"/>
<property name="MinimumRate" type="d" access="read"/><property name="MaximumRate" type="d" access="read"/>
<property name="CanGoNext" type="b" access="read"/><property name="CanGoPrevious" type="b" access="read"/><property name="CanPlay" type="b" access="read"/>
<property name="CanPause" type="b" access="read"/><property name="CanSeek" type="b" access="read"/><property name="CanControl" type="b" access="read"/>
</interface>
</node>"#;

/// What's playing now.
#[derive(Clone, PartialEq)]
pub struct Now {
    pub key: String,
    pub title: String,
    pub line: String,
    pub on: bool,
    pub long: f64,
    pub speed: f64,
    pub loud: f64,
    pub after: bool,
}

#[derive(Default)]
pub struct Outside {
    link: RefCell<Option<(DBusConnection, Vec<gio::RegistrationId>, gio::OwnerId)>>,
    told: RefCell<Option<Now>>,
    /// Where it was, and when: a jump is told, going on isn't.
    at: Cell<Option<(f64, Instant)>>,
    /// Of which film, and the picture of it on this computer.
    cover: RefCell<(String, String)>,
    looks: Cell<bool>,
}

fn micro(seconds: f64) -> i64 {
    (seconds * 1e6) as i64
}
fn track(n: &Now) -> glib::variant::ObjectPath {
    let id: String = n.key.bytes().map(|b| format!("{b:02x}")).collect();
    format!("/app/nimbus/tv/track/{id}").try_into().unwrap()
}

impl Ui {
    fn outside_value(&self, name: &str) -> Option<glib::Variant> {
        let now = self.playing();
        Some(match name {
            "CanQuit" | "HasTrackList" | "CanGoPrevious" => false.to_variant(),
            "CanRaise" | "CanControl" => true.to_variant(),
            "Identity" => "Nimbus TV".to_variant(),
            "DesktopEntry" => ID.to_variant(),
            "SupportedUriSchemes" | "SupportedMimeTypes" => Vec::<String>::new().to_variant(),
            "PlaybackStatus" => now.map_or("Stopped", |n| if n.on { "Playing" } else { "Paused" }).to_variant(),
            "Rate" => now.map_or(1.0, |n| n.speed).to_variant(),
            "Volume" => now.map_or(1.0, |n| n.loud).to_variant(),
            "Position" => micro(self.playing_at()).to_variant(),
            "MinimumRate" => 0.5.to_variant(),
            "MaximumRate" => 2.0.to_variant(),
            "CanGoNext" => now.is_some_and(|n| n.after).to_variant(),
            "CanPlay" | "CanPause" => now.is_some().to_variant(),
            "CanSeek" => now.is_some_and(|n| n.long > 0.0).to_variant(),
            "Metadata" => {
                let d = glib::VariantDict::new(None);
                if let Some(n) = now {
                    d.insert_value("mpris:trackid", &track(&n).to_variant());
                    d.insert("xesam:title", &n.title);
                    if !n.line.is_empty() { d.insert("xesam:artist", vec![n.line.clone()]) }
                    if n.long > 0.0 { d.insert("mpris:length", micro(n.long)) }
                    let c = self.outside.cover.borrow();
                    if c.0 == n.key && !c.1.is_empty() { d.insert("mpris:artUrl", &c.1) }
                }
                d.end()
            }
            _ => return None,
        })
    }
    fn outside_asked(self: &Rc<Self>, method: &str, given: &glib::Variant) {
        let on = self.film.goes();
        match method {
            "Raise" => self.window.present(),
            "Next" => self.film_act("next"),
            "Pause" if on => self.film_act("play"),
            "Play" if !on => self.film_act("play"),
            "PlayPause" => self.film_act("play"),
            "Stop" => self.film_act("close"),
            "Seek" => if let Some((by,)) = given.get::<(i64,)>() { self.go(self.playing_at() + by as f64 / 1e6) },
            // Meant for one that's no longer playing: too late.
            "SetPosition" => if let (Some((of, to)), Some(n)) = (given.get::<(glib::variant::ObjectPath, i64)>(), self.playing()) {
                if of == track(&n) && to >= 0 && to <= micro(n.long) { self.go(to as f64 / 1e6) }
            },
            _ => {}
        }
        self.tell_outside();
    }

    /// This one plays from now on (what tvPlaying says): the rest of the computer knows, until nothing plays any more.
    pub fn watch_playing(self: &Rc<Self>, n: &Value) {
        let (me, key, from) = (Rc::downgrade(self), text(n, "key"), n["pictures"].clone());
        glib::spawn_future_local(async move {
            let Ok(Value::String(at)) = crate::engine::ask(serde_json::json!({ "call": "tvPicture", "pictures": from })).await else { return };
            let Some(ui) = me.upgrade() else { return };
            *ui.outside.cover.borrow_mut() = (key, gio::File::for_path(at).uri().into());
            // Told again, with its picture.
            ui.outside.told.take();
        });
        if self.outside.looks.replace(true) {
            return;
        }
        let me = Rc::downgrade(self);
        glib::timeout_add_local(Duration::from_millis(400), move || {
            let Some(ui) = me.upgrade() else { return glib::ControlFlow::Break };
            ui.tell_outside();
            if ui.film.busy() { return glib::ControlFlow::Continue }
            ui.outside.looks.set(false);
            glib::ControlFlow::Break
        });
    }
    pub fn tell_outside(self: &Rc<Self>) {
        let o = &self.outside;
        let (now, was) = (self.playing(), o.told.borrow().clone());
        if now.is_none() {
            // Between two of them it stays.
            if self.film.busy() { return }
            o.told.take();
            o.at.set(None);
            if let Some((bus, all, name)) = o.link.take() {
                gio::bus_unown_name(name);
                for id in all { let _ = bus.unregister_object(id); }
            }
            return;
        }
        *o.told.borrow_mut() = now.clone();
        if o.link.borrow().is_none() {
            let link = self.window.application().and_then(|a| a.dbus_connection()).and_then(|bus| self.offer_outside(&bus).ok().map(|ids| {
                let name = gio::bus_own_name_on_connection(&bus, &format!("{ROOT}.{ID}"), gio::BusNameOwnerFlags::NONE, |_, _| {}, |_, _| {});
                (bus, ids, name)
            }));
            *o.link.borrow_mut() = link;
        }
        let link = o.link.borrow();
        let (Some((bus, ..)), Some(now)) = (&*link, now) else { return };
        let at = self.playing_at();
        let jumped = o.at.replace(Some((at, Instant::now()))).zip(was.as_ref()).is_some_and(|((then, when), was)| {
            was.key == now.key && (then + if was.on { when.elapsed().as_secs_f64() * was.speed } else { 0.0 } - at).abs() > 1.5
        });
        if jumped {
            let _ = bus.emit_signal(None, AT, PLAYER, "Seeked", Some(&(micro(at),).to_variant()));
        }
        if was.as_ref() == Some(&now) {
            return;
        }
        let d = glib::VariantDict::new(None);
        for name in ["PlaybackStatus", "Metadata", "Rate", "Volume", "CanGoNext", "CanPlay", "CanPause", "CanSeek"] {
            if let Some(v) = self.outside_value(name) { d.insert_value(name, &v) }
        }
        let words = glib::Variant::tuple_from_iter([PLAYER.to_variant(), d.end(), Vec::<String>::new().to_variant()]);
        let _ = bus.emit_signal(None, AT, "org.freedesktop.DBus.Properties", "PropertiesChanged", Some(&words));
    }
    fn offer_outside(self: &Rc<Self>, bus: &DBusConnection) -> Result<Vec<gio::RegistrationId>, glib::Error> {
        let all = gio::DBusNodeInfo::for_xml(WORDS)?;
        [ROOT, PLAYER].iter().filter_map(|n| all.lookup_interface(n)).map(|i| {
            let (a, b) = (Rc::downgrade(self), Rc::downgrade(self));
            bus.register_object(AT, &i)
                .method_call(move |_, _, _, _, method, given, answer| {
                    answer.return_value(None);
                    let (Some(ui), method) = (a.upgrade(), method.to_string()) else { return };
                    glib::spawn_future_local(async move { ui.outside_asked(&method, &given) });
                })
                .property(move |_, _, _, _, name| b.upgrade().and_then(|ui| ui.outside_value(name)).unwrap_or_else(|| false.to_variant()))
                .build()
        }).collect()
    }
}
