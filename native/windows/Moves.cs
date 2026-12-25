using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Shapes;

namespace Nimbus;

/// <summary>Small answers to what's pointed at, reached with the keyboard or pressed. Windows' own switch for animations ("Animation effects") turns them all off.
/// Only places, turns and sizes are animated, which the graphics card does by itself.</summary>
public static class Moves
{
    private static bool On => SystemParameters.ClientAreaAnimation;
    private static readonly CubicEase Out = Eased();
    private static CubicEase Eased() { var e = new CubicEase { EasingMode = EasingMode.EaseOut }; e.Freeze(); return e; }
    private static void To(IAnimatable what, DependencyProperty p, double to, int ms, int after = 0) =>
        what.BeginAnimation(p, new DoubleAnimation(to, TimeSpan.FromMilliseconds(On ? ms : 0)) { EasingFunction = Out, BeginTime = TimeSpan.FromMilliseconds(On ? after : 0) });

    /// <summary>Told when the mouse comes and goes, or the keyboard.</summary>
    public static void Pointed(this Button b, Action<bool> says)
    {
        static bool Keys() => InputManager.Current.MostRecentInputDevice is KeyboardDevice;
        b.MouseEnter += (_, _) => says(true);
        b.MouseLeave += (_, _) => says(b.IsKeyboardFocused && Keys());
        b.GotKeyboardFocus += (_, _) => { if (Keys()) says(true); };
        b.LostKeyboardFocus += (_, _) => says(b.IsMouseOver);
    }

    /// <summary>What was there fades away from over it.</summary>
    public static void Fades(Border from, Brush what)
    {
        if (!On || !from.IsVisible) return;
        var over = new Border { Background = what, CornerRadius = from.CornerRadius, IsHitTestVisible = false };
        from.Child = over;
        var a = new DoubleAnimation(1, 0, TimeSpan.FromMilliseconds(200));
        a.Completed += (_, _) => { if (from.Child == over) from.Child = null; };
        over.BeginAnimation(UIElement.OpacityProperty, a);
    }
    /// <summary>What's below the top of a page comes in one after the other, once.</summary>
    public static void Arrives(FrameworkElement what, int n)
    {
        if (!On || what.RenderTransform != Transform.Identity) return;
        var (t, time, late) = (new TranslateTransform(), TimeSpan.FromMilliseconds(340), TimeSpan.FromMilliseconds(n * 45));
        what.RenderTransform = t;
        var (rise, seen) = (new DoubleAnimation(18, 0, time) { EasingFunction = Out, BeginTime = late }, new DoubleAnimation(0, 1, time) { EasingFunction = Out, BeginTime = late });
        // Until its turn it isn't seen. After, it's as it always is.
        what.Opacity = 0;
        seen.Completed += (_, _) => { what.Opacity = 1; what.BeginAnimation(UIElement.OpacityProperty, null); };
        t.BeginAnimation(TranslateTransform.YProperty, rise);
        what.BeginAnimation(UIElement.OpacityProperty, seen);
    }
    /// <summary>Letters that roll over, one after the other.</summary>
    public static (UIElement Words, Action<bool> Go) Roll(string words, Func<string, TextBlock> made)
    {
        var line = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
        List<TranslateTransform> all = [];
        const double High = 26;
        foreach (var c in words)
        {
            // Not cut off at the sides: some letters lean out.
            var g = new Grid();
            foreach (var at in new[] { 0, High })
            {
                var t = made(c == ' ' ? "\u00A0" : c.ToString());
                var m = new TranslateTransform();
                all.Add(m);
                t.RenderTransform = new TransformGroup { Children = { new TranslateTransform(0, at), m } };
                g.Children.Add(t);
            }
            line.Children.Add(g);
        }
        line.ClipToBounds = true;
        return (line, on => { for (var i = 0; i < all.Count; i++) To(all[i], TranslateTransform.YProperty, on ? -High : 0, 260, i / 2 * 16); });
    }
    /// <summary>An arrow that leaves while the next one comes.</summary>
    public static (UIElement Arrow, Action<bool> Go) Relay(double size)
    {
        var g = new Grid { ClipToBounds = true, VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center };
        var m = new TranslateTransform();
        var far = size * 1.6;
        foreach (var at in new[] { 0, -far })
        {
            var i = Look.Icon("go", size);
            i.RenderTransform = new TransformGroup { Children = { new TranslateTransform(at, 0), m } };
            g.Children.Add(i);
        }
        return (g, on => To(m, TranslateTransform.XProperty, on ? far : 0, 260));
    }
    /// <summary>A line drawn around what's in a button, out to the button's own edge.</summary>
    public static UIElement Traced(Button b, UIElement inside, Thickness room)
    {
        var line = new Rectangle { RadiusX = 10, RadiusY = 10, Stroke = Look.Solid("#B794FF"), StrokeThickness = 2, Margin = new(-room.Left, -room.Top, -room.Right, -room.Bottom), IsHitTestVisible = false, Opacity = 0 };
        b.Pointed(on =>
        {
            // In strokes' widths, which is how dashes are counted.
            var round = Math.Max(1, (line.ActualWidth + line.ActualHeight) * 2 / line.StrokeThickness);
            line.StrokeDashArray = [round, round];
            if (on) { line.BeginAnimation(Shape.StrokeDashOffsetProperty, null); line.StrokeDashOffset = round; line.Opacity = 1; }
            To(line, Shape.StrokeDashOffsetProperty, on ? 0 : round, on ? 340 : 200);
        });
        return new Grid { Children = { inside, line } };
    }
    /// <summary>Corners that open around it.</summary>
    public static UIElement Brackets(Button b, UIElement inside, double room)
    {
        var all = new Grid { Margin = new(-room), IsHitTestVisible = false, Opacity = 0 };
        List<ScaleTransform> sizes = [];
        foreach (var (h, v) in new[] { (0, 0), (1, 0), (0, 1), (1, 1) })
        {
            var s = new ScaleTransform(0.2, 0.2);
            sizes.Add(s);
            all.Children.Add(new Border
            {
                Width = 16, Height = 16, BorderBrush = Brushes.White, BorderThickness = new(h == 0 ? 2 : 0, v == 0 ? 2 : 0, h == 1 ? 2 : 0, v == 1 ? 2 : 0),
                HorizontalAlignment = h == 0 ? HorizontalAlignment.Left : HorizontalAlignment.Right, VerticalAlignment = v == 0 ? VerticalAlignment.Top : VerticalAlignment.Bottom,
                RenderTransformOrigin = new(h, v), RenderTransform = s
            });
        }
        b.Pointed(on =>
        {
            To(all, UIElement.OpacityProperty, on ? 1 : 0, 140);
            foreach (var s in sizes) { To(s, ScaleTransform.ScaleXProperty, on ? 1 : 0.2, 200); To(s, ScaleTransform.ScaleYProperty, on ? 1 : 0.2, 200); }
        });
        return new Grid { Children = { inside, all } };
    }
    /// <summary>A line drawn under a name, as with a pen.</summary>
    public static (UIElement Line, Action<bool> Go) Pen()
    {
        var s = new ScaleTransform(0, 1);
        return (new Border { Height = 2, CornerRadius = new(1), Background = Look.Warm, RenderTransformOrigin = new(0, 0.5), RenderTransform = s, Margin = new(0, 2, 0, 0) }, on => To(s, ScaleTransform.ScaleXProperty, on ? 1 : 0, 260));
    }
    /// <summary>Up, a little larger and a little aslant.</summary>
    public static void Lift(Button b)
    {
        if (b.RenderTransform is not TransformGroup { IsFrozen: false }) b.RenderTransform = new TransformGroup { Children = { new ScaleTransform(), new RotateTransform(), new TranslateTransform() } };
        b.Pointed(on =>
        {
            var all = ((TransformGroup)b.RenderTransform).Children;
            Panel.SetZIndex(b, on ? 1 : 0);
            To(all[0], ScaleTransform.ScaleXProperty, on ? 1.05 : 1, 180);
            To(all[0], ScaleTransform.ScaleYProperty, on ? 1.05 : 1, 180);
            To(all[1], RotateTransform.AngleProperty, on ? -1.2 : 0, 180);
            To(all[2], TranslateTransform.YProperty, on ? -4 : 0, 180);
        });
    }
    /// <summary>A plus: a quarter turn when pointed at, and a cross while what it opened is there.</summary>
    public static Action Plus(Button b, TextBlock icon, Action act)
    {
        var t = new RotateTransform();
        (icon.RenderTransform, icon.RenderTransformOrigin) = (t, new(0.5, 0.5));
        b.Pointed(on => To(t, RotateTransform.AngleProperty, on ? 90 : 0, 220));
        return () =>
        {
            To(t, RotateTransform.AngleProperty, 135, 220);
            // The form is a window of its own: this goes on when it's closed.
            try { act(); } finally { To(t, RotateTransform.AngleProperty, b.IsMouseOver ? 90 : 0, 220); }
        };
    }
    /// <summary>The line under where it is comes over from where it was.</summary>
    public static void Hop(FrameworkElement from, FrameworkElement to)
    {
        // (The one it leaves may be hidden by now; it still has its place.)
        if (!On || from.ActualWidth <= 0 || !to.IsVisible || to.ActualWidth <= 0) return;
        var away = from.TranslatePoint(new(), to).X;
        var (s, t) = (new ScaleTransform(), new TranslateTransform());
        to.RenderTransform = new TransformGroup { Children = { s, t } };
        t.BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(away, 0, TimeSpan.FromMilliseconds(280)) { EasingFunction = Out });
        s.BeginAnimation(ScaleTransform.ScaleXProperty, new DoubleAnimation(from.ActualWidth / to.ActualWidth, 1, TimeSpan.FromMilliseconds(280)) { EasingFunction = Out });
    }

    private static readonly Dictionary<string, bool> was = [];
    /// <summary>The arrow has become a tick: shown once, when it's only now done, not each time its page is made again.</summary>
    public static void Sent(Button b, string what, string state)
    {
        var done = state == "done";
        var before = was.TryGetValue(what, out var x) && !x;
        was[what] = done;
        if (!On || !done || !before || Icon(b.Content) is not { } icon) return;
        var (s, t) = (new ScaleTransform(), new TranslateTransform());
        (icon.RenderTransform, icon.RenderTransformOrigin) = (new TransformGroup { Children = { s, t } }, new(0.5, 0.5));
        var back = new BackEase { Amplitude = 0.6, EasingMode = EasingMode.EaseOut };
        var time = TimeSpan.FromMilliseconds(420);
        foreach (var p in new[] { ScaleTransform.ScaleXProperty, ScaleTransform.ScaleYProperty }) s.BeginAnimation(p, new DoubleAnimation(0.4, 1, time) { EasingFunction = back });
        t.BeginAnimation(TranslateTransform.YProperty, new DoubleAnimation(-14, 0, time) { EasingFunction = back });
        icon.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(160)));
    }
    private static TextBlock? Icon(object? x) => x switch
    {
        TextBlock t when t.FontFamily == Look.Icons => t,
        Panel p => p.Children.OfType<object>().Select(Icon).FirstOrDefault(i => i != null),
        _ => null
    };

    /// <summary>Every box that's ticked fills from its middle.</summary>
    public static void Boxes() => EventManager.RegisterClassHandler(typeof(CheckBox), System.Windows.Controls.Primitives.ToggleButton.CheckedEvent, new RoutedEventHandler((o, _) =>
    {
        // Not when a page shows what was ticked before: only for a press.
        if (!On || o is not CheckBox { IsLoaded: true } c || !(c.IsMouseOver || c.IsKeyboardFocused)) return;
        var box = Square(c);
        if (box == null) return;
        var s = new ScaleTransform();
        (box.RenderTransform, box.RenderTransformOrigin) = (s, new(0.5, 0.5));
        foreach (var p in new[] { ScaleTransform.ScaleXProperty, ScaleTransform.ScaleYProperty }) s.BeginAnimation(p, new DoubleAnimation(0.2, 1, TimeSpan.FromMilliseconds(200)) { EasingFunction = Out });
    }));
    /// <summary>The square of Windows' own box, whatever it's called in this version of it.</summary>
    private static FrameworkElement? Square(DependencyObject from)
    {
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(from); i++)
        {
            var x = VisualTreeHelper.GetChild(from, i);
            if (x is Border { ActualWidth: > 10 and < 28 } b && Math.Abs(b.ActualWidth - b.ActualHeight) < 2) return b;
            if (Square(x) is { } found) return found;
        }
        return null;
    }
}
