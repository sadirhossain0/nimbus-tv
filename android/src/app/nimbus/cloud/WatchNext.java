package app.nimbus.cloud;

import android.annotation.TargetApi;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.tv.TvContract;
import android.net.Uri;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * Android TV's "Play next" row on the home screen (Watch Next). The page sends the list it shows
 * as Continue watching; this adds, updates and removes our entries to match. Choosing one opens
 * the app with open=play:<title id>, and the page plays it where it was left.
 *
 * Only on Android TV 8+ (phones have no such row). If someone removed an entry from the row,
 * it isn't put back until they watch that title again.
 */
@TargetApi(26)
final class WatchNext {
    private WatchNext() {}

    private static final Object lock = new Object();

    static void sync(final Context c, final String json) {
        if (Build.VERSION.SDK_INT < 26 || !c.getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK)) return;
        new Thread(new Runnable() {
            public void run() {
                synchronized (lock) {
                    try {
                        apply(c, new JSONArray(json));
                    } catch (Throwable ignored) {
                        // No Watch Next on this TV (or it refused): nothing else depends on it.
                    }
                }
            }
        }, "watch-next").start();
    }

    private static void apply(Context c, JSONArray list) throws Exception {
        ContentResolver cr = c.getContentResolver();
        Uri all = TvContract.WatchNextPrograms.CONTENT_URI;
        // Ours, by title id: row id, whether it's still shown, and when it was last watched.
        Map<String, long[]> have = new HashMap<>();
        Cursor cur = cr.query(all, new String[] {
                TvContract.WatchNextPrograms._ID,
                TvContract.WatchNextPrograms.COLUMN_INTERNAL_PROVIDER_ID,
                TvContract.WatchNextPrograms.COLUMN_BROWSABLE,
                TvContract.WatchNextPrograms.COLUMN_LAST_ENGAGEMENT_TIME_UTC_MILLIS }, null, null, null);
        if (cur != null) {
            try {
                while (cur.moveToNext()) {
                    String id = cur.getString(1);
                    if (id != null) have.put(id, new long[] { cur.getLong(0), cur.getInt(2), cur.getLong(3) });
                }
            } finally {
                cur.close();
            }
        }
        Set<String> keep = new HashSet<>();
        for (int i = 0; i < list.length(); i++) {
            JSONObject e = list.getJSONObject(i);
            String id = e.getString("id");
            keep.add(id);
            long engaged = e.optLong("engaged", System.currentTimeMillis());
            long[] row = have.get(id);
            if (row != null && row[1] == 0) {
                // Removed from the home screen by the viewer: only back once they watch it again.
                if (engaged <= row[2]) continue;
                cr.delete(ContentUris.withAppendedId(all, row[0]), null, null);
                row = null;
            }
            ContentValues v = values(c, e, engaged);
            if (row != null) cr.update(ContentUris.withAppendedId(all, row[0]), v, null, null);
            else cr.insert(all, v);
        }
        for (Map.Entry<String, long[]> h : have.entrySet()) {
            // Finished or gone from the library; entries the viewer removed are left to the TV.
            if (!keep.contains(h.getKey()) && h.getValue()[1] != 0) cr.delete(ContentUris.withAppendedId(all, h.getValue()[0]), null, null);
        }
    }

    private static ContentValues values(Context c, JSONObject e, long engaged) {
        ContentValues v = new ContentValues();
        boolean episode = "episode".equals(e.optString("type"));
        v.put(TvContract.WatchNextPrograms.COLUMN_TYPE, episode ? TvContract.WatchNextPrograms.TYPE_TV_EPISODE : TvContract.WatchNextPrograms.TYPE_MOVIE);
        v.put(TvContract.WatchNextPrograms.COLUMN_WATCH_NEXT_TYPE, e.optBoolean("next")
                ? TvContract.WatchNextPrograms.WATCH_NEXT_TYPE_NEXT
                : TvContract.WatchNextPrograms.WATCH_NEXT_TYPE_CONTINUE);
        v.put(TvContract.WatchNextPrograms.COLUMN_TITLE, e.optString("title"));
        if (episode) {
            String et = e.optString("episodeTitle", "");
            if (!et.isEmpty()) v.put(TvContract.WatchNextPrograms.COLUMN_EPISODE_TITLE, et);
            if (e.has("season")) v.put(TvContract.WatchNextPrograms.COLUMN_SEASON_DISPLAY_NUMBER, String.valueOf(e.optInt("season")));
            if (e.has("episode")) v.put(TvContract.WatchNextPrograms.COLUMN_EPISODE_DISPLAY_NUMBER, String.valueOf(e.optInt("episode")));
        }
        String poster = e.optString("poster", "");
        if (!poster.isEmpty()) {
            v.put(TvContract.WatchNextPrograms.COLUMN_POSTER_ART_URI, poster);
            v.put(TvContract.WatchNextPrograms.COLUMN_POSTER_ART_ASPECT_RATIO, e.optBoolean("wide")
                    ? TvContract.WatchNextPrograms.ASPECT_RATIO_16_9
                    : TvContract.WatchNextPrograms.ASPECT_RATIO_2_3);
        }
        long pos = e.optLong("position"), dur = e.optLong("duration");
        if (dur > 0) {
            v.put(TvContract.WatchNextPrograms.COLUMN_LAST_PLAYBACK_POSITION_MILLIS, (int) Math.min(Integer.MAX_VALUE, pos));
            v.put(TvContract.WatchNextPrograms.COLUMN_DURATION_MILLIS, (int) Math.min(Integer.MAX_VALUE, dur));
        }
        v.put(TvContract.WatchNextPrograms.COLUMN_LAST_ENGAGEMENT_TIME_UTC_MILLIS, engaged);
        v.put(TvContract.WatchNextPrograms.COLUMN_INTERNAL_PROVIDER_ID, e.optString("id"));
        Intent open = c.getPackageManager().getLeanbackLaunchIntentForPackage(c.getPackageName());
        if (open == null) open = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        if (open != null) {
            open.putExtra("open", "play:" + e.optString("id"));
            v.put(TvContract.WatchNextPrograms.COLUMN_INTENT_URI, open.toUri(Intent.URI_INTENT_SCHEME));
        }
        return v;
    }
}
