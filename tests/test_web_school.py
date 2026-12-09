import io
import json
import tempfile
import unittest
from email.message import Message
from pathlib import Path
from unittest.mock import Mock, patch

from web import school


class Reply(io.BytesIO):
    def __init__(self, data=None, code=200, headers=None):
        super().__init__(json.dumps(data).encode() if data is not None else b'')
        self.status = code
        self.headers = Message()
        for key, value in (headers or {}).items():
            self.headers[key] = value


class SchoolBridgeTest(unittest.TestCase):
    def test_page_links_keep_token_on_canvas(self):
        canvas = school.Canvas("student-test")
        first = Reply([{"id":3}],headers={"Link":'<https://outside.invalid/api/v1/courses>; rel="next"'})
        with patch.object(school, "call_http", return_value=first) as http:
            with self.assertRaises(school.SchoolError):
                canvas.get("courses",True)
            self.assertEqual(http.call_count,1)

    def test_public_api_paths_are_limited_to_course_views(self):
        for path in ("courses/9/assignments/15?include[]=submission","courses/9/folders","folders/18/files"):
            self.assertEqual(school.public_api_path(path),path)
        for path in ("courses/../accounts","courses/%2e%2e/accounts","users/self/profile","https://host.invalid/",
                     "folders/18","folders/18/files/19","folders/root/files","users/self/folders"):
            with self.assertRaises(school.SchoolError):
                school.public_api_path(path)

    def test_file_redirect_sends_range_without_canvas_token_to_storage(self):
        canvas = school.Canvas("student-test")
        with patch.object(school,"call_http",side_effect=[Reply(code=302,headers={"Location":"https://s3.jcloud.sjtu.edu.cn/file"}),Reply(code=206)]) as http:
            canvas.download(school.CANVAS+"/files/1/download","bytes=0-3").close()
            self.assertEqual(http.call_args_list[0].kwargs["headers"]["Authorization"],"Bearer student-test")
            self.assertEqual(http.call_args_list[1].kwargs["headers"],{"Range":"bytes=0-3"})

    def test_submission_validates_permissions_and_confirms_upload_ids(self):
        canvas = school.Canvas("student-test")
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "试题.txt"
            path.write_text("example",encoding="utf-8")
            file = {"name":path.name,"content_type":"text/plain","size":7,"path":path}
            def send(client,address,method="GET",body=None,headers=None,timeout=None):
                self.assertEqual(method,"POST")
                self.assertNotIn("Authorization",headers)
                content=body.read()
                self.assertIn(b'example',content)
                self.assertLess(content.index(b'name="key"'),content.index(b'name="file"'))
                return Reply(code=201,headers={"Location":school.CANVAS+"/api/v1/files/19"})
            receipt={"submission_type":"online_upload"}
            ticket={"upload_url":"https://s3.jcloud.sjtu.edu.cn/upload","upload_params":{"key":"fixture"}}
            with patch.object(canvas,"get",return_value={"submission_types":["online_upload"],"allowed_extensions":["txt"]}),patch.object(canvas,"post",side_effect=[ticket,receipt]) as post,patch.object(school,"call_http",side_effect=send),patch.object(canvas,"download",return_value=Reply({"id":19})):
                self.assertEqual(canvas.submit(2,11,[file]),receipt)
                self.assertEqual(post.call_args.args,("courses/2/assignments/11/submissions",{"submission":{"submission_type":"online_upload","file_ids":[19]}}))
            with patch.object(canvas,"get",return_value={"locked_for_user":True}),patch.object(canvas,"post") as post:
                with self.assertRaises(school.SchoolError):canvas.submit(2,11,[file])
                post.assert_not_called()

    def test_recordings_exclude_deleted_and_gate_media_by_open_status(self):
        records = school.Recording.__new__(school.Recording)
        records.teaching=8; records.visible=set()
        rows=[{"id":1,"courVodOpen":1,"vodEnable":1,"vodDisplayStatus":5},{"id":2,"courVodOpen":0},{"id":3,"vodDeleteStatus":1}]
        with patch.object(records,"data",return_value={"records":rows,"pageCount":1}):
            self.assertEqual([(r["id"],r["open"]) for r in records.lessons()],[(1,True),(2,False)])
        with self.assertRaises(school.SchoolError):records.tracks(2)
        with patch.object(records,"data",return_value={"courVodOpen":1,"vodDownloadEnable":0,"courseVodViewList":[{"viewNum":1,"url":"https://live.sjtu.edu.cn/board.mp4"},{"viewNum":5,"url":"https://live.sjtu.edu.cn/screen.mp4"}]}):
            tracks,download=records.tracks(1)
            self.assertEqual([t["label"] for t in tracks],["讲台／黑板","电脑画面"]);self.assertFalse(download)

    def test_browser_recording_launch_uses_the_canvas_cookie_and_only_the_lti_form(self):
        canvas = school.Canvas(cookie="_normandy_session=initial")
        browser_launch = school.CANVAS + "/courses/2/external_tools/4"
        official_form = Reply()
        official_form.write(
            b'<form action="/search" method="post"><input name="unrelated"></form>'
            b'<form method="POST" action="https://v.sjtu.edu.cn/jy-lti-adapter/launch">'
            b'<input name="resource_link_id" value="fixture"></form>'
        )
        official_form.seek(0)
        responses = [
            official_form,
            Reply(code=302, headers={"Location": school.VIDEO + "/#/lms/launch?jwt_token=fixture"}),
            Reply({"ok": True, "data": {"canvasRecord": {"teachingClassId": 7}}}),
        ]
        with patch.object(canvas, "get") as api, patch.object(school, "call_http", side_effect=responses) as http:
            recording = school.Recording(canvas, 2, 4)
        api.assert_not_called()
        self.assertEqual(recording.teaching, 7)
        launch, form, context = http.call_args_list
        self.assertEqual(launch.args[1], browser_launch)
        self.assertEqual(launch.kwargs["headers"]["Cookie"], "_normandy_session=initial")
        self.assertNotIn("X-Requested-With", launch.kwargs["headers"])
        self.assertNotIn("Cookie", form.kwargs["headers"])
        self.assertEqual(form.kwargs["body"], b"resource_link_id=fixture")
        self.assertEqual(context.kwargs["headers"]["jwt-token"], "fixture")

    def test_recording_playback_renews_a_cached_expired_authorization_once(self):
        session = school.SchoolSession()
        session.canvas_cookie = "_normandy_session=owner"
        session.connected = True
        tracks = [{"url": school.VIDEO + "/play.mp4", "label": "电脑画面"}]
        expired = Mock(created=school.time.monotonic())
        expired.tracks.side_effect = school.RecordingAuthorizationExpired()
        session.recordings[(2, 4)] = expired
        with patch.object(school, "Recording") as factory:
            refreshed = factory.return_value
            refreshed.tracks.return_value = tracks, False
            result = school.handle(None, session, "playRecording", {"course": 2, "tool": 4, "recording": 1})
            factory.assert_called_once()
            expired.tracks.assert_called_once_with(1)
            refreshed.tracks.assert_called_once_with(1)
            self.assertTrue(result["tracks"][0]["url"].startswith("/api/media/"))

    def test_sequential_pdf_range_requests_reuse_ticket_only_within_account(self):
        session = school.SchoolSession()
        session.token = "owner"
        client = school.Canvas("owner")
        with patch.object(client, "file", return_value={"url":"https://oc.sjtu.edu.cn/files/4"}) as get:
            self.assertEqual(session.file(client, 4), session.file(client, 4))
            get.assert_called_once_with(4)
            session.reset()
            with self.assertRaises(school.SchoolError):
                session.file(client, 4)

    def test_session_reset_deletes_staged_files_and_school_keys(self):
        s=school.SchoolSession()
        with tempfile.NamedTemporaryFile(delete=False) as f:
            path=f.name
        s.files["f"]={"path":path}
        s.token="fixture";s.user="34";s.media["a"]=("local","track",False,0)
        s.close()
        self.assertFalse(Path(path).exists())
        self.assertEqual(s.token,"");self.assertFalse(s.media);self.assertFalse(s.state()["hasSaved"])


if __name__ == "__main__":
    unittest.main()
