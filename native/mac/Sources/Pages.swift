import AppKit
import SwiftUI

private let side: CGFloat = 48
private let shade = LinearGradient(stops: [.init(color: .clear, location: 0.35), .init(color: .night, location: 1)], startPoint: .top, endPoint: .bottom)
private let fromSide = LinearGradient(colors: [.night.opacity(0.92), .clear], startPoint: .leading, endPoint: .trailing)

private struct Top: PreferenceKey { static let defaultValue: CGFloat = 0; static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() } }

/// What's on a page. The engine says what there is to show.
struct PageView: View {
    let model: Model
    @ObservedObject var page: Page
    @FocusState private var typing: Bool

    var body: some View {
        content.environment(\.pageMark, page.mark)
    }
    private var content: some View {
        GeometryReader { g in
            VStack(spacing: 0) {
                if page.kind == "tvSearch" || page.kind == "tvFind" { search }
                if let a = page.answer {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            Color.clear.frame(height: page.under || page.kind == "tvSearch" || page.kind == "tvFind" ? 0 : 66)
                                .background(GeometryReader { t in Color.clear.preference(key: Top.self, value: t.frame(in: .named("page")).minY) })
                            Contents(model: model, page: page, a: a, size: g.size)
                        }
                        .padding(.bottom, 40)
                    }
                    .coordinateSpace(name: "page")
                    .onPreferenceChange(Top.self) { y in let down = y < -24; if page.down != down { page.down = down } }
                } else if let why = page.trouble { Failed(model: model, why: why) } else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
            }
        }
    }
    private var search: some View {
        HStack {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField(page.kind == "tvFind" ? "The movie's or show's name" : "Movies, shows, episodes, people, genres", text: Binding(get: { page.call.str("query") }, set: { model.again("query", $0) })).textFieldStyle(.plain).font(.title3).focused($typing)
            if !page.call.str("query").isEmpty { Button { model.again("query", "") } label: { Image(systemName: "xmark.circle.fill") }.buttonStyle(.plain).foregroundStyle(.secondary).accessibilityLabel("Clear") }
        }
        .padding(12).background(.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 12)).frame(maxWidth: 720).padding(.horizontal, side).padding(.top, 72).padding(.bottom, 8)
        .onAppear { typing = true }
    }
}

private struct Failed: View {
    let model: Model, why: String
    var body: some View {
        VStack(spacing: 12) {
            Text("That didn't work").font(.title2.bold())
            Text(why).foregroundStyle(Color.dim).multilineTextAlignment(.center)
            Worded("arrow.clockwise", "Try Again") { Task { await model.refresh(); if let p = model.here { await model.fill(p) } } }
        }
        .padding(24).frame(maxWidth: .infinity).padding(.top, 140)
    }
}
struct Nothing: View {
    let icon: String, title: String, about: String
    init(_ icon: String, _ title: String, _ about: String) { (self.icon, self.title, self.about) = (icon, title, about) }
    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: icon).font(.system(size: 52)).foregroundStyle(Color.dim)
            Text(title).font(.system(size: 20, weight: .heavy))
            Text(about).foregroundStyle(Color.dim).multilineTextAlignment(.center).frame(maxWidth: 520)
        }
        .padding(24).frame(maxWidth: .infinity).padding(.top, 110)
    }
}

/// What a page is made of, from top to bottom. Only what's on the screen is made.
private struct Contents: View {
    let model: Model, page: Page, a: Told, size: CGSize

    var body: some View {
        switch page.kind {
        case "tvHome": home
        case "tvTitle": title
        case "tvBrowse", "tvSource", "tvMyListPage": grid
        case "tvSearch":
            chips("Searched lately", a.words("recent"))
            chips("Genres", a.words("genres"))
            cards("Movies & shows", a.list("titles"))
            cards("Episodes", a.list("episodes"))
            people("People", a.list("people"))
            if ["recent", "genres"].allSatisfy({ a.words($0).isEmpty }), ["titles", "episodes", "people"].allSatisfy({ a.list($0).isEmpty }) { Nothing("magnifyingglass", "Nothing found", "Try fewer words, or the name of someone in it.") }
        case "tvPerson":
            HStack(alignment: .top, spacing: 28) {
                if !a.words("pictures").isEmpty { Picture(from: a.words("pictures"), name: a.str("name"), wide: 180).frame(width: 180, height: 240).clipShape(RoundedRectangle(cornerRadius: 14)) }
                VStack(alignment: .leading, spacing: 8) {
                    Text(a.str("name")).font(.system(size: 40, weight: .black))
                    Text(a.str("facts")).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dim)
                    Text(a.str("bio")).font(.system(size: 15)).lineLimit(8).frame(maxWidth: 760, alignment: .leading)
                }
            }
            .padding(.horizontal, side).padding(.vertical, 14)
            cards("In your library", a.list("mine"))
            row("Also known for", "posters", a.list("others"))
        case "tvCollections":
            big("Collections")
            wrap(a.list("collections").map { $0.with("collection", true) })
        case "tvCollection":
            big(a.str("name"))
            if !a.str("overview").isEmpty { Text(a.str("overview")).foregroundStyle(Color.dim).frame(maxWidth: 820, alignment: .leading).padding(.horizontal, side) }
            row(a.str("count"), "posters", a.list("films"))
        case "tvUpcoming":
            big("New & coming up")
            ForEach(Array(a.list("parts").enumerated()), id: \.offset) { _, p in cards(p.str("title"), p.list("cards")) }
            if a.list("parts").allSatisfy({ $0.list("cards").isEmpty }) { Nothing("tv", "Nothing yet", a.str("empty")) }
        default: MorePages(model: model, page: page, a: a)
        }
    }

    private func big(_ words: String) -> some View { Text(words).font(.system(size: 34, weight: .black)).padding(.horizontal, side).padding(.vertical, 8) }
    private func head(_ words: String) -> some View { Text(words).font(.system(size: 20, weight: .heavy)).padding(.horizontal, side).modifier(Arrives(page: page)).padding(.top, 20).padding(.bottom, 10) }
    private func wrap(_ all: [Told]) -> some View { Flow(space: 14, line: 14) { ForEach(Array(all.enumerated()), id: \.offset) { Card(model: model, c: $0.element, wide: 256) } }.padding(.horizontal, side).modifier(Arrives(page: page)) }
    @ViewBuilder private func cards(_ name: String, _ all: [Told]) -> some View { if !all.isEmpty { head(name); wrap(all) } }
    @ViewBuilder private func chips(_ name: String, _ all: [String]) -> some View { if !all.isEmpty { head(name); Flow { ForEach(all, id: \.self) { w in Chip(w) { model.again("query", w) } } }.padding(.horizontal, side) } }
    @ViewBuilder private func row(_ name: String, _ style: String, _ all: [Told], more: Told? = nil) -> some View { if !all.isEmpty { head(name); Row(model: model, style: style, cards: all, more: more).modifier(Arrives(page: page)) } }
    @ViewBuilder private func people(_ name: String, _ all: [Told]) -> some View {
        if !all.isEmpty {
            head(name)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 8) {
                    ForEach(Array(all.enumerated()), id: \.offset) { _, c in
                        Button { model.open(["call": "tvPerson", "id": c.all["id"] ?? ""]) } label: {
                            VStack(spacing: 2) {
                                Group { if c.words("pictures").isEmpty { Color(0x2A2636).overlay { Text(c.str("name").prefix(1)).font(.system(size: 32, weight: .bold)) } } else { Picture(from: c.words("pictures"), name: c.str("name"), wide: 96) } }.frame(width: 96, height: 96).clipShape(Circle())
                                Text(c.str("name")).font(.system(size: 13, weight: .bold)).padding(.top, 6).overlay(alignment: .bottom) { Pen().offset(y: 3) }
                                Text(c.str("sub")).font(.system(size: 12.5)).foregroundStyle(Color.dim)
                            }
                            .lineLimit(1).frame(width: 120)
                        }
                        .buttonStyle(Lift()).steered { model.open(["call": "tvPerson", "id": c.all["id"] ?? ""]) }.accessibilityElement(children: .combine)
                    }
                }
                .padding(.horizontal, side - 10).padding(.vertical, 6)
            }
            .modifier(Arrives(page: page))
        }
    }

    private func adds(_ words: String) -> some View { Worded("plus", words) { model.open(["call": "tvAddPage"]) }.frame(maxWidth: .infinity) }
    @ViewBuilder private var home: some View {
        switch a.str("state") {
        case "loading": ProgressView().frame(maxWidth: .infinity).padding(.top, 260)
        case "failed": Failed(model: model, why: a.sub("trouble")?.str("text") ?? "")
        case "empty": Nothing("film", "Your library is empty", "Movies and shows you add to Nimbus TV on any of your devices show up here.")
            if !a.yes("kid") { adds("Add Movies & Shows…") }
            PlainPage(model: model, a: a)
        default:
            if let h = a.sub("hero") { Hero(model: model, h: h, size: size) }
            if a.list("pills").count > 1 { Flow { ForEach(a.list("pills"), id: \.key) { p in Chip(p.str("name"), on: a.str("pill") == p.str("id")) { model.again("pill", p.str("id")) } } }.padding(.horizontal, side).padding(.top, 14) }
            if !a.str("away").isEmpty { Text(a.str("away")).font(.system(size: 14)).foregroundStyle(Color.dim).padding(.horizontal, side).padding(.top, 12) }
            if !a.str("toSort").isEmpty { Worded("tray.full", a.str("toSort"), arrow: true) { model.open(["call": "tvSort"]) }.padding(.horizontal, side).padding(.top, 12) }
            ForEach(Array(a.list("rows").enumerated()), id: \.element.key) { _, r in VStack(alignment: .leading, spacing: 0) { row(r.str("title"), r.str("style"), r.list("cards"), more: r.sub("more")) } }
        }
    }
    @ViewBuilder private var title: some View {
        Title(model: model, t: a, size: size).onAppear { DispatchQueue.main.async { model.lands(page) } }
        let seasons = a.numbers("seasons")
        if seasons.count > 1 {
            ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: 8) { ForEach(seasons, id: \.self) { n in Chip(n == 0 ? "Specials" : "Season \(n)", on: a.num("season") == Double(n)) { model.again("season", n) } } }.padding(.horizontal, side).padding(.vertical, 4) }.padding(.top, 14)
        }
        ForEach(a.list("episodes"), id: \.key) { Episode(model: model, of: a.str("id"), e: $0) }
        if let c = a.sub("collection") { row("\(c.str("name")) · \(c.str("count"))", "posters", c.list("films")) }
        people("Cast & crew", a.list("cast"))
        row("More like this", "wide", a.list("more"))
        if !a.str("file").isEmpty { head("File"); Text(a.str("file")).font(.system(size: 13)).foregroundStyle(Color.dim).textSelection(.enabled).padding(.horizontal, side) }
    }
    @ViewBuilder private var grid: some View {
        ListHead(model: model, page: page, a: a)
        let all = a.list("cards"), room: CGFloat = size.width - side * 2, n: Int = max(2, Int((room + 20) / 276))
        let wide: CGFloat = max(1, floor((room - CGFloat(20 * (n - 1))) / CGFloat(n)))
        let columns: [GridItem] = Array(repeating: GridItem(.fixed(wide), spacing: 20), count: n)
        if all.isEmpty {
            let icons: [String: String] = ["movies": "film", "series": "tv", "anime": "star"]
            if (a.num("filters") ?? 0) > 0 { Nothing("line.3.horizontal.decrease.circle", "Nothing fits these filters", "Take one off to see more.") }
            else { Nothing(icons[page.call.str("cat")] ?? "list.bullet", a.sub("empty")?.str("title") ?? "Nothing here", a.sub("empty")?.str("text") ?? ""); if let w = a.sub("empty")?.str("add"), !w.isEmpty { adds(w) } }
        }
        LazyVGrid(columns: columns, alignment: .leading, spacing: 20) { ForEach(Array(all.enumerated()), id: \.element.key) { Card(model: model, c: $0.element, wide: wide) } }.padding(.horizontal, side).padding(.top, 10)
    }
}
extension Told {
    /// What tells it from the others in a list.
    var key: String { str("key").isEmpty ? str("id").isEmpty ? str("name") + str("title") : str("id") : str("key") }
}

struct Row: View {
    let model: Model, style: String, cards: [Told], more: Told?
    @State private var over = false
    @State private var at = 0
    var body: some View {
        let tall = style == "posters" || style == "numbers", wide: CGFloat = tall ? 168 : 256, step = 3
        ScrollViewReader { to in
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .bottom, spacing: 16) {
                    ForEach(Array(cards.enumerated()), id: \.offset) { n, c in
                        HStack(alignment: .bottom, spacing: -14) {
                            // The place in the list, large and half behind the poster.
                            if style == "numbers" { Text("\(n + 1)").font(.system(size: 130, weight: .black)).foregroundStyle(.white.opacity(0.22)).kerning(-10).fixedSize().frame(height: 100).accessibilityHidden(true) }
                            Card(model: model, c: c, wide: wide, tall: tall)
                        }
                        .id(n)
                    }
                    if style == "channels" { Worded("slider.horizontal.3", "Edit Channels") { model.open(["call": "tvChannels"]) }.frame(height: 144) }
                    if let count = more?.num("count") {
                        Button { model.open(more!.str("source").isEmpty ? ["call": "tvBrowse", "cat": more!.str("browse")] : ["call": "tvSource", "id": more!.str("source")]) } label: {
                            VStack(spacing: 8) { Text("See all\n\(Int(count))").font(.system(size: 18, weight: .heavy)).multilineTextAlignment(.center); Relay(size: 20) }.frame(width: 168, height: tall ? 252 : 144).background(Color(0x1D1A27), in: RoundedRectangle(cornerRadius: 18))
                        }
                        .buttonStyle(Lift()).steered(18) { model.open(more!.str("source").isEmpty ? ["call": "tvBrowse", "cat": more!.str("browse")] : ["call": "tvSource", "id": more!.str("source")]) }.id(cards.count)
                    }
                }
                .padding(.horizontal, side).padding(.vertical, 8)
            }
            .overlay { if over { HStack { if at > 0 { arrow("chevron.left") { at = max(0, at - step); go(to) } }; Spacer(); if at + step < cards.count { arrow("chevron.right") { at = min(cards.count - 1, at + step); go(to) } } }.padding(.horizontal, 8) } }
        }
        .onHover { over = $0 }
    }
    private func go(_ to: ScrollViewProxy) { withAnimation(.easeInOut(duration: 0.35)) { to.scrollTo(at, anchor: .leading) } }
    private func arrow(_ icon: String, _ act: @escaping () -> Void) -> some View { Button(action: act) { Image(systemName: icon).font(.system(size: 17, weight: .bold)).frame(width: 42, height: 42).background(Color.paper.opacity(0.88), in: Circle()) }.buttonStyle(Lift()).accessibilityHidden(true) }
}

// MARK: Large parts

private struct Hero: View {
    let model: Model, h: Told, size: CGSize
    var body: some View {
        let name = h.str("name"), play = h.sub("play") ?? Told()
        VStack(alignment: .leading, spacing: 6) {
            Text(h.str("kicker")).font(.system(size: 13, weight: .heavy)).foregroundStyle(Color(0xD9C7FF))
            Text(name).font(.system(size: name.count > 24 ? 34 : 52, weight: .black)).lineLimit(2)
            Text(h.str("line")).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dim)
            if !h.str("overview").isEmpty { Text(h.str("overview")).font(.system(size: 15)).lineLimit(3).frame(maxWidth: 620, alignment: .leading) }
            HStack(spacing: 12) {
                Worded("play.fill", play.str("label").isEmpty ? "Play" : play.str("label"), main: true) { model.film.open(h.str("id"), play.str("key"), start: play.yes("start")) }
                Worded("info.circle", "More Info") { model.open(["call": "tvTitle", "id": h.str("id")]) }
            }
            .padding(.top, 12)
        }
        .padding(.horizontal, side).padding(.bottom, 24)
        .frame(width: size.width, height: min(640, max(380, size.height * 0.62)), alignment: .bottomLeading)
        .background { Picture(from: h.words("pictures"), name: name, wide: size.width).overlay(fromSide).overlay(shade) }
    }
}
private struct Tag: View { let words: String; var body: some View { Text(words).font(.system(size: 12, weight: .bold)).padding(.horizontal, 6).padding(.vertical, 1).overlay { RoundedRectangle(cornerRadius: 5).stroke(.white.opacity(0.4)) } } }

private struct Title: View {
    let model: Model, t: Told, size: CGSize
    var body: some View {
        let name = t.str("name"), id = t.str("id")
        HStack(alignment: .bottom, spacing: 32) {
            if !t.str("poster").isEmpty, size.width > 900 { Picture(from: [t.str("poster")], name: name, wide: 220, spot: "poster").frame(width: 220, height: 330).clipShape(RoundedRectangle(cornerRadius: 14)) }
            VStack(alignment: .leading, spacing: 7) {
                Text(name).font(.system(size: name.count > 24 ? 34 : 52, weight: .black)).lineLimit(3)
                Flow {
                    if !t.str("rating").isEmpty { Label(t.str("rating"), systemImage: "star.fill").labelStyle(.titleAndIcon).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.gold, .white) }
                    Text(t.words("facts").joined(separator: " · ")).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dim)
                    ForEach(t.words("badges"), id: \.self) { Tag(words: $0) }
                    if t.yes("subtitles") { Tag(words: "CC") }
                }
                if !t.str("overview").isEmpty { Text(t.str("overview")).font(.system(size: 15)).lineLimit(4).frame(maxWidth: 760, alignment: .leading) }
                ForEach(t.list("crew"), id: \.crew) { Text($0.crew).font(.system(size: 13)).foregroundStyle(Color.dim) }
                ForEach(["next", "airing", "missing"].map(t.str).filter { !$0.isEmpty }, id: \.self) { Text($0).font(.system(size: 14, weight: .semibold)) }
                if let l = t.sub("left"), !l.str("text").isEmpty { HStack { Far(of: l.num("progress") ?? 0).frame(width: 180).clipShape(Capsule()); Text(l.str("text")).font(.system(size: 13)).foregroundStyle(Color.dim) } }
                Flow(space: 10, line: 8) { buttons(id) }.padding(.top, 10)
            }
        }
        .padding(.horizontal, side).padding(.top, 90).padding(.bottom, 14)
        .frame(width: size.width, alignment: .bottomLeading).frame(minHeight: 440, alignment: .bottomLeading)
        .background { Picture(from: t.words("pictures"), name: name, wide: size.width, spot: "back").overlay(Color.night.opacity(0.4)).overlay(fromSide).overlay(shade) }
    }
    @ViewBuilder private func buttons(_ id: String) -> some View {
        if let p = t.sub("play") { Worded("play.fill", p.str("label").isEmpty ? "Play" : p.str("label"), main: true) { model.film.open(id, p.str("key"), start: p.yes("start")) } }
        if !t.str("startOver").isEmpty { Worded("arrow.counterclockwise", "Start Over") { model.film.open(id, t.str("startOver"), start: true) } }
        if t.yes("shuffle") { Round("shuffle", "Shuffle") { Task { await model.guarded { let x = Told(try await Engine.object("tvShuffle", ["id": id])); model.film.open(x.str("id"), x.str("key"), start: true) } } } }
        let mine = t.yes("myList")
        Round(mine ? "checkmark" : "plus", mine ? "Take Off My List" : "Add to My List", on: mine) { model.act("tvMyList", ["id": id, "on": !mine]) }
        if let w = t.sub("watched"), !w.words("keys").isEmpty { Round("eye", w.str("label"), on: w.yes("on")) { model.act("tvMark", ["id": id, "keys": w.words("keys"), "on": !w.yes("on")]) } }
        if let d = t.sub("download") { Worded(d.saved, d.str("words")) { model.does(d) }.help(d.str("tip")) }
        if let url = URL(string: t.sub("trailer")?.str("url") ?? ""), url.scheme == "https" { Round("film", "Watch the Trailer") { NSWorkspace.shared.open(url) } }
        Menu { more(id) } label: { RoundIcon(icon: "ellipsis") }.menuStyle(.button).buttonStyle(Lift(grow: 1.03)).menuIndicator(.hidden).fixedSize().accessibilityLabel("More")
    }
    /// What's done less often.
    @ViewBuilder private func more(_ id: String) -> some View {
        if let v = t.sub("versions") {
            Menu(v.str("title")) { ForEach(v.list("list"), id: \.key) { x in Toggle("\(x.str("label")) · \(x.str("facts"))", isOn: Binding(get: { x.yes("here") }, set: { _ in model.act("tvVersion", ["slot": v.all["slot"] ?? "", "key": x.str("key")]) })) } }
        }
        if let k = t.sub("kids") {
            Menu("\(k.str("label")) · \(k.str("why"))") {
                Button("Show to Kids") { model.act("tvKids", ["id": id, "may": true]) }
                Button("Hide From Kids") { model.act("tvKids", ["id": id, "may": false]) }
                Button("As Its Rating Says") { model.act("tvKids", ["id": id, "may": NSNull()]) }
            }
        }
        if !t.str("findInfo").isEmpty { Button("\(t.str("findInfo"))…") { model.open(["call": "tvFind", "id": id, "query": t.str("name")]) } }
        ForEach(Array(t.list("extras").enumerated()), id: \.offset) { _, x in Button(x.str("words")) { model.does(x) } }
        if t.yes("hidden") { Button("Show in Continue Watching Again") { model.act("tvHide", ["id": id, "on": false]) } }
        Menu("Move To") { ForEach([("movies", "Movies"), ("series", "TV Series"), ("anime", "Anime")].filter { $0.0 != t.str("cat") }, id: \.0) { c in Button(c.1) { model.act("tvMove", ["id": id, "to": c.0]) } } }
        if !t.str("remove").isEmpty {
            Divider()
            Button("Remove From Telegram…") {
                model.sure = Sure(title: "Remove “\(t.str("name"))”?", about: t.str("remove"), yes: "Remove") {
                    // Its page is about nothing then.
                    Task { if await model.guarded({ try await Engine.ask("tvRemove", ["id": id]) }) { model.said = "Removed"; model.back() } }
                }
            }
        }
    }
}
extension Told { var saved: String { ["done": "checkmark.circle.fill", "busy": "hourglass"][str("state")] ?? "arrow.down.circle" } }
private extension Told { var crew: String { "\(str("label")): \(list("people").map { $0.str("name") }.joined(separator: ", "))" } }

private struct Episode: View {
    let model: Model, of: String, e: Told
    @State private var over = false
    @Environment(\.accessibilityReduceMotion) private var still
    var body: some View {
        HStack(spacing: 6) {
            line
            if let d = e.sub("download") { Round(d.saved, d.str("state") == "none" ? d.str("tip") : d.str("words"), on: d.str("state") == "done") { model.does(d) } }
        }.padding(.horizontal, side - 10).padding(.vertical, 2)
    }
    private var line: some View {
        let key = e.str("key"), n = e.num("n").map { "\(Int($0)). " } ?? ""
        return Button { model.film.open(of, key, start: false) } label: {
            HStack(spacing: 18) {
                Picture(from: e.words("pictures"), name: e.str("name"), wide: 208).frame(width: 208, height: 117)
                    .overlay(alignment: .topTrailing) { if e.yes("watched") { Tick() } }.overlay(alignment: .bottom) { if let p = e.num("progress") { Far(of: p) } }.clipShape(RoundedRectangle(cornerRadius: 16))
                VStack(alignment: .leading, spacing: 2) {
                    Text(n + e.str("name")).font(.system(size: 16, weight: .bold)).lineLimit(2)
                    Text([e.str("facts"), e.str("versions")].filter { !$0.isEmpty }.joined(separator: " · ")).font(.system(size: 13)).foregroundStyle(Color.dim)
                    if !e.str("overview").isEmpty { Text(e.str("overview")).font(.system(size: 13)).foregroundStyle(Color.dim).lineLimit(2).frame(maxWidth: 760, alignment: .leading) }
                }
                Spacer(minLength: 0)
            }
            .padding(10).background(.white.opacity(over ? 0.06 : 0), in: RoundedRectangle(cornerRadius: 4))
            .overlay { Corners(long: over ? 16 : 0).stroke(.white, lineWidth: 2).animation(still ? nil : .easeOut(duration: 0.18), value: over) }.contentShape(Rectangle())
        }
        .buttonStyle(.plain).steered(18) { model.film.open(of, key, start: false) }.onHover { over = $0 }.accessibilityElement(children: .combine)
        .contextMenu {
            Button("Play From the Start") { model.film.open(of, key, start: true) }
            Button(e.yes("watched") ? "Mark as Not Watched" : "Mark as Watched") { model.act("tvMark", ["id": of, "keys": [key], "on": !e.yes("watched")]) }
        }
    }
}

// MARK: A list of titles

private struct ListHead: View {
    let model: Model
    @ObservedObject var page: Page
    let a: Told
    @State private var filtering = false
    var body: some View {
        HStack(spacing: 8) {
            Text(a.str("name")).font(.system(size: 34, weight: .black)).lineLimit(1)
            Spacer()
            Text(a.str("count")).font(.system(size: 13)).foregroundStyle(Color.dim).padding(.trailing, 6)
            if page.kind == "tvBrowse", (a.num("all") ?? 0) > 0 {
                if page.call.str("cat") != "unsorted", !model.kid { Chip("Add") { model.open(["call": "tvAddPage"]) } }
                if a.yes("collections") { Chip("Collections") { model.open(["call": "tvCollections"]) } }
                if ["series", "anime"].contains(page.call.str("cat")) { Chip("Channels") { model.open(["call": "tvChannels"]) } }
                if a.yes("upcoming") { Chip("New & coming up") { model.open(["call": "tvUpcoming"]) } }
                Picker("Order", selection: Binding(get: { page.call.str("sort") }, set: { model.again("sort", $0) })) { Text("Newest First").tag(""); Text("By Name").tag("name"); Text("By Year").tag("year") }.labelsHidden().fixedSize()
                let n = Int(a.num("filters") ?? 0)
                Chip(n > 0 ? "Filters (\(n))" : "Filters", on: n > 0) { filtering = true }.popover(isPresented: $filtering, arrowEdge: .bottom) { ScrollView { Filters(model: model, on: page.call.sub("filters") ?? Told(), offered: a.sub("offered") ?? Told(), count: n).padding(16) }.frame(width: 420).frame(maxHeight: 460) }
            }
        }
        .padding(.horizontal, side).padding(.vertical, 6)
    }
}
/// The choices the engine offers for these titles.
private struct Filters: View {
    let model: Model, on: Told, offered: Told, count: Int
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            group("Watched", "watched", offered.words("watched").map { ($0, ["unwatched": "Unwatched", "progress": "In progress"][$0] ?? "Watched") })
            group("Genre", "genre", offered.words("genres").map { ($0, $0) })
            group("Years", "decade", offered.numbers("decades").map { ($0, "\($0)s") })
            group("Quality", "quality", offered.words("quality").map { ($0, $0 == "2160" ? "4K" : "\($0)p") })
            if offered.str("subs") == "some" { group("Subtitles", "subs", [(true, "With subtitles")]) }
            if count > 0 { Button("Clear All") { model.again("filters", [String: Any]()) } }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    @ViewBuilder private func group(_ title: String, _ field: String, _ all: [(value: Any, words: String)]) -> some View {
        if !all.isEmpty {
            Text(title).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.dim)
            Flow { ForEach(all, id: \.words) { c in
                let set = on.all[field].map { "\($0)" == "\(c.value)" } ?? false
                Chip(c.words, on: set) { model.again("filters", on.with(field, set ? nil : c.value).all) }
            } }
        }
    }
}
