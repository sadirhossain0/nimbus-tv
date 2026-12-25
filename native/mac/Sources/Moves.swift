import SwiftUI

// Small answers to what's pointed at or pressed. "Reduce motion" in the Mac's settings turns them all off.
// Only places, turns and sizes are animated, which the graphics card does by itself.

private struct PointedKey: EnvironmentKey { static let defaultValue = false }
private struct OpenedKey: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues {
    /// The mouse is over the button this is in.
    var pointed: Bool { get { self[PointedKey.self] } set { self[PointedKey.self] = newValue } }
    /// Something is asked over the page.
    var opened: Bool { get { self[OpenedKey.self] } set { self[OpenedKey.self] = newValue } }
}
private let out = Animation.timingCurve(0.3, 0.7, 0.2, 1, duration: 0.26)

/// What's below the top of a page comes in one after the other, once.
struct Arrives: ViewModifier {
    let page: Page
    @State private var here = false
    @Environment(\.accessibilityReduceMotion) private var still
    func body(content: Content) -> some View {
        let there = here || page.settled || still
        content.opacity(there ? 1 : 0).offset(y: there ? 0 : 18)
            .background(GeometryReader { g in
                Color.clear.onAppear {
                    guard !there else { here = true; return }
                    // The further down, the later.
                    let late = min(0.27, max(0, Double(g.frame(in: .named("page")).minY)) / 3000)
                    withAnimation(.timingCurve(0.2, 0.8, 0.2, 1, duration: 0.34).delay(late)) { here = true }
                }
            })
    }
}
/// Letters that roll over, one after the other.
struct Roll: View {
    let words: String
    @Environment(\.pointed) private var pointed
    @Environment(\.accessibilityReduceMotion) private var still
    var body: some View {
        let up = pointed && !still
        HStack(spacing: 0) {
            ForEach(Array(words.enumerated()), id: \.offset) { n, c in
                ZStack { Text(String(c)).offset(y: up ? -26 : 0); Text(String(c)).offset(y: up ? 0 : 26) }
                    .animation(out.delay(Double(n) * 0.016), value: up)
            }
        }
        .lineLimit(1).fixedSize().clipped().accessibilityElement(children: .ignore).accessibilityLabel(words)
    }
}
/// An arrow that leaves while the next one comes.
struct Relay: View {
    var size: CGFloat = 14
    @Environment(\.pointed) private var pointed
    @Environment(\.accessibilityReduceMotion) private var still
    var body: some View {
        let on = pointed && !still, far = size * 1.8
        ZStack { arrow.offset(x: on ? far : 0); arrow.offset(x: on ? 0 : -far) }.frame(width: size * 1.3).clipped().animation(out, value: on).accessibilityHidden(true)
    }
    private var arrow: some View { Image(systemName: "arrow.right").font(.system(size: size, weight: .bold)) }
}
/// A line drawn around a button.
struct Traced: ViewModifier {
    var on = true
    @Environment(\.pointed) private var pointed
    @Environment(\.accessibilityReduceMotion) private var still
    func body(content: Content) -> some View {
        content.overlay { RoundedRectangle(cornerRadius: 10).trim(from: 0, to: on && pointed ? 1 : 0).stroke(Color(0xB794FF), lineWidth: 2).animation(still ? nil : .easeOut(duration: 0.34), value: pointed) }
    }
}
/// Corners that open around it.
struct Corners: Shape {
    var long: CGFloat
    var animatableData: CGFloat { get { long } set { long = newValue } }
    func path(in r: CGRect) -> Path {
        var p = Path()
        guard long > 0.5 else { return p }
        for (x, y, h, v) in [(r.minX, r.minY, 1.0, 1.0), (r.maxX, r.minY, -1.0, 1.0), (r.minX, r.maxY, 1.0, -1.0), (r.maxX, r.maxY, -1.0, -1.0)] as [(CGFloat, CGFloat, CGFloat, CGFloat)] {
            p.move(to: CGPoint(x: x + h * long, y: y)); p.addLine(to: CGPoint(x: x, y: y)); p.addLine(to: CGPoint(x: x, y: y + v * long))
        }
        return p
    }
}
/// A line drawn under a name, as with a pen.
struct Pen: View {
    @Environment(\.pointed) private var pointed
    @Environment(\.accessibilityReduceMotion) private var still
    var body: some View { Capsule().fill(warm).frame(height: 2).scaleEffect(x: pointed ? 1 : 0, anchor: .leading).animation(still ? nil : out, value: pointed) }
}
/// An icon of a button: a plus turns, and is a cross while what it opened is there; an arrow that's done comes back as a tick.
struct Turning: View {
    let icon: String
    /// It was this one that was pressed.
    var pressed = false
    @Environment(\.pointed) private var pointed
    @Environment(\.opened) private var opened
    @Environment(\.accessibilityReduceMotion) private var still
    private var turned: Double { icon != "plus" || still ? 0 : pressed && opened ? 135 : pointed ? 90 : 0 }
    var body: some View {
        ZStack { Image(systemName: icon).rotationEffect(.degrees(turned)).id(icon).transition(still ? .identity : .scale(scale: 0.4).combined(with: .offset(y: -12)).combined(with: .opacity)) }
            .animation(still ? nil : .spring(response: 0.36, dampingFraction: 0.6), value: icon).animation(out, value: turned)
    }
}
/// A box that fills from its middle.
struct Filled: ToggleStyle {
    /// Its words are beside it already.
    var bare = false
    func makeBody(configuration c: Configuration) -> some View { Inside(c: c, bare: bare) }
    private struct Inside: View {
        let c: Configuration, bare: Bool
        @Environment(\.accessibilityReduceMotion) private var still
        var body: some View {
            Button { c.isOn.toggle() } label: {
                HStack(spacing: 8) { box; if !bare { VStack(alignment: .leading, spacing: 1) { c.label } } }.contentShape(Rectangle())
            }
            .buttonStyle(.plain).accessibilityRepresentation { Toggle(isOn: c.$isOn) { c.label } }
        }
        private var box: some View {
            ZStack {
                RoundedRectangle(cornerRadius: 4).stroke(.white.opacity(0.45), lineWidth: 1.5)
                RoundedRectangle(cornerRadius: 4).fill(Color.purple).scaleEffect(c.isOn ? 1 : 0)
                Image(systemName: "checkmark").font(.system(size: 10, weight: .black)).foregroundStyle(.white).opacity(c.isOn ? 1 : 0)
            }
            .frame(width: 16, height: 16).animation(still ? nil : .easeOut(duration: 0.18), value: c.isOn)
        }
    }
}
