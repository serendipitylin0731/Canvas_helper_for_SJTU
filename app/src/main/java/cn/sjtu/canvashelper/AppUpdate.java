package cn.sjtu.canvashelper;

import android.app.DownloadManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.regex.Pattern;

final class AppUpdate {
    private static final String REPO = "serendipitylin0731/Canvas_helper_for_SJTU";
    private static final String LATEST = "https://api.github.com/repos/" + REPO + "/releases/latest";
    private static final Pattern VERSION = Pattern.compile("\\d{1,8}\\.\\d{1,8}\\.\\d{1,8}");
    final String version;
    final String filename;
    private final String url;

    private AppUpdate(String version, String filename, String url) {
        this.version = version;
        this.filename = filename;
        this.url = url;
    }

    static AppUpdate latest(String installed) throws Exception {
        HttpURLConnection connection = Canvas.open(new URL(LATEST));
        connection.setConnectTimeout(5000);
        connection.setReadTimeout(6000);
        connection.setInstanceFollowRedirects(false);
        connection.setRequestProperty("Accept","application/vnd.github+json");
        connection.setRequestProperty("User-Agent","Canvas-Helper-Android");
        try {
            if (connection.getResponseCode() != 200) return null;
            try (InputStream input = connection.getInputStream()) {
                return select(new JSONObject(Canvas.read(input, 256 * 1024)), installed);
            }
        } finally {
            connection.disconnect();
        }
    }

    static AppUpdate select(JSONObject release, String installed) {
        if (release.optBoolean("draft") || release.optBoolean("prerelease")) return null;
        String tag = release.optString("tag_name");
        if (!tag.startsWith("v") || !VERSION.matcher(installed).matches()) return null;
        String version = tag.substring(1);
        if (!VERSION.matcher(version).matches() || compare(version, installed) <= 0) return null;
        String filename = "Canvas-Helper-" + version + ".apk";
        String url = "https://github.com/" + REPO + "/releases/download/" + tag + "/" + filename;
        JSONArray assets = release.optJSONArray("assets");
        if (assets == null) return null;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.optJSONObject(i);
            if (asset != null && filename.equals(asset.optString("name")) &&
                "uploaded".equals(asset.optString("state")) && asset.optLong("size") > 0 &&
                url.equals(asset.optString("browser_download_url"))) return new AppUpdate(version, filename, url);
        }
        return null;
    }

    private static int compare(String a, String b) {
        String[] left = a.split("\\."), right = b.split("\\.");
        for (int i = 0; i < 3; i++) {
            int order = Integer.compare(Integer.parseInt(left[i]), Integer.parseInt(right[i]));
            if (order != 0) return order;
        }
        return 0;
    }

    @SuppressWarnings("deprecation")
    String download(Context context) {
        DownloadManager manager = context.getSystemService(DownloadManager.class);
        SharedPreferences downloads = context.getSharedPreferences("app-updates", Context.MODE_PRIVATE);
        long previous = downloads.getLong(version, -1);
        if (previous >= 0) {
            try (Cursor row = manager.query(new DownloadManager.Query().setFilterById(previous))) {
                if (row != null && row.moveToFirst()) {
                    int status = row.getInt(row.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                    if (status == DownloadManager.STATUS_SUCCESSFUL && manager.getUriForDownloadedFile(previous) != null)
                        return "新版安装包已下载，可在系统下载记录中查看";
                    if (status == DownloadManager.STATUS_RUNNING || status == DownloadManager.STATUS_PENDING ||
                        status == DownloadManager.STATUS_PAUSED) return "新版安装包正在下载";
                }
            }
        }
        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url))
            .setTitle(filename)
            .setDescription("Canvas Helper 更新")
            .setMimeType("application/vnd.android.package-archive")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        if (Build.VERSION.SDK_INT >= 29) request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename);
        else request.setVisibleInDownloadsUi(true);
        long id = manager.enqueue(request);
        downloads.edit().clear().putLong(version, id).apply();
        return "已开始下载，可在系统通知中查看进度";
    }
}
