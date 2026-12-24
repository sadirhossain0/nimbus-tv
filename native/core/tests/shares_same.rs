//! What copies in a shared library say, and what's changed in its channel: the same as the web app's (native/same/shares.ts), as both
//! keep the same channels in step.
use nimbus_core::meta::{assemble, Meta, RawItem};
use nimbus_tv_core::shares::{about, clean, copies, plan, wanted, Def};
use serde_json::{json, Value};
use std::sync::Arc;

fn answers() -> Value {
    serde_json::from_str(include_str!("shares.json")).unwrap()
}
fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}
fn items(v: &Value) -> Vec<RawItem> {
    serde_json::from_value(v.clone()).unwrap()
}
/// 5 and 5.0 are the same number, and the order counts: the web app compares them as text.
fn said(m: &Meta) -> String {
    json!(m).to_string()
}

#[test]
fn only_what_belongs_there_is_read() {
    let mut some = 0;
    for x in list(&answers()["cleaned"]) {
        let m: Meta = x[0].as_object().unwrap().clone();
        assert_eq!(clean(&m).as_ref().map(said), x[1].as_str().map(str::to_string), "{}", x[0]);
        some += usize::from(!x[1].is_null());
    }
    assert!(some > 300);
    for c in list(&answers()["channels"]) {
        let all = items(&c["items"]);
        let got: Vec<Value> = copies(&all).iter().map(|i| json!([i.id, said(i.meta.as_ref().unwrap())])).collect();
        assert_eq!(json!(got), c["copies"]);
        let text = |k: &str| c["about"][k].as_str().filter(|s| !s.is_empty()).map(str::to_string);
        assert_eq!(about(&all), (!c["about"].is_null()).then(|| (text("owner"), text("name"))));
    }
}
#[test]
fn channels_are_kept_the_same() {
    for l in list(&answers()["libraries"]) {
        let files: Vec<_> = assemble(&items(&l["items"])).files.into_iter().map(Arc::new).collect();
        let def: Def = serde_json::from_value(l["def"].clone()).unwrap();
        let (want, titles) = wanted(&def, &files);
        assert_eq!(json!(titles), l["titles"]);
        let mut got: Vec<Value> = want.iter().map(|w| json!([w.meta["so"], w.name, said(&w.meta)])).collect();
        let mut theirs = list(&l["wanted"]).clone();
        for v in [&mut got, &mut theirs] { v.sort_by_key(|x| x[0].as_str().unwrap().to_string()) }
        assert_eq!(got, theirs, "{}", l["def"]);
        let p = plan(&want, &items(&l["there"]));
        let sorted = |mut v: Vec<Value>| { v.sort_by_key(Value::to_string); json!(v) };
        assert_eq!(sorted(p.add.iter().map(|w| w.meta["so"].clone()).collect()), sorted(list(&l["plan"]["add"]).clone()));
        assert_eq!(sorted(p.edit.iter().map(|(id, w)| json!([id, w.meta["so"]])).collect()), sorted(list(&l["plan"]["edit"]).clone()));
        assert_eq!(sorted(p.remove.iter().map(|id| json!(id)).collect()), sorted(list(&l["plan"]["remove"]).clone()));
    }
}
