package me.hyunseob.droidpod;

final class TsBackoffTest {
    static void run() {
        Check.eq(3000L, TsBackoff.restartDelayMs(0), "backoff first");
        Check.eq(6000L, TsBackoff.restartDelayMs(1), "backoff second");
        Check.eq(60000L, TsBackoff.restartDelayMs(10), "backoff cap");
    }
}
