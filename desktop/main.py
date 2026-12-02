"""Windows desktop edition: native WebView2 window and a private local backend."""

import argparse
import ctypes
from pathlib import Path
import sys
import tempfile
import threading
import time

from desktop.windows_store import Credentials
from desktop.academic import Academic
from desktop.sso import Login
from web.ai import config_values
from web.server import App, data_directory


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
    store = Credentials(directory)
    if scratch:
        store.write("ai", "local-test")
        if store.read("ai") != "local-test":
            raise RuntimeError("Windows 凭证读写失败")
        store.write("ai", "")
    server = App(("127.0.0.1", port), directory, settings, desktop_store=store)
    server.desktop_academic = Academic(store)
    server.desktop_sso = Login(server.desktop_academic)
    server.auto_sso = not args.smoke_test
    try:
        port_file.write_text(str(server.server_port))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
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
            hidden=args.smoke_test,
        )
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
                "请先关闭已打开的 Canvas Helper。"
                if isinstance(exc, OSError) and getattr(exc, "winerror", None) == 10048
                else "请检查 Microsoft Edge WebView2 运行时及本地配置。"
            )
            ctypes.windll.user32.MessageBoxW(
                None, message, "Canvas Helper 启动失败", 16
            )
        sys.exit(1)
