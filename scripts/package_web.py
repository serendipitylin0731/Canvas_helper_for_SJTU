"""Build the distributable web edition using only tracked product directories."""

from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
VERSION = "1.5.16"


def package():
    release = ROOT / "release" / VERSION
    release.mkdir(parents=True, exist_ok=True)
    web = ROOT / "web"
    extension = web / "portal-extension"
    with ZipFile(
        release / f"Canvas-Helper-{VERSION}-Web.zip", "w", ZIP_DEFLATED
    ) as archive:
        files = [ROOT / "README.md"]
        for module in ("__init__.py", "sso.py", "academic.py", "web_host.py"):
            files.append(ROOT / "desktop" / module)
        files.extend(
            p
            for p in web.iterdir()
            if p.suffix in {".py", ".js", ".css", ".svg", ".html"}
        )
        files.extend(
            p for p in (web / "intro").glob("*")
            if p.suffix in {".webp", ".woff2", ".css", ".js", ".gif"} or p.name == "DMSans-OFL.txt"
        )
        files.extend((web / "vendor").glob("*.zip"))
        files.extend(
            p for p in (ROOT / "app/src/main/assets").rglob("*") if p.is_file()
        )
        if extension.is_dir():
            files.extend(
                p
                for p in extension.rglob("*")
                if p.is_file()
                and p.suffix in {".json", ".js", ".html", ".css", ".md", ".svg"}
            )
        for path in sorted(files):
            archive.write(path, path.relative_to(ROOT))
        host = release / f"Canvas-Helper-{VERSION}-Windows-x64.exe"
        if host.is_file():
            archive.write(host, host.name)
            archive.writestr("启动本机网页版.cmd", (
                '@echo off\r\n"%~dp0' + host.name + '" --open-local-web\r\n'
            ).encode("ascii"))
    if extension.is_dir():
        with ZipFile(
            release / f"Canvas-Helper-{VERSION}-Portal-Extension.zip", "w", ZIP_DEFLATED
        ) as archive:
            for path in sorted(extension.rglob("*")):
                if path.is_file() and path.suffix in {
                    ".json",
                    ".js",
                    ".html",
                    ".css",
                    ".md",
                    ".svg",
                }:
                    archive.write(path, path.relative_to(extension))


if __name__ == "__main__":
    package()
