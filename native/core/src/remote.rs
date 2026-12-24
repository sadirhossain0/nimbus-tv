//! The phone as a remote: a small web page on the home network that a phone opens from a QR code, with no app and no sign-in
//! (src/phoneRemote.ts and android/…/RemoteServer.java of the web app; the page itself is the same one, public/remote.html).
//!
//! Only three things are served, and only under the pairing code; anything else is "not found":
//! - `GET /CODE`: the page.
//! - `GET /CODE/events`: what's on the screen, as server-sent events.
//! - `POST /CODE/cmd`: a command, at most 4 KB.
//!
//! On top of the code: a request must be for an address, not a name (or a web site could point its own name here), a command from
//! another web page is refused, a phone can't send more than a person presses, and whoever keeps guessing is shut out for a while.
//!
//! The app asks for the commands (`tvRemoteWait`) and says what's on its screen (`tvRemoteShown`). It turns a command into what
//! its own keys do.
use crate::app::{lock, now, Res};
use crate::plain::{act, Plain};
use crate::store::Store;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::Relaxed};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

const PAGE: &str = include_str!("../../../public/remote.html");
/// Tried first; the address on the phone keeps working when the app gets it again.
const PORT: u16 = 8679;
/// A code no phone has used for this long is replaced, so an old photo of it stops working.
const UNUSED: i64 = 30 * 24 * 3600 * 1000;
const HEAD: &str = "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n";
const PHONES: usize = 8;
const CONNECTIONS: usize = 32;
/// Wrong paths within ten minutes before an address is shut out for as long.
const MISSES: u32 = 50;
const SHUT_OUT: Duration = Duration::from_secs(600);
/// Commands at once, then this many a second.
const BURST: f64 = 40.0;
const RATE: f64 = 20.0;
const KEYS: [&str; 10] = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Escape", "MediaPlay", "MediaPause", "MediaFastForward", "MediaRewind"];

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(default)]
struct Saved { on: bool, token: String, port: u16, used: i64 }
const NAME: &str = "nimbustv-remote";

struct Seen { misses: u32, first: Instant, until: Option<Instant>, tokens: f64, at: Instant }
struct Server {
    base: String,
    port: u16,
    device: Store,
    running: AtomicBool,
    open: AtomicUsize,
    phones: Mutex<Vec<Arc<Mutex<TcpStream>>>>,
    seen: Mutex<HashMap<IpAddr, Seen>>,
    shown: Mutex<String>,
    waits: Mutex<Option<std::thread::JoinHandle<()>>>,
}
static SERVER: Mutex<Option<Arc<Server>>> = Mutex::new(None);
static COMMANDS: Mutex<VecDeque<Value>> = Mutex::new(VecDeque::new());
static NEWS: Condvar = Condvar::new();
static CHANGES: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static TROUBLE: Mutex<Option<String>> = Mutex::new(None);

fn new_code() -> Res<String> {
    let mut b = [0u8; 16];
    getrandom::getrandom(&mut b).map_err(|_| "No new code could be made.")?;
    Ok(URL_SAFE_NO_PAD.encode(b))
}
fn good_code(t: &str) -> bool {
    (16..=64).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
fn number(a: &str) -> Option<Ipv4Addr> { a.parse().ok() }
/// An address, or this computer itself: never a name.
fn by_number(host: &str) -> bool {
    let name = host.rsplit_once(':').filter(|(_, p)| p.parse::<u16>().is_ok()).map_or(host, |(h, _)| h);
    name == "localhost" || number(name).is_some()
}
/// Home networks first; VPNs and others after.
fn rank(a: &Ipv4Addr) -> u8 {
    match a.octets() { [192, 168, ..] => 0, [10, ..] => 1, [172, 16..=31, ..] => 2, _ => 3 }
}
fn addresses() -> Vec<Ipv4Addr> {
    let mut all: Vec<Ipv4Addr> = if_addrs::get_if_addrs().unwrap_or_default().into_iter().filter(|i| !i.is_loopback() && !i.is_link_local())
        .filter_map(|i| match i.ip() { IpAddr::V4(a) => Some(a), _ => None }).collect();
    all.sort_by_key(rank);
    all.dedup();
    all
}

impl Server {
    fn start(device: &Store, s: &Saved) -> Res<Arc<Server>> {
        let l = TcpListener::bind((Ipv4Addr::UNSPECIFIED, s.port)).or_else(|_| TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0))).map_err(|e| format!("The remote couldn't start: {e}"))?;
        let port = l.local_addr().map_err(|e| format!("The remote couldn't start: {e}"))?.port();
        let me = Arc::new(Server {
            base: format!("/{}", s.token), port, device: device.clone(), running: AtomicBool::new(true), open: AtomicUsize::new(0),
            phones: Mutex::default(), seen: Mutex::default(), shown: Mutex::new("{}".into()), waits: Mutex::default(),
        });
        let it = me.clone();
        *lock(&me.waits) = Some(std::thread::spawn(move || {
            for c in l.incoming() {
                if !it.running.load(Relaxed) { return }
                let Ok(c) = c else { std::thread::sleep(Duration::from_millis(50)); continue };
                if it.open.load(Relaxed) >= CONNECTIONS { continue }
                it.open.fetch_add(1, Relaxed);
                let it = it.clone();
                std::thread::spawn(move || {
                    // The phone going away is no problem of ours.
                    let _ = it.answer(c);
                    it.open.fetch_sub(1, Relaxed);
                });
            }
        }));
        let it = me.clone();
        std::thread::spawn(move || {
            for n in 1u32.. {
                std::thread::sleep(Duration::from_secs(1));
                if !it.running.load(Relaxed) { return }
                if n % 15 == 0 { it.tell(": still here\n\n") }
            }
        });
        Ok(me)
    }
    fn stop(&self) {
        self.running.store(false, Relaxed);
        for p in lock(&self.phones).drain(..) { let _ = lock(&p).shutdown(Shutdown::Both); }
        // Wakes the one that waits for connections, so that the port is free at once.
        if TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, self.port).into(), Duration::from_secs(1)).is_ok() {
            let waits = lock(&self.waits).take();
            if let Some(w) = waits { let _ = w.join(); }
        }
        NEWS.notify_all();
    }
    fn phones(&self) -> usize { lock(&self.phones).len() }
    fn tell(&self, event: &str) {
        let all = lock(&self.phones).clone();
        for p in all { if lock(&p).write_all(event.as_bytes()).is_err() { let _ = lock(&p).shutdown(Shutdown::Both); } }
    }
    fn show(&self, what: String) {
        {
            let mut s = lock(&self.shown);
            if *s == what { return }
            *s = what.clone();
        }
        self.tell(&format!("data: {what}\n\n"));
    }
    fn answer(&self, c: TcpStream) -> std::io::Result<()> {
        c.set_read_timeout(Some(Duration::from_secs(10)))?;
        c.set_write_timeout(Some(Duration::from_secs(10)))?;
        let from = c.peer_addr()?.ip();
        // No more than any request of the page's is ever read.
        let mut r = BufReader::new(c.try_clone()?).take(24 * 1024);
        let say = |what: &str, kind: &str, body: &str| -> std::io::Result<()> {
            (&c).write_all(format!("HTTP/1.1 {what}\r\n{HEAD}{kind}Content-Length: {}\r\n\r\n{body}", body.len()).as_bytes())
        };
        let mut line = String::new();
        r.read_line(&mut line)?;
        let mut words = line.split_whitespace();
        let (Some(way), Some(path)) = (words.next().map(String::from), words.next().map(|p| p.split('?').next().unwrap_or_default().to_string())) else { return Ok(()) };
        let (mut host, mut origin, mut long) = (String::new(), None, Some(0));
        for _ in 0..100 {
            line.clear();
            r.read_line(&mut line)?;
            let Some((k, v)) = line.trim_end().split_once(':') else { break };
            let v = v.trim();
            match k.trim().to_ascii_lowercase().as_str() {
                "host" => host = v.into(),
                "origin" => origin = Some(v.to_string()),
                "content-length" => long = v.parse::<u64>().ok().filter(|n| *n <= 4096),
                _ => {}
            }
        }
        if self.shut_out(from) { return say("429 Too Many Requests", "", "") }
        if !by_number(&host) { return say("403 Forbidden", "", "") }
        match (way.as_str(), path.strip_prefix(&self.base)) {
            ("GET", Some("" | "/")) => say("200 OK", "Content-Type: text/html; charset=utf-8\r\n", PAGE),
            ("GET", Some("/events")) => self.watch(c, r.into_inner()),
            ("POST", Some("/cmd")) => {
                if origin.is_some_and(|o| o != format!("http://{host}")) { return say("403 Forbidden", "", "") }
                if !self.may(from) { return say("429 Too Many Requests", "", "") }
                let Some(long) = long else { return say("413 Payload Too Large", "", "") };
                let mut body = vec![0; long as usize];
                r.read_exact(&mut body)?;
                say("204 No Content", "", "")?;
                if let Some(c) = serde_json::from_slice(&body).ok().as_ref().and_then(command).filter(|_| self.running.load(Relaxed)) {
                    let mut all = lock(&COMMANDS);
                    if all.len() < 100 { all.push_back(c) }
                    NEWS.notify_all();
                }
                Ok(())
            }
            _ => {
                // What browsers ask for on their own isn't a guess.
                if !(path == "/favicon.ico" || path == "/robots.txt" || path.starts_with("/apple-touch-icon")) { self.missed(from) }
                say("404 Not Found", "", "")
            }
        }
    }
    /// Keeps the connection open and says what's on the screen until the phone closes it.
    fn watch(&self, c: TcpStream, mut r: BufReader<TcpStream>) -> std::io::Result<()> {
        if self.phones() >= PHONES { return (&c).write_all(format!("HTTP/1.1 503 Service Unavailable\r\n{HEAD}Content-Length: 0\r\n\r\n").as_bytes()) }
        c.set_read_timeout(None)?;
        (&c).write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n{HEAD}\r\ndata: {}\n\n", lock(&self.shown)).as_bytes())?;
        let c = Arc::new(Mutex::new(c));
        lock(&self.phones).push(c.clone());
        let mut s = saved(&self.device);
        s.used = now();
        self.device.set(NAME, &s);
        news();
        let mut b = [0; 256];
        while self.running.load(Relaxed) && r.read(&mut b).is_ok_and(|n| n > 0) {}
        lock(&self.phones).retain(|p| !Arc::ptr_eq(p, &c));
        news();
        Ok(())
    }
    fn of<T>(&self, who: IpAddr, does: impl FnOnce(&mut Seen) -> T) -> T {
        let mut all = lock(&self.seen);
        if all.len() > 1000 { all.clear() }
        does(all.entry(who).or_insert_with(|| Seen { misses: 0, first: Instant::now(), until: None, tokens: BURST, at: Instant::now() }))
    }
    fn shut_out(&self, who: IpAddr) -> bool { self.of(who, |s| s.until.is_some_and(|u| u > Instant::now())) }
    fn missed(&self, who: IpAddr) {
        self.of(who, |s| {
            if s.first.elapsed() > SHUT_OUT { (s.first, s.misses) = (Instant::now(), 0) }
            s.misses += 1;
            if s.misses >= MISSES { (s.until, s.misses) = (Some(Instant::now() + SHUT_OUT), 0) }
        })
    }
    fn may(&self, who: IpAddr) -> bool {
        self.of(who, |s| {
            s.tokens = (s.tokens + s.at.elapsed().as_secs_f64() * RATE).min(BURST);
            s.at = Instant::now();
            let ok = s.tokens >= 1.0;
            if ok { s.tokens -= 1.0 }
            ok
        })
    }
}
/// Only what the page can send; anything else from the network is left out.
fn command(c: &Value) -> Option<Value> {
    match c["t"].as_str()? {
        "key" => c["k"].as_str().filter(|k| KEYS.contains(k)).map(|k| json!({ "key": k })),
        "text" => c["v"].as_str().map(|v| json!({ "text": v.chars().filter(|c| !c.is_control() || *c == '\n').take(500).collect::<String>() })),
        "play" => Some(json!({ "key": "PlayPause" })),
        "home" => Some(json!({ "key": "Home" })),
        _ => None,
    }
}

fn saved(device: &Store) -> Saved {
    let mut s: Saved = device.get(NAME).unwrap_or_default();
    if s.port == 0 { s.port = PORT }
    s
}
fn stop() {
    let old = lock(&SERVER).take();
    if let Some(s) = old { s.stop() }
    lock(&COMMANDS).clear();
}
fn start(device: &Store) {
    stop();
    let mut s = saved(device);
    let mut begin = || -> Res<()> {
        if !good_code(&s.token) || (s.used > 0 && now() - s.used > UNUSED) { (s.token, s.used) = (new_code()?, now()) }
        let server = Server::start(device, &s)?;
        s.port = server.port;
        device.set(NAME, &s);
        *lock(&SERVER) = Some(server);
        Ok(())
    };
    *lock(&TROUBLE) = begin().err().map(|e| e.text);
}
/// When the app starts: goes on if it was on.
pub fn begin(device: &Store) {
    if saved(device).on && lock(&SERVER).is_none() { start(device) }
}
pub fn set(device: &Store, on: bool) {
    let mut s = saved(device);
    s.on = on;
    device.set(NAME, &s);
    if on { start(device) } else { stop(); *lock(&TROUBLE) = None }
    news();
}
/// Phones that scanned the old one can't steer the app any more.
pub fn renew(device: &Store) -> Res<()> {
    let mut s = saved(device);
    (s.token, s.used) = (new_code()?, now());
    device.set(NAME, &s);
    if s.on { start(device) }
    news();
    Ok(())
}
/// The number of phones, or whether it's on, is another one.
fn news() {
    CHANGES.fetch_add(1, Relaxed);
    NEWS.notify_all();
}
pub fn changes() -> u64 { CHANGES.load(Relaxed) }
/// How many phones are connected; the screens show it.
pub fn phones() -> usize { lock(&SERVER).as_ref().map_or(0, |s| s.phones()) }

/// The next commands, or none after a while; `phones` more than 0: the app says what's on its screen now.
pub fn wait() -> Value {
    let had = phones();
    let until = Instant::now() + if had > 0 { Duration::from_millis(400) } else { Duration::from_secs(20) };
    let mut all = lock(&COMMANDS);
    while all.is_empty() && Instant::now() < until {
        all = NEWS.wait_timeout(all, until.saturating_duration_since(Instant::now())).unwrap_or_else(std::sync::PoisonError::into_inner).0;
        if had == 0 && phones() > 0 { break }
    }
    let commands: Vec<Value> = all.drain(..).collect();
    drop(all);
    json!({ "commands": commands, "phones": phones() })
}
/// What's on the app's screen. What's typed as a password never goes to a phone.
pub fn shown(screen: &str, field: Option<Field>, player: Option<Playing>) {
    let Some(server) = lock(&SERVER).clone() else { return };
    let short = |s: &str, n: usize| s.chars().take(n).collect::<String>();
    let mut a = json!({ "v": 1, "screen": screen });
    if let Some(f) = field {
        a["field"] = json!({ "label": short(&f.label, 80), "kind": if f.secret { "password" } else if f.digits { "number" } else { "text" }, "value": if f.secret { String::new() } else { short(&f.value, 500) } });
    }
    if let Some(p) = player { a["player"] = json!({ "title": short(&p.title, 200), "sub": short(&p.sub, 200), "playing": p.playing }) }
    server.show(a.to_string());
}
#[derive(Deserialize)]
pub struct Field { label: String, #[serde(default)] value: String, #[serde(default)] secret: bool, #[serde(default)] digits: bool }
#[derive(Deserialize)]
pub struct Playing { title: String, #[serde(default)] sub: String, playing: bool }

/// That many small letters and digits, for something's own name.
pub fn random_word(n: usize) -> String {
    let mut b = vec![0u8; n];
    let _ = getrandom::getrandom(&mut b);
    b.iter().map(|b| b"0123456789abcdefghijklmnopqrstuvwxyz"[usize::from(*b) % 36] as char).collect()
}
/// Its page in Settings.
pub fn page(device: &Store) -> Value {
    let mut p = Plain::new("Phone remote");
    p.say("Steer Nimbus TV from your phone, and type with its keyboard. Nothing to install: scan the code with the phone's camera. The phone has to be on the same Wi-Fi.");
    let s = saved(device);
    p.line("on", "Phone remote", &[], json!({ "on": s.on, "switch": true, "tap": act("on", "", json!({ "ask": { "call": "tvRemoteSet", "on": !s.on } })) }));
    if !s.on { return p.done() }
    let server = lock(&SERVER).clone();
    let Some(server) = server else {
        p.bad(lock(&TROUBLE).as_deref().unwrap_or("The remote couldn't start."));
        return p.done();
    };
    let all: Vec<String> = addresses().iter().map(|a| format!("http://{a}:{}{}", server.port, server.base)).collect();
    let Some(first) = all.first() else {
        p.bad("This device isn't on a network a phone can reach. Connect it to Wi-Fi or a cable.");
        return p.done();
    };
    p.say("Scan this with the phone's camera, or type the address into its browser:");
    p.link(first);
    if all.len() > 1 { p.say(&format!("If it doesn't open, try {}", all[1..].join(" or "))) }
    p.head(&match server.phones() { 0 => "No phone connected".into(), 1 => "1 phone connected".into(), n => format!("{n} phones connected") });
    p.acts(vec![act("new", "New code", json!({ "ask": { "call": "tvRemoteCode" } }))]);
    p.say("Anyone on this network who has the code can steer Nimbus TV, so only show it to people you trust. A new code disconnects every phone that scanned the old one, and the code changes by itself after a month without use.");
    if cfg!(windows) { p.say("If the phone can't open it: when Windows asks whether Nimbus TV may accept connections, allow it on private networks.") }
    if cfg!(target_os = "macos") { p.say("If the phone can't open it: when your Mac asks whether Nimbus TV may accept connections, allow it.") }
    p.done()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn asks(port: u16, what: &str) -> String {
        let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
        c.write_all(what.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = c.read_to_string(&mut out);
        out
    }
    #[test]
    fn a_phone_steers() {
        let at = std::env::temp_dir().join(format!("nimbus-remote-{}", std::process::id()));
        let device = Store::new(&at);
        assert!(page(&device).to_string().contains("Phone remote") && !page(&device).to_string().contains("http://"));
        set(&device, true);
        let (port, base) = lock(&SERVER).as_ref().map(|s| (s.port, s.base.clone())).unwrap();
        let get = |path: &str, host: &str| asks(port, &format!("GET {path} HTTP/1.1\r\nHost: {host}\r\n\r\n"));
        let post = |body: &str, more: &str| asks(port, &format!("POST {base}/cmd HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{more}Content-Length: {}\r\n\r\n{body}", body.len()));
        assert!(get(&base, "192.168.1.5:80").contains("<title>Nimbus TV remote"));
        // Another name for this address, a wrong code, another web page, too much.
        assert!(get(&base, "evil.example").starts_with("HTTP/1.1 403"));
        assert!(get("/nothing", "127.0.0.1").starts_with("HTTP/1.1 404"));
        assert!(post(r#"{"t":"home"}"#, "Origin: http://evil.example\r\n").starts_with("HTTP/1.1 403"));
        assert!(post(&" ".repeat(5000), "").starts_with("HTTP/1.1 413"));
        // What a phone sees and sends; what isn't a key isn't passed on.
        let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
        c.write_all(format!("GET {base}/events HTTP/1.1\r\nHost: localhost\r\n\r\n").as_bytes()).unwrap();
        let mut told = BufReader::new(c.try_clone().unwrap()).lines().map_while(Result::ok).filter(|l| l.starts_with("data: "));
        assert_eq!(told.next().unwrap(), "data: {}");
        while phones() == 0 { std::thread::sleep(Duration::from_millis(5)) }
        for b in [r#"{"t":"key","k":"Enter"}"#, r#"{"t":"key","k":"F4"}"#, r#"{"t":"text","v":"harbor"}"#, r#"{"t":"play"}"#, "nonsense"] {
            assert!(post(b, &format!("Origin: http://127.0.0.1:{port}\r\n")).starts_with("HTTP/1.1 204"));
        }
        let mut got = vec![];
        while got.len() < 3 { got.extend(wait()["commands"].as_array().unwrap().clone()) }
        assert_eq!(json!(got), json!([{ "key": "Enter" }, { "text": "harbor" }, { "key": "PlayPause" }]));
        shown("sign-in", Some(Field { label: "Password".into(), value: "secret".into(), secret: true, digits: false }), None);
        let s = told.next().unwrap();
        assert!(s.contains("Password") && !s.contains("secret"), "{s}");
        // A new code: the old one is nothing any more, and the phone is gone.
        assert!(renew(&device).is_ok());
        assert!(told.next().is_none());
        assert_eq!(phones(), 0);
        let port = lock(&SERVER).as_ref().unwrap().port;
        assert!(asks(port, &format!("GET {base} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")).starts_with("HTTP/1.1 404"));
        // Guessing on and on.
        for _ in 0..60 { asks(port, "GET /guess HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"); }
        let now = lock(&SERVER).as_ref().unwrap().base.clone();
        assert!(asks(port, &format!("GET {now} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")).starts_with("HTTP/1.1 429"));
        set(&device, false);
        assert!(TcpStream::connect(("127.0.0.1", port)).is_err());
        let _ = std::fs::remove_dir_all(at);
    }
}
