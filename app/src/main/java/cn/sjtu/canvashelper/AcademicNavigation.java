package cn.sjtu.canvashelper;

import java.net.URI;
import java.net.URISyntaxException;

final class AcademicNavigation {
    private static final String PORTAL = "i.sjtu.edu.cn";
    private static final String CALLBACK = "/jaccountlogin";

    private AcademicNavigation() {}

    private static boolean knownPath(String path) {
        return CALLBACK.equals(path) || "/".equals(path) || "/xtgl/index_initMenu.html".equals(path)
            || "/xtgl/login_slogin.html".equals(path);
    }

    static boolean identityProvider(String url){
        try{
            URI uri=URI.create(url);
            return "https".equalsIgnoreCase(uri.getScheme()) && uri.getUserInfo()==null
                && "jaccount.sjtu.edu.cn".equalsIgnoreCase(uri.getHost())
                && (uri.getPort()==-1 || uri.getPort()==443);
        }catch(IllegalArgumentException malformed){return false;}
    }

    static boolean waitingForCallback(String url){
        if(identityProvider(url))return !"/jaccount/jalogin".equals(URI.create(url).getPath());
        try{
            URI uri=URI.create(url);
            return "https".equalsIgnoreCase(uri.getScheme()) && PORTAL.equalsIgnoreCase(uri.getHost())
                && uri.getUserInfo()==null && (uri.getPort()==-1 || uri.getPort()==443)
                && CALLBACK.equals(uri.getPath());
        }catch(IllegalArgumentException malformed){return false;}
    }

    /** The teaching portal may link to its callback or landing page over HTTP. Both are available over TLS. */
    static String securePortalUrl(String raw) {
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
                || !knownPath(uri.getRawPath())) {
            return null;
        }

        StringBuilder https = new StringBuilder("https://").append(PORTAL).append(uri.getRawPath());
        if (uri.getRawQuery() != null) https.append('?').append(uri.getRawQuery());
        if (uri.getRawFragment() != null) https.append('#').append(uri.getRawFragment());
        return https.toString();
    }
}
