package cn.sjtu.canvashelper;

import android.webkit.CookieManager;
import android.os.Handler;
import android.os.Looper;
import org.json.*;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Read-only queries in the student's own, separately authenticated teaching portal session. */
final class Academic {
    static final String SITE="https://i.sjtu.edu.cn";
    static final String SCORE="/cjcx/cjcx_cxDgXscj.html?doType=query&gnmkdm=N305005";
    static final String LESSON="/kbcx/xskbcx_cxXsKb.html?gnmkdm=N2151";

    private static final class LoginRequired extends IOException {
        LoginRequired(){super("请重新登录教学信息服务网");}
    }
    private static int[] currentTerm() {
        java.time.LocalDate now=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Shanghai"));
        int month=now.getMonthValue();
        return new int[]{month>=9 ? now.getYear() : now.getYear()-1, month>=9 || month==1 ? 3 : month>=7 ? 16 : 12};
    }

    /** Opportunistic startup sync. Interactive school login remains an explicit user action. */
    static JSONObject resume(String userAgent, BooleanSupplier current, boolean freshPortal, String student) throws Exception {
        if (!current.getAsBoolean()) return null;
        CookieManager jar=CookieManager.getInstance();
        AcademicRecovery session=new AcademicRecovery(jar::getCookie,current,userAgent,freshPortal);
        if (freshPortal && !session.trySso()) return null;
        int[] term=currentTerm();
        JSONObject timetable;
        try {
            timetable=lessons(term[0],term[1],session,student);
        } catch (LoginRequired expired) {
            if (freshPortal || !session.trySso()) return null;
            try { timetable=lessons(term[0],term[1],session,student); }
            catch (LoginRequired needsLogin) { return null; }
        }
        Object studentId=timetable.remove("_schoolStudent");
        JSONObject snapshot=new JSONObject().put("year",term[0]).put("part",term[1]).put("term",timetable)
            .put("_schoolStudent",studentId);
        if(student.isEmpty() && studentId instanceof String)student=(String)studentId;
        try { snapshot.put("grades",grades(session,student)); }
        catch (IOException | JSONException ignored) { /* The verified timetable remains available on its own. */ }
        if (!current.getAsBoolean()) return null;
        // Activity ownership changes and manual login starts are dispatched on this same looper.
        FutureTask<Boolean> commit=new FutureTask<>(()->session.commit(jar::setCookie));
        Handler ui=new Handler(Looper.getMainLooper());
        if (Looper.myLooper()==Looper.getMainLooper()) commit.run();
        else if (!ui.post(commit)) return null;
        try { return commit.get(2,TimeUnit.SECONDS) ? snapshot : null; }
        finally { commit.cancel(false); }
    }

    static boolean hasSession(String kind, String student) throws Exception {
        try{
            if ("grades".equals(kind)) {
                JSONArray sample=gradePage(1,1,null).getJSONArray("items");
                if(sample.length()>0) verifyOwner(sample.optJSONObject(0),student);
            }
            else {
                int[] term=currentTerm();
                lessons(term[0],term[1],student);
            }
            return true;
        }catch(LoginRequired e){return false;}
    }
    static boolean expired(int status,String sessionStatus) {
        // The SJTU portal returns 901 with an empty body for expired AJAX sessions.
        return status==401 || status==901 || status/100==3 || "timeout".equalsIgnoreCase(sessionStatus);
    }
    private static JSONObject gradePage(int page,int size,AcademicRecovery session) throws Exception {
        return query(SCORE,"xnm=&xqm=&_search=false&queryModel.showCount="+size+"&queryModel.currentPage="+page+"&queryModel.sortName=&queryModel.sortOrder=asc",session);
    }
    private static JSONObject query(String path,String body,AcademicRecovery session) throws Exception {
        String cookie=session==null ? CookieManager.getInstance().getCookie(SITE+path) : session.header(SITE+path);
        if(cookie==null || cookie.isEmpty()) throw new LoginRequired();
        HttpURLConnection h=Canvas.open(new URL(SITE+path));
        try {
            if(session!=null)session.configure(h);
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
                if(result.optJSONArray(path.equals(LESSON) ? "kbList" : "items")!=null){
                    List<String> updates=AcademicEntry.readCookies(h);
                    if(session!=null)session.receive(SITE+path,updates);
                    else {
                        // A check started before the OAuth callback must never restore an older session.
                        CookieManager jar=CookieManager.getInstance();
                        if(cookie.equals(jar.getCookie(SITE+path)))
                            for(String value:updates)jar.setCookie(SITE+path,value);
                    }
                }
                return result;
            }
            catch(JSONException e) { throw new IOException("教务网未返回查询结果，请检查 jAccount 登录状态"); }
        } finally { h.disconnect(); }
    }
    static JSONArray grades(String student) throws Exception { return grades(null,student); }

    private static void verifyOwner(JSONObject data,String expected) throws IOException {
        if(data==null || expected.isEmpty())return;
        for(String key:new String[]{"xh","XH","xh_id","XH_ID"}){
            String actual=data.optString(key,"");
            if(!actual.isEmpty() && !"null".equals(actual) && !expected.equals(actual))
                throw new IOException("教务账号与当前 Canvas 账号不同，请退出后重新登录");
        }
    }

    private static JSONArray grades(AcademicRecovery session,String student) throws Exception {
        JSONArray out=new JSONArray();
        for(int page=1;;page++) {
            JSONObject j=gradePage(page,100,session);
            JSONArray items=j.getJSONArray("items");
            for(int i=0;i<items.length();i++){
                JSONObject a=items.getJSONObject(i), row=new JSONObject();
                verifyOwner(a,student);
                for(String k:new String[]{"kcmc","cj","xf","jd","xnm","xqm","xnmmc","xqmmc","kch"})
                    if(!a.isNull(k))row.put(k,a.get(k));
                out.put(row);
            }
            if(j.has("totalPage") && !j.isNull("totalPage") ? page>=j.getInt("totalPage") : items.length()<100) break;
            if(page>=200) throw new IOException("教务成绩分页异常");
        }
        return out;
    }
    static JSONObject lessons(int year,int part,String student) throws Exception {
        JSONObject data=lessons(year,part,null,student);
        data.remove("_schoolStudent");
        return data;
    }

    private static JSONObject lessons(int year,int part,AcademicRecovery session,String student) throws Exception {
        if(year<1980 || year>2100 || !(part==3 || part==12 || part==16)) throw new IOException("学期参数无效");
        JSONObject j=query(LESSON,"xnm="+year+"&xqm="+part+"&kzlx=ck",session);
        JSONArray list=j.getJSONArray("kbList"), out=new JSONArray();
        for(int i=0;i<list.length();i++){
            JSONObject a=list.getJSONObject(i), row=new JSONObject();
            for(String k:new String[]{"kcmc","kch","jxbmc","xqj","jcs","jc","zcd","cdmc","xm","xqmc"})
                if(!a.isNull(k)) row.put(k,a.get(k));
            out.put(row);
        }
        JSONObject info=j.optJSONObject("xsxx");
        verifyOwner(info,student);
        String start=info==null ? "" : info.optString("xqksrq","");
        String confirmed="";
        if(info!=null)for(String key:new String[]{"xh","XH","xh_id","XH_ID"}){
            String value=info.optString(key,"");
            if(value.matches("[A-Za-z0-9_-]{4,32}") && !"null".equals(value)){confirmed=value;break;}
        }
        return new JSONObject().put("lessons",out).put("start",j.optString("xqksrq",start)).put("_schoolStudent",confirmed);
    }
}
