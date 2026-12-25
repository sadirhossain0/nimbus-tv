using System.IO;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace Nimbus;

public partial class MainWindow
{
    private static IEnumerable<T> Under<T>(DependencyObject at) where T : DependencyObject
    {
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(at); i++)
        {
            var c = VisualTreeHelper.GetChild(at, i);
            if (c is T t) yield return t;
            foreach (var x in Under<T>(c)) yield return x;
        }
    }

    /// <summary>"--demo --shots FOLDER": goes through the app on the made-up library, pressing its own buttons, and saves a
    /// picture of each screen. Without the demo engine it does nothing.</summary>
    private async Task WalkIfAsked()
    {
        var args = Environment.GetCommandLineArgs();
        var arg = Array.IndexOf(args, "--shots");
        if (!demo || arg < 0 || arg + 1 >= args.Length) return;
        var to = args[arg + 1];
        walking = true;

        void Need(bool ok, string what)
        {
            if (ok) return;
            Picture("failed");
            File.WriteAllText(Path.Combine(to, "failed.txt"), $"{what}. {last?.Message} {last?.Code}");
            Environment.Exit(1);
        }
        // What Windows says about what's playing, and its way to stop it. A Windows on a server has none of it.
        async Task Played(string title)
        {
            void Note(string words) => File.WriteAllText(Path.Combine(to, "outside.txt"), words);
            try
            {
                Windows.Media.Control.GlobalSystemMediaTransportControlsSession? s = null;
                var all = await Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
                for (var i = 0; i < 40 && (s = all.GetSessions().FirstOrDefault()) == null; i++) await Task.Delay(100);
                if (s == null) { Note("Windows shows no player"); return; }
                var a = await s.TryGetMediaPropertiesAsync();
                await s.TryPauseAsync();
                for (var i = 0; i < 60 && film.Deck!.On; i++) await Task.Delay(50);
                Note($"Windows says {a.Title}, picture {a.Thumbnail != null}, playing after pause {film.Deck!.On}");
                Need(a.Title == title && !film.Deck.On, $"outside the app it's \"{a.Title}\", and after pausing there it plays: {film.Deck.On}");
            }
            catch (Exception e) when (e is System.Runtime.InteropServices.COMException or TypeLoadException or UnauthorizedAccessException) { Note($"Windows has no play keys here: {e.Message}"); }
        }
        void Picture(string name, FrameworkElement? of = null)
        {
            var shown = of ?? Stages;
            var image = new RenderTargetBitmap((int)Math.Ceiling(shown.ActualWidth), (int)Math.Ceiling(shown.ActualHeight), 96, 96, PixelFormats.Pbgra32);
            var back = new DrawingVisual();
            using (var d = back.RenderOpen()) d.DrawRectangle(Background, null, new(0, 0, shown.ActualWidth, shown.ActualHeight));
            image.Render(back);
            if (of == null) image.Render(Stages);
            else
            {
                // Not at the corner of its window, which a picture would keep.
                var only = new DrawingVisual();
                using (var d = only.RenderOpen()) d.DrawRectangle(new VisualBrush(of), null, new(0, 0, of.ActualWidth, of.ActualHeight));
                image.Render(only);
            }
            var png = new PngBitmapEncoder { Frames = { BitmapFrame.Create(image) } };
            using var f = File.Create(Path.Combine(to, name + ".png"));
            png.Save(f);
        }
        async Task Shot(string name, int wait = 900) { await Task.Delay(wait); Picture(name); }
        async Task Until(Func<bool> what, string words, int tries = 160)
        {
            for (var i = 0; i < tries && !what(); i++) await Task.Delay(50);
            Need(what() && last == null, words);
        }
        Task On(string title) => Until(() => At("app") && Here is { HasSomething: true } p && p.Title == title, $"never got to {title}");
        // Presses the button with these words.
        async Task Press(string words, bool starts = false, bool fills = false)
        {
            Button? b = null;
            await Until(() => (b = Under<Button>(Stages).FirstOrDefault(x => x.IsVisible && x.IsEnabled && AutomationProperties.GetName(x) is var n && (starts ? n.StartsWith(words) : n == words))) != null, $"there's no {words}");
            if (!fills) { b!.RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent)); return; }
            // A window to fill in waits for its end: pressed on the side.
            _ = Dispatcher.BeginInvoke(() => b!.RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent)));
            await Until(() => form is { IsLoaded: true }, $"{words} opens nothing");
            await Task.Delay(500);
        }
        async Task Filled(string words)
        {
            var b = Under<Button>(form!).First(x => x.Content as string == words);
            _ = Dispatcher.BeginInvoke(() => b.RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent)));
            await Until(() => form == null, $"{words} doesn't close it");
        }
        async Task Down(double by)
        {
            // What's on the page is there a moment before it's laid out.
            ScrollViewer? s = null;
            await Until(() => (s = Under<ScrollViewer>(Here!).FirstOrDefault(x => x.ScrollableHeight > 0)) != null, $"{Here!.Title} doesn't scroll");
            s!.ScrollToVerticalOffset(Here!.Scrolled + by);
        }
        // In its turn, as a real key.
        void Go(FocusNavigationDirection way) => Dispatcher.Invoke(() => (Keyboard.FocusedElement as UIElement)?.MoveFocus(new(way)), System.Windows.Threading.DispatcherPriority.Input);

        try
        {
            Need(At("sign-in"), "sign-in isn't shown");
            await Shot("1-sign-in");
            var scanning = Scan();
            await Until(() => CodeDots.Source != null, "there's no code to scan");
            await Shot("1b-qr");
            ShowStep(Step.Phone);
            await scanning;
            await Submit("+1 555 0100");
            Need(step == Step.Code, "no code step");
            await Submit("9");
            Need(last?.Code == "PHONE_CODE_INVALID" && step == Step.Code, "a wrong code was taken");
            last = null;
            await Shot("2-code");
            await Submit("12345");
            await Until(() => At("who"), "it never asked who's watching");
            await Shot("3-who");
            ((Button)Faces.Children[0]).RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent));

            // Home from top to bottom, with the keyboard too.
            await On("Home");
            await Until(() => Here!.Shown.Count(p => p.Kind == "row") > 3, "Home has too few rows");
            await Shot("4-home", 2000);
            Activate();
            Here!.Start();
            if (IsActive)
            {
                Need((Keyboard.FocusedElement as FrameworkElement)?.Tag as string == "play", "the keyboard doesn't start at Play");
                // "Downloads to sort" is between them.
                Go(FocusNavigationDirection.Down);
                await Task.Delay(300);
                Go(FocusNavigationDirection.Down);
                await Task.Delay(300);
                Need((Keyboard.FocusedElement as FrameworkElement)?.Tag is string t && t.StartsWith("card"), $"down from Play isn't a card but {(Keyboard.FocusedElement as FrameworkElement)?.Tag ?? Keyboard.FocusedElement}");
                Go(FocusNavigationDirection.Right);
                await Shot("5-keyboard");
            }
            await Down(500);
            await Shot("6-rows");
            await Down(1e6);
            await Shot("7-end");

            foreach (var (place, title, name) in new[] { ("Movies", "Movies", "8-movies"), ("Shows", "TV Series", "9-shows"), ("Anime", "Anime", "10-anime"), ("My List", "My List", "11-my-list") })
            {
                await Press(place);
                await On(title);
                await Shot(name);
            }
            await Press("Movies");
            await On("Movies");
            await Press("Filters");
            await Task.Delay(400);
            // It's in a window of its own.
            var open = PresentationSource.CurrentSources.OfType<System.Windows.Interop.HwndSource>().Select(s => s.RootVisual).OfType<FrameworkElement>().FirstOrDefault(v => v != this && Under<Button>(v).Any());
            Need(open != null, "the filters don't open");
            Under<Button>(open!).First(b => AutomationProperties.GetName(b) == "Unwatched").RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent));
            await Until(() => Under<Button>(Stages).Any(b => AutomationProperties.GetName(b) == "Filters (1)"), "the filter isn't on");
            await Shot("12-filtered");

            Search();
            await Until(() => Here is { Kind: "tvSearch", Shown.Count: > 0 }, "search doesn't open");
            await Shot("13-search");
            Here!.Entry!.Text = "harbor";
            await Until(() => Here.Shown.Any(p => p.Id == "cards titles"), "nothing was found");
            await Shot("14-found", 1500);
            Back();
            await On("Movies");
            await Press("Settings");
            await On("Settings");
            await Shot("15-settings");
            Back();

            // A film, its subtitles, and its place kept.
            await Press("Home");
            await On("Home");
            await Press("Movies");
            await On("Movies");
            await Press("Glass Harbor", true);
            await On("Glass Harbor");
            await Shot("20-title", 1500);
            await Press("Add to My List");
            await Press("Take off My List");
            Need(Under<Button>(Here!).First(b => b.Tag as string == "play") is { } play && AutomationProperties.GetName(play) != "", "there's no Play");
            await Press(AutomationProperties.GetName(Under<Button>(Here!).First(b => b.Tag as string == "play")));
            await Until(() => At("film") && film.Deck is { Ready: true, Picture: not null }, $"the film doesn't play: {film.Trouble}", 900);
            var began = film.Deck!.At;
            await Until(() => film.Deck is { } d && d.At > began + 1, "the film stands still", 300);
            await Shot("21-film", 500);
            film.Press(Key.Space);
            await Until(() => film.Deck is { On: false }, "it doesn't pause");
            var here = film.Deck!.At;
            film.Press(Key.Right);
            film.Press(Key.Right);
            film.Press(Key.Right);
            await Until(() => film.Deck!.At > here + 20, "it doesn't jump");
            var left = film.Deck.At;
            film.Press(Key.Space);
            await Shot("22-jumped", 1500);
            Close_();
            await On("Glass Harbor");
            Need((await Engine.Ask("tvPlaying", new { id = Here!.Call["id"], key = (string?)(await Engine.Ask("tvTitle", new { id = Here.Call["id"] }))!["play"]!["key"] })).Num("from") is double kept && Math.Abs(kept - left) < 12, "the place wasn't kept");
            await Shot("23-place-kept");

            // A show, one episode watched by hand, and somebody in it.
            await Press("Shows");
            await On("TV Series");
            await Press("Harbor Lights", true);
            await On("Harbor Lights");
            await Shot("30-show", 1500);
            await Down(420);
            await Task.Delay(500);
            var first = Here!.Shown.First(p => p.Kind == "episode").Data!;
            Act("tvMark", new { id = first["of"], keys = new[] { first.Str("key") }, on = !first.Is("watched") });
            await Until(() => Here.Shown.First(p => p.Kind == "episode").Data.Is("watched") != first.Is("watched"), "it isn't marked");
            await Shot("31-episodes");
            await Down(1e6);
            await Shot("32-cast");
            var who = Under<Button>(Here).FirstOrDefault(b => b.IsVisible && b.Tag is string t && t.StartsWith("person"));
            Need(who != null, "there's nobody in it");
            who!.RaiseEvent(new RoutedEventArgs(ButtonBase.ClickEvent));
            await Until(() => Here is { Kind: "tvPerson", HasSomething: true }, "the person has no page");
            await Shot("33-person", 1500);

            // A download is sorted, a channel made and played, the year looked at, and a profile changed.
            Open(new() { ["call"] = "tvSort" });
            await Press("File it in Movies");
            await Until(() => Here!.Shown.Any(p => p.Kind == "sort-batch" && p.Data.Num("undo") > 0), "it isn't filed", 300);
            await Shot("50-sort", 1500);
            Open(new() { ["call"] = "tvChannels" });
            await Press("New channel", fills: true);
            foreach (var show in new[] { "Fern & Frost", "Moon Courier" }) Under<CheckBox>(form!).First(b => b.Content is string x && x.StartsWith(show)).IsChecked = true;
            await Task.Delay(300);
            Picture("51-new-channel", (FrameworkElement)form!.Content);
            await Filled("Save");
            await Until(() => Here!.Shown.Any(p => p.Kind == "channel"), "the channel isn't there");
            await Shot("52-channels");
            await Press("Play");
            await Until(() => At("film") && film.Deck is { Ready: true, Picture: not null }, $"the channel doesn't play: {film.Trouble}", 900);
            await Shot("53-on-air", 1500);
            Close_();
            await Until(() => At("app"), "the channel doesn't close");
            Open(new() { ["call"] = "tvTime" });
            await Until(() => Here is { Kind: "tvTime", HasSomething: true }, "there's no year");
            await Shot("54-year", 1500);
            Open(new() { ["call"] = "tvProfiles" });
            await Press("Edit", fills: true);
            Picture("55-profile", (FrameworkElement)form!.Content);
            await Filled("Save");
            await Shot("56-profiles");
            Open(new() { ["call"] = "tvSettings" });
            await On("Settings");
            await Down(1e6);
            await Shot("57-more-settings");
            // An episode from this computer: a copy of a made-up one, named the way they are.
            var pick = Path.Combine(Path.GetTempPath(), "Paper.Lanterns.S01E01.The.Long.Way.mp4");
            var from = await Engine.Ask("stream", new { key = (await Engine.Ask("tvTitle", new { id = "series:s:northbound" })).All("episodes").First().Str("key") });
            using (var web = new System.Net.Http.HttpClient()) await File.WriteAllBytesAsync(pick, await web.GetByteArrayAsync(from.Str("url")));
            Open(new() { ["call"] = "tvAddPage" });
            await Until(() => Here is { Kind: "tvAddPage", HasSomething: true }, "there's no page for adding");
            await Shot("58-add");
            new Parts(this).Picked("series", [pick]);
            await Until(() => Here!.Shown.Any(p => p.Kind == "add-item"), "what was picked isn't there");
            await Shot("58b-picked");
            await Press("Add 1 video");
            await Until(() => Here!.Shown.Any(p => p.Kind == "add-job" && p.Data.Num("part") > 0.3), "no previews are made", 600);
            await Shot("58c-adding", 200);
            await Until(() => Here!.Shown.Any(p => p.Kind == "add-job" && p.Data.Is("done")), "it isn't added", 900);
            Open(new() { ["call"] = "tvBrowse", ["cat"] = "series" });
            await Press("Paper Lanterns", true);
            await On("Paper Lanterns");
            await Shot("59-added", 1500);
            // Its small pictures, over the bar.
            film.Open((string)Here!.Call["id"]!, (string)(await Engine.Ask("tvTitle", new { id = Here.Call["id"] }))!["play"]!["key"]!, true);
            await Until(() => At("film") && film.Deck is { Ready: true, Picture: not null, Long: > 0 }, $"what was added doesn't play: {film.Trouble}", 900);
            film.Peek(300);
            await Task.Delay(1500);
            film.Peek(400);
            await Shot("59b-peek", 200);
            film.Close();
            // Kept on this computer: a film, and the page with what's here. Without internet it's what Home starts with.
            Section(new() { ["call"] = "tvBrowse", ["cat"] = "movies" });
            await Press("Glass Harbor", true);
            await On("Glass Harbor");
            await Press("Download");
            await Until(() => Under<Button>(Here!).Any(b => AutomationProperties.GetName(b) == "Downloaded"), "it isn't downloaded", 600);
            await Shot("59e-kept");
            Section(new() { ["call"] = "tvDownloads" });
            await Until(() => Here!.Shown.Any(p => p.Kind == "row"), "what's downloaded isn't there");
            await Shot("59f-downloads", 1500);
            await Engine.Ask("tvAway", new { on = true });
            // It notices when it next asks Telegram for something.
            try { await Engine.Ask("refresh"); } catch (Exception) { }
            Section(new() { ["call"] = "tvHome" });
            await Until(() => Here!.Shown.Any(p => p.Kind == "words"), "Home doesn't say it's offline");
            await Shot("59g-offline", 1500);
            await Engine.Ask("tvAway", new { on = false });
            await Engine.Ask("refresh");
            // A phone as the remote: its page, then steered from there.
            Open(new() { ["call"] = "tvRemote" });
            await Engine.Ask("tvRemoteSet", new { on = true });
            await Until(() => Here!.Shown.Any(p => p.Kind == "plain-code"), "there's no code for the phone");
            await Shot("59h-remote");
            var phone = new Uri(Here!.Shown.First(p => p.Kind == "plain-code").Data.Str("code"));
            using (var web = new System.Net.Http.HttpClient())
            {
                var steer = $"http://127.0.0.1:{phone.Port}{phone.AbsolutePath}/cmd";
                async Task Send(string what) { Need((await web.PostAsync(steer, new System.Net.Http.StringContent(what))).IsSuccessStatusCode, "the phone isn't heard"); await Task.Delay(400); }
                await Send("""{"t":"home"}""");
                await On("Home");
                await Send("""{"t":"text","v":"glass harbor"}""");
                await Until(() => Here is { Kind: "tvSearch" } p && p.Entry?.Text == "glass harbor" && p.Shown.Any(x => x.Id == "cards titles"), "the phone doesn't search");
                await Send("""{"t":"key","k":"ArrowDown"}""");
                await Until(() => System.Windows.Input.Keyboard.FocusedElement is Button, "down doesn't leave the search field");
                await Send("""{"t":"key","k":"Enter"}""");
                await On("Glass Harbor");
                await Send("""{"t":"key","k":"Escape"}""");
                await Until(() => Here is { Kind: "tvSearch" }, "the phone can't go back");
            }
            await Engine.Ask("tvRemoteSet", new { on = false });
            // Watching together: a made-up friend comes in, pauses and plays, and the film follows.
            Open(new() { ["call"] = "tvBrowse", ["cat"] = "movies" });
            await Press("Glass Harbor", true);
            await On("Glass Harbor");
            var glass = (string)Here!.Call["id"]!;
            film.Open(glass, (string)(await Engine.Ask("tvTitle", new { id = glass }))!["play"]!["key"]!, true);
            await Until(() => At("film") && film.Deck is { Ready: true, Long: > 0 }, $"the party's film doesn't play: {film.Trouble}", 900);
            film.Together();
            await Until(() => film.Side is { } p && p.Shown.Any(x => x.Kind == "plain-acts"), "no party can be started");
            await Shot("59i-party", 700);
            new Parts(this).Do(film.Side!.Shown.First(p => p.Kind == "plain-acts").Data!.All("acts").First());
            await Until(() => film.Party == "Together · 2", "the friend doesn't come", 300);
            await Shot("59j-together", 300);
            await Until(() => film.Deck is { On: false }, "the friend's pause isn't followed", 300);
            Need(Math.Abs(film.Deck!.At - 60) < 2, "it isn't where the friend paused");
            await Until(() => film.Deck is { On: true }, "the friend's play isn't followed", 300);
            film.CloseSide();
            await Shot("59k-goes-on", 700);
            film.Close();
            await Until(() => party != null, "the party isn't under the pages");
            await Shot("59l-bar", 700);
            Open(new() { ["call"] = "tvPartyPage" });
            await Until(() => Here!.Shown.Any(p => p.Kind == "plain-code"), "the party has no page");
            await Shot("59m-page", 700);
            await Engine.Ask("tvPartyLeave");
            await Until(() => party == null, "the party goes on");
            // Sharing: a section and a film for a friend, and the friend's library here.
            Open(new() { ["call"] = "tvSharePage" });
            System.Text.Json.Nodes.JsonNode Offered(string id) => Here!.Shown.SelectMany(p => p.Data is System.Text.Json.Nodes.JsonObject o ? o.All("acts") : []).First(a => a.Str("id") == id);
            await Until(() => Here!.Shown.Any(p => p.Kind == "plain-acts"), "nothing can be shared");
            await Shot("59n-share", 500);
            new Parts(this).Do(Offered("new"));
            await On("New share");
            await Engine.Ask("tvShareSet", new { cat = "anime" });
            await Engine.Ask("tvShareSet", new { title = glass });
            await Until(() => Here!.Shown.Any(p => p.Data is System.Text.Json.Nodes.JsonObject o && o.Str("id") == "cat anime" && o.Is("on")), "the section isn't taken");
            await Shot("59o-choosing", 700);
            new Parts(this).Do(Offered("save"));
            await Until(() => Here!.Shown.Any(p => p.Kind == "plain-code"), "the share has no link", 600);
            await Shot("59p-invite", 700);
            Open(new() { ["call"] = "tvSharePage" });
            await Until(() => Here!.Shown.Any(p => p.Data is System.Text.Json.Nodes.JsonObject o && o.All("about").Any(a => ((string?)a ?? "").Contains("Up to date"))), "the copies don't arrive", 600);
            await Shot("59q-shared", 500);
            await Engine.Ask("tvSharedJoin", new { link = "https://t.me/+samlibrary" });
            Open(new() { ["call"] = "tvSharedPage" });
            await Until(() => Here!.Shown.Any(p => p.Data is System.Text.Json.Nodes.JsonObject o && o.Str("title") == "Sam's library"), "the friend's library isn't there");
            await Shot("59r-with-you", 500);
            new Parts(this).Do(Offered("see"));
            await Press("The Paper Lighthouse", true);
            await On("The Paper Lighthouse");
            await Shot("59s-from-sam", 1500);
            // Friends send videos through a bot; how the library is; the settings kept in Telegram; this version, and a report.
            await Engine.Ask("tvUploadsConnect", new { token = "123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw8" });
            Open(new() { ["call"] = "tvUploads" });
            await On("Upload links");
            await Shot("59t-bot", 700);
            new Parts(this).Do(Offered("make"));
            await On("Make an upload link");
            await Shot("59u-new", 700);
            new Parts(this).Do(Offered("make"));
            await Until(() => Here!.Shown.Any(p => p.Kind == "plain-code"), "there's no upload link");
            await Shot("59v-link", 700);
            Open(new() { ["call"] = "tvHealth" });
            await On("Library health");
            await Shot("59w-health", 700);
            Open(new() { ["call"] = "tvCopies" });
            await On("Versions");
            await Shot("59wb-versions", 700);
            Open(new() { ["call"] = "tvBot" });
            await On("Downloader bot");
            await Shot("59wc-downloader", 700);
            Open(new() { ["call"] = "tvBackup" });
            await On("Backup and restore");
            new Parts(this).Do(Offered("now"));
            await Until(() => Here!.Shown.Any(p => p.Id == "title Kept in Telegram"), "nothing is backed up");
            await Shot("59x-backup", 700);
            Open(new() { ["call"] = "tvAbout" });
            await On("About");
            new Parts(this).Do(Offered("check"));
            await Until(() => Here!.Shown.Any(p => p.Id == "title Nimbus TV 99.1.0 is out"), "the new version isn't found");
            await Shot("59y-about", 700);
            Open(new() { ["call"] = "tvReport" });
            await Until(() => Here!.Shown.Any(p => p.Kind == "plain-code"), "there's no report");
            await Shot("59z-report", 700);
            Open(new() { ["call"] = "tvKeys" });
            await Until(() => Here!.Shown.Any(p => p.Id == "plain-line Mute"), "there are no shortcuts");
            await Shot("59zb-keys", 700);
            // An account with nothing in it yet: what's in Telegram already is offered.
            await Engine.Ask("tvEmpty", new { on = true });
            Open(new() { ["call"] = "tvHome" });
            await Until(() => Here!.Shown.Any(p => p.Id.StartsWith("title We found")), "nothing is found for an empty library");
            await Shot("59za-empty", 700);
            await Engine.Ask("tvEmpty", new { on = false });
            // What's in Telegram already: from Nimbus, and what's ticked can be copied.
            Open(new() { ["call"] = "tvFrom", ["cat"] = "series" });
            await Until(() => Here!.Shown.Any(p => p.Id == "title Chats"), "the chats aren't there");
            await Shot("59c-from");
            var cloud = Here!.Shown.First(p => p.Kind == "plain-line" && p.Data.Str("title") == "Nimbus Cloud").Data!;
            new Parts(this).Do(cloud.All("acts").First());
            Part? tide = null;
            await Until(() => (tide = Here!.Shown.FirstOrDefault(p => p.Data.Str("title").StartsWith("Tide Lines S01E01"))) != null, "Nimbus's videos aren't there");
            new Parts(this).Do(tide!.Data!["tap"]!);
            await Until(() => Here!.Shown.Any(p => p.Data.Str("title").StartsWith("Tide Lines S01E01") && p.Data.Is("on")), "it isn't ticked");
            await Shot("59d-nimbus");
            // The intro is skipped, the next one is on offer and starts by itself, and the sleep timer stops it.
            var trip = (await Engine.Ask("tvTitle", new { id = "series:s:northbound" }))!;
            film.Open("series:s:northbound", trip.All("episodes").First().Str("key"), true);
            await Until(() => At("film") && film.Deck is { Ready: true, Picture: not null }, $"the episode doesn't play: {film.Trouble}", 900);
            // Its sound for the night, and back: it goes on from where it is.
            await film.Tone("night");
            await Until(() => film.Deck is { Ready: true, Picture: not null }, $"night mode doesn't play: {film.Trouble}", 900);
            await Shot("60-night", 700);
            await film.Tone("normal");
            await Until(() => film.Deck is { Ready: true, Picture: not null }, $"it doesn't play after night mode: {film.Trouble}", 900);
            film.FindSubs();
            await Until(() => film.Side is { } p && p.Shown.Any(x => x.Id == "plain-line 3"), "no subtitles are found");
            await Shot("60b-subtitles", 700);
            Act("tvSubsTake", new { key = film.Side!.Call["key"], file = 3 });
            await Until(() => film.Side == null, "the subtitles aren't taken");
            film.Deck!.Jump(9);
            await Until(() => film.Said.StartsWith("Found online"), "the subtitles found don't show");
            // Over the other windows, but only while the film is there.
            film.Press(Key.T);
            await Until(() => Topmost, "it isn't on top");
            await Shot("60f-on-top", 400);
            // In a small window over the pages, and stopped from outside the app like a play key does.
            film.Press(Key.I);
            await Until(() => At("app") && film.Little is { IsVisible: true }, "there's no small window");
            await Until(() => !Topmost, "the pages are on top, too");
            await Shot("60c-small", 700);
            Picture("60d-only", film.Little!.Content as FrameworkElement);
            film.Little.Buttons(true);
            Picture("60e-buttons", film.Little.Content as FrameworkElement);
            await Played("Northbound");
            film.Press(Key.I);
            await Until(() => At("film") && film.Little == null, "the film isn't back in the big window");
            await Until(() => Topmost, "it isn't on top again");
            if (!film.Deck!.On) film.Toggle();
            film.Deck!.Jump(20);
            await Until(() => film.Offered == "intro", "there's no Skip intro");
            await Shot("61-skip-intro", 700);
            film.Press(Key.Enter);
            await Until(() => film.Deck!.At >= 59, "the intro isn't skipped");
            var one = film.Deck;
            film.Deck.Jump(425);
            await Until(() => film.Offered == "next", "the next one isn't on offer");
            await Shot("62-next", 700);
            await Until(() => film.Deck is { Ready: true } d && d != one, "the next one doesn't start by itself", 900);
            film.Hold(false);
            Need(film.Held && film.Deck is { On: false }, "it doesn't stop");
            await Shot("63-asleep", 700);
            Close_();
            await Until(() => At("app"), "the episode doesn't close");
            // The other looks of Home.
            await Engine.Ask("tvSettings", new { set = new { layout = "sidebar" } });
            await Press("Home");
            await Until(() => Aside.IsVisible && Here is { Kind: "tvHome", HasSomething: true, Under: false }, "there's no sidebar");
            await Shot("58-sidebar", 1500);
            await Engine.Ask("tvSettings", new { set = new { layout = "pills" } });
            await Until(() => !Aside.IsVisible, "the sidebar stays");
            await Press("Kids");
            await Until(() => Here!.Shown.Any(p => p.Kind == "pills" && p.Data.Str("on") == "kids"), "the pill isn't on");
            await Shot("59-pills", 1500);
            await Engine.Ask("tvSettings", new { set = new { layout = "top10" } });

            // Narrow, then somebody else watching.
            Width = 560;
            await Press("Home");
            await On("Home");
            await Shot("40-narrow", 1500);
            Width = 1280;
            await Engine.Ask("tvSwitch");
            Redraw();
            await Until(() => At("who"), "it doesn't ask again");
            var kid = (await Engine.Ask("tvProfiles")).All("list").First(p => p.Is("kid"));
            await Watch(kid.Str("id"), "");
            await On("Home");
            await Shot("41-kids", 1500);
            await Press("Movies");
            await On("Movies");
            await Shot("42-kids-movies");

            await SignOut();
            Need(At("sign-in") && last == null, "signing out doesn't end at sign-in");
            File.WriteAllText(Path.Combine(to, "done.txt"), "Every screen was shown.");
            Environment.Exit(0);
        }
        catch (Exception e) { Need(false, $"it stopped: {e}"); }

        void Close_() => film.Press(Key.Escape);
    }
}
