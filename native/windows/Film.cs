using System.Windows.Media.Imaging;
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
    /// <summary>The next one starts by itself after this many seconds on offer.</summary>
    private const double Wait = 10;
    private readonly MainWindow ui;
    private readonly FullScreen screen;
    private readonly Image picture = new() { Stretch = Stretch.Uniform };
    private readonly Grid space = new() { Background = Brushes.Black, Focusable = true, FocusVisualStyle = null };
    private readonly DockPanel bar = new() { Height = 110, VerticalAlignment = VerticalAlignment.Top, Background = Slope("#C7000000", "#00000000", 90) };
    private readonly StackPanel tools = new() { VerticalAlignment = VerticalAlignment.Bottom, Background = Slope("#00000000", "#DB000000", 90) };
    private readonly TextBlock title = Text("", 20, FontWeights.ExtraBold), about = Text("", 13, color: Dim), atWords = Text("0:00", 13, FontWeights.SemiBold), leftWords = Text("", 13, FontWeights.SemiBold), said = Text("", 27, FontWeights.SemiBold, lines: 0), sorryWords = Text("", 16, FontWeights.SemiBold, lines: 0);
    private readonly Border sorry, soon = new() { CornerRadius = new(18), HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Bottom, Margin = new(0, 0, 28, 150), Visibility = Visibility.Collapsed };
    /// <summary>Over everything: nobody seems to be there.</summary>
    private readonly Border hold = new() { Background = Solid("#EB000000"), Visibility = Visibility.Collapsed };
    /// <summary>"Together · 2", in a watch party.</summary>
    private readonly Button party = Worded(null, "Together", true, () => { });
    private DateTime stepped;
    private readonly TextBlock moon = Text("", 14, FontWeights.Bold), count = Text("", 13, FontWeights.ExtraBold, Solid("#D9C7FF"));
    private readonly ProgressBar wait = new() { IsIndeterminate = true, Width = 180, VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center };
    private readonly Slider where = new() { IsMoveToPointEnabled = true, Focusable = false }, loud = new() { Maximum = 1, Value = 1, Width = 100, Focusable = false, IsMoveToPointEnabled = true, VerticalAlignment = VerticalAlignment.Center };
    /// <summary>The small picture over the bar, its time, and the sheets of them read so far.</summary>
    private readonly Border peekPicture = new() { CornerRadius = new(6), BorderBrush = Brushes.White, BorderThickness = new(2), Background = Brushes.Black };
    private readonly TextBlock peekTime = Text("", 13, FontWeights.SemiBold);
    private readonly StackPanel peek;
    private readonly Dictionary<int, BitmapSource?> sheets = [];
    private readonly Button play, next, subs, fast, full, sound, tracks, more;
    private JsonNode? now;
    private List<(double From, double To, string Text)> lines = [];
    private List<(string Key, string Name)> known = [];
    private string using_ = "", id = "", key = "";
    private string[] sounds = [];
    private string tone = "normal";
    private int turn, heard;
    private double speed = 1, watched;
    private DateTime used = DateTime.UtcNow, counted = DateTime.UtcNow;
    /// <summary>The channel it's on, which also says what comes next.</summary>
    private string? channel;
    private bool setting, stay, blind, converted;
    /// <summary>What tvSkips says about it, once its length is known; and the settings that go with it.</summary>
    private JsonNode? skips, likes, look;
    /// <summary>They're watching the credits. It was left at credits that run to its end. The intro was skipped by itself.</summary>
    private bool credits, done, skipped;
    /// <summary>What's in the corner now, and how long the next one has been on offer.</summary>
    private string offer = "";
    public string Offered => offer;
    private double waited;
    /// <summary>When it stops by itself, or at the end of this one. Goes on from one video to the next.</summary>
    private DateTime? sleep;
    private bool sleepEnd;
    /// <summary>Where the intro being marked starts.</summary>
    private double? mark;
    /// <summary>What's beside the film: a page in a narrow panel over its right edge.</summary>
    private readonly Border side = new() { Background = Solid("#F717151F"), BorderBrush = Solid("#1AFFFFFF"), BorderThickness = new(1, 0, 0, 0), Width = 440, HorizontalAlignment = HorizontalAlignment.Right, Visibility = Visibility.Collapsed, ClipToBounds = true };
    private TextBlock? sideName;
    public Page? Side { get; private set; }
    public void SideNamed(string words) { if (sideName != null) sideName.Text = words; }
    public Deck? Deck { get; private set; }
    public bool Held => hold.Visibility == Visibility.Visible;
    /// <summary>In a small window of its own, while the app does something else.</summary>
    private SmallFilm? small;
    public bool IsSmall => small != null;
    public SmallFilm? Little => small;
    private readonly Button pin;
    private bool pinned;
    /// <summary>The next one comes in the small window, too.</summary>
    private bool stays;
    private readonly Outside outside;
    public string Said => said.Text;
    public string Trouble => sorry.IsVisible ? sorryWords.Text : "";
    public string About => $"{title.Text} {about.Text}";

    public FilmPage(MainWindow ui)
    {
        (this.ui, screen, outside) = (ui, new(ui), new(ui, this));
        Button Act(string icon, string tip, Action act, double size = 44) { var b = Round(icon, tip, () => { Here(); Used(); act(); Draw(); }, bare: true, size: size); b.Focusable = false; return b; }
        static void Side(DockPanel p, UIElement x, Dock d) { DockPanel.SetDock(x, d); p.Children.Add(x); }
        var back = Act("back", "Back (Esc)", Close);
        (back.Margin, back.VerticalAlignment) = (new(18, 14, 12, 0), VerticalAlignment.Top);
        Side(bar, back, Dock.Left);
        bar.Children.Add(Column(title, about).At(0, 14, 24));
        (play, next) = (Act("pause", "Pause (Space)", Toggle, 56), Act("next", "Next episode (N)", Next));
        (more, sound, subs, tracks, full) = (Act("settings", "Sleep timer and skipping", PickMore), Act("sound", "Mute (M)", Mute), Act("subs", "Subtitles", PickSubtitles), Act("tracks", "Sound", PickSound), Act("full", "Full screen (F)", Fill));
        var little = Act("small", "Small window (I)", Small);
        pin = Act("pin", "Always on top (T)", Pin);
        // Only while the film is what the window shows.
        IsVisibleChanged += (_, _) => Above();
        fast = Act("info", "Speed", () => Deck.PickSpeed(fast!, speed, r => { Fast(r); _ = ui.Guarded(() => Engine.Ask("settings", new { set = new { speed = r } })); }));
        AutomationProperties.SetName(where, "Position");
        AutomationProperties.SetName(loud, "Volume");
        where.ValueChanged += (_, _) => { if (!setting) { Used(); Go(where.Value); } };
        loud.ValueChanged += (_, _) => { if (Deck != null) Deck.Loud = loud.Value; ((TextBlock)sound.Content).Text = Glyph(loud.Value > 0 ? "sound" : "muted"); };
        peekTime.HorizontalAlignment = HorizontalAlignment.Center;
        peek = new() { Children = { peekPicture, peekTime.At(0, 4) }, HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Bottom, IsHitTestVisible = false, Visibility = Visibility.Collapsed };
        where.PreviewMouseMove += (_, e) => Peek(e.GetPosition(where).X);
        where.MouseLeave += (_, _) => peek.Visibility = Visibility.Collapsed;
        var first = new DockPanel { Margin = new(28, 60, 28, 0) };
        atWords.VerticalAlignment = leftWords.VerticalAlignment = VerticalAlignment.Center;
        Side(first, atWords.At(0, 0, 12), Dock.Left);
        Side(first, leftWords.At(12), Dock.Right);
        first.Children.Add(where);
        tools.Children.Add(first);
        StackPanel Part(HorizontalAlignment side, params UIElement[] all) { var p = Row(all); p.HorizontalAlignment = side; return p; }
        tools.Children.Add(new Grid { Margin = new(20, 0, 20, 14), Children = { Part(HorizontalAlignment.Left, sound, loud), Part(HorizontalAlignment.Center, Act("less", "Back 10 seconds (Left)", () => Skip(-10), 48), play.At(8, 0, 8), Act("more", "On 10 seconds (Right)", () => Skip(10), 48), next), Part(HorizontalAlignment.Right, party.At(0, 0, 12), moon, tracks, subs, fast, more, little, pin, full) } });
        (said.TextAlignment, said.VerticalAlignment, said.HorizontalAlignment, said.IsHitTestVisible) = (TextAlignment.Center, VerticalAlignment.Bottom, HorizontalAlignment.Center, false);
        said.Padding = new(12, 2, 12, 4);
        sorryWords.TextAlignment = TextAlignment.Center;
        sorry = new() { Child = sorryWords, MaxWidth = 480, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, Visibility = Visibility.Collapsed };
        moon.VerticalAlignment = VerticalAlignment.Center;
        (party.Focusable, party.Visibility, party.VerticalAlignment) = (false, Visibility.Collapsed, VerticalAlignment.Center);
        party.Click += (_, _) => { Here(); Together(); };
        space.Children.Add(picture);
        foreach (var x in new UIElement[] { space, said, wait, sorry, bar, tools, soon, peek, side, hold }) Children.Add(x);
        var seen = new Point();
        MouseMove += (_, e) => { var p = e.GetPosition(this); if ((p - seen).Length > 2) Used(); seen = p; };
        space.MouseLeftButtonDown += (_, e) =>
        {
            space.Focus();
            Here();
            Used();
            Toggle();
            // The first click of two paused it; this one goes on with it.
            if (e.ClickCount == 2) Fill();
        };
    }

    /// <summary>What the film shows at this place of the bar, over it.</summary>
    public async void Peek(double x)
    {
        if (Deck is not { Long: > 0 } d) return;
        var at = Math.Clamp(x / Math.Max(1, where.ActualWidth), 0, 1) * d.Long;
        peekTime.Text = Deck.Clock(at);
        var t = now?["tile"];
        var (wide, high) = ((int)(t.Num("wide") ?? 0), (int)(t.Num("high") ?? 0));
        peekPicture.Visibility = wide > 0 ? Visibility.Visible : Visibility.Collapsed;
        (peekPicture.Width, peekPicture.Height) = (wide + 4, high + 4);
        var room = Math.Max(60, wide + 4);
        peek.Width = room;
        peek.Margin = new(Math.Clamp(where.TranslatePoint(new(x, 0), this).X - room / 2, 12, Math.Max(12, ActualWidth - room - 12)), 0, 0, 104);
        peek.Visibility = Visibility.Visible;
        if (wide <= 0) return;
        var which = (int)Math.Max(0, Math.Min(t.Num("n")!.Value - 1, Math.Round(at / t.Num("every")!.Value)));
        var (cols, each) = ((int)t.Num("cols")!.Value, (int)(t.Num("cols")!.Value * t.Num("rows")!.Value));
        var (sheet, here) = (which / each, which % each);
        if (!sheets.TryGetValue(sheet, out var all))
        {
            sheets[sheet] = null;
            peekPicture.Background = Brushes.Black;
            if (now?["sheets"] is not JsonArray keys || sheet >= keys.Count) return;
            var mine = turn;
            var read = await Pictures.Get(new JsonArray($"art:{(string?)keys[sheet]}"), 0);
            if (mine != turn) return;
            sheets[sheet] = read;
            // Where the mouse is by now.
            if (read != null && where.IsMouseOver) Peek(Mouse.GetPosition(where).X);
            return;
        }
        var cut = new Int32Rect(here % cols * wide, here / cols * high, wide, high);
        peekPicture.Background = all != null && cut.X + wide <= all.PixelWidth && cut.Y + high <= all.PixelHeight ? new ImageBrush(new CroppedBitmap(all, cut)) : Brushes.Black;
    }

    /// <param name="start">From the beginning, also when they were further.</param>
    /// <param name="itself">Nobody pressed anything.</param>
    public async void Open(string id, string key, bool start, string? channel = null, double? at = null, bool itself = false)
    {
        Leave();
        Busy = true;
        var mine = turn;
        (this.id, this.key) = (id, key);
        this.channel = channel;
        (stay, blind, converted, sounds, heard, watched) = (false, false, false, [], 0, 0);
        (credits, skipped, waited, offer, skips, mark) = (false, false, 0, "", null, null);
        // Started by hand: a timer that already ran out, or was for the end of the last one, is forgotten.
        if (!itself && (sleepEnd || sleep <= DateTime.UtcNow)) (sleep, sleepEnd) = (null, false);
        sheets.Clear();
        peek.Visibility = hold.Visibility = Visibility.Collapsed;
        (title.Text, about.Text, atWords.Text, leftWords.Text, picture.Source) = ("", "", "0:00", "", null);
        sorry.Visibility = soon.Visibility = next.Visibility = subs.Visibility = tracks.Visibility = Visibility.Collapsed;
        wait.Visibility = Visibility.Visible;
        if (!stays) Shrunk(false);
        stays = false;
        if (small == null)
        {
            ui.Stage("film");
            Used();
            space.Focus();
        }
        JsonNode? n, s, made = null;
        try
        {
            n = await Engine.Ask("tvPlaying", new { id = id == "" ? null : id, key, channel, at, byItself = itself });
            likes = await Engine.Ask("tvSettings");
            pinned = likes.Is("onTop");
            Above();
            Looks(new { key = "" });
            s = await Engine.Ask("stream", new { key });
            var set = await Engine.Ask("settings");
            if (mine != turn) return;
            Fast(set.Num("speed") ?? 1);
            // What Windows is good at starts at once. For the rest, a look inside says what has to be converted.
            tone = likes.Str("sound") is { Length: > 0 } t ? t : "normal";
            if (tone != "normal" || Path.GetExtension(s.Str("url")).ToLowerInvariant() is not (".mp4" or ".m4v" or ".mov" or ".wmv" or ".asf")) made = await Engine.Ask("convert", new { key, mode = tone });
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
        (title.Text, about.Text) = (n.Str("name"), n.Str("line"));
        if (small != null) small.Title = title.Text; else ui.Title = title.Text;
        outside.Watch(n!);
        next.Visibility = n!["next"] is JsonObject ? Visibility.Visible : Visibility.Collapsed;
        known = [.. n.All("subtitles").Select(x => (x.Str("key"), x.Str("language") is { Length: > 0 } l ? l : "Subtitles"))];
        foreach (var x in s.All("subtitles")) if (x.Is("fits") && !known.Any(k => k.Key == x.Str("key"))) known.Add((x.Str("key"), x.Str("name")));
        subs.Visibility = known.Count > 0 || n.Is("findSubs") ? Visibility.Visible : Visibility.Collapsed;
        counted = DateTime.UtcNow;
        Put(made, s.Str("url"), start && at == null ? 0 : n.Num("from") ?? 0);
        // The languages they had for this show before, or the last ones.
        var speaks = n["speaks"];
        if (sounds.Length > 1 && speaks.Str("audio") is { Length: > 0 } a && Array.FindIndex(sounds, x => x.Equals(a, StringComparison.OrdinalIgnoreCase)) is > 0 and var other) await ui.Guarded(() => Hear(other));
        if (mine == turn && speaks.All("subs").Select(w => known.FindIndex(k => k.Name == (string)w!)).FirstOrDefault(x => x >= 0, -1) is >= 0 and var first) await Read(known[first].Key);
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
        try { made = await Engine.Ask("convert", new { key, again = true, mode = tone }); } catch (Problem) { }
        if (mine != turn || Deck != was) return;
        if (made == null)
        {
            if (broken) Sorry("Windows can't play this video. It may be a kind it has no player parts for, or be damaged.");
            return;
        }
        var at = was.At > 1 ? was.At : from;
        was.Close();
        wait.Visibility = Visibility.Visible;
        Put(made, "", at);
        if (was.Paused) Deck?.Play(false);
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
        CloseSide();
        turn++;
        if (Deck is { } d)
        {
            var (at, of, ready) = (d.At, d.Long, d.Ready);
            Deck = null;
            d.Close();
            if (ready && at > 0) Place(done ? of : at, of, true);
            done = false;
            if (converted) _ = Engine.Ask("convertStop");
        }
        party.Visibility = Visibility.Collapsed;
        (now, lines, known, using_, picture.Source, said.Text) = (null, [], [], "", null, "");
    }
    public void Close()
    {
        Leave();
        Shrunk(false);
        Busy = false;
        outside.Tell();
        screen.Set(false);
        ((TextBlock)full.Content).Text = Glyph("full");
        ui.Played();
    }
    private void Ended()
    {
        // At its very end, wherever the player says it is.
        if (Deck is { } d) { Place(d.Long, d.Long, true); d.Close(); Deck = null; }
        if (sleepEnd) { sleepEnd = false; Hold(true); return; }
        if (now?["next"] is JsonObject && !stay)
        {
            // Without playing on by itself, the next one stays on offer.
            if (likes.Is("autoplay") || channel != null) NextByItself();
            return;
        }
        Close();
    }
    public void Next() => Next(false);
    /// <summary>Whether something plays, also between two of them; and whether another one comes after it.</summary>
    public bool Busy { get; private set; }
    public bool After => now?["next"] is JsonObject;
    /// <summary>Pressed somewhere else than on the film: somebody's there all the same.</summary>
    public void Pressed(Action act) { Here(); act(); Draw(); }
    /// <summary>What the first button does on the screen that asks.</summary>
    public void GoOn() { if (Held && hold.Child is Panel p && p.Children.OfType<WrapPanel>().FirstOrDefault()?.Children[0] is Button b) b.RaiseEvent(new(ButtonBase.ClickEvent)); }
    /// <summary>The next episode, or what's offered in its place.</summary>
    private void Next(bool itself)
    {
        var next = now?["next"] is JsonObject;
        if ((next ? now!["next"] : now?["like"]) is not JsonObject n) return;
        if (!itself) Quietly("tvDozed", new { back = false });
        stays = small != null;
        Open(n.Str("id"), n.Str("play"), next, channel, null, itself);
    }
    private void NextByItself()
    {
        var still = Quietly("tvStill", new { stopped = false });
        if (still.Is("ask")) Held_(still, false); else Next(true);
    }
    private static JsonNode? Quietly(string call, object with) { try { return Engine.Now(call, with); } catch (Problem) { return null; } }
    /// <summary>Someone's there.</summary>
    private void Here() { if (now != null) Quietly("tvAwake", new { id = now["id"], key, at = Deck?.At ?? 0, channel }); }

    /// <summary>Skip intro, Skip credits, the next one or something like it, or the way back for someone who dozed off: what goes with
    /// this moment, in the corner.</summary>
    private void Moment(Deck d, double since, bool waiting)
    {
        if (now == null || !d.Ready || d.Long <= 0 || Held || sorry.Visibility == Visibility.Visible) return;
        if (sleep <= DateTime.UtcNow) { sleep = null; Hold(false); return; }
        skips ??= Quietly("tvSkips", new { id = now["id"], key, of = d.Long }) ?? new JsonObject();
        bool Is(string k) => skips[k] is JsonObject w && d.At >= w.Num("from") && d.At < w.Num("to") - 1;
        var next = now["next"] is JsonObject;
        var from = skips.Num(credits ? "last" : "offer") ?? d.Long;
        var what = now["dozed"] is JsonObject ? "dozed" : d.Long > 60 && d.At >= from && !stay && (next || now["like"] is JsonObject) ? "next" : Is("intro") ? "intro" : Is("credits") && !credits ? "credits" : "";
        if (what == "intro" && Party == "" && likes.Is("autoSkip") && !skipped && d.On && d.At - skips["intro"].Num("from") < 3)
        {
            skipped = true;
            d.Jump(skips["intro"].Num("to") ?? d.At);
            ui.Say("Skipped the intro");
            return;
        }
        if (what != offer)
        {
            (offer, waited) = (what, 0);
            Offer(Is("credits"));
        }
        if (what != "next") return;
        if (next && !sleepEnd && (likes.Is("autoplay") || channel != null))
        {
            if (d.On && !waiting) waited += since;
            count.Text = $"Next in {Math.Ceiling(Math.Max(0, Wait - waited))}";
            if (waited >= Wait) NextByItself();
        }
        else count.Text = next ? "Up next" : "Watch next";
    }
    private void Offer(bool inCredits)
    {
        (count.Parent as Panel)?.Children.Remove(count);
        soon.Child = null;
        soon.Visibility = offer != "" ? Visibility.Visible : Visibility.Collapsed;
        if (offer == "") return;
        Button B(string words, bool first, Action act) { var b = Worded(null, words, first, () => { Here(); act(); }); b.Focusable = false; return b; }
        var card = offer is "next" or "dozed";
        (soon.Background, soon.BorderBrush, soon.BorderThickness, soon.Padding) = (card ? Solid("#F517151F") : null, Chip, new(card ? 1 : 0), new(card ? 12 : 0));
        if (!card) { soon.Child = B(offer == "intro" ? "Skip intro" : "Skip credits", true, SkipThis); return; }
        if (offer == "dozed")
        {
            soon.Child = Column(Text("Did you doze off?", 18, FontWeights.ExtraBold), Text($"You last pressed a button at {now!["dozed"].Str("text")}.", 13, color: Dim).At(0, 4, 0, 12), Row(B("Go back there", true, Undoze), B("Not now", false, Awake).At(8)));
            return;
        }
        var next = now!["next"] is JsonObject;
        var n = now[next ? "next" : "like"];
        var words = Text(n.Str(next ? "sub" : "name"), 15, FontWeights.SemiBold, lines: 2).At(0, 4, 0, 12);
        words.MaxWidth = 230;
        var act = Row(B("Play now", true, Next), (inCredits ? B("Watch credits", false, () => { credits = true; Draw(); }) : B("Not now", false, () => { stay = true; Draw(); })).At(8));
        var side = Column(count, words, act).At(16, 0, 6);
        side.VerticalAlignment = VerticalAlignment.Center;
        soon.Child = Row(Parts.Face(n!, 256), side);
    }
    private void SkipThis()
    {
        if (Deck is not { } d || skips == null) return;
        if (offer != "credits" || !skips["credits"].Is("end")) { if (skips[offer].Num("to") is { } to) Go(to); return; }
        // Nothing after them: it's watched.
        done = true;
        if (now?["next"] is JsonObject) Next(); else Close();
    }
    private void Undoze()
    {
        if (now?["dozed"] is not JsonObject to) return;
        // Its own place first, then what played meanwhile is unwatched again.
        Leave();
        Quietly("tvDozed", new { back = true });
        Open(to.Str("id"), to.Str("key"), false, to.Str("channel") is { Length: > 0 } c ? c : null, to.Num("at"));
    }
    private void Awake()
    {
        Quietly("tvDozed", new { back = false });
        if (now is JsonObject o) o["dozed"] = null;
        if (Held) { hold.Visibility = Visibility.Collapsed; space.Focus(); Deck?.Play(true); Did(Deck?.At ?? 0, true); Used(); }
        Draw();
    }
    /// <summary>It stopped by itself: the sleep timer ran out, or was for the end of this one.</summary>
    public void Hold(bool end) => Held_(Quietly("tvStill", new { stopped = true }), end);
    private void Held_(JsonNode? still, bool end)
    {
        if (now == null) return;
        if (small != null) Small();
        if (Deck is { } d) { d.Play(false); Place(d.At, d.Long, true); }
        now["dozed"] = still?["dozed"]?.DeepClone();
        var (ask, next, dozed) = (still.Is("ask"), now["next"] is JsonObject, still?["dozed"] is JsonObject);
        TextBlock Line(string words, double size, FontWeight weight, Brush? color = null) { var t = Text(words, size, weight, color, lines: 0).At(0, 0, 0, 12); (t.TextAlignment, t.HorizontalAlignment) = (TextAlignment.Center, HorizontalAlignment.Center); return t; }
        var all = Column(Line(ask ? $"Are you still watching {(channel != null ? now.Str("channel") : now.Str("name"))}?" : !end ? "Paused by the sleep timer" : now.Is("show") ? "Stopped at the end of the episode" : "Stopped at the end", 28, FontWeights.ExtraBold));
        all.Children.Add(Line(ask ? "Next: " + now["next"].Str("sub") : channel != null ? "Good night." : "Good night. Your place is saved.", 16, FontWeights.Normal, Dim));
        if (dozed) all.Children.Add(Line($"Dozed off? You last pressed a button at {still!["dozed"].Str("text")}.", 16, FontWeights.Normal, Dim));
        var act = new WrapPanel { HorizontalAlignment = HorizontalAlignment.Center, Margin = new(0, 12, 0, 0) };
        void Add(string words, bool first, Action a) => act.Children.Add(Worded(null, words, first, () => { Here(); a(); }).At(6, 0, 6, 8));
        if (ask) Add("Continue watching", true, Next);
        else if (!end) Add("Keep watching", true, Awake);
        else if (next) Add("Play next episode", true, Next);
        if (dozed) Add("Go back there", false, Undoze);
        Add(ask ? "I'm done" : "Close", false, Close);
        all.Children.Add(act);
        (all.VerticalAlignment, all.HorizontalAlignment, all.Margin) = (VerticalAlignment.Center, HorizontalAlignment.Center, new(32));
        (hold.Child, hold.Visibility, soon.Visibility, offer) = (all, Visibility.Visible, Visibility.Collapsed, "");
        Bars(false);
        Cursor = null;
        act.Children[0].Focus();
    }
    /// <summary>The sleep timer, and marking what can be skipped.</summary>
    /// <summary>Night mode and Clear voices. Windows' players don't hand over their sound, so it's converted for them.</summary>
    public async Task Tone(string what)
    {
        if (what == tone) return;
        tone = what;
        await Engine.Ask("tvSettings", new { set = new { sound = what } });
        if (Deck is not { } d || d.Long <= 0) return;
        var (mine, at) = (turn, d.At);
        d.Close();
        wait.Visibility = Visibility.Visible;
        JsonNode? made = null;
        try { made = await Engine.Ask("convert", new { key, mode = tone }); } catch (Problem) { }
        if (mine != turn) return;
        if (made == null)
        {
            // As the film is.
            await Engine.Ask("convertStop");
            (converted, sounds, heard) = (false, [], 0);
            if (what != "normal") ui.Say("This video's sound can't be changed");
        }
        var url = (await Engine.Ask("stream", new { key })).Str("url");
        if (mine == turn) Put(made, url, at);
    }
    private void PickMore()
    {
        var menu = new ContextMenu { PlacementTarget = more, Placement = PlacementMode.Top };
        void Add(ItemsControl to, string words, Action? act, bool on = false)
        {
            var m = new MenuItem { Header = words.Replace("_", "__"), IsChecked = on, IsEnabled = act != null };
            m.Click += (_, _) => { act!(); Draw(); };
            to.Items.Add(m);
        }
        var s = new MenuItem { Header = "Sleep timer" };
        Add(s, "Off", () => (sleep, sleepEnd) = (null, false), sleep == null && !sleepEnd);
        foreach (var n in new[] { 15, 30, 45, 60, 90 }) Add(s, n < 60 ? $"{n} minutes" : n == 60 ? "1 hour" : $"1 hour {n - 60} minutes", () => (sleep, sleepEnd) = (DateTime.UtcNow.AddMinutes(n), false));
        Add(s, now.Is("show") ? "End of episode" : "End of movie", () => (sleep, sleepEnd) = (null, true), sleepEnd);
        menu.Items.Add(s);
        var tones = new MenuItem { Header = "Night mode and voices" };
        foreach (var (what, words) in new[] { ("normal", "Normal"), ("night", "Night mode: loud scenes quieter, quiet voices louder"), ("voices", "Clear voices: dialogue lifted over music and effects") })
            Add(tones, words, () => _ = ui.Guarded(() => Tone(what)), tone == what);
        menu.Items.Add(tones);
        menu.Items.Add(new Separator());
        string Now(string k, string name) => skips?[k] is JsonObject w ? $"{name}: {Deck.Clock(w.Num("from") ?? 0)}–{Deck.Clock(w.Num("to") ?? 0)} · {w.Str("how")}" : $"{name}: not found yet";
        var can = skips.Is("canMark");
        if (now.Is("show"))
        {
            Add(menu, Now("intro", "Intro"), null);
            if (can)
            {
                Add(menu, "Intro starts here", () => { mark = Math.Floor(Deck?.At ?? 0); ui.Say("Now go to its end, and choose “Intro ends here”"); });
                Add(menu, mark is { } m ? $"Intro ends here (from {Deck.Clock(m)})" : "Intro ends here", mark is { } from && Deck?.At > from ? () => Marked("tvMarkIntro", new { key, from, to = Deck!.At }, "Intro marked. “Skip intro” now shows in every episode") : null);
                if (skips.Is("myIntro")) Add(menu, "Remove this intro mark", () => Marked("tvMarkIntro", new { key }, "Intro mark removed"));
            }
        }
        Add(menu, Now("credits", "Credits"), null);
        if (can)
        {
            Add(menu, "Credits start here", Deck is { } d && d.Long > d.At + 5 ? () => Marked("tvMarkCredits", new { key, last = Deck!.Long - Deck.At }, "Credits marked") : null);
            if (skips.Is("myCredits")) Add(menu, "Remove this credits mark", () => Marked("tvMarkCredits", new { key }, "Credits mark removed"));
        }
        if (now.Str("together") is { Length: > 0 } with)
        {
            menu.Items.Add(new Separator());
            Add(menu, Party != "" ? "Watch party…" : with, Together);
        }
        menu.IsOpen = true;
    }
    /// <summary>Marked by hand: kept with the video, for every device.</summary>
    private async void Marked(string call, object with, string words)
    {
        if (!await ui.Did(call, with)) return;
        (mark, skips) = (null, null);
        ui.Say(words);
    }
    private void Sorry(string why)
    {
        if (small != null) Small();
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
        var late = look.Num("late") ?? 0;
        said.Text = string.Join("\n", lines.Where(l => l.From + late <= d.At && d.At < l.To + late).Select(l => l.Text));
        said.Visibility = said.Text == "" ? Visibility.Collapsed : Visibility.Visible;
        small?.Draw(d, picture.Source, said.Text);
        said.FontSize = Math.Clamp(ActualHeight * (look.Num("part") ?? 0.042), look.Num("least") ?? 18, look.Num("most") ?? 46);
        said.Margin = new(40, 0, Side == null ? 40 : 40 + side.Width, tools.IsVisible ? 150 : 48);
        moon.Text = sleepEnd ? "☾ At the end" : sleep is { } t ? $"☾ {Math.Ceiling(Math.Max(0, (t - DateTime.UtcNow).TotalMinutes))} min" : "";
        // Closing a menu isn't leaving: the buttons stay a moment longer.
        if (Mouse.Captured != null || Side != null) used = DateTime.UtcNow;
        if (d.On && !waiting && DateTime.UtcNow - used > TimeSpan.FromSeconds(3)) Bars(false);
        InStep(d, waiting);
        if (Deck == d) Moment(d, since, waiting);
    }
    private void Used() { used = DateTime.UtcNow; Bars(true); }
    private void Bars(bool on)
    {
        bar.Visibility = tools.Visibility = on ? Visibility.Visible : Visibility.Collapsed;
        Cursor = on ? null : Cursors.None;
    }

    // ---- buttons and keys ------------------------------------------------------------------------

    public void Toggle()
    {
        if (Deck is not { } d) return;
        d.Play(!d.On);
        Did(d.At, d.On);
    }
    public void Skip(double by) { if (Deck is { } d) Go(d.At + by); }
    /// <summary>The person goes to another place in it.</summary>
    private void Go(double to)
    {
        if (Deck is not { } d) return;
        d.Jump(to);
        Did(to, false);
    }

    // ---- watching together

    public void Together() { if (now != null) OpenSide(new() { ["call"] = "tvPartyPage", ["id"] = now["id"].Copy(), ["key"] = key }); }
    /// <summary>What it says about the party it's in.</summary>
    public string Party => party.IsVisible || party.Visibility == Visibility.Visible ? AutomationProperties.GetName(party) : "";
    /// <summary>Says where it is, and does what the others did.</summary>
    private void InStep(Deck d, bool waiting)
    {
        if (now == null || DateTime.UtcNow - stepped < TimeSpan.FromMilliseconds(380)) return;
        stepped = DateTime.UtcNow;
        var ready = d.Ready && d.Long > 0 && !Held && sorry.Visibility != Visibility.Visible;
        var a = Quietly("tvPartyHere", new { id = now["id"], key, at = d.At, playing = d.On, loading = waiting, ready });
        var words = a.Str("words");
        party.Visibility = words != "" ? Visibility.Visible : Visibility.Collapsed;
        if (words != "" && words != AutomationProperties.GetName(party)) { party.Content = Text(words, 13, FontWeights.SemiBold, Brushes.Black); AutomationProperties.SetName(party, words); }
        if (a.Str("say") is { Length: > 0 } say) ui.Say(say);
        Steps(d, a);
        if (a is JsonObject o && o["open"] is JsonObject to) { stays = small != null; Open(to.Str("id"), to.Str("key"), false); }
    }
    private static void Steps(Deck d, JsonNode? a)
    {
        if (a.Num("seek") is { } to) d.Jump(to);
        if (a is JsonObject o && o["play"] is JsonValue v && v.TryGetValue(out bool on)) d.Play(on);
    }
    /// <summary>The person played, paused or jumped: the party does, too.</summary>
    private void Did(double at, bool played)
    {
        if (Deck is not { } d || now == null || Party == "") return;
        Steps(d, Quietly("tvPartyDid", new { id = now["id"], key, at = Math.Clamp(at, 0, Math.Max(0, d.Long)), playing = d.On, ready = d.Ready, played }));
    }
    /// <summary>The place is kept, and it's gone wherever it was: signed out, somebody else watches, or the app closes.</summary>
    public void Gone()
    {
        Leave();
        Shrunk(false);
        screen.Set(false);
        Busy = false;
        outside.Tell();
    }
    /// <summary>Out into a small window over all the others, or back.</summary>
    public void Small()
    {
        if (now == null) return;
        var on = small == null;
        if (on)
        {
            CloseSide();
            screen.Set(false);
            ((TextBlock)full.Content).Text = Glyph("full");
        }
        Shrunk(on);
        if (on) { ui.Played(); Draw(); return; }
        (ui.Title, var state) = (title.Text, ui.WindowState);
        ui.Stage("film");
        if (state == WindowState.Minimized) ui.WindowState = WindowState.Normal;
        ui.Activate();
        Used();
        space.Focus();
        Draw();
    }
    private void Shrunk(bool on)
    {
        if (on == (small != null)) return;
        if (on)
        {
            small = new(this) { Title = title.Text };
            if (Deck?.Picture is { Width: > 0, Height: > 0 } p) small.Height = Math.Clamp(small.Width * p.Height / p.Width, 180, 420);
            small.Top = SystemParameters.WorkArea.Bottom - small.Height - 16;
            small.Show();
            return;
        }
        var gone = small;
        small = null;
        gone?.Close();
    }
    /// <summary>The window stays over the others while a film plays in it. Kept for the next one.</summary>
    private void Pin()
    {
        pinned = !pinned;
        Above();
        var on = pinned;
        _ = ui.Guarded(() => Engine.Ask("tvSettings", new { set = new { onTop = on } }));
    }
    private void Above()
    {
        ui.Topmost = pinned && Visibility == Visibility.Visible && small == null;
        ((TextBlock)pin.Content).Text = Glyph(pinned ? "pinned" : "pin");
        AutomationProperties.SetName(pin, pinned ? "Always on top is on (T)" : "Always on top (T)");
    }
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
    public void OpenSide(JsonObject call)
    {
        var p = new Page(ui, call) { Beside = true, Margin = new(-28, 0, -28, 0) };
        var top = new DockPanel { Margin = new(20, 16, 12, 6) };
        var close = Round("close", "Close (Esc)", CloseSide, bare: true, size: 40);
        DockPanel.SetDock(close, Dock.Right);
        top.Children.Add(close);
        sideName = Text("", 20, FontWeights.ExtraBold);
        sideName.VerticalAlignment = VerticalAlignment.Center;
        top.Children.Add(sideName);
        var all = new DockPanel { Children = { top, p } };
        DockPanel.SetDock(top, Dock.Top);
        (Side, side.Child, side.Visibility) = (p, all, Visibility.Visible);
        close.Focus();
        p.Fill();
    }
    public void CloseSide()
    {
        if (Side == null) return;
        (Side, side.Child, side.Visibility) = (null, null, Visibility.Collapsed);
        space.Focus();
    }
    /// <summary>Subtitles that are the film's from now on: shown at once.</summary>
    public async void Found(string which, string name)
    {
        CloseSide();
        if (now == null) return;
        if (!known.Any(k => k.Key == which)) known.Add((which, name));
        Speaks(new { id = now["id"], sub = name });
        await Read(which);
    }
    public void FindSubs() => OpenSide(new() { ["call"] = "tvSubs", ["key"] = key });
    private void PickSubtitles()
    {
        var menu = new ContextMenu { PlacementTarget = subs, Placement = PlacementMode.Top };
        void Add(ItemsControl to, string words, bool on, Action? act)
        {
            var m = new MenuItem { Header = words.Replace("_", "__"), IsChecked = on, IsEnabled = act != null };
            m.Click += (_, _) => act!();
            to.Items.Add(m);
        }
        foreach (var (k, name) in known.Prepend(("", "Off"))) Add(menu, name, k == using_, async () => { Speaks(new { id = now?["id"], sub = k == "" ? "" : name }); await Read(k); });
        menu.Items.Add(new Separator());
        if (using_ != "")
        {
            Add(menu, "Timing: " + look.Str("words"), false, null);
            foreach (var (name, by) in new[] { ("Earlier", -0.25), ("Later", 0.25), ("Reset", 0.0) }) Add(menu, name, false, () => Looks(new { key = using_, by }));
            menu.Items.Add(new Separator());
        }
        foreach (var c in look.All("choices"))
        {
            var one = new MenuItem { Header = c.Str("name") };
            foreach (var x in c.All("all")) Add(one, x.Str("name"), x.Str("is") == c.Str("on"), () => Looks(new { key = using_, look = new Dictionary<string, string> { [c.Str("what")] = x.Str("is") } }));
            menu.Items.Add(one);
        }
        if (now.Is("findSubs"))
        {
            menu.Items.Add(new Separator());
            Add(menu, "Find subtitles online…", false, FindSubs);
        }
        menu.IsOpen = true;
    }
    /// <summary>How the subtitles look and how late they come; <paramref name="with"/> can change it.</summary>
    public void Looks(object with)
    {
        try { look = Engine.Now("tvCaptions", with); } catch (Problem) { }
        var bg = look.Str("bg");
        said.Background = bg == "box" ? new SolidColorBrush(Color.FromArgb(153, 0, 0, 0)) : null;
        said.Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString(look.Str("color") is { Length: > 0 } c ? c : "#ffffff"));
        said.Effect = bg == "shadow" ? new System.Windows.Media.Effects.DropShadowEffect { BlurRadius = 8, ShadowDepth = 1, Color = Colors.Black, Opacity = 1 } : null;
        Draw();
    }
    private async Task Read(string which)
    {
        var mine = turn;
        (using_, lines) = (which, []);
        Looks(new { key = which });
        if (which == "") return;
        try
        {
            var a = (await Engine.Ask("subtitles", new { key = which }))!.AsArray();
            if (mine == turn && using_ == which) lines = [.. a.Select(l => (l.Num("from") ?? 0, l.Num("to") ?? 0, l.Str("text")))];
        }
        catch (Problem) { if (mine == turn) using_ = ""; }
    }
    private void Speaks(object what) { if (now != null) Quietly("tvSpeaks", what); }
    private void PickSound() => Pick(tracks, sounds.Select((s, n) => (s, n == heard, (Action)(async () => { Speaks(new { id = now?["id"], audio = s }); await ui.Guarded(() => Hear(n)); }))));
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
    public (string Name, string About) Called => (title.Text, about.Text);
    public bool Press(Key k)
    {
        Here();
        // On the screen that asks, the arrows and Enter are for its buttons.
        if (Held)
        {
            if (k is not (Key.Escape or Key.Back or Key.BrowserBack)) return false;
            Close();
            return true;
        }
        if (Side != null)
        {
            if (k is not (Key.Escape or Key.BrowserBack)) return false;
            CloseSide();
            return true;
        }
        if (k == Key.Enter && offer != "")
        {
            if (offer == "dozed") Undoze(); else if (offer == "next") Next(); else SkipThis();
            return true;
        }
        Used();
        switch (k)
        {
            case Key.Space or Key.K: Toggle(); break;
            // Windows hands these to what's playing by itself, where it can.
            case Key.MediaPlayPause when !outside.Works: Toggle(); break;
            case Key.Left or Key.J: Skip(-10); break;
            case Key.Right or Key.L: Skip(10); break;
            case Key.N: Next(); break;
            case Key.MediaNextTrack when !outside.Works: Next(); break;
            case Key.Up: loud.Value += 0.05; break;
            case Key.Down: loud.Value -= 0.05; break;
            case Key.M: Mute(); break;
            case Key.I: Small(); break;
            case Key.T when small == null: Pin(); break;
            case Key.F or Key.F11: if (small != null) Small(); Fill(); break;
            case Key.Escape when screen.On: Fill(); break;
            case Key.Escape or Key.Back or Key.BrowserBack: Close(); return true;
            default: return false;
        }
        Draw();
        return true;
    }
}
