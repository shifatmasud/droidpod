package me.hyunseob.droidpod;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Phone shell only: the ONE DroidPod UI is the Shade-DS web UI
 * (ui/src/App.tsx), shown here in a WebView from bundled assets and on
 * the web at /owner. First open for a new user is the setup screen in
 * that shared UI. Native code here is only the privileged bridge
 * (permissions, settings intents, screenshot consent, copy/share) and
 * a minimal error view if the WebView cannot load. There is no native
 * setup/home/settings screen.
 */
public class MainActivity extends Activity {
    private static final int REQ_NOTIFICATIONS = 1001;
    private static final int REQ_LEGACY_SCREENSHOT = 1002;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private int refreshTick;
    private final Runnable refresher = new Runnable() {
        @Override public void run() {
            if (refreshTick++ % 3 == 0) ControlClient.pollControl(MainActivity.this);
            handler.postDelayed(this, 1000);
        }
    };

    private WebView webView;
    private boolean darkMode;
    private long legacyConsentGen;
    private AlertDialog pendingSetupDialog;
    private AlertDialog updatePermissionDialog;
    /** The owner went to switch on install permission; resume the update on return. */
    private boolean updateAfterPermission;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        resolveTheme();
        getWindow().setBackgroundDrawable(new ColorDrawable(ShadeTheme.of(darkMode).surface1));
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);
        else if (Build.VERSION.SDK_INT >= 30) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
        if (!showWebUi()) showWebViewError();
        handleIncomingIntent(getIntent());
        BridgeService.ensureStarted(this);
    }

    private void resolveTheme() {
        String pref = getSharedPreferences(Prefs.PREFS, MODE_PRIVATE)
                .getString(Prefs.KEY_THEME_MODE, "system");
        boolean systemDark = (getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        darkMode = "dark".equals(pref) || (!"light".equals(pref) && systemDark);
    }

    private boolean showWebUi() {
        try {
            try (java.io.InputStream probe = getAssets().open("ownerui/index.html")) {
                if (probe.read() < 0) return false;
            }
            webView = new WebView(this);
            webView.setBackgroundColor(ShadeTheme.of(darkMode).surface1);
            webView.getSettings().setJavaScriptEnabled(true);
            webView.getSettings().setDomStorageEnabled(true);
            webView.getSettings().setAllowFileAccess(false);
            webView.getSettings().setAllowContentAccess(false);
            webView.addJavascriptInterface(new NativeBridge(), "DroidPodNative");
            webView.setWebViewClient(new WebViewClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                    String path = req.getUrl().getPath();
                    if (path == null || !path.startsWith("/owner/")) return null;
                    String asset = "ownerui" + path.substring("/owner".length());
                    if (asset.endsWith("/")) asset += "index.html";
                    try {
                        String mime = asset.endsWith(".js") ? "text/javascript"
                                : asset.endsWith(".css") ? "text/css"
                                : asset.endsWith(".png") ? "image/png"
                                : asset.endsWith(".svg") ? "image/svg+xml"
                                : asset.endsWith(".ico") ? "image/x-icon" : "text/html";
                        return new WebResourceResponse(mime, "utf-8", getAssets().open(asset));
                    } catch (Exception e) {
                        return null;
                    }
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                    return !"droidpod.local".equals(req.getUrl().getHost());
                }

                @Override
                public void onReceivedError(WebView view, WebResourceRequest req,
                                            android.webkit.WebResourceError error) {
                    if (req.isForMainFrame()) runOnUiThread(MainActivity.this::showWebViewError);
                }
            });
            webView.loadUrl("https://droidpod.local/owner/");
            setContentView(webView);
            return true;
        } catch (Exception e) {
            webView = null;
            return false;
        }
    }

    /** Minimal error only — never a second setup/home/settings UI. */
    private void showWebViewError() {
        ShadeTheme shade = ShadeTheme.of(darkMode);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(shade.surface1);
        int pad = dp(24);
        box.setPadding(pad, pad, pad, pad);
        TextView text = new TextView(this);
        text.setText("DroidPod could not load its interface.\nUpdate Android System WebView, then reopen DroidPod.");
        text.setTextColor(shade.content1);
        text.setTextSize(16);
        text.setGravity(Gravity.CENTER);
        box.addView(text);
        Button retry = new Button(this);
        retry.setText("Retry");
        retry.setMinHeight(dp(48));
        retry.setMinWidth(dp(48));
        retry.setOnClickListener(v -> { if (!showWebUi()) showWebViewError(); });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(16);
        box.addView(retry, lp);
        setContentView(box);
    }

    @Override
    protected void onDestroy() {
        if (isFinishing()) LegacyScreenCapture.cancelConsent(legacyConsentGen);
        if (pendingSetupDialog != null) pendingSetupDialog.dismiss();
        if (updatePermissionDialog != null) updatePermissionDialog.dismiss();
        if (webView != null) webView.destroy();
        super.onDestroy();
    }

    @Override
    protected void onResume() {
        super.onResume();
        PhoneAccessibilityService.dismissBlackScreenNow();
        if (!BridgeState.get().serviceRunning) BridgeService.ensureStarted(this);
        BridgeService.refreshPowerAndDataState(this);
        BridgeService.refreshAlertNotification(this);
        handler.post(refresher);
        if (updateAfterPermission) {
            updateAfterPermission = false;
            if (!UpdateRules.PERMISSION_MISSING.equals(Updater.blocker(this, false))) {
                startUpdate();
            } else {
                Toast.makeText(this, R.string.update_permission_still_off, Toast.LENGTH_LONG).show();
            }
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        handler.removeCallbacks(refresher);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleIncomingIntent(intent);
    }

    /** Tailscale settings by intent (adb provisioning): confirm first. */
    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        if (intent.getBooleanExtra(LegacyScreenCapture.EXTRA_AUTO_ASK, false)) {
            intent.removeExtra(LegacyScreenCapture.EXTRA_AUTO_ASK);
            if (Prefs.screenshotAutoAsk(this) && !Prefs.isPaused(this)) {
                handler.post(this::requestLegacyScreenshotConsent);
            }
        }
        String rawHost = intent.getStringExtra(Prefs.KEY_HOSTNAME);
        String rawKey = intent.getStringExtra(Prefs.KEY_AUTHKEY);
        if (rawHost == null && rawKey == null) return;
        intent.removeExtra(Prefs.KEY_HOSTNAME);
        intent.removeExtra(Prefs.KEY_AUTHKEY);
        String host = SetupExtras.cleanHostname(rawHost);
        String key = rawKey == null ? "" : rawKey.trim();
        if (!key.isEmpty() && !SetupExtras.isAuthKey(key)) {
            Toast.makeText(this, R.string.toast_ignored_bad_authkey, Toast.LENGTH_LONG).show();
            key = "";
        }
        boolean newHost = !host.isEmpty() && !host.equals(getSharedPreferences(Prefs.PREFS, MODE_PRIVATE)
                .getString(Prefs.KEY_HOSTNAME, Prefs.DEFAULT_HOSTNAME));
        if (!newHost && key.isEmpty()) return;
        if (pendingSetupDialog != null) pendingSetupDialog.dismiss();
        StringBuilder message = new StringBuilder(getString(R.string.dialog_incoming_intro)).append("\n");
        if (newHost) message.append("\n").append(getString(R.string.dialog_incoming_hostname, host));
        if (!key.isEmpty()) message.append("\n").append(getString(R.string.dialog_incoming_authkey));
        message.append("\n\n").append(getString(R.string.dialog_incoming_footer));
        final String applyHost = newHost ? host : null;
        final String applyKey = key.isEmpty() ? null : key;
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(R.string.dialog_incoming_title)
                .setMessage(message.toString())
                .setCancelable(false)
                .setNegativeButton(R.string.action_ignore, null)
                .setPositiveButton(R.string.action_apply,
                        (d, which) -> BridgeService.start(this, applyHost, applyKey))
                .create();
        dialog.setOnDismissListener(d -> { if (pendingSetupDialog == d) pendingSetupDialog = null; });
        dialog.show();
        if (dialog.getWindow() != null) {
            dialog.getWindow().getDecorView().setFilterTouchesWhenObscured(true);
        }
        for (int which : new int[] {AlertDialog.BUTTON_POSITIVE, AlertDialog.BUTTON_NEGATIVE}) {
            Button b = dialog.getButton(which);
            if (b != null) { b.setFilterTouchesWhenObscured(true); b.setMinHeight(dp(48)); b.setMinWidth(dp(48)); }
        }
        pendingSetupDialog = dialog;
    }

    // ---- Privileged actions the shared web UI asks for ----

    private void requestNotifications() {
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFICATIONS);
        } else {
            openNotificationSettings();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_NOTIFICATIONS || Build.VERSION.SDK_INT < 33) return;
        boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (!granted && !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
            openNotificationSettings();
        }
    }

    private void openNotificationSettings() {
        Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
        i.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
        open(i, new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri()));
    }

    private void requestBatteryExemption() {
        open(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, packageUri()),
                new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
    }

    /** Fresh check first; every outcome is named on screen, none is swallowed. */
    private void startUpdate() {
        Updater.checkThenStart(this, next -> runOnUiThread(() -> {
            if (isFinishing()) return;
            switch (next) {
                case UpdateRules.START:
                    break; // Downloading/installing shows in the update status.
                case UpdateRules.UP_TO_DATE:
                    Toast.makeText(this, getString(R.string.update_up_to_date, appVersionName()),
                            Toast.LENGTH_LONG).show();
                    break;
                case UpdateRules.PERMISSION_MISSING:
                    updatePermissionDialog = new AlertDialog.Builder(this)
                            .setTitle(R.string.update_permission_title)
                            .setMessage(R.string.dialog_update_permission_message)
                            .setNegativeButton(R.string.action_cancel, null)
                            .setPositiveButton(R.string.action_open_settings, (d, which) -> {
                                updateAfterPermission = true;
                                open(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, packageUri()),
                                        new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri()));
                            })
                            .show();
                    break;
                case UpdateRules.RUNNING:
                    Updater.showConfirmation();
                    Toast.makeText(this, R.string.update_already_running, Toast.LENGTH_LONG).show();
                    break;
                case UpdateRules.NOT_OFFICIAL:
                    Toast.makeText(this, R.string.update_not_official, Toast.LENGTH_LONG).show();
                    break;
                default:
                    Toast.makeText(this, R.string.update_status_failed, Toast.LENGTH_LONG).show();
                    break;
            }
        }));
    }

    private void startBlackScreen() {
        PhoneAccessibilityService ax = PhoneAccessibilityService.instance;
        if (ax == null || !ax.startBlackScreen()) {
            Toast.makeText(this, R.string.black_screen_unavailable, Toast.LENGTH_LONG).show();
            return;
        }
        if (!moveTaskToBack(true)) {
            ax.dismissBlackScreen(ax.blackScreen);
            Toast.makeText(this, R.string.black_screen_unavailable, Toast.LENGTH_LONG).show();
        }
    }

    private void requestLegacyScreenshotConsent() {
        if (!LegacyScreenCapture.isLegacy() || LegacyScreenCapture.ready()) return;
        MediaProjectionManager mgr =
                (MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);
        if (mgr == null) return;
        legacyConsentGen = LegacyScreenCapture.beginConsent();
        PhoneAccessibilityService.hideOverlayNow();
        try {
            startActivityForResult(mgr.createScreenCaptureIntent(), REQ_LEGACY_SCREENSHOT);
        } catch (Exception e) {
            LegacyScreenCapture.cancelConsent(legacyConsentGen);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_LEGACY_SCREENSHOT) return;
        new Thread(() -> {
            boolean ok = LegacyScreenCapture.onConsentResult(this, resultCode, data);
            runOnUiThread(() -> Toast.makeText(this,
                    ok ? R.string.toast_legacy_screenshot_on : R.string.toast_legacy_screenshot_off,
                    Toast.LENGTH_LONG).show());
        }, "droidpod-legacy-consent").start();
    }

    private void copy(String what, String value, boolean sensitive) {
        ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (cm == null || value == null || value.isEmpty()) return;
        ClipData clip = ClipData.newPlainText(what, value);
        if (sensitive) {
            PersistableBundle extras = new PersistableBundle();
            extras.putBoolean("android.content.extra.IS_SENSITIVE", true);
            clip.getDescription().setExtras(extras);
        }
        cm.setPrimaryClip(clip);
        if (Build.VERSION.SDK_INT < 33) {
            Toast.makeText(this, getString(R.string.toast_copied, what), Toast.LENGTH_SHORT).show();
        }
    }

    private void open(Intent intent, Intent fallback) {
        try {
            startActivity(intent);
        } catch (RuntimeException e) {
            if (fallback != null) open(fallback, null);
            else Toast.makeText(this, R.string.toast_cannot_open_screen, Toast.LENGTH_SHORT).show();
        }
    }

    private Uri packageUri() {
        return Uri.parse("package:" + getPackageName());
    }

    private String appVersionName() {
        String v = Updater.currentVersion(this);
        return v.isEmpty() ? "0.14.41" : v;
    }

    private int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    /** Same state/action shape as /owner/api/* — one UI, two transports. */
    public final class NativeBridge {
        @JavascriptInterface
        public String state() {
            try {
                BridgeState st = BridgeState.get();
                JSONArray clients = new JSONArray();
                for (BridgeState.ConnectedClient c : st.connectedClients) {
                    clients.put(new JSONObject()
                            .put("client_id", c.clientId)
                            .put("client_name", c.clientName)
                            .put("created_at", c.createdAt));
                }
                JSONArray scripts = new JSONArray();
                for (BridgeState.SavedScript sc : st.savedScripts) {
                    scripts.put(new JSONObject().put("name", sc.name)
                            .put("description", sc.description)
                            .put("approved", sc.approved).put("enabled", sc.enabled));
                }
                JSONObject control = new JSONObject()
                        .put("scripts", scripts)
                        .put("clients", clients)
                        .put("paused", Prefs.isPaused(MainActivity.this))
                        .put("pairing", new JSONObject()
                                .put("locked_for_ms", ControlClient.pairingLockRemainingMs()))
                        .put("script_policy", st.scriptPolicy.isEmpty() ? "saved_only" : st.scriptPolicy)
                        .put("effective_script_policy", st.effectiveScriptPolicy.isEmpty()
                                ? (st.scriptPolicy.isEmpty() ? "saved_only" : st.scriptPolicy)
                                : st.effectiveScriptPolicy);
                return new JSONObject()
                        .put("ok", true)
                        .put("csrf", "native")
                        .put("mcp_url", st.mcpUrl)
                        .put("control", control)
                        .put("phone", OwnerControl.state(MainActivity.this))
                        .put("theme_mode", darkMode ? "dark" : "light")
                        .put("version", appVersionName())
                        .toString();
            } catch (Exception e) {
                return "{\"ok\":false,\"error\":\"state_unavailable\"}";
            }
        }

        @JavascriptInterface
        public String action(String json) {
            try {
                JSONObject body = new JSONObject(json);
                switch (body.optString("action")) {
                    case "set_theme_mode": {
                        String mode = body.optString("mode");
                        if ("dark".equals(mode) || "light".equals(mode)) {
                            darkMode = "dark".equals(mode);
                            getSharedPreferences(Prefs.PREFS, MODE_PRIVATE).edit()
                                    .putString(Prefs.KEY_THEME_MODE, mode).apply();
                        }
                        break;
                    }
                    case "revoke":
                        new Thread(() -> {
                            try { ControlClient.revokeClient(MainActivity.this, body.optString("client_id")); }
                            catch (Exception ignored) {}
                            ControlClient.pollControl(MainActivity.this);
                        }, "droidpod-bridge-revoke").start();
                        break;
                    case "revoke_all":
                        new Thread(() -> {
                            try { ControlClient.revokeAll(MainActivity.this); }
                            catch (Exception ignored) {}
                            ControlClient.pollControl(MainActivity.this);
                            LegacyScreenCapture.release(MainActivity.this);
                        }, "droidpod-bridge-revoke-all").start();
                        break;
                    case "pairing_unlock":
                        new Thread(() -> {
                            try { ControlClient.unlockPairing(); } catch (Exception ignored) {}
                            ControlClient.pollControl(MainActivity.this);
                        }, "droidpod-bridge-unlock").start();
                        break;
                    case "set_script_policy":
                        new Thread(() -> {
                            try { ControlClient.setScriptPolicy(body.optString("script_policy"), false); }
                            catch (Exception ignored) {}
                            ControlClient.pollControl(MainActivity.this);
                        }, "droidpod-bridge-policy").start();
                        break;
                    case "request_notifications":
                        runOnUiThread(MainActivity.this::requestNotifications);
                        break;
                    case "request_battery":
                        runOnUiThread(MainActivity.this::requestBatteryExemption);
                        break;
                    case "enable_screenshots":
                        runOnUiThread(MainActivity.this::requestLegacyScreenshotConsent);
                        break;
                    case "stop_scripts":
                        new Thread(() -> {
                            try { ControlClient.stopRunningScripts(); } catch (Exception ignored) {}
                            ControlClient.pollControl(MainActivity.this);
                        }, "droidpod-bridge-stop-scripts").start();
                        break;
                    case "start_update":
                        runOnUiThread(MainActivity.this::startUpdate);
                        break;
                    case "black_screen":
                        runOnUiThread(MainActivity.this::startBlackScreen);
                        break;
                    case "copy_diagnostics":
                        runOnUiThread(() -> MainActivity.this.copy(getString(R.string.diag_title),
                                Diagnostics.report(MainActivity.this, BridgeState.get()), true));
                        break;
                    case "end_take_control":
                        ControlClient.controlPool.execute(() -> {
                            try { ControlClient.endTakeControl(); }
                            catch (Exception e) {
                                runOnUiThread(() -> Toast.makeText(MainActivity.this,
                                        R.string.take_control_error, Toast.LENGTH_LONG).show());
                            }
                            ControlClient.pollControl(MainActivity.this);
                        });
                        break;
                    default:
                        OwnerControl.action(MainActivity.this, body);
                        break;
                }
                return "{\"ok\":true}";
            } catch (Exception e) {
                return "{\"ok\":false,\"error\":\"action_failed\"}";
            }
        }

        @JavascriptInterface
        public void copy(String text) {
            runOnUiThread(() -> MainActivity.this.copy("DroidPod", text, false));
        }

        @JavascriptInterface
        public void share(String text) {
            runOnUiThread(() -> {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_TEXT, text);
                startActivity(Intent.createChooser(send, getString(R.string.mcp_url_share_title)));
            });
        }
    }
}
