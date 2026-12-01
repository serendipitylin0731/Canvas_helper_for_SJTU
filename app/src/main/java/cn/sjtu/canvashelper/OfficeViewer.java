package cn.sjtu.canvashelper;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.RenderProcessGoneDetail;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Consumer;

/** A private, read-only origin for one document and the bundled Office rendering engine. */
public final class OfficeViewer extends WebView {
    private static final String HOST = "office.canvas-helper.invalid";
    private static final String ORIGIN = "https://" + HOST;
    private static final String POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; "
        + "style-src 'self' 'unsafe-inline'; connect-src 'self' blob:; frame-src blob:; worker-src 'self'; "
        + "img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'";
    private final File document;

    public OfficeViewer(Context context, File document, String name, Consumer<WebView> rendererLost) {
        super(context);
        this.document = document;
        setBackgroundColor(Screen.bg(context));
        getSettings().setJavaScriptEnabled(true);
        getSettings().setAllowFileAccess(false);
        getSettings().setAllowContentAccess(false);
        getSettings().setSupportZoom(true);
        getSettings().setBuiltInZoomControls(true);
        getSettings().setDisplayZoomControls(false);
        setWebViewClient(new WebViewClient() {
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                rendererLost.accept(view); return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if (!"GET".equals(req.getMethod()) || !"https".equals(uri.getScheme())
                        || !HOST.equals(uri.getEncodedAuthority())) return missing();
                return serve(uri.getEncodedPath());
            }

            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                // Only the generated, sandboxed document may navigate an embedded frame.
                return req.isForMainFrame() || !"blob".equals(req.getUrl().getScheme());
            }
        });
        String theme = Screen.dark(context) ? "dark" : "light";
        loadUrl(ORIGIN + "/index.html?theme=" + theme + "#" + Uri.encode(name));
    }

    private WebResourceResponse serve(String path) {
        try {
            String type;
            InputStream stream;
            switch (path) {
                case "/source":
                    // Readers own the temporary file. Opening a new stream also supports a retry.
                    return response("application/octet-stream", new FileInputStream(document));
                case "/index.html": type = "text/html"; break;
                case "/viewer.css": type = "text/css"; break;
                case "/viewer.js":
                case "/engine.mjs":
                case "/worker.mjs":
                case "/vendor/ppt/core.js":
                case "/vendor/ppt/geometry.js":
                case "/vendor/ppt/parser-C9d4nRaU.js":
                case "/vendor/ppt/zip-dBMiX7Zm.js":
                case "/vendor/ppt/comment-export-CpTHwH59.js":
                case "/presentation.mjs":
                case "/vendor/odr-core.mjs":
                case "/vendor/index.js": type = "text/javascript"; break;
                case "/vendor/odr-core.wasm": type = "application/wasm"; break;
                default: return missing();
            }
            stream = getContext().getAssets().open("office" + path);
            return response(type, stream);
        } catch (IOException e) {
            return missing();
        }
    }

    private static WebResourceResponse response(String type, InputStream stream) {
        Map<String,String> headers = new HashMap<>();
        headers.put("Content-Security-Policy", POLICY);
        headers.put("Cache-Control", "no-store");
        headers.put("X-Content-Type-Options", "nosniff");
        return new WebResourceResponse(type, type.startsWith("text/") ? "UTF-8" : null,
            200, "OK", headers, stream);
    }

    private static WebResourceResponse missing() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
            Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }
}
