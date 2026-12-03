package com.yasjoy.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

public class MainActivity extends Activity {
    private WebView web;
    private String startUrl = "https://tapjoy-elp.pages.dev/";

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        try {
            ApplicationInfo ai = getPackageManager().getApplicationInfo(getPackageName(), PackageManager.GET_META_DATA);
            if (ai.metaData != null && ai.metaData.getString("startUrl") != null) startUrl = ai.metaData.getString("startUrl");
        } catch (Exception ignored) {}
        getWindow().setStatusBarColor(Color.parseColor("#031046"));
        getWindow().setNavigationBarColor(Color.parseColor("#031046"));

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#031046"));
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((v, ins) -> {
                android.graphics.Insets s = ins.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                v.setPadding(s.left, s.top, s.right, s.bottom);
                return WindowInsets.CONSUMED;
            });
        }

        WebSettings st = web.getSettings();
        st.setJavaScriptEnabled(true);
        st.setDomStorageEnabled(true);
        st.setDatabaseEnabled(true);
        st.setCacheMode(WebSettings.LOAD_DEFAULT);
        st.setMediaPlaybackRequiresUserGesture(false);
        st.setSupportMultipleWindows(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                String h = u.getHost() == null ? "" : u.getHost();
                String sch = u.getScheme() == null ? "" : u.getScheme();
                boolean inside = (sch.equals("https") || sch.equals("http")) && (h.endsWith("pages.dev") || h.endsWith("firebaseapp.com") || h.endsWith("googleapis.com") || h.endsWith("gstatic.com"));
                if (inside || sch.equals("about") || sch.equals("blob") || sch.equals("data")) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) {
                    v.loadData("<html><body style='background:#031046;color:#fff;font-family:sans-serif;text-align:center;padding-top:30vh'><h2>No connection</h2><p>Check your internet and reopen the app.</p></body></html>", "text/html", "utf-8");
                }
            }
            @Override public void onPageStarted(WebView v, String url, Bitmap f) { super.onPageStarted(v, url, f); }
        });

        if (b != null) web.restoreState(b); else web.loadUrl(startUrl);
    }

    @Override protected void onSaveInstanceState(Bundle o) { super.onSaveInstanceState(o); if (web != null) web.saveState(o); }
    @Override public void onBackPressed() { if (web != null && web.canGoBack()) web.goBack(); else super.onBackPressed(); }
    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }
}
