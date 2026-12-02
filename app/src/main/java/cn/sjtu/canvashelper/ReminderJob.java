package cn.sjtu.canvashelper;

import android.app.*;
import android.app.job.*;
import android.content.*;
import org.json.*;
import java.time.Instant;
import java.util.Map;

public final class ReminderJob extends JobService {
    private static final String CHANNEL="deadlines";
    private static final int JOB=7910;
    private volatile Thread worker;

    static void schedule(Context c) {
        JobScheduler jobs=c.getSystemService(JobScheduler.class);
        if(!Vault.prefs(c).getBoolean("remind",false) || !"sso".equals(Vault.prefs(c).getString("canvasMode",""))) {
            jobs.cancel(JOB); return;
        }
        c.getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL,"作业截止提醒",NotificationManager.IMPORTANCE_HIGH));
        if(jobs.getPendingJob(JOB)==null)
            jobs.schedule(new JobInfo.Builder(JOB,new ComponentName(c,ReminderJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(30*60_000L)
                .setPersisted(true).build());
    }
    @Override public boolean onStartJob(JobParameters job) {
        worker=new Thread(()->{
            boolean retry=false;
            try { scan(); } catch(Exception e) { retry=true; }
            if(!Thread.currentThread().isInterrupted()) jobFinished(job,retry);
        },"canvas-deadlines");
        worker.start(); return true;
    }
    @Override public boolean onStopJob(JobParameters job) {
        Thread t=worker; if(t!=null)t.interrupt();
        return true;
    }
    private void scan() throws Exception {
        SharedPreferences prefs=Vault.prefs(this);
        String user=prefs.getString("user","");
        NotificationManager nm=getSystemService(NotificationManager.class);
        if(!prefs.getBoolean("remind",false) || !nm.areNotificationsEnabled()) return;
        Canvas api=Canvas.account(this);
        JSONArray courses=api.list("courses?enrollment_state=active");
        SharedPreferences sent=getSharedPreferences("notified",MODE_PRIVATE);
        for(Map.Entry<String,?> e:sent.getAll().entrySet()) {
            if(e.getValue() instanceof Long && (Long)e.getValue()<System.currentTimeMillis()) sent.edit().remove(e.getKey()).apply();
        }
        for(int i=0;i<courses.length();i++) {
            if(Thread.currentThread().isInterrupted()) return;
            JSONObject course=courses.getJSONObject(i);
            long c=course.getLong("id");
            JSONArray tasks;
            try {
                JSONArray groups=api.list("courses/"+c+"/assignment_groups?include[]=assignments&include[]=submission&exclude_response_fields[]=description&exclude_response_fields[]=rubric");
                tasks=new JSONArray();
                for(int g=0;g<groups.length();g++){
                    JSONArray rows=groups.getJSONObject(g).optJSONArray("assignments");
                    if(rows!=null)for(int j=0;j<rows.length();j++)tasks.put(rows.getJSONObject(j));
                }
            }
            catch(java.io.IOException e){ if(e.getMessage()!=null && (e.getMessage().contains("403") || e.getMessage().contains("404")))continue; throw e; }
            for(int k=0;k<tasks.length();k++){
                JSONObject task=tasks.getJSONObject(k);
                String dateKey=task.isNull("due_at")?"lock_at":"due_at";
                if(task.isNull(dateKey) || !task.optBoolean("published",true)) continue;
                JSONObject sub=task.optJSONObject("submission");
                if(sub!=null && (sub.optBoolean("excused") || !sub.isNull("submitted_at") || "graded".equals(sub.optString("workflow_state")))) continue;
                long due=Instant.parse(task.getString(dateKey)).toEpochMilli(), left=due-System.currentTimeMillis();
                if(left<=0 || left>86400000L) continue;
                int stage=left<=3600000L?1:24;
                String key=user+"-"+c+"-"+task.getLong("id")+"-"+due+"-"+stage;
                if(sent.contains(key)) continue;
                if(Thread.currentThread().isInterrupted() || !user.equals(prefs.getString("user","")) || !prefs.getBoolean("remind",false)) return;
                Intent open=new Intent(this,MainActivity.class).setAction("cn.sjtu.canvashelper.ASSIGNMENT")
                    .putExtra("course",c).putExtra("assignment",task.getLong("id"));
                PendingIntent tap=PendingIntent.getActivity(this,key.hashCode(),open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
                long minutes=(left+59_999L)/60_000L;
                String text=course.optString("name")+" · 还剩 "+(minutes/60)+" 小时 "+(minutes%60)+" 分钟";
                nm.notify(key.hashCode(),new Notification.Builder(this,CHANNEL).setSmallIcon(R.drawable.notification)
                    .setContentTitle(task.optString("name")).setContentText(text).setAutoCancel(true).setContentIntent(tap).build());
                sent.edit().putLong(key,due).apply();
            }
        }
    }
}
