package cn.sjtu.canvashelper;

import android.content.Context;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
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
    static final String EXAM="/kwgl/kscx_cxXsksxxIndex.html?doType=query&gnmkdm=N358105";
    private static final String[] EXAM_FIELDS={"kcmc","kch","kssj","ksrq","ksmc","cdxqmc","xqmc","cdmc","zwh","ksfs","ksbz","bz1"};

    static final String ROSTER="/xkcx/xkmdcx_cxXkmdcxIndex.html?doType=query&gnmkdm=N255010";
    private final String userAgent;
    private final AcademicBrowser browser;

    Academic(Context context,AcademicBrowser browser) {
        this.browser=browser;
        userAgent=WebSettings.getDefaultUserAgent(context);
    }

    static final class LoginRequired extends IOException {
        LoginRequired(){this("教务会话已过期，请重新登录教学信息服务网。");}
        LoginRequired(String reason){super(reason);}
    }
    static final class QueryUnavailable extends IOException {
        QueryUnavailable(String message){super(message);}
    }
    private static int[] currentTerm() {
        java.time.LocalDate now=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Shanghai"));
        int month=now.getMonthValue();
        return new int[]{month>=9 ? now.getYear() : now.getYear()-1, month>=9 || month==1 ? 3 : month>=7 ? 16 : 12};
    }

    /** Opportunistic startup sync. Interactive school login remains an explicit user action. */
    JSONObject resume(BooleanSupplier current, boolean freshPortal, String student, boolean retry) throws Exception {
        if (!current.getAsBoolean()) return null;
        CookieManager jar=CookieManager.getInstance();
        AcademicRecovery recovered=null;
        int[] term=currentTerm();
        JSONObject timetable=null;
        if(retry && (!freshPortal || !student.isEmpty())){
            // Follow the official entry again in the student's WebView profile, without opening a login window.
            JSONObject raw=browser.request(LESSON,termBody(term[0],term[1]),current);
            timetable=lessonData(raw,student);
            if(freshPortal && !student.equalsIgnoreCase(timetable.optString("_schoolStudent","")))return null;
        }else{
            if(!freshPortal){
                try {timetable=lessons(term[0],term[1],null,student);}
                catch(LoginRequired expired){/* Recover the expired portal session through jAccount below. */}
            }
            if(timetable==null){
                // Give the SSO exchange its own timeout after the initial protected query completes.
                recovered=new AcademicRecovery(jar::getCookie,current,userAgent,freshPortal);
                if(!recovered.trySso())return null;
                timetable=lessons(term[0],term[1],recovered,student);
            }
        }
        Object studentId=timetable.remove("_schoolStudent");
        JSONObject snapshot=new JSONObject().put("year",term[0]).put("part",term[1]).put("term",timetable)
            .put("_schoolStudent",studentId);
        if(student.isEmpty() && studentId instanceof String)student=(String)studentId;
        try { snapshot.put("grades",grades(recovered,student)); }
        catch (IOException | JSONException ignored) { /* The verified timetable remains available on its own. */ }
        if (!current.getAsBoolean()) return null;
        if(recovered==null)return snapshot;
        AcademicRecovery session=recovered;
        // Activity ownership changes and manual login starts are dispatched on this same looper.
        FutureTask<Boolean> commit=new FutureTask<>(()->session.commit(jar::setCookie));
        Handler ui=new Handler(Looper.getMainLooper());
        if (Looper.myLooper()==Looper.getMainLooper()) commit.run();
        else if (!ui.post(commit)) return null;
        try { return commit.get(2,TimeUnit.SECONDS) ? snapshot : null; }
        finally { commit.cancel(false); }
    }

    boolean hasSession(String kind, String student) throws Exception {
        try { confirmSession(kind,student);return true; }
        catch(LoginRequired expired) { return false; }
    }
    void confirmSession(String kind,String student) throws Exception {
        boolean scores="grades".equals(kind);
        try { checkAccess(scores,student); }
        catch(QueryUnavailable first) {
            try {checkAccess(!scores,student);}
            catch(QueryUnavailable second){throw new QueryUnavailable(first.getMessage()+" "+second.getMessage());}
        }
    }
    private void checkAccess(boolean scores,String student) throws Exception {
        if(scores){
            JSONArray sample=gradePage(1,1,null).getJSONArray("items");
            if(sample.length()>0) verifyOwner(sample.optJSONObject(0),student);
        }else{
            int[] term=currentTerm();
            lessons(term[0],term[1],student);
        }
    }
    static boolean expired(int status,String sessionStatus) {
        // The SJTU portal returns 901 with an empty body for expired AJAX sessions.
        return status==401 || status==901 || status/100==3 || "timeout".equalsIgnoreCase(sessionStatus);
    }
    private JSONObject gradePage(int page,int size,AcademicRecovery session) throws Exception {
        return query(SCORE,"xnm=&xqm=&_search=false&queryModel.showCount="+size+"&queryModel.currentPage="+page+"&queryModel.sortName=&queryModel.sortOrder=asc",session);
    }
    private JSONObject query(String path,String body,AcademicRecovery session) throws Exception {
        if(session==null)return browser.request(path,body);
        String cookie=session.header(SITE+path);
        if(cookie==null || cookie.isEmpty()) throw new LoginRequired();
        HttpURLConnection h=Canvas.open(new URL(SITE+path));
        try {
            session.configure(h);
            h.setRequestProperty("User-Agent",userAgent);
            h.setRequestProperty("Origin",SITE);
            h.setRequestProperty("Accept","application/json, text/javascript, */*; q=0.01");
            h.setRequestMethod("POST"); h.setDoOutput(true);
            h.setRequestProperty("Content-Type","application/x-www-form-urlencoded; charset=UTF-8");
            h.setRequestProperty("Cookie",cookie); h.setRequestProperty("Referer",SITE+"/");
            h.setRequestProperty("X-Requested-With","XMLHttpRequest");
            try(OutputStream out=h.getOutputStream()){ out.write(body.getBytes(UTF_8)); }
            int status=h.getResponseCode();
            if(expired(status,h.getHeaderField("sessionstatus")))throw new LoginRequired();
            if(status<200 || status>=300)throw new QueryUnavailable("教务查询返回 HTTP "+status+"，请检查学校服务或访问权限。");
            try(InputStream in=h.getInputStream()) {
                String text=Canvas.read(in,8*1024*1024);
                if(text.trim().startsWith("<") && (text.contains("jaccount.sjtu.edu.cn") ||
                    text.contains("/jaccountlogin") || text.contains("login_slogin.html")))throw new LoginRequired();
                JSONObject result=new JSONObject(text);
                if(result.optJSONArray(path.equals(LESSON) ? "kbList" : "items")==null)
                    throw new QueryUnavailable("教务未返回"+(path.equals(LESSON)?"课表":"成绩")+"列表，请检查查询权限或稍后重试。");
                session.receive(SITE+path,AcademicEntry.readCookies(h));
                return result;
            }
            catch(JSONException e) { throw new QueryUnavailable("教务查询未返回有效数据，请稍后重试。"); }
        } finally { h.disconnect(); }
    }
    JSONArray grades(String student) throws Exception { return grades(null,student); }

    JSONArray exams(int year,int part,String student) throws Exception {
        checkTerm(year,part);
        JSONArray exams=new JSONArray();
        for(int page=1;page<=20;page++){
            JSONObject result=browser.request(EXAM,"xnm="+year+"&xqm="+part+
                "&ksmcdmb_id=&kch=&kc=&ksrq=&kkbm_id=&_search=false&queryModel.showCount=100&queryModel.sortOrder=asc&queryModel.currentPage="+page);
            JSONArray items=result.getJSONArray("items");
            for(int i=0;i<items.length();i++){
                JSONObject item=items.getJSONObject(i), exam=new JSONObject();
                verifyOwner(item,student);
                for(String key:EXAM_FIELDS){
                    Object field=item.opt(key);
                    if(field instanceof String || field instanceof Number) exam.put(key,field);
                }
                exams.put(exam);
            }
            if(page>=result.optInt("totalPage",items.length()<100?page:page+1)) return exams;
        }
        throw new QueryUnavailable("考试安排分页异常，请稍后重试。");
    }

    JSONArray courses(String student) throws Exception {
        int[] term=currentTerm();
        JSONObject record=query(LESSON,"xnm="+term[0]+"&xqm="+term[1]+"&kzlx=ck",null);
        JSONObject info=record.optJSONObject("xsxx");
        verifyOwner(info,student);
        String number=info==null?"":AcademicIdentity.number(info.optString("xh"),info.optString("XH"),"","");
        if(number.isEmpty())throw new IOException("教务未返回当前学号，无法读取个人选课名单。");
        return coursePages(null,number,true);
    }

    private static String studentNumber(JSONObject data) {
        return data==null ? "" : AcademicIdentity.number(data.optString("xh"),data.optString("XH"),
            data.optString("xh_id"),data.optString("XH_ID"));
    }

    private static void verifyOwner(JSONObject data,String expected) throws IOException {
        AcademicIdentity.verify(studentNumber(data),expected);
    }

    private JSONArray grades(AcademicRecovery session,String student) throws Exception {
        return coursePages(session,student,false);
    }

    private JSONArray coursePages(AcademicRecovery session,String student,boolean roster) throws Exception {
        String[] keys=roster?new String[]{"kcmc","xf","xnm","xqm","kch","jxb_id"}:
            new String[]{"kcmc","cj","xf","jd","xnm","xqm","xnmmc","xqmmc","kch","jxb_id"};
        JSONArray out=new JSONArray();
        for(int page=1;;page++) {
            JSONObject j=roster?query(ROSTER,"xnm=&xqm=&xh="+URLEncoder.encode(student,"UTF-8")+
                "&queryModel.showCount=100&queryModel.currentPage="+page,session):gradePage(page,100,session);
            JSONArray items=j.getJSONArray("items");
            for(int i=0;i<items.length();i++){
                JSONObject a=items.getJSONObject(i), row=new JSONObject();
                verifyOwner(a,student);
                if(roster && !student.equals(AcademicIdentity.number(a.optString("xh"),a.optString("XH"),"","")))
                    throw new IOException("教务选课名单与当前学号不同，请重新登录。");
                for(String k:keys)
                    if(!a.isNull(k))row.put(k,a.get(k));
                out.put(row);
            }
            if(j.has("totalPage") && !j.isNull("totalPage") ? page>=j.getInt("totalPage") : items.length()<100) break;
            if(page>=200) throw new IOException("教务成绩分页异常");
        }
        return out;
    }
    JSONObject lessons(int year,int part,String student) throws Exception {
        JSONObject data=lessons(year,part,null,student);
        data.remove("_schoolStudent");
        return data;
    }

    private static String termBody(int year,int part) {
        return "xnm="+year+"&xqm="+part+"&kzlx=ck";
    }

    private static void checkTerm(int year,int part) throws IOException {
        if(year<1980 || year>2100 || !(part==3 || part==12 || part==16)) throw new IOException("学期参数无效");
    }

    private JSONObject lessons(int year,int part,AcademicRecovery session,String student) throws Exception {
        checkTerm(year,part);
        return lessonData(query(LESSON,termBody(year,part),session),student);
    }

    private JSONObject lessonData(JSONObject j,String student) throws Exception {
        JSONArray list=j.getJSONArray("kbList"), out=new JSONArray();
        for(int i=0;i<list.length();i++){
            JSONObject a=list.getJSONObject(i), row=new JSONObject();
            for(String k:new String[]{"kcmc","kch","jxb_id","xf","jxbmc","xqj","jcs","jc","zcd","cdmc","xm","xqmc"})
                if(!a.isNull(k)) row.put(k,a.get(k));
            out.put(row);
        }
        JSONObject info=j.optJSONObject("xsxx");
        verifyOwner(info,student);
        String start=info==null ? "" : info.optString("xqksrq","");
        String confirmed=studentNumber(info);
        return new JSONObject().put("lessons",out).put("start",j.optString("xqksrq",start)).put("_schoolStudent",confirmed);
    }
}
