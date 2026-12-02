"""Canvas Helper local web app and optional authenticated HTTPS reverse-proxy backend."""

import argparse
import contextlib
import hmac
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import secrets
import threading
import time
from urllib.parse import urlsplit

from . import school
from .ai import Gateway, SCHOOL_API, ServiceError, config_values

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "app/src/main/assets"
WEB = ROOT / "web"
WEB_FILES = {
    "bridge.js",
    "preview.js",
    "preview.css",
    "school-export.js",
    "pair.js",
    "layout.css",
    "portal-connector.js",
    "notify-worker.js",
    "mark.svg",
}
MAX_BODY = 2 * 1024 * 1024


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
        self.school = school.SchoolSession()
        self.personal = None
        self.authorized = not app.public and app.desktop_store is None
        self.last_used = time.monotonic()
        self.lock = threading.RLock()

    def restore_desktop(self, app):
        self.authorized = True
        self.school.token = app.desktop_store.read("canvas") or ""
        key = app.desktop_store.read("ai")
        if key:
            self.personal = Gateway({"API_key": key}, app.directory)

    def close(self):
        closer = getattr(self.school, "close", None)
        if closer:
            closer()


class App(ThreadingHTTPServer):
    daemon_threads = True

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
        self.desktop_store = desktop_store
        self.desktop_academic = None
        self.clear_browser_cookies = None
        self.launch_code = secrets.token_urlsafe(32) if desktop_store else None
        super().__init__(address, Handler)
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
                k for k, s in self.sessions.items() if now - s.last_used > 12 * 3600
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


PAIR_PAGE = """<!doctype html><html lang="zh-CN"><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1">
<title>连接 Canvas Helper</title><link rel="stylesheet" href="/style.css"><main><h1>连接 Canvas Helper</h1>
<form class="login-card"><label for="pair">服务配对码</label><input type="password" class="field" required id="pair" autocomplete="off">
<button class="btn primary" type="submit">连接</button><p role="status"></p></form></main><script src="/web/pair.js"></script></html>"""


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
            self.send_header(
                "Set-Cookie",
                f"{self.server.cookie_name}={self.new_cookie}; Path=/; HttpOnly; SameSite=Strict{suffix}",
            )
            self.new_cookie = None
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

    def read_json(self):
        if self.headers.get_content_type() != "application/json":
            raise ServiceError(415, "需要 JSON 格式。")
        value = json.loads(self.fetch_body())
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
        mime = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if target.suffix in (".js", ".mjs"):
            mime = "text/javascript"
        self.reply(200, target.read_bytes(), mime)

    def index(self, session):
        if not session.authorized:
            self.reply(200, PAIR_PAGE.encode(), "text/html; charset=utf-8")
            return
        page = (ASSETS / "index.html").read_text(encoding="utf-8")
        page = page.replace(
            "img-src 'self' data:", "img-src 'self' data: blob:"
        ).replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'")
        page = page.replace("frame-src 'none'", "frame-src 'self' blob:").replace(
            "object-src 'none'",
            "object-src 'none'; connect-src 'self'; media-src 'self' blob:; font-src 'self' blob: data:; worker-src 'self' blob:",
        )
        page = page.replace("</head>", '<meta name="canvas-web" content="1"></head>')
        if self.server.desktop_store:
            page = page.replace(
                "</head>", '<meta name="canvas-desktop" content="1"></head>'
            )
        page = page.replace(
            "</head>",
            '<link rel="icon" href="/web/mark.svg"><link rel="stylesheet" href="/web/layout.css"><link rel="stylesheet" href="/web/preview.css"></head>',
        )
        page = page.replace(
            '<script defer src="model.js">',
            '<script defer src="/web/portal-connector.js"></script><script defer src="/web/bridge.js"></script><script defer src="/web/preview.js"></script><script defer src="model.js">',
        )
        self.reply(200, page.encode(), "text/html; charset=utf-8")

    def dispatch(self):
        app = self.server
        path = urlsplit(self.path).path
        if self.headers.get("Host", "") not in {
            urlsplit(o).netloc for o in app.origins
        }:
            raise ServiceError(403, "无效的服务地址。")
        mobile = (
            path == "/api/ai/chat"
            and self.command == "POST"
            and self.headers.get("Authorization", "").startswith("Bearer ")
        )
        if mobile:
            credential = self.headers["Authorization"][7:]
            if not hmac.compare_digest(credential.encode(), app.token.encode()):
                raise ServiceError(401, "服务配对码不正确。")
            self.reply_json(200, app.ai.answer(self.read_json()))
            return
        if self.command == "POST":
            origin = self.headers.get("Origin")
            if (
                (origin and origin not in app.origins)
                or self.headers.get("X-Canvas-Helper") != "1"
                or self.headers.get("Sec-Fetch-Site") == "cross-site"
            ):
                raise ServiceError(403, "请从当前服务页面发起操作。")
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
                self.index(session)
                return
            if not path.startswith("/api/"):
                self.static(path)
                return
        if path == "/api/pair" and self.command == "POST" and not app.desktop_store:
            provided = self.read_json().get("token", "")
            if not isinstance(provided, str) or not hmac.compare_digest(
                provided.encode(), app.token.encode()
            ):
                raise ServiceError(401, "配对码不正确。")
            session.authorized = True
            self.reply_json(200, True)
            return
        if not session.authorized:
            raise ServiceError(401, "请先打开首页并连接此服务。")
        if path.startswith("/api/device/") and self.command == "POST":
            op = path.removeprefix("/api/device/")
            args = self.read_json()
            if op == "aiConfig" or op == "aiConfigure":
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
            elif app.desktop_academic and op in (
                "academicLogin",
                "academicSession",
                "resumeAcademic",
                "scores",
                "lessons",
            ):
                result = app.desktop_academic.handle(op, args)
            elif op == "aiChat":
                result = (session.personal or app.ai).answer(args)
            else:
                if op in ("login", "logout", "resumeLogin"):
                    with session.lock:
                        result = school.handle(self, session.school, op, args)
                        if op == "logout":
                            session.personal = None
                            if app.desktop_store:
                                app.desktop_store.write("ai", "")
                        if app.desktop_store and op in ("login", "logout"):
                            app.desktop_store.write(
                                "canvas", session.school.token or ""
                            )
                            if op == "logout":
                                if app.desktop_academic:
                                    app.desktop_academic.clear()
                                if app.clear_browser_cookies:
                                    app.clear_browser_cookies()
                                    self.new_cookie = self.session_id
                else:
                    result = school.handle(self, session.school, op, args)
            self.reply_json(200, result)
            return
        if path == "/api/ai/chat" and self.command == "POST":
            self.reply_json(200, (session.personal or app.ai).answer(self.read_json()))
            return
        if not school.extra(self, session.school, self.command, path):
            raise ServiceError(404, "请求的资源不存在。")

    def do_GET(self):
        try:
            self.dispatch()
        except ServiceError as exc:
            self.retry = exc.retry
            self.reply_json(exc.status, {"error": str(exc)})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except school.SchoolError as exc:
            self.reply_json(getattr(exc, "status", 400), {"error": str(exc)})
        except (ValueError, UnicodeError, KeyError, TypeError):
            self.reply_json(400, {"error": "请求数据无效。"})
        except Exception:
            self.reply_json(502, {"error": "服务暂时不可用，请检查连接后重试。"})

    do_POST = do_GET
    do_HEAD = do_GET


def main():
    parser = argparse.ArgumentParser(description="Canvas Helper 网页及课程 AI 服务")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--env-file", type=Path, default=Path(".env"))
    parser.add_argument("--data-dir", type=Path, default=data_directory())
    parser.add_argument(
        "--public-origin", default="", help="HTTPS 反向代理的外部源，启用浏览器配对"
    )
    parser.add_argument(
        "--show-pair-code", action="store_true", help="在自己的终端显示配对码并退出"
    )
    args = parser.parse_args()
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
    if args.show_pair_code:
        args.data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        print(settings.get("CANVAS_HELPER_PAIR_TOKEN") or pairing_code(args.data_dir))
        return
    with App(
        ("127.0.0.1", args.port), args.data_dir, settings, args.public_origin
    ) as server:
        print(
            f"Canvas Helper · {args.public_origin or 'http://127.0.0.1:' + str(server.server_port)}",
            flush=True,
        )
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
