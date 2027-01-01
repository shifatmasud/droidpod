package me.hyunseob.droidpod;

/**
 * Wake discipline, as a pure decision: display + CPU + Wi-Fi
 * low-latency locks are held only while a screen lease is held, for at
 * most {@link #MAX_MS}, and never while paused, locked, screen-off, or
 * when the owner turned keep-screen-on off. No lease means no locks, so
 * between tasks the phone sleeps and power-saves normally; during a
 * lease the direct connection and accessibility service stay warm
 * instead of paying a cold wake on the next step. The foreground
 * service itself stays up (it is the server); only the locks are
 * lease-scoped.
 */
final class WakeHoldPolicy {
    /** Matches the continuous control session idle cap in tsfunnel/lease.go. */
    static final long MAX_MS = 600_000;

    private WakeHoldPolicy() {
    }

    /** Milliseconds to hold the locks; 0 means hold nothing. */
    static long holdMs(long leaseTtlMs, boolean paused, boolean screenOn,
            boolean locked, boolean keepScreenOn) {
        if (leaseTtlMs <= 0 || paused || !screenOn || locked || !keepScreenOn) return 0;
        return Math.min(leaseTtlMs, MAX_MS);
    }
}
