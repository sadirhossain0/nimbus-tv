//! The look: dark, with Nimbus TV's own purple. Controls are the system's.
use adw::prelude::*;
use gtk::glib;
use gtk::gdk;

macro_rules! icons { ($($n:literal),*) => { &[$(($n, include_str!(concat!("../icons/tv-", $n, "-symbolic.svg")))),*] } }
const ICONS: &[(&str, &str)] = icons!("go", "small", "share", "together", "downloaded", "downloading", "search", "home", "movies", "shows", "anime", "list", "listadd", "settings", "play", "pause", "back", "less", "more", "next", "info", "shuffle", "again", "done", "notdone", "subs", "sound", "muted", "full", "unfull", "trailer", "menu", "star", "people", "lock", "sort", "filter", "close", "add", "download", "small", "into", "chat", "cloud");

const CSS: &str = r#"
@define-color accent_color #b794ff; @define-color accent_bg_color #6f4ee0; @define-color accent_fg_color #fff;
@define-color window_bg_color #0b0a10; @define-color window_fg_color #f4f2fb; @define-color view_bg_color #0b0a10; @define-color view_fg_color #f4f2fb;
@define-color headerbar_bg_color #0b0a10; @define-color headerbar_fg_color #f4f2fb; @define-color popover_bg_color #1d1a27; @define-color popover_fg_color #f4f2fb;
@define-color dialog_bg_color #17151f; @define-color dialog_fg_color #f4f2fb; @define-color card_bg_color rgba(255,255,255,.06); @define-color card_fg_color #f4f2fb;
checkbutton check:not(:checked) { box-shadow: inset 0 0 0 2px rgba(255,255,255,.4); }
.brand { font-weight: 800; font-size: 15px; }
.overhead { transition: background-color 200ms; min-height: 56px; }
.overhead.clear { background: linear-gradient(rgba(11,10,16,.8), rgba(11,10,16,0)); box-shadow: none; }
.overhead.solid { background-color: rgba(11,10,16,.985); box-shadow: 0 1px rgba(255,255,255,.07); }
.overhead .round { background: none; } .overhead .round:hover, .overhead .round:focus-visible { background: rgba(255,255,255,.1); }
.goto { background: none; padding: 6px 12px; font-size: 15px; font-weight: 600; color: rgba(255,255,255,.7); border-radius: 8px; box-shadow: none; }
.goto:hover, .goto:focus-visible { color: #fff; background: rgba(255,255,255,.08); }
.goto { background: linear-gradient(135deg, #8b5cff, #ff4d7d) no-repeat 50% 100% / 0 3px; transition: background-size 200ms ease-out, background-color 160ms, color 160ms; }
.goto.on { color: #fff; font-weight: 800; background-size: 60% 3px; }
.aside { background: #131219; }
.aside-link { background: none; padding: 10px 18px; font-size: 15px; font-weight: 600; color: rgba(255,255,255,.7); border-radius: 0; box-shadow: none; }
.aside-link:hover, .aside-link:focus-visible { color: #fff; background: rgba(255,255,255,.1); outline-offset: -3px; }
.aside-link.on { color: #fff; font-weight: 800; background: rgba(255,255,255,.08); box-shadow: inset 3px 0 #a45cff; }
.aside-link.from { font-size: 14px; font-weight: 400; padding: 7px 18px; }
.aside-title { font-size: 11px; font-weight: 800; letter-spacing: 1px; color: rgba(255,255,255,.45); margin: 0 18px 5px 18px; }
.aside-count { font-size: 12px; color: rgba(255,255,255,.45); }
.tab { background: none; padding: 6px 0; font-size: 11px; font-weight: 600; color: rgba(255,255,255,.65); border-radius: 0; box-shadow: none; }
.tab.on { color: #fff; }
.card { background: none; padding: 0; border-radius: 18px; box-shadow: none; transition: transform 200ms cubic-bezier(.2,.8,.2,1); outline: 0 solid transparent; }
.card:hover, .card:focus-visible { transform: translateY(-5px) rotate(-1.2deg) scale(1.05); background: none; }
.card:focus-visible .frame, gridview > child:focus-visible .frame { box-shadow: 0 0 0 3px #fff; }
.frame { border-radius: 18px; background: #1d1a27; }
.frame.poster { border-radius: 14px; }
.shade { background: linear-gradient(rgba(0,0,0,0) 40%, rgba(0,0,0,.86)); padding: 12px; }
.shade .name { font-weight: 800; font-size: 16px; }
.shade .sub, .dim { color: rgba(255,255,255,.76); font-size: 12.5px; }
.badge { background: #ffb020; color: #000; font-size: 11px; font-weight: 900; border-radius: 10px; padding: 2px 7px; margin: 8px; }
.tick { background: #fff; color: #000; border-radius: 99px; min-width: 22px; min-height: 22px; margin: 8px; font-size: 13px; font-weight: 900; }
.far { min-height: 4px; }
.far > trough { min-height: 4px; border-radius: 0; background: rgba(255,255,255,.24); }
.far > trough > progress { min-height: 4px; border-radius: 0; background: linear-gradient(90deg, #8b5cff, #ff4d7d); }
.big { font-size: 118px; font-weight: 900; color: rgba(255,255,255,.2); margin-right: -14px; }
.row-title { font-size: 20px; font-weight: 800; }
gridview { background: none; padding: 4px 36px 48px; } gridview > child { padding: 10px; border-radius: 18px; background: none; outline: none; transition: transform 200ms cubic-bezier(.2,.8,.2,1); }
gridview > child:hover, gridview > child:focus-visible { transform: translateY(-4px) rotate(-1.2deg) scale(1.04); }
.hero-shade { background: linear-gradient(90deg, rgba(11,10,16,.92), rgba(11,10,16,.35) 55%, rgba(11,10,16,0)), linear-gradient(rgba(11,10,16,0) 45%, #0b0a10); }
.title-shade { background: linear-gradient(90deg, rgba(11,10,16,.94), rgba(11,10,16,.55) 60%, rgba(11,10,16,.25)), linear-gradient(rgba(11,10,16,.1) 40%, #0b0a10); }
.kicker { font-weight: 800; font-size: 13px; color: #d9c7ff; }
.huge { font-weight: 900; font-size: 52px; letter-spacing: -1px; }
.small .huge, .huge.long { font-size: 34px; }
.facts { font-size: 15px; font-weight: 600; color: rgba(255,255,255,.82); }
.story { font-size: 15px; line-height: 1.45; }
.play { background: #fff; color: #0b0a10; font-weight: 800; font-size: 16px; padding: 9px 22px; border-radius: 10px; }
.play:hover { background: #e4e0ef; }
.other { background: rgba(255,255,255,.16); color: #fff; font-weight: 700; font-size: 15px; padding: 9px 18px; border-radius: 10px; }
.round { background: rgba(255,255,255,.14); border-radius: 99px; min-width: 42px; min-height: 42px; padding: 0; }
.round:hover { background: rgba(255,255,255,.26); } .round.on { background: #6f4ee0; }
.chip { border-radius: 99px; padding: 5px 15px; background: rgba(255,255,255,.09); font-weight: 600; box-shadow: none; }
.chip.on, .chip:checked { background: #6f4ee0; color: #fff; }
.tag { border: 1px solid rgba(255,255,255,.4); border-radius: 5px; padding: 0 6px; font-size: 12px; font-weight: 700; }
button:focus-visible, menubutton > button:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
.card:focus-visible { outline: none; }
.episode label { font-weight: 400; } .episode .name { font-weight: 700; }
.episode { background: none; padding: 10px; border-radius: 16px; box-shadow: none; }
.episode .name { font-weight: 700; font-size: 16px; }
.person .name { font-weight: 700; font-size: 13px; } .face { border-radius: 99px; background: #2a2636; font-size: 30px; font-weight: 800; }
.note { background: rgba(255,255,255,.07); border-radius: 14px; padding: 12px 18px; font-weight: 600; box-shadow: none; }
.line { background: rgba(255,255,255,.05); border-radius: 16px; padding: 14px 16px; } .line .play, .line .other { font-size: 14px; padding: 7px 16px; }
.strong { font-weight: 700; font-size: 16px; } .large { font-weight: 800; font-size: 26px; } .bad { color: #ff8a80; font-size: 13px; }
.stat { background: rgba(255,255,255,.05); border-radius: 16px; padding: 16px 18px; }
.bar { background: linear-gradient(#a37bff, #6f4ee0); border-radius: 5px 5px 0 0; }
.pick { padding: 3px; border-radius: 14px; background: none; box-shadow: none; } .pick:checked { box-shadow: 0 0 0 3px #fff; }
preferencesgroup, dialog { font-size: 15px; font-weight: 400; }
preferencesgroup .subtitle, preferencesgroup .description { font-size: 13px; }
.welcome { background: radial-gradient(circle at 20% 10%, rgba(139,92,255,.24), rgba(139,92,255,0) 55%), radial-gradient(circle at 90% 90%, rgba(255,77,125,.17), rgba(255,77,125,0) 55%); }
.code { background: #fff; border-radius: 16px; }
.address { font-family: monospace; font-size: 16px; font-weight: 700; }
.letters { font-family: monospace; font-size: 42px; font-weight: 700; letter-spacing: 2px; }
.avatar { border-radius: 22px; font-weight: 800; } .avatar.mini { border-radius: 9px; font-size: 14px; } .avatar.middle { border-radius: 12px; font-size: 20px; } .avatar.large { font-size: 54px; }
.a0 { background: linear-gradient(135deg,#7c5cff,#3d2bd1); color: #fff; } .a1 { background: linear-gradient(135deg,#ff6b8b,#c3245a); color: #fff; }
.a2 { background: linear-gradient(135deg,#35d0a5,#0f8a6c); color: #05261d; } .a3 { background: linear-gradient(135deg,#ffc44d,#e08a00); color: #2b1800; }
.a4 { background: linear-gradient(135deg,#4db8ff,#1866c9); color: #fff; } .a5 { background: linear-gradient(135deg,#ff8a4d,#d0461b); color: #fff; }
.a6 { background: linear-gradient(135deg,#b4e05a,#5e9b1a); color: #16260a; } .a7 { background: linear-gradient(135deg,#d77cff,#8a2cc4); color: #fff; }
.film-low scale { padding: 8px 6px; min-height: 0; } .film-low scale > trough { min-height: 5px; border-radius: 5px; padding: 0; background: rgba(255,255,255,.28); } .film-low scale > trough > highlight { min-height: 5px; border-radius: 5px; background: linear-gradient(90deg, #8b5cff, #ff4d7d); } .film-low scale > trough > slider { min-width: 16px; min-height: 16px; margin: -6px; padding: 0; background: #fff; }
.film { background: #000; } .film-top { background: linear-gradient(rgba(0,0,0,.78), rgba(0,0,0,0)); padding: 18px 24px 60px; } .film-low { background: linear-gradient(rgba(0,0,0,0), rgba(0,0,0,.86)); padding: 60px 28px 20px; }
.film-peek { border-radius: 8px; background: #000; box-shadow: 0 0 0 2px #fff, 0 10px 26px rgba(0,0,0,.6); } .film-name { font-weight: 800; font-size: 20px; } .time { font-feature-settings: "tnum"; font-weight: 600; }
.film .round { background: none; } .film .round:hover { background: rgba(255,255,255,.16); }
.film scale > trough { min-height: 5px; background: rgba(255,255,255,.28); } .film scale > trough > highlight { background: linear-gradient(90deg, #8b5cff, #ff4d7d); }
.subtitles { font-weight: 600; color: #fff; padding: 2px 12px; border-radius: 8px; text-shadow: 0 1px 2px rgba(0,0,0,.55); } .subtitles.boxed { background: rgba(0,0,0,.6); text-shadow: none; } .subtitles.shadowed { text-shadow: 0 0 4px #000, 0 2px 3px #000, 0 0 12px #000; } .subtitles.yellow { color: #ffe14d; }
.skip { background: rgba(20,18,28,.86); color: #fff; border: 2px solid rgba(255,255,255,.8); border-radius: 10px; padding: 10px 20px; font-size: 17px; font-weight: 800; } .skip:hover, .skip:focus-visible { background: #fff; color: #000; outline: none; } .film-hold { background: rgba(0,0,0,.92); padding: 32px; } .hold-title { font-size: 28px; font-weight: 800; }
.small-tools { padding: 6px; background: rgba(0,0,0,.45); color: #fff; } .subtitles.small { font-size: 15px; background: rgba(0,0,0,.6); }
.film-side { background: rgba(23,21,31,.97); border-left: 1px solid rgba(255,255,255,.1); }
.going { background: rgba(42,38,54,.96); padding: 7px 14px; border-radius: 99px; font-size: 13px; }
.party { background: #17151f; padding: 10px 24px; border-top: 1px solid rgba(255,255,255,.1); }
.film-party { border-radius: 99px; padding: 4px 13px; background: rgba(111,78,224,.85); color: #fff; font-weight: 600; }
/* Small answers to what's pressed or pointed at. The system's own switch for animations turns every one of them off. */
/* The line under the place: it hops over from where it was. */
@keyframes hop-on { from { background-position: 0% 100%; background-size: 0 3px; } 60% { background-size: 80% 3px; } to { background-position: 50% 100%; background-size: 60% 3px; } }
@keyframes hop-back { from { background-position: 100% 100%; background-size: 0 3px; } 60% { background-size: 80% 3px; } to { background-position: 50% 100%; background-size: 60% 3px; } }
.goto.on.hop-on { animation: hop-on 300ms ease-out; } .goto.on.hop-back { animation: hop-back 300ms ease-out; }
.tab.on image { animation: hop-up 280ms ease-out; } @keyframes hop-up { from { transform: none; } 45% { transform: translateY(-5px); } to { transform: none; } }
/* What's on a page comes in one after the other. */
@keyframes arrives { from { opacity: 0; transform: translateY(18px); } to { opacity: 1; transform: none; } }
.arrives { animation: arrives 340ms cubic-bezier(.2,.8,.2,1) both; } .arrives.n1 { animation-delay: 45ms; } .arrives.n2 { animation-delay: 90ms; } .arrives.n3 { animation-delay: 135ms; } .arrives.n4 { animation-delay: 180ms; } .arrives.n5 { animation-delay: 225ms; }
/* A picture that took a moment comes up over its colour. */
picture.comes { animation: comes 200ms ease-out; } @keyframes comes { from { opacity: 0; } }
/* Letters roll over, one after the other. */
.roll label { transition: transform 260ms cubic-bezier(.3,.7,.2,1); } .roll .under { transform: translateY(28px); }
button:hover .roll .over, button:focus-visible .roll .over { transform: translateY(-28px); } button:hover .roll .under, button:focus-visible .roll .under { transform: none; }
/* One arrow leaves, the next one comes. */
.relay image { transition: transform 260ms cubic-bezier(.3,.7,.2,1); } .relay .under { transform: translateX(-30px); }
button:hover .relay .over, button:focus-visible .relay .over { transform: translateX(30px); } button:hover .relay .under, button:focus-visible .relay .under { transform: none; }
/* A line is drawn around it. */
.other { background: linear-gradient(#b794ff,#b794ff) no-repeat 0 0 / 0 2px, linear-gradient(#b794ff,#b794ff) no-repeat 100% 0 / 2px 0, linear-gradient(#b794ff,#b794ff) no-repeat 100% 100% / 0 2px, linear-gradient(#b794ff,#b794ff) no-repeat 0 100% / 2px 0, rgba(255,255,255,.16); transition: background-size 320ms ease-out, background-color 160ms; }
.other:hover { background-color: rgba(255,255,255,.22); background-size: 100% 2px, 2px 100%, 100% 2px, 2px 100%; }
/* Corners around the episode or person it's at. */
.episode { background: linear-gradient(#fff,#fff) no-repeat 0 0 / 0 2px, linear-gradient(#fff,#fff) no-repeat 0 0 / 2px 0, linear-gradient(#fff,#fff) no-repeat 100% 0 / 0 2px, linear-gradient(#fff,#fff) no-repeat 100% 0 / 2px 0, linear-gradient(#fff,#fff) no-repeat 0 100% / 0 2px, linear-gradient(#fff,#fff) no-repeat 0 100% / 2px 0, linear-gradient(#fff,#fff) no-repeat 100% 100% / 0 2px, linear-gradient(#fff,#fff) no-repeat 100% 100% / 2px 0; border-radius: 4px; transition: background-size 180ms ease-out, background-color 160ms; }
.episode:hover, .episode:focus-visible { background-color: rgba(255,255,255,.05); background-size: 16px 2px, 2px 16px, 16px 2px, 2px 16px, 16px 2px, 2px 16px, 16px 2px, 2px 16px; }
/* A line drawn under a name, as with a pen. */
.person .name, .penned { background: linear-gradient(90deg, #b794ff, #ff4d7d) no-repeat 0 100% / 0 2px; padding-bottom: 3px; transition: background-size 260ms ease-out; }
button:hover .person .name, button:focus-visible .person .name, button:hover .penned, button:focus-visible .penned { background-size: 100% 2px; }
/* The plus is a cross while what it opened is there. */
.plus image { transition: transform 220ms cubic-bezier(.3,1.4,.5,1); } .plus:hover image { transform: rotate(90deg); } .plus.open image { transform: rotate(135deg); }
/* Sent: the arrow has become a tick. */
@keyframes sent { from { transform: translateY(-14px) scale(.5); opacity: 0; } 65% { transform: translateY(2px) scale(1.15); opacity: 1; } to { transform: none; opacity: 1; } } .sent image { animation: sent 420ms ease-out; }
/* A box fills from its middle. */
checkbutton > check { background-image: linear-gradient(#6f4ee0,#6f4ee0); background-repeat: no-repeat; background-position: 50% 50%; background-size: 0 0; transition: background-size 180ms ease-out; background-color: transparent; }
checkbutton > check:checked { background-size: 100% 100%; }
.upnext { background: rgba(23,21,31,.96); border-radius: 18px; padding: 12px; border: 1px solid rgba(255,255,255,.12); }
"#;

pub fn begin() {
    adw::StyleManager::default().set_color_scheme(adw::ColorScheme::ForceDark);
    let Some(display) = gdk::Display::default() else { return };
    let css = gtk::CssProvider::new();
    // Each letter a little after the one before.
    let after: String = (0..16).map(|n| format!(".roll .n{n} {{ transition-delay: {}ms; }}\n", n * 16)).collect();
    css.load_from_string(&format!("{CSS}{}{after}", crate::welcome::CSS));
    gtk::style_context_add_provider_for_display(&display, &css, gtk::STYLE_PROVIDER_PRIORITY_APPLICATION);
    // The icon theme only reads files.
    let at = crate::engine::cache().join("icons");
    let into = at.join("hicolor/scalable/actions");
    if std::fs::create_dir_all(&into).is_ok() {
        for (n, svg) in ICONS {
            let _ = std::fs::write(into.join(format!("tv-{n}-symbolic.svg")), svg);
        }
        gtk::IconTheme::for_display(&display).add_search_path(&at);
    }
}
pub fn icon(name: &str) -> String {
    format!("tv-{name}-symbolic")
}
pub fn image(name: &str, size: i32) -> gtk::Image {
    gtk::Image::builder().icon_name(icon(name)).pixel_size(size).build()
}
/// A button with only an icon.
pub fn round(name: &str, tip: &str, size: i32) -> gtk::Button {
    gtk::Button::builder().child(&image(name, size)).tooltip_text(tip).css_classes(["round"]).valign(gtk::Align::Center).build()
}
/// A button with an icon and words.
pub fn worded(name: &str, words: &str, class: &str) -> gtk::Button {
    let b = gtk::Box::builder().spacing(8).build();
    b.append(&image(name, 22));
    if class == "play" { b.append(&roll(words)) } else { b.append(&gtk::Label::new(Some(words))) }
    let x = gtk::Button::builder().child(&b).css_classes([class]).valign(gtk::Align::Center).build();
    x.update_property(&[gtk::accessible::Property::Label(words)]);
    if name == "add" {
        x.add_css_class("plus");
        x.connect_clicked(|x| {
            let Some(w) = x.root().and_downcast::<adw::ApplicationWindow>() else { return };
            x.add_css_class("open");
            let x = x.downgrade();
            let id = std::rc::Rc::new(std::cell::Cell::new(None));
            let me = id.clone();
            id.set(Some(w.connect_visible_dialog_notify(move |w| if w.visible_dialog().is_none() {
                if let Some(x) = x.upgrade() { x.remove_css_class("open") }
                if let Some(id) = me.take() { w.disconnect(id) }
            })));
        });
    }
    x
}
/// Words whose letters roll over when their button is pointed at.
fn roll(words: &str) -> gtk::Box {
    let b = gtk::Box::builder().css_classes(["roll"]).build();
    for (n, c) in words.chars().enumerate() {
        let one = |class: &str| {
            let l = gtk::Label::builder().label(if c == ' ' { "\u{a0}".to_string() } else { c.to_string() }).css_classes([class.to_string(), format!("n{}", n.min(15))]).build();
            l.set_accessible_role(gtk::AccessibleRole::Presentation);
            l
        };
        let o = gtk::Overlay::builder().child(&one("over")).overflow(gtk::Overflow::Hidden).build();
        o.add_overlay(&one("under"));
        b.append(&o);
    }
    b
}
/// An arrow that leaves and comes again when its button is pointed at.
pub fn relay(size: i32) -> gtk::Overlay {
    let one = |class: &str| { let i = image("go", size); i.add_css_class(class); i };
    let o = gtk::Overlay::builder().child(&one("over")).css_classes(["relay"]).overflow(gtk::Overflow::Hidden).halign(gtk::Align::Center).build();
    o.add_overlay(&one("under"));
    o
}
/// Whether this has only now become done: that's shown once, not each time its page is made again.
pub fn just_done(what: &str, state: &str) -> bool {
    thread_local! { static WAS: std::cell::RefCell<std::collections::HashMap<String, bool>> = Default::default() }
    let done = state == "done";
    WAS.with_borrow_mut(|w| w.insert(what.into(), done) == Some(false) && done)
}
pub fn words(text: &str, class: &str) -> gtk::Label {
    gtk::Label::builder().label(text).css_classes([class]).xalign(0.0).halign(gtk::Align::Start).build()
}
/// Words that may take several lines, up to `lines`.
/// Next to each other, and on the next line what doesn't fit any more.
mod lines {
    use gtk::prelude::*;
    use gtk::subclass::prelude::*;
    use gtk::{glib, Allocation, Orientation, SizeRequestMode, TextDirection, Widget};

    #[derive(Default)]
    pub struct Lines(pub std::cell::Cell<i32>);
    impl Lines {
        /// Where each goes when it's this wide; the answer is how high they are together.
        fn each(&self, all: &Widget, wide: i32, mut put: impl FnMut(&Widget, Allocation)) -> i32 {
            let (mut x, mut y, mut high, mut next, space) = (0, 0, 0, all.first_child(), self.0.get());
            while let Some(w) = next {
                next = w.next_sibling();
                if !w.should_layout() { continue }
                let (least, likes) = w.preferred_size();
                let width = likes.width().min(wide).max(least.width());
                if x > 0 && x + width > wide {
                    x = 0;
                    y += high + space;
                    high = 0;
                }
                put(&w, Allocation::new(x, y, width, likes.height()));
                x += width + space;
                high = high.max(likes.height());
            }
            y + high
        }
    }
    #[glib::object_subclass]
    impl ObjectSubclass for Lines {
        const NAME: &'static str = "NimbusTvLines";
        type Type = super::Lines;
        type ParentType = gtk::LayoutManager;
    }
    impl ObjectImpl for Lines {}
    impl LayoutManagerImpl for Lines {
        fn request_mode(&self, _: &Widget) -> SizeRequestMode {
            SizeRequestMode::HeightForWidth
        }
        fn measure(&self, all: &Widget, way: Orientation, wide: i32) -> (i32, i32, i32, i32) {
            if way == Orientation::Vertical {
                let h = self.each(all, if wide < 0 { i32::MAX / 2 } else { wide }, |_, _| ());
                return (h, h, -1, -1);
            }
            let (mut least, mut likes) = (0, 0);
            self.each(all, i32::MAX / 2, |w, a| { least = least.max(w.preferred_size().0.width()); likes = likes.max(a.x() + a.width()) });
            (least, likes.max(least), -1, -1)
        }
        fn allocate(&self, all: &Widget, wide: i32, _: i32, _: i32) {
            let back = all.direction() == TextDirection::Rtl;
            self.each(all, wide, |w, a| w.size_allocate(&Allocation::new(if back { wide - a.x() - a.width() } else { a.x() }, a.y(), a.width(), a.height()), -1));
        }
    }
}
glib::wrapper! { pub struct Lines(ObjectSubclass<lines::Lines>) @extends gtk::LayoutManager; }
pub fn flowing(space: i32) -> gtk::Box {
    let l: Lines = glib::Object::new();
    gtk::subclass::prelude::ObjectSubclassIsExt::imp(&l).0.set(space);
    let b = gtk::Box::builder().build();
    b.set_layout_manager(Some(l));
    b
}
pub fn story(text: &str, class: &str, lines: i32) -> gtk::Label {
    gtk::Label::builder().label(text).css_classes([class]).xalign(0.0).halign(gtk::Align::Start).wrap(true).lines(lines).ellipsize(if lines > 0 { gtk::pango::EllipsizeMode::End } else { gtk::pango::EllipsizeMode::None }).build()
}
