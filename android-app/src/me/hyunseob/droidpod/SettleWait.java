package me.hyunseob.droidpod;

/**
 * How long a settle waiter may sleep before it must re-check. The wait is
 * a condition wait, not a poll: it runs to the next deadline that could
 * change the verdict (quiet, churn, first layout sample, spaced second
 * sample, or the settle end) and {@link UiEventSignal} wakes it the
 * moment a UI event lands, so an event that arrives mid-wait is never
 * slept through and a quiet screen is never re-polled on a tick.
 */
final class SettleWait {
    private SettleWait() {
    }

    /**
     * Milliseconds to wait from {@code now}; 0 when quiet (or churn) has
     * settled and the layout is stable, so the caller can return.
     *
     * @param prevSampleAt when the last layout sample was taken, or
     *                     {@code Long.MIN_VALUE} when none has been
     */
    static long nextWaitMs(long now, long actionAt, long lastUiEventAt, long lastStructuralEventAt,
            int quietMs, int churnSettleMs, long end, long prevSampleAt, int pollMs,
            boolean layoutStable, boolean checkLayout) {
        long quietFor = now - Math.max(lastUiEventAt, actionAt);
        long structuralQuietFor = now - Math.max(lastStructuralEventAt, actionAt);
        boolean allQuiet = quietFor >= quietMs;
        boolean churnSettled = structuralQuietFor >= quietMs && (now - actionAt) >= churnSettleMs;
        long wait;
        if (allQuiet || churnSettled) {
            if (layoutStable) return 0;
            long sinceSample = prevSampleAt == Long.MIN_VALUE ? 0 : Math.max(0, now - prevSampleAt);
            wait = Math.max(1, pollMs - sinceSample);
        } else {
            long untilQuiet = quietMs - quietFor;
            long untilChurn = Math.max(quietMs - structuralQuietFor, churnSettleMs - (now - actionAt));
            wait = Math.min(untilQuiet, untilChurn);
            // Wake for the first layout sample so it overlaps the quiet
            // wait instead of starting only after it.
            if (checkLayout && prevSampleAt == Long.MIN_VALUE) {
                long untilSampleStart = Math.max(0, quietMs - pollMs) - (now - actionAt);
                if (untilSampleStart > 0) wait = Math.min(wait, untilSampleStart);
            }
            wait = Math.max(1, wait);
        }
        return Math.min(wait, Math.max(1, end - now));
    }
}
