package me.hyunseob.droidpod;

/**
 * Wakes condition waits on the accessibility event itself instead of a
 * poll tick. A waiter takes a {@link #mark} before it scans, then
 * {@link #awaitChange} returns as soon as any UI event lands after the
 * mark — including one that raced the scan — or at its deadline, which
 * stays as the fallback re-check for changes that fire no event
 * (timers, silent redraws). No event content is retained.
 */
final class UiEventSignal {
    private long generation;

    synchronized long mark() {
        return generation;
    }

    synchronized void signal() {
        generation++;
        notifyAll();
    }

    /** True when an event arrived after mark; false at the deadline. */
    synchronized boolean awaitChange(long mark, long timeoutMs) {
        long end = System.currentTimeMillis() + Math.max(0, timeoutMs);
        while (generation == mark) {
            long remaining = end - System.currentTimeMillis();
            if (remaining <= 0) return false;
            try {
                wait(remaining);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return generation != mark;
            }
        }
        return true;
    }
}
