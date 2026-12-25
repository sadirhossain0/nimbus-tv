import AppKit
import SwiftUI
import UniformTypeIdentifiers

/// What the engine answers: read by name, with something sensible for what isn't there.
struct Told: Equatable {
    let all: [String: Any]
    init(_ all: [String: Any] = [:]) { self.all = all }
    init?(_ any: Any?) { guard let d = any as? [String: Any] else { return nil }; all = d }
    static func == (a: Told, b: Told) -> Bool { NSDictionary(dictionary: a.all).isEqual(to: b.all) }
    func str(_ k: String) -> String { all[k] as? String ?? "" }
    func yes(_ k: String) -> Bool { all[k] as? Bool ?? false }
    func num(_ k: String) -> Double? { (all[k] as? NSNumber)?.doubleValue }
    func sub(_ k: String) -> Told? { Told(all[k]) }
    func list(_ k: String) -> [Told] { (all[k] as? [Any] ?? []).compactMap { Told($0) } }
    func words(_ k: String) -> [String] { all[k] as? [String] ?? [] }
    func numbers(_ k: String) -> [Int] { (all[k] as? [NSNumber] ?? []).map(\.intValue) }
    func with(_ k: String, _ v: Any?) -> Told { var d = all; d[k] = v; return Told(d) }
}

struct Trouble { let text: String, details: String }
/// Things to fill in, over the page.
struct Filling: Identifiable {
    let id = UUID()
    let view: AnyView
}
struct Sure { let title: String, about: String, yes: String, act: @MainActor () -> Void }

/// A card that was chosen: its picture goes on to the page it opens.
private struct Lifted { weak var spot: FlightSpot?; let image: NSImage, from: CGRect, poster: Bool, since = Date() }

/// One page: what the engine is asked for it, and what it answered.
@MainActor
final class Page: ObservableObject, Identifiable {
    @Published var call: Told
    @Published var answer: Told?
    @Published var trouble: String?
    /// Scrolled away from its top.
    @Published var down = false
    /// It's been there for a moment: nothing comes in any more.
    var settled = false
    fileprivate var turn = 0
    init(_ call: [String: Any]) { self.call = Told(call) }
    var kind: String { call.str("call") }
    /// The card its picture came from: it goes back there.
    fileprivate var card: Lifted?
    var mark: String { "\(UInt(bitPattern: ObjectIdentifier(self).hashValue)) " }
    var under: Bool { kind == "tvTitle" || kind == "tvHome" && answer?.sub("hero") != nil }
    var title: String {
        if let n = answer?.str("name"), !n.isEmpty { return n }
        return ["tvHome": "Home", "tvSearch": "Search", "tvCollections": "Collections", "tvUpcoming": "New & coming up", "tvSort": "Sort downloads", "tvAddPage": "Add movies & shows", "tvChannels": "Channels", "tvProfiles": "Profiles"][kind] ?? "Nimbus TV"
    }
}

@MainActor
final class Model: ObservableObject {
    enum Stage { case loading, signIn, who, app }
    enum Step { case phone, qr, code, password }
    @Published private(set) var stage = Stage.loading
    @Published private(set) var step = Step.phone
    @Published private(set) var hint = ""
    @Published private(set) var dots: [String] = []
    @Published private(set) var busy = false
    @Published var trouble: Trouble?
    @Published var sure: Sure?
    @Published var form: Filling?
    @Published var said: String?
    /// Something not in the library: only what it's about.
    @Published var about: Told?
    @Published private(set) var people = Told()
    @Published private(set) var pages: [Page] = []
    @Published private(set) var settings = Told()
    let film = Film()
    let demo: Bool
    private var refreshing = false, listening = false, toldKeep = false
    private var scanning: Task<Void, Never>?

    /// The look with the places beside the pages.
    var beside: Bool { people.str("layout") == "sidebar" }
    /// What the buttons are on: the page, or the panel beside the film.
    private(set) lazy var phones = Phones(self)
    var here: Page? { film.side ?? pages.last }
    /// The card that was chosen just now.
    private var lifted: Lifted?
    var me: Told? { people.list("list").first { $0.str("id") == people.str("active") } }
    static let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent(Me.inPlace ? Me.id : Me.name)

    init(demo: Bool) {
        self.demo = demo
        let folder = demo ? FileManager.default.temporaryDirectory.appendingPathComponent("nimbus-tv-demo-\(ProcessInfo.processInfo.processIdentifier)") : Self.folder
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        at = folder
        _ = Engine.now("settings", ["at": folder.appendingPathComponent("settings.json").path])
        film.model = self
    }
    private let at: URL

    // MARK: Start and problems

    func start() async {
        guard stage == .loading else { return }
        var saved = demo ? nil : Keep.read()
        if saved == nil, !demo { await guarded { saved = try await self.takeOver() } }
        // An unreadable saved sign-in shouldn't stop a new one.
        if await !begin(saved), saved != nil { await begin(nil) }
        if stage == .loading { show(.phone) }
    }
    /// The sign-in, settings and the rest of the app this one replaces.
    private func takeOver() async throws -> String? {
        guard try await Engine.ask("carryOver", ["app": "tv"]) as? Bool == true, let earlier = await Task.detached(operation: { Earlier.find("Nimbus TV") }).value else { return nil }
        return try await Engine.ask("carryOver", ["app": "tv", "earlier": earlier, "cache": at.appendingPathComponent("cache").path]) as? String
    }
    @discardableResult private func begin(_ saved: String?) async -> Bool {
        await guarded {
            let device = "Nimbus TV on \(Host.current().localizedName ?? "a Mac")"
            var ask: [String: Any] = ["app": "tv", "device": device, "cache": self.at.appendingPathComponent("cache").path, "demo": self.demo]
            if let saved { ask["saved"] = saved }
            if Told(try await Engine.object("start", ask)).yes("signedIn") { await self.enter() } else { self.show(.phone) }
        }
    }
    /// Shows what went wrong instead of throwing.
    @discardableResult func guarded(_ work: @MainActor () async throws -> Void) async -> Bool {
        do { try await work(); return true } catch {
            let p = error as? Engine.Problem ?? Engine.Problem(text: error.localizedDescription, code: "")
            if p.signedOut { await signedOut() }
            if p.code != "CANCELLED" { trouble = Trouble(text: p.text, details: "\(Me.name) (macOS \(ProcessInfo.processInfo.operatingSystemVersionString)): \(p.code)") }
            return false
        }
    }
    private func save(_ text: String) {
        if demo || text.isEmpty || Keep.write(text) || toldKeep { return }
        toldKeep = true
        trouble = Trouble(text: "Your Mac couldn't keep your sign-in, so you'll need to sign in again next time.", details: "KEYCHAIN")
    }
    private func enter() async {
        // Who's watching comes before the app, not after a glance at it.
        let p = Told(try? await Engine.ask("tvProfiles"))
        if let p { people = p }
        section(["call": "tvHome"])
        stage = p?.yes("ask") == true ? .who : .app
        Task { await readSettings() }
        Task { await refresh() }
        listen()
    }
    /// Reads what's new in Telegram.
    func refresh() async {
        guard !refreshing else { return }
        refreshing = true
        do {
            save(Told(try await Engine.object("ready")).str("saved"))
            try await Engine.ask("refresh")
        } catch {
            let p = error as? Engine.Problem ?? Engine.Problem(text: "", code: "CANCELLED")
            if p.signedOut { await guarded { throw p } }
            // Home says what's wrong while there's nothing to show.
            else if p.code != "CANCELLED", here?.answer?.list("rows").isEmpty == false { said = p.text }
        }
        refreshing = false
        await redraw()
    }
    /// Draws again whenever the engine knows something new.
    private func listen() {
        Task { await watchGoing() }
        guard !listening else { return }
        listening = true
        Task {
            var seen = 0
            while true {
                do {
                    let now = (try await Engine.ask("tvWait", ["seen": seen]) as? NSNumber)?.intValue ?? seen
                    if now == seen { continue }
                    seen = now
                } catch { seen = 0; try? await Task.sleep(nanoseconds: 1_000_000_000) } // Signed out: it starts again with the next account.
                await redraw()
                try? await Task.sleep(nanoseconds: 250_000_000)
            }
        }
        Task {
            while true {
                try? await Task.sleep(nanoseconds: 300_000_000_000)
                if stage == .app { await refresh() }
            }
        }
    }
    func redraw() async {
        guard stage == .app || stage == .who else { return }
        if let p = Told(try? await Engine.ask("tvProfiles")), stage == .app || stage == .who {
            if p != people { people = p }
            let to: Stage = p.yes("ask") ? .who : .app
            if stage != to { stage = to }
        }
        if let p = here { await fill(p) }
        await lookForParty()
    }
    /// What's being added or downloaded, over the corner of the pages.
    @Published private(set) var going: String?
    func watchGoing() async {
        while !Task.isCancelled {
            var words: String?
            if stage == .app, !film.on, let a = Told(try? await Engine.ask("tvGoing")) {
                words = a.str("words")
                if let p = a.num("part"), words?.contains("%") == false { words! += " · \(Int(p * 100))%" }
            }
            if words != going { going = words }
            try? await Task.sleep(nanoseconds: 2_000_000_000)
        }
    }
    /// The watch party this is in, or could be in: what's under the pages. And its video, when that comes on.
    @Published private(set) var party: Told?
    private func lookForParty() async {
        guard stage == .app, !film.on, let a = Told(try? await Engine.ask("tvParty")) else { return }
        if !a.str("say").isEmpty { said = a.str("say") }
        if party != a.sub("bar") { party = a.sub("bar") }
        if let to = a.sub("open"), !film.on { film.open(to.str("id"), to.str("key"), start: false) }
    }
    func signOut() async {
        stage = .loading
        _ = try? await Engine.ask("signOut")
        await signedOut()
    }
    private func signedOut() async {
        await film.gone()
        (pages, people, form, sure, about) = ([], Told(), nil, nil, nil)
        Pictures.forget()
        if !demo { Keep.clear() }
        await begin(nil)
    }

    // MARK: Signing in

    func show(_ s: Step, _ about: String = "") {
        scanning?.cancel()
        // The code stays while it goes.
        if s == .qr { dots = [] }
        (stage, step, hint) = (.signIn, s, about)
    }
    private func next(_ a: Told) {
        switch a.str("step") {
        case "code": show(.code)
        case "password": show(.password, a.str("hint"))
        default: save(a.str("saved")); Task { await enter() }
        }
    }
    func submit(_ value: String) async {
        guard !busy, !value.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        busy = true
        await guarded {
            switch self.step {
            case .phone: self.next(Told(try await Engine.object("sendCode", ["phone": value])))
            case .code: self.next(Told(try await Engine.object("code", ["code": value])))
            case .password: self.next(Told(try await Engine.object("password", ["password": value])))
            case .qr: break
            }
        }
        busy = false
    }
    /// Shows a code, and asks every few seconds whether it was scanned. Each code works for half a minute.
    func useQR() {
        show(.qr)
        scanning = Task {
            let fine = await guarded {
                while !Task.isCancelled {
                    let a = Told(try await Engine.object("qr"))
                    if Task.isCancelled { return }
                    if a.str("step") != "qr" { self.next(a); return }
                    self.dots = a.words("dots")
                    try? await Task.sleep(nanoseconds: 3_000_000_000)
                }
            }
            if !fine, !Task.isCancelled, step == .qr { show(.phone) }
        }
    }

    // MARK: Who's watching

    func watch(_ id: String, _ pin: String) async {
        await guarded {
            try await Engine.ask("tvProfile", ["id": id, "pin": pin])
            self.stage = .app
            self.pages = []
            self.section(["call": "tvHome"])
            await self.redraw()
        }
    }
    func change() async { if await guarded({ try await Engine.ask("tvSwitch") }) { await redraw() } }

    // MARK: Going around

    /// Asks what's on this page now, and shows it.
    func fill(_ p: Page) async {
        p.turn += 1
        let mine = p.turn
        var ask = p.call.all
        ask["call"] = nil
        do {
            let a = Told(try await Engine.object(p.kind, ask))
            guard mine == p.turn else { return }
            if p.trouble != nil { p.trouble = nil }
            // The same page: nothing to draw again.
            if p.answer == nil { DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { p.settled = true } }
            if p.answer != a { p.answer = a; if p === here { objectWillChange.send() } }
        } catch {
            guard mine == p.turn, let e = error as? Engine.Problem else { return }
            if e.signedOut { await guarded { throw e } } else { p.trouble = e.text }
        }
    }
    func lift(_ key: String, poster: Bool) {
        lifted = nil
        guard film.side == nil, !AirView.still, let air = AirView.now, let spot = FlightSpot.of(key, in: air.window), let image = spot.image else { return }
        air.land()
        lifted = Lifted(spot: spot, image: image, from: air.convert(spot.bounds, from: spot), poster: poster)
    }
    /// The page is there: a poster goes to its place on it, a wide picture turns into the large one.
    func lands(_ p: Page) {
        guard let l = lifted, p === here, Date().timeIntervalSince(l.since) < 0.6 else { return }
        lifted = nil
        guard let air = AirView.now, let to = FlightSpot.of(p.mark + (l.poster ? "poster" : "back"), in: air.window) else { return }
        p.card = l
        if l.poster { to.away(true) }
        air.go(l.image, from: l.from, to: air.convert(to.bounds, from: to), round: l.poster ? (14, 14) : (18, 0), leaves: false, melts: l.poster ? .no : .into) { to.away(false) }
    }
    /// Leaving a title: its picture goes back to its card.
    private func lower(_ p: Page) {
        guard let air = AirView.now else { return }
        air.land()
        guard let l = p.card, !AirView.still, let spot = l.spot, let from = FlightSpot.of(p.mark + (l.poster ? "poster" : "back"), in: air.window), spot.there else { return }
        spot.away(true)
        air.go(l.image, from: air.convert(from.bounds, from: from), to: air.convert(spot.bounds, from: spot), round: l.poster ? (14, 14) : (0, 18), leaves: false, melts: l.poster ? .no : .outOf) { spot.away(false) }
    }
    func open(_ call: [String: Any]) {
        if film.side != nil { film.beside(call); return }
        let p = Page(call)
        pages.append(p)
        Task { await fill(p) }
        // Worked out now, rather than one every few seconds.
        if p.kind == "tvSort" { Task { _ = try? await Engine.ask("tvSortNow") } }
    }
    /// One of the main places: nothing to go back to.
    func section(_ call: [String: Any]) {
        if pages.count == 1, isAt(call) { return }
        pages = []
        open(call)
    }
    /// Its sorting and filters are part of what's asked too, but not of where it is.
    func isAt(_ to: [String: Any]) -> Bool { let (a, b) = (pages.first?.call ?? Told(), Told(to)); return a.str("call") == b.str("call") && a.str("cat") == b.str("cat") && a.str("id") == b.str("id") }
    func back() {
        guard pages.count > 1 else { return }
        if let p = pages.last { lower(p) }
        pages.removeLast()
        if let p = here { Task { await fill(p) } }
    }
    func search() { if here?.kind != "tvSearch" { open(["call": "tvSearch", "query": ""]) } }
    /// The same page, asked for differently.
    func again(_ k: String, _ v: Any) { if let p = here { p.call = p.call.with(k, v); Task { await fill(p) } } }
    func again(_ all: [String: Any]) { if let p = here { for (k, v) in all { p.call = p.call.with(k, v) }; Task { await fill(p) } } }
    /// Asks the engine to do something, and shows the page as it is then.
    func act(_ call: String, _ fields: [String: Any]) {
        Task {
            await guarded {
                guard let a = Told(try await Engine.ask(call, fields)) else { return }
                if !a.str("say").isEmpty { self.said = a.str("say") }
                if let s = a.sub("subs") { self.film.found(s.str("key"), s.str("name")) }
            }
            if let p = here { await fill(p) }
        }
    }
    func readSettings() async { if let s = Told(try? await Engine.ask("tvSettings")) { settings = s } }
    func set(_ k: String, _ v: Any) { Task { if await guarded({ try await Engine.ask("tvSettings", ["set": [k: v]]) }) { await readSettings(); await redraw() } } }

    func show(_ view: some View) { form = Filling(view: AnyView(view)) }
    /// One of the places in the menus: not twice.
    var kid: Bool { me?.yes("kid") ?? false }
    func pickVideos(_ cat: String) {
        let p = NSOpenPanel()
        (p.allowsMultipleSelection, p.canChooseDirectories, p.message, p.prompt) = (true, false, "Videos, and their subtitle files if they have any", "Choose")
        // MKV and others have no type of their own on every Mac: the engine says which it can take.
        p.allowedContentTypes = ["mkv", "mp4", "m4v", "webm", "mov", "avi", "wmv", "flv", "ts", "m2ts", "mpg", "mpeg", "3gp", "srt", "vtt", "ass", "ssa"].compactMap { UTType(filenameExtension: $0) }
        if p.runModal() == .OK { picked(cat, p.urls) }
    }
    func picked(_ cat: String, _ files: [URL]) { act("tvAddPick", ["cat": cat, "files": files.map { ["name": $0.lastPathComponent, "path": $0.path] }]) }
    func visit(_ call: String) { if here?.kind != call { open(["call": call]) } }
    func channel(_ id: String) { Task { await guarded { let a = Told(try await Engine.object("tvChannelNext", ["id": id])); self.film.open(a.str("id"), a.str("key"), start: true, channel: id) } } }

    /// A card was pressed: it plays, or its page opens.
    func chosen(_ c: Told) {
        if c.yes("channel") { channel(c.str("id")) }
        else if !c.str("play").isEmpty { film.open(c.str("id"), c.str("play"), start: false) }
        else if c.yes("person") { open(["call": "tvPerson", "id": c.all["id"] ?? ""]) }
        else if c.yes("collection") { open(["call": "tvCollection", "id": c.all["id"] ?? ""]) }
        else if c.str("id").isEmpty { about = c }
        else { open(["call": "tvTitle", "id": c.str("id")]) }
    }
}
