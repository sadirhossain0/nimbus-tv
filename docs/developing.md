# Developing Nimbus TV

## Build and run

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
  layouts.tsx    the layout setting (Top 10, Billboard, Sidebar, Category pills) and its Settings card
  chrome.tsx     the top bar and the sidebar (phones keep the tabs in App.tsx)
  homes.tsx      Home's pieces: Top 10 row, posters, new episodes, sources, pills, My List and source pages
  homeRows.ts    what those rows hold, worked out from the library (tested in tests/homeRows.test.ts)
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

## Publishing a new version

1. Raise `"version"` in `package.json`, write what's new under a `**Nimbus TV <version>**` heading in
   `RELEASE_NOTES.md` (the release text and the app's *What's new* come from it) and commit.
   If anything in `nimbus/desktop/` or the Android app or its icons changed since the last release, raise the native
   level too (`nativeLevel` in `package.json`, `NATIVE_LEVEL` in `main.js` and `MainActivity.java`, all the same).
   Otherwise installed apps fetch only the new screens and never get that change.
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
  - Optional `MAC_CERT_P12` and `MAC_CERT_PASSWORD`: the **same values as in the nimbus
    repository**, your free Mac signing key, so Macs don't ask for the password after each update.
    How to make the key: see *Publishing a new version* in Nimbus's `docs/developing.md`.
- **Pages** (Settings → Pages → Source: “GitHub Actions”) for the web app.
