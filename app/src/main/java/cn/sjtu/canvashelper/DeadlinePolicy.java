package cn.sjtu.canvashelper;

final class DeadlinePolicy {
    static final int DAY = 1;
    static final int HOUR = 2;
    private static final long ONE_HOUR = 3_600_000L;
    private static final long ONE_DAY = 24 * ONE_HOUR;

    private DeadlinePolicy() {}

    private static int window(long due, long now) {
        long left = due - now;
        if (left <= 0 || left > ONE_DAY) return 0;
        return left <= ONE_HOUR ? DAY | HOUR : DAY;
    }

    static int pending(long due, int sent, long now) {
        int unsent = window(due, now) & ~sent;
        return (unsent & HOUR) != 0 ? HOUR : unsent;
    }

    static int afterAlert(int sent, int stage) {
        return sent | (stage == HOUR ? DAY | HOUR : stage);
    }

    static int carry(long previousDue, int sent, long newDue, long now) {
        if (previousDue == newDue) return sent;
        // A reschedule only resets stages that the assignment actually left.
        return sent & window(previousDue, now) & window(newDue, now);
    }

    static long next(long due, int sent, long now) {
        if (due <= now) return Long.MAX_VALUE;
        if (pending(due, sent, now) != 0) return now;
        if ((sent & DAY) == 0) return due - ONE_DAY;
        if ((sent & HOUR) == 0) return due - ONE_HOUR;
        return Long.MAX_VALUE;
    }
}
