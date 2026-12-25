# Next update plan (Nimbus TV, plus Nimbus where noted)

The plan from December 2026, kept for reference. The new look (part A) came out in 1.8.0; what each
version brought is in the [release notes](../../RELEASE_NOTES.md).

## A. New look (chosen designs)

The artwork in the mockups is placeholder; the app uses TMDB posters and backdrops.
**Decided:** remove all the old home layouts (Classic, Spotlight, Library, Tonight)
and replace them with these five. **Top 10 is the default.** The others are options in
Settings → Appearance. All must work with the remote (D-pad focus), phones and desktop.

Where in the code: `src/layouts.tsx` (Layout type, `useLayout`/`setLayout`, the
Spotlight/Library/Tonight homes, `AppearanceCard`) and `Home()` in `src/screens.tsx`
(the Classic rows). Anyone with an old layout saved gets Top 10.

| File | What it is |
|---|---|
| `billboard.png` | **Billboard home:** top bar (Home, Movies, Shows, Anime, My List, search, profile), a big banner for one title with **Play** (focused) and **More info**, then Continue watching and Recently added rows. |
| `sidebar.png` | **Sidebar home:** left sidebar (Home, Movies, TV Shows, Anime, Watchlist, Downloads, then **Sources**: Saved Messages and each Telegram channel/group with a status dot, Settings at the bottom). Right side: search, Continue Watching (landscape cards with "S2 · E4" / "38 min left" and progress) and Recently Added Movies (posters). |
| `top10-home.png` | **Billboard + Top 10**, full scrolled page: banner, "Top 10 in your library this week" (big outlined numbers), then Continue watching, New episodes, Recently added movies, Because you watched…, Shows, Anime, Unwatched in your library, and one row per Telegram source. |
| `sidebar-show-page.png` | **Show page in the Sidebar layout:** poster, title and rating, **Resume S3 E2** and **Shuffle**, season tabs, episode list with thumbnails, length and progress. |
| `category-pills.png` | **Billboard with category pills:** All, Movies, Shows, Anime, Kids, Unwatched pills in the top bar, profile icons on the right; the banner and rows follow the selected pill. |

## B. Sort downloads screen (src/sortGuess.ts, src/SortScreen.tsx)

Bug first: `Pokemon DP Galactic Battles - 02.mp4` is guessed as Pokémon S1E2, but
Galactic Battles is a later season (season 12 on TMDB, to confirm). With Select all,
one press could file 233 episodes into the wrong season.

1. **Fix the season guess.** When a subtitle follows the show name ("DP Galactic
   Battles", "Sun & Moon", "XY"), match it against TMDB season names and use that
   season. No match → ask "which season?" instead of defaulting to season 1. Add unit
   tests with names like these.
2. **Group by show.** One card per show ("Pokémon · Galactic Battles · 52 episodes")
   with File it / Something else… / Leave it here acting on the group. Fixing show or
   season once applies to the whole group. "Expand" shows single episodes.
3. **Select all and multi-select.** Select button → checkboxes, Select all / Select
   none, action bar: "N selected", File as suggested, File as… (one picker for all),
   Leave here. Shift-click ranges on desktop; remote-friendly on TV. Selecting a group
   selects its episodes.
4. **Safe big batches.** "Filing 37 of 233" with Stop; a failed file stays in the list
   with its reason while the rest continue; one Undo puts the whole batch back.
5. **Tests.** Unit tests for season matching; a browser test with ~250 fake videos
   covering selection, group actions, progress, Stop and Undo at TV, laptop and phone
   sizes.

Decided:
- Select all selects everything; File as suggested skips videos with no guess and
  says how many it skipped.
- Grouping by show: yes.

## C. Easier first ten minutes

The hardest step is still getting a Telegram API ID (leave the app, fill in a Telegram
form, copy two values back).

- **Sign in on your phone (Nimbus TV):** the TV shows a QR code and the phone does the
  typing (phone number, code, password), reusing the existing phone-remote pairing.
- **Built-in API ID:** Nimbus TV 1.7.0 already ships with one (VITE_TG_API_ID); Nimbus
  does not yet. **Decided: Nimbus uses the same one**, read from the same GitHub
  secrets in its release workflow (never in code or chat).
- **Something useful right after sign-in:** "We found 23 videos in your Saved
  Messages, import them?" instead of an empty library. **Decided: look in Saved
  Messages and in the top chats/channels.**

## D. Show what's happening (both apps)

- One activity indicator for uploads, imports and library scans:
  "Importing 140 of 600 · about 8 min left", tap/select to see details.
- A notification when a long job finishes (or fails).

## E. Errors in plain words (both apps)

Say what happened and what to do, for example:
- Telegram rate limit (FLOOD_WAIT): "Telegram is limiting downloads for 3 minutes,
  it'll resume on its own", with a countdown.
- Session expired: "You were signed out of Telegram" + **Sign in again**.
- Stalled download: retry automatically, then offer **Try again**.
- Storage full, file deleted from Telegram: say so and offer the fix.

Use the "Report a problem" reports to decide which errors to fix first.

## F. Make Nimbus TV feel faster

- Measure the time from pressing Play to the first frame.
- Preload the first few seconds of: the focused item, the first 2 in Continue
  watching, and the next episode once you're 90% through (existing `prefetch()` in
  core/reader.ts).
- Keep the preload cache capped. **Decided: preload only on Wi-Fi/Ethernet.**
- Show the backdrop instantly, then fade into the video.

## Suggested order

C → E → D → F, then B (Sort downloads), then A (new look). Each as its own PR.
