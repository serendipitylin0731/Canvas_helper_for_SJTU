package cn.sjtu.canvashelper;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

final class AiClient {
    private static final String SCHOOL = "https://models.sjtu.edu.cn/api/v1";
    private static final AiQuota SCHOOL_QUOTA = new AiQuota();
    static final int MAX_PAYLOAD = 10 * 1024 * 1024;

    static synchronized JSONObject config(Context context) throws Exception {
        SharedPreferences prefs = Vault.prefs(context);
        return new JSONObject().put("url", prefs.getString("aiUrl", ""))
            .put("configured", prefs.contains("aiSecret")).put("local", false);
    }

    static synchronized JSONObject configure(Context context, JSONObject args) throws Exception {
        SharedPreferences prefs = Vault.prefs(context);
        SharedPreferences.Editor editor = prefs.edit();
        String url = args.getString("url").trim();
        String token = args.optString("token", "").trim();
        if (url.isEmpty() && token.isEmpty()) {
            editor.remove("aiUrl").remove("aiIv").remove("aiSecret");
        } else {
            url = AiAddress.base(url);
            if (!token.isEmpty()) {
                if (!token.matches("[!-~]{1,1024}")) throw new IOException("AI 密钥或配对码格式无效");
                Vault.encrypt(editor, "aiIv", "aiSecret", token);
            } else if (!prefs.contains("aiSecret") || !url.equals(prefs.getString("aiUrl", ""))) {
                throw new IOException("请输入此服务的 AI 密钥或配对码");
            }
            editor.putString("aiUrl", url);
        }
        if (!editor.commit()) throw new IOException("无法保存 AI 服务设置");
        return config(context);
    }

    static JSONObject chat(Context context, JSONObject request, java.util.function.Consumer<String> delta) throws Exception {
        String key;
        String address;
        synchronized (AiClient.class) {
            SharedPreferences prefs = Vault.prefs(context);
            if (!prefs.contains("aiSecret")) throw new IOException("请先在设置中连接 AI 服务");
            address = AiAddress.base(prefs.getString("aiUrl", ""));
            key = Vault.decrypt(prefs, "aiIv", "aiSecret");
        }
        boolean school = SCHOOL.equals(address);
        JSONObject body = school ? AiMessage.direct(request) : request;
        body.put("stream",true);
        byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
        if (payload.length > MAX_PAYLOAD) throw new IOException("当前页面内容过大，请选择较小的范围");
        if (school) SCHOOL_QUOTA.reserve(SystemClock.elapsedRealtime());
        HttpURLConnection c = (HttpURLConnection) new URL(address + (school ? "/chat/completions" : "/api/ai/chat")).openConnection();
        try {
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setConnectTimeout(12000);
            c.setReadTimeout(150000);
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("Authorization", "Bearer " + key);
            c.setFixedLengthStreamingMode(payload.length);
            try (OutputStream out = c.getOutputStream()) { out.write(payload); }
            int status = c.getResponseCode();
            if (status < 200 || status >= 300) {
                if (status == 401 || status == 403) throw new IOException(school ? "学校 AI 密钥无效或未获模型授权" : "AI 配对码无效，请重新连接服务");
                if (school && status == 429) {
                    long seconds = SCHOOL_QUOTA.throttled(c.getHeaderField("Retry-After"), SystemClock.elapsedRealtime(), System.currentTimeMillis());
                    throw new IOException("学校 AI 请求频率已达上限，请在 " + seconds + " 秒后重试");
                }
                String reason = "";
                try (InputStream in = c.getErrorStream()) {
                    if (in != null) reason = new JSONObject(Canvas.read(in, 16384)).optString("error", "");
                } catch (Exception ignored) {}
                throw new IOException(reason.isEmpty() || reason.length() > 250 ?
                    "AI 服务暂时不可用（HTTP " + status + "）" : reason);
            }
            try (InputStream in = c.getInputStream()) {
                String type=c.getContentType();
                if(type!=null && (type.contains("event-stream")||type.contains("ndjson"))){
                    java.io.BufferedReader lines=new java.io.BufferedReader(new java.io.InputStreamReader(in, StandardCharsets.UTF_8));
                    StringBuilder text=new StringBuilder();
                    boolean complete=false;int total=0;
                    for(String line;(line=lines.readLine())!=null;){
                        total+=line.length();
                        if(total>4*1024*1024)throw new IOException("回答过长");
                        String piece;
                        if(type.contains("event-stream")){
                            if(!line.startsWith("data:"))continue;
                            String event=line.substring(5).trim();
                            if(event.equals("[DONE]")){complete=true;break;}
                            JSONObject packet=new JSONObject(event);
                            if(packet.has("error"))throw new IOException("模型服务中断");
                            org.json.JSONArray choices=packet.optJSONArray("choices");
                            if(choices==null||choices.length()==0)continue;
                            JSONObject choice=choices.getJSONObject(0),part=choice.optJSONObject("delta");
                            if(!choice.isNull("finish_reason"))complete=true;
                            piece=part==null||part.isNull("content")?"":part.optString("content","");
                        }else{
                            if(line.trim().isEmpty())continue;
                            JSONObject packet=new JSONObject(line);
                            if(packet.has("error"))throw new IOException(packet.getString("error"));
                            if(packet.has("text"))return new JSONObject().put("text",packet.getString("text"));
                            piece=packet.optString("delta","");
                        }
                        if(!piece.isEmpty()){text.append(piece);delta.accept(piece);}
                    }
                    if(!complete||text.toString().trim().isEmpty())throw new IOException("回答传输中断，请重试");
                    return new JSONObject().put("text",text.toString());
                }
                JSONObject response = new JSONObject(Canvas.read(in, 1024 * 1024));
                String answer = school ? response.getJSONArray("choices").getJSONObject(0)
                    .getJSONObject("message").getString("content") : response.getString("text");
                if (answer.trim().isEmpty()) throw new IOException("模型返回了空回复");
                return new JSONObject().put("text", answer);
            }
        } finally { c.disconnect(); }
    }

    static void progress(android.webkit.WebView view,JSONObject request,String chunk){
        String key=request.optString("requestId","");
        if(!key.matches("[a-zA-Z0-9-]{1,90}"))return;
        view.post(()->{if(view.isAttachedToWindow())view.evaluateJavascript("window.courseChatDelta?.("+JSONObject.quote(key)+","+JSONObject.quote(chunk)+")",null);});
    }

    private AiClient() {}
}
