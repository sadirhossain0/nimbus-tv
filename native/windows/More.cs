using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;
using static Nimbus.Look;

namespace Nimbus;

/// <summary>Sorting downloads, channels, your year, the right info for a title, and who the profiles are.</summary>
public sealed partial class Parts
{
    private static string Joined(params string[] all) => string.Join(" · ", all.Where(x => x != ""));
    private static JsonNode? Of(JsonNode? a, string key) => (a as JsonObject)?[key];

    private static List<Part> OfMore(string kind, JsonNode? a)
    {
        if (Of(a, "plain") != null) return OfPlain(a!);
        List<Part> all = [];
        void Add(string id, JsonNode? data) => all.Add(new(id, data));
        switch (kind)
        {
            case "tvAddPage":
                Add("big", "Add movies & shows");
                Add("words", Of(a, "about"));
                if (Of(a, "draft") is JsonObject d)
                {
                    Add("add-top", new JsonObject { ["show"] = d["show"].Copy(), ["button"] = d["button"].Copy() });
                    foreach (var i in d.All("items")) Add($"add-item {i["i"]}", new JsonObject { ["item"] = i.Copy(), ["cat"] = d["cat"].Copy() });
                }
                else foreach (var c in a.All("cats")) Add($"add-cat {c.Str("id")}", c);
                if (!a.All("jobs").Any()) break;
                Add("add-jobs", Of(a, "over"));
                foreach (var j in a.All("jobs")) Add($"add-job {j["id"]}", j);
                break;
            case "tvSort":
                Add("big", "Sort downloads");
                Add("sort-auto", Of(a, "auto"));
                if (Of(a, "batch") is JsonObject b) Add("sort-batch", b);
                var (n, busy) = (a.Num("waiting") ?? 0, Of(a, "batch").Is("running"));
                Add("sort-head", new JsonObject
                {
                    ["words"] = n > 0 ? $"Waiting for a look ({n})" : "Nothing waiting", ["about"] = n > 0 ? "" : "Downloads that can't be sorted automatically show up here.",
                    ["ready"] = new JsonArray(busy ? [] : [.. a.All("groups").Where(g => g.Is("ready")).SelectMany(g => g.All("keys")).Select(k => k.Copy())]),
                });
                foreach (var g in a.All("groups")) { var x = g.Copy()!; x["busy"] = busy; Add($"sort-group {g.Str("id")}", x); }
                if (!a.All("sorted").Any()) break;
                Add("title sorted", "Sorted automatically");
                Add("words", "Undo puts a video back where it arrived and leaves it there.");
                foreach (var v in a.All("sorted")) Add($"sort-done {v.Str("key")}", v);
                break;
            case "tvChannels":
                Add("big", "Channels");
                Add("words", "Pick a few shows and they play non-stop, in random order. Your place in each show stays as it is.");
                foreach (var c in a.All("channels")) Add($"channel {c.Str("id")}", new JsonObject { ["channel"] = c.Copy(), ["shows"] = Of(a, "shows").Copy() });
                Add("channel-new", new JsonObject { ["shows"] = Of(a, "shows").Copy() });
                break;
            case "tvTime":
                Add("big", Of(a, "name"));
                if (a.Str("empty") is { Length: > 0 } none) { Add("words", none); break; }
                Add("words", Of(a, "about"));
                if (a.All("years").Skip(1).Any()) Add("years", new JsonObject { ["years"] = Of(a, "years").Copy(), ["year"] = Of(a, "year").Copy() });
                Add("stats", new JsonObject { ["stats"] = Of(a, "stats").Copy() });
                Add("title months", "Month by month");
                Add("months", new JsonObject { ["months"] = Of(a, "months").Copy() });
                Add("title most", "Most watched");
                Add("cards top", Of(a, "top"));
                break;
            case "tvFind":
                foreach (var r in a.All("list")) Add($"find {r["id"]}", r);
                if (!a.All("list").Any()) Add("nothing", Nothing("search", "Nothing found", "Try the name without the year, or its name in English."));
                if (a.Is("matched")) Add("find-none", null);
                break;
            case "tvProfiles":
                Add("big", "Profiles");
                Add("words", "Everyone has their own Continue watching, My List and watched marks.");
                foreach (var p in a.All("list")) Add($"profile {p.Str("id")}", new JsonObject { ["who"] = p.Copy(), ["ages"] = Of(a, "ages").Copy() });
                var count = a.All("list").Count();
                if (count < (a.Num("most") ?? 0)) Add("profile-new", new JsonObject { ["ages"] = Of(a, "ages").Copy(), ["n"] = count });
                break;
        }
        return all;
    }

    private FrameworkElement MakeMore(Part p)
    {
        if (p.Kind.StartsWith("plain-")) return MakePlain(p);
        var a = p.Data;
        switch (p.Kind)
        {
            case "sort-auto":
                var on = new CheckBox { IsChecked = (bool?)a, MinWidth = 0 };
                AutomationProperties.SetName(on, "Sort downloads automatically");
                on.Click += (_, _) => ui.Act("tvSettings", new { set = new { autoSort = on.IsChecked == true } });
                return Box(null, "Sort downloads automatically", ["Videos that arrive in the top folder or /Downloads go into Movies, TV Series or Anime when their name and TMDB clearly agree. The rest wait here."], on.Named("auto"));
            case "sort-batch": return Batch(a!);
            case "sort-head":
                var many = a.All("ready").Count();
                var top = new DockPanel { Margin = new(48, 18, 48, 6) };
                if (many > 1) { var b = Small($"File all {many} as suggested", false, () => ui.Act("tvSortFile", new { keys = Of(a, "ready") })).Named("file all"); DockPanel.SetDock(b, Dock.Right); top.Children.Add(b); }
                top.Children.Add(Column(Text(a.Str("words"), 20, FontWeights.ExtraBold), a.Str("about") == "" ? null : Text(a.Str("about"), 14, color: Dim, lines: 0)));
                return top;
            case "sort-group": return Group(a!);
            case "sort-done": return Box(null, a.Str("title"), [$"{a.Str("name")} → {a.Str("folder")}"], Small("Undo", false, () => ui.Act("tvSortBack", new { key = a.Str("key") })).Named(p.Id));
            case "channel":
                var c = Of(a, "channel");
                var play = Small("Play", true, () => ui.Channel(c.Str("id"))).Named(p.Id);
                play.IsEnabled = c.Str("names") != "";
                return Box(null, c.Str("name"), [Joined(c.Str("sub"), c.Str("names"))], play, Small("Edit", false, () => EditChannel(c, a.All("shows"))).Named($"edit {p.Id}"));
            case "channel-new":
                if (!a.All("shows").Any()) return Text("Add a show first, then you can make a channel.", 14, color: Dim, lines: 0).At(48, 8, 48);
                return Worded("listadd", "New channel", false, () => EditChannel(null, a.All("shows"))).At(48, 10).Named("new");
            case "years":
                var years = new WrapPanel { Margin = new(48, 6, 40, 0) };
                foreach (var y in a.All("years")) years.Children.Add(Chipped(y.ToString(), () => ui.Here?.Again(q => q["year"] = y.Copy()), a.Num("year")?.ToString() == y.ToString()).Named($"year {y}"));
                return years;
            case "stats":
                var stats = new WrapPanel { Margin = new(48, 6, 34, 0) };
                foreach (var s in a.All("stats")) stats.Children.Add(new Border { Background = Solid("#12FFFFFF"), CornerRadius = new(16), Padding = new(18, 14, 18, 16), Margin = new(0, 0, 14, 14), Width = 250, Child = Column(Text(s.Str("label"), 13, color: Dim), Text(s.Str("value"), 26, FontWeights.ExtraBold, lines: 2), Text(s.Str("sub"), 13, color: Dim, lines: 2)) });
                return stats;
            case "months": return Months(a.All("months"));
            case "add-cat":
                var cat = a.Str("id");
                return Box(Tinted(Icon(cat == "series" ? "shows" : cat, 26), Brushes.White), a.Str("name"), [a.Str("about")], Small("Choose videos…", cat == "movies", () => PickVideos(cat)).Named(p.Id), Small("From Telegram…", false, () => ui.Open(new() { ["call"] = "tvFrom", ["cat"] = cat })).Named($"from {p.Id}"));
            case "add-top":
                var show = a.Str("show");
                List<Button> tops = [Small(a.Str("button"), true, () => ui.Act("tvAddStart", new { })).Named("add start"), Small("Cancel", false, () => ui.Act("tvAddForget", new { })).Named("add cancel")];
                if (Of(a, "show") == null) return Box(null, "Ready to add", ["Check the names first: they say where each one goes."], [.. tops]);
                tops.Insert(1, Small("Rename…", false, () => EditAdded(null, [("title", "Show name", show)])).Named("add rename"));
                return Box(null, show == "" ? "No show name yet" : show, ["The show these episodes are from"], [.. tops]);
            case "add-item":
                var it = Of(a, "item")!;
                string N(string k) => it.Num(k)?.ToString() ?? "";
                (string, string, string)[] fields = a.Str("cat") == "movies" ? [("title", "Title", it.Str("title")), ("year", "Year", N("year"))] : [("season", "Season", N("season")), ("episode", "Episode", N("episode"))];
                return Box(null, it.Str("what"), [Joined(it.Str("file"), it.Str("subs")), $"→ {it.Str("where")}"], Small("Change…", false, () => EditAdded(it["i"], fields)).Named(p.Id), Small("Leave out", false, () => ui.Act("tvAddLeave", new { i = it["i"] })).Named($"leave {p.Id}"));
            case "add-jobs":
                var over = new DockPanel { Margin = new(48, 18, 48, 6) };
                if ((bool?)a == true) { var b = Small("Clear finished", false, () => ui.Act("tvAddClear", new { })).Named("add clear"); DockPanel.SetDock(b, Dock.Right); over.Children.Add(b); }
                over.Children.Add(Text("Adding", 20, FontWeights.ExtraBold));
                return over;
            case "add-job": return Added(p.Id, a!);
            case "find":
                var poster = new Border { Width = 72, Height = 108, CornerRadius = new(8) };
                Pictures.Put(poster, a.Str("poster") is { Length: > 0 } at ? new JsonArray(at) : null, a.Str("name"), 72);
                var pick = Small(a.Is("now") ? "This is it now" : "This one", !a.Is("now"), () => Matched(Of(a, "id"))).Named(p.Id);
                pick.IsEnabled = !a.Is("now");
                return Box(poster, a.Str("name"), [a.Num("year")?.ToString() ?? "", a.Str("overview")], pick);
            case "find-none": return Worded(null, "None of these: use the file's own name", false, () => Matched(null)).At(48, 10).Named("none");
            case "profile":
                var who = Of(a, "who")!;
                var age = a.All("ages").FirstOrDefault(g => who.Is("kid") && g.Num("age") == who.Num("age"));
                return Box(Avatar(who, 52), who.Str("name"), [Joined(age == null ? "" : $"Kids, {age.Str("label").ToLowerInvariant()}", who.Is("pin") ? "PIN" : "")], Small("Edit", false, async () =>
                {
                    // A locked one asks for its PIN before it's changed.
                    if (who.Is("pin") && !await ui.Unlocked(who)) return;
                    EditProfile(who, a.All("ages"), 0);
                }).Named(p.Id));
            case "profile-new": return Worded("listadd", "Add a profile", false, () => EditProfile(null, a.All("ages"), (int)(a.Num("n") ?? 0))).At(48, 10).Named("new");
        }
        return new Border();
    }

    private static Button Small(string words, bool main, Action act)
    {
        var b = Worded(null, words, main, act).At(8, 3, 0, 3);
        (b.Padding, ((TextBlock)((StackPanel)b.Content).Children[0]).FontSize) = (new(15, 6, 15, 7), 14);
        return b;
    }
    /// <summary>A picture (or none), words, and what can be done with it.</summary>
    private static Border Box(FrameworkElement? picture, string title, string[] about, params FrameworkElement[] acts)
    {
        var words = Column([Text(title, 16, FontWeights.Bold, lines: 2), .. about.Where(x => x != "").Select(x => Text(x, 13, color: Dim, lines: 2))]);
        words.VerticalAlignment = VerticalAlignment.Center;
        var all = new WrapPanel { VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Right, MaxWidth = 460, Margin = new(16, 0, 0, 0) };
        foreach (var x in acts) { x.VerticalAlignment = VerticalAlignment.Center; all.Children.Add(x); }
        var d = new DockPanel();
        DockPanel.SetDock(all, Dock.Right);
        d.Children.Add(all);
        if (picture != null) { picture.Margin = new(0, 0, 16, 0); picture.VerticalAlignment = VerticalAlignment.Center; d.Children.Add(picture); }
        d.Children.Add(words);
        return new() { Background = Solid("#12FFFFFF"), CornerRadius = new(16), Padding = new(16, 12, 16, 12), Margin = new(48, 5, 48, 5), Child = d };
    }

    // ---- sorting -------------------------------------------------------------------------------------

    private Border Batch(JsonNode b)
    {
        List<Button> acts = [];
        void Add(string words, string call) => acts.Add(Small(words, false, () => ui.Act(call, new { })).Named(call));
        if (b.Is("running")) Add("Stop", "tvSortStop");
        else
        {
            var n = b.Num("undo") ?? 0;
            if (n > 0) Add(n == 1 ? "Undo" : $"Undo all {n}", "tvSortUndo");
            Add("Close", "tvSortClose");
        }
        var x = Box(null, b.Str("text"), [b.Str("stopped") is { Length: > 0 } why ? $"Stopped: {why}" : "", b.Str("skipped")], [.. acts]);
        if (!b.Is("running")) return x;
        var inside = x.Child;
        x.Child = null;
        x.Child = Column(inside, new Border { CornerRadius = new(2), ClipToBounds = true, Margin = new(0, 10, 0, 2), Child = Far((b.Num("done") ?? 0) / Math.Max(1, b.Num("total") ?? 1)) });
        return x;
    }
    private StackPanel Group(JsonNode g)
    {
        var (many, to, keys) = (g.All("keys").Count(), g.Str("to"), g["keys"]);
        var about = Joined(string.Join(" ", new[] { g.Str("count"), to == "" ? "" : $"→ {to}" }.Where(x => x != "")), g.Str("via") == "" ? "" : $"Found from {g.Str("via")}", g.Str("why"));
        List<Button> acts = [];
        void Add(string name, string words, bool main, Action act) { var b = Small(words, main, act).Named($"{name} {g.Str("id")}"); b.IsEnabled = !g.Is("busy"); acts.Add(b); }
        if (g.Is("ready")) Add("file", many > 1 ? $"File all {many} in {to}" : $"File it in {to}", true, () => ui.Act("tvSortFile", new { keys }));
        if (g.Is("askSeason")) Add("season", "Choose season…", true, () => WhichSeason(g, null));
        Add("other", to == "" ? "Movie, series or anime…" : "Something else…", false, () => FileAs(g, acts.First(b => b.Tag as string == $"other {g.Str("id")}")));
        Add("leave", many > 1 ? "Leave them here" : "Leave it here", false, () => ui.Act("tvSortLeave", new { keys }));
        var picture = new Border { Width = 64, Height = 96, CornerRadius = new(8), Background = Solid("#1D1A27") };
        if (g.Str("poster") is { Length: > 0 } at) Pictures.Put(picture, new JsonArray(at), g.Str("title"), 64);
        else picture.Child = Tinted(Icon(g.Is("show") ? "shows" : "movies", 26), Dim);
        var all = Column(Box(picture, g.Str("title"), [about, many == 1 ? g.All("videos").First().Str("name") : ""], [.. acts]));
        foreach (var v in g.All("videos")) if (v.Str("failed") is { Length: > 0 } f) all.Children.Add(Text($"{v.Str("name")}: {f}", 13, color: Solid("#FF8A80"), lines: 3).At(64, 2, 48, 2));
        if (many > 1) all.Children.Add(new Expander { Header = "Show episodes", Margin = new(48, 2, 48, 8), Content = Column([.. g.All("videos").Select(v => Text(Joined(v.Str("guess"), v.Str("name")), 13, color: Dim).At(14, 3))]) });
        return all;
    }
    private void FileAs(JsonNode g, Button at)
    {
        ContextMenu m = Menu([.. new[] { ("movies", "Movies"), ("series", "TV Series"), ("anime", "Anime") }.Select(x => (x.Item2, (Action)(() =>
        {
            if (x.Item1 != "movies" && g.Is("askSeason")) WhichSeason(g, x.Item1);
            else ui.Act("tvSortFile", new { keys = g["keys"], cat = x.Item1 });
        })))]);
        (m.PlacementTarget, m.Placement, m.IsOpen) = (at, System.Windows.Controls.Primitives.PlacementMode.Bottom, true);
    }
    private async void WhichSeason(JsonNode g, string? cat)
    {
        JsonNode? all = null;
        if (!await ui.Guarded(async () => all = await Engine.Ask("tvSeasons", new { tmdb = g["tmdb"] }))) return;
        var seasons = (all as JsonArray)?.OfType<JsonNode>().ToList() ?? [];
        var list = new ListBox { MaxHeight = 380, MinWidth = 340, Margin = new(0, 12, 0, 0), ItemsSource = seasons.Select(s => Joined(s.Str("name"), s.Str("sub"))).ToList(), SelectedIndex = 0 };
        AutomationProperties.SetName(list, "Seasons");
        ui.Form(g.Str("part") is { Length: > 0 } p ? $"Which season is “{p}”?" : "Which season?", "", list, "File", async () => list.SelectedIndex < 0 || await ui.Did("tvSortFile", new { keys = g["keys"], cat, season = seasons[list.SelectedIndex]["n"] }));
    }

    // ---- adding videos -------------------------------------------------------------------------------

    private Border Added(string id, JsonNode a)
    {
        List<Button> acts = [];
        void Add(string words, string call) => acts.Add(Small(words, false, () => ui.Act(call, new { id = a["id"] })).Named($"{call} {id}"));
        if (a.Is("again")) Add("Try again", "tvAddAgain");
        if (!a.Is("done") && !a.Is("failed")) Add("Stop", "tvAddStop");
        var x = Box(Icon(a.Is("done") ? "done" : a.Is("failed") ? "info" : "listadd", 20), a.Str("name"), [a.Str("words"), a.Str("note")], [.. acts]);
        if (a.Num("part") is not double far) return x;
        var inside = x.Child;
        x.Child = null;
        x.Child = Column(inside, new Border { CornerRadius = new(2), ClipToBounds = true, Margin = new(0, 10, 0, 2), Child = Far(far) });
        return x;
    }
    private void PickVideos(string cat)
    {
        var d = new Microsoft.Win32.OpenFileDialog { Title = "Choose videos", Multiselect = true, Filter = "Videos and subtitles|*.mkv;*.mp4;*.m4v;*.webm;*.mov;*.avi;*.wmv;*.flv;*.ts;*.m2ts;*.mpg;*.mpeg;*.3gp;*.srt;*.vtt;*.ass;*.ssa|All files|*.*" };
        if (d.ShowDialog(ui) == true) Picked(cat, d.FileNames);
    }
    public void Picked(string cat, string[] paths) => ui.Act("tvAddPick", new { cat, files = paths.Select(p => new { name = System.IO.Path.GetFileName(p), path = p }).ToList() });
    /// <param name="i">Which video, or null for the show.</param>
    /// <param name="fields">Their names, what they're called, and what they are.</param>
    private void EditAdded(JsonNode? i, (string Key, string Name, string Was)[] fields)
    {
        var all = new StackPanel { MinWidth = 340 };
        List<(string Key, TextBox Box)> boxes = [];
        foreach (var (key, name, was) in fields)
        {
            var b = new TextBox { Text = was, Margin = new(0, 4, 0, 12) };
            AutomationProperties.SetName(b, name);
            all.Children.Add(Text(name, 13, color: Dim));
            all.Children.Add(b);
            boxes.Add((key, b));
        }
        ui.Form(i == null ? "What's the show called?" : "What is it?", "", all, "Save", () =>
        {
            var set = new JsonObject();
            foreach (var (key, b) in boxes) set[key] = key == "title" ? b.Text.Trim() : long.TryParse(b.Text.Trim(), out var n) ? n : null;
            return ui.Did("tvAddEdit", new JsonObject { ["i"] = i.Copy(), ["set"] = set });
        });
    }

    // ---- channels ------------------------------------------------------------------------------------

    private void EditChannel(JsonNode? c, IEnumerable<JsonNode> shows)
    {
        var was = c.All("shows").Select(s => (string?)s ?? "").ToList();
        var name = new TextBox { Text = c.Str("name"), Margin = new(0, 4, 0, 12) };
        AutomationProperties.SetName(name, "Name (optional)");
        var all = new StackPanel();
        List<(CheckBox Box, string Show)> picks = [];
        // The ones already in it first.
        foreach (var s in shows.OrderBy(s => was.Contains(s.Str("show")) ? 0 : 1))
        {
            var b = new CheckBox { Content = Joined(s.Str("name"), s.Str("episodes")).Replace("_", "__"), IsChecked = was.Contains(s.Str("show")), Margin = new(0, 3, 0, 3) };
            picks.Add((b, s.Str("show")));
            all.Children.Add(b);
        }
        Button? delete = null;
        var field = Column(Text("Name (optional)", 13, color: Dim), name, Text("Its shows", 13, color: Dim).At(0, 0, 0, 4), new ScrollViewer { MaxHeight = 320, MinWidth = 380, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Content = all });
        if (c != null) delete = new Button { Content = "Delete channel" };
        ui.Form(c == null ? "New channel" : "Edit channel", "", field, "Save", async () =>
        {
            var on = picks.Where(p => p.Box.IsChecked == true).Select(p => p.Show).ToList();
            if (on.Count == 0) return false;
            // Named after its shows, until it's given a name of its own.
            var named = c.Is("made") && name.Text.Trim() == c.Str("name") ? "" : name.Text.Trim();
            return await ui.Did("tvChannelSave", new { id = Of(c, "id"), name = named, shows = on });
        }, delete, () => ui.Did("tvChannelDelete", new { id = Of(c, "id") }));
    }

    // ---- the right info, your year ---------------------------------------------------------------------

    private async void Matched(JsonNode? tmdb)
    {
        if (await ui.Guarded(() => Engine.Ask("tvMatch", new { id = ui.Here?.Call["id"], tmdb }))) ui.Back();
    }
    private static Grid Months(IEnumerable<JsonNode> months)
    {
        var g = new Grid { Height = 210, Margin = new(48, 6, 48, 10), MaxWidth = 1100, HorizontalAlignment = HorizontalAlignment.Stretch };
        foreach (var m in months)
        {
            g.ColumnDefinitions.Add(new());
            var of = m.Num("of") ?? 0;
            TextBlock Said(string words) { var t = Text(words, 13, color: Dim); t.HorizontalAlignment = HorizontalAlignment.Center; return t; }
            var x = Column(Said(m.Str("label")), of > 0 ? new Border { Background = Slope("#A37BFF", "#6F4EE0", 90), CornerRadius = new(5, 5, 0, 0), Width = 36, Height = Math.Max(3, of * 140), Margin = new(0, 4, 0, 0) } : null, new Border { Height = 1, Background = Solid("#33FFFFFF"), Margin = new(0, 0, 0, 5) }, Said(m.Str("name")));
            (x.VerticalAlignment, x.ToolTip, x.Background) = (VerticalAlignment.Bottom, m.Str("about"), Brushes.Transparent);
            Grid.SetColumn(x, g.ColumnDefinitions.Count - 1);
            g.Children.Add(x);
        }
        return g;
    }

    // ---- profiles --------------------------------------------------------------------------------------

    private void EditProfile(JsonNode? p, IEnumerable<JsonNode> ages, int n)
    {
        var picture = (int)(p.Num("picture") ?? n) & 7;
        var name = new TextBox { Text = p.Str("name"), MaxLength = 20, Margin = new(0, 4, 0, 12) };
        AutomationProperties.SetName(name, "Name");
        var faces = new WrapPanel { Margin = new(0, 4, 0, 10) };
        for (var i = 0; i < 8; i++)
        {
            var at = i;
            var r = new RadioButton { Content = Avatar(new JsonObject { ["name"] = p.Str("name") is { Length: > 0 } x ? x : "A", ["picture"] = i }, 40), IsChecked = i == picture, GroupName = "picture", MinWidth = 0, Margin = new(0, 0, 10, 6), VerticalContentAlignment = VerticalAlignment.Center };
            AutomationProperties.SetName(r, $"Picture {i + 1}");
            r.Checked += (_, _) => picture = at;
            faces.Children.Add(r);
        }
        var main = p.Is("first");
        var years = ages.ToList();
        var kid = new CheckBox { Content = "Kids profile", IsChecked = p.Is("kid") };
        var now = years.FindIndex(a => p.Is("kid") && a.Num("age") == p.Num("age"));
        var age = new ComboBox { ItemsSource = years.Select(a => $"{a.Str("label")} ({a.Str("rated")})").ToList(), SelectedIndex = now >= 0 ? now : Math.Max(0, years.FindIndex(a => a.Num("age") == 10)), Margin = new(0, 4, 0, 0) };
        AutomationProperties.SetName(age, "Rated for ages");
        var rated = Column(Text("Rated for ages", 13, color: Dim).At(0, 8), age);
        void See() => rated.Visibility = kid.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
        kid.Click += (_, _) => See();
        See();
        var pin = new PasswordBox { MaxLength = 4, Margin = new(0, 4, 0, 6) };
        AutomationProperties.SetName(pin, "PIN");
        var off = new CheckBox { Content = "Remove the PIN" };
        var field = Column(
            Text("Name", 13, color: Dim), name, Text("Picture", 13, color: Dim), faces,
            main ? null : Column(kid, Text("Only movies and shows rated for children, and no settings.", 13, color: Dim, lines: 0), rated).At(0, 0, 0, 14),
            Text("PIN lock", 14, FontWeights.SemiBold), Text("Asks for 4 digits before this profile opens. It keeps others in your home out of it; it isn't a password.", 13, color: Dim, lines: 0),
            Text(p.Is("pin") ? "New PIN (empty: stays as it is)" : "4 digits (empty: no PIN)", 13, color: Dim).At(0, 8), pin, p.Is("pin") ? off : null);
        var delete = p == null || main ? null : new Button { Content = "Delete profile" };
        ui.Form(p == null ? "Add a profile" : "Edit profile", "", field, p == null ? "Add" : "Save", () =>
        {
            var ask = new JsonObject { ["id"] = Of(p, "id").Copy(), ["name"] = name.Text, ["avatar"] = picture };
            if (!main) { ask["kid"] = kid.IsChecked == true; if (age.SelectedIndex >= 0) ask["age"] = years[age.SelectedIndex]["age"].Copy(); }
            if (off.IsChecked == true) ask["pin"] = ""; else if (pin.Password != "") ask["pin"] = pin.Password;
            return ui.Did("tvProfileSave", ask);
        }, delete, async () => ui.Sure($"Delete {p.Str("name")}?", "Their Continue watching and watched marks go with it, on every device.", "Delete") && await ui.Did("tvProfileDelete", new { id = Of(p, "id") }));
    }

    // ---- settings that lead somewhere ----------------------------------------------------------------------

    private Border Leads(string title, string about, string to) => Box(null, title, [about], Small("Open", false, () => ui.Open(new() { ["call"] = to })).Named(to)).At(0, 0, 0, 6);
    private Border Key(JsonNode? a)
    {
        var key = new PasswordBox { Width = 220 };
        AutomationProperties.SetName(key, "Your own key");
        var about = a.Str("tmdbStatus") == "badKey" ? "TMDB doesn't accept this key." : a.Is("tmdbKey") ? "Your own key is used. Save an empty one to take it off." : a.Is("tmdbBuiltIn") ? "This app has one already. Your own only matters if that one ever stops working." : "Posters, stories and ratings need a free key from themoviedb.org.";
        return Box(null, "TMDB key", [about], key, Small("Save", false, async () =>
        {
            var has = key.Password.Trim() != "";
            if (!await ui.Did("tvSettings", new { set = new { tmdbKey = key.Password } }) || !has) return;
            JsonNode? ok = null;
            await ui.Guarded(async () => ok = await Engine.Ask("tvTmdbCheck"));
            ui.Say(ok is JsonValue v && v.TryGetValue<bool>(out var b) && b ? "TMDB accepts this key" : "TMDB doesn't accept this key, or can't be reached");
        }).Named("key")).At(0, 0, 0, 6);
    }
}
