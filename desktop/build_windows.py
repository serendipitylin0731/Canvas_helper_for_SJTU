"""Run on Windows with desktop/requirements.txt installed, from any directory."""

from pathlib import Path
import os
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
VERSION = "1.5.10"


def main():
    if os.name != "nt":
        raise SystemExit("请在 Windows x64 的 Python 环境中打包。")
    with tempfile.TemporaryDirectory() as temporary:
        args = [
            sys.executable,
            "-m",
            "PyInstaller",
            "--noconfirm",
            "--clean",
            "--onefile",
            "--windowed",
            "--icon",
            str(root / "desktop/mark.ico"),
            "--name",
            f"Canvas-Helper-{VERSION}-Windows-x64",
            "--distpath",
            str(root / "release" / VERSION),
            "--specpath",
            temporary,
            "--workpath",
            str(Path(temporary) / "build"),
            "--paths",
            str(root),
            "--add-data",
            str(root / "app/src/main/assets") + ";app/src/main/assets",
        ]
        for f in (root / "web").iterdir():
            if (
                f.is_file()
                and f.suffix in (".css", ".js", ".html", ".svg")
                or f.is_dir()
                and f.name in ("vendor", "portal-extension")
            ):
                args.extend(
                    ("--add-data", str(f) + ";web" + ("/" + f.name if f.is_dir() else ""))
                )
        subprocess.run([*args, str(root / "desktop/main.py")], cwd=root, check=True)


if __name__ == "__main__":
    main()
