import concurrent.futures
from http.client import HTTPConnection
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from web import ANDROID_VERSION, VERSION
from web.ai import RateWindow, ServiceError, payload
from web.server import App
from desktop.academic import lessons, grades
from desktop.main import existing_local_workspace


class ModelTests(unittest.TestCase):
    def test_text_and_figure_remain_separate_from_system(self):
        body = {
            "model": "deepseek-chat",
            "messages": [{"role": "user", "content": "为什么？"}],
        }
        self.assertEqual(payload(body)["messages"][-1]["content"], "为什么？")
        body["context"] = {"title": "第 2 页", "text": "教学示例"}
        self.assertIn("教学示例", payload(body)["messages"][-1]["content"])
        self.assertNotIn("教学示例", payload(body)["messages"][0]["content"])
        body["context"]["image"] = "https://invalid.example/image.jpg"
        for model in ["deepseek-chat", "qwen"]:
            body["model"] = model
            with self.assertRaises(ServiceError):
                payload(body)
        body["messages"][0]["role"] = "system"
        with self.assertRaises(ServiceError):
            payload(body)

    def test_multiple_images_are_forwarded_in_order(self):
        imgs=["data:image/png;base64,iVBORw0KGgo=","data:image/jpeg;base64,/9j/"]
        request={"model":"qwen","messages":[{"role":"user","content":"比较"}],"context":{"images":imgs}}
        parts=payload(request)["messages"][-1]["content"]
        self.assertEqual([p["image_url"]["url"] for p in parts[1:]],imgs)
        request["context"]["images"]=imgs*4
        with self.assertRaises(ServiceError): payload(request)

    def test_global_rolling_window_across_two_services(self):
        with tempfile.TemporaryDirectory() as directory:
            now = [1000.0]
            windows = [
                RateWindow(directory, "example-key", lambda: now[0]) for _ in range(2)
            ]

            def attempt(i):
                try:
                    windows[i % 2].take()
                except ServiceError as error:
                    return error.status, error.retry
                return 200, 0

            with concurrent.futures.ThreadPoolExecutor(max_workers=4) as worker:
                results = list(worker.map(attempt, range(24)))
            self.assertEqual(results.count((200, 0)), 20)
            self.assertEqual(results.count((429, 60)), 4)
            now[0] += 60
            windows[0].take()
            windows[0].backoff(83)
            self.assertEqual(attempt(1), (429, 83))
            now[0] += 83
            self.assertEqual(attempt(1), (200, 0))

    def test_desktop_teaching_portal_fields_and_pagination(self):
        def fixture(cookie, grade, values):
            self.assertEqual(cookie, "fixture")
            if not grade:
                return {
                    "kbList": [{"kcmc": "线代", "xm": "教师", "private": "removed"}],
                    "xsxx": {"xqksrq": "2026-09-14"},
                }
            return {
                "items": [{"kcmc": "课程", "cj": 90, "private": True}],
                "totalPage": 2,
            }

        with patch("desktop.academic.query", fixture):
            self.assertEqual(
                lessons("fixture", 2026, 3),
                {"lessons": [{"kcmc": "线代", "xm": "教师"}], "start": "2026-09-14"},
            )
            self.assertEqual(grades("fixture"), [{"kcmc": "课程", "cj": 90}] * 2)

    def test_personal_enrollments_query_keeps_only_current_student_course_fields(self):
        from desktop.academic import Academic

        class Store:
            def read(self, name):
                return "fixture"

        seen = []
        def query(cookie, grade, values, *, roster=False):
            if not grade:
                return {"xsxx": {"XH": "12345678", "XH_ID": "internal"}, "kbList": []}
            self.assertTrue(roster)
            self.assertEqual(values["xh"], "12345678")
            page = values["queryModel.currentPage"]
            seen.append(page)
            return {"items": [{"xh":"12345678","kcmc":str(page),"xf":"2.5","xnm":2026,
                               "xqm":3,"jxb_id":"s"+str(page),"other":"private"}], "totalPage": 2}

        service = Academic(Store())
        with patch("desktop.academic.query", query):
            rows = service.handle("academicCourses", {})
        self.assertEqual(seen, [1, 2])
        self.assertEqual([row["xf"] for row in rows], ["2.5", "2.5"])
        self.assertFalse(any("xh" in row or "other" in row for row in rows))
        with patch("desktop.academic.query", side_effect=[
            {"xsxx": {"XH": "12345678"}, "kbList": []},
            {"items": [{"xh":"someone-else"}]}]):
            with self.assertRaises(ServiceError):
                service.handle("academicCourses", {})


class ServerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.app = App(
            ("127.0.0.1", 0), Path(self.temp.name), {"API_key": "test-provider-secret"}
        )
        self.thread = threading.Thread(target=self.app.serve_forever)
        self.thread.start()
        self.port = self.app.server_port

    def tearDown(self):
        self.app.shutdown()
        self.thread.join()
        self.app.server_close()
        self.temp.cleanup()

    def request(self, method, path, args=None, headers=None):
        http = HTTPConnection("127.0.0.1", self.port, timeout=4)
        http.request(
            method, path, None if args is None else json.dumps(args), headers or {}
        )
        response = http.getresponse()
        result = response.status, dict(response.getheaders()), response.read()
        http.close()
        return result

    def test_page_cookie_and_personal_key_isolation(self):
        status, headers, html = self.request("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn(b"/web/bridge.js", html)
        for version, suffix in ((ANDROID_VERSION, ".apk"), (VERSION, "-Windows-x64.exe")):
            asset = f"https://github.com/serendipitylin0731/Canvas_helper_for_SJTU/releases/download/v{version}/Canvas-Helper-{version}{suffix}"
            self.assertIn(f'href="{asset}"'.encode(), html)
        self.assertNotIn(b"test-provider-secret", html)
        cookie = headers["Set-Cookie"].split(";")[0]
        api = {
            "Content-Type": "application/json",
            "X-Canvas-Helper": "1",
            "Cookie": cookie,
        }
        response = self.request(
            "POST",
            "/api/device/aiConfigure",
            {"url": "", "token": "personal-secret"},
            api,
        )
        self.assertEqual(response[0], 200)
        self.assertNotIn(b"personal-secret", response[2])
        self.assertFalse(json.loads(response[2])["managed"])
        del api["Cookie"]
        self.assertTrue(
            json.loads(self.request("POST", "/api/device/aiConfig", {}, api)[2])[
                "managed"
            ]
        )
        api["Origin"] = "https://unrelated.invalid"
        self.assertEqual(self.request("POST", "/api/device/state", {}, api)[0], 403)
        self.assertEqual(self.request("GET", "/.env")[0], 404)
        self.assertEqual(self.request("GET", "/../../.env")[0], 404)
        self.assertEqual(
            self.request("GET", "/", headers={"Host": "unrelated.invalid"})[0], 403
        )
        self.assertEqual(
            self.request(
                "POST",
                "/api/ai/chat",
                {},
                {"Authorization": "Bearer wrong", "Content-Type": "application/json"},
            )[0],
            401,
        )

    def test_downloads_page_offers_both_platforms_and_no_session(self):
        self.app.downloads_only = True
        for agent in ("Windows", "Android"):
            status, headers, body = self.request("GET", "/", headers={"User-Agent":agent})
            self.assertEqual(status, 200)
            for version, suffix in ((ANDROID_VERSION, ".apk"), (VERSION, "-Windows-x64.exe")):
                asset = f"https://github.com/serendipitylin0731/Canvas_helper_for_SJTU/releases/download/v{version}/Canvas-Helper-{version}{suffix}"
                self.assertIn(f'href="{asset}"'.encode(), body)
            self.assertIn(b'href="#download"', body)
            self.assertIn(b'href="https://serendipitylin0731.github.io/"', body)
            self.assertIn(b'mailto:serendipity_lin@sjtu.edu.cn', body)
            for device in ("desktop", "mobile"):
                self.assertIn(f'data-animated-src="/web/intro/overview-{device}.gif"'.encode(), body)
            self.assertNotIn(b"<video", body)
            self.assertNotIn("Set-Cookie", headers)
        for path, mime in (("/web/download.js", "text/javascript"), ("/web/intro/demos.js", "text/javascript"),
                           ("/web/download.css", "text/css"),
                           ("/web/intro/hero.webp", "image/webp"), ("/web/mark.svg", "image/svg+xml")):
            with self.subTest(path=path):
                status, headers, content = self.request("GET", path)
                self.assertEqual(status, 200)
                self.assertTrue(content)
                self.assertEqual(headers["Content-Type"], mime)
                self.assertNotIn("Set-Cookie", headers)
                status, headers, body = self.request("HEAD", path)
                self.assertEqual(status, 200)
                self.assertEqual(body, b"")
                self.assertEqual(int(headers["Content-Length"]), len(content))
        for path in ("/app.js", "/api/device/state", "/web/bridge.js", "/web/intro/unknown.webp", "/web/intro/unknown.gif"):
            self.assertEqual(self.request("GET", path)[0], 404, path)
        self.assertEqual(self.request("POST", "/web/download.js")[0], 404)
        self.assertFalse(self.app.sessions)

    def test_downloads_page_serves_animated_gifs_with_anonymous_byte_ranges(self):
        self.app.downloads_only = True
        for device in ("desktop", "mobile"):
            path = f"/web/intro/overview-{device}.gif"
            with self.subTest(path=path):
                status, headers, content = self.request("GET", path)
                self.assertEqual(status, 200)
                self.assertEqual(headers["Content-Type"], "image/gif")
                self.assertEqual(headers["Accept-Ranges"], "bytes")
                self.assertEqual(content[:6], b"GIF89a")
                self.assertNotIn("Set-Cookie", headers)
                size = len(content)
                for method in ("GET", "HEAD"):
                    status, headers, part = self.request(method, path, headers={"Range": "bytes=0-5"})
                    self.assertEqual(status, 206)
                    self.assertEqual(headers["Content-Range"], f"bytes 0-5/{size}")
                    self.assertEqual(headers["Content-Length"], "6")
                    self.assertEqual(part, b"GIF89a" if method == "GET" else b"")
                    self.assertNotIn("Set-Cookie", headers)
                self.assertEqual(self.request("GET", path, headers={"Range": "bytes=-8"})[2], content[-8:])
                status, headers, part = self.request("GET", path, headers={"Range": f"bytes={size}-"})
                self.assertEqual((status, headers["Content-Range"], part), (416, f"bytes */{size}", b""))
        self.assertFalse(self.app.sessions)

    def test_unconfigured_hosted_web_never_accepts_personal_canvas_tokens(self):
        self.app.public = "https://campus.example"
        self.app.origins = {self.app.public}
        headers = {
            "Host": "campus.example",
            "Origin": self.app.public,
            "X-Canvas-Helper": "1",
            "Content-Type": "application/json",
        }
        result = self.request("GET", "/", headers=headers)
        self.assertEqual(result[0], 200)
        self.assertNotIn("Set-Cookie", result[1])
        self.assertIn(b'id="workspace-rail"', result[2])
        self.assertIn(b'/web/direct-school.js', result[2])
        self.assertNotIn(b'/web/portal-connector.js', result[2])
        self.assertNotIn(b'127.0.0.1', result[2])
        self.assertIn(b"connect-src 'self' blob: https://oc.sjtu.edu.cn https://i.sjtu.edu.cn", result[2])
        for path in ("/web/direct-school.js", "/app.js", "/web/pdfjs/build/pdf.min.mjs", "/office/viewer.js"):
            response = self.request("GET", path, headers=headers)
            self.assertEqual(response[0], 200, path)
            self.assertNotIn("Set-Cookie", response[1])
        self.assertEqual(len(self.app.sessions), 0)
        self.assertNotIn("配对码".encode(), result[2])
        self.assertTrue(json.loads(self.request("POST", "/api/device/state", {}, headers)[2])["hostedSSOUnavailable"])
        for path in ("/api/device/aiChat", "/api/ai/chat", "/api/device/api", "/api/pair"):
            self.assertEqual(self.request("POST", path, {"token": self.app.token}, headers)[0], 401)
        with patch("web.school.Canvas.get") as profile:
            for path in ("/api/device/login", "/api/device/resumeLogin"):
                self.assertEqual(self.request("POST", path, {"token": "old-student-token"}, headers)[0], 401)
            profile.assert_not_called()
        self.assertEqual(self.request("POST", "/api/device/loginSSO", {}, headers)[0], 409)
        self.assertFalse(json.loads(self.request("POST", "/api/device/state", {}, headers)[2])["connected"])

    def test_launcher_only_reuses_a_local_workspace_with_a_school_window(self):
        self.assertFalse(existing_local_workspace(self.port))
        with patch.object(self.app, "local_window") as window:
            window.pending.return_value = ""
            window.owns.return_value = False
            self.assertTrue(existing_local_workspace(self.port))
