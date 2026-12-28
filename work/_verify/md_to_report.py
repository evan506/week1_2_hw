#!/usr/bin/env python3
"""uiux-plan.md를 uiux-plan.html(보고서 형식)로 변환해요.

기존 uiux-plan.html의 CSS와 report-source 구조를 그대로 재사용하고,
본문만 최신 md에서 다시 만들어요.
"""

import html
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
MD_PATH = ROOT / "uiux-plan.md"
HTML_PATH = ROOT / "uiux-plan.html"

EXTRA_CSS = """
.flow { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 14px 0; padding: 14px 16px; border: 1px solid var(--line); border-radius: 10px; background: #fff; }
.flow .step { padding: 7px 12px; border-radius: 999px; background: var(--accent-soft); color: #1f3f86; font-size: 14px; font-weight: 600; }
.flow .arrow { color: var(--muted); }
"""


def escape(text):
    return html.escape(text, quote=False)


def inline(text):
    """백틱 코드, **굵게**, 일반 텍스트를 HTML로 바꿔요."""
    tokens = re.split(r"(`[^`]*`|\*\*.*?\*\*)", text)
    out = []
    for token in tokens:
        if not token:
            continue
        if token.startswith("`") and token.endswith("`") and len(token) > 2:
            out.append("<code>" + escape(token[1:-1]) + "</code>")
        elif token.startswith("**") and token.endswith("**") and len(token) > 4:
            out.append("<strong>" + escape(token[2:-2]) + "</strong>")
        else:
            out.append(escape(token))
    return "".join(out)


def table(rows):
    header = rows[0]
    body = rows[1:]
    lines = ['<div class="table-wrap"><table><thead><tr>']
    for cell in header:
        lines.append("<th class=\"nw\">" + inline(cell) + "</th>")
    lines.append("</tr></thead><tbody>")
    for row in body:
        lines.append("<tr>")
        for cell in row:
            lines.append("<td class=\"nw\">" + inline(cell) + "</td>")
        lines.append("</tr>")
    lines.append("</tbody></table></div>")
    return "\n".join(lines)


def flow(body):
    steps = [part.strip() for part in body.split("→") if part.strip()]
    items = []
    for index, step in enumerate(steps):
        if index:
            items.append('<span class="arrow" aria-hidden="true">→</span>')
        items.append('<span class="step">' + escape(step) + "</span>")
    return '<figure class="chart"><figcaption>처리 흐름</figcaption><div class="flow">' + "".join(items) + "</div></figure>"


def render(md):
    lines = md.splitlines()
    out = []
    section_id = 1
    in_section = False
    i = 0
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()

        if not stripped:
            i += 1
            continue

        if stripped.startswith("```"):
            info = stripped[3:].strip()
            block = []
            i += 1
            while i < len(lines) and not lines[i].strip().startswith("```"):
                block.append(lines[i])
                i += 1
            i += 1
            if info == "chart flow":
                out.append(flow("\n".join(block)))
            else:
                out.append("<pre><code>" + escape("\n".join(block)) + "</code></pre>")
            continue

        heading = re.match(r"^(#{1,3})\s+(.*)$", stripped)
        if heading:
            level = len(heading.group(1))
            text = heading.group(2).strip()
            if level == 1:
                out.append('<header class="report-head"><h1 id="s1">' + inline(text) + "</h1>")
                in_section = False
            elif level == 2:
                if out and out[-1].startswith("<header"):
                    out.append("</header>")
                section_id += 1
                out.append("<section><h2 id=\"s" + str(section_id) + "\">" + inline(text) + "</h2>")
                in_section = True
            else:
                if not in_section:
                    section_id += 1
                    out.append("<section><h2 id=\"s" + str(section_id) + "\"></h2>")
                    in_section = True
                section_id += 1
                out.append("<h3 id=\"s" + str(section_id) + "\">" + inline(text) + "</h3>")
            i += 1
            continue

        if stripped.startswith("- "):
            items = []
            while i < len(lines) and lines[i].strip().startswith("- "):
                items.append("<li>" + inline(lines[i].strip()[2:]) + "</li>")
                i += 1
            if out and out[-1].startswith("<ul"):
                out[-1] = out[-1][:-4]  # drop closing </ul>
            out.append("<ul>" + "\n".join(items) + "</ul>")
            continue

        if stripped.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                cells = [cell.strip() for cell in lines[i].strip().strip("|").split("|")]
                if not all(re.fullmatch(r":?-{3,}:?", cell) for cell in cells):
                    rows.append(cells)
                i += 1
            out.append(table(rows))
            continue

        # 문단
        paragraph = [stripped]
        i += 1
        while i < len(lines):
            nxt = lines[i].strip()
            if not nxt or nxt.startswith(("#", "- ", "|", "```")):
                break
            paragraph.append(nxt)
            i += 1
        text = " ".join(paragraph)
        if out and out[-1].startswith("<header"):
            out.append("<p>" + inline(text) + "</p>")
        else:
            out.append("<p>" + inline(text) + "</p>")

    if out and out[-1].startswith("<header"):
        out.append("</header>")
    return "\n".join(out)


def main():
    md = MD_PATH.read_text(encoding="utf-8")
    existing = HTML_PATH.read_text(encoding="utf-8")
    style = re.search(r"<style>\n(.*?)\n</style>", existing, re.S).group(1)
    source_comment = existing.split("\n", 1)[0]

    body = render(md)
    document = (
        source_comment
        + "\n<!doctype html>\n<html lang=\"ko\">\n<head>\n<meta charset=\"utf-8\">\n"
        + '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        + '<meta name="generator" content="solar-report">\n'
        + "<title>결제 가계부 UI/UX 개선 계획</title>\n<style>\n"
        + style
        + EXTRA_CSS
        + "\n</style>\n</head>\n<body>\n<main class=\"page\">\n"
        + body
        + "\n</main>\n<script type=\"text/markdown\" id=\"report-source\">\n"
        + md.strip("\n")
        + "\n</script>\n</body>\n</html>\n"
    )
    HTML_PATH.write_text(document, encoding="utf-8")
    print("written", HTML_PATH, len(document), "bytes")


if __name__ == "__main__":
    sys.exit(main())