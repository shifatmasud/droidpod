package me.hyunseob.droidpod;

/** Sentry crash payload: allowlist only, never the exception message. */
final class SentryScrubTest {
    static void run() {
        Check.that(!SentryScrub.looksLikeDsn(""), "empty DSN rejected");
        Check.that(!SentryScrub.looksLikeDsn("http://abc@o1.ingest.sentry.io/42"),
                "plain http DSN rejected");
        Check.that(!SentryScrub.looksLikeDsn("https://o1.ingest.sentry.io/42"),
                "DSN without public key rejected");
        Check.that(SentryScrub.looksLikeDsn("https://abc123@o1.ingest.sentry.io/42"),
                "https DSN accepted");

        RuntimeException boom = new RuntimeException("screen text hunter2 clipboard");
        boom.setStackTrace(new StackTraceElement[] {
                new StackTraceElement("me.hyunseob.droidpod.BridgeService", "start", "BridgeService.java", 42),
                new StackTraceElement("com.example.bank.Secret", "pay", "Secret.java", 7),
        });
        String event = SentryScrub.crashEventJson(boom, "0.13.1", 1766700000000L, "abc123");
        Check.that(!event.contains("hunter2") && !event.contains("clipboard")
                && !event.contains("bank") && !event.contains("Secret.java"),
                "crash event carries no message or foreign frames: " + event);
        Check.that(event.contains("\"release\":\"droidpod@0.13.1\""), "release in event");
        Check.that(event.contains("\"kind\":\"crash\""), "kind tag in event");
        Check.that(event.contains("BridgeService"), "own frame kept");
        Check.that(!event.contains("\"message\"") && !event.contains("\"user\"")
                && !event.contains("\"breadcrumbs\""), "no banned fields");
    }
}
