"""Per-Windows-user protection for the two optional saved credentials."""

import ctypes
from ctypes import wintypes
from pathlib import Path
import os
import tempfile
import threading


class Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]


def transform(value, encrypt):
    buffer = ctypes.create_string_buffer(value)
    source = Blob(len(value), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ubyte)))
    output = Blob()
    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    operation = crypt.CryptProtectData if encrypt else crypt.CryptUnprotectData
    operation.argtypes = [
        ctypes.POINTER(Blob),
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(Blob),
    ]
    if not operation(
        ctypes.byref(source), None, None, None, None, 1, ctypes.byref(output)
    ):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(output.data, output.size)
    finally:
        free = ctypes.windll.kernel32.LocalFree
        free.argtypes = [ctypes.c_void_p]
        free.restype = ctypes.c_void_p
        free(output.data)


class Credentials:
    def __init__(self, directory):
        self.lock = threading.RLock()
        self.temporary_academic = None
        self.directory = Path(directory)
        self.directory.mkdir(parents=True, exist_ok=True)

    def path(self, kind):
        if kind not in ("canvas", "ai", "academic", "owner"):
            raise ValueError("未知凭证")
        return self.directory / (kind + ".dpapi")

    def remember_school(self, enabled, *, current=True):
        with self.lock:
            if not enabled and self.temporary_academic is None:
                value = self.read("academic") if current else ""
                self.path("academic").unlink(missing_ok=True)
                self.temporary_academic = value
            elif enabled and self.temporary_academic is not None:
                self._write("academic", self.temporary_academic)
                self.temporary_academic = None

    def read(self, kind):
        with self.lock:
            if kind == "academic" and self.temporary_academic is not None:
                return self.temporary_academic
            return self._read(kind)

    def _read(self, kind):
        try:
            return transform(self.path(kind).read_bytes(), False).decode()
        except (OSError, UnicodeError):
            return ""

    def write(self, kind, value):
        with self.lock:
            if kind == "academic" and self.temporary_academic is not None:
                self.temporary_academic = value
            else:
                self._write(kind, value)

    def _write(self, kind, value):
        target = self.path(kind)
        if not value:
            target.unlink(missing_ok=True)
            return
        encrypted = transform(value.encode(), True)
        with tempfile.NamedTemporaryFile(dir=self.directory, delete=False) as f:
            temp = Path(f.name)
            f.write(encrypted)
        try:
            os.replace(temp, target)
        finally:
            temp.unlink(missing_ok=True)
