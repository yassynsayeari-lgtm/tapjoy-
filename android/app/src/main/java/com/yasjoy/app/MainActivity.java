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
import android.os.CancellationSignal;
import android.hardware.biometrics.BiometricPrompt;
import android.hardware.biometrics.BiometricManager;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.webkit.JavascriptInterface;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialException;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private WebView web;
    private boolean bio = false, unlocked = false, asking = false;
    private long stoppedAt = 0, coldAway = 0;
    private String startUrl = "https://tapjoy-elp.pages.dev/";
    private String trustedHost = "tapjoy-elp.pages.dev";
    private volatile boolean pageTrusted = true;

    /** True for pages of this app only (the app host and its sub-domains, over https). */
    private boolean isTrusted(String url) {
        if (url == null || url.isEmpty()) return true;
        try {
            Uri u = Uri.parse(url);
            String h = u.getHost();
            return "https".equals(u.getScheme()) && h != null && (h.equals(trustedHost) || h.endsWith("." + trustedHost));
        } catch (Exception e) { return false; }
    }
    private boolean trustedNow() { try { return web == null || isTrusted(web.getUrl()); } catch (Throwable t) { return true; } }
    /** Runs a native action on the UI thread, only while the page on screen is the app's own page. */
    private void ui(Runnable r) { runOnUiThread(() -> { if (trustedNow()) r.run(); }); }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        try {
            ApplicationInfo ai = getPackageManager().getApplicationInfo(getPackageName(), PackageManager.GET_META_DATA);
            if (ai.metaData != null && ai.metaData.getString("startUrl") != null) startUrl = ai.metaData.getString("startUrl");
            try { String th = Uri.parse(startUrl).getHost(); if (th != null && !th.isEmpty()) trustedHost = th; } catch (Exception ignored) {}
            bio = "true".equals(ai.metaData.getString("bio"));
            if ("true".equals(ai.metaData.getString("secure"))) getWindow().setFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE, android.view.WindowManager.LayoutParams.FLAG_SECURE);
        } catch (Exception ignored) {}
        getWindow().setStatusBarColor(Color.parseColor("#031046"));
        getWindow().setNavigationBarColor(Color.parseColor("#031046"));

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#031046"));
        WebView.setWebContentsDebuggingEnabled(false);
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
        st.setAllowFileAccess(false);
        st.setAllowContentAccess(false);
        st.setCacheMode(WebSettings.LOAD_DEFAULT);
        st.setMediaPlaybackRequiresUserGesture(false);
        st.setSupportMultipleWindows(false);
        st.setAllowFileAccessFromFileURLs(false);
        st.setAllowUniversalAccessFromFileURLs(false);
        st.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        st.setJavaScriptCanOpenWindowsAutomatically(false);
        st.setGeolocationEnabled(false);
        if (Build.VERSION.SDK_INT >= 26) st.setSafeBrowsingEnabled(true);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.addJavascriptInterface(new Object() {
            @JavascriptInterface public void googleSignIn() { ui(MainActivity.this::nativeGoogle); }
            @JavascriptInterface public long awayMs() { if (!pageTrusted) return 0; long v = coldAway; coldAway = 0; return v; }
            @JavascriptInterface public String bioState() { return pageTrusted ? getSharedPreferences("yj", MODE_PRIVATE).getString("bioUid", "") : ""; }
            @JavascriptInterface public void enrollBio(String uid) { if (uid == null || uid.length() > 128) return; ui(() -> enrollFingerprint(uid)); }
            @JavascriptInterface public void verifyBio() { ui(MainActivity.this::verifyFingerprint); }
            @JavascriptInterface public void clearBio() { if (pageTrusted) getSharedPreferences("yj", MODE_PRIVATE).edit().remove("bioUid").apply(); }
            @JavascriptInterface public void tapjoyShow(String sdkKey, String uid, String placement) { if (sdkKey == null || uid == null || sdkKey.length() > 200 || uid.length() > 128) return; ui(() -> TapjoyHelper.show(MainActivity.this, web, sdkKey, uid, placement)); }
            @JavascriptInterface public void pushToken() { ui(MainActivity.this::sendPushToken); }
        }, "YasjoyNative");
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCb != null) { fileCb.onReceiveValue(null); fileCb = null; }
                fileCb = cb;
                Intent it = new Intent(Intent.ACTION_GET_CONTENT);
                it.addCategory(Intent.CATEGORY_OPENABLE);
                it.setType("image/*");
                try { startActivityForResult(Intent.createChooser(it, "اختر صورة"), 4711); }
                catch (Exception e) { fileCb.onReceiveValue(null); fileCb = null; return false; }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                String h = u.getHost() == null ? "" : u.getHost();
                String sch = u.getScheme() == null ? "" : u.getScheme();
                boolean main = r.isForMainFrame();
                boolean inside = sch.equals("https") && (h.equals(trustedHost) || h.endsWith("." + trustedHost) || h.equals("yasjoy.firebaseapp.com") || (!main && (h.endsWith("googleapis.com") || h.endsWith("gstatic.com"))));
                if (inside || sch.equals("about") || sch.equals("blob") || sch.equals("data")) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) {
                    v.loadData("<html><body style='background:#031046;color:#fff;font-family:sans-serif;text-align:center;padding-top:30vh'><h2>No connection</h2><p>Check your internet and reopen the app.</p></body></html>", "text/html", "utf-8");
                }
            }
            @Override public void onPageStarted(WebView v, String url, Bitmap f) { super.onPageStarted(v, url, f); pageTrusted = isTrusted(url); }
            @Override public void onPageFinished(WebView v, String url) { super.onPageFinished(v, url); pageTrusted = isTrusted(url); }
        });

        { android.content.SharedPreferences sp = getSharedPreferences("yj", MODE_PRIVATE); long ls = sp.getLong("stopAt", 0), stt = sp.getLong("startAt", 0); coldAway = (ls > stt && ls > 0) ? System.currentTimeMillis() - ls : 0; }
        if (b != null) web.restoreState(b); else web.loadUrl(startUrl);
        if (bio && Build.VERSION.SDK_INT >= 28 && enrolled()) { web.setVisibility(View.INVISIBLE); askFingerprint(); }
    }

    /** Locked screen in the page asks for the fingerprint; on success it unlocks the page. */
    private void verifyFingerprint() {
        if (Build.VERSION.SDK_INT < 28 || asking) return;
        asking = true;
        BiometricPrompt.Builder pb = new BiometricPrompt.Builder(this).setTitle("YASJOY Admin").setSubtitle("Unlock");
        if (Build.VERSION.SDK_INT >= 30) pb.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
        else pb.setNegativeButton("Cancel", getMainExecutor(), (d, w) -> { asking = false; });
        pb.build().authenticate(new CancellationSignal(), getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r) { asking = false; js("window.__bioOk&&window.__bioOk()"); }
            @Override public void onAuthenticationError(int code, CharSequence msg) { asking = false; }
        });
    }

    private boolean enrolled() { return !getSharedPreferences("yj", MODE_PRIVATE).getString("bioUid", "").isEmpty(); }

    /** First login on this phone: the person scans their fingerprint once; from then on the app asks for it on every open. */
    private void enrollFingerprint(String uid) {
        if (Build.VERSION.SDK_INT < 28) { js("alert('البصمة تحتاج أندرويد 9 أو أحدث')"); return; }
        if (asking || uid == null || uid.isEmpty()) return;
        asking = true;
        BiometricPrompt.Builder pb = new BiometricPrompt.Builder(this).setTitle("YASJOY Admin").setSubtitle("Add your fingerprint to unlock the app");
        if (Build.VERSION.SDK_INT >= 30) pb.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
        else pb.setNegativeButton("Cancel", getMainExecutor(), (d, w) -> { asking = false; });
        pb.build().authenticate(new CancellationSignal(), getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r) {
                asking = false; unlocked = true;
                getSharedPreferences("yj", MODE_PRIVATE).edit().putString("bioUid", uid).apply();
                js("alert('✅ تم تفعيل البصمة')");
            }
            @Override public void onAuthenticationError(int code, CharSequence msg) {
                asking = false;
                String m = (code == 11 || code == 12) ? "لا توجد بصمة أو قفل شاشة مفعّل في الجهاز. فعّله من إعدادات الجهاز ثم أعد المحاولة." : "لم يتم تفعيل البصمة: " + msg;
                js("alert(" + JSONObject.quote(m) + ")");
            }
        });
    }

    /** Android 13+ notification permission, then FCM token -> window.__onPushToken(token). Silent no-op if Firebase is not configured. */
    private void sendPushToken() {
        try {
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED)
                requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 77);
            com.google.firebase.messaging.FirebaseMessaging.getInstance().getToken().addOnCompleteListener(t -> {
                try { if (t.isSuccessful() && t.getResult() != null) js("window.__onPushToken&&window.__onPushToken(" + JSONObject.quote(t.getResult()) + ")"); } catch (Throwable ignored) {}
            });
        } catch (Throwable ignored) {}
    }

    private void js(String code) { runOnUiThread(() -> { if (web != null) web.evaluateJavascript(code, null); }); }

    private void nativeGoogle() {
        try {
            GetSignInWithGoogleOption opt = new GetSignInWithGoogleOption.Builder("967065409063-13i651tud345pe0jc36e7lhmmst5d254.apps.googleusercontent.com").build();
            GetCredentialRequest req = new GetCredentialRequest.Builder().addCredentialOption(opt).build();
            CredentialManager.create(this).getCredentialAsync(this, req, new CancellationSignal(), getMainExecutor(),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override public void onResult(GetCredentialResponse r) {
                        Credential c = r.getCredential();
                        if (c instanceof CustomCredential && GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(c.getType())) {
                            String t = GoogleIdTokenCredential.createFrom(((CustomCredential) c).getData()).getIdToken();
                            js("window.__nativeGoogle&&window.__nativeGoogle(" + JSONObject.quote(t) + ")");
                        } else js("window.__nativeGoogleErr&&window.__nativeGoogleErr('Google sign-in is not available.')");
                    }
                    @Override public void onError(GetCredentialException e) {
                        String m = e.getClass().getSimpleName().contains("Cancellation") ? "" : "Google sign-in failed (" + e.getType() + "). Use email and password.";
                        js("window.__nativeGoogleErr&&window.__nativeGoogleErr(" + JSONObject.quote(m) + ")");
                    }
                });
        } catch (Exception e) {
            js("window.__nativeGoogleErr&&window.__nativeGoogleErr('Google sign-in failed.')");
        }
    }

    private void askFingerprint() {
        if (asking) return;
        asking = true;
        BiometricPrompt.Builder pb = new BiometricPrompt.Builder(this).setTitle("YASJOY Admin").setSubtitle("Fingerprint / device lock");
        if (Build.VERSION.SDK_INT >= 30) pb.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
        else pb.setNegativeButton("Cancel", getMainExecutor(), (d, w) -> { asking = false; finish(); });
        pb.build().authenticate(new CancellationSignal(), getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r) { asking = false; unlocked = true; web.setVisibility(View.VISIBLE); js("window.__bioOk&&window.__bioOk()"); }
            @Override public void onAuthenticationError(int code, CharSequence msg) {
                asking = false;
                // no sensor / nothing enrolled: do not lock the admin out
                if (code == 1 || code == 11 || code == 12 || code == 14) { unlocked = true; web.setVisibility(View.VISIBLE); }
                else finish();
            }
        });
    }

    @Override protected void onStop() { super.onStop(); stoppedAt = System.currentTimeMillis(); getSharedPreferences("yj", MODE_PRIVATE).edit().putLong("stopAt", stoppedAt).commit(); js("window.__away&&window.__away(true)"); }
    @Override protected void onStart() {
        super.onStart();
        getSharedPreferences("yj", MODE_PRIVATE).edit().putLong("startAt", System.currentTimeMillis()).apply();
        js("window.__away&&window.__away(false)");
        if (bio && enrolled() && unlocked && Build.VERSION.SDK_INT >= 28 && stoppedAt > 0 && System.currentTimeMillis() - stoppedAt > 300000) {
            unlocked = false; web.setVisibility(View.INVISIBLE); askFingerprint();
        }
    }

    @Override protected void onSaveInstanceState(Bundle o) { super.onSaveInstanceState(o); if (web != null) web.saveState(o); }
    private ValueCallback<Uri[]> fileCb;
    @Override protected void onActivityResult(int req, int res, Intent data) {
        if (req == 4711) {
            if (fileCb != null) {
                Uri[] r = null;
                if (res == RESULT_OK && data != null) {
                    if (data.getClipData() != null) { int n = data.getClipData().getItemCount(); r = new Uri[n]; for (int i = 0; i < n; i++) r[i] = data.getClipData().getItemAt(i).getUri(); }
                    else if (data.getData() != null) r = new Uri[]{ data.getData() };
                }
                fileCb.onReceiveValue(r); fileCb = null;
            }
            return;
        }
        super.onActivityResult(req, res, data);
    }
    @Override public void onBackPressed() { if (web != null && web.canGoBack()) web.goBack(); else super.onBackPressed(); }
    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }
}
