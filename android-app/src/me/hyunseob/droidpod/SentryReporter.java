package me.hyunseob.droidpod;

import android.content.Context;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;

/**
 * Opt-in Sentry crash reporting for the Android side, off by default.
 * No SDK: one envelope POST of the allowlist payload SentryScrub builds,
 * only when the owner turned it on AND saved their own DSN in Settings.
 * The DSN is owner config (Prefs), never hardcoded, never logged, and
 * redacted from DroidPod's own screen like the webhook secret.
 */
final class SentryReporter {
    private SentryReporter() {}

    /** Chains to the previous handler; reporting never blocks the crash. */
    static void install(Context ctx) {
        Context app = ctx.getApplicationContext();
        Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, crash) -> {
            try {
                if (Prefs.sentryEnabled(app)) {
                    String[] dsn = SentryScrub.parseDsn(Prefs.sentryDsn(app));
                    if (dsn != null) send(dsn, crash, Updater.currentVersion(app));
                }
            } catch (Throwable ignored) {
                // A crash reporter must never make a crash worse.
            }
            if (previous != null) previous.uncaughtException(thread, crash);
        });
    }

    private static void send(String[] dsn, Throwable crash, String version) {
        byte[] idBytes = new byte[16];
        new SecureRandom().nextBytes(idBytes);
        StringBuilder id = new StringBuilder();
        for (byte b : idBytes) id.append(String.format("%02x", b));
        long now = System.currentTimeMillis();
        String event = SentryScrub.crashEventJson(crash, version, now, id.toString());
        String body = "{\"event_id\":\"" + id + "\",\"sent_at\":\""
                + java.time.Instant.ofEpochMilli(now) + "\"}\n"
                + "{\"type\":\"event\",\"length\":" + event.getBytes(StandardCharsets.UTF_8).length + "}\n"
                + event;
        // Short, bounded, on the crashing thread: the process is ending.
        Thread sender = new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(dsn[0]).openConnection();
                conn.setConnectTimeout(3000);
                conn.setReadTimeout(3000);
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/x-sentry-envelope");
                conn.setRequestProperty("X-Sentry-Auth",
                        "Sentry sentry_version=7, sentry_client=droidpod/" + version
                                + ", sentry_key=" + dsn[1]);
                try (OutputStream out = conn.getOutputStream()) {
                    out.write(body.getBytes(StandardCharsets.UTF_8));
                }
                conn.getResponseCode();
            } catch (Exception ignored) {
                // Offline or rejected: the crash still ends as it would have.
            } finally {
                if (conn != null) conn.disconnect();
            }
        }, "droidpod-sentry");
        sender.start();
        try {
            sender.join(4000);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
    }
}
