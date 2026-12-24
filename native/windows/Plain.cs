using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using static Nimbus.Look;

namespace Nimbus;

/// <summary>Pages the engine describes itself: words, lines and buttons (native/core/src/plain.rs says what can be on them).</summary>
partial class Parts
{
    private static List<Part> OfPlain(JsonNode a)
    {
        List<Part> all = [];
        var n = 0;
        foreach (var p in a.All("plain"))
        {
            n++;
            if (p.Str("big") is { Length: > 0 } big) all.Add(new("big", big));
            else if (p.Str("head") is { Length: > 0 } head) all.Add(new($"title {head}", head));
            else if (p.Str("say") is { Length: > 0 } say) all.Add(new("words", say));
            else if (p.Str("row") is { Length: > 0 } row) all.Add(new($"row {row}", p));
            else if (p.Str("id") is { Length: > 0 } id) all.Add(new($"plain-line {id}", p));
            else all.Add(new(Of(p, "code") != null ? "plain-code" : Of(p, "wait") != null ? "plain-wait" : Of(p, "bad") != null ? "plain-bad" : $"plain-acts {n}", p));
        }
        return all;
    }
    private FrameworkElement MakePlain(Part p)
    {
        var a = p.Data!;
        Button Does(JsonNode x) { var b = Small(x.Str("words"), x.Is("main"), () => Do(x)).Named($"{p.Id} {x.Str("id")}"); b.IsEnabled = !x.Is("off"); return b; }
        switch (p.Kind)
        {
            case "plain-wait": return Look.Row(new ProgressBar { IsIndeterminate = true, Width = 90, Height = 4, VerticalAlignment = VerticalAlignment.Center }, Text(a.Str("wait"), 14, color: Dim).At(12)).At(48, 10);
            case "plain-code":
                var letters = new TextBox { Text = a.Str("code"), IsReadOnly = true, BorderThickness = new(0), Background = Brushes.Transparent, Foreground = Brushes.White, FontFamily = new("Consolas"), FontSize = a.Is("small") ? 16 : 42, TextWrapping = TextWrapping.Wrap, MaxWidth = 420, FontWeight = FontWeights.Bold, VerticalAlignment = VerticalAlignment.Center };
                AutomationProperties.SetName(letters, "Code");
                if (!a.All("dots").Any()) return letters.At(48, 10);
                var dots = new Image { Source = MainWindow.Dots([.. a.All("dots").Select(d => (string)d!)]), Width = a.All("dots").Count() > 60 ? 320 : 166, Height = a.All("dots").Count() > 60 ? 320 : 166 };
                RenderOptions.SetEdgeMode(dots, EdgeMode.Aliased);
                AutomationProperties.SetName(dots, "QR code");
                // In a narrow place the letters go under the code.
                return new WrapPanel { Children = { new Border { Background = Brushes.White, CornerRadius = new(12), Padding = new(12), Margin = new(0, 0, 28, 10), Child = dots }, letters } }.At(48, 10);
            case "plain-bad": return Text(a.Str("bad"), 14, color: Solid("#FF8A8A"), lines: 0).At(48, 6, 48);
            case "plain-acts":
                var row = new WrapPanel { Margin = new(a.Is("chips") ? 48 : 40, 6, 40, 4) };
                foreach (var x in a.All("acts")) row.Children.Add(a.Is("chips") ? Chipped(x.Str("words"), () => Do(x), x.Is("on")).Named($"{p.Id} {x.Str("id")}") : Does(x));
                return row;
        }
        string[] about = [.. a.All("about").Select(x => (string)x!)];
        Border box;
        if (Of(a, "tap") is { } tap)
        {
            // The whole line ticks it; the box shows it and is what the keyboard is at.
            var c = new CheckBox { IsChecked = a.Is("on"), MinWidth = 0, Focusable = true }.Named(p.Id);
            AutomationProperties.SetName(c, a.Str("title"));
            c.Click += (_, _) => Do(tap);
            box = a.Is("switch") ? Box(null, a.Str("title"), about, c) : Box(c, a.Str("title"), about);
            box.Cursor = Cursors.Hand;
            box.MouseLeftButtonUp += (_, e) => { if (e.Handled) return; c.IsChecked = c.IsChecked != true; Do(tap); };
        }
        else
        {
            var icon = a.Str("icon") switch { "cloud" => "\uE753", "chat" => "\uE8BD", "add" => "\uE896", "" => "", var x => Glyph(x) };
            var picture = icon == "" ? null : new TextBlock { Text = icon, FontFamily = Icons, FontSize = 20, Foreground = Brushes.White };
            box = Box(picture, a.Str("title"), about, [.. a.All("acts").Select(Does)]);
        }
        return a.Num("part") is double part ? Column(box, Far(part).At(48, 0, 48, 4)) : box;
    }
    /// <summary>Does what a button of such a page says.</summary>
    public void Do(JsonNode act)
    {
        if (Of(act, "sure") is { } s && !ui.Sure(s.Str("title"), s.Str("say"), s.Str("yes"))) return;
        if (Of(act, "ask") is JsonObject ask) ui.Act(ask.Str("call"), ask.Copy()!);
        else if (Of(act, "open") is JsonObject open) ui.Open((JsonObject)open.Copy()!);
        else if (Of(act, "again") is JsonObject again) ui.Here?.Again(q => { foreach (var (k, v) in again) q[k] = v.Copy(); });
        else if (act.Str("copy") is { Length: > 0 } words)
        {
            // Another app may be holding the clipboard.
            try { Clipboard.SetText(words); ui.Say("Link copied"); } catch (System.Runtime.InteropServices.COMException) { ui.Say("The link couldn't be copied. Try again"); }
        }
        else if (Of(act, "fill") is JsonObject f) Fill(f);
        else if (act.Str("web") is { Length: > 0 } web)
        {
            if (Uri.TryCreate(web, UriKind.Absolute, out var u) && u.Scheme == "https")
                try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true }); } catch (System.ComponentModel.Win32Exception) { ui.Say("The browser couldn't be opened"); }
        }
        else if (act["install"] is JsonObject) { App.Again = true; ui.Close(); }
        else if (Of(act, "save") is JsonObject save) Save(save);
        else if (Of(act, "load") is JsonObject load) Load((JsonObject)load.Copy()!);
    }
    private async void Save(JsonObject call)
    {
        JsonNode? f = null;
        if (!await ui.Guarded(async () => f = await Engine.Ask(call.Str("call"), call))) return;
        var d = new Microsoft.Win32.SaveFileDialog { FileName = f.Str("name"), Title = "Save", Filter = "Settings|*.json" };
        if (d.ShowDialog(ui) != true) return;
        try { await System.IO.File.WriteAllTextAsync(d.FileName, f.Str("text")); ui.Say("Saved"); }
        catch (Exception e) when (e is System.IO.IOException or UnauthorizedAccessException) { await ui.Guarded(() => throw new Problem($"The file couldn't be saved: {e.Message}", "DISK")); }
    }
    private async void Load(JsonObject call)
    {
        var d = new Microsoft.Win32.OpenFileDialog { Title = "Choose a file", Filter = "Settings|*.json|All files|*.*" };
        if (d.ShowDialog(ui) != true) return;
        // A larger file isn't one of ours: the engine says so.
        try { call["text"] = new System.IO.FileInfo(d.FileName).Length > 200_000 ? "" : await System.IO.File.ReadAllTextAsync(d.FileName); }
        catch (Exception e) when (e is System.IO.IOException or UnauthorizedAccessException) { await ui.Guarded(() => throw new Problem($"The file couldn't be read: {e.Message}", "DISK")); return; }
        call["name"] = System.IO.Path.GetFileName(d.FileName);
        ui.Act(call.Str("call"), call);
    }
    private void Fill(JsonObject f)
    {
        var all = new StackPanel { MinWidth = 340 };
        List<(string Key, Func<string> Now)> boxes = [];
        foreach (var x in f.All("fields"))
        {
            Control b;
            if (x.Is("secret")) { var s = new PasswordBox { Password = x.Str("was") }; b = s; boxes.Add((x.Str("key"), () => s.Password)); }
            else { var t = new TextBox { Text = x.Str("was") }; b = t; boxes.Add((x.Str("key"), () => t.Text)); }
            b.Margin = new(0, 4, 0, 12);
            AutomationProperties.SetName(b, x.Str("label"));
            all.Children.Add(Text(x.Str("label"), 13, color: Dim));
            all.Children.Add(b);
        }
        ui.Form(f.Str("title"), f.Str("say"), all, f.Str("yes"), () =>
        {
            if (f.Is("again")) { ui.Here?.Again(q => { foreach (var (k, now) in boxes) q[k] = now().Trim(); }); return Task.FromResult(true); }
            var ask = (JsonObject)f["ask"].Copy()!;
            foreach (var (k, now) in boxes) ask[k] = now().Trim();
            return ui.Did(ask.Str("call"), ask);
        });
    }
}
