package me.hyunseob.droidpod;

import java.net.URI;
import java.time.Instant;

/**
 * The scrubbed Sentry crash payload, with no Android imports so the
 * plain-JVM tests cover it. Allowlist only, mirroring tsfunnel/sentry.go:
 * pod, kind, release and our own class/method/line frames. The exception
 * message is never read — it can carry screen text, typed text or a
 * token — and neither is anything else about the phone or the call.
 */
final class SentryScrub {
    private SentryScrub() {}

    /** https://<publicKey>@<host>/<numericProjectId>, nothing else. */
    static boolean looksLikeDsn(String dsn) {
        return parseDsn(dsn) != null;
    }

    /** Returns {envelopeUrl, publicKey} or null. Never logs the DSN. */
    static String[] parseDsn(String dsn) {
        if (dsn == null) return null;
        try {
            URI u = new URI(dsn.trim());
            if (!"https".equals(u.getScheme()) || u.getHost() == null
                    || u.getUserInfo() == null || u.getUserInfo().contains(":")
                    || u.getQuery() != null || u.getFragment() != null) {
                return null;
            }
            String project = u.getPath() == null ? "" : u.getPath().replace("/", "");
            if (project.isEmpty() || !project.chars().allMatch(Character::isDigit)
                    || u.getUserInfo().isEmpty()) {
                return null;
            }
            String authority = u.getPort() > 0 ? u.getHost() + ":" + u.getPort() : u.getHost();
            return new String[] {
                "https://" + authority + "/api/" + project + "/envelope/",
                u.getUserInfo(),
            };
        } catch (Exception e) {
            return null;
        }
    }

    static String crashEventJson(Throwable crash, String version, long atMillis, String eventId) {
        StringBuilder frames = new StringBuilder();
        int kept = 0;
        if (crash != null) {
            for (StackTraceElement f : crash.getStackTrace()) {
                if (!f.getClassName().startsWith("me.hyunseob.droidpod.")) continue;
                if (kept > 0) frames.append(',');
                frames.append("{\"function\":\"")
                        .append(escape(f.getClassName() + "." + f.getMethodName()))
                        .append("\",\"lineno\":").append(Math.max(f.getLineNumber(), 0)).append('}');
                if (++kept == 20) break;
            }
        }
        String type = crash == null ? "Crash" : crash.getClass().getSimpleName();
        if (!type.matches("[A-Za-z0-9_$]+")) type = "Crash";
        return "{\"event_id\":\"" + escape(eventId) + "\""
                + ",\"timestamp\":\"" + Instant.ofEpochMilli(atMillis).toString() + "\""
                + ",\"platform\":\"other\",\"level\":\"fatal\",\"logger\":\"droidpod\""
                + ",\"release\":\"droidpod@" + escape(version) + "\""
                + ",\"environment\":\"production\""
                + ",\"tags\":{\"pod\":\"droidpod\",\"kind\":\"crash\"}"
                + ",\"fingerprint\":[\"crash\",\"" + type + "\"]"
                + ",\"exception\":{\"values\":[{\"type\":\"" + type + "\""
                + ",\"value\":\"DroidPod crashed\""
                + (kept > 0 ? ",\"stacktrace\":{\"frames\":[" + frames + "]}" : "")
                + "}]}}";
    }

    private static String escape(String s) {
        return s == null ? "" : s.replace("\\", "\\\\").replace("\"", "\\\"");
    }
}
