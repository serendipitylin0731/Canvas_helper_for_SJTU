package cn.sjtu.canvashelper;

import java.io.IOException;

public final class AiPolicyTest {
    interface Operation { void run() throws Exception; }
    static void reject(Operation fn) throws Exception {
        try { fn.run(); } catch (IOException expected) { return; }
        throw new AssertionError("Expected a rejected action");
    }
    static void check(boolean test) { if (!test) throw new AssertionError(); }

    public static void main(String[] args) throws Exception {
        check(AiAddress.base("  HTTPS://Models.SJTU.edu.cn:443/api/v1/ ").equals("https://models.sjtu.edu.cn/api/v1"));
        check(AiAddress.base("http://localhost:8080/").equals("http://127.0.0.1:8080"));
        for (String addr : new String[]{"https://u:p@models.sjtu.edu.cn/api/v1", "https://school.test?token=x",
                "http://remote.test/", "http://127.0.0.1.evil.example/", "//remote.test/", "https://school.test/%2e%2e"}) {
            reject(() -> AiAddress.base(addr));
        }
        check(AiAddress.courseMaterial("https://oc.sjtu.edu.cn/courses/42/pages/intro?module_item_id=1", 42));
        for (String addr : new String[]{"https://jaccount.sjtu.edu.cn/login", "https://oc.sjtu.edu.cn/profile/settings",
                "https://oc.sjtu.edu.cn/courses/42/pages/../../../profile/settings", "https://oc.sjtu.edu.cn/courses/4/pages/intro",
                "https://oc.sjtu.edu.cn/courses/421/pages/intro", "https://oc.sjtu.edu.cn.evil.test/courses/42/pages/intro"}) {
            check(!AiAddress.courseMaterial(addr, 42));
        }
        AiQuota quota = new AiQuota();
        for (int i = 0; i < 20; i++) quota.reserve(1000L + i);
        reject(() -> quota.reserve(60_999));
        quota.reserve(61_000);
        reject(() -> quota.reserve(61_000));
        quota.reserve(61_001);
        check(quota.throttled("10", 100_000, 0) == 10);
        reject(() -> quota.reserve(109_999));
        quota.reserve(110_000);
        check(quota.throttled("Thu, 1 Jan 1970 00:01:40 GMT", 140_000, 91_000) == 9);
        check(quota.throttled(null, 140_000, 0) == 60);
    }
}
