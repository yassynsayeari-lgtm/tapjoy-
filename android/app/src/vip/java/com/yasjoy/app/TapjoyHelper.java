package com.yasjoy.app;

import android.app.Activity;
import android.webkit.WebView;

final class TapjoyHelper {
    static void show(Activity act, WebView web, String sdkKey, String uid, String placement) {
        act.runOnUiThread(() -> web.evaluateJavascript("window.__tjResult&&window.__tjResult('unsupported')", null));
    }
}
