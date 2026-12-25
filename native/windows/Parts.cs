using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using static Nimbus.Look;

namespace Nimbus;

/// <summary>Makes each part of a page.</summary>
public sealed partial class Parts(MainWindow ui)
{
    public static JsonObject Nothing(string icon, string title, string text) => new() { ["icon"] = icon, ["title"] = title, ["text"] = text };
    private static JsonObject To(string call, string field, JsonNode? of) => new() { ["call"] = call, [field] = of.Copy() };

    /// <summary>What a page is made of, from top to bottom.</summary>
    public static IEnumerable<Part> Of(string kind, JsonNode? a)
    {
        List<Part> all = [];
        void Add(string id, JsonNode? data) => all.Add(new(id, data));
        void Titled(string name, string id, IEnumerable<JsonNode> what) { var l = what.Select(x => x.Copy()).ToArray(); if (l.Length > 0) { Add($"title {name}", name); Add(id, new JsonArray(l)); } }
        void Row(string id, string title, string style, IEnumerable<JsonNode> cards) { var l = cards.Select(x => x.Copy()).ToArray(); if (l.Length > 0) Add($"row {id}", new JsonObject { ["title"] = title, ["style"] = style, ["cards"] = new JsonArray(l) }); }
        switch (kind)
        {
            case "tvHome":
                switch (a.Str("state"))
                {
                    case "loading": return [new("wait", "null")];
                    case "failed": return [new("failed", a!["trouble"])];
                    case "empty":
                        var none = Nothing("movies", "Your library is empty", "Movies and shows you add to Nimbus TV on any of your devices show up here.");
                        if (!a.Is("kid")) none["add"] = "Add movies & shows";
                        return [new("nothing", none), .. OfPlain(a!)];
                }
                if (a!["hero"] is JsonObject h) Add("hero", h);
                if (a.All("pills").Skip(1).Any()) Add("pills", new JsonObject { ["on"] = a!["pill"].Copy(), ["list"] = a["pills"].Copy() });
                if (a.Str("away") is { Length: > 0 } away) Add("words", away);
                if (a.Str("toSort") is { Length: > 0 } s) Add("note", new JsonObject { ["text"] = s, ["to"] = new JsonObject { ["call"] = "tvSort" } });
                foreach (var r in a.All("rows")) Add($"row {r.Str("id")}", r);
                break;
            case "tvTitle":
                var top = a.Copy()!.AsObject();
                foreach (var k in new[] { "episodes", "season", "seasons", "cast", "more", "collection", "file" }) top.Remove(k);
                Add("top", top);
                if (a.All("seasons").Skip(1).Any()) Add("seasons", new JsonObject { ["season"] = a!["season"].Copy(), ["seasons"] = a["seasons"].Copy() });
                foreach (var e in a.All("episodes")) { var x = e.Copy()!; x["of"] = a!["id"].Copy(); Add($"episode {e.Str("key")}", x); }
                if (a!["collection"] is JsonObject c) Row("collection", $"{c.Str("name")} · {c.Str("count")}", "posters", c.All("films"));
                Titled("Cast & crew", "people", a.All("cast"));
                Row("more", "More like this", "wide", a.All("more"));
                if (a.Str("file") is { Length: > 0 } f) { Add("title File", "File"); Add("words", f); }
                break;
            case "tvSearch":
                Titled("Searched lately", "chips recent", a.All("recent"));
                Titled("Genres", "chips genres", a.All("genres"));
                Titled("Movies & shows", "cards titles", a.All("titles"));
                Titled("Episodes", "cards episodes", a.All("episodes"));
                Titled("People", "people", a.All("people"));
                if (all.Count == 0) Add("nothing", Nothing("search", "Nothing found", "Try fewer words, or the name of someone in it."));
                break;
            case "tvPerson":
                Add("about", new JsonObject { ["name"] = a!["name"].Copy(), ["facts"] = a["facts"].Copy(), ["bio"] = a["bio"].Copy(), ["pictures"] = a["pictures"].Copy() });
                Titled("In your library", "cards mine", a.All("mine"));
                Row("others", "Also known for", "posters", a.All("others").Select(o => { var x = o.Copy()!; x["pictures"] = new JsonArray(); return x; }));
                break;
            case "tvCollections":
                Add("big", "Collections");
                Add("cards", new JsonArray([.. a.All("collections").Select(o => { var x = o.Copy()!; x["collection"] = true; return x; })]));
                break;
            case "tvCollection":
                Add("big", a!["name"]);
                if (a.Str("overview") is { Length: > 0 } o) Add("words", o);
                Row("films", a.Str("count"), "posters", a.All("films"));
                break;
            case "tvUpcoming":
                Add("big", "New & coming up");
                foreach (var p in a.All("parts")) Titled(p.Str("title"), $"cards {p.Str("title")}", p.All("cards"));
                if (all.Count == 1) Add("nothing", Nothing("shows", "Nothing yet", a.Str("empty")));
                break;
            case "tvSettings": Add("big", "Settings"); Add("settings", a); break;
            default: return OfMore(kind, a);
        }
        return all;
    }

    public FrameworkElement Make(Part p)
    {
        var a = p.Data;
        return p.Kind switch
        {
            "gap" => new Border { Height = 68 },
            "wait" => new ProgressBar { IsIndeterminate = true, Width = 180, Margin = new(0, 280, 0, 0) },
            "failed" => Failed(a),
            "nothing" => Empty(a),
            "hero" => Hero(a),
            "note" => Note(a),
            "row" => Row(a),
            "title" => Text((string?)a ?? "", 20, FontWeights.ExtraBold).At(48, 20, 48, 10),
            "big" => Text((string?)a ?? "", 34, FontWeights.Black).At(48, 10, 48, 4),
            "words" => Wide(Text((string?)a ?? "", 14, color: Dim, lines: 0)).At(48, 4, 48, 8),
            "cards" => Cards(a),
            "chips" => Chips(a),
            "people" => People(a),
            "about" => About(a),
            "head" => Head(a),
            "band" => Band(a),
            "top" => Top(a),
            "seasons" => Seasons(a),
            "pills" => Pills(a),
            "episode" => Episode(a),
            "settings" => Settings(a),
            _ => MakeMore(p),
        };
    }
    private static T Wide<T>(T x, double most = 900) where T : FrameworkElement { (x.MaxWidth, x.HorizontalAlignment) = (most, HorizontalAlignment.Left); return x; }

    private StackPanel Empty(JsonNode? a)
    {
        var icon = Icon(a.Str("icon"), 56);
        icon.Foreground = Dim;
        var about = Text(a.Str("text"), 15, color: Dim, lines: 0).At(24, 8, 24);
        (about.MaxWidth, about.TextAlignment) = (520, TextAlignment.Center);
        var title = Text(a.Str("title"), 20, FontWeights.ExtraBold).At(0, 14);
        title.HorizontalAlignment = HorizontalAlignment.Center;
        var all = Column(icon, title, about).At(0, 140);
        if (a.Str("add") is not { Length: > 0 } add) return all;
        var b = Worded(null, add, true, () => ui.Open(new() { ["call"] = "tvAddPage" })).At(0, 18).Named("add");
        b.HorizontalAlignment = HorizontalAlignment.Center;
        all.Children.Add(b);
        return all;
    }
    private StackPanel Failed(JsonNode? a)
    {
        var e = Empty(Nothing("info", "That didn't work", a.Str("text")));
        var b = Worded("again", "Try again", false, () => { ui.Refresh(); ui.Here?.Fill(); }).At(0, 18);
        b.HorizontalAlignment = HorizontalAlignment.Center;
        e.Children.Add(b);
        return e;
    }
    private static string Saved(JsonNode d) => d.Str("state") switch { "done" => "downloaded", "busy" => "downloading", _ => "download" };
    private Button Note(JsonNode? a)
    {
        var b = Worded("sort", a.Str("text"), false, () => ui.Open(a!["to"].Copy()!.AsObject()));
        // Its line around it holds the words: the arrow goes after them.
        if (b.Content is Grid g && g.Children[0] is StackPanel line) { var (arrow, go) = Moves.Relay(15); line.Children.Add(((FrameworkElement)arrow).At(12, 1)); b.Pointed(go); }
        return b.At(48, 12).Named("note");
    }

    // ---- cards -----------------------------------------------------------------------------------

    /// <summary>What's on a card: its picture, name and how far it is.</summary>
    public static Grid Face(JsonNode c, double wide, bool tall = false)
    {
        var poster = tall && c.Str("poster") != "";
        var g = new Grid { Width = wide, Height = Math.Round(tall ? wide * 1.5 : wide * 9 / 16), Clip = null };
        var round = tall ? 14.0 : 18.0;
        g.Clip = new RectangleGeometry(new(0, 0, g.Width, g.Height), round, round);
        var picture = new Border();
        Pictures.Put(picture, poster ? new JsonArray(c.Str("poster")) : c["pictures"], c.Str("name"), wide);
        g.Children.Add(picture);
        // A poster has its name on it already.
        if (!poster)
        {
            var words = Column(Text(c.Str("name"), 16, FontWeights.ExtraBold), c.Str("sub") == "" ? null : Text(c.Str("sub"), 12.5, color: Dim));
            words.VerticalAlignment = VerticalAlignment.Bottom;
            g.Children.Add(new Border { Background = Slope("#00000000", "#DB000000", 90), Child = words.At(12, 0, 12, 11), Margin = new(0, g.Height * 0.35, 0, 0) });
        }
        if (c.Str("badge") is { Length: > 0 } b) g.Children.Add(new Border { Background = Solid("#FFB020"), CornerRadius = new(9), Padding = new(7, 1, 7, 2), Margin = new(9), HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top, Child = Text(b, 11, FontWeights.Black, Brushes.Black) });
        if (c.Is("watched")) g.Children.Add(Tick());
        if (c.Num("progress") is double p) g.Children.Add(Far(p));
        return g;
    }
    private static Border Tick() => new() { Width = 22, Height = 22, CornerRadius = new(11), Background = Brushes.White, Margin = new(8), HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top, ToolTip = "Watched", Child = Tinted(Icon("done", 11), Brushes.Black) };
    private static TextBlock Tinted(TextBlock t, Brush b) { t.Foreground = b; return t; }

    private Button Card(JsonNode c, double wide, bool tall, int n)
    {
        var face = Face(c, wide, tall);
        var opens = c.Str("id") != "" && c.Str("play") == "" && !c.Is("channel") && !c.Is("collection") && !c.Is("person");
        var b = Look.Card(face, string.Join(", ", new[] { c.Str("name"), c.Str("sub") }.Where(x => x != "")), () => { if (opens) ui.Lift(face, tall && c.Str("poster") != ""); ui.Chosen(c); });
        if (c.Str("id") != "" && !c.Is("channel") && !c.Is("collection") && !c.Is("person"))
        {
            // Filled when it's asked for: there are many cards.
            b.ContextMenu = new();
            b.ContextMenuOpening += (_, _) => Fill(b.ContextMenu,
                ("Open", () => ui.Open(To("tvTitle", "id", c["id"]))),
                ("Add to My List", () => ui.Act("tvMyList", new { id = c["id"], on = true })),
                (c.Str("play") == "" ? "" : "Take off Continue watching", () => ui.Act("tvHide", new { id = c["id"], on = true })));
        }
        return b.Named($"card {n}");
    }
    private static ContextMenu Menu(params (string Words, Action Act)[] all) => Fill(new(), all);
    private static ContextMenu Fill(ContextMenu m, params (string Words, Action Act)[] all)
    {
        m.Items.Clear();
        foreach (var (words, act) in all) if (words != "") m.Items.Add(Item(words, act));
        return m;
    }
    private static MenuItem Item(string words, Action? act = null) { var i = new MenuItem { Header = words.Replace("_", "__") }; if (act != null) i.Click += (_, _) => act(); return i; }

    private FrameworkElement Row(JsonNode? r)
    {
        var line = new StackPanel { Orientation = Orientation.Horizontal, Margin = new(48, 8, 32, 14) };
        var (style, n) = (r.Str("style"), 0);
        var tall = style is "posters" or "numbers";
        var wide = tall ? 168 : 256;
        foreach (var c in r.All("cards"))
        {
            var b = Card(c, wide, tall, n);
            if (style == "numbers")
            {
                // The place in the list, large and half behind the poster.
                var big = new TextBlock { Text = $"{n + 1}", FontSize = 132, FontWeight = FontWeights.Black, Foreground = Solid("#38FFFFFF"), VerticalAlignment = VerticalAlignment.Bottom, Margin = new(0, 0, -20, -26) };
                line.Children.Add(big);
            }
            b.Margin = new(0, 0, 16, 0);
            line.Children.Add(b);
            n++;
        }
        if (style == "channels") line.Children.Add(Worded("settings", "Edit channels", false, () => ui.Open(new() { ["call"] = "tvChannels" })).Named("channels"));
        if (r!["more"].Num("count") is double all)
        {
            var words = Text($"See all\n{all}", 18, FontWeights.ExtraBold, lines: 0);
            (words.TextAlignment, words.VerticalAlignment) = (TextAlignment.Center, VerticalAlignment.Center);
            var to = r["more"].Str("source") is { Length: > 0 } s ? To("tvSource", "id", s) : To("tvBrowse", "cat", r["more"]!["browse"]);
            var (arrow, go) = Moves.Relay(22);
            var both = Column(words, ((FrameworkElement)arrow).At(0, 8));
            both.VerticalAlignment = VerticalAlignment.Center;
            var seeAll = Look.Card(new Border { Width = 168, Height = tall ? 252 : 144, CornerRadius = new(18), Background = Solid("#1D1A27"), Child = both }, $"See all {all}", () => ui.Open(to));
            seeAll.Pointed(go);
            line.Children.Add(seeAll);
        }
        return Column(Text(r.Str("title"), 20, FontWeights.ExtraBold).At(48, 14, 48), new Sideways(line));
    }
    private WrapPanel Cards(JsonNode? a)
    {
        var w = new WrapPanel { Margin = new(48, 4, 34, 4) };
        var n = 0;
        foreach (var c in (a as JsonArray)?.OfType<JsonNode>() ?? []) { var b = Card(c, 256, false, n++); b.Margin = new(0, 0, 14, 14); w.Children.Add(b); }
        return w;
    }
    private StackPanel Band(JsonNode? a)
    {
        var p = new StackPanel { Orientation = Orientation.Horizontal, Margin = new(48, 10, 20, 10) };
        var n = 0;
        foreach (var c in a.All("cards")) { var b = Card(c, a.Num("wide") ?? 256, false, n++); b.Margin = new(0, 0, 20, 0); p.Children.Add(b); }
        return p;
    }
    private WrapPanel Chips(JsonNode? a)
    {
        var w = new WrapPanel { Margin = new(48, 2, 40, 0) };
        foreach (var c in (a as JsonArray)?.OfType<JsonNode>() ?? []) { var words = (string?)c ?? ""; w.Children.Add(Chipped(words, () => { if (ui.Here?.Entry is TextBox e) { e.Text = words; e.CaretIndex = words.Length; e.Focus(); } })); }
        return w;
    }
    private Sideways People(JsonNode? a)
    {
        var line = new StackPanel { Orientation = Orientation.Horizontal, Margin = new(40, 4, 40, 4) };
        foreach (var c in (a as JsonArray)?.OfType<JsonNode>() ?? [])
        {
            var face = new Border { Width = 96, Height = 96, CornerRadius = new(48), Background = Solid("#2A2636"), HorizontalAlignment = HorizontalAlignment.Center };
            if (c.All("pictures").Any()) Pictures.Put(face, c["pictures"], c.Str("name"), 96);
            else face.Child = new TextBlock { Text = Letter(c.Str("name")), FontSize = 32, FontWeight = FontWeights.Bold, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            var (name, sub) = (Text(c.Str("name"), 13, FontWeights.Bold).At(0, 8), Text(c.Str("sub"), 12.5, color: Dim));
            (name.TextAlignment, sub.TextAlignment) = (TextAlignment.Center, TextAlignment.Center);
            var (pen, go) = Moves.Pen();
            var all = Column(face, name, pen, sub);
            all.Width = 116;
            var b = Bare(all, $"{c.Str("name")}, {c.Str("sub")}", () => ui.Open(To("tvPerson", "id", c["id"]))).Named($"person {c["id"]}");
            b.Padding = new(8);
            b.Pointed(go);
            line.Children.Add(b);
        }
        return new(line);
    }

    // ---- large parts -------------------------------------------------------------------------------

    private Grid Hero(JsonNode? h)
    {
        var g = new Grid { Height = Math.Clamp(ui.ActualHeight * 0.62, 380, 640) };
        var picture = new Border();
        Pictures.Put(picture, h!["pictures"], h.Str("name"), ui.Room);
        g.Children.Add(picture);
        Shade(g);
        var name = h.Str("name");
        var id = h["id"];
        var act = Look.Row(
            Worded("play", h["play"].Str("label") is { Length: > 0 } l ? l : "Play", true, () => ui.Play(h.Str("id"), h["play"].Str("key"), h["play"].Is("start"))).Named("play"),
            Worded("info", "More info", false, () => ui.Open(To("tvTitle", "id", id))).At(12).Named("info")).At(0, 18);
        var words = Column(Text(h.Str("kicker"), 13, FontWeights.ExtraBold, Solid("#D9C7FF")), Text(name, name.Length > 24 ? 34 : 52, FontWeights.Black, lines: 0), Text(h.Str("line"), 15, FontWeights.SemiBold, Dim).At(0, 4, 0, 6), h.Str("overview") is { Length: > 0 } o ? Wide(Text(o, 15, lines: 3), 620) : null, act).At(48, 0, 48, 24);
        words.VerticalAlignment = VerticalAlignment.Bottom;
        g.Children.Add(words);
        return g;
    }
    private static void Shade(Grid g)
    {
        g.Children.Add(new Border { Background = Slope("#EB0B0A10", "#000B0A10", 0) });
        g.Children.Add(new Border { Background = new LinearGradientBrush([new(Color.FromArgb(0, 11, 10, 16), 0.4), new(Color.FromRgb(11, 10, 16), 1)], 90) });
    }
    private static FrameworkElement About(JsonNode? a)
    {
        var words = Column(Text(a.Str("name"), 44, FontWeights.Black, lines: 2), Text(a.Str("facts"), 15, FontWeights.SemiBold, Dim).At(0, 4, 0, 8), Wide(Text(a.Str("bio"), 15, lines: 7), 760));
        words.VerticalAlignment = VerticalAlignment.Center;
        var d = new DockPanel { Margin = new(48, 18, 48, 8) };
        if (a.All("pictures").Any())
        {
            var f = new Border { Width = 180, Height = 240, CornerRadius = new(14), Margin = new(0, 0, 28, 0), VerticalAlignment = VerticalAlignment.Top };
            Pictures.Put(f, a!["pictures"], a.Str("name"), 180);
            d.Children.Add(f);
        }
        d.Children.Add(words);
        return d;
    }
    private static Border Tag(string words) => new() { BorderBrush = Solid("#66FFFFFF"), BorderThickness = new(1), CornerRadius = new(5), Padding = new(6, 0, 6, 1), Margin = new(8, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center, Child = Text(words, 12, FontWeights.Bold) };

    private Grid Top(JsonNode? t)
    {
        var g = new Grid { MinHeight = 440 };
        var picture = new Border();
        Pictures.Put(picture, t!["pictures"], t.Str("name"), ui.Room);
        g.Children.Add(picture.Named("title back"));
        g.Children.Add(new Border { Background = Solid("#660B0A10") });
        Shade(g);
        var id = t["id"];
        var name = t.Str("name");
        var facts = Look.Row();
        if (t.Str("rating") is { Length: > 0 } r) { facts.Children.Add(Icon("star", 13).At(0, 0, 5)); facts.Children.Add(Text(r, 15, FontWeights.SemiBold).At(0, 0, 10)); }
        facts.Children.Add(Text(string.Join(" · ", t.All("facts").Select(x => (string?)x)), 15, FontWeights.SemiBold, Dim));
        foreach (var x in t.All("badges")) facts.Children.Add(Tag((string?)x ?? ""));
        if (t.Is("subtitles")) facts.Children.Add(Tag("CC"));
        var words = Column(Text(name, name.Length > 24 ? 34 : 52, FontWeights.Black, lines: 0), facts.At(0, 6, 0, 8));
        words.VerticalAlignment = VerticalAlignment.Bottom;
        if (t.Str("overview") is { Length: > 0 } o) words.Children.Add(Wide(Text(o, 15, lines: 4), 760));
        foreach (var c in t.All("crew")) words.Children.Add(Text($"{c.Str("label")}: {string.Join(", ", c.All("people").Select(p => p.Str("name")))}", 13, color: Dim).At(0, 6));
        foreach (var k in new[] { "next", "airing", "missing" }) if (t.Str(k) is { Length: > 0 } x) words.Children.Add(Text(x, 14, FontWeights.SemiBold).At(0, 6));
        if (t["left"].Str("text") is { Length: > 0 } left)
        {
            var bar = new Border { Width = 180, Height = 4, CornerRadius = new(2), ClipToBounds = true, Child = Far(t["left"].Num("progress") ?? 0), VerticalAlignment = VerticalAlignment.Center };
            words.Children.Add(Look.Row(bar, Text(left, 13, color: Dim).At(10)).At(0, 10));
        }
        var act = new WrapPanel { Margin = new(0, 14, 0, 0) };
        void Add(Button b) { b.Margin = new(0, 0, 10, 6); act.Children.Add(b); }
        if (t["play"] is JsonObject play) Add(Worded("play", play.Str("label") is { Length: > 0 } l ? l : "Play", true, () => ui.Play(t.Str("id"), play.Str("key"), play.Is("start"))).Named("play"));
        if (t.Str("startOver") is { Length: > 0 } again) Add(Worded("again", "Start over", false, () => ui.Play(t.Str("id"), again, true)).Named("again"));
        if (t.Is("shuffle")) Add(Round("shuffle", "Shuffle", async () => await ui.Guarded(async () => { var x = await Engine.Ask("tvShuffle", new { id }); ui.Play(x.Str("id"), x.Str("key"), true); })).Named("shuffle"));
        var mine = t.Is("myList");
        Add(Round(mine ? "added" : "listadd", mine ? "Take off My List" : "Add to My List", () => ui.Act("tvMyList", new { id, on = !mine }), mine).Named("my list"));
        if (t["watched"].All("keys").Any()) { var w = t["watched"]!; Add(Round("done", w.Str("label"), () => ui.Act("tvMark", new { id, keys = w["keys"], on = !w.Is("on") }), w.Is("on")).Named("watched")); }
        if (t["download"] is JsonObject d) { var b = Worded(Saved(d), d.Str("words"), false, () => Do(d)); (b.ToolTip, b.Background) = (d.Str("tip"), d.Str("state") == "done" ? Purple : b.Background); Moves.Sent(b, $"{id} {t["season"]}", d.Str("state")); Add(b.Named("download")); }
        if (t["trailer"].Str("url") is { Length: > 0 } url && Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme == "https") Add(Round("trailer", "Watch the trailer", () => System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(url) { UseShellExecute = true })?.Dispose()).Named("trailer"));
        Button more = null!;
        more = Round("menu", "More", () => { var m = More(t); (m.PlacementTarget, m.Placement, m.IsOpen) = (more, PlacementMode.Bottom, true); });
        Add(more.Named("menu"));
        words.Children.Add(act);
        var all = new DockPanel { Margin = new(48, 84, 48, 12) };
        if (t.Str("poster") != "" && ui.Room > 900)
        {
            var f = new Border { Width = 220, Height = 330, CornerRadius = new(14), Margin = new(0, 0, 32, 0), VerticalAlignment = VerticalAlignment.Bottom };
            Pictures.Put(f, new JsonArray(t.Str("poster")), name, 220);
            all.Children.Add(f.Named("title poster"));
        }
        all.Children.Add(words);
        g.Children.Add(all);
        return g;
    }
    /// <summary>What's done less often.</summary>
    private ContextMenu More(JsonNode t)
    {
        var m = new ContextMenu();
        var id = t["id"];
        MenuItem Sub(string words, IEnumerable<MenuItem> all) { var i = Item(words); foreach (var x in all) i.Items.Add(x); m.Items.Add(i); return i; }
        if (t["versions"] is JsonObject v) Sub(v.Str("title"), v.All("list").Select(x => { var i = Item($"{x.Str("label")} · {x.Str("facts")}", () => ui.Act("tvVersion", new { slot = v["slot"], key = x["key"] })); i.IsChecked = x.Is("here"); return i; }));
        if (t["kids"] is JsonObject k) Sub($"{k.Str("label")} · {k.Str("why")}", new (string, bool?)[] { ("Show to kids", true), ("Hide from kids", false), ("As its rating says", null) }.Select(x => Item(x.Item1, () => ui.Act("tvKids", new { id, may = x.Item2 }))));
        if (t.Str("findInfo") is { Length: > 0 } find) m.Items.Add(Item($"{find}…", () => ui.Open(new() { ["call"] = "tvFind", ["id"] = id.Copy(), ["query"] = t.Str("name") })));
        foreach (var x in t.All("extras")) m.Items.Add(Item(x.Str("words"), () => Do(x)));
        if (t.Is("hidden")) m.Items.Add(Item("Show in Continue watching again", () => ui.Act("tvHide", new { id, on = false })));
        Sub("Move to", new[] { ("movies", "Movies"), ("series", "TV Series"), ("anime", "Anime") }.Where(x => x.Item1 != t.Str("cat")).Select(x => Item(x.Item2, () => ui.Act("tvMove", new { id, to = x.Item1 }))));
        if (t.Str("remove") is { Length: > 0 } sure)
            m.Items.Add(Item("Remove from Telegram…", async () =>
            {
                if (!ui.Sure($"Remove “{t.Str("name")}”?", sure, "Remove")) return;
                // Its page is about nothing then.
                if (await ui.Guarded(() => Engine.Ask("tvRemove", new { id }))) { ui.Say("Removed"); ui.Back(); }
            }));
        return m;
    }
    private Sideways Seasons(JsonNode? a)
    {
        var line = new StackPanel { Orientation = Orientation.Horizontal, Margin = new(48, 18, 40, 4) };
        foreach (var s in a.All("seasons"))
        {
            var n = (int)(double)s;
            line.Children.Add(Chipped(n == 0 ? "Specials" : $"Season {n}", () => ui.Here?.Again(q => q["season"] = n), a.Num("season") == n).Named($"season {n}"));
        }
        return new(line);
    }
    /// <summary>What Home is about, in the look that has them.</summary>
    private FrameworkElement Pills(JsonNode? a)
    {
        var all = new WrapPanel { Margin = new(48, 14, 48, 0) };
        foreach (var p in a.All("list"))
        {
            var id = p.Str("id");
            all.Children.Add(Chipped(p.Str("name"), () => ui.Here?.Again(q => q["pill"] = id), a.Str("on") == id).Named($"pill {id}"));
        }
        return all;
    }
    private FrameworkElement Episode(JsonNode? e)
    {
        var f = new Grid { Width = 208, Height = 117, Clip = new RectangleGeometry(new(0, 0, 208, 117), 16, 16) };
        var picture = new Border();
        Pictures.Put(picture, e!["pictures"], e.Str("name"), 208);
        f.Children.Add(picture);
        if (e.Is("watched")) f.Children.Add(Tick());
        if (e.Num("progress") is double p) f.Children.Add(Far(p));
        var words = Column(
            Text(e.Num("n") is double n ? $"{n}. {e.Str("name")}" : e.Str("name"), 16, FontWeights.Bold, lines: 2),
            Text(string.Join(" · ", new[] { e.Str("facts"), e.Str("versions") }.Where(x => x != "")), 13, color: Dim).At(0, 2),
            e.Str("overview") is { Length: > 0 } o ? Wide(Text(o, 13, color: Dim, lines: 2).At(0, 2), 760) : null).At(18, 0, 12);
        words.VerticalAlignment = VerticalAlignment.Center;
        var d = new DockPanel { Children = { f, words } };
        var b = Bare(d, $"{e.Num("n")}. {e.Str("name")}{(e.Is("watched") ? ", watched" : "")}", () => ui.Play(e.Str("of"), e.Str("key"), false)).Named($"episode {e.Str("key")}");
        (b.Padding, b.HorizontalContentAlignment) = (new(10), HorizontalAlignment.Stretch);
        b.Content = null;
        b.Content = Moves.Brackets(b, d, 10);
        b.ContextMenu = Menu(("Play from the start", () => ui.Play(e.Str("of"), e.Str("key"), true)), (e.Is("watched") ? "Mark as not watched" : "Mark as watched", () => ui.Act("tvMark", new { id = e["of"], keys = new[] { e.Str("key") }, on = !e.Is("watched") })));
        var line = new DockPanel { Margin = new(38, 2, 38, 2) };
        if (e["download"] is JsonObject save)
        {
            var x = Round(Saved(save), save.Str(save.Str("state") == "none" ? "tip" : "words"), () => Do(save), save.Str("state") == "done").At(6).Named($"download {e.Str("key")}");
            Moves.Sent(x, e.Str("key"), save.Str("state"));
            DockPanel.SetDock(x, Dock.Right);
            line.Children.Add(x);
        }
        line.Children.Add(b);
        return line;
    }

    // ---- a list of titles --------------------------------------------------------------------------

    private static readonly (string Id, string Words)[] Sorts = [("", "Newest first"), ("name", "By name"), ("year", "By year")];
    private DockPanel Head(JsonNode? a)
    {
        var d = new DockPanel { Margin = new(48, 10, 40, 2) };
        var side = Look.Row();
        DockPanel.SetDock(side, Dock.Right);
        var asked = a!["asked"];
        if (a.Str("count") is { Length: > 0 } c) { var l = Text(c, 13, color: Dim).At(0, 0, 14, 8); l.VerticalAlignment = VerticalAlignment.Center; side.Children.Add(l); }
        if (asked.Str("call") == "tvBrowse" && a.Num("all") > 0)
        {
            if (asked.Str("cat") != "unsorted" && !ui.Kid) side.Children.Add(Chipped("Add", () => ui.Open(new() { ["call"] = "tvAddPage" })).Named("add"));
            if (a.Is("collections")) side.Children.Add(Chipped("Collections", () => ui.Open(new() { ["call"] = "tvCollections" })));
            if (asked.Str("cat") is "series" or "anime") side.Children.Add(Chipped("Channels", () => ui.Open(new() { ["call"] = "tvChannels" })));
            if (a.Is("upcoming")) side.Children.Add(Chipped("New & coming up", () => ui.Open(new() { ["call"] = "tvUpcoming" })));
            Button sort = null!, filter = null!;
            var now = Sorts.FirstOrDefault(s => s.Id == asked.Str("sort"), Sorts[0]);
            sort = Chipped(now.Words, () =>
            {
                var m = Menu([.. Sorts.Select(s => (s.Words, (Action)(() => ui.Here?.Again(q => q["sort"] = s.Id))))]);
                foreach (MenuItem i in m.Items) i.IsChecked = (string)i.Header == now.Words;
                (m.PlacementTarget, m.Placement, m.IsOpen) = (sort, PlacementMode.Bottom, true);
            }).Named("sort");
            var n = (int)(a.Num("filters") ?? 0);
            filter = Chipped(n > 0 ? $"Filters ({n})" : "Filters", () => Filters(filter, a["offered"], asked!["filters"], n), n > 0).Named("filters");
            side.Children.Add(sort);
            side.Children.Add(filter);
        }
        d.Children.Add(side);
        d.Children.Add(Text(a.Str("name"), 34, FontWeights.Black));
        return d;
    }
    /// <summary>The choices the engine offers for these titles.</summary>
    private void Filters(Button at, JsonNode? offered, JsonNode? on, int count)
    {
        var all = new StackPanel { Width = 400 };
        var pop = new Popup { PlacementTarget = at, Placement = PlacementMode.Bottom, StaysOpen = false, AllowsTransparency = true, Child = new Border { Background = Solid("#1D1A27"), BorderBrush = Chip, BorderThickness = new(1), CornerRadius = new(14), Padding = new(16, 12, 8, 8), Margin = new(0, 6, 0, 0), Child = new ScrollViewer { MaxHeight = 460, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Content = all } } };
        void Group(string title, string field, IEnumerable<(JsonNode Value, string Words)> choices)
        {
            var w = new WrapPanel();
            foreach (var (value, words) in choices)
            {
                var set = JsonNode.DeepEquals((on as JsonObject)?[field], value);
                w.Children.Add(Chipped(words, () => { pop.IsOpen = false; ui.Here?.Again(q => { var f = (q["filters"] as JsonObject)?.Copy()!.AsObject() ?? []; f.Remove(field); if (!set) f[field] = value.Copy(); q["filters"] = f; }); }, set));
            }
            if (w.Children.Count == 0) return;
            all.Children.Add(Text(title, 14, FontWeights.SemiBold, Dim).At(0, 4, 0, 8));
            all.Children.Add(w);
        }
        Group("Watched", "watched", offered.All("watched").Select(v => (v, (string?)v switch { "unwatched" => "Unwatched", "progress" => "In progress", _ => "Watched" })));
        Group("Genre", "genre", offered.All("genres").Select(v => (v, (string?)v ?? "")));
        Group("Years", "decade", offered.All("decades").Select(v => (v, $"{v}s")));
        Group("Quality", "quality", offered.All("quality").Select(v => (v, (string?)v == "2160" ? "4K" : $"{(string?)v}p")));
        if (offered.Str("subs") == "some") Group("Subtitles", "subs", [(JsonValue.Create(true), "With subtitles")]);
        if (count > 0) all.Children.Add(Chipped("Clear all", () => { pop.IsOpen = false; ui.Here?.Again(q => q["filters"] = new JsonObject()); }));
        pop.IsOpen = true;
    }

    // ---- settings ----------------------------------------------------------------------------------

    private static readonly (string Id, string Words)[] Layouts = [("top10", "Top 10"), ("billboard", "Billboard"), ("sidebar", "Sidebar"), ("pills", "Category pills")];
    private StackPanel Settings(JsonNode? a)
    {
        var all = new StackPanel { MaxWidth = 680, Margin = new(48, 8, 48, 40), HorizontalAlignment = HorizontalAlignment.Left, Width = Math.Min(680, ui.Room - 96) };
        Border Line(string title, string about, FrameworkElement act)
        {
            DockPanel.SetDock(act, Dock.Right);
            act.VerticalAlignment = VerticalAlignment.Center;
            return new() { Background = Solid("#12FFFFFF"), CornerRadius = new(12), Padding = new(16, 12, 16, 12), Margin = new(0, 0, 0, 6), Child = new DockPanel { Children = { act, Column(Text(title, 15, FontWeights.SemiBold), Text(about, 13, color: Dim, lines: 0)) } } };
        }
        void Set(string k, JsonNode v) => ui.Act("tvSettings", new { set = new JsonObject { [k] = v } });
        Border Switch(string k, string title, string about)
        {
            var c = new CheckBox { IsChecked = a.Is(k), MinWidth = 0 };
            System.Windows.Automation.AutomationProperties.SetName(c, title);
            c.Click += (_, _) => Set(k, c.IsChecked == true);
            return Line(title, about, c);
        }
        all.Children.Add(Text("Appearance", 14, FontWeights.Bold, Dim).At(0, 12, 0, 8));
        var pick = new ComboBox { MinWidth = 160, ItemsSource = Layouts.Select(l => l.Words).ToList(), SelectedIndex = Math.Max(0, Array.FindIndex(Layouts, l => l.Id == a.Str("layout"))) };
        System.Windows.Automation.AutomationProperties.SetName(pick, "Home");
        pick.SelectionChanged += (_, _) => Set("layout", Layouts[pick.SelectedIndex].Id);
        all.Children.Add(Line("Home", "How Home looks on this computer", pick));
        all.Children.Add(Text("Library", 14, FontWeights.Bold, Dim).At(0, 16, 0, 8));
        foreach (var (k, title, about) in new[] { ("autoSort", "Sort downloads by themselves", "Into Movies, TV Series and Anime, when the name says clearly what they are"), ("tmdb", "Movie and show info", "Posters, stories and ratings from TMDB") })
            all.Children.Add(Switch(k, title, about));
        all.Children.Add(Leads("Add movies & shows", "Videos from this computer, with their subtitles", "tvAddPage"));
        all.Children.Add(Leads("Sort downloads", "What's waiting, and what was sorted by itself", "tvSort"));
        all.Children.Add(Leads("Channels", "A few shows that play non-stop, in random order", "tvChannels"));
        all.Children.Add(Key(a));
        all.Children.Add(Text("Watching", 14, FontWeights.Bold, Dim).At(0, 16, 0, 8));
        all.Children.Add(Leads("Profiles", "Names, pictures, kids and PINs", "tvProfiles"));
        all.Children.Add(Leads("Your year", "How long you watched, month by month, and what you watched most", "tvTime"));
        if (a.All("more").Any()) all.Children.Add(Text("More", 14, FontWeights.Bold, Dim).At(0, 16, 0, 8));
        foreach (var x in a.All("more")) all.Children.Add(Leads(x.Str("title"), x.Str("about"), x["open"].Str("call")));
        all.Children.Add(Text("Playing", 14, FontWeights.Bold, Dim).At(0, 16, 0, 4));
        all.Children.Add(Text(a.Str("skipsFound"), 13, color: Dim, lines: 0).At(0, 0, 0, 8));
        foreach (var (k, title, about) in new[]
        {
            ("autoplay", "Play the next episode by itself", "Ten seconds after the credits start, or near the end"),
            ("askStill", "Ask “Are you still watching?”", "After three episodes in a row with no button pressed"),
            ("autoSkip", "Skip intros without asking", "Once in every episode; go back to watch it"),
            ("findSkips", "Look for intros and credits", "In the next few episodes of what you're watching, while nothing plays. Their start and end are read from Telegram once"),
        }) all.Children.Add(Switch(k, title, about));
        return all;
    }
}
