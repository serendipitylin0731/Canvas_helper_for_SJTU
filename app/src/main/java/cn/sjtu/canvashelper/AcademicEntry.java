package cn.sjtu.canvashelper;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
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

    static List<String> readCookies(HttpURLConnection connection) {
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

    static URI destination(URI current, String location, boolean allowCallback) throws IOException {
        if (location == null || location.trim().isEmpty()) throw new IOException("学校入口缺少登录地址");
        URI target;
        try {
            target = current.resolve(new URI(location.trim()));
        } catch (URISyntaxException e) {
            throw new IOException("学校入口返回的登录地址无效");
        }
        if ("http".equalsIgnoreCase(target.getScheme()) && (allowCallback ||
                ("i.sjtu.edu.cn".equalsIgnoreCase(current.getHost()) && !"/jaccountlogin".equals(target.getPath())))) {
            String secured = AcademicNavigation.securePortalUrl(target.toString());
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
