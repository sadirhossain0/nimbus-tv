using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;

namespace Nimbus;

/// <summary>What a phone used as a remote sends (native/core/src/remote.rs), given to the keyboard here, and what it's told about the screen.</summary>
public partial class MainWindow
{
    private void ListenToPhones() => new Thread(() =>
    {
        while (true)
        {
            try
            {
                var a = Engine.Now("tvRemoteWait", new { });
                if (a.Num("phones") is not > 0 && !a.All("commands").Any()) continue;
                var shown = Dispatcher.Invoke(() =>
                {
                    foreach (var c in a.All("commands")) if (c["text"] is JsonNode t) PhoneTypes((string)t!); else PhonePresses(c.Str("key"));
                    return OnScreen();
                });
                Engine.Now("tvRemoteShown", shown);
            }
            catch (Problem) { Thread.Sleep(5000); }
            catch (TaskCanceledException) { return; }
        }
    }) { IsBackground = true, Name = "Phones" }.Start();

    private void PhoneTypes(string t)
    {
        var line = string.Join(' ', t.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (Keyboard.FocusedElement is PasswordBox p) { p.Password = line; return; }
        if (Keyboard.FocusedElement is TextBox { IsReadOnly: false } b) { b.Text = line; b.CaretIndex = line.Length; return; }
        if (!At("app")) return;
        Search();
        if (Here?.Entry is TextBox e) { e.Text = line; e.CaretIndex = line.Length; }
    }
    private void PhonePresses(string k)
    {
        if (k == "Home")
        {
            if (At("film")) film.Close();
            if (At("app")) Section(new() { ["call"] = "tvHome" });
            return;
        }
        var on = At("film");
        var key = k switch
        {
            "ArrowUp" => Key.Up, "ArrowDown" => Key.Down, "ArrowLeft" => Key.Left, "ArrowRight" => Key.Right, "Escape" => Key.Escape,
            // Nothing is on offer: it plays or stops, as the middle of a remote does.
            "Enter" => on && film is { Side: null, Held: false, Offered: "" } ? Key.Space : Key.Enter,
            "PlayPause" when on => Key.Space,
            "MediaPlay" when on && film.Deck is { On: false } => Key.Space,
            "MediaPause" when on && film.Deck is { On: true } => Key.Space,
            "MediaRewind" when on => Key.Left, "MediaFastForward" when on => Key.Right, _ => Key.None,
        };
        if (key == Key.None) return;
        if (on && film.Side == null && film.Press(key)) return;
        // Something has to have the keyboard before it can move.
        if (Keyboard.FocusedElement is null or Window) { Activate(); if (At("app")) Here?.Start(); }
        if ((Keyboard.PrimaryDevice.ActiveSource ?? PresentationSource.FromVisual(this)) is not { } from) return;
        foreach (var way in new[] { Keyboard.PreviewKeyDownEvent, Keyboard.PreviewKeyUpEvent })
            InputManager.Current.ProcessInput(new KeyEventArgs(Keyboard.PrimaryDevice, from, 0, key) { RoutedEvent = way });
    }
    private object OnScreen()
    {

        object? field = Keyboard.FocusedElement switch
        {
            PasswordBox p => new { label = Called(p, "Password"), value = "", secret = true },
            TextBox { IsReadOnly: false } b => new { label = Called(b, "Text"), value = b.Text },
            _ => null,
        };
        return new { screen = At("app") ? Here?.Kind ?? "" : stage, field, player = At("film") ? new { title = film.Called.Name, sub = film.Called.About, playing = film.Deck is { On: true } } : null };
    }
    private static string Called(FrameworkElement x, string or)
    {
        var name = AutomationProperties.GetName(x) is { Length: > 0 } n ? n : (AutomationProperties.GetLabeledBy(x) as TextBlock)?.Text;
        return name is { Length: > 0 } ? name : or;
    }
}
