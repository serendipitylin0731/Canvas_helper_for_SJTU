package cn.sjtu.canvashelper;

import java.io.File;
import java.io.IOException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Comparator;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

public final class PreviewTextTest {
    private static final Comparator<String> NAME_ORDER = Comparator.comparingInt(String::length).thenComparing(Comparator.naturalOrder());
    private static void check(boolean ok, String message) {
        if (!ok) throw new AssertionError(message);
    }

    private static String render(File file, String raw, Charset charset, String type) throws IOException {
        Files.write(file.toPath(), raw.getBytes(charset));
        return PreviewText.html(file, type, false, NAME_ORDER);
    }

    public static void main(String[] args) throws IOException {
        File sample = new File(args[0], "sample");
        check(PreviewFormat.of("课件.PPTX", "application/zip").kind == PreviewFormat.Kind.OFFICE, "Office file reported as ZIP");
        check(PreviewFormat.of("课件","application/vnd.ms-powerpoint").extension.equals("ppt"), "Legacy PPT MIME");
        check(PreviewFormat.of("lecture.ts","video/mp2t").kind == PreviewFormat.Kind.VIDEO, "Transport stream MIME");
        Files.writeString(sample.toPath(), "%PDF-1.7\n");
        check(PreviewFormat.of("attachment","application/octet-stream").inspect(sample).kind == PreviewFormat.Kind.PDF,
            "PDF with no file extension");
        String words = "课堂资料 <b> & 数据";
        for (Charset charset : new Charset[]{StandardCharsets.UTF_8, StandardCharsets.UTF_16LE, StandardCharsets.UTF_16BE}) {
            String html = render(sample, "\ufeff" + words, charset, "txt");
            check(html.contains("课堂资料 &lt;b&gt; &amp; 数据"), "BOM decoding or escaping: " + charset);
        }
        String html = render(sample, "var x = '课堂';", StandardCharsets.UTF_16LE, "js");
        check(html.contains("var x = '课堂';"), "BOM-less UTF-16");
        html = render(sample, words, Charset.forName("GB18030"), "txt");
        check(html.contains("课堂资料 &lt;b&gt; &amp; 数据"), "GB18030");
        html = render(sample, "名称,备注,空值\r\n\"A,B\",\"第一行\n第二行的\"\"引号\"\"\",\r\n", StandardCharsets.UTF_8, "csv");
        check(html.contains("<td>A,B</td><td>第一行\n第二行的\"引号\"</td><td></td>"), "CSV quotes, newline, and trailing field");
        html = render(sample, "\"<script>\"\t\"a\tb\"\tend", StandardCharsets.UTF_8, "TSV");
        check(html.contains("<td>&lt;script&gt;</td><td>a\tb</td><td>end</td>"), "TSV and escaping");
        html = render(sample, "first\n".repeat(250) + "last", StandardCharsets.UTF_8, "csv");
        check(html.contains("已截取预览") && !html.contains("<td>last"), "Table row cap");
        html = render(sample, "字段,".repeat(40) + "超出列", StandardCharsets.UTF_8, "csv");
        check(html.contains("已截取预览") && !html.contains("超出列"), "Table column cap");
        html = render(sample, "note\n".repeat(2000) + "final", StandardCharsets.UTF_8, "txt");
        check(html.contains("已截取预览") && !html.contains("final"), "Text line cap");
        html = render(sample, "界".repeat(200000), StandardCharsets.UTF_8, "txt");
        check(html.contains("界界界") && !html.contains("�") && html.contains("已截取预览"), "Truncated UTF-8 character");

        try (ZipOutputStream zip = new ZipOutputStream(Files.newOutputStream(sample.toPath()), Charset.forName("GB18030"))) {
            zip.putNextEntry(new ZipEntry("课堂/"));
            zip.closeEntry();
            zip.putNextEntry(new ZipEntry("课堂/<x&y>.txt"));
            zip.write("secret-body".getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
            for (String name : new String[]{"讲义10.pdf", "讲义2.pdf"}) {
                zip.putNextEntry(new ZipEntry(name));
                zip.closeEntry();
            }
        }
        html = PreviewText.html(sample, "zip", true, NAME_ORDER);
        check(html.indexOf("讲义2.pdf") >= 0 && html.indexOf("讲义2.pdf") < html.indexOf("讲义10.pdf"), "ZIP listing uses the supplied file name order");
        check(html.contains("课堂/") && html.contains("&lt;x&amp;y&gt;.txt") && html.contains("11 B"), "ZIP filenames and sizes");
        check(!html.contains("secret-body") && html.contains("目录") && html.contains("color-scheme:dark"), "Directory-only dark preview");
        try (ZipOutputStream zip = new ZipOutputStream(Files.newOutputStream(sample.toPath()))) {
            for (int i = 0; i < 501; i++) {
                zip.putNextEntry(new ZipEntry("file-" + i));
                zip.closeEntry();
            }
        }
        html = PreviewText.html(sample, "jar", false, NAME_ORDER);
        check(html.contains("file-499") && !html.contains("file-500") && html.contains("前 500 项"), "Entry cap");
    }
}
