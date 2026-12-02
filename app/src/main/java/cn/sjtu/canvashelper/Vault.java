package cn.sjtu.canvashelper;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class Vault {
    private static final String ALIAS = "canvas-helper-account";
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("account", Context.MODE_PRIVATE); }

    private static synchronized SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) return (SecretKey) ks.getKey(ALIAS, null);
        KeyGenerator gen = KeyGenerator.getInstance("AES", "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }

    static void save(Context c, String token, String user) throws Exception {
        SharedPreferences.Editor editor = prefs(c).edit().putString("user", user).remove("canvasMode").remove("canvasStudent").remove("academicNeedsSSO").remove("signedOut");
        encrypt(editor, "iv", "secret", token);
        if (!editor.commit()) throw new java.io.IOException("设备存储空间不足");
    }

    static void encrypt(SharedPreferences.Editor editor, String ivKey, String dataKey, String value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        String iv = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP);
        String data = Base64.encodeToString(cipher.doFinal(value.getBytes("UTF-8")), Base64.NO_WRAP);
        editor.putString(ivKey, iv).putString(dataKey, data);
    }

    static String token(Context c) throws Exception {
        SharedPreferences p = prefs(c);
        if (!p.contains("secret")) throw new java.io.IOException("请先连接 Canvas 账号");
        return decrypt(p, "iv", "secret");
    }

    static String decrypt(SharedPreferences p, String ivKey, String dataKey) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(p.getString(ivKey,""),Base64.DEFAULT)));
        return new String(cipher.doFinal(Base64.decode(p.getString(dataKey,""),Base64.DEFAULT)),"UTF-8");
    }
}
