package app.nimbus.cloud;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

/**
 * window.NimbusRemote: lets Nimbus TV's page switch the phone remote's server (RemoteServer) on and
 * off and tell it what's on screen. Commands from the phone reach the page as
 * window.__nimbusRemote(json), and the number of phones connected as window.__nimbusRemoteClients(n).
 */
final class RemoteBridge implements RemoteServer.Host {
    private final Activity activity;
    private final WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());
    private RemoteServer server;

    RemoteBridge(Activity activity, WebView web) {
        this.activity = activity;
        this.web = web;
    }

    /** Starts serving (on the given port, or any free one); returns {port, urls} or {error}. */
    @JavascriptInterface
    public synchronized String start(String token, int port) {
        stopServer();
        JSONObject o = new JSONObject();
        try {
            server = new RemoteServer(this, token, Math.max(0, Math.min(65535, port)));
            JSONArray urls = new JSONArray();
            for (String a : RemoteServer.lanAddresses()) urls.put("http://" + a + ":" + server.port() + "/" + token);
            o.put("port", server.port());
            o.put("urls", urls);
        } catch (Exception e) {
            try {
                o.put("error", String.valueOf(e.getMessage()));
            } catch (Exception ignored) {
            }
        }
        return o.toString();
    }

    @JavascriptInterface
    public synchronized void stop() {
        stopServer();
        clients(0);
    }

    @JavascriptInterface
    public void state(String json) {
        RemoteServer s = server;
        if (s != null) s.push(json);
    }

    synchronized void stopServer() {
        if (server != null) {
            server.stop();
            server = null;
        }
    }

    // ---- RemoteServer.Host ----------------------------------------------------------------

    @Override
    public byte[] page() throws IOException {
        InputStream in = activity.getAssets().open("www/remote.html");
        try {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            for (int n; (n = in.read(buf)) > 0; ) b.write(buf, 0, n);
            return b.toByteArray();
        } finally {
            in.close();
        }
    }

    @Override
    public void command(String json) {
        js("window.__nimbusRemote&&window.__nimbusRemote(" + JSONObject.quote(json) + ")");
    }

    @Override
    public void clients(int count) {
        js("window.__nimbusRemoteClients&&window.__nimbusRemoteClients(" + count + ")");
    }

    private void js(final String code) {
        main.post(new Runnable() {
            public void run() {
                web.evaluateJavascript(code, null);
            }
        });
    }
}
