package cn.sjtu.canvashelper;

public final class AcademicPageWaitTest {
    private static void check(boolean assertion) {
        if (!assertion) throw new AssertionError("Unexpected login navigation state");
    }

    public static void main(String[] args) {
        AcademicPageWait wait = new AcademicPageWait();
        long timeout = AcademicPageWait.TIMEOUT_MS;
        wait.start(false, 0);
        int first = wait.attempt;
        check(wait.poll(timeout - 1) == AcademicPageWait.Action.NONE);
        // Neither a first WebView callback nor a visible document is required for recovery.
        check(wait.poll(timeout) == AcademicPageWait.Action.OPEN_PORTAL);
        wait.start(true, timeout);
        check(wait.attempt != first);
        // A continuous stream of redirects also must not postpone the scheduled watchdog.
        for (long time = timeout + 100; time < 2 * timeout; time += 100) check(!wait.navigating(time));
        check(wait.poll(2 * timeout) == AcademicPageWait.Action.SHOW_ERROR);
        check(wait.poll(3 * timeout) == AcademicPageWait.Action.NONE);
        wait.start(false, 4 * timeout);
        wait.displayed();
        check(wait.poll(8 * timeout) == AcademicPageWait.Action.NONE);
        // If an authorization callback stalls, do not replace a student's in-progress login.
        check(wait.navigating(9 * timeout));
        check(wait.poll(10 * timeout) == AcademicPageWait.Action.SHOW_ERROR);
        System.out.println("AcademicPageWaitTest passed");
    }
}
