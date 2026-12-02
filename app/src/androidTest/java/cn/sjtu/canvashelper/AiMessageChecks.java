package cn.sjtu.canvashelper;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;

public final class AiMessageChecks {
    public static void main(String[] args) throws Exception { run(); }

    static void run() throws Exception {
        JSONObject question = new JSONObject().put("role", "user").put("content", "什么是熵？");
        JSONObject input = new JSONObject().put("model", "deepseek-chat").put("messages", new JSONArray().put(question));
        JSONArray plain = AiMessage.direct(input).getJSONArray("messages");
        check(plain.length() == 2 && plain.getJSONObject(1).getString("content").equals("什么是熵？"));
        JSONObject page = new JSONObject().put("title", "第 3 张").put("text", "本页是热力学的课件");
        input.put("model", "deepseek-reasoner").put("context", page);
        check(AiMessage.direct(input).getJSONArray("messages").getJSONObject(1).getString("content").contains("热力学"));
        page.put("image", "data:image/jpeg;base64,/9j/");
        String extracted = AiMessage.direct(input).getJSONArray("messages").getJSONObject(1).getString("content");
        check(extracted.contains("热力学") && !extracted.contains("base64"));
        page.put("text", "");
        try {
            AiMessage.direct(input);
            throw new AssertionError("A vision-only page was sent to a text model");
        } catch (IOException expected) { check(expected.getMessage().contains("Qwen")); }
        input.put("model", "qwen");
        JSONArray parts = AiMessage.direct(input).getJSONArray("messages").getJSONObject(1).getJSONArray("content");
        check(parts.length() == 2 && parts.getJSONObject(1).getJSONObject("image_url").getString("url").equals(page.getString("image")));
        page.put("image", "https://host.example/private");
        try { AiMessage.direct(input); throw new AssertionError("Remote image URL accepted"); }
        catch (IOException expected) { check(expected.getMessage().contains("图片")); }
    }

    private static void check(boolean ok) { if (!ok) throw new AssertionError("Unexpected AI request body"); }
}
