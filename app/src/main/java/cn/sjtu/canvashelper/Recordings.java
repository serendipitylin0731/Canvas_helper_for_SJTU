package cn.sjtu.canvashelper;

import android.net.Uri;
import android.os.SystemClock;
import org.json.JSONArray;
import org.json.JSONObject;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Element;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/** A course-scoped LTI session with separate Canvas and recording platform credentials. */
final class Recordings {
    private static final String HOST = "v.sjtu.edu.cn";
    private static final String SERVICE = "https://" + HOST + "/jy-application-resourcemanage/";
    private final long issued = SystemClock.elapsedRealtime();
    private final Set<Long> visible = new HashSet<>();
    private final String jwt;
    private final Canvas canvas;
    private final long tool;
    private final long teachingClass;

    Recordings(Canvas canvas, long course, long tool) throws Exception {
        this.canvas = canvas;
        this.tool = tool;
        URL launch = new URL(Canvas.SITE+"/courses/"+course+"/external_tools/"+tool);
        jwt = authorize(launch,canvas.recordingCookies());
        JSONObject context = data("lms/launch-context");
        JSONObject mapping = context.optJSONObject("canvasRecord");
        teachingClass = mapping==null ? 0 : mapping.optLong("teachingClassId");
    }

    boolean fresh(Canvas current,long requestedTool) {
        return tool==requestedTool && canvas.sameBrowserSession(current) && SystemClock.elapsedRealtime()-issued<10*60_000L;
    }

    static final class AuthorizationExpired extends IOException {
        AuthorizationExpired(){super("录播平台授权已过期，请刷新课堂视频（HTTP 401）");}
    }

    private static boolean trusted(URL u) {
        return Canvas.canvas(u) || ("https".equals(u.getProtocol()) && HOST.equals(u.getHost())
            && u.getUserInfo()==null && (u.getPort()==-1 || u.getPort()==443));
    }
    private static String authorize(URL url,CookieManager canvasCookies) throws Exception {
        CookieManager videoCookies = new CookieManager(null, CookiePolicy.ACCEPT_ORIGINAL_SERVER);
        String body = null;
        for (int hop=0; hop<14; hop++) {
            if(CanvasSession.schoolPage(url.toString()) &&
                (!Canvas.canvas(url)||url.getPath().startsWith("/login")))throw new IOException("Canvas 录播入口需要重新登录 jAccount");
            if (!trusted(url)) throw new IOException("录播授权地址异常");
            boolean onCanvas=Canvas.canvas(url);
            CookieManager cookies=onCanvas?canvasCookies:videoCookies;
            if (HOST.equals(url.getHost()) && url.getRef()!=null && url.getRef().startsWith("/lms/launch?")) {
                String token = Uri.parse("https://"+HOST+url.getRef()).getQueryParameter("jwt_token");
                if (token!=null && !token.isEmpty()) return token;
            }
            HttpURLConnection h = Canvas.open(url);
            try {
                h.setRequestProperty("Accept","text/html, application/xhtml+xml");
                for (var entry : cookies.get(url.toURI(), Collections.emptyMap()).entrySet())
                    if (!entry.getValue().isEmpty()) h.setRequestProperty(entry.getKey(), String.join("; ",entry.getValue()));
                if (body!=null) {
                    h.setRequestMethod("POST");
                    h.setDoOutput(true);
                    h.setRequestProperty("Content-Type","application/x-www-form-urlencoded; charset=UTF-8");
                    try (OutputStream out=h.getOutputStream()) { out.write(body.getBytes(StandardCharsets.UTF_8)); }
                }
                int code = h.getResponseCode();
                cookies.put(url.toURI(), h.getHeaderFields());
                if (code>=300 && code<400) {
                    String location=h.getHeaderField("Location");
                    if (location==null) throw new IOException("录播登录缺少跳转地址");
                    URL next=new URL(url,location.startsWith("?")?url.getPath()+location:location);
                    if ((code!=307 && code!=308)||!url.getHost().equals(next.getHost())) body=null;
                    url=next;
                    continue;
                }
                if(code==401 && onCanvas)throw new IOException("Canvas 录播入口需要重新登录 jAccount（HTTP 401）");
                if(code<200||code>=300)throw new IOException((onCanvas?"Canvas 录播入口":"录播平台授权")+"请求失败（HTTP "+code+"）");
                String html;
                try (InputStream in=h.getInputStream()) { html=Canvas.read(in,1_000_000); }
                Element form=null;
                URL action=null;
                for(Element candidate:Jsoup.parse(html,url.toString()).select("form[method=post][action]")){
                    String target=candidate.absUrl("action");
                    if(!target.startsWith("https://"))continue;
                    URL destination=new URL(target);
                    if(trusted(destination)&&HOST.equals(destination.getHost())&&destination.getPath().startsWith("/jy-lti-adapter/")){
                        form=candidate;action=destination;break;
                    }
                }
                if(form==null)throw new IOException("学校未返回课堂录播授权表单");
                StringBuilder fields=new StringBuilder();
                for (Element input : form.select("input[name]")) {
                    if (fields.length()>0) fields.append('&');
                    fields.append(URLEncoder.encode(input.attr("name"),"UTF-8")).append('=')
                        .append(URLEncoder.encode(input.val(),"UTF-8"));
                }
                body=fields.toString();
                url=action;
            } finally { h.disconnect(); }
        }
        throw new IOException("录播登录未完成，请刷新重试");
    }

    private JSONObject data(String path) throws Exception {
        HttpURLConnection h=Canvas.open(new URL(SERVICE+path));
        try {
            h.setRequestProperty("jwt-token",jwt);
            h.setRequestProperty("Accept","application/json");
            int status=h.getResponseCode();
            if(status==401)throw new AuthorizationExpired();
            if(status<200||status>=300)throw new IOException("录播平台查询失败（HTTP "+status+"）");
            try (InputStream in=h.getInputStream()) {
                JSONObject response=new JSONObject(Canvas.read(in,12*1024*1024));
                if (!response.optBoolean("ok") || response.optJSONObject("data")==null)
                    throw new IOException("平台未开放此录播资源，或授权已过期");
                return response.getJSONObject("data");
            }
        } finally { h.disconnect(); }
    }

    JSONArray list() throws Exception {
        JSONArray lessons=new JSONArray();
        if(teachingClass<=0)return lessons;
        Set<Long> seen=new HashSet<>();
        for (int page=1;;page++) {
            JSONObject result=data("v1/subject_vod_list_new?teclIds="+teachingClass+
                "&page.pageIndex="+page+"&page.pageSize=100&page.orders%5B0%5D.asc=false"+
                "&page.orders%5B0%5D.field=courBeginTime&schoolOpenStatusFlag=false");
            JSONArray records=result.getJSONArray("records");
            int previous=seen.size();
            for (int i=0;i<records.length();i++) {
                JSONObject r=records.getJSONObject(i);
                long id=r.getLong("id");
                if (!seen.add(id) || r.optInt("vodDeleteStatus")!=0) continue;
                boolean open=r.optInt("courVodOpen")==1 && r.optInt("vodEnable")==1 && r.optInt("vodDisplayStatus")==5;
                if (open) visible.add(id);
                JSONObject lesson=new JSONObject().put("id",id).put("open",open);
                for (String key:new String[]{"subjName","courBeginTime","courEndTime","clroName","letiNumber"})
                    if (!r.isNull(key)) lesson.put(key,r.get(key));
                lessons.put(lesson);
            }
            if (page>=result.getInt("pageCount") || records.length()==0) break;
            if (seen.size()==previous) throw new IOException("录播列表返回了重复的分页");
        }
        return lessons;
    }

    JSONObject tracks(long id) throws Exception {
        if (!visible.contains(id)) throw new IOException("该节录播尚未开放");
        JSONObject recording=data("v1/course_vod_urls_new?courseId="+id);
        JSONArray views=recording.optJSONArray("courseVodViewList");
        JSONArray tracks=new JSONArray();
        if (recording.optInt("courVodOpen")==1 && views!=null)
            for (int i=0;i<views.length();i++) {
                JSONObject view=views.getJSONObject(i);
                String url=view.optString("url","");
                if (!url.startsWith("https://")) continue;
                int number=view.optInt("viewNum",-1);
                String label=number==1 ? "讲台／黑板" : number==5 ? "电脑画面" : "视角 "+(number<0?i+1:number);
                tracks.put(new JSONObject().put("url",url).put("label",label).put("number",number));
            }
        if (tracks.length()==0) throw new IOException("该节录播暂时没有可播放的视频");
        return new JSONObject().put("tracks",tracks).put("download",recording.optInt("vodDownloadEnable")==1);
    }
}
