package app.nimbus.cloud;

import android.app.Activity;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.SurfaceView;

import org.json.JSONArray;
import org.json.JSONObject;
import org.videolan.libvlc.LibVLC;
import org.videolan.libvlc.Media;
import org.videolan.libvlc.MediaPlayer;
import org.videolan.libvlc.RendererItem;
import org.videolan.libvlc.interfaces.IVLCVout;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The app's own video engine on Android (libVLC): plays what the device's decoders can't, such as
 * DivX/Xvid, MPEG-2, VC-1, WMV, RealMedia, or HEVC on a phone without it. NativePlayer uses ExoPlayer
 * first and switches to this when the file's picture can't be decoded or its container can't be read.
 *
 * libVLC reads the file over HTTP from a server on 127.0.0.1 inside the app (random token, this app
 * only), which takes the bytes from the page just as ExoPlayer does: same Telegram reader, cache and
 * offline copies. Subtitles stay with the page (libVLC's own are turned off so they don't show twice).
 */
final class VlcPlayer {
    interface Reader {
        byte[] read(long start, long end) throws IOException;
    }

    interface Listener {
        void onVideoAspect(float aspect);

        void onFailed(String why);
    }

    private static final int CHUNK = 1024 * 1024;
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d+)-(\\d*)");

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Reader reader;
    private final long size;
    private final Listener listener;
    private final String token;
    private final ServerSocket server;
    private final Set<Socket> sockets = Collections.synchronizedSet(new HashSet<Socket>());
    private final LibVLC vlc;
    private final boolean ownVlc;
    private final MediaPlayer mp;
    private final int audioSession;

    private volatile boolean closed;
    private volatile long pos;
    private volatile long length;
    private volatile boolean buffering = true;
    private volatile boolean ended;
    private volatile boolean wantPlay = true;
    private volatile int width;
    private volatile int height;
    private volatile int vouts;

    /** Main thread. Throws if libVLC can't start on this device. */
    VlcPlayer(Activity activity, SurfaceView surface, Reader reader, long size, long startMs, int audioSession,
              Listener listener) throws IOException {
        this(activity, surface, reader, size, startMs, audioSession, listener, null, null);
    }

    /**
     * Casting: plays through `shared` (the instance that found the device, kept by Cast) to `renderer`,
     * which libVLC streams to, converting what it can't play.
     */
    VlcPlayer(Activity activity, SurfaceView surface, Reader reader, long size, long startMs, int audioSession,
              Listener listener, LibVLC shared, RendererItem renderer) throws IOException {
        this.reader = reader;
        this.size = size;
        this.listener = listener;
        this.audioSession = audioSession;
        byte[] t = new byte[16];
        new SecureRandom().nextBytes(t);
        StringBuilder sb = new StringBuilder();
        for (byte b : t) sb.append(String.format(Locale.ROOT, "%02x", b));
        token = sb.toString();
        server = new ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"));
        Thread accept = new Thread(new Runnable() {
            public void run() {
                acceptLoop();
            }
        }, "nimbus-engine-http");
        accept.setDaemon(true);
        accept.start();

        ArrayList<String> opts = new ArrayList<>();
        opts.add("--aout=audiotrack");
        // Night mode / Clear voices attach to this session, as they do with ExoPlayer.
        if (audioSession > 0) opts.add("--audiotrack-session-id=" + audioSession);
        opts.add("--no-spu");
        opts.add("--no-sub-autodetect-file");
        opts.add("--network-caching=4000");
        opts.add("--http-reconnect");
        opts.add("--no-stats");
        opts.add("--no-lua");
        // Test builds: libVLC explains itself in the device log.
        if ((activity.getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) opts.add("-vv");
        ownVlc = shared == null;
        try {
            vlc = shared != null ? shared : new LibVLC(activity.getApplicationContext(), opts);
        } catch (Throwable e) {
            closeServer();
            throw new IOException("The video engine couldn't start: " + e);
        }
        mp = new MediaPlayer(vlc);
        if (renderer != null) mp.setRenderer(renderer); // before playing: the picture and sound go there
        IVLCVout vout = mp.getVLCVout();
        vout.setVideoView(surface);
        vout.attachViews(new IVLCVout.OnNewVideoLayoutListener() {
            public void onNewVideoLayout(IVLCVout v, int w, int h, int visibleW, int visibleH, int sarNum, int sarDen) {
                if (visibleW <= 0 || visibleH <= 0) return;
                width = visibleW;
                height = visibleH;
                float sar = sarNum > 0 && sarDen > 0 ? (float) sarNum / sarDen : 1f;
                VlcPlayer.this.listener.onVideoAspect(visibleW * sar / visibleH);
            }
        });
        if (surface.getWidth() > 0) vout.setWindowSize(surface.getWidth(), surface.getHeight());
        mp.setEventListener(new MediaPlayer.EventListener() {
            public void onEvent(MediaPlayer.Event e) {
                onVlcEvent(e);
            }
        });

        Media m = new Media(vlc, Uri.parse("http://127.0.0.1:" + server.getLocalPort() + "/v/" + token));
        m.setHWDecoderEnabled(true, false); // the device's decoder where it can, the app's own otherwise
        if (startMs > 0) m.addOption(":start-time=" + (startMs / 1000.0));
        mp.setMedia(m);
        m.release();
        pos = startMs;
        mp.play();
    }

    // ---- control (main thread) -------------------------------------------------------------------

    void play() {
        if (closed) return;
        wantPlay = true;
        if (ended) {
            ended = false;
            mp.stop();
            mp.play();
            mp.setTime(0);
        } else {
            mp.play();
        }
    }

    void pause() {
        if (closed) return;
        wantPlay = false;
        mp.pause();
    }

    void seek(long ms) {
        if (closed) return;
        ended = false;
        pos = ms;
        mp.setTime(ms);
    }

    void setSpeed(float speed) {
        if (!closed) mp.setRate(speed);
    }

    void setAudio(int id) {
        if (!closed) mp.setAudioTrack(id);
    }

    void setWindowSize(int w, int h) {
        if (!closed && w > 0 && h > 0) mp.getVLCVout().setWindowSize(w, h);
    }

    int audioSession() {
        return audioSession;
    }

    /** Playing, or about to (buffering after a press of Play). */
    boolean wantsToPlay() {
        return !closed && wantPlay && !ended;
    }

    /** Fills in the same fields as ExoPlayer's state, so the page can't tell them apart. */
    void describe(JSONObject o) throws Exception {
        long p = closed ? pos : Math.max(0, mp.getTime());
        if (!buffering || p > 0) pos = p;
        o.put("engine", "vlc");
        o.put("pos", pos / 1000.0);
        o.put("dur", length / 1000.0);
        o.put("buf", pos / 1000.0);
        boolean playing = !closed && mp.isPlaying();
        o.put("playing", playing);
        o.put("playWhenReady", wantPlay && !ended);
        o.put("buffering", wantPlay && buffering && !ended);
        o.put("ended", ended);
        JSONArray audio = new JSONArray();
        MediaPlayer.TrackDescription[] tracks = closed ? null : mp.getAudioTracks();
        int sel = closed ? -1 : mp.getAudioTrack();
        int n = 0;
        if (tracks != null) {
            for (MediaPlayer.TrackDescription t : tracks) {
                if (t.id < 0) continue; // "Disable"
                n++;
                JSONObject a = new JSONObject();
                String name = t.name == null ? "" : t.name;
                String lang = langOf(name);
                String label = name.replaceAll("^Track \\d+\\s*-?\\s*", "").replaceAll("[\\[\\]]", "").trim();
                if (label.isEmpty()) label = "Track " + n;
                a.put("i", t.id);
                a.put("label", label);
                a.put("lang", lang);
                a.put("sel", t.id == sel);
                a.put("ok", true);
                audio.put(a);
            }
        }
        o.put("audio", audio);
        if (width == 0 && !closed) {
            // The picture's size from the decoder, if the window hasn't reported it yet.
            org.videolan.libvlc.interfaces.IMedia.VideoTrack v = mp.getCurrentVideoTrack();
            if (v != null && v.width > 0) {
                o.put("w", v.width);
                o.put("h", v.height);
            }
        }
        if (width > 0) {
            o.put("w", width);
            o.put("h", height);
        }
        o.put("vouts", vouts);
    }

    /** "Track 2 - [French]" → "fr" (the page remembers languages per show). */
    private static String langOf(String name) {
        Matcher m = Pattern.compile("\\[([^\\]]+)\\]").matcher(name);
        while (m.find()) {
            String word = m.group(1).trim();
            for (String code : Locale.getISOLanguages()) {
                if (new Locale(code).getDisplayLanguage(Locale.ENGLISH).equalsIgnoreCase(word)) return code;
            }
        }
        return "und";
    }

    private void onVlcEvent(MediaPlayer.Event e) {
        if (closed) return;
        switch (e.type) {
            case MediaPlayer.Event.Buffering:
                buffering = e.getBuffering() < 100f;
                break;
            case MediaPlayer.Event.Playing:
                buffering = false;
                // Paused before playback had started (libVLC ignores that): pause now, so it doesn't play aloud.
                if (!wantPlay) mp.pause();
                break;
            case MediaPlayer.Event.LengthChanged:
                length = e.getLengthChanged();
                break;
            case MediaPlayer.Event.TimeChanged:
                pos = e.getTimeChanged();
                buffering = false;
                break;
            case MediaPlayer.Event.Vout:
                vouts = e.getVoutCount();
                break;
            case MediaPlayer.Event.EndReached:
                ended = true;
                break;
            case MediaPlayer.Event.EncounteredError:
                listener.onFailed("The video engine couldn't read this file either");
                break;
            default:
                break;
        }
    }

    /**
     * Stops everything. The server's sockets close first, so a read libVLC is waiting on ends at
     * once; libVLC itself is stopped and freed on another thread, as stopping can block a while.
     */
    void release() {
        if (closed) return;
        closed = true;
        closeServer();
        mp.setEventListener(null);
        try {
            mp.getVLCVout().detachViews();
        } catch (Throwable ignored) {
        }
        Thread t = new Thread(new Runnable() {
            public void run() {
                try {
                    mp.stop();
                    mp.release();
                    if (ownVlc) vlc.release();
                } catch (Throwable ignored) {
                }
            }
        }, "nimbus-engine-stop");
        t.setDaemon(true);
        t.start();
    }

    private void closeServer() {
        try {
            server.close();
        } catch (IOException ignored) {
        }
        synchronized (sockets) {
            for (Socket s : sockets) {
                try {
                    s.close();
                } catch (IOException ignored) {
                }
            }
            sockets.clear();
        }
    }

    // ---- the file over HTTP (127.0.0.1 only) -----------------------------------------------------

    private void acceptLoop() {
        while (!closed) {
            final Socket s;
            try {
                s = server.accept();
            } catch (IOException e) {
                return; // closed
            }
            sockets.add(s);
            Thread t = new Thread(new Runnable() {
                public void run() {
                    try {
                        serve(s);
                    } catch (IOException ignored) {
                        // libVLC hung up (a seek) or the player closed
                    } finally {
                        sockets.remove(s);
                        try {
                            s.close();
                        } catch (IOException ignored) {
                        }
                    }
                }
            }, "nimbus-engine-conn");
            t.setDaemon(true);
            t.start();
        }
    }

    private void serve(Socket s) throws IOException {
        s.setSoTimeout(120000);
        BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.ISO_8859_1));
        OutputStream out = s.getOutputStream();
        while (!closed) {
            String line = in.readLine();
            if (line == null || line.isEmpty()) return;
            String[] req = line.split(" ");
            String range = null;
            String h;
            while ((h = in.readLine()) != null && !h.isEmpty()) {
                int c = h.indexOf(':');
                if (c > 0 && h.substring(0, c).trim().equalsIgnoreCase("range")) range = h.substring(c + 1).trim();
            }
            if (req.length < 2 || !req[1].equals("/v/" + token) || !(req[0].equals("GET") || req[0].equals("HEAD"))) {
                write(out, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                return;
            }
            long start = 0;
            long end = size - 1;
            boolean partial = false;
            if (range != null) {
                Matcher m = RANGE.matcher(range);
                if (m.find()) {
                    partial = true;
                    start = Long.parseLong(m.group(1));
                    if (!m.group(2).isEmpty()) end = Math.min(end, Long.parseLong(m.group(2)));
                }
            }
            if (start >= size || start > end) {
                write(out, "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */" + size
                        + "\r\nContent-Length: 0\r\n\r\n");
                continue;
            }
            long len = end - start + 1;
            StringBuilder head = new StringBuilder();
            head.append(partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
            head.append("Content-Type: application/octet-stream\r\nAccept-Ranges: bytes\r\n");
            head.append("Content-Length: ").append(len).append("\r\n");
            if (partial) head.append("Content-Range: bytes ").append(start).append('-').append(end).append('/').append(size).append("\r\n");
            head.append("\r\n");
            write(out, head.toString());
            if (req[0].equals("HEAD")) continue;
            long at = start;
            while (at <= end && !closed) {
                long want = Math.min(end + 1 - at, CHUNK);
                byte[] data = reader.read(at, at + want);
                if (data == null || data.length == 0) throw new IOException("No data");
                int n = (int) Math.min(data.length, end + 1 - at);
                out.write(data, 0, n);
                at += n;
            }
            out.flush();
        }
    }

    private static void write(OutputStream out, String s) throws IOException {
        out.write(s.getBytes(StandardCharsets.ISO_8859_1));
        out.flush();
    }

    static String version() {
        LibVLC.loadLibraries();
        return LibVLC.version();
    }
}
