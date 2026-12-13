package cn.sjtu.canvashelper;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.Iterator;
import java.util.Set;

/** Stores the last Canvas snapshot so the system alarm can remind even without a network. */
final class DeadlineReminders {
    private static final String CHANNEL = "deadlines";
    private static long generation;

    private DeadlineReminders() {}

    static String owner(Context context) {
        SharedPreferences prefs = Vault.prefs(context);
        if (!prefs.getBoolean("remind", false) || !"sso".equals(prefs.getString("canvasMode", ""))) return "";
        return prefs.getString("user", "");
    }

    static synchronized long generation() { return generation; }

    static boolean exact(Context context) {
        return Build.VERSION.SDK_INT < 31 || context.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    private static PendingIntent alarm(Context context) {
        Intent intent = new Intent(context, ReminderAlarm.class).setAction(ReminderAlarm.DUE);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    static synchronized void cancel(Context context, boolean clear) {
        generation++;
        context.getSystemService(AlarmManager.class).cancel(alarm(context));
        if (clear) store(context).edit().clear().apply();
    }

    static synchronized void submitted(Context context, long course, long assignment) {
        String owner = owner(context);
        if (owner.isEmpty()) return;
        generation++;
        JSONObject assignments = read(context, owner);
        assignments.remove(course + "-" + assignment);
        apply(context, owner, assignments);
    }

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences("reminder_schedule", Context.MODE_PRIVATE);
    }

    private static JSONObject read(Context context, String owner) {
        SharedPreferences prefs = store(context);
        if (owner.equals(prefs.getString("owner", ""))) {
            try { return new JSONObject(prefs.getString("assignments", "{}")); }
            catch (JSONException invalid) { /* A corrupt cache can be rebuilt on the next sync. */ }
        }
        return new JSONObject();
    }

    static synchronized boolean keepCourses(Context context, String owner, long revision, Set<Long> courses) {
        if (revision != generation || !owner.equals(owner(context))) return false;
        JSONObject assignments = read(context, owner);
        for (Iterator<String> keys = assignments.keys(); keys.hasNext();) {
            JSONObject entry = assignments.optJSONObject(keys.next());
            if (entry == null || !courses.contains(entry.optLong("course"))) keys.remove();
        }
        save(context, owner, assignments);
        return true;
    }

    static synchronized boolean updateCourse(Context context, String owner, long revision, long course, JSONArray rows)
        throws JSONException {
        if (revision != generation || !owner.equals(owner(context))) return false;
        JSONObject assignments = read(context, owner);
        JSONObject previous = new JSONObject();
        for (Iterator<String> keys = assignments.keys(); keys.hasNext();) {
            String key = keys.next();
            JSONObject entry = assignments.getJSONObject(key);
            if (entry.optLong("course") == course) {
                previous.put(key, entry);
                keys.remove();
            }
        }
        long now = System.currentTimeMillis();
        SharedPreferences legacy = context.getSharedPreferences("notified", Context.MODE_PRIVATE);
        for (int i = 0; i < rows.length(); i++) {
            JSONObject entry = rows.getJSONObject(i);
            String key = course + "-" + entry.getLong("id");
            long due = entry.getLong("due");
            if (due <= now) continue;
            JSONObject old = previous.optJSONObject(key);
            int sent = old == null ? 0 : DeadlinePolicy.carry(old.optLong("due"), old.optInt("sent"), due, now);
            if (old == null) {
                String prefix = owner + "-" + key + "-" + due + "-";
                if (legacy.contains(prefix + "24")) sent |= DeadlinePolicy.DAY;
                if (legacy.contains(prefix + "1")) sent = DeadlinePolicy.afterAlert(sent, DeadlinePolicy.HOUR);
            }
            assignments.put(key, entry.put("sent", sent));
        }
        apply(context, owner, assignments);
        return true;
    }

    static synchronized void rearm(Context context) {
        String owner = owner(context);
        if (!owner.isEmpty()) apply(context, owner, read(context, owner));
    }

    private static void save(Context context, String owner, JSONObject assignments) {
        store(context).edit().putString("owner", owner).putString("assignments", assignments.toString()).apply();
    }

    private static void apply(Context context, String owner, JSONObject assignments) {
        long now = System.currentTimeMillis(), next = Long.MAX_VALUE;
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel(CHANNEL, "作业截止提醒", NotificationManager.IMPORTANCE_HIGH));
        NotificationChannel channel = notifications.getNotificationChannel(CHANNEL);
        boolean allowed = notifications.areNotificationsEnabled() &&
            channel != null && channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
        for (Iterator<String> keys = assignments.keys(); keys.hasNext();) {
            JSONObject entry = assignments.optJSONObject(keys.next());
            long due = entry == null ? 0 : entry.optLong("due");
            if (due <= now) {
                keys.remove();
                continue;
            }
            if (!allowed) continue;
            int sent = entry.optInt("sent");
            int stage = DeadlinePolicy.pending(due, sent, now);
            if (stage != 0 && owner.equals(owner(context))) {
                try { show(context, notifications, owner, entry, now, stage); }
                catch (SecurityException revoked) {
                    // Notification permission can change after the check above.
                    allowed = false;
                    next = Long.MAX_VALUE;
                    continue;
                }
                sent = DeadlinePolicy.afterAlert(sent, stage);
                try { entry.put("sent", sent); }
                catch (JSONException impossible) { throw new IllegalStateException(impossible); }
            }
            next = Math.min(next, DeadlinePolicy.next(due, sent, now));
        }
        save(context, owner, assignments);
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent pending = alarm(context);
        if (!owner.equals(owner(context)) || next == Long.MAX_VALUE) {
            alarms.cancel(pending);
        } else {
            if (exact(context)) {
                try {
                    alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending);
                    return;
                } catch (SecurityException revoked) { /* Permission may have changed after the check. */ }
            }
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending);
        }
    }

    private static void show(Context context, NotificationManager notifications, String owner, JSONObject assignment, long now, int stage) {
        long course = assignment.optLong("course"), id = assignment.optLong("id"), due = assignment.optLong("due");
        Intent open = new Intent(context, MainActivity.class).setAction("cn.sjtu.canvashelper.ASSIGNMENT")
            .setData(Uri.parse("canvashelper://open/assignment/" + course + "/" + id))
            .putExtra("course", course).putExtra("assignment", id);
        PendingIntent tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        long minutes = (due - now + 59_999L) / 60_000L;
        String time = "还剩 " + (minutes / 60) + " 小时 " + (minutes % 60) + " 分钟";
        String courseName = assignment.optString("courseName");
        String text = courseName.isEmpty() ? time : courseName + " · " + time;
        notifications.notify(owner + "-" + course + "-" + id + "-" + due + "-" + stage, 0,
            new Notification.Builder(context, CHANNEL).setSmallIcon(R.drawable.notification)
                .setContentTitle(assignment.optString("name", "Canvas 作业")).setContentText(text)
                .setAutoCancel(true).setOnlyAlertOnce(true).setContentIntent(tap).build());
    }
}
