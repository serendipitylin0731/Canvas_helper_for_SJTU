package cn.sjtu.canvashelper;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.LuminanceSource;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import com.journeyapps.barcodescanner.CameraPreview;
import com.journeyapps.barcodescanner.DecoratedBarcodeView;
import com.journeyapps.barcodescanner.DefaultDecoderFactory;

import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class QrScanActivity extends Activity {
    private static final int CAMERA = 1, ALBUM = 2;
    private final ExecutorService images = Executors.newSingleThreadExecutor();
    private DecoratedBarcodeView preview;
    private TextView status, content;
    private ScrollView resultPanel;
    private Button retry, copy, open, album;
    private boolean visible, cameraRunning, requested, reading;
    private String result;

    @Override public void onCreate(Bundle saved) {
        Screen.theme(this);
        super.onCreate(saved);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        Screen.bars(this, root);
        LinearLayout toolbar = new LinearLayout(this);
        Button back = Screen.button(this, "返回");
        back.setOnClickListener(v -> finish());
        toolbar.setGravity(android.view.Gravity.CENTER_VERTICAL);
        toolbar.addView(back);
        toolbar.addView(Screen.label(this, "扫一扫", 22));
        root.addView(toolbar);
        preview = new DecoratedBarcodeView(this);
        preview.setStatusText("");
        preview.getBarcodeView().setDecoderFactory(new DefaultDecoderFactory(
                Collections.singletonList(BarcodeFormat.QR_CODE), null, null, 2));
        preview.getBarcodeView().addStateListener(new CameraPreview.StateListener() {
            public void previewSized() { }
            public void previewStarted() { }
            public void previewStopped() { }
            public void cameraClosed() { }
            public void cameraError(Exception error) {
                if (visible && cameraRunning) unavailable("相机无法打开，请重试或从相册选图。");
            }
        });
        root.addView(preview, new LinearLayout.LayoutParams(-1, 0, 1));
        resultPanel = new ScrollView(this);
        content = Screen.label(this, "", 18);
        content.setTextIsSelectable(true);
        resultPanel.addView(content);
        root.addView(resultPanel, new LinearLayout.LayoutParams(-1, 0, 1));
        status = Screen.label(this, "", 16);
        int pad = Screen.dp(this, 16);
        content.setPadding(pad, pad, pad, pad);
        status.setPadding(pad, pad, pad, pad);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(status);
        LinearLayout actions = new LinearLayout(this);
        album = action(actions, "相册", () -> {
            try {
                startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE).setType("image/*"), ALBUM);
            } catch (ActivityNotFoundException error) {
                status.setText("设备上没有可用的图片选择器。");
            }
        });
        retry = action(actions, "重试", () -> {
            result = null;
            if (!permitted() && requested && !shouldShowRequestPermissionRationale(Manifest.permission.CAMERA)) {
                startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", getPackageName(), null)));
            } else if (!permitted()) askCamera();
            else startPreview();
        });
        copy = action(actions, "复制", () -> {
            getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("扫码结果", result));
            Toast.makeText(this, "已复制", Toast.LENGTH_SHORT).show();
        });
        open = action(actions, "打开链接", () -> {
            Uri address = webAddress(result);
            if (address == null) return;
            try { startActivity(new Intent(Intent.ACTION_VIEW, address).addCategory(Intent.CATEGORY_BROWSABLE)); }
            catch (ActivityNotFoundException error) { status.setText("设备上没有可用的浏览器。"); }
        });
        root.addView(actions);
        setContentView(root);
        if (saved != null) {
            result = saved.getString("result");
            requested = saved.getBoolean("requested");
        }
        if (result != null) showResult(result);
        else if (!permitted() && !requested) askCamera();
    }

    private Button action(LinearLayout row, String label, Runnable onClick) {
        Button button = Screen.button(this, label);
        button.setOnClickListener(v -> onClick.run());
        row.addView(button, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        return button;
    }

    private boolean permitted() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    private void askCamera() {
        requested = true;
        requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA);
    }

    private void startPreview() {
        if (!visible || result != null || reading || cameraRunning) return;
        if (!permitted()) { unavailable("允许相机权限即可实时扫码，也可以从相册选图。"); return; }
        resultPanel.setVisibility(View.GONE);
        copy.setVisibility(View.GONE);
        open.setVisibility(View.GONE);
        retry.setVisibility(View.GONE);
        preview.setVisibility(View.VISIBLE);
        status.setText("将二维码对准取景框");
        cameraRunning = true;
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        preview.decodeSingle(scan -> {
            if (visible && cameraRunning && scan.getText() != null) showResult(scan.getText());
        });
        preview.resume();
    }

    private void stopPreview() {
        cameraRunning = false;
        preview.pause();
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private void unavailable(String message) {
        stopPreview();
        preview.setVisibility(View.GONE);
        resultPanel.setVisibility(View.VISIBLE);
        content.setText("");
        copy.setVisibility(View.GONE);
        open.setVisibility(View.GONE);
        retry.setText(permitted() ? "重试相机" : "启用相机");
        retry.setVisibility(View.VISIBLE);
        status.setText(message);
    }

    private void showResult(String value) {
        result = value;
        stopPreview();
        preview.setVisibility(View.GONE);
        resultPanel.setVisibility(View.VISIBLE);
        content.setText(value);
        status.setText("识别结果");
        copy.setVisibility(View.VISIBLE);
        open.setVisibility(webAddress(value) == null ? View.GONE : View.VISIBLE);
        retry.setText("继续扫码");
        retry.setVisibility(View.VISIBLE);
    }

    private static Uri webAddress(String value) {
        if (value == null) return null;
        Uri uri = Uri.parse(value);
        String scheme = uri.getScheme();
        return ("https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme))
                && uri.getHost() != null && !uri.getHost().isEmpty() && uri.getUserInfo() == null ? uri : null;
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(code, permissions, grants);
        if (code == CAMERA) startPreview();
    }

    @Override protected void onResume() {
        super.onResume();
        visible = true;
        startPreview();
    }

    @Override protected void onPause() {
        visible = false;
        stopPreview();
        super.onPause();
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putBoolean("requested", requested);
        state.putString("result", result);
    }

    @Override protected void onDestroy() {
        images.shutdownNow();
        super.onDestroy();
    }

    @Override protected void onActivityResult(int code, int outcome, Intent data) {
        super.onActivityResult(code, outcome, data);
        if (code != ALBUM || outcome != RESULT_OK || data == null || data.getData() == null) return;
        Uri uri = data.getData();
        if (!"content".equals(uri.getScheme())) return;
        result = null;
        reading = true;
        unavailable("正在识别图片…");
        retry.setVisibility(View.GONE);
        album.setEnabled(false);
        images.execute(() -> {
            String decoded = null;
            String error = "没有识别到二维码，可换一张清晰的图片。";
            try { decoded = decodeImage(uri); }
            catch (IOException | RuntimeException failure) { error = "无法读取这张图片，请重新选择。"; }
            catch (ReaderException noCode) { /* Keep the scan-specific message. */ }
            String value = decoded, message = error;
            runOnUiThread(() -> {
                if (isDestroyed() || isFinishing()) return;
                reading = false;
                album.setEnabled(true);
                if (value == null) unavailable(message);
                else showResult(value);
            });
        });
    }

    private String decodeImage(Uri uri) throws IOException, ReaderException {
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        try (InputStream stream = getContentResolver().openInputStream(uri)) {
            BitmapFactory.decodeStream(stream, null, options);
        }
        if (options.outWidth < 1 || options.outHeight < 1) throw new IOException();
        options.inJustDecodeBounds = false;
        options.inSampleSize = 1;
        while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 2048)
            options.inSampleSize *= 2;
        Bitmap bitmap;
        try (InputStream stream = getContentResolver().openInputStream(uri)) {
            bitmap = BitmapFactory.decodeStream(stream, null, options);
        }
        if (bitmap == null) throw new IOException();
        int w = bitmap.getWidth(), h = bitmap.getHeight();
        int[] pixels = new int[w * h];
        try { bitmap.getPixels(pixels, 0, w, 0, 0, w, h); }
        finally { bitmap.recycle(); }
        LuminanceSource source = new RGBLuminanceSource(w, h, pixels);
        try { return decode(source); }
        catch (ReaderException normal) { return decode(source.invert()); }
    }

    private static String decode(LuminanceSource source) throws ReaderException {
        return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source)),
                Collections.singletonMap(DecodeHintType.TRY_HARDER, Boolean.TRUE)).getText();
    }
}
