package cn.sjtu.canvashelper;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class ReminderAlarm extends BroadcastReceiver {
    static final String DUE = "cn.sjtu.canvashelper.DEADLINE_WINDOW";

    @Override public void onReceive(Context context, Intent intent) {
        if (!DUE.equals(intent.getAction())) {
            ReminderJob.schedule(context);
            return;
        }
        DeadlineReminders.rearm(context);
    }
}
