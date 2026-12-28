#!/usr/bin/env python3
"""예산 달력 앱의 로컬 서버예요.

`budget.json`을 읽고 `/api/budget`으로 전체 배열을 검증한 뒤 임시 파일 후 교체해요.
추출·OCR·텍스트 자동 추출 API는 이 앱에서 제공하지 않아요.
"""

import datetime
import hashlib
import json
import math
import os
import re
import threading
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUDGET_PATH = os.path.join(ROOT, "budget.json")
HOST = "127.0.0.1"
PORT = int(os.environ.get("PORT", "8770"))

ALLOWED_KEYS = {"id", "date", "amount", "type", "memo", "payment_method", "category"}
CATEGORY_CODES = {"food", "transport", "leisure", "household", "housing_fixed", "other"}
DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
WRITE_LOCK = threading.Lock()


def fingerprint(data):
    canonical = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _validate_entry(entry, seen, index):
    position = index + 1
    if not isinstance(entry, dict):
        return f"{position}번째 항목이 객체가 아니에요."
    extra = sorted(set(entry) - ALLOWED_KEYS)
    if extra:
        return f"{position}번째 항목에 스키마에 없는 키가 있어요: {', '.join(extra)}"
    entry_id = entry.get("id")
    if not isinstance(entry_id, str) or not entry_id.strip():
        return f"{position}번째 항목의 id가 비어 있어요."
    if entry_id in seen:
        return f"id가 중복돼요: {entry_id}"
    seen.add(entry_id)
    date = entry.get("date")
    if not isinstance(date, str) or not DATE_RE.match(date):
        return f"{position}번째 항목의 date가 YYYY-MM-DD 형식이 아니에요."
    try:
        datetime.date.fromisoformat(date)
    except ValueError:
        return f"{position}번째 항목의 date가 존재하지 않는 날짜예요."
    amount = entry.get("amount")
    if isinstance(amount, bool) or not isinstance(amount, (int, float)):
        return f"{position}번째 항목의 amount는 숫자여야 해요."
    if isinstance(amount, float) and not math.isfinite(amount):
        return f"{position}번째 항목의 amount가 유한한 숫자가 아니에요."
    if amount <= 0:
        return f"{position}번째 항목의 amount는 0보다 커야 해요."
    type_ = entry.get("type")
    if type_ not in ("expense", "income"):
        return f"{position}번째 항목의 type이 올바르지 않아요."
    if "memo" in entry and not isinstance(entry["memo"], str):
        return f"{position}번째 항목의 memo는 문자열이어야 해요."
    if type_ == "income":
        if "payment_method" in entry:
            return f"{position}번째 수입 항목에는 payment_method가 없어요."
        if "category" in entry:
            return f"{position}번째 수입 항목에는 category가 없어요."
    else:
        method = entry.get("payment_method")
        if not isinstance(method, str) or not method.strip():
            return f"{position}번째 지출 항목에는 payment_method가 필요해요."
        category = entry.get("category")
        if not isinstance(category, str) or category not in CATEGORY_CODES:
            return f"{position}번째 지출 항목의 category는 정의된 6개 값 중 하나여야 해요."
    return ""


def validate_budget(data):
    if not isinstance(data, list):
        return "budget must be a list"
    seen = set()
    for index, entry in enumerate(data):
        error = _validate_entry(entry, seen, index)
        if error:
            return error
    return ""


class BudgetHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def _send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_POST(self):
        if self.path != "/api/budget":
            self._send_json(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
        except ValueError:
            self._send_json(400, {"error": "요청 형식이 올바르지 않아요."})
            return
        if length <= 0:
            self._send_json(400, {"error": "요청 본문이 필요해요."})
            return
        try:
            data = json.loads(self.rfile.read(length))
        except (ValueError, json.JSONDecodeError):
            self._send_json(400, {"error": "invalid json"})
            return

        error = validate_budget(data)
        if error:
            self._send_json(400, {"error": error})
            return

        base_hash = self.headers.get("X-Base-Hash")
        with WRITE_LOCK:
            try:
                with open(BUDGET_PATH, encoding="utf-8") as handle:
                    current_data = json.load(handle)
                current_hash = fingerprint(current_data)
            except (OSError, ValueError):
                current_hash = None

            if base_hash and current_hash != base_hash:
                self._send_json(409, {"error": "다른 곳에서 먼저 저장됐어요. 다시 불러온 뒤 다시 시도해요."})
                return

            temporary = BUDGET_PATH + ".tmp." + str(os.getpid()) + "." + uuid.uuid4().hex
            try:
                with open(temporary, "w", encoding="utf-8") as handle:
                    json.dump(data, handle, ensure_ascii=False, indent=2)
                    handle.write("\n")
                os.replace(temporary, BUDGET_PATH)
            except OSError as error:
                try:
                    if os.path.exists(temporary):
                        os.remove(temporary)
                except OSError:
                    pass
                self._send_json(500, {"error": str(error)})
                return

        self._send_json(200, {"ok": True, "count": len(data)})

    def _is_protected_path(self):
        path = self.path.split("?", 1)[0]
        return path == "/.env" or path.startswith("/.env.") or path.startswith("/.git")

    def do_GET(self):
        if self._is_protected_path():
            self._send_json(404, {"error": "not found"})
            return
        super().do_GET()

    def do_HEAD(self):
        if self._is_protected_path():
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        super().do_HEAD()

    def log_message(self, fmt, *args):
        print("%s - %s" % (self.address_string(), fmt % args))


def main():
    server = ThreadingHTTPServer((HOST, PORT), BudgetHandler)
    print("http://%s:%d/app/index.html" % (HOST, PORT))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()