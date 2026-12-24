using System.Windows;
using System.Windows.Media.Imaging;
using Microsoft.Win32;

namespace Nimbus;

/// <summary>The logo on the window and the taskbar, light or dark like Windows: Nimbus TV itself is always dark.</summary>
public static class Logo
{
    public static void Follow(Window w)
    {
        bool? worn = null;
        void Wear()
        {
            var dark = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 1) is 0;
            if (worn == dark) return;
            worn = dark;
            w.Icon = BitmapFrame.Create(new Uri($"pack://application:,,,/nimbustv-{(dark ? "dark" : "light")}.ico"));
        }
        SystemEvents.UserPreferenceChanged += (_, e) => { if (e.Category == UserPreferenceCategory.General) w.Dispatcher.BeginInvoke(Wear); };
        Wear();
    }
}
