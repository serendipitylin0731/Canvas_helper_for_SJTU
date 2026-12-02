package cn.sjtu.canvashelper;

import java.util.Objects;

public final class AcademicNavigationTest {
    private static final String HTTP = "http://i.sjtu.edu.cn/jaccountlogin";
    private static final String HTTPS = "https://i.sjtu.edu.cn/jaccountlogin";

    private static void expect(String input, String expected) {
        if (!Objects.equals(expected, AcademicNavigation.securePortalUrl(input))) {
            throw new AssertionError("Unexpected callback handling for " + input);
        }
    }

    public static void main(String[] args) {
        expect(HTTP, HTTPS);
        expect("http://i.sjtu.edu.cn/xtgl/index_initMenu.html", "https://i.sjtu.edu.cn/xtgl/index_initMenu.html");
        String query = "?code=a%2Fb%3D%3d&state=a+b%2Bc%26d%25&state=two#part%2Fone";
        expect(HTTP + query, HTTPS + query);
        expect("HTTP://I.SJTU.EDU.CN:80/jaccountlogin?#", HTTPS + "?#");
        for (String address : new String[] {
                null, "", HTTPS, "//i.sjtu.edu.cn/jaccountlogin",
                "http://i.sjtu.edu.cn.example.org/jaccountlogin",
                "http://i.sjtu.edu.cn@other.example/jaccountlogin",
                "http://user@i.sjtu.edu.cn/jaccountlogin",
                "http://@i.sjtu.edu.cn/jaccountlogin",
                "http://i.sjtu.edu.cn:8080/jaccountlogin",
                "http://i.sjtu.edu.cn:443/jaccountlogin",
                "http://i.sjtu.edu.cn:/jaccountlogin",
                "http://i.sjtu.edu.cn//jaccountlogin",
                "http://i.sjtu.edu.cn/a/../jaccountlogin",
                "http://i.sjtu.edu.cn/%6Aaccountlogin",
                HTTP + "/", HTTP + "%2Fother", HTTP + "?state=%zz"
        }) expect(address, null);
        String idp="https://jaccount.sjtu.edu.cn";
        if(!AcademicNavigation.identityProvider(idp+"/oauth2/authorize")
                || !AcademicNavigation.waitingForCallback(idp+"/oauth2/authorize")
                || !AcademicNavigation.waitingForCallback(HTTPS+query)
                || AcademicNavigation.waitingForCallback(idp+"/jaccount/jalogin")
                || AcademicNavigation.waitingForCallback("https://i.sjtu.edu.cn/xtgl/login_slogin.html")
                || AcademicNavigation.waitingForCallback("https://i.sjtu.edu.cn/xtgl/index_initMenu.html"))
            throw new AssertionError("Silent retry must finish at the protected school document or stop at a login form");
        for(String origin:new String[]{"http://jaccount.sjtu.edu.cn","https://jaccount.sjtu.edu.cn:8080",
                "https://jaccount.sjtu.edu.cn.example.org","https://user@jaccount.sjtu.edu.cn"}){
            if(AcademicNavigation.identityProvider(origin) || AcademicNavigation.waitingForCallback(origin+"/oauth2/authorize"))
                throw new AssertionError("Unexpected silent sign-in destination");
        }
        System.out.println("AcademicNavigationTest passed");
    }
}
