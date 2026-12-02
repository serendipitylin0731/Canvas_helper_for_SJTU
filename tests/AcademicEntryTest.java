package cn.sjtu.canvashelper;

import java.io.IOException;
import java.net.URI;

public final class AcademicEntryTest {
    public static void main(String[] args) throws Exception {
        URI portal = URI.create(AcademicEntry.ENTRY);
        URI idp = URI.create("https://jaccount.sjtu.edu.cn/oauth2/authorize");
        URI callback = AcademicEntry.destination(idp, "http://i.sjtu.edu.cn/jaccountlogin?code=a%2Bb", true);
        if (!callback.toString().equals(AcademicEntry.ENTRY+"?code=a%2Bb")) throw new AssertionError();
        URI home = AcademicEntry.destination(callback, "http://i.sjtu.edu.cn/xtgl/index_initMenu.html", false);
        if (!home.getScheme().equals("https")) throw new AssertionError();
        for (String address : new String[]{null,"","/jaccountlogin","https://other.example/",
                "http://i.sjtu.edu.cn/other","https://i.sjtu.edu.cn:8443/","https://user@i.sjtu.edu.cn/"}) {
            try { AcademicEntry.destination(portal,address,false); throw new AssertionError(); }
            catch (IOException expected) {}
        }
        String number = AcademicIdentity.number(" 123456789 ", "", "internal_record", "");
        AcademicIdentity.verify(number,"123456789");
        try { AcademicIdentity.verify(number,"999999999"); throw new AssertionError(); }
        catch (IOException expected) {}
        if (!AcademicIdentity.number("null","","","record").equals("record")) throw new AssertionError();
    }
}
