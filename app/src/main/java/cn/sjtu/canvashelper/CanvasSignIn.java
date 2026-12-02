package cn.sjtu.canvashelper;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;
import java.util.concurrent.Executor;

/** The official OIDC client owns redirects, MFA and the callback. No bridge or injected scripts on school pages. */
final class CanvasSignIn {
    interface Result { void complete(JSONObject profile); }
    private final Activity activity;
    private final FrameLayout frame;
    private final Executor io;
    private final Result result;
    private final boolean interactive;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable timeout = () -> finish(null);
    private LinearLayout layer;
    private WebView page;
    private TextView status;
    private boolean closed, checking, checkAgain;

    CanvasSignIn(Activity a, FrameLayout root, Executor io, boolean interactive, Result result) {
        this.activity=a; this.frame=root; this.io=io; this.interactive=interactive; this.result=result;
    }

    void start() {
        // A returning student with an active Canvas cookie goes straight to the app.
        verify(true);
        if (!interactive) ui.postDelayed(timeout, 15000);
    }

    private void verify(boolean first) {
        if (closed) return;
        if (checking) { checkAgain=true; return; }
        checking=true;
        io.execute(() -> {
            JSONObject profile=null;
            try { profile=Canvas.browser().profile(); } catch (Exception expiredOrOffline) {}
            JSONObject student=profile;
            ui.post(() -> {
                if (closed) return;
                checking=false;
                if (student!=null) { finish(student); return; }
                if (first) {
                    CookieManager jar=CookieManager.getInstance();
                    if (!interactive && !jar.hasCookies()) { finish(null); return; }
                    open();
                } else if (checkAgain) {
                    checkAgain=false; verify(false);
                } else if (interactive && status!=null) status.setText("请在学校页面完成身份认证，然后点「检查登录」。");
            });
        });
    }

    private void open() {
        layer=new LinearLayout(activity);
        layer.setOrientation(LinearLayout.VERTICAL);
        if (interactive) {
            layer.setBackgroundColor(Screen.bg(activity));
            LinearLayout actions=new LinearLayout(activity);
            add(actions,"返回",()->finish(null));
            add(actions,"重新打开",()->page.loadUrl(CanvasSession.ENTRY));
            add(actions,"检查登录",()->verify(false));
            layer.addView(actions);
            status=Screen.label(activity,"正在打开上海交通大学统一认证…",14);
            int space=Screen.dp(activity,12);
            status.setPadding(space,0,space,space/2);
            layer.addView(status);
        }
        page=new WebView(activity);
        page.getSettings().setJavaScriptEnabled(true);
        page.getSettings().setDomStorageEnabled(true);
        page.getSettings().setAllowFileAccess(false);
        page.getSettings().setAllowContentAccess(false);
        CookieManager.getInstance().setAcceptCookie(true);
        page.setWebChromeClient(new WebChromeClient());
        page.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r) {
                if (closed || v!=page) return true;
                String url=r.getUrl().toString();
                if (CanvasSession.schoolPage(url)) return false;
                if (interactive && AcademicLoginActivity.isAppHandoff(v.getUrl(),r.getUrl())) {
                    try { activity.startActivity(new Intent(Intent.ACTION_VIEW,r.getUrl()).addCategory(Intent.CATEGORY_BROWSABLE)); }
                    catch (ActivityNotFoundException unavailable) { status.setText("可选择学校页面的密码或短信登录。"); }
                }
                return true;
            }
            @Override public void onPageFinished(WebView v,String url) {
                if (closed || v!=page || url==null || !CanvasSession.schoolPage(url)) return;
                Uri u=Uri.parse(url);
                if (CanvasSession.SITE.equals(u.getScheme()+"://"+u.getHost())) verify(false);
                else if (!interactive && "/jaccount/jalogin".equals(u.getPath())) finish(null);
                else if (status!=null) status.setText("上海交通大学统一认证 · "+u.getHost());
            }
            @Override public void onReceivedError(WebView v,WebResourceRequest req,WebResourceError e) {
                if (closed || !req.isForMainFrame()) return;
                if (!interactive) finish(null);
                else status.setText("学校页面连接失败，可点「重新打开」。");
            }
            @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail d) {
                finish(null); return true;
            }
        });
        layer.addView(page,new LinearLayout.LayoutParams(-1,0,1));
        frame.addView(layer,new FrameLayout.LayoutParams(interactive?-1:1,interactive?-1:1));
        if (!interactive) {
            layer.setAlpha(0);
            layer.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            layer.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        }
        page.loadUrl(CanvasSession.ENTRY);
    }

    private void add(LinearLayout bar,String title,Runnable action) {
        Button b=Screen.button(activity,title); b.setOnClickListener(v->action.run()); bar.addView(b);
    }

    boolean back() { if (!interactive || closed) return false; finish(null); return true; }

    private void finish(JSONObject profile) {
        if (closed) return;
        close();
        result.complete(profile);
    }

    void close() {
        if (closed) return;
        closed=true;
        ui.removeCallbacks(timeout);
        if (layer!=null) frame.removeView(layer);
        if (page!=null) {
            layer.removeView(page);
            page.stopLoading();
            page.destroy();
            page=null;
        }
    }
}
