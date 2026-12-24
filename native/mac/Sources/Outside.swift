import AppKit
import MediaPlayer

/// What's playing, for the rest of the Mac: the play keys, headphones, Control Center and the lock screen.
@MainActor
final class Outside {
    private weak var film: Film?
    private var listens = false
    private var told = Told(), picture: MPMediaItemArtwork?
    /// How it was when it was last told: only what differs from that is told again.
    private var was: (on: Bool, speed: Float, at: Double, when: Date, long: Double)?

    init(_ film: Film) { self.film = film }

    /// This one plays from now on (`now`: what tvPlaying says).
    func watch(_ now: Told) {
        listen()
        (told, picture, was) = (now, nil, nil)
        tell()
        Task {
            guard let i = await Pictures.get(now.words("pictures"), 600), told == now else { return }
            picture = MPMediaItemArtwork(boundsSize: i.size) { @Sendable _ in i }
            was = nil
            tell()
        }
    }
    func tell() {
        guard let film, !told.all.isEmpty, let d = film.deck else { return }
        let at = d.at, speed = d.speed
        if let w = was, w.on == d.on, w.speed == speed, w.long == d.long, abs(w.at + (w.on ? Date().timeIntervalSince(w.when) * Double(speed) : 0) - at) < 1.5 { return }
        was = (d.on, speed, at, Date(), d.long)
        var a: [String: Any] = [
            MPMediaItemPropertyTitle: told.str("name"), MPMediaItemPropertyArtist: told.str("line"), MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.video.rawValue,
            MPMediaItemPropertyPlaybackDuration: d.long, MPNowPlayingInfoPropertyElapsedPlaybackTime: at, MPNowPlayingInfoPropertyPlaybackRate: d.on ? Double(speed) : 0,
        ]
        if let picture { a[MPMediaItemPropertyArtwork] = picture }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = a
        MPNowPlayingInfoCenter.default().playbackState = d.on ? .playing : .paused
        MPRemoteCommandCenter.shared().nextTrackCommand.isEnabled = told.sub("next") != nil
    }
    func stop() {
        guard !told.all.isEmpty else { return }
        (told, picture, was) = (Told(), nil, nil)
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        MPNowPlayingInfoCenter.default().playbackState = .stopped
    }

    private func listen() {
        guard !listens else { return }
        listens = true
        let c = MPRemoteCommandCenter.shared()
        func on(_ command: MPRemoteCommand, _ act: @escaping @MainActor (Film, Double) -> Void) {
            command.addTarget { [weak self] e in
                // Where it's asked to go, or how far; read before it's on another thread.
                let to = (e as? MPChangePlaybackPositionCommandEvent)?.positionTime ?? (e as? MPSkipIntervalCommandEvent)?.interval ?? 0
                Task { @MainActor in
                    guard let f = self?.film, f.on else { return }
                    f.here()
                    act(f, to)
                    self?.tell()
                }
                return .success
            }
        }
        on(c.togglePlayPauseCommand) { f, _ in if f.held != nil { f.goOn() } else { f.deck?.toggle() } }
        on(c.playCommand) { f, _ in if f.held != nil { f.goOn() } else if f.deck?.on == false { f.deck?.toggle() } }
        on(c.pauseCommand) { f, _ in if f.deck?.on == true { f.deck?.toggle() } }
        on(c.nextTrackCommand) { f, _ in f.next() }
        on(c.changePlaybackPositionCommand) { f, to in f.deck?.jump(to) }
        (c.skipForwardCommand.preferredIntervals, c.skipBackwardCommand.preferredIntervals) = ([10], [10])
        on(c.skipForwardCommand) { f, by in if let d = f.deck { d.jump(d.at + by) } }
        on(c.skipBackwardCommand) { f, by in if let d = f.deck { d.jump(d.at - by) } }
    }
}
