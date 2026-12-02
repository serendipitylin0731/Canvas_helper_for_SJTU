package cn.sjtu.canvashelper;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

public final class AcademicRecoveryTest {
    private static final String ENTRY = AcademicEntry.ENTRY;
    private static final String PORTAL = "https://i.sjtu.edu.cn";
    private static final String IDP = "https://jaccount.sjtu.edu.cn";
    private static final String AUTH = IDP + "/oauth2/authorize?state=example";
    private static final String TICKET = IDP + "/jaccount/jalogin?ref=sample";
    private static final String CALLBACK = ENTRY + "?code=sample%2F1&state=example";
    private static final String HOME = PORTAL + "/xtgl/index_initMenu.html";

    static final class Reply extends HttpURLConnection {
        final int status;
        final String next;
        final List<String> cookies;
        boolean closed;
        Reply(String url, int status, String next, String... cookies) throws Exception {
            super(new URL(url));
            this.status=status; this.next=next; this.cookies=Arrays.asList(cookies);
        }
        @Override public int getResponseCode() { return status; }
        @Override public String getHeaderField(String name) { return "Location".equals(name) ? next : null; }
        @Override public Map<String,List<String>> getHeaderFields() { return Collections.singletonMap("Set-Cookie",cookies); }
        @Override public void connect() {}
        @Override public void disconnect() { closed=true; }
        @Override public boolean usingProxy() { return false; }
    }

    static boolean run(AcademicRecovery session, Reply... replies) throws IOException {
        ArrayDeque<Reply> pending=new ArrayDeque<>(Arrays.asList(replies));
        try {
            return session.trySso(url->{
                check(!pending.isEmpty(),"unexpected extra request");
                Reply r=pending.remove();
                check(r.getURL().equals(url),"unexpected redirect destination");
                return r;
            });
        } finally {
            check(pending.isEmpty(),"all redirects visited");
            for(Reply r:replies)check(r.closed && r.getRequestMethod().equals("GET") && !r.getInstanceFollowRedirects()
                && r.getConnectTimeout()>0 && r.getReadTimeout()>0,"bounded GET with no implicit redirects");
        }
    }

    static void check(boolean condition,String message) { if(!condition)throw new AssertionError(message); }

    public static void main(String[] args) throws Exception {
        AtomicReference<String> portalCookie=new AtomicReference<>("JSESSIONID=before; node=old");
        AtomicBoolean current=new AtomicBoolean(true);
        AcademicEntry.Cookies source=url->url.startsWith(IDP+"/") ? "login=saved" : portalCookie.get();
        AcademicRecovery restored=new AcademicRecovery(source,current::get,"mobile-test");
        Reply entry=new Reply(ENTRY,302,AUTH,"JSESSIONID=candidate; Path=/; HttpOnly", "route=1; Path=/xtgl");
        Reply auth=new Reply(AUTH,302,TICKET,"flow=one; Path=/jaccount; HttpOnly");
        Reply ticket=new Reply(TICKET,302,CALLBACK.replace("https:","http:"));
        Reply callback=new Reply(CALLBACK,302,HOME,"JSESSIONID=authenticated; Path=/; Secure; HttpOnly");
        Reply landing=new Reply(HOME,200,null);
        check(run(restored,entry,auth,ticket,callback,landing),"automatic SSO can return to the portal");
        check(!auth.getRequestProperty("Cookie").contains("JSESSIONID"),"no portal cookies passed to IdP");
        check(ticket.getRequestProperty("Cookie").contains("flow=one"),"IdP receives its path-scoped staged cookie");
        check(!callback.getRequestProperty("Cookie").contains("flow="),"no IdP cookies sent to callback");
        check(callback.getRequestProperty("Cookie").contains("JSESSIONID=candidate"),"callback has handshake state");
        String timetable=restored.header(PORTAL+"/kbcx/query");
        check(timetable.contains("JSESSIONID=authenticated") && timetable.contains("node=old") && !timetable.contains("route="),"protected query receives scoped session");
        check(portalCookie.get().contains("before"),"tentative cookies do not change the device");
        List<String> writes=new ArrayList<>();
        check(restored.commit((url,cookie)->writes.add(cookie)) && writes.stream().anyMatch(s->s.startsWith("JSESSIONID=authenticated")),"verified cookies are available to future syncs");

        // A new manual login invalidates the pending write even if the activity still exists.
        portalCookie.set("JSESSIONID=new-user");writes.clear();
        check(!restored.commit((url,cookie)->writes.add(cookie)) && writes.isEmpty(),"changed device session cannot be overwritten");

        AcademicRecovery fresh=new AcademicRecovery(source,current::get,"mobile-test",true);
        Reply freshEntry=new Reply(ENTRY,302,AUTH,"JSESSIONID=candidate; Path=/; HttpOnly");
        check(run(fresh,freshEntry,new Reply(AUTH,302,CALLBACK),new Reply(CALLBACK,302,HOME,"JSESSIONID=linked; Path=/"),new Reply(HOME,200,null)),
            "a newly linked Canvas identity obtains its own teaching portal session");
        check(freshEntry.getRequestProperty("Cookie")==null && fresh.header(PORTAL+"/kbcx/query").equals("JSESSIONID=linked"),
            "preexisting teaching portal account is not adopted");
        AcademicRecovery interactive=new AcademicRecovery(source,current::get,"mobile-test");
        check(!run(interactive,new Reply(ENTRY,302,AUTH,"JSESSIONID=anonymous; Path=/"),new Reply(AUTH,200,null)),
            "form or consent stops immediately without reading or submitting it");
        check(portalCookie.get().equals("JSESSIONID=new-user"),"interactive fallback leaves existing login alone");
        AcademicRecovery noSso=new AcademicRecovery(url->null,current::get,"mobile-test");
        check(!run(noSso),"no school request without existing SSO cookies");
        try {
            run(interactive,new Reply(ENTRY,302,"https://other.example/"));
            throw new AssertionError("redirect outside the two school hosts accepted");
        } catch(IOException expected) {}
        current.set(false);
        try {
            restored.header(PORTAL+"/kbcx/query");
            throw new AssertionError("obsolete session is still usable");
        } catch(IOException expected) {}
    }
}
