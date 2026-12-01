package cn.sjtu.canvashelper;

/** All rows share a raster width, but each page keeps its own aspect ratio. */
final class PdfPageLayout {
    static final int TILE_HEIGHT = 384;
    static final int CACHE_BYTES = 12 * 1024 * 1024;

    static int heightAtWidth(int pageWidth, int pageHeight, int width) {
        // Android View's measured dimensions have 24 usable bits.
        return (int) Math.max(1, Math.min(0x00ffffff, Math.round((double) width * pageHeight / pageWidth)));
    }

    static int rasterWidth(int viewWidth, int viewHeight) {
        int pixels = Math.min(viewWidth, 1800);
        // Include the first and last partially visible tiles in the working set.
        while (pixels > 1 && 4L * pixels * (2 * TILE_HEIGHT + (long) viewHeight * pixels / viewWidth + 2) > CACHE_BYTES) {
            pixels = pixels * 9 / 10;
        }
        return pixels;
    }

    static int tileAt(int localY, int viewHeight, int rasterHeight) {
        return (int) ((long) localY * rasterHeight / Math.max(1, viewHeight) / TILE_HEIGHT);
    }
}
