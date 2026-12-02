package cn.sjtu.canvashelper;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.PixelCopy;
import android.view.SurfaceView;
import android.view.View;

import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Shares just the material view in the host Activity window, excluding the dialog, keyboard and system bars. */
final class PageCapture {
    private static final ExecutorService ENCODER = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "course-page-image");
        t.setDaemon(true);
        return t;
    });

    static void text(String title, String text, CourseAssistant.Reply reply) {
        try { reply.ok(new JSONObject().put("title", title).put("text", AiMessage.limit(text, 12000))); }
        catch (Exception e) { reply.fail("无法读取这页资料"); }
    }

    static void image(Activity activity, View material, String title, String extra, String model, CourseAssistant.Reply reply) {
        if (!"qwen".equals(model)) {
            reply.fail("当前内容需要识图，请切换至 Qwen 或关闭附上当前页面");
            return;
        }
        Rect area = new Rect();
        if (material == null || !material.isAttachedToWindow() || !material.getLocalVisibleRect(area) || area.isEmpty()) {
            reply.fail("当前资料尚未显示，请稍后重试");
            return;
        }
        int[] location = new int[2];
        material.getLocationInWindow(location);
        area.offset(location[0], location[1]);
        float scale = Math.min(1f, 1440f / Math.max(area.width(), area.height()));
        Bitmap frame = Bitmap.createBitmap(Math.max(1, Math.round(area.width() * scale)),
            Math.max(1, Math.round(area.height() * scale)), Bitmap.Config.ARGB_8888);
        PixelCopy.OnPixelCopyFinishedListener done = result -> {
            if (result != PixelCopy.SUCCESS || activity.isDestroyed()) {
                frame.recycle();
                reply.fail("当前画面还未就绪，请返回资料稍后重试");
                return;
            }
            ENCODER.execute(() -> {
                try {
                    encode(frame, title, extra, reply);
                } catch (Exception e) { reply.fail("当前画面过大或无法读取"); }
                finally { frame.recycle(); }
            });
        };
        Handler main = new Handler(Looper.getMainLooper());
        try {
            if (material instanceof SurfaceView) PixelCopy.request((SurfaceView) material, frame, done, main);
            else PixelCopy.request(activity.getWindow(), area, frame, done, main);
        } catch (IllegalArgumentException e) {
            frame.recycle();
            reply.fail("当前资料画面暂时不可用");
        }
    }

    private static void encode(Bitmap frame, String title, String extra, CourseAssistant.Reply reply) throws Exception {
        ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
        if (!frame.compress(Bitmap.CompressFormat.JPEG, 83, jpeg)) throw new IllegalStateException();
        if (jpeg.size() > 750_000) {
            jpeg.reset();
            if (!frame.compress(Bitmap.CompressFormat.JPEG, 58, jpeg)) throw new IllegalStateException();
        }
        if (jpeg.size() > 950_000) throw new IllegalStateException();
        String data = "data:image/jpeg;base64," + Base64.encodeToString(jpeg.toByteArray(), Base64.NO_WRAP);
        reply.ok(new JSONObject().put("title", title).put("text", extra).put("image", data));
    }

    static void clipboard(Activity activity, CourseAssistant.Reply reply) {
        android.content.ClipboardManager clipboard = activity.getSystemService(android.content.ClipboardManager.class);
        android.content.ClipData clip = clipboard.getPrimaryClip();
        if (clip == null || clip.getItemCount() == 0) { reply.fail("剪贴板里没有截图"); return; }
        android.net.Uri uri = clip.getItemAt(0).getUri();
        if (uri == null || !"content".equals(uri.getScheme())) { reply.fail("剪贴板里没有可读取的图片"); return; }
        android.content.ContentResolver resolver = activity.getContentResolver();
        ENCODER.execute(() -> {
            Bitmap picture = null;
            try {
                String type = resolver.getType(uri);
                if (type == null || !type.startsWith("image/")) throw new java.io.IOException();
                android.graphics.BitmapFactory.Options options = new android.graphics.BitmapFactory.Options();
                options.inJustDecodeBounds = true;
                try (java.io.InputStream in = resolver.openInputStream(uri)) {
                    android.graphics.BitmapFactory.decodeStream(in, null, options);
                }
                if (options.outWidth <= 0 || options.outHeight <= 0) throw new java.io.IOException();
                options.inSampleSize = 1;
                while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 2048) options.inSampleSize *= 2;
                options.inJustDecodeBounds = false;
                try (java.io.InputStream in = resolver.openInputStream(uri)) {
                    picture = android.graphics.BitmapFactory.decodeStream(in, null, options);
                }
                if (picture == null) throw new java.io.IOException();
                encode(picture, "粘贴的截图", "", reply);
            } catch (Exception e) { reply.fail("无法读取剪贴板图片，请重新复制截图"); }
            finally { if (picture != null) picture.recycle(); }
        });
    }

    private PageCapture() {}
}
