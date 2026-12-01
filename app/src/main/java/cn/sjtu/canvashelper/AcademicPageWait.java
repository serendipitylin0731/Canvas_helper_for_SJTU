package cn.sjtu.canvashelper;

/** An absolute deadline starts before network I/O. Redirects and empty page finishes cannot extend it. */
final class AcademicPageWait {
    static final long TIMEOUT_MS = 20_000;
    enum Action { NONE, OPEN_PORTAL, SHOW_ERROR }

    int attempt;
    boolean waiting;
    private boolean canSwitch;
    private long deadline;

    void start(boolean portal, long now) {
        attempt++;
        canSwitch = !portal;
        waiting = true;
        deadline = now + TIMEOUT_MS;
    }

    boolean navigating(long now) {
        if (waiting) return false;
        waiting = true;
        deadline = now + TIMEOUT_MS;
        return true;
    }

    void displayed() {
        waiting = false;
        canSwitch = false;
    }

    Action failed() {
        waiting = false;
        Action result = canSwitch ? Action.OPEN_PORTAL : Action.SHOW_ERROR;
        canSwitch = false;
        return result;
    }

    Action poll(long now) {
        return waiting && now >= deadline ? failed() : Action.NONE;
    }
}
