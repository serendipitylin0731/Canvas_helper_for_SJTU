package cn.sjtu.canvashelper;

import android.webkit.CookieManager;
import org.json.*;
import java.io.*;
import java.net.*;
import java.util.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Read-only queries in the student's own, separately authenticated teaching portal session. */
final class Academic {
    static final String SITE="https://i.sjtu.edu.cn";
    static final String SCORE="/cjcx/cjcx_cxDgXscj.html?doType=query&gnmkdm=N305005";
    static final String LESSON="/kbcx/xskbcx_cxXsKb.html?gnmkdm=N2151";

    private static final class LoginRequired extends IOException {
        LoginRequired(){super("请重新登录教学信息服务网");}
    }
    static boolean hasSession(String kind) throws Exception {
        try{
            if ("grades".equals(kind)) gradePage(1,1).getJSONArray("items");
            else {
                java.time.LocalDate now=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Shanghai"));
                int month=now.getMonthValue();
                int year=month>=9?now.getYear():now.getYear()-1;
                lessons(year,month>=9 || month==1?3:month>=7?16:12);
            }
            return true;
        }catch(LoginRequired e){return false;}
    }
    static boolean expired(int status,String sessionStatus) {
        // The SJTU portal returns 901 with an empty body for expired AJAX sessions.
        return status==401 || status==901 || status/100==3 || "timeout".equalsIgnoreCase(sessionStatus);
    }
    private static JSONObject gradePage(int page,int size) throws Exception {
        return query(SCORE,"xnm=&xqm=&_search=false&queryModel.showCount="+size+"&queryModel.currentPage="+page+"&queryModel.sortName=&queryModel.sortOrder=asc");
    }
    private static JSONObject query(String path,String body) throws Exception {
        String cookie=CookieManager.getInstance().getCookie(SITE+path);
        if(cookie==null || cookie.isEmpty()) throw new LoginRequired();
        HttpURLConnection h=Canvas.open(new URL(SITE+path));
        try {
            h.setRequestMethod("POST"); h.setDoOutput(true);
            h.setRequestProperty("Content-Type","application/x-www-form-urlencoded; charset=UTF-8");
            h.setRequestProperty("Cookie",cookie); h.setRequestProperty("Referer",SITE+"/");
            h.setRequestProperty("X-Requested-With","XMLHttpRequest");
            try(OutputStream out=h.getOutputStream()){ out.write(body.getBytes(UTF_8)); }
            int status=h.getResponseCode();
            if(expired(status,h.getHeaderField("sessionstatus")))throw new LoginRequired();
            Canvas.check(h);
            try(InputStream in=h.getInputStream()) {
                String text=Canvas.read(in,8*1024*1024);
                if(text.contains("/jaccountlogin") || text.contains("login_slogin.html"))throw new LoginRequired();
                JSONObject result=new JSONObject(text);
                // A check started before the OAuth callback must never restore an older session.
                CookieManager jar=CookieManager.getInstance();
                if(cookie.equals(jar.getCookie(SITE+path))){
                    for(var entry:h.getHeaderFields().entrySet())
                        if("Set-Cookie".equalsIgnoreCase(entry.getKey()))for(String value:entry.getValue())
                            jar.setCookie(SITE+path,value);
                }
                return result;
            }
            catch(JSONException e) { throw new IOException("教务网未返回查询结果，请检查 jAccount 登录状态"); }
        } finally { h.disconnect(); }
    }
    static JSONArray grades() throws Exception {
        JSONArray out=new JSONArray();
        for(int page=1;;page++) {
            JSONObject j=gradePage(page,100);
            JSONArray items=j.getJSONArray("items");
            for(int i=0;i<items.length();i++){
                JSONObject a=items.getJSONObject(i), row=new JSONObject();
                for(String k:new String[]{"kcmc","cj","xf","jd","xnm","xqm","xnmmc","xqmmc","kch"})
                    if(!a.isNull(k))row.put(k,a.get(k));
                out.put(row);
            }
            if(j.has("totalPage") && !j.isNull("totalPage") ? page>=j.getInt("totalPage") : items.length()<100) break;
            if(page>=200) throw new IOException("教务成绩分页异常");
        }
        return out;
    }
    static JSONObject lessons(int year,int part) throws Exception {
        if(year<1980 || year>2100 || !(part==3 || part==12 || part==16)) throw new IOException("学期参数无效");
        JSONObject j=query(LESSON,"xnm="+year+"&xqm="+part+"&kzlx=ck");
        JSONArray list=j.getJSONArray("kbList"), out=new JSONArray();
        for(int i=0;i<list.length();i++){
            JSONObject a=list.getJSONObject(i), row=new JSONObject();
            for(String k:new String[]{"kcmc","kch","jxbmc","xqj","jcs","jc","zcd","cdmc","xm","xqmc"})
                if(!a.isNull(k)) row.put(k,a.get(k));
            out.put(row);
        }
        JSONObject info=j.optJSONObject("xsxx");
        String start=info==null ? "" : info.optString("xqksrq","");
        return new JSONObject().put("lessons",out).put("start",j.optString("xqksrq",start));
    }
}
