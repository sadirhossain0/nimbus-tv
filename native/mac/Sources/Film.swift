import AppKit
import AVKit
import MediaToolbox
import SwiftUI

func clock(_ seconds: Double) -> String {
    let s = Int(max(0, seconds.isFinite ? seconds : 0))
    return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
}
let speeds: [Float] = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
func speedWords(_ r: Float) -> String { (r.truncatingRemainder(dividingBy: 1) == 0 ? "\(Int(r))" : "\(r)") + "×" }

/// One video being played, from the address the engine gives.
@MainActor
final class Deck: ObservableObject {
    let player: AVPlayer
    /// The person wants it to play; it may still be waiting for more of the file.
    @Published private(set) var on = true
    @Published private(set) var filling = true
    @Published private(set) var at: Double
    @Published private(set) var long = 0.0
    /// Whether its picture has come up. Before that, "at" is only where it was asked to start.
    private(set) var ready = false
    var failed: (@MainActor () -> Void)?
    /// How far it is, every five seconds and when it's paused.
    var place: (@MainActor (Double, Double) -> Void)?
    private var clock: Any?
    private var watch: [NSObjectProtocol] = []
    private var seen: [NSKeyValueObservation] = []
    private var kept = Date(), closed = false, broken = false, toned = "normal"
    /// Where a jump goes that isn't done.
    private var aim: Double?
    private(set) var jumping = false

    init(_ url: String, from: Double, speed: Float, ended: @escaping @MainActor () -> Void) {
        (at, self.speed) = (from, speed)
        let item = AVPlayerItem(url: URL(string: url) ?? URL(fileURLWithPath: "/"))
        player = AVPlayer(playerItem: item)
        if from > 0 { player.seek(to: Self.time(from), toleranceBefore: .zero, toleranceAfter: .zero) }
        player.defaultRate = speed
        player.play()
        clock = player.addPeriodicTimeObserver(forInterval: Self.time(0.25), queue: .main) { [weak self] _ in Task { @MainActor in self?.look() } }
        // Its own controls start and stop it too.
        seen = [
            player.observe(\.timeControlStatus) { [weak self] _, _ in Task { @MainActor in self?.look() } },
            item.observe(\.status) { [weak self] _, _ in Task { @MainActor in self?.look() } },
        ]
        let center = NotificationCenter.default
        watch = [
            center.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in Task { @MainActor in if self?.closed == false { ended() } } },
            center.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main) { [weak self] _ in Task { @MainActor in self?.fail() } },
        ]
    }
    var speed: Float { didSet { player.defaultRate = speed; if on { player.rate = speed } } }
    private static func time(_ s: Double) -> CMTime { CMTime(seconds: s, preferredTimescale: 600) }
    private func fail() { if !broken, !closed { broken = true; failed?() } }

    private func look() {
        guard !closed, let item = player.currentItem else { return }
        func set<T: Equatable>(_ what: ReferenceWritableKeyPath<Deck, T>, _ to: T) { if self[keyPath: what] != to { self[keyPath: what] = to } }
        let was = on
        set(\.on, player.timeControlStatus != .paused)
        set(\.filling, item.status == .unknown || player.timeControlStatus == .waitingToPlayAtSpecifiedRate)
        if item.status == .failed { return fail() }
        guard item.status == .readyToPlay else { return }
        if item.duration.isNumeric { set(\.long, item.duration.seconds) }
        if !filling { ready = true }
        let t = player.currentTime().seconds
        if ready, aim == nil, t.isFinite { set(\.at, t) }
        if ready, was && !on || on && Date().timeIntervalSince(kept) > 5 { kept = Date(); place?(at, long) }
    }
    /// Night mode or Clear voices, worked in by the engine on the sound's way out. Not for converted films: theirs has it already.
    func tone(_ mode: String) {
        guard let item = player.currentItem else { return }
        toned = mode
        if mode == "normal" { item.audioMix = nil; return }
        Task {
            guard let all = try? await item.asset.loadTracks(withMediaType: .audio), toned == mode, !closed else { return }
            let mix = AVMutableAudioMix()
            mix.inputParameters = all.map { track in
                let one = AVMutableAudioMixInputParameters(track: track)
                if let t = nimbustv_tap(mode) { one.audioTapProcessor = Unmanaged<MTAudioProcessingTap>.fromOpaque(t).takeRetainedValue() }
                return one
            }
            item.audioMix = mix
        }
    }
    func toggle() { if on { player.pause() } else { player.play() } }
    /// Not before it says how long it is: it would start again from the beginning.
    func jump(_ to: Double) {
        guard long > 0 else { return }
        at = min(max(0, to), max(0, long - 0.1))
        aim = at
        chase()
    }
    /// One jump at a time: a second one while the first is under way can get lost. When it's there, on to the last place asked for.
    /// The player sometimes says it's there and plays on from where it was: then it's asked again, a few times at most.
    private func chase(_ tries: Int = 5) {
        guard !closed, !jumping, let to = aim else { return }
        jumping = true
        player.seek(to: Self.time(to), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                self.jumping = false
                if self.aim != to { return self.chase() }
                // It may have played on a little since.
                let t = self.player.currentTime().seconds
                if t < to - 1 || t > to + 5, tries > 1 { return self.chase(tries - 1) }
                self.aim = nil
                self.look()
            }
        }
    }
    func close() {
        guard !closed else { return }
        look()
        closed = true
        player.pause()
        if let c = clock { player.removeTimeObserver(c) }
        watch.forEach(NotificationCenter.default.removeObserver)
        seen = []
        player.replaceCurrentItem(with: nil)
    }
}

struct Said { let from: Double, to: Double, text: String }

/// Which film, how far it is, and what's said in it.
@MainActor
final class Film: ObservableObject {
    @Published private(set) var on = false
    @Published private(set) var now = Told()
    @Published private(set) var deck: Deck?
    @Published private(set) var trouble: String?
    /// What's beside the film: a page in a narrow panel over its right edge.
    @Published private(set) var side: Page?
    func beside(_ call: [String: Any]?) {
        side = call.map { Page($0) }
        if let p = side { Task { await model?.fill(p) } }
    }
    /// "Together · 2", in a watch party.
    @Published private(set) var party = ""
    func together() { beside(["call": "tvPartyPage", "id": now.str("id"), "key": key]) }
    /// How it was when last looked at. Its own controls, the keys and a phone all play, pause and jump it: what differs from this
    /// is what the person did.
    private var last: (on: Bool, at: Double, when: Date)?
    /// Until then a jump is one the party made.
    private var quiet = Date.distantPast
    /// Watching together: says where it is, and does what the others did.
    private func inStep() {
        guard let d = deck, !now.all.isEmpty else { return }
        let ready = d.ready && d.long > 0 && held == nil && trouble == nil && !over
        guard let a = Told(Engine.value("tvPartyHere", ["id": now.str("id"), "key": key, "at": d.at, "playing": d.on, "loading": d.filling, "ready": ready])) else { return }
        if party != a.str("words") { party = a.str("words") }
        if !a.str("say").isEmpty { model?.said = a.str("say") }
        if ready, !party.isEmpty, let l = last, a.num("seek") == nil, a.all["play"] as? Bool == nil {
            let want = l.at + (l.on ? Date().timeIntervalSince(l.when) * Double(speed) : 0)
            if d.on != l.on { did(d, played: d.on) } else if Date() > quiet, abs(d.at - want) > 2.5 { did(d, played: false) }
        }
        steps(d, a)
        last = ready ? (a.all["play"] as? Bool ?? d.on, d.at, Date()) : nil
        if let to = a.sub("open") { open(to.str("id"), to.str("key"), start: false) }
    }
    private func steps(_ d: Deck, _ a: Told) {
        if let to = a.num("seek") { d.jump(to); quiet = Date().addingTimeInterval(2) }
        if let on = a.all["play"] as? Bool { if on { d.player.play() } else { d.player.pause() } }
    }
    private func did(_ d: Deck, played: Bool) {
        if let a = Told(Engine.value("tvPartyDid", ["id": now.str("id"), "key": key, "at": d.at, "playing": d.on, "ready": true, "played": played])) { steps(d, a) }
    }
    func findSubs() { beside(["call": "tvSubs", "key": key]) }
    /// Subtitles that are the film's from now on: shown at once.
    func found(_ key: String, _ name: String) {
        beside(nil)
        guard !now.all.isEmpty else { return }
        if !known.contains(where: { $0.key == key }) { known.append((key, name)) }
        pick(subtitles: key)
    }
    @Published private(set) var known: [(key: String, name: String)] = []
    @Published private(set) var using = ""
    @Published private(set) var lines: [Said] = []
    /// How they look, how late they come and what can be chosen.
    @Published private(set) var look = Told()
    @Published private(set) var sounds: [String] = []
    @Published private(set) var tone = "normal"
    @Published private(set) var sound = 0
    @Published private(set) var speed: Float = 1
    @Published private(set) var top = false
    /// "Not now" for the next episode.
    @Published var stay = false
    /// "Watch credits".
    @Published var credits = false
    /// What goes with this moment, in the corner: "intro", "credits", "next", "dozed" or nothing.
    @Published private(set) var offer = ""
    @Published private(set) var count = ""
    /// What tvSkips says about it, once its length is known.
    @Published private(set) var skips: Told?
    /// For someone who dozed off: where they last pressed a button.
    @Published private(set) var dozed: Told?
    /// It stopped by itself, and asks.
    @Published private(set) var held: Held?
    /// When it stops by itself, or at the end of this one. Goes on from one video to the next.
    @Published private(set) var sleep: Date?
    @Published private(set) var sleepEnd = false
    /// Where the intro being marked starts.
    @Published var mark: Double?
    /// It's over, and only the offer of the next one is left.
    @Published private(set) var over = false
    private var likes = Told(), done = false, skipped = false, waited = 0.0
    /// The next one starts by itself after this many seconds on offer.
    private let wait = 10.0
    weak var model: Model?
    private lazy var outside = Outside(self)
    /// The channel it's on, which also says what comes next.
    private var channel: String?
    private var key = "", turn = 0, converted = false, began = Date(), watched = 0.0

    /// - start: from the beginning, also when they were further.
    func open(_ id: String, _ key: String, start: Bool, channel: String? = nil, at: Double? = nil, itself: Bool = false) {
        Task {
            // Two asked for right after each other: only the last one.
            let mine = await leave()
            guard mine == turn else { return }
            (credits, skipped, waited, offer, skips, mark, held, over, dozed) = (false, false, 0, "", nil, nil, nil, false, nil)
            // Started by hand: a timer that already ran out, or was for the end of the last one, is forgotten.
            if !itself, sleepEnd || (sleep ?? .distantFuture) <= Date() { sleep(for: nil) }
            (self.key, on, stay, trouble, self.channel) = (key, true, false, nil, channel)
            do {
                var ask: [String: Any] = ["key": key, "byItself": itself]
                if let at { ask["at"] = at }
                if !id.isEmpty { ask["id"] = id }
                if let channel { ask["channel"] = channel }
                let n = Told(try await Engine.object("tvPlaying", ask)), s = Told(try await Engine.object("stream", ["key": key, "mode": tone])), set = Told(try await Engine.object("settings"))
                let likes = Told(try await Engine.object("tvSettings"))
                tone = likes.str("sound").isEmpty ? "normal" : likes.str("sound")
                // What a Mac opens by itself starts at once. For the rest, a look inside says what has to be converted.
                var made: Told?
                if !["mp4", "m4v", "mov"].contains((s.str("url") as NSString).pathExtension.lowercased()) { made = Told(try? await Engine.ask("convert", ["key": key])) }
                guard mine == turn else { return }
                self.likes = likes
                top = likes.yes("onTop")
                looks()
                (now, dozed, speed) = (n, n.sub("dozed"), Float(set.num("speed") ?? 1))
                outside.watch(n)
                known = n.list("subtitles").map { ($0.str("key"), $0.str("language").isEmpty ? "Subtitles" : $0.str("language")) }
                for x in s.list("subtitles") where x.yes("fits") && !known.contains(where: { $0.key == x.str("key") }) { known.append((x.str("key"), x.str("name"))) }
                put(made, s.str("url"), start && at == nil ? 0 : n.num("from") ?? 0)
                // The languages they had for this show before, or the last ones.
                let speaks = n.sub("speaks") ?? Told()
                if let other = sounds.firstIndex(where: { $0.lowercased() == speaks.str("audio").lowercased() }), other > 0 { hear(other) }
                if let first = speaks.words("subs").lazy.compactMap({ w in self.known.first { $0.name == w } }).first { await read(first.key) }
            } catch {
                guard mine == turn, let p = error as? Engine.Problem else { return }
                if p.signedOut { on = false; await model?.guarded { throw p } } else { trouble = p.text }
            }
        }
    }
    private func put(_ made: Told?, _ url: String, _ from: Double) {
        if let made { (converted, sounds) = (true, made.words("sounds")) }
        let d = Deck(made?.str("url") ?? url, from: from, speed: speed) { [weak self] in self?.ended() }
        began = Date()
        d.place = { [weak self] at, of in self?.place(at, of, false) }
        d.failed = { [weak self, weak d] in if let d { Task { await self?.mend(d, from) } } }
        deck = d
        if !converted { d.tone(tone) }
    }
    /// The window stays over the others while a film plays in it. Kept for the next one.
    func pin() { top.toggle(); _ = Engine.value("tvSettings", ["set": ["onTop": top]]) }
    /// Night mode and Clear voices. A converted film's is made anew from where it is.
    func pick(tone what: String) {
        guard what != tone else { return }
        tone = what
        _ = Engine.value("tvSettings", ["set": ["sound": what]])
        guard let d = deck else { return }
        guard converted else { return d.tone(what) }
        let (mine, at) = (turn, d.at)
        d.close()
        Task {
            let made = Told(try? await Engine.ask("convert", ["key": key, "mode": what]))
            guard mine == turn else { return }
            if let made { put(made, "", at) } else { trouble = "This Mac can't play this kind of video." }
        }
    }
    /// It doesn't play as it is: then it's converted, or more of it is.
    private func mend(_ d: Deck, _ from: Double) async {
        let mine = turn
        let made = Told(try? await Engine.ask("convert", ["key": key, "again": true, "mode": tone]))
        guard mine == turn, deck === d else { return }
        guard let made else { trouble = "This Mac can't play this kind of video."; return }
        let at = d.ready ? d.at : from
        d.close()
        put(made, "", at)
    }
    /// Tells the engine how far it is. `done`: it's left, and the other devices may know.
    private func place(_ at: Double, _ of: Double, _ done: Bool) {
        guard of > 0, !now.all.isEmpty else { return }
        watched += min(6, Date().timeIntervalSince(began))
        began = Date()
        // At once and in this order: the pages ask for it next.
        _ = Engine.value("tvPosition", ["key": key, "at": at, "of": of, "done": done])
        if watched >= (done ? 1 : 60) { _ = Engine.value("tvWatched", ["id": now.str("id"), "key": key, "seconds": Int(watched)]); watched = 0 }
    }
    /// The place is kept, and nothing plays any more.
    @discardableResult func leave() async -> Int {
        turn += 1
        let mine = turn
        side = nil
        (party, last) = ("", nil)
        if let d = deck {
            d.close()
            if d.ready, d.at > 0 { place(done ? d.long : d.at, d.long, true) }
            done = false
        }
        let made = converted
        (deck, now, known, using, lines, sounds, sound, converted, watched) = (nil, Told(), [], "", [], [], 0, false, 0)
        if made { _ = try? await Engine.ask("convertStop") }
        return mine
    }
    /// Whoever watched isn't signed in any more.
    func gone() async { outside.stop(); if await leave() == turn { on = false } }
    func close() { Task { await gone(); await model?.redraw() } }
    func keys() { beside(["call": "tvKeys", "film": true]) }
    private func ended() {
        // At its very end, wherever the player says it is.
        if let d = deck { place(d.long, d.long, true); d.close() }
        deck = nil
        if sleepEnd { sleepEnd = false; hold(end: true); return }
        guard now.sub("next") != nil, !stay else { close(); return }
        // Without playing on by itself, the next one stays on offer.
        if likes.yes("autoplay") || channel != nil { nextByItself() } else { over = true }
    }
    /// The next episode, or what's offered in its place.
    func next(itself: Bool = false) {
        let more = now.sub("next")
        guard let n = more ?? now.sub("like") else { return }
        if !itself { _ = Engine.value("tvDozed", ["back": false]) }
        open(n.str("id"), n.str("play"), start: more != nil, channel: channel, itself: itself)
    }
    private func nextByItself() {
        waited = 0
        let still = Told(Engine.value("tvStill", ["stopped": false]))
        if let still, still.yes("ask") { hold(end: false, still) } else { next(itself: true) }
    }
    /// Someone's there.
    func here() {
        guard !now.all.isEmpty else { return }
        var a: [String: Any] = ["id": now.str("id"), "key": key, "at": deck?.at ?? 0]
        if let channel { a["channel"] = channel }
        _ = Engine.value("tvAwake", a)
    }
    func sleep(for minutes: Int?) { (sleep, sleepEnd) = (minutes.map { Date().addingTimeInterval(Double($0) * 60) }, false) }
    func sleepAtEnd() { (sleep, sleepEnd) = (nil, true) }
    var sleeps: String { sleepEnd ? "At the end" : sleep.map { "\(Int(ceil(max(0, $0.timeIntervalSinceNow) / 60))) min" } ?? "" }

    private func during(_ k: String, _ at: Double) -> Bool { skips?.sub(k).map { at >= ($0.num("from") ?? 0) && at < ($0.num("to") ?? 0) - 1 } ?? false }
    var inCredits: Bool { during("credits", deck?.at ?? 0) }
    /// Twice a second: Skip intro, Skip credits, the next one or something like it, or the way back.
    func moment() {
        inStep()
        outside.tell()
        guard let d = deck, d.ready, d.long > 0, held == nil, trouble == nil, !now.all.isEmpty else { return }
        if let s = sleep, s <= Date() { sleep = nil; hold(end: false); return }
        if skips == nil { skips = Told(Engine.value("tvSkips", ["id": now.str("id"), "key": key, "of": d.long])) ?? Told() }
        let more = now.sub("next") != nil
        let from = skips?.num(credits ? "last" : "offer") ?? d.long
        let what = dozed != nil ? "dozed" : d.long > 60 && d.at >= from && !stay && (more || now.sub("like") != nil) ? "next" : during("intro", d.at) ? "intro" : during("credits", d.at) && !credits ? "credits" : ""
        if what == "intro", party.isEmpty, likes.yes("autoSkip"), !skipped, d.on, let i = skips?.sub("intro"), d.at - (i.num("from") ?? 0) < 3 {
            skipped = true
            d.jump(i.num("to") ?? d.at)
            model?.said = "Skipped the intro"
            return
        }
        if what != offer { (offer, waited) = (what, 0) }
        guard what == "next" else { return }
        if more, !sleepEnd, likes.yes("autoplay") || channel != nil {
            if d.on, !d.filling { waited += 0.5 }
            count = "Next in \(Int(ceil(max(0, wait - waited))))"
            if waited >= wait { nextByItself() }
        } else { count = more ? "Up next" : "Watch next" }
    }
    func skip() {
        guard let d = deck, let w = skips?.sub(offer) else { return }
        if offer != "credits" || !w.yes("end") { if let to = w.num("to") { d.jump(to) }; return }
        // Nothing after them: it's watched.
        done = true
        if now.sub("next") != nil { next() } else { close() }
    }
    func undoze() {
        guard let to = dozed else { return }
        Task {
            // Its own place first, then what played meanwhile is unwatched again.
            await leave()
            _ = Engine.value("tvDozed", ["back": true])
            open(to.str("id"), to.str("key"), start: false, channel: to.str("channel").isEmpty ? nil : to.str("channel"), at: to.num("at"))
        }
    }
    func awake() {
        dozed = nil
        if held != nil {
            held = nil
            if let d = deck { d.player.play(); last = (false, d.at, Date()) }
        }
        _ = Engine.value("tvDozed", ["back": false])
    }
    /// It stops: the sleep timer ran out, or was for the end of this one (`end`), or a few played in a row (`asked`).
    func hold(end: Bool, _ asked: Told? = nil) {
        guard !now.all.isEmpty else { return }
        if let d = deck { d.player.pause(); place(d.at, d.long, true) }
        offer = ""
        dozed = (asked ?? Told(Engine.value("tvStill", ["stopped": true])))?.sub("dozed")
        let more = now.sub("next")
        held = Held(
            title: asked != nil ? "Are you still watching \(now.str(channel != nil ? "channel" : "name"))?" : !end ? "Paused by the sleep timer" : now.yes("show") ? "Stopped at the end of the episode" : "Stopped at the end",
            about: asked != nil ? "Next: \(more?.str("sub") ?? "")" : channel != nil ? "Good night." : "Good night. Your place is saved.",
            go: asked != nil ? "Continue Watching" : !end ? "Keep Watching" : more != nil ? "Play Next Episode" : "", asks: asked != nil, end: end)
    }
    func goOn() { if held?.asks == true || held?.end == true { next() } else { awake() } }
    /// Marked by hand: kept with the video, for every device.
    func marked(_ call: String, _ with: [String: Any], _ words: String) {
        Task {
            guard await model?.guarded({ try await Engine.ask(call, with.merging(["key": self.key]) { a, _ in a }) }) == true else { return }
            (mark, skips) = (nil, nil)
            model?.said = words
        }
    }
    func fast(_ r: Float) { speed = r; deck?.speed = r; Task { _ = try? await Engine.ask("settings", ["set": ["speed": Double(r)]]) } }
    func read(_ which: String) async {
        (using, lines) = (which, [])
        looks()
        if which.isEmpty { return }
        let mine = turn
        let a = try? await Engine.ask("subtitles", ["key": which]) as? [[String: Any]]
        guard mine == turn, using == which else { return }
        if let a { lines = a.map { x in let t = Told(x); return Said(from: t.num("from") ?? 0, to: t.num("to") ?? 0, text: t.str("text")) } } else { using = "" }
    }
    /// Another sound track of a converted film: made anew from where it is.
    func pick(sound n: Int) { if sounds.indices.contains(n) { speaks(["audio": sounds[n]]) }; hear(n) }
    func pick(subtitles key: String) { speaks(["sub": known.first { $0.key == key }?.name ?? ""]); Task { await read(key) } }
    private func speaks(_ what: [String: Any]) { if !now.all.isEmpty { _ = Engine.value("tvSpeaks", what.merging(["id": now.str("id")]) { a, _ in a }) } }
    func hear(_ n: Int) {
        guard let d = deck, n != sound, sounds.indices.contains(n) else { return }
        sound = n
        let (mine, at) = (turn, d.at)
        d.close()
        Task {
            await model?.guarded {
                try await Engine.ask("convertSound", ["track": n])
                guard let u = URL(string: Told(try await Engine.object("stream", ["key": self.key])).str("url")), mine == self.turn else { return }
                self.put(nil, u.deletingLastPathComponent().appendingPathComponent("play.m3u8").absoluteString, at)
            }
        }
    }
    func looks(_ change: [String: Any] = [:]) { look = Told(Engine.value("tvCaptions", change.merging(["key": using]) { a, _ in a })) ?? look }
    func saying(_ now: Double) -> String { let t = now - (look.num("late") ?? 0); return lines.filter { $0.from <= t && t < $0.to }.map(\.text).joined(separator: "\n") }
}

/// What it says when it stopped by itself, and what goes on from there.
struct Held { let title: String, about: String, go: String, asks: Bool, end: Bool }

/// The Mac's own player, with its controls: volume, picture in picture, full screen.
private struct Screen: NSViewRepresentable {
    let player: AVPlayer
    func makeNSView(context: Context) -> AVPlayerView {
        let v = AVPlayerView()
        v.controlsStyle = .floating
        v.showsFullScreenToggleButton = true
        v.allowsPictureInPicturePlayback = true
        // Outside tells it, with the film's name and picture.
        v.updatesNowPlayingInfoCenter = false
        v.player = player
        return v
    }
    func updateNSView(_ v: AVPlayerView, context: Context) { if v.player !== player { v.player = player } }
    static func dismantleNSView(_ v: AVPlayerView, coordinator: ()) { v.player = nil }
}

/// Keeps the window it's in over the others, until it's gone from it.
private struct Above: NSViewRepresentable {
    let on: Bool
    final class Mark: NSView {
        var on = false { didSet { host?.level = on ? .floating : .normal } }
        private weak var host: NSWindow?
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if host !== window { host?.level = .normal }
            host = window
            host?.level = on ? .floating : .normal
        }
    }
    func makeNSView(context: Context) -> Mark { let v = Mark(); v.on = on; return v }
    func updateNSView(_ v: Mark, context: Context) { if v.on != on { v.on = on } }
    static func dismantleNSView(_ v: Mark, coordinator: ()) { v.on = false }
}

struct FilmPage: View {
    @ObservedObject var film: Film
    @State private var keys: Any?
    @State private var bar = true
    @State private var used = Date()
    private let tick = Timer.publish(every: 0.5, on: .main, in: .common).autoconnect()

    var body: some View {
        ZStack {
            Color.black
            if let d = film.deck { Watching(film: film, deck: d).id(ObjectIdentifier(d)) }
            if let t = film.trouble { Text(t).font(.system(size: 16, weight: .semibold)).multilineTextAlignment(.center).frame(maxWidth: 460) } else if film.deck == nil, !film.over, film.held == nil { ProgressView() }
            Offer(film: film)
            top.opacity(bar || film.trouble != nil ? 1 : 0).animation(.easeOut(duration: 0.2), value: bar).frame(maxHeight: .infinity, alignment: .top)
            if let p = film.side, let m = film.model { Beside(page: p, model: m, close: { film.beside(nil) }).id(ObjectIdentifier(p)).frame(maxWidth: .infinity, alignment: .trailing).transition(.move(edge: .trailing)) }
            if let h = film.held { stopped(h) }
            if let s = film.model?.said {
                Text(s).padding(.horizontal, 18).padding(.vertical, 10).background(Color(0x2A2636), in: RoundedRectangle(cornerRadius: 12)).padding(.top, 70).frame(maxHeight: .infinity, alignment: .top).allowsHitTesting(false)
            }
        }
        .foregroundStyle(.white)
        .background(Above(on: film.top))
        .onContinuousHover { _ in (used, bar) = (Date(), true) }
        .onReceive(tick) { now in film.moment(); if bar, film.side == nil, film.deck?.on == true, now.timeIntervalSince(used) > 3 { bar = false } }
        .onAppear { keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { press($0) ? nil : $0 } }
        .onDisappear { if let k = keys { NSEvent.removeMonitor(k) } }
    }
    private func stopped(_ h: Held) -> some View {
        VStack(spacing: 12) {
            if !h.asks { Image(systemName: "moon.fill").font(.system(size: 44)) }
            Text(h.title).font(.system(size: 28, weight: .heavy))
            Text(h.about).foregroundStyle(Color.dim)
            if let d = film.dozed { Text("Dozed off? You last pressed a button at \(d.str("text")).").foregroundStyle(Color.dim) }
            HStack(spacing: 10) {
                if !h.go.isEmpty { Worded(nil, h.go, main: true) { film.here(); film.goOn() } }
                if film.dozed != nil { Worded(nil, "Go Back There") { film.undoze() } }
                Worded(nil, h.asks ? "I'm Done" : "Close") { film.close() }
            }
            .padding(.top, 10)
        }
        .font(.system(size: 16)).multilineTextAlignment(.center).padding(32).frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.black.opacity(0.92))
    }
    /// The subtitles' timing and look.
    @ViewBuilder private var captions: some View {
        if !film.using.isEmpty {
            Section("Timing: \(film.look.str("words"))") {
                Button("Earlier") { film.looks(["by": -0.25]) }
                Button("Later") { film.looks(["by": 0.25]) }
                Button("Reset") { film.looks(["by": 0]) }
            }
        }
        ForEach(Array(film.look.list("choices").enumerated()), id: \.offset) { _, c in
            Picker(c.str("name"), selection: Binding(get: { c.str("on") }, set: { film.looks(["look": [c.str("what"): $0]]) })) {
                ForEach(c.list("all").map { ($0.str("is"), $0.str("name")) }, id: \.0) { Text($0.1).tag($0.0) }
            }
            .pickerStyle(.menu)
        }
        if film.now.yes("findSubs") { Divider(); Button("Find Subtitles Online…") { film.findSubs() } }
    }
    /// The sleep timer, and marking what can be skipped.
    @ViewBuilder private var more: some View {
        Menu("Sleep Timer") {
            Button("Off") { film.sleep(for: nil) }
            ForEach([15, 30, 45, 60, 90], id: \.self) { n in Button(n < 60 ? "\(n) minutes" : n == 60 ? "1 hour" : "1 hour \(n - 60) minutes") { film.sleep(for: n) } }
            Button(film.now.yes("show") ? "End of episode" : "End of movie") { film.sleepAtEnd() }
        }
        Picker("Night Mode and Voices", selection: Binding(get: { film.tone }, set: { film.pick(tone: $0) })) {
            Text("Normal").tag("normal")
            Text("Night mode: loud scenes quieter, quiet voices louder").tag("night")
            Text("Clear voices: dialogue lifted over music and effects").tag("voices")
        }
        .pickerStyle(.menu)
        let s = film.skips ?? Told()
        if film.now.yes("show") {
            Section(known(s, "intro", "Intro")) {
                if s.yes("canMark"), let d = film.deck {
                    Button("Intro Starts Here") { film.mark = d.at.rounded(.down); film.model?.said = "Now go to its end, and choose “Intro Ends Here”" }
                    if let m = film.mark { Button("Intro Ends Here (from \(clock(m)))") { film.marked("tvMarkIntro", ["from": m, "to": d.at], "Intro marked. “Skip Intro” now shows in every episode") } }
                    if s.yes("myIntro") { Button("Remove This Intro Mark") { film.marked("tvMarkIntro", [:], "Intro mark removed") } }
                }
            }
        }
        Section(known(s, "credits", "Credits")) {
            if s.yes("canMark"), let d = film.deck {
                Button("Credits Start Here") { if d.long > d.at + 5 { film.marked("tvMarkCredits", ["last": d.long - d.at], "Credits marked") } }
                if s.yes("myCredits") { Button("Remove This Credits Mark") { film.marked("tvMarkCredits", [:], "Credits mark removed") } }
            }
        }
        if !film.now.str("together").isEmpty { Divider(); Button(film.party.isEmpty ? film.now.str("together") : "Watch party…") { film.together() } }
    }
    private func known(_ s: Told, _ k: String, _ name: String) -> String { s.sub(k).map { "\(name): \(clock($0.num("from") ?? 0))–\(clock($0.num("to") ?? 0)) · \($0.str("how"))" } ?? "\(name): not found yet" }
    private var top: some View {
        HStack(spacing: 10) {
            Round("chevron.left", "Back (Esc)", bare: true) { film.close() }
            VStack(alignment: .leading, spacing: 1) { Text(film.now.str("name")).font(.system(size: 19, weight: .heavy)); Text([film.now.str("line"), film.now.str("channel")].filter { !$0.isEmpty }.joined(separator: " · ")).font(.system(size: 13)).foregroundStyle(Color.dim) }.lineLimit(1)
            Spacer()
            if film.sounds.count > 1 { choose("waveform", "Sound") { Picker("Sound", selection: Binding(get: { film.sound }, set: { film.pick(sound: $0) })) { ForEach(Array(film.sounds.enumerated()), id: \.offset) { Text($0.element).tag($0.offset) } }.pickerStyle(.inline) } }
            if !film.known.isEmpty || film.now.yes("findSubs") { choose("captions.bubble", "Subtitles") { Picker("Subtitles", selection: Binding(get: { film.using }, set: { film.pick(subtitles: $0) })) { Text("Off").tag(""); ForEach(film.known, id: \.key) { Text($0.name).tag($0.key) } }.pickerStyle(.inline); captions } }
            choose("speedometer", "Speed") { Picker("Speed", selection: Binding(get: { film.speed }, set: { film.fast($0) })) { ForEach(speeds, id: \.self) { Text(speedWords($0)).tag($0) } }.pickerStyle(.inline) }
            if !film.party.isEmpty { Chip(film.party, on: true) { film.together() } }
            if !film.sleeps.isEmpty { Label(film.sleeps, systemImage: "moon.fill").font(.system(size: 13, weight: .bold)) }
            choose("slider.horizontal.3", "Sleep Timer and Skipping") { more }
            Round(film.top ? "pin.fill" : "pin", film.top ? "Always on Top Is On (T)" : "Always on Top (T)", bare: true) { film.pin() }
            if film.now.sub("next") != nil { Round("forward.end.fill", "Next Episode (N)", bare: true) { film.next() } }
        }
        // Beside the window's own buttons.
        .padding(.leading, 78).padding(.trailing, 16).padding(.top, 8).padding(.bottom, 30).background(LinearGradient(colors: [.black.opacity(0.78), .clear], startPoint: .top, endPoint: .bottom))
    }
    private func choose<C: View>(_ icon: String, _ words: String, @ViewBuilder _ all: () -> C) -> some View { Menu(content: all) { RoundIcon(icon: icon, bare: true) }.menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().help(words).accessibilityLabel(words) }

    private func press(_ e: NSEvent) -> Bool {
        guard let w = e.window, w.isKeyWindow, w.attachedSheet == nil, w.identifier?.rawValue.contains("Settings") != true, e.modifierFlags.intersection([.command, .option, .control]).isEmpty else { return false }
        (used, bar) = (Date(), true)
        if !e.isARepeat { film.here() }
        if film.side != nil {
            if e.keyCode == 53 { film.beside(nil); return true }
            return false
        }
        if e.keyCode == 53 {
            // Out of full screen first, as everywhere on a Mac.
            if w.styleMask.contains(.fullScreen) { w.toggleFullScreen(nil) } else { film.close() }
            return true
        }
        // Return is for the button that's offered.
        if e.keyCode == 36 || e.keyCode == 76 {
            if let h = film.held { if h.go.isEmpty { film.close() } else { film.goOn() }; return true }
            switch film.offer {
            case "": return false
            case "next": film.next()
            case "dozed": film.undoze()
            default: film.skip()
            }
            return true
        }
        guard film.held == nil, let d = film.deck else { return false }
        switch e.keyCode {
        case 49: d.toggle()
        case 123: d.jump(d.at - 10)
        case 124: d.jump(d.at + 10)
        case 126: d.player.volume = min(1, d.player.volume + 0.05)
        case 125: d.player.volume = max(0, d.player.volume - 0.05)
        default:
            switch e.charactersIgnoringModifiers?.lowercased() {
            case "m": d.player.isMuted.toggle()
            case "n": film.next()
            case "t": film.pin()
            case "f": w.toggleFullScreen(nil)
            default: return false
            }
        }
        return true
    }
}
/// A page beside the film. It has a head of its own, and less room at its edges.
private struct Beside: View {
    @ObservedObject var page: Page
    let model: Model, close: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack { Text(page.title).font(.system(size: 20, weight: .heavy)); Spacer(); Round("xmark", "Close (Esc)", bare: true, act: close) }.padding(.leading, 20).padding(.trailing, 12).padding(.top, 14)
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if let a = page.answer { PlainPage(model: model, a: a.with("plain", a.list("plain").filter { $0.str("big").isEmpty }.map(\.all))) }
                    else if let t = page.trouble { Text(t).foregroundStyle(.red).padding(.horizontal, 48) }
                    else { ProgressView().frame(maxWidth: .infinity).padding(40) }
                }
                .padding(.horizontal, -28).padding(.bottom, 20)
            }
        }
        .frame(width: 440).frame(maxHeight: .infinity, alignment: .top).background(Color(0x17151F).opacity(0.97)).clipped()
    }
}
private struct Watching: View {
    @ObservedObject var film: Film
    @ObservedObject var deck: Deck
    @State private var high = 640.0
    var body: some View {
        ZStack {
            Screen(player: deck.player)
            if deck.filling, deck.ready, film.trouble == nil, film.now.sub("tile") != nil { Peek(film: film, at: deck.at) }
            if deck.filling, film.trouble == nil { ProgressView().allowsHitTesting(false) }
            GeometryReader { g in Color.clear.onAppear { high = g.size.height }.onChange(of: g.size.height) { high = $0 } }.allowsHitTesting(false)
            let words = film.saying(deck.at)
            if !words.isEmpty {
                let look = film.look, bg = look.str("bg")
                Text(words).font(.system(size: min(max(high * (look.num("part") ?? 0.042), look.num("least") ?? 18), look.num("most") ?? 46), weight: .semibold))
                    .foregroundColor(look.str("color") == "#ffe14d" ? Color(red: 1, green: 0.88, blue: 0.3) : .white).multilineTextAlignment(.center)
                    .shadow(color: .black.opacity(bg == "shadow" ? 1 : bg == "none" ? 0.55 : 0), radius: bg == "shadow" ? 4 : 2, y: 1)
                    .padding(.horizontal, 12).padding(.vertical, 2).background(Color.black.opacity(bg == "box" ? 0.6 : 0)).clipShape(RoundedRectangle(cornerRadius: 8))
                    .padding(.horizontal, 40).padding(.bottom, 96).padding(.trailing, film.side == nil ? 0 : 440).frame(maxHeight: .infinity, alignment: .bottom).allowsHitTesting(false)
            }
        }
    }
}
/// What the film shows there, while the film itself is still on its way to that place. The bar is the Mac's own, so it's in the middle.
private struct Peek: View {
    @ObservedObject var film: Film
    let at: Double
    @State private var sheet: NSImage?
    @State private var of = ""
    var body: some View {
        let t = film.now.sub("tile") ?? Told(), wide = Int(t.num("wide") ?? 0), high = Int(t.num("high") ?? 0), cols = max(1, Int(t.num("cols") ?? 1)), each = max(1, cols * Int(t.num("rows") ?? 1))
        let which = max(0, min(Int(t.num("n") ?? 1) - 1, Int((at / max(1, t.num("every") ?? 10)).rounded()))), here = which % each
        let keys = film.now.words("sheets"), key = which / each < keys.count ? keys[which / each] : ""
        VStack(spacing: 8) {
            Group {
                if of == key, let p = sheet?.cgImage(forProposedRect: nil, context: nil, hints: nil)?.cropping(to: CGRect(x: here % cols * wide, y: here / cols * high, width: wide, height: high)) { Image(decorative: p, scale: 1).resizable() } else { Color.black }
            }
            .frame(width: Double(wide) * 1.5, height: Double(high) * 1.5).clipShape(RoundedRectangle(cornerRadius: 10)).overlay(RoundedRectangle(cornerRadius: 10).stroke(.white, lineWidth: 2)).shadow(radius: 16)
            Text(clock(at)).font(.system(size: 20, weight: .heavy))
        }
        .opacity(of == key && sheet != nil ? 1 : 0).allowsHitTesting(false)
        // As large as they are: the small ones are cut out of it.
        .task(id: key) { if !key.isEmpty, let i = await Pictures.get(["art:\(key)"], 4000), !Task.isCancelled { (sheet, of) = (i, key) } }
    }
}
/// What goes with this moment, in the corner.
private struct Offer: View {
    @ObservedObject var film: Film
    var body: some View {
        Group {
            switch film.offer {
            case "": EmptyView()
            case "next": card { next }
            case "dozed":
                card {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Did you doze off?").font(.system(size: 18, weight: .heavy))
                        Text("You last pressed a button at \(film.dozed?.str("text") ?? "").").font(.system(size: 13)).foregroundStyle(Color.dim)
                        HStack { Worded(nil, "Go Back There", main: true) { film.undoze() }; Worded(nil, "Not Now") { film.awake() } }.padding(.top, 6)
                    }
                    .padding(6)
                }
            default: Worded("forward.fill", film.offer == "intro" ? "Skip Intro" : "Skip Credits", main: true) { film.here(); film.skip() }
            }
        }
        // Over the subtitles, also when they're two lines.
        .padding(28).padding(.bottom, 150).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
    }
    private func card<C: View>(@ViewBuilder _ all: () -> C) -> some View { all().padding(12).background(Color.paper.opacity(0.96), in: RoundedRectangle(cornerRadius: 18)) }
    @ViewBuilder private var next: some View {
        let more = film.now.sub("next")
        if let n = more ?? film.now.sub("like") {
            HStack(spacing: 16) {
                Face(c: n, wide: 256)
                VStack(alignment: .leading, spacing: 6) {
                    Text(film.count).font(.system(size: 13, weight: .heavy)).foregroundStyle(Color(0xD9C7FF))
                    Text(n.str(more != nil ? "sub" : "name")).font(.system(size: 15, weight: .semibold)).lineLimit(2).frame(maxWidth: 250, alignment: .leading)
                    HStack {
                        Worded(nil, "Play Now", main: true) { film.here(); film.next() }
                        if film.over { Worded(nil, "Close") { film.close() } }
                        else if film.inCredits { Worded(nil, "Watch Credits") { film.here(); film.credits = true } }
                        else { Worded(nil, "Not Now") { film.here(); film.stay = true } }
                    }
                    .padding(.top, 6)
                }
            }
        }
    }
}
