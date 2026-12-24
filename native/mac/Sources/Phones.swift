import AppKit
import SwiftUI

// A phone used as a remote (native/core/src/remote.rs): what it presses and types, and what it's told about the screen.
// A Mac's arrow keys don't go from button to button, so what can be pressed says where it is, and a ring shows which one it's at.

private struct OverFilm: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues { var overFilm: Bool { get { self[OverFilm.self] } set { self[OverFilm.self] = newValue } } }

extension View {
    /// A phone can go to it and press it.
    func steered(_ radius: CGFloat = 12, _ act: @escaping () -> Void) -> some View { modifier(Steered(radius: radius, act: act)) }
}
private struct Steered: ViewModifier {
    let radius: CGFloat, act: () -> Void
    @State private var here = false
    @Environment(\.overFilm) private var film
    @Environment(\.isEnabled) private var can
    func body(content: Content) -> some View {
        content.background(Place(act: act, film: film, can: can) { here = $0 })
            .overlay { if here { RoundedRectangle(cornerRadius: radius).strokeBorder(.white, lineWidth: 3).allowsHitTesting(false) } }
    }
}
private struct Place: NSViewRepresentable {
    let act: () -> Void, film: Bool, can: Bool, shown: (Bool) -> Void
    func makeNSView(context: Context) -> Spot { let s = Spot(); updateNSView(s, context: context); return s }
    func updateNSView(_ s: Spot, context: Context) { (s.act, s.film, s.can, s.shown) = (act, film, can, shown) }
}
final class Spot: NSView {
    var act: () -> Void = {}, film = false, can = true, shown: (Bool) -> Void = { _ in }
    static let all = NSHashTable<Spot>.weakObjects()
    override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); if window == nil { Spot.all.remove(self) } else { Spot.all.add(self) } }
    /// Clicks are for what's drawn over it.
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override func isAccessibilityElement() -> Bool { false }
    var frameInWindow: NSRect { convert(bounds, to: nil) }
    /// Rows go sideways inside a page that goes up and down: each of them is scrolled.
    func bringIntoView() {
        var scroll = enclosingScrollView
        while let s = scroll {
            if let d = s.documentView { d.scrollToVisible(d.convert(bounds.insetBy(dx: -70, dy: -90), from: self)) }
            scroll = s.superview?.enclosingScrollView
        }
    }
}

@MainActor final class Phones {
    private let model: Model
    private weak var at: Spot? { didSet { if oldValue !== at { oldValue?.shown(false); at?.shown(true) } } }
    init(_ model: Model) { self.model = model }

    /// Goes on from the start of the app to its end: signing in can be done with the phone, too.
    func listen() {
        Task {
            while true {
                do {
                    let a = Told(try await Engine.object("tvRemoteWait"))
                    for c in a.list("commands") { if let t = c.all["text"] as? String { types(t) } else { presses(c.str("key")) } }
                    if (a.num("phones") ?? 0) > 0 { try await Engine.ask("tvRemoteShown", onScreen()) } else if a.list("commands").isEmpty { at = nil }
                } catch { try? await Task.sleep(nanoseconds: 5_000_000_000) }
            }
        }
    }

    private var main: NSWindow? { NSApp.windows.first { $0.isVisible && $0.sheetParent == nil && $0.identifier?.rawValue.hasPrefix("main") == true } ?? NSApp.mainWindow }
    /// The box that's typed in, when there's one.
    private var box: NSTextView? { let w = main?.attachedSheet ?? main; return (w?.firstResponder as? NSTextView).flatMap { $0.isFieldEditor ? $0 : nil } }

    func types(_ t: String) {
        let line = t.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        at = nil
        if let b = box { b.selectAll(nil); b.insertText(line, replacementRange: b.selectedRange()); return }
        guard model.stage == .app, !model.film.on else { return }
        if model.here?.kind == "tvSearch" { model.again("query", line) } else { model.open(["call": "tvSearch", "query": line]) }
    }
    func presses(_ k: String) {
        let film = model.film
        if let sheet = main?.attachedSheet {
            // Questions and forms are the system's own: they take the keys themselves.
            let keys: [String: (UInt16, String)] = ["Enter": (36, "\r"), "Escape": (53, "\u{1b}"), "ArrowDown": (48, "\t"), "ArrowRight": (48, "\t"), "ArrowUp": (48, "\u{19}"), "ArrowLeft": (48, "\u{19}")]
            if let (code, words) = keys[k] { key(code, words, in: sheet, shift: words == "\u{19}") }
            return
        }
        let quiet = film.on && film.side == nil && film.held == nil
        if film.on { film.here() }
        switch k {
        case "ArrowLeft" where quiet, "MediaRewind" where film.on: jump(-10)
        case "ArrowRight" where quiet, "MediaFastForward" where film.on: jump(10)
        case "ArrowUp" where quiet: louder(0.05)
        case "ArrowDown" where quiet: louder(-0.05)
        case "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight": go(k)
        case "Enter":
            if let s = spot { s.act() } else if film.on { if film.held != nil { film.goOn() } else if quiet { offered() } } else if box != nil, let w = main { key(36, "\r", in: w) }
        case "Escape":
            if film.side != nil { film.beside(nil) } else if film.on { film.close() } else if model.stage == .app { model.back() }
            at = nil
        case "Home":
            if film.on { film.close() }
            at = nil
            if model.stage == .app { model.section(["call": "tvHome"]) }
        case "PlayPause" where film.on: film.deck?.toggle()
        case "MediaPlay" where film.deck?.on == false, "MediaPause" where film.deck?.on == true: film.deck?.toggle()
        default: break
        }
    }
    private func jump(_ by: Double) { if let d = model.film.deck { d.jump(d.at + by) } }
    private func louder(_ by: Float) { if let p = model.film.deck?.player { p.volume = max(0, min(1, p.volume + by)) } }
    private func offered() {
        let film = model.film
        switch film.offer {
        case "": film.deck?.toggle()
        case "next": film.next()
        case "dozed": film.undoze()
        default: film.skip()
        }
    }
    private func key(_ code: UInt16, _ words: String, in w: NSWindow, shift: Bool = false) {
        for type in [NSEvent.EventType.keyDown, .keyUp] {
            if let e = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: shift ? .shift : [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w.windowNumber, context: nil, characters: words, charactersIgnoringModifiers: words, isARepeat: false, keyCode: code) { w.sendEvent(e) }
        }
    }

    private func there(_ s: Spot) -> Bool { s.window != nil && s.window === main && s.can && s.film == model.film.on && !s.isHiddenOrHasHiddenAncestor && s.bounds.width > 1 }
    private var spot: Spot? { at.flatMap { there($0) ? $0 : nil } }
    /// To the nearest one that way. The first press shows where it is.
    private func go(_ k: String) {
        guard let w = main else { return }
        let all = Spot.all.allObjects.filter(there)
        let area = w.contentView?.bounds ?? .zero
        guard let from = spot else {
            // The first of the page itself, under the bar with the places.
            let seen = all.filter { area.insetBy(dx: 0, dy: 1).intersects($0.frameInWindow) }
            let page = seen.filter { $0.enclosingScrollView != nil }
            at = (page.isEmpty ? seen : page).min { a, b in let (x, y) = (a.frameInWindow, b.frameInWindow); return abs(x.maxY - y.maxY) > 12 ? x.maxY > y.maxY : x.minX < y.minX }
            return
        }
        w.makeFirstResponder(nil)
        let a = from.frameInWindow
        var best: (far: CGFloat, spot: Spot)?
        for s in all where s !== from {
            let b = s.frameInWindow
            let ahead: CGFloat, aside: CGFloat
            switch k {
            case "ArrowRight": (ahead, aside) = (b.midX - a.midX, max(0, max(b.minY - a.maxY, a.minY - b.maxY)))
            case "ArrowLeft": (ahead, aside) = (a.midX - b.midX, max(0, max(b.minY - a.maxY, a.minY - b.maxY)))
            case "ArrowUp": (ahead, aside) = (b.midY - a.midY, max(0, max(b.minX - a.maxX, a.minX - b.maxX)))
            default: (ahead, aside) = (a.midY - b.midY, max(0, max(b.minX - a.maxX, a.minX - b.maxX)))
            }
            // Sideways stays in its line.
            if ahead < 8 || (k == "ArrowLeft" || k == "ArrowRight") && aside > 0 { continue }
            let far = ahead + aside * 3 + (k == "ArrowUp" || k == "ArrowDown" ? abs(b.minX - a.minX) * 0.1 : 0)
            if far < best?.far ?? .infinity { best = (far, s) }
        }
        if let s = best?.spot { at = s; s.bringIntoView() }
    }

    private func onScreen() -> [String: Any] {
        let film = model.film
        var a: [String: Any] = ["screen": model.stage == .app ? film.on ? "film" : model.here?.kind ?? "" : "\(model.stage)"]
        if let b = box {
            let f = b.delegate as? NSTextField, secret = f is NSSecureTextField
            a["field"] = ["label": f?.placeholderString ?? "Text", "value": secret ? "" : b.string, "secret": secret] as [String: Any]
        }
        if film.on { a["player"] = ["title": film.now.str("name"), "sub": film.now.str("line"), "playing": film.deck?.on == true] as [String: Any] }
        return a
    }
}
