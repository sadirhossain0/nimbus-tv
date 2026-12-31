//! The shared engine, asked away from the thread that draws, and what's kept on this computer.
use gtk::{gio, glib};
use serde_json::{json, Value};
use std::path::PathBuf;

/// Made to take the current app's place, or a Preview that runs beside it.
const IN_PLACE: bool = match option_env!("NIMBUS_RELEASE") {
    Some(r) => !r.is_empty(),
    None => false,
};
pub const ID: &str = if IN_PLACE { "app.nimbus.tv" } else { "app.nimbus.tv.Preview" };
pub const NAME: &str = if IN_PLACE { "Nimbus TV" } else { "Nimbus TV Preview" };

pub struct Problem {
    pub text: String,
    pub code: String,
    pub signed_out: bool,
}
impl Problem {
    pub fn new(text: &str, code: &str) -> Problem {
        Problem { text: text.into(), code: code.into(), signed_out: false }
    }
}

fn broken() -> Problem {
    Problem::new("Something went wrong inside Nimbus TV.", "ENGINE")
}
pub async fn ask(request: Value) -> Result<Value, Problem> {
    read(&gio::spawn_blocking(move || nimbus_tv_core::ffi::call(&request.to_string())).await.map_err(|_| broken())?)
}
/// Only for the calls that don't wait for anything: settings and what's known about the app.
pub fn now(request: Value) -> Result<Value, Problem> {
    read(&nimbus_tv_core::ffi::call(&request.to_string()))
}
fn read(answer: &str) -> Result<Value, Problem> {
    let mut a: Value = serde_json::from_str(answer).map_err(|_| broken())?;
    match a["error"].as_str() {
        Some(e) => Err(Problem { text: e.into(), code: text(&a, "code"), signed_out: a["signedOut"] == true }),
        None => Ok(a["ok"].take()),
    }
}
pub async fn simple(call: &str) -> Result<Value, Problem> {
    ask(json!({ "call": call })).await
}
pub fn text(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or_default().into()
}

/// The library, its pictures and what is known about it. The engine empties it on sign-out.
pub fn cache() -> PathBuf {
    glib::user_cache_dir().join(ID)
}

/// The sign-in, in the system's keyring (GNOME Keyring, KWallet). Never in a plain file.
pub mod keep {
    fn entry() -> keyring::Result<keyring::Entry> {
        keyring::Entry::new(super::ID, "sign-in")
    }
    /// Each time has a key of its own to talk with, and with KWallet about 1 in 256 of those doesn't work.
    /// Without another try, the person would seem signed out.
    fn again<T>(what: impl Fn() -> keyring::Result<T>) -> keyring::Result<T> {
        let mut last = what();
        for _ in 0..3 {
            match last {
                Err(keyring::Error::PlatformFailure(_)) => last = what(),
                _ => break,
            }
        }
        #[cfg(test)]
        if let Err(e) = &last {
            println!("the wallet: {e:?}");
        }
        last
    }
    pub fn read() -> Option<String> {
        again(|| entry()?.get_password()).ok()
    }
    pub fn write(v: &str) -> bool {
        again(|| entry()?.set_password(v)).is_ok()
    }
    pub fn clear() {
        let _ = again(|| entry()?.delete_credential());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What the real Electron kept (nimbus/native/smoke/earlier), read by the app's own code. Run where the apps are built.
    #[test]
    #[ignore]
    fn takes_over() {
        let at = std::env::temp_dir().join(format!("nimbus-tv-smoke-{}", std::process::id()));
        now(json!({ "call": "settings", "at": at.join("settings.json") })).ok().expect("settings");
        let saved = now(json!({ "call": "carryOver", "app": "tv", "earlier": crate::earlier::find("Nimbus TV"), "cache": at.join("cache") })).ok().expect("an answer");
        assert!(saved.as_str().is_some_and(|s| s.contains("Nimbus Cloud")), "the earlier app's sign-in couldn't be opened");
        assert_eq!(now(json!({ "call": "settings" })).ok().expect("settings")["theme"], "light");
        // And its own is kept in the same place.
        assert!(keep::write("made-up"));
        assert_eq!(keep::read().as_deref(), Some("made-up"));
        keep::clear();
        assert_eq!(keep::read(), None);
    }
}
