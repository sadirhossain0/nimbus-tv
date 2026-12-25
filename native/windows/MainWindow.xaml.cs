using System.IO;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using static Nimbus.Look;

namespace Nimbus;

/// <summary>The window: starting, signing in, who's watching, and going from page to page.</summary>
public partial class MainWindow : Window
{
    [System.Runtime.InteropServices.DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr window, int what, ref int value, int size);
    private enum Step { Phone, Qr, Code, Password }

    private readonly bool demo = Environment.GetCommandLineArgs().Contains("--demo");
    private readonly FilmPage film;
    private readonly List<Page> pages = [];
    private readonly List<(Button Button, JsonObject To)> links = [];
    private readonly Button me;
    private readonly DispatcherTimer often = new() { Interval = TimeSpan.FromMinutes(5) }, work = new() { Interval = TimeSpan.FromSeconds(2) }, bread = new() { Interval = TimeSpan.FromSeconds(4) };
    private string stage = "loading", faces = "";
    private Step step;
    private bool busy, toldKeep, refreshing, listening;
    /// <summary>Asking whether the code was scanned stops when this goes up.</summary>
    private int scan;
    private Problem? last;
    /// <summary>During the walk through the screens, problems are read by it instead of shown.</summary>
    private bool walking;

    public MainWindow()
    {
        try { Engine.Now("settings", new { at = Path.Combine(Keep.Folder, "settings.json") }); }
        catch (Exception e) when (e is Problem or DllNotFoundException) { }
#if IN_PLACE
        Pin.Name();
        Dispatcher.InvokeAsync(Pin.Shortcuts, System.Windows.Threading.DispatcherPriority.ApplicationIdle);
#endif
        InitializeComponent();
        Title = Me.Name;
        Logo.Follow(this);
        // What nobody thought of is said, and the app goes on. Over and over, it's better gone.
        var unexpected = 0;
        Application.Current.DispatcherUnhandledException += (_, e) =>
        {
            if (walking || !IsVisible || ++unexpected > 5) return;
            e.Handled = true;
            Tell(e.Exception as Problem ?? new Problem("Something went wrong inside Nimbus TV.", e.Exception.GetType().Name));
        };
        Moves.Boxes();
        film = new(this) { Visibility = Visibility.Collapsed };
        Stages.Children.Add(film);
        foreach (var (icon, name, cat) in new[] { ("home", "Home", ""), ("movies", "Movies", "movies"), ("shows", "Shows", "series"), ("anime", "Anime", "anime"), ("list", "My List", "list"), ("downloaded", "Downloads", "down") })
        {
            JsonObject to = cat switch { "" => new() { ["call"] = "tvHome" }, "list" => new() { ["call"] = "tvMyListPage" }, "down" => new() { ["call"] = "tvDownloads" }, _ => new() { ["call"] = "tvBrowse", ["cat"] = cat } };
            foreach (var low in new[] { false, true })
            {
                var words = Text(name, low ? 11 : 15, FontWeights.SemiBold);
                words.HorizontalAlignment = HorizontalAlignment.Center;
                var line = new Border { Height = 3, CornerRadius = new(2), Background = Warm, Margin = new(low ? 14 : 0, 3, low ? 14 : 0, 0) };
                var b = Bare(low ? Column(Look.Icon(icon, 20).At(0, 0, 0, 3), words, line) : Column(words.At(0, 3), line), name, () => Section(to));
                b.Padding = low ? new(0, 6, 0, 4) : new(12, 4, 12, 3);
                b.VerticalAlignment = VerticalAlignment.Center;
                // No room for a sixth one at the bottom; Settings leads there.
                if (!low || cat != "down") (low ? (Panel)LowLinks : Links).Children.Add(b);
                links.Add((b, to));
            }
        }
        foreach (var (icon, name, n) in new[] { ("home", "Home", 0), ("movies", "Movies", 1), ("shows", "Shows", 2), ("anime", "Anime", 3), ("list", "My List", 4), ("downloaded", "Downloads", 5) })
        {
            var to = links[n * 2].To;
            var b = Beside(icon, name, null, () => Section(to));
            AsideLinks.Children.Add(b);
            links.Add((b, to));
        }
        AsideFoot.Children.Add(Beside("settings", "Settings", null, () => Section(new() { ["call"] = "tvSettings" })));
        Side.Children.Add(Look.Round("search", "Search (Ctrl+F)", Search, bare: true));
        Side.Children.Add(settings = Look.Round("settings", "Settings", () => Open(new() { ["call"] = "tvSettings" }), bare: true).At(4, 0, 8));
        Side.Children.Add(me = Bare(new Border(), "Profile", ShowMe));
        me.VerticalAlignment = VerticalAlignment.Center;
        SourceInitialized += (_, _) => { var on = 1; _ = DwmSetWindowAttribute(new WindowInteropHelper(this).Handle, 20, ref on, 4); };
        SizeChanged += (_, _) => Frame();
        // The place in a film is on its way before the window is gone.
        Closing += (_, _) => film.Gone();
        // Typed, whatever keys that takes on this keyboard; a box to type in keeps it for itself.
        TextInput += (_, e) =>
        {
            if (e.Text == "?" && At("film") && film.Side == null && !film.Held) film.OpenSide(new() { ["call"] = "tvKeys", ["film"] = true });
            else if (e.Text == "?" && At("app") && Here?.Kind != "tvKeys") Open(new() { ["call"] = "tvKeys" });
            else if (e.Text == "/" && At("app")) Search();
            else return;
            e.Handled = true;
        };
        MouseUp += (_, e) => { if (e.ChangedButton == MouseButton.XButton1) { Back(); e.Handled = true; } };
        PreviewKeyDown += (_, e) => { if (At("film") && !e.IsRepeat | e.Key is Key.Left or Key.Right or Key.Up or Key.Down && film.Press(e.Key == Key.System ? e.SystemKey : e.Key)) e.Handled = true; };
        KeyDown += (_, e) =>
        {
            if (!At("app")) return;
            var ctrl = Keyboard.Modifiers == ModifierKeys.Control;
            if (e.Key is Key.Escape or Key.BrowserBack || e.Key == Key.Back && Keyboard.FocusedElement is not System.Windows.Controls.Primitives.TextBoxBase and not System.Windows.Controls.PasswordBox || e.Key == Key.System && e.SystemKey == Key.Left) Back();
            else if (ctrl && e.Key == Key.OemComma) Section(new() { ["call"] = "tvSettings" });
            else if (ctrl && e.Key == Key.F || e.Key == Key.BrowserSearch) Search();
            // Ctrl and a number: the places, in the order they're in (each is there twice, for wide and narrow windows).
            else if (ctrl && e.Key is >= Key.D1 and <= Key.D6) Section(links[(e.Key - Key.D1) * 2].To);
            else if (ctrl && e.Key == Key.R || e.Key == Key.F5) Refresh();
            else return;
            e.Handled = true;
        };
        work.Tick += async (_, _) => await ShowGoing();
        work.Start();
        often.Tick += (_, _) => { if (At("app")) Refresh(); };
        bread.Tick += (_, _) => { bread.Stop(); Toast.Visibility = Visibility.Collapsed; };
        Loaded += async (_, _) => { ListenToPhones(); await Start(); await WalkIfAsked(); };
    }

    /// <summary>A line of the sidebar.</summary>
    private static Button Beside(string? icon, string name, string? count, Action act)
    {
        var line = new DockPanel { Height = icon == null ? 34 : 42 };
        var mark = new Border { Width = 3, Background = Warm, CornerRadius = new(2), Margin = new(0, 6, 0, 6), Visibility = Visibility.Hidden };
        line.Children.Add(mark);
        if (icon != null) line.Children.Add(Look.Icon(icon, 18).At(15, 0, 14));
        if (count != null) { var c = Text(count, 12, color: Dim).At(6, 0, 18); c.VerticalAlignment = VerticalAlignment.Center; DockPanel.SetDock(c, Dock.Right); line.Children.Add(c); }
        var words = Text(name, icon == null ? 14 : 15, icon == null ? FontWeights.Normal : FontWeights.SemiBold).At(icon == null ? 15 : 0);
        words.VerticalAlignment = VerticalAlignment.Center;
        line.Children.Add(words);
        var b = Bare(line, name, act);
        b.Padding = new(0);
        b.HorizontalContentAlignment = HorizontalAlignment.Stretch;
        return b;
    }
    private static void Lit(Button b, bool on)
    {
        if (b.Content is not DockPanel { Children: [Border mark, ..] } line) return;
        mark.Visibility = on ? Visibility.Visible : Visibility.Hidden;
        line.Background = on ? Solid("#14FFFFFF") : Brushes.Transparent;
        foreach (var t in line.Children.OfType<TextBlock>()) t.Opacity = on ? 1 : .75;
    }
    /// <summary>What's around the pages: the bar's links, the ones below, or the sidebar.</summary>
    private void Frame()
    {
        static Visibility On(bool on) => on ? Visibility.Visible : Visibility.Collapsed;
        var narrow = ActualWidth < 860;
        var side = beside && !narrow;
        (Links.Visibility, Low.Visibility, Aside.Visibility, Brand.Visibility) = (On(!narrow && !side), On(narrow), On(side), On(!side));
        (settings.Visibility, AsideFoot.Visibility) = (On(!kid && !side), On(!kid));
        Places.Margin = new(side ? Aside.Width : 0, 0, 0, (narrow ? 58 : 0) + (party is JsonObject ? 64 : 0));
        (Party.Visibility, Party.Margin) = (On(party is JsonObject), new(side ? Aside.Width : 0, 0, 0, narrow ? 58 : 0));
        Bar.Margin = new(side ? Aside.Width : 0, 0, 0, 0);
        Going.Margin = new(0, 0, 20, Places.Margin.Bottom + 18);
    }
    /// <summary>What's being added or downloaded, over the corner of the pages.</summary>
    private async Task ShowGoing()
    {
        JsonNode? a = null;
        if (At("app")) try { a = await Engine.Ask("tvGoing"); } catch (Problem) { }
        var words = a.Str("words");
        if (a?.Num("part") is double p && !words.Contains('%')) words += $" · {(int)(p * 100)}%";
        GoingText.Text = words;
        Going.Visibility = a is JsonObject ? Visibility.Visible : Visibility.Collapsed;
    }
    /// <summary>The watch party this is in, or could be in, under the pages; and its video, when that comes on.</summary>
    private async Task Together()
    {
        if (!At("app")) return;
        JsonNode? a;
        try { a = await Engine.Ask("tvParty"); } catch (Problem) { return; }
        if (a.Str("say") is { Length: > 0 } say) Say(say);
        if (a is JsonObject o && o["open"] is JsonObject to && !At("film") && !film.IsSmall) film.Open(to.Str("id"), to.Str("key"), false);
        var bar = a?["bar"];
        if (JsonNode.DeepEquals(bar, party)) return;
        party = bar.Copy();
        PartyLine.Children.Clear();
        if (party is JsonObject b)
        {
            void Put(UIElement x, Dock d) { DockPanel.SetDock(x, d); PartyLine.Children.Add(x); }
            Put(Look.Icon("together", 22).At(0, 0, 14), Dock.Left);
            foreach (var x in b.All("acts").Reverse()) Put(Worded(null, x.Str("words"), x.Is("main"), () => new Parts(this).Do(x)).At(8, 12, 0, 12), Dock.Right);
            var words = Column(Text(b.Str("words"), 14, FontWeights.SemiBold), b.Str("bad") is { Length: > 0 } bad ? Text(bad, 13, color: Brushes.Salmon) : null);
            words.VerticalAlignment = VerticalAlignment.Center;
            PartyLine.Children.Add(words);
        }
        Frame();
    }
    private JsonNode? party;
    private void Around(JsonNode? p)
    {
        beside = p.Str("layout") == "sidebar";
        var now = p?["sources"]?.ToJsonString() ?? "";
        if (now != sources)
        {
            sources = now;
            From.Children.Clear();
            if (p.All("sources").Any()) From.Children.Add(Text("SOURCES", 11, FontWeights.ExtraBold, Dim).At(18, 0, 18, 6));
            foreach (var s in p.All("sources"))
            {
                var to = new JsonObject { ["call"] = "tvSource", ["id"] = s["id"].Copy() };
                var b = Beside(null, s.Str("name"), $"{s.Num("count")}", () => Section(to));
                b.Tag = s.Str("id");
                From.Children.Add(b);
            }
            if (Here != null) Arrived();
        }
        Frame();
    }
    /// <summary>How wide a page is.</summary>
    public double Room => ActualWidth - Places.Margin.Left;
    private bool beside, kid;
    public bool Kid => kid;
    private string sources = "";
    public bool At(string name) => stage == name;
    public void Stage(string name)
    {
        var before = stage;
        stage = name;
        if (name == "loading") Rest.Open(false);
        Opening.Waiting(Slow, name == "loading");
        static bool First(string s) => s is "loading" or "sign-in" or "who";
        if (First(name))
        {
            FrameworkElement on = name == "who" ? WhoPage : SignInPage, other = name == "who" ? SignInPage : WhoPage;
            if (First(before)) { if (!on.IsVisible) Opening.Swap(other, on); }
            else { Opening.Now(other, false); Opening.Now(on, true); Opening.Now(film, false); Opening.Swap(Main, Welcome); }
        }
        else if (name == "app" && First(before)) Opening.Swap(Welcome, Main);
        // Under a film the pages stay as they are.
        else { Opening.Now(Welcome, false); Opening.Now(Main, name == "app"); Opening.Now(film, name == "film"); }
    }

    // ---- start and problems ---------------------------------------------------------------------

    private async Task Start()
    {
        var saved = demo ? null : await Task.Run(Keep.Read);
        if (saved == null && !demo) await Guarded(async () => saved = await TakeOver());
        // An unreadable saved sign-in shouldn't stop a new one.
        if (!await Begin(saved) && saved != null) await Begin(null);
        if (At("loading")) ShowStep(Step.Phone);
    }
    /// <summary>The sign-in, settings and the rest of the app this one replaces.</summary>
    private static async Task<string?> TakeOver()
    {
        if (!((bool?)await Engine.Ask("carryOver", new { app = "tv" }) ?? false) || await Task.Run(() => Earlier.Find("Nimbus TV")) is not { } earlier) return null;
        return (string?)await Engine.Ask("carryOver", new { app = "tv", earlier, cache = Keep.Cache });
    }
    private Task<bool> Begin(string? saved) => Guarded(async () =>
    {
        var a = await Engine.Ask("start", new { app = "tv", device = $"Nimbus TV on {Environment.MachineName}", saved, cache = Keep.Cache, demo });
        if (a.Is("signedIn")) await Enter(); else ShowStep(Step.Phone);
    });
    /// <summary>Shows what went wrong instead of throwing.</summary>
    public async Task<bool> Guarded(Func<Task> work)
    {
        try { await work(); return true; }
        catch (Exception e) when (e is Problem or DllNotFoundException or IOException or System.Text.Json.JsonException)
        {
            var p = e as Problem ?? new Problem("Something went wrong inside Nimbus TV.", e.GetType().Name);
            if (p.SignedOut) await SignedOut();
            if (p.Code != "CANCELLED") Tell(p);
            return false;
        }
    }
    private void Tell(Problem p)
    {
        last = p;
        // Several things that fail for the same reason say so once.
        if (walking || telling == p.Message) return;
        var copy = new Button { Content = "Copy details" };
        copy.Click += (_, _) => { try { Clipboard.SetText($"{p.Message}\n{Me.Name} (Windows {Environment.OSVersion.Version.Build}): {p.Code}"); } catch (System.Runtime.InteropServices.COMException) { } };
        telling = p.Message;
        Ask("Nimbus TV", p.Message, null, "OK", null, copy);
        telling = null;
    }
    private string? telling;
    /// <summary>Asks before something that can't be taken back.</summary>
    public bool Sure(string title, string about, string yes) => walking || Ask(title, about, null, yes, "Cancel");
    private bool Ask(string title, string about, FrameworkElement? field, string yes, string? no, Button? extra = null)
    {
        var w = new Window { Title = "Nimbus TV", Owner = form ?? this, SizeToContent = SizeToContent.WidthAndHeight, ResizeMode = ResizeMode.NoResize, WindowStartupLocation = WindowStartupLocation.CenterOwner, ShowInTaskbar = false };
        var ok = new Button { Content = yes, MinWidth = 90, IsDefault = true, Margin = new(8, 0, 0, 0) };
        ok.Click += (_, _) => w.DialogResult = true;
        var row = Look.Row(extra, no == null ? null : new Button { Content = no, MinWidth = 90, IsCancel = true, Margin = new(8, 0, 0, 0) }, ok).At(0, 22);
        row.HorizontalAlignment = HorizontalAlignment.Right;
        if (no == null) ok.IsCancel = true;
        w.Content = Column(Text(title, 18, FontWeights.Bold, lines: 0), Text(about, 14, lines: 0).At(0, 8), field, row).At(24, 20, 24, 20);
        ((FrameworkElement)w.Content).MaxWidth = 440;
        if (field != null) w.Loaded += (_, _) => field.Focus();
        return w.ShowDialog() == true;
    }
    public void Say(string words)
    {
        (ToastText.Text, Toast.Visibility) = (words, Visibility.Visible);
        AutomationPeerSay(words);
        bread.Stop();
        bread.Start();
    }
    private void AutomationPeerSay(string words) => System.Windows.Automation.Peers.UIElementAutomationPeer.CreatePeerForElement(ToastText)?.RaiseNotificationEvent(AutomationNotificationKind.ActionCompleted, AutomationNotificationProcessing.MostRecent, words, "toast");
    /// <summary>Asks the engine to do something, and shows the page as it is then.</summary>
    public async void Act(string call, object fields) => await Did(call, fields);
    /// <summary>The same, and whether it worked.</summary>
    public async Task<bool> Did(string call, object fields)
    {
        JsonNode? a = null;
        if (!await Guarded(async () => a = await Engine.Ask(call, fields))) { Here?.Fill(); return false; }
        if (a.Str("say") is { Length: > 0 } words) Say(words);
        if (a is JsonObject o && o["subs"] is JsonObject s) film.Found(s.Str("key"), s.Str("name"));
        Redraw();
        return true;
    }
    public async Task<bool> Unlocked(JsonNode who)
    {
        var box = new PasswordBox { Margin = new(0, 14, 0, 0) };
        AutomationProperties.SetName(box, "PIN");
        return Ask($"{who.Str("name")}'s PIN, to change the profile", "", box, "Go on", "Cancel") && await Guarded(() => Engine.Ask("tvPin", new { id = who["id"], pin = box.Password }));
    }
    /// <summary>Things to fill in. It stays open until they could be saved, or it's cancelled.</summary>
    public void Form(string title, string about, FrameworkElement field, string yes, Func<Task<bool>> save, Button? other = null, Func<Task<bool>>? instead = null)
    {
        var w = new Window { Title = "Nimbus TV", Owner = this, SizeToContent = SizeToContent.WidthAndHeight, ResizeMode = ResizeMode.NoResize, WindowStartupLocation = WindowStartupLocation.CenterOwner, ShowInTaskbar = false };
        async void Run(Func<Task<bool>> what)
        {
            w.IsEnabled = false;
            var done = await what();
            w.IsEnabled = true;
            if (done) w.Close();
        }
        var ok = new Button { Content = yes, MinWidth = 90, IsDefault = true, Margin = new(8, 0, 0, 0) };
        ok.Click += (_, _) => Run(save);
        if (other != null) other.Click += (_, _) => Run(instead!);
        var row = Look.Row(other, new Button { Content = "Cancel", MinWidth = 90, IsCancel = true, Margin = new(8, 0, 0, 0) }, ok).At(0, 22);
        row.HorizontalAlignment = HorizontalAlignment.Right;
        w.Content = Column(Text(title, 18, FontWeights.Bold, lines: 0), about == "" ? null : Text(about, 14, lines: 0).At(0, 8), field.At(0, 12), row).At(24, 20, 24, 20);
        ((FrameworkElement)w.Content).MaxWidth = 480;
        form = w;
        w.ShowDialog();
        form = null;
    }
    /// <summary>The one that's open, and what a problem is shown over.</summary>
    private Window? form;
    private readonly Button settings;

    private void Save(string saved)
    {
        if (demo || saved == "" || Keep.Write(saved) || toldKeep) return;
        toldKeep = true;
        Tell(new Problem("Windows couldn't keep your sign-in, so you'll need to sign in again next time.", "KEEP"));
    }

    private async Task Enter()
    {
        // Who's watching comes before the app, not after a glance at it.
        JsonNode? people = null;
        try { people = await Engine.Ask("tvProfiles"); } catch (Problem) { }
        Section(new() { ["call"] = "tvHome" });
        if (people.Is("ask")) Who(people); else { Stage("app"); Here?.Start(); }
        Refresh();
        Listen();
        often.Start();
    }
    /// <summary>Reads what's new in Telegram.</summary>
    public async void Refresh()
    {
        if (refreshing) return;
        refreshing = true;
        try
        {
            Save((await Engine.Ask("ready")).Str("saved"));
            await Engine.Ask("refresh");
        }
        catch (Problem p)
        {
            if (p.SignedOut) await Guarded(() => throw p);
            // Home says what's wrong while there's nothing to show.
            else if (Here is { HasSomething: true } && p.Code != "CANCELLED") Say(p.Message);
        }
        finally { refreshing = false; }
        Redraw();
    }
    /// <summary>Draws again whenever the engine knows something new.</summary>
    private void Listen()
    {
        if (listening) return;
        listening = true;
        new Thread(() =>
        {
            long seen = 0;
            while (true)
            {
                try
                {
                    var now = (long)Engine.Now("tvWait", new { seen })!;
                    if (now == seen) continue;
                    seen = now;
                }
                // Signed out: it starts again with the next account.
                catch (Problem) { seen = 0; Thread.Sleep(1000); }
                Dispatcher.InvokeAsync(Redraw);
                Thread.Sleep(250);
            }
        }) { IsBackground = true, Name = "News" }.Start();
    }
    private async void Redraw()
    {
        // Beside a film: that has news of its own, like subtitles that are found.
        film.Side?.Fill();
        if (!At("app") && !At("who")) return;
        try
        {
            var p = await Engine.Ask("tvProfiles");
            if (!At("app") && !At("who")) return;
            if (p.Is("ask")) { Who(p); return; }
            if (At("who")) Stage("app");
            if (p.All("list").FirstOrDefault(x => x.Str("id") == p.Str("active")) is { } mine)
            {
                (me.Content, me.ToolTip) = (Avatar(mine, 32), mine.Str("name"));
                AutomationProperties.SetName(me, mine.Str("name"));
                me.Tag = (p.All("list").Skip(1).Any(), mine.Is("kid"));
                kid = mine.Is("kid");
                Around(p);
            }
        }
        catch (Problem) { }
        Here?.Fill();
        await Together();
    }
    private void ShowMe()
    {
        var (several, kid) = me.Tag is (bool a, bool b) ? (a, b) : (false, false);
        var m = new ContextMenu { PlacementTarget = me, Placement = PlacementMode.Bottom };
        void Add(string words, Action act) { var i = new MenuItem { Header = words }; i.Click += (_, _) => act(); m.Items.Add(i); }
        if (several) Add("Switch profile", async () => { if (await Guarded(() => Engine.Ask("tvSwitch"))) Redraw(); });
        Add("Look for new videos", Refresh);
        // Kids can't change profiles or sign out.
        if (!kid) Add("Profiles…", () => Open(new() { ["call"] = "tvProfiles" }));
        if (!kid) Add("Sign out", async () => { if (Sure("Sign out of this computer?", "Your videos stay in Telegram.", "Sign out")) await SignOut(); });
        m.IsOpen = true;
    }
    private async Task SignOut()
    {
        film.Gone();
        Stage("loading");
        try { await Engine.Ask("signOut"); } catch (Problem) { }
        await SignedOut();
    }
    private async Task SignedOut()
    {
        film.Gone();
        Clear();
        Pictures.Forget();
        if (!demo) Keep.Clear();
        await Begin(null);
    }

    // ---- sign-in ---------------------------------------------------------------------------------

    private void ShowStep(Step s, string? hint = null)
    {
        step = s;
        var (title, about, field) = s switch
        {
            Step.Qr => ("Sign in with your phone", "In Telegram on your phone, open Settings, Devices, Link Desktop Device, and point it at this code.", ""),
            Step.Code => ("Enter the code", "Telegram sent a code to your Telegram app.", "Code"),
            Step.Password => ("Enter your password", "Your account has two-step verification." + (string.IsNullOrEmpty(hint) ? "" : $" Hint: {hint}"), "Telegram password"),
            _ => ("Sign in to Nimbus TV", "Your movies and shows, from your own Telegram. Use the phone number of your account.", "Phone number, like +1 555 0100"),
        };
        Opening.Turn(Words, Rest.IsOpen, () => (SignInTitle.Text, SignInText.Text) = (title, about));
        (Plain.Text, Secret.Password) = ("", "");
        scan++;
        static Visibility On(bool on) => on ? Visibility.Visible : Visibility.Collapsed;
        // What closes stays as it was.
        if (s == Step.Qr) CodeDots.Source = null;
        else
        {
            FieldLabel.Text = field;
            Plain.Visibility = On(s != Step.Password);
            Secret.Visibility = On(s == Step.Password);
            if (!busy) Next.Content = Sends;
        }
        Code.Open(s == Step.Qr);
        Typing.Open(s != Step.Qr);
        Other.Content = s switch { Step.Phone => "Use a QR code", Step.Qr => "Use a phone number", _ => "Use another number" };
        Stage("sign-in");
        Rest.Open(true, 460);
        if (s == Step.Password) Secret.Focus(); else if (s == Step.Qr) Other.Focus(); else Plain.Focus();
    }
    private string Sends => step == Step.Phone ? "Next" : "Sign in";
    private async Task Submit(string value)
    {
        if (busy || string.IsNullOrWhiteSpace(value)) return;
        busy = true;
        Typed.IsEnabled = Other.IsEnabled = false;
        Opening.Busy(Next, true);
        await Guarded(async () => NextStep(step switch
        {
            Step.Phone => await Engine.Ask("sendCode", new { phone = value }),
            Step.Code => await Engine.Ask("code", new { code = value }),
            _ => await Engine.Ask("password", new { password = value }),
        }));
        busy = false;
        Typed.IsEnabled = Other.IsEnabled = true;
        Opening.Busy(Next, false, Sends);
        if (At("sign-in")) (step == Step.Password ? (Control)Secret : Plain).Focus();
    }
    private void NextStep(JsonNode? a)
    {
        switch (a.Str("step"))
        {
            case "code": ShowStep(Step.Code); break;
            case "password": ShowStep(Step.Password, a.Str("hint")); break;
            default: Save(a.Str("saved")); _ = Enter(); break;
        }
    }
    /// <summary>Shows a code, and asks every few seconds whether it was scanned. Each code works for half a minute.</summary>
    private async Task Scan()
    {
        ShowStep(Step.Qr);
        var mine = scan;
        if (!await Guarded(async () =>
        {
            while (scan == mine)
            {
                JsonNode? a;
                try { a = await Engine.Ask("qr"); } catch (Problem) when (scan != mine) { return; }
                if (scan != mine) return;
                if (a.Str("step") != "qr") { NextStep(a); return; }
                CodeDots.Source = Dots([.. a.All("dots").Select(d => (string)d!)]);
                await Task.Delay(3000);
            }
        }) && scan == mine) ShowStep(Step.Phone);
    }
    internal static DrawingImage Dots(string[] rows)
    {
        var all = new GeometryGroup();
        for (var y = 0; y < rows.Length; y++)
            for (var x = 0; x < rows[y].Length; x++)
                if (rows[y][x] == '1') all.Children.Add(new RectangleGeometry(new Rect(x, y, 1, 1)));
        var image = new DrawingImage(new GeometryDrawing(Brushes.Black, null, all));
        image.Freeze();
        return image;
    }
    private async void OnNext(object sender, RoutedEventArgs e) => await Submit(step == Step.Password ? Secret.Password : Plain.Text);
    private async void OnFieldKey(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Enter) return;
        e.Handled = true;
        await Submit(step == Step.Password ? Secret.Password : Plain.Text);
    }
    private async void OnOther(object sender, RoutedEventArgs e) { if (step == Step.Phone) await Scan(); else ShowStep(Step.Phone); }

    // ---- who's watching --------------------------------------------------------------------------

    private void Who(JsonNode? p)
    {
        var all = p!["list"]!.ToJsonString();
        if (At("who") && all == faces) return;
        faces = all;
        Faces.Children.Clear();
        foreach (var x in p.All("list"))
        {
            var (id, name, pin) = (x.Str("id"), x.Str("name"), x.Is("pin"));
            var face = new Grid { Children = { Avatar(x, 128) } };
            if (x.Is("kid")) face.Children.Add(new Border { Background = Solid("#FFB020"), CornerRadius = new(9), Padding = new(8, 2, 8, 3), Margin = new(0, 0, 0, 8), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Bottom, Child = Text("KIDS", 11, FontWeights.Black, Brushes.Black) });
            var words = Look.Row(Text(name, 15, FontWeights.SemiBold), pin ? Look.Icon("lock", 13).At(6) : null).At(0, 12);
            words.HorizontalAlignment = HorizontalAlignment.Center;
            Faces.Children.Add(Look.Card(Column(face, words), name, async () =>
            {
                var digits = "";
                if (pin)
                {
                    var box = new PasswordBox { Margin = new(0, 14, 0, 0) };
                    AutomationProperties.SetName(box, "PIN");
                    if (!Ask($"{name}'s PIN", "", box, "Watch", "Cancel")) return;
                    digits = box.Password;
                }
                await Watch(id, digits);
            }).At(12, 0, 12, 16));
        }
        // It would go on counting for whoever is next.
        film.Gone();
        Stage("who");
        Dispatcher.InvokeAsync(() => (Faces.Children.Count > 0 ? Faces.Children[0] : null)?.Focus(), DispatcherPriority.Background);
    }
    private Task<bool> Watch(string id, string pin) => Guarded(async () =>
    {
        await Engine.Ask("tvProfile", new { id, pin });
        Stage("app");
        Clear();
        Section(new() { ["call"] = "tvHome" });
        Redraw();
    });

    // ---- going around ----------------------------------------------------------------------------

    /// <summary>What the buttons are on: the page, or the panel beside the film.</summary>
    public Page? Here => film.Side ?? pages.LastOrDefault();
    private void Clear() { pages.Clear(); Places.Children.Clear(); }
    /// <summary>One of the main places: nothing to go back to.</summary>
    private void Section(JsonObject to)
    {
        if (pages is [var only] && JsonNode.DeepEquals(only.Call["call"], to["call"]) && JsonNode.DeepEquals(only.Call["cat"], to["cat"]) && JsonNode.DeepEquals(only.Call["id"], to["id"])) { only.ToTop(); return; }
        Clear();
        Open(to.Copy()!.AsObject());
    }
    /// <summary>A title's picture goes on from its card to its page, and back.</summary>
    public sealed record Lifted(FrameworkElement Face, BitmapSource Picture, Rect From, bool Poster);
    private Lifted? lifted;
    /// <summary>A card is pressed that opens a title: its picture comes along.</summary>
    public void Lift(FrameworkElement face, bool poster)
    {
        Air.Land();
        lifted = film.Side == null && SystemParameters.ClientAreaAnimation && face is Panel { Children: [Border { Background: ImageBrush { ImageSource: BitmapSource b } }, ..] } && Flight.Place(face, Main) is Rect r ? new(face, b, r, poster) : null;
    }
    /// <summary>The page is there: a poster goes to its place on it, a wide picture turns into the large one.</summary>
    public void Lands(Page p)
    {
        if (p != Here || p.Card is not { } l || p.Goal is not { } to) return;
        if (l.Poster) to.Opacity = 0;
        Air.Go(l.Picture, l.From, () => Flight.Place(to, Main), l.Poster ? (14, 14) : (18, 0), false, () => to.Opacity = 1, l.Poster ? Melts.No : Melts.Into);
    }
    public void Open(JsonObject call)
    {
        if (film.Side != null) { film.OpenSide(call); return; }
        var p = new Page(this, call);
        if (lifted is { } l && p.Kind == "tvTitle") p.Card = l;
        lifted = null;
        if (Here is { } old) { old.Leave(); old.Visibility = Visibility.Collapsed; }
        pages.Add(p);
        Places.Children.Add(p);
        p.BeginAnimation(OpacityProperty, new System.Windows.Media.Animation.DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(160)));
        Arrived();
        p.Fill();
        // Worked out now, rather than one every few seconds.
        if (p.Kind == "tvSort") _ = Guarded(() => Engine.Ask("tvSortNow"));
    }
    public void Back()
    {
        if (At("film")) { if (film.Side != null) film.CloseSide(); else film.Close(); return; }
        if (!At("app") || pages.Count < 2) return;
        Air.Land();
        var card = Here!.Card;
        var from = card != null && Here.Goal is { } large ? Flight.Place(large, Main) : null;
        Places.Children.Remove(Here!);
        pages.RemoveAt(pages.Count - 1);
        Here!.Visibility = Visibility.Visible;
        Arrived();
        Here.Fill();
        // Where it was, with the keyboard at the card that was pressed.
        Here.Return();
        if (card == null || from is not Rect r) return;
        Here.UpdateLayout();
        if (Flight.Place(card.Face, Main) == null) return;
        card.Face.Opacity = 0;
        Air.Go(card.Picture, r, () => Flight.Place(card.Face, Main), card.Poster ? (14, 14) : (0, 18), false, () => card.Face.Opacity = 1, card.Poster ? Melts.No : Melts.OutOf);
    }
    private void Search()
    {
        if (Here is { Kind: "tvSearch" } p) p.Start(); else Open(new() { ["call"] = "tvSearch", ["query"] = "" });
    }
    private void Arrived()
    {
        var (root, here) = (pages[0].Call, Here!);
        // The lines under the places, in the bar and at the bottom.
        var was = links.Where(l => l.Button.Content is StackPanel p && p.Children[^1].Visibility == Visibility.Visible && l.Button.Opacity == 1).Select(l => l.Button).ToList();
        foreach (var (b, to) in links)
        {
            var on = JsonNode.DeepEquals(root["call"], to["call"]) && JsonNode.DeepEquals(root["cat"], to["cat"]) && here.Kind is not ("tvSearch" or "tvSettings");
            if (b.Content is DockPanel) { Lit(b, on); continue; }
            var inside = (StackPanel)b.Content;
            if (on && was.Count > 0 && !was.Contains(b) && was.FirstOrDefault(w => w.Parent == b.Parent) is { } from) { inside.Children[^1].Visibility = Visibility.Visible; Moves.Hop((FrameworkElement)((StackPanel)from.Content).Children[^1], (FrameworkElement)inside.Children[^1]); }
            inside.Children[^1].Visibility = on ? Visibility.Visible : Visibility.Hidden;
            b.Opacity = on ? 1 : 0.72;
        }
        foreach (var b in From.Children.OfType<Button>()) Lit(b, here.Kind == "tvSource" && (string?)here.Call["id"] == b.Tag as string);
        Named(here);
        Cover(here);
    }
    public void Named(Page p) { if (p.Beside) film.SideNamed(p.Title); else if (p == Here && !At("film")) Title = p.Title == "" ? Me.Name : p.Title; }
    /// <summary>The bar is clear over a big picture, and solid once that's scrolled away.</summary>
    public void Cover(Page p) { if (p == Here) Bar.Background = p.Under && p.Scrolled < 24 ? Slope("#CC0B0A10", "#000B0A10", 90) : Night; }

    /// <summary>A card was pressed: it plays, or its page opens.</summary>
    public void Chosen(JsonNode c)
    {
        if (c.Is("channel")) Channel(c.Str("id"));
        else if (c.Is("collection")) Open(new() { ["call"] = "tvCollection", ["id"] = c["id"].Copy() });
        else if (c.Str("play") is { Length: > 0 } key) Play(c.Str("id"), key, false);
        else if (c.Is("person")) Open(new() { ["call"] = "tvPerson", ["id"] = c["id"].Copy() });
        // Not in the library: what it's about, and nothing to play.
        else if (c["id"] == null) Ask(c.Str("name"), string.Join("\n\n", new[] { c.Str("sub"), c.Str("overview"), "It isn't in your library." }.Where(x => x != "")), null, "Close", null);
        else Open(new() { ["call"] = "tvTitle", ["id"] = c["id"].Copy() });
    }
    public async void Channel(string id) => await Guarded(async () => { var a = await Engine.Ask("tvChannelNext", new { id }); film.Open(a.Str("id"), a.Str("key"), true, id); });
    public void Play(string id, string key, bool start) => film.Open(id, key, start);
    public void Played()
    {
        // Out of the small window, the pages are as they were left.
        if (At("app")) { Redraw(); return; }
        Stage("app");
        if (Here is not { } p) return;
        Named(p);
        Redraw();
        Dispatcher.InvokeAsync(p.Start, DispatcherPriority.Background);
    }
}
