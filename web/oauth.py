"""Canvas authorization-code flow for registered, hosted Canvas Helper installations."""

import hmac
import json
import secrets
import time
from urllib.parse import urlencode

from . import school
from .ai import ServiceError


class CanvasOAuth:
    def __init__(self, settings, origin):
        self.client_id = settings.get("CANVAS_CLIENT_ID", "")
        self.secret = settings.get("CANVAS_CLIENT_SECRET", "")
        self.callback = origin + "/auth/canvas/callback"

    @property
    def configured(self):
        return bool(self.client_id and self.secret)

    def start(self, session, origin=None):
        if not self.configured:
            raise ServiceError(
                409,
                "当前服务没有可用的学校认证入口。请在支持学校登录窗口的本机运行，或由管理员配置 Canvas OAuth。",
            )
        nonce = secrets.token_urlsafe(36)
        callback = origin + "/auth/canvas/callback" if origin else self.callback
        session.oauth_flow = (nonce, time.monotonic() + 300, callback)
        url = (
            school.CANVAS
            + "/login/oauth2/auth?"
            + urlencode(
                {
                    "client_id": self.client_id,
                    "redirect_uri": callback,
                    "state": nonce,
                    "response_type": "code",
                    "purpose": "Canvas Helper 课程、作业和课件",
                }
            )
        )
        return nonce, url

    def exchange(self, **fields):
        params = {"client_id": self.client_id, "client_secret": self.secret, **fields}
        with school.call_http(
            school.opener(),
            school.CANVAS + "/login/oauth2/token",
            method="POST",
            body=urlencode(params).encode(),
            headers={
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
            },
        ) as resp:
            if resp.status in (400, 401, 403):
                raise ServiceError(
                    401, "Canvas 授权无效或已撤销，请重新使用 jAccount 授权。"
                )
            if resp.status != 200:
                raise ServiceError(502, "Canvas 授权服务暂时不可用。")
            result = json.loads(school.limited(resp, 65536))
        if (
            not isinstance(result, dict)
            or not isinstance(result.get("access_token"), str)
            or not result["access_token"]
        ):
            raise ServiceError(502, "Canvas 没有返回授权结果。")
        return result

    def bind(self, session, result):
        token = result["access_token"]
        profile = school.Canvas(token).get("users/self/profile")
        user = str(school.identifier(profile["id"]))
        previous = session.school.user or session.school.web_identity
        if previous and previous != user:
            raise ServiceError(409, "学校账号已切换，请先退出 Canvas Helper 后再登录。")
        rotated = result.get("refresh_token") or session.refresh_token
        if session.school.web_identity or session.school.canvas_cookie:
            session.school.reset()
        session.school.user, session.school.token, session.school.connected = (
            user,
            token,
            True,
        )
        session.refresh_token = rotated
        session.oauth_expiry = time.monotonic() + max(
            1, int(result.get("expires_in") or 3600)
        )

    def finish(self, session, state, code):
        flow = session.oauth_flow
        session.oauth_flow = None
        if (
            not flow
            or time.monotonic() > flow[1]
            or not hmac.compare_digest(flow[0].encode(), state.encode())
        ):
            raise ServiceError(403, "登录请求已过期，请从应用重新登录。")
        if not code or len(code) > 4096:
            raise ServiceError(401, "未完成 Canvas 授权。")
        result = self.exchange(
            grant_type="authorization_code", code=code, redirect_uri=flow[2]
        )
        self.bind(session, result)

    def refresh(self, session):
        if session.refresh_token and time.monotonic() + 30 >= session.oauth_expiry:
            with session.lock:
                if (
                    not session.refresh_token
                    or time.monotonic() + 30 < session.oauth_expiry
                ):
                    return
                try:
                    self.bind(
                        session,
                        self.exchange(
                            grant_type="refresh_token",
                            refresh_token=session.refresh_token,
                        ),
                    )
                except ServiceError as e:
                    if e.status == 401:
                        session.school.connected = False
                        session.refresh_token = ""
                        session.school.token = ""
                    raise
