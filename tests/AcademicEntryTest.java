package cn.sjtu.canvashelper;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** Host-JVM contract test. Every school response and cookie is an in-memory fixture. */
public final class AcademicEntryTest {
    private static final String PORTAL = AcademicEntry.ENTRY;
    private static final String AUTHORIZE = "https://jaccount.sjtu.edu.cn/oauth2/authorize?state=a%2Bb%2Fc%3D"
            + "&redirect_uri=http%3A%2F%2Fi.sjtu.edu.cn%2Fjaccountlogin&empty=";
    private static final String FORM = "https://jaccount.sjtu.edu.cn/jaccount/jalogin?ref=x%2By";
    private static final String PORTAL_COOKIE = "portal=fixture; Path=/; Secure; HttpOnly";
    private static final String ROUTE_COOKIE = "route=node2; Path=/; Secure";
    private static final String SSO_COOKIE = "sso=fixture; Path=/jaccount; Secure; HttpOnly";

    private static final class Reply extends HttpURLConnection {
        final int status;
        final String location;
        final List<String> setCookies;
        boolean closed;
        int requests;

        Reply(String url, int status, String location, String... setCookies) throws Exception {
            super(new URL(url));
            this.status = status;
            this.location = location;
            this.setCookies = Arrays.asList(setCookies);
        }

        @Override public int getResponseCode() throws IOException {
            requests++;
            if (status == -1) throw new IOException("school offline");
            return status;
        }
        @Override public String getHeaderField(String name) {
            return "Location".equalsIgnoreCase(name) ? location : null;
        }
        @Override public Map<String,List<String>> getHeaderFields() {
            return Collections.singletonMap("set-cookie", setCookies);
        }
        @Override public void connect() {}
        @Override public boolean usingProxy() { return false; }
        @Override public void disconnect() { closed = true; }
    }

    private static AcademicEntry.Result fetch(Reply... replies) throws IOException {
        int[] index = {0};
        AcademicEntry.Cookies cookies = address -> {
            if (PORTAL.equals(address)) return "portal=existing";
            if (AUTHORIZE.equals(address)) return "sso=existing";
            throw new AssertionError("Unexpected cookie lookup");
        };
        try {
            return AcademicEntry.fetch(cookies, "student-browser", url -> {
                check(index[0] < replies.length, "A form or callback was fetched natively");
                Reply reply = replies[index[0]++];
                check(reply.getURL().toString().equals(url.toString()), "Altered URL or unexpected school host");
                return reply;
            });
        } finally {
            check(index[0] == replies.length, "Missing request");
            for (Reply reply : replies) {
                check(reply.requests == 1 && reply.closed, "Each connection must close after one request");
                check("GET".equals(reply.getRequestMethod()) && !reply.getInstanceFollowRedirects(), "No implicit redirects");
                check(reply.getConnectTimeout() > 0 && reply.getReadTimeout() > 0, "Bound connection and read time");
                check("student-browser".equals(reply.getRequestProperty("User-Agent")), "Match the WebView's agent");
            }
        }
    }

    private static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }

    private static void rejects(Reply... replies) throws IOException {
        try {
            fetch(replies);
            throw new AssertionError("Unexpected login navigation");
        } catch (IOException expected) {
            check(!expected.getMessage().contains("secret-code"), "Never surface callback tokens in errors");
        }
    }

    public static void main(String[] args) throws Exception {
        Reply portal = new Reply(PORTAL, 302, AUTHORIZE, PORTAL_COOKIE, ROUTE_COOKIE);
        Reply auth = new Reply(AUTHORIZE, 302, "/jaccount/jalogin?ref=x%2By", SSO_COOKIE);
        AcademicEntry.Result result = fetch(portal, auth);
        check(FORM.equals(result.url), "Return the resolved login form with its raw query");
        check(result.cookies.size() == 2, "Cookie source URLs are independent");
        check(result.cookies.get(PORTAL).equals(Arrays.asList(PORTAL_COOKIE, ROUTE_COOKIE)), "Portal cookies and attributes");
        check(result.cookies.get(AUTHORIZE).equals(Collections.singletonList(SSO_COOKIE)), "SSO cookie and attributes");
        check("portal=existing".equals(portal.getRequestProperty("Cookie")), "Send only existing portal cookies to portal");
        check("sso=existing".equals(auth.getRequestProperty("Cookie")), "Do not forward portal cookies to SSO");

        Reply existing = new Reply(PORTAL, 303, "/xtgl/index_initMenu.html");
        check(fetch(existing).url.equals("https://i.sjtu.edu.cn/xtgl/index_initMenu.html"), "Existing portal session");
        Reply port = new Reply(PORTAL, 307, "https://jaccount.sjtu.edu.cn:443/jaccount/jalogin");
        check(fetch(port).url.equals(port.location), "Explicit default HTTPS port");
        Reply inline = new Reply(AUTHORIZE, 200, null, SSO_COOKIE);
        result = fetch(new Reply(PORTAL, 302, AUTHORIZE), inline);
        check(AUTHORIZE.equals(result.url) && result.cookies.get(AUTHORIZE).contains(SSO_COOKIE), "Inline login page");
        String callback = "http://i.sjtu.edu.cn/jaccountlogin?code=secret-code%2B%2F&state=a%3D";
        result = fetch(new Reply(PORTAL, 302, AUTHORIZE), new Reply(AUTHORIZE, 302, callback));
        check(result.url.equals("https" + callback.substring(4)), "Upgrade only the school's HTTP callback in place");
        rejects(new Reply(PORTAL, 302, AUTHORIZE), new Reply(AUTHORIZE, 302, callback.replace("/jaccountlogin", "/other")));
        rejects(new Reply(PORTAL, 302, AUTHORIZE), new Reply(AUTHORIZE, 302, "https://other.example/?code=secret-code"));
        rejects(new Reply(PORTAL, 302, AUTHORIZE), new Reply(AUTHORIZE, 503, null));

        for (String location : Arrays.asList(null, "", " ", "/jaccountlogin", "http://jaccount.sjtu.edu.cn/",
                "https://i.sjtu.edu.cn.attacker.invalid/", "//other.example/", callback, "https://i.sjtu.edu.cn:/",
                "https://account@jaccount.sjtu.edu.cn/", "https://i.sjtu.edu.cn:8443/",
                "https://i.sjtu.edu.cn\\@other.example/", "javascript:alert(1)", "https://bad%2f.example/")) {
            rejects(new Reply(PORTAL, 302, location));
        }
        for (int code : new int[] {-1, 200, 304, 401, 503, 901}) rejects(new Reply(PORTAL, code, AUTHORIZE));
        System.out.println("AcademicEntryTest passed");
    }
}
