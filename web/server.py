"""Canvas Helper local web app and optional authenticated HTTPS reverse-proxy backend."""

import argparse
import contextlib
import hmac
import hashlib
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import secrets
import socket
import sys
import threading
import time
from urllib.parse import parse_qs, urlsplit

from . import ANDROID_VERSION, VERSION, school
from .oauth import CanvasOAuth
from . import browser_school
from .ai import Gateway, SCHOOL_API, ServiceError, config_values
from .file_response import send_ranged_file

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "app/src/main/assets"
WEB = ROOT / "web"
DOWNLOAD_FILES = {
    "download.css",
    "download.js",
    "mark.svg",
    "intro/hero.webp",
    "intro/hero-mobile.webp",
    "intro/overview-desktop.gif",
    "intro/overview-mobile.gif",
    "intro/demos.js",
    "intro/features.css",
    "intro/brand.woff2",
    "intro/DMSans-OFL.txt",
}
WEB_FILES = {
    "bridge.js",
    "window-frame.js",
    "preview.js",
    "preview.css",
    "school-export.js",
    "campus-export.js",
    "layout.css",
    "direct-school.js",
    "portal-connector.js",
    "notify-worker.js",
} | DOWNLOAD_FILES
MAX_BODY = 2 * 1024 * 1024
PUBLIC_SIGN_IN_PATHS = frozenset(
    "/api/device/" + op
    for op in ("state", "ready", "loginSSO", "resumeSSO", "logout")
)


def data_directory():
    if os.name == "nt":
        return Path(os.environ.get("LOCALAPPDATA", Path.home())) / "CanvasHelper"
    return (
        Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local/share"))
        / "canvas-helper/web"
    )


def pairing_code(directory):
    path = directory / "pairing"
    if not path.exists():
        tmp = directory / ("pairing-" + secrets.token_hex(8))
        try:
            with os.fdopen(
                os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w"
            ) as f:
                f.write(secrets.token_urlsafe(32))
            try:
                os.link(tmp, path)
            except FileExistsError:
                pass
        finally:
            tmp.unlink(missing_ok=True)
    return path.read_text().strip()


class Session:
    def __init__(self, app):
        self.app = app
        self.school = school.SchoolSession()
        self.personal = None
        self.oauth_flow = None
        self.refresh_token = ""
        self.oauth_expiry = 0
        self.sso_error = ""
        self.desktop_launched = False
        self.last_used = time.monotonic()
        self.lock = threading.RLock()

    def restore_desktop(self, app):
        self.desktop_launched = True
        app.desktop_store.write("canvas", "")  # Remove a personal Canvas key saved by an older version.
        key = app.desktop_store.read("ai")
        if key:
            self.personal = Gateway({"API_key": key}, app.directory)

    def clear_oauth(self):
        self.refresh_token = ""
        self.oauth_flow = None
        self.oauth_expiry = 0

    def close(self):
        if self.app.local_window:
            self.app.local_window.forget(self)
        closer = getattr(self.school, "close", None)
        if closer:
            closer()


class App(ThreadingHTTPServer):
    daemon_threads = True

    def server_bind(self):
        if os.name == "nt":
            self.allow_reuse_address = False
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def __init__(self, address, directory, settings, public="", desktop_store=None):
        self.directory = Path(directory)
        self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.ai = Gateway(settings, self.directory)
        self.token = settings.get("CANVAS_HELPER_PAIR_TOKEN") or pairing_code(
            self.directory
        )
        self.sessions = {}
        self.session_lock = threading.RLock()
        self.public = public.rstrip("/")
        self.downloads_only = False
        self.window_frame = None
        self.course_files = None
        self.desktop_store = desktop_store
        self.desktop_academic = None
        self.desktop_sso = None
        self.local_window = None
        self.auto_sso = True
        self.oauth_flows = {}
        self.clear_browser_cookies = None
        self.launch_code = secrets.token_urlsafe(32) if desktop_store else None
        super().__init__(address, Handler)
        self.oauth = CanvasOAuth(
            settings, self.public or f"http://127.0.0.1:{self.server_port}"
        )
        self.cookie_name = "canvas_helper_" + str(self.server_port)
        self.origins = (
            {self.public}
            if self.public
            else {
                f"http://127.0.0.1:{self.server_port}",
                f"http://localhost:{self.server_port}",
            }
        )

    def session(self, identifier):
        now = time.monotonic()
        with self.session_lock:
            for key in [
                k for k, s in self.sessions.items() if not s.desktop_launched and now - s.last_used > 12 * 3600
            ]:
                self.sessions.pop(key).close()
            if identifier in self.sessions:
                current = self.sessions[identifier]
                current.last_used = now
                return current, None
            if len(self.sessions) >= 256:
                raise ServiceError(503, "会话数量已满，请稍后重试。")
            identifier = secrets.token_urlsafe(32)
            current = self.sessions[identifier] = Session(self)
            return current, identifier

    def server_close(self):
        super().server_close()
        for session in list(self.sessions.values()):
            session.close()


def release_asset(version, suffix):
    return f"https://github.com/serendipitylin0731/Canvas_helper_for_SJTU/releases/download/v{version}/Canvas-Helper-{version}{suffix}"


WINDOWS_ASSET = release_asset(VERSION, "-Windows-x64.exe")
ANDROID_ASSET = release_asset(ANDROID_VERSION, ".apk")
CLIENT_DOWNLOADS = f"""<nav class="client-downloads" aria-label="客户端下载">
  <span>下载客户端</span>
  <a href="{ANDROID_ASSET}" referrerpolicy="no-referrer">Android <small>APK</small></a>
  <a href="{WINDOWS_ASSET}" referrerpolicy="no-referrer">Windows <small>x64</small></a>
</nav>"""


class Handler(BaseHTTPRequestHandler):
    server_version = "CanvasHelper"

    def log_message(self, fmt, *args):
        pass  # Requests may contain school-issued file links.

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        if getattr(self, "new_cookie", None):
            suffix = "; Secure" if self.server.public else ""
            site = "Lax" if self.server.oauth.configured else "Strict"
            self.send_header(
                "Set-Cookie",
                f"{self.server.cookie_name}={self.new_cookie}; Path=/; HttpOnly; SameSite={site}{suffix}",
            )
            self.new_cookie = None
        if hasattr(self, "flow_cookie"):
            name = self.server.cookie_name + "_flow"
            secure = "; Secure" if self.server.public else ""
            age = 300 if self.flow_cookie else 0
            self.send_header(
                "Set-Cookie",
                f"{name}={self.flow_cookie}; Max-Age={age}; Path=/auth/canvas/callback; HttpOnly; SameSite=Lax{secure}",
            )
        super().end_headers()

    def reply(self, status, body, mime):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        if getattr(self, "retry", 0):
            self.send_header("Retry-After", str(self.retry))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def reply_json(self, status, value):
        self.reply(
            status,
            json.dumps(value, ensure_ascii=False).encode(),
            "application/json; charset=utf-8",
        )

    def answer(self, gateway, args):
        if args.get("stream") is not True:
            self.reply_json(200, gateway.answer(args))
            return
        started=False
        def frame(value):
            nonlocal started
            if not started:
                self.send_response(200)
                self.send_header("Content-Type","application/x-ndjson; charset=utf-8")
                self.send_header("Connection","close")
                self.end_headers()
                self.close_connection=True
                started=True
            self.wfile.write(json.dumps(value,ensure_ascii=False).encode()+b"\n")
            self.wfile.flush()
        try:
            final=gateway.answer(args,lambda chunk:frame({"delta":chunk}))
            frame(final)
        except ServiceError as error:
            if not started: raise
            frame({"error":str(error)})

    def fetch_body(self, max_bytes=MAX_BODY):
        raw = self.headers.get("Content-Length", "")
        if (
            self.headers.get("Transfer-Encoding")
            or not raw.isascii()
            or not raw.isdigit()
        ):
            raise ServiceError(411, "请求需要有效的内容长度。")
        size = int(raw)
        if size > max_bytes:
            raise ServiceError(413, "文件或请求过大。")
        body = self.rfile.read(size)
        if len(body) != size:
            raise ServiceError(400, "请求内容不完整。")
        return body

    def read_json(self, max_bytes=MAX_BODY):
        if self.headers.get_content_type() != "application/json":
            raise ServiceError(415, "需要 JSON 格式。")
        value = json.loads(self.fetch_body(max_bytes))
        if not isinstance(value, dict):
            raise ServiceError(400, "请求格式有误。")
        return value

    def get_session(self):
        cookies = SimpleCookie()
        with contextlib.suppress(ValueError, TypeError):
            cookies.load(self.headers.get("Cookie", ""))
        c = cookies.get(self.server.cookie_name)
        session, self.new_cookie = self.server.session(c.value if c else "")
        self.session_id = self.new_cookie or (c.value if c else "")
        return session

    def static(self, path):
        if path.startswith("/web/") and path[5:] in WEB_FILES:
            target = WEB / path[5:]
        elif (
            path.startswith("/")
            and all(s and s not in (".", "..") for s in path[1:].split("/"))
            and "\\" not in path
            and "%" not in path
        ):
            target = ASSETS / path[1:]
        else:
            raise ServiceError(404, "页面不存在。")
        if not target.is_file():
            raise ServiceError(404, "文件不存在。")
        if target.suffix in (".gif", ".mp4"):
            with target.open("rb") as file:
                send_ranged_file(self, file, "image/gif" if target.suffix == ".gif" else "video/mp4")
            return
        if path == "/office/index.html":
            school.write_asset(self, target.read_bytes(), "text/html; charset=utf-8", policy=school.OFFICE_POLICY)
            return
        mime = {
            ".js": "text/javascript",
            ".mjs": "text/javascript",
            ".webp": "image/webp",
            ".woff2": "font/woff2",
        }.get(target.suffix) or mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        self.reply(200, target.read_bytes(), mime)

    def index(self, *, direct=False):
        page = (WEB / "index.html").read_text(encoding="utf-8")
        page = page.replace("<!-- client-downloads -->", "" if self.server.desktop_store else CLIENT_DOWNLOADS)
        if direct:
            page = page.replace("/web/portal-connector.js", "/web/direct-school.js")
            page = page.replace("connect-src 'self'", "connect-src 'self' blob: https://oc.sjtu.edu.cn https://i.sjtu.edu.cn https://calendar.sjtu.edu.cn https://s3.jcloud.sjtu.edu.cn")
        if self.server.desktop_store:
            page = page.replace(
                "</head>", '<meta name="canvas-desktop" content="1"></head>'
            )
        if self.server.window_frame:
            app_script = '<script defer src="/app.js"></script>'
            page = page.replace(app_script, '<script defer src="/web/window-frame.js"></script>' + app_script)
        self.reply(200, page.encode(), "text/html; charset=utf-8")

    def sso_state(self, session, state=None):
        app = self.server
        result = {
            **(session.school.state() if state is None else state),
            "supportsSSO": True,
            "platform": "desktop" if app.desktop_store else "web",
            "autoSSO": app.auto_sso,
            "oauthAvailable": app.oauth.configured,
            "hostedSSOUnavailable": bool(app.public and not app.oauth.configured),
            "localWindowSSO": app.local_window is not None,
        }
        if app.local_window:
            result["ssoPending"] = app.local_window.pending(session)
            if app.local_window.owns(session) and session.school.canvas_cookie:
                result["authMode"] = "localWindow"
        elif app.desktop_sso and app.desktop_sso.connecting():
            result["ssoPending"] = "connecting"
        return result

    def sso(self, session, interactive):
        app = self.server
        if app.desktop_store:
            if not app.auto_sso and not interactive:
                return self.sso_state(session)
            if app.desktop_sso:
                ok = app.desktop_sso.link(session, interactive)
                if ok:
                    return self.sso_state(session)
            session.school.connected = False
            if interactive:
                raise ServiceError(401, "未完成学校登录，可再次使用 jAccount 登录。")
            return self.sso_state(session)
        if app.local_window:
            if app.local_window.link(session, interactive, wait_for_window=False):
                return self.sso_state(session)
            if interactive:
                raise ServiceError(401, "学校登录窗口已关闭或认证未完成，请重新登录。")
            return self.sso_state(session)
        if interactive:
            with app.session_lock:
                self.flow_cookie, address = app.oauth.start(
                    session, app.public or "http://" + self.headers["Host"]
                )
                now = time.monotonic()
                app.oauth_flows = {
                    k: v
                    for k, v in app.oauth_flows.items()
                    if v[1] > now and v[0] != self.session_id
                }
                app.oauth_flows[self.flow_cookie] = (self.session_id, now + 300)
            return {"authUrl": address}
        if session.sso_error:
            error, session.sso_error = session.sso_error, ""
            raise ServiceError(401, error)
        if session.school.token:
            app.oauth.refresh(session)
            profile = school.Canvas(session.school.token).get("users/self/profile")
            if str(profile["id"]) == session.school.user:
                session.school.connected = True
        return self.sso_state(session)

    def oauth_callback(self):
        app = self.server
        params = parse_qs(urlsplit(self.path).query)
        nonce = params.get("state", [""])[0]
        incoming = SimpleCookie()
        incoming.load(self.headers.get("Cookie", ""))
        expected = incoming.get(app.cookie_name + "_flow")
        if not expected or not hmac.compare_digest(
            expected.value.encode(), nonce.encode()
        ):
            raise ServiceError(403, "请在发起授权的同一浏览器中完成登录。")
        with app.session_lock:
            flow = app.oauth_flows.pop(nonce, None)
            session = (
                app.sessions.get(flow[0])
                if flow and flow[1] > time.monotonic()
                else None
            )
        if not session:
            raise ServiceError(403, "登录请求已过期，请从首页重试。")
        self.flow_cookie = ""
        self.new_cookie = flow[0]
        with session.lock:
            try:
                app.oauth.finish(session, nonce, params.get("code", [""])[0])
                session.sso_error = ""
            except (ServiceError, school.SchoolError) as error:
                session.sso_error = str(error)
        self.send_response(303)
        self.send_header("Location", "/")
        self.end_headers()

    def dispatch(self):
        app = self.server
        path = urlsplit(self.path).path
        if self.headers.get("Host", "") not in {
            urlsplit(o).netloc for o in app.origins
        }:
            raise ServiceError(403, "无效的服务地址。")
        if app.downloads_only:
            if self.command in ("GET", "HEAD") and path in ("/", "/index.html"):
                page = (WEB / "download.html").read_text(encoding="utf-8")
                page = page.replace("{{windows}}", WINDOWS_ASSET).replace("{{windows-version}}", VERSION)
                page = page.replace("{{android}}", ANDROID_ASSET).replace("{{android-version}}", ANDROID_VERSION)
                self.reply(200, page.encode(), "text/html; charset=utf-8")
                return
            if self.command in ("GET", "HEAD") and path.startswith("/web/") and path[5:] in DOWNLOAD_FILES:
                self.static(path)
                return
            if not (self.command == "POST" and path == "/api/ai/chat" and self.headers.get("Authorization", "").startswith("Bearer ")):
                raise ServiceError(404, "此站点仅提供客户端下载。")
        if app.public and not app.oauth.configured and self.command in ("GET", "HEAD"):
            if path in ("/", "/index.html"):
                self.index(direct=True)
                return
            if path.startswith("/web/pdfjs/"):
                school.pdf_asset(self, path.removeprefix("/web/pdfjs/"))
                return
            if not path.startswith(("/api/", "/auth/")):
                self.static(path)
                return
        mobile = (
            path == "/api/ai/chat"
            and self.command == "POST"
            and self.headers.get("Authorization", "").startswith("Bearer ")
        )
        if mobile:
            credential = self.headers["Authorization"][7:]
            if not hmac.compare_digest(credential.encode(), app.token.encode()):
                raise ServiceError(401, "服务配对码不正确。")
            self.answer(app.ai,self.read_json(10*1024*1024))
            return
        if self.command == "POST":
            origin = self.headers.get("Origin")
            if (
                (origin and origin not in app.origins)
                or self.headers.get("X-Canvas-Helper") != "1"
                or self.headers.get("Sec-Fetch-Site") == "cross-site"
            ):
                raise ServiceError(403, "请从当前服务页面发起操作。")
        if (
            self.command == "GET"
            and path == "/auth/canvas/callback"
            and app.oauth.configured
        ):
            self.oauth_callback()
            return
        if path == "/_desktop/show" and self.command == "POST" and app.desktop_store and app.window_frame:
            app.window_frame.command("show")
            self.reply_json(200, {"shown":True})
            return
        session = self.get_session()
        if self.command in ("GET", "HEAD"):
            if path.startswith("/_desktop/") and app.desktop_store:
                with app.session_lock:
                    if not app.launch_code or not hmac.compare_digest(
                        path[10:], app.launch_code
                    ):
                        raise ServiceError(403, "桌面窗口已过期。")
                    app.launch_code = None
                    session.restore_desktop(app)
                self.send_response(303)
                self.send_header("Location", "/")
                self.end_headers()
                return
            if path in ("/", "/index.html"):
                if app.desktop_store and not session.desktop_launched:
                    raise ServiceError(403, "请从 Canvas Helper 桌面客户端打开。")
                self.index()
                return
            if not path.startswith("/api/"):
                self.static(path)
                return
        if app.desktop_store and not session.desktop_launched:
            raise ServiceError(401, "请从 Canvas Helper 桌面客户端打开。")
        if path.startswith("/api/local-courses/"):
            if not app.course_files or not session.desktop_launched:
                raise ServiceError(404, "此操作仅在 Windows 桌面版可用。")
            if not session.school.connected:
                raise ServiceError(401, "请先登录当前账号。")
            app.course_files.serve(self, path, session.school.user)
            return
        if app.public and not session.school.connected:
            if self.command != "POST" or path not in PUBLIC_SIGN_IN_PATHS:
                raise ServiceError(401, "请先登录 Canvas。")
        if session.refresh_token and not path.endswith(
            ("/logout", "/resumeSSO", "/loginSSO", "/webSSOBind")
        ):
            app.oauth.refresh(session)
        if path.startswith("/api/device/") and self.command == "POST":
            op = path.removeprefix("/api/device/")
            args = self.read_json(10*1024*1024 if op=="aiChat" else MAX_BODY)
            if op == "windowFrame" and app.window_frame and session.desktop_launched:
                result = app.window_frame.command(args.get("action"))
            elif op == "desktopPreferences" and app.window_frame and session.desktop_launched:
                prefs = app.window_frame.preferences
                if "name" in args:
                    try:
                        result = prefs.change(args["name"], args.get("value"))
                        if args["name"] == "rememberLogin":
                            app.desktop_store.remember_school(result["rememberLogin"])
                    except OSError as error:
                        raise ServiceError(500, "Windows 未能保存桌面设置。") from error
                else:
                    result = prefs.values()
            elif op in ("resumeSSO", "loginSSO"):
                result = self.sso(session, op == "loginSSO")
            elif app.local_window and op in ("focusLocalSSO", "cancelLocalSSO"):
                if op == "focusLocalSSO":
                    result = app.local_window.focus(session)
                else:
                    app.local_window.forget(session, pending_only=True)
                    result = self.sso_state(session)
            elif op.startswith("webSSO"):
                if app.desktop_store or app.public:
                    raise ServiceError(403, "浏览器扩展仅连接本机服务。")
                if op == "webSSOBind":
                    with session.lock:
                        previous = session.school.user or session.school.web_identity
                        if app.local_window:
                            app.local_window.forget(session)
                        result = browser_school.handle(self, session.school, op, args)
                        if previous and previous != result["user"]:
                            session.personal = None
                        session.clear_oauth()
                else:
                    result = browser_school.handle(self, session.school, op, args)
            elif op == "aiConfig" or op == "aiConfigure":
                if op == "aiConfigure":
                    url, token = args.get("url", ""), args.get("token", "")
                    if (
                        not isinstance(token, str)
                        or len(token) > 1024
                        or (token and url.rstrip("/") not in ("", SCHOOL_API))
                    ):
                        raise ServiceError(400, "个人密钥仅用于交大官方 AI 接口。")
                    session.personal = (
                        Gateway({"API_key": token}, app.directory)
                        if token.strip()
                        else None
                    )
                    if app.desktop_store:
                        app.desktop_store.write("ai", token.strip())
                result = {
                    "configured": bool(session.personal or app.ai.key),
                    "url": SCHOOL_API,
                    "local": True,
                    "editable": True,
                    "managed": bool(app.ai.key and not session.personal),
                    "desktop": bool(app.desktop_store),
                }
            elif op in (
                "campusEvents","campusConnect",
                "academicLogin",
                "academicSession",
                "resumeAcademic",
                "scores",
                "academicCourses",
                "lessons",
                "exams",
            ) and (app.desktop_academic or app.local_window):
                if op == "resumeAcademic" and not session.school.connected:
                    self.reply_json(200, None)
                    return
                if op in ("campusConnect","campusEvents","exams") and not session.school.connected:
                    raise ServiceError(401,"请先连接当前学生账号")
                if op=="campusEvents" and app.desktop_academic:
                    result = app.desktop_academic.handle(op,args,calendar_sso=bool(session.school.canvas_cookie))
                elif app.desktop_academic:
                    result = app.desktop_academic.handle(op, args)
                else:
                    result = app.local_window.academic(session, op, args)
            elif op == "aiSnapshot" and app.desktop_store and session.school.connected:
                result = app.capture_page()
            elif op == "aiChat":
                self.answer(session.personal or app.ai,args)
                return
            elif op == "logout":
                with session.lock:
                    if app.local_window:
                        app.local_window.forget(session)
                    result = school.handle(self, session.school, op, args)
                    session.personal = None
                    session.clear_oauth()
                    if app.desktop_sso:
                        app.desktop_sso.clear()
                    if app.desktop_store:
                        app.desktop_store.write("ai", "")
                        app.desktop_store.write("owner", "")
                        if app.desktop_academic:
                            app.desktop_academic.clear()
                        if app.clear_browser_cookies:
                            app.clear_browser_cookies()
                            self.new_cookie = self.session_id
            else:
                result = school.handle(self, session.school, op, args)
            if (
                isinstance(result, dict)
                and "connected" in result
                and "hasSaved" in result
            ):
                result = self.sso_state(session, result)
            self.reply_json(200, result)
            return
        if path == "/api/ai/chat" and self.command == "POST":
            self.answer(session.personal or app.ai,self.read_json(10*1024*1024))
            return
        if (
            not app.desktop_store
            and not app.public
            and (path == "/api/web-extension.zip" or session.school.web_identity)
            and browser_school.extra(self, session.school, self.command, path)
        ):
            return
        if not school.extra(self, session.school, self.command, path):
            raise ServiceError(404, "请求的资源不存在。")

    def do_GET(self):
        try:
            self.dispatch()
        except ServiceError as exc:
            self.retry = exc.retry
            self.reply_json(exc.status, {"error": str(exc)})
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        except school.SchoolError as exc:
            self.reply_json(getattr(exc, "status", 400), {"error": str(exc)})
        except (ValueError, UnicodeError, KeyError, TypeError):
            self.reply_json(400, {"error": "请求数据无效。"})
        except Exception:
            self.reply_json(502, {"error": "服务暂时不可用，请检查连接后重试。"})

    do_POST = do_GET
    do_HEAD = do_GET


def main(argv=None, *, native=False):
    from . import native_launcher

    parser = argparse.ArgumentParser(description="Canvas Helper 网页及课程 AI 服务")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--env-file", type=Path, default=Path(".env"))
    parser.add_argument("--data-dir", type=Path)
    parser.add_argument(
        "--public-origin", default="", help="托管网页版在 HTTPS 反向代理上的外部源"
    )
    parser.add_argument(
        "--show-pair-code", action="store_true", help="在自己的终端显示配对码并退出"
    )
    parser.add_argument("--downloads-only", action="store_true", help="HTTPS 站点仅显示客户端下载入口")
    args = parser.parse_args(argv)
    if args.downloads_only and not args.public_origin:
        parser.error("--downloads-only 需要 --public-origin")
    if args.public_origin:
        p = urlsplit(args.public_origin)
        if (
            p.scheme != "https"
            or not p.hostname
            or p.username
            or p.password
            or p.query
            or p.fragment
            or p.path not in ("", "/")
        ):
            parser.error("--public-origin 需要 HTTPS 源")
    settings = config_values(args.env_file)
    directory = args.data_dir or data_directory()
    if args.show_pair_code:
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        print(settings.get("CANVAS_HELPER_PAIR_TOKEN") or pairing_code(directory))
        return 0
    local_gui = not args.public_origin and not (
        settings.get("CANVAS_CLIENT_ID") and settings.get("CANVAS_CLIENT_SECRET")
    )
    if local_gui and not native and not getattr(sys, "frozen", False):
        binary = native_launcher.bundled_host(ROOT)
        if binary:
            directory.mkdir(parents=True, exist_ok=True, mode=0o700)
            if not settings.get("CANVAS_HELPER_PAIR_TOKEN"):
                pairing_code(directory)
            return native_launcher.launch_bundle(binary, args.port, args.env_file, directory)
    if native and os.name == "nt" and str(directory).lower().startswith(
        ("\\\\wsl.localhost\\", "\\\\wsl$\\")
    ):
        # Read the existing loopback pairing file. SQLite needs an NTFS data directory
        # because the Windows WSL file share does not provide SQLite's byte-range locks.
        if not settings.get("CANVAS_HELPER_PAIR_TOKEN"):
            settings["CANVAS_HELPER_PAIR_TOKEN"] = (directory / "pairing").read_text().strip()
        namespace = hashlib.sha256(str(directory).encode("utf-8")).hexdigest()[:24]
        directory = data_directory() / "web-wsl" / namespace
    with App(
        ("127.0.0.1", args.port), directory, settings, args.public_origin
    ) as server:
        server.downloads_only = args.downloads_only
        if sys.stdout is not None:
            print(
                f"Canvas Helper · {args.public_origin or 'http://127.0.0.1:' + str(server.server_port)}",
                flush=True,
            )
        if local_gui:
            from desktop import web_host

            if native or web_host.supported():
                web_host.serve(server)
                return 0
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
