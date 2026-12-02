"""Run the loopback web service in a process that owns its school login window."""

import os
from pathlib import Path
import platform
import subprocess
import sys


from . import VERSION

WINDOWS_HOST = f"Canvas-Helper-{VERSION}-Windows-x64.exe"


def is_wsl():
    return sys.platform == "linux" and "microsoft" in platform.release().lower()


def bundled_host(root):
    if os.name != "nt" and not is_wsl():
        return None
    for path in (root / WINDOWS_HOST, root / "release" / VERSION / WINDOWS_HOST, root / "release" / WINDOWS_HOST):
        if path.is_file():
            return path
    return None


def launch_bundle(binary, port, env_file, directory):
    def native_path(path):
        value = str(path.resolve())
        if is_wsl():
            return subprocess.check_output(["wslpath", "-w", value], text=True).strip()
        return value

    command = [str(binary), "--serve-web", "--port", str(port), "--env-file", native_path(env_file)]
    if directory is not None:
        command.extend(["--data-dir", native_path(directory)])
    process = subprocess.Popen(command)
    try:
        return process.wait()
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait()
