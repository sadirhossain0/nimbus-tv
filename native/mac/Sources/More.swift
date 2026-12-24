import SwiftUI

// Sorting downloads, channels, your year, the right info for a title, and who the profiles are.

private let side: CGFloat = 48
private let icons = ["movies": "film", "series": "tv", "anime": "star"]
private let ground = Color.white.opacity(0.06)
private func joined(_ all: String...) -> String { all.filter { !$0.isEmpty }.joined(separator: " · ") }

@MainActor struct MorePages: View {
    let model: Model, page: Page, a: Told
    var body: some View {
        if !a.list("plain").isEmpty { PlainPage(model: model, a: a) }
        else { kinds }
    }
    @ViewBuilder private var kinds: some View {
        switch page.kind {
        case "tvAddPage": add
        case "tvSort": sort
        case "tvChannels": channels
        case "tvTime": time
        case "tvFind": find
        case "tvProfiles": profiles
        default: EmptyView()
        }
    }
    private func big(_ words: String) -> some View { Text(words).font(.system(size: 34, weight: .black)).padding(.horizontal, side).padding(.vertical, 8) }
    private func head(_ words: String) -> some View { Text(words).font(.system(size: 20, weight: .heavy)).padding(.horizontal, side).padding(.top, 20).padding(.bottom, 10) }
    private func told(_ words: String) -> some View { Text(words).font(.system(size: 14)).foregroundStyle(Color.dim).frame(maxWidth: 820, alignment: .leading).padding(.horizontal, side).padding(.vertical, 4) }

    @ViewBuilder private var add: some View {
        big("Add movies & shows")
        told(a.str("about"))
        if let d = a.sub("draft") {
            let show = d.str("show"), movies = d.str("cat") == "movies"
            Slab(title: movies ? "Ready to add" : show.isEmpty ? "No show name yet" : show, about: [movies ? "Check the names first: they say where each one goes." : "The show these episodes are from"]) { EmptyView() } buttons: {
                Small(d.str("button"), main: true) { model.act("tvAddStart", [:]) }
                if !movies { Small("Rename…") { model.show(AddedForm(model: model, i: nil, fields: [("title", "Show name", show)])) } }
                Small("Cancel") { model.act("tvAddForget", [:]) }
            }
            ForEach(Array(d.list("items").enumerated()), id: \.offset) { n, i in
                Slab(title: i.str("what"), about: [joined(i.str("file"), i.str("subs")), "→ \(i.str("where"))"]) { EmptyView() } buttons: {
                    Small("Change…") { model.show(AddedForm(model: model, i: n, fields: movies ? [("title", "Title", i.str("title")), ("year", "Year", whole(i, "year"))] : [("season", "Season", whole(i, "season")), ("episode", "Episode", whole(i, "episode"))])) }
                    Small("Leave Out") { model.act("tvAddLeave", ["i": n]) }
                }
            }
        } else {
            ForEach(a.list("cats"), id: \.key) { c in
                let id = c.str("id")
                Slab(title: c.str("name"), about: [c.str("about")]) { Image(systemName: icons[id] ?? "film").font(.system(size: 24)).frame(width: 34) } buttons: { Small("Choose Videos…", main: id == "movies") { model.pickVideos(id) }; Small("From Telegram…") { model.open(["call": "tvFrom", "cat": id]) } }
            }
        }
        if !a.list("jobs").isEmpty {
            HStack { Text("Adding").font(.system(size: 20, weight: .heavy)); Spacer(); if a.yes("over") { Small("Clear Finished") { model.act("tvAddClear", [:]) } } }.padding(.horizontal, side).padding(.top, 20).padding(.bottom, 10)
            ForEach(Array(a.list("jobs").enumerated()), id: \.offset) { _, j in
                let id = Int(j.num("id") ?? 0)
                Slab(title: j.str("name"), about: [j.str("words"), j.str("note")]) { Image(systemName: j.yes("done") ? "checkmark.circle.fill" : j.yes("failed") ? "exclamationmark.triangle" : "arrow.up.circle").font(.system(size: 20)).frame(width: 28) } buttons: {
                    if j.yes("again") { Small("Try Again") { model.act("tvAddAgain", ["id": id]) } }
                    if !j.yes("done"), !j.yes("failed") { Small("Stop") { model.act("tvAddStop", ["id": id]) } }
                }
                if let p = j.num("part") { Far(of: p).clipShape(Capsule()).padding(.horizontal, side) }
            }
        }
    }
    private func whole(_ x: Told, _ k: String) -> String { x.num(k).map { String(Int($0)) } ?? "" }
    @ViewBuilder private var sort: some View {
        let n = Int(a.num("waiting") ?? 0), busy = a.sub("batch")?.yes("running") ?? false
        let ready = a.list("groups").filter { $0.yes("ready") }.flatMap { $0.words("keys") }
        big("Sort downloads")
        Toggle(isOn: Binding(get: { a.yes("auto") }, set: { model.set("autoSort", $0) })) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Sort downloads automatically").font(.system(size: 15, weight: .semibold))
                Text("Videos that arrive in the top folder or /Downloads go into Movies, TV Series or Anime when their name and TMDB clearly agree. The rest wait here.").font(.system(size: 13)).foregroundStyle(Color.dim)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .toggleStyle(.switch).padding(16).background(ground, in: RoundedRectangle(cornerRadius: 16)).padding(.horizontal, side).padding(.vertical, 5)
        if let b = a.sub("batch") { Batch(model: model, b: b) }
        head(n > 0 ? "Waiting for a look (\(n))" : "Nothing waiting")
        if n == 0 { told("Downloads that can't be sorted automatically show up here.") }
        if ready.count > 1, !busy { Worded("checkmark", "File All \(ready.count) as Suggested") { model.act("tvSortFile", ["keys": ready]) }.padding(.horizontal, side).padding(.vertical, 4) }
        ForEach(a.list("groups"), id: \.key) { Waiting(model: model, g: $0, busy: busy) }
        if !a.list("sorted").isEmpty {
            head("Sorted automatically")
            told("Undo puts a video back where it arrived and leaves it there.")
            ForEach(a.list("sorted"), id: \.key) { v in
                Slab(title: v.str("title"), about: ["\(v.str("name")) → \(v.str("folder"))"]) { EmptyView() } buttons: { Small("Undo") { model.act("tvSortBack", ["key": v.str("key")]) } }
            }
        }
    }
    @ViewBuilder private var channels: some View {
        big("Channels")
        told("Pick a few shows and they play non-stop, in random order. Your place in each show stays as it is.")
        ForEach(a.list("channels"), id: \.key) { c in
            Slab(title: c.str("name"), about: [joined(c.str("sub"), c.str("names"))]) { EmptyView() } buttons: {
                Small("Play", main: true) { model.channel(c.str("id")) }.disabled(c.str("names").isEmpty)
                Small("Edit…") { model.show(ChannelForm(model: model, c: c, shows: a.list("shows"))) }
            }
        }
        if a.list("shows").isEmpty { told("Add a show first, then you can make a channel.") }
        else { Worded("plus", "New Channel…") { model.show(ChannelForm(model: model, c: nil, shows: a.list("shows"))) }.padding(.horizontal, side).padding(.vertical, 8) }
    }
    @ViewBuilder private var time: some View {
        big(a.str("name"))
        if !a.str("empty").isEmpty { told(a.str("empty")) } else {
            told(a.str("about"))
            let years = a.numbers("years")
            if years.count > 1 { Flow { ForEach(years, id: \.self) { y in Chip(String(y), on: a.num("year") == Double(y)) { model.again("year", y) } } }.padding(.horizontal, side).padding(.vertical, 6) }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 190), spacing: 14)], alignment: .leading, spacing: 14) {
                ForEach(Array(a.list("stats").enumerated()), id: \.offset) { _, s in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.str("label")).font(.system(size: 13)).foregroundStyle(Color.dim)
                        Text(s.str("value")).font(.system(size: 24, weight: .heavy)).lineLimit(2).minimumScaleFactor(0.7)
                        if !s.str("sub").isEmpty { Text(s.str("sub")).font(.system(size: 12.5)).foregroundStyle(Color.dim).lineLimit(2) }
                    }
                    .padding(16).frame(maxWidth: .infinity, minHeight: 100, alignment: .topLeading).background(ground, in: RoundedRectangle(cornerRadius: 16)).accessibilityElement(children: .combine)
                }
            }
            .padding(.horizontal, side).padding(.vertical, 8)
            head("Month by month")
            HStack(alignment: .bottom, spacing: 10) {
                ForEach(Array(a.list("months").enumerated()), id: \.offset) { _, m in
                    let of = m.num("of") ?? 0
                    VStack(spacing: 0) {
                        Text(m.str("label")).font(.system(size: 12)).foregroundStyle(Color.dim).lineLimit(1).fixedSize().padding(.bottom, 4)
                        if of > 0 { UnevenRoundedRectangle(topLeadingRadius: 5, topTrailingRadius: 5).fill(LinearGradient(colors: [Color(0xA37BFF), .purple], startPoint: .top, endPoint: .bottom)).frame(maxWidth: 34).frame(height: max(3, 130 * of)) }
                        Rectangle().fill(.white.opacity(0.2)).frame(height: 1)
                        Text(m.str("name")).font(.system(size: 12)).foregroundStyle(Color.dim).padding(.top, 5)
                    }
                    .frame(maxWidth: .infinity).help(m.str("about")).accessibilityElement(children: .ignore).accessibilityLabel(m.str("about"))
                }
            }
            .frame(maxWidth: 900).padding(.horizontal, side)
            head("Most watched")
            Flow(space: 14, line: 14) { ForEach(Array(a.list("top").enumerated()), id: \.offset) { Card(model: model, c: $0.element, wide: 256) } }.padding(.horizontal, side)
        }
    }
    @ViewBuilder private var find: some View {
        let all = a.list("list")
        ForEach(Array(all.enumerated()), id: \.offset) { _, r in
            Slab(title: r.str("name"), about: [r.num("year").map { String(Int($0)) } ?? "", r.str("overview")]) {
                Picture(from: [r.str("poster")].filter { !$0.isEmpty }, name: r.str("name"), wide: 72).frame(width: 72, height: 108).clipShape(RoundedRectangle(cornerRadius: 8))
            } buttons: { Small(r.yes("now") ? "This Is It Now" : "This One", main: !r.yes("now")) { matched(r.all["id"] ?? NSNull()) }.disabled(r.yes("now")) }
        }
        if all.isEmpty { Nothing("magnifyingglass", "Nothing found", "Try the name without the year, or its name in English.") }
        if a.yes("matched") { Worded(nil, "None of These: Use the File's Own Name") { matched(NSNull()) }.padding(.horizontal, side).padding(.vertical, 8) }
    }
    /// Its page is right again; the search for it is over.
    private func matched(_ tmdb: Any) { let id = page.call.str("id"); Task { if await model.guarded({ try await Engine.ask("tvMatch", ["id": id, "tmdb": tmdb]) }) { model.back() } } }
    @ViewBuilder private var profiles: some View {
        let all = a.list("list"), ages = a.list("ages")
        big("Profiles")
        told("Everyone has their own Continue watching, My List and watched marks.")
        ForEach(all, id: \.key) { x in
            let age = x.yes("kid") ? ages.first { $0.num("age") == x.num("age") }.map { "Kids, \($0.str("label").lowercased())" } ?? "" : ""
            Slab(title: x.str("name"), about: [joined(age, x.yes("pin") ? "PIN" : "")]) { Avatar(who: x, size: 52) } buttons: {
                // A locked one asks for its PIN before it's changed.
                Small("Edit…") { if x.yes("pin") { model.show(PinForm(model: model, x: x, ages: ages)) } else { model.show(ProfileForm(model: model, x: x, ages: ages, n: 0)) } }
            }
        }
        if Double(all.count) < a.num("most") ?? 0 { Worded("plus", "Add a Profile…") { model.show(ProfileForm(model: model, x: nil, ages: ages, n: all.count)) }.padding(.horizontal, side).padding(.vertical, 8) }
    }
}

struct Small: View {
    let words: String, main: Bool, act: () -> Void
    @Environment(\.isEnabled) private var can
    init(_ words: String, main: Bool = false, act: @escaping () -> Void) { (self.words, self.main, self.act) = (words, main, act) }
    var body: some View { Button(action: act) { SmallFace(words: words, main: main) }.buttonStyle(Lift(grow: 1.03)).steered(10, act).opacity(can ? 1 : 0.5) }
}
private struct SmallFace: View {
    let words: String
    var main = false
    var body: some View { Text(words).font(.system(size: 14, weight: .bold)).lineLimit(1).foregroundStyle(main ? Color.night : .white).padding(.horizontal, 14).frame(height: 34).background(main ? Color.white : .white.opacity(0.16), in: RoundedRectangle(cornerRadius: 10)) }
}
/// A picture (or none), words, and what can be done with it: beside them, or below when that's too narrow.
struct Slab<P: View, B: View>: View {
    let title: String, about: [String]
    @ViewBuilder let picture: () -> P
    @ViewBuilder let buttons: () -> B
    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 16) { picture(); words.frame(minWidth: 260, maxWidth: .infinity, alignment: .leading); HStack(spacing: 8) { buttons() }.fixedSize() }
            VStack(alignment: .leading, spacing: 12) { HStack(spacing: 16) { picture(); words.frame(maxWidth: .infinity, alignment: .leading) }; Flow { buttons() } }
        }
        .padding(14).background(ground, in: RoundedRectangle(cornerRadius: 16)).padding(.horizontal, side).padding(.vertical, 5)
    }
    private var words: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.system(size: 16, weight: .bold)).lineLimit(2)
            ForEach(about.filter { !$0.isEmpty }, id: \.self) { Text($0).font(.system(size: 13)).foregroundStyle(Color.dim).lineLimit(2) }
        }
    }
}

// MARK: Sorting

@MainActor private struct Batch: View {
    let model: Model, b: Told
    var body: some View {
        let n = Int(b.num("undo") ?? 0)
        Slab(title: b.str("text"), about: [b.str("stopped").isEmpty ? "" : "Stopped: \(b.str("stopped"))", b.str("skipped")]) { EmptyView() } buttons: {
            if b.yes("running") { Small("Stop") { model.act("tvSortStop", [:]) } } else {
                if n > 0 { Small(n == 1 ? "Undo" : "Undo All \(n)") { model.act("tvSortUndo", [:]) } }
                Small("Close") { model.act("tvSortClose", [:]) }
            }
        }
        if b.yes("running") { Far(of: (b.num("done") ?? 0) / max(1, b.num("total") ?? 1)).clipShape(Capsule()).padding(.horizontal, side) }
    }
}
@MainActor private struct Waiting: View {
    let model: Model, g: Told, busy: Bool
    @State private var all = false
    var body: some View {
        let to = g.str("to"), keys = g.words("keys"), many = keys.count, videos = g.list("videos")
        let about = joined(to.isEmpty ? g.str("count") : "\(g.str("count")) → \(to)", g.str("via").isEmpty ? "" : "Found from \(g.str("via"))", g.str("why"))
        Slab(title: g.str("title"), about: [about, many == 1 ? videos.first?.str("name") ?? "" : ""]) {
            Group {
                if g.str("poster").isEmpty { Color.paper.overlay { Image(systemName: g.yes("show") ? "tv" : "film").font(.system(size: 22)).foregroundStyle(Color.dim) } }
                else { Picture(from: [g.str("poster")], name: g.str("title"), wide: 60) }
            }
            .frame(width: 60, height: 90).clipShape(RoundedRectangle(cornerRadius: 8))
        } buttons: {
            Group {
                if g.yes("ready") { Small(many > 1 ? "File All \(many) in \(to)" : "File It in \(to)", main: true) { model.act("tvSortFile", ["keys": keys]) } }
                if g.yes("askSeason") { Small("Choose Season…", main: true) { seasons(nil) } }
                Menu {
                    ForEach([("movies", "Movies"), ("series", "TV Series"), ("anime", "Anime")], id: \.0) { c in
                        Button(c.1) { if c.0 != "movies", g.yes("askSeason") { seasons(c.0) } else { model.act("tvSortFile", ["keys": keys, "cat": c.0]) } }
                    }
                } label: { SmallFace(words: to.isEmpty ? "Movie, Series or Anime…" : "Something Else…") }
                    .menuStyle(.button).buttonStyle(Lift(grow: 1.03)).menuIndicator(.hidden).fixedSize()
                Small(many > 1 ? "Leave Them Here" : "Leave It Here") { model.act("tvSortLeave", ["keys": keys]) }
            }
            .disabled(busy)
        }
        ForEach(videos.filter { !$0.str("failed").isEmpty }, id: \.key) { Text("\($0.str("name")): \($0.str("failed"))").font(.system(size: 13)).foregroundStyle(.red).padding(.horizontal, side + 14) }
        if many > 1 {
            Chip(all ? "Hide Episodes" : "Show Episodes") { all.toggle() }.padding(.horizontal, side).padding(.vertical, 2)
            if all { ForEach(videos, id: \.key) { Text(joined($0.str("guess"), $0.str("name"))).font(.system(size: 13)).foregroundStyle(Color.dim).lineLimit(1).padding(.horizontal, side + 14).padding(.vertical, 1) } }
        }
    }
    private func seasons(_ cat: String?) {
        Task {
            var all: [Told] = []
            guard await model.guarded({ all = (try await Engine.ask("tvSeasons", ["tmdb": g.all["tmdb"] ?? NSNull()]) as? [Any] ?? []).compactMap { Told($0) } }) else { return }
            model.show(SeasonForm(model: model, g: g, cat: cat, all: all))
        }
    }
}

// MARK: Things to fill in

/// It stays open until it could be saved, and says itself what's wrong: nothing else can be asked over it.
@MainActor struct Sheet<Inside: View>: View {
    let model: Model, title: String, yes: String?
    var can = true
    /// Something else to do with it, like deleting.
    var other: (words: String, act: () -> Void)?
    var save: @MainActor () async throws -> Void = {}
    @ViewBuilder let inside: () -> Inside
    @State private var busy = false
    @State private var wrong = ""
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(.headline).padding(.horizontal, 20).padding(.top, 20)
            Form { inside() }.formStyle(.grouped).scrollContentBackground(.hidden)
            if !wrong.isEmpty { Text(wrong).foregroundStyle(.red).padding(.horizontal, 20).padding(.bottom, 8) }
            HStack {
                if let other { Button(other.words, role: .destructive, action: other.act) }
                Spacer()
                Button("Cancel", role: .cancel) { model.form = nil }.keyboardShortcut(.cancelAction)
                if let yes { Button(yes, action: go).keyboardShortcut(.defaultAction).disabled(!can) }
            }
            .padding([.horizontal, .bottom], 20)
        }
        .disabled(busy).frame(width: 460).frame(minHeight: 200, maxHeight: 620).fixedSize(horizontal: false, vertical: true)
    }
    private func go() {
        (busy, wrong) = (true, "")
        let mine = model.form?.id
        Task {
            do {
                try await save()
                // It may have gone on to another one.
                if model.form?.id == mine { model.form = nil }
                await model.redraw()
            } catch {
                let p = error as? Engine.Problem
                if p?.signedOut == true { model.form = nil; await model.guarded { throw error } }
                wrong = p?.text ?? error.localizedDescription
            }
            busy = false
        }
    }
}
@MainActor private struct SeasonForm: View {
    let model: Model, g: Told, cat: String?, all: [Told]
    var body: some View {
        Sheet(model: model, title: g.str("part").isEmpty ? "Which season?" : "Which season is “\(g.str("part"))”?", yes: nil) {
            ForEach(Array(all.enumerated()), id: \.offset) { _, s in
                Button {
                    var ask: [String: Any] = ["keys": g.words("keys"), "season": s.all["n"] ?? 0]
                    if let cat { ask["cat"] = cat }
                    model.form = nil
                    model.act("tvSortFile", ask)
                } label: { HStack { Text(s.str("name")); Spacer(); Text(s.str("sub")).foregroundStyle(.secondary) }.contentShape(Rectangle()) }
                    .buttonStyle(.plain)
            }
        }
    }
}
/// What one of the picked videos is, or (without `i`) which show they're all from.
@MainActor struct AddedForm: View {
    let model: Model, i: Int?, fields: [(key: String, name: String, was: String)]
    @State private var now: [String: String]
    init(model: Model, i: Int?, fields: [(key: String, name: String, was: String)]) {
        (self.model, self.i, self.fields) = (model, i, fields)
        _now = State(initialValue: Dictionary(uniqueKeysWithValues: fields.map { ($0.key, $0.was) }))
    }
    var body: some View {
        Sheet(model: model, title: i == nil ? "What's the show called?" : "What is it?", yes: "Save", save: {
            var set: [String: Any] = [:]
            for (k, v) in now { let v = v.trimmingCharacters(in: .whitespaces); set[k] = k == "title" ? v as Any : Int(v).map { $0 as Any } ?? NSNull() }
            try await Engine.ask("tvAddEdit", ["i": i.map { $0 as Any } ?? NSNull(), "set": set])
        }) {
            ForEach(fields, id: \.key) { f in TextField(f.name, text: Binding(get: { now[f.key] ?? "" }, set: { now[f.key] = $0 })) }
        }
    }
}
@MainActor struct ChannelForm: View {
    let model: Model, c: Told?, shows: [Told]
    @State private var name: String
    @State private var on: [String]
    init(model: Model, c: Told?, shows: [Told]) {
        let was = c?.words("shows") ?? []
        // The ones already in it first.
        (self.model, self.c, self.shows) = (model, c, shows.filter { was.contains($0.str("show")) } + shows.filter { !was.contains($0.str("show")) })
        _name = State(initialValue: c?.str("name") ?? "")
        _on = State(initialValue: was)
    }
    private var other: (words: String, act: () -> Void)? { c.map { c in ("Delete Channel", { model.form = nil; model.act("tvChannelDelete", ["id": c.str("id")]) }) } }
    var body: some View {
        Sheet(model: model, title: c == nil ? "New channel" : "Edit channel", yes: "Save", can: !on.isEmpty, other: other, save: {
            let called = name.trimmingCharacters(in: .whitespaces)
            // Named after its shows, until it's given a name of its own.
            var ask: [String: Any] = ["name": c?.yes("made") == true && called == c?.str("name") ? "" : called, "shows": on]
            if let c { ask["id"] = c.str("id") }
            try await Engine.ask("tvChannelSave", ask)
        }) {
            TextField("Name", text: $name, prompt: Text("Optional"))
            Section("Shows") {
                ForEach(shows, id: \.shown) { s in
                    let id = s.str("show")
                    Toggle(isOn: Binding(get: { on.contains(id) }, set: { v in on.removeAll { $0 == id }; if v { on.append(id) } })) { Text(s.str("name")); Text(s.str("episodes")) }.toggleStyle(.checkbox)
                }
            }
        }
    }
}
private extension Told { var shown: String { str("show") } }
@MainActor private struct PinForm: View {
    let model: Model, x: Told, ages: [Told]
    @State private var pin = ""
    var body: some View {
        Sheet(model: model, title: "\(x.str("name"))'s PIN, to change the profile", yes: "Go On", can: !pin.isEmpty, save: {
            try await Engine.ask("tvPin", ["id": x.str("id"), "pin": pin])
            model.show(ProfileForm(model: model, x: x, ages: ages, n: 0))
        }) { SecureField("PIN", text: $pin) }
    }
}
@MainActor struct ProfileForm: View {
    let model: Model, x: Told?, ages: [Told]
    @State private var name: String
    @State private var picture: Int
    @State private var kid: Bool
    @State private var age: Int
    @State private var pin = ""
    @State private var off = false
    init(model: Model, x: Told?, ages: [Told], n: Int) {
        (self.model, self.x, self.ages) = (model, x, ages)
        let kid = x?.yes("kid") ?? false
        _name = State(initialValue: x?.str("name") ?? "")
        _picture = State(initialValue: Int(x?.num("picture") ?? Double(n)) & 7)
        _kid = State(initialValue: kid)
        _age = State(initialValue: kid ? Int(x?.num("age") ?? 10) : 10)
    }
    private var main: Bool { x?.yes("first") ?? false }
    private var other: (words: String, act: () -> Void)? {
        guard let x, !main else { return nil }
        return ("Delete…", {
            model.form = nil
            model.sure = Sure(title: "Delete \(x.str("name"))?", about: "Their Continue watching and watched marks go with it, on every device.", yes: "Delete") { model.act("tvProfileDelete", ["id": x.str("id")]) }
        })
    }
    var body: some View {
        Sheet(model: model, title: x == nil ? "Add a profile" : "Edit profile", yes: x == nil ? "Add" : "Save", can: !name.trimmingCharacters(in: .whitespaces).isEmpty, other: other, save: {
            var ask: [String: Any] = ["name": name, "avatar": picture]
            if let x { ask["id"] = x.str("id") }
            if !main { ask["kid"] = kid; ask["age"] = age }
            if off { ask["pin"] = "" } else if !pin.isEmpty { ask["pin"] = pin }
            try await Engine.ask("tvProfileSave", ask)
        }) {
            TextField("Name", text: Binding(get: { name }, set: { name = String($0.prefix(20)) }))
            HStack(spacing: 6) {
                ForEach(0..<8) { i in
                    Button { picture = i } label: { Avatar(who: Told(["name": name.isEmpty ? "A" : name, "picture": i]), size: 38).padding(3).overlay { if i == picture { RoundedRectangle(cornerRadius: 11).stroke(.white, lineWidth: 2) } } }
                        .buttonStyle(.plain).accessibilityLabel("Picture \(i + 1)").accessibilityAddTraits(i == picture ? .isSelected : [])
                }
            }
            if !main {
                Toggle(isOn: $kid) { Text("Kids profile"); Text("Only movies and shows rated for children, and no settings.") }
                if kid { Picker("Rated for ages", selection: $age) { ForEach(ages, id: \.years) { g in Text("\(g.str("label")) (\(g.str("rated")))").tag(g.years) } } }
            }
            Section {
                if !off { SecureField(x?.yes("pin") == true ? "New PIN" : "PIN lock", text: Binding(get: { pin }, set: { pin = String($0.prefix(4)) }), prompt: Text(x?.yes("pin") == true ? "Empty: stays as it is" : "4 digits, or empty for none")) }
                if x?.yes("pin") == true { Toggle("Remove the PIN", isOn: $off) }
            } footer: { Text("Asks for 4 digits before this profile opens. It keeps others in your home out of it; it isn't a password.").font(.callout).foregroundStyle(.secondary) }
        }
    }
}
private extension Told { var years: Int { Int(num("age") ?? 0) } }

/// In the settings: their own key for posters and stories.
@MainActor struct KeyRow: View {
    @ObservedObject var model: Model
    @State private var key = ""
    @State private var said = ""
    var body: some View {
        let s = model.settings, has = s.yes("tmdbKey")
        let about = s.str("tmdbStatus") == "badKey" ? "TMDB doesn't accept this key." : has ? "Your own key is used." : s.yes("tmdbBuiltIn") ? "This app has one already. Your own only matters if that one ever stops working." : "Posters, stories and ratings need a free key from themoviedb.org."
        SecureField(text: $key, prompt: Text(has ? "Another key" : "Your own key")) { Text("TMDB key"); Text(said.isEmpty ? about : said) }.onSubmit { save(key) }
        HStack {
            Spacer()
            if has { Button("Remove My Key") { save("") } }
            Button("Save Key") { save(key) }.disabled(key.trimmingCharacters(in: .whitespaces).isEmpty)
        }
    }
    private func save(_ k: String) {
        let k = k.trimmingCharacters(in: .whitespaces)
        Task {
            do { try await Engine.ask("tvSettings", ["set": ["tmdbKey": k]]) } catch { said = (error as? Engine.Problem)?.text ?? ""; return }
            (key, said) = ("", "")
            if !k.isEmpty { said = (try? await Engine.ask("tvTmdbCheck")) as? Bool == true ? "TMDB accepts this key" : "TMDB doesn't accept this key, or can't be reached" }
            await model.readSettings()
            await model.redraw()
        }
    }
}
