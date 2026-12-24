# Nimbus TV as native apps

The same apps written for each system: Kotlin (Android and Android TV), Swift (Mac), C# (Windows) and Rust with GTK (Linux). LG TVs and the website stay web apps. The current apps stay until a native one does the same things and keeps your data.

They share one engine:

- `nimbus/native/core`: everything all Nimbus apps have in common (signing in to Telegram, the file list, playing, offline copies…).
- `native/core`: what Nimbus TV adds (movies and shows, watch progress, search, sorting downloads, TMDB).

## The same answers

Watch progress, My List and more are kept under ids made from file names. If a native app read a name differently, those would seem lost. So `native/same/make.ts` runs the web app's own code on many names and made-up libraries and writes the answers to `core/tests/same.json`, and `core/tests/same.rs` compares. After changing one of those rules in `src/`:

```
node native/same/make.mjs
cd native/core && cargo test
```

## What's there

- [x] Reading names, the library, versions, continue watching
- [x] Home's rows, filters, search, "More like this", new and missing episodes, kids' ratings
- [x] My List, channels, watch time, sorting downloads (the rules)
- [x] TMDB, profiles, and saving all of it to Telegram
- [x] Every screen's contents, sorting downloads, kids' profiles, channels: `core/tests/live.rs` goes through an evening with them on a made-up account
- [x] `linux`, `windows`, `mac` and `android` (phones and Android TV): signing in, who's watching, Home, titles, search, lists with filters, playing with subtitles, and keeping your place
- [x] In the four apps: sorting downloads, channels, your year, editing profiles, finding the right info, the TMDB key
- [x] In the four apps: Home's four looks, skipping intros and credits (found by comparing episodes, or marked by hand), the sleep timer, "Are you still watching?" and "Did you doze off?", night mode and clear voices, how subtitles look and their timing, and the languages picked for each show
- [x] In the apps: adding videos from the device, with previews and subtitles
- [x] In the apps: adding what's in Telegram already (Nimbus, chats), small pictures while seeking, Trakt, subtitles from OpenSubtitles
- [x] In the apps: downloads for watching without internet, a phone as the remote (scan the code, nothing to install)
- [x] Watching together: a small Telegram group keeps everyone's film in step, with people on the web app too
- [x] Sharing a library: sections or single titles for friends, by an invite link, and friends' libraries in yours
- [x] In the apps: upload links for friends, the settings' backup, library health, what's new and new versions, reporting a problem
- [x] In the apps: a small window, play keys and what the system shows about the film, and on computers a page of keyboard shortcuts
- [x] On Android: voice search, playing on a Chromecast, "Play next" on the TV's own home screen, and a second player for films the phone can't play
- [x] An empty library offers what's in Telegram already
- [x] In the apps: every copy that's here twice, and a downloader bot

## Taking over from the current app

As in Nimbus (`nimbus/native/README.md`), a native release build starts with the sign-in and settings of the app it replaces. What only Nimbus TV has goes along in the same note: `src/carry.ts` writes it, `core/src/carry.rs` puts it where this app keeps each. That's watch progress and watch time for each profile, marks not in Telegram yet, channels, recent searches, what's hidden from Continue watching, languages and subtitle looks, own keys, Trakt, the phone remote's code and shared libraries.

Downloaded videos can't come along: they're in the web page's own storage. They wait in the download list, paused, so gigabytes aren't fetched again unasked. A Trakt sign-in made with someone's own Trakt number is left out, as this app only has the built-in one.

