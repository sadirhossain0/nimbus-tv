import AppKit
import AVKit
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
    private var kept = Date(), closed = false, broken = false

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
        if ready, t.isFinite { set(\.at, t) }
        if ready, was && !on || on && Date().timeIntervalSince(kept) > 5 { kept = Date(); place?(at, long) }
    }
    func toggle() { if on { player.pause() } else { player.play() } }
    func jump(_ to: Double) {
        at = min(max(0, to), max(0, long - 0.1))
        player.seek(to: Self.time(at), toleranceBefore: .zero, toleranceAfter: .zero)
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
    @Published private(set) var known: [(key: String, name: String)] = []
    @Published private(set) var using = ""
    @Published private(set) var lines: [Said] = []
    @Published private(set) var sounds: [String] = []
    @Published private(set) var sound = 0
    @Published private(set) var speed: Float = 1
    /// "Not now" for the next episode.
    @Published var stay = false
    weak var model: Model?
    /// The channel it's on, which also says what comes next.
    private var channel: String?
    private var key = "", turn = 0, converted = false, began = Date(), watched = 0.0

    /// - start: from the beginning, also when they were further.
    func open(_ id: String, _ key: String, start: Bool, channel: String? = nil) {
        Task {
            await leave()
            let mine = turn
            (self.key, on, stay, trouble, self.channel) = (key, true, false, nil, channel)
            do {
                var ask: [String: Any] = ["key": key]
                if !id.isEmpty { ask["id"] = id }
                if let channel { ask["channel"] = channel }
                let n = Told(try await Engine.object("tvPlaying", ask)), s = Told(try await Engine.object("stream", ["key": key])), set = Told(try await Engine.object("settings"))
                // What a Mac opens by itself starts at once. For the rest, a look inside says what has to be converted.
                var made: Told?
                if !["mp4", "m4v", "mov"].contains((s.str("url") as NSString).pathExtension.lowercased()) { made = Told(try? await Engine.ask("convert", ["key": key])) }
                guard mine == turn else { return }
                (now, speed) = (n, Float(set.num("speed") ?? 1))
                known = n.list("subtitles").map { ($0.str("key"), $0.str("language").isEmpty ? "Subtitles" : $0.str("language")) }
                for x in s.list("subtitles") where x.yes("fits") && !known.contains(where: { $0.key == x.str("key") }) { known.append((x.str("key"), x.str("name"))) }
                put(made, s.str("url"), start ? 0 : n.num("from") ?? 0)
                if let first = known.first { await read(first.key) }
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
    }
    /// It doesn't play as it is: then it's converted, or more of it is.
    private func mend(_ d: Deck, _ from: Double) async {
        let mine = turn
        let made = Told(try? await Engine.ask("convert", ["key": key, "again": true]))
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
    func leave() async {
        turn += 1
        if let d = deck {
            d.close()
            if d.ready, d.at > 0 { place(d.at, d.long, true) }
        }
        let made = converted
        (deck, now, known, using, lines, sounds, sound, converted, watched) = (nil, Told(), [], "", [], [], 0, false, 0)
        if made { _ = try? await Engine.ask("convertStop") }
    }
    func close() { Task { await leave(); on = false; await model?.redraw() } }
    private func ended() {
        // At its very end, wherever the player says it is.
        if let d = deck { place(d.long, d.long, true); d.close() }
        deck = nil
        if now.sub("next") != nil, !stay { next() } else { close() }
    }
    func next() { if let n = now.sub("next") { open(n.str("id"), n.str("play"), start: channel != nil, channel: channel) } }
    func fast(_ r: Float) { speed = r; deck?.speed = r; Task { _ = try? await Engine.ask("settings", ["set": ["speed": Double(r)]]) } }
    func read(_ which: String) async {
        (using, lines) = (which, [])
        if which.isEmpty { return }
        let mine = turn
        let a = try? await Engine.ask("subtitles", ["key": which]) as? [[String: Any]]
        guard mine == turn, using == which else { return }
        if let a { lines = a.map { x in let t = Told(x); return Said(from: t.num("from") ?? 0, to: t.num("to") ?? 0, text: t.str("text")) } } else { using = "" }
    }
    /// Another sound track of a converted film: made anew from where it is.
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
    func saying(_ t: Double) -> String { lines.filter { $0.from <= t && t < $0.to }.map(\.text).joined(separator: "\n") }
}

/// The Mac's own player, with its controls: volume, picture in picture, full screen.
private struct Screen: NSViewRepresentable {
    let player: AVPlayer
    func makeNSView(context: Context) -> AVPlayerView {
        let v = AVPlayerView()
        v.controlsStyle = .floating
        v.showsFullScreenToggleButton = true
        v.allowsPictureInPicturePlayback = true
        v.player = player
        return v
    }
    func updateNSView(_ v: AVPlayerView, context: Context) { if v.player !== player { v.player = player } }
    static func dismantleNSView(_ v: AVPlayerView, coordinator: ()) { v.player = nil }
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
            if let t = film.trouble { Text(t).font(.system(size: 16, weight: .semibold)).multilineTextAlignment(.center).frame(maxWidth: 460) } else if film.deck == nil { ProgressView() }
            top.opacity(bar || film.trouble != nil ? 1 : 0).animation(.easeOut(duration: 0.2), value: bar).frame(maxHeight: .infinity, alignment: .top)
        }
        .foregroundStyle(.white)
        .onContinuousHover { _ in (used, bar) = (Date(), true) }
        .onReceive(tick) { now in if bar, film.deck?.on == true, now.timeIntervalSince(used) > 3 { bar = false } }
        .onAppear { keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { press($0) ? nil : $0 } }
        .onDisappear { if let k = keys { NSEvent.removeMonitor(k) } }
    }
    private var top: some View {
        HStack(spacing: 10) {
            Round("chevron.left", "Back (Esc)", bare: true) { film.close() }
            VStack(alignment: .leading, spacing: 1) { Text(film.now.str("name")).font(.system(size: 19, weight: .heavy)); Text([film.now.str("line"), film.now.str("channel")].filter { !$0.isEmpty }.joined(separator: " · ")).font(.system(size: 13)).foregroundStyle(Color.dim) }.lineLimit(1)
            Spacer()
            if film.sounds.count > 1 { choose("waveform", "Sound") { Picker("Sound", selection: Binding(get: { film.sound }, set: { film.hear($0) })) { ForEach(Array(film.sounds.enumerated()), id: \.offset) { Text($0.element).tag($0.offset) } }.pickerStyle(.inline) } }
            if !film.known.isEmpty { choose("captions.bubble", "Subtitles") { Picker("Subtitles", selection: Binding(get: { film.using }, set: { w in Task { await film.read(w) } })) { Text("Off").tag(""); ForEach(film.known, id: \.key) { Text($0.name).tag($0.key) } }.pickerStyle(.inline) } }
            choose("speedometer", "Speed") { Picker("Speed", selection: Binding(get: { film.speed }, set: { film.fast($0) })) { ForEach(speeds, id: \.self) { Text(speedWords($0)).tag($0) } }.pickerStyle(.inline) }
            if film.now.sub("next") != nil { Round("forward.end.fill", "Next Episode (N)", bare: true) { film.next() } }
        }
        // Beside the window's own buttons.
        .padding(.leading, 78).padding(.trailing, 16).padding(.top, 8).padding(.bottom, 30).background(LinearGradient(colors: [.black.opacity(0.78), .clear], startPoint: .top, endPoint: .bottom))
    }
    private func choose<C: View>(_ icon: String, _ words: String, @ViewBuilder _ all: () -> C) -> some View { Menu(content: all) { RoundIcon(icon: icon, bare: true) }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help(words).accessibilityLabel(words) }

    private func press(_ e: NSEvent) -> Bool {
        guard let w = e.window, w.isKeyWindow, w.attachedSheet == nil, w.identifier?.rawValue.contains("Settings") != true, e.modifierFlags.intersection([.command, .option, .control]).isEmpty else { return false }
        (used, bar) = (Date(), true)
        if e.keyCode == 53 {
            // Out of full screen first, as everywhere on a Mac.
            if w.styleMask.contains(.fullScreen) { w.toggleFullScreen(nil) } else { film.close() }
            return true
        }
        guard let d = film.deck else { return false }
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
            case "f": w.toggleFullScreen(nil)
            default: return false
            }
        }
        return true
    }
}
private struct Watching: View {
    @ObservedObject var film: Film
    @ObservedObject var deck: Deck
    /// How long before the end the next episode is offered.
    private let soon = 20.0
    var body: some View {
        ZStack {
            Screen(player: deck.player)
            if deck.filling, film.trouble == nil { ProgressView().allowsHitTesting(false) }
            let words = film.saying(deck.at)
            if !words.isEmpty {
                Text(words).font(.system(size: 27, weight: .semibold)).multilineTextAlignment(.center).shadow(color: .black, radius: 3, y: 1).shadow(color: .black, radius: 1)
                    .padding(.horizontal, 40).padding(.bottom, 96).frame(maxHeight: .infinity, alignment: .bottom).allowsHitTesting(false)
            }
            if let n = film.now.sub("next"), deck.long > 60, deck.long - deck.at < soon, !film.stay {
                HStack(spacing: 16) {
                    Face(c: n, wide: 256)
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Up next").font(.system(size: 13, weight: .heavy)).foregroundStyle(Color(0xD9C7FF))
                        Text(n.str("sub")).font(.system(size: 15, weight: .semibold)).lineLimit(2).frame(maxWidth: 230, alignment: .leading)
                        HStack { Worded(nil, "Play Now", main: true) { film.next() }; Worded(nil, "Not Now") { film.stay = true } }.padding(.top, 6)
                    }
                }
                .padding(12).background(Color.paper.opacity(0.96), in: RoundedRectangle(cornerRadius: 18)).padding(28).padding(.bottom, 90).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
            }
        }
    }
}
