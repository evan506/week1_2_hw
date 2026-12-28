#!/usr/bin/env python3
"""4-1-5 비교: 규칙 파서 vs Upstage API 추출.

train 60행 + valid 20행을 같은 행에 놓고 규칙값, API값, 규칙+API 보완값을 비교해요.
기본 실행은 실제 업스트림이고, --stub/--stub-perfect는 가짜 업스트림으로
서버·파이프라인·비교 로직을 키 없이 검증해요.

결과 JSON에는 행별 기대값/규칙값/API값/합성값, 불일치 필드, API 지연·실패 사유와
요약(340/340, 80/80, 8/8, 20/20, 가림 임의 채움, 실패율, p50/p95)을 남겨요.
"""

import argparse
import csv
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KEYS = ["결제 금액", "구매처", "상품명", "결제 일시", "결제 수단"]
API_TO_KEY = {
    "amount": "결제 금액",
    "merchant": "구매처",
    "product": "상품명",
    "paid_at": "결제 일시",
    "payment_method": "결제 수단",
}
ANSWER_TO_KEY = {
    "amount": "결제 금액",
    "merchant": "구매처",
    "product": "상품명",
    "paid_at": "결제 일시",
    "payment_method": "결제 수단",
}
MASK_CHARS = "?■▩▨█*░□▒▧…"
MASK_RE = "[" + MASK_CHARS + "]"
SPLITS = [("train", 60), ("valid", 20)]
FAULT_IDS = {"21", "64"}


def parse_csv(path):
    with open(path, newline="", encoding="utf-8-sig") as handle:
        return list(csv.DictReader(handle))


def load_rows():
    rows = []
    for split, expected_count in SPLITS:
        texts = parse_csv(ROOT / "sample" / "text_test" / (split + ".csv"))
        answers = parse_csv(ROOT / "sample" / "text_test" / (split + "_answer.csv"))
        if len(texts) != expected_count or len(answers) != expected_count:
            raise SystemExit("%s 행 수가 맞지 않아요: %d/%d" % (split, len(texts), expected_count))
        for text_row, answer_row in zip(texts, answers):
            if text_row["id"] != answer_row["id"]:
                raise SystemExit("id 순서가 달라요: %s %s vs %s" % (split, text_row["id"], answer_row["id"]))
            expected = {key: (answer_row.get(column) or "").strip() for column, key in ANSWER_TO_KEY.items()}
            rows.append(
                {
                    "id": text_row["id"],
                    "split": split,
                    "text": text_row["text"],
                    "expected": expected,
                    "has_mask": bool(re.search(MASK_RE, text_row["text"])),
                }
            )
    return rows


def extract_rule_values(rows):
    """app/index.html의 실제 parsePaymentText를 Node로 실행해 규칙값을 구해요."""
    node = shutil.which("node")
    if not node:
        raise SystemExit("Node v22가 필요해요. node를 찾을 수 없어요.")
    with tempfile.TemporaryDirectory(prefix="compare-4-1-5-") as tmp:
        helper = Path(tmp) / "extract_parser.js"
        rows_json = Path(tmp) / "rows.json"
        out_json = Path(tmp) / "rule.json"
        helper.write_text(
            """
const fs = require('fs');
const html = fs.readFileSync(process.argv[2], 'utf8');
const startMark = '// --- parsePaymentText 시작 ---';
const endMark = '// --- parsePaymentText 끝 ---';
const start = html.indexOf(startMark);
const end = html.indexOf(endMark);
if (start < 0 || end < 0) { console.error('parser markers not found'); process.exit(2); }
const source = html.slice(start + startMark.length, end);
global.window = {};
const parse = new Function(source + '\\n;return window.parsePaymentText;')();
const rows = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const out = rows.map(function (row) {
  return { id: row.id, values: parse(row.text) };
});
fs.writeFileSync(process.argv[4], JSON.stringify(out));
""",
            encoding="utf-8",
        )
        rows_json.write_text(json.dumps([{"id": row["id"], "text": row["text"]} for row in rows], ensure_ascii=False), encoding="utf-8")
        completed = subprocess.run(
            [node, str(helper), str(ROOT / "app" / "index.html"), str(rows_json), str(out_json)],
            capture_output=True,
            text=True,
        )
        if completed.returncode != 0:
            raise SystemExit("규칙 파서 실행 실패: " + (completed.stderr or completed.stdout))
        parsed = json.loads(out_json.read_text(encoding="utf-8"))
    result = {}
    for item in parsed:
        result[item["id"]] = {key: (item["values"].get(key) or "") for key in KEYS}
    return result


def api_payload(values):
    return {
        "is_payment": any(values.get(key) for key in KEYS),
        "reason": "",
        "amount": values.get("결제 금액", ""),
        "merchant": values.get("구매처", ""),
        "product": values.get("상품명", ""),
        "paid_at": values.get("결제 일시", ""),
        "payment_method": values.get("결제 수단", ""),
    }


def not_payment(reason):
    return {
        "is_payment": False,
        "reason": reason,
        "amount": "",
        "merchant": "",
        "product": "",
        "paid_at": "",
        "payment_method": "",
    }


def looks_like_blank_labels(text):
    return "결제" in text and ":" in text and not any(char.isdigit() for char in text)


def make_stub_response(row, perfect):
    expected = row["expected"]
    if not any(expected.values()):
        reason = "값이 비어 있어요" if looks_like_blank_labels(row["text"]) else "결제 문자가 아니에요"
        return not_payment(reason)
    if perfect:
        return api_payload(expected)
    if row["has_mask"]:
        # 가림 문자 행은 가짜 API가 값을 채워도, 파이프라인이 빈 칸을 유지하는지 보기 위한 응답이에요.
        return api_payload({"결제 금액": "1", "구매처": "MASKED", "상품명": "MASKED", "결제 일시": "2026-01-01 00:00", "결제 수단": "MASKED"})
    if row["id"] in FAULT_IDS:
        altered = dict(expected)
        if row["id"] == "21":
            altered["구매처"] = "테스트상점"
        if row["id"] == "64":
            altered["상품명"] = "테스트상품"
        return api_payload(altered)
    return api_payload(expected)


class StubUpstream:
    def __init__(self, responses):
        self.responses = responses
        self.server = None
        self.port = None
        self._thread = None

    def start(self):
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", 0))
                raw = self.rfile.read(length)
                try:
                    request = json.loads(raw.decode("utf-8") or "{}")
                except ValueError:
                    request = {}
                content = ""
                for message in reversed(request.get("messages", [])):
                    if message.get("role") == "user":
                        content = message.get("content") or ""
                        break
                prefix = "다음 결제 문자를 읽어 주세요.\n\n"
                text = content[len(prefix):] if content.startswith(prefix) else content
                payload = outer.responses.get(text)
                if payload is None:
                    payload = not_payment("결제 문자가 아니에요")
                body = json.dumps(
                    {"choices": [{"message": {"content": json.dumps(payload, ensure_ascii=False)}}]},
                    ensure_ascii=False,
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        self._thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self._thread.start()
        return self

    def stop(self):
        if self.server is not None:
            self.server.shutdown()
            self.server.server_close()


def port_open(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.5):
            return True
    except OSError:
        return False


def endpoint_ready(port):
    request = urllib.request.Request(
        "http://127.0.0.1:%d/api/extract-text" % port,
        data=b'{"text":""}',
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=3) as response:
            return response.status == 200
    except urllib.error.HTTPError as error:
        return error.code != 404
    except Exception:
        return False


def wait_for_server(port, timeout=15):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if port_open(port) and endpoint_ready(port):
            return True
        time.sleep(0.2)
    return False


def call_api(base, text, timeout=30):
    body = json.dumps({"text": text}, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        base + "/api/extract-text",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            status = response.status
            raw = response.read().decode("utf-8")
    except urllib.error.HTTPError as error:
        latency = int((time.perf_counter() - started) * 1000)
        try:
            payload = json.loads(error.read().decode("utf-8"))
        except Exception:
            payload = {}
        return {
            "ok": False,
            "status": error.code,
            "error": payload.get("error") or ("HTTP " + str(error.code)),
            "latency_ms": latency,
        }
    except Exception as error:
        latency = int((time.perf_counter() - started) * 1000)
        return {"ok": False, "status": None, "error": str(error), "latency_ms": latency}

    latency = int((time.perf_counter() - started) * 1000)
    try:
        data = json.loads(raw)
    except ValueError:
        return {"ok": False, "status": status, "error": "응답 JSON을 읽지 못했어요.", "latency_ms": latency}
    required = ["is_payment", "reason", "amount", "merchant", "product", "paid_at", "payment_method"]
    if not isinstance(data, dict) or not isinstance(data.get("is_payment"), bool) or any(key not in data for key in required):
        return {"ok": False, "status": status, "error": "API 응답 형식이 예상과 달라요.", "latency_ms": latency}
    return {"ok": True, "status": status, "data": data, "latency_ms": latency}


def api_values(data):
    return {API_TO_KEY[key]: data.get(key) or "" for key in API_TO_KEY}


def build_composite(rule, api, has_mask):
    if all(rule.get(key) for key in KEYS):
        return dict(rule), "rule"
    if has_mask:
        return dict(rule), "rule_only_mask"
    if api is None or not api.get("ok"):
        return dict(rule), "rule_only_api_error"
    if not api["data"]["is_payment"]:
        return dict(rule), "rule_only_api_not_payment"
    values = dict(rule)
    api_map = api_values(api["data"])
    for key in KEYS:
        if not values.get(key) and api_map.get(key):
            values[key] = api_map[key]
    return values, "rule+api"


def build_api_only(api):
    if api is None or not api.get("ok"):
        return {}, "api_only_api_error"
    if not api["data"]["is_payment"]:
        return {}, "api_only_not_payment"
    return api_values(api["data"]), "api_only"


def compare_row(row, rule, api, composite, source):
    expected = row["expected"]
    mismatched = []
    for key in KEYS:
        if expected.get(key) and composite.get(key) != expected[key]:
            mismatched.append({"field": key, "expected": expected[key], "actual": composite.get(key, "")})
    extra = [key for key in KEYS if not expected.get(key) and composite.get(key)]
    row_pass = not mismatched and not extra
    expected_only_pass = not mismatched
    return {
        "id": row["id"],
        "split": row["split"],
        "expected": expected,
        "rule": rule,
        "api": api_values(api["data"]) if api and api.get("ok") else None,
        "api_error": None if api and api.get("ok") else (api or {}).get("error"),
        "api_status": (api or {}).get("status"),
        "api_latency_ms": (api or {}).get("latency_ms"),
        "composite": composite,
        "composite_source": source,
        "has_mask": row["has_mask"],
        "rule_full": all(rule.get(key) for key in KEYS),
        "missing_expected": [key for key in KEYS if not expected.get(key)],
        "mismatched_fields": mismatched,
        "extra_fill_fields": extra,
        "row_pass": row_pass,
        "expected_only_pass": expected_only_pass,
    }


def percentile(values, fraction):
    if not values:
        return None
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    index = min(len(ordered) - 1, max(0, int(round((len(ordered) - 1) * fraction))))
    return ordered[index]


def summarize(rows_out, expected_total):
    matched = 0
    extra_total = 0
    mask_extra = 0
    rows_passed = 0
    expected_only_passed = 0
    all_empty_ids = {row["id"] for row in rows_out if not any(row["expected"].values())}
    partial_ids = {
        row["id"]
        for row in rows_out
        if any(row["expected"].values()) and any(not row["expected"][key] for key in KEYS)
    }
    all_empty_preserved = 0
    partial_preserved = 0
    latencies = []
    failures = 0
    for row in rows_out:
        for key in KEYS:
            if row["expected"].get(key):
                if row["composite"].get(key) == row["expected"][key]:
                    matched += 1
            elif row["composite"].get(key):
                extra_total += 1
                if row["has_mask"]:
                    mask_extra += 1
        if row["row_pass"]:
            rows_passed += 1
        if row["expected_only_pass"]:
            expected_only_passed += 1
        if row["id"] in all_empty_ids and not any(row["composite"].values()):
            all_empty_preserved += 1
        if row["id"] in partial_ids and row["row_pass"]:
            partial_preserved += 1
        if row["api_latency_ms"] is not None:
            latencies.append(row["api_latency_ms"])
        if row["api_error"]:
            failures += 1
    api_calls = len(rows_out)
    return {
        "expected_filled": expected_total,
        "actual_filled": sum(1 for row in rows_out for key in KEYS if row["composite"].get(key)),
        "matched_expected": matched,
        "extra_fills": extra_total,
        "mask_arbitrary_fills": mask_extra,
        "rows_total": len(rows_out),
        "rows_passed": rows_passed,
        "rows_passed_expected_only": expected_only_passed,
        "all_empty_rows": len(all_empty_ids),
        "all_empty_preserved": all_empty_preserved,
        "partial_rows": len(partial_ids),
        "partial_rows_preserved": partial_preserved,
        "api_calls": api_calls,
        "api_failures": failures,
        "api_failure_rate": round(failures / api_calls, 4) if api_calls else None,
        "latency_ms": {
            "p50": percentile(latencies, 0.5),
            "p95": percentile(latencies, 0.95),
            "max": max(latencies) if latencies else None,
        },
    }


def main():
    parser = argparse.ArgumentParser(description="4-1-5 규칙/API 비교")
    parser.add_argument("--stub", action="store_true", help="가짜 업스트림(의도적 오류 2건 포함)으로 실행해요.")
    parser.add_argument("--stub-perfect", action="store_true", help="가짜 업스트림을 정답으로 채운 모드로 실행해요.")
    parser.add_argument("--port", type=int, default=8770, help="앱 서버 포트(기본 8770).")
    parser.add_argument("--out", default="work/result-4-1-5.json", help="결과 JSON 경로.")
    parser.add_argument("--keep-server", action="store_true", help="시작한 서버를 종료하지 않아요.")
    parser.add_argument("--rule-first", dest="api_only", action="store_false", default=False, help="규칙 우선 합성(기본값).")
    parser.add_argument("--api-only", dest="api_only", action="store_true", help="API 결과만 사용해요.")
    args = parser.parse_args()

    if args.stub and args.stub_perfect:
        raise SystemExit("--stub와 --stub-perfect는 함께 쓸 수 없어요.")
    mode = "stub-perfect" if args.stub_perfect else ("stub" if args.stub else "real")
    temp_root = Path(tempfile.mkdtemp(prefix=".tmp-4-1-5-", dir=str(ROOT / "work")))
    tempfile.tempdir = str(temp_root)
    if args.stub or args.stub_perfect:
        out_path = temp_root / ("result-4-1-5-%s.json" % mode)
    else:
        out_path = Path(args.out)
        if not out_path.is_absolute():
            out_path = ROOT / out_path
    if args.port == 8770 and port_open(8770):
        print("[info] 8770이 이미 열려 있어요. 새 엔드포인트가 준비된 서버면 그대로 쓰고, 아니면 --port를 바꿔 주세요.", file=sys.stderr)

    rows = load_rows()
    expected_total = sum(1 for row in rows for key in KEYS if row["expected"].get(key))
    rule_values = extract_rule_values(rows)
    for row in rows:
        if row["id"] not in rule_values:
            raise SystemExit("규칙 파서 결과에 id가 없어요: " + row["id"])

    stub = None
    server = None
    server_log = None
    try:
        if args.stub or args.stub_perfect:
            responses = {row["text"]: make_stub_response(row, args.stub_perfect) for row in rows}
            stub = StubUpstream(responses).start()
            base = "http://127.0.0.1:%d" % stub.port
            if port_open(args.port):
                raise SystemExit(
                    "스텁 모드에서는 %d 포트가 비어 있어야 해요. 기존 서버를 끄거나 --port를 바꿔 주세요." % args.port
                )
            env = os.environ.copy()
            env["UPSTAGE_STUB"] = "1"
            env["UPSTAGE_TEXT_BASE_URL"] = base
            env["PORT"] = str(args.port)
            server_log = open(temp_root / "server.log", "w", encoding="utf-8")
            server = subprocess.Popen(
                [sys.executable, str(ROOT / "app" / "server.py")],
                cwd=str(ROOT),
                env=env,
                stdout=server_log,
                stderr=subprocess.STDOUT,
            )
            if not wait_for_server(args.port):
                raise SystemExit("앱 서버를 띄우지 못했어요. " + str(temp_root / "server.log"))
            api_base = "http://127.0.0.1:%d" % args.port
        else:
            if port_open(args.port):
                if not endpoint_ready(args.port):
                    raise SystemExit(
                        "%d 포트에 기존 서버가 있지만 /api/extract-text가 없어요. 새 서버로 다시 띄우거나 --port를 바꿔 주세요." % args.port
                    )
                api_base = "http://127.0.0.1:%d" % args.port
                print("[info] 이미 실행 중인 %s 서버를 사용해요." % api_base)
            else:
                env = os.environ.copy()
                env["PORT"] = str(args.port)
                server_log = open(temp_root / "server.log", "w", encoding="utf-8")
                server = subprocess.Popen(
                    [sys.executable, str(ROOT / "app" / "server.py")],
                    cwd=str(ROOT),
                    env=env,
                    stdout=server_log,
                    stderr=subprocess.STDOUT,
                )
                if not wait_for_server(args.port):
                    raise SystemExit("앱 서버를 띄우지 못했어요. " + str(temp_root / "server.log"))
                api_base = "http://127.0.0.1:%d" % args.port

        rows_out = []
        for row in rows:
            rule = rule_values[row["id"]]
            api = call_api(api_base, row["text"])
            if args.api_only:
                composite, source = build_api_only(api)
            else:
                composite, source = build_composite(rule, api, row["has_mask"])
            rows_out.append(compare_row(row, rule, api, composite, source))

        summary = summarize(rows_out, expected_total)
        hard = {
            "filled_340": summary["matched_expected"] == 340,
            "actual_filled_340": summary["actual_filled"] == 340,
            "rows_80": summary["rows_passed"] == 80,
            "all_empty_8": summary["all_empty_preserved"] == 8,
            "partial_20": summary["partial_rows_preserved"] == 20,
            "mask_arbitrary_fill_0": summary["mask_arbitrary_fills"] == 0,
        }
        hard["passed"] = all(hard.values())
        if mode == "real":
            pilot = {
                "api_failure_under_5pct": (
                    summary["api_failure_rate"] is not None and summary["api_failure_rate"] < 0.05
                ),
                "p95_under_5s": summary["latency_ms"]["p95"] is not None and summary["latency_ms"]["p95"] < 5000,
            }
            pilot["met"] = all(pilot.values())
        else:
            pilot = {
                "applicable": False,
                "reason": "스텁 실행은 실제 API 실패율/지연 목표가 아니에요.",
            }

        result = {
            "generated_at": datetime.now().astimezone().isoformat(),
            "mode": mode,
            "port": args.port,
            "rows": rows_out,
            "summary": summary,
            "hard_criteria": hard,
            "pilot_targets": pilot,
            "notes": [
                "규칙값은 app/index.html의 실제 parsePaymentText를 Node로 실행한 결과예요.",
                "API값은 로컬 서버의 POST /api/extract-text를 호출한 결과예요.",
                "합성값은 " + ("API-only 모드에서는 API 결과만 사용했어요." if args.api_only else "규칙 우선/보완 규칙을 적용한 값이에요: 규칙 5개 가득 → 규칙, 가림 문자 있음 → 규칙만, API 실패/결제 아님 → 규칙만, 그 외 빈 칸만 API로 보완."),
                "하드 기준(340/340, 80/80, 8/8, 20/20, 가림 임의 채움 0)과 파일럿 목표(API 실패 5% 미만, p95 5초 미만)를 구분해 표시해요.",
            ],
        }
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

        print(json.dumps({
            "mode": mode,
            "summary": summary,
            "hard_criteria": hard,
            "pilot_targets": pilot,
            "out": str(out_path),
            "stub_temp_output": bool(args.stub or args.stub_perfect),
        }, ensure_ascii=False, indent=2))
    finally:
        if server is not None and not args.keep_server:
            server.terminate()
            try:
                server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server.kill()
        if server_log is not None:
            server_log.close()
        if stub is not None:
            stub.stop()
        shutil.rmtree(temp_root, ignore_errors=True)


if __name__ == "__main__":
    main()