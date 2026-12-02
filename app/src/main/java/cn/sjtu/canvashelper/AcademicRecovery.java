package cn.sjtu.canvashelper;

import java.io.IOException;
import java.io.InterruptedIOException;
import java.net.HttpCookie;
import java.net.HttpURLConnection;
import java.net.URI;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.BiConsumer;
import java.util.function.BooleanSupplier;

/** Read-only SSO navigation and an isolated cookie jar for one foreground account. */
final class AcademicRecovery {
    private static final String IDP = "jaccount.sjtu.edu.cn";
    private final AcademicEntry.Cookies device;
    private final BooleanSupplier current;
    private final String userAgent;
    private final boolean freshPortal;
    private final long deadline = System.nanoTime() + 20_000_000_000L;
    private final Map<String,String> original = new LinkedHashMap<>();
    private final Map<String,Change> changes = new LinkedHashMap<>();

    AcademicRecovery(AcademicEntry.Cookies device, BooleanSupplier current, String userAgent) {
        this(device,current,userAgent,false);
    }

    AcademicRecovery(AcademicEntry.Cookies device, BooleanSupplier current, String userAgent, boolean freshPortal) {
        this.freshPortal = freshPortal;
        this.device = device;
        this.current = current;
        this.userAgent = userAgent;
    }

    private String original(String url) {
        if (!original.containsKey(url)) original.put(url, device.get(url));
        return original.get(url);
    }

    void guard() throws InterruptedIOException {
        if (!current.getAsBoolean() || Thread.currentThread().isInterrupted() || System.nanoTime() - deadline >= 0)
            throw new InterruptedIOException("教务自动登录已结束");
    }

    void configure(HttpURLConnection h) throws IOException {
        guard();
        int remaining = Math.max(1, (int) ((deadline - System.nanoTime()) / 1_000_000));
        h.setConnectTimeout(Math.min(4500, remaining));
        h.setReadTimeout(Math.min(6500, remaining));
        h.setInstanceFollowRedirects(false);
        h.setUseCaches(false);
        if (userAgent != null && !userAgent.isEmpty()) h.setRequestProperty("User-Agent", userAgent);
    }

    String header(String address) throws IOException {
        guard();
        String saved = original(address);
        URI target = URI.create(address);
        if (freshPortal && "i.sjtu.edu.cn".equalsIgnoreCase(target.getHost())) saved=null;
        if (changes.isEmpty()) return saved;
        List<Change> matching = new ArrayList<>();
        for (Change c : changes.values()) if (c.applies(target)) matching.add(c);
        matching.sort((a, b) -> Integer.compare(b.path.length(), a.path.length()));
        List<String> parts = new ArrayList<>();
        Set<String> replaced = new HashSet<>();
        for (Change c : matching) {
            replaced.add(c.value.getName());
            if (!c.value.hasExpired() && c.value.getMaxAge() != 0)
                parts.add(c.value.getName() + "=" + c.value.getValue());
        }
        if (saved != null) for (String raw : saved.split(";")) {
            String pair = raw.trim();
            int index = pair.indexOf('=');
            if (index > 0 && !replaced.contains(pair.substring(0, index))) parts.add(pair);
        }
        return String.join("; ", parts);
    }

    private static final class Change {
        final URI source;
        final String raw, path;
        final HttpCookie value;

        Change(URI source, String raw, HttpCookie value) {
            this.source = source;
            this.raw = raw;
            this.value = value;
            String p = value.getPath();
            String requestPath = source.getRawPath();
            int slash = requestPath.lastIndexOf('/');
            this.path = p != null && p.startsWith("/") ? p : slash <= 0 ? "/" : requestPath.substring(0, slash);
        }

        boolean applies(URI target) {
            String request = target.getRawPath();
            // The two school services each receive only cookies for their own origin and request path.
            return source.getHost().equalsIgnoreCase(target.getHost()) &&
                (request.equals(path) || request.startsWith(path.endsWith("/") ? path : path + "/"));
        }
    }

    void receive(String address, List<String> headers) throws IOException {
        guard();
        URI source = URI.create(address);
        for (String raw : headers) {
            try {
                for (HttpCookie c : HttpCookie.parse(raw)) {
                    String domain = c.getDomain();
                    if (domain != null) {
                        if (domain.startsWith(".")) domain = domain.substring(1);
                        if (!source.getHost().equalsIgnoreCase(domain) && !"sjtu.edu.cn".equalsIgnoreCase(domain)) continue;
                    }
                    Change change = new Change(source, raw, c);
                    changes.put(source.getHost() + "|" + domain + "|" + change.path + "|" + c.getName(), change);
                }
            } catch (IllegalArgumentException ignored) { /* Invalid Set-Cookie headers have no effect. */ }
        }
    }

    boolean trySso() throws IOException {
        return trySso(url -> (HttpURLConnection) url.openConnection());
    }

    boolean trySso(AcademicEntry.ConnectionFactory factory) throws IOException {
        if (empty(header("https://" + IDP + "/oauth2/authorize")) &&
                empty(header("https://" + IDP + "/jaccount/jalogin"))) return false;
        URI url = URI.create(AcademicEntry.ENTRY);
        Set<URI> visited = new HashSet<>();
        for (int hop = 0; hop < 8 && visited.add(url); hop++) {
            String address = url.toString();
            HttpURLConnection h = factory.open(url.toURL());
            try {
                configure(h);
                h.setRequestMethod("GET");
                h.setRequestProperty("Accept", "text/html,application/xhtml+xml");
                h.setRequestProperty("Cache-Control", "no-cache, no-store");
                String cookie = header(address);
                if (!empty(cookie)) h.setRequestProperty("Cookie", cookie);
                int code = h.getResponseCode();
                receive(address, AcademicEntry.readCookies(h));
                if (code == 200) {
                    // A form, consent screen or MFA challenge on the IdP ends the silent attempt.
                    // The caller still verifies any portal result with a protected timetable query.
                    return "i.sjtu.edu.cn".equalsIgnoreCase(url.getHost()) && !address.equals(AcademicEntry.ENTRY)
                        && !url.getPath().contains("login_slogin");
                }
                if (code != 301 && code != 302 && code != 303 && code != 307 && code != 308) return false;
                url = AcademicEntry.destination(url, h.getHeaderField("Location"), IDP.equalsIgnoreCase(url.getHost()));
                if ("i.sjtu.edu.cn".equalsIgnoreCase(url.getHost()) && url.getPath().contains("login_slogin")) return false;
            } finally {
                h.disconnect();
            }
        }
        return false;
    }

    /** Invoke only after a protected request succeeds. All comparisons precede the first write. */
    boolean commit(BiConsumer<String,String> save) {
        if (!current.getAsBoolean()) return false;
        for (Map.Entry<String,String> item : original.entrySet())
            if (!Objects.equals(item.getValue(), device.get(item.getKey()))) return false;
        if (!current.getAsBoolean()) return false;
        for (Change change : changes.values()) save.accept(change.source.toString(), change.raw);
        return true;
    }

    private static boolean empty(String s) { return s == null || s.isEmpty(); }
}
