package app.nimbus.cloud;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Keeps a cast going with the phone locked or the app in the background: the film's bytes still come
 * from Telegram through the app, so Android mustn't stop it. Shows "Casting to …" with a Stop button.
 */
public class CastService extends Service {
    private static final String CHANNEL = "nimbus-cast";
    private static final int ID = 4711;
    private static final String STOP = "app.nimbus.cloud.CAST_STOP";
    private static final int ASKED = 4712;

    /** What the Stop button does (NativePlayer sets it). */
    static volatile Runnable onStop;

    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;

    static void start(Activity activity, String device) {
        // Android 13+: the notification (and its Stop button) needs permission; asked once, the cast works either way.
        if (Build.VERSION.SDK_INT >= 33
                && activity.checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            try {
                activity.requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, ASKED);
            } catch (Throwable ignored) {
            }
        }
        Intent i = new Intent(activity, CastService.class).putExtra("device", device);
        try {
            if (Build.VERSION.SDK_INT >= 26) activity.startForegroundService(i);
            else activity.startService(i);
        } catch (Throwable ignored) {
            // not allowed right now: the cast still plays while the app is open
        }
    }

    static void stop(Context ctx) {
        try {
            ctx.stopService(new Intent(ctx, CastService.class));
        } catch (Throwable ignored) {
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOP.equals(intent.getAction())) {
            Runnable r = onStop;
            if (r != null) r.run();
            stopSelf();
            return START_NOT_STICKY;
        }
        String device = intent == null ? null : intent.getStringExtra("device");
        Notification n = notification(device == null ? "your TV" : device);
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(ID, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(ID, n);
            }
        } catch (Throwable e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (wake == null) {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null) {
                wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "nimbus:cast");
                wake.setReferenceCounted(false);
                wake.acquire(6 * 60 * 60 * 1000L); // a long film, at most
            }
        }
        if (wifi == null) {
            try {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
                if (wm != null) {
                    @SuppressWarnings("deprecation")
                    int mode = Build.VERSION.SDK_INT >= 29 ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                    wifi = wm.createWifiLock(mode, "nimbus:cast");
                    wifi.setReferenceCounted(false);
                    wifi.acquire();
                }
            } catch (Throwable ignored) {
            }
        }
        // Killed by Android: the cast is gone with the app, so don't come back on our own.
        return START_NOT_STICKY;
    }

    @SuppressWarnings("deprecation")
    private Notification notification(String device) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) {
            if (nm != null) nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Casting", NotificationManager.IMPORTANCE_LOW));
            b = new Notification.Builder(this, CHANNEL);
        } else {
            b = new Notification.Builder(this);
        }
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent open = PendingIntent.getActivity(this, 0,
                new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), flags);
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, CastService.class).setAction(STOP), flags);
        b.setContentTitle("Casting to " + device)
                .setContentText("Nimbus TV keeps the film going while your phone is locked.")
                .setSmallIcon(android.R.drawable.ic_media_play) // a plain status-bar shape (the launcher icon can show blank)
                .setContentIntent(open)
                .setOngoing(true)
                .addAction(new Notification.Action.Builder(null, "Stop casting", stop).build());
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.build();
    }

    @Override
    public void onDestroy() {
        if (wake != null && wake.isHeld()) wake.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        wake = null;
        wifi = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
