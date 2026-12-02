from email.message import Message
from http.client import HTTPConnection
from io import BytesIO
import json
from pathlib import Path
import tempfile
import threading
import unittest
from urllib.parse import parse_qs, urlsplit
from unittest.mock import patch

from web import school
from web.server import App


class Reply(BytesIO):
    def __init__(self, body=b"{}", status=200, headers=None):
        super().__init__(body)
        self.status = status
        self.headers = Message()
        for k, v in (headers or {}).items():
            self.headers[k] = v


class SSOTests(unittest.TestCase):
    def test_browser_account_change_discards_previous_personal_ai_and_oauth(self):
        with tempfile.TemporaryDirectory() as d:
            app = App(("127.0.0.1", 0), Path(d), {})
            origin = f"http://127.0.0.1:{app.server_port}"
            task = threading.Thread(target=app.serve_forever)
            task.start()
            con = HTTPConnection("127.0.0.1", app.server_port)
            try:
                con.request("GET", "/")
                response = con.getresponse()
                cookie = response.getheader("Set-Cookie").split(";")[0]
                response.read()
                session = next(iter(app.sessions.values()))
                session.school.user = "7"
                session.personal = object()
                session.refresh_token = "test-refresh"
                session.oauth_expiry = 1
                session.oauth_flow = ("old-flow", 1, origin)
                con.request(
                    "POST", "/api/device/webSSOBind", '{"user":"8"}',
                    {"Cookie": cookie, "Origin": origin, "X-Canvas-Helper": "1",
                     "Content-Type": "application/json"},
                )
                response = con.getresponse()
                self.assertEqual(response.status, 200)
                self.assertEqual(json.load(response)["user"], "8")
                self.assertIsNone(session.personal)
                self.assertIsNone(session.oauth_flow)
                self.assertEqual(session.refresh_token, "")
                self.assertEqual(session.oauth_expiry, 0)
            finally:
                con.close()
                app.shutdown()
                task.join()
                app.server_close()

    def test_cookie_calls_use_same_origin_csrf_and_strip_canvas_json_prefix(self):
        client = school.Canvas(
            cookie="_normandy_session=only-canvas; _csrf_token=abc%2Bdef"
        )
        with patch.object(
            school, "call_http", return_value=Reply(b"while(1);[1]")
        ) as fetch:
            self.assertEqual(
                client.post("courses/1/assignments/1/submissions", {}), [1]
            )
            self.assertEqual(
                fetch.call_args.kwargs["headers"]["X-CSRF-Token"], "abc+def"
            )
            self.assertNotIn("Authorization", fetch.call_args.kwargs["headers"])
        with patch.object(
            school,
            "call_http",
            side_effect=[
                Reply(
                    status=302,
                    headers={"Location": "https://s3.jcloud.sjtu.edu.cn/document"},
                ),
                Reply(),
            ],
        ) as fetch:
            client.download(school.CANVAS + "/files/2/download").close()
            self.assertIn("Cookie", fetch.call_args_list[0].kwargs["headers"])
            self.assertNotIn("Cookie", fetch.call_args_list[1].kwargs["headers"])
        with self.assertRaises(school.SchoolError):
            school.Canvas(cookie="_normandy_session=only-canvas").headers(writing=True)

    def test_oauth_authorization_can_start_without_shared_pair_code_and_binds_browser(
        self,
    ):
        with tempfile.TemporaryDirectory() as d:
            app = App(
                ("127.0.0.1", 0),
                Path(d),
                {"CANVAS_CLIENT_ID": "42", "CANVAS_CLIENT_SECRET": "secret"},
                "https://school-app.example",
            )
            task = threading.Thread(target=app.serve_forever)
            task.start()
            headers = {
                "Host": "school-app.example",
                "Content-Type": "application/json",
                "Origin": "https://school-app.example",
                "X-Canvas-Helper": "1",
            }

            def req(method, path, **kw):
                con = HTTPConnection("127.0.0.1", app.server_port)
                con.request(
                    method, path, "{}" if method == "POST" else None, {**headers, **kw}
                )
                response = con.getresponse()
                v = response.status, response.headers, response.read()
                con.close()
                return v

            try:
                st, h, body = req("GET", "/")
                self.assertIn(b"/web/bridge.js", body)
                main = h["Set-Cookie"].split(";")[0]
                self.assertEqual(req("POST", "/api/device/aiChat", Cookie=main)[0], 401)
                st, h, body = req("POST", "/api/device/loginSSO", Cookie=main)
                self.assertEqual(st, 200)
                auth = json.loads(body)["authUrl"]
                parsed = parse_qs(urlsplit(auth).query)
                self.assertEqual(urlsplit(auth).hostname, "oc.sjtu.edu.cn")
                self.assertEqual(
                    parsed["redirect_uri"],
                    ["https://school-app.example/auth/canvas/callback"],
                )
                callback = (
                    "/auth/canvas/callback?code=sample&state=" + parsed["state"][0]
                )
                self.assertEqual(req("GET", callback, Cookie=main)[0], 403)
                flow = h["Set-Cookie"].split(";")[0]
                with (
                    patch.object(
                        app.oauth,
                        "exchange",
                        return_value={
                            "access_token": "fixture",
                            "refresh_token": "private",
                        },
                    ),
                    patch.object(school.Canvas, "get", return_value={"id": 7}),
                ):
                    self.assertEqual(req("GET", callback, Cookie=flow)[0], 303)
                    self.assertEqual(req("GET", callback, Cookie=flow)[0], 403)
                    st, _, body = req("POST", "/api/device/resumeSSO", Cookie=main)
                    state = json.loads(body)
                    self.assertTrue(state["connected"])
                    self.assertEqual(state["user"], "7")
                    self.assertTrue(state["supportsSSO"])
                    self.assertNotIn(b"private", body)
                self.assertEqual(req("POST", "/api/device/logout", Cookie=main)[0], 200)
                self.assertEqual(req("POST", "/api/device/aiChat", Cookie=main)[0], 401)
            finally:
                app.shutdown()
                task.join()
                app.server_close()
