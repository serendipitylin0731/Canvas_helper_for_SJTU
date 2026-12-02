"""Run the loopback web app and its private school sign-in window in one process."""

import contextlib
import os
import sys
import tempfile
import threading
import webbrowser
from concurrent.futures import Future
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
        self.attempt = None
        self.guard = threading.Lock()
        self.windows = threading.Lock()

    def owns(self, session):
        with self.guard:
            return bool(self.binding and self.binding.session is session and self.binding.verified)

    def pending(self, session):
        with self.guard:
            if not self.attempt or self.attempt[0] is not session or self.binding is not self.attempt[3]:
                return ""
            if self.binding.login.connecting():
                return "connecting"
            return "window" if self.attempt[1] else "checking"

    def focus(self, session):
        with self.guard:
            record = self.binding
            if not record or record.session is not session or not self.attempt or not self.attempt[1]:
                return False
        return record.login.focus()

    def forget(self, session, *, pending_only=False):
        with self.guard:
            if not self.binding or self.binding.session is not session:
                return
            if pending_only and (not self.attempt or self.attempt[3] is not self.binding):
                return
            result = self.attempt[2] if pending_only else None
            self.binding.revoke()
            self.binding = None
        if self.windows.acquire(blocking=False):
            self._release_window()
        if result:
            # Give the cancelled window time to close before enabling another attempt.
            with contextlib.suppress(Exception):
                result.result(timeout=2)

    def _release_window(self, *, sign_in=False):
        try:
            with self.guard:
                if sign_in:
                    self.attempt = None
                clear_cookies = self.binding is None
            if clear_cookies:
                self.control.clear_cookies()
        finally:
            self.windows.release()

    def link(self, session, interactive, *, wait_for_window=True):
        while True:
            with self.guard:
                pending = self.attempt
                record = self.binding
                same_browser = record is not None and record.session is session
                if pending and pending[0] is session:
                    if not interactive and not wait_for_window:
                        return False
                    _, was_interactive, result, record = pending
                    if interactive and record.cancelled.is_set():
                        raise ServiceError(409, "学校登录窗口正在关闭，请稍后重试。")
                elif not interactive and not (same_browser and record.verified):
                    return False
                elif self.windows.acquire(blocking=False):
                    try:
                        if not same_browser:
                            if record:
                                record.revoke()
                            record = self.binding = Binding(session)
                    except Exception:
                        self.windows.release()
                        raise
                    record.checking = True
                    record.generation += 1
                    result = Future()
                    self.attempt = (session, interactive, result, record)
                    break
                elif same_browser and record.verified:
                    # A separate teaching window can stay open while the web app
                    # resumes its already verified Canvas session.
                    return session.school.connected
                else:
                    raise ServiceError(409, "另一个浏览器正在进行学校登录，请回到发起登录的页面。")
            if interactive and was_interactive:
                self.focus(session)
            connected = result.result()
            if connected or was_interactive or not interactive or record.cancelled.is_set():
                return connected
            # An explicit click may follow an unsuccessful background check.
        try:
            connected = self._connect(session, record, interactive, clear_cookies=not same_browser)
        except Exception as error:
            result.set_exception(error)
            raise
        else:
            result.set_result(connected)
            return connected

    def _connect(self, session, record, interactive, *, clear_cookies):
        try:
            if clear_cookies:
                self.control.clear_cookies()
            if record.cancelled.is_set():
                return False
            # Stage the result so that a simultaneous logout cannot restore a cancelled identity.
            candidate = SimpleNamespace(school=school.SchoolSession(), personal=None)
            connected = False
            if session.school.canvas_cookie:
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
                    if interactive:
                        record.revoke()
                        self.binding = None
                    else:
                        with session.school.lock:
                            if session.school.canvas_cookie:
                                session.school.reset()
                                session.personal = None
                        record.verified = record.checking = False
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
                if self.binding is record:
                    record.revoke()
                    self.binding = None
            raise
        finally:
            self._release_window(sign_in=True)

    def academic(self, session, op, args):
        background = op == "campusEvents" or (op == "resumeAcademic" and args.get("round") == 2)
        opens_window = background or op in ("academicLogin", "campusConnect")
        if opens_window and not self.windows.acquire(timeout=15 if background else 0):
            raise ServiceError(409, "请先完成或关闭当前学校登录窗口。")
        try:
            with self.guard:
                record = self.binding
                if not record or not record.verified or record.session is not session:
                    raise ServiceError(401, "请先在本机窗口完成学校登录。")
                if record.checking:
                    raise ServiceError(409, "正在核对学校账号，请稍后同步。")
                generation = record.generation
            if op=="campusEvents":
                result = record.academic.handle(op,args,calendar_sso=True)
            else:
                result = record.academic.handle(op,args)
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


def serve(app, *, open_browser=False):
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
        address = f"http://127.0.0.1:{app.server_address[1]}/"
        notice = (f'<meta charset="utf-8"><meta name="color-scheme" content="light dark">'
                  f'<p>本机网页版已启动。关闭此窗口可退出。</p><p>{address}</p>')
        control = webview.create_window("Canvas Helper · 本机网页版", html=notice, hidden=not open_browser,
                                        focus=False, width=430, height=180, min_size=(320, 140), text_select=True)
        if open_browser:
            def close_school_windows():
                for window in list(webview.windows):
                    if window is not control:
                        window.destroy()
            control.events.closed += close_school_windows
        app.local_window = LocalWindow(control)
        started = threading.Event()

        def run_http():
            started.set()
            try:
                if open_browser:
                    threading.Thread(target=webbrowser.open, args=(address,), daemon=True).start()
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
