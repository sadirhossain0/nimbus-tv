//! Nimbus TV for Linux. Everything that isn't a screen is in ../core.
mod cards;
// The same player as in Nimbus for Linux.
#[path = "../../../nimbus/native/linux/src/deck.rs"]
mod deck;
#[path = "../../../nimbus/native/linux/src/flight.rs"]
#[allow(dead_code)]
mod flight;
#[path = "../../../nimbus/native/linux/src/welcome.rs"]
#[allow(dead_code)]
mod welcome;
#[path = "../../../nimbus/native/linux/src/earlier.rs"]
mod earlier;
mod engine;
mod film;
mod more;
mod pages;
mod plain;
mod remote;
mod side;
mod sign;
mod style;
mod logo;
mod outside;
mod window;

use adw::prelude::*;
use gtk::glib;

/// "Restart" was pressed.
static AGAIN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn main() -> glib::ExitCode {
    let demo = std::env::args().any(|a| a == "--demo");
    let app = adw::Application::builder().application_id(engine::ID).build();
    app.connect_startup(|app| {
        let _ = deck::THROUGH.set(film::through);
        style::begin();
        logo::begin();
        for (action, keys) in [("win.search", &["<Ctrl>f"][..]), ("win.settings", &["<Ctrl>comma"]), ("win.refresh", &["<Ctrl>r", "F5"]), ("win.back", &["<Alt>Left"]), ("window.close", &["<Ctrl>w", "<Ctrl>q"])] {
            app.set_accels_for_action(action, keys);
        }
    });
    app.connect_activate(move |app| {
        if let Some(w) = app.windows().first() {
            return w.present();
        }
        let ui = window::Ui::new(app, demo);
        logo::follow(&ui.window);
        ui.window.present();
        // The window lives as long as the app; its screens go with it.
        let keep = ui.clone();
        ui.window.connect_destroy(move |_| { let _ = &keep; });
        ui.start();
    });
    let code = app.run_with_args::<&str>(&[]);
    // Once this one is gone: only one Nimbus TV runs at a time.
    drop(app);
    if AGAIN.load(std::sync::atomic::Ordering::Relaxed) {
        if let Some(at) = std::env::var_os("APPIMAGE").or_else(|| Some(std::env::current_exe().ok()?.into())) {
            let _ = std::process::Command::new(at).args(std::env::args().skip(1)).spawn();
        }
    }
    code
}
