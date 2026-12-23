package me.hyunseob.droidpod;

/** JVM tests for TsBackoff restart delays. */
final class TsBackoffTest {
    static void run() {
        Check.eq(3000L, TsBackoff.restartDelayMs(0), "first restart 3s");
        Check.eq(3000L, TsBackoff.restartDelayMs(-1), "negative clamps to base");
        Check.eq(6000L, TsBackoff.restartDelayMs(1), "second restart 6s");
        Check.eq(12000L, TsBackoff.restartDelayMs(2), "third restart 12s");
        Check.eq(24000L, TsBackoff.restartDelayMs(3), "fourth restart 24s");
        Check.eq(48000L, TsBackoff.restartDelayMs(4), "fifth restart 48s");
        Check.eq(60000L, TsBackoff.restartDelayMs(5), "cap 60s");
        Check.eq(60000L, TsBackoff.restartDelayMs(100), "cap holds");
    }
}
