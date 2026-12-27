package app.nimbus.cloud;

import android.app.Activity;
import android.app.UiModeManager;
import android.content.Context;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.Gravity;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.FrameLayout;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.datasource.BaseDataSource;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSourceException;
import androidx.media3.datasource.DataSpec;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Nimbus TV's native player (window.NimbusPlayer): ExoPlayer draws the video on a surface behind the
 * (transparent) web page, which keeps showing its own controls. Plays what Android's decoders can
 * (HEVC, MKV, multiple audio tracks), unlike the WebView's video element.
 *
 * Bytes come from Telegram through the page: the player asks window.__nimbusRange(id, key, start, end),
 * the page answers rangeData(id, base64) — the same reader, cache and offline copies as the web player.
 */
public class NativePlayer implements HostListener, PipListener {
    private static final int CHUNK = 1024 * 1024;
    private static final String PAGE_BG = "#0B0A10";

    private final Activity activity;
    private final WebView web;
    private final FrameLayout root;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AtomicInteger nextId = new AtomicInteger(1);
    private final ConcurrentHashMap<Integer, Pending> pending = new ConcurrentHashMap<>();

    private ExoPlayer player;
    private VlcPlayer vlc; // the app's own engine, when ExoPlayer can't decode the picture or read the file
    private String fileKey;
    private long fileSize;
    private boolean engineTried; // one switch per open
    // Casting (phones): the device the film plays on, through the engine; null when playing here.
    private Cast cast;
    private org.videolan.libvlc.RendererItem castTo;
    private String castName;
    private String exoSaw; // what ExoPlayer found wrong, for the error if the engine fails too
    private static final String ENGINE_PREFS = "nimbus-engine";
    private FrameLayout frame; // black, fills the screen; the picture sits centred in it
    private SurfaceView surface;
    private float aspect = 0f;
    private int orientationBefore = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
    private int uiFlagsBefore = 0;
    private final View.OnLayoutChangeListener relayout = new View.OnLayoutChangeListener() {
        public void onLayoutChange(View v, int l, int t, int r, int b, int ol, int ot, int or, int ob) {
            if (r - l != or - ol || b - t != ob - ot) layoutSurface();
        }
    };
    private volatile String state = "{\"open\":false}";
    private volatile String error = null;
    private volatile int session = 0;
    private volatile int soundMode = 0;
    private volatile boolean inPip = false;
    private Object soundFx; // android.media.audiofx.DynamicsProcessing (Android 9+)
    private final RemoteBridge remote;

    private static class Pending {
        final CountDownLatch done = new CountDownLatch(1);
        byte[] data;
        String error;
    }

    public NativePlayer(Activity activity, WebView web, FrameLayout root) {
        this.activity = activity;
        this.web = web;
        this.root = root;
        // Test builds only (debuggable): lets CI drive the page in an emulator. Release builds aren't.
        if ((activity.getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        // The phone remote (Settings → Phone remote) comes with Nimbus TV's native parts.
        remote = new RemoteBridge(activity, web);
        web.addJavascriptInterface(remote, "NimbusRemote");
        // The remote's search key: Search in the app (listening, where the device can), not global search.
        SearchKey.install(activity.getWindow(), new SearchKey.Handler() {
            public boolean onSearchKey() {
                NativePlayer.this.web.evaluateJavascript("window.dispatchEvent(new Event('nimbus-search-key'))", null);
                return true;
            }
        });
        // The "Stop casting" button in the notification.
        CastService.onStop = new Runnable() {
            public void run() {
                castStop();
            }
        };
    }

    // ---- called by the page -------------------------------------------------------------

    @JavascriptInterface
    public boolean available() {
        return true;
    }

    // ---- casting (phones) -----------------------------------------------------------------

    /** Phones and tablets with the engine: not on a TV (it is the big screen). */
    @JavascriptInterface
    public boolean castAvailable() {
        return !isTv();
    }

    /** Look for Chromecasts / Google TVs on the Wi-Fi while the device list is open. */
    @JavascriptInterface
    public void castScan(final boolean on) {
        main.post(new Runnable() {
            public void run() {
                try {
                    if (cast == null) cast = new Cast(activity);
                    cast.scan(on);
                } catch (Throwable ignored) {
                    // the engine couldn't start: the list stays empty
                }
            }
        });
    }

    /** [{id, name, type}] found so far. */
    @JavascriptInterface
    public String castDevices() {
        Cast c = cast;
        return c == null ? "[]" : c.devices();
    }

    /** Move what's playing to that device, from where it is now. */
    @JavascriptInterface
    public void castStart(final String id) {
        main.post(new Runnable() {
            public void run() {
                if (cast == null || frame == null || fileKey == null) return;
                org.videolan.libvlc.RendererItem r = cast.device(id);
                if (r == null) return;
                long at = position();
                releaseEngines();
                castTo = r;
                castName = cast.nameOf(r);
                error = null;
                if (surface != null) surface.setKeepScreenOn(false);
                CastService.start(activity, castName); // started from this tap, while the app is in front
                final int mine = ++session; // the old engine's updates stop
                startEngine(at, null);
                tick(mine);
            }
        });
    }

    /** Back to playing here, paused where the cast was. */
    @JavascriptInterface
    public void castStop() {
        main.post(new Runnable() {
            public void run() {
                if (castTo == null) return;
                long at = position();
                String key = fileKey;
                long size = fileSize;
                releaseEngines();
                castTo = null;
                castName = null;
                CastService.stop(activity);
                if (key == null) return;
                openNow(key, size, at);
                if (vlc != null) vlc.pause();
                if (player != null) player.pause();
                publish();
            }
        });
    }

    /** Where playback is, in ms. Main thread. */
    private long position() {
        if (player != null) return Math.max(0, player.getCurrentPosition());
        if (vlc != null) {
            try {
                JSONObject o = new JSONObject();
                vlc.describe(o);
                return Math.max(0, (long) (o.optDouble("pos", 0) * 1000));
            } catch (Exception ignored) {
            }
        }
        return 0;
    }

    /** Stops the engines but keeps the player's screen. */
    private void releaseEngines() {
        releaseSound();
        if (vlc != null) {
            vlc.release();
            vlc = null;
        }
        if (player != null) {
            player.release();
            player = null;
        }
    }

    /** Voice search with the remote's mic (see VoiceSearch). */
    @JavascriptInterface
    public boolean voiceAvailable() {
        return VoiceSearch.available(activity);
    }

    @JavascriptInterface
    public void voiceSearch() {
        main.post(new Runnable() {
            public void run() {
                VoiceSearch.start(activity, web);
            }
        });
    }

    /** Android TV home screen: the Play next row (see WatchNext). */
    @JavascriptInterface
    public void watchNext(String json) {
        WatchNext.sync(activity.getApplicationContext(), json);
    }

    /** The built-in video engine's version (loads it, so a broken engine shows up here). */
    @JavascriptInterface
    public String engineVersion() {
        try {
            return VlcPlayer.version();
        } catch (Throwable e) {
            return "error: " + e;
        }
    }

    /** Start playing a stored file. key: the page's file key; size: bytes; startSec: where to begin. */
    @JavascriptInterface
    public void open(final String key, final double size, final double startSec) {
        main.post(new Runnable() {
            public void run() {
                openNow(key, (long) size, (long) (startSec * 1000));
            }
        });
    }

    @JavascriptInterface
    public void play() {
        main.post(new Runnable() {
            public void run() {
                if (vlc != null) vlc.play();
                if (player != null) player.play();
                publish();
            }
        });
    }

    @JavascriptInterface
    public void pause() {
        main.post(new Runnable() {
            public void run() {
                if (vlc != null) vlc.pause();
                if (player != null) player.pause();
                publish();
            }
        });
    }

    @JavascriptInterface
    public void seek(final double sec) {
        main.post(new Runnable() {
            public void run() {
                if (vlc != null) vlc.seek(Math.max(0, (long) (sec * 1000)));
                if (player != null) player.seekTo(Math.max(0, (long) (sec * 1000)));
                publish();
            }
        });
    }

    /** Switch to the audio track group with this index (as listed in state().audio). */
    @JavascriptInterface
    public void setAudio(final int group) {
        main.post(new Runnable() {
            public void run() {
                if (vlc != null) {
                    vlc.setAudio(group); // the engine's own track id, as listed in state().audio
                    publish();
                    return;
                }
                if (player == null) return;
                List<Tracks.Group> groups = player.getCurrentTracks().getGroups();
                if (group < 0 || group >= groups.size()) return;
                Tracks.Group g = groups.get(group);
                if (g.getType() != C.TRACK_TYPE_AUDIO) return;
                player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                        .setOverrideForType(new TrackSelectionOverride(g.getMediaTrackGroup(), 0))
                        .build());
                publish();
            }
        });
    }

    /** Playback speed (0.25–4). */
    @JavascriptInterface
    public void setSpeed(final double speed) {
        main.post(new Runnable() {
            public void run() {
                float sp = (float) Math.max(0.25, Math.min(4.0, speed));
                if (vlc != null) vlc.setSpeed(sp);
                if (player != null) player.setPlaybackSpeed(sp);
            }
        });
    }

    /** Night mode and Clear voices need Android 9 (the audio effect they use). */
    /** Picture in picture: phones and tablets on Android 8+, not TVs. */
    @JavascriptInterface
    public boolean pipAvailable() {
        return android.os.Build.VERSION.SDK_INT >= 26 && !isTv()
                && activity.getPackageManager().hasSystemFeature(android.content.pm.PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    /** Shrink the video into a small window over other apps. */
    @JavascriptInterface
    public void enterPip() {
        main.post(new Runnable() {
            public void run() {
                enterPipNow();
            }
        });
    }

    @JavascriptInterface
    public boolean soundAvailable() {
        return android.os.Build.VERSION.SDK_INT >= 28;
    }

    /** 0 normal, 1 night mode (loud parts quieter, quiet ones louder), 2 clear voices. Kept for the next video. */
    @JavascriptInterface
    public boolean setSound(final int mode) {
        if (!soundAvailable()) return false;
        soundMode = mode;
        main.post(new Runnable() {
            public void run() {
                applySound();
            }
        });
        return true;
    }

    @JavascriptInterface
    public void close() {
        main.post(new Runnable() {
            public void run() {
                release();
            }
        });
    }

    /** Snapshot as JSON: open, pos, dur, buf (s), playing, buffering, ended, error, audio[], w, h. */
    @JavascriptInterface
    public String state() {
        return state;
    }

    @JavascriptInterface
    public void rangeData(int id, String base64) {
        Pending p = pending.remove(id);
        if (p == null) return;
        try {
            p.data = Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            p.error = "Bad data from the page";
        }
        p.done.countDown();
    }

    @JavascriptInterface
    public void rangeError(int id, String message) {
        Pending p = pending.remove(id);
        if (p == null) return;
        p.error = message == null ? "Read failed" : message;
        p.done.countDown();
    }

    // ---- player ---------------------------------------------------------------------------

    private void openNow(final String key, final long size, long startMs) {
        // The next episode goes to the same Chromecast, and the service keeps running (with the phone
        // locked Android wouldn't let it start again).
        org.videolan.libvlc.RendererItem keep = castTo;
        String keepName = castName;
        release(keep != null);
        castTo = keep;
        castName = keepName;
        final int mySession = ++session;
        error = null;
        aspect = 0f;
        frame = new FrameLayout(activity);
        frame.setBackgroundColor(Color.BLACK);
        frame.setFocusable(false);
        surface = new SurfaceView(activity);
        surface.setFocusable(false);
        surface.setKeepScreenOn(castTo == null); // casting: the phone may sleep
        frame.addView(surface, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER));
        frame.addOnLayoutChangeListener(relayout);
        root.addView(frame, 0, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.setBackgroundColor(Color.TRANSPARENT);
        Smooth.video(activity, castTo == null);
        enterFullscreen();
        fileKey = key;
        fileSize = size;
        engineTried = false;
        exoSaw = null;
        // A file that needed the engine before starts with it; so does everything while casting.
        if (castTo != null || activity.getSharedPreferences(ENGINE_PREFS, Context.MODE_PRIVATE).getBoolean(key, false)) {
            startEngine(startMs, null);
            tick(mySession);
            return;
        }

        // Sound the device can't decode itself (AC-3, E-AC-3, DTS, TrueHD on most phones; MP2 …)
        // goes through the app's own FFmpeg decoder instead of playing silently. "ON": the
        // device's decoders first, FFmpeg only for what they can't do.
        DefaultRenderersFactory renderers = new DefaultRenderersFactory(activity)
                .setEnableDecoderFallback(true)
                .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON);
        player = new ExoPlayer.Builder(activity, renderers)
                .setTrackSelector(new DefaultTrackSelector(activity))
                .setAudioAttributes(AudioAttributes.DEFAULT, true)
                .build();
        DataSource.Factory factory = new DataSource.Factory() {
            public DataSource createDataSource() {
                return new BridgeSource(key, size);
            }
        };
        player.setMediaSource(new ProgressiveMediaSource.Factory(factory)
                .createMediaSource(MediaItem.fromUri(Uri.parse("nimbus-stream://file/" + Uri.encode(key)))));
        player.setVideoSurfaceView(surface);
        applySound();
        player.addAnalyticsListener(new AnalyticsListener() {
            @Override
            public void onAudioSessionIdChanged(AnalyticsListener.EventTime t, int id) {
                applySound(); // the effect belongs to one audio session
            }
        });
        player.addListener(new Player.Listener() {
            @Override
            public void onPlayerError(PlaybackException e) {
                String why = e.getErrorCodeName() + (e.getMessage() != null ? ": " + e.getMessage() : "");
                // The file's form or its picture/sound is beyond ExoPlayer: the app's own engine takes
                // over. Reading errors (Telegram, the network) are not the format's fault, so they show.
                int c = e.errorCode;
                boolean format = (c >= 3000 && c < 4000) || (c >= 4000 && c < 5000);
                if (format && !engineTried) {
                    switchToEngine(why);
                    return;
                }
                error = why;
                publish();
            }

            @Override
            public void onTracksChanged(Tracks tracks) {
                // A picture the device can't decode plays as sound only, with no error: switch. That
                // includes a picture ExoPlayer doesn't even list (an unknown codec in MKV or AVI).
                if (!engineTried && !tracks.isEmpty() && noPicture(tracks)) {
                    switchToEngine("the device can't decode this video's picture (" + videoFormat(tracks) + ")");
                    return;
                }
                publish();
            }

            @Override
            public void onVideoSizeChanged(VideoSize size) {
                if (size.width > 0 && size.height > 0) {
                    aspect = size.width * size.pixelWidthHeightRatio / size.height;
                    layoutSurface();
                    // Phones: turn sideways for wide videos (TVs are always landscape).
                    if (!isTv()) {
                        activity.setRequestedOrientation(aspect >= 1f
                                ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                                : ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
                    }
                }
            }
        });
        player.prepare();
        if (startMs > 0) player.seekTo(startMs);
        player.setPlayWhenReady(true);
        tick(mySession);
    }

    /** No video track ExoPlayer can decode (Nimbus TV only plays videos, so there should be one). */
    private static boolean noPicture(Tracks tracks) {
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() != C.TRACK_TYPE_VIDEO) continue;
            for (int i = 0; i < g.length; i++) if (g.isTrackSupported(i)) return false;
        }
        return true;
    }

    private static String videoFormat(Tracks tracks) {
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() == C.TRACK_TYPE_VIDEO) {
                Format f = g.getTrackFormat(0);
                return f.sampleMimeType != null ? f.sampleMimeType : f.codecs != null ? f.codecs : "unknown";
            }
        }
        return "a kind the player doesn't know";
    }

    /** ExoPlayer gives up on this file: carry on at the same place with the app's own engine. */
    private void switchToEngine(final String why) {
        engineTried = true;
        exoSaw = why;
        final int mySession = session;
        // Not inside ExoPlayer's own callback: it is released here.
        main.post(new Runnable() {
            public void run() {
                if (mySession == session) switchNow(why);
            }
        });
    }

    private void switchNow(String why) {
        long at = 0;
        if (player != null) {
            at = Math.max(0, player.getCurrentPosition());
            releaseSound();
            player.release();
            player = null;
        }
        startEngine(at, why);
    }

    private void startEngine(long startMs, String why) {
        engineTried = true;
        if (why != null) exoSaw = why;
        final int mySession = session;
        int audioSession = 0;
        if (android.os.Build.VERSION.SDK_INT >= 21) {
            android.media.AudioManager am = (android.media.AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) audioSession = am.generateAudioSessionId();
        }
        final String key = fileKey;
        try {
            vlc = new VlcPlayer(activity, surface, new VlcPlayer.Reader() {
                public byte[] read(long start, long end) throws IOException {
                    return readRange(key, start, end);
                }
            }, fileSize, startMs, audioSession, new VlcPlayer.Listener() {
                public void onVideoAspect(final float a) {
                    main.post(new Runnable() {
                        public void run() {
                            if (mySession != session) return;
                            aspect = a;
                            layoutSurface();
                            if (!isTv()) {
                                activity.setRequestedOrientation(a >= 1f
                                        ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                                        : ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
                            }
                        }
                    });
                }

                public void onFailed(final String engineWhy) {
                    main.post(new Runnable() {
                        public void run() {
                            if (mySession != session) return;
                            if (castTo != null) {
                                error = castName + " couldn't play this file, or the connection to it was lost.";
                            } else {
                                forgetEngine(key);
                                error = exoSaw != null ? exoSaw : engineWhy;
                            }
                            publish();
                        }
                    });
                }
            }, castTo != null ? cast.vlc() : null, castTo);
        } catch (IOException e) {
            vlc = null;
            error = (exoSaw != null ? exoSaw + "; " : "") + e.getMessage();
            publish();
            return;
        }
        if (castTo == null) activity.getSharedPreferences(ENGINE_PREFS, Context.MODE_PRIVATE).edit().putBoolean(key, true).apply();
        applySound();
        publish();
    }

    private void forgetEngine(String key) {
        activity.getSharedPreferences(ENGINE_PREFS, Context.MODE_PRIVATE).edit().remove(key).apply();
    }

    private void tick(final int mySession) {
        if (mySession != session || (player == null && vlc == null)) return;
        publish();
        main.postDelayed(new Runnable() {
            public void run() {
                tick(mySession);
            }
        }, 250);
    }

    private void publish() {
        if (vlc != null) {
            try {
                JSONObject o = new JSONObject();
                o.put("open", true);
                vlc.describe(o);
                o.put("pip", inPip);
                if (castName != null) o.put("cast", castName);
                if (error != null) o.put("error", error);
                state = o.toString();
            } catch (Exception ignored) {
            }
            return;
        }
        if (player == null) {
            // Between ExoPlayer giving up and the engine starting, or the engine failed to start.
            state = frame != null && error != null
                    ? "{\"open\":true,\"error\":" + JSONObject.quote(error) + "}"
                    : "{\"open\":false}";
            return;
        }
        try {
            JSONObject o = new JSONObject();
            o.put("open", true);
            o.put("pos", player.getCurrentPosition() / 1000.0);
            long d = player.getDuration();
            o.put("dur", d == C.TIME_UNSET ? 0 : d / 1000.0);
            o.put("buf", player.getBufferedPosition() / 1000.0);
            o.put("playing", player.isPlaying());
            o.put("playWhenReady", player.getPlayWhenReady());
            o.put("buffering", player.getPlaybackState() == Player.STATE_BUFFERING);
            o.put("ended", player.getPlaybackState() == Player.STATE_ENDED);
            o.put("pip", inPip);
            if (error != null) o.put("error", error);
            JSONArray audio = new JSONArray();
            List<Tracks.Group> groups = player.getCurrentTracks().getGroups();
            int n = 0;
            for (int i = 0; i < groups.size(); i++) {
                Tracks.Group g = groups.get(i);
                if (g.getType() != C.TRACK_TYPE_AUDIO) continue;
                n++;
                Format f = g.getTrackFormat(0);
                String label = f.label;
                if ((label == null || label.isEmpty()) && f.language != null && !"und".equals(f.language)) {
                    label = new Locale(f.language).getDisplayLanguage(Locale.ENGLISH);
                }
                if (label == null || label.isEmpty()) label = "Track " + n;
                JSONObject t = new JSONObject();
                t.put("i", i);
                t.put("label", label);
                t.put("lang", f.language == null ? "und" : f.language);
                t.put("sel", g.isSelected());
                t.put("ok", g.isTrackSupported(0));
                audio.put(t);
            }
            o.put("audio", audio);
            if (player.getVideoSize() != null) {
                o.put("w", player.getVideoSize().width);
                o.put("h", player.getVideoSize().height);
            }
            state = o.toString();
        } catch (Exception ignored) {
        }
    }

    /** Letterbox: the largest rectangle with the video's shape that fits the screen. */
    private void layoutSurface() {
        if (frame == null || surface == null || aspect <= 0f) return;
        int w = frame.getWidth();
        int h = frame.getHeight();
        if (w == 0 || h == 0) return;
        int vw = w;
        int vh = Math.round(w / aspect);
        if (vh > h) {
            vh = h;
            vw = Math.round(h * aspect);
        }
        surface.setLayoutParams(new FrameLayout.LayoutParams(vw, vh, Gravity.CENTER));
        if (vlc != null) vlc.setWindowSize(vw, vh);
    }

    private boolean isTv() {
        UiModeManager m = (UiModeManager) activity.getSystemService(Context.UI_MODE_SERVICE);
        return m != null && m.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
    }

    /** The page's own full screen would cover the picture, so the player hides the bars itself. */
    @SuppressWarnings("deprecation")
    private void enterFullscreen() {
        View decor = activity.getWindow().getDecorView();
        orientationBefore = activity.getRequestedOrientation();
        uiFlagsBefore = decor.getSystemUiVisibility();
        decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    @SuppressWarnings("deprecation")
    private void exitFullscreen() {
        activity.getWindow().getDecorView().setSystemUiVisibility(uiFlagsBefore);
        activity.setRequestedOrientation(orientationBefore);
    }

    private void release() {
        release(false);
    }

    private void release(boolean keepCasting) {
        session++;
        if (castTo != null) {
            castTo = null;
            castName = null;
            if (!keepCasting) CastService.stop(activity);
        }
        releaseSound();
        if (vlc != null) {
            vlc.release();
            vlc = null;
        }
        if (player != null) {
            player.release();
            player = null;
        }
        if (frame != null) {
            frame.removeOnLayoutChangeListener(relayout);
            root.removeView(frame);
            frame = null;
            surface = null;
            Smooth.video(activity, false);
            exitFullscreen();
        }
        web.setBackgroundColor(Color.parseColor(PAGE_BG));
        for (Pending p : pending.values()) {
            p.error = "Closed";
            p.done.countDown();
        }
        pending.clear();
        state = "{\"open\":false}";
    }

    // ---- sound -----------------------------------------------------------------------------

    private void applySound() {
        releaseSound();
        if ((player == null && vlc == null) || soundMode == 0 || android.os.Build.VERSION.SDK_INT < 28) return;
        int id = vlc != null ? vlc.audioSession() : player.getAudioSessionId();
        if (id == 0) return;
        if (id == C.AUDIO_SESSION_ID_UNSET) return; // none yet (0 would be the whole device's sound)
        try {
            soundFx = SoundFx.create(id, soundMode);
        } catch (Throwable t) {
            soundFx = null; // the device refused it: the sound stays as it is
        }
    }

    private void releaseSound() {
        if (soundFx != null && android.os.Build.VERSION.SDK_INT >= 28) {
            try {
                ((android.media.audiofx.AudioEffect) soundFx).release();
            } catch (Throwable ignored) {
            }
        }
        soundFx = null;
    }

    /** Android 9+: a compressor over the player's sound (night mode), with the voice range lifted (clear voices). */
    private static final class SoundFx {
        static Object create(int sessionId, int mode) {
            boolean voices = mode == 2;
            android.media.audiofx.DynamicsProcessing.Config cfg = new android.media.audiofx.DynamicsProcessing.Config.Builder(
                    android.media.audiofx.DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION, 2,
                    voices, voices ? 4 : 0, // pre-EQ: rumble down, voices up
                    true, 1,                // one compressor band over everything
                    false, 0,
                    true)                   // limiter, so nothing clips
                    .build();
            if (voices) {
                float[][] eq = { { 200f, -6f }, { 1000f, 0f }, { 4000f, 6f }, { 20000f, 0f } };
                for (int i = 0; i < eq.length; i++) {
                    cfg.setPreEqBandAllChannelsTo(i, new android.media.audiofx.DynamicsProcessing.EqBand(true, eq[i][0], eq[i][1]));
                }
            }
            // inUse, cutoff Hz, attack ms, release ms, ratio, threshold dB, knee dB, noise gate dB, expander ratio, pre-gain, post-gain dB.
            // No automatic make-up gain here, so post-gain is set for the same result as the web version:
            // a quiet part at -41 dB comes up about 13 dB (night) or 8 dB (voices); a loud one at -13 dB stays put.
            cfg.setMbcBandAllChannelsTo(0, voices
                    ? new android.media.audiofx.DynamicsProcessing.MbcBand(true, 20000f, 5f, 250f, 3f, -27f, 12f, -90f, 1f, 0f, 8f)
                    : new android.media.audiofx.DynamicsProcessing.MbcBand(true, 20000f, 3f, 250f, 8f, -31f, 12f, -90f, 1f, 0f, 13f));
            // inUse, enabled, link group, attack ms, release ms, ratio, threshold dB, post-gain dB
            cfg.setLimiterAllChannelsTo(new android.media.audiofx.DynamicsProcessing.Limiter(true, true, 0, 1f, 60f, 10f, -2f, 0f));
            android.media.audiofx.DynamicsProcessing fx = new android.media.audiofx.DynamicsProcessing(0, sessionId, cfg);
            fx.setEnabled(true);
            return fx;
        }
    }

    @Override
    public void onHostPause() {
        main.post(new Runnable() {
            public void run() {
                // In the small window the film keeps playing; it stops when the app is really left.
                if (android.os.Build.VERSION.SDK_INT >= 24 && activity.isInPictureInPictureMode()) return;
                if (castTo != null) return; // on the Chromecast it carries on with the phone locked
                if (vlc != null) vlc.pause();
                if (player != null) player.pause();
                publish();
            }
        });
    }

    // ---- picture in picture (phones) -------------------------------------------------------

    private void enterPipNow() {
        if ((player == null && vlc == null) || !pipAvailable()) return;
        try {
            android.app.PictureInPictureParams.Builder b = new android.app.PictureInPictureParams.Builder();
            if (aspect > 0f) {
                // Android allows shapes between 1:2.39 and 2.39:1.
                float a = Math.max(1f / 2.39f, Math.min(2.39f, aspect));
                b.setAspectRatio(new android.util.Rational(Math.round(a * 1000), 1000));
            }
            activity.enterPictureInPictureMode(b.build());
        } catch (Throwable ignored) {
            // the device or its settings don't allow it
        }
    }

    @Override
    public void onHostUserLeave() {
        // Leaving the app (Home, recent apps) while a film plays: it carries on in a small window.
        boolean playing = vlc != null ? vlc.wantsToPlay()
                : player != null && player.getPlayWhenReady() && player.getPlaybackState() != Player.STATE_ENDED;
        if (playing && castTo == null) enterPipNow();
    }

    @Override
    public void onHostPipChanged(boolean pip) {
        inPip = pip;
        if (surface == null) return;
        if (pip) {
            surface.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER));
            if (vlc != null) {
                // The engine draws at a size it is told; give it the small window's once laid out.
                surface.post(new Runnable() {
                    public void run() {
                        if (vlc != null && surface != null && surface.getWidth() > 0) vlc.setWindowSize(surface.getWidth(), surface.getHeight());
                    }
                });
            }
        } else {
            layoutSurface();
        }
        publish();
    }

    @Override
    public void onHostStop() {
        // The small window was swiped away (or the app left without it): stop playing.
        main.post(new Runnable() {
            public void run() {
                if (castTo != null) return; // casting carries on; the notification stops it
                if (vlc != null) vlc.pause();
                if (player != null) player.pause();
                publish();
            }
        });
    }

    @Override
    public void onHostDestroy() {
        release();
        if (cast != null) cast.release();
        remote.stopServer();
    }

    // ---- bytes through the page ----------------------------------------------------------

    /** Blocks the loading thread until the page has read the range (or fails). */
    private byte[] readRange(String key, long start, long end) throws IOException {
        final int id = nextId.getAndIncrement();
        Pending p = new Pending();
        pending.put(id, p);
        final String js = "window.__nimbusRange&&window.__nimbusRange(" + id + "," + JSONObject.quote(key) + "," + start + "," + end + ")";
        main.post(new Runnable() {
            public void run() {
                web.evaluateJavascript(js, null);
            }
        });
        try {
            if (!p.done.await(60, TimeUnit.SECONDS)) {
                pending.remove(id);
                throw new IOException("Telegram took too long to answer");
            }
        } catch (InterruptedException e) {
            pending.remove(id);
            throw new java.io.InterruptedIOException();
        }
        if (p.error != null) throw new IOException(p.error);
        return p.data;
    }

    private class BridgeSource extends BaseDataSource {
        private final String key;
        private final long size;
        private Uri uri;
        private long pos;
        private long remaining;
        private byte[] buf;
        private int bufPos;
        private boolean opened;

        BridgeSource(String key, long size) {
            super(true);
            this.key = key;
            this.size = size;
        }

        @Override
        public long open(DataSpec spec) throws IOException {
            uri = spec.uri;
            transferInitializing(spec);
            pos = spec.position;
            if (pos > size) throw new DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE);
            remaining = spec.length != C.LENGTH_UNSET ? Math.min(spec.length, size - pos) : size - pos;
            buf = null;
            bufPos = 0;
            opened = true;
            transferStarted(spec);
            return remaining;
        }

        @Override
        public int read(byte[] target, int offset, int length) throws IOException {
            if (length == 0) return 0;
            if (remaining <= 0) return C.RESULT_END_OF_INPUT;
            if (buf == null || bufPos >= buf.length) {
                long want = Math.min(remaining, CHUNK);
                buf = readRange(key, pos, pos + want);
                bufPos = 0;
                if (buf == null || buf.length == 0) return C.RESULT_END_OF_INPUT;
            }
            int n = (int) Math.min(Math.min(length, buf.length - bufPos), remaining);
            System.arraycopy(buf, bufPos, target, offset, n);
            bufPos += n;
            pos += n;
            remaining -= n;
            bytesTransferred(n);
            return n;
        }

        @Override
        public Uri getUri() {
            return uri;
        }

        @Override
        public void close() {
            buf = null;
            if (opened) {
                opened = false;
                transferEnded();
            }
        }
    }
}
