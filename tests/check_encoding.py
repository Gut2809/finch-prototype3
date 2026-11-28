"""Encoding and exact-string regression checks for the FINCH website.

Why this exists: once, a tool on a Thai-locale Windows PC (default code page windows-874) read a UTF-8 file with the wrong code page and wrote it
back, so the Thai language button and the Thai month names became garbled Thai-looking letters. check_i18n.py only compares key names and
cannot see that. This test checks the bytes and the exact strings.
Run: python tests/check_encoding.py   (exit code 1 on any problem). Standard library only.
The source of this file is ASCII on purpose: Thai literals are written as code points so no editor or code page can change them."""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def th(*cps):
    return "".join(chr(c) for c in cps)


THAI_LANGUAGE_NAME = th(0x0E44, 0x0E17, 0x0E22)                       # the selector label
THAI_LANGUAGE_ARIA = th(0x0E20, 0x0E32, 0x0E29, 0x0E32) + THAI_LANGUAGE_NAME   # "phasa thai"
TH_MONTHS = [th(*c) for c in (
    (0x0E21, 0x2E, 0x0E04, 0x2E), (0x0E01, 0x2E, 0x0E1E, 0x2E), (0x0E21, 0x0E35, 0x2E, 0x0E04, 0x2E), (0x0E40, 0x0E21, 0x2E, 0x0E22, 0x2E),
    (0x0E1E, 0x2E, 0x0E04, 0x2E), (0x0E21, 0x0E34, 0x2E, 0x0E22, 0x2E), (0x0E01, 0x2E, 0x0E04, 0x2E), (0x0E2A, 0x2E, 0x0E04, 0x2E),
    (0x0E01, 0x2E, 0x0E22, 0x2E), (0x0E15, 0x2E, 0x0E04, 0x2E), (0x0E1E, 0x2E, 0x0E22, 0x2E), (0x0E18, 0x2E, 0x0E04, 0x2E))]
TH_NOV_2026 = "1 " + TH_MONTHS[10] + " 2026"                          # the Soba House recording date as Thai readers see it

TEXT_SUFFIXES = {".js", ".html", ".css", ".md", ".json", ".py", ".txt"}
files = [p for p in ROOT.rglob("*") if p.is_file() and p.suffix.lower() in TEXT_SUFFIXES and ".git" not in p.parts]
problems = []
THAI = re.compile("[" + chr(0x0E00) + "-" + chr(0x0E7F) + "]")
C1 = re.compile("[" + chr(0x80) + "-" + chr(0x9F) + "]")
# UTF-8 Thai read as windows-874 turns each 3-byte letter into: (e)(tho-thao|no-nen) + another letter. Real Thai almost never has these pairs often.
LEADPAIR = re.compile(chr(0x0E40) + "[" + chr(0x0E18) + chr(0x0E19) + "]")
LATIN_MOJI = re.compile("(?:" + chr(0xE0) + chr(0xB8) + "|" + chr(0xE0) + chr(0xB9) + "|" + chr(0xC3) + "[" + chr(0x80) + "-" + chr(0xBF) + "]|" + chr(0xE2) + chr(0x20AC) + ")")

for p in files:
    rel = p.relative_to(ROOT)
    raw = p.read_bytes()
    if raw.startswith(b"\xef\xbb\xbf"):
        problems.append(f"{rel}: starts with a UTF-8 byte-order mark")
    try:
        s = raw.decode("utf-8")
    except UnicodeDecodeError as e:
        problems.append(f"{rel}: not valid UTF-8 ({e})")
        continue
    for label, rx in (("replacement character", re.compile(chr(0xFFFD))), ("C1 control character", C1), ("Latin mojibake pattern", LATIN_MOJI)):
        m = rx.search(s)
        if m:
            problems.append(f"{rel}:{s.count(chr(10), 0, m.start()) + 1}: {label}: {ascii(s[max(0, m.start() - 12):m.start() + 20])}")
    n_th = len(THAI.findall(s))
    if n_th >= 20 and len(LEADPAIR.findall(s)) / n_th > 0.04:
        problems.append(f"{rel}: Thai text looks double-encoded ({len(LEADPAIR.findall(s))} suspicious pairs in {n_th} Thai characters)")

app = (ROOT / "js" / "app.js").read_text(encoding="utf-8")
i18n = (ROOT / "js" / "i18n.js").read_text(encoding="utf-8")
html = (ROOT / "index.html").read_text(encoding="utf-8")


def need(text, needle, where):
    if needle not in text:
        problems.append(f"{where}: expected exact text missing: {ascii(needle)}")


need(app, f">{THAI_LANGUAGE_NAME}</button>", "js/app.js language button")
need(app, f'aria-label="{THAI_LANGUAGE_ARIA}"', "js/app.js Thai button accessible name")
need(app, 'aria-label="English"', "js/app.js English button accessible name")
need(app, 'aria-pressed="${LANG === "th"}"', "js/app.js Thai button pressed state")
need(app, 'aria-pressed="${LANG === "en"}"', "js/app.js English button pressed state")
need(app, "[" + ", ".join('"' + m + '"' for m in TH_MONTHS) + "]", "js/app.js Thai month names")
need(i18n, "New analyses are generated from uploaded files when the processing server is online.", "js/i18n.js foot_2")
need(i18n, "Runs a new analysis when the server is available.", "js/i18n.js path_a_n (EN)")
need(i18n, "Genuinely processed from your own files.", "js/i18n.js path_b_n (EN)")
need(i18n, "in the local Windows version", "js/i18n.js rv_do_d (EN)")
need(i18n, th(0x0E27, 0x0E34, 0x0E40, 0x0E04, 0x0E23, 0x0E32, 0x0E30, 0x0E2B, 0x0E4C), "js/i18n.js Thai text present")
need(html, "FINCH needs JavaScript to run. / FINCH", "index.html noscript")
need(html, THAI_LANGUAGE_NAME[:0] + th(0x0E15, 0x0E49, 0x0E2D, 0x0E07), "index.html Thai noscript text")
for m in re.finditer(r"([^\n]{0,30})[Aa]nalyzes\b", i18n):
    if re.search(r"(?i)\b(new|many|more|few|two|three|these|those|of)\s+analyzes\b", m.group(0)):
        problems.append(f"js/i18n.js: plural noun spelled 'analyzes': {m.group(0)!r}")
if "4,233 to 5,164" in app:
    problems.append("js/app.js: English word 'to' hard-coded in the benchmark table (it is shown in the Thai page too)")
m = re.search(r"\)[" + chr(0x0E01) + "-" + chr(0x0E3A) + "]", i18n)
if m:
    problems.append("js/i18n.js: no space between a closing bracket and Thai text near " + ascii(i18n[max(0, m.start() - 20):m.start() + 12]))
for key in ("path_a_n", "hero_h", "msg_unreachable"):
    if i18n.count(f'"{key}"') != 2:
        problems.append(f"js/i18n.js: key {key} should appear once per language")
if TH_NOV_2026 != "1 " + th(0x0E1E, 0x2E, 0x0E22, 0x2E) + " 2026":
    problems.append("test constant for the Thai date is wrong")

print(f"files checked: {len(files)}; problems: {len(problems)}")
for q in problems:
    print("PROBLEM", q)
sys.exit(1 if problems else 0)
