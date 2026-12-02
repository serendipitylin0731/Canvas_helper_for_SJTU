package cn.sjtu.canvashelper;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.pdf.PdfRenderer;
import android.icu.text.Collator;
import android.net.Uri;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.view.Gravity;
import android.view.View;
import android.webkit.*;
import android.widget.*;
import org.json.JSONObject;
import org.json.JSONTokener;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class ReaderActivity extends Activity {
    private static final long MAX_PREVIEW_BYTES = 160L * 1024 * 1024;
    private static final Collator FILE_NAME_ORDER = Collator.getInstance(Locale.forLanguageTag("zh-CN-u-kn-true")).freeze();
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private CourseAssistant assistant;
    private FrameLayout body;
    private boolean remotePage;
    private LinearLayout bar;
    private String name, url, mime;
    private long id, course;
    // Only the io executor creates, reads and removes the cache files.
    private File cached, decodedImage;
    private VerticalPdfReader pdf;
    private WebView browser;
    private MediaDocumentView player;
    private boolean active;
    private volatile boolean closed;
    private String downloadUrl, downloadName, downloadType;
    private boolean downloadCookies, openAfterSave;

    @Override public void onCreate(Bundle state) {
        Screen.theme(this);
        super.onCreate(state);
        Intent i = getIntent();
        name = i.getStringExtra("name");
        url = i.getStringExtra("url");
        mime = i.getStringExtra("mime");
        id = i.getLongExtra("id", 0);
        course = i.getLongExtra("course", 0);
        if (state != null) {
            downloadUrl = state.getString("downloadUrl"); downloadName = state.getString("downloadName");
            downloadType = state.getString("downloadType"); downloadCookies = state.getBoolean("downloadCookies");
            openAfterSave = state.getBoolean("openAfterSave");
        }
        boolean file = "file".equals(i.getStringExtra("mode"));
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        action("‹ 返回", v -> finish());
        TextView title = Screen.label(this, name, 16);
        title.setSingleLine(true);
        title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        bar.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
        if (file) {
            action("下载", v -> pickSave(url, name, mime, false, false));
            ImageButton more = new ImageButton(this, null, android.R.attr.borderlessButtonStyle);
            more.setImageResource(android.R.drawable.ic_menu_more);
            more.setColorFilter(Screen.ink(this));
            more.setContentDescription("文件打开方式");
            bar.addView(more, new LinearLayout.LayoutParams(Screen.dp(this, 48), Screen.dp(this, 48)));
            more.setOnClickListener(v -> {
                PopupMenu menu = new PopupMenu(this, more);
                menu.getMenu().add("保存并用其他应用打开").setOnMenuItemClickListener(item -> {
                    pickSave(url, name, mime, false, true); return true;
                });
                menu.show();
            });
        }
        if (course > 0) assistant = new CourseAssistant(this, bar, course, name, this::sharePage);
        body = new FrameLayout(this);
        root.addView(bar);
        root.addView(body, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
        Screen.bars(this, root);
        if (file) loadFile(); else web(url);
    }

    private void action(String text, View.OnClickListener click) {
        Button b = Screen.button(this, text); b.setOnClickListener(click); bar.addView(b);
    }
    private void show(View v) { body.removeAllViews(); body.addView(v); }
    private void showWebPreview(WebView view) {
        show(view);
        ProgressBar progress = new ProgressBar(this);
        int size = Screen.dp(this, 28);
        body.addView(progress, new FrameLayout.LayoutParams(size, size, Gravity.CENTER));
        view.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView current, int percent) {
                if (percent == 100 && progress.getParent() == body)
                    current.postVisualStateCallback(0, new WebView.VisualStateCallback() {
                        @Override public void onComplete(long requestId) { body.removeView(progress); }
                    });
            }
        });
    }
    private void status(String text) {
        LinearLayout box = new LinearLayout(this);
        box.setGravity(Gravity.CENTER);
        int size = Screen.dp(this, 22);
        box.addView(new ProgressBar(this), size, size);
        TextView label = Screen.label(this, text, 16);
        label.setPadding(Screen.dp(this, 10), 0, 0, 0);
        box.addView(label); show(box);
    }
    private void failure(String text) { failure(text, false); }
    private void failure(String text, boolean canRetry) {
        if (closed) return;
        LinearLayout box = new LinearLayout(this);
        box.setGravity(Gravity.CENTER);
        box.setOrientation(LinearLayout.VERTICAL);
        box.addView(Screen.label(this, text, 16));
        if (id > 0) {
            if (canRetry) {
                Button retry = Screen.button(this, "重新预览");
                retry.setOnClickListener(v -> loadFile()); box.addView(retry);
            }
            Button open = Screen.button(this, "保存并用其他应用打开");
            open.setOnClickListener(v -> pickSave(url, name, mime, false, true)); box.addView(open);
            Button original = Screen.button(this, "在 Canvas 查看原件");
            original.setOnClickListener(v -> web(Canvas.SITE + "/courses/" + course + "/files/" + id)); box.addView(original);
        }
        show(box);
    }
    private void rendererLost(WebView view) {
        body.removeView(view);
        if (view == browser) browser = null;
        view.destroy();
        if (closed) return;
        failure("显示页面已中断，可重新打开文件或保存原件。", true);
    }
    private void sharePage(String model, boolean snapshot, CourseAssistant.Reply reply) {
        View material = body.getChildAt(0);
        if (material == null) { reply.fail("当前资料尚未显示"); return; }
        if (material == pdf) { pdf.share(name, model, reply); return; }
        if (material == player) { player.share(name, model, reply); return; }
        if (material != browser) { reply.fail("当前没有已打开的资料"); return; }
        WebView page = browser;
        boolean remote = remotePage;
        if (remote && !AiAddress.courseMaterial(page.getUrl(), course)) {
            reply.fail("可在课程资料页附上内容。此网页支持直接提问。"); return;
        }
        if (snapshot || page instanceof ImageDocumentView) {
            PageCapture.image(this, page, name, "", model, reply); return;
        }
        boolean office = page instanceof OfficeViewer;
        String script;
        try {
            if (office) script = "window.officeChatContext ? window.officeChatContext() : null";
            else try (InputStream code = getAssets().open("ai-visible-text.js")) {
                script = Canvas.read(code, 20000);
                // Check location inside the document too: a WebView may already be navigating to SSO.
                if (remote) script = "(location.origin==='https://oc.sjtu.edu.cn' && /^\\/courses\\/" + course
                    + "\\/(pages|assignments|files|modules|discussion_topics)(\\/|$)/.test(location.pathname)) ? " + script + " : ''";
            }
        } catch (Exception e) { reply.fail("无法读取当前页"); return; }
        page.evaluateJavascript(script, value -> {
            if (closed || page != browser || body.getChildAt(0) != page) { reply.fail("资料页面已切换"); return; }
            if (remote && !AiAddress.courseMaterial(page.getUrl(), course)) { reply.fail("该网页无法附上内容"); return; }
            String title = name, text = "";
            try {
                Object result = new JSONTokener(value).nextValue();
                if (result instanceof JSONObject) {
                    JSONObject selection = (JSONObject) result;
                    title = selection.optString("title", name);
                    text = selection.optString("text", "");
                } else if (result instanceof String) text = (String) result;
            } catch (Exception ignored) {}
            if (!remote && (text.trim().isEmpty() || office && "qwen".equals(model))) {
                PageCapture.image(this, page, title, text.trim().isEmpty() ? "" : AiMessage.limit(text, 12000), model, reply);
            } else if (!text.trim().isEmpty()) PageCapture.text(title, text, reply);
            else reply.fail("本页没有可分享的课程正文");
        });
    }

    private void web(String address) {
        if (address == null || !address.startsWith("https://")) { failure("缺少可打开的 HTTPS 地址"); return; }
        remotePage = true;
        browser = new WebView(this);
        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(true); settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false); settings.setAllowContentAccess(false);
        settings.setSupportZoom(true); settings.setBuiltInZoomControls(true); settings.setDisplayZoomControls(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(browser, true);
        browser.setWebViewClient(new WebViewClient() {
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                rendererLost(view); return true;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !"https".equals(r.getUrl().getScheme());
            }
        });
        browser.setDownloadListener((u, agent, disposition, type, len) ->
            pickSave(u, URLUtil.guessFileName(u, disposition, type), type, true, false));
        showWebPreview(browser);
        browser.loadUrl(address);
    }

    private void loadFile() {
        remotePage = false;
        status("正在打开文件…");
        PreviewFormat format = PreviewFormat.of(name, mime);
        mime = format.mime;
        if (format.kind == PreviewFormat.Kind.VIDEO || format.kind == PreviewFormat.Kind.AUDIO) {
            io.execute(() -> {
                try {
                    String signed = Canvas.account(this).object("files/" + id + "/public_url").getString("public_url");
                    if (!"https".equals(Uri.parse(signed).getScheme())) throw new IOException("缺少播放地址");
                    play(Uri.parse(signed), format, true);
                } catch (Exception e) { if (!closed) loadLocal(format); }
            });
        } else io.execute(() -> loadLocal(format));
    }

    private File original() throws Exception {
        if (cached != null) return cached;
        if (closed) throw new IOException("预览已关闭");
        File file = File.createTempFile("preview-", ".tmp", getCacheDir());
        try {
            HttpURLConnection h = Canvas.account(this).downloadFile(new URL(url));
            try (InputStream in = h.getInputStream(); OutputStream out = new FileOutputStream(file)) {
                Canvas.copy(in, out, MAX_PREVIEW_BYTES);
            } finally { h.disconnect(); }
            cached = file;
            return file;
        } finally { if (cached != file) file.delete(); }
    }

    private void loadLocal(PreviewFormat requested) {
        try {
            File file = original();
            if (closed) return;
            PreviewFormat f = requested.inspect(file);
            switch (f.kind) {
                case PDF: {
                    ParcelFileDescriptor fd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
                    PdfRenderer doc;
                    try { doc = new PdfRenderer(fd); }
                    catch (Exception e) { fd.close(); throw e; }
                    runOnUiThread(() -> {
                        if (closed) { doc.close(); return; }
                        pdf = new VerticalPdfReader(this, doc); show(pdf);
                    });
                    break;
                }
                case OFFICE: {
                    String display = f.extension.isEmpty() || (name != null &&
                        name.toLowerCase(java.util.Locale.ROOT).endsWith("." + f.extension)) ? name : name + "." + f.extension;
                    runOnUiThread(() -> { if (!closed) { browser = new OfficeViewer(this, file, display, this::rendererLost); showWebPreview(browser); } });
                    break;
                }
                case IMAGE: {
                    boolean heif = f.mime.equals("image/heic") || f.mime.equals("image/heif");
                    File source = heif ? decodeHeif(file) : file;
                    runOnUiThread(() -> { if (!closed) { browser = new ImageDocumentView(this, source, heif ? "image/png" : f.mime, this::rendererLost); showWebPreview(browser); } });
                    break;
                }
                case TEXT:
                case ARCHIVE: {
                    String html = PreviewText.html(file, f.extension, Screen.dark(this), FILE_NAME_ORDER::compare);
                    runOnUiThread(() -> { if (!closed) showText(html); });
                    break;
                }
                case AUDIO:
                case VIDEO: play(Uri.fromFile(file), f, false); break;
                default: runOnUiThread(() -> failure("此格式请使用设备上对应的应用打开。"));
            }
        } catch (Exception e) {
            runOnUiThread(() -> failure("预览失败：" + (e.getMessage() == null ? "读取出错" : e.getMessage())));
        }
    }

    private File decodeHeif(File file) throws IOException {
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(file.getPath(), options);
        options.inSampleSize = 1;
        while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 4096) options.inSampleSize *= 2;
        options.inJustDecodeBounds = false;
        Bitmap image = BitmapFactory.decodeFile(file.getPath(), options);
        if (image == null) throw new IOException("当前系统无法解码 HEIF 图片");
        try {
            decodedImage = File.createTempFile("preview-", ".tmp", getCacheDir());
            try (OutputStream out = new FileOutputStream(decodedImage)) {
                if (!image.compress(Bitmap.CompressFormat.PNG, 100, out)) throw new IOException("图片解码失败");
            }
        } finally { image.recycle(); }
        return decodedImage;
    }

    private void showText(String html) {
        browser = new WebView(this);
        WebSettings s = browser.getSettings();
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setBlockNetworkLoads(true);
        s.setUseWideViewPort(true); s.setSupportZoom(true); s.setBuiltInZoomControls(true); s.setDisplayZoomControls(false);
        browser.setWebViewClient(new WebViewClient() {
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                rendererLost(view); return true;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) { return true; }
        });
        showWebPreview(browser);
        browser.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
    }

    private void play(Uri source, PreviewFormat f, boolean streaming) {
        runOnUiThread(() -> {
            if (closed) return;
            player = new MediaDocumentView(this, source, f.kind == PreviewFormat.Kind.AUDIO, () -> {
                if (closed) return;
                if (player != null) { player.close(); player = null; }
                if (streaming) { status("正在读取原文件…"); io.execute(() -> loadLocal(f)); }
                else failure("系统无法解码该媒体文件。");
            });
            show(player); player.setActive(active);
        });
    }

    private void pickSave(String u, String n, String t, boolean cookies, boolean open) {
        if (u == null || !u.startsWith("https://")) {
            Toast.makeText(this, "此资源没有可下载的 HTTPS 链接", Toast.LENGTH_LONG).show(); return;
        }
        downloadUrl = u; downloadName = n; downloadCookies = cookies; openAfterSave = open;
        String best = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(PreviewFormat.of(n,t).extension);
        downloadType = t == null || t.isEmpty() || t.equals("application/octet-stream") ?
            (best == null ? "application/octet-stream" : best) : t;
        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(downloadType).putExtra(Intent.EXTRA_TITLE, n), 11);
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != 11 || result != RESULT_OK || data == null || data.getData() == null || downloadUrl == null) return;
        Uri target = data.getData();
        String src = downloadUrl, type = downloadType;
        boolean cookies = downloadCookies, open = openAfterSave;
        Toast.makeText(this, "正在保存 " + downloadName, Toast.LENGTH_SHORT).show();
        io.execute(() -> {
            try (OutputStream out = getContentResolver().openOutputStream(target, "wt")) {
                if (out == null) throw new IOException("无法写入所选位置");
                if (cached != null && !cookies && src.equals(url)) {
                    try (InputStream in = new FileInputStream(cached)) { Canvas.copy(in, out, Long.MAX_VALUE); }
                } else {
                    HttpURLConnection h = cookies ? Canvas.download(new URL(src), null, true) : Canvas.account(this).downloadFile(new URL(src));
                    try (InputStream in = h.getInputStream()) { Canvas.copy(in, out, Long.MAX_VALUE); }
                    finally { h.disconnect(); }
                }
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(this, "下载失败：" + e.getMessage(), Toast.LENGTH_LONG).show()); return;
            }
            runOnUiThread(() -> {
                if (open && !closed) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(target, type)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)); }
                    catch (ActivityNotFoundException e) { Toast.makeText(this, "文件已保存，设备上没有相应的阅读器", Toast.LENGTH_LONG).show(); }
                } else Toast.makeText(this, "文件已保存", Toast.LENGTH_SHORT).show();
            });
        });
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putString("downloadUrl", downloadUrl); out.putString("downloadName", downloadName);
        out.putString("downloadType", downloadType); out.putBoolean("downloadCookies", downloadCookies);
        out.putBoolean("openAfterSave", openAfterSave);
    }
    @Override protected void onResume() { super.onResume(); active = true; if (player != null) player.setActive(true); }
    @Override protected void onPause() { active = false; if (player != null) player.setActive(false); super.onPause(); }
    @Override public void onBackPressed() {
        if (browser != null && browser.canGoBack()) browser.goBack(); else super.onBackPressed();
    }
    @Override protected void onDestroy() {
        closed = true;
        if (assistant != null) assistant.close();
        if (browser != null) { body.removeView(browser); browser.destroy(); }
        if (player != null) player.close();
        if (pdf != null) pdf.close();
        io.execute(() -> { if (cached != null) cached.delete(); if (decodedImage != null) decodedImage.delete(); });
        io.shutdown();
        super.onDestroy();
    }
}
