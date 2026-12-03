"""Stream a regular file for a GET or HEAD request, including a single byte range."""

import os
import re


def send_ranged_file(handler, file, content_type, extra_headers=()):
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
    handler.send_header("Content-Type", content_type)
    for name, value in extra_headers:
        handler.send_header(name, value)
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
