use serde_json::{json, Value};
fn ask(v: Value) -> Value { let a: Value = serde_json::from_str(&nimbus_tv_core::ffi::call(&v.to_string())).unwrap(); if a.get("ok").is_some() { a["ok"].clone() } else { a } }
/// Arrays shortened to two.
fn short(v: &mut Value) { match v { Value::Array(a) => { let n = a.len(); a.truncate(2); a.iter_mut().for_each(short); if n > 2 { a.push(json!(format!("… {n}"))) } } Value::Object(o) => o.values_mut().for_each(short), _ => {} } }
fn main() {
    let at = std::path::PathBuf::from(std::env::args().nth(1).unwrap());
    ask(json!({ "call": "settings", "at": at.join("settings.json") }));
    println!("start {}", ask(json!({ "call": "start", "app": "nimbustv", "device": "Test", "saved": null, "cache": at.join("cache"), "demo": true })));
    println!("ready {}", ask(json!({ "call": "ready" })));
    println!("refresh {}", ask(json!({ "call": "refresh" })));
    let mut seen = json!(0);
    for _ in 0..200 { seen = ask(json!({ "call": "tvWait", "seen": seen })); if ask(json!({ "call": "tvHome" }))["busy"] == false && ask(json!({ "call": "tvHome" }))["hero"]["overview"].is_string() { break } }
    for line in std::io::stdin().lines() { let line = line.unwrap(); let mut a = ask(serde_json::from_str(&line).unwrap()); short(&mut a); println!("\n### {line}\n{}", serde_json::to_string_pretty(&a).unwrap()); }
}
