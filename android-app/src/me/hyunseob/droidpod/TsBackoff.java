package me.hyunseob.droidpod;

final class TsBackoff {
    private TsBackoff() {}
    static long restartDelayMs(int fastExits) {
        if (fastExits <= 0) return 3000L;
        long d = 3000L << Math.min(fastExits, 5);
        return Math.min(d, 60000L);
    }
}
