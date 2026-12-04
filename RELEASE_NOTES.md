**Nimbus TV 1.6.0**
- **Upload links:** friends send you movies and episodes through your own Telegram bot; they only need Telegram. Settings → Upload links → *Make a link* shows the link with a QR code to scan with your phone and pass on. Their videos land in Downloads and are sorted into Movies, TV Series or Anime like your other downloads (or go straight into one of them). Links can end after a day, a week or a month, or be turned off. A bot connected in Nimbus shows up here by itself, and the sender gets a 👍 for each video saved.
- **Mark watched or unwatched:** a movie or a whole season from its page (*Mark watched*), or one episode with the tick next to it. Your other devices see it, Continue watching moves on to the next episode, and watched titles get a tick on their pictures. Marks made offline are kept and sent when you're back online, even after closing the app. With Trakt connected, what you mark watched is added to your Trakt history. Marking something unwatched doesn't remove it from your Trakt history, and Trakt won't mark it watched here again.
- **Pick up where you left off on another device:** where you are in a video now goes to your Telegram every 30 seconds while it plays (it was every 2 minutes), and at once when you pause, leave the player or switch away from the app. If that can't be sent (no connection, or the app was closed first), it's sent the next time the app opens. An app left open (a Mac window, the TV, a phone app in the background) now catches up with your other devices when you come back to it, and every 10 minutes while you're using it; before, only reopening the app or *Sync now* did.
- **Subtitles online:** in the player, Subtitles → *Find subtitles online…* lists what OpenSubtitles.com has for the movie or episode, in your subtitle languages (add more with a press). Ones made for your exact file come first; machine translations last. The one you pick is kept with the video in your Telegram, so all your devices have it, and it's turned on straight away. Works for videos with no subtitles at all. Downloads are limited per day; it tells you when they renew. Settings → Subtitles online takes an OpenSubtitles API key of your own, used instead of the app's shared one. A subtitle language you use is recognized however a video writes it ("eng" or "en").

**Nimbus TV 1.5.0**
- **What's new, before and after updating:** when an update is offered, see what's new in every version since yours and update now, later, or skip that version. After updating, what's new shows once; Settings → What's new any time. GitHub releases now list just that version's changes.
- **Search everything:** find titles by name, year, genre or actor ("comedy 2019", "cillian murphy"), episodes by number or name ("office s2e3", "2x03", "ozymandias") that play straight away, and settings and shortcuts ("skip intro", "sign out", "sort downloads"). With the remote, Down from the search field goes to the results. With nothing typed, Search offers your library's genres.
- **Cast & crew:** title pages list the director and writers (a show's creators) before the cast, with each actor's role. Pick someone to open their page: who they are, what of theirs is in your library, and what else they're known for. People come up in Search too ("dicaprio"), and genres match across films and shows ("science fiction" finds shows filed under "Sci-Fi & Fantasy").
- **Collections:** a movie from a series shows the whole collection on its page, in release order, with the ones you have marked (the others show what they're about). Movies → Collections lists them, with a row on Home.
- **New & coming up:** when your shows' new episodes came out and when the next ones air, on Home, on its own page (TV Series → New & coming up) and on each show's page. An episode that's out but not in your library yet is pointed out.
- **Versions:** a movie or episode you have more than once (1080p and 4K, say) shows up once, and each device plays the best copy it can, or the one you pick on its page. Where you are in it is shared by all copies; offline, a downloaded copy plays. If a copy can't play on a device, the player offers the other one. Remove a copy from the movie's page, or every file uploaded twice at once in Settings → Versions.
- **Trakt:** connect your trakt.tv account in Settings → Trakt with a code or QR code. What you watch is scrobbled as it plays, watched marks sync both ways, and your Trakt watchlist shows on Home with a Watchlist button on each title's page. Scrobbling and history sync can be switched off separately.
- Movie and show info stays when TMDB can't be reached, instead of disappearing until it can.
- **Each show keeps its languages:** pick Japanese audio and English subtitles for an anime once, and its other episodes start that way (on this device). Other titles start with the last subtitle language you used.
- **Sleep timer** in the player's panel: 15 minutes to 1½ hours, or the end of the episode or movie. It pauses and dims the screen ("Good night. Your place is saved."), and keeps running into the next episode.
- **"Are you still watching?"** after 3 episodes in a row with no one touching the remote, so a show doesn't play all night. Switch it off in Settings → Skip intro & credits.
- **Subtitles out of sync?** Earlier and Later in the player's panel move the lines a quarter of a second at a time, and the fix is remembered for that subtitle file.
- **Night mode and Clear voices** (player panel → Sound): loud scenes quieter and quiet voices louder for watching late, or dialogue lifted over music and effects. On Android it needs Android 9 or newer.
- **The gist first, like Netflix:** on a phone or tablet, tapping a poster slides up a sheet with the picture, year, rating, what it's about, who's in it, Play and More info (Back closes it). On a person's page, titles you don't have show their description too, on every screen.
- **Skip intro and Skip credits, found by themselves:** from the file's chapters, by comparing a show's episodes (like Plex), and credits on a dark screen. The next episode is offered when the credits start; on a TV remote, OK presses Skip intro, Skip credits or Play now when they come up. Credits guessed only from a dark screen (it could be a night scene) get a Skip credits button and nothing more. Background checks stream only the next few episodes of shows you're watching. New in Settings → Skip intro & credits: autoplay on/off, skip intros without asking, look for intros and credits. Mark missed ones by hand in the player (credits too, now).
- **Downloads sorted automatically:** videos from the downloader bot or a chat go into Movies, TV Series or Anime by themselves when the name clearly comes from a release (WEB-DL, BluRay, x265…) and TMDB has that title, joining shows you already have. Home videos are never filed (no release details), and without TMDB only new episodes of shows you already have are filed. The rest wait in the new **Sort downloads** screen with a best guess (File it, Something else, Leave it here), and anything sorted automatically can be undone. Turn it off in Settings → Sorting downloads.
- **Better name reading:** site names in front ("www.site.xyz - Film (2023)"), "Session 05", "Show 01" and "Show (2011) - 148" are understood, and a number like 2049 in "Blade Runner 2049" is no longer taken for the year.
- **Leaving during the end credits counts as watched**, so Continue watching moves on to the next episode.
- **Home layouts** (Settings → Appearance): Classic, Spotlight, Library and Tonight.
- **Add from a Telegram group, channel or chat:** pick videos from any chat on your account and copy them into Nimbus TV.
- Built on Nimbus 1.5.0's engine.

**Nimbus TV 1.4.1**
- **Backup & restore** (Settings): save your settings, TMDB key, subtitle style and player choice to your Telegram or to a file, and restore them on a new TV or after reinstalling.
- **Fixed: the Mac and Windows apps closed the video after seeking.** Seeking now stays where you put it.
- **LG TVs (webOS), experimental:** a `.ipk` package for LG TVs in Developer Mode, with the LG remote's Back, Play, Pause, Stop, fast-forward and rewind buttons. See the README.
- **Fixed: signing in with two-step verification** (QR code or phone number). Accounts with a cloud password couldn't sign in on some devices even with the right password; the password step is now fast on TVs and phones and says clearly what went wrong.
- **Resend code** when signing in with a phone number: by SMS after 30 seconds, or change the number.
- Built on Nimbus 1.4.2's engine.

**Nimbus TV 1.4.0**
- **Movie and show info from TMDB:** posters, backdrops, overview, rating, genres, cast, and episode names and pictures. A wrong match? Open the title → Find info. Genre rows on Home.
- **Player:** playback speed, subtitle size/colour/background, Skip intro (mark it once, it shows in every episode), picture in picture.
- **Downloads:** keep movies and episodes on this device and watch offline, with their subtitles.
- **Add from Nimbus:** copy videos you already have in Nimbus, without uploading them again.

This product uses the TMDB API but is not endorsed or certified by TMDB.

**Nimbus TV 1.3.1**
- **Android and Android TV app** (`Nimbus-TV-1.3.1.apk`), with the device's own video player: HEVC/x265 and MKV files the device can decode, and audio-track switching.
- Built on the latest Nimbus engine (Nimbus 1.3.0): video lengths and picture sizes are read from Telegram.
- The web version is online: https://sadirhossain0.github.io/nimbus-tv/
