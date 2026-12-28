#!/usr/bin/env python3
"""테스트용: /budget.json만 일시적으로 503을 돌려주는 프록시예요.

실제 예산 파일은 건드리지 않고, 앱과 저장은 8771의 테스트 서버에 넘겨요.
"""

import os
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.join(ROOT, "app")
UPSTREAM = "http://127.0.0.1:8771"
STATE_FILE = os.path.join(ROOT, "_load-fail.flag")


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body, ctype="application/json; charset=utf-8"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _proxy(self, method):
        length = int(self.headers.get("Content-Length", 0) or 0)
        body = self.rfile.read(length) if length else None
        request = urllib.request.Request(UPSTREAM + self.path, data=body, method=method)
        for key, value in self.headers.items():
            if key.lower() not in ("host", "content-length", "connection"):
                request.add_header(key, value)
        try:
            with urllib.request.urlopen(request) as response:
                self._send(response.status, response.read(),
                           response.headers.get("Content-Type", "application/json"))
        except urllib.error.HTTPError as error:
            self._send(error.code, error.read(), error.headers.get("Content-Type") or "application/json")

    def do_GET(self):
        if self.path.split("?")[0] == "/budget.json":
            if os.path.exists(STATE_FILE):
                self._send(503, b'{"error":"temporary load failure"}')
                return
            self._proxy("GET")
            return
        if self.path.startswith("/api/"):
            self._proxy("GET")
            return
        relative = self.path.lstrip("/")
        if relative.startswith("app/"):
            relative = relative[len("app/"):]
        path = os.path.join(APP_DIR, relative or "index.html")
        if os.path.isfile(path):
            with open(path, "rb") as handle:
                body = handle.read()
            ctype = "text/html; charset=utf-8" if path.endswith(".html") else "application/octet-stream"
            self._send(200, body, ctype)
            return
        self._send(404, b"not found")

    def do_POST(self):
        self._proxy("POST")


ThreadingHTTPServer(("127.0.0.1", 8773), Handler).serve_forever()