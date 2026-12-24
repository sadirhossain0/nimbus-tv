import SwiftUI
import UniformTypeIdentifiers

// Pages the engine describes itself: words, lines and buttons (native/core/src/plain.rs says what can be on them).

private let side: CGFloat = 48
private let symbols = ["cloud": "cloud", "chat": "bubble.left", "done": "checkmark.circle.fill", "info": "exclamationmark.triangle", "add": "arrow.down.circle", "people": "person.2", "share": "folder.badge.person.crop", "lock": "lock"]

@MainActor struct PlainPage: View {
    let model: Model, a: Told
    var body: some View {
        ForEach(Array(a.list("plain").enumerated()), id: \.offset) { _, p in part(p) }
    }
    @ViewBuilder private func part(_ p: Told) -> some View {
        if !p.str("big").isEmpty { Text(p.str("big")).font(.system(size: 34, weight: .black)).padding(.horizontal, side).padding(.vertical, 8) }
        else if !p.str("head").isEmpty { Text(p.str("head")).font(.system(size: 20, weight: .heavy)).padding(.horizontal, side).padding(.top, 20).padding(.bottom, 10) }
        else if !p.str("say").isEmpty { words(p.str("say"), Color.dim) }
        else if !p.str("bad").isEmpty { words(p.str("bad"), .red) }
        else if !p.str("wait").isEmpty { HStack(spacing: 12) { ProgressView().controlSize(.small); Text(p.str("wait")).foregroundStyle(Color.dim) }.padding(.horizontal, side).padding(.vertical, 8) }
        else if !p.str("code").isEmpty || !p.words("dots").isEmpty {
            HStack(spacing: 28) {
                if !p.words("dots").isEmpty { Dots(rows: p.words("dots"), size: p.words("dots").count > 60 ? 320 : 160) }
                Text(p.str("code")).font(.system(size: p.yes("small") ? 16 : 42, weight: .bold, design: .monospaced)).frame(maxWidth: p.yes("small") ? 380 : nil, alignment: .leading).textSelection(.enabled)
            }.padding(.horizontal, side).padding(.vertical, 10)
        }
        else if !p.str("row").isEmpty {
            Text(p.str("title")).font(.system(size: 20, weight: .heavy)).padding(.horizontal, side).padding(.top, 20).padding(.bottom, 10)
            Row(model: model, style: p.str("style"), cards: p.list("cards"), more: nil)
        }
        else if p.str("id").isEmpty { Flow { ForEach(p.list("acts"), id: \.id) { x in if p.yes("chips") { Chip(x.str("words"), on: x.yes("on")) { model.does(x) } } else { button(x) } } }.padding(.horizontal, side).padding(.vertical, 6) }
        else { line(p) }
    }
    private func words(_ t: String, _ c: Color) -> some View { Text(t).font(.system(size: 14)).foregroundStyle(c).frame(maxWidth: 820, alignment: .leading).padding(.horizontal, side).padding(.vertical, 4) }
    private func button(_ x: Told) -> some View { Small(x.str("words"), main: x.yes("main")) { model.does(x) }.disabled(x.yes("off")) }
    @ViewBuilder private func line(_ p: Told) -> some View {
        if let tap = p.sub("tap") {
            let on = Binding(get: { p.yes("on") }, set: { _ in model.does(tap) })
            Slab(title: p.str("title"), about: p.words("about")) {
                if !p.yes("switch") { Toggle(p.str("title"), isOn: on).toggleStyle(Filled(bare: true)).labelsHidden() }
            } buttons: {
                if p.yes("switch") { Toggle(p.str("title"), isOn: on).toggleStyle(.switch).labelsHidden() }
            }
            .contentShape(Rectangle()).onTapGesture { model.does(tap) }.steered { model.does(tap) }
        } else {
            Slab(title: p.str("title"), about: p.words("about")) {
                if let s = symbols[p.str("icon")] { Image(systemName: s).font(.system(size: 20)).frame(width: 28) }
            } buttons: { ForEach(p.list("acts"), id: \.id) { button($0) } }
        }
        if let far = p.num("part") { Far(of: far).clipShape(Capsule()).padding(.horizontal, side) }
    }
}
private extension Told { var id: String { str("id") } }

extension Model {
    /// Does what a button of such a page says.
    func does(_ act: Told) {
        if let s = act.sub("sure") { sure = Sure(title: s.str("title"), about: s.str("say"), yes: s.str("yes")) { self.does(act.with("sure", nil)) } }
        else if let ask = act.sub("ask") { self.act(ask.str("call"), ask.all) }
        else if let to = act.sub("open") { open(to.all) }
        else if let o = act.sub("again") { again(o.all) }
        else if !act.str("copy").isEmpty {
            NSPasteboard.general.clearContents()
            said = NSPasteboard.general.setString(act.str("copy"), forType: .string) ? "Link copied" : "The link couldn't be copied. Try again"
        }
        else if let f = act.sub("fill") { show(FillForm(model: self, f: f)) }
        else if let web = URL(string: act.str("web")), web.scheme == "https" { NSWorkspace.shared.open(web) }
        else if let s = act.sub("save") { save(s) }
        else if let l = act.sub("load") { load(l) }
    }
    private func save(_ call: Told) {
        Task {
            var f: Told?
            guard await guarded({ f = Told(try await Engine.ask(call.str("call"), call.all)) }), let f else { return }
            let panel = NSSavePanel()
            (panel.nameFieldStringValue, panel.allowedContentTypes) = (f.str("name"), [.json])
            guard panel.runModal() == .OK, let to = panel.url else { return }
            if await guarded({ try Data(f.str("text").utf8).write(to: to, options: .atomic) }) { said = "Saved" }
        }
    }
    private func load(_ call: Told) {
        let panel = NSOpenPanel()
        (panel.allowedContentTypes, panel.prompt) = ([.json], "Choose")
        guard panel.runModal() == .OK, let from = panel.url else { return }
        Task {
            var fields = call.all
            guard await guarded({
                // A larger file isn't one of ours: the engine says so.
                let size = try from.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                fields["text"] = size > 200_000 ? "" : String(decoding: try Data(contentsOf: from), as: UTF8.self)
            }) else { return }
            fields["name"] = from.lastPathComponent
            act(call.str("call"), fields)
        }
    }
}
@MainActor struct FillForm: View {
    let model: Model, f: Told
    @State private var now: [String: String]
    init(model: Model, f: Told) {
        (self.model, self.f) = (model, f)
        _now = State(initialValue: Dictionary(f.list("fields").map { ($0.str("key"), $0.str("was")) }, uniquingKeysWith: { a, _ in a }))
    }
    var body: some View {
        Sheet(model: model, title: f.str("title"), yes: f.str("yes"), save: {
            let set = now.mapValues { $0.trimmingCharacters(in: .whitespaces) as Any }
            if f.yes("again") { model.again(set) }
            else if let ask = f.sub("ask") {
                let a = Told(try await Engine.ask(ask.str("call"), ask.all.merging(set) { _, new in new }))
                if let words = a?.str("say"), !words.isEmpty { model.said = words }
            }
        }) {
            if !f.str("say").isEmpty { Text(f.str("say")).foregroundStyle(Color.dim) }
            ForEach(Array(f.list("fields").enumerated()), id: \.offset) { _, x in
                let k = x.str("key"), at = Binding(get: { now[k] ?? "" }, set: { now[k] = $0 })
                if x.yes("secret") { SecureField(x.str("label"), text: at) } else { TextField(x.str("label"), text: at) }
            }
        }
    }
}
