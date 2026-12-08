"""Read-only teaching portal access after the student signs in to the official site."""

import datetime as dt
import http.client
import json
import threading
import time
from urllib.parse import urlencode, urlsplit

from web.ai import ServiceError
from web import school

SITE = "https://i.sjtu.edu.cn"
GRADE = "/cjcx/cjcx_cxDgXscj.html?doType=query&gnmkdm=N305005"
LESSON = "/kbcx/xskbcx_cxXsKb.html?gnmkdm=N2151"
ROSTER = "/xkcx/xkmdcx_cxXkmdcxIndex.html?doType=query&gnmkdm=N255010"
EXAM = "/kwgl/kscx_cxXsksxxIndex.html?doType=query&gnmkdm=N358105"
COURSE_KEYS = "kcmc xf xnm xqm kch jxb_id".split()
GRADE_KEYS = "kcmc cj xf jd xnm xqm xnmmc xqmmc kch jxb_id".split()
LESSON_KEYS = "kcmc kch xf jxb_id jxbmc xqj jcs jc zcd cdmc xm xqmc".split()
EXAM_KEYS = "kcmc kch kssj ksrq ksmc cdxqmc xqmc cdmc zwh ksfs ksbz bz1".split()


def term():
    now = dt.datetime.now(dt.timezone(dt.timedelta(hours=8)))
    return (
        now.year if now.month >= 9 else now.year - 1,
        3 if now.month >= 9 or now.month == 1 else 16 if now.month >= 7 else 12,
    )


def select(rows, keys):
    return [
        {k: r[k] for k in keys if isinstance(r.get(k), (int, float, str))}
        for r in rows
        if isinstance(r, dict)
    ]


def query(cookie, grade, values, *, timeout=35, roster=False, exam=False):
    if not cookie:
        raise ServiceError(401, "请登录教学信息服务网。")
    with school.call_http(
        school.opener(),
        SITE + (EXAM if exam else ROSTER if roster else GRADE if grade else LESSON),
        method="POST",
        body=urlencode(values).encode(),
        timeout=timeout,
        headers={
            "Cookie": cookie,
            "Referer": SITE + "/",
            "Content-Type": "application/x-www-form-urlencoded",
            "X-Requested-With": "XMLHttpRequest",
        },
    ) as response:
        if response.status == 901 or response.headers.get("sessionstatus", "").lower() == "timeout":
            raise ServiceError(401, "教务会话已过期，请重新登录。")
        if response.status >= 500:
            raise ServiceError(502, "教务服务暂时不可用，请稍后同步。")
        if response.status != 200:
            raise ServiceError(401, "教务会话已过期，请重新登录。")
        try:
            obj = json.loads(school.limited(response, 8 * 1024 * 1024))
            if not isinstance(obj.get("items" if grade or exam else "kbList"), list):
                raise ValueError()
        except (OSError, http.client.HTTPException) as err:
            raise ServiceError(502, "教务响应中断，请稍后同步。") from err
        except (ValueError, AttributeError):
            if exam:
                raise ServiceError(502, "教务未返回有效的考试安排，请稍后重试。") from None
            raise ServiceError(401, "请完成学校登录后再同步。") from None
        return obj


def verify_student(record, expected):
    verify_owner(record.get("xsxx") or {}, expected)


def verify_owner(info, expected):
    student = str(info.get("xh") or info.get("XH") or "").strip()
    if student.isdigit() and expected and student not in expected:
        raise ServiceError(
            409, "Canvas 与教务显示的学号不同，请退出后选择同一 jAccount。"
        )


def validate_term(year, part):
    if type(year) != int or not 1980 <= year <= 2100 or part not in (3, 12, 16):
        raise ServiceError(400, "学期参数无效。")


def lessons(cookie, year, part, *, expected=None):
    validate_term(year, part)
    obj = query(cookie, False, {"xnm": year, "xqm": part, "kzlx": "ck"})
    if expected:
        verify_student(obj, expected)
    return {
        "lessons": select(obj["kbList"], LESSON_KEYS),
        "start": obj.get("xqksrq") or (obj.get("xsxx") or {}).get("xqksrq", ""),
    }


def exams(cookie, year, part, *, expected=None):
    validate_term(year, part)
    rows = []
    for page in range(1, 21):
        data = query(cookie, False, {
            "xnm": year, "xqm": part, "ksmcdmb_id": "", "kch": "", "kc": "", "ksrq": "",
            "kkbm_id": "", "_search": "false", "queryModel.showCount": 100,
            "queryModel.sortOrder": "asc", "queryModel.currentPage": page,
        }, exam=True)
        for row in data["items"]:
            if not isinstance(row, dict):
                raise ServiceError(502, "教务考试安排格式有误。")
            verify_owner(row, expected)
        rows.extend(select(data["items"], EXAM_KEYS))
        last = data.get("totalPage")
        if (page >= int(last) if str(last).isdigit() else len(data["items"]) < 100):
            return rows
    raise ServiceError(502, "考试安排分页异常，请稍后重试。")


def grades(cookie, *, student=None):
    rows = []
    for page in range(1, 201):
        params = {"xnm":"", "xqm":"", "_search":"false", "queryModel.showCount":100,
                  "queryModel.currentPage":page, "queryModel.sortName":"", "queryModel.sortOrder":"asc"}
        if student is None:
            obj = query(cookie, True, params)
        else:
            obj = query(cookie, True, {**params, "xh":student}, roster=True)
            if any(str(row.get("xh") or row.get("XH") or "").strip() != student for row in obj["items"]):
                raise ServiceError(409, "选课名单与当前教务学号不同，请重新登录。")
        rows.extend(select(obj["items"], GRADE_KEYS if student is None else COURSE_KEYS))
        if (page >= int(obj["totalPage"]) if obj.get("totalPage") is not None else len(obj["items"]) < 100):
            return rows
    raise ServiceError(502, "教务列表分页未结束，请稍后重试。")


CAMPUS="https://calendar.sjtu.edu.cn"
def campus_week(cookie, start):
    try:
        first=dt.date.fromisoformat(start)
        if first.isoformat()!=start: raise ValueError()
    except (TypeError,ValueError):
        raise ServiceError(400,"日程日期无效") from None
    last=first+dt.timedelta(days=6)
    query=urlencode({"startDate":str(first)+" 00:00","endDate":str(last)+" 23:59","weekly":"false","ids":""})
    if not cookie: raise ServiceError(401,"请先连接交我办日程")
    with school.call_http(school.opener(),CAMPUS+"/api/event/list?"+query,
            headers={"Cookie":cookie,"Accept":"application/json","Referer":CAMPUS+"/ui/calendar"},timeout=12) as resp:
        if resp.status>=500 or resp.status==429:
            raise ServiceError(502,"交我办日历暂时不可用")
        if resp.status!=200 or "json" not in resp.headers.get("Content-Type",""):
            raise ServiceError(401,"交我办日历登录已过期，请重新连接")
        data=school.read_json(resp)
    if not data.get("success") or not isinstance(data.get("data",{}).get("events"),list):
        raise ServiceError(502,"交我办没有返回日程列表")
    return select(data["data"]["events"],"eventId calendarId title titleEn startTime endTime allDay location locationEn calendarName sourceName eventType src courseCode kch".split())


class Academic:
    def __init__(self, store, *, cancelled=None):
        self.store = store
        self.lock = threading.Lock()
        self.epoch = 0
        self.expected_students = set()
        self.cancelled = cancelled
        self.calendar_cookie = ""
        self.calendar_reads = threading.Lock()

    def clear(self):
        with self.lock:
            self.epoch += 1
            self.expected_students.clear()
            self.calendar_cookie = ""
            self.store.write("academic", "")

    def sign_in(self, calendar_start=None, *, interactive=True, generation=None):
        import webview
        from .sso import present_login, scoped_cookie, teaching_profile

        with self.lock:
            if generation is not None and generation != self.epoch:
                return False
            generation = self.epoch
            if self.cancelled is not None and self.cancelled.is_set():
                return False
        closed = threading.Event()
        window = webview.create_window(
            "交我办日程" if calendar_start else "交大教学信息服务网 · 完成登录后自动返回",
            CAMPUS+"/ui/calendar" if calendar_start else SITE + "/jaccountlogin",
            width=900,
            height=740,
            hidden=not interactive,
            focus=interactive,
            on_top=interactive,
        )
        window.events.closed += closed.set
        try:
            if interactive:
                present_login(window)
            last_cookie = None
            last_try = 0
            deadline=time.monotonic()+(300 if interactive else 12)
            while time.monotonic()<deadline:
                if closed.wait(0.35):
                    return False
                with self.lock:
                    if generation != self.epoch:
                        return False
                location = urlsplit(window.get_current_url() or "")
                if not interactive and location.hostname=="jaccount.sjtu.edu.cn" and location.path.rstrip("/")=="/jaccount/jalogin":
                    break
                domain="calendar.sjtu.edu.cn" if calendar_start else "i.sjtu.edu.cn"
                if location.scheme != "https" or location.netloc != domain:
                    continue
                cookie = scoped_cookie(window, domain)
                if not cookie or (
                    last_cookie == cookie and time.monotonic() - last_try < 10
                ):
                    continue
                last_cookie, last_try = cookie, time.monotonic()
                try:
                    if calendar_start:
                        rows=campus_week(cookie,calendar_start)
                        with self.lock:
                            if generation!=self.epoch: raise ServiceError(409,"学校账号已切换")
                            self.calendar_cookie=cookie
                        return rows
                    data = teaching_profile(cookie, min(35, max(0.1, deadline - time.monotonic())))
                    verify_student(data, self.expected_students)
                except ServiceError as err:
                    if err.status == 409:
                        raise
                    continue
                except (school.SchoolError, TimeoutError):
                    continue
                with self.lock:
                    if generation != self.epoch:
                        return False
                    self.store.write("academic", cookie)
                return True
            if calendar_start:
                raise ServiceError(401, "交我办日历需要重新登录")
            raise ServiceError(408, "教务登录超时，可重新打开登录窗口。")
        finally:
            if not closed.is_set():
                window.destroy()

    def calendar_events(self, start, allow_sso):
        generation = self.epoch
        def check_owner():
            if self.epoch != generation or (self.cancelled and self.cancelled.is_set()):
                raise ServiceError(409, "学校账号已更改")
        with self.calendar_reads:
            check_owner()
            try:
                rows = campus_week(self.calendar_cookie, start)
            except ServiceError as error:
                if error.status != 401 or not allow_sso:
                    raise
                check_owner()
                rows = self.sign_in(start, interactive=False)
            check_owner()
            return rows

    def handle(self, op, args, *, calendar_sso=False):
        if op=="campusEvents":
            return self.calendar_events(args.get("start"),calendar_sso)
        if op=="campusConnect":
            return self.sign_in(args["start"])
        if op == "academicLogin":
            with self.lock:
                self.epoch += 1
            return self.sign_in()
        with self.lock:
            generation = self.epoch
            cookie = self.store.read("academic")
        if op in ("academicSession", "resumeAcademic"):
            year, part = term()
            retry_login = op == "resumeAcademic" and args.get("round") == 2
            try:
                current = None
                if cookie:
                    try:
                        current = lessons(cookie, year, part, expected=self.expected_students)
                    except ServiceError as error:
                        if not retry_login or error.status != 401:
                            raise
                if current is None:
                    if not retry_login or not self.sign_in(interactive=False, generation=generation):
                        return False if op == "academicSession" else None
                    with self.lock:
                        if generation != self.epoch:
                            return None
                        cookie = self.store.read("academic")
                    current = lessons(cookie, year, part, expected=self.expected_students)
                if op == "academicSession":
                    return True
                result = {"year": year, "part": part, "term": current}
                try:
                    result["grades"] = grades(cookie)
                except (ServiceError, school.SchoolError):
                    pass
                with self.lock:
                    return result if generation == self.epoch else None
            except ServiceError as error:
                if error.status == 409 and op == "resumeAcademic":
                    return {"retryable": False}
                return False if op == "academicSession" else None
            except school.SchoolError:
                return False if op == "academicSession" else None
        if op == "academicCourses":
            year, part = term()
            record = query(cookie, False, {"xnm":year, "xqm":part, "kzlx":"ck"})
            verify_student(record, self.expected_students)
            info = record.get("xsxx") or {}
            student = str(info.get("xh") or info.get("XH") or "").strip()
            if not student:
                raise ServiceError(409, "教务未返回当前学号，无法读取个人选课名单。")
            return grades(cookie, student=student)
        if op == "lessons":
            return lessons(cookie, args.get("year"), args.get("part"))
        if op == "exams":
            rows = exams(cookie, args.get("year"), args.get("part"), expected=self.expected_students)
            with self.lock:
                if generation != self.epoch:
                    raise ServiceError(401, "学校账号已更改，请重新登录。")
            return rows
        return grades(cookie)
