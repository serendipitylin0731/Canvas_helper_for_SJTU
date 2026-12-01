package cn.sjtu.canvashelper;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.Locale;
import java.util.zip.ZipFile;

/** Prefer known filename types: Canvas can report a generic MIME type for Office ZIP containers. */
final class PreviewFormat {
    enum Kind { PDF, OFFICE, IMAGE, AUDIO, VIDEO, TEXT, ARCHIVE, OTHER }
    final Kind kind;
    final String extension;
    final String mime;

    private PreviewFormat(Kind kind, String extension, String mime) {
        this.kind = kind;
        this.extension = extension;
        this.mime = mime;
    }

    static PreviewFormat of(String name, String contentType) {
        String clean = contentType == null ? "" : contentType.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        int dot = name == null ? -1 : name.lastIndexOf('.');
        String ext = dot < 0 ? "" : name.substring(dot + 1).trim().toLowerCase(Locale.ROOT);
        Kind kind = type(ext);
        if ((ext.equals("ts") || ext.equals("ogg")) && clean.startsWith("video/")) kind = Kind.VIDEO;
        if (kind == Kind.OTHER) {
            String fromMime = extensionFor(clean);
            if (fromMime.equals("zip")) return new PreviewFormat(Kind.OTHER, ext, clean);
            if (!fromMime.isEmpty()) { ext = fromMime; kind = type(ext); }
            else if (clean.startsWith("text/")) kind = Kind.TEXT;
            else if (clean.startsWith("audio/")) kind = Kind.AUDIO;
            else if (clean.startsWith("video/")) kind = Kind.VIDEO;
            else if (clean.startsWith("image/")) kind = Kind.IMAGE;
        }
        if (clean.isEmpty() || clean.equals("application/octet-stream") || kind == Kind.IMAGE)
            clean = imageMime(ext, clean);
        return new PreviewFormat(kind, ext, clean.isEmpty() ? "application/octet-stream" : clean);
    }

    private static Kind type(String ext) {
        switch (ext) {
            case "pdf": return Kind.PDF;
            case "ppt": case "pptx": case "pptm": case "pps": case "ppsx": case "ppsm": case "pot": case "potx":
            case "doc": case "docx": case "docm": case "dot": case "dotx": case "rtf":
            case "xls": case "xlsx": case "xlsm": case "xlt": case "xltx":
            case "odt": case "odp": case "ods": case "odg": case "ott": case "otp": case "ots":
            case "pages": case "key": case "numbers": case "tif": case "tiff":
            case "md": case "markdown": return Kind.OFFICE;
            case "jpg": case "jpeg": case "jfif": case "png": case "apng": case "gif":
            case "webp": case "avif": case "bmp": case "ico": case "svg": case "heif": case "heic": return Kind.IMAGE;
            case "mp4": case "m4v": case "webm": case "mov": case "3gp": case "avi": case "mkv": case "mpeg": case "mpg": return Kind.VIDEO;
            case "mp3": case "m4a": case "aac": case "ogg": case "oga": case "wav": case "flac":
            case "opus": case "amr": case "mid": case "midi": return Kind.AUDIO;
            case "zip": case "jar": return Kind.ARCHIVE;
            case "txt": case "csv": case "tsv": case "json": case "xml": case "log": case "yaml":
            case "yml": case "toml": case "ini": case "html": case "htm": case "css": case "js":
            case "ts": case "py": case "ipynb": case "java": case "kt": case "c": case "cpp":
            case "h": case "hpp": case "cs": case "sh": case "sql": case "m": case "tex": case "r": return Kind.TEXT;
            default: return Kind.OTHER;
        }
    }

    private static String extensionFor(String mime) {
        switch (mime) {
            case "application/pdf": return "pdf";
            case "application/msword": return "doc";
            case "application/vnd.ms-powerpoint": return "ppt";
            case "application/vnd.ms-excel": return "xls";
            case "application/vnd.openxmlformats-officedocument.wordprocessingml.document": return "docx";
            case "application/vnd.openxmlformats-officedocument.presentationml.presentation": return "pptx";
            case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": return "xlsx";
            case "application/vnd.oasis.opendocument.text": return "odt";
            case "application/vnd.oasis.opendocument.presentation": return "odp";
            case "application/vnd.oasis.opendocument.spreadsheet": return "ods";
            case "application/rtf": case "text/rtf": return "rtf";
            case "text/csv": case "application/csv": return "csv";
            case "text/tab-separated-values": return "tsv";
            case "text/markdown": return "md";
            case "application/json": return "json";
            case "application/xml": case "text/xml": return "xml";
            case "image/tiff": return "tiff";
            case "application/zip": case "application/x-zip-compressed": return "zip";
            default: return "";
        }
    }

    private static String imageMime(String ext, String fallback) {
        switch (ext) {
            case "jpg": case "jpeg": case "jfif": return "image/jpeg";
            case "svg": return "image/svg+xml";
            case "ico": return "image/x-icon";
            case "png": case "apng": case "gif": case "bmp": case "webp": case "avif": case "heic": case "heif":
                return "image/" + ext;
            case "pdf": return "application/pdf";
            default: return fallback;
        }
    }

    PreviewFormat inspect(File file) throws IOException {
        if (kind != Kind.OTHER) return this;
        byte[] bytes = new byte[8];
        try (FileInputStream in = new FileInputStream(file)) {
            if (in.read(bytes) < bytes.length) return this;
        }
        if (bytes[0]=='P' && bytes[1]=='K') {
            try (ZipFile zip = new ZipFile(file)) {
                if (zip.getEntry("ppt/presentation.xml") != null) return of("file.pptx", "");
                if (zip.getEntry("word/document.xml") != null) return of("file.docx", "");
                if (zip.getEntry("xl/workbook.xml") != null) return of("file.xlsx", "");
            } catch (IOException | IllegalArgumentException unreadableNames) {
                // The archive view also recognizes filenames encoded with GB18030.
            }
            return of("file.zip", "application/zip");
        }
        if (bytes[0]=='%' && bytes[1]=='P' && bytes[2]=='D' && bytes[3]=='F' && bytes[4]=='-') return of("file.pdf","");
        if (bytes[0]==(byte)0xd0 && bytes[1]==(byte)0xcf && bytes[2]==0x11 && bytes[3]==(byte)0xe0)
            return new PreviewFormat(Kind.OFFICE, "", mime);
        if (bytes[0]==(byte)0x89 && bytes[1]=='P' && bytes[2]=='N' && bytes[3]=='G') return of("file.png","");
        if (bytes[0]==(byte)0xff && bytes[1]==(byte)0xd8 && bytes[2]==(byte)0xff) return of("file.jpg","");
        if (bytes[0]=='G' && bytes[1]=='I' && bytes[2]=='F') return of("file.gif","");
        return this;
    }
}
