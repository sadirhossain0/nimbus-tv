#!/usr/bin/env bash
# Goes through the demo account with a real keyboard and mouse on a virtual screen, and saves pictures.
#   cargo build --features demo && ./walk.sh target/debug/nimbus-tv-linux FOLDER
# Needs xvfb, xdotool, imagemagick and dbus. The window's title says where it is.
set -euo pipefail
if [ -z "${WALKING:-}" ]; then
  ALL=(); for PART in 1 2 3 4 5 6 7 8; do PART=$PART WALKING=1 xvfb-run -a -s "-screen 0 1280x720x24" dbus-run-session bash "$0" "$@" & ALL+=($!); sleep 1.5; done
  for P in "${ALL[@]}"; do wait "$P" || BAD=1; done; exit ${BAD:-0}
fi
mkdir -p "$2"; OUT="$(cd "$2" && pwd)"; HOME_DIR=$(mktemp -d)
export GSK_RENDERER=cairo XDG_CACHE_HOME="$HOME_DIR/cache" XDG_CONFIG_HOME="$HOME_DIR/config"
# An account with nothing in Nimbus TV yet.
[ $PART = 8 ] && export NIMBUS_EMPTY=1
"$1" --demo > "$OUT/log-$PART.txt" 2>&1 & APP=$!
trap 'kill $APP 2>/dev/null || true; rm -rf "$HOME_DIR"' EXIT
shot() { sleep "${2:-1.5}"; import -window root "$OUT/$1.png"; }
fail() { shot "failed-$PART" 0; echo "FAILED: $1"; cat "$OUT/log-$PART.txt"; exit 1; }
at() { for _ in $(seq 60); do xdotool search --onlyvisible --name "^$1" >/dev/null 2>&1 && return; kill -0 $APP || fail "it stopped before \"$1\""; sleep 0.25; done; fail "never got to \"$1\""; }
key() { xdotool key "$@"; sleep 0.7; }
click() { xdotool mousemove "$1" "$2" click "${3:-1}"; sleep 0.7; }
at "Nimbus TV"; W=$(xdotool search --onlyvisible --name "^Nimbus TV" | head -1)
xdotool windowmove "$W" 0 0 windowsize "$W" 1280 720; sleep 1; xdotool windowfocus "$W"
[ $PART = 1 ] && shot 1-sign-in
xdotool type "+1 555 0100"; key Return; sleep 1; [ $PART = 1 ] && shot 2-code
xdotool type "12345"; key Return; sleep 2; [ $PART = 1 ] && shot 3-who
key Return; sleep 3
if [ $PART = 1 ]; then
# Home from top to bottom, then every list.
shot 4-home; xdotool mousemove 640 500; for _ in $(seq 9); do xdotool click 5; done; shot 5-rows; for _ in $(seq 30); do xdotool click 5; done; shot 6-end
key ctrl+2; at "Movies"; shot 7-movies; click 1220 97; shot 8-filters; key Escape
key ctrl+3; at "TV Series"; shot 9-shows; key ctrl+5; at "My List"; shot 10-my-list
key ctrl+f; at "Search"; shot 11-search; xdotool type "harbor"; shot 12-found 2.5; key Escape
click 1070 35; at "Settings"; shot 13-settings
elif [ $PART = 2 ]; then
# The next episode plays, jumps, stops; the place is kept, and it goes on from there.
key Return; at "Harbor Lights"; shot 20-episode 4; key space; key Right Right Right; shot 21-jumped; key space; sleep 6; key Escape; at "Home"; shot 22-back
grep -rlE '"t":(2[5-9]|[3-5][0-9])' "$HOME_DIR" | grep -q nimbustv-watch || fail "the place wasn't kept"
key ctrl+2; at "Movies"; key Return; at "Glass Harbor"; shot 23-title 3; key Return; shot 24-subtitles 5
# Subtitles from elsewhere, for this film.
xdotool mousemove 640 400; sleep 1; click 1020 674; shot 24b-menu; key Up Return; shot 24c-online 3; key Escape; shot 24d-closed 1
# In a small window of its own while the pages go on, and stopped from outside the app like a play key does.
asks() { gdbus call --session -d org.mpris.MediaPlayer2.app.nimbus.tv.Preview -o /org/mpris/MediaPlayer2 -m "$@"; }
key i; at "Glass Harbor"; xdotool windowfocus "$W"; sleep 0.5; key ctrl+2; at "Movies"; shot 25-small; asks org.freedesktop.DBus.Properties.GetAll org.mpris.MediaPlayer2.Player > "$OUT/outside.txt"
grep "'Playing'" "$OUT/outside.txt" | grep "Glass Harbor" | grep artUrl >/dev/null || fail "the computer isn't told what's playing"
asks org.mpris.MediaPlayer2.Player.Pause; sleep 1; asks org.freedesktop.DBus.Properties.Get org.mpris.MediaPlayer2.Player PlaybackStatus | grep Paused >/dev/null || fail "a play key doesn't stop it"
S2=$(for w in $(xdotool search --onlyvisible --name "^Glass Harbor"); do echo $w; done | tail -1); xdotool windowfocus "$S2"; xdotool mousemove --window "$S2" 100 100; shot 25b-buttons 1; key i; xdotool windowfocus "$W"; shot 25c-big 1
key question; shot 25d-keys 2; key Escape
key Escape; at "Movies"; shot 26-title-again
# An intro is skipped, the next one is on offer and starts by itself, and closing keeps the place in that one.
key ctrl+f; at "Search"; sleep 1; xdotool type "northbound"; sleep 2; key Down Return; at "Northbound"; sleep 1; key Return; sleep 4; key Right Right; shot 27-skip-intro 1; key Return; shot 28-skipped 1
for _ in $(seq 37); do xdotool key Right; sleep 0.2; done; shot 29-next 2; sleep 10; key space; shot 29b-goes-on 1; key Escape; at "Northbound"; shot 29c-watched 2
elif [ $PART = 5 ]; then
# A film and an episode are kept on this computer, and the page with what's here.
key ctrl+2; at "Movies"; key Return; at "Glass Harbor"; sleep 2; key Right Right Right Right Return; sleep 3; shot 51-kept
key ctrl+3; at "TV Series"; key Return; at "Harbor Lights"; sleep 2; key Down Down Right Return; sleep 3; shot 52-episode
key ctrl+6; at "Downloads"; sleep 1; shot 53-downloads; for _ in $(seq 20); do xdotool click 5; done; shot 54-how
# A phone as the remote, steering it from there: searching, playing, and back Home.
key ctrl+comma; at "Settings"; sleep 1; for _ in $(seq 18); do key Down; done; key Return; at "Phone remote"; sleep 1; key Return; sleep 1; shot 55-remote
FILE=$(grep -rl '"token"' "$HOME_DIR/config" | head -1); [ -n "$FILE" ] || fail "the remote isn't on"
PHONE="http://127.0.0.1:$(sed 's/.*"port":\([0-9]*\).*/\1/' "$FILE")/$(sed 's/.*"token":"\([^"]*\)".*/\1/' "$FILE")"
curl -sN "$PHONE/events" > "$OUT/told-$PART.txt" & sleep 1; send() { curl -sf -d "$1" "$PHONE/cmd" || fail "the phone isn't heard"; sleep 0.7; }
shot 56-phone-there; send '{"t":"home"}'; at "Home"; sleep 1; send '{"t":"text","v":"glass"}'; at "Search"; sleep 1; send '{"t":"text","v":"glass harbor"}'; sleep 1; shot 57-typed 1
send '{"t":"key","k":"ArrowDown"}'; send '{"t":"key","k":"Enter"}'; at "Glass Harbor"; sleep 2; send '{"t":"key","k":"Enter"}'; sleep 5; send '{"t":"play"}'; shot 58-steered 1
grep '"title":"Glass Harbor"' "$OUT/told-$PART.txt" >/dev/null || fail "the phone isn't told what's playing"
send '{"t":"key","k":"Escape"}'; at "Glass Harbor"; send '{"t":"home"}'; at "Home"
elif [ $PART = 6 ]; then
# Watching together: started from a film's page; a made-up friend comes in, pauses and plays, and the film follows.
key ctrl+2; at "Movies"; key Return; at "Glass Harbor"; sleep 1; key Return; sleep 4; shot 60-alone 0; xdotool mousemove 640 400; sleep 0.5; click 1136 682; shot 60b-menu 1; key Escape
# The buttons are still there after a menu closes, or a click brings them back.
sleep 1.5; click 1136 682; key Up Return; shot 61-start 2; key Tab Return; shot 62-link 2; sleep 4; shot 63-together 0; sleep 8; shot 64-paused 0; sleep 6; key Escape; shot 65-goes-on 0; key space; shot 65b-stopped 1; key Escape; at "Glass Harbor"; shot 66-bar 2
key ctrl+comma; at "Settings"; sleep 1; for _ in $(seq 14); do key Down; done; shot 67-settings; key Return; at "Watch together"; shot 68-page 2; [ -n "$(find "$HOME_DIR" -name "nimbustv-party.json")" ] || fail "the party is gone"; key Tab Tab Return; sleep 1; click 714 411; sleep 1; shot 69-ended 2; [ -z "$(find "$HOME_DIR" -name "nimbustv-party.json")" ] || fail "the party goes on"
# Sharing: a section and a film for a friend, and the friend's library here.
key Escape; at "Settings"; sleep 1; key Down Return; at "Share your library"; sleep 1; key Return; at "New share"; sleep 1; shot 70-new-share 1
key Tab Tab Tab space; sleep 1; key Down Down Down space; sleep 1; key Up Return; shot 71-invite 3; key Escape; at "Share your library"; shot 71b-shared 3
key Escape; at "Settings"; key slash; at "Search"; key ctrl+comma; at "Settings"; sleep 1; for _ in $(seq 15); do key Down; done; key Return; at "Share your library"; sleep 1
key Escape; at "Settings"; sleep 1; key Down Return; at "Shared with you"; sleep 1; key Return; sleep 1; shot 72-link 0; xdotool type "https://t.me/+samlibrary"; key Return; shot 73-with-you 2
elif [ $PART = 7 ]; then
# Friends send videos through a bot; how the library is; the settings kept in Telegram; this version, and a report.
row() { key ctrl+comma; at "Settings"; sleep 1; for _ in $(seq "$1"); do key Down; done; key Return; at "$2"; sleep 1; }
row 17 "Upload links"; shot 80-bot 0; key Return; sleep 1; xdotool type "123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw8"; key Return; sleep 2; shot 81-connected 0; key Tab Tab Return; at "Make an upload link"; sleep 1; shot 82-new 0
for _ in $(seq 8); do key Tab; done; key Return; shot 83-link 1; sleep 3; shot 84-arrived 0
row 20 "Library health"; shot 85-health 0
row 21 "Versions"; shot 85b-versions 0; row 22 "Downloader bot"; shot 85c-downloader 0
row 23 "Backup and restore"; shot 86-backup 0; key Return; sleep 2; shot 87-backed-up 0
row 25 "About"; shot 88-about 0; key Return; sleep 3; shot 89-new-version 0; key Tab Return; at "Report a problem"; sleep 1; shot 90-report 0
# The new version is fetched, and "Restart" opens Nimbus TV again.
key Escape; at "About"; sleep 1; click 99 400; shot 91a-getting 0; sleep 4.5; shot 91b-ready 0; click 99 478; sleep 3
kill -0 $APP 2>/dev/null && fail "it didn't restart"
# This part's own: the others run the same program.
APP=""; for P in $(pgrep -u "$(id -u)" -f -- "$(basename "$1") --demo"); do tr '\0' '\n' 2>/dev/null < "/proc/$P/environ" | grep -qxF "XDG_CONFIG_HOME=$XDG_CONFIG_HOME" && APP=$P; done
[ -n "$APP" ] || fail "it didn't come back"
at "Nimbus TV"; shot 91c-restarted
elif [ $PART = 8 ]; then
# It offers what's in Telegram already, and copies what stays ticked.
shot 91-looking 0; sleep 3; shot 92-found 0; xdotool mousemove 640 500; for _ in 1 2 3 4 5 6; do xdotool click 5; done; shot 93-ticked
key Tab; key Return; shot 94-importing 0; sleep 6; shot 95-imported 0
elif [ $PART = 4 ]; then
# With only the keyboard: a download is sorted, a channel made and played, a profile changed, and the year looked at.
key Down Return; at "Sort downloads"; sleep 2; shot 40-sort; key Down Down Left Return; shot 41-sorted 3
key ctrl+comma; at "Settings"; sleep 1; key Down Down Down Down Down Return; at "Channels"; sleep 1; key Return; sleep 1; key Tab Tab space; key Down space; shot 42-new-channel; key Down Down Down Down Down Return; shot 43-channels 2
key Up Return; at "F(ern|ox)"; shot 44-on-air 5; key Escape; at "Channels"; key Escape; at "Settings"; sleep 1; key Down Return; at "Profiles"; sleep 1; shot 45-profiles; key Return; shot 46-profile; key Escape; key Escape; at "Settings"
sleep 1; key Down Return; at "Your 2"; shot 47-year 2
# The other looks of Home.
key ctrl+comma; at "Settings"; sleep 1; key Return Down Down Return; key ctrl+1; at "Home"; shot 48-sidebar 2; click 100 380; at "From"; shot 49-source
key ctrl+comma; at "Settings"; sleep 1; key Return Down End Return; key ctrl+1; at "Home"; sleep 2; click 380 477; shot 50-pills 2
key ctrl+2; at "Movies"
else
# A show: another season, one watched by hand; then a person, and somebody else watching.
key ctrl+3; at "TV Series"; key Return; at "Harbor Lights"; shot 30-show 3
xdotool mousemove 640 600; for _ in 1 2 3; do xdotool click 5; done; shot 31-episodes; click 400 640 3; shot 32-marked
for _ in $(seq 20); do xdotool click 5; done; shot 33-cast; key Escape; at "TV Series"
# An episode from this computer, when there's something to make its pictures with.
if [ -n "${NIMBUSTV_PICK:-}" ]; then
  key ctrl+comma; at "Settings"; sleep 1; key Down Down Down Return; at "Add movies"; sleep 1; shot 33b-add; key Down Return; sleep 1; shot 33c-picked; key Return; sleep 2; shot 33d-adding 0
  sleep 12; key ctrl+3; at "TV Series"; sleep 1; key Return; at "Paper Lanterns"; shot 33e-added 2
  # Its small pictures, over the bar.
  key Return; sleep 4; xdotool mousemove 700 632; sleep 0.3; xdotool mousemove 640 634; sleep 1; xdotool mousemove 645 634; sleep 1; shot 33f-peek 0; key Escape; sleep 1
fi
# What's in Telegram already: from Nimbus, and from a chat.
key ctrl+comma; at "Settings"; sleep 1; key Down Down Down Return; at "Add movies"; sleep 1; key Down Tab Return; at "Add from Telegram"; sleep 1; shot 33g-from; key Return; at "Nimbus Cloud"; sleep 1; shot 33h-nimbus
key Down space; sleep 1; key Down space; sleep 1; shot 33i-taken
key Escape; at "Add from"; key Escape; at "Add movies"; key Escape; at "Settings"
# Trakt: a code to type on a phone, then connected.
key Down Down Down Down Down Down Down Down Down Down; sleep 1; shot 33j-more; key Return; at "Trakt"; sleep 1; key Return; sleep 2; shot 33k-code; sleep 5; shot 33l-connected; key Escape; at "Settings"
key ctrl+1; at "Home"; sleep 1; key End; sleep 1; shot 33m-watchlist
key ctrl+3; at "TV Series"; click 1127 35; click 1040 86; sleep 1; shot 34-who; key Right Right Return; shot 35-kids 3; key ctrl+2; at "Movies"; shot 36-kids-movies 2
fi
if grep -iE "panicked|critical" "$OUT/log-$PART.txt"; then fail "it complained"; fi
echo "part $PART done"
