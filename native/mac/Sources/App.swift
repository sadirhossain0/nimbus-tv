import AppKit
import SwiftUI

@MainActor
final class Starting: NSObject, NSApplicationDelegate {
    static var model: Model?
    func applicationWillFinishLaunching(_ notification: Notification) { NSApp.appearance = NSAppearance(named: .darkAqua); Logo.follow() }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    /// The place in a film is told before it's gone.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let film = Self.model?.film, film.on else { return .terminateNow }
        Task { await film.leave(); sender.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }
}

private let icons = ["Home": "house.fill", "Movies": "film", "Shows": "tv", "Anime": "star", "My List": "bookmark", "Downloads": "arrow.down.circle"]
private let places: [(name: String, to: [String: Any])] = [("Home", ["call": "tvHome"]), ("Movies", ["call": "tvBrowse", "cat": "movies"]), ("Shows", ["call": "tvBrowse", "cat": "series"]), ("Anime", ["call": "tvBrowse", "cat": "anime"]), ("My List", ["call": "tvMyListPage"]), ("Downloads", ["call": "tvDownloads"])]

@main
struct NimbusTVApp: App {
    @NSApplicationDelegateAdaptor(Starting.self) private var starting
    @StateObject private var model: Model
    init() {
        let model = Model(demo: ProcessInfo.processInfo.environment["NIMBUS_DEMO"] != nil)
        Starting.model = model
        _model = StateObject(wrappedValue: model)
    }
    private var free: Bool { model.stage == .app && !model.film.on && model.form == nil }
    private var kid: Bool { model.kid }
    private let keys = BackKeys()
    var body: some Scene {
        Window("Nimbus TV", id: "main") {
            Main(model: model, film: model.film).frame(minWidth: 760, minHeight: 460).background(Color.night).preferredColorScheme(.dark).tint(Color(0x9D6BFF)).dialogIcon(Logo.inDialogs)
                .task { model.phones.listen(); keys.start(may: { model.stage == .app && !model.film.on && model.pages.count > 1 }) { model.back() }; await model.start(); await Shots.takeIfAsked(model) }
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1280, height: 760)
        .commands {
            CommandGroup(replacing: .newItem) { Button("Add Movies & Shows…") { model.visit("tvAddPage") }.keyboardShortcut("o").disabled(!free || kid); Button("Look for New Videos") { Task { await model.refresh() } }.keyboardShortcut("r").disabled(!free) }
            CommandGroup(after: .pasteboard) { Divider(); Button("Find") { model.search() }.keyboardShortcut("f").disabled(!free) }
            CommandGroup(before: .help) { Button("Keyboard Shortcuts") { if model.film.on { model.film.keys() } else { model.visit("tvKeys") } }.keyboardShortcut("/").disabled(model.stage != .app) }
            CommandMenu("Go") {
                Button("Back") { model.back() }.keyboardShortcut("[").disabled(!free || model.pages.count < 2)
                Divider()
                ForEach(Array(places.enumerated()), id: \.offset) { n, p in Button(p.name) { model.section(p.to) }.keyboardShortcut(KeyEquivalent(Character("\(n + 1)"))).disabled(!free) }
                Divider()
                Button("Channels") { model.visit("tvChannels") }.disabled(!free)
                Button("Your Year") { model.visit("tvTime") }.disabled(!free)
                Button("Sort Downloads") { model.visit("tvSort") }.disabled(!free || kid)
                Button("Profiles") { model.visit("tvProfiles") }.disabled(!free || kid)
            }
        }
        Settings { SettingsView(model: model).dialogIcon(Logo.inDialogs) }
    }
}

struct Main: View {
    @ObservedObject var model: Model
    @ObservedObject var film: Film
    var body: some View {
        stage.frame(maxWidth: .infinity, maxHeight: .infinity).foregroundStyle(.white)
            .ignoresSafeArea()
            .navigationTitle(title)
            .modifier(Asked(model: model))
    }
    private var title: String {
        if film.on { return film.now.str("name") }
        return model.stage == .app ? model.here?.title ?? "Nimbus TV" : "Nimbus TV"
    }
    @Environment(\.accessibilityReduceMotion) private var still
    private var stage: some View {
        ZStack {
            switch model.stage {
            case .loading, .signIn: SignIn(model: model).transition(.arrives(still))
            case .who: Who(model: model).transition(.arrives(still))
            case .app: app.transition(.arrives(still))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.night)
        .animation(.settles, value: model.stage)
    }
    private var app: some View {
        ZStack {
            Shell(model: model).environment(\.opened, model.form != nil).opacity(film.on ? 0 : 1).disabled(film.on).accessibilityHidden(film.on)
            if film.on { FilmPage(film: film).environment(\.overFilm, true) }
        }
    }
}
/// What's asked or told over everything.
private struct Asked: ViewModifier {
    @ObservedObject var model: Model
    private var trouble: Binding<Bool> { Binding(get: { model.trouble != nil }, set: { if !$0 { model.trouble = nil } }) }
    private var sure: Binding<Bool> { Binding(get: { model.sure != nil }, set: { if !$0 { model.sure = nil } }) }
    private var about: Binding<Bool> { Binding(get: { model.about != nil }, set: { if !$0 { model.about = nil } }) }
    private var tells: String {
        guard let c = model.about else { return "" }
        let all: [String] = [c.str("sub"), c.str("overview"), "It isn't in your library."]
        return all.filter { !$0.isEmpty }.joined(separator: "\n\n")
    }
    func body(content: Content) -> some View {
        content
            .alert(model.trouble?.text ?? "", isPresented: trouble, presenting: model.trouble) { t in
                Button("OK") {}.keyboardShortcut(.defaultAction)
                Button("Copy Details") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString("\(t.text)\n\(t.details)", forType: .string) }
            }
            .sheet(item: $model.form) { $0.view.preferredColorScheme(.dark) }
            .confirmationDialog(model.sure?.title ?? "", isPresented: sure, presenting: model.sure) { q in Button(q.yes, role: .destructive) { q.act() } } message: { Text($0.about) }
            .alert(model.about?.str("name") ?? "", isPresented: about) { Button("Close") {} } message: { Text(tells) }
    }
}

private struct Glow: View {
    var body: some View { ZStack { Color.night; RadialGradient(colors: [Color(0x8B5CFF, 0.24), .clear], center: UnitPoint(x: 0.2, y: 0.1), startRadius: 0, endRadius: 700); RadialGradient(colors: [Color(0xFF4D7D, 0.17), .clear], center: UnitPoint(x: 0.9, y: 0.9), startRadius: 0, endRadius: 700) } }
}
struct SignIn: View {
    @ObservedObject var model: Model
    @State private var value = ""
    /// What it shows, and whether that's there yet. While this page goes, it stays as it was.
    @State private var step = Model.Step.phone
    @State private var open = false
    @State private var late = false
    @FocusState private var focused: Bool
    @Environment(\.accessibilityReduceMotion) private var still
    private struct At: Equatable { let stage: Model.Stage, step: Model.Step }

    private var words: (title: String, about: String, field: String) {
        switch step {
        case .qr: return ("Sign in with your phone", "In Telegram on your phone, open Settings, Devices, Link Desktop Device, and point it at this code.", "")
        case .code: return ("Enter the code", "Telegram sent a code to your Telegram app.", "Code")
        case .password: return ("Enter your password", "Your account has two-step verification." + (model.hint.isEmpty ? "" : " Hint: \(model.hint)"), "Telegram password")
        case .phone: return ("Sign in to Nimbus TV", "Your movies and shows, from your own Telegram. Use the phone number of your account.", "+1 555 0100")
        }
    }
    var body: some View {
        VStack(spacing: 0) {
            Image(nsImage: Logo.picture(dark: true) ?? NSApp.applicationIconImage).resizable().frame(width: 96, height: 96).accessibilityHidden(true)
                // Only when it takes long, and over the page, so nothing makes room for it.
                .overlay(alignment: .bottom) { if !open { ProgressView().controlSize(.small).offset(y: 36).opacity(late ? 0.8 : 0).animation(.easeOut(duration: 0.4), value: late) } }
            if open {
                VStack(spacing: 14) {
                    VStack(spacing: 14) {
                        Text(words.title).font(.system(size: 28, weight: .bold))
                        Text(words.about).font(.system(size: 15)).foregroundStyle(Color.dim).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                    }
                    .id(step).transition(.turns)
                    if step == .qr { Dots(rows: model.dots).transition(.turns) } else { typing.transition(.turns) }
                    Button(step == .qr ? "Use a Phone Number" : step == .phone ? "Use a QR Code" : "Use Another Number") { if step == .phone { model.useQR() } else { model.show(.phone) } }
                        .controlSize(.large).disabled(model.busy && step != .qr)
                }
                .padding(.top, 14)
                .transition(still ? .turns : .opacity.animation(.easeOut(duration: 0.3).delay(0.09)).combined(with: .offset(y: 26)))
            }
        }
        .frame(width: 380).frame(maxWidth: .infinity, maxHeight: .infinity).background(Glow())
        .onAppear { follow() }
        .onChange(of: At(stage: model.stage, step: model.step)) { _ in withAnimation(still ? .easeOut(duration: 0.2) : .settles) { follow() } }
        .task(id: open) {
            late = false
            if !open { try? await Task.sleep(nanoseconds: 1_200_000_000); late = !Task.isCancelled }
        }
    }
    private func follow() {
        guard model.stage == .loading || model.stage == .signIn else { return }
        open = model.stage == .signIn
        guard open else { return }
        if step != model.step { value = "" }
        step = model.step
        // The field is there first.
        Task { @MainActor in focused = true }
    }
    private var typing: some View {
        VStack(spacing: 14) {
            Group { if step == .password { SecureField(words.field, text: $value) } else { TextField(words.field, text: $value) } }
                .textFieldStyle(.roundedBorder).controlSize(.large).focused($focused).onSubmit(send).disabled(model.busy)
            SendButton(words: step == .phone ? "Next" : "Sign In", busy: model.busy, able: !value.trimmingCharacters(in: .whitespaces).isEmpty, go: send)
        }
    }
    private func send() { if !model.busy { Task { await model.submit(value) } } }
}
struct Dots: View {
    let rows: [String]
    var size: CGFloat = 210
    var body: some View {
        // A plain picture: SwiftUI's Canvas needs a graphics chip, which not every Mac this runs on has (virtual ones).
        Image(nsImage: picture).interpolation(.none)
        .frame(width: size, height: size).padding(16).background(.white, in: RoundedRectangle(cornerRadius: 16)).accessibilityElement().accessibilityLabel("QR code")
    }
    private var picture: NSImage {
        NSImage(size: NSSize(width: size, height: size), flipped: true) { all in
            guard !rows.isEmpty else { return true }
            // Whole dots, so there are no thin lines between them.
            let one = (all.width / CGFloat(rows.count)).rounded(.down), left = ((all.width - one * CGFloat(rows.count)) / 2).rounded(.down)
            NSColor.black.setFill()
            for (y, r) in rows.enumerated() { for (x, d) in r.enumerated() where d == "1" { NSRect(x: left + CGFloat(x) * one, y: left + CGFloat(y) * one, width: one, height: one).fill() } }
            return true
        }
    }
}
private struct Who: View {
    @ObservedObject var model: Model
    @State private var asks: Told?
    @State private var pin = ""
    var body: some View {
        VStack(spacing: 36) {
            Text("Who's watching?").font(.system(size: 36, weight: .black))
            HStack(alignment: .top, spacing: 24) {
                ForEach(model.people.list("list"), id: \.key) { x in
                    Button { if x.yes("pin") { (asks, pin) = (x, "") } else { Task { await model.watch(x.str("id"), "") } } } label: {
                        VStack(spacing: 12) {
                            Avatar(who: x, size: 128).overlay(alignment: .bottom) { if x.yes("kid") { Text("KIDS").font(.system(size: 11, weight: .black)).foregroundStyle(.black).padding(.horizontal, 8).padding(.vertical, 2).background(Color.gold, in: Capsule()).padding(.bottom, 8) } }
                            HStack(spacing: 5) { Text(x.str("name")).font(.system(size: 15, weight: .semibold)); if x.yes("pin") { Image(systemName: "lock.fill").font(.system(size: 11)).accessibilityLabel("Has a PIN") } }
                        }
                    }
                    .buttonStyle(Lift()).steered { if x.yes("pin") { (asks, pin) = (x, "") } else { Task { await model.watch(x.str("id"), "") } } }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(Glow())
        .alert("\(asks?.str("name") ?? "")'s PIN", isPresented: Binding(get: { asks != nil }, set: { if !$0 { asks = nil } }), presenting: asks) { x in
            SecureField("PIN", text: $pin)
            Button("Watch") { let p = pin; Task { await model.watch(x.str("id"), p) } }.keyboardShortcut(.defaultAction)
            Button("Cancel", role: .cancel) {}
        }
    }
}

private struct Shell: View {
    @ObservedObject var model: Model
    var body: some View {
        HStack(spacing: 0) {
            if model.beside, let p = model.here { Aside(model: model, page: p) }
            VStack(spacing: 0) {
                pages
                if let b = model.party { together(b) }
            }
        }
    }
    private func together(_ b: Told) -> some View {
        HStack(spacing: 14) {
            Image(systemName: "person.2.fill").font(.system(size: 18))
            VStack(alignment: .leading, spacing: 2) {
                Text(b.str("words")).font(.system(size: 14, weight: .semibold))
                if !b.str("bad").isEmpty { Text(b.str("bad")).font(.system(size: 13)).foregroundStyle(.red) }
            }
            Spacer()
            ForEach(Array(b.list("acts").enumerated()), id: \.offset) { _, x in Worded(nil, x.str("words"), main: x.yes("main")) { model.does(x) } }
        }
        .padding(.horizontal, 24).padding(.vertical, 10).background(Color(0x17151F)).overlay(alignment: .top) { Color.white.opacity(0.1).frame(height: 1) }
    }
    private var pages: some View {
        ZStack(alignment: .top) {
            // The ones below stay as they are, scrolled to where they were.
            ForEach(model.pages) { p in PageView(model: model, page: p).opacity(p === model.here ? 1 : 0).allowsHitTesting(p === model.here).accessibilityHidden(p !== model.here).modifier(Comes()) }
            Air().allowsHitTesting(false).accessibilityHidden(true)
            if let p = model.here { Bar(model: model, page: p) }
            if let g = model.going {
                Text(g).font(.system(size: 13)).lineLimit(1).padding(.horizontal, 14).padding(.vertical, 7).background(Color(0x2A2636), in: Capsule()).frame(maxWidth: 360, alignment: .trailing)
                    .padding(.trailing, 20).padding(.bottom, 18).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing).allowsHitTesting(false)
            }
            if let s = model.said {
                Text(s).padding(.horizontal, 18).padding(.vertical, 10).background(Color(0x2A2636), in: RoundedRectangle(cornerRadius: 12)).padding(.bottom, 28).frame(maxHeight: .infinity, alignment: .bottom)
                    .task(id: s) { try? await Task.sleep(nanoseconds: 4_000_000_000); if !Task.isCancelled { model.said = nil } }
            }
        }
    }
}
/// A page comes up a little while the picture is on its way there.
private struct Comes: ViewModifier {
    @State private var here = false
    func body(content: Content) -> some View { content.opacity(here ? 1 : 0).onAppear { withAnimation(.easeOut(duration: 0.18)) { here = true } } }
}
/// The places beside the pages, for the look that has them there.
private struct Aside: View {
    @ObservedObject var model: Model
    @ObservedObject var page: Page
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 2) {
                ForEach(places, id: \.name) { p in line(icons[p.name], p.name, model.isAt(p.to) && page.kind != "tvSearch" && page.kind != "tvFind") { model.section(p.to) } }
                let from = model.people.list("sources")
                if !from.isEmpty { Text("Sources").font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary).padding(.horizontal, 10).padding(.top, 18).padding(.bottom, 4) }
                ForEach(from, id: \.key) { s in
                    line(nil, s.str("name"), page.kind == "tvSource" && page.call.str("id") == s.str("id"), count: Int(s.num("count") ?? 0)) { model.section(["call": "tvSource", "id": s.str("id")]) }
                }
            }
            .padding(.horizontal, 10)
        }
        // Under the window's own buttons.
        .padding(.top, 58).frame(width: 220).background(Color(0x131219))
    }
    private func line(_ icon: String?, _ name: String, _ on: Bool, count: Int? = nil, _ act: @escaping () -> Void) -> some View {
        Button(action: act) {
            HStack(spacing: 10) {
                if let icon { Image(systemName: icon).frame(width: 20) }
                Text(name).lineLimit(1)
                Spacer(minLength: 4)
                if let count { Text("\(count)").foregroundStyle(.secondary) }
            }
            .font(.system(size: 14, weight: on ? .semibold : .regular)).foregroundStyle(on ? .white : Color.dim)
            .padding(.horizontal, 10).frame(height: 32).background(on ? Color.purple : .clear, in: RoundedRectangle(cornerRadius: 8)).contentShape(Rectangle())
        }
        .buttonStyle(.plain).steered(8, act).accessibilityAddTraits(on ? .isSelected : [])
    }
}
/// Clear over a big picture, and solid once that's scrolled away.
private struct Bar: View {
    @ObservedObject var model: Model
    @ObservedObject var page: Page
    @Namespace private var hops
    @Environment(\.accessibilityReduceMotion) private var still
    private var at: String { page.kind == "tvSearch" || page.kind == "tvFind" ? "" : places.first { model.isAt($0.to) }?.name ?? "" }
    var body: some View {
        HStack(spacing: 4) {
            if model.pages.count > 1 { Round("chevron.left", "Back", bare: true) { model.back() } }
            if !model.beside { ForEach(places, id: \.name) { p in
                let on = model.isAt(p.to) && page.kind != "tvSearch" && page.kind != "tvFind"
                Button { model.section(p.to) } label: {
                    VStack(spacing: 3) { Text(p.name).font(.system(size: 15, weight: .semibold)).foregroundStyle(on ? .white : Color.dim); ZStack { Color.clear; if on { Capsule().fill(warm).matchedGeometryEffect(id: "line", in: hops) } }.frame(height: 3) }.fixedSize().padding(.horizontal, 12).padding(.top, 4)
                }
                .buttonStyle(Lift(grow: 1)).steered { model.section(p.to) }.accessibilityAddTraits(on ? .isSelected : [])
            } }
            Spacer()
            Round("magnifyingglass", "Search (⌘F)", bare: true) { model.search() }
            if let me = model.me {
                Menu {
                    if model.people.list("list").count > 1 { Button("Switch Profile") { Task { await model.change() } } }
                    if !me.yes("kid") { Button("Profiles…") { model.visit("tvProfiles") } }
                    Button("Your Year") { model.visit("tvTime") }
                    Button("Look for New Videos") { Task { await model.refresh() } }
                    // Kids can't change profiles or sign out.
                    if !me.yes("kid") { Divider(); Button("Sign Out…") { model.sure = Sure(title: "Sign out of this Mac?", about: "Your videos stay in Telegram.", yes: "Sign Out") { Task { await model.signOut() } } } }
                } label: { Avatar(who: me, size: 28) }
                    .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().help(me.str("name")).accessibilityLabel("Profile, \(me.str("name"))").padding(.leading, 6)
            }
        }
        .animation(still ? nil : .spring(response: 0.34, dampingFraction: 0.78), value: at)
        // Beside the window's own buttons.
        .padding(.leading, model.beside ? 18 : 84).padding(.trailing, 18).frame(height: 58)
        .background { if page.under && !page.down { LinearGradient(colors: [.night.opacity(0.8), .clear], startPoint: .top, endPoint: .bottom) } else { Color.night.opacity(0.98) } }
    }
}

private extension Told { var title: String { str("title") } }
extension Model {
    /// A page is in the main window, not in the one with the settings.
    func fromSettings(_ call: String) {
        visit(call)
        NSApp.windows.first { $0.identifier?.rawValue.contains("main") == true }?.makeKeyAndOrderFront(nil)
    }
}
private struct SettingsView: View {
    @ObservedObject var model: Model
    var body: some View {
        Form {
            Picker("Home", selection: Binding(get: { model.settings.str("layout") }, set: { model.set("layout", $0) })) { Text("Top 10").tag("top10"); Text("Billboard").tag("billboard"); Text("Sidebar").tag("sidebar"); Text("Category pills").tag("pills") }
            line("autoSort", "Sort downloads by themselves", "Into Movies, TV Series and Anime, when the name says clearly what they are")
            line("tmdb", "Movie and show info", "Posters, stories and ratings from TMDB")
            Section {
                line("autoplay", "Play the next episode by itself", "Ten seconds after the credits start, or near the end")
                line("askStill", "Ask “Are you still watching?”", "After three episodes in a row with no button pressed")
                line("autoSkip", "Skip intros without asking", "Once in every episode; go back to watch it")
                line("findSkips", "Look for intros and credits", "In the next few episodes of what you're watching, while nothing plays. Their start and end are read from Telegram once")
            } header: { Text("Playing") } footer: { Text(model.settings.str("skipsFound")) }
            if !model.settings.list("more").isEmpty {
                Section("More") {
                    ForEach(model.settings.list("more"), id: \.title) { x in
                        LabeledContent { Button("Open") { model.fromSettings(x.sub("open")?.str("call") ?? "") } } label: { Text(x.str("title")); Text(x.str("about")) }
                    }
                }
            }
            KeyRow(model: model)
        }
        .formStyle(.grouped).frame(width: 480)
        // Not for kids.
        .disabled(model.stage != .app || model.me?.yes("kid") == true)
    }
    private func line(_ k: String, _ title: String, _ about: String) -> some View { Toggle(isOn: Binding(get: { model.settings.yes(k) }, set: { model.set(k, $0) })) { Text(title); Text(about) } }
}
