//! How subtitles look, and the ones that come too early or too late: both kept on this device.
use crate::app::Tv;
use crate::app::now;
use serde_json::{json, Map, Value};

/// What can be chosen: its name, and each choice with what it's called. The first word of each is how it's kept.
const LOOK: [(&str, &str, &[(&str, &str)]); 3] = [
    ("size", "Size", &[("s", "Small"), ("m", "Medium"), ("l", "Large"), ("xl", "Extra large")]),
    ("bg", "Background", &[("box", "Dark box"), ("shadow", "Shadow"), ("none", "Plain")]),
    ("color", "Color", &[("white", "White"), ("yellow", "Yellow")]),
];
const STYLE: &str = "nimbustv-sub-style";
const TIMES: &str = "nimbustv-sub-offsets";
/// The most files whose timing is remembered.
const FILES: usize = 500;
/// The most seconds one can be moved.
const MOST: f64 = 120.0;

impl Tv {
    /// What the player draws them with, and what to offer. `by`: this many seconds later (or earlier), 0 for as the file has them.
    pub fn captions(&self, key: &str, by: Option<f64>, look: &Map<String, Value>) -> Value {
        let mut style = self.device.get::<Map<String, Value>>(STYLE).unwrap_or_default();
        for (what, to) in look {
            if LOOK.iter().any(|l| l.0 == what && l.2.iter().any(|c| *to == c.0)) { style.insert(what.clone(), to.clone()); }
        }
        if !look.is_empty() { self.device.set(STYLE, &style) }
        let on = |i: usize| {
            let (what, _, all) = LOOK[i];
            all.iter().find(|c| style.get(what).is_some_and(|v| *v == c.0)).unwrap_or(&all[usize::from(i == 0)]).0
        };
        // How high the letters are: this part of the window, but no less and no more than these.
        let (part, least, most) = match on(0) { "s" => (0.033, 15, 34), "l" => (0.054, 22, 58), "xl" => (0.068, 26, 74), _ => (0.042, 18, 46) };
        let late = self.late(key, by);
        json!({
            "late": late, "words": told(late), "part": part, "least": least, "most": most, "bg": on(1), "color": if on(2) == "yellow" { "#ffe14d" } else { "#ffffff" },
            "choices": LOOK.iter().enumerate().map(|(i, (what, name, all))| json!({ "what": what, "name": name, "on": on(i), "all": all.iter().map(|(is, name)| json!({ "is": is, "name": name })).collect::<Vec<_>>() })).collect::<Vec<_>>(),
        })
    }
    fn late(&self, key: &str, by: Option<f64>) -> f64 {
        let mut all = self.device.get::<Map<String, Value>>(TIMES).unwrap_or_default();
        let was = all.get(key).and_then(|v| v[0].as_f64()).unwrap_or(0.0);
        let Some(by) = by.filter(|b| b.is_finite() && !key.is_empty()) else { return was };
        let late = if by == 0.0 { 0.0 } else { ((was + by).clamp(-MOST, MOST) * 100.0).round() / 100.0 };
        if late == 0.0 { all.remove(key); } else { all.insert(key.into(), json!([late, now()])); }
        while all.len() > FILES {
            let Some(oldest) = all.iter().min_by_key(|(_, v)| v[1].as_i64()).map(|(k, _)| k.clone()) else { break };
            all.remove(&oldest);
        }
        self.device.set(TIMES, &all);
        late
    }
}
/// "In sync", "0.5 s later", "1.25 s earlier".
fn told(late: f64) -> String {
    if late == 0.0 { "In sync".into() } else { format!("{} s {}", late.abs(), if late > 0.0 { "later" } else { "earlier" }) }
}
