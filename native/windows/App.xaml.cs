using System.Runtime.InteropServices;
using System.Threading;
using System.Windows;

namespace Nimbus;

public partial class App : Application
{
    private Mutex? only;
    /// <summary>"Restart" was pressed.</summary>
    public static bool Again { get; set; }
    private bool ending;

    /// <summary>Opened again while it's open already: that window comes to the front. Two at once would use one sign-in.</summary>
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        SessionEnding += (_, _) => ending = true;
        // The demo account runs beside the real one.
        if (e.Args.Contains("--demo")) return;
        only = new(true, Me.Name, out var first);
        var show = new EventWaitHandle(false, EventResetMode.AutoReset, Me.Name + " show");
        if (first)
        {
            ThreadPool.RegisterWaitForSingleObject(show, (_, _) => Dispatcher.InvokeAsync(() =>
            {
                if (MainWindow is not { } w) return;
                if (w.WindowState == WindowState.Minimized) w.WindowState = WindowState.Normal;
                w.Activate();
            }), null, -1, false);
            return;
        }
        // Windows lets only the program someone just started bring a window to the front, unless that one says so.
        AllowSetForegroundWindow(-1);
        show.Set();
        StartupUri = null;
        Shutdown();
    }
    protected override void OnExit(ExitEventArgs e)
    {
        base.OnExit(e);
        only?.Dispose();
        // Not for one that only showed the other's window, nor while Windows shuts down: the new version is still there the next time.
        if (ending || only != null && MainWindow == null) return;
        try
        {
            // A new version, checked by the engine, installs itself now: with the switches the current app uses.
            var file = (string?)Engine.Now("tvAboutReady", new { });
            if (file != null) System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(file, "--updated /S" + (Again ? " --force-run" : "")) { UseShellExecute = true });
            else if (Again) System.Diagnostics.Process.Start(Environment.ProcessPath!, Environment.GetCommandLineArgs().Contains("--demo") ? "--demo" : "");
        }
        catch (Exception x) when (x is System.ComponentModel.Win32Exception or Problem) { }
    }
    [DllImport("user32.dll")] private static extern bool AllowSetForegroundWindow(int process);
}
