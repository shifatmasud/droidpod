package me.hyunseob.droidpod;

/**
 * Wake discipline: display + CPU + Wi-Fi low-latency locks exist only
 * while a screen lease is held, capped, and never while paused, locked
 * or screen-off. No lease, no locks: the phone sleeps normally.
 */
final class WakeHoldPolicyTest {
    static void run() {
        Check.that(WakeHoldPolicy.holdMs(15_000, false, true, false, true) == 15_000,
                "lease holds for its ttl");
        Check.that(WakeHoldPolicy.holdMs(600_000, false, true, false, true) == 600_000,
                "continuous session holds for its ttl");
        Check.that(WakeHoldPolicy.holdMs(900_000, false, true, false, true) == 600_000,
                "hold capped at the session idle cap");
        Check.that(WakeHoldPolicy.holdMs(0, false, true, false, true) == 0,
                "no lease, no locks");
        Check.that(WakeHoldPolicy.holdMs(-5, false, true, false, true) == 0,
                "negative ttl, no locks");
        Check.that(WakeHoldPolicy.holdMs(15_000, true, true, false, true) == 0,
                "paused, no locks");
        Check.that(WakeHoldPolicy.holdMs(15_000, false, false, false, true) == 0,
                "screen off, no locks");
        Check.that(WakeHoldPolicy.holdMs(15_000, false, true, true, true) == 0,
                "locked, no locks");
        Check.that(WakeHoldPolicy.holdMs(15_000, false, true, false, false) == 0,
                "owner turned keep-screen-on off, no locks");
    }
}
