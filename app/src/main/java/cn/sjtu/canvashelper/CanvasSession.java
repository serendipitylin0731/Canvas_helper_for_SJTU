package cn.sjtu.canvashelper;

import java.io.IOException;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.HttpCookie;
import java.net.URI;
import java.net.URL;
import java.net.URLDecoder;
import java.net.HttpURLConnection;

/** Canvas browser-session requests use first-party cookies and Canvas' normal CSRF header. */
final class CanvasSession {
    static final String SITE = "https://oc.sjtu.edu.cn";
    static final String ENTRY = SITE + "/login/openid_connect";

    static boolean origin(URL url) {
        return "https".equalsIgnoreCase(url.getProtocol()) && "oc.sjtu.edu.cn".equalsIgnoreCase(url.getHost())
            && (url.getPort()==-1 || url.getPort()==443) && url.getUserInfo()==null;
    }

    static boolean schoolPage(String address) {
        try {
            URL u=new URL(address);
            return origin(u) || ("https".equalsIgnoreCase(u.getProtocol()) && "jaccount.sjtu.edu.cn".equalsIgnoreCase(u.getHost())
                && u.getUserInfo()==null && (u.getPort()==-1 || u.getPort()==443));
        } catch (Exception e) { return false; }
    }

    static String csrf(String cookies) throws IOException {
        for (String pair : cookies.split(";")) {
            String entry=pair.trim();
            if (!entry.startsWith("_csrf_token=")) continue;
            String value;
            try { value=URLDecoder.decode(entry.substring(entry.indexOf('=')+1).replace("+","%2B"),"UTF-8"); }
            catch (IllegalArgumentException malformed) { break; }
            if (!value.isEmpty() && value.indexOf('\r')<0 && value.indexOf('\n')<0) return value;
        }
        throw new IOException("Canvas 会话缺少提交校验，请重新登录");
    }

    static void apply(HttpURLConnection connection, String cookie, String token, boolean write) throws IOException {
        if (!origin(connection.getURL())) return;
        if (token!=null) { connection.setRequestProperty("Authorization","Bearer "+token); return; }
        if (cookie==null || cookie.isEmpty()) return;
        connection.setRequestProperty("Cookie",cookie);
        if (write) {
            connection.setRequestProperty("X-CSRF-Token",csrf(cookie));
            connection.setRequestProperty("Origin",SITE);
            connection.setRequestProperty("Referer",SITE+"/");
        }
    }

    static CookieManager browserCookieJar(String header) {
        CookieManager jar=new CookieManager(null,CookiePolicy.ACCEPT_ORIGINAL_SERVER);
        URI origin=URI.create(SITE+"/");
        for(String pair:header.split(";")){
            int separator=pair.indexOf('=');
            if(separator<=0)continue;
            HttpCookie cookie;
            try{cookie=new HttpCookie(pair.substring(0,separator).trim(),pair.substring(separator+1).trim());}
            catch(IllegalArgumentException invalid){continue;}
            cookie.setVersion(0);
            cookie.setDomain(origin.getHost());
            cookie.setPath("/");
            cookie.setSecure(true);
            jar.getCookieStore().add(origin,cookie);
        }
        return jar;
    }

    static String json(String text) {
        String s=text.trim();
        // Canvas can prefix first-party JSON responses to prevent script inclusion.
        if (s.startsWith("while(1);")) return s.substring(9).trim();
        return s;
    }
    private CanvasSession() {}
}
