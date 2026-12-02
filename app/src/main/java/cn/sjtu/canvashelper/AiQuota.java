package cn.sjtu.canvashelper;

import java.io.IOException;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayDeque;

/** The school's request quota is shared across the main WebView and all open previews. */
final class AiQuota {
    private final ArrayDeque<Long> sent = new ArrayDeque<>();
    private long retryAt;

    synchronized void reserve(long now) throws IOException {
        while (!sent.isEmpty() && sent.peekFirst() <= now - 60_000L) sent.removeFirst();
        long next = sent.size() < 20 ? retryAt : Math.max(retryAt, sent.peekFirst() + 60_000L);
        if (next > now) throw new IOException("AI 调用频率已达上限，请在 " + ((next - now + 999) / 1000) + " 秒后重试");
        sent.addLast(now);
    }

    synchronized long throttled(String header, long now, long wallTime) {
        long seconds = 60;
        if (header != null) {
            try {
                seconds = Long.parseLong(header.trim());
            } catch (NumberFormatException ignored) {
                try {
                    long epoch = ZonedDateTime.parse(header.trim(), DateTimeFormatter.RFC_1123_DATE_TIME).toInstant().toEpochMilli();
                    seconds = (epoch - wallTime + 999) / 1000;
                } catch (RuntimeException badDate) { /* Retain the one-minute fallback. */ }
            }
        }
        seconds = Math.max(1, Math.min(86_400L, seconds));
        retryAt = Math.max(retryAt, now + seconds * 1000);
        return (retryAt - now + 999) / 1000;
    }
}
