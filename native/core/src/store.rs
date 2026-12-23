//! What the app keeps on this device, under the names the web app uses, so it can be carried over as it is.
use serde::{de::DeserializeOwned, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};

/// One small file for each name. One that can't be written is only lost with the app; one that can't be read isn't there.
#[derive(Clone)]
pub struct Store(PathBuf);

impl Store {
    pub fn new(folder: &Path) -> Store {
        Store(folder.into())
    }
    /// Any name makes a file name, and no two the same one, also where capitals don't count.
    fn at(&self, name: &str) -> PathBuf {
        let mut out = String::new();
        for b in name.bytes() {
            match b {
                b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' => out.push(b as char),
                _ => out += &format!("_{b:02x}"),
            }
        }
        if out.len() > 120 {
            out = format!("{}-{}", &out[..80], crate::people::sha(name));
        }
        self.0.join(out + ".json")
    }
    pub fn get<T: DeserializeOwned>(&self, name: &str) -> Option<T> {
        serde_json::from_slice(&fs::read(self.at(name)).ok()?).ok()
    }
    /// Written beside the old one first, so a crash leaves one or the other.
    pub fn set(&self, name: &str, value: &impl Serialize) {
        static N: AtomicU64 = AtomicU64::new(0);
        let to = self.at(name);
        let beside = to.with_extension(format!("{}.new", N.fetch_add(1, Relaxed)));
        let written = serde_json::to_vec(value).ok().and_then(|b| {
            fs::create_dir_all(&self.0).ok()?;
            fs::write(&beside, b).ok()?;
            fs::rename(&beside, &to).ok()
        });
        if written.is_none() {
            let _ = fs::remove_file(&beside);
        }
    }
    pub fn remove(&self, name: &str) {
        let _ = fs::remove_file(self.at(name));
    }
    pub fn clear(&self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
