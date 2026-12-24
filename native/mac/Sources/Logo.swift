import AppKit
import SwiftUI

/// The logo in the Dock, light or dark like the Mac: Nimbus TV itself is always dark. From macOS 26 on the Mac does it itself.
@MainActor
enum Logo {
    static func picture(dark: Bool) -> NSImage? { NSImage(named: dark ? "logo-dark" : "logo-light") }
    /// Otherwise the Mac puts the light one there, whatever's in the Dock.
    static var inDialogs: Image? { picture(dark: true).map { Image(nsImage: $0) } }
    static func follow() {
        if #available(macOS 26, *) { return }
        DistributedNotificationCenter.default().addObserver(forName: Notification.Name("AppleInterfaceThemeChangedNotification"), object: nil, queue: .main) { _ in
            DispatchQueue.main.async { wear() }
        }
        wear()
    }
    private static func wear() { NSApp.applicationIconImage = picture(dark: UserDefaults.standard.string(forKey: "AppleInterfaceStyle") == "Dark") }
}
