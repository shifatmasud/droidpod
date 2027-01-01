package me.hyunseob.droidpod;

import android.app.KeyguardManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import org.json.JSONObject;

/**
 * The owner web UI's phone side. tsfunnel asks over the sealed local RPC
 * link (never an MCP tool, never reachable by a paired client): owner_state
 * reads every setting the app shows, owner_action changes one. Both pass
 * while paused, like pairing_code, so the owner can always resume.
 * The webhook secret never leaves the phone: state says only whether one
 * is set, and saving with an empty secret keeps the stored one unless
 * clear_secret is explicit.
 */
final class OwnerControl {
    private OwnerControl() {}

    static JSONObject state(Context ctx) throws Exception {
        BridgeState st = BridgeState.get();
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        KeyguardManager km = (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE);
        SharedPreferences sp = ctx.getSharedPreferences(Prefs.PREFS, Context.MODE_PRIVATE);
        JSONObject out = new JSONObject();
        out.put("paused", Prefs.isPaused(ctx));
        out.put("pairing_code", Prefs.getPairingCode(ctx));
        out.put("mcp_url", st.mcpUrl);
        out.put("funnel_ready", st.funnelReady);
        out.put("tailscale_online", st.tsOnline);
        out.put("network_mode", Prefs.networkMode(ctx));
        out.put("hostname", sp.getString(Prefs.KEY_HOSTNAME, Prefs.DEFAULT_HOSTNAME));
        out.put("sensitive_guard", Prefs.sensitiveGuardEnabled(ctx));
        org.json.JSONArray guardApps = new org.json.JSONArray();
        for (String entry : Prefs.sensitiveApps(ctx).added()) guardApps.put(entry);
        out.put("guard_apps", guardApps);
        out.put("show_overlay", Prefs.showOverlayEnabled(ctx));
        out.put("keep_screen_on", Prefs.keepScreenOn(ctx));
        out.put("hardware_pause", Prefs.hardwarePauseEnabled(ctx));
        out.put("webhook_url", Prefs.webhookUrl(ctx));
        out.put("webhook_secret_set", !Prefs.webhookSecret(ctx).isEmpty());
        out.put("webhook_packages", Prefs.webhookPackages(ctx));
        out.put("accessibility_enabled", PhoneAccessibilityService.instance != null);
        out.put("notification_listener_enabled", NotificationBridgeService.instance != null);
        out.put("battery_optimization_ignored",
                pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName()));
        android.app.NotificationManager nm =
                (android.app.NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        boolean postNotifs = nm == null || nm.areNotificationsEnabled();
        if (Build.VERSION.SDK_INT >= 33 && ctx.checkSelfPermission(
                android.Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            postNotifs = false;
        }
        out.put("post_notifications_granted", postNotifs);
        out.put("screen_on", pm != null && pm.isInteractive());
        out.put("is_locked", km != null && km.isKeyguardLocked());
        // Exact phone setup flow state, shared by phone WebView + web.
        out.put("setup_completed_once", sp.getBoolean(Prefs.KEY_SETUP_COMPLETED, false));
        out.put("accessibility_unbound", PhoneAccessibilityService.instance == null
                && Boolean.TRUE.equals(AccessibilityMonitor.configured(ctx)));
        out.put("notification_listener_granted", NotificationBridgeService.isGranted(ctx));
        out.put("auth_url", st.authUrl);
        out.put("setup_error", st.setupError);
        out.put("funnel_help_url", st.funnelHelpUrl);
        out.put("ts_start_error", st.tsStartError);
        out.put("cert_provisioning", st.certProvisioning);
        out.put("cert_error", st.certError);
        out.put("diagnostics", Diagnostics.report(ctx, st));
        out.put("app_version", Updater.currentVersion(ctx));
        out.put("service_running", st.serviceRunning);
        out.put("rpc_listening", st.rpcListening);
        out.put("control_result", st.controlResult);
        out.put("last_status", st.lastStatus);
        out.put("update_latest", st.updateLatest);
        out.put("update_phase", st.updatePhase);
        out.put("update_error", st.updateError);
        out.put("update_checking", st.updateChecking);
        out.put("update_check_failed", st.updateCheckFailed);
        out.put("update_checks", Prefs.updateChecksEnabled(ctx));
        out.put("agent_updates", Prefs.agentUpdatesEnabled(ctx));
        out.put("sentry_enabled", Prefs.sentryEnabled(ctx));
        out.put("sentry_dsn_set", !Prefs.sentryDsn(ctx).isEmpty());
        out.put("activity_last_at", st.activityLastAt);
        out.put("activity_last_client", st.activityLastClient);
        out.put("model", Build.MODEL);
        out.put("android", Build.VERSION.RELEASE);
        out.put("sdk", Build.VERSION.SDK_INT);
        if (LegacyScreenCapture.isLegacy()) {
            out.put("screenshot_consent", LegacyScreenCapture.ready() ? "granted" : "not_granted");
        }
        return out;
    }

    static JSONObject action(Context ctx, JSONObject p) throws Exception {
        String action = p.optString("action");
        JSONObject out = new JSONObject().put("ok", true).put("action", action);
        switch (action) {
            case "set_paused":
                BridgeService.setPaused(ctx, p.optBoolean("paused"));
                break;
            case "rotate_pairing_code":
                out.put("pairing_code", Prefs.rotatePairingCode(ctx));
                break;
            case "set_guard":
                Prefs.setSensitiveGuard(ctx, p.optBoolean("on"));
                break;
            case "set_overlay":
                Prefs.setShowOverlay(ctx, p.optBoolean("on"));
                if (!p.optBoolean("on")) PhoneAccessibilityService.hideOverlayNow();
                break;
            case "set_keep_screen":
                Prefs.setKeepScreenOn(ctx, p.optBoolean("on"));
                break;
            case "set_network_mode":
                BridgeService.setNetworkMode(ctx, p.optString("mode"));
                break;
            case "set_hostname": {
                String host = SetupExtras.cleanHostname(p.optString("hostname"));
                if (host.isEmpty()) {
                    throw BridgeException.guarded("invalid_hostname", "That hostname cannot be used.");
                }
                Intent svc = new Intent(ctx, BridgeService.class);
                svc.putExtra(Prefs.KEY_HOSTNAME, host);
                svc.putExtra(BridgeService.EXTRA_FORCE_RESTART, true);
                if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(svc);
                else ctx.startService(svc);
                out.put("hostname", host);
                break;
            }
            case "save_webhook": {
                String url = p.optString("url").trim();
                if (!url.isEmpty() && !Prefs.looksLikeWebhookUrl(url)) {
                    throw BridgeException.guarded("invalid_webhook_url", "That webhook URL cannot be used.");
                }
                String secret = p.optString("secret").trim();
                if (secret.isEmpty() && !p.optBoolean("clear_secret")) {
                    secret = Prefs.webhookSecret(ctx);
                }
                Prefs.saveWebhook(ctx, url, secret, p.optString("packages").trim());
                break;
            }
            case "test_webhook":
                if (Prefs.webhookUrl(ctx).isEmpty()) {
                    throw BridgeException.guarded("webhook_off", "Add a webhook URL first, then send a test.");
                }
                new Thread(() -> Webhooks.sendTestWebhook(ctx), "droidpod-webhook-test").start();
                break;
            case "set_guard_app": {
                String entry = p.optString("entry").trim().toLowerCase(java.util.Locale.ROOT);
                if (!SensitiveApps.isEntry(entry)) {
                    throw BridgeException.guarded("unknown_owner_action", "Unknown owner action.");
                }
                SensitiveApps list = Prefs.sensitiveApps(ctx);
                Prefs.saveSensitiveApps(ctx, p.optBoolean("on") ? list.protect(entry) : list.unprotect(entry));
                break;
            }
            case "set_hardware_pause":
                Prefs.setHardwarePause(ctx, p.optBoolean("on"));
                break;
            case "complete_setup":
                ctx.getSharedPreferences(Prefs.PREFS, Context.MODE_PRIVATE).edit()
                        .putBoolean(Prefs.KEY_SETUP_COMPLETED, true).apply();
                break;
            case "open_notification_access":
                openNotificationAccess(ctx);
                break;
            case "request_battery":
                openOnPhone(ctx, new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        android.net.Uri.parse("package:" + ctx.getPackageName())));
                break;
            case "open_app_info":
                openOnPhone(ctx, new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        android.net.Uri.parse("package:" + ctx.getPackageName())));
                break;
            case "open_url": {
                String url = p.optString("url");
                if (!SafeUrls.isTailscale(url)) {
                    throw BridgeException.guarded("unknown_owner_action", "Unknown owner action.");
                }
                openOnPhone(ctx, new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url)));
                break;
            }
            case "open_accessibility_settings":
                openAccessibilitySettings(ctx);
                break;
            case "open_app":
                // Screenshot consent is granted in the app, never remotely:
                // bring DroidPod forward so the owner taps Enable there.
                Intent app = new Intent(ctx, MainActivity.class);
                app.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                ctx.startActivity(app);
                break;
            case "check_funnel":
                new Thread(() -> Diagnostics.check(ctx.getApplicationContext(), BridgeState.get().childStartedAt), "droidpod-funnel-check").start();
                break;
            case "set_update_checks":
                Prefs.setUpdateChecks(ctx, p.optBoolean("on"));
                break;
            case "set_agent_updates":
                Prefs.setAgentUpdates(ctx, p.optBoolean("on"));
                break;
            case "save_sentry": {
                String dsn = p.optString("dsn").trim();
                if (!dsn.isEmpty() && !SentryScrub.looksLikeDsn(dsn)) {
                    throw BridgeException.guarded("invalid_sentry_dsn",
                            "That Sentry DSN cannot be used.");
                }
                Prefs.saveSentry(ctx, p.optBoolean("on"), dsn, p.optBoolean("clear_dsn"));
                ControlClient.pushSentry(ctx);
                break;
            }
            case "reset_tailscale":
                out.put("reset_started", BridgeService.resetTailscaleNode(ctx));
                break;
            default:
                throw BridgeException.guarded("unknown_owner_action", "Unknown owner action.");
        }
        out.put("state", state(ctx));
        return out;
    }

    private static void openOnPhone(Context ctx, Intent intent) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(intent);
    }

    private static boolean tryOpenOnPhone(Context ctx, Intent intent) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            if (ctx.getPackageManager().resolveActivity(intent, 0) == null) return false;
            ctx.startActivity(intent);
            return true;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private static Intent accessibilityIntent(Context ctx, String fragmentKey) {
        String component = new ComponentName(ctx, PhoneAccessibilityService.class).flattenToString();
        Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
        intent.putExtra(Intent.EXTRA_COMPONENT_NAME, component);
        Bundle args = new Bundle();
        args.putString(":settings:fragment_args_key", fragmentKey);
        intent.putExtra(":settings:show_fragment_args", args);
        intent.putExtra(":settings:fragment_args_key", fragmentKey);
        return intent;
    }

    private static void openAccessibilitySettings(Context ctx) {
        String component = new ComponentName(ctx, PhoneAccessibilityService.class).flattenToString();
        String brand = (Build.BRAND + " " + Build.MANUFACTURER).toLowerCase(java.util.Locale.ROOT);
        // Samsung One UI: land on Installed services, not Accessibility home.
        // The fragment_args_key alone only highlights a preference, and One UI
        // ignores that key, so it opened Accessibility home (seen on Galaxy
        // M02s, Android 10). Samsung exports a dedicated activity for the
        // installed-services list; try it first, then the highlight route.
        if (brand.contains("samsung")) {
            Intent installed = new Intent(Intent.ACTION_MAIN);
            installed.setComponent(new ComponentName("com.android.settings",
                    "com.android.settings.Settings$AccessibilityInstalledServiceActivity"));
            installed.putExtra(Intent.EXTRA_COMPONENT_NAME, component);
            Bundle args = new Bundle();
            args.putString(":settings:fragment_args_key", component);
            installed.putExtra(":settings:show_fragment_args", args);
            installed.putExtra(":settings:fragment_args_key", component);
            if (tryOpenOnPhone(ctx, installed)) return;
            if (tryOpenOnPhone(ctx,
                    accessibilityIntent(ctx, "com.samsung.accessibility.installed_service"))) {
                return;
            }
        }
        // Android 12+: DroidPod's own accessibility detail page when allowed.
        if (Build.VERSION.SDK_INT >= 31) {
            Intent detail = new Intent("android.settings.ACCESSIBILITY_DETAILS_SETTINGS");
            detail.putExtra(Intent.EXTRA_COMPONENT_NAME, component);
            if (tryOpenOnPhone(ctx, detail)) return;
        }
        // Other OEMs: Accessibility with DroidPod highlighted where supported.
        if (tryOpenOnPhone(ctx, accessibilityIntent(ctx, component))) return;
        openOnPhone(ctx, new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
    }

    private static void openNotificationAccess(Context ctx) {
        String component = new ComponentName(ctx, NotificationBridgeService.class).flattenToString();
        // Android 11+: DroidPod's own notification-access detail page.
        if (Build.VERSION.SDK_INT >= 30) {
            Intent detail = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS);
            detail.putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, component);
            if (tryOpenOnPhone(ctx, detail)) return;
        }
        Intent list = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        Bundle args = new Bundle();
        args.putString(":settings:fragment_args_key", component);
        list.putExtra(":settings:show_fragment_args", args);
        list.putExtra(":settings:fragment_args_key", component);
        if (tryOpenOnPhone(ctx, list)) return;
        openOnPhone(ctx, new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
    }
}
