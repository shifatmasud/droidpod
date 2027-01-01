package me.hyunseob.droidpod;

/** Condition waits wake on the UI event itself, not on a poll/settle tick. */
final class UiEventSignalTest {
    static void run() throws Exception {
        UiEventSignal signal = new UiEventSignal();
        long mark = signal.mark();

        // No event: the wait ends at its deadline (the fallback re-check).
        long start = System.nanoTime();
        boolean woke = signal.awaitChange(mark, 60);
        long waitedMs = (System.nanoTime() - start) / 1_000_000;
        Check.that(!woke, "awaitChange without an event reports no change");
        Check.that(waitedMs >= 50 && waitedMs < 1000,
                "awaitChange without an event waits to its deadline, waited " + waitedMs + "ms");

        // An event wakes a waiter immediately, well under the old 80ms poll.
        long mark2 = signal.mark();
        Thread waker = new Thread(() -> {
            try {
                Thread.sleep(20);
            } catch (InterruptedException ignored) {
            }
            signal.signal();
        });
        start = System.nanoTime();
        waker.start();
        woke = signal.awaitChange(mark2, 5000);
        waitedMs = (System.nanoTime() - start) / 1_000_000;
        waker.join();
        Check.that(woke, "awaitChange wakes on a UI event");
        Check.that(waitedMs < 500, "awaitChange woke fast, waited " + waitedMs + "ms");

        // An event that already happened since the mark returns at once,
        // so a wait never misses a change that raced its scan.
        long mark3 = signal.mark();
        signal.signal();
        start = System.nanoTime();
        woke = signal.awaitChange(mark3, 5000);
        waitedMs = (System.nanoTime() - start) / 1_000_000;
        Check.that(woke && waitedMs < 100, "awaitChange sees an already-signalled change");
    }
}
