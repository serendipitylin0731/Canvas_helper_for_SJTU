package cn.sjtu.canvashelper;

import java.io.IOException;

/** Prefer the public student number to the portal's internal record identifier. */
final class AcademicIdentity {
    static final class Mismatch extends IOException {
        Mismatch(){super("教务学号与当前 Canvas 账号不同，请使用同一 jAccount 登录。");}
    }

    static String number(String lower, String upper, String internalLower, String internalUpper) {
        for (String value : new String[]{lower, upper, internalLower, internalUpper}) {
            value = value.trim();
            if (!value.isEmpty() && !"null".equalsIgnoreCase(value)) return value;
        }
        return "";
    }

    static void verify(String actual, String expected) throws IOException {
        if (!actual.isEmpty() && !expected.isEmpty() && !expected.equalsIgnoreCase(actual))
            throw new Mismatch();
    }
}
