package cn.sjtu.canvashelper;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.net.URL;

public final class CanvasSessionTest {
    private static final String COOKIE="_normandy_session=fake; _csrf_token=abc%2B123%2F%3D";
    private static final class Request extends HttpURLConnection {
        Request(String url)throws Exception{super(new URL(url));}
        public void connect() {}
        public void disconnect() {}
        public boolean usingProxy(){return false;}
    }
    static void check(boolean value){if(!value)throw new AssertionError();}
    public static void main(String[] args)throws Exception{
        Request read=new Request(CanvasSession.SITE+"/api/v1/users/self/profile");
        CanvasSession.apply(read,COOKIE,null,false);
        check(COOKIE.equals(read.getRequestProperty("Cookie")));
        check(read.getRequestProperty("Authorization")==null && read.getRequestProperty("X-CSRF-Token")==null);
        Request write=new Request(CanvasSession.SITE+"/api/v1/courses/1/assignments/2/submissions");
        CanvasSession.apply(write,COOKIE,null,true);
        check("abc+123/=".equals(write.getRequestProperty("X-CSRF-Token")));
        check(CanvasSession.SITE.equals(write.getRequestProperty("Origin")));
        check("a+b".equals(CanvasSession.csrf("_csrf_token=a+b")));
        for(String bad:new String[]{"", "unrelated=c", "_csrf_token=%", "_csrf_token=one%0D%0Atwo"}){
            try{CanvasSession.csrf(bad);throw new AssertionError();}catch(IOException expected){}
        }
        for(String other:new String[]{"https://oc.sjtu.edu.cn.example/", "https://oc.sjtu.edu.cn:8443/file","https://storage.example/file","http://oc.sjtu.edu.cn/","https://u@oc.sjtu.edu.cn/"}){
            Request request=new Request(other);
            CanvasSession.apply(request,COOKIE,null,true);
            CanvasSession.apply(request,null,"fake-key",true);
            check(request.getRequestProperties().isEmpty());
        }
        Request legacy=new Request(CanvasSession.SITE+"/api/v1/courses");
        CanvasSession.apply(legacy,null,"fake-key",true);
        check("Bearer fake-key".equals(legacy.getRequestProperty("Authorization")));
        check(legacy.getRequestProperty("Cookie")==null);
        check(CanvasSession.json("  while(1); [1,2]").equals("[1,2]"));
        check(CanvasSession.json("{\"id\":1}").equals("{\"id\":1}"));
        check(CanvasSession.schoolPage(CanvasSession.ENTRY));
        check(CanvasSession.schoolPage("https://jaccount.sjtu.edu.cn/jaccount/jalogin"));
        check(!CanvasSession.schoolPage("https://jaccount.sjtu.edu.cn.evil.example/login"));
        var jar=CanvasSession.browserCookieJar(COOKIE);
        URI launch=URI.create(CanvasSession.SITE+"/courses/1/external_tools/2");
        check(jar.get(launch,Map.of()).get("Cookie").contains("_normandy_session=fake"));
        jar.put(launch,Map.of("Set-Cookie",List.of("_normandy_session=rotated; Path=/; Secure")));
        var issued=jar.get(launch,Map.of()).get("Cookie");
        check(issued.contains("_normandy_session=rotated")&&!issued.contains("_normandy_session=fake"));
        var foreign=jar.get(URI.create("https://v.sjtu.edu.cn/jy-lti-adapter/launch"),Map.of()).get("Cookie");
        check(foreign==null||foreign.isEmpty());
    }
}
