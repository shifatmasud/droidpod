package me.hyunseob.droidpod;

/** Exponential restart backoff for fast tsfunnel exits: 3s doubling to a 60s cap. */
final class TsBackoff {
    static final long BASE_MS = 3000;
    static final long MAX_MS = 60000;

    private TsBackoff() {}

    static long restartDelayMs(int fastExits) {
        if (fastExits <= 0) return BASE_MS;
        long delay = BASE_MS << Math.min(fastExits, 5);
        return Math.min(delay, MAX_MS);
    }
}
