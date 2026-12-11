package app.nimbus.cloud;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.speech.RecognizerIntent;
import android.webkit.WebView;

import org.json.JSONObject;

import java.lang.ref.WeakReference;
import java.util.ArrayList;

/**
 * Voice search with the remote's mic (Nimbus TV): shows the system's "Listening…" screen and hands
 * what was said to the page as a `nimbus-voice` event ({text} or {error}). The system recognizer
 * owns the microphone, so the app needs no microphone permission. Has no screen of its own.
 */
public class VoiceSearch extends Activity {
    private static final int LISTEN = 1;
    private static WeakReference<WebView> target = new WeakReference<>(null);

    private static Intent listenIntent() {
        return new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_WEB_SEARCH)
                .putExtra(RecognizerIntent.EXTRA_PROMPT, "Say a title, actor or genre")
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
    }

    /** Whether this device has a speech recognizer to hand the mic to. */
    public static boolean available(Context ctx) {
        return listenIntent().resolveActivity(ctx.getPackageManager()) != null;
    }

    /** Starts listening; the answer arrives on the page as a `nimbus-voice` event. */
    public static void start(Activity from, WebView web) {
        target = new WeakReference<>(web);
        // Not a "user leaving": that would put a playing film into picture-in-picture.
        from.startActivity(new Intent(from, VoiceSearch.class).addFlags(Intent.FLAG_ACTIVITY_NO_USER_ACTION));
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) return; // recreated while the recognizer is open: its answer still comes here
        try {
            startActivityForResult(listenIntent(), LISTEN);
        } catch (ActivityNotFoundException e) {
            send(null, "unavailable");
            finish();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != LISTEN) return;
        ArrayList<String> said = data == null ? null : data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        String text = said != null && !said.isEmpty() ? said.get(0) : null;
        if (text != null && !text.trim().isEmpty()) send(text.trim(), null);
        else send(null, resultCode == RESULT_OK ? "nothing" : "cancelled");
        finish();
        overridePendingTransition(0, 0);
    }

    private static void send(String text, String error) {
        final WebView web = target.get();
        if (web == null) return;
        JSONObject o = new JSONObject();
        try {
            if (text != null) o.put("text", text);
            if (error != null) o.put("error", error);
        } catch (Exception ignored) {
        }
        final String js = "window.dispatchEvent(new CustomEvent('nimbus-voice',{detail:" + o + "}))";
        web.post(new Runnable() {
            public void run() {
                web.evaluateJavascript(js, null);
            }
        });
    }
}
