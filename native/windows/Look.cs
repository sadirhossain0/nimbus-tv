using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;

namespace Nimbus;

/// <summary>The look: dark, with Nimbus TV's own purple. Letters, icons and controls are Windows' own.</summary>
public static class Look
{
    public static readonly Brush Purple = Solid("#6F4EE0"), Dim = Solid("#C2FFFFFF"), Night = Solid("#FB0B0A10"), Chip = Solid("#1AFFFFFF"), Glass = Solid("#29FFFFFF");
    public static readonly Brush Warm = Slope("#8B5CFF", "#FF4D7D", 0);
    public static readonly FontFamily Icons = new("Segoe Fluent Icons, Segoe MDL2 Assets");

    public static Brush Solid(string c) { var b = (Brush)new BrushConverter().ConvertFromInvariantString(c)!; b.Freeze(); return b; }
    public static Brush Slope(string from, string to, double angle) { var b = new LinearGradientBrush((Color)ColorConverter.ConvertFromString(from), (Color)ColorConverter.ConvertFromString(to), angle); b.Freeze(); return b; }
    public static TextBlock Text(string text, double size = 14, FontWeight? weight = null, Brush? color = null, int lines = 1)
    {
        var t = new TextBlock { Text = text, FontSize = size, FontWeight = weight ?? FontWeights.Normal, Foreground = color ?? Brushes.White, TextTrimming = TextTrimming.CharacterEllipsis };
        if (lines == 1) return t;
        t.TextWrapping = TextWrapping.Wrap;
        t.LineHeight = size * 1.42;
        if (lines > 0) t.MaxHeight = Math.Ceiling(t.LineHeight * lines) + 1;
        return t;
    }
    public static TextBlock Icon(string name, double size = 18) => new() { Text = Glyph(name), FontFamily = Icons, FontSize = size, VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center };
    public static string Glyph(string name) => name switch
    {
        "go" => "\uE72A", "home" => "\uE80F", "movies" => "\uE8B2", "shows" => "\uE7F4", "anime" => "\uE734", "list" => "\uE8A4", "listadd" => "\uE710", "added" => "\uE73E", "search" => "\uE721", "settings" => "\uE713",
        "play" => "\uE768", "pause" => "\uE769", "back" => "\uE72B", "info" => "\uE946", "shuffle" => "\uE8B1", "again" => "\uE72C", "done" => "\uE73E", "trailer" => "\uE714", "menu" => "\uE712",
        "star" => "\uE735", "lock" => "\uE72E", "sort" => "\uE8F1", "filter" => "\uE71C", "less" => "\uEB9E", "more" => "\uEB9D", "next" => "\uE893", "subs" => "\uED1E", "sound" => "\uE767", "muted" => "\uE74F",
        "full" => "\uE740", "small" => "\uE8A7", "pin" => "\uE718", "pinned" => "\uE841", "unfull" => "\uE73F", "left" => "\uE76B", "right" => "\uE76C", "tracks" => "\uE8D6", "download" => "\uE896", "downloaded" => "\uE930", "downloading" => "\uE895", "close" => "\uE711", "together" => "\uE716", "share" => "\uE8F4", _ => "\uE946",
    };
    public static StackPanel Row(params UIElement?[] all) => Stack(Orientation.Horizontal, all);
    public static StackPanel Column(params UIElement?[] all) => Stack(Orientation.Vertical, all);
    private static StackPanel Stack(Orientation way, UIElement?[] all)
    {
        var p = new StackPanel { Orientation = way };
        foreach (var x in all) if (x != null) p.Children.Add(x);
        return p;
    }
    public static T At<T>(this T x, double left = 0, double top = 0, double right = 0, double bottom = 0) where T : FrameworkElement { x.Margin = new(left, top, right, bottom); return x; }
    /// <summary>The name a button is found by again after its part of the page was made anew.</summary>
    public static T Named<T>(this T x, string name) where T : FrameworkElement { x.Tag = name; return x; }

    private static Button Make(string style, object content, string words, Action act)
    {
        var b = new Button { Content = content, Style = (Style)Application.Current.Resources[style] };
        AutomationProperties.SetName(b, words);
        b.Click += (_, _) => act();
        return b;
    }
    /// <param name="small">In a line with other things.</param>
    public static Button Worded(string? icon, string words, bool main, Action act, bool small = false)
    {
        var ink = main ? Solid("#0B0A10") : Brushes.White;
        var l = Text(words, small ? 14 : main ? 16 : 15, FontWeights.Bold, ink);
        var i = icon == null ? null : Icon(icon, 16).At(0, 1, 10);
        if (i != null) i.Foreground = ink;
        var room = small ? new Thickness(15, 6, 15, 7) : new(20, 9, 22, 10);
        Button b = null!;
        if (main)
        {
            var (rolls, go) = Moves.Roll(words, c => Text(c, small ? 14 : 16, FontWeights.Bold, ink));
            b = Make("Bare", Row(i, rolls), words, act);
            b.Pointed(go);
        }
        else
        {
            b = Make("Bare", "", words, () => act());
            b.Content = Moves.Traced(b, Row(i, l), room);
            if (icon == "listadd") { var plus = Moves.Plus(b, i!, act); act = plus; }
        }
        (b.Background, b.Padding, b.VerticalAlignment, b.HorizontalAlignment) = (main ? Brushes.White : Glass, room, VerticalAlignment.Center, HorizontalAlignment.Left);
        return b;
    }
    public static Button Round(string icon, string tip, Action act, bool on = false, bool bare = false, double size = 40)
    {
        var b = Make("Pill", Icon(icon, size * 0.44), tip.Split(" (")[0], act);
        (b.Width, b.Height, b.ToolTip, b.VerticalAlignment) = (size, size, tip, VerticalAlignment.Center);
        b.Background = on ? Purple : bare ? Brushes.Transparent : Glass;
        return b;
    }
    public static Button Chipped(string words, Action act, bool on = false)
    {
        var b = Make("Pill", Text(words, 14, FontWeights.SemiBold), words, act);
        (b.Background, b.Padding, b.Height, b.VerticalAlignment, b.Margin) = (on ? Purple : Chip, new(15, 0, 15, 1), 34, VerticalAlignment.Center, new(0, 0, 8, 8));
        if (on) AutomationProperties.SetItemStatus(b, "Chosen");
        return b;
    }
    public static Button Bare(object content, string words, Action act) => Make("Bare", content, words, act);
    /// <summary>Grows a little under the mouse, or when the keyboard is at it.</summary>
    public static Button Card(object content, string words, Action act)
    {
        var b = Make("Card", content, words, act);
        Moves.Lift(b);
        return b;
    }
    /// <summary>How far they are, at the bottom of a card.</summary>
    public static Grid Far(double of)
    {
        var g = new Grid { Height = 4, VerticalAlignment = VerticalAlignment.Bottom, Background = Solid("#3DFFFFFF") };
        g.ColumnDefinitions.Add(new() { Width = new(Math.Clamp(of, 0, 1), GridUnitType.Star) });
        g.ColumnDefinitions.Add(new() { Width = new(1 - Math.Clamp(of, 0, 1), GridUnitType.Star) });
        g.Children.Add(new Border { Background = Warm });
        return g;
    }
    private static readonly (string A, string B)[] Coats = [("#7C5CFF", "#3D2BD1"), ("#FF6B8B", "#C3245A"), ("#35D0A5", "#0F8A6C"), ("#FFC44D", "#E08A00"), ("#4DB8FF", "#1866C9"), ("#FF8A4D", "#D0461B"), ("#B4E05A", "#5E9B1A"), ("#D77CFF", "#8A2CC4")];
    public static Border Avatar(JsonNode who, double size)
    {
        var n = (int)(who.Num("picture") ?? 0) & 7;
        return new() { Width = size, Height = size, CornerRadius = new(size * 0.2), Background = Slope(Coats[n].A, Coats[n].B, 45), Child = new TextBlock { Text = Letter(who.Str("name")), FontSize = size * 0.42, FontWeight = FontWeights.ExtraBold, Foreground = n is 2 or 3 or 6 ? Solid("#CC000000") : Brushes.White, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center } };
    }
    public static string Letter(string name) => name.Trim() is { Length: > 0 } n ? System.Globalization.StringInfo.GetNextTextElement(n).ToUpperInvariant() : "?";

    // ---- what the engine answers -----------------------------------------------------------------

    public static string Str(this JsonNode? n, string key) => n is JsonObject o && o[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : "";
    public static bool Is(this JsonNode? n, string key) => n is JsonObject o && o[key] is JsonValue v && v.TryGetValue<bool>(out var b) && b;
    public static double? Num(this JsonNode? n, string key) => n is JsonObject o && o[key] is JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.Number ? double.Parse(v.ToJsonString(), System.Globalization.CultureInfo.InvariantCulture) : null;
    public static IEnumerable<JsonNode> All(this JsonNode? n, string key) => (n is JsonObject o ? o[key] as JsonArray : null)?.Where(x => x != null).Select(x => x!) ?? [];
    public static JsonNode? Copy(this JsonNode? n) => n?.DeepClone();
}

/// <summary>Pictures: read as big as they're shown, away from the thread that draws, and the last few hundred kept.</summary>
public static class Pictures
{
    private const int Kept = 300;
    private static readonly Dictionary<string, BitmapSource> seen = [];
    private static readonly Queue<string> order = [];
    public static void Forget() { seen.Clear(); order.Clear(); }

    /// <summary>A colour of its own for each title without a picture.</summary>
    private static Brush Field(string name)
    {
        var hue = 0;
        foreach (var c in name) hue = unchecked(hue * 31 + c);
        hue = (int)(Math.Abs((long)hue) % 360);
        Color At(int h, double s, double l)
        {
            var a = s * Math.Min(l, 1 - l);
            double k(double n) => (n + (h % 360) / 30.0) % 12;
            byte f(double n) => (byte)(255 * (l - a * Math.Max(-1, Math.Min(Math.Min(k(n) - 3, 9 - k(n)), 1))));
            return Color.FromRgb(f(0), f(8), f(4));
        }
        var b = new LinearGradientBrush([new(At(hue + 40, 0.7, 0.32), 0), new(At(hue, 0.55, 0.2), 0.5), new(At(hue + 300, 0.45, 0.09), 1)], new(0, 0), new(1, 1));
        b.Freeze();
        return b;
    }
    /// <summary>Fills this with the first of the pictures there is.</summary>
    public static async void Put(Border on, JsonNode? from, string name, double wide)
    {
        var sharp = (int)Math.Ceiling(wide * (Application.Current.MainWindow is Window w ? VisualTreeHelper.GetDpi(w).DpiScaleX : 1));
        var plain = on.Background = Field(name);
        var clock = System.Diagnostics.Stopwatch.StartNew();
        if (from is not JsonArray { Count: > 0 } all) return;
        // The internet may have been away for a moment: it's asked for again after 5, 20 and 80 seconds, if it's still there to be seen.
        for (var wait = 5; ; wait *= 4)
        {
            var p = await Get(all, sharp);
            if (!ReferenceEquals(on.Background, plain)) return;
            if (p != null)
            {
                on.Background = new ImageBrush(p) { Stretch = Stretch.UniformToFill };
                // One that took a moment comes up over its colour.
                if (on.Child == null && clock.ElapsedMilliseconds > 60) Moves.Fades(on, plain);
                return;
            }
            if (wait > 80) return;
            await Task.Delay(TimeSpan.FromSeconds(wait));
            if (!on.IsLoaded) return;
        }
    }
    /// <summary>The first of the pictures there is, this wide (0: as it is); null when there's none.</summary>
    public static async Task<BitmapSource?> Get(JsonArray all, int sharp)
    {
        var key = $"{sharp} {all.ToJsonString()}";
        if (!seen.TryGetValue(key, out var p))
        {
            try
            {
                if ((string?)await Engine.Ask("tvPicture", new { pictures = all.Copy() }) is not string at) return null;
                p = await Task.Run(() =>
                {
                    var b = new BitmapImage();
                    b.BeginInit();
                    (b.CacheOption, b.CreateOptions, b.DecodePixelWidth, b.UriSource) = (BitmapCacheOption.OnLoad, BitmapCreateOptions.IgnoreColorProfile, sharp, new Uri(at));
                    b.EndInit();
                    b.Freeze();
                    return (BitmapSource)b;
                });
            }
            // It keeps its colour.
            catch (Exception e) when (e is Problem or System.IO.IOException or NotSupportedException or System.IO.FileFormatException or ArgumentException or InvalidOperationException or System.Runtime.InteropServices.COMException) { return null; }
            if (seen.TryAdd(key, p)) order.Enqueue(key);
            while (order.Count > Kept) seen.Remove(order.Dequeue());
        }
        return p;
    }
}
