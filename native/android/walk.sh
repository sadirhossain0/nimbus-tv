#!/usr/bin/env bash
# Goes through the demo library on a running emulator, and saves pictures.  ./walk.sh APP.apk FOLDER
# On a phone it finds things by the text on them and taps. On Android TV it only presses the remote's keys.
set -euo pipefail
ID=app.nimbus.tv.preview; OUT="$2"; mkdir -p "$OUT"
TV=; IN=phone
if adb shell pm list features | grep "android.software.leanback" >/dev/null; then TV=1; IN=tv; fi
shot() { sleep "${2:-1}"; adb exec-out screencap -p > "$OUT/$IN-$1.png"; }
fail() { shot failed; echo "FAILED: $1"; adb logcat -d -b crash -t 60 || true; exit 1; }
# Where something that starts with this text is, as "x y". "All of it|": nothing after that. With "focused": only if the remote is at it, or at what it's in.
where() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
  adb exec-out cat /sdcard/ui.xml | python3 -c '
import sys, re
import xml.etree.ElementTree as E
try: top = E.fromstring(sys.stdin.read())
except E.ParseError: sys.exit()
want = sys.argv[1]
def look(n, on):
    on = on or n.get("focused") == "true"
    if any((n.get(k) or "") + "|" == want or (n.get(k) or "").startswith(want) for k in ("text", "content-desc")) and (on or len(sys.argv) < 3):
        a, b, c, d = map(int, re.findall(r"\d+", n.get("bounds")))
        print((a + c) // 2, (b + d) // 2); return True
    return any(look(x, on) for x in n)
look(top, False)' "$@"
}
# An emulator that's still busy says its own launcher isn't responding, over whatever is open. That isn't this app: it's told to wait.
busy() { if adb exec-out cat /sdcard/ui.xml | grep "Pixel Launcher isn" >/dev/null; then local P; P=$(where "Wait"); [ -z "$P" ] || adb shell input tap $P; fi; }
see() { for _ in $(seq 20); do P=$(where "$1"); [ -n "$P" ] && return; busy; sleep 1; done; fail "no \"$1\" on the screen"; }
# The remote is at this.
on() { for _ in $(seq 10); do [ -n "$(where "$1" focused)" ] && return; sleep 1; done; fail "the remote isn't at \"$1\""; }
# A picture with a finger on the middle of the player's bar.
# The player's buttons go away by themselves: a tap brings them back.
bar() { for _ in $(seq 8); do P=$(where "Position"); [ -n "$P" ] && return; adb shell input tap 300 150; sleep 1; done; fail "the player's bar doesn't come up"; }
peek() { bar; adb shell input motionevent DOWN $P; sleep 2; shot 18f-peek 0; adb shell input motionevent UP $P; sleep 1; }
tap() { see "$1"; adb shell input tap $P; sleep 1; }
# The lowest one that says exactly this: a page's own name can be the same as a line on it.
tap_last() { see "$1|"; P=$(adb exec-out cat /sdcard/ui.xml | grep -o "text=\"$1\"[^>]*bounds=\"[^\"]*\"" | tail -1 | grep -o 'bounds=.*' | grep -o '[0-9]*' | tr '\n' ' ' | awk '{ print int(($1 + $3) / 2), int(($2 + $4) / 2) }'); adb shell input tap $P; sleep 1; }
# One of the player's own buttons.
hit() { for _ in $(seq 8); do P=$(where "$1"); [ -n "$P" ] && { adb shell input tap $P; sleep 1; return; }; adb shell input tap 300 150; sleep 1; done; fail "no \"$1\" on the player"; }
# Something in a menu of the player, whose buttons go away by themselves. On a low phone a long menu is scrolled.
menu() { for _ in $(seq 8); do P=$(where "$1"); if [ -z "$P" ]; then adb shell input tap 300 150; else adb shell input tap $P; sleep 1; [ -n "$(where "$2")" ] && return; adb shell input swipe ${P% *} 200 ${P% *} 60 300; sleep 1; [ -n "$(where "$2")" ] && return; fi; done; fail "no \"$2\" in the menu \"$1\""; }
# The same, further down a page.
down() { for _ in $(seq 8); do P=$(where "$1"); [ -n "$P" ] && break; adb shell input swipe 150 480 150 280 400; sleep 1; done; tap "$1"; }
# Further down until it's there, without touching it.
seek() { for _ in $(seq 8); do [ -n "$(where "$1")" ] && return; adb shell input swipe 150 480 150 280 400; sleep 1; done; fail "no \"$1\" further down"; }
# To the right in the row this is in, until the other one's there.
aside() { see "$1"; local Y=${P#* }; for _ in $(seq 6); do [ -n "$(where "$2")" ] && return; adb shell input swipe 250 "$Y" 90 "$Y" 300; sleep 1; done; fail "no \"$2\" beside \"$1\""; }
# Back up to the start of a page that stays where it was scrolled to.
up() { for _ in $(seq 14); do [ -n "$(where "$1")" ] && return; busy; adb shell input swipe 150 200 150 540 200; sleep 0.5; done; fail "no \"$1\" at the top of the page"; }
# Further down with the remote, until it's at this.
downto() { for _ in $(seq 40); do [ -n "$(where "$1" focused)" ] && return; adb shell input keyevent DPAD_DOWN; done; fail "the remote never got to \"$1\""; }
# What a phone used as the remote sends. It starts from the page with its address.
phone() { local A; A=$(adb exec-out cat /sdcard/ui.xml | grep -o 'http://[0-9.]*:[0-9]*/[A-Za-z0-9_-]*' | head -1); [ -n "$A" ] || fail "there's no address for the phone"; adb forward tcp:18679 "tcp:$(echo "$A" | cut -d: -f3 | cut -d/ -f1)" >/dev/null; PHONE="http://127.0.0.1:18679/${A##*/}/cmd"; }
send() { curl -sf --max-time 10 -d "$1" "$PHONE" >/dev/null || fail "the phone isn't heard"; sleep 1; }
key() { for K in "$@"; do adb shell input keyevent "$K"; sleep 0.6; done; }
# The same, and says where the remote is after each: it went somewhere else here before.
told() { for K in "$@"; do key "$K"; adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true; echo "$K: $(adb exec-out cat /sdcard/ui.xml | grep -o '<node[^>]*focused="true"[^>]*>' | grep -o 'content-desc="[^"]*"\|bounds="[^"]*"' | tr '\n' ' ')"; done; }
type() { adb shell input text "$1"; }
# Types this in the field called that, and goes on. If the launcher's message came up meanwhile, it got the keys instead of the
# field: then, and only then, it's typed again.
enter() {
  local DELS; DELS=$(printf 'DEL %.0s' $(seq ${#2}))
  for _ in 1 2 3; do
    tap "$1"; type "$2"; key ENTER
    [ -n "$(where "$3")" ] && return
    adb exec-out cat /sdcard/ui.xml | grep "Pixel Launcher isn" >/dev/null || return 0
    echo "The launcher's message was in the way of \"$1\""; busy; sleep 1
    [ -n "$(where "$3")" ] && return
    tap "$1"; adb shell input keyevent $DELS
  done
}

adb install -r "$1" >/dev/null
adb logcat -c || true
said() { for _ in $(seq 90); do adb logcat -d -s nimbus | grep "$1" >/dev/null && return; sleep 1; done; fail "it never said \"$1\""; }
start() { adb shell am start -n "$ID/app.nimbus.cloud.MainActivity" "$@" >/dev/null; sleep 1; }
# A film Android can't show by itself: the app's own player does.
light() { ffmpeg -v error -i "$1" -vf scale=1:1:flags=area -frames:v 1 -f rawvideo -pix_fmt gray - | od -An -tu1 | tr -d ' '; }
odd() {
  adb exec-in run-as "$ID" sh -c 'cat > odd.mkv' < "$(dirname "$0")/odd.mkv"
  start --es film "file:///data/data/$ID/odd.mkv"; start --es open "play:series:s:northbound"; said "The app's own player: here"
  start --es film "''"
  # Its picture is full of colours: a dark screen means that it isn't there.
  for _ in 1 2 3 4 5 6; do sleep 4; shot "$1" 0; L=$(light "$OUT/$IN-$1.png"); [ "${L:-0}" -gt 40 ] && break; done
  echo "The film's picture, 0 is black: $L"; adb logcat -d -s nimbus VLC libvlc AndroidRuntime | tail -25 | cut -c1-240
  [ -z "$(where "This device can")" ] || fail "its own player can't, either"
}
adb shell am start -W -n "$ID/app.nimbus.cloud.MainActivity" --ez demo true
if [ -n "$TV" ]; then
  # Straight to the code to scan; from there it's typed, as the demo has nobody to scan it.
  see "Sign in with your phone"; see "QR code"; shot 1-qr
  key DPAD_DOWN; on "Use a phone number"; key DPAD_CENTER; see "Sign in to Nimbus TV"
  type "+15550100"; key ENTER; see "Enter the code"; sleep 1; type 12345; key ENTER
  see "Who's watching?"; sleep 1; shot 2-who; key DPAD_CENTER
  # Home: it starts at Play, down goes to the cards, and back up again.
  on "Play"; shot 3-home 3
  key DPAD_DOWN; shot 4-row; key DPAD_RIGHT DPAD_RIGHT DPAD_DOWN DPAD_DOWN; shot 5-rows
  told DPAD_UP DPAD_UP DPAD_UP DPAD_UP DPAD_UP DPAD_LEFT DPAD_LEFT DPAD_LEFT DPAD_LEFT DPAD_LEFT DPAD_LEFT DPAD_LEFT; on "Home"; shot 6-bar
  key DPAD_RIGHT DPAD_CENTER; see "Newest first"; shot 7-movies 2
  # The first film: its page, playing, jumping, and back to where the remote was.
  key DPAD_DOWN DPAD_DOWN DPAD_DOWN; shot 8-card; key DPAD_CENTER; see "Add to My List"; on "Play"; shot 9-title 2
  # Stopped, its bars stay: a slow emulator takes longer to look than they do to go.
  key DPAD_CENTER; see "Position"; key DPAD_CENTER; see "Play"; on "Position"; shot 10-film
  key DPAD_RIGHT DPAD_RIGHT DPAD_RIGHT; sleep 1; shot 11-jumped
  key DPAD_DOWN; shot 12-buttons; key BACK; see "Start over"; shot 13-place-kept 2
  key BACK; see "Newest first"; shot 14-back-at-card
  # What a long press offers.
  adb shell input keyevent --longpress DPAD_CENTER; see "Add to My List"; shot 15-long-press; key BACK
  key BACK; see "Play"; shot 16-home-again
  # The look with the places beside the pages.
  key DPAD_UP DPAD_UP DPAD_UP; on "Home"; key DPAD_RIGHT DPAD_RIGHT DPAD_RIGHT DPAD_RIGHT DPAD_RIGHT DPAD_RIGHT DPAD_RIGHT DPAD_CENTER; see "Appearance"; key DPAD_CENTER; see "Sidebar"; key DPAD_DOWN DPAD_DOWN DPAD_CENTER; see "SOURCES"; shot 17-sidebar
  # A phone as the remote, steering it from there.
  downto "Phone remote"; key DPAD_CENTER; see "Steer Nimbus TV"; downto "Phone remote"; key DPAD_CENTER; see "http://"; shot 17b-remote
  phone; send '{"t":"home"}'; see "Continue watching"; send '{"t":"text","v":"glass harbor"}'; see "Movies & shows"; shot 17c-typed
  # It starts at what was found; the phone's arrows go to the places beside it and back.
  on "Glass Harbor"; send '{"t":"key","k":"ArrowLeft"}'; sleep 1; [ -z "$(where "Glass Harbor" focused)" ] || fail "the phone's arrows don't move anything"; send '{"t":"key","k":"ArrowRight"}'; on "Glass Harbor"
  send '{"t":"key","k":"Enter"}'; see "Add to My List"; shot 17d-steered; send '{"t":"key","k":"Escape"}'; see "Movies & shows"; send '{"t":"home"}'; see "Continue watching"
  see "Continue watching"; shot 18-sidebar-home 2
  # On the TV's own home screen, and what's chosen there; a film the TV can't show by itself; the remote's search key.
  said "Play next has [1-9]"; odd 19-odd; key BACK; see "Continue watching"
  key SEARCH; sleep 2; key BACK; see "Movies, shows, episodes"; shot 20-search-key
else
  see "Sign in to Nimbus TV"; shot 1-sign-in
  tap "Use a QR code"; see "QR code"; shot 1b-qr; tap "Use a phone number"
  enter "Phone number" "+15550100" "Enter the code"
  see "Enter the code"; sleep 1; enter "Code" 9 "That code isn"; see "That code isn"; shot 2-wrong-code; tap "OK"
  tap "Code"; key DEL DEL; enter "Code" 12345 "Who's watching?"
  see "Who's watching?"; shot 3-who; tap "Alex|"
  see "My List"; shot 4-home 3
  adb shell input swipe 150 500 150 100 500; shot 5-rows 2; adb shell input swipe 150 500 150 60 300; shot 6-further 2
  tap "Movies|"; see "Newest first"; shot 7-movies 2
  tap "Filters|"; see "Watched"; shot 8-filters; tap "Unwatched|"; tap "Done|"; see "Filters (1)"; shot 9-filtered 2
  tap "Search|"; sleep 1; type harbor; see "Movies & shows"; key BACK; shot 10-found 2
  tap "Glass Harbor"; see "More info"; shot 10b-peek 2; tap "More info|"; see "Download"; shot 11-title 2
  tap "Add to My List"; see "Take off My List"; tap "Resume|"; see "Back 10 seconds"; shot 12-film 3
  sleep 6; key BACK; see "Start over"; shot 13-back
  # Kept on this phone, and the page with what's here.
  tap "Download|"; see "Downloaded"; shot 13b-kept; key BACK; see "Movies & shows"; key BACK; see "Newest first"; tap "Downloads|"; see "How it downloads"; shot 13c-downloads 2; key BACK; see "Newest first"
  # The quick look plays it by itself, and leaves the page as it was.
  # (From My List: the movies are still filtered to what isn't started.)
  tap "My List|"; down "Glass Harbor"; tap "Resume|"; see "Back 10 seconds"; key BACK; see "Glass Harbor"
  tap "Shows|"; see "TV Series"; tap "Harbor Lights"; tap "Episodes & info"; see "Up next"; shot 14-show 2
  adb shell input swipe 150 500 150 150 500; shot 15-episodes 2
  # An intro is skipped, and the sleep timer is on.
  key BACK; see "TV Series"; down "Northbound"; tap "Episodes & info"; tap "Play|"; tap "On 10 seconds"; tap "On 10 seconds"; see "Skip intro"; shot 26-skip-intro; tap "Skip intro"; sleep 1; adb shell input tap 300 150
  menu "Subtitles" "Find subtitles online"; tap "Find subtitles online"; see "Made for this file"; shot 26a-subtitles; adb shell input swipe 480 280 480 120 400; sleep 1; tap "Use"; see "Found online"
  menu "Sound" "Clear voices"; shot 26b-night; tap "Night mode: loud scenes quieter"; sleep 1
  menu "Sleep timer" "End of episode"; shot 27-sleep; tap "End of episode"; see "At the end"; key BACK; see "Resume S1:E1"
  # Watching together: a made-up friend comes in, pauses and plays, and the film follows.
  tap "Movies|"; see "Newest first"; down "Glass Harbor"; tap "More info|"; see "Download"; P=$(where "Resume"); [ -n "$P" ] || P=$(where "Play|"); adb shell input tap $P; see "Position"; menu "Watch together" "Start a watch party"; shot 28-party; tap "Start a watch party"; see "Copy link"; shot 28b-link 1
  see "You and Sam"; sleep 7; shot 28c-paused 0; sleep 7; tap "Close"; shot 28d-goes-on 0; key BACK; see "Watch party: Glass Harbor"; shot 28e-bar; tap "End the party"; tap "End|"; sleep 2; shot 28f-ended; key BACK
  tap "Settings|"; up "Appearance"; shot 16-settings
  # Sharing: a section for a friend, and the friend's library here.
  down "Share your library|"; see "New share"; tap "New share"; see "Whole sections"; tap "Anime"; sleep 1; shot 28g-choosing; down "Share|"; see "Copy link"; shot 28h-invite; key BACK; see "2 titles · Up to date"; shot 28i-shared; key BACK; up "Appearance"
  down "Shared with you|"; see "Nothing yet"; tap "Join with a link"; tap "https"; type "https://t.me/+samlibrary"; tap "Join|"; see "Shared by Sam"; shot 28j-with-you; tap "See its titles"; see "The Paper Lighthouse"; tap "The Paper Lighthouse"; tap "More info|"; see "From Sam"; shot 28k-from-sam 2
  key BACK; see "Cloud Ferry"; key BACK; see "Shared by Sam"; key BACK; up "Appearance"
  # Another phone as the remote for this one.
  down "Phone remote|"; see "Steer Nimbus TV"; tap_last "Phone remote"; see "Scan this with"; shot 16b-remote; seek "http://"
  phone; send '{"t":"home"}'; see "More info"; send '{"t":"text","v":"glass harbor"}'; see "Movies & shows"; shot 16c-typed; tap "Settings|"; up "Appearance"
  # Friends send videos through a bot; how the library is; the settings kept in Telegram; this version, and a report.
  down "Upload links|"; see "Connect a bot"; tap "Connect a bot"; tap "Token"; type "123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw8"; tap "Connect|"; see "@my_uploads_bot"; shot 28l-bot; tap "Make a link"; see "Where should"; shot 28m-new; down "Make link|"; see "Copy link"; shot 28n-link; key BACK; key BACK; up "Appearance"
  down "Library health|"; see "Connected to Telegram"; shot 28o-health; key BACK; up "Appearance"
  down "Versions|"; see "Plays on this device"; shot 28ob-versions; key BACK; up "Appearance"
  down "Downloader bot|"; see "Let a bot post"; shot 28oc-downloader; key BACK; up "Appearance"
  down "Backup and restore|"; see "Back up to Telegram"; tap "Back up to Telegram"; see "Kept in Telegram"; shot 28p-backup; key BACK; up "Appearance"
  down "About|"; see "Check for a new version"; tap "Check for a new version"; see "Nimbus TV 99.1.0 is out"; shot 28q-about; tap "Report a problem"; see "Open on GitHub"; shot 28r-report; key BACK; key BACK; up "Appearance"
  # A download is sorted, a channel made and played, the year looked at, and a profile changed.
  down "Sort downloads|"; see "Waiting for a look"; shot 17-sort 2; down "File it in Movies"; adb shell input swipe 150 200 150 500 400; see "Filed 1 of 1"; shot 18-sorted; key BACK
  # An episode from this phone, and its pictures.
  down "Add movies & shows|"; see "Choose videos"; shot 18b-add; adb shell am start -n "$ID/app.nimbus.cloud.MainActivity" --ez try true >/dev/null; see "Add 1 video"; shot 18c-picked; tap "Add 1 video"; said "Its pictures are there"; shot 18d-added
  key BACK; tap "Shows|"; tap "Paper Lanterns"; tap "Episodes & info"; see "1. The Long Way"; shot 18e-title 2; tap "Play|"; see "Back 10 seconds"; sleep 2
  # Its small pictures, over the bar: they show while a finger is on it.
  peek; key BACK; see "1. The Long Way"; key BACK; tap "Settings|"; up "Appearance"
  # What's in Telegram already: from Nimbus, and what's ticked can be copied.
  down "Add movies & shows|"; see "Choose videos"; tap "From Telegram"; see "Nimbus Cloud"; shot 18g-from; tap "Choose videos"; see "Select all"; down "Winter.Harbor"; see "Copy 1 video"; shot 18h-nimbus
  key BACK; see "Add from Telegram"; key BACK; see "From Telegram"; key BACK; up "Appearance"
  down "Channels|"; tap "New channel"; tap "Fern & Frost"; tap "Moon Courier"; shot 19-new-channel; tap "Save|"; see "Fern & Frost & Moon Courier"; shot 20-channels; tap "Play|"; see "Back 10 seconds"; shot 21-on-air 3; sleep 6; key BACK; see "New channel"; key BACK
  down "Your year|"; see "Month by month"; shot 22-year 2; key BACK
  down "Profiles|"; see "Everyone has their own"; shot 23-profiles; tap "Edit|"; seek "PIN lock"; shot 24-profile; down "Save|"; seek "Add a profile"
  # A film this phone can't show by itself, its other language, and a TV to play it on.
  key BACK; odd 24b-odd; menu "Sound" "French"; shot 24c-odd-sound 0; tap "French"; sleep 1
  menu "Play on a TV" "Looking for Chrome"; shot 24d-on-a-tv 0; tap "Close|"; hit "Small window"; sleep 2; shot 24d-small; start; bar; key BACK; up "Appearance"
  # A search from another app, and an account with nothing in Nimbus TV yet.
  start -a android.intent.action.SEARCH --es query "'glass harbor'"; see "Movies & shows"; shot 24e-asked; key BACK; up "Appearance"
  start --ez empty true; tap_last "Home"; seek "We found"; shot 24f-empty; start --ez empty false; tap "Settings|"; up "Appearance"
  tap "How Home looks"; tap "Category pills"; up "Appearance"; key BACK; tap_last "Home"; seek "All|"; aside "All|" "Unwatched"; shot 25-pills
  tap "Profile, "; tap "Switch profile"; see "Who's watching?"; shot 30-switch
fi
[ -z "$(adb logcat -d -b crash)" ] || fail "it crashed"
echo "$IN: every screen was shown"
