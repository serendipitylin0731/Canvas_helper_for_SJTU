package cn.sjtu.canvashelper;

public final class DeadlinePolicyTest {
    private static final long HOUR = 3_600_000L;
    private static final long DAY = 24 * HOUR;
    private static final long NOW = 1_800_000_000_000L;

    public static void main(String[] args) {
        int daily = DeadlinePolicy.DAY, hourly = DeadlinePolicy.HOUR;
        long due = NOW + 2 * DAY;
        check(DeadlinePolicy.next(due, 0, NOW) == due - DAY);
        check(DeadlinePolicy.pending(due, 0, due - DAY - 1) == 0);
        check(DeadlinePolicy.pending(due, 0, due - DAY) == daily);
        int sent = DeadlinePolicy.afterAlert(0, daily);
        check(DeadlinePolicy.pending(due, sent, due - DAY + 1) == 0);
        check(DeadlinePolicy.next(due, sent, due - DAY) == due - HOUR);
        check(DeadlinePolicy.pending(due, sent, due - HOUR) == hourly);

        long shortened = NOW + 20 * 60_000L;
        check(DeadlinePolicy.pending(shortened, DeadlinePolicy.carry(due, 0, shortened, NOW), NOW) == hourly);
        int both = DeadlinePolicy.afterAlert(0, hourly);
        check(DeadlinePolicy.next(shortened, both, NOW) == Long.MAX_VALUE);
        check(DeadlinePolicy.pending(shortened, 0, shortened) == 0);

        long original = NOW + 2 * HOUR, changed = NOW + HOUR + 60_000L;
        check(DeadlinePolicy.pending(changed, DeadlinePolicy.carry(original, daily, changed, NOW), NOW) == 0);
        check(DeadlinePolicy.pending(shortened, DeadlinePolicy.carry(original, daily, shortened, NOW), NOW) == hourly);
        int postponed = DeadlinePolicy.carry(shortened, both, due, NOW);
        check(postponed == 0);
        check(DeadlinePolicy.pending(due, postponed, due - DAY) == daily);
        check(DeadlinePolicy.carry(shortened, both, original, NOW) == daily);
        check(DeadlinePolicy.pending(original, daily, original - HOUR) == hourly);
    }

    private static void check(boolean value) {
        if (!value) throw new AssertionError();
    }
}
