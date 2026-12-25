import AppKit

/// With NIMBUS_DEMO=1 and NIMBUS_SHOTS=FOLDER: goes through the app on the made-up library and saves a picture of each screen,
/// for the check on GitHub. (Not arguments: macOS takes those for documents and then opens no window.)
/// Without the demo engine it does nothing.
@MainActor
enum Shots {
    static func takeIfAsked(_ model: Model) async {
        guard model.demo, let path = ProcessInfo.processInfo.environment["NIMBUS_SHOTS"] else { return }
        let folder = URL(fileURLWithPath: path, isDirectory: true)
        // Goes on after a problem, so that one run shows them all.
        var missed = 0
        func say(_ text: String) { FileHandle.standardError.write(Data((text + "\n").utf8)) }
        func need(_ ok: Bool, _ what: String) {
            if ok { return }
            say("FAILED: \(what). \(model.trouble?.text ?? model.film.trouble ?? "")")
            missed += 1
            if missed == 6 { exit(1) }
        }
        func wait(_ s: Double) async { try? await Task.sleep(nanoseconds: UInt64(s * 1e9)) }
        func shot(_ name: String, after: Double = 0.9, sheet: Bool = false) async {
            await wait(after)
            let window: NSWindow? = NSApp.windows.first { (w: NSWindow) -> Bool in w.isVisible && w.contentView != nil && (w.sheetParent != nil) == sheet }
            guard let view = window?.contentView?.superview, let image = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return need(false, "no window for \(name)") }
            view.cacheDisplay(in: view.bounds, to: image)
            say(name)
            need((try? image.representation(using: .png, properties: [:])?.write(to: folder.appendingPathComponent(name + ".png"))) != nil, "couldn't save \(name)")
        }
        func until(_ words: String, _ tries: Int = 160, _ what: () -> Bool) async {
            for _ in 0..<tries where !what() { await wait(0.05) }
            need(what() && model.trouble == nil, words)
        }
        func at(_ title: String) async { await until("never got to \(title)") { model.stage == .app && model.here?.answer != nil && model.here?.title == title } }

        say("Started")
        need(model.stage == .signIn, "sign-in isn't shown")
        await shot("1-sign-in")
        model.useQR()
        await until("there's no code to scan") { !model.dots.isEmpty }
        await shot("1b-qr")
        model.show(.phone)
        await model.submit("+1 555 0100")
        need(model.step == .code, "no code step")
        await model.submit("9")
        need(model.trouble != nil && model.step == .code, "a wrong code was taken")
        model.trouble = nil
        await shot("2-code")
        await model.submit("12345")
        await until("it never asked who's watching") { model.stage == .who }
        await shot("3-who")
        await model.watch("main", "")
        await at("Home")
        await until("Home has too few rows") { (model.here?.answer?.list("rows").count ?? 0) > 3 }
        await shot("4-home", after: 2.5)
        for (cat, title) in [("movies", "Movies"), ("series", "TV Series"), ("anime", "Anime")] {
            model.section(["call": "tvBrowse", "cat": cat])
            await at(title)
            await shot("5-\(cat)")
        }
        model.section(["call": "tvMyListPage"])
        await at("My List")
        await shot("6-my-list")
        model.section(["call": "tvBrowse", "cat": "movies"])
        await at("Movies")
        model.again("filters", ["watched": "unwatched"])
        await until("the filter isn't on") { model.here?.answer?.num("filters") == 1 }
        await shot("7-filtered")
        model.search()
        await until("search doesn't open") { model.here?.answer != nil }
        await shot("8-search")
        model.again("query", "harbor")
        await until("nothing was found") { (model.here?.answer?.list("titles").count ?? 0) > 1 }
        await shot("9-found", after: 1.5)
        let found = model.here?.answer?.list("titles") ?? []
        model.back()
        await at("Movies")

        // A film, its subtitles, and its place kept.
        guard let film = found.first(where: { $0.str("name") == "Glass Harbor" }), let show = found.first(where: { $0.str("name") == "Harbor Lights" }) else { return need(false, "the demo titles aren't found") }
        model.chosen(film)
        await at("Glass Harbor")
        await shot("10-title", after: 1.5)
        let play = model.here?.answer?.sub("play")?.str("key") ?? ""
        model.film.open(film.str("id"), play, start: false)
        await until("the film doesn't play", 600) { model.film.deck?.ready == true }
        let began = model.film.deck?.at ?? 0
        await until("the film stands still", 300) { (model.film.deck?.at ?? 0) > began + 1 }
        await shot("11-film", after: 0.3)
        model.film.deck?.jump(began + 30)
        await wait(2)
        let left = model.film.deck?.at ?? 0
        need(left >= began + 29, "it doesn't jump")
        model.film.close()
        await until("the film doesn't close") { !model.film.on }
        let kept = Told(try? await Engine.ask("tvPlaying", ["id": film.str("id"), "key": play]))?.num("from") ?? 0
        need(abs(kept - left) < 5, "the place wasn't kept: \(kept) instead of \(left)")
        await at("Glass Harbor")
        await shot("12-place-kept")

        // A show, one episode watched by hand, and somebody in it.
        model.open(["call": "tvTitle", "id": show.str("id")])
        await at("Harbor Lights")
        await shot("20-show", after: 1.5)
        if let e = model.here?.answer?.list("episodes").first {
            model.act("tvMark", ["id": show.str("id"), "keys": [e.str("key")], "on": !e.yes("watched")])
            await until("it isn't marked") { model.here?.answer?.list("episodes").first?.yes("watched") == !e.yes("watched") }
        } else { need(false, "the show has no episodes") }
        if let who = model.here?.answer?.list("cast").first {
            model.open(["call": "tvPerson", "id": who.all["id"] ?? ""])
            await at(who.str("name"))
            await shot("21-person", after: 1.5)
        } else { need(false, "there's nobody in it") }

        // A download is sorted, a channel made and played, the year looked at, and a profile changed.
        model.section(["call": "tvHome"])
        await at("Home")
        model.visit("tvSort")
        await until("nothing waits to be sorted") { model.here?.answer?.list("groups").contains { $0.yes("ready") } == true }
        await shot("40-sort", after: 1.5)
        if let g = model.here?.answer?.list("groups").first(where: { $0.yes("ready") }) {
            model.act("tvSortFile", ["keys": g.words("keys")])
            await until("it isn't filed", 300) { model.here?.answer?.sub("batch").map { !$0.yes("running") && ($0.num("undo") ?? 0) > 0 } == true }
            await shot("41-sorted")
        }
        model.back()
        model.visit("tvChannels")
        await until("there are no shows for a channel") { (model.here?.answer?.list("shows").count ?? 0) > 1 }
        let shows = model.here?.answer?.list("shows") ?? []
        model.show(ChannelForm(model: model, c: nil, shows: shows))
        await shot("42-new-channel", sheet: true)
        model.form = nil
        let before = model.here?.answer?.list("channels").count ?? 0
        model.act("tvChannelSave", ["name": "", "shows": shows.prefix(2).map { $0.str("show") }])
        await until("the channel isn't there") { model.here?.answer?.list("channels").count == before + 1 }
        await shot("43-channels")
        if let c = model.here?.answer?.list("channels").last { model.channel(c.str("id")) }
        await until("the channel doesn't play", 600) { model.film.deck?.ready == true }
        need(model.film.now.sub("next") != nil && !model.film.now.str("channel").isEmpty, "the channel has nothing after this")
        await shot("44-on-air", after: 1.5)
        model.film.close()
        await until("the channel doesn't close") { !model.film.on }
        // An episode from this Mac: a copy of a made-up one, named the way they are.
        if let key = Told(try? await Engine.ask("tvTitle", ["id": "series:s:northbound"]))?.list("episodes").first?.str("key"), let from = Told(try? await Engine.ask("stream", ["key": key]))?.str("url"), let link = URL(string: from), let data = try? await URLSession.shared.data(from: link).0 {
            let pick = FileManager.default.temporaryDirectory.appendingPathComponent("Paper.Lanterns.S01E01.The.Long.Way.mp4")
            try? data.write(to: pick)
            model.visit("tvAddPage")
            await until("there's no page for adding") { model.here?.answer?.list("cats").isEmpty == false }
            await shot("45b-add")
            model.picked("series", [pick])
            await until("what was picked isn't there") { model.here?.answer?.sub("draft") != nil }
            await shot("45c-picked")
            model.act("tvAddStart", [:])
            await until("no previews are made", 600) { (model.here?.answer?.list("jobs").first?.num("part") ?? 0) > 0.3 }
            await shot("45d-adding")
            await until("it isn't added", 900) { model.here?.answer?.list("jobs").first?.yes("done") == true }
            model.section(["call": "tvBrowse", "cat": "series"])
            await at("TV Series")
            if let new = model.here?.answer?.list("cards").first(where: { $0.str("name") == "Paper Lanterns" }) { model.open(["call": "tvTitle", "id": new.str("id")]); await at("Paper Lanterns"); await shot("45e-added", after: 1.5)
                // Its small pictures show while it's on its way to another place.
                let small = Told(try? await Engine.ask("tvPlaying", ["key": model.here?.answer?.sub("play")?.str("key") ?? ""]))
                need(small?.sub("tile") != nil && small?.words("sheets").isEmpty == false, "it has no small pictures")
            } else { need(false, "Paper Lanterns isn't among the shows") }
        } else { need(false, "there's no film to add") }
        // What's in Telegram already: from Nimbus, and what's ticked can be copied.
        func lines() -> [Told] { model.here?.answer?.list("plain") ?? [] }
        model.open(["call": "tvFrom", "cat": "series"])
        await until("the chats aren't there") { lines().contains { $0.str("title") == "Film club" } }
        await shot("45f-from")
        if let open = lines().first(where: { $0.str("title") == "Nimbus Cloud" })?.list("acts").first { model.does(open) }
        await until("Nimbus's videos aren't there") { lines().contains { $0.str("title").hasPrefix("Tide Lines S01E01") } }
        if let tap = lines().first(where: { $0.str("title").hasPrefix("Tide Lines S01E01") })?.sub("tap") { model.does(tap) }
        await until("it isn't ticked") { lines().contains { $0.str("title").hasPrefix("Tide Lines S01E01") && $0.yes("on") } }
        await shot("45g-nimbus")
        // The intro is skipped, the next one is on offer and starts by itself, and the sleep timer stops it.
        let trip = Told(try? await Engine.ask("tvTitle", ["id": "series:s:northbound"]))?.list("episodes").first?.str("key") ?? ""
        model.film.open("series:s:northbound", trip, start: true)
        await until("the episode doesn't play", 600) { model.film.deck?.ready == true && (model.film.deck?.long ?? 0) > 0 }
        // Over the other windows, but only while the film is there.
        model.film.pin()
        await until("it isn't on top") { NSApp.windows.contains { $0.isVisible && $0.level == .floating } }
        await shot("60f-on-top")
        // Its sound for the night: the engine gets to work on it.
        model.film.pick(tone: "night")
        await until("night mode isn't in the sound's way") { model.film.deck?.player.currentItem?.audioMix != nil }
        try? await Task.sleep(nanoseconds: 2_000_000_000)
        need(model.film.trouble == nil && model.film.deck?.on == true, "it doesn't go on with night mode")
        model.film.pick(tone: "normal")
        model.film.findSubs()
        await until("no subtitles are found") { model.film.side?.answer?.list("plain").contains { $0.str("id") == "3" } == true }
        await shot("60b-subtitles")
        model.act("tvSubsTake", ["key": model.film.side?.call.str("key") ?? "", "file": 3])
        await until("the subtitles aren't taken") { model.film.side == nil && !model.film.lines.isEmpty }
        need(model.film.lines.first?.text.hasPrefix("Found online") == true, "the subtitles found don't show")
        model.film.deck?.jump(20)
        await until("there's no Skip Intro") { model.film.offer == "intro" }
        await shot("44a-skip-intro", after: 0.5)
        model.film.skip()
        await until("the intro isn't skipped") { (model.film.deck?.at ?? 0) >= 59 }
        let one = model.film.deck
        one?.jump(425)
        await until("the next one isn't on offer") { model.film.offer == "next" }
        await shot("44b-next", after: 0.5)
        await until("the second of two quick jumps gets lost") { one?.jumping == false && (one?.player.currentTime().seconds ?? 0) >= 425 }
        await until("the next one doesn't start by itself", 900) { model.film.deck !== one && model.film.deck?.ready == true }
        model.film.hold(end: false)
        need(model.film.held != nil, "it doesn't stop")
        await shot("44c-asleep", after: 0.5)
        model.film.close()
        await until("the episode doesn't close") { !model.film.on }
        await until("the pages are on top, too") { !NSApp.windows.contains { $0.isVisible && $0.level == .floating } }
        // Kept on this Mac: a film, and the page with what's here. Without internet it's what Home starts with.
        model.open(["call": "tvTitle", "id": film.str("id")])
        await until("the film can't be downloaded") { model.here?.answer?.sub("download") != nil }
        if let d = model.here?.answer?.sub("download") { model.does(d) }
        await until("it isn't downloaded", 600) { model.here?.answer?.sub("download")?.str("state") == "done" }
        await shot("44d-kept", after: 1)
        model.section(["call": "tvDownloads"])
        await until("what's downloaded isn't there") { model.here?.answer?.list("plain").contains { !$0.str("row").isEmpty } == true }
        await shot("44e-downloads", after: 1.5)
        _ = try? await Engine.ask("tvAway", ["on": true])
        // It notices when it next asks Telegram for something.
        _ = try? await Engine.ask("refresh")
        model.section(["call": "tvHome"])
        await until("Home doesn't say it's offline") { model.here?.answer?.str("away").isEmpty == false }
        await shot("44f-offline", after: 1.5)
        _ = try? await Engine.ask("tvAway", ["on": false])
        _ = try? await Engine.ask("refresh")
        // A phone as the remote: its page, and going to a film with it.
        _ = try? await Engine.ask("tvRemoteSet", ["on": true])
        model.open(["call": "tvRemote"])
        await until("there's no code for the phone") { model.here?.answer?.list("plain").contains { !$0.str("code").isEmpty } == true }
        await shot("44g-remote")
        if let u = URL(string: model.here?.answer?.list("plain").first { !$0.str("code").isEmpty }?.str("code") ?? "") {
            func send(_ what: String) async {
                var r = URLRequest(url: URL(string: "http://127.0.0.1:\(u.port ?? 0)\(u.path)/cmd")!)
                (r.httpMethod, r.httpBody) = ("POST", Data(what.utf8))
                need((200..<300).contains(((try? await URLSession.shared.data(for: r))?.1 as? HTTPURLResponse)?.statusCode ?? 0), "the phone isn't heard")
                await wait(0.4)
            }
            await send(#"{"t":"home"}"#)
            await at("Home")
            await send(#"{"t":"text","v":"glass harbor"}"#)
            await until("the phone doesn't search") { model.here?.kind == "tvSearch" && model.here?.answer?.list("titles").count == 1 }
            await wait(1)
            await send(#"{"t":"key","k":"ArrowDown"}"#)
            await shot("44h-steered")
            await send(#"{"t":"key","k":"Enter"}"#)
            await at("Glass Harbor")
            await send(#"{"t":"key","k":"Escape"}"#)
            await until("the phone can't go back") { model.here?.kind == "tvSearch" }
        }
        _ = try? await Engine.ask("tvRemoteSet", ["on": false])
        // Watching together: a made-up friend comes in, pauses and plays, and the film follows.
        let glass = Told(try? await Engine.ask("tvBrowse", ["cat": "movies"]))?.list("cards").first { $0.str("name") == "Glass Harbor" }?.str("id") ?? ""
        model.film.open(glass, Told(try? await Engine.ask("tvTitle", ["id": glass]))?.sub("play")?.str("key") ?? "", start: true)
        await until("the party's film doesn't play", 600) { model.film.deck?.ready == true && (model.film.deck?.long ?? 0) > 0 }
        model.film.together()
        func start() -> Told? { model.film.side?.answer?.list("plain").first { !$0.list("acts").isEmpty }?.list("acts").first }
        await until("no party can be started") { start() != nil }
        await shot("44i-party", after: 0.7)
        if let x = start() { model.does(x) }
        await until("the friend doesn't come", 300) { model.film.party == "Together · 2" }
        await shot("44j-together", after: 0.3)
        await until("the friend's pause isn't followed", 300) { model.film.deck?.on == false }
        need(abs((model.film.deck?.at ?? 0) - 60) < 2, "it isn't where the friend paused")
        await until("the friend's play isn't followed", 300) { model.film.deck?.on == true }
        model.film.beside(nil)
        await shot("44k-goes-on", after: 0.7)
        model.film.close()
        await until("the party isn't under the pages") { model.party != nil }
        await shot("44l-bar", after: 0.7)
        model.visit("tvPartyPage")
        await until("the party has no page") { model.here?.answer?.list("plain").contains { !$0.str("code").isEmpty } == true }
        await shot("44m-page")
        _ = try? await Engine.ask("tvPartyLeave")
        await until("the party goes on") { model.party == nil }
        // Sharing: a section and a film for a friend, and the friend's library here.
        func act(_ id: String) -> Told? { model.here?.answer?.list("plain").flatMap { $0.list("acts") }.first { $0.str("id") == id } }
        model.visit("tvSharePage")
        await until("nothing can be shared") { act("new") != nil }
        await shot("44n-share", after: 0.5)
        if let x = act("new") { model.does(x) }
        await at("New share")
        _ = try? await Engine.ask("tvShareSet", ["cat": "anime"])
        _ = try? await Engine.ask("tvShareSet", ["title": glass])
        await until("the section isn't taken") { model.here?.answer?.list("plain").contains { $0.str("id") == "cat anime" && $0.yes("on") } == true }
        await shot("44o-choosing", after: 0.7)
        if let x = act("save") { model.does(x) }
        await until("the share has no link", 600) { model.here?.answer?.list("plain").contains { !$0.str("code").isEmpty } == true }
        await shot("44p-invite", after: 0.7)
        model.visit("tvSharePage")
        await until("the copies don't arrive", 600) { model.here?.answer?.list("plain").contains { $0.words("about").contains { $0.contains("Up to date") } } == true }
        await shot("44q-shared", after: 0.5)
        _ = try? await Engine.ask("tvSharedJoin", ["link": "https://t.me/+samlibrary"])
        model.visit("tvSharedPage")
        await until("the friend's library isn't there") { act("see") != nil }
        await shot("44r-with-you", after: 0.5)
        if let x = act("see") { model.does(x) }
        await until("its titles aren't there") { model.here?.answer?.list("cards").contains { $0.str("name") == "The Paper Lighthouse" } == true }
        if let x = model.here?.answer?.list("cards").first(where: { $0.str("name") == "The Paper Lighthouse" }) { model.open(["call": "tvTitle", "id": x.str("id")]) }
        await at("The Paper Lighthouse")
        await shot("44s-from-sam", after: 1.5)
        // Friends send videos through a bot; how the library is; the settings kept in Telegram; this version, and a report.
        func dots() -> Bool { model.here?.answer?.list("plain").contains { !$0.words("dots").isEmpty } == true }
        func head(_ words: String) -> Bool { model.here?.answer?.list("plain").contains { $0.str("head") == words } == true }
        _ = try? await Engine.ask("tvUploadsConnect", ["token": "123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw8"])
        model.visit("tvUploads")
        await until("there's no bot") { act("make") != nil }
        await shot("44t-bot", after: 0.7)
        if let x = act("make") { model.does(x) }
        await at("Make an upload link")
        await shot("44u-new", after: 0.7)
        if let x = act("make") { model.does(x) }
        await until("there's no upload link") { dots() }
        await shot("44v-link", after: 0.7)
        model.visit("tvHealth")
        await until("the library has no health") { act("check") != nil }
        await shot("44w-health", after: 0.7)
        model.visit("tvCopies")
        await until("there are no versions") { act("pick") != nil }
        await shot("44wb-versions", after: 0.7)
        model.visit("tvBot")
        await until("there's no page for the bot") { act("allow") != nil }
        await shot("44wc-downloader", after: 0.7)
        model.visit("tvBackup")
        await until("there's no backup page") { act("now") != nil }
        if let x = act("now") { model.does(x) }
        await until("nothing is backed up") { head("Kept in Telegram") }
        await shot("44x-backup", after: 0.7)
        model.visit("tvAbout")
        await until("the version isn't said") { act("report") != nil }
        if let x = act("check") { model.does(x) }
        await until("the new version isn't found") { head("Nimbus TV 99.1.0 is out") }
        await shot("44y-about", after: 0.7)
        model.visit("tvReport")
        await until("there's no report") { dots() }
        await shot("44z-report", after: 0.7)
        model.visit("tvKeys")
        await until("there are no shortcuts") { head("Player") }
        await shot("44zb-keys", after: 0.7)
        // An account with nothing in it yet: what's in Telegram already is offered.
        _ = try? await Engine.ask("tvEmpty", ["on": true])
        model.visit("tvHome")
        await until("nothing is found for an empty library") { act("finds-go") != nil }
        await shot("44za-empty", after: 0.7)
        _ = try? await Engine.ask("tvEmpty", ["on": false])
        model.visit("tvTime")
        await until("there's no year") { (model.here?.answer?.list("months").count ?? 0) == 12 }
        await shot("45-year", after: 1.5)
        model.visit("tvProfiles")
        await until("there are no profiles") { (model.here?.answer?.list("list").count ?? 0) > 1 }
        await shot("46-profiles")
        if let a = model.here?.answer { model.show(ProfileForm(model: model, x: a.list("list").last, ages: a.list("ages"), n: 0)) }
        await shot("47-profile", sheet: true)
        model.form = nil
        await wait(0.6)
        model.open(["call": "tvFind", "id": film.str("id"), "query": "Glass Harbor"])
        await until("finding info has no answer") { model.here?.kind == "tvFind" && model.here?.answer != nil }
        await shot("48-find")
        // The other looks of Home.
        for look in ["sidebar", "pills"] {
            model.set("layout", look)
            await until("the look isn't \(look)") { model.people.str("layout") == look }
            model.section(["call": "tvHome"])
            await at("Home")
            if look == "pills" { model.again("pill", "kids"); await until("the pill isn't on") { model.here?.answer?.str("pill") == "kids" } }
            await shot("49-\(look)", after: 1.5)
        }
        model.set("layout", "top10")
        await model.change()
        await until("it doesn't ask again") { model.stage == .who }
        await model.watch("kids0001", "")
        await at("Home")
        await shot("30-kids", after: 1.5)
        await model.signOut()
        need(model.stage == .signIn && model.trouble == nil, "signing out doesn't end at sign-in")
        say(missed == 0 ? "Every screen was shown." : "\(missed) missed")
        exit(missed == 0 ? 0 : 1)
    }
}
