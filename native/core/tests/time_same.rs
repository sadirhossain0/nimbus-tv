//! Watch time in the settings' backup is written, read and joined as the web app does it (native/same/time.ts).
use nimbus_tv_core::backup::{merge, pack, unpack};
use nimbus_tv_core::lists::WatchLog;
use serde_json::Value;

fn logs(v: &Value) -> Vec<(String, WatchLog)> {
    serde_json::from_value(v.clone()).unwrap()
}
/// JavaScript puts a title whose id is a number first; which comes first means nothing here.
fn sorted(mut all: Vec<(String, WatchLog)>) -> Vec<(String, WatchLog)> {
    all.iter_mut().flat_map(|l| l.1.years.values_mut()).for_each(|y| y.t.sort_by(|a, b| a.0.cmp(&b.0)));
    all
}
#[test]
fn watch_time_is_kept_the_same() {
    let a: Value = serde_json::from_str(include_str!("time.json")).unwrap();
    for x in a["packs"].as_array().unwrap() {
        let text = pack(&logs(&x["logs"]), x["room"].as_u64().unwrap() as usize);
        assert_eq!(text, x["text"].as_str().unwrap());
        assert_eq!(sorted(unpack(&text)), sorted(logs(&x["back"])));
    }
    for x in a["odd"].as_array().unwrap() {
        assert_eq!(sorted(unpack(x["text"].as_str().unwrap())), sorted(logs(&x["back"])), "{}", x["text"]);
    }
    for x in a["merges"].as_array().unwrap() {
        let of = |k: &str| serde_json::from_value::<WatchLog>(x[k].clone()).unwrap();
        let one = |l| sorted(vec![(String::new(), l)]);
        assert_eq!(one(merge(&of("here"), &of("from"))), one(of("both")));
    }
}
