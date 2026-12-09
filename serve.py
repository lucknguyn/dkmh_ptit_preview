#!/usr/bin/env python3
"""Static server + API cập nhật data.txt / courses.json."""
import json
import os
from http.server import HTTPServer, SimpleHTTPRequestHandler

from convert import DEFAULT_IN, DEFAULT_OUT, parse_txt_text

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("PORT", "8765"))


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=HERE, **kwargs)

    def do_POST(self):
        if self.path != "/api/update-data":
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(length).decode("utf-8")
        courses, failed = parse_txt_text(body)
        if not courses:
            self.send_response(400)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(json.dumps({"ok": False, "error": "Không parse được file"}).encode())
            return
        with open(DEFAULT_IN, "w", encoding="utf-8") as f:
            f.write(body)
        with open(DEFAULT_OUT, "w", encoding="utf-8") as f:
            json.dump(courses, f, ensure_ascii=False, indent=2)
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.end_headers()
        self.wfile.write(json.dumps({
            "ok": True,
            "count": len(courses),
            "failed": len(failed),
        }).encode())

    def log_message(self, fmt, *args):
        if args and "/api/" not in str(args[0]):
            super().log_message(fmt, *args)


def main():
    server = HTTPServer(("", PORT), Handler)
    print(f"http://localhost:{PORT}  (API: POST /api/update-data)")
    server.serve_forever()


if __name__ == "__main__":
    main()
