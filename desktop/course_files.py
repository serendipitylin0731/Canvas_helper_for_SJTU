"""Course materials stored alongside the Windows executable."""
import contextlib
import mimetypes
import os
from pathlib import Path
import re
import stat
import tempfile
import threading
from urllib.parse import quote, unquote

from web.ai import ServiceError

ROUTE = re.compile(r"/api/local-courses/([1-9]\d{0,18})/([1-9]\d{0,18})(?:/files/([^/]+))?", re.ASCII)
TEMP_PREFIX = ".canvas-import-"


def valid_name(name):
    if (not name or name.endswith((" ", ".")) or name.lower().startswith(TEMP_PREFIX)
            or re.search(r'[<>:"/\\|?*\x00-\x1f]', name)
            or re.fullmatch(r"(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])(?:\..*)?", name, re.I)):
        raise ServiceError(400, "Windows 文件名无效。")
    return name


def plain(path, directory=False):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    if getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        return False
    return stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)


def identical(left, right):
    if not plain(right) or left.stat().st_size != right.stat().st_size:
        return False
    with left.open("rb") as a, right.open("rb") as b:
        while True:
            block = a.read(256 * 1024)
            if block != b.read(256 * 1024):
                return False
            if not block:
                return True


class CourseFiles:
    def __init__(self, root):
        self.root = Path(root)
        self.lock = threading.Lock()

    def folder(self, owner, course, *, create=False):
        if not all(re.fullmatch(r"[1-9]\d{0,18}", part, re.ASCII) for part in (owner, course)):
            raise ServiceError(400, "课程目录无效。")
        folder = self.root / owner / course
        for path in (self.root, folder.parent, folder):
            if create:
                path.mkdir(exist_ok=True)
            if not plain(path, directory=True):
                if not create and not path.exists() and not path.is_symlink():
                    return None
                raise ServiceError(403, "本地课程目录不可用。")
        return folder

    def listing(self, owner, course):
        folder = self.folder(owner, course)
        if not folder:
            return []
        rows = []
        for file in folder.iterdir():
            if not file.name.lower().startswith(TEMP_PREFIX) and plain(file):
                with contextlib.suppress(FileNotFoundError):
                    rows.append({"name":file.name, "size":file.stat().st_size,
                                 "mime":mimetypes.guess_type(file.name)[0] or "application/octet-stream"})
        return rows

    def store(self, owner, course, name, stream, size):
        valid_name(name)
        folder = self.folder(owner, course, create=True)
        tmp = None
        try:
            with tempfile.NamedTemporaryFile(dir=folder, prefix=TEMP_PREFIX, delete=False) as out:
                tmp = Path(out.name)
                remaining = size
                while remaining:
                    block = stream.read(min(256 * 1024, remaining))
                    if not block:
                        raise ServiceError(400, "文件传输中断。")
                    out.write(block)
                    remaining -= len(block)
            with self.lock:
                base = Path(name)
                number = 1
                while True:
                    filename = name if number == 1 else f"{base.stem} ({number}){base.suffix}"
                    target = folder / filename
                    if identical(tmp, target):
                        return {"name":filename, "added":False}
                    if not os.path.lexists(target):
                        # On Windows rename is atomic and refuses to replace existing files.
                        try:
                            tmp.rename(target)
                            return {"name":filename, "added":True}
                        except FileExistsError:
                            pass
                    number += 1
        finally:
            if tmp:
                tmp.unlink(missing_ok=True)

    def serve(self, handler, path, owner):
        match = ROUTE.fullmatch(path)
        if not match:
            raise ServiceError(404, "本地文件地址无效。")
        account, course, encoded = match.groups()
        if not owner or str(owner) != account:
            raise ServiceError(403, "本地资料属于其他账号，请重新打开课程。")
        if encoded is None and handler.command == "GET":
            handler.reply_json(200, self.listing(account, course))
            return
        if encoded is None:
            raise ServiceError(405, "此操作不适用于课程目录。")
        name = valid_name(unquote(encoded, errors="strict"))
        if handler.command == "POST":
            length = handler.headers.get("Content-Length", "")
            if handler.headers.get("Transfer-Encoding") or not re.fullmatch(r"[0-9]{1,19}", length):
                raise ServiceError(411, "未能确定文件大小。")
            try:
                result = self.store(account, course, name, handler.rfile, int(length))
            except OSError as exc:
                raise ServiceError(507, "保存失败，请检查程序所在目录的可写权限和剩余空间。") from exc
            handler.reply_json(200, result)
        elif handler.command in ("GET", "HEAD"):
            folder = self.folder(account, course)
            if not folder or not plain(folder / name):
                raise ServiceError(404, "本地文件已移动或删除，请刷新列表。")
            with (folder / name).open("rb") as file:
                send_file(handler, file, name)
        else:
            raise ServiceError(405, "不支持此文件操作。")


def send_file(handler, file, name):
    size = os.fstat(file.fileno()).st_size
    start, end = 0, size - 1
    requested = handler.headers.get("Range")
    if requested:
        interval = re.fullmatch(r"bytes=([0-9]{0,19})-([0-9]{0,19})", requested)
        if interval and any(interval.groups()):
            first, last = interval.groups()
            start = int(first) if first else max(0, size - int(last))
            end = min(int(last), end) if first and last else end
        else:
            start = size
        if start > end:
            handler.send_response(416)
            handler.send_header("Content-Range", f"bytes */{size}")
            handler.send_header("Content-Length", "0")
            handler.end_headers()
            return
    handler.send_response(206 if requested else 200)
    if requested:
        handler.send_header("Content-Range", f"bytes {start}-{end}/{size}")
    mime = mimetypes.guess_type(name)[0] or ""
    safe = mime in {"application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"} or mime.startswith(("audio/", "video/"))
    handler.send_header("Content-Type", mime if safe else "application/octet-stream")
    disposition = "attachment" if handler.path.endswith("?download=1") else "inline"
    handler.send_header("Content-Disposition", f"{disposition}; filename*=UTF-8''{quote(name, safe='')}")
    handler.send_header("Content-Security-Policy", "sandbox; default-src 'none'")
    handler.send_header("Accept-Ranges", "bytes")
    remaining = end - start + 1
    handler.send_header("Content-Length", str(remaining))
    handler.end_headers()
    if handler.command == "GET":
        file.seek(start)
        while remaining:
            block = file.read(min(256 * 1024, remaining))
            if not block:
                break
            handler.wfile.write(block)
            remaining -= len(block)
