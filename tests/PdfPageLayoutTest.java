package cn.sjtu.canvashelper;

public final class PdfPageLayoutTest {
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError("Unexpected continuous PDF page layout");
    }

    public static void main(String[] args) {
        // Portrait handout, widescreen slide, and a single long worksheet.
        check(PdfPageLayout.heightAtWidth(600, 840, 1000) == 1400);
        check(PdfPageLayout.heightAtWidth(1600, 900, 1280) == 720);
        check(PdfPageLayout.heightAtWidth(600, 6000, 900) == 9000);
        check(PdfPageLayout.rasterWidth(0, 0) == 0);
        for (int[] viewport : new int[][] {{360, 780}, {1080, 2400}, {2400, 1080}, {2160, 3840}}) {
            int w = viewport[0], h = viewport[1];
            int pixels = PdfPageLayout.rasterWidth(w, h);
            check(pixels > 0 && pixels <= w);
            long bytes = 4L * pixels * ((long) h * pixels / w + 2 * PdfPageLayout.TILE_HEIGHT + 2);
            check(bytes <= PdfPageLayout.CACHE_BYTES);
            int rasterHeight = PdfPageLayout.heightAtWidth(600, 6000, pixels);
            int displayHeight = PdfPageLayout.heightAtWidth(600, 6000, w);
            int previous = 0;
            for (int y = 0; y < displayHeight; y++) {
                int tile = PdfPageLayout.tileAt(y, displayHeight, rasterHeight);
                check(tile == previous || tile == previous + 1);
                previous = tile;
            }
            check(previous == (rasterHeight - 1) / PdfPageLayout.TILE_HEIGHT);
        }
    }
}
