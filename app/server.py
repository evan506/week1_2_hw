#!/usr/bin/env python3
"""결제 문자/이미지에서 5개 지표를 뽑아 확인 팝업 승인 결과를 budget.json에 기록하는 서버예요.

브라우저에서 file://로 열면 budget.json을 직접 쓸 수 없어서 이 서버로 열어요.
POST /api/extract는 이미지를 Upstage Document OCR(ocr)로 읽고,
POST /api/extract-text는 비교/진단용 텍스트 1건을 Solar Chat Completions 구조화 출력으로 읽어 와요.
앱 텍스트 추출은 규칙 파서를 사용해요. API 키는 .env.local에서만 읽고
응답이나 로그에 남기지 않아요.
"""

import base64
import json
import os
import re
import urllib.error
import urllib.request
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUDGET_PATH = os.path.join(ROOT, "budget.json")
HOST = "127.0.0.1"
PORT = int(os.environ.get("PORT", "8770"))
OCR_URL = "https://api.upstage.ai/v1/document-digitization"
MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_EXTRACT_BYTES = MAX_IMAGE_BYTES * 2 + 4096
REQUEST_TIMEOUT = 120
ALLOWED_IMAGE_TYPES = {"image/png", "image/jpeg", "image/webp", "image/gif"}

# 텍스트 추출은 별도 환경변수로 테스트용 업스트림을 가리킬 수 있어요. 기본값은 공식 주소예요.
TEXT_UPSTREAM_URL = (
    os.environ.get("UPSTAGE_TEXT_BASE_URL")
    or os.environ.get("UPSTAGE_BASE_URL")
    or "https://api.upstage.ai/v1"
).rstrip("/")
TEXT_MODEL = os.environ.get("UPSTAGE_MODEL") or "solar-pro4"
TEXT_TIMEOUT = float(os.environ.get("UPSTAGE_TEXT_TIMEOUT", "30"))
TEXT_MAX_CHARS = 4000

EXTRACT_TEXT_SCHEMA = {
    "type": "object",
    "properties": {
        "is_payment": {"type": "boolean"},
        "reason": {"type": "string"},
        "amount": {"type": ["string", "null"]},
        "merchant": {"type": ["string", "null"]},
        "product": {"type": ["string", "null"]},
        "paid_at": {"type": ["string", "null"]},
        "payment_method": {"type": ["string", "null"]},
    },
    "required": [
        "is_payment",
        "reason",
        "amount",
        "merchant",
        "product",
        "paid_at",
        "payment_method",
    ],
    "additionalProperties": False,
}

EXTRACT_TEXT_SYSTEM = (
    "당신은 결제 문자를 읽고 구조화된 정보를 추출하는 추출기예요. "
    "응답은 반드시 주어진 JSON 스키마에 맞는 JSON 하나여야 해요. "
    "결제 문자이면 is_payment를 true로 하고 결제 금액·구매처·상품명·결제 일시·결제 수단을 채워요. "
    "결제가 아니거나 글자를 읽을 수 없으면 is_payment를 false로 하고 사유를 채우며 5개 값은 모두 빈 문자열로 둬요. "
    "금액은 콤마와 '원'을 뺀 숫자만, 결제 일시는 'YYYY-MM-DD HH:MM' 형식으로, 나머지는 앞뒤와 중복 공백을 정리한 문자열로 주세요. "
    "없는 값을 추론하거나 만들지 말고, 가림 문자나 깨진 글자는 채우지 말고 판독 불가로 처리해요."
)


def _clean_text(value):
    if value is None:
        return ""
    return re.sub(r"\s+", " ", str(value)).strip()


def _normalize_amount(value):
    return re.sub(r"\D", "", _clean_text(value))


def _normalize_datetime(value):
    text = _clean_text(value)
    matched = re.search(
        r"(\d{4})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})\.?\s*[T\s]+\s*(\d{1,2})\s*[:：]\s*(\d{2})",
        text,
    )
    if not matched:
        return ""
    return (
        matched.group(1)
        + "-"
        + str(int(matched.group(2))).zfill(2)
        + "-"
        + str(int(matched.group(3))).zfill(2)
        + " "
        + str(int(matched.group(4))).zfill(2)
        + ":"
        + matched.group(5)
    )


def normalize_extract_payload(data):
    """업스트림 JSON 응답을 내부 규격(5개 값 + 여부/사유)으로 바꿔요."""
    if not isinstance(data, dict):
        raise ValueError("응답이 객체가 아니에요.")
    is_payment = data.get("is_payment")
    if not isinstance(is_payment, bool):
        raise ValueError("is_payment가 불리언이 아니에요.")
    reason = _clean_text(data.get("reason"))
    values = {
        "amount": _normalize_amount(data.get("amount")),
        "merchant": _clean_text(data.get("merchant")),
        "product": _clean_text(data.get("product")),
        "paid_at": _normalize_datetime(data.get("paid_at")),
        "payment_method": _clean_text(data.get("payment_method")),
    }
    if not is_payment or not any(values.values()):
        if not reason:
            reason = "값을 읽을 수 없어요"
        return {"is_payment": False, "reason": reason, **{key: "" for key in values}}
    return {"is_payment": True, "reason": reason, **values}


def load_api_key():
    path = os.path.join(ROOT, ".env.local")
    try:
        with open(path, encoding="utf-8") as handle:
            for line in handle:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                name, value = line.split("=", 1)
                if name.strip() == "upstage_api_key":
                    return value.strip().strip('"').strip("'")
    except OSError:
        return ""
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
        if self.path == "/api/extract-text":
            self._handle_extract_text()
            return
        if self.path == "/api/extract":
            self._handle_extract()
            return
        if self.path != "/api/budget":
            self._send_json(404, {"error": "not found"})
            return

        try:
            length = int(self.headers.get("Content-Length", 0))
            data = json.loads(self.rfile.read(length) or b"[]")
        except (ValueError, json.JSONDecodeError):
            self._send_json(400, {"error": "invalid json"})
            return

        if not isinstance(data, list):
            self._send_json(400, {"error": "budget must be a list"})
            return

        temporary = BUDGET_PATH + ".tmp"
        try:
            with open(temporary, "w", encoding="utf-8") as handle:
                json.dump(data, handle, ensure_ascii=False, indent=2)
                handle.write("\n")
            os.replace(temporary, BUDGET_PATH)
        except OSError as error:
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

    def _handle_extract(self):
        try:
            length = int(self.headers.get("Content-Length", 0))
        except ValueError:
            self._send_json(400, {"error": "요청 형식이 올바르지 않아요."})
            return
        if length <= 0 or length > MAX_EXTRACT_BYTES:
            self._send_json(413, {"error": "이미지가 너무 커요. 10MB 이하로 골라 주세요."})
            return
        try:
            payload = json.loads(self.rfile.read(length) or b"{}")
        except ValueError:
            self._send_json(400, {"error": "요청 형식이 올바르지 않아요."})
            return
        image = payload.get("image") if isinstance(payload, dict) else None
        if not isinstance(image, str) or not image.startswith("data:image/"):
            self._send_json(400, {"error": "이미지 파일을 골라 주세요."})
            return
        header, separator, encoded = image.partition(",")
        if not separator or not encoded:
            self._send_json(400, {"error": "이미지 형식이 올바르지 않아요."})
            return
        try:
            data = base64.b64decode(encoded, validate=True)
        except ValueError:
            self._send_json(400, {"error": "이미지 형식이 올바르지 않아요."})
            return
        mime = header.split(";", 1)[0].replace("data:", "").lower()
        if mime not in ALLOWED_IMAGE_TYPES or len(data) > MAX_IMAGE_BYTES:
            self._send_json(413, {"error": "지원하지 않는 이미지예요. png나 jpg를 10MB 이하로 골라 주세요."})
            return
        api_key = load_api_key()
        if not api_key:
            self._send_json(503, {"error": "OCR API 키가 설정되지 않았어요. .env.local을 확인해 주세요."})
            return
        extensions = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif"}
        boundary = "----upstageboundary" + uuid.uuid4().hex
        body = (
            ("--%s\r\n" % boundary).encode()
            + b'Content-Disposition: form-data; name="model"\r\n\r\nocr\r\n'
            + ("--%s\r\n" % boundary).encode()
            + ('Content-Disposition: form-data; name="document"; filename="upload%s"\r\n' % extensions[mime]).encode()
            + ("Content-Type: %s\r\n\r\n" % mime).encode()
            + data
            + b"\r\n"
            + ("--%s--\r\n" % boundary).encode()
        )
        request = urllib.request.Request(
            OCR_URL,
            data=body,
            headers={
                "Authorization": "Bearer " + api_key,
                "Content-Type": "multipart/form-data; boundary=" + boundary,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT) as response:
                result = json.loads(response.read().decode("utf-8"))
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, ValueError):
            self._send_json(502, {"error": "OCR 처리에 실패했어요. 잠시 후 다시 시도해 주세요."})
            return
        pages = result.get("pages") if isinstance(result, dict) else None
        if not isinstance(pages, list):
            self._send_json(502, {"error": "OCR 응답 형식이 예상과 달라요."})
            return
        text = "\n".join(
            str(page.get("text", "")) for page in pages if isinstance(page, dict) and page.get("text")
        )
        self._send_json(200, {"text": text.strip()})

    def _post_chat_completion(self, request):
        try:
            with urllib.request.urlopen(request, timeout=TEXT_TIMEOUT) as response:
                return 200, json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", "replace")[:500]
            return error.code, detail
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            return None, str(error)

    def _handle_extract_text(self):
        try:
            length = int(self.headers.get("Content-Length", 0))
        except ValueError:
            self._send_json(400, {"error": "요청 형식이 올바르지 않아요."})
            return
        if length <= 0 or length > MAX_EXTRACT_BYTES:
            self._send_json(413, {"error": "요청이 너무 커요."})
            return
        try:
            payload = json.loads(self.rfile.read(length) or b"{}")
        except ValueError:
            self._send_json(400, {"error": "요청 형식이 올바르지 않아요."})
            return
        text = payload.get("text") if isinstance(payload, dict) else None
        if not isinstance(text, str):
            self._send_json(400, {"error": "text 문자열이 필요해요."})
            return
        if text.strip() == "":
            self._send_json(400, {"error": "텍스트가 비어 있어요."})
            return
        if len(text) > TEXT_MAX_CHARS:
            self._send_json(413, {"error": "텍스트가 너무 길어요. 4,000자 이하로 줄여 주세요."})
            return

        api_key = load_api_key()
        if not api_key and os.environ.get("UPSTAGE_STUB") == "1":
            api_key = "stub-key"
        if not api_key:
            self._send_json(503, {"error": "API 키가 설정되지 않았어요. .env.local을 확인해 주세요."})
            return

        body = json.dumps(
            {
                "model": TEXT_MODEL,
                "messages": [
                    {"role": "system", "content": EXTRACT_TEXT_SYSTEM},
                    {"role": "user", "content": "다음 결제 문자를 읽어 주세요.\n\n" + text},
                ],
                "response_format": {
                    "type": "json_schema",
                    "json_schema": {
                        "name": "payment_extraction",
                        "strict": True,
                        "schema": EXTRACT_TEXT_SCHEMA,
                    },
                },
                "temperature": 0,
                "max_tokens": 1000,
            },
            ensure_ascii=False,
        ).encode("utf-8")
        request = urllib.request.Request(
            TEXT_UPSTREAM_URL + "/chat/completions",
            data=body,
            headers={
                "Authorization": "Bearer " + api_key,
                "Content-Type": "application/json; charset=utf-8",
            },
            method="POST",
        )

        status = None
        result = None
        attempts = 0
        while True:
            status, result = self._post_chat_completion(request)
            if status == 200:
                break
            retryable = status == 429 or (status is not None and status >= 500)
            if retryable and attempts < 1:
                attempts += 1
                continue
            break

        if status != 200:
            if status == 429:
                self._send_json(429, {"error": "요청이 너무 많아요. 잠시 후 다시 시도해 주세요."})
            elif status is not None and status >= 500:
                self._send_json(502, {"error": "API 서버에 문제가 있어요. 잠시 후 다시 시도해 주세요."})
            elif status in (401, 403):
                self._send_json(status, {"error": "API 인증에 실패했어요."})
            elif status == 400:
                self._send_json(400, {"error": "API 요청 형식이 올바르지 않아요."})
            elif status is None:
                self._send_json(504, {"error": "API 응답이 지연되고 있어요. 잠시 후 다시 시도해 주세요."})
            else:
                self._send_json(502, {"error": "API 처리에 실패했어요."})
            return

        try:
            choice = result["choices"][0]
            content = choice["message"]["content"]
            parsed = normalize_extract_payload(json.loads(content))
        except (KeyError, IndexError, TypeError, ValueError):
            self._send_json(502, {"error": "API 응답 형식이 예상과 달라요."})
            return
        self._send_json(200, parsed)

    def log_message(self, fmt, *args):
        print("%s - %s" % (self.address_string(), fmt % args))


def main():
    server = ThreadingHTTPServer((HOST, PORT), BudgetHandler)
    print("http://%s:%d/app/approval.html" % (HOST, PORT))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()