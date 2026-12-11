package app.nimbus.cloud;

import android.content.Context;
import android.net.wifi.WifiManager;

import org.json.JSONArray;
import org.json.JSONObject;
import org.videolan.libvlc.LibVLC;
import org.videolan.libvlc.RendererDiscoverer;
import org.videolan.libvlc.RendererItem;

import java.util.ArrayList;
import java.util.List;

/**
 * Casting (phones): finds Chromecasts and Google TVs on the Wi-Fi with the app's own video engine
 * (libVLC's network discovery), and holds the engine instance a cast plays through. libVLC speaks
 * the Cast protocol itself and converts what the Chromecast can't play. Main thread only.
 */
final class Cast {
    private final Context ctx;
    private LibVLC vlc;
    private final List<RendererDiscoverer> discoverers = new ArrayList<>();
    private final List<RendererItem> found = new ArrayList<>();
    private WifiManager.MulticastLock multicast;
    private boolean scanning;

    Cast(Context ctx) {
        this.ctx = ctx.getApplicationContext();
    }

    /** One engine instance for finding devices and casting to them (a device belongs to the instance that found it). */
    LibVLC vlc() {
        if (vlc == null) {
            ArrayList<String> opts = new ArrayList<>();
            opts.add("--no-spu");
            opts.add("--no-sub-autodetect-file");
            opts.add("--network-caching=4000");
            opts.add("--http-reconnect");
            opts.add("--no-stats");
            opts.add("--no-lua");
            vlc = new LibVLC(ctx, opts);
        }
        return vlc;
    }

    /** Start or stop looking. Looking needs multicast on Wi-Fi, which some phones filter out otherwise. */
    void scan(boolean on) {
        if (on == scanning) return;
        scanning = on;
        if (on) {
            try {
                WifiManager wm = (WifiManager) ctx.getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    multicast = wm.createMulticastLock("nimbus-cast");
                    multicast.setReferenceCounted(false);
                    multicast.acquire();
                }
            } catch (Throwable ignored) {
                // no Wi-Fi here; discovery may still work on Ethernet
            }
            try {
                for (RendererDiscoverer.Description d : RendererDiscoverer.list(vlc())) {
                    RendererDiscoverer rd = new RendererDiscoverer(vlc(), d.name);
                    rd.setEventListener(new RendererDiscoverer.EventListener() {
                        public void onEvent(RendererDiscoverer.Event e) {
                            onFound(e);
                        }
                    });
                    if (rd.start()) discoverers.add(rd);
                    else rd.release();
                }
            } catch (Throwable ignored) {
                // the engine couldn't start: no devices
            }
        } else {
            for (RendererDiscoverer rd : discoverers) {
                try {
                    rd.stop();
                    rd.release();
                } catch (Throwable ignored) {
                }
            }
            discoverers.clear();
            if (multicast != null) {
                try {
                    multicast.release();
                } catch (Throwable ignored) {
                }
                multicast = null;
            }
            // Devices found stay listed (and usable) until the next look.
        }
    }

    private synchronized void onFound(RendererDiscoverer.Event e) {
        RendererItem item = e.getItem();
        if (item == null) return;
        if (e.type == RendererDiscoverer.Event.ItemAdded) {
            for (RendererItem r : found) if (r.name.equals(item.name)) return;
            if (item.retain()) found.add(item);
        } else if (e.type == RendererDiscoverer.Event.ItemDeleted) {
            for (int i = 0; i < found.size(); i++) {
                RendererItem r = found.get(i);
                if (r.name.equals(item.name)) {
                    found.remove(i);
                    r.release();
                    break;
                }
            }
        }
    }

    /** [{id, name}] for the page. */
    synchronized String devices() {
        JSONArray a = new JSONArray();
        try {
            for (RendererItem r : found) {
                JSONObject o = new JSONObject();
                o.put("id", r.name);
                o.put("name", r.displayName != null && !r.displayName.isEmpty() ? r.displayName : r.name);
                o.put("type", r.type == null ? "" : r.type);
                a.put(o);
            }
        } catch (Exception ignored) {
        }
        return a.toString();
    }

    synchronized RendererItem device(String id) {
        for (RendererItem r : found) if (r.name.equals(id)) return r;
        return null;
    }

    String nameOf(RendererItem r) {
        return r.displayName != null && !r.displayName.isEmpty() ? r.displayName : r.name;
    }

    void release() {
        scan(false);
        synchronized (this) {
            for (RendererItem r : found) r.release();
            found.clear();
        }
        if (vlc != null) {
            final LibVLC v = vlc;
            vlc = null;
            Thread t = new Thread(new Runnable() {
                public void run() {
                    try {
                        v.release();
                    } catch (Throwable ignored) {
                    }
                }
            }, "nimbus-cast-stop");
            t.setDaemon(true);
            t.start();
        }
    }
}
