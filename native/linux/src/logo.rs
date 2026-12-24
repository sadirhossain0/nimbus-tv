//! The logo, light or dark like the system: on the window, and where the system keeps it. Nimbus TV itself is always dark.
use crate::engine::{cache, ID};
use adw::prelude::*;
use gtk::{gdk, gio, glib};

pub fn bytes(dark: bool) -> &'static [u8] {
    if dark { include_bytes!("../../../public/icon-dark.png") } else { include_bytes!("../../../public/icon-light.png") }
}
fn name(dark: bool) -> String {
    format!("{ID}-{}", if dark { "dark" } else { "light" })
}
/// Icon themes only read files.
pub fn begin() {
    let Some(display) = gdk::Display::default() else { return };
    let at = cache().join("logo");
    let into = at.join("hicolor/512x512/apps");
    if std::fs::create_dir_all(&into).is_ok() {
        for d in [false, true] {
            let _ = std::fs::write(into.join(name(d) + ".png"), bytes(d));
        }
        gtk::IconTheme::for_display(&display).add_search_path(&at);
    }
}
pub fn wear(window: &adw::ApplicationWindow, dark: bool) {
    window.set_icon_name(Some(&name(dark)));
    // Installed: the menu and the dock take it from the person's own icons before the system's.
    if gio::DesktopAppInfo::new(&format!("{ID}.desktop")).is_none() {
        return;
    }
    let theme = glib::user_data_dir().join("icons/hicolor");
    let into = theme.join("512x512/apps");
    gio::spawn_blocking(move || {
        let to = into.join(format!("{ID}.png"));
        if std::fs::read(&to).is_ok_and(|b| b == bytes(dark)) || std::fs::create_dir_all(&into).is_err() {
            return;
        }
        let part = into.join(format!(".{ID}.part"));
        // They look again when the folder itself has changed.
        if std::fs::write(&part, bytes(dark)).and_then(|()| std::fs::rename(&part, &to)).is_ok() {
            let mark = theme.join(format!(".{ID}"));
            let _ = std::fs::write(&mark, "").and_then(|()| std::fs::remove_file(&mark));
        }
    });
}
/// Wears the system's look, now and whenever it changes. Where nobody can tell, it's the dark one.
pub fn follow(window: &adw::ApplicationWindow) {
    const AT: &str = "org.freedesktop.portal.Desktop";
    const PATH: &str = "/org/freedesktop/portal/desktop";
    const SETTINGS: &str = "org.freedesktop.portal.Settings";
    const LOOK: (&str, &str) = ("org.freedesktop.appearance", "color-scheme");
    /// 1 is dark, 0 and 2 aren't. It can be wrapped more than once.
    fn is_dark(mut v: glib::Variant) -> Option<bool> {
        while let Some(inner) = v.as_variant() { v = inner }
        v.get::<u32>().map(|n| n == 1)
    }
    wear(window, true);
    let window = window.downgrade();
    glib::spawn_future_local(async move {
        let Ok(bus) = gio::bus_get_future(gio::BusType::Session).await else { return };
        let w = window.clone();
        // It's heard as long as the app runs.
        let _ = bus.signal_subscribe(Some(AT), Some(SETTINGS), Some("SettingChanged"), Some(PATH), Some(LOOK.0), gio::DBusSignalFlags::NONE, move |_, _, _, _, _, v| {
            if v.n_children() == 3 && v.child_value(1).str() == Some(LOOK.1) {
                if let (Some(w), Some(d)) = (w.upgrade(), is_dark(v.child_value(2))) { wear(&w, d) }
            }
        });
        let now = bus.call_future(Some(AT), PATH, SETTINGS, "Read", Some(&LOOK.to_variant()), None, gio::DBusCallFlags::NONE, 3000).await;
        if let (Some(w), Some(d)) = (window.upgrade(), now.ok().and_then(|v| is_dark(v.child_value(0)))) { wear(&w, d) }
    });
}
