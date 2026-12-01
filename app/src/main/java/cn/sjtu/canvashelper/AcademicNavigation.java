package cn.sjtu.canvashelper;

import java.net.URI;
import java.net.URISyntaxException;

final class AcademicNavigation {
    private static final String PORTAL = "i.sjtu.edu.cn";
    private static final String CALLBACK = "/jaccountlogin";

    private AcademicNavigation() {}

    /** The teaching portal registers this HTTP callback with jAccount but also serves it over TLS. */
    static String secureCallback(String raw) {
        if (raw == null) return null;
        final URI uri;
        try {
            uri = new URI(raw);
        } catch (URISyntaxException e) {
            return null;
        }
        String authority = uri.getRawAuthority();
        if (!"http".equalsIgnoreCase(uri.getScheme())
                || !(PORTAL.equalsIgnoreCase(authority) || (PORTAL + ":80").equalsIgnoreCase(authority))
                || !CALLBACK.equals(uri.getRawPath())) {
            return null;
        }

        StringBuilder https = new StringBuilder("https://").append(PORTAL).append(CALLBACK);
        if (uri.getRawQuery() != null) https.append('?').append(uri.getRawQuery());
        if (uri.getRawFragment() != null) https.append('#').append(uri.getRawFragment());
        return https.toString();
    }
}
