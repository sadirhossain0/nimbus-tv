//! Who's watching (src/profiles.ts), and what's kept for each of them in Telegram: My List (src/mylist.ts) and how far they
//! got in every video. The web app reads what's written here, and the other way around.
use crate::library::Progress;
use crate::lists;
use nimbus_core::config::META_TAG;
use nimbus_core::meta::{Meta, RawItem};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Digest;
use std::collections::HashMap;

pub const MAIN: &str = "main";
pub const MOST: usize = 6;
/// Telegram text messages hold up to 4096 characters, and what goes with a file 1024.
pub const MARKER_MAX: usize = 3900;
const DETAILS_MAX: usize = 1000;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Profile {
    pub id: String,
    pub n: String,
    /// Which picture.
    #[serde(default)]
    pub a: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kid: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pin: Option<String>,
    /// Kids: 6 or 13. Not set: 10.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub age: Option<i64>,
    /// What a newer version keeps.
    #[serde(flatten)]
    pub more: Meta,
}
impl Profile {
    pub fn is_kid(&self) -> bool {
        self.kid.is_some_and(|k| k != 0)
    }
    pub fn up_to(&self) -> i64 {
        self.age.filter(|a| matches!(a, 6 | 13)).unwrap_or(10)
    }
    fn set_age(&mut self, age: Option<i64>) {
        self.age = age.filter(|a| self.is_kid() && matches!(a, 6 | 13));
    }
    pub fn pin_ok(&self, pin: &str) -> bool {
        self.pin.as_ref().is_none_or(|p| p.is_empty() || *p == pin_hash(&self.id, pin))
    }
}
pub fn sha(s: &str) -> String {
    sha2::Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).take(8).collect()
}
/// A gate for the people at home, not a secret.
pub fn pin_hash(id: &str, pin: &str) -> String {
    sha(&format!("nimbustv:{id}:{pin}"))
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Profiles {
    pub list: Vec<Profile>,
    /// Titles kids may see whatever their rating, and ones they never do.
    pub allow: Vec<String>,
    pub block: Vec<String>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Change {
    pub name: Option<String>,
    pub avatar: Option<i64>,
    pub kid: Option<bool>,
    pub age: Option<i64>,
    /// An empty one takes it away.
    pub pin: Option<String>,
}

/// The messages that hold one kind of list, the newest (the one that counts) first.
fn markers(items: &[RawItem], fits: impl Fn(&Meta) -> bool) -> Vec<RawItem> {
    let mut all: Vec<RawItem> = items.iter().filter(|i| i.folder_marker && i.src == "main" && i.meta.as_ref().is_some_and(&fits)).cloned().collect();
    let at = |i: &RawItem| i.meta.as_ref().and_then(|m| m.get("at")).and_then(Value::as_f64).unwrap_or(0.0);
    all.sort_by(|a, b| at(b).total_cmp(&at(a)).then(b.id.cmp(&a.id)));
    all
}
fn strings(m: Option<&Meta>, k: &str) -> Vec<String> {
    m.and_then(|m| m.get(k)).and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect()
}
pub fn length(m: &Meta) -> usize {
    META_TAG.len() + json!(m).to_string().encode_utf16().count()
}
fn clean(name: &str) -> Result<String, String> {
    let n = name.split_whitespace().collect::<Vec<_>>().join(" ");
    let short = String::from_utf16_lossy(&n.encode_utf16().take(20).collect::<Vec<_>>()).trim_end_matches('\u{fffd}').to_string();
    if short.is_empty() { Err("Give the profile a name.".into()) } else { Ok(short) }
}

impl Profiles {
    pub fn markers(items: &[RawItem]) -> Vec<RawItem> {
        markers(items, |m| m.get("k").is_some_and(|k| k == "profiles") && m.get("pr").is_some_and(Value::is_array))
    }
    /// With none saved yet, just the first one, named after the account.
    pub fn read(items: &[RawItem], account: &str) -> Profiles {
        let now = Profiles::markers(items).into_iter().next().and_then(|i| i.meta);
        let mut list: Vec<Profile> = now.as_ref().and_then(|m| m["pr"].as_array().cloned()).into_iter().flatten().filter_map(|p| serde_json::from_value(p).ok()).collect();
        let main = match list.iter().position(|p| p.id == MAIN) {
            Some(i) => list.remove(i),
            None => Profile { id: MAIN.into(), n: account.split_whitespace().next().and_then(|n| clean(n).ok()).unwrap_or_else(|| "Me".into()), ..Default::default() },
        };
        list.retain(|p| p.id != MAIN);
        list.insert(0, main);
        Profiles { list, allow: strings(now.as_ref(), "ka"), block: strings(now.as_ref(), "kb") }
    }
    pub fn get(&self, id: &str) -> &Profile {
        self.list.iter().find(|p| p.id == id).unwrap_or(&self.list[0])
    }
    /// What goes into the list's message.
    pub fn meta(&self, at: i64) -> Result<Meta, String> {
        let mut m: Meta = [("v", json!(1)), ("k", json!("profiles")), ("p", json!("/")), ("pr", json!(self.list)), ("at", json!(at))].into_iter().map(|(k, v)| (k.into(), v)).collect();
        for (k, l) in [("ka", &self.allow), ("kb", &self.block)] {
            if !l.is_empty() {
                m.insert(k.into(), json!(l));
            }
        }
        if length(&m) > MARKER_MAX { Err("That's more than the profiles list can keep. Take a few titles off the kids lists.".into()) } else { Ok(m) }
    }
    fn taken(&self, name: &str, but: &str) -> Result<(), String> {
        let low = name.to_lowercase();
        if self.list.iter().any(|p| p.id != but && p.n.to_lowercase() == low) { Err(format!("There's already a profile called {name}.")) } else { Ok(()) }
    }
    pub fn add(&mut self, id: &str, c: &Change) -> Result<(), String> {
        if self.list.len() >= MOST {
            return Err(format!("Up to {MOST} profiles."));
        }
        let n = clean(c.name.as_deref().unwrap_or_default())?;
        self.taken(&n, "")?;
        let mut p = Profile { id: id.into(), n, a: c.avatar.unwrap_or(0), kid: c.kid.filter(|k| *k).map(|_| 1), ..Default::default() };
        p.set_age(c.age);
        p.pin = c.pin.as_ref().filter(|p| !p.is_empty()).map(|x| pin_hash(id, x));
        self.list.push(p);
        Ok(())
    }
    pub fn change(&mut self, id: &str, c: &Change) -> Result<(), String> {
        let i = self.list.iter().position(|p| p.id == id).ok_or("That profile is gone. It may have been deleted on another device.")?;
        let mut p = self.list[i].clone();
        if let Some(n) = &c.name {
            p.n = clean(n)?;
            self.taken(&p.n, id)?;
        }
        p.a = c.avatar.unwrap_or(p.a);
        if let Some(kid) = c.kid {
            if kid && id == MAIN {
                return Err("The first profile can't be a kids profile.".into());
            }
            p.kid = kid.then_some(1);
        }
        p.set_age(c.age.or(p.age));
        if let Some(pin) = &c.pin {
            p.pin = (!pin.is_empty()).then(|| pin_hash(id, pin));
        }
        self.list[i] = p;
        Ok(())
    }
    pub fn delete(&mut self, id: &str) -> Result<(), String> {
        if id == MAIN {
            return Err("The first profile can't be deleted.".into());
        }
        self.list.retain(|p| p.id != id);
        Ok(())
    }
    /// `Some(true)`: kids may see this title whatever its rating. `Some(false)`: never. `None`: as it's rated.
    pub fn for_kids(&mut self, title: &str, how: Option<bool>) {
        self.allow.retain(|t| t != title);
        self.block.retain(|t| t != title);
        match how {
            Some(true) => self.allow.push(title.into()),
            Some(false) => self.block.push(title.into()),
            None => {}
        }
    }
}

// ---- My List

pub fn my_list_markers(items: &[RawItem], profile: &str) -> Vec<RawItem> {
    markers(items, |m| m.get("k").is_some_and(|k| k == "mylist") && m.get("pi").is_some_and(|p| p == profile) && m.get("ml").is_some_and(Value::is_array))
}
/// As it's stored: the last added at the end.
pub fn my_list(items: &[RawItem], profile: &str) -> Vec<String> {
    strings(my_list_markers(items, profile).first().and_then(|i| i.meta.as_ref()), "ml")
}
/// What goes into its message. None: nothing left, so no message to keep.
pub fn my_list_meta(profile: &str, list: &[String], at: i64) -> Result<Option<Meta>, String> {
    if list.len() > lists::MAX_LIST {
        return Err(format!("My List keeps up to {} titles. Take a few off first.", lists::MAX_LIST));
    }
    if list.is_empty() {
        return Ok(None);
    }
    let m: Meta = [("v", json!(1)), ("k", json!("mylist")), ("p", json!("/")), ("pi", json!(profile)), ("ml", json!(list)), ("at", json!(at))].into_iter().map(|(k, v)| (k.into(), v)).collect();
    if length(&m) > MARKER_MAX { Err("My List is full. Take a few titles off first.".into()) } else { Ok(Some(m)) }
}

// ---- How far they got

/// How many videos are remembered on this device for each profile, the last watched.
const KEEP: usize = 3000;
pub type Positions = HashMap<String, Progress>;

/// Each keeps its own time: one older than what's here for that video doesn't replace it.
pub fn merge(all: &mut Positions, new: impl IntoIterator<Item = (String, Progress)>) {
    for (key, p) in new {
        if all.get(&key).is_none_or(|had| had.at <= p.at) {
            all.insert(key, p);
        }
    }
    if all.len() > KEEP {
        let mut by: Vec<(i64, String)> = all.iter().map(|(k, p)| (p.at, k.clone())).collect();
        by.sort_unstable_by(|a, b| b.cmp(a));
        for (_, k) in by.drain(KEEP..) {
            all.remove(&k);
        }
    }
}
/// The position a file carries for this profile.
pub fn synced(m: &Meta, profile: &str) -> Option<Progress> {
    let v = if profile == MAIN { m.get("wp") } else { m.get("wpp")?.get(profile) }?;
    let n = |i: usize| v.get(i).and_then(Value::as_f64);
    Some(Progress { t: n(0)?, d: n(1)?, at: n(2)? as i64 })
}
fn whole(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9e15 { json!(n as i64) } else { json!(n) }
}
/// Puts a position into a file's details, for the other devices. When they get too long, the other profiles' oldest make room
/// (their own devices still have theirs). False: there's one as new already, or no room.
pub fn carry(m: &mut Meta, profile: &str, p: Progress) -> bool {
    if synced(m, profile).is_some_and(|had| had.at >= p.at) {
        return false;
    }
    let v = json!([whole(p.t), whole(p.d), p.at]);
    if profile == MAIN {
        m.insert("wp".into(), v);
    } else {
        let all = m.entry("wpp").or_insert_with(|| json!({}));
        if !all.is_object() {
            *all = json!({});
        }
        all[profile] = v;
    }
    while length(m) > DETAILS_MAX {
        let Some(all) = m.get_mut("wpp").and_then(Value::as_object_mut) else { return false };
        let at = |v: &Value| v.get(2).and_then(Value::as_f64).unwrap_or(0.0);
        let Some(oldest) = all.iter().filter(|(id, _)| *id != profile).min_by(|a, b| at(a.1).total_cmp(&at(b.1))).map(|(id, _)| id.clone()) else { return false };
        all.shift_remove(&oldest);
    }
    true
}
