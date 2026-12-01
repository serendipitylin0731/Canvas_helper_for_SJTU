package cn.sjtu.canvashelper;

import android.app.Activity;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.RenderProcessGoneDetail;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.function.Consumer;

/** WebView's image decoder preserves animated frames and SVG scaling; pinch zoom stays native. */
final class ImageDocumentView extends WebView {
    private static final String ORIGIN = "https://image.invalid";
    ImageDocumentView(Activity activity, File file, String mime, Consumer<WebView> rendererLost) {
        super(activity);
        WebSettings settings = getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        setBackgroundColor(Screen.bg(activity));
        setWebViewClient(new WebViewClient() {
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                rendererLost.accept(view); return true;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                if ((ORIGIN + "/original").equals(req.getUrl().toString())) {
                    try { return new WebResourceResponse(mime, null, new FileInputStream(file)); }
                    catch (IOException ignored) { /* The activity may have been closed. */ }
                }
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
        });
        boolean dark = Screen.dark(activity);
        String bg = dark ? "#101010" : "#fafafa";
        String ink = dark ? "#f5f5f5" : "#202020";
        String html = "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>" +
            "<meta http-equiv=Content-Security-Policy content=\"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'\">" +
            "<style>body{margin:0;background:"+bg+"}img{display:block;width:100vw;height:100vh;object-fit:contain;color:"+ink+"}</style>" +
            "<img alt='设备无法显示该图片，可下载原件查看' src='/original'>";
        loadDataWithBaseURL(ORIGIN + "/", html, "text/html", "UTF-8", null);
    }
}
