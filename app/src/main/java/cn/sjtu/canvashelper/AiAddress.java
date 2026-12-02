package cn.sjtu.canvashelper;

import java.io.IOException;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

final class AiAddress {
    static String base(String input) throws IOException {
        try {
            URI uri = new URI(input.trim());
            String host = uri.getHost();
            if (host == null || uri.getScheme() == null || uri.getUserInfo() != null || uri.getRawQuery() != null ||
                    uri.getRawFragment() != null || uri.getPort() == 0 || uri.getPort() > 65535)
                throw new IOException("请输入 AI 服务的完整地址，不要包含账号或查询参数");
            String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
            String path = uri.getRawPath();
            if (!path.matches("(/[a-zA-Z0-9_-]+)*/?"))
                throw new IOException("AI 服务地址的路径无效");
            if (scheme.equals("http") && host.equalsIgnoreCase("localhost")) host = "127.0.0.1";
            if (!scheme.equals("https") && !(scheme.equals("http") && host.equals("127.0.0.1")))
                throw new IOException("远程 AI 服务需要 HTTPS；USB 转发可使用 http://127.0.0.1");
            int port = uri.getPort();
            if (scheme.equals("https") && port == 443 || scheme.equals("http") && port == 80) port = -1;
            return new URI(scheme, null, host.toLowerCase(Locale.ROOT), port,
                path.replaceFirst("/$", ""), null, null).toASCIIString();
        } catch (URISyntaxException e) {
            throw new IOException("AI 服务地址无效");
        }
    }

    // A course WebView may navigate to SSO or account settings. Only known reading pages
    // in the original course may contribute their main content.
    static boolean courseMaterial(String address, long course) {
        if (address == null || course <= 0) return false;
        try {
            URI uri = new URI(address);
            return "https".equalsIgnoreCase(uri.getScheme()) && "oc.sjtu.edu.cn".equalsIgnoreCase(uri.getHost())
                && uri.getRawUserInfo() == null && (uri.getPort() == -1 || uri.getPort() == 443)
                && uri.getRawPath().matches("/courses/" + course + "/(?:pages|assignments|files|modules|discussion_topics)(?:/[^/]*)*/?")
                && uri.normalize().getRawPath().equals(uri.getRawPath());
        } catch (URISyntaxException e) { return false; }
    }

    private AiAddress() {}
}
