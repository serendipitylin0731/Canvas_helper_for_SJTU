"""Windows desktop edition: native WebView2 window and a private local backend."""

import argparse
import ctypes
import errno
from http.client import HTTPConnection, HTTPException
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
import webbrowser

from desktop.windows_store import Credentials
from desktop.window_frame import WindowFrame
from desktop.preferences import Preferences
from desktop.academic import Academic
from desktop.course_files import CourseFiles
from desktop.sso import Login
from web import LOCAL_WEB_PORT
from web.ai import config_values
from web.server import App, data_directory


def existing_local_workspace(port):
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request("POST", "/api/device/state", b"{}", {
            "Content-Type": "application/json", "X-Canvas-Helper": "1",
        })
        response = connection.getresponse()
        if response.status != 200 or response.headers.get_content_type() != "application/json":
            return False
        state = json.loads(response.read(8192))
        return isinstance(state, dict) and state.get("platform") == "web" and state.get("localWindowSSO") is True
    except (OSError, HTTPException, ValueError):
        return False
    finally:
        connection.close()


def show_running_desktop(port):
    if not port:
        return False
    conn = HTTPConnection("127.0.0.1", port, timeout=4)
    try:
        conn.request("POST", "/_desktop/show", b"", {"X-Canvas-Helper":"1"})
        response = conn.getresponse()
        return response.status == 200 and json.loads(response.read(512)) == {"shown":True}
    except (OSError, HTTPException, ValueError):
        return False
    finally:
        conn.close()


def open_local_web():
    from desktop import web_host

    directory = data_directory()
    location = Path(sys.executable).parent if getattr(sys, "frozen", False) else Path.cwd()
    settings = config_values(location / ".env")
    for name in ("CANVAS_CLIENT_ID", "CANVAS_CLIENT_SECRET"):
        settings.pop(name, None)
    try:
        app = App(("127.0.0.1", LOCAL_WEB_PORT), directory, settings)
    except OSError as error:
        occupied = error.errno == errno.EADDRINUSE or getattr(error, "winerror", None) in (10048, 10013)
        if not occupied or not existing_local_workspace(LOCAL_WEB_PORT):
            raise
        webbrowser.open(f"http://127.0.0.1:{LOCAL_WEB_PORT}/")
        return 0
    with app:
        web_host.serve(app, open_browser=True)
    return 0


def capture_page(window):
    from System import Action, Convert
    from System.IO import MemoryStream
    from Microsoft.Web.WebView2.Core import CoreWebView2CapturePreviewImageFormat

    view = window.native.webview
    stream = MemoryStream()
    try:
        tasks = []
        def capture():
            tasks.append(view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Jpeg, stream))
        view.Invoke(Action(capture))
        tasks[0].GetAwaiter().GetResult()
        return {"image": "data:image/jpeg;base64," + str(Convert.ToBase64String(stream.ToArray()))}
    finally:
        stream.Dispose()


def run():
    if sys.argv[1:] == ["--open-local-web"]:
        return open_local_web()
    if sys.argv[1:2] == ["--serve-web"]:
        from web.server import main

        return main(sys.argv[2:], native=True)
    import webview

    parser = argparse.ArgumentParser()
    parser.add_argument("--smoke-test", action="store_true")
    args = parser.parse_args()
    scratch = (
        tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        if args.smoke_test
        else None
    )
    directory = Path(scratch.name) if scratch else data_directory() / "desktop"
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    location = (
        Path(sys.executable).parent if getattr(sys, "frozen", False) else Path.cwd()
    )
    config = directory / ".env"
    settings = config_values(config if config.is_file() else location / ".env")
    port_file = directory / "port"
    port = int(port_file.read_text()) if port_file.exists() else 0
    if not scratch and show_running_desktop(port):
        return 0
    preferences = Preferences(directory)
    if not scratch and getattr(sys, "frozen", False):
        entry = preferences.startup_entry()
        if entry and entry != preferences.launch_command():
            preferences.set_startup(True)
    store = Credentials(directory)
    store.remember_school(preferences.remember, current=False)
    if scratch:
        store.write("ai", "local-test")
        if store.read("ai") != "local-test":
            raise RuntimeError("Windows 凭证读写失败")
        store.write("ai", "")
    server = App(("127.0.0.1", port), directory, settings, desktop_store=store)
    server.course_files = CourseFiles((directory if scratch else location) / "课程资料")
    server.desktop_academic = Academic(store)
    server.desktop_sso = Login(server.desktop_academic)
    server.auto_sso = not args.smoke_test
    try:
        port_file.write_text(str(server.server_port))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        webview.settings["DRAG_REGION_DIRECT_TARGET_ONLY"] = True
        webview.settings["ALLOW_DOWNLOADS"] = True
        webview.settings["ALLOW_FILE_URLS"] = False
        url = f"http://127.0.0.1:{server.server_port}/_desktop/{server.launch_code}"
        window = webview.create_window(
            "Canvas Helper",
            url,
            width=1080,
            height=800,
            min_size=(480, 480),
            text_select=True,
            frameless=True,
            easy_drag=False,
            hidden=args.smoke_test,
        )
        server.window_frame = WindowFrame(window, preferences, smoke=args.smoke_test)
        server.clear_browser_cookies = window.clear_cookies
        server.capture_page = lambda: capture_page(window)
        passed = []

        def check():
            try:
                for unused in range(60):
                    try:
                        if window.evaluate_js(
                            "!!document.querySelector('#tabs button, [data-sso-login]') && typeof Device.invoke==='function' && !!window.CourseAssistant"
                        ):
                            passed.append(True)
                            break
                    except Exception:
                        pass
                    time.sleep(0.3)
            finally:
                window.destroy()

        webview.start(
            check if args.smoke_test else None,
            gui="edgechromium",
            private_mode=False,
            storage_path=str(directory / "browser"),
        )
        return 0 if not args.smoke_test or passed else 1
    finally:
        server.shutdown()
        server.server_close()
        if scratch:
            scratch.cleanup()


if __name__ == "__main__":
    try:
        sys.exit(run())
    except Exception as exc:
        if "--smoke-test" not in sys.argv and "--serve-web" not in sys.argv:
            message = (
                "本机端口已被占用，请关闭占用端口的程序再重试。"
                if isinstance(exc, OSError) and getattr(exc, "winerror", None) == 10048
                else "请检查 Microsoft Edge WebView2 运行时及本地配置。"
            )
            ctypes.windll.user32.MessageBoxW(
                None, message, "Canvas Helper 启动失败", 16
            )
        sys.exit(1)
