using System.IO;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using static Nimbus.Look;

namespace Nimbus;

/// <summary>Playing: over everything, with the bars going away by themselves.</summary>
public sealed class FilmPage : Grid
{
    /// <summary>How long before the end the next episode is offered.</summary>
    private const double Soon = 20;
    private readonly MainWindow ui;
    private readonly FullScreen screen;
    private readonly Image picture = new() { Stretch = Stretch.Uniform };
    private readonly Grid space = new() { Background = Brushes.Black, Focusable = true, FocusVisualStyle = null };
    private readonly DockPanel bar = new() { Height = 110, VerticalAlignment = VerticalAlignment.Top, Background = Slope("#C7000000", "#00000000", 90) };
    private readonly StackPanel tools = new() { VerticalAlignment = VerticalAlignment.Bottom, Background = Slope("#00000000", "#DB000000", 90) };
    private readonly TextBlock title = Text("", 20, FontWeights.ExtraBold), about = Text("", 13, color: Dim), atWords = Text("0:00", 13, FontWeights.SemiBold), leftWords = Text("", 13, FontWeights.SemiBold), said = Text("", 27, FontWeights.SemiBold, lines: 0), sorryWords = Text("", 16, FontWeights.SemiBold, lines: 0);
    private readonly Border sorry, soon = new() { Background = Solid("#F517151F"), BorderBrush = Chip, BorderThickness = new(1), CornerRadius = new(18), Padding = new(12), HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Bottom, Margin = new(0, 0, 28, 150), Visibility = Visibility.Collapsed };
    private readonly ProgressBar wait = new() { IsIndeterminate = true, Width = 180, VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center };
    private readonly Slider where = new() { IsMoveToPointEnabled = true, Focusable = false }, loud = new() { Maximum = 1, Value = 1, Width = 100, Focusable = false, IsMoveToPointEnabled = true, VerticalAlignment = VerticalAlignment.Center };
    private readonly Button play, next, subs, fast, full, sound, tracks;
    private JsonNode? now;
    private List<(double From, double To, string Text)> lines = [];
    private List<(string Key, string Name)> known = [];
    private string using_ = "", id = "", key = "";
    private string[] sounds = [];
    private int turn, heard;
    private double speed = 1, watched;
    private DateTime used = DateTime.UtcNow, counted = DateTime.UtcNow;
    /// <summary>The channel it's on, which also says what comes next.</summary>
    private string? channel;
    private bool setting, stay, blind, converted;
    public Deck? Deck { get; private set; }
    public string Said => said.Text;
    public string Trouble => sorry.IsVisible ? sorryWords.Text : "";
    public string About => $"{title.Text} {about.Text}";

    public FilmPage(MainWindow ui)
    {
        (this.ui, screen) = (ui, new(ui));
        Button Act(string icon, string tip, Action act, double size = 44) { var b = Round(icon, tip, () => { Used(); act(); Draw(); }, bare: true, size: size); b.Focusable = false; return b; }
        static void Side(DockPanel p, UIElement x, Dock d) { DockPanel.SetDock(x, d); p.Children.Add(x); }
        var back = Act("back", "Back (Esc)", Close);
        (back.Margin, back.VerticalAlignment) = (new(18, 14, 12, 0), VerticalAlignment.Top);
        Side(bar, back, Dock.Left);
        bar.Children.Add(Column(title, about).At(0, 14, 24));
        (play, next) = (Act("pause", "Pause (Space)", Toggle, 56), Act("next", "Next episode (N)", Next));
        (sound, subs, tracks, full) = (Act("sound", "Mute (M)", Mute), Act("subs", "Subtitles", PickSubtitles), Act("tracks", "Sound", PickSound), Act("full", "Full screen (F)", Fill));
        fast = Act("info", "Speed", () => Deck.PickSpeed(fast!, speed, r => { Fast(r); _ = ui.Guarded(() => Engine.Ask("settings", new { set = new { speed = r } })); }));
        AutomationProperties.SetName(where, "Position");
        AutomationProperties.SetName(loud, "Volume");
        where.ValueChanged += (_, _) => { if (!setting) { Used(); Deck?.Jump(where.Value); } };
        loud.ValueChanged += (_, _) => { if (Deck != null) Deck.Loud = loud.Value; ((TextBlock)sound.Content).Text = Glyph(loud.Value > 0 ? "sound" : "muted"); };
        var first = new DockPanel { Margin = new(28, 60, 28, 0) };
        atWords.VerticalAlignment = leftWords.VerticalAlignment = VerticalAlignment.Center;
        Side(first, atWords.At(0, 0, 12), Dock.Left);
        Side(first, leftWords.At(12), Dock.Right);
        first.Children.Add(where);
        tools.Children.Add(first);
        StackPanel Part(HorizontalAlignment side, params UIElement[] all) { var p = Row(all); p.HorizontalAlignment = side; return p; }
        tools.Children.Add(new Grid { Margin = new(20, 0, 20, 14), Children = { Part(HorizontalAlignment.Left, sound, loud), Part(HorizontalAlignment.Center, Act("less", "Back 10 seconds (Left)", () => Skip(-10), 48), play.At(8, 0, 8), Act("more", "On 10 seconds (Right)", () => Skip(10), 48), next), Part(HorizontalAlignment.Right, tracks, subs, fast, full) } });
        (said.TextAlignment, said.VerticalAlignment, said.HorizontalAlignment, said.IsHitTestVisible) = (TextAlignment.Center, VerticalAlignment.Bottom, HorizontalAlignment.Center, false);
        said.Effect = new System.Windows.Media.Effects.DropShadowEffect { BlurRadius = 8, ShadowDepth = 1, Color = Colors.Black, Opacity = 1 };
        sorryWords.TextAlignment = TextAlignment.Center;
        sorry = new() { Child = sorryWords, MaxWidth = 480, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, Visibility = Visibility.Collapsed };
        space.Children.Add(picture);
        foreach (var x in new UIElement[] { space, said, wait, sorry, bar, tools, soon }) Children.Add(x);
        var seen = new Point();
        MouseMove += (_, e) => { var p = e.GetPosition(this); if ((p - seen).Length > 2) Used(); seen = p; };
        space.MouseLeftButtonDown += (_, e) =>
        {
            space.Focus();
            Used();
            Toggle();
            // The first click of two paused it; this one goes on with it.
            if (e.ClickCount == 2) Fill();
        };
    }

    /// <param name="start">From the beginning, also when they were further.</param>
    public async void Open(string id, string key, bool start, string? channel = null)
    {
        Leave();
        var mine = turn;
        (this.id, this.key) = (id, key);
        this.channel = channel;
        (stay, blind, converted, sounds, heard, watched) = (false, false, false, [], 0, 0);
        (title.Text, about.Text, atWords.Text, leftWords.Text, picture.Source) = ("", "", "0:00", "", null);
        sorry.Visibility = soon.Visibility = next.Visibility = subs.Visibility = tracks.Visibility = Visibility.Collapsed;
        wait.Visibility = Visibility.Visible;
        ui.Stage("film");
        Used();
        space.Focus();
        JsonNode? n, s, made = null;
        try
        {
            n = await Engine.Ask("tvPlaying", new { id = id == "" ? null : id, key });
            s = await Engine.Ask("stream", new { key });
            var set = await Engine.Ask("settings");
            if (mine != turn) return;
            Fast(set.Num("speed") ?? 1);
            // What Windows is good at starts at once. For the rest, a look inside says what has to be converted.
            if (Path.GetExtension(s.Str("url")).ToLowerInvariant() is not (".mp4" or ".m4v" or ".mov" or ".wmv" or ".asf")) made = await Engine.Ask("convert", new { key });
        }
        catch (Problem p)
        {
            if (mine != turn) return;
            if (p.SignedOut) await ui.Guarded(() => throw p);
            else Sorry(p.Message);
            return;
        }
        if (mine != turn) return;
        now = n;
        (title.Text, about.Text, ui.Title) = (n.Str("name"), n.Str("line"), n.Str("name"));
        next.Visibility = n!["next"] is JsonObject ? Visibility.Visible : Visibility.Collapsed;
        Offer(n["next"]);
        known = [.. n.All("subtitles").Select(x => (x.Str("key"), x.Str("language") is { Length: > 0 } l ? l : "Subtitles"))];
        foreach (var x in s.All("subtitles")) if (x.Is("fits") && !known.Any(k => k.Key == x.Str("key"))) known.Add((x.Str("key"), x.Str("name")));
        subs.Visibility = known.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        counted = DateTime.UtcNow;
        Put(made, s.Str("url"), start ? 0 : n.Num("from") ?? 0);
        if (known.Count > 0) await Read(known[0].Key);
    }
    private void Put(JsonNode? made, string url, double from)
    {
        if (made != null) (converted, sounds) = (true, [.. made.All("sounds").Select(s => (string)s!)]);
        tracks.Visibility = sounds.Length > 1 ? Visibility.Visible : Visibility.Collapsed;
        var deck = Deck = new(made.Str("url") is { Length: > 0 } u ? u : url, true, from, speed, loud.Value, (at, of) => Place(at, of, false));
        deck.News += () =>
        {
            Draw();
            // Only its sound plays. It stays that way if nothing better comes of it: some have no picture.
            if (deck.Blind && !blind) { blind = true; Mend(deck, from, false); }
        };
        deck.Ended += Ended;
        deck.Broken += () => Mend(deck, from, true);
    }
    /// <summary>It doesn't play as it is: then it's converted, or more of it is.</summary>
    private async void Mend(Deck was, double from, bool broken)
    {
        var mine = turn;
        JsonNode? made = null;
        try { made = await Engine.Ask("convert", new { key, again = true }); } catch (Problem) { }
        if (mine != turn || Deck != was) return;
        if (made == null)
        {
            if (broken) Sorry("Windows can't play this video. It may be a kind it has no player parts for, or be damaged.");
            return;
        }
        var at = was.Ready && was.At > 1 ? was.At : from;
        was.Close();
        wait.Visibility = Visibility.Visible;
        Put(made, "", at);
    }
    /// <summary>Tells the engine how far it is. <paramref name="done"/>: it's left, and the other devices may know.</summary>
    private void Place(double at, double of, bool done)
    {
        if (now == null || of <= 0) return;
        try
        {
            Engine.Now("tvPosition", new { key, at, of, done });
            if (watched < (done ? 1 : 60)) return;
            Engine.Now("tvWatched", new { id = now["id"], key, seconds = (long)watched });
            watched = 0;
        }
        catch (Problem) { }
    }
    /// <summary>The place is kept, and nothing plays any more.</summary>
    public void Leave()
    {
        turn++;
        if (Deck is { } d)
        {
            var (at, of, ready) = (d.At, d.Long, d.Ready);
            Deck = null;
            d.Close();
            if (ready && at > 0) Place(at, of, true);
            if (converted) _ = Engine.Ask("convertStop");
        }
        (now, lines, known, using_, picture.Source, said.Text) = (null, [], [], "", null, "");
    }
    public void Close()
    {
        Leave();
        screen.Set(false);
        ((TextBlock)full.Content).Text = Glyph("full");
        ui.Played();
    }
    private void Ended()
    {
        // At its very end, wherever the player says it is.
        if (Deck is { } d) { Place(d.Long, d.Long, true); d.Close(); Deck = null; }
        if (now?["next"] is JsonObject && !stay) Next(); else Close();
    }
    private void Next() { if (now?["next"] is JsonObject n) Open(n.Str("id"), n.Str("play"), channel != null, channel); }
    private void Offer(JsonNode? n)
    {
        soon.Child = null;
        if (n is not JsonObject) return;
        var words = Text(n.Str("sub"), 15, FontWeights.SemiBold, lines: 2).At(0, 4, 0, 12);
        words.MaxWidth = 230;
        var act = Row(Worded(null, "Play now", true, Next), Worded(null, "Not now", false, () => { stay = true; Draw(); }).At(8));
        foreach (Button b in act.Children) b.Focusable = false;
        var side = Column(Text("Up next", 13, FontWeights.ExtraBold, Solid("#D9C7FF")), words, act).At(16, 0, 6);
        side.VerticalAlignment = VerticalAlignment.Center;
        soon.Child = Row(Parts.Face(n, 256), side);
    }
    private void Sorry(string why)
    {
        (sorryWords.Text, wait.Visibility, sorry.Visibility) = (why, Visibility.Collapsed, Visibility.Visible);
        Bars(true);
    }

    /// <summary>The bars, the time and the line being said, as they are now.</summary>
    private void Draw()
    {
        var since = Math.Min(2, (DateTime.UtcNow - counted).TotalSeconds);
        counted = DateTime.UtcNow;
        if (Deck is not { } d) return;
        if (d.Picture != null && picture.Source != d.Picture) picture.Source = d.Picture;
        var waiting = !d.Ready || d.On && d.Filling;
        if (d.On && !waiting) watched += since;
        setting = true;
        (where.Maximum, where.Value) = (Math.Max(1, d.Long), d.At);
        setting = false;
        (atWords.Text, leftWords.Text) = (Deck.Clock(d.At), "-" + Deck.Clock(d.Long - d.At));
        ((TextBlock)play.Content).Text = Glyph(d.On ? "pause" : "play");
        play.ToolTip = d.On ? "Pause (Space)" : "Play (Space)";
        AutomationProperties.SetName(play, d.On ? "Pause" : "Play");
        wait.Visibility = waiting && !sorry.IsVisible ? Visibility.Visible : Visibility.Collapsed;
        said.Text = string.Join("\n", lines.Where(l => l.From <= d.At && d.At < l.To).Select(l => l.Text));
        said.Margin = new(40, 0, 40, tools.IsVisible ? 150 : 48);
        soon.Visibility = soon.Child != null && d.Long > 60 && d.Long - d.At < Soon && !stay ? Visibility.Visible : Visibility.Collapsed;
        if (d.On && !waiting && DateTime.UtcNow - used > TimeSpan.FromSeconds(3) && Mouse.Captured == null) Bars(false);
    }
    private void Used() { used = DateTime.UtcNow; Bars(true); }
    private void Bars(bool on)
    {
        bar.Visibility = tools.Visibility = on ? Visibility.Visible : Visibility.Collapsed;
        Cursor = on ? null : Cursors.None;
    }

    // ---- buttons and keys ------------------------------------------------------------------------

    public void Toggle() => Deck?.Play(!Deck.On);
    public void Skip(double by) => Deck?.Jump(Deck.At + by);
    private void Mute() => loud.Value = loud.Value > 0 ? 0 : 1;
    private void Fill() { screen.Set(!screen.On); ((TextBlock)full.Content).Text = Glyph(screen.On ? "unfull" : "full"); }
    private void Fast(double r)
    {
        speed = r;
        fast.Content = Text(Deck.SpeedWords(r), 14, FontWeights.Bold);
        if (Deck != null) Deck.Speed = r;
    }
    private void Pick(Button at, IEnumerable<(string Words, bool On, Action Act)> all)
    {
        var menu = new ContextMenu { PlacementTarget = at, Placement = PlacementMode.Top };
        foreach (var (words, on, act) in all)
        {
            var m = new MenuItem { Header = words.Replace("_", "__"), IsChecked = on };
            m.Click += (_, _) => act();
            menu.Items.Add(m);
        }
        menu.IsOpen = true;
    }
    private void PickSubtitles() => Pick(subs, known.Prepend(("", "Off")).Select(k => (k.Item2, k.Item1 == using_, (Action)(async () => await Read(k.Item1)))));
    private async Task Read(string which)
    {
        var mine = turn;
        (using_, lines) = (which, []);
        if (which == "") return;
        try
        {
            var a = (await Engine.Ask("subtitles", new { key = which }))!.AsArray();
            if (mine == turn && using_ == which) lines = [.. a.Select(l => (l.Num("from") ?? 0, l.Num("to") ?? 0, l.Str("text")))];
        }
        catch (Problem) { if (mine == turn) using_ = ""; }
    }
    private void PickSound() => Pick(tracks, sounds.Select((s, n) => (s, n == heard, (Action)(async () => await ui.Guarded(() => Hear(n))))));
    /// <summary>Another sound track of a converted film: made anew from where it is.</summary>
    private async Task Hear(int n)
    {
        if (Deck is not { } d || n == heard) return;
        heard = n;
        var (mine, at) = (turn, d.At);
        d.Close();
        wait.Visibility = Visibility.Visible;
        await Engine.Ask("convertSound", new { track = n });
        var url = (await Engine.Ask("stream", new { key })).Str("url");
        if (mine == turn) Put(null, url[..url.LastIndexOf('/')] + "/play.m3u8", at);
    }
    /// <summary>Whether this key meant something here.</summary>
    public bool Press(Key k)
    {
        Used();
        switch (k)
        {
            case Key.Space or Key.K or Key.MediaPlayPause: Toggle(); break;
            case Key.Left or Key.J: Skip(-10); break;
            case Key.Right or Key.L: Skip(10); break;
            case Key.N or Key.MediaNextTrack: Next(); break;
            case Key.Up: loud.Value += 0.05; break;
            case Key.Down: loud.Value -= 0.05; break;
            case Key.M: Mute(); break;
            case Key.F or Key.F11: Fill(); break;
            case Key.Escape when screen.On: Fill(); break;
            case Key.Escape or Key.Back or Key.BrowserBack: Close(); return true;
            default: return false;
        }
        Draw();
        return true;
    }
}
