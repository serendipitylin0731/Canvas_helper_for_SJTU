package cn.sjtu.canvashelper;

import android.app.Activity;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.widget.*;
import java.util.Locale;

/** Native streaming playback with the same accessible transport for audio and video attachments. */
final class MediaDocumentView extends LinearLayout {
    private final VideoView video;
    private final boolean audio;
    private final Button play;
    private final SeekBar progress;
    private final TextView clock;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean ready, dragging, active;
    private boolean wantsPlayback = true;
    private final Runnable update = new Runnable() {
        @Override public void run() {
            if (!active || !ready) return;
            int position = video.getCurrentPosition();
            if (!dragging) {
                progress.setProgress(position);
                clock.setText(time(position) + " / " + time(progress.getMax()));
            }
            if (wantsPlayback) handler.postDelayed(this, 500);
        }
    };

    MediaDocumentView(Activity a, Uri source, boolean audio, Runnable onError) {
        super(a);
        this.audio = audio;
        setOrientation(VERTICAL);
        setGravity(Gravity.CENTER);
        video = new VideoView(a);
        FrameLayout screen = new FrameLayout(a);
        if (!audio) screen.setBackgroundColor(android.graphics.Color.BLACK);
        screen.addView(video, new FrameLayout.LayoutParams(-1, -1, Gravity.CENTER));
        addView(screen, audio ? new LayoutParams(1, 1) : new LayoutParams(-1, 0, 1));
        progress = new SeekBar(a);
        progress.setContentDescription("播放进度");
        progress.setEnabled(false);
        addView(progress);
        LinearLayout controls = new LinearLayout(a);
        controls.setGravity(Gravity.CENTER);
        android.widget.ProgressBar loading = new android.widget.ProgressBar(a);
        controls.addView(loading, Screen.dp(a, 20), Screen.dp(a, 20));
        play = Screen.button(a, "正在载入");
        play.setEnabled(false);
        controls.addView(play);
        clock = Screen.label(a, "", 15);
        controls.addView(clock);
        addView(controls);
        video.setOnPreparedListener(mp -> {
            ready = true;
            loading.setVisibility(GONE);
            progress.setMax(Math.max(0, mp.getDuration()));
            progress.setEnabled(mp.getDuration() > 0);
            play.setEnabled(true);
            sync();
        });
        video.setOnCompletionListener(mp -> { wantsPlayback = false; sync(); });
        video.setOnErrorListener((mp, what, extra) -> {
            ready = false; handler.removeCallbacks(update);
            post(onError); return true;
        });
        play.setOnClickListener(v -> { wantsPlayback = !wantsPlayback; sync(); });
        progress.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            public void onStartTrackingTouch(SeekBar b) { dragging = true; }
            public void onProgressChanged(SeekBar b, int value, boolean user) {
                if (user) clock.setText(time(value) + " / " + time(progress.getMax()));
            }
            public void onStopTrackingTouch(SeekBar b) { video.seekTo(b.getProgress()); dragging = false; }
        });
        video.setVideoURI(source);
    }

    private static String time(int ms) {
        return String.format(Locale.ROOT, "%d:%02d", Math.max(0, ms)/60000, Math.max(0, ms)/1000%60);
    }
    void setActive(boolean visible) { active = visible; sync(); }
    private void sync() {
        handler.removeCallbacks(update);
        if (!ready) return;
        if (active && wantsPlayback) video.start();
        else if (video.isPlaying()) video.pause();
        play.setText(wantsPlayback ? "暂停" : "播放");
        video.setKeepScreenOn(active && wantsPlayback);
        if (active) handler.post(update);
    }
    void share(String name, String model, CourseAssistant.Reply reply) {
        if (!ready) { reply.fail("媒体尚未就绪，请稍后重试"); return; }
        String cursor = "播放位置 " + time(video.getCurrentPosition()) + " / " + time(progress.getMax());
        if (audio) PageCapture.text(name, "音频播放器 · " + cursor + "（本页仅提供播放进度）", reply);
        else PageCapture.image((Activity) getContext(), video, name, cursor, model, reply);
    }

    void close() { active = false; ready = false; handler.removeCallbacks(update); video.stopPlayback(); }
}
