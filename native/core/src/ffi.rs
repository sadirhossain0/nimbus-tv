//! What the Android, Mac, Windows and Linux apps call: JSON in, JSON out, like the shared engine's. The calls here start with
//! "tv"; every other one is the shared engine's own (nimbus/native/core/src/ffi.rs), a few with something of ours before or after.
use crate::app::{lock, Res, Tv};
use crate::find::Filters;
use crate::library::{Cat, Title, Video};
use crate::people::Change;
use crate::store::Store;
use nimbus_core::ffi::{self as shared, client, wait, Fail};
use serde::Deserialize;
use serde_json::{json, Value};
use std::ffi::{c_char, CStr, CString};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

#[derive(Deserialize)]
#[serde(tag = "call", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Call {
    /// Answers with another number than `seen` as soon as a screen may look different, or after half a minute.
    TvWait { #[serde(default)] seen: u64 },
    /// The first of these pictures there is, as a file on this device. Null: draw the name instead.
    TvPicture { pictures: Vec<String> },

    /// state: loading, failed (see `trouble`), empty or ready. `pill` is only for the look that has them.
    TvHome { #[serde(default)] pill: String },
    TvBrowse { cat: Cat, #[serde(default)] sort: String, #[serde(default)] filters: Filters },
    /// Everything from one place, like a chat.
    TvSource { id: String },
    TvMyListPage,
    TvUpcoming,
    TvTitle { id: String, season: Option<i64> },
    TvSearch { #[serde(default)] query: String },
    /// A result was opened: the search is kept.
    TvSearched { query: String },
    /// Without `query`, all of them.
    TvForgetSearch { query: Option<String> },
    TvPerson { id: i64 },
    TvCollections,
    TvCollection { id: i64 },
    /// "Find info": what there is by this name (the title's own without `query`), then the choice; without `tmdb` it's none of them.
    TvFind { id: String, query: Option<String> },
    TvMatch { id: String, tmdb: Option<i64> },

    /// About a video that's going to play. `stream` has its address.
    /// `byItself`: nobody pressed anything, it came after the one before. `at`: from there.
    TvPlaying { id: Option<String>, key: String, channel: Option<String>, #[serde(default)] by_itself: bool, at: Option<f64> },
    /// Where its intro and credits are, and from when the next one is offered. `of`: how long it is.
    TvSkips { id: Option<String>, key: String, of: f64 },
    /// Marked by hand; without `from` and `to`, the mark goes.
    TvMarkIntro { key: String, from: Option<f64>, to: Option<f64> },
    /// `last`: how many seconds before the end they start.
    TvMarkCredits { key: String, last: Option<f64> },
    /// A button was pressed while this plays.
    TvAwake { id: String, key: String, at: f64, channel: Option<String> },
    /// How subtitles are drawn, and what can be chosen about it. `key`: the file with them, which can come `by` seconds later.
    TvCaptions { key: String, by: Option<f64>, #[serde(default)] look: serde_json::Map<String, Value> },
    /// The subtitles ("" for none) or the sound track they picked for this show: its language, or its name.
    TvSpeaks { id: String, sub: Option<String>, audio: Option<String> },
    /// Before the next one starts by itself: whether to ask if anyone's still there. `stopped`: the sleep timer ran out. Then
    /// also where a button was last pressed, if that's a while ago.
    TvStill { #[serde(default)] stopped: bool },
    /// For trying it: the last button press was this many minutes earlier.
    #[cfg(feature = "demo")]
    TvSlept { minutes: i64 },
    /// "Go back there" (then what played meanwhile is unwatched again), or not.
    TvDozed { back: bool },
    /// Every few seconds while it plays; `done` when it's left.
    TvPosition { key: String, at: f64, of: f64, #[serde(default)] done: bool },
    /// Watched for this many seconds, for the year's summary.
    TvWatched { id: String, key: String, seconds: i64 },
    TvShuffle { id: String },
    TvMark { id: String, keys: Vec<String>, on: bool },
    TvMyList { id: String, on: bool },
    /// Off Continue watching, or back on.
    TvHide { id: String, on: bool },
    TvTime { year: Option<i64> },

    /// Adding videos: what's picked and what's on its way.
    TvAddPage,
    TvAddPick { cat: Cat, files: Vec<crate::adding::Picked> },
    /// `set`: title, year, season, episode (null for none). Without `i`, the title is the show's.
    TvAddEdit { i: Option<usize>, set: serde_json::Map<String, Value> },
    TvAddLeave { i: usize },
    TvAddForget,
    TvAddStart,
    TvAddClear,
    TvAddStop { id: u64 },
    TvAddAgain { id: u64 },
    /// Adding what's in Telegram already: where it can come from, and what's in one of them.
    TvFrom { cat: Cat, #[serde(default)] q: String },
    TvFromAgain,
    TvFromChat { chat: String, cat: Cat },
    TvFromSet { #[serde(flatten)] wish: crate::from::Wish },
    TvFromCopy,
    TvFromEvery,
    TvFromJob { id: String, to: nimbus_core::client::Turn },
    /// For an app that makes the pictures itself: the next video without any, and what it made of it (files with JPEGs).
    TvLookNext,
    TvLooked { id: String, key: String, thumb: Option<PathBuf>, backdrop: Option<PathBuf>, #[serde(default)] sheets: Vec<PathBuf>, #[serde(default)] tile: (u32, u32, u32, u32, f64, u32) },
    /// Subtitles from OpenSubtitles for a video: what there is, other languages, and taking one (the answer's `subs` can be shown now).
    TvSubs { key: String },
    TvSubsSet { #[serde(flatten)] wish: crate::opensubs::Wish },
    TvSubsTake { key: String, file: i64 },
    TvSubsOnline,
    TvSubsKey { subs_key: String },
    /// Trakt: its page, connecting (with a code; stopped by `tvTraktCancel`), what's sent, and its watchlist.
    TvTrakt,
    TvTraktConnect,
    TvTraktCancel,
    TvTraktLeave,
    TvTraktSet { scrobble: Option<bool>, history: Option<bool> },
    TvTraktSync,
    /// What's kept on this device, what's on its way, and how it downloads.
    TvDownloads,
    TvDownload { id: String, keys: Vec<String> },
    /// Off the device, or off the list.
    TvDownloadDrop { keys: Vec<String> },
    TvDownloadPause { on: bool },
    TvDownloadAgain { key: String },
    /// `limit`: in GB, 0 for none.
    TvDownloadSet { limit: Option<i64>, per_show: Option<usize>, auto: Option<bool>, ahead: Option<usize> },
    /// Whether the connection costs by the megabyte: then nothing downloads by itself.
    TvNet { metered: bool },
    /// What goes on that shouldn't stop when another app is in front: its `words`, and how far (`part`). Null: nothing.
    TvGoing,
    /// For trying it: without internet.
    #[cfg(feature = "demo")]
    TvAway { on: bool },
    /// The phone as a remote: its page; on or off; a new code.
    TvRemote,
    TvRemoteSet { on: bool },
    TvRemoteCode,
    /// Waits for what a phone sends: `commands`, each a `key` (ArrowUp… Enter, Escape, PlayPause, MediaPlay, MediaPause, MediaRewind,
    /// MediaFastForward, Home) or `text` for the field that's typed in, or else to search for. With `phones`, the app says what's on
    /// its screen now (tvRemoteShown), then waits again.
    TvRemoteWait,
    TvRemoteShown { screen: String, field: Option<crate::remote::Field>, player: Option<crate::remote::Playing> },
    TvTraktWant { id: String, on: bool },
    /// Watching together: its page, for a title, or beside the film for the video that plays.
    TvPartyPage { id: Option<String>, key: Option<String> },
    TvPartyStart { id: String, key: String },
    TvPartyJoin { link: String },
    TvPartyInvite { id: String, join: bool },
    TvPartyLeave,
    TvPartyBack,
    /// Outside the player, whenever something changed: `bar` ({words, bad, acts} or null), `open` ({id, key}: play this now), `say`.
    TvParty,
    /// The player, a few times a second: `seek` and `play` are to be done, `words` is what its button for the party says (null
    /// when there's none), `open` as above, `say` to show for a moment.
    TvPartyHere { #[serde(flatten)] here: crate::party::Here },
    /// The person played, paused or jumped, and how it is then. `played`: they pressed play. Answers with `seek` and `play`, or null.
    TvPartyDid { #[serde(flatten)] here: crate::party::Here, #[serde(default)] played: bool },
    /// For trying it: what a made-up friend does.
    #[cfg(feature = "demo")]
    TvPartyFriend { #[serde(rename = "does")] does: String, at: Option<f64>, name: Option<String> },
    /// Sharing the library: the shares, a link to one, and choosing what one holds (`tvShareSet` until `tvShareSave`). `turn` comes
    /// with the act that opens it.
    TvSharePage,
    TvShareInvite { id: String },
    TvShareEdit { id: Option<String>, #[serde(default)] turn: u64 },
    TvShareSet { #[serde(flatten)] wish: crate::shares::Wish },
    TvShareSave,
    TvShareStop { id: String },
    /// Libraries other people share.
    TvSharedPage,
    TvSharedJoin { link: String },
    TvSharedLeave { id: String },
    TvSharedCheck,
    /// Upload links: the bot, the links, and making one (`tvUploadsPick` until `tvUploadsMake`). Without `on`, a link goes.
    TvUploads,
    TvUploadsConnect { token: String },
    TvUploadsDisconnect,
    TvUploadsCheck,
    TvUploadsNew { #[serde(default)] turn: u64 },
    TvUploadsPick { folder: Option<String>, days: Option<i64> },
    TvUploadsMake,
    TvUploadsLink { code: String },
    TvUploadsSet { code: String, on: Option<bool> },
    /// How the library is doing.
    TvHealth,
    TvHealthClear,
    /// Every movie and episode that's here more than once; and the exact copies of them go.
    TvCopies,
    TvCopiesSame,
    /// A bot that puts its own downloads into the library.
    TvBot,
    TvBotAllow { username: String },
    /// The settings' backup: in Telegram (without `id`, the file that was read), or a file's `name` and `text`.
    TvBackup,
    TvBackupNow,
    TvBackupFile,
    TvBackupRead { text: String, #[serde(default)] name: String },
    TvBackupLeave,
    TvBackupRestore { id: Option<String> },
    /// This version and new ones, and reporting a problem.
    TvAbout,
    TvKeys { #[serde(default)] film: bool },
    TvAboutCheck,
    TvAboutGet,
    TvAboutStop,
    TvAboutReady,
    TvAboutAuto { on: bool },
    TvAboutSkip { version: String },
    TvReport { #[serde(default)] note: String },
    /// The empty library's offer of what's in Telegram already.
    TvFindsSet { chat: String },
    /// For the home screen of Android TV.
    TvPlayNext,
    TvFindsGo,
    TvFindsNo,
    #[cfg(feature = "demo")]
    TvEmpty { on: bool },
    TvRemove { id: String, op: Option<String> },
    TvMove { id: String, to: Cat, op: Option<String> },
    /// The copy this device plays; without `key`, the best one.
    TvVersion { slot: String, key: Option<String> },
    TvRemoveCopy { id: String, key: String, op: Option<String> },

    /// `ask`: "Who's watching?" comes first.
    TvProfiles,
    TvProfile { id: String, #[serde(default)] pin: String },
    /// An error when it isn't this profile's PIN.
    TvPin { id: String, #[serde(default)] pin: String },
    TvSwitch,
    /// Without `id`, a new one.
    TvProfileSave { id: Option<String>, #[serde(flatten)] change: Change },
    TvProfileDelete { id: String },
    /// Whether kids may see a title: true, false, or null for what its rating says.
    TvKids { id: String, may: Option<bool> },

    TvChannels,
    TvChannelSave { id: Option<String>, #[serde(default)] name: String, shows: Vec<String> },
    TvChannelDelete { id: String },
    /// What a channel plays next, after `after`.
    TvChannelNext { id: String, after: Option<String> },

    TvSort,
    /// The page is open: what's waiting is worked out now.
    TvSortNow,
    /// As suggested, or as `cat`, or in this season.
    TvSortFile { keys: Vec<String>, cat: Option<Cat>, season: Option<i64> },
    TvSortLeave { keys: Vec<String> },
    TvSortUndo,
    TvSortStop,
    TvSortClose,
    /// One that was sorted by itself, back where it was.
    TvSortBack { key: String },
    TvSeasons { tmdb: Option<i64> },

    /// This app's own; `settings` has the rest.
    TvSettings { #[serde(default)] set: serde_json::Map<String, Value> },
    /// Whether TMDB accepts the key.
    TvTmdbCheck,
}

static TV: Mutex<Option<Arc<Tv>>> = Mutex::new(None);
static DEVICE: Mutex<Option<Store>> = Mutex::new(None);

fn tv() -> Res<Arc<Tv>> {
    lock(&TV).clone().ok_or_else(|| "The app hasn't started yet.".into())
}
fn device() -> Res<Store> {
    lock(&DEVICE).clone().ok_or_else(|| "The settings haven't been read yet.".into())
}
fn videos<'a>(t: &'a Title, keys: &[String]) -> Vec<&'a Video> {
    t.videos.iter().filter(|v| v.copies().any(|c| keys.contains(&c.file.key))).collect()
}

fn run(c: Call) -> Res<Value> {
    let done = |()| Value::Null;
    // A phone steers it before anyone is signed in, too.
    match c {
        Call::TvRemote => return Ok(crate::remote::page(&device()?)),
        Call::TvRemoteSet { on } => return Ok(done(crate::remote::set(&device()?, on))),
        Call::TvRemoteCode => return Ok(done(crate::remote::renew(&device()?)?)),
        Call::TvRemoteWait => return Ok(crate::remote::wait()),
        Call::TvRemoteShown { screen, field, player } => return Ok(done(crate::remote::shown(&screen, field, player))),
        _ => {}
    }
    let tv = tv()?;
    Ok(match c {
        Call::TvWait { seen } => json!(tv.changes(seen)),
        Call::TvPicture { pictures } => tv.picture(&pictures)?,
        Call::TvHome { pill } => tv.home(if pill.is_empty() { "all" } else { &pill })?,
        Call::TvBrowse { cat, sort, filters } => tv.browse(cat, &sort, &filters)?,
        Call::TvSource { id } => tv.source(&id)?,
        Call::TvMyListPage => tv.my_list_page()?,
        Call::TvUpcoming => tv.upcoming()?,
        Call::TvTitle { id, season } => tv.title_page(&id, season)?,
        Call::TvSearch { query } => tv.search(&query)?,
        Call::TvSearched { query } => {
            if !tv.profile()?.is_kid() {
                tv.set_recent(&crate::lists::add_recent(&tv.recent(), &query));
            }
            Value::Null
        }
        Call::TvForgetSearch { query } => {
            let mut list = tv.recent();
            list.retain(|r| query.as_ref().is_some_and(|q| q != r));
            done(tv.set_recent(&list))
        }
        Call::TvPerson { id } => tv.person(id)?,
        Call::TvCollections => tv.collections()?,
        Call::TvCollection { id } => tv.collection(id)?,
        Call::TvFind { id, query } => {
            let t = tv.title(&id)?;
            tv.look_for(&t, query.as_deref().filter(|q| !q.trim().is_empty()).unwrap_or(&t.name))?
        }
        Call::TvMatch { id, tmdb } => tv.choose_match(&tv.title(&id)?, tmdb)?,
        Call::TvPlaying { id, key, channel, by_itself, at } => { tv.trakt_opened(); tv.playing(id.as_deref(), &key, channel.as_deref(), by_itself, at)? }
        Call::TvSkips { id, key, of } => tv.skips_of(id.as_deref(), &key, of)?,
        Call::TvMarkIntro { key, from, to } => tv.mark_intro(&key, from.zip(to))?,
        Call::TvMarkCredits { key, last } => tv.mark_credits(&key, last)?,
        Call::TvAwake { id, key, at, channel } => done(tv.awake(&id, &key, at, channel)),
        Call::TvCaptions { key, by, look } => tv.captions(&key, by, &look),
        Call::TvSpeaks { id, sub, audio } => done(tv.speaks(&id, sub, audio)),
        Call::TvStill { stopped } => tv.still(stopped)?,
        #[cfg(feature = "demo")]
        Call::TvSlept { minutes } => done(tv.slept(minutes)),
        Call::TvDozed { back } => tv.dozed(back)?,
        Call::TvPosition { key, at, of, done } => {
            tv.playing.store(!done, std::sync::atomic::Ordering::Relaxed);
            if !lock(&tv.on_channel).contains(&key) {
                tv.position(&key, at, of, done);
                tv.trakt_at(&key, done);
            }
            if done { tv.party_left_player(&key) }
            Value::Null
        }
        Call::TvWatched { id, key, seconds } => {
            let t = tv.title(&id)?;
            if let Some((_, main)) = t.find(&key) {
                tv.watched_for(&t, main, seconds);
            }
            Value::Null
        }
        Call::TvShuffle { id } => tv.shuffled(&tv.title(&id)?),
        Call::TvMark { id, keys, on } => { tv.mark(&videos(&tv.title(&id)?, &keys), on); if on { tv.trakt_marked() } Value::Null }
        Call::TvMyList { id, on } => tv.set_my_list(&tv.title(&id)?, on)?,
        Call::TvHide { id, on } => done(tv.hide(&tv.title(&id)?, on)),
        Call::TvTime { year } => tv.time(year)?,
        Call::TvAddPage => tv.add_page()?,
        Call::TvAddPick { cat, files } => done(tv.add_pick(cat, files)?),
        Call::TvAddEdit { i, set } => done(tv.add_edit(i, &set.into_iter().collect())),
        Call::TvAddLeave { i } => done(tv.add_leave(i)),
        Call::TvAddForget => done(tv.add_forget()),
        Call::TvAddStart => tv.add_start()?,
        Call::TvAddClear => done(tv.add_clear()),
        Call::TvAddStop { id } => done(tv.add_stop(id)),
        Call::TvAddAgain { id } => tv.add_again(id)?,
        Call::TvFrom { cat, q } => tv.from_page(cat, &q)?,
        Call::TvFromAgain => done(tv.from_again()),
        Call::TvFromChat { chat, cat } => tv.from_chat(&chat, cat)?,
        Call::TvFromSet { wish } => done(tv.from_set(wish)),
        Call::TvFromCopy => done(tv.from_copy()?),
        Call::TvFromEvery => done(tv.from_every()?),
        Call::TvFromJob { id, to } => done(tv.from_job(&id, to)?),
        Call::TvLookNext => tv.look_next(),
        Call::TvLooked { id, key, thumb, backdrop, sheets, tile } => {
            let read = |p: &PathBuf| std::fs::read(p).ok();
            let made = (|| Some(nimbus_core::client::Looks { thumb: read(thumb.as_ref()?)?, backdrop: read(backdrop.as_ref()?)?, sheets: sheets.iter().map(read).collect::<Option<_>>()?, tile, ..Default::default() }))();
            done(tv.looked(&key, &id, made)?)
        }
        Call::TvRemove { id, op } => tv.remove(&tv.title(&id)?, op)?,
        Call::TvMove { id, to, op } => tv.move_to(&tv.title(&id)?, to, op)?,
        Call::TvVersion { slot, key } => done(tv.choose_version(&slot, key.as_deref())),
        Call::TvRemoveCopy { id, key, op } => {
            let t = tv.title(&id)?;
            let (copy, main) = t.find(&key).ok_or_else(|| Fail::from("That version isn't there any more."))?;
            tv.remove_copy(&t, main, copy, op)?
        }
        Call::TvProfiles => tv.profiles()?,
        Call::TvProfile { id, pin } => tv.choose_profile(&id, &pin)?,
        Call::TvPin { id, pin } => tv.check_pin(&id, &pin)?,
        Call::TvSwitch => done(tv.switch_profile()),
        Call::TvProfileSave { id: Some(id), change } => tv.change_profile(&id, &change)?,
        Call::TvProfileSave { id: None, change } => tv.add_profile(&change)?,
        Call::TvProfileDelete { id } => tv.delete_profile(&id)?,
        Call::TvKids { id, may } => tv.for_kids(&tv.title(&id)?.id, may)?,
        Call::TvChannels => tv.channel_page()?,
        Call::TvChannelSave { id, name, shows } => tv.save_channel(id.as_deref(), &name, &shows)?,
        Call::TvChannelDelete { id } => tv.drop_channel(&id)?,
        Call::TvChannelNext { id, after } => tv.channel_next(&id, after.as_deref())?,
        Call::TvSort => tv.sort_page()?,
        Call::TvSortNow => done(tv.guess_now()?),
        Call::TvSortFile { keys, cat, season } => tv.file_these(&keys, cat, season)?,
        Call::TvSortLeave { keys } => tv.leave_these(&keys)?,
        Call::TvSortUndo => tv.undo_batch()?,
        Call::TvSortStop => done(tv.stop_batch()),
        Call::TvSortClose => done(tv.close_batch()),
        Call::TvSortBack { key } => tv.undo_sorted(&key)?,
        Call::TvSeasons { tmdb } => json!(tv.season_names(tmdb)),
        Call::TvSettings { set } => {
            for (k, v) in &set {
                tv.set(k, v)?;
            }
            tv.settings()
        }
        Call::TvSubs { key } => tv.subs_page(&key)?,
        Call::TvSubsSet { wish } => done(tv.subs_set(wish)),
        Call::TvSubsTake { key, file } => tv.subs_take(&key, file)?,
        Call::TvSubsOnline => tv.subs_settings(),
        Call::TvSubsKey { subs_key } => done(tv.subs_use_key(&subs_key)),
        Call::TvTrakt => tv.trakt_page()?,
        Call::TvTraktConnect => done(tv.trakt_connect()),
        Call::TvTraktCancel => done(tv.trakt_cancel()),
        Call::TvTraktLeave => done(tv.trakt_leave()),
        Call::TvTraktSet { scrobble, history } => done(tv.trakt_set(scrobble, history)),
        Call::TvTraktSync => done(tv.trakt_sync()),
        Call::TvDownloads => tv.downloads_page()?,
        Call::TvDownload { id, keys } => done(tv.download(&id, &keys)?),
        Call::TvDownloadDrop { keys } => done(tv.download_drop(&keys)?),
        Call::TvDownloadPause { on } => done(tv.download_pause(on)),
        Call::TvDownloadAgain { key } => done(tv.download_again(&key)),
        Call::TvDownloadSet { limit, per_show, auto, ahead } => done(tv.download_set(limit, per_show, auto, ahead)?),
        Call::TvNet { metered } => { tv.downloads.metered.store(metered, std::sync::atomic::Ordering::Relaxed); Value::Null }
        Call::TvGoing => json!(tv.adding_said().or_else(|| tv.download_now()).or_else(|| tv.finds_said())),
        #[cfg(feature = "demo")]
        Call::TvAway { on } => { nimbus_core::demo::AWAY.store(on, std::sync::atomic::Ordering::Relaxed); Value::Null }
        Call::TvTraktWant { id, on } => done(tv.trakt_want(&tv.title(&id)?, on)?),
        Call::TvPartyPage { id, key } => tv.party_page(id.as_deref(), key.as_deref())?,
        Call::TvPartyStart { id, key } => tv.party_start(&id, &key)?,
        Call::TvPartyJoin { link } => tv.party_join(&link)?,
        Call::TvPartyInvite { id, join } => tv.party_invite(&id, join)?,
        Call::TvPartyLeave => done(tv.party_leave()?),
        Call::TvPartyBack => done(tv.party_back()),
        Call::TvParty => tv.party_bar(),
        Call::TvPartyHere { here } => tv.party_here(here),
        Call::TvPartyDid { here, played } => tv.party_did(here, played),
        #[cfg(feature = "demo")]
        Call::TvPartyFriend { does, at, name } => tv.party_friend(&does, at, name)?,
        Call::TvSharePage => tv.share_page()?,
        Call::TvShareInvite { id } => tv.share_invite(&id)?,
        Call::TvShareEdit { id, turn } => tv.share_edit(id.as_deref(), turn)?,
        Call::TvShareSet { wish } => done(tv.share_set(wish)?),
        Call::TvShareSave => done(tv.share_save()?),
        Call::TvShareStop { id } => done(tv.share_stop(&id)?),
        Call::TvSharedPage => tv.shared_page()?,
        Call::TvSharedJoin { link } => done(tv.shared_join(&link)?),
        Call::TvSharedLeave { id } => done(tv.shared_leave(&id)?),
        Call::TvSharedCheck => done(tv.shared_check()?),
        Call::TvPlayNext => tv.play_next()?,
        Call::TvFindsSet { chat } => done(tv.finds_set(&chat)),
        Call::TvFindsGo => done(tv.finds_go()?),
        Call::TvFindsNo => done(tv.finds_no()),
        #[cfg(feature = "demo")]
        Call::TvEmpty { on } => { crate::finds::EMPTY.store(on, std::sync::atomic::Ordering::Relaxed); tv.stir(); Value::Null }
        Call::TvUploads => tv.uploads_page()?,
        Call::TvUploadsConnect { token } => done(tv.uploads_connect(&token)?),
        Call::TvUploadsDisconnect => done(tv.uploads_disconnect()?),
        Call::TvUploadsCheck => done(tv.uploads_check()?),
        Call::TvUploadsNew { turn } => tv.uploads_new(turn)?,
        Call::TvUploadsPick { folder, days } => done(tv.uploads_pick(folder, days)),
        Call::TvUploadsMake => done(tv.uploads_make()?),
        Call::TvUploadsLink { code } => tv.uploads_link(&code)?,
        Call::TvUploadsSet { code, on } => done(tv.uploads_set(&code, on)?),
        Call::TvHealth => tv.health_page()?,
        Call::TvHealthClear => done(tv.health_clear()?),
        Call::TvCopies => tv.copies_page()?,
        Call::TvCopiesSame => done(tv.copies_same()?),
        Call::TvBot => tv.bot_page()?,
        Call::TvBotAllow { username } => done(tv.bot_allow(&username)?),
        Call::TvBackup => tv.backup_page()?,
        Call::TvBackupNow => done(tv.backup_now()?),
        Call::TvBackupFile => tv.backup_file()?,
        Call::TvBackupRead { text, name } => done(tv.backup_read(&text, &name)?),
        Call::TvBackupLeave => done(tv.backup_leave()),
        Call::TvBackupRestore { id } => done(tv.backup_restore(id.as_deref())?),
        Call::TvAbout => tv.about_page()?,
        Call::TvKeys { film } => crate::keys::page(film),
        Call::TvAboutCheck => done(tv.about_check()),
        Call::TvAboutGet => done(tv.about_get()?),
        Call::TvAboutStop => done(tv.about_stop()),
        Call::TvAboutReady => tv.about_ready(),
        Call::TvAboutAuto { on } => done(tv.about_auto(on)?),
        Call::TvAboutSkip { version } => done(tv.about_skip(&version)?),
        Call::TvReport { note } => tv.report_page(&note)?,
        Call::TvTmdbCheck => json!(tv.tmdb.check()),
        Call::TvRemote | Call::TvRemoteSet { .. } | Call::TvRemoteCode | Call::TvRemoteWait | Call::TvRemoteShown { .. } => Value::Null,
    })
}

fn opened(cache: &std::path::Path, demo: bool) -> Res<()> {
    crate::remote::begin(&device()?);
    let tv = Tv::new(cache, device()?, demo);
    if let Some(old) = lock(&TV).replace(tv.clone()) {
        old.stop();
    }
    tv.shares_begin();
    tv.begin();
    Ok(())
}
/// A shared call's answer, taken apart again.
fn pass(request: &str) -> Value {
    serde_json::from_str(&shared::call(request)).unwrap_or_default()
}
fn trouble(answer: &Value) -> Option<(String, bool)> {
    // A stopped refresh is nobody's trouble.
    answer["error"].as_str().filter(|_| answer["code"] != "CANCELLED").map(|e| (e.into(), answer["signedOut"] == true))
}

/// Answers one call; also what the Linux app, which is Rust itself, can use.
pub fn call(request: &str) -> String {
    // Only looked at: what a call's details mean is its own business, and several have the same names.
    let n: Value = serde_json::from_str(request).unwrap_or_default();
    let name = n["call"].as_str().unwrap_or_default();
    let path = |k: &str| n[k].as_str().map(PathBuf::from);
    if name.starts_with("tv") {
        return shared::answered(request, || run(serde_json::from_str(request).map_err(|_| Fail::from("Unknown or malformed call."))?));
    }
    match name {
        "settings" => {
            crate::upkeep::this_app();
            let _ = nimbus_core::client::ALSO.set(crate::carry::take);
            if let Some(folder) = path("at").as_ref().and_then(|a| a.parent()) {
                *lock(&DEVICE) = Some(Store::new(&folder.join("tv")));
            }
            shared::call(request)
        }
        "start" => {
            let Some(cache) = path("cache") else { return shared::call(request) };
            #[cfg(feature = "demo")]
            if n["demo"] == true {
                return shared::answered(request, || {
                    let answer = shared::start_demo(crate::demo::client(n["saved"].as_str().is_some_and(|s| !s.is_empty()), &cache), &cache);
                    opened(&cache, true)?;
                    Ok(answer)
                });
            }
            let answer = pass(request);
            if answer.get("error").is_none() {
                if let Err(e) = opened(&cache, false) {
                    return shared::answered(request, || Err(e));
                }
            }
            answer.to_string()
        }
        // The shared one also starts what only Nimbus does by itself.
        "ready" => shared::answered(request, || {
            let r = wait(client()?.ready());
            // Starting without internet: the library is the one of last time.
            if let (Err(e), Ok(tv)) = (&r, tv()) { if e.code == "OFFLINE" { tv.refreshed(Some((e.text.clone(), false)), true) } }
            let r = r?;
            let (c, tv) = (client()?, tv()?);
            tv.place_copies(&c);
            wait::<_, Fail>(async { c.keep_chat_copies(); c.keep_links(); Ok(()) })?;
            if let Some(name) = r["account"]["name"].as_str() {
                tv.named(name);
            }
            if let Some(id) = r["account"]["id"].as_str() { tv.kept.set("account-id", &id) }
            tv.party_ready();
            tv.upkeep_begin();
            Ok(r)
        }),
        "refresh" => {
            let Ok(tv) = tv() else { return shared::call(request) };
            tv.refresh_begins();
            let answer = pass(request);
            tv.refreshed(trouble(&answer), answer["code"] == "OFFLINE");
            answer.to_string()
        }
        "signOut" => {
            if let Some(tv) = lock(&TV).take() {
                tv.close();
            }
            shared::call(request)
        }
        _ => shared::call(request),
    }
}

/// # Safety
/// `request` must be null or a zero-terminated string that stays valid during the call.
/// Free the result with `nimbustv_free`.
#[no_mangle]
pub unsafe extern "C" fn nimbustv_call(request: *const c_char) -> *mut c_char {
    let text = if request.is_null() { None } else { CStr::from_ptr(request).to_str().ok() };
    let out = text.map_or_else(|| json!({ "error": "The call isn't valid text." }).to_string(), call);
    CString::new(out).unwrap_or_default().into_raw()
}

/// # Safety
/// `s` must be null or a result of `nimbustv_call` that hasn't been freed yet.
#[no_mangle]
pub unsafe extern "C" fn nimbustv_free(s: *mut c_char) {
    if !s.is_null() {
        drop(CString::from_raw(s));
    }
}
