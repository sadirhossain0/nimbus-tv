package app.nimbus.cloud;

import android.view.ActionMode;
import android.view.KeyEvent;
import android.view.KeyboardShortcutGroup;
import android.view.Menu;
import android.view.MenuItem;
import android.view.MotionEvent;
import android.view.SearchEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;

import java.util.List;

/**
 * The remote's search key, when the page doesn't take it itself: Android asks the window to "search"
 * (onSearchRequested), which would otherwise open the system's global search. This passes everything
 * else straight to the activity and turns that request into Search in the app. Nimbus TV only.
 */
class SearchKey implements Window.Callback {
    interface Handler {
        /** True when the app handled it; false lets the system do its usual search. */
        boolean onSearchKey();
    }

    private final Window.Callback a;
    private final Handler h;

    static void install(Window w, Handler h) {
        Window.Callback cb = w.getCallback();
        if (cb != null && !(cb instanceof SearchKey)) w.setCallback(new SearchKey(cb, h));
    }

    private SearchKey(Window.Callback activity, Handler h) {
        this.a = activity;
        this.h = h;
    }

    @Override
    public boolean onSearchRequested() {
        return h.onSearchKey() || a.onSearchRequested();
    }

    @Override
    public boolean onSearchRequested(SearchEvent e) {
        return h.onSearchKey() || a.onSearchRequested(e);
    }

    // ---- everything else: the activity's own ------------------------------------------------

    public boolean dispatchKeyEvent(KeyEvent e) { return a.dispatchKeyEvent(e); }
    public boolean dispatchKeyShortcutEvent(KeyEvent e) { return a.dispatchKeyShortcutEvent(e); }
    public boolean dispatchTouchEvent(MotionEvent e) { return a.dispatchTouchEvent(e); }
    public boolean dispatchTrackballEvent(MotionEvent e) { return a.dispatchTrackballEvent(e); }
    public boolean dispatchGenericMotionEvent(MotionEvent e) { return a.dispatchGenericMotionEvent(e); }
    public boolean dispatchPopulateAccessibilityEvent(AccessibilityEvent e) { return a.dispatchPopulateAccessibilityEvent(e); }
    public View onCreatePanelView(int f) { return a.onCreatePanelView(f); }
    public boolean onCreatePanelMenu(int f, Menu m) { return a.onCreatePanelMenu(f, m); }
    public boolean onPreparePanel(int f, View v, Menu m) { return a.onPreparePanel(f, v, m); }
    public boolean onMenuOpened(int f, Menu m) { return a.onMenuOpened(f, m); }
    public boolean onMenuItemSelected(int f, MenuItem i) { return a.onMenuItemSelected(f, i); }
    public void onWindowAttributesChanged(WindowManager.LayoutParams p) { a.onWindowAttributesChanged(p); }
    public void onContentChanged() { a.onContentChanged(); }
    public void onWindowFocusChanged(boolean f) { a.onWindowFocusChanged(f); }
    public void onAttachedToWindow() { a.onAttachedToWindow(); }
    public void onDetachedFromWindow() { a.onDetachedFromWindow(); }
    public void onPanelClosed(int f, Menu m) { a.onPanelClosed(f, m); }
    public ActionMode onWindowStartingActionMode(ActionMode.Callback c) { return a.onWindowStartingActionMode(c); }
    public ActionMode onWindowStartingActionMode(ActionMode.Callback c, int t) { return a.onWindowStartingActionMode(c, t); }
    public void onActionModeStarted(ActionMode m) { a.onActionModeStarted(m); }
    public void onActionModeFinished(ActionMode m) { a.onActionModeFinished(m); }
    public void onProvideKeyboardShortcuts(List<KeyboardShortcutGroup> d, Menu m, int id) { a.onProvideKeyboardShortcuts(d, m, id); }
    public void onPointerCaptureChanged(boolean c) {
        if (android.os.Build.VERSION.SDK_INT >= 26) a.onPointerCaptureChanged(c);
    }
}
