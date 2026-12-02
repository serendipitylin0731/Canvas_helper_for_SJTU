import unittest
from unittest.mock import patch
from web import browser_school as local, school


class BrowserResourceTest(unittest.TestCase):
    def setUp(self):
        self.session=school.SchoolSession()
        self.session.token="prior-personal-token"
        local.handle(None,self.session,"webSSOBind",{"user":"77"})

    def run_op(self, op, **args):
        return local.handle(None,self.session,"webSSO"+op,{"user":"77",**args})

    def test_browser_grant_does_not_inherit_any_existing_credential(self):
        self.assertFalse(self.session.connected); self.assertEqual(self.session.token,"")
        with self.assertRaises(school.SchoolError): self.session.canvas()
        with self.assertRaises(school.SchoolError):
            self.run_op("File",user="12",id=3,url="https://oc.sjtu.edu.cn/files/3/download?verifier=f")

    def test_file_requires_school_issued_ticket_for_the_specified_resource(self):
        ok="https://oc.sjtu.edu.cn/files/3/download?verifier=f"
        for other in [ok.replace("/3/","/4/"),ok.replace("oc.","jaccount."),ok.split("?")[0],"http://127.0.0.1/"]:
            with self.assertRaises(school.SchoolError):self.run_op("File",id=3,url=other)
        self.assertEqual(self.run_op("File",id=3,url=ok,mime="application/pdf",name="x.pdf")["id"],3)
        self.assertNotIn("url",self.run_op("File",id=3,url=ok))
        local.handle(None,self.session,"webSSOBind",{"user":"91"})
        self.assertFalse(self.session.web_tickets)

    def test_upload_transfer_uses_only_staged_student_file_and_exact_school_storage(self):
        import tempfile
        with tempfile.NamedTemporaryFile(delete=False) as out:
            out.write(b'submission')
            self.session.files['key']={"key":"key","name":"x.txt","size":10,"content_type":"text/plain","path":out.name}
        try:
            ready=self.run_op("BeginSubmit")
            with self.assertRaises(school.SchoolError): self.run_op("BeginSubmit")
            payload={"lease":ready["lease"],"key":"key","ticket":{"upload_url":"https://other.invalid/","upload_params":{}}}
            with self.assertRaises(school.SchoolError):self.run_op("Transfer",**payload)
            payload["ticket"]["upload_url"]="https://s3.jcloud.sjtu.edu.cn/store"
            with patch.object(school.Canvas,"upload_entry",return_value={"confirm":"https://oc.sjtu.edu.cn/api/v1/files/97/create_success?uuid=fixture"}):
                self.assertEqual(self.run_op("Transfer",**payload)["confirm"],"/api/v1/files/97/create_success?uuid=fixture")
            self.run_op("EndSubmit",lease=ready["lease"],submitted=True)
            self.assertFalse(self.session.files)
        finally:self.session.close()
