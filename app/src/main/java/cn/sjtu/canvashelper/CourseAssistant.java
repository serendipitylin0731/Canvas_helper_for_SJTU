package cn.sjtu.canvashelper;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.view.Gravity;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;

import org.json.JSONObject;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** A local, app-owned dialog. No JavascriptInterface is attached to course pages or documents. */
final class CourseAssistant implements AutoCloseable {
    interface PageSource { void read(String model, boolean snapshot, Reply reply); }
    interface Reply {
        void ok(JSONObject page);
        void fail(String reason);
    }

    private final Activity activity;
    private final PageSource source;
    private final long course;
    private final String user, courseName, title;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private Dialog dialog;
    private int preferredWidth,preferredHeight;
    private volatile WebView web;
    private volatile boolean closed;

    CourseAssistant(Activity activity, LinearLayout toolbar, long course, String title, PageSource source) {
        this.activity = activity;
        this.source = source;
        this.title = title;
        this.course = course;
        this.user = Vault.prefs(activity).getString("user", "");
        this.courseName = activity.getIntent().getStringExtra("courseName");
        Button action = Screen.button(activity, "问 AI");
        action.setContentDescription("打开课程 AI 对话");
        action.setMinWidth(0);
        action.setMinimumWidth(0);
        android.util.TypedValue accent = new android.util.TypedValue();
        if (activity.getTheme().resolveAttribute(android.R.attr.colorAccent, accent, true)) action.setTextColor(accent.data);
        action.setOnClickListener(v -> open());
        toolbar.addView(action);
    }

    private void open() {
        if (closed) return;
        if (dialog == null) {
            dialog = new Dialog(activity);
            dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
            web = new WebView(activity);
            PhotoPicker.install(activity,web);
            web.setBackgroundColor(Screen.bg(activity));
            web.getSettings().setJavaScriptEnabled(true);
            web.getSettings().setDomStorageEnabled(true);
            web.getSettings().setBlockNetworkLoads(true);
            web.getSettings().setAllowFileAccess(false);
            web.getSettings().setAllowContentAccess(false);
            web.setWebViewClient(new WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) { return true; }
                @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail details) {
                    removeView();
                    return true;
                }
            });
            web.addJavascriptInterface(new Bridge(web), "Device");
            dialog.setContentView(web);
            dialog.setCanceledOnTouchOutside(true);
            Window window = dialog.getWindow();
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.setGravity(Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
            window.setDimAmount(.16f);
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            web.loadUrl("file:///android_asset/index.html#course-assistant");
        }
        dialog.show();
        web.evaluateJavascript("window.openCourseAssistant && window.openCourseAssistant()", null);
        int margin = Screen.dp(activity, 10);
        int w = activity.getWindow().getDecorView().getWidth() - 2 * margin;
        int h = Math.round(activity.getWindow().getDecorView().getHeight() * .60f);
        Window window = dialog.getWindow();
        WindowManager.LayoutParams layout = window.getAttributes();
        layout.width = Math.max(1,preferredWidth>0?Math.min(w,preferredWidth):w);
        layout.height = Math.max(1,preferredHeight>0?Math.min(activity.getWindow().getDecorView().getHeight()-margin,preferredHeight):h);
        layout.y = margin;
        window.setAttributes(layout);
    }

    private final class Bridge {
        private final WebView owner;
        Bridge(WebView owner) { this.owner = owner; }

        @JavascriptInterface public void invoke(int id, String op, String args) {
            if (closed || owner != web) return;
            activity.runOnUiThread(() -> {
                if (closed || owner != web) return;
                try {
                    JSONObject data = new JSONObject(args);
                    if (op.equals("aiClose")) {
                        reply(id, true, null);
                        dialog.dismiss();
                    } else if (op.equals("aiResize")) {
                        Window w=dialog.getWindow();
                        WindowManager.LayoutParams lp=w.getAttributes();
                        android.view.View bounds=activity.getWindow().getDecorView();
                        float density=activity.getResources().getDisplayMetrics().density;
                        lp.width=Math.min(bounds.getWidth(),Math.max(Screen.dp(activity,260),lp.width+Math.round((float)data.optDouble("dx")*density)));
                        lp.height=Math.min(bounds.getHeight()-lp.y,Math.max(Screen.dp(activity,245),lp.height+Math.round((float)data.optDouble("dy")*density)));
                        preferredWidth=lp.width;preferredHeight=lp.height;w.setAttributes(lp);reply(id,true,null);
                    } else if (op.equals("aiPage")) {
                        reply(id, new JSONObject().put("course", course).put("courseName", courseName == null ? "" : courseName)
                            .put("user", user).put("title", title).put("dark", Screen.dark(activity)), null);
                    } else if (op.equals("aiContext") || op.equals("aiSnapshot") || op.equals("aiPasteImage")) {
                        if (!dialog.isShowing() || !accountCurrent()) throw new IOException("当前课程窗口已关闭");
                        Reply receiver = new Reply() {
                            @Override public void ok(JSONObject value) { reply(id, value, null); }
                            @Override public void fail(String reason) { reply(id, null, reason); }
                        };
                        if (op.equals("aiPasteImage")) PageCapture.clipboard(activity, receiver);
                        else source.read(op.equals("aiSnapshot") ? "qwen" : data.optString("model", ""), op.equals("aiSnapshot"), receiver);
                    } else if (op.equals("aiConfig") || op.equals("aiConfigure") || op.equals("aiChat")) {
                        io.execute(() -> {
                            try {
                                if (!accountCurrent()) throw new IOException("当前账号已改变，请重新打开课程");
                                JSONObject value = op.equals("aiChat") ? AiClient.chat(activity, data, chunk->AiClient.progress(owner,data,chunk)) :
                                        op.equals("aiConfig") ? AiClient.config(activity) : AiClient.configure(activity, data);
                                reply(id, value, null);
                            } catch (Exception e) { reply(id, null, message(e)); }
                        });
                    } else reply(id, null, "未知的课程助手操作");
                } catch (Exception e) { reply(id, null, message(e)); }
            });
        }

        private void reply(int id, Object value, String error) {
            activity.runOnUiThread(() -> {
                if (!closed && web == owner && !activity.isDestroyed()) {
                    String js = "window.reply(" + id + "," + (value == null ? "null" : value.toString()) + ","
                        + (error == null ? "null" : JSONObject.quote(error)) + ")";
                    owner.evaluateJavascript(js, null);
                }
            });
        }
    }

    private static String message(Exception error) {
        return error.getMessage() == null ? "课程助手暂时不可用" : error.getMessage();
    }

    private boolean accountCurrent() {
        return !user.isEmpty() && user.equals(Vault.prefs(activity).getString("user", ""));
    }

    private void removeView() {
        WebView old = web;
        web = null;
        if (dialog != null) {
            dialog.dismiss();
            dialog.setContentView(new android.view.View(activity));
            dialog = null;
        }
        if (old != null) {
            old.removeJavascriptInterface("Device");
            old.destroy();
        }
    }

    @Override public void close() {
        closed = true;
        removeView();
        io.shutdownNow();
    }
}
