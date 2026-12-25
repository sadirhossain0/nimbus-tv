using System.Collections.ObjectModel;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Threading;
using static Nimbus.Look;

namespace Nimbus;

/// <summary>One part of a page, below the others. The same words make the same part, which then stays as it is.</summary>
public sealed record Part
{
    public string Id { get; }
    public string Words { get; }
    /// <summary>Only from JSON: plain text turns into it by itself, too.</summary>
    public Part(string id, JsonNode? data) => (Id, Words) = (id, data?.ToJsonString() ?? "null");
    public JsonNode? Data => JsonNode.Parse(Words);
    public string Kind => Id.Split(' ')[0];
}

/// <summary>Makes a part once it's scrolled to.</summary>
public sealed class Holder : ContentControl
{
    public Holder()
    {
        (Focusable, IsTabStop, HorizontalContentAlignment) = (false, false, HorizontalAlignment.Stretch);
        DataContextChanged += (_, _) =>
        {
            if (DataContext is not Part p || Application.Current.MainWindow is not MainWindow w) { Content = null; return; }
            var made = new Parts(w).Make(p);
            Content = made;
            if (w.Here is { Came: int n } page && p.Kind is not ("gap" or "wait"))
            {
                page.Came = n + 1;
                if (n is > 0 and < 7) Moves.Arrives(made, n - 1);
            }
        };
    }
}

/// <summary>What's on a page. The engine says what there is to show; only the parts that changed are made again, so nothing
/// jumps while the rest comes in.</summary>
public sealed class Page : DockPanel
{
    private const string Template = """
        <ControlTemplate xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" TargetType="ItemsControl">
            <ScrollViewer CanContentScroll="True" Focusable="False" VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled"><ItemsPresenter /></ScrollViewer>
        </ControlTemplate>
        """;
    private readonly MainWindow ui;
    private readonly ItemsControl list = new() { Focusable = false };
    private readonly ObservableCollection<Part> parts = [];
    private JsonNode? answer;
    private ScrollViewer? scroll;
    private int turn, across;
    private bool fresh = true;

    /// <summary>What the engine is asked for this page.</summary>
    public JsonObject Call { get; }
    public string Kind => Call.Str("call");
    /// <summary>Its picture goes up under the bar.</summary>
    public bool Under { get; private set; }
    public string Title { get; private set; } = "";
    public TextBox? Entry { get; }
    public bool HasSomething => parts.Any(p => p.Kind is not ("gap" or "wait"));
    public IReadOnlyList<Part> Shown => parts;
    /// <summary>In the narrow panel beside a film, which has its name and its edges.</summary>
    public bool Beside { get; init; }
    private bool Listed => Kind is "tvBrowse" or "tvSource" or "tvMyListPage";

    /// <summary>How many of its parts have come in. Null: nothing moves any more.</summary>
    public int? Came { get; set; } = 0;

    public Page(MainWindow ui, JsonObject call)
    {
        (this.ui, Call) = (ui, call);
        Under = Kind is "tvHome" or "tvTitle";
        VirtualizingPanel.SetIsVirtualizing(list, true);
        VirtualizingPanel.SetScrollUnit(list, ScrollUnit.Pixel);
        VirtualizingPanel.SetCacheLength(list, new(1));
        VirtualizingPanel.SetCacheLengthUnit(list, VirtualizationCacheLengthUnit.Page);
        list.Template = (ControlTemplate)XamlReader.Parse(Template);
        list.ItemsPanel = new(new FrameworkElementFactory(typeof(VirtualizingStackPanel)));
        list.ItemTemplate = new() { VisualTree = new(typeof(Holder)) };
        list.ItemsSource = parts;
        KeyboardNavigation.SetDirectionalNavigation(list, KeyboardNavigationMode.Contained);
        if (Kind is "tvSearch" or "tvFind")
        {
            Entry = new() { Text = Call.Str("query"), FontSize = 17, Padding = new(12, 8, 12, 9), MaxWidth = 720, Margin = new(24, 74, 24, 6) };
            AutomationProperties.SetName(Entry, Kind == "tvFind" ? "The movie's or show's name" : "Movies, shows, episodes, people, genres");
            var wait = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(180) };
            wait.Tick += (_, _) => { wait.Stop(); Call["query"] = Entry.Text; Fill(); };
            Entry.TextChanged += (_, _) => { wait.Stop(); wait.Start(); };
            // Down from here is the first thing found, wherever it is under the wide field.
            Entry.PreviewKeyDown += (_, e) => { if (e.Key == Key.Down && Find(this, "card 0") is { } f) { f.Focus(); e.Handled = true; } };
            SetDock(Entry, Dock.Top);
            Children.Add(Entry);
        }
        Children.Add(list);
        list.AddHandler(ScrollViewer.ScrollChangedEvent, new ScrollChangedEventHandler((_, e) =>
        {
            if (e.OriginalSource is not ScrollViewer s || s.TemplatedParent != list) return;
            scroll = s;
            ui.Cover(this);
        }));
        SizeChanged += (_, _) => { if (Listed && answer != null && Fit().N != across) Lay(); };
    }

    public double Scrolled => scroll?.VerticalOffset ?? 0;
    public void ToTop() => scroll?.ScrollToTop();
    public void Again(Action<JsonObject> change) { change(Call); Fill(); }

    /// <summary>Asks what's on this page now, and shows it.</summary>
    public async void Fill()
    {
        var mine = ++turn;
        if (fresh) _ = Waiting();
        async Task Waiting() { await Task.Delay(250); if (fresh && parts.Count == 0) parts.Add(new("wait", "null")); }
        JsonNode? a;
        try { a = await Engine.Ask(Kind, Call.Copy()); }
        catch (Problem p)
        {
            if (mine != turn) return;
            fresh = false;
            if (p.SignedOut) await ui.Guarded(() => throw p);
            else if (Beside) Show([new("plain-bad", new JsonObject { ["bad"] = p.Message })]);
            else Show([new("gap", "null"), new("failed", new JsonObject { ["text"] = p.Message })]);
            return;
        }
        if (mine != turn) return;
        var first = fresh;
        (fresh, answer) = (false, a);
        Title = a.Str("name") is { Length: > 0 } n ? n : Kind switch { "tvHome" => "Home", "tvSearch" => "Search", "tvSettings" => "Settings", "tvCollections" => "Collections", "tvUpcoming" => "New & coming up", "tvSort" => "Sort downloads", "tvAddPage" => "Add movies & shows", "tvChannels" => "Channels", "tvProfiles" => "Profiles", _ => "Nimbus TV" };
        ui.Named(this);
        Lay();
        ui.Cover(this);
        if (first) _ = Settled();
        async Task Settled() { await Task.Delay(600); Came = null; }
        // The keyboard or a remote starts at the first thing there is to do.
        if (first && Card != null) _ = Dispatcher.InvokeAsync(() => ui.Lands(this), DispatcherPriority.Loaded);
        if (first) _ = Dispatcher.InvokeAsync(Start, DispatcherPriority.Background);
    }
    private (int N, double Wide) Fit()
    {
        var room = Math.Max(300, ActualWidth - 96);
        var n = Math.Max(2, (int)((room + 20) / 276));
        return (n, Math.Floor((room - 20 * (n - 1)) / n));
    }
    private void Lay()
    {
        var all = new List<Part>();
        if (Kind == "tvHome") Under = answer?["hero"] is JsonObject;
        if (!Under && Entry == null && !Beside) all.Add(new("gap", "null"));
        if (!Listed) { all.AddRange(Parts.Of(Kind, answer).Where(p => !Beside || p.Kind != "big")); Show(all); return; }
        var head = answer.Copy()!.AsObject();
        head.Remove("cards");
        head["asked"] = Call.Copy();
        all.Add(new("head", head));
        var (n, wide) = Fit();
        across = n;
        var row = 0;
        foreach (var band in answer.All("cards").Chunk(n)) all.Add(new($"band {row++}", new JsonObject { ["wide"] = wide, ["cards"] = new JsonArray([.. band.Select(c => c.Copy())]) }));
        if (row == 0)
        {
            var none = answer.Num("filters") > 0 ? Parts.Nothing("filter", "Nothing fits these filters", "Take one off to see more.") : Parts.Nothing(Call.Str("cat") switch { "movies" => "movies", "series" => "shows", "anime" => "anime", _ => "list" }, answer?["empty"].Str("title") is { Length: > 0 } t ? t : "Nothing here", answer?["empty"].Str("text") ?? "");
            if (answer?["empty"].Str("add") is { Length: > 0 } add && !(answer.Num("filters") > 0)) none["add"] = add;
            all.Add(new("nothing", none));
        }
        Show(all);
    }
    private void Show(List<Part> all)
    {
        var had = Keyboard.FocusedElement is FrameworkElement { Tag: string t } x && IsAncestorOf(x) ? (x, t) : default((FrameworkElement, string)?);
        var i = 0;
        foreach (var p in all)
        {
            var at = -1;
            for (var n = i; n < parts.Count; n++) if (parts[n].Id == p.Id) { at = n; break; }
            if (at < 0) parts.Insert(i, p);
            else
            {
                if (at != i) parts.Move(at, i);
                if (parts[i] != p) parts[i] = p;
            }
            i++;
        }
        while (parts.Count > all.Count) parts.RemoveAt(parts.Count - 1);
        // Back to what the keyboard was at, if that was made anew. Once it's laid out, but before the next key: that would be undone.
        if (had is var (was, name)) Dispatcher.InvokeAsync(() => { if (!was.IsVisible || !IsAncestorOf(was)) Find(this, name)?.Focus(); }, DispatcherPriority.Loaded);
    }
    public static FrameworkElement? Find(DependencyObject at, string name)
    {
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(at); i++)
        {
            var c = VisualTreeHelper.GetChild(at, i);
            if (c is FrameworkElement { IsVisible: true, Focusable: true } f && f.Tag as string == name) return f;
            if (Find(c, name) is { } x) return x;
        }
        return null;
    }
    /// <summary>The card its picture came from.</summary>
    public MainWindow.Lifted? Card { get; set; }
    /// <summary>Where that goes on this page.</summary>
    public FrameworkElement? Goal => Card is { } c ? Seek(this, c.Poster ? "title poster" : "title back") : null;
    private static FrameworkElement? Seek(DependencyObject at, string name)
    {
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(at); i++)
        {
            var c = VisualTreeHelper.GetChild(at, i);
            if (c is FrameworkElement f && f.Tag as string == name) return f;
            if (Seek(c, name) is { } x) return x;
        }
        return null;
    }
    private (FrameworkElement? At, double Down) left;
    /// <summary>Another page comes over it.</summary>
    public void Leave() => left = (Keyboard.FocusedElement is FrameworkElement f && IsAncestorOf(f) ? f : null, Scrolled);
    /// <summary>It's on screen again: as it was.</summary>
    public void Return()
    {
        var (at, down) = left;
        left = default;
        Dispatcher.InvokeAsync(() =>
        {
            if (at is not { IsVisible: true } || !IsAncestorOf(at)) { Start(); return; }
            at.Focus();
            scroll?.ScrollToVerticalOffset(down);
        }, DispatcherPriority.Background);
    }
    public void Start()
    {
        if (!IsVisible || !Beside && !ui.At("app")) return;
        if (Entry != null) { Entry.Focus(); return; }
        if ((Find(this, "play") ?? Find(this, "card 0")) is { } f) { f.Focus(); return; }
        list.MoveFocus(new(FocusNavigationDirection.First));
    }
}

/// <summary>A line that goes sideways: with Shift and the wheel, a touchpad, the arrow keys, or the arrows at its ends.</summary>
public sealed class Sideways : Grid
{
    private sealed class Line : ScrollViewer
    {
        // The wheel moves the page, also over a row.
        protected override void OnMouseWheel(MouseWheelEventArgs e)
        {
            if (!Keyboard.Modifiers.HasFlag(ModifierKeys.Shift)) return;
            ScrollToHorizontalOffset(HorizontalOffset - e.Delta);
            e.Handled = true;
        }
    }
    public Sideways(FrameworkElement what)
    {
        var line = new Line { Content = what, HorizontalScrollBarVisibility = ScrollBarVisibility.Hidden, VerticalScrollBarVisibility = ScrollBarVisibility.Disabled, Focusable = false, PanningMode = PanningMode.HorizontalFirst };
        Children.Add(line);
        Button Arrow(string icon, HorizontalAlignment side, int way)
        {
            var b = Round(icon, way < 0 ? "Back" : "On", () => line.ScrollToHorizontalOffset(line.HorizontalOffset + way * line.ViewportWidth * 0.8), size: 44);
            (b.HorizontalAlignment, b.Focusable, b.Background, b.Margin, b.Visibility) = (side, false, Solid("#D917151F"), new(8), Visibility.Collapsed);
            Children.Add(b);
            return b;
        }
        var (back, on) = (Arrow("left", HorizontalAlignment.Left, -1), Arrow("right", HorizontalAlignment.Right, 1));
        void See()
        {
            back.Visibility = IsMouseOver && line.HorizontalOffset > 1 ? Visibility.Visible : Visibility.Collapsed;
            on.Visibility = IsMouseOver && line.HorizontalOffset < line.ScrollableWidth - 1 ? Visibility.Visible : Visibility.Collapsed;
        }
        MouseEnter += (_, _) => See();
        MouseLeave += (_, _) => See();
        line.ScrollChanged += (_, _) => See();
    }
}
