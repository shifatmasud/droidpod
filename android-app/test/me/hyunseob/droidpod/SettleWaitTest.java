package me.hyunseob.droidpod;

/**
 * Settle waits are condition waits: the waiter sleeps until the quiet
 * deadline (waking early on a UI event), never on a fixed poll tick.
 */
final class SettleWaitTest {
    static void run() {
        // Action at 1000, last UI event at 1010, fast quiet 80ms: the wait
        // runs to the quiet deadline at 1090, not a 15-45ms poll slice.
        long wait = SettleWait.nextWaitMs(1020, 1000, 1010, 1010, 80, 160, 5000, 0, 40, true, true);
        Check.that(wait == 70, "wait to quiet deadline, got " + wait);

        // Structural churn settles sooner than full quiet when content
        // keeps changing: structural event at 1000, churn 160ms.
        wait = SettleWait.nextWaitMs(1100, 1000, 1095, 1000, 80, 160, 5000, 0, 40, true, true);
        Check.that(wait == 60, "wait to churn deadline, got " + wait);

        // Quiet already reached and layout stable: no wait at all.
        wait = SettleWait.nextWaitMs(1200, 1000, 1010, 1010, 80, 160, 5000, 0, 40, true, true);
        Check.that(wait == 0, "quiet+stable waits 0, got " + wait);

        // Quiet reached but layout not yet stable: wait only for the
        // spaced second sample (pollMs after the previous sample).
        wait = SettleWait.nextWaitMs(1200, 1000, 1010, 1010, 80, 160, 5000, 1180, 40, false, true);
        Check.that(wait == 20, "wait for spaced sample, got " + wait);

        // Never wait past the settle end.
        wait = SettleWait.nextWaitMs(1020, 1000, 1010, 1010, 80, 160, 1050, 0, 40, true, true);
        Check.that(wait == 30, "wait capped by end, got " + wait);

        // No sample yet: wake at sample-start (quiet-poll after the
        // action) so the first layout sample overlaps the quiet wait.
        wait = SettleWait.nextWaitMs(1000, 1000, 500, 500, 80, 160, 5000,
                Long.MIN_VALUE, 40, false, true);
        Check.that(wait == 40, "wait to sample start, got " + wait);

        // Stale events from before the action do not count as activity:
        // quiet is measured from the action itself.
        wait = SettleWait.nextWaitMs(1000, 1000, 500, 500, 80, 160, 5000, 0, 40, true, true);
        Check.that(wait == 80, "quiet from action, got " + wait);
    }
}
