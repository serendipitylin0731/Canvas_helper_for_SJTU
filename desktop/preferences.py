"""Per-user Windows desktop preferences and the sign-in startup entry."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading


class Preferences:
    def __init__(self, directory, run_key=r"Software\Microsoft\Windows\CurrentVersion\Run"):
        self.file = Path(directory) / "window.json"
        self.run_key = run_key
        self.lock = threading.RLock()
        try:
            saved = json.loads(self.file.read_text("utf-8"))
        except (OSError, ValueError):
            saved = {}
        if not isinstance(saved, dict):
            saved = {}
        self.remember = saved.get("rememberLogin", True) is not False
        self.closing = saved.get("closeBehavior", "ask")
        if self.closing not in ("ask", "tray", "quit"):
            self.closing = "ask"

    @staticmethod
    def launch_command():
        args = [sys.executable]
        if not getattr(sys, "frozen", False):
            # Use the repo as the module root when run from source at Windows sign-in.
            args += ["-c", f"import runpy,sys;sys.path.insert(0,{str(Path(__file__).resolve().parents[1])!r});runpy.run_module('desktop.main',run_name='__main__')"]
        return subprocess.list2cmdline(args)

    def startup_entry(self):
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, self.run_key) as key:
                return winreg.QueryValueEx(key, "CanvasHelper")[0]
        except FileNotFoundError:
            return ""

    def set_startup(self, enabled):
        import winreg
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, self.run_key, 0, winreg.KEY_SET_VALUE) as key:
            if enabled:
                winreg.SetValueEx(key, "CanvasHelper", 0, winreg.REG_SZ, self.launch_command())
            else:
                try:
                    winreg.DeleteValue(key, "CanvasHelper")
                except FileNotFoundError:
                    pass

    def values(self):
        with self.lock:
            return {"autoStart":bool(self.startup_entry()), "rememberLogin":self.remember, "closeBehavior":self.closing}

    def change(self, name, value):
        with self.lock:
            if name == "autoStart" and type(value) is bool:
                self.set_startup(value)
            else:
                remember, closing = self.remember, self.closing
                if name == "rememberLogin" and type(value) is bool:
                    remember = value
                elif name == "closeBehavior" and value in ("ask", "tray", "quit"):
                    closing = value
                else:
                    raise ValueError("无效的桌面设置")
                with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=self.file.parent, delete=False) as f:
                    tmp = Path(f.name)
                    json.dump({"rememberLogin":remember, "closeBehavior":closing}, f)
                try:
                    os.replace(tmp, self.file)
                finally:
                    tmp.unlink(missing_ok=True)
                self.remember, self.closing = remember, closing
            return self.values()
