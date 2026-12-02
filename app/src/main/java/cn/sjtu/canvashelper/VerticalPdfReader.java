package cn.sjtu.canvashelper;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.drawable.ColorDrawable;
import android.graphics.pdf.PdfRenderer;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import android.util.Size;
import android.util.SparseArray;
import android.util.SparseBooleanArray;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AbsListView;
import android.widget.BaseAdapter;
import android.widget.ListView;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import static cn.sjtu.canvashelper.PdfPageLayout.CACHE_BYTES;
import static cn.sjtu.canvashelper.PdfPageLayout.TILE_HEIGHT;

/** A continuous page list. Only tiles currently on screen are requested from the PDF renderer. */
final class VerticalPdfReader extends ListView implements AutoCloseable {
    private static final Size ESTIMATED_PAGE = new Size(595, 842);

    private final PdfRenderer document;
    private final int pageCount;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final SparseArray<Size> sizes = new SparseArray<>();
    private final SparseBooleanArray failed = new SparseBooleanArray();
    private final LruCache<Long, Bitmap> tiles = new LruCache<Long, Bitmap>(CACHE_BYTES) {
        @Override protected int sizeOf(Long key, Bitmap tile) { return tile.getAllocationByteCount(); }
    };
    private final Runnable update = this::renderVisible;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final Paint spinner = new Paint(Paint.ANTI_ALIAS_FLAG);
    private int rasterWidth;
    private boolean busy, scheduled, closed;

    /** The caller transfers ownership of the open renderer. Construct and close this view on the UI thread. */
    VerticalPdfReader(Activity activity, PdfRenderer renderer) {
        super(activity);
        document = renderer;
        pageCount = document.getPageCount();
        setDivider(new ColorDrawable(Screen.bg(activity)));
        setDividerHeight(Screen.dp(activity, 6));
        setSelector(new ColorDrawable(Color.TRANSPARENT));
        paint.setColor(Color.DKGRAY);
        paint.setTextAlign(Paint.Align.CENTER);
        spinner.setStyle(Paint.Style.STROKE);
        spinner.setStrokeWidth(Screen.dp(activity, 2));
        spinner.setColor(0xffc8161e);
        paint.setTextSize(14 * getResources().getDisplayMetrics().scaledDensity);
        setAdapter(new BaseAdapter() {
            @Override public int getCount() { return Math.max(1, pageCount); }
            @Override public Object getItem(int index) { return index; }
            @Override public long getItemId(int index) { return index; }
            @Override public boolean hasStableIds() { return true; }
            @Override public View getView(int index, View recycled, ViewGroup parent) {
                PageView row = recycled == null ? new PageView(activity) : (PageView) recycled;
                row.index = index;
                row.setContentDescription(pageCount == 0 ? "空 PDF" : "第 " + (index + 1) + " 页，共 " + pageCount + " 页");
                row.forceLayout();
                row.invalidate();
                return row;
            }
        });
        setOnScrollListener(new OnScrollListener() {
            @Override public void onScrollStateChanged(AbsListView list, int state) {}
            @Override public void onScroll(AbsListView list, int first, int count, int total) {
                // Hardware display lists must pick up the newly visible strips even on a cache hit.
                for (int i = 0; i < getChildCount(); i++) getChildAt(i).invalidate();
                schedule();
            }
        });
    }

    private static int heightAtWidth(Size size, int width) {
        return PdfPageLayout.heightAtWidth(size.getWidth(), size.getHeight(), width);
    }

    private static long key(int index, int tile) { return ((long) index << 32) | (tile & 0xffffffffL); }

    @Override protected void onSizeChanged(int w, int h, int oldW, int oldH) {
        super.onSizeChanged(w, h, oldW, oldH);
        int width = PdfPageLayout.rasterWidth(w, h);
        if (width != rasterWidth) {
            rasterWidth = width;
            tiles.evictAll();
        }
        View first = getChildAt(0);
        if (oldW > 0 && w != oldW && first != null) {
            int offset = Math.round((float) (first.getTop() - getPaddingTop()) * w / oldW);
            for (int i = 0; i < getChildCount(); i++) getChildAt(i).forceLayout();
            setSelectionFromTop(getFirstVisiblePosition(), offset);
        }
        schedule();
    }

    @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
        super.onLayout(changed, l, t, r, b);
        schedule();
    }

    @Override public void onVisibilityAggregated(boolean visible) {
        super.onVisibilityAggregated(visible);
        if (visible) schedule();
    }

    private void schedule() {
        if (!scheduled && !closed && !busy && pageCount > 0 && rasterWidth > 0 && getHeight() > 0) {
            scheduled = true;
            postOnAnimation(update);
        }
    }

    private void renderVisible() {
        scheduled = false;
        if (closed || busy || !isShown()) return;
        for (int i = 0; i < getChildCount(); i++) {
            PageView row = (PageView) getChildAt(i);
            if (row.visibleBottom() <= row.visibleTop() || failed.get(row.index)) continue;
            Size size = sizes.get(row.index);
            int first = size == null ? 0 : row.tileAt(row.visibleTop(), size);
            int last = size == null ? 0 : row.tileAt(row.visibleBottom() - 1, size);
            for (int tile = first; tile <= last; tile++) {
                if (tiles.get(key(row.index, tile)) == null) {
                    int index = row.index, strip = tile, width = rasterWidth;
                    busy = true;
                    worker.execute(() -> render(index, strip, width));
                    return;
                }
            }
        }
    }

    private void render(int index, int strip, int width) {
        try (PdfRenderer.Page page = document.openPage(index)) {
            Size size = new Size(page.getWidth(), page.getHeight());
            int height = heightAtWidth(size, width);
            int y = strip * TILE_HEIGHT;
            Bitmap bitmap = Bitmap.createBitmap(width, Math.min(TILE_HEIGHT, height - y), Bitmap.Config.ARGB_8888);
            bitmap.eraseColor(Color.WHITE);
            Matrix transform = new Matrix();
            transform.setScale((float) width / size.getWidth(), (float) height / size.getHeight());
            transform.postTranslate(0, -y);
            page.render(bitmap, null, transform, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
            main.post(() -> finished(index, strip, width, size, bitmap));
        } catch (RuntimeException e) {
            main.post(() -> finished(index, strip, width, null, null));
        }
    }

    private void finished(int index, int strip, int width, Size size, Bitmap bitmap) {
        busy = false;
        if (closed) return;
        boolean newSize = size != null && sizes.get(index) == null;
        if (newSize) sizes.put(index, size);
        if (bitmap == null) failed.put(index, true);
        else if (width == rasterWidth) tiles.put(key(index, strip), bitmap);
        for (int i = 0; i < getChildCount(); i++) {
            PageView row = (PageView) getChildAt(i);
            if (row.index == index) {
                if (newSize) row.requestLayout();
                row.invalidate();
            }
        }
        schedule();
    }

    private final class PageView extends View {
        private final RectF dest = new RectF();
        private int index;

        PageView(Activity activity) {
            super(activity);
            setBackgroundColor(Color.WHITE);
            setLayoutParams(new AbsListView.LayoutParams(-1, -2));
        }

        @Override protected void onMeasure(int widthSpec, int heightSpec) {
            int width = MeasureSpec.getSize(widthSpec);
            Size size = sizes.get(index, ESTIMATED_PAGE);
            setMeasuredDimension(width, heightAtWidth(size, width));
        }

        int visibleTop() { return Math.max(0, VerticalPdfReader.this.getPaddingTop() - getTop()); }
        int visibleBottom() {
            return Math.min(getHeight(), VerticalPdfReader.this.getHeight() - VerticalPdfReader.this.getPaddingBottom() - getTop());
        }
        int tileAt(int localY, Size size) {
            return PdfPageLayout.tileAt(localY, getHeight(), heightAtWidth(size, rasterWidth));
        }

        @Override protected void onDraw(android.graphics.Canvas canvas) {
            super.onDraw(canvas);
            int top = visibleTop(), bottom = visibleBottom();
            if (bottom <= top) return;
            boolean drawn = false;
            Size size = sizes.get(index);
            if (size != null && rasterWidth > 0) {
                int rasterHeight = heightAtWidth(size, rasterWidth);
                for (int tile = tileAt(top, size); tile <= tileAt(bottom - 1, size); tile++) {
                    Bitmap bitmap = tiles.get(key(index, tile));
                    if (bitmap == null) continue;
                    int y = tile * TILE_HEIGHT;
                    dest.set(0, (float) y * getHeight() / rasterHeight, getWidth(),
                        (float) (y + bitmap.getHeight()) * getHeight() / rasterHeight);
                    canvas.drawBitmap(bitmap, null, dest, paint);
                    drawn = true;
                }
            }
            if (!drawn) {
                String message = pageCount == 0 ? "此 PDF 没有页面" : failed.get(index)
                    ? "无法显示第 " + (index + 1) + " 页" : "正在读取第 " + (index + 1) + " 页…";
                canvas.drawText(message, getWidth() / 2f, (top + bottom) / 2f, paint);
                if (pageCount > 0 && !failed.get(index) && !closed && bottom > top) {
                    float x = getWidth() / 2f, y = (top + bottom) / 2f - paint.getTextSize() * 2;
                    float radius = paint.getTextSize() * .6f;
                    boolean animate = android.animation.ValueAnimator.areAnimatorsEnabled();
                    float start = animate ? android.os.SystemClock.uptimeMillis() % 1000 * .36f : -90f;
                    canvas.drawArc(x-radius, y-radius, x+radius, y+radius, start, 250, false, spinner);
                    if (animate) postInvalidateDelayed(50);
                }
            }
        }
    }

    void share(String name, String model, CourseAssistant.Reply reply) {
        PageView selected = null;
        int largest = 0;
        for (int i = 0; i < getChildCount(); i++) {
            PageView row = (PageView) getChildAt(i);
            int pixels = row.visibleBottom() - row.visibleTop();
            if (pixels > largest) { largest = pixels; selected = row; }
        }
        if (closed || selected == null || pageCount == 0) { reply.fail("当前 PDF 页尚未显示"); return; }
        int index = selected.index;
        String title = name + " · 第 " + (index + 1) + " 页";
        Runnable image = () -> PageCapture.image((Activity) getContext(), this, title, "", model, reply);
        if (android.os.Build.VERSION.SDK_INT < 35 || "qwen".equals(model)) {
            image.run(); return;
        }
        // Serialize extraction with tile rendering; PdfRenderer only allows one page open at a time.
        worker.execute(() -> {
            StringBuilder text = new StringBuilder();
            try (PdfRenderer.Page page = document.openPage(index)) {
                for (android.graphics.pdf.content.PdfPageTextContent item : page.getTextContents()) {
                    text.append(item.getText()).append('\n');
                    if (text.length() >= 12000) break;
                }
            } catch (RuntimeException ignored) { /* The page may only contain a scan. */ }
            main.post(() -> {
                if (closed) return;
                if (text.toString().trim().isEmpty()) image.run();
                else PageCapture.text(title, text.toString(), reply);
            });
        });
    }

    @Override public void close() {
        if (closed) return;
        closed = true;
        removeCallbacks(update);
        tiles.evictAll();
        // Serialize closing with any outstanding render. PdfRenderer permits one open page at a time.
        worker.execute(document::close);
        worker.shutdown();
    }
}
