"""Run the loopback web app and its private school sign-in window in one process."""

import os
import sys
import tempfile
import threading
from importlib.util import find_spec
from types import SimpleNamespace

from web import school
from web.ai import ServiceError
from .academic import Academic
from .sso import Login


class MemoryStore(dict):
    def read(self, key):
        return self.get(key, "")

    def write(self, key, value):
        if value:
            self[key] = value
        else:
            self.pop(key, None)


class Binding:
    def __init__(self, session):
        self.session = session
        self.verified = False
        self.checking = False
        self.generation = 0
        self.cancelled = threading.Event()
        self.academic = Academic(MemoryStore(), cancelled=self.cancelled)
        self.login = Login(self.academic)

    def revoke(self):
        self.cancelled.set()
        self.login.clear()
        self.academic.clear()
        self.academic.store.clear()
        # The HTTP session may already have switched to OAuth, PAT or the extension.
        with self.session.school.lock:
            if self.verified and self.session.school.canvas_cookie:
                self.session.school.reset()
                self.session.personal = None
        self.verified = False


class LocalWindow:
    def __init__(self, control):
        self.control = control
        self.binding = None
        self.guard = threading.Lock()
        self.windows = threading.Lock()

    def owns(self, session):
        with self.guard:
            return bool(self.binding and self.binding.session is session and self.binding.verified)

    def forget(self, session):
        with self.guard:
            if not self.binding or self.binding.session is not session:
                return
            self.binding.revoke()
            self.binding = None
        if self.windows.acquire(blocking=False):
            self._release_window()

    def _release_window(self):
        try:
            with self.guard:
                if self.binding is None:
                    self.control.clear_cookies()
        finally:
            self.windows.release()

    def link(self, session, interactive):
        if not interactive and not self.owns(session):
            return False
        if not self.windows.acquire(blocking=False):
            if not interactive:
                return self.owns(session) and session.school.connected
            raise ServiceError(409, "另一个学校登录窗口正在使用，请先完成或关闭它。")
        record = None
        try:
            with self.guard:
                record = self.binding
                if record is None or record.session is not session:
                    if not interactive:
                        return False
                    if record:
                        record.revoke()
                    self.binding = None
                    self.control.clear_cookies()
                    record = self.binding = Binding(session)
                record.checking = True
                record.generation += 1
            # Stage the result so that a simultaneous logout cannot restore a cancelled identity.
            candidate = SimpleNamespace(school=school.SchoolSession(), personal=None)
            connected = False
            if not interactive and session.school.canvas_cookie:
                cookie = session.school.canvas_cookie
                try:
                    profile = school.Canvas(cookie=cookie, timeout=6).get("users/self/profile")
                    if str(profile["id"]) == session.school.user:
                        candidate.school.user, candidate.school.canvas_cookie = session.school.user, cookie
                        connected = True
                except (school.SchoolError, KeyError):
                    pass
            if not connected:
                connected = record.login.link(candidate, interactive, cancelled=record.cancelled)
            with session.lock, self.guard:
                if self.binding is not record:
                    return False
                if not connected:
                    record.revoke()
                    self.binding = None
                    return False
                with session.school.lock:
                    previous = session.school.user or session.school.web_identity
                    if previous and previous != candidate.school.user:
                        session.personal = None
                    if session.school.user != candidate.school.user or not session.school.canvas_cookie:
                        session.school.reset()
                    session.school.user = candidate.school.user
                    session.school.canvas_cookie = candidate.school.canvas_cookie
                    session.school.connected = True
                session.clear_oauth()
                record.verified = True
                record.checking = False
                return True
        except Exception:
            with self.guard:
                if record and self.binding is record:
                    record.revoke()
                    self.binding = None
            raise
        finally:
            self._release_window()

    def academic(self, session, op, args):
        opens_window = op == "academicLogin"
        if opens_window and not self.windows.acquire(blocking=False):
            raise ServiceError(409, "请先完成或关闭当前学校登录窗口。")
        try:
            with self.guard:
                record = self.binding
                if not record or not record.verified or record.session is not session:
                    raise ServiceError(401, "请先在本机窗口完成学校登录。")
                if record.checking:
                    raise ServiceError(409, "正在核对学校账号，请稍后同步。")
                generation = record.generation
            result = record.academic.handle(op, args)
            with self.guard:
                if self.binding is not record or not record.verified or record.generation != generation:
                    raise ServiceError(401, "学校账号已更改，请重新登录。")
            return result
        finally:
            if opens_window:
                self._release_window()


def supported():
    if find_spec("webview") is None:
        return False
    if sys.platform == "win32":
        return True
    if not sys.platform.startswith("linux") or not (os.getenv("DISPLAY") or os.getenv("WAYLAND_DISPLAY")):
        return False
    try:
        from webview.platforms import gtk
        return gtk.webkit_ver >= (2, 16, 0)
    except (ImportError, ValueError):
        return False


def serve(app):
    """Run on the GUI main thread. The HTTP server starts once the controller is ready."""
    if app.public or app.server_address[0] != "127.0.0.1":
        raise ValueError("本机学校登录窗口仅用于回环地址上的网页服务。")
    if not supported():
        raise RuntimeError("此环境缺少可用的本机学校登录窗口。")

    import webview

    # WebView2's private_mode clears cookies on *every* new window. Share a fresh,
    # process-specific directory instead. GTK can keep each login in an ephemeral context.
    windows = sys.platform == "win32"
    with tempfile.TemporaryDirectory(prefix="canvas-helper-web-", ignore_cleanup_errors=True) as profile:
        webview.settings["ALLOW_FILE_URLS"] = False
        control = webview.create_window("Canvas Helper", html="<html></html>", hidden=True, focus=False)
        app.local_window = LocalWindow(control)
        started = threading.Event()

        def run_http():
            started.set()
            try:
                app.serve_forever()
            finally:
                control.destroy()

        try:
            webview.start(run_http, gui="edgechromium" if windows else "gtk",
                          private_mode=not windows, storage_path=profile)
        finally:
            if started.is_set():
                app.shutdown()
            app.local_window = None
