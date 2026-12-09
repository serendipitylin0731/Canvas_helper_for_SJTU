"""Student-scoped Canvas and SJTU recording API calls for the browser and desktop."""
import http.cookiejar
from http.cookies import SimpleCookie, CookieError
import http.client
import ipaddress
import json
import mimetypes
import re
import secrets
import socket
import tempfile
import threading
import time
import urllib.error
import urllib.parse as url
import urllib.request as net
import zipfile
from html.parser import HTMLParser
from pathlib import Path

CANVAS = "https://oc.sjtu.edu.cn"
API = CANVAS + "/api/v1/"
VIDEO = "https://v.sjtu.edu.cn"
SERVICE = VIDEO + "/jy-application-resourcemanage/"
ASSETS = Path(__file__).resolve().parents[1] / "app/src/main/assets/office"
PDFJS = Path(__file__).resolve().parent / "vendor/pdfjs-5.4.624.zip"
MAX_UPLOAD = 250 * 1024 * 1024
OFFICE_POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self' blob:; frame-src blob:; frame-ancestors 'self'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'"
MAX_JSON = 32 * 1024 * 1024


class SchoolError(ValueError):
    pass


class RecordingAuthorizationExpired(SchoolError):
    pass


class NoRedirect(net.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def opener(jar=None):
    return net.build_opener(NoRedirect(), *([net.HTTPCookieProcessor(jar)] if jar is not None else []))


def identifier(value):
    if not re.fullmatch(r"[1-9]\d{0,18}", str(value)):
        raise SchoolError("无效的资源编号")
    return int(value)


def https_url(address, hosts=None):
    parsed = url.urlsplit(address)
    if parsed.scheme != "https" or parsed.username is not None or parsed.password is not None or parsed.port not in (None, 443) or not parsed.hostname:
        raise SchoolError("资源地址无效")
    if hosts is not None:
        if parsed.hostname not in hosts:
            raise SchoolError("资源地址不属于学校平台")
    elif parsed.hostname not in {"oc.sjtu.edu.cn", "s3.jcloud.sjtu.edu.cn", "live.sjtu.edu.cn", "v.sjtu.edu.cn"}:
        # Campus VPNs may route the fixed university storage origins to private addresses.
        # Every URL here originated in a validated Canvas file ticket or SJTU recording response.
        results = socket.getaddrinfo(parsed.hostname, 443, type=socket.SOCK_STREAM)
        if not results or any(not ipaddress.ip_address(row[4][0]).is_global for row in results):
            raise SchoolError("文件存储地址不可用")
    return parsed


def call_http(client, address, *, method="GET", body=None, headers=None, timeout=35):
    req = net.Request(address, data=body, method=method, headers=headers or {})
    try:
        return client.open(req, timeout=timeout)
    except urllib.error.HTTPError as exc:
        return exc
    except (OSError, http.client.HTTPException) as exc:
        raise SchoolError("连接学校服务失败，请检查网络后重试") from exc


def check(resp):
    if 200 <= resp.status < 300:
        return
    msg = {401: "登录已过期或密钥无效", 403: "当前账号无权访问，或作业已锁定", 404: "资源不存在或尚未发布", 429: "请求较多，请稍后刷新"}.get(resp.status, "学校服务器未完成请求")
    raise SchoolError(f"{msg}（HTTP {resp.status}）")


def limited(resp, limit):
    data = resp.read(limit + 1)
    if len(data) > limit:
        raise SchoolError("数据超过预览大小限制")
    return data


def read_json(resp):
    check(resp)
    try:
        raw = limited(resp, MAX_JSON).lstrip()
        return json.loads(raw.removeprefix(b"while(1);"))
    except (OSError, http.client.HTTPException) as exc:
        raise SchoolError("学校连接中断，请稍后重试") from exc
    except (UnicodeError, json.JSONDecodeError) as exc:
        raise SchoolError("学校未返回有效数据") from exc


def public_api_path(path):
    if not isinstance(path, str) or len(path) > 40000 or any(c in path for c in ("#", "\\", "\r", "\n")):
        raise SchoolError("无效的 Canvas 资源")
    raw = url.unquote(path.split("?")[0])
    if not re.fullmatch(r"(?:courses(?:/\d+/(?:assignments(?:/\d+)?|assignment_groups|tabs|files|folders|enrollments))?|folders/\d+/files|users/self/(?:todo|enrollments)|calendar_events|files/\d+)", raw):
        raise SchoolError("无效的 Canvas 资源")
    return path


class Canvas:
    def __init__(self, token="", *, cookie="", timeout=35):
        self.token = token
        self.cookie = cookie
        self._current_cookie = cookie
        self._auth_lock = threading.RLock()
        self.client = opener()
        self.timeout = timeout

    @property
    def credential(self):
        return self.cookie or self.token

    def headers(self, writing=False):
        if not self.cookie:
            return {"Authorization": "Bearer " + self.token} if self.token else {}
        headers = {"Cookie": self._current_cookie, "X-Requested-With": "XMLHttpRequest"}
        if writing:
            pairs = dict(v.strip().split("=",1) for v in headers["Cookie"].split(";") if "=" in v)
            csrf = url.unquote(pairs.get("_csrf_token", ""))
            if not csrf or not csrf.isascii() or any(ord(c)<32 or ord(c)>126 for c in csrf):
                raise SchoolError("Canvas 会话已更新，请重新登录 jAccount 后提交。")
            headers.update({"X-CSRF-Token":csrf, "Origin":CANVAS, "Referer":CANVAS + "/"})
        return headers

    def receive_session(self, sent, response):
        if not self.cookie or not sent.get("Cookie"):
            return
        with self._auth_lock:
            if sent["Cookie"] != self._current_cookie:
                return
            pairs = dict(v.strip().split("=",1) for v in self._current_cookie.split(";") if "=" in v)
            for raw in response.headers.get_all("Set-Cookie", []):
                parsed=SimpleCookie()
                try: parsed.load(raw)
                except CookieError: continue
                for key,m in parsed.items():
                    if key not in pairs and key not in ("_csrf_token","_normandy_session","_legacy_normandy_session","canvas_session"): continue
                    if m["domain"].lstrip(".").lower() not in ("","oc.sjtu.edu.cn") or m["path"] not in ("","/"): continue
                    if m["max-age"]=="0" or not m.value: pairs.pop(key,None)
                    else:pairs[key]=m.coded_value
            self._current_cookie="; ".join(f"{k}={v}" for k,v in pairs.items())

    def request(self, address, data=None):
        p = https_url(address, {"oc.sjtu.edu.cn"})
        if not p.path.startswith("/api/v1/") or ".." in url.unquote(p.path).split("/"):
            raise SchoolError("无效的 Canvas API 地址")
        headers = {**self.headers(data is not None), "Accept": "application/json"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        response = call_http(
            self.client, address, method="POST" if data is not None else "GET",
            body=json.dumps(data).encode() if data is not None else None,
            headers=headers, timeout=self.timeout,
        )
        self.receive_session(headers,response)
        return response

    def get(self, path, many=False):
        address = API + path
        if not many:
            with self.request(address) as resp:
                return read_json(resp)
        address += ("&" if "?" in path else "?") + "per_page=100"
        seen = set()
        rows = []
        while address not in seen and len(seen) < 1000:
            seen.add(address)
            with self.request(address) as resp:
                batch = read_json(resp)
                if not isinstance(batch, list):
                    raise SchoolError("列表数据格式异常")
                rows.extend(batch)
                following = re.search(r'<([^>]+)>\s*;\s*rel="next"', resp.headers.get("Link", ""))
                if not following:
                    return rows
                address = url.urljoin(address, following[1])
        raise SchoolError("Canvas 分页异常")

    def post(self, path, data):
        with self.request(API + path, data) as resp:
            return read_json(resp)

    def file(self, fid):
        meta = self.get("files/" + str(identifier(fid)))
        if meta.get("locked_for_user") or meta.get("hidden_for_user"):
            raise SchoolError("此文件当前已锁定")
        return meta

    def download(self, address, byte_range=None, authorize=True):
        for _ in range(8):
            p = https_url(address)
            headers = {}
            if p.hostname == "oc.sjtu.edu.cn" and authorize:
                headers.update(self.headers())
            if byte_range:
                if not re.fullmatch(r"bytes=(?:\d+-\d*|-\d+)", byte_range):
                    raise SchoolError("无效的文件范围")
                headers["Range"] = byte_range
            resp = call_http(self.client, address, headers=headers)
            if p.hostname=="oc.sjtu.edu.cn":self.receive_session(headers,resp)
            if resp.status in (301, 302, 303, 307, 308):
                with resp:
                    address = url.urljoin(address, resp.headers["Location"])
                continue
            try:
                check(resp)
                return resp
            except Exception:
                resp.close()
                raise
        raise SchoolError("下载重定向过多")

    def submit(self, course, assignment, files):
        prefix = f"courses/{identifier(course)}/assignments/{identifier(assignment)}"
        assignment_data = self.get(prefix + "?include[]=submission")
        if assignment_data.get("locked_for_user") or "online_upload" not in (assignment_data.get("submission_types") or []):
            raise SchoolError("该作业当前未开放文件提交")
        allowed = {str(x).lower().lstrip(".") for x in (assignment_data.get("allowed_extensions") or [])}
        if not files:
            raise SchoolError("请先选择文件")
        for entry in files:
            if allowed and Path(entry["name"]).suffix[1:].lower() not in allowed:
                raise SchoolError("作业不接受该文件格式：" + entry["name"])
        ids = []
        for entry in files:
            ticket = self.post(prefix + "/submissions/self/files", {k: entry[k] for k in ("name", "size", "content_type")})
            result = self.upload_entry(entry, ticket)
            if "confirm" in result:
                with self.download(result["confirm"]) as confirm:
                    fid = read_json(confirm)["id"]
            else:
                fid = result["id"]
            ids.append(identifier(fid))
        return self.post(prefix + "/submissions", {"submission": {"submission_type": "online_upload", "file_ids": ids}})

    def upload_entry(self, entry, ticket):
        target = ticket["upload_url"]
        https_url(target)
        boundary = "canvas-" + secrets.token_hex(16)
        def quoted(s):
            return str(s).replace("\r", "_").replace("\n", "_").replace('"', "_").replace("\\", "_")
        with tempfile.TemporaryFile() as payload:
            for k, v in ticket["upload_params"].items():
                payload.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{quoted(k)}"\r\n\r\n{v}\r\n'.encode())
            payload.write(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{quoted(entry["name"])}"\r\nContent-Type: {quoted(entry["content_type"])}\r\n\r\n'.encode())
            with open(entry["path"], "rb") as original:
                while chunk := original.read(64 * 1024):
                    payload.write(chunk)
            payload.write(f"\r\n--{boundary}--\r\n".encode())
            size = payload.tell()
            payload.seek(0)
            with call_http(self.client, target, method="POST", body=payload, headers={"Content-Type": "multipart/form-data; boundary=" + boundary, "Content-Length": str(size)}, timeout=120) as resp:
                location = resp.headers.get("Location")
                if location and resp.status in (201, 301, 302, 303, 307, 308):
                    return {"confirm": url.urljoin(target, location)}
                return {"id": identifier(read_json(resp)["id"])}


class LaunchForm(HTMLParser):
    def __init__(self, address):
        super().__init__()
        self.address = address
        self.action = None
        self.inputs = []
        self.active = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "form":
            self.active = False
            if not self.action and a.get("method", "").lower() == "post" and a.get("action"):
                try:
                    destination = url.urljoin(self.address, a["action"])
                    p = https_url(destination, {"v.sjtu.edu.cn"})
                except ValueError:
                    return
                if p.path.startswith("/jy-lti-adapter/"):
                    self.action = destination
                    self.active = True
        if self.active and tag == "input" and a.get("name"):
            self.inputs.append((a["name"], a.get("value", "")))

    def handle_endtag(self, tag):
        if tag == "form":
            self.active = False


class Recording:
    def __init__(self, canvas, course, tool):
        self.canvas = canvas
        if getattr(canvas,"cookie",""):
            launch = f"{CANVAS}/courses/{identifier(course)}/external_tools/{identifier(tool)}"
        else:
            launch = canvas.get(f"courses/{course}/external_tools/sessionless_launch?id={tool}&launch_type=course_navigation")["url"]
        self.client = opener(http.cookiejar.CookieJar())
        self.jwt = self.authorize(launch)
        self.teaching = (self.data("lms/launch-context").get("canvasRecord") or {}).get("teachingClassId")
        self.created = time.monotonic()
        self.visible = set()

    def authorize(self, address):
        https_url(address, {"oc.sjtu.edu.cn"})
        canvas_client = opener(http.cookiejar.CookieJar())
        body = None
        for _ in range(14):
            p = https_url(address, {"oc.sjtu.edu.cn", "v.sjtu.edu.cn", "jaccount.sjtu.edu.cn"})
            if p.hostname == "jaccount.sjtu.edu.cn" or (p.hostname == "oc.sjtu.edu.cn" and p.path.startswith("/login")):
                raise SchoolError("Canvas 录播入口需要重新登录 jAccount")
            if p.hostname == "v.sjtu.edu.cn" and p.fragment.startswith("/lms/launch?"):
                token = url.parse_qs(p.fragment.split("?", 1)[1]).get("jwt_token")
                if token:
                    return token[0]
            source = getattr(self, "canvas", None)
            on_canvas = p.hostname == "oc.sjtu.edu.cn"
            headers = {"Accept": "text/html, application/xhtml+xml"}
            if on_canvas and source and getattr(source, "cookie", ""):
                headers["Cookie"] = source.headers()["Cookie"]
            client = canvas_client if on_canvas else self.client
            with call_http(client, address, method="POST" if body is not None else "GET", body=body, headers=headers) as resp:
                if "Cookie" in headers:
                    source.receive_session(headers, resp)
                if resp.status in (301,302,303,307,308):
                    address = url.urljoin(address, resp.headers["Location"])
                    if resp.status not in (307, 308) or url.urlsplit(address).hostname != p.hostname:
                        body = None
                    continue
                if resp.status == 401 and on_canvas:
                    raise SchoolError("Canvas 录播入口需要重新登录 jAccount（HTTP 401）")
                if not 200 <= resp.status < 300:
                    stage = "Canvas 录播入口" if on_canvas else "录播平台授权"
                    raise SchoolError(f"{stage}请求失败（HTTP {resp.status}）")
                form = LaunchForm(address)
                form.feed(limited(resp, 1_000_000).decode("utf8", "replace"))
            if not form.action:
                break
            address = form.action
            body = url.urlencode(form.inputs).encode()
        raise SchoolError("学校未返回录播授权")

    def data(self, path):
        with call_http(self.client, SERVICE + path, headers={"jwt-token": self.jwt, "Accept": "application/json"}) as resp:
            if resp.status == 401:
                raise RecordingAuthorizationExpired("录播平台授权已过期，请刷新课堂视频（HTTP 401）")
            if not 200 <= resp.status < 300:
                raise SchoolError(f"录播平台查询失败（HTTP {resp.status}）")
            result = read_json(resp)
        if not result.get("ok") or not isinstance(result.get("data"), dict):
            raise SchoolError("录播资源未开放或授权已过期")
        return result["data"]

    def lessons(self):
        rows = []
        if not self.teaching:
            return rows
        seen = set()
        for page in range(1, 1001):
            query = url.urlencode({"teclIds": identifier(self.teaching), "page.pageIndex": page, "page.pageSize": 100, "page.orders[0].asc": "false", "page.orders[0].field": "courBeginTime", "schoolOpenStatusFlag": "false"})
            batch = self.data("v1/subject_vod_list_new?" + query)
            before = len(seen)
            for row in batch["records"]:
                key = identifier(row["id"])
                if key in seen:
                    continue
                seen.add(key)
                if int(row.get("vodDeleteStatus") or 0):
                    continue
                opened = tuple(int(row.get(k) or 0) for k in ("courVodOpen", "vodEnable", "vodDisplayStatus")) == (1, 1, 5)
                if opened:
                    self.visible.add(key)
                item = {k: row[k] for k in ("subjName", "courBeginTime", "courEndTime", "clroName", "letiNumber") if k in row}
                rows.append(dict(item, id=key, open=opened))
            if page >= int(batch["pageCount"]) or not batch["records"]:
                return rows
            if before == len(seen):
                break
        raise SchoolError("录播列表分页异常")

    def tracks(self, rid):
        if rid not in self.visible:
            raise SchoolError("该节录播尚未开放")
        data = self.data("v1/course_vod_urls_new?courseId=" + str(rid))
        tracks = []
        if int(data.get("courVodOpen") or 0) == 1:
            for view in data.get("courseVodViewList") or []:
                address = view.get("url", "")
                if not address.startswith("https://"):
                    continue
                number = int(view.get("viewNum") or 0)
                label = {1: "讲台／黑板", 5: "电脑画面"}.get(number, f"视角 {number or len(tracks)+1}")
                tracks.append({"url": address, "label": label, "number": number})
        if not tracks:
            raise SchoolError("暂无可播放的视频")
        return tracks, int(data.get("vodDownloadEnable") or 0) == 1


class SchoolSession:
    def __init__(self):
        self.lock = threading.RLock()
        self.reset()

    def reset(self):
        with self.lock:
            for f in getattr(self, "files", {}).values():
                Path(f["path"]).unlink(missing_ok=True)
            self.token = self.user = self.canvas_cookie = self.web_identity = ""
            self.web_tickets, self.web_recordings, self.web_media = {}, {}, {}
            self.canvas_client = None
            self.connected = False
            self.files, self.recordings, self.media, self.file_cache = {}, {}, {}, {}
            self.theme, self.remind = "system", False

    def close(self):
        self.reset()

    def state(self):
        return dict(user=self.user, connected=self.connected, hasSaved=bool(self.token or self.canvas_cookie), theme=self.theme, remind=self.remind)

    def canvas(self):
        if not (self.token or self.canvas_cookie) or not self.connected:
            raise SchoolError("请先连接 Canvas")
        if not self.canvas_cookie:
            return Canvas(self.token)
        with self.lock:
            if self.canvas_client is None or self.canvas_client.cookie!=self.canvas_cookie:
                self.canvas_client=Canvas(cookie=self.canvas_cookie)
            return self.canvas_client

    def file(self, canvas, fid):
        # One PDF or video can issue many Range requests. Keep its school ticket briefly.
        key = identifier(fid)
        now = time.monotonic()
        with self.lock:
            hit = self.file_cache.get(key)
            if (self.canvas_cookie or self.token) != canvas.credential:
                raise SchoolError("账号已切换")
            if hit and now < hit[0]:
                return hit[1]
        result = canvas.file(key)
        with self.lock:
            if (self.canvas_cookie or self.token) != canvas.credential:
                raise SchoolError("账号已切换")
            self.file_cache = {k:v for k,v in self.file_cache.items() if v[0] > now}
            if len(self.file_cache) >= 100:
                self.file_cache.pop(next(iter(self.file_cache)))
            self.file_cache[key] = (now + 60, result)
        return result

    def picked(self):
        return [{k:f[k] for k in ("key","name","size")} for f in self.files.values()]


def handle(handler, session, op, args):
    if op == "state":
        return session.state()
    if op == "logout":
        session.reset()
        return True
    if op == "theme":
        theme = args.get("value")
        if theme not in ("dark", "light", "system"):
            raise SchoolError("主题无效")
        session.theme = theme
        return session.state()
    if op == "remind":
        session.remind = bool(args.get("on"))
        return session.state()
    if op == "ready":
        return True
    canvas = session.canvas()
    if op == "api":
        return canvas.get(public_api_path(args.get("path")), args.get("list") is True)
    if op == "coursePage":
        course = identifier(args["course"])
        slug = args.get("slug")
        if not isinstance(slug, str) or not slug or len(slug)>500 or slug in (".","..") or any(c in slug for c in "/\\?#") or any(ord(c)<32 for c in slug):
            raise SchoolError("无效的课程页面")
        row = canvas.get(f"courses/{course}/pages/" + url.quote(slug,safe=""))
        return {"name":str(row.get("title") or "课程页面"),"html":str(row.get("body") or "")}
    if op == "file":
        fid = identifier(args["id"])
        info = session.file(canvas, fid)
        return {"id":fid, "name":info.get("display_name") or info.get("filename") or str(fid), "mime":info.get("content-type","application/octet-stream"), "size":info.get("size",0)}
    if op in ("recordings", "playRecording"):
        course, tool = (identifier(args[k]) for k in ("course","tool"))
        key = (course, tool)
        owner = canvas.credential
        recording = session.recordings.get(key)
        reuse = op == "playRecording" and recording and time.monotonic()-recording.created < 600

        def refresh_recording():
            loaded = Recording(canvas, course, tool)
            lessons = loaded.lessons()
            with session.lock:
                if (session.canvas_cookie or session.token) != owner:
                    raise SchoolError("账号已切换")
                session.recordings[key] = loaded
            return loaded, lessons

        if not reuse:
            recording, lessons = refresh_recording()
            if op == "recordings":
                return lessons
        rid = identifier(args["recording"])
        try:
            tracks, download = recording.tracks(rid)
        except RecordingAuthorizationExpired:
            if not reuse:
                raise
            recording, _ = refresh_recording()
            tracks, download = recording.tracks(rid)
        with session.lock:
            if (session.canvas_cookie or session.token) != owner:
                raise SchoolError("账号已切换")
            now = time.monotonic()
            session.media = {k:m for k,m in session.media.items() if m[3] > now}
            for track in tracks:
                key = secrets.token_urlsafe(24)
                session.media[key] = (track["url"], track["label"], download, now + 3 * 3600)
                track["url"] = "/api/media/" + key
        return {"tracks":tracks, "download":download}
    with session.lock:
        if op == "files":
            return session.picked()
        if op == "removeFile":
            item = session.files.pop(args.get("key"), None)
            if item:
                Path(item["path"]).unlink(missing_ok=True)
            return session.picked()
        if op == "submit":
            result = canvas.submit(args["course"],args["assignment"],list(session.files.values()))
            for f in session.files.values():
                Path(f["path"]).unlink(missing_ok=True)
            session.files.clear()
            return result
    raise SchoolError("不支持的操作")


def write_asset(h, data, kind, *, policy=None):
    h.send_response(200)
    h.send_header("Content-Type", kind)
    h.send_header("Content-Length", str(len(data)))
    h.send_header("X-Content-Type-Options", "nosniff")
    h.send_header("Cache-Control", "private, max-age=86400" if not policy else "no-store")
    if policy:
        h.send_header("Content-Security-Policy", policy)
    h.end_headers()
    if h.command != "HEAD":
        h.wfile.write(data)


def mime_for(name):
    return {".mjs":"text/javascript", ".wasm":"application/wasm", ".bcmap":"application/octet-stream"}.get(Path(name).suffix) or mimetypes.guess_type(name)[0] or "application/octet-stream"


def stream(h, resp, name, download=False):
    with resp:
        h.send_response(resp.status)
        # Untrusted course bytes must never become executable documents on the app origin.
        kind = resp.headers.get_content_type()
        allowed = kind.startswith(("audio/", "video/")) or kind in ("image/png","image/jpeg","image/webp","image/gif","image/avif","application/pdf")
        h.send_header("Content-Type", kind if allowed else "application/octet-stream")
        disposition = "attachment" if download or not allowed else "inline"
        h.send_header("Content-Disposition", disposition + "; filename*=UTF-8''" + url.quote(name, safe=""))
        h.send_header("Content-Security-Policy","sandbox; default-src 'none'; frame-ancestors 'self'")
        h.send_header("X-Content-Type-Options", "nosniff")
        h.send_header("Cache-Control", "no-store")
        for header in ("Content-Length","Content-Range","Accept-Ranges"):
            if resp.headers.get(header):
                h.send_header(header, resp.headers[header])
        h.end_headers()
        if h.command != "HEAD":
            try:
                while block := resp.read(64*1024):
                    h.wfile.write(block)
            except (BrokenPipeError, ConnectionResetError):
                pass


def pdf_asset(handler, entry):
    with zipfile.ZipFile(PDFJS) as archive:
        try:
            data = archive.read(entry)
        except KeyError:
            raise SchoolError("PDF 资源不存在") from None
    write_asset(handler, data, mime_for(entry))


def extra(h, session, method, path):
    path = url.urlsplit(path).path
    qs = url.parse_qs(url.urlsplit(h.path).query)
    if method in ("GET","HEAD") and path.startswith("/api/pdfjs/"):
        entry = path.removeprefix("/api/pdfjs/")
        pdf_asset(h, entry)
        return True
    office = re.fullmatch(r"/api/office/(\d+)/(.+)", path)
    file = re.fullmatch(r"/api/files/(\d+)", path)
    media = re.fullmatch(r"/api/media/([\w-]+)", path)
    upload = re.fullmatch(r"/api/uploads/([\w-]{12,80})", path)
    if method in ("GET","HEAD") and office and office[2] != "source":
        name = office[2]
        p = (ASSETS / name).resolve()
        if not p.is_relative_to(ASSETS.resolve()) or not p.is_file():
            raise SchoolError("未找到预览组件")
        write_asset(h,p.read_bytes(),mime_for(name),policy=OFFICE_POLICY)
        return True
    if method in ("GET","HEAD") and (office or file or media):
        canvas = session.canvas()
        download = qs.get("download") == ["1"]
        if media:
            value = session.media.get(media[1])
            if not value or value[3] <= time.monotonic():
                raise SchoolError("录播地址已过期，请重新打开")
            if download and not value[2]:
                raise SchoolError("学校未开放此录播下载")
            address, label = value[0], value[1] + ".mp4"
        else:
            info = session.file(canvas, (office or file)[1])
            address = info["url"]
            label = info.get("display_name") or "课程文件"
        stream(h, canvas.download(address,h.headers.get("Range"),authorize=not media),label,download)
        return True
    if method == "POST" and upload:
        session.canvas()
        name = qs.get("name",["附件"])[0].split("/")[-1].split("\\")[-1][:220]
        kind = h.headers.get("Content-Type","application/octet-stream").split(";")[0]
        size = int(h.headers.get("Content-Length", "-1"))
        if not 0 <= size <= MAX_UPLOAD:
            raise SchoolError("单个附件不能超过 250 MiB")
        with session.lock:
            if upload[1] in session.files or len(session.files) >= 32 or sum(f["size"] for f in session.files.values()) + size > MAX_UPLOAD:
                raise SchoolError("附件已存在或附件总大小超过限制")
            f = tempfile.NamedTemporaryFile(delete=False,prefix="canvas-helper-upload-")
            try:
                with f:
                    remaining = size
                    while remaining:
                        chunk = h.rfile.read(min(65536,remaining))
                        if not chunk:
                            raise SchoolError("上传中断，请重新选择文件")
                        f.write(chunk)
                        remaining -= len(chunk)
                session.files[upload[1]] = dict(key=upload[1],name=name or "附件",size=size,content_type=kind,path=f.name)
            except BaseException:
                Path(f.name).unlink(missing_ok=True)
                raise
        h.reply_json(200,session.picked())
        return True
    return False
