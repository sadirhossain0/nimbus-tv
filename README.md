# Nimbus TV — your movies and shows, streamed from your Telegram

**Nimbus TV** is a streaming-style app for your own movies, TV series and anime. The videos live
in a private Telegram channel of yours (“Nimbus TV”), so storage is free and unlimited, and
everything plays straight from Telegram. It runs on Android phones, **Android TV**, Windows, Mac,
Linux and in the browser.

It's the sister app of [Nimbus](https://github.com/sadirhossain0/nimbus) (your Telegram as a cloud
drive) and is built on Nimbus's storage engine, which this repository pulls in as a link (see
[How it's linked to Nimbus](#how-its-linked-to-nimbus)).

| Home | Seek preview | Audio & subtitles |
|---|---|---|
| ![](docs/tv-home.png) | ![](docs/tv-preview.png) | ![](docs/tv-tracks.png) |

## Features

- **Library:** Movies, TV Series and Anime. Episodes are grouped into seasons from names like
  `Show.S01E02`, `1x02` or `[Group] Anime - 05`, and from “Season 2” folders.
- **Posters and seek previews** are made from frames of the video when you add it, and in the
  background for videos that arrive another way (the downloader bot, Nimbus, another device).
- **Continue watching:** resumes where you stopped, on any of your devices, and offers the next episode.
- **Movie and show info from TMDB:** posters, backdrops, overview, rating, genres, cast, and
  episode names and pictures. Matches are found automatically; **Find info** on a title fixes a
  wrong one (saved for all your devices). Settings → Movie & show info takes your own TMDB key or turns it off.
- **Player:** ±10 s, preview pictures while seeking, subtitles (separate `.srt`/`.vtt` files, and
  text subtitles inside MKV files), audio-track choice, **speed** (0.5×–2×), **subtitle size, colour
  and background** and **picture in picture** (web and desktop).
- **Each show keeps its languages:** the audio and subtitles you pick for a show (Japanese audio
  with English subtitles for an anime, say) are used for its other episodes on this device; other
  titles start with the last subtitle language you used.
- **Sleep timer** (player panel): 15 minutes to 1½ hours, or the end of the episode or movie. It
  pauses and dims the screen, and carries on into the next episode until it runs out.
- **"Are you still watching?"** after 3 episodes in a row with no one touching the remote, before
  the next one plays by itself. Off in Settings → Skip intro & credits.
- **Subtitles out of sync?** In the player's panel, Earlier and Later move every line by a quarter
  of a second (up to two minutes either way). The fix is remembered for that subtitle file on this
  device; Reset puts it back.
- **Sound** (player panel): **Night mode** makes loud scenes quieter and quiet voices louder, so you
  can keep the volume low; **Clear voices** lifts dialogue over music and effects. Remembered on
  this device. In browsers and the Windows/Mac apps; in the Android app on Android 9 or newer.
- **Skip intro and Skip credits, found by themselves:** from the file's chapters ("Opening",
  "Ending"), by comparing the picture of a show's episodes (the way Plex finds intros), and credits
  on a dark screen for films. The next episode is offered when the credits start, with a 10-second
  countdown. Settings → Skip intro & credits: play the next episode automatically (on), skip intros
  without asking (off), look for intros and credits (on). Missed one? Mark it in the player's
  panel; a mark made on one episode is used for the whole show. Videos added in Nimbus TV are
  checked from the file while they upload; for others (downloader bot, Nimbus, chats) the next
  few episodes of shows you're watching and the first two of new shows stream their first ~10 and
  last ~8 minutes once, in the background. Credits guessed only from a dark screen get a Skip
  credits button but no early countdown (it could be a night scene). Many TV releases have no
  chapters; those rely on comparing episodes, so a show's first episode gets its intro once a
  second one is in.
- **Downloads sorted automatically** into Movies, TV Series and Anime (see Adding videos).
- **Downloads:** keep movies, episodes or whole seasons on the device with their subtitles and
  artwork, and watch without internet (a flight, a trip). The Downloads page shows what's kept and
  how much space it takes.
- **Add from Nimbus:** videos already in Nimbus are copied into Nimbus TV by Telegram, without
  uploading them again, and filed into Movies, TV Series or Anime.
- **Backup & restore** (Settings): your settings, TMDB key, subtitle style, sound and player choice go
  into your Telegram (a small hidden message; the newest 10 are kept) or into a file, and come
  back on a new TV or after reinstalling. Movies, shows and watch progress are already in Telegram.
- **Home layouts** (Settings → Appearance): **Classic** rows; **Spotlight**, a big picture of one
  title with a strip below that follows the remote; **Library**, lists on the left, a poster grid
  and a details pane (sort by added, A–Z or year); and **Tonight**, what to watch next, the rest of
  what you're watching, seasons close to the end and what's new. The choice is part of settings backups.
- **Search everything:** titles by name, year, genre or actor ("comedy 2019", "cillian murphy";
  genres and cast come from TMDB info already loaded), episodes by number or name ("office s2e3",
  "2x03", "ozymandias") that play straight away, and the app itself: settings open on their card
  ("skip intro", "subtitles", "sign out") and shortcuts go there ("sort downloads", "add videos").
  With no words typed, Search offers your library's genres.
- **Cast & crew:** a title's director and writers (a show's creators) and its cast, with their
  roles. Pick a person to see what of theirs is in your library and what else they're known for;
  People also come up in Search ("dicaprio").
- **Collections:** a movie that's part of a series (Batman Begins, The Dark Knight…) shows the
  whole collection in release order on its page, with the ones you have marked; the others show
  what they're about. Movies → Collections lists them, and Home has a row when you have two or more.
- **New & coming up:** when your shows' newest episodes came out and when the next ones air, from
  TMDB: a row on Home, a page (TV Series → New & coming up, or search "coming up"), and a line on
  each show's page ("Next episode: S2:E5 · Friday"). An episode out but not in your library yet is
  pointed out. TMDB gives the latest and the next episode of each show; shows still airing are
  looked up again every day.
- **Versions:** the same movie or episode stored more than once (1080p and 4K, a re-upload) shows
  up once. Each device plays the best copy it can (a TV with the app plays HEVC/4K, a browser the
  H.264 one), or the one you pick on its page ("Play this one here"). Where you are in it is shared
  by all copies, and offline a downloaded copy plays. Remove a copy you don't need from the movie's
  page (the confirmation names the file); Settings → Versions lists them all and removes files
  uploaded twice in one go. Parts (CD1/CD2), samples, extras and cuts of a different length are
  never taken for versions, and neither are films you matched to different TMDB entries.
- **Trakt:** Settings → Trakt connects your trakt.tv account with a short code (or the QR code), so
  no password is typed on the TV. What you watch shows on Trakt as it plays (scrobbling); watched
  marks go both ways (watched on Trakt → ticked here, finished here → added to your Trakt history);
  your Trakt watchlist is a row on Home, and each title's page has a Watchlist button. Sync and the
  watchlist go by TMDB info, so they need TMDB on; scrobbling works without it. Scrobbling and
  history sync can each be switched off, and Disconnect signs the app out of Trakt.
- **The gist first, like Netflix:** on a phone or tablet, tapping a poster slides up a sheet with
  its picture, what it's about, who's in it, Play and More info; Back closes it. Titles on a
  person's page that aren't in your library show the same on every screen.
- **Remote control:** everything works with a TV remote's arrows, OK and Back.
- **Updates:** checks this repository's releases and offers the new version (Settings → App updates),
  with what's new in every version since yours, so you can update now, later, or skip one. After
  updating, *What's new* shows once; Settings shows it again any time.

## Install

From the [latest release](https://github.com/sadirhossain0/nimbus-tv/releases/latest):

| Device | File |
|---|---|
| Android phone / Android TV | `Nimbus-TV-<version>.apk` |
| Windows | `Nimbus-TV-Setup-<version>.exe` |
| Mac (Apple Silicon / Intel) | `Nimbus-TV-<version>-mac-arm64.dmg` / `…-mac-x64.dmg` |
| Linux (64-bit) | `Nimbus-TV-<version>-linux-amd64.deb` (Ubuntu, Debian…) or `…-linux-x86_64.AppImage` |
| LG TV (webOS), not yet tried on a TV | `Nimbus-TV-<version>.ipk` |
| Browser | https://sadirhossain0.github.io/nimbus-tv/ |

On Android TV, install the APK with a file manager or “Send files to TV”, then find Nimbus TV in
the apps row. On a Mac, the first launch needs right-click → Open (the app isn't notarized).
On Ubuntu 24.04 and later, use the `.deb`: Ubuntu limits the sandbox the AppImage uses, so it may
close at once (or start it with `--no-sandbox`).

### LG TVs (webOS)

The LG package carries the whole app: it doesn't need the Nimbus TV website. A small service
inside the package serves the app on the TV itself (at 127.0.0.1:47917, so video streams the same
way as everywhere else), and the LG remote works (Back, Play, Pause, Stop, fast-forward, rewind; the
Magic Remote pointer too). Back on the first screen asks "Exit Nimbus TV?", as LG asks apps to.
New versions come as a new package (from LG's store once it's there, or installed the same way as
below). Which video formats play depends on the TV's own decoders (newer TVs, webOS 22 and later,
play most files); the built-in video engine of the Android and computer apps can't run on an LG TV.
It hasn't been tried on a real LG TV yet.

**Needs webOS 22 or later** (LG TVs from 2022 on). The app is built for the browser engine those TVs
have (Chromium 87); older TVs (webOS 6 and before, Chromium 79 and older) can't run it.

Coming from the earlier package (which opened the website): sign in once more, since the app now
keeps its data on the TV instead of under the website's address.

LG only lets you install apps outside its store in Developer Mode:
1. On the TV, install **Developer Mode** from the LG Content Store, sign in with a free LG
   developer account (webostv.developer.lge.com), switch Dev Mode on and restart the TV.
2. On a computer on the same network, install **webOS Dev Manager** (a free app) or the
   command-line tools (`npm install -g @webos-tools/cli`), add the TV with the passphrase shown in
   the Developer Mode app, then install `Nimbus-TV-<version>.ipk`
   (`ares-install Nimbus-TV-<version>.ipk`).
3. Developer Mode switches itself off after 50 hours unless you press **Extend** in the Developer
   Mode app; apps installed this way are removed when it does.

Without installing anything, the TV's own web browser can open https://sadirhossain0.github.io/nimbus-tv/.

## Signing in

No typing on a TV remote needed:
- **QR code:** scan it with Telegram on your phone (Settings → Devices → Link Desktop Device).
  The QR code needs a Telegram API ID and hash: the release installers have them built in (if the
  maintainer set the secrets, see below); otherwise you type them once.
- **Continue as …:** in the browser, when Nimbus is signed in on the same site
  (`sadirhossain0.github.io/nimbus/`), one tap approves a separate login for Nimbus TV.
- **Phone number**, like Nimbus.

Nimbus TV keeps its own login, library and offline cache, apart from Nimbus, even on the same site.

## Adding videos

Add → pick Movies / TV Series / Anime → choose the files (subtitle files with the same name come
along). Or **Add from Nimbus**: pick videos from your Nimbus library and Telegram copies them into
the Nimbus TV channel (a copy: they stay in Nimbus). Files over 2 GB are stored by Nimbus in parts
and can't be copied this way; add those from the file.

Videos that arrive another way (the downloader bot's `/Downloads`, or the channel's top folder) are
**sorted automatically** into Movies, TV Series or Anime when the name says clearly what they are:
release details like `WEB-DL`, `BluRay`, `x265` or a leading `[Group]`, not just a resolution (so
“Holiday 2019 1080p.mp4” or “Dad birthday S01E01.mp4” are never taken for a film or a show), plus `S01E02`-style numbering for
an episode (or `[Group] Show - 05` with TMDB) and the year for a film. With TMDB on, TMDB must have
that very name (“Kids” isn't “Kids' Choice Awards”). A new `S01E02` episode of a show you already
have is filed even without release details. Without TMDB, only episodes of a show you already have
are filed (a new show could be a TV series or anime, so it asks once). New episodes
join the show already in the library, whatever its spelling (“The Office US” stays “The Office US”).
Everything else waits in **Sort downloads** (Home, or Settings → Sorting downloads) with its best
guess: File it, Something else…, or Leave it here. Sorted ones can be undone there (the video goes
back and is left alone). Folders you made yourself are never touched. In Settings → Downloader bot, Nimbus TV shows the channel ID for the bot's
`LEECH_CHAT_ID` (with `NIMBUS_FOLDER=Movies`, `TV Series` or `Anime`).

## What plays where

| | MP4 / WebM (H.264, VP9) | MKV (H.264) | HEVC / x265 | Switch audio track |
|---|---|---|---|---|
| Windows / Mac app | ✓ | ✓ | depends on the computer | ✓ |
| Android / Android TV | ✓ | ✓ | if the device decodes HEVC | ✓ (new, being tested) |
| Browser | ✓ | ✓ (Chrome) | rarely | no |

On Android and Android TV, Nimbus TV plays videos with the device's own player (ExoPlayer), which
handles HEVC and MKV files the device can decode and switches audio tracks. Audio tracks the
device can't decode (often AC3, E-AC3 or DTS in movie files) are marked in the menu. If videos
misbehave on a device, Settings → Video player switches back to the web player.

## How it's linked to Nimbus

`nimbus/` is a [git submodule](https://git-scm.com/book/en/v2/Git-Tools-Submodules) pointing at
[sadirhossain0/nimbus](https://github.com/sadirhossain0/nimbus). Nimbus TV uses from it:

- the storage engine (`nimbus/src/core`: Telegram upload/download, streaming, offline, vault),
  imported as `@core/…`, and `nimbus/src/config.ts` (as `@config`);
- the phone-number login screen and the service worker (`nimbus/public/sw.js`);
- the Android shell (`nimbus/android/src`: WebView, Downloads, Share, updates) and the Windows/Mac
  window shell (`nimbus/desktop/main.js`, `preload.js`).

Everything that is Nimbus TV's own lives here: `src/` (screens, player, library model, poster and
seek-preview engine, MKV reader), `android/` (manifest, TV banner, the ExoPlayer video player) and
`desktop/`.

A fix in Nimbus's engine reaches Nimbus TV when you move the link forward:
```bash
git clone --recursive https://github.com/sadirhossain0/nimbus-tv   # or, in an existing clone:
git submodule update --init
npm run update-nimbus          # move nimbus/ to the newest Nimbus main
git commit -am "Update Nimbus engine" && git push
```
The link always points at one exact Nimbus commit, so Nimbus changes never break Nimbus TV until
you choose to update (and test).

## Updates and releases

Nimbus TV checks [this repository's releases](https://github.com/sadirhossain0/nimbus-tv/releases)
when it starts (at most every 12 hours; switch it off in Settings → App updates), and Settings has
a **Check for updates** button. Android downloads the APK and opens the installer; Windows and Mac
download the new installer; the web app reloads into the newest version.

**Publishing a new version:**
1. Raise `"version"` in `package.json`, write what's new under a `**Nimbus TV <version>**` heading in
   `RELEASE_NOTES.md` (the release text and the app's *What's new* come from it) and commit.
2. Push (or merge into `main`).
3. The **Release** workflow builds the Windows, Mac and Linux installers and, if the Android signing
   secrets are set, the APK, and publishes them as release `v<version>`.

**Repository settings (once):**
- **Secrets** (Settings → Secrets and variables → Actions):
  - `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD`: the **same values as in the nimbus
    repository** (Nimbus TV is signed with the Nimbus key). Without them the APK is skipped.
  - Optional `TELEGRAM_API_ID` and `TELEGRAM_API_HASH`: built into the APK and installers, so a TV
    goes straight to the QR code. Anyone with the installer can read them out, so only do this if
    that's fine for you.
  - Optional `TMDB_TOKEN`: a TMDB API key or read access token (themoviedb.org → Settings → API),
    built into the APK and installers so movie info works without setup. Not built into the web
    app; there, Settings → Movie & show info takes a key. Like the Telegram values, it can be read out of
    the installer.
  - Optional `TRAKT_CLIENT_ID`: the Client ID of a Trakt app (trakt.tv → Settings → Your API
    Apps → New application, Redirect URI `urn:ietf:wg:oauth:2.0:oob`). Built into the APK, the
    installers and the web app; without it Settings → Trakt isn't shown. No client secret is
    needed or used. A new Trakt app is limited to a few users until Trakt approves it for wider use.
- **Pages** (Settings → Pages → Source: “GitHub Actions”) for the web app.

## For developers

```bash
git clone --recursive https://github.com/sadirhossain0/nimbus-tv && cd nimbus-tv
npm install
npm run dev            # dev server on http://localhost:5174 (Demo mode needs no Telegram)
npm run build          # production web build in dist/
android/build-apk.sh   # Android / Android TV APK → android/nimbus-tv.apk
cd desktop && npm install && npm start      # Windows/Mac app from source
cd desktop && npm run dist:win              # or dist:mac / dist:linux → desktop/release/
```

The APK needs a JDK (17+) and the Android SDK with `platforms;android-34` and `build-tools;35.0.0`;
the player libraries (Media3 ExoPlayer) are downloaded and checked against `android/libs.txt`. To
sign it locally, copy `nimbus-release.jks` and `keystore.properties` from Nimbus's `android/`
folder into `android/` (they are git-ignored; never commit them).

```
src/
  App.tsx        boot, navigation rail / tabs, background poster and preview work
  screens.tsx    Home, Browse, title page, Settings
  SearchScreen.tsx, search.ts   Search: titles, episodes, people, settings and shortcuts
  PersonScreen.tsx  a person's page: their titles in your library and what else they're known for
  Peek.tsx       the gist sheet: picture, description, cast, Play
  Collections.tsx  film collections: the movie page row, collection pages, Home row
  Upcoming.tsx   New & coming up (page, Home row, a show's next episode); upcoming.ts works out the dates
  layouts.tsx    Home layouts: Spotlight, Library, Tonight, and the Appearance setting
  skips.ts       finding intros and credits: chapters, picture fingerprints, comparing episodes
  autoskips.ts   background fingerprinting and detection
  Player.tsx     player: seek previews, subtitles, audio tracks, next episode
  watchPrefs.ts  languages per show, sleep timer, "Are you still watching?"
  subTiming.ts   subtitles out of sync: moving the lines, remembered per subtitle file
  sound.ts       night mode and clear voices (Web Audio; Android's audio effect in the app)
  nativeMedia.ts bridge to the Android ExoPlayer player
  model.ts       library model: movies, shows, seasons, episodes, continue watching
  parse.ts       names → title, year, season, episode (check: npm run check:names)
  sortGuess.ts   what a download is (name + TMDB) and where it goes
  organize.ts    sorting downloads in the background, Undo, Leave it
  SortScreen.tsx Sort downloads screen, Settings card, Home banner
  engine.ts      posters, backdrops and seek-preview sheets from video frames
  mkv.ts         MKV reader: subtitles, tracks and chapters
  SignIn.tsx     Continue as / QR code / phone sign-in
  spatial.ts     TV remote (arrow key) navigation
android/
  AndroidManifest.xml, res/   app id app.nimbus.tv, Android TV banner
  src/…/NativePlayer.java      ExoPlayer under the WebView
nimbus/          Nimbus (submodule): engine, Android and desktop shells
```
