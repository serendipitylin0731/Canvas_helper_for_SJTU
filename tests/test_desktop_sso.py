"""Desktop sign-in at the window boundary, using synthetic service sessions only."""
from contextlib import ExitStack
from http.cookies import SimpleCookie
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import MagicMock, patch
import http.client
import http.cookiejar
import json
import sys
import threading
import urllib.request

from desktop import academic, sso
from web import school, server
from web.ai import ServiceError


CANVAS = "oc.sjtu.edu.cn"
PORTAL = "i.sjtu.edu.cn"
IDENTITY = "jaccount.sjtu.edu.cn"
NUMBER = "12345678"


class Store(dict):
    def read(self, key):
        return self.get(key, "")

    def write(self, key, value):
        if value:
            self[key] = value
        else:
            self.pop(key, None)


class Signal:
    def __init__(self):
        self.listeners = []

    def __iadd__(self, listener):
        self.listeners.append(listener)
        return self

    def emit(self):
        for listener in self.listeners:
            listener()


class Browser:
    """One persistent profile. Each official navigation changes the same window."""

    def __init__(self, signed_in=False):
        self.signed_in = signed_in
        self.canvas_expired = False
        self.portal_id = NUMBER
        self.portal_offline = False
        self.cancel_at = None
        self.windows = []
        self.checked = []
        self.now = 100.

    def create_window(self, title, url, **options):
        if url != (school.CANVAS + "/" if options["hidden"] else sso.CANVAS_ENTRY):
            raise AssertionError("Unexpected initial school login URL")
        assert options["on_top"] == options["focus"] == (not options["hidden"])
        w = Window(self, options['hidden'])
        self.windows.append(w)
        if not w.hidden:
            w.load_url(url)
        return w

    def event(self):
        browser = self

        class Event:
            stopped = False

            def set(self):
                self.stopped = True

            def is_set(self):
                return self.stopped

            def wait(self, seconds):
                browser.now += seconds
                browser.windows[-1].advance()
                return self.stopped

        return Event()


class Window:
    def __init__(self, browser, hidden):
        self.browser, self.hidden = browser, hidden
        self.events = SimpleNamespace(closed=Signal())
        self.location = school.CANVAS + ("/courses" if browser.signed_in and not browser.canvas_expired else "/login")
        self.phase = "canvas"
        self.read_origins = []
        self.navigations = []
        self.destroyed = False
        self.hidden_for_background = False
        self.raised = 0

    def restore(self):
        assert self.on_top and not self.hidden

    def advance(self):
        if self.phase == self.browser.cancel_at:
            self.events.closed.emit()
        elif self.phase == "canvas-idp" and (not self.hidden or self.browser.signed_in):
            self.browser.signed_in = True
            self.browser.canvas_expired = False
            self.phase, self.location = "canvas", school.CANVAS + "/courses"
        elif self.phase == "portal-idp" and self.browser.signed_in:
            self.phase, self.location = "portal", academic.SITE + "/home"

    def load_url(self, url):
        self.navigations.append(url)
        if url == sso.CANVAS_ENTRY:
            self.phase = "canvas-idp"
        elif url == sso.TEACHING_ENTRY:
            self.phase = "portal-idp"
        else:
            raise AssertionError("Unexpected browser navigation")
        self.location = "https://" + IDENTITY + "/jaccountlogin"

    def get_current_url(self):
        return self.location

    def get_cookies(self):
        origin = sso.host(self.location)
        self.read_origins.append(origin)
        if origin not in (CANVAS, PORTAL):
            raise AssertionError("Application attempted to inspect an identity provider")
        if not self.browser.signed_in:
            return []
        # The bridge should retain exact service-domain cookies only.
        records = []
        for name, value, domain in (("service", self.phase, origin), ("unrelated", "ignore", "sjtu.edu.cn")):
            jar = SimpleCookie()
            jar[name] = value
            jar[name]["domain"] = domain
            records.append(jar)
        return records

    def destroy(self):
        self.destroyed = True

    def hide(self):
        self.hidden_for_background = True

    def show(self):
        assert self.on_top and not self.hidden
        self.raised += 1
        self.hidden_for_background = False


class DesktopLoginTests(TestCase):
    def setUp(self):
        self.store = Store()
        self.academic = academic.Academic(self.store)
        self.login = sso.Login(self.academic)
        self.query = academic.query
        self.session = SimpleNamespace(school=school.SchoolSession())
        self.browser = Browser()
        stack = ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(patch.dict(sys.modules, {"webview": self.browser}))
        # The fixture supplies the portable WebView API. Native focus is covered separately.
        stack.enter_context(patch.object(sso, "sys", SimpleNamespace(platform="linux")))
        stack.enter_context(patch.object(sso, "time", SimpleNamespace(monotonic=lambda: self.browser.now)))
        stack.enter_context(patch.object(sso, "threading", SimpleNamespace(Event=self.browser.event, Thread=threading.Thread)))

        def canvas(*, cookie, timeout):
            self.assertEqual(cookie, "service=canvas")
            self.assertGreater(timeout, 0)
            self.assertLessEqual(timeout, 6)
            self.browser.checked.append("canvas")
            def profile(path):
                self.assertEqual(path, "users/self/profile")
                if self.browser.canvas_expired:
                    raise school.SchoolError("Expired fixture session")
                return {"id": 27, "login_id": NUMBER}
            return SimpleNamespace(get=profile)

        def teaching(cookie, grade, query, *, timeout):
            self.assertEqual(cookie, "service=portal")
            self.assertFalse(grade)
            window = self.browser.windows[-1]
            if not window.hidden:
                self.assertTrue(window.hidden_for_background)
                self.assertTrue(self.login.connecting())
            self.browser.checked.append("portal")
            if self.browser.portal_offline:
                raise ServiceError(502, "Teaching service offline")
            return {"kbList": [], "xsxx": {"xh": self.browser.portal_id}}

        stack.enter_context(patch.object(sso.school, "Canvas", canvas))
        stack.enter_context(patch.object(sso.academic, "query", teaching))

    def test_saved_session_checks_canvas_then_teaching_in_one_hidden_window(self):
        self.browser.signed_in = True
        self.assertTrue(self.login.link(self.session, False))
        self.assertEqual(self.browser.checked, ["canvas", "portal"])
        self.assertEqual(len(self.browser.windows), 1)
        w = self.browser.windows[0]
        self.assertTrue(w.hidden)
        self.assertEqual(w.raised, 0)
        self.assertEqual(w.navigations, [sso.TEACHING_ENTRY])
        self.assertEqual(w.read_origins, [CANVAS, PORTAL])
        self.assertTrue(w.destroyed)
        self.assertEqual(self.session.school.user, "27")
        self.assertEqual(self.session.school.canvas_cookie, "service=canvas")
        self.assertEqual(self.store.read("academic"), "service=portal")

    def test_expired_session_stops_silently_then_interactive_login_links_both(self):
        self.assertFalse(self.login.link(self.session, False))
        self.assertFalse(self.session.school.connected)
        self.assertFalse(self.store)
        self.assertTrue(self.login.link(self.session, True))
        hidden, public = self.browser.windows
        self.assertTrue(hidden.hidden)
        self.assertFalse(public.hidden)
        self.assertEqual(public.raised, 1)
        self.assertFalse(public.on_top)
        self.assertEqual(public.navigations, [sso.CANVAS_ENTRY, sso.TEACHING_ENTRY])
        self.assertEqual(self.browser.checked, ["canvas", "portal"])
        self.assertNotIn(IDENTITY, hidden.read_origins + public.read_origins)

    def test_expired_canvas_and_valid_jaccount_sign_in_without_an_interactive_window(self):
        self.browser.signed_in = True
        self.browser.canvas_expired = True
        self.assertTrue(self.login.link(self.session, False))
        self.assertEqual(len(self.browser.windows), 1)
        self.assertTrue(self.browser.windows[0].hidden)
        self.assertEqual(self.browser.windows[0].navigations, [sso.CANVAS_ENTRY, sso.TEACHING_ENTRY])
        self.assertEqual(self.browser.checked, ["canvas", "canvas", "portal"])
        self.assertTrue(self.session.school.connected)

    def test_teaching_profile_for_another_student_commits_nothing(self):
        self.browser.signed_in = True
        self.browser.portal_id = "87654321"
        self.store["academic"] = "existing"
        with self.assertRaises(ServiceError) as error:
            self.login.link(self.session, True)
        self.assertEqual(error.exception.status, 409)
        self.assertFalse(self.session.school.connected)
        self.assertEqual(self.store.read("academic"), "existing")

    def test_verified_account_switch_discards_previous_student_state_and_personal_key(self):
        self.browser.signed_in = True
        self.session.school.user = "previous"
        self.session.school.file_cache = {"old-file": "old-student"}
        self.session.personal = object()
        self.store.update(owner="previous", academic="previous-teaching", ai="previous-key")
        self.assertTrue(self.login.link(self.session, True))
        self.assertEqual(self.session.school.user, "27")
        self.assertEqual(self.session.school.file_cache, {})
        self.assertIsNone(self.session.personal)
        self.assertFalse(self.store.read("ai"))
        self.assertEqual(self.store.read("owner"), "27")
        self.assertEqual(self.store.read("academic"), "service=portal")

    def test_closing_before_canvas_authentication_aborts_without_saving(self):
        self.browser.cancel_at = "canvas-idp"
        self.assertFalse(self.login.link(self.session, True))
        self.assertFalse(self.session.school.connected)
        self.assertEqual(self.session.school.canvas_cookie, "")
        self.assertFalse(self.store)

    def test_closing_during_teaching_setup_keeps_verified_canvas_login(self):
        self.browser.cancel_at = "portal-idp"
        self.assertTrue(self.login.link(self.session, True))
        self.assertTrue(self.session.school.connected)
        self.assertEqual(self.session.school.canvas_cookie, "service=canvas")
        self.assertEqual(self.store.read("academic"), "")

    def test_teaching_outage_keeps_verified_canvas_without_reusing_a_teaching_identity(self):
        self.browser.signed_in = True
        self.browser.portal_offline = True
        self.store["academic"] = "previous-identity"
        self.assertTrue(self.login.link(self.session, True))
        self.assertTrue(self.session.school.connected)
        self.assertNotEqual(self.store.read("academic"), "previous-identity")

    def test_interrupted_teaching_response_preserves_canvas_and_same_student_cache(self):
        self.browser.signed_in = True
        self.store.update(owner="27", academic="previously-verified")
        for failure in (TimeoutError(), http.client.IncompleteRead(b'{"kbList":')):
            with self.subTest(failure=type(failure).__name__):
                response = MagicMock()
                response.__enter__.return_value = response
                response.status, response.headers = 200, {}
                response.read.side_effect = failure
                with patch.object(academic, "query", self.query), patch.object(school, "call_http", return_value=response) as request:
                    self.assertTrue(self.login.link(self.session, False))
                self.assertTrue(self.session.school.connected)
                self.assertEqual(self.store.read("academic"), "previously-verified")
                request.assert_called_once()
                self.assertGreater(request.call_args.kwargs["timeout"], 0)
                self.assertLessEqual(request.call_args.kwargs["timeout"], 6)

    def test_slow_teaching_body_cannot_hold_sign_in_or_bind_late_credentials(self):
        self.browser.signed_in = True
        release, finished = threading.Event(), threading.Event()
        timeouts = []
        original = Window.get_cookies

        def near_deadline(window):
            cookies = original(window)
            if window.phase == "portal":
                self.browser.now += 5.6  # About 150 ms remain after this redirect.
            return cookies

        def slow_body(cookie, grade, values, *, timeout):
            timeouts.append(timeout)
            release.wait(3)
            finished.set()
            return {"kbList": [], "xsxx": {"xh": NUMBER}}

        try:
            with patch.object(Window, "get_cookies", near_deadline), patch.object(academic, "query", slow_body):
                self.assertTrue(self.login.link(self.session, False))
            self.assertTrue(self.session.school.connected)
            self.assertFalse(finished.is_set())
            self.assertEqual(len(timeouts), 1)
            self.assertLess(timeouts[0], .2)
        finally:
            release.set()
            self.assertTrue(finished.wait(1))
        self.assertFalse(self.store.read("academic"))

    def test_logout_invalidates_a_teaching_check_that_was_already_running(self):
        self.browser.signed_in = True
        def close_during_check(*args, **kwargs):
            self.login.clear()
            return {"kbList": [], "xsxx": {"xh": NUMBER}}
        with patch.object(sso.academic, "query", side_effect=close_during_check):
            self.assertFalse(self.login.link(self.session, True))
        self.assertFalse(self.session.school.connected)
        self.assertFalse(self.store)

    def test_only_verified_service_hosts_can_be_inspected(self):
        w = Window(self.browser, hidden=False)
        for url in ("https://" + IDENTITY + "/login", "https://oc.sjtu.edu.cn.example.invalid/",
                    "http://oc.sjtu.edu.cn/", "https://oc.sjtu.edu.cn:8443/", "https://a@oc.sjtu.edu.cn/"):
            with self.subTest(url=url):
                w.location = url
                self.assertEqual(sso.scoped_cookie(w, CANVAS), "")
        self.assertFalse(w.read_origins)


class WindowsFocusTests(TestCase):
    def test_login_stays_above_browser_until_windows_grants_foreground_focus(self):
        foreground = MagicMock(return_value=11)
        form = SimpleNamespace(
            Handle=SimpleNamespace(ToInt64=lambda: 22), Activated=Signal(),
            WindowState="minimized", Show=MagicMock(), Activate=MagicMock(),
            Invoke=lambda action: action(), TopMost=False,
        )
        window = SimpleNamespace(native=form)
        modules = {
            "System": SimpleNamespace(Action=lambda fn: fn),
            "System.Windows.Forms": SimpleNamespace(FormWindowState=SimpleNamespace(Minimized="minimized", Normal="normal")),
        }
        with patch.dict(sys.modules, modules), patch.object(sso, "sys", SimpleNamespace(platform="win32")), patch(
            "ctypes.windll", SimpleNamespace(user32=SimpleNamespace(GetForegroundWindow=foreground)), create=True
        ):
            sso.present_login(window)
            self.assertTrue(form.TopMost)
            self.assertEqual(form.WindowState, "normal")
            form.Activate.assert_called_once()
            foreground.return_value = 22
            form.Activated.listeners[0](form, None)
            self.assertFalse(form.TopMost)
            sso.present_login(window)
            self.assertFalse(form.TopMost)
            self.assertEqual(len(form.Activated.listeners), 1)


class DesktopLogoutTests(TestCase):
    def test_logout_clears_service_state_local_credentials_and_the_webview_profile(self):
        store = Store(canvas="fixture-token", ai="fixture-ai", academic="fixture-teaching", owner="27")
        with TemporaryDirectory() as directory, server.App(("127.0.0.1", 0), directory, {}, desktop_store=store) as app:
            app.desktop_academic = academic.Academic(store)
            app.desktop_sso = sso.Login(app.desktop_academic)
            cleared = []
            app.clear_browser_cookies = lambda: cleared.append(True)
            endpoint = "http://127.0.0.1:" + str(app.server_port)
            client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
            worker = threading.Thread(target=app.serve_forever, daemon=True)
            worker.start()
            try:
                with client.open(endpoint + "/_desktop/" + app.launch_code, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                session = next(iter(app.sessions.values()))
                session.school.canvas_cookie = "fixture"
                session.school.user, session.school.connected = "27", True
                session.refresh_token = "fixture-refresh"
                session.personal = object()
                before = app.desktop_sso.serial
                req = urllib.request.Request(endpoint + "/api/device/logout", data=b"{}", headers={
                    "Content-Type": "application/json", "X-Canvas-Helper": "1", "Origin": endpoint,
                })
                with client.open(req, timeout=5) as resp:
                    self.assertTrue(json.load(resp))
                self.assertEqual(store, {})
                self.assertFalse(session.school.connected)
                self.assertEqual(session.school.canvas_cookie, "")
                self.assertEqual(session.refresh_token, "")
                self.assertIsNone(session.personal)
                self.assertGreater(app.desktop_sso.serial, before)
                self.assertEqual(cleared, [True])
            finally:
                app.shutdown()
                worker.join(2)


class CampusCalendarSyncTests(TestCase):
    def setUp(self):
        self.service = academic.Academic(Store())
        self.args = {"start": "2026-11-30"}
        self.view = MagicMock()
        self.view.get_current_url.return_value = academic.CAMPUS + "/ui/calendar"
        cookie = SimpleCookie()
        cookie["cal"] = "fixture"
        cookie["cal"]["domain"] = "calendar.sjtu.edu.cn"
        self.view.get_cookies.return_value = [cookie]
        self.webview = MagicMock()
        self.webview.create_window.return_value = self.view
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.stack.enter_context(patch.dict(sys.modules, {"webview": self.webview}))
        self.present = self.stack.enter_context(patch.object(sso, "present_login"))

    def test_first_sync_uses_shared_login_in_background_then_reuses_calendar(self):
        def read(cookie, first):
            if not cookie:
                raise ServiceError(401, "请连接交我办日程")
            self.assertEqual(cookie, "cal=fixture")
            return [{"title": "讲座", "startTime": first + " 08:00"}]
        with patch.object(academic, "campus_week", side_effect=read):
            for date in ["2026-11-30", "2026-12-07"]:
                result = self.service.handle("campusEvents", {"start": date}, calendar_sso=True)
                self.assertEqual(result[0]["startTime"], date + " 08:00")
        self.webview.create_window.assert_called_once()
        self.assertTrue(self.webview.create_window.call_args.kwargs["hidden"])
        self.assertFalse(self.webview.create_window.call_args.kwargs["focus"])
        self.present.assert_not_called()
        self.view.destroy.assert_called_once()

    def test_expired_sso_leaves_challenge_for_explicit_login(self):
        self.view.get_current_url.return_value = "https://jaccount.sjtu.edu.cn/jaccount/jalogin"
        with self.assertRaises(ServiceError) as caught:
            self.service.handle("campusEvents", self.args, calendar_sso=True)
        self.assertEqual(caught.exception.status, 401)
        self.view.get_cookies.assert_not_called()
        self.present.assert_not_called()
        self.assertEqual(self.service.calendar_cookie, "")

    def test_token_only_and_network_outage_do_not_start_a_calendar_window(self):
        with self.assertRaises(ServiceError):
            self.service.handle("campusEvents", self.args)
        with patch.object(academic, "campus_week", side_effect=ServiceError(502, "暂不可用")), self.assertRaises(ServiceError):
            self.service.handle("campusEvents", self.args, calendar_sso=True)
        self.webview.create_window.assert_not_called()


class AcademicResumeTests(TestCase):
    def setUp(self):
        self.store = Store(owner="27")
        self.service = academic.Academic(self.store)
        self.service.expected_students = {NUMBER}
        self.student_courses = [{"kcmc": "Fixture course"}]
        self.student_grades = [{"kcmc": "Fixture course", "cj": "80"}]
        self.portal_query = academic.query
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.query = stack.enter_context(patch.object(academic, "query", side_effect=self.school_query))
        self.sign_in = stack.enter_context(patch.object(self.service, "sign_in", side_effect=self.silent_login))

    def school_query(self, cookie, grade, values, **options):
        if cookie == "expired":
            raise ServiceError(401, "教学信息服务网会话已过期")
        self.assertEqual(cookie, "current")
        if grade:
            return {"items": self.student_grades, "totalPage": 1}
        return {"kbList": self.student_courses, "xsxx": {"XH": NUMBER}}

    def silent_login(self, *, interactive, generation):
        self.assertFalse(interactive)
        self.assertEqual(generation, self.service.epoch)
        self.store.write("academic", "current")
        return True

    def resume(self, number):
        return self.service.handle("resumeAcademic", {"round": number})

    def assert_snapshot(self, snapshot):
        self.assertIsNotNone(snapshot)
        self.assertEqual(snapshot["term"]["lessons"], self.student_courses)
        self.assertEqual(snapshot["grades"], self.student_grades)

    def test_missing_cookie_is_obtained_silently_in_round_two(self):
        self.assertIsNone(self.resume(1))
        self.query.assert_not_called()
        self.sign_in.assert_not_called()
        self.assert_snapshot(self.resume(2))
        self.sign_in.assert_called_once()
        self.assertEqual(self.store.read("academic"), "current")

    def test_valid_cookie_needs_no_window_in_either_round(self):
        self.store.write("academic", "current")
        for number in (1, 2):
            with self.subTest(number=number):
                self.assert_snapshot(self.resume(number))
        self.sign_in.assert_not_called()

    def test_expired_cookie_recovers_with_hidden_sign_in_in_round_two(self):
        self.store.write("academic", "expired")
        def school_response(cookie, grade, values, **options):
            if cookie == "expired":
                return self.portal_query(cookie, grade, values, **options)
            return self.school_query(cookie, grade, values, **options)

        self.query.side_effect = school_response
        response = MagicMock()
        response.__enter__.return_value = SimpleNamespace(status=901, headers={})
        with patch.object(school, "call_http", return_value=response):
            self.assertIsNone(self.resume(1))
            self.sign_in.assert_not_called()
            self.assert_snapshot(self.resume(2))
        self.sign_in.assert_called_once()

    def test_failed_reconnect_preserves_saved_session_and_returns_no_replacement_snapshot(self):
        self.store.write("academic", "expired")
        self.sign_in.side_effect = ServiceError(408, "教务登录超时")
        self.assertIsNone(self.resume(1))
        self.assertIsNone(self.resume(2))
        self.sign_in.assert_called_once()
        self.assertEqual(self.store, {"owner": "27", "academic": "expired"})

    def test_switch_during_reconnect_does_not_read_or_return_other_account(self):
        def switch_account(*, interactive, generation):
            self.assertFalse(interactive)
            self.assertEqual(generation, self.service.epoch)
            self.service.epoch += 1
            self.store.update(owner="28", academic="other")
            return True

        self.sign_in.side_effect = switch_account
        try:
            result = self.resume(2)
        except ServiceError as err:
            self.assertEqual(err.status, 409)
        else:
            self.assertIsNone(result)
        self.sign_in.assert_called_once()
        self.query.assert_not_called()
        self.assertEqual(self.store.read("academic"), "other")

    def test_switch_during_grades_discards_in_flight_snapshot(self):
        def switch_after_grades(cookie, grade, values, **options):
            result = self.school_query(cookie, grade, values, **options)
            if grade:
                self.service.epoch += 1
                self.store.update(owner="28", academic="other")
            return result

        self.store.write("academic", "current")
        self.query.side_effect = switch_after_grades
        try:
            result = self.resume(2)
        except ServiceError as err:
            self.assertEqual(err.status, 409)
        else:
            self.assertIsNone(result)
        self.sign_in.assert_not_called()
        self.assertEqual(self.store.read("academic"), "other")

    def test_second_round_window_is_hidden_and_checks_session_before_saving(self):
        service = academic.Academic(self.store)
        service.expected_students = {NUMBER}
        view = MagicMock()
        view.get_current_url.return_value = academic.SITE + "/xtgl/index_initMenu.html"
        webview = SimpleNamespace(create_window=MagicMock(return_value=view))
        def check_cookie(cookie, grade, values, **options):
            if self.query.call_count == 1:
                self.assertFalse(grade)
                self.assertEqual(self.store.read("academic"), "")
            return self.school_query(cookie, grade, values, **options)

        self.query.side_effect = check_cookie
        with patch.dict(sys.modules, {"webview": webview}), \
             patch.object(sso, "scoped_cookie", return_value="current"), \
             patch.object(sso, "present_login") as show:
            self.assert_snapshot(service.handle("resumeAcademic", {"round": 2}))
            show.assert_not_called()
        options = webview.create_window.call_args.kwargs
        self.assertTrue(options["hidden"])
        self.assertFalse(options["focus"])
        self.assertFalse(options["on_top"])
        view.destroy.assert_called_once()
        self.assertEqual(self.store.read("academic"), "current")

    def test_stale_generation_cannot_open_a_hidden_login_window(self):
        service = academic.Academic(self.store)
        generation = service.epoch
        service.clear()
        browser = MagicMock()
        with patch.dict(sys.modules, {"webview": browser}):
            self.assertFalse(service.sign_in(interactive=False, generation=generation))
        browser.create_window.assert_not_called()
