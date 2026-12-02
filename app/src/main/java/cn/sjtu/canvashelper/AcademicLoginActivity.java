package cn.sjtu.canvashelper;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.webkit.*;
import android.widget.*;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** School login uses the same cookie store as subsequent academic queries. */
public final class AcademicLoginActivity extends Activity {
    private static final String PORTAL = "i.sjtu.edu.cn";
    private static final String IDP = "jaccount.sjtu.edu.cn";
    private static final String PORTAL_LOGIN = Academic.SITE + "/xtgl/login_slogin.html";
    // Only test whether a form/control or text is visible. Never read or return input values.
    private static final String VISIBLE_DOCUMENT =
        "(()=>{const b=document.body;if(location.protocol!=='https:'||!b||!b.getClientRects().length)return false;" +
        "const visible=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility==='visible';" +
        "return visible(b)&&[...b.querySelectorAll('input:not([type=hidden]),button,[role=button]," +
        "a.app-link,#qr-img,#authJwglxtLoginURL')].some(visible);})()";

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newFixedThreadPool(2);
    private final AcademicPageWait load = new AcademicPageWait();
    private FrameLayout content;
    private TextView message;
    private ProgressBar progress;
    private Button changeEntry;
    private WebView browser;
    private String kind;
    private Academic academic;
    private AcademicBrowser queries;
    private boolean portal, checking, verifyAgain, handedOff, probing, failed;
    private int page, verifiedPage = -1, verifiedFinish = -1;
    private String entryReason = "", stage = "";
    private final Runnable watch = this::watchPage;
    private final Runnable recheck = () -> { if (portalDocument()) verify(false); };
    private int remainingChecks;


    @Override public void onCreate(Bundle saved) {
        Screen.theme(this);
        super.onCreate(saved);
        setResult(RESULT_CANCELED);
        kind = getIntent().getStringExtra("kind");
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        LinearLayout buttons = new LinearLayout(this);
        add(buttons, "‹ 返回", this::finish);
        add(buttons, "重试", () -> {
            if (portalDocument()) verify(true);
            else start(portal, "已开始重试");
        });
        add(buttons, "检查登录", () -> verify(true));
        root.addView(buttons);
        message = Screen.label(this, "", 14);
        int pad = Screen.dp(this, 12);
        message.setPadding(pad, 0, pad, 0);
        message.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(message);
        changeEntry = add(root, "", () -> start(!portal, ""));
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setIndeterminate(true);
        root.addView(progress);
        content = new FrameLayout(this);
        queries = new AcademicBrowser(content,()->browser);
        academic = new Academic(this,queries);
        root.addView(content, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
        Screen.bars(this, root);
        start(false, "");
    }

    private Button add(LinearLayout parent, String text, Runnable action) {
        Button button = Screen.button(this, text);
        button.setOnClickListener(v -> action.run());
        parent.addView(button);
        return button;
    }

    private void status(String text) {
        String prefix = entryReason.isEmpty() ? "" : entryReason + "。";
        message.setText("第 " + load.attempt + " 次 · " + prefix + text);
    }

    private void resetView() {
        handler.removeCallbacks(watch);
        handler.removeCallbacks(recheck);
        queries.close();
        WebView old = browser;
        browser = null;
        if (old != null) {
            content.removeView(old);
            old.destroy();
        }
    }

    private void start(boolean usePortal, String reason) {
        load.start(usePortal, SystemClock.elapsedRealtime());
        resetView();
        portal = usePortal;
        entryReason = reason;
        checking = verifyAgain = handedOff = probing = failed = false;
        page = 0;
        verifiedPage = verifiedFinish = -1;
        stage = portal ? "教务登录页" : "统一认证入口";
        changeEntry.setText(portal ? "改用统一认证入口" : "改用教务登录页");
        progress.setVisibility(View.VISIBLE);
        scheduleWatch();
        // Keep the original OAuth request, redirect state and callback in one browser session.
        openPage(portal ? PORTAL_LOGIN : AcademicEntry.ENTRY);
    }

    private void openPage(String url) {
        stage = IDP.equals(Uri.parse(url).getHost()) ? "jAccount 登录页" : "教务登录页";
        status("正在打开" + stage + "…");
        WebView v = new WebView(this);
        browser = v;
        content.addView(v, new FrameLayout.LayoutParams(-1, -1));
        WebSettings s = v.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setBlockNetworkLoads(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        CookieManager jar = CookieManager.getInstance();
        jar.setAcceptCookie(true);
        jar.setAcceptThirdPartyCookies(v, true);
        v.setWebChromeClient(new WebChromeClient());
        v.setWebViewClient(new LoginClient());
        v.loadUrl(url);
    }

    private final class LoginClient extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
            if (v != browser) return true;
            Uri u = req.getUrl();
            if ("https".equalsIgnoreCase(u.getScheme())) return false;
            if (upgradePortalUrl(v, req)) return true;
            if (isAppHandoff(v.getUrl(), u)) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE));
                    handedOff = true;
                    status("请在交我办确认登录，然后返回这里。");
                } catch (ActivityNotFoundException e) {
                    status("请在学校页面选择账号密码或短信登录。");
                }
            } else if (req.isForMainFrame()) {
                problem("学校返回了无法打开的登录地址");
            }
            return true;
        }

        @Override public void onPageStarted(WebView v, String url, Bitmap icon) {
            if (v != browser || failed) return;
            queries.navigating();
            page++;
            remainingChecks = 4;
            handler.removeCallbacks(recheck);
            probing = false;
            progress.setVisibility(View.VISIBLE);
            if (load.navigating(SystemClock.elapsedRealtime())) scheduleWatch();
        }

        @Override public void onPageCommitVisible(WebView v, String url) { inspect(v, url, false); }
        @Override public void onPageFinished(WebView v, String url) { inspect(v, url, true); }

        @Override public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError error) {
            if (v != browser || failed || !req.isForMainFrame() || upgradePortalUrl(v, req)) return;
            problem("无法连接 " + req.getUrl().getHost() + "（网络错误 " + error.getErrorCode() + "）");
        }

        @Override public void onReceivedHttpError(WebView v, WebResourceRequest req, WebResourceResponse res) {
            if (v == browser && !failed && req.isForMainFrame())
                problem("学校网页返回 HTTP " + res.getStatusCode());
        }

        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
            if (v == browser) {
                resetView();
                problem("登录页面进程已中断");
            }
            return true;
        }
    }

    private boolean upgradePortalUrl(WebView view, WebResourceRequest req) {
        if (!req.isForMainFrame() || !"GET".equals(req.getMethod())) return false;
        String secured = AcademicNavigation.securePortalUrl(req.getUrl().toString());
        if (secured == null) return false;
        view.loadUrl(secured);
        return true;
    }

    static boolean isAppHandoff(String from, Uri to) {
        if (from == null) return false;
        Uri origin = Uri.parse(from);
        return "https".equals(origin.getScheme()) && IDP.equals(origin.getHost())
            && "jaccount".equals(to.getScheme()) && "login".equals(to.getHost());
    }

    private void inspect(WebView v, String url, boolean finished) {
        if (v == null || v != browser || failed || url == null || !url.equals(v.getUrl())) return;
        Uri u = Uri.parse(url);
        if (!"https".equals(u.getScheme())) return;
        boolean idp = IDP.equals(u.getHost());
        boolean school = PORTAL.equals(u.getHost());
        boolean entry = school && "/jaccountlogin".equals(u.getPath());
        boolean portalLogin = school && u.getPath() != null && u.getPath().contains("login_slogin");
        if (school && !portalLogin && (!entry || u.getQuery() != null) &&
                (verifiedPage != page || (finished && verifiedFinish != page))) {
            verifiedPage = page;
            if (finished) verifiedFinish = page;
            verify(false);
        }
        if (school && !entry && !portalLogin && finished) {
            load.displayed();
            handler.removeCallbacks(watch);
            progress.setVisibility(View.GONE);
            return;
        }
        if ((!school && !idp) || entry || !load.waiting || probing) return;
        probing = true;
        int document = page;
        v.evaluateJavascript(VISIBLE_DOCUMENT, answer -> {
            if (v != browser || document != page || failed) return;
            probing = false;
            if (!"true".equals(answer) || !url.equals(v.getUrl())) return;
            load.displayed();
            handler.removeCallbacks(watch);
            progress.setVisibility(View.GONE);
            entryReason = "";
            if (idp) status("请在学校页面完成 jAccount 登录。");
            else if (portalLogin) status("请在教务登录页选择「通过 jAccount 登录」。");
            else status("学校页面已打开，请等待教务登录确认。");
        });
    }

    private void scheduleWatch() {
        handler.removeCallbacks(watch);
        handler.postDelayed(watch, 750);
    }

    private void watchPage() {
        if (failed || isFinishing() || !load.waiting) return;
        AcademicPageWait.Action action = load.poll(SystemClock.elapsedRealtime());
        if (action != AcademicPageWait.Action.NONE) {
            recover(action, stage + "在 20 秒内未显示内容");
            return;
        }
        if (browser != null) inspect(browser, browser.getUrl(), false);
        scheduleWatch();
    }

    private void problem(String reason) {
        if (!failed && !isFinishing()) recover(load.failed(), reason);
    }

    private void recover(AcademicPageWait.Action action, String reason) {
        handler.removeCallbacks(watch);
        progress.setVisibility(View.GONE);
        // A late school callback can still complete login after a visible timeout on the last route.
        failed = action == AcademicPageWait.Action.OPEN_PORTAL;
        if (action == AcademicPageWait.Action.OPEN_PORTAL) {
            int attempt = load.attempt;
            handler.post(() -> {
                if (attempt == load.attempt && !isFinishing() && !isDestroyed()) start(true, reason);
            });
        } else {
            status(reason + "。可重试或切换入口。");
        }
    }

    private boolean portalDocument() {
        String url = browser == null ? null : browser.getUrl();
        if (url == null || isFinishing() || isDestroyed()) return false;
        Uri uri = Uri.parse(url);
        return "https".equals(uri.getScheme()) && PORTAL.equals(uri.getHost()) &&
            uri.getPath() != null && !uri.getPath().contains("login_slogin") &&
            (!"/jaccountlogin".equals(uri.getPath()) || uri.getQuery() != null);
    }

    private void verify(boolean explicit) {
        handler.removeCallbacks(recheck);
        if (!portalDocument()) {
            if (explicit) status("请先完成 jAccount 认证，返回教学信息服务网后会自动确认。");
            return;
        }
        if (checking) { verifyAgain = true; if(explicit)status("正在确认教务登录状态…"); return; }
        checking = true;
        int attempt = load.attempt;
        if (explicit) status("正在确认教务登录状态…");
        io.execute(() -> {
            boolean valid = false;
            boolean waitForSession = false;
            String message = "";
            try {
                academic.confirmSession(kind,Vault.prefs(this).getString("canvasStudent",""));
                valid = true;
            } catch (Exception e) {
                if (e instanceof SocketTimeoutException) message = "教务查询超时，请检查网络后重试。";
                else if (e instanceof UnknownHostException) message = "无法连接教学信息服务网，请检查校园网或 VPN。";
                else if (e instanceof java.io.IOException && e.getMessage()!=null &&
                        e.getMessage().startsWith("教务")) message = e.getMessage();
                else message = "教务登录确认失败（"+e.getClass().getSimpleName()+"）。";
                waitForSession = e instanceof Academic.QueryUnavailable || e instanceof Academic.LoginRequired;
            }
            boolean success = valid;
            boolean retry = waitForSession;
            String note = message;
            runOnUiThread(() -> {
                if (attempt != load.attempt || isFinishing() || isDestroyed()) return;
                checking = false;
                if (success) { CookieManager.getInstance().flush(); setResult(RESULT_OK); finish(); }
                else if (verifyAgain) { verifyAgain = false; verify(true); }
                else if (portalDocument() || explicit) {
                    status(note);
                    if (retry && portalDocument() && remainingChecks > 0) {
                        remainingChecks--;
                        handler.postDelayed(recheck, 2000);
                    }
                }
            });
        });
    }

    @Override protected void onResume() {
        super.onResume();
        if (handedOff) { handedOff = false; verify(true); }
    }

    @Override public void onBackPressed() { finish(); }

    @Override protected void onDestroy() {
        resetView();
        handler.removeCallbacksAndMessages(null);
        io.shutdownNow();
        super.onDestroy();
    }
}
