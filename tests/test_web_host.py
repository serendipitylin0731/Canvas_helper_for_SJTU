"""The loopback school window belongs to the browser session that requested sign-in."""

from pathlib import Path
from unittest import TestCase
from unittest.mock import MagicMock, patch
from types import SimpleNamespace
import sys
import threading

from desktop import web_host
from web.server import Session
from web.ai import ServiceError


def browser_session():
    return Session(SimpleNamespace(public=False, desktop_store=None))


class SchoolWindowTests(TestCase):
    def setUp(self):
        self.control = MagicMock()
        self.host = web_host.LocalWindow(self.control)
        self.first, self.second = browser_session(), browser_session()
        self.student = "24"

        def sign(login, candidate, interactive, *, cancelled):
            self.assertTrue(interactive)
            self.assertFalse(cancelled.is_set())
            candidate.school.user = self.student
            candidate.school.canvas_cookie = "service=" + self.student
            login.academic.store.write("academic", "portal=" + self.student)
            return True

        p = patch.object(web_host.Login, "link", autospec=True, side_effect=sign)
        self.sign = p.start()
        self.addCleanup(p.stop)
        canvas = patch.object(web_host.school.Canvas, "get", side_effect=web_host.school.SchoolError("expired"))
        canvas.start()
        self.addCleanup(canvas.stop)

    def test_first_click_opens_window_and_only_same_browser_can_silently_resume(self):
        self.assertFalse(self.host.link(self.first, False))
        self.sign.assert_not_called()
        self.assertTrue(self.host.link(self.first, True))
        self.assertTrue(self.host.owns(self.first))
        self.assertFalse(self.host.owns(self.second))
        self.assertFalse(self.host.link(self.second, False))
        with self.assertRaises(ServiceError):
            self.host.academic(self.second, "scores", {})
        with patch.object(web_host.school.Canvas, "get", return_value={"id": 24}):
            self.assertTrue(self.host.link(self.first, False))
            self.assertTrue(self.host.link(self.first, True))
        self.sign.assert_called_once()
        self.control.clear_cookies.assert_called_once()

    def test_same_browser_tabs_share_pending_school_login(self):
        entered, release = threading.Event(), threading.Event()
        joined = threading.Barrier(3)
        results = {}
        wait = web_host.Future.result

        def authenticate(login, candidate, interactive, *, cancelled):
            entered.set()
            if not release.wait(3):
                return False
            candidate.school.user, candidate.school.canvas_cookie = "24", "service=24"
            return True

        def observe_wait(future):
            joined.wait(timeout=2)
            return wait(future, timeout=3)

        def request(label, interactive):
            results[label] = self.host.link(self.first, interactive)

        self.sign.side_effect = authenticate
        original = threading.Thread(target=request, args=("original", True))
        duplicate = threading.Thread(target=request, args=("clicked again", True))
        refreshed = threading.Thread(target=request, args=("refreshed", False))
        original.start()
        try:
            self.assertTrue(entered.wait(2))
            self.assertTrue(self.host.pending(self.first))
            self.assertFalse(self.host.pending(self.second))
            self.assertFalse(self.host.link(self.first, False, wait_for_window=False))
            with patch.object(self.host.binding.login, "focus", return_value=True) as focus:
                self.assertFalse(self.host.focus(self.second))
                self.assertTrue(self.host.focus(self.first))
                focus.assert_called_once()
            with patch.object(self.host.binding.login, "focus", return_value=True) as focus, patch.object(web_host.Future, "result", autospec=True, side_effect=observe_wait) as waiting:
                duplicate.start()
                refreshed.start()
                joined.wait(timeout=2)
                release.set()
                duplicate.join(3)
                refreshed.join(3)
                self.assertEqual(waiting.call_count, 2)
                focus.assert_called_once()
        finally:
            release.set()
            original.join(3)
        self.assertEqual(results, {"original": True, "clicked again": True, "refreshed": True})
        self.sign.assert_called_once()
        self.assertEqual(self.first.school.user, "24")
        self.host.forget(self.first, pending_only=True)
        self.assertTrue(self.host.owns(self.first))

    def test_new_browser_login_clears_before_open_and_revokes_previous_credentials(self):
        self.assertTrue(self.host.link(self.first, True))
        self.first.personal = object()
        old = self.host.binding
        self.student = "93"
        self.assertTrue(self.host.link(self.second, True))
        self.assertEqual(self.control.clear_cookies.call_count, 2)
        self.assertFalse(self.host.owns(self.first))
        self.assertFalse(self.host.link(self.first, False))
        self.assertEqual(self.first.school.canvas_cookie, "")
        self.assertIsNone(self.first.personal)
        self.assertEqual(old.academic.store.read("academic"), "")
        self.assertEqual(self.second.school.canvas_cookie, "service=93")
        self.assertEqual(self.host.binding.academic.store.read("academic"), "portal=93")
        self.host.forget(self.first)
        self.assertTrue(self.host.owns(self.second))

    def test_switch_to_personal_token_before_forget_preserves_new_credentials(self):
        self.host.link(self.first, True)
        self.first.school.reset()
        self.first.school.user, self.first.school.token, self.first.school.connected = "42", "fixture-token", True
        self.first.personal = "new-key"
        self.host.forget(self.first)
        self.assertFalse(self.host.owns(self.first))
        self.assertEqual(self.first.school.token, "fixture-token")
        self.assertTrue(self.first.school.connected)
        self.assertEqual(self.first.personal, "new-key")
        self.assertFalse(self.host.link(self.first, False))

    def test_cancellation_and_window_failure_require_fresh_interaction(self):
        self.sign.side_effect = lambda *a, **k: False
        self.assertFalse(self.host.link(self.first, True))
        self.assertFalse(self.host.owns(self.first))
        self.assertFalse(self.host.link(self.first, False))
        self.sign.side_effect = RuntimeError("renderer closed")
        with self.assertRaises(RuntimeError):
            self.host.link(self.second, True)
        self.assertFalse(self.host.owns(self.second))
        self.assertEqual(self.second.school.canvas_cookie, "")

    def test_logout_cancels_pending_login_and_prevents_late_window_from_binding(self):
        entered, release = threading.Event(), threading.Event()
        result = []

        def waiting(login, candidate, interactive, *, cancelled):
            entered.set()
            release.wait(3)
            self.assertTrue(cancelled.is_set())
            candidate.school.user, candidate.school.canvas_cookie = "7", "late-cookie"
            return True

        self.sign.side_effect = waiting
        w = threading.Thread(target=lambda: result.append(self.host.link(self.first, True)))
        w.start()
        try:
            self.assertTrue(entered.wait(2))
            self.assertFalse(self.host.link(self.second, False))
            with self.assertRaises(ServiceError) as error:
                self.host.link(self.second, True)
            self.assertEqual(error.exception.status, 409)
            self.host.forget(self.first)
        finally:
            release.set()
            w.join(3)
        self.assertEqual(result, [False])
        self.assertFalse(self.first.school.connected)
        self.assertFalse(self.host.owns(self.first))

    def test_academic_result_cannot_return_after_a_different_browser_takes_the_profile(self):
        self.host.link(self.first, True)
        entered, release = threading.Event(), threading.Event()
        result = []

        def delayed(op, args):
            entered.set()
            release.wait(3)
            return ["first-student"]

        def read():
            try:
                result.append(self.host.academic(self.first, "scores", {}))
            except ServiceError as err:
                result.append(err.status)

        with patch.object(self.host.binding.academic, "handle", side_effect=delayed):
            w = threading.Thread(target=read)
            w.start()
            try:
                self.assertTrue(entered.wait(2))
                self.student = "25"
                self.host.link(self.second, True)
            finally:
                release.set()
                w.join(3)
        self.assertEqual(result, [401])

    def test_same_browser_changing_accounts_cannot_mix_concurrent_grade_results(self):
        self.host.link(self.first, True)
        entered, release = threading.Event(), threading.Event()
        result = []

        def changing(login, candidate, interactive, *, cancelled):
            login.academic.store.write("academic", "portal=93")
            entered.set()
            release.wait(3)
            candidate.school.user, candidate.school.canvas_cookie = "93", "service=93"
            return True

        self.sign.side_effect = changing
        w = threading.Thread(target=lambda: result.append(self.host.link(self.first, True)))
        w.start()
        try:
            self.assertTrue(entered.wait(2))
            with self.assertRaises(ServiceError) as error:
                self.host.academic(self.first, "scores", {})
            self.assertEqual(error.exception.status, 409)
        finally:
            release.set()
            w.join(3)
        self.assertEqual(result, [True])
        self.assertEqual(self.first.school.user, "93")


class HostLifetimeTests(TestCase):
    def test_private_windows_profile_is_created_for_only_this_http_server_process(self):
        app = MagicMock(public="", server_address=("127.0.0.1", 13333))
        gui = MagicMock(settings={})
        profile_dirs = []

        def start(run_http, **kw):
            path = Path(kw["storage_path"])
            self.assertTrue(path.is_dir())
            self.assertEqual(kw["gui"], "edgechromium")
            self.assertFalse(kw["private_mode"])
            profile_dirs.append(path)
            self.assertIsInstance(app.local_window, web_host.LocalWindow)
            run_http()

        gui.start.side_effect = start
        with patch.object(web_host.sys, "platform", "win32"), patch.object(web_host, "supported", return_value=True), patch.dict(sys.modules, {"webview": gui}):
            web_host.serve(app)
            web_host.serve(app)
        self.assertNotEqual(*profile_dirs)
        self.assertFalse(any(path.exists() for path in profile_dirs))
        self.assertEqual(app.shutdown.call_count, 2)
        self.assertIsNone(app.local_window)
        self.assertTrue(gui.create_window.call_args.kwargs["hidden"])
        self.assertNotIn("js_api", gui.create_window.call_args.kwargs)

    def test_no_login_window_on_public_or_non_loopback_server(self):
        for origin, addr in (("https://test.example", "127.0.0.1"), ("", "0.0.0.0")):
            with self.subTest(origin=origin, addr=addr), self.assertRaises(ValueError):
                web_host.serve(SimpleNamespace(public=origin, server_address=(addr, 13333)))
