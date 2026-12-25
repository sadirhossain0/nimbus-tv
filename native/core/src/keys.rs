//! The keyboard shortcuts of the computer apps, as a page.
use crate::plain::Plain;
use serde_json::{json, Value};

/// Phones and TVs have no keyboard worth a page.
pub const HERE: bool = cfg!(any(windows, target_os = "macos", target_os = "linux"));
const MAC: bool = cfg!(target_os = "macos");

/// `film`: beside a film, whose keys come first.
pub fn page(film: bool) -> Value {
    let with = |k: &str| if MAC { format!("⌘ {k}") } else { format!("Ctrl + {k}") };
    let (find, places, new, set) = (with("F"), with("1 to 6"), with("R"), with(","));
    let list = if MAC { with("/") } else { "?".into() };
    let mut round: Vec<(&str, Vec<&str>)> = vec![("Move between items", vec!["← ↑ → ↓"]), ("Open or press", vec!["Enter"])];
    round.push(("Back", if MAC { vec!["Esc", "Delete", "⌘ [", "Two fingers to the right"] } else { vec!["Esc", "Backspace", "Alt + ←", "Mouse back button"] }));
    round.push(("Search", if MAC { vec![&find] } else { vec![&find, "/"] }));
    round.push(("Home, Movies and the other places", vec![&places]));
    round.push(("Look for new videos", if MAC { vec![&new] } else { vec![&new, "F5"] }));
    round.push(("Settings", vec![&set]));
    round.push(("Show this list", vec![&list]));
    let mut player: Vec<(&str, Vec<&str>)> = vec![
        ("Play or pause", if MAC { vec!["Space"] } else { vec!["Space", "K"] }),
        ("Back or forward 10 seconds", if MAC { vec!["← →"] } else { vec!["← →", "J L"] }),
        ("Louder or quieter", vec!["↑ ↓"]),
        ("Mute", vec!["M"]),
        ("Next episode", vec!["N"]),
        ("Skip the intro, or press what's offered", vec!["Enter"]),
        ("Full screen", vec!["F"]),
    ];
    if !MAC { player.push(("Small window", vec!["I"])) }
    // On Linux only the system can do this.
    if cfg!(not(target_os = "linux")) { player.push(("Always on top", vec!["T"])) }
    player.push(("Leave the player", vec!["Esc"]));
    let mut p = Plain::new("Keyboard shortcuts");
    let mut all = vec![("Moving around", round), ("Player", player)];
    if film { all.reverse() }
    for (title, keys) in all {
        p.head(title);
        for (what, keys) in keys { p.line(what, what, &[&keys.join("  or  ")], json!({})) }
    }
    p.done()
}
