package cn.sjtu.canvashelper;

import android.content.ContentResolver;
import android.content.Context;
import android.webkit.CookieManager;
import android.net.Uri;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.*;
import static java.nio.charset.StandardCharsets.UTF_8;

final class Canvas {
    static final String SITE = CanvasSession.SITE;
    static final String API = SITE + "/api/v1/";
    private static final Pattern NEXT = Pattern.compile("<([^>]+)>\\s*;\\s*rel=\"next\"");
    private final String token, cookie;
    private static String lastCookie, lastUser;

    Canvas(String token) { this(token,null); }
    private Canvas(String token, String cookie) { this.token=token; this.cookie=cookie; }

    static Canvas browser() throws IOException {
        // Root-path cookies are valid on every Canvas resource. Each client freezes one session so an
        // account switch mid-upload cannot change the owner of the submission.
        String value=CookieManager.getInstance().getCookie(SITE+"/");
        if (value==null || value.isEmpty()) throw new IOException("请通过 jAccount 登录 Canvas");
        return new Canvas(null,value);
    }

    static Canvas account(Context c) throws Exception {
        var prefs=Vault.prefs(c);
        if (!"sso".equals(prefs.getString("canvasMode",""))) throw new IOException("请先用 jAccount 登录 Canvas");
        String owner=prefs.getString("user","");
        Canvas api=browser();
        synchronized (Canvas.class) {
            if (!owner.isEmpty() && owner.equals(lastUser) && api.cookie.equals(lastCookie)) return api;
        }
        if (owner.isEmpty() || !owner.equals(api.verifyUser())) throw new IOException("Canvas 账号已切换，请先退出原账号");
        return api;
    }

    static synchronized void forgetSession() { lastCookie=lastUser=null; }

    java.net.CookieManager recordingCookies() throws IOException {
        if(cookie==null || cookie.isEmpty())throw new IOException("请先用 jAccount 登录 Canvas");
        return CanvasSession.browserCookieJar(cookie);
    }

    boolean sameBrowserSession(Canvas other) { return cookie!=null && cookie.equals(other.cookie); }

    static boolean canvas(URL u) { return CanvasSession.origin(u); }

    static HttpURLConnection open(URL u) throws Exception {
        if (!"https".equals(u.getProtocol()) || u.getUserInfo() != null) throw new IOException("仅支持 HTTPS 链接");
        HttpURLConnection h = (HttpURLConnection) u.openConnection();
        h.setConnectTimeout(15000);
        h.setReadTimeout(45000);
        h.setInstanceFollowRedirects(false);
        h.setUseCaches(false);
        return h;
    }

    static String read(InputStream in, int max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        copy(in, out, max);
        return out.toString("UTF-8");
    }
    static void copy(InputStream in, OutputStream out, long max) throws IOException {
        byte[] buf = new byte[32768];
        long count = 0;
        int n;
        while ((n = in.read(buf)) != -1) {
            count += n;
            if (count > max) throw new IOException("文件超出预览限制，请使用下载");
            out.write(buf,0,n);
        }
    }

    static void check(HttpURLConnection h) throws Exception {
        int s = h.getResponseCode();
        if (s >= 200 && s < 300) return;
        String msg;
        switch (s) {
            case 401: msg="登录已过期或密钥无效"; break;
            case 403: msg="当前账号无权访问，或作业已锁定"; break;
            case 404: msg="资源不存在或尚未发布"; break;
            case 429: msg="请求较多，请稍后刷新"; break;
            default: msg="服务器未完成请求";
        }
        throw new IOException(msg+"（HTTP "+s+"）");
    }

    private HttpURLConnection authenticated(URL url, boolean write) throws Exception {
        if (!canvas(url) || !url.getPath().startsWith("/api/v1/")) throw new IOException("无效的 Canvas API 地址");
        HttpURLConnection h=open(url);
        CanvasSession.apply(h,cookie,token,write);
        if (cookie!=null) h.setRequestProperty("X-Requested-With","XMLHttpRequest");
        h.setRequestProperty("Accept","application/json");
        return h;
    }

    Object get(String path, boolean list) throws Exception {
        URL url = new URL(API+path);
        JSONArray result = new JSONArray();
        Set<String> seen = new HashSet<>();
        while (seen.add(url.toString())) {
            HttpURLConnection h=authenticated(url,false);
            try {
                check(h);
                Object data;
                try (InputStream in=h.getInputStream()) { data=new JSONTokener(CanvasSession.json(read(in,32*1024*1024))).nextValue(); }
                if (!list) return data;
                if (!(data instanceof JSONArray)) throw new IOException("列表数据格式异常");
                JSONArray rows=(JSONArray)data;
                for (int i=0;i<rows.length();i++) result.put(rows.get(i));
                String link=h.getHeaderField("Link");
                Matcher m=NEXT.matcher(link == null ? "" : link);
                if (!m.find()) return result;
                url=new URL(url,m.group(1));
            } finally { h.disconnect(); }
        }
        throw new IOException("服务器返回了重复的分页地址");
    }
    JSONArray list(String p) throws Exception {
        return (JSONArray)get(p+(p.contains("?")?"&":"?")+"per_page=100",true);
    }
    JSONObject object(String path) throws Exception { return (JSONObject)get(path,false); }

    String verifyUser() throws Exception { return profile().getString("id"); }

    JSONObject profile() throws Exception {
        HttpURLConnection h=authenticated(new URL(API+"users/self/profile"),false);
        h.setConnectTimeout(5000);
        h.setReadTimeout(7000);
        try {
            check(h);
            try(InputStream in=h.getInputStream()) {
                JSONObject profile=new JSONObject(CanvasSession.json(read(in,1024*1024)));
                String user=profile.getString("id");
                if (cookie!=null) synchronized (Canvas.class) { lastUser=user; lastCookie=cookie; }
                return profile;
            }
        } finally { h.disconnect(); }
    }

    private JSONObject post(String path, JSONObject body) throws Exception {
        HttpURLConnection h=authenticated(new URL(API+path),true);
        try {
            h.setDoOutput(true); h.setRequestMethod("POST"); h.setRequestProperty("Content-Type","application/json; charset=utf-8");
            try (OutputStream out=h.getOutputStream()) { out.write(body.toString().getBytes(UTF_8)); }
            check(h);
            try (InputStream in=h.getInputStream()) { return new JSONObject(CanvasSession.json(read(in,4*1024*1024))); }
        } finally { h.disconnect(); }
    }

    HttpURLConnection downloadFile(URL url) throws Exception { return follow(url,token,cookie,false); }

    static HttpURLConnection download(URL url, String token, boolean cookies) throws Exception {
        return follow(url,token,null,cookies);
    }

    private static HttpURLConnection follow(URL url, String token, String session, boolean cookies) throws Exception {
        URL first=url;
        for (int i=0;i<8;i++) {
            HttpURLConnection h=open(url);
            CanvasSession.apply(h,session,token,false);
            if (cookies && first.getHost().equalsIgnoreCase(url.getHost()) && (first.getPort()==-1?443:first.getPort())==(url.getPort()==-1?443:url.getPort())) {
                String cookie=android.webkit.CookieManager.getInstance().getCookie(url.toString());
                if (cookie!=null) h.setRequestProperty("Cookie",cookie);
            }
            try {
                int code=h.getResponseCode();
                if (code<300 || code>=400) { check(h); return h; }
                url=new URL(url,h.getHeaderField("Location"));
            } catch(Exception e) { h.disconnect(); throw e; }
            h.disconnect();
        }
        throw new IOException("下载重定向次数过多");
    }

    static final class Pick {
        final Uri uri; final String name, type; final long size;
        Pick(Uri uri,String name,String type,long size) {
            this.uri=uri; this.name=name; this.type=type; this.size=size;
        }
    }
    private long upload(String prefix, Pick file, ContentResolver resolver) throws Exception {
        JSONObject meta=new JSONObject().put("name",file.name).put("content_type",file.type);
        if (file.size>=0) meta.put("size",file.size);
        JSONObject ticket=post(prefix+"/submissions/self/files",meta);
        JSONObject fields=ticket.getJSONObject("upload_params");
        URL url=new URL(ticket.getString("upload_url"));
        HttpURLConnection h=open(url);
        String boundary="canvas-"+UUID.randomUUID();
        try {
            if (cookie!=null && canvas(url)) CanvasSession.apply(h,cookie,null,true);
            h.setRequestMethod("POST"); h.setDoOutput(true);
            h.setRequestProperty("Content-Type","multipart/form-data; boundary="+boundary);
            ByteArrayOutputStream header=new ByteArrayOutputStream();
            Iterator<String> keys=fields.keys();
            while(keys.hasNext()) {
                String k=keys.next();
                header.write(("--"+boundary+"\r\nContent-Disposition: form-data; name=\""+safeName(k)+"\"\r\n\r\n"+fields.getString(k)+"\r\n").getBytes(UTF_8));
            }
            header.write(("--"+boundary+"\r\nContent-Disposition: form-data; name=\"file\"; filename=\""+safeName(file.name)+"\"\r\nContent-Type: "+safeName(file.type)+"\r\n\r\n").getBytes(UTF_8));
            byte[] tail=("\r\n--"+boundary+"--\r\n").getBytes(UTF_8);
            if(file.size>=0) h.setFixedLengthStreamingMode(header.size()+file.size+tail.length);
            else h.setChunkedStreamingMode(32768);
            try(OutputStream out=h.getOutputStream(); InputStream in=resolver.openInputStream(file.uri)) {
                if(in==null) throw new IOException("无法打开所选文件");
                header.writeTo(out); copy(in,out,Long.MAX_VALUE); out.write(tail);
            }
            int status=h.getResponseCode();
            if ((status>=300 && status<400) || (status==201 && h.getHeaderField("Location")!=null)) {
                URL next=new URL(url,h.getHeaderField("Location"));
                h.disconnect();
                h=downloadFile(next);
            } else check(h);
            try(InputStream in=h.getInputStream()) {
                return new JSONObject(CanvasSession.json(read(in,1024*1024))).getLong("id");
            }
        } finally { h.disconnect(); }
    }
    private static String safeName(String s) { return s.replaceAll("[\\r\\n\"\\\\]","_"); }

    JSONObject submit(long course,long assignment,List<Pick> files,ContentResolver resolver) throws Exception {
        String prefix="courses/"+course+"/assignments/"+assignment;
        JSONObject a=object(prefix+"?include[]=submission");
        JSONArray types=a.optJSONArray("submission_types");
        if (a.optBoolean("locked_for_user") || types==null || !contains(types,"online_upload"))
            throw new IOException("该作业当前未开放文件提交");
        JSONArray allowed=a.optJSONArray("allowed_extensions");
        for(Pick f:files) {
            int dot=f.name.lastIndexOf('.');
            if(allowed!=null && allowed.length()>0 && (dot<0 || !contains(allowed,f.name.substring(dot+1))))
                throw new IOException("作业不接受该文件格式："+f.name);
        }
        JSONArray ids=new JSONArray();
        for(Pick f:files) ids.put(upload(prefix,f,resolver));
        return post(prefix+"/submissions",new JSONObject().put("submission",new JSONObject()
            .put("submission_type","online_upload").put("file_ids",ids)));
    }
    static boolean contains(JSONArray a,String value) {
        for(int i=0;i<a.length();i++) if(value.equalsIgnoreCase(a.optString(i))) return true;
        return false;
    }
}
