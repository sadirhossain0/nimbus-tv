import AppKit
import SwiftUI

extension Color {
    init(_ hex: Int, _ alpha: Double = 1) { self.init(.sRGB, red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255, opacity: alpha) }
    static let night = Color(0x0B0A10), paper = Color(0x17151F), dim = Color.white.opacity(0.74), purple = Color(0x6F4EE0), gold = Color(0xFFB020)
}
let warm = LinearGradient(colors: [Color(0x8B5CFF), Color(0xFF4D7D)], startPoint: .leading, endPoint: .trailing)

/// A button that looks like what's in it. Under the mouse it grows a little, or lights up.
struct Lift: ButtonStyle {
    var grow = 1.05
    func makeBody(configuration c: Configuration) -> some View { Inside(c: c, grow: grow) }
    private struct Inside: View {
        let c: Configuration, grow: Double
        @State private var over = false
        @Environment(\.accessibilityReduceMotion) private var still
        var body: some View {
            let up = over && !still, card = grow >= 1.05
            c.label.environment(\.pointed, over).contentShape(Rectangle()).scaleEffect(up ? grow : 1)
                // Cards come up a little aslant.
                .rotation3DEffect(.degrees(up && card ? 6 : 0), axis: (x: 1, y: -0.35, z: 0), perspective: 0.5).offset(y: up && card ? -4 : 0)
                .brightness(c.isPressed ? 0.12 : over ? 0.04 : 0).zIndex(over ? 1 : 0)
                .animation(.easeOut(duration: 0.18), value: over).onHover { over = $0 }
        }
    }
}
struct Worded: View {
    let icon: String?, words: String
    var main = false, arrow = false
    let act: () -> Void
    @State private var pressed = false
    @Environment(\.opened) private var opened
    init(_ icon: String?, _ words: String, main: Bool = false, arrow: Bool = false, act: @escaping () -> Void) { (self.icon, self.words, self.main, self.arrow, self.act) = (icon, words, main, arrow, act) }
    var body: some View {
        Button { pressed = true; act() } label: {
            HStack(spacing: 8) { if let icon { Turning(icon: icon, pressed: pressed) }; if main { Roll(words: words) } else { Text(words).lineLimit(1) }; if arrow { Relay() } }
                .font(.system(size: 15, weight: .bold)).foregroundStyle(main ? Color.night : .white).padding(.horizontal, 18).padding(.vertical, 10)
                .background(main ? Color.white : .white.opacity(0.16), in: RoundedRectangle(cornerRadius: 10)).modifier(Traced(on: !main))
        }
        .buttonStyle(Lift(grow: 1.03)).steered(10, act).onChange(of: opened) { if !$0 { pressed = false } }
    }
}
struct RoundIcon: View {
    let icon: String
    var on = false, bare = false
    var body: some View { Turning(icon: icon).font(.system(size: 16, weight: .semibold)).foregroundStyle(.white).frame(width: 40, height: 40).background(on ? Color.purple : bare ? .clear : .white.opacity(0.16), in: Circle()).contentShape(Circle()) }
}
struct Round: View {
    let icon: String, words: String
    var on = false, bare = false
    let act: () -> Void
    init(_ icon: String, _ words: String, on: Bool = false, bare: Bool = false, act: @escaping () -> Void) { (self.icon, self.words, self.on, self.bare, self.act) = (icon, words, on, bare, act) }
    var body: some View { Button(action: act) { RoundIcon(icon: icon, on: on, bare: bare) }.buttonStyle(Lift(grow: 1.06)).steered(20, act).help(words).accessibilityLabel(words) }
}
struct Chip: View {
    let words: String
    var on = false
    let act: () -> Void
    init(_ words: String, on: Bool = false, act: @escaping () -> Void) { (self.words, self.on, self.act) = (words, on, act) }
    var body: some View {
        Button(action: act) { Text(words).font(.system(size: 14, weight: .semibold)).foregroundStyle(.white).padding(.horizontal, 15).frame(height: 34).background(on ? Color.purple : .white.opacity(0.1), in: Capsule()) }
            .buttonStyle(Lift(grow: 1.03)).steered(17, act).accessibilityAddTraits(on ? .isSelected : [])
    }
}
/// Its parts next to each other, and on more lines when they don't fit.
struct Flow: Layout {
    var space: CGFloat = 8, line: CGFloat = 8
    private func lay(_ wide: CGFloat, _ all: Subviews) -> (places: [CGPoint], size: CGSize) {
        var (x, y, high, most): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        var places: [CGPoint] = []
        for v in all {
            let s = v.sizeThatFits(ProposedViewSize(width: wide, height: nil))
            if x > 0, x + s.width > wide { (x, y, high) = (0, y + high + line, 0) }
            places.append(CGPoint(x: x, y: y))
            x += s.width + space
            (high, most) = (max(high, s.height), max(most, x - space))
        }
        return (places, CGSize(width: most, height: y + high))
    }
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize { lay(proposal.width ?? .infinity, subviews).size }
    func placeSubviews(in b: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (v, p) in zip(subviews, lay(b.width, subviews).places) { v.place(at: CGPoint(x: b.minX + p.x, y: b.minY + p.y), proposal: ProposedViewSize(width: b.width, height: nil)) }
    }
}

// MARK: Pictures

/// Read as large as they're shown, away from the thread that draws, and the last ones kept.
@MainActor
enum Pictures {
    private static let kept: NSCache<NSString, NSImage> = { let c = NSCache<NSString, NSImage>(); c.countLimit = 320; return c }()
    static func forget() { kept.removeAllObjects() }
    static func name(_ from: [String], _ wide: Int) -> String { "\(wide) " + from.joined(separator: " ") }
    static func known(_ name: String) -> NSImage? { kept.object(forKey: name as NSString) }
    static func get(_ from: [String], _ wide: Int) async -> NSImage? {
        let name = name(from, wide)
        if let k = known(name) { return k }
        guard let path = try? await Engine.ask("tvPicture", ["pictures": from]) as? String else { return nil }
        let made: CGImage? = await Task.detached(priority: .userInitiated) {
            guard let s = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil) else { return nil }
            // The option is for the longer side, and these are all shown filling their place.
            return CGImageSourceCreateThumbnailAtIndex(s, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: wide * 2, kCGImageSourceShouldCacheImmediately: true, kCGImageSourceCreateThumbnailWithTransform: true] as CFDictionary)
        }.value
        guard let made else { return nil }
        let image = NSImage(cgImage: made, size: NSSize(width: made.width, height: made.height))
        kept.setObject(image, forKey: name as NSString)
        return image
    }
}
/// A colour of its own for each title without a picture.
private func field(_ name: String) -> LinearGradient {
    var h: Int32 = 0
    for c in name.utf16 { h = h &* 31 &+ Int32(c) }
    let hue = Double(abs(Int(h)) % 360)
    func at(_ h: Double, _ s: Double, _ l: Double) -> Color {
        let v = l + s * min(l, 1 - l)
        return Color(hue: h.truncatingRemainder(dividingBy: 360) / 360, saturation: v == 0 ? 0 : 2 * (1 - l / v), brightness: v)
    }
    return LinearGradient(colors: [at(hue + 40, 0.7, 0.32), at(hue, 0.55, 0.2), at(hue + 300, 0.45, 0.09)], startPoint: .topLeading, endPoint: .bottomTrailing)
}
private struct PageMark: EnvironmentKey { static let defaultValue = "" }
extension EnvironmentValues {
    /// The page this is on: the same card can be on two of them.
    var pageMark: String { get { self[PageMark.self] } set { self[PageMark.self] = newValue } }
}
struct Picture: View {
    let from: [String], name: String, wide: CGFloat
    /// Its name for a picture that travels between two pages.
    var spot = ""
    @State private var away = false
    @Environment(\.pageMark) private var page
    @State private var image: NSImage?
    @State private var of = ""
    var body: some View {
        let key = Pictures.name(from, Int(wide))
        Rectangle().fill(field(name)).overlay { if let i = of == key ? image : Pictures.known(key) { Image(nsImage: i).resizable().aspectRatio(contentMode: .fill).transition(.opacity) } }.clipped()
            .opacity(away ? 0 : 1)
            .background { if !spot.isEmpty { SpotMark(key: page + spot, image: of == key ? image : Pictures.known(key)) { away = $0 } } }
            .task(id: key) {
                guard !from.isEmpty else { return }
                let known = Pictures.known(key) != nil
                // The internet may have been away for a moment: it's asked for again after 5, 20 and 80 seconds, while it's there.
                for wait in [5.0, 20, 80, 0] {
                    let i = await Pictures.get(from, Int(wide))
                    if Task.isCancelled { return }
                    // One that took a moment comes up over its colour.
                    if let i { withAnimation(known ? nil : .easeOut(duration: 0.2)) { (image, of) = (i, key) }; return }
                    if wait > 0 { try? await Task.sleep(nanoseconds: UInt64(wait * 1e9)) }
                    if Task.isCancelled { return }
                }
            }
            .accessibilityHidden(true)
    }
}
private let coats = [(0x7C5CFF, 0x3D2BD1), (0xFF6B8B, 0xC3245A), (0x35D0A5, 0x0F8A6C), (0xFFC44D, 0xE08A00), (0x4DB8FF, 0x1866C9), (0xFF8A4D, 0xD0461B), (0xB4E05A, 0x5E9B1A), (0xD77CFF, 0x8A2CC4)]
struct Avatar: View {
    let who: Told, size: CGFloat
    var body: some View {
        let n = Int(who.num("picture") ?? 0) & 7
        RoundedRectangle(cornerRadius: size * 0.2).fill(LinearGradient(colors: [Color(coats[n].0), Color(coats[n].1)], startPoint: .topLeading, endPoint: .bottomTrailing)).frame(width: size, height: size)
            .overlay { Text(who.str("name").prefix(1).uppercased()).font(.system(size: size * 0.42, weight: .heavy)).foregroundStyle([2, 3, 6].contains(n) ? Color.black.opacity(0.8) : .white) }
    }
}

// MARK: Cards

struct Tick: View { var body: some View { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(.black).frame(width: 22, height: 22).background(.white, in: Circle()).padding(8).accessibilityLabel("Watched") } }
struct Far: View {
    let of: Double
    var body: some View { GeometryReader { g in Rectangle().fill(.white.opacity(0.24)).overlay(alignment: .leading) { Rectangle().fill(warm).frame(width: g.size.width * min(1, max(0, of))) } }.frame(height: 4) }
}
/// What's on a card: its picture, name and how far it is.
struct Face: View {
    let c: Told, wide: CGFloat
    var tall = false, spot = ""
    private var poster: Bool { tall && !c.str("poster").isEmpty }
    var body: some View {
        Picture(from: poster ? [c.str("poster")] : c.words("pictures"), name: c.str("name"), wide: wide, spot: spot).frame(width: wide, height: tall ? wide * 1.5 : wide * 9 / 16)
            // A poster has its name on it already.
            .overlay(alignment: .bottomLeading) { if !poster { words } }
            .overlay(alignment: .topLeading) { if !c.str("badge").isEmpty { badge } }
            .overlay(alignment: .topTrailing) { if c.yes("watched") { Tick() } }
            .overlay(alignment: .bottom) { if let p = c.num("progress") { Far(of: p) } }
            .clipShape(RoundedRectangle(cornerRadius: tall ? 14 : 18, style: .continuous))
    }
    private var badge: some View { Text(c.str("badge")).font(.system(size: 11, weight: .black)).foregroundStyle(.black).padding(.horizontal, 7).padding(.vertical, 1).background(Color.gold, in: Capsule()).padding(9) }
    private var words: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(c.str("name")).font(.system(size: 16, weight: .heavy))
            if !c.str("sub").isEmpty { Text(c.str("sub")).font(.system(size: 12.5)).foregroundStyle(Color.dim) }
        }
        .lineLimit(1).foregroundStyle(.white).padding(.horizontal, 12).padding(.bottom, 11).padding(.top, 34).frame(maxWidth: .infinity, alignment: .leading)
        .background(LinearGradient(colors: [.clear, .black.opacity(0.86)], startPoint: .top, endPoint: .bottom))
    }
}
struct Card: View {
    let model: Model, c: Told, wide: CGFloat
    var tall = false
    @Environment(\.pageMark) private var page
    /// Only one that opens a title.
    private var spot: String { c.str("id").isEmpty || !c.str("play").isEmpty || c.yes("channel") || c.yes("person") || c.yes("collection") ? "" : "card \(tall) \(c.str("id"))" }
    private func chosen() {
        if !spot.isEmpty { model.lift(page + spot, poster: tall && !c.str("poster").isEmpty) }
        model.chosen(c)
    }
    var body: some View {
        Button(action: chosen) { Face(c: c, wide: wide, tall: tall, spot: spot) }.buttonStyle(Lift()).steered(18, chosen)
            .accessibilityElement(children: .ignore).accessibilityLabel([c.str("name"), c.str("sub")].filter { !$0.isEmpty }.joined(separator: ", ")).accessibilityAddTraits(.isButton).accessibilityAction { chosen() }
            .contextMenu {
                if !c.str("id").isEmpty, !c.yes("collection"), !c.yes("person"), !c.yes("channel") {
                    Button("Open") { model.open(["call": "tvTitle", "id": c.str("id")]) }
                    Button("Add to My List") { model.act("tvMyList", ["id": c.str("id"), "on": true]) }
                    if !c.str("play").isEmpty { Button("Take Off Continue Watching") { model.act("tvHide", ["id": c.str("id"), "on": true]) } }
                }
            }
    }
}
