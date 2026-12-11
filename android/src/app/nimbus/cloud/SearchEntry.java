package app.nimbus.cloud;

import android.app.Activity;
import android.app.SearchManager;
import android.content.Intent;
import android.os.Bundle;

/**
 * A search started outside the app ("search for … on Nimbus TV" with the Assistant, or another
 * app's search intent): opens Nimbus TV on Search with that text. Has no screen of its own.
 */
public class SearchEntry extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Intent in = getIntent();
        String q = in == null ? null : in.getStringExtra(SearchManager.QUERY);
        if (q == null && in != null) q = in.getStringExtra("query");
        q = q == null ? "" : q.replaceAll("\\s+", " ").trim();
        if (q.length() > 200) q = q.substring(0, 200);
        Intent open = new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .putExtra("open", "search:" + q);
        startActivity(open);
        finish();
    }
}
