from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from io import BytesIO
import json
from pathlib import Path
import tempfile
import threading
import unittest
from urllib.parse import quote

from desktop.course_files import CourseFiles
from web.ai import ServiceError
from web.server import App


class DesktopMaterialsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "课程资料"
        self.files = CourseFiles(self.root)

    def store(self, name, data, course="42"):
        return self.files.store("7", course, name, BytesIO(data), len(data))

    def test_restart_same_names_and_interrupted_import(self):
        with ThreadPoolExecutor(2) as workers:
            results = list(workers.map(lambda _: self.store("第2讲.pptx", b"slides"), range(2)))
        self.assertEqual(sorted(r["added"] for r in results), [False, True])
        self.assertEqual(self.store("第2讲.pptx", b"other")["name"], "第2讲 (2).pptx")
        self.store("第2讲.pptx", b"next course", "43")
        with self.assertRaises(ServiceError):
            self.files.store("7", "42", "未完成.txt", BytesIO(b"a"), 3)
        self.assertEqual({r["name"] for r in CourseFiles(self.root).listing("7", "42")},
                         {"第2讲.pptx", "第2讲 (2).pptx"})
        self.assertEqual(self.files.listing("8", "42"), [])
        self.assertEqual(list((self.root / "7" / "42").glob(".canvas-import-*")), [])
        for name in ("../outside", "a:b", "NUL.txt", "a\\b", ".canvas-import-t"):
            with self.assertRaises(ServiceError):
                self.store(name, b"x")

    def test_actual_http_upload_range_and_account_scope(self):
        with App(("127.0.0.1", 0), self.tmp.name, {}) as app:
            app.course_files = self.files
            session, token = app.session("")
            session.desktop_launched = session.school.connected = True
            session.school.user = "7"
            thread = threading.Thread(target=app.serve_forever)
            thread.start()
            try:
                def request(method, path, data=None, **headers):
                    conn = HTTPConnection("127.0.0.1", app.server_port)
                    conn.request(method, path, data, {"Cookie":f"{app.cookie_name}={token}", "X-Canvas-Helper":"1", **headers})
                    r = conn.getresponse()
                    result = r.status, r.getheaders(), r.read()
                    conn.close()
                    return result

                folder = "/api/local-courses/7/42"
                name = "课件 #1 %.pptx"
                path = folder + "/files/" + quote(name, safe="")
                self.assertEqual(request("POST", path, b"slides")[0], 200)
                self.assertEqual(json.loads(request("GET", folder)[2])[0]["name"], name)
                status, headers, part = request("GET", path, Range="bytes=1-3")
                self.assertEqual((status, part), (206, b"lid"))
                self.assertEqual(dict(headers)["Content-Security-Policy"], "sandbox; default-src 'none'")
                self.assertEqual(dict(headers)["Content-Type"], "application/octet-stream")
                self.assertIn("inline;", dict(headers)["Content-Disposition"])
                _, download_headers, _ = request("HEAD", path + "?download=1")
                self.assertIn("attachment;", dict(download_headers)["Content-Disposition"])
                self.assertEqual(request("GET", path, Range="bytes=8-")[0], 416)
                self.assertEqual(request("GET", path.replace("/7/", "/8/"))[0], 403)
                self.assertEqual(request("GET", path.replace("/42/", "/43/"))[0], 404)
                self.assertEqual(request("GET", folder + "/files/%2e%2e%2fsecret")[0], 400)
                session.school.connected = False
                self.assertEqual(request("GET", path)[0], 401)
                self.assertEqual(request("POST", path, b"new")[0], 401)
            finally:
                app.shutdown()
                thread.join()
