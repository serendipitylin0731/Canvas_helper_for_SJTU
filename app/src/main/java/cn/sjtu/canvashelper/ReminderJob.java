package cn.sjtu.canvashelper;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;
import java.time.DateTimeException;
import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.locks.ReentrantLock;

public final class ReminderJob extends JobService {
    private static final int PERIODIC = 7910;
    private static final int SYNC_NOW = 7911;
    private static final long INTERVAL = 15 * 60_000L;
    private static final ReentrantLock SCAN = new ReentrantLock();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<Integer, Thread> workers = new HashMap<>();

    static void schedule(Context context) {
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (DeadlineReminders.owner(context).isEmpty()) {
            jobs.cancel(PERIODIC);
            jobs.cancel(SYNC_NOW);
            DeadlineReminders.cancel(context, Vault.prefs(context).getString("user", "").isEmpty());
            return;
        }
        JobInfo existing = jobs.getPendingJob(PERIODIC);
        if (existing == null || existing.getIntervalMillis() != INTERVAL)
            jobs.schedule(job(context, PERIODIC).setPeriodic(INTERVAL).setPersisted(true).build());
        if (jobs.getPendingJob(SYNC_NOW) == null)
            jobs.schedule(job(context, SYNC_NOW).setMinimumLatency(0).build());
        DeadlineReminders.rearm(context);
    }

    private static JobInfo.Builder job(Context context, int id) {
        return new JobInfo.Builder(id, new ComponentName(context, ReminderJob.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
    }

    @Override public boolean onStartJob(JobParameters params) {
        Thread worker = new Thread(() -> {
            boolean retry = false;
            try {
                SCAN.lockInterruptibly();
                try { scan(); } finally { SCAN.unlock(); }
            } catch (InterruptedException stopped) {
                Thread.currentThread().interrupt();
            } catch (Exception unavailable) {
                retry = !DeadlineReminders.owner(this).isEmpty();
            }
            boolean reschedule = retry;
            Thread completed = Thread.currentThread();
            main.post(() -> {
                if (workers.remove(params.getJobId(), completed)) jobFinished(params, reschedule);
            });
        }, "canvas-deadlines-" + params.getJobId());
        workers.put(params.getJobId(), worker);
        worker.start();
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        Thread worker = workers.remove(params.getJobId());
        if (worker != null) worker.interrupt();
        return !DeadlineReminders.owner(this).isEmpty();
    }

    private void scan() throws Exception {
        String owner = DeadlineReminders.owner(this);
        if (owner.isEmpty()) return;
        long generation = DeadlineReminders.generation();
        Canvas api = Canvas.account(this);
        JSONArray courses = api.list("courses?enrollment_state=active");
        Set<Long> enrolled = new HashSet<>();
        for (int i = 0; i < courses.length(); i++) enrolled.add(courses.getJSONObject(i).getLong("id"));
        if (Thread.currentThread().isInterrupted() || !DeadlineReminders.keepCourses(this, owner, generation, enrolled)) return;
        for (int i = 0; i < courses.length(); i++) {
            if (Thread.currentThread().isInterrupted()) return;
            JSONObject course = courses.getJSONObject(i);
            long id = course.getLong("id");
            JSONArray assignments = assignments(api, id, course.optString("name"));
            if (Thread.currentThread().isInterrupted() || !DeadlineReminders.updateCourse(this, owner, generation, id, assignments)) return;
        }
        DeadlineReminders.rearm(this);
    }

    private static JSONArray assignments(Canvas api, long course, String courseName) throws Exception {
        JSONArray groups;
        try {
            groups = api.list("courses/" + course + "/assignment_groups?include[]=assignments&include[]=submission"
                + "&exclude_response_fields[]=description&exclude_response_fields[]=rubric");
        } catch (IOException error) {
            String message = error.getMessage();
            if (message != null && (message.contains("HTTP 403") || message.contains("HTTP 404"))) return new JSONArray();
            throw error;
        }
        JSONArray pending = new JSONArray();
        for (int i = 0; i < groups.length(); i++) {
            JSONArray rows = groups.getJSONObject(i).optJSONArray("assignments");
            if (rows == null) continue;
            for (int j = 0; j < rows.length(); j++) {
                JSONObject assignment = rows.getJSONObject(j);
                if (!shouldRemind(assignment)) continue;
                String date = assignment.isNull("due_at") ? "" : assignment.optString("due_at", "");
                if (date.isEmpty()) date = assignment.optString("lock_at", "");
                if (date.isEmpty()) continue;
                long due;
                try { due = Instant.parse(date).toEpochMilli(); }
                catch (DateTimeException invalid) { continue; }
                pending.put(new JSONObject().put("course", course).put("courseName", courseName)
                    .put("id", assignment.getLong("id")).put("name", assignment.optString("name")).put("due", due));
            }
        }
        return pending;
    }

    private static boolean shouldRemind(JSONObject assignment) {
        if (!assignment.optBoolean("published", true)) return false;
        JSONArray types = assignment.optJSONArray("submission_types");
        if (types != null) for (int i = 0; i < types.length(); i++) {
            String type = types.optString(i);
            if ("none".equals(type) || "not_graded".equals(type)) return false;
        }
        JSONObject submission = assignment.optJSONObject("submission");
        if (submission == null) return true;
        String state = submission.optString("workflow_state");
        return !submission.optBoolean("excused") && submission.isNull("submitted_at")
            && !"submitted".equals(state) && !"pending_review".equals(state) && !"graded".equals(state);
    }
}
