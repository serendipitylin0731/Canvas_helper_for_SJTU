package cn.sjtu.canvashelper;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Resolve the school's login entry. The WebView owns form rendering and the OAuth callback. */
final class AcademicEntry {
    static final String ENTRY = "https://i.sjtu.edu.cn/jaccountlogin";

    interface Cookies {
        String get(String url);
    }

    interface ConnectionFactory {
        HttpURLConnection open(URL url) throws IOException;
    }

    static final class Result {
        final String url;
        final Map<String,List<String>> cookies;

        Result(String url, Map<String,List<String>> cookies) {
            this.url = url;
            this.cookies = Collections.unmodifiableMap(cookies);
        }
    }

    static Result fetch(Cookies cookies, String userAgent) throws IOException {
        return fetch(cookies, userAgent, url -> (HttpURLConnection) url.openConnection());
    }

    static Result fetch(Cookies cookies, String userAgent, ConnectionFactory connections) throws IOException {
        Map<String,List<String>> received = new LinkedHashMap<>();
        URI current = URI.create(ENTRY);
        for (int hop = 0; ; hop++) {
            if (Thread.currentThread().isInterrupted()) throw new java.io.InterruptedIOException();
            String address = current.toString();
            HttpURLConnection connection = connections.open(current.toURL());
            try {
                connection.setInstanceFollowRedirects(false);
                connection.setUseCaches(false);
                connection.setConnectTimeout(6000);
                connection.setReadTimeout(7000);
                connection.setRequestMethod("GET");
                connection.setRequestProperty("Cache-Control", "no-cache, no-store");
                connection.setRequestProperty("Pragma", "no-cache");
                connection.setRequestProperty("Accept", "text/html,application/xhtml+xml");
                String cookie = cookies.get(address);
                if (cookie != null && !cookie.isEmpty()) connection.setRequestProperty("Cookie", cookie);
                if (userAgent != null && !userAgent.isEmpty()) connection.setRequestProperty("User-Agent", userAgent);

                int code = connection.getResponseCode();
                List<String> setCookies = readCookies(connection);
                if (!setCookies.isEmpty()) received.put(address, setCookies);
                if (hop == 1 && code == 200) return new Result(address, received);
                if (code != 301 && code != 302 && code != 303 && code != 307 && code != 308) {
                    throw new IOException("学校入口未返回登录跳转（HTTP " + code + "）");
                }
                URI next = destination(current, connection.getHeaderField("Location"), hop == 1);
                if (hop == 0 && "jaccount.sjtu.edu.cn".equalsIgnoreCase(next.getHost())
                        && "/oauth2/authorize".equals(next.getRawPath())) {
                    current = next;
                    continue;
                }
                return new Result(next.toString(), received);
            } finally {
                connection.disconnect();
            }
        }
    }

    private static List<String> readCookies(HttpURLConnection connection) {
        List<String> cookies = new ArrayList<>();
        for (Map.Entry<String,List<String>> header : connection.getHeaderFields().entrySet()) {
            if ("Set-Cookie".equalsIgnoreCase(header.getKey()) && header.getValue() != null) {
                for (String value : header.getValue()) {
                    if (value != null && !value.isEmpty()) cookies.add(value);
                }
            }
        }
        return Collections.unmodifiableList(cookies);
    }

    private static URI destination(URI current, String location, boolean allowCallback) throws IOException {
        if (location == null || location.trim().isEmpty()) throw new IOException("学校入口缺少登录地址");
        URI target;
        try {
            target = current.resolve(new URI(location.trim()));
        } catch (URISyntaxException e) {
            throw new IOException("学校入口返回的登录地址无效");
        }
        if (allowCallback && "http".equalsIgnoreCase(target.getScheme())) {
            String secured = AcademicNavigation.secureCallback(target.toString());
            if (secured != null) target = URI.create(secured);
        }
        String host = target.getHost();
        String authority = target.getRawAuthority();
        if (!"https".equalsIgnoreCase(target.getScheme())
                || !("jaccount.sjtu.edu.cn".equalsIgnoreCase(host) || "i.sjtu.edu.cn".equalsIgnoreCase(host))
                || !(host.equalsIgnoreCase(authority) || (host + ":443").equalsIgnoreCase(authority))) {
            throw new IOException("学校入口返回了非学校登录地址");
        }
        if ("i.sjtu.edu.cn".equalsIgnoreCase(host) && "/jaccountlogin".equals(target.getRawPath())
                && target.getRawQuery() == null) {
            throw new IOException("教务入口重复跳转到登录起点");
        }
        return target;
    }
}
