using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shell;
using System.Windows.Threading;
using Windows.Media;
using Windows.Storage.Streams;
using static Nimbus.Look;

namespace Nimbus;

/// <summary>What's playing, for the rest of Windows: play keys, headphone buttons, the volume panel and the lock screen.</summary>
public sealed class Outside
{
    private readonly MainWindow ui;
    private readonly FilmPage film;
    private readonly DispatcherTimer clock = new() { Interval = TimeSpan.FromMilliseconds(500) };
    private SystemMediaTransportControls? keys;
    private bool none;
    private JsonNode? told;
    private DateTime timed;

    public Outside(MainWindow ui, FilmPage film)
    {
        (this.ui, this.film) = (ui, film);
        clock.Tick += (_, _) => Tell();
    }
    /// <summary>Play keys come through here, so the film doesn't take them a second time.</summary>
    public bool Works => keys != null;
    /// <summary>This one plays from now on (<paramref name="now"/>: what tvPlaying says).</summary>
    public async void Watch(JsonNode now)
    {
        clock.Start();
        Tell();
        if (Keys() is not { } k) return;
        told = now;
        var d = k.DisplayUpdater;
        d.ClearAll();
        d.Type = MediaPlaybackType.Video;
        (d.VideoProperties.Title, d.VideoProperties.Subtitle) = (now.Str("name"), now.Str("line"));
        d.Update();
        timed = default;
        if (now["pictures"] is not JsonArray { Count: > 0 } all || await Pictures.Get(all, 512) is not { } picture || told != now) return;
        d.Thumbnail = Handed(picture);
        d.Update();
    }
    private SystemMediaTransportControls? Keys()
    {
        if (keys != null || none) return keys;
        try
        {
            keys = SystemMediaTransportControlsInterop.GetForWindow(new WindowInteropHelper(ui).EnsureHandle());
            keys.IsPlayEnabled = keys.IsPauseEnabled = keys.IsStopEnabled = true;
            keys.ButtonPressed += (_, e) => { var b = e.Button; ui.Dispatcher.InvokeAsync(() => Press(b)); };
            keys.PlaybackPositionChangeRequested += (_, e) => { var to = e.RequestedPlaybackPosition; ui.Dispatcher.InvokeAsync(() => { if (film.Deck is { } d) film.Skip(to.TotalSeconds - d.At); timed = default; Tell(); }); };
        }
        // A Windows without it (some server and "N" ones): then only the app's own buttons.
        catch (Exception e) when (e is COMException or InvalidCastException or TypeLoadException or NotImplementedException or UnauthorizedAccessException) { none = true; }
        return keys;
    }
    private void Press(SystemMediaTransportControlsButton b)
    {
        // It asks whether anybody is there: any of its keys but Stop says yes.
        if (film.Held && b is SystemMediaTransportControlsButton.Play) { film.GoOn(); return; }
        if (film.Deck is not { } deck) return;
        switch (b)
        {
            case SystemMediaTransportControlsButton.Play: if (!deck.On) film.Pressed(film.Toggle); break;
            case SystemMediaTransportControlsButton.Pause: if (deck.On) film.Pressed(film.Toggle); break;
            case SystemMediaTransportControlsButton.Stop: film.Close(); break;
            case SystemMediaTransportControlsButton.Next: film.Pressed(film.Next); break;
        }
        Tell();
    }
    public void Tell()
    {
        if (!film.Busy)
        {
            clock.Stop();
            told = null;
            if (keys == null) return;
            keys.DisplayUpdater.ClearAll();
            keys.DisplayUpdater.Update();
            keys.PlaybackStatus = MediaPlaybackStatus.Closed;
            keys.IsEnabled = false;
            return;
        }
        if (Keys() is not { } k) { clock.Stop(); return; }
        // Between two of them.
        if (film.Deck is not { } deck) return;
        k.IsEnabled = true;
        k.PlaybackStatus = deck.On ? MediaPlaybackStatus.Playing : MediaPlaybackStatus.Paused;
        k.IsNextEnabled = film.After;
        if (deck.Long <= 0 || DateTime.UtcNow - timed <= TimeSpan.FromSeconds(4)) return;
        timed = DateTime.UtcNow;
        var end = TimeSpan.FromSeconds(deck.Long);
        k.UpdateTimelineProperties(new() { StartTime = default, MinSeekTime = default, EndTime = end, MaxSeekTime = end, Position = TimeSpan.FromSeconds(Math.Clamp(deck.At, 0, deck.Long)) });
    }
    private static RandomAccessStreamReference Handed(BitmapSource picture)
    {
        var png = new PngBitmapEncoder { Frames = { BitmapFrame.Create(picture) } };
        using var bytes = new MemoryStream();
        png.Save(bytes);
        var there = new InMemoryRandomAccessStream();
        // (A .NET stream around it would close it with itself.)
        there.WriteAsync(bytes.ToArray().AsBuffer()).AsTask().Wait();
        there.Seek(0);
        return RandomAccessStreamReference.CreateFromStream(there);
    }
}

/// <summary>The film in a small window over all the others, while the app does something else.</summary>
public sealed class SmallFilm : Window
{
    private readonly Image picture = new() { Stretch = Stretch.Uniform };
    private readonly Grid tools = new() { Background = Solid("#73000000"), Visibility = Visibility.Collapsed };
    private readonly TextBlock said = Text("", 14, FontWeights.SemiBold, lines: 0);
    private readonly Border words;
    private readonly Button play;

    public SmallFilm(FilmPage film)
    {
        (Background, WindowStyle, ResizeMode, Topmost, ShowInTaskbar) = (Brushes.Black, WindowStyle.None, ResizeMode.CanResize, true, false);
        (Width, Height, MinWidth, MinHeight) = (420, 236, 260, 146);
        // Resized at its edges, moved by its picture.
        WindowChrome.SetWindowChrome(this, new() { CaptionHeight = 0, ResizeBorderThickness = new(6), GlassFrameThickness = new(0), CornerRadius = new(8) });
        var space = SystemParameters.WorkArea;
        (Left, Top) = (space.Right - Width - 16, space.Bottom - Height - 16);
        Button Act(string icon, string tip, Action act, double size = 40) { var b = Round(icon, tip, () => film.Pressed(act), bare: true, size: size); (b.Focusable, b.Margin) = (false, new(4)); return b; }
        play = Act("pause", "Pause (Space)", film.Toggle, 56);
        var big = Act("full", "Back to the big window (I)", film.Small);
        big.HorizontalAlignment = HorizontalAlignment.Left;
        var close = Act("close", "Close (Esc)", film.Close);
        close.HorizontalAlignment = HorizontalAlignment.Right;
        foreach (var b in new[] { big, close }) { b.VerticalAlignment = VerticalAlignment.Top; tools.Children.Add(b); }
        var middle = Row(Act("less", "Back 10 seconds (Left)", () => film.Skip(-10)), play, Act("more", "On 10 seconds (Right)", () => film.Skip(10)));
        (middle.HorizontalAlignment, middle.VerticalAlignment) = (HorizontalAlignment.Center, VerticalAlignment.Center);
        tools.Children.Add(middle);
        said.TextAlignment = TextAlignment.Center;
        words = new() { Child = said, Background = Solid("#A0000000"), CornerRadius = new(6), Padding = new(8, 2, 8, 4), Margin = new(12), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Bottom, IsHitTestVisible = false, Visibility = Visibility.Collapsed };
        Content = new Grid { Background = Brushes.Black, Children = { picture, words, tools } };
        MouseEnter += (_, _) => Buttons(true);
        MouseLeave += (_, _) => Buttons(false);
        MouseLeftButtonDown += (_, e) => { if (e.ClickCount == 2) film.Small(); else if (e.ButtonState == MouseButtonState.Pressed) DragMove(); };
        PreviewKeyDown += (_, e) => e.Handled = film.Press(e.Key);
        // Closed from outside (Alt+F4): the film ends with it.
        Closing += (_, _) => { if (film.IsSmall) Dispatcher.InvokeAsync(film.Close); };
    }
    public void Buttons(bool on) => tools.Visibility = on ? Visibility.Visible : Visibility.Collapsed;
    public void Draw(Deck d, ImageSource? shown, string line)
    {
        if (picture.Source != shown) picture.Source = shown;
        ((TextBlock)play.Content).Text = Glyph(d.On ? "pause" : "play");
        play.ToolTip = d.On ? "Pause (Space)" : "Play (Space)";
        AutomationProperties.SetName(play, d.On ? "Pause" : "Play");
        said.Text = line;
        words.Visibility = line == "" || tools.Visibility == Visibility.Visible ? Visibility.Collapsed : Visibility.Visible;
    }
}
