package cn.sjtu.canvashelper;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipException;
import java.util.zip.ZipFile;

/** Self-contained, escaped reading views for documents that do not need a layout engine. */
final class PreviewText {
    private static final int MAX_BYTES = 512 * 1024;
    private static final int MAX_LINES = 2000;
    private static final int MAX_ROWS = 250;
    private static final int MAX_COLUMNS = 40;
    private static final int MAX_CELL_CHARS = 4096;
    private static final int MAX_ENTRIES = 500;
    private static final Charset GB18030 = Charset.forName("GB18030");

    static String html(File file, String extension, boolean dark, Comparator<String> nameOrder) throws IOException {
        String type = extension == null ? "" : extension.toLowerCase(Locale.ROOT);
        if (type.startsWith(".")) type = type.substring(1);
        StringBuilder out = new StringBuilder("<!doctype html><html lang='zh-CN'><head><meta charset='utf-8'>")
            .append("<meta name='viewport' content='width=device-width,initial-scale=1'>")
            .append("<meta http-equiv='Content-Security-Policy' content=\"default-src 'none';style-src 'unsafe-inline'\">")
            .append("<style>:root{color-scheme:").append(dark ? "dark" : "light").append("}body{margin:14px;")
            .append(dark ? "background:#101010;color:#f5f5f5;" : "background:#fafafa;color:#202020;")
            .append("font:16px/1.55 sans-serif}pre{white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4;font:14px/1.6 monospace}")
            .append(".scroll{overflow-x:auto}table{border-collapse:collapse;min-width:100%}td,th{border:1px solid ")
            .append(dark ? "#414141" : "#d6d6d6")
            .append(";padding:6px 10px;vertical-align:top;text-align:left;white-space:pre-wrap;min-width:2em;max-width:26em;overflow-wrap:anywhere}")
            .append(".note{font-size:14px}</style></head><body>");
        if (type.equals("zip") || type.equals("jar")) {
            archive(out, file, nameOrder);
        } else {
            byte[] bytes = new byte[MAX_BYTES + 1];
            int count = 0;
            try (FileInputStream in = new FileInputStream(file)) {
                while (count < bytes.length) {
                    int read = in.read(bytes, count, bytes.length - count);
                    if (read < 0) break;
                    count += read;
                }
            }
            boolean truncated = count > MAX_BYTES;
            String text = decode(bytes, Math.min(count, MAX_BYTES), truncated).replace("\r\n", "\n").replace('\r', '\n');
            if (text.isEmpty()) {
                note(out, "文件为空。");
            } else if (type.equals("csv") || type.equals("tsv")) {
                boolean clipped = table(out, text, type.equals("tsv") ? '\t' : ',');
                if (truncated || clipped) note(out, "已截取预览。最多读取 512 KiB、250 行、40 列，每格最多显示 4096 个字符。");
            } else {
                int end = text.length();
                int lines = 0;
                for (int i = 0; i < text.length(); i++) {
                    if (text.charAt(i) == '\n' && ++lines == MAX_LINES) {
                        end = i;
                        truncated |= i < text.length() - 1;
                        break;
                    }
                }
                out.append("<pre>");
                escape(out, text, end);
                out.append("</pre>");
                if (truncated) note(out, "已截取预览。最多读取 512 KiB、2000 行。");
            }
        }
        return out.append("</body></html>").toString();
    }

    private static void note(StringBuilder out, String message) {
        out.append("<p class='note'>").append(message).append("</p>");
    }

    private static String decode(byte[] raw, int size, boolean truncated) {
        if (size >= 3 && raw[0] == (byte) 0xef && raw[1] == (byte) 0xbb && raw[2] == (byte) 0xbf)
            return new String(raw, 3, size - 3, StandardCharsets.UTF_8);
        if (size >= 2 && raw[0] == (byte) 0xff && raw[1] == (byte) 0xfe)
            return new String(raw, 2, size - 2, StandardCharsets.UTF_16LE);
        if (size >= 2 && raw[0] == (byte) 0xfe && raw[1] == (byte) 0xff)
            return new String(raw, 2, size - 2, StandardCharsets.UTF_16BE);
        // A declaration, indentation or line breaks commonly identify BOM-less UTF-16 text.
        int even = 0, odd = 0;
        for (int i = 0; i + 1 < Math.min(size, 2048); i += 2) {
            if (raw[i] == 0 && raw[i + 1] != 0) even++;
            if (raw[i + 1] == 0 && raw[i] != 0) odd++;
        }
        if (odd >= 2 && odd > even * 3) return new String(raw, 0, size, StandardCharsets.UTF_16LE);
        if (even >= 2 && even > odd * 3) return new String(raw, 0, size, StandardCharsets.UTF_16BE);
        // A last multibyte character may straddle the preview limit. Do not let that change the encoding.
        CharBuffer decoded = CharBuffer.allocate(size);
        if (StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(raw, 0, size), decoded, !truncated).isUnderflow()) {
            decoded.flip();
            return decoded.toString();
        }
        return new String(raw, 0, size, GB18030);
    }

    private static boolean table(StringBuilder out, String text, char separator) {
        out.append("<div class='scroll'><table><tbody>");
        StringBuilder field = new StringBuilder();
        int rows = 0, column = 0;
        boolean rowOpen = false, quoted = false, atFieldStart = true, cellClipped = false, clipped = false;
        for (int i = 0; i <= text.length(); i++) {
            boolean end = i == text.length();
            if (!rowOpen) {
                if (end) break;
                out.append("<tr>");
                rowOpen = true;
            }
            char c = end ? 0 : text.charAt(i);
            if (!end && c == '"' && (quoted || atFieldStart)) {
                atFieldStart = false;
                if (quoted && i + 1 < text.length() && text.charAt(i + 1) == '"') {
                    i++;
                } else {
                    quoted = !quoted;
                    continue;
                }
            } else if (end || (!quoted && (c == '\n' || c == separator))) {
                if (column++ < MAX_COLUMNS) {
                    out.append("<td>");
                    escape(out, field, field.length());
                    if (cellClipped) out.append('…');
                    out.append("</td>");
                } else {
                    clipped = true;
                }
                field.setLength(0);
                atFieldStart = true;
                cellClipped = false;
                if (end || c == '\n') {
                    out.append("</tr>");
                    rowOpen = false;
                    column = 0;
                    if (++rows == MAX_ROWS) {
                        clipped |= i < text.length() - 1;
                        break;
                    }
                }
                continue;
            }
            atFieldStart = false;
            if (field.length() < MAX_CELL_CHARS) field.append(c);
            else { cellClipped = true; clipped = true; }
        }
        out.append("</tbody></table></div>");
        return clipped;
    }

    private static void escape(StringBuilder out, CharSequence value, int end) {
        for (int i = 0; i < end; i++) {
            char c = value.charAt(i);
            switch (c) {
                case '&': out.append("&amp;"); break;
                case '<': out.append("&lt;"); break;
                case '>': out.append("&gt;"); break;
                default: out.append(c == 0 ? '\ufffd' : c);
            }
        }
    }

    private static void archive(StringBuilder out, File file, Comparator<String> nameOrder) throws IOException {
        // ZipFile indexes the entire central directory, even if only the first few names are displayed.
        if (!boundedDirectory(file)) {
            note(out, "此压缩包的目录超过预览上限（4 MiB 或 20000 项），可下载查看。");
            return;
        }
        ZipFile archive;
        try {
            archive = new ZipFile(file);
        } catch (ZipException e) {
            archive = new ZipFile(file, GB18030);  // Older Chinese ZIP writers use local filename encoding.
        }
        try (ZipFile zip = archive) {
            if (zip.size() == 0) { note(out, "压缩包为空。"); return; }
            out.append("<div class='scroll'><table><thead><tr><th>名称</th><th>大小</th></tr></thead><tbody>");
            Enumeration<? extends ZipEntry> entries = zip.entries();
            List<ZipEntry> visible = new ArrayList<>();
            while (entries.hasMoreElements() && visible.size() < MAX_ENTRIES) visible.add(entries.nextElement());
            visible.sort(Comparator.comparing(ZipEntry::getName, nameOrder));
            for (ZipEntry entry : visible) {
                out.append("<tr><td>");
                String name = entry.getName();
                escape(out, name, name.length());
                out.append("</td><td>");
                if (entry.isDirectory()) out.append("目录");
                else if (entry.getSize() >= 0) out.append(entry.getSize()).append(" B");
                else out.append("未知");
                out.append("</td></tr>");
            }
            out.append("</tbody></table></div>");
            if (entries.hasMoreElements()) note(out, "已截取预览，仅显示前 500 项。");
        }
    }

    private static boolean boundedDirectory(File file) throws IOException {
        try (RandomAccessFile in = new RandomAccessFile(file, "r")) {
            int length = (int) Math.min(in.length(), 22 + 65535);
            byte[] tail = new byte[length];
            in.seek(in.length() - length);
            in.readFully(tail);
            for (int i = length - 22; i >= 0; i--) {
                if (tail[i] != 'P' || tail[i + 1] != 'K' || tail[i + 2] != 5 || tail[i + 3] != 6
                        || i + 22 + u16(tail, i + 20) != length) continue;
                long directory = u16(tail, i + 12) | ((long) u16(tail, i + 14) << 16);
                return directory <= 4L * 1024 * 1024 && u16(tail, i + 10) <= 20000;
            }
            throw new IOException("无法读取 ZIP 目录，文件可能不完整。");
        }
    }

    private static int u16(byte[] bytes, int at) {
        return (bytes[at] & 255) | (bytes[at + 1] & 255) << 8;
    }
}
