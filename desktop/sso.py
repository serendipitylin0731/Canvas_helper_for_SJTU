"""Complete official redirects inside this app's persistent WebView2 profile."""

import sys
import threading
import time
from concurrent.futures import Future, TimeoutError as FutureTimeout
from urllib.parse import urlsplit

from web import school
from web.ai import ServiceError
from . import academic

CANVAS_ENTRY = school.CANVAS + "/login/openid_connect"
TEACHING_ENTRY = academic.SITE + "/jaccountlogin"


def present_login(window):
    """Keep a browser-launched Windows form visible until it receives foreground input."""
    if sys.platform != "win32":
        window.on_top = True
        try:
            window.restore()
            window.show()
        finally:
            window.on_top = False
        return

    from ctypes import windll, wintypes
    from System import Action
    from System.Windows.Forms import FormWindowState

    form = window.native
    foreground = windll.user32.GetForegroundWindow
    foreground.restype = wintypes.HWND

    def release_if_active(sender, _event):
        if foreground() == sender.Handle.ToInt64():
            sender.TopMost = False

    def present():
        if not getattr(window, "_login_activation_handler", None):
            window._login_activation_handler = release_if_active
            form.Activated += release_if_active
        form.TopMost = True
        if form.WindowState == FormWindowState.Minimized:
            form.WindowState = FormWindowState.Normal
        form.Show()
        form.Activate()
        # Windows can deny keyboard focus to a window launched by a browser's HTTP request.
        # Keep it above the browser in that case; the student's first activation releases it.
        release_if_active(form, None)

    form.Invoke(Action(present))


def host(url):
    try:
        parts = urlsplit(url or "")
        return (
            parts.hostname
            if parts.scheme == "https"
            and not parts.username
            and parts.port in (443, None)
            else None
        )
    except ValueError:
        return None


def scoped_cookie(window, domain):
    # get_cookies belongs to this embedded window. Examine only cookies for the
    # connected application, never the identity provider or the default browser.
    if host(window.get_current_url()) != domain:
        return ""
    values = {}
    for jar in window.get_cookies():
        for name, morsel in jar.items():
            if morsel["domain"].lstrip(".").lower() != domain:
                continue
            if not name or any(ord(c) < 33 or ord(c) > 126 or c in ";,=" for c in name):
                continue
            value = morsel.coded_value
            if any(ord(c) < 32 or ord(c) > 126 or c == ";" for c in value):
                continue
            values[name] = value
    return "; ".join(f"{k}={v}" for k, v in values.items())


def student_numbers(profile):
    return {
        str(profile.get(k, "")).strip()
        for k in ("login_id", "sis_user_id", "integration_id")
        if str(profile.get(k, "")).isdigit() and len(str(profile.get(k, ""))) >= 6
    }


def teaching_profile(cookie, timeout):
    # A server sending partial chunks can stay inside a socket read timeout.
    # Only the sign-in thread may commit a verified account or its teaching session.
    result = Future()

    def fetch():
        try:
            year, part = academic.term()
            record = academic.query(
                cookie, False, {"xnm": year, "xqm": part, "kzlx": "ck"}, timeout=timeout
            )
            result.set_result(record)
        except Exception as err:
            result.set_exception(err)

    threading.Thread(target=fetch, daemon=True, name="teaching-sign-in-check").start()
    return result.result(timeout=timeout)


class Login:
    def __init__(self, academic_service):
        self.academic = academic_service
        self.guard = threading.Lock()
        self.serial = 0
        self.active_window = None
        self.finishing = False

    def connecting(self):
        with self.guard:
            return self.finishing

    def focus(self):
        with self.guard:
            window = self.active_window
            if not window or self.finishing:
                return False
            present_login(window)
            return True

    def clear(self):
        with self.guard:
            self.serial += 1

    def link(self, session, interactive, *, cancelled=None):
        import webview

        with self.guard:
            if cancelled is not None and cancelled.is_set():
                return False
            self.serial += 1
            serial = self.serial
        # A normal Canvas session can be reused even while the IdP is offline.
        window = webview.create_window(
            "交大统一身份认证 · Canvas 与教务",
            CANVAS_ENTRY if interactive else school.CANVAS + "/",
            width=900,
            height=740,
            hidden=not interactive,
            focus=interactive,
            on_top=interactive,
        )
        closed = threading.Event()
        window.events.closed += closed.set
        started = time.monotonic()
        deadline = started + (300 if interactive else 12)
        target = "oc.sjtu.edu.cn"
        sent_to_idp = interactive
        previous = None
        last_try = 0
        profile = None
        cookie = ""
        teaching_cookie = ""
        visible = interactive
        visited_identity = False

        def set_visible(show):
            nonlocal visible
            if visible == show:
                return
            visible = show
            with self.guard:
                if self.active_window is not window:
                    return
                self.finishing = not show
                if show:
                    present_login(window)
                else:
                    window.hide()

        try:
            if interactive:
                with self.guard:
                    if serial != self.serial:
                        return False
                    self.active_window = window
                    present_login(window)
            while not closed.wait(0.25) and time.monotonic() < deadline:
                with self.guard:
                    if serial != self.serial:
                        return False
                now = time.monotonic()
                try:
                    location = window.get_current_url()
                except Exception:
                    if closed.is_set():
                        break
                    raise
                origin = host(location)
                path = urlsplit(location or "").path
                if origin == "jaccount.sjtu.edu.cn":
                    visited_identity = True
                    # A fresh school challenge still requires the user's attention.
                    if interactive and path.rstrip("/") == "/jaccount/jalogin":
                        set_visible(True)
                if (
                    origin == "jaccount.sjtu.edu.cn"
                    and not interactive
                    and now - started >= 5
                ):
                    break
                if origin != target:
                    continue
                if interactive and visited_identity and not path.startswith("/login"):
                    set_visible(False)
                observed = scoped_cookie(window, target)
                if observed and (observed != previous or now - last_try > 6):
                    previous, last_try = observed, now
                    try:
                        remaining = deadline - time.monotonic()
                        if remaining <= 0:
                            break
                        if target == "oc.sjtu.edu.cn":
                            item = school.Canvas(cookie=observed, timeout=min(6, remaining)).get(
                                "users/self/profile"
                            )
                            school.identifier(item["id"])
                            profile, cookie = item, observed
                            if interactive:
                                set_visible(False)
                            target = "i.sjtu.edu.cn"
                            deadline = min(deadline, time.monotonic() + (18 if interactive else 6))
                            previous = None
                            window.load_url(TEACHING_ENTRY)
                            continue
                        raw = teaching_profile(observed, remaining)
                        academic.verify_student(raw, student_numbers(profile or {}))
                        teaching_cookie = observed
                        break
                    except (school.SchoolError, KeyError):
                        if profile is not None:
                            break
                    except ServiceError as err:
                        if err.status == 409:
                            raise
                        if profile is not None and err.status >= 500:
                            break
                    except (TimeoutError, FutureTimeout):
                        if profile is not None:
                            break
                if (
                    target == "oc.sjtu.edu.cn"
                    and not sent_to_idp
                    and (
                        path.startswith("/login")
                        or now - started > 1
                    )
                ):
                    sent_to_idp = True
                    window.load_url(CANVAS_ENTRY)
                # After a verified Canvas login, a school outage must not strand the student.

        finally:
            with self.guard:
                if self.active_window is window:
                    self.active_window = None
                    self.finishing = False
            if not closed.is_set():
                try:
                    window.destroy()
                except Exception:
                    pass
        if profile is None:
            return False
        with self.guard:
            if serial != self.serial or (cancelled is not None and cancelled.is_set()):
                return False
            user = str(profile["id"])
            old_user = self.academic.store.read("owner") or session.school.user
            if old_user and old_user != user:
                session.personal = None
                self.academic.store.write("ai", "")
            if session.school.user != user or not session.school.canvas_cookie:
                session.school.reset()
            (
                session.school.user,
                session.school.canvas_cookie,
                session.school.connected,
            ) = user, cookie, True
            self.academic.store.write("owner", user)
            if old_user != user:
                with self.academic.lock:
                    self.academic.epoch += 1
                    self.academic.calendar_cookie = ""
            self.academic.expected_students = student_numbers(profile)
            if teaching_cookie or old_user != user:
                self.academic.store.write("academic", teaching_cookie)
            self.academic.store.write("canvas", "")
        return True
