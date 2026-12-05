package com.yasjoy.app;

import android.app.Activity;
import android.webkit.WebView;
import com.tapjoy.TJActionRequest;
import com.tapjoy.TJConnectListener;
import com.tapjoy.TJError;
import com.tapjoy.TJPlacement;
import com.tapjoy.TJPlacementListener;
import com.tapjoy.Tapjoy;
import java.util.Hashtable;

/** Tapjoy offerwall through the native SDK (user app only). Result goes back to the page via window.__tjResult(status). */
final class TapjoyHelper {
    private static String connectedKey = "";
    private static TJPlacement current;

    static void show(final Activity act, final WebView web, final String sdkKey, final String uid, final String placement) {
        if (sdkKey == null || sdkKey.length() < 10 || uid == null || uid.isEmpty()) { report(act, web, "bad_config"); return; }
        final String pl = (placement == null || placement.isEmpty()) ? "offerwall" : placement;
        Tapjoy.setActivity(act);
        if (sdkKey.equals(connectedKey) && Tapjoy.isConnected()) { request(act, web, uid, pl); return; }
        Hashtable<String, Object> flags = new Hashtable<>();
        Tapjoy.connect(act.getApplicationContext(), sdkKey, flags, new TJConnectListener() {
            public void onConnectSuccess() { connectedKey = sdkKey; request(act, web, uid, pl); }
            public void onConnectFailure() { report(act, web, "connect_failed"); }
        });
    }

    private static void request(final Activity act, final WebView web, String uid, final String pl) {
        Tapjoy.setUserID(uid, null);
        act.runOnUiThread(() -> {
            Tapjoy.setActivity(act);
            current = Tapjoy.getPlacement(pl, new TJPlacementListener() {
                public void onRequestSuccess(TJPlacement p) { if (!p.isContentAvailable()) report(act, web, "no_content"); }
                public void onRequestFailure(TJPlacement p, TJError e) { report(act, web, "request_failed"); }
                public void onContentReady(TJPlacement p) { report(act, web, "shown"); p.showContent(); }
                public void onContentShow(TJPlacement p) { }
                public void onContentDismiss(TJPlacement p) { report(act, web, "closed"); }
                public void onPurchaseRequest(TJPlacement p, TJActionRequest r, String id) { }
                public void onRewardRequest(TJPlacement p, TJActionRequest r, String id, int qty) { }
                public void onClick(TJPlacement p) { }
            });
            current.requestContent();
        });
    }

    private static void report(final Activity act, final WebView web, final String status) {
        act.runOnUiThread(() -> web.evaluateJavascript("window.__tjResult&&window.__tjResult('" + status + "')", null));
    }
}
