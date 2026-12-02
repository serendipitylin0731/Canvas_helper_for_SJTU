"""Serve individual school-issued resource tickets for the loopback browser extension.

A browser identity is a namespace for this local session only. Canvas API requests
remain inside the signed-in oc.sjtu.edu.cn tab. No account cookie enters this module.
"""
import io
import re
import zipfile
import secrets
import time
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from . import school


class LocalBridge:
    def __init__(self, session):
        self.session = session
        self.files = session.files
        self.lock = session.lock

    def canvas(self):
        return school.Canvas("")

    def picked(self):
        return self.session.picked()


def owner(session, args):
    if not getattr(session, "web_identity", "") or str(args.get("user", "")) != session.web_identity:
        raise school.SchoolError("本机浏览器账号已切换，请重新连接")


def canvas_ticket(raw, resource, first):
    p = school.https_url(raw, {"oc.sjtu.edu.cn"})
    if p.path != resource or not parse_qs(p.query).get(first) or p.fragment or len(raw)>16000:
        raise school.SchoolError("学校资源票据无效或已过期")
    return raw


def recording_launch(course, tool, address):
    launch = canvas_ticket(address, f"/courses/{course}/external_tools/{tool}", "session_token")
    class Launch:
        def get(self, path):
            return {"url":launch}
    return school.Recording(Launch(), course, tool)


def handle(handler, session, op, args):
    with session.lock:
        if op == "webSSOBind":
            user = str(school.identifier(args.get("user")))
            if getattr(session,"web_identity","") != user:
                session.reset()
                session.web_identity = user
                session.web_submit = None
                session.web_tickets, session.web_recordings, session.web_media = {}, {}, {}
            return {"connected":True,"hasSaved":False,"user":user,"authMode":"browser"}
        owner(session,args)
        if op == "webSSOFile":
            fid = school.identifier(args["id"])
            address = canvas_ticket(args["url"],f"/files/{fid}/download","verifier")
            item = {"id":fid,"name":str(args.get("name") or fid)[:512],"mime":str(args.get("mime") or "application/octet-stream")[:180],"size":max(0,int(args.get("size") or 0))}
            session.web_tickets[fid] = (address,item,time.monotonic()+3600)
            return item
        if op in ("webSSORecordings","webSSOTracks"):
            course,tool = (school.identifier(args[k]) for k in ("course","tool"))
            key = (course,tool)
            rec=session.web_recordings.get(key)
            if op == "webSSORecordings" or not rec or time.monotonic()-rec.created>600:
                rec=recording_launch(course,tool,args["url"])
                lessons=rec.lessons()
                session.web_recordings[key]=rec
                if op == "webSSORecordings":
                    return lessons
            tracks,can_save=rec.tracks(school.identifier(args["recording"]))
            now=time.monotonic()
            session.web_media={k:v for k,v in session.web_media.items() if v[3]>now}
            for track in tracks:
                ticket=secrets.token_urlsafe(24)
                session.web_media[ticket]=(track["url"],track["label"]+".mp4",can_save,now+3*3600)
                track["url"]="/api/media/"+ticket
            return {"tracks":tracks,"download":can_save}
        if op == "webSSOBeginSubmit":
            now=time.monotonic()
            if getattr(session,"web_submit",None) and session.web_submit["until"]>now:
                raise school.SchoolError("作业正在提交")
            if not session.files:raise school.SchoolError("请先选择文件")
            lease=secrets.token_urlsafe(24)
            session.web_submit={"lease":lease,"keys":tuple(session.files),"until":now+900}
            fields=("key","name","content_type","size")
            return {"lease":lease,"files":[{k:f[k] for k in fields} for f in session.files.values()]}
        if op == "webSSOEndSubmit":
            job=getattr(session,"web_submit",None)
            if not job or job["lease"]!=args.get("lease"):raise school.SchoolError("本次提交已结束")
            if args.get("submitted") is True:
                for key in job["keys"]:
                    entry=session.files.pop(key,None)
                    if entry:Path(entry["path"]).unlink(missing_ok=True)
            session.web_submit=None
            return True
        if op == "webSSOFiles":
            return session.picked()
        if op == "webSSORemoveFile":
            if getattr(session,"web_submit",None) and session.web_submit["until"]>time.monotonic():raise school.SchoolError("作业正在提交")
            keys = [args["key"]]
            if not isinstance(keys,list) or len(keys)>32:
                raise school.SchoolError("无效的文件编号")
            for k in keys:
                file=session.files.pop(str(k),None)
                if file: Path(file["path"]).unlink(missing_ok=True)
            return session.picked()
        if op == "webSSOTransfer":
            job=getattr(session,"web_submit",None)
            if not job or job["lease"]!=args.get("lease") or args["key"] not in job["keys"]:raise school.SchoolError("本次提交已结束")
            file=session.files.get(args["key"])
            if not file:
                raise school.SchoolError("请先选择文件")
            ticket=args["ticket"]
            p=school.https_url(ticket["upload_url"],{"oc.sjtu.edu.cn","s3.jcloud.sjtu.edu.cn"})
            if p.hostname=="oc.sjtu.edu.cn" and not re.fullmatch(r"/(?:api/v1/)?files/[\w/-]+",p.path):
                raise school.SchoolError("上传地址无效")
            if not isinstance(ticket.get("upload_params"),dict):
                raise school.SchoolError("学校未返回上传参数")
            result=school.Canvas("").upload_entry(file,ticket)
            if "confirm" in result:
                u=school.https_url(result["confirm"],{"oc.sjtu.edu.cn"})
                if not re.fullmatch(r"/(?:api/v1/)?files/(?:\d+/)?(?:create_success|createSuccess|\d+)",u.path):
                    raise school.SchoolError("上传确认地址无效")
                result["confirm"]=u.path+("?" + u.query if u.query else "")
            return result
    raise school.SchoolError("不支持的浏览器操作")


def extra(h, session, method, path):
    if path=="/api/web-extension.zip" and method in ("HEAD","GET"):
        folder=Path(__file__).parent/"portal-extension"
        data=io.BytesIO()
        with zipfile.ZipFile(data,"w",zipfile.ZIP_DEFLATED) as archive:
            for entry in sorted(folder.iterdir()):
                if entry.suffix in (".json",".js"):archive.write(entry,entry.name)
        school.write_asset(h,data.getvalue(),"application/zip")
        return True
    if not getattr(session,"web_identity",""):
        return False
    if method=="POST" and path.startswith("/api/uploads/"):
        return school.extra(h,LocalBridge(session),method,path)
    file=re.fullmatch(r"/api/(?:files/(\d+)|office/(\d+)/source)",path)
    media=re.fullmatch(r"/api/media/([\w-]+)",path)
    if method not in ("GET","HEAD") or not (file or media):
        return False
    download=parse_qs(urlsplit(h.path).query).get("download")==["1"]
    with session.lock:
        if file:
            entry=session.web_tickets.get(school.identifier(file[1] or file[2]))
            if not entry or entry[2]<=time.monotonic(): raise school.SchoolError("该资料尚未由学校授权，请在课程页重新打开")
            address,item,_=entry
            name=item["name"]
        else:
            item=session.web_media.get(media[1])
            if not item or item[3]<=time.monotonic():raise school.SchoolError("录播授权已过期")
            address,name,allowed,_=item
            if download and not allowed:raise school.SchoolError("未开放下载")
    school.stream(h,school.Canvas("").download(address,h.headers.get("Range"),authorize=False),name,download)
    return True
