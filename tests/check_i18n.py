"""Checks that every translation key used by the website exists in BOTH languages, and that no key is orphaned or empty.
Run: python tests/check_i18n.py   (exit code 1 on any problem)."""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / "js"
src = {p.name: p.read_text(encoding="utf-8") for p in JS.glob("*.js")}
used, prefixes = set(), set()
for name, s in src.items():
    if name == "i18n.js":
        continue
    for m in re.finditer(r'\b(?:t|tl)\(\s*"([A-Za-z0-9_]+)"', s):
        used.add(m.group(1))
    for m in re.finditer(r'badge\(\s*"\w+",\s*"([A-Za-z0-9_]+)"', s):
        used.add(m.group(1))
    for m in re.finditer(r'\bt\(\s*"([A-Za-z0-9_]+)"\s*\+', s):
        prefixes.add(m.group(1))
    for m in re.finditer(r'\bt\(\s*`([A-Za-z0-9_]+)\$\{', s):
        prefixes.add(m.group(1))
    for m in re.finditer(r'\bt\(\s*"(\w+)"\s*\+\s*\w', s):
        prefixes.add(m.group(1))
# the dictionary: evaluate with node if present, else parse crudely
txt = (JS / "i18n.js").read_text(encoding="utf-8")
body = txt[txt.index("\nconst I18N =") + len("\nconst I18N ="):].strip().rstrip(";")
D = json.loads(body)                          # the dictionary is strict JSON, so no JavaScript engine is needed
used -= prefixes                              # bare prefixes ("ab", "cap_", ...) are not keys; the families they build are listed here
DYNAMIC = (["nav_home", "cmb_noclock", "s_upload", "s_config", "s_process", "s_results", "ev_none", "ev_insufficient", "f_cctv", "f_pos"]
           + [f"src_{x}" for x in ("cctv", "pos", "combined")] + ["srv_full", "srv_paused", "lim_unknown", "lim_unknown_off", "cfg_hint_rect", "cfg_hint_poly", "cfg_hint_done"]
           + ["srv_unreachable", "srv_blocked", "msg_unreachable", "msg_blocked", "msg_explore", "btn_recheck"]
           + [f"st_{x}" for x in ("Occupied", "Empty", "Needs_Review", "Cannot_Determine")]
           + [f"stg_{x}" for x in ("queued", "validate", "pos", "detect", "occupancy", "preview", "combine", "finalize")]
           + [f"tab_{x}" for x in ("overview", "cctv", "occupancy", "pos", "combined", "events", "recs", "export")]
           + [f"mode_{x}{y}" for x in ("cctv", "pos", "both") for y in ("", "_d")]
           + [f"pf_{x}" for x in ("date_hour", "net", "gross", "discount", "bills", "customers")]
           + [f"eta_{x}" for x in ("measured_jobs", "benchmark")]
           + [f"how{i}_{x}" for i in (1, 2, 3) for x in ("t", "d")]
           + [f"cap_{x}{y}" for x in ("cctv", "pos", "comb", "rec") for y in ("", "_t")]
           + [f"ab{i}_h" for i in range(1, 9)] + [f"sb{i}_h" for i in range(1, 9)]
           + [f"ab_p{i}_{x}" for i in (1, 2, 3) for x in ("t", "d", "link")]
           + [f"rv_{x}{y}" for x in ("edge", "brief", "low", "gap", "unclear") for y in ("", "_why", "_unc")]
           + [f"evc_{x}" for x in ("standing_at_edge", "brief_stop", "low_confidence", "not_visible_in_between", "bad_picture", "intermittent", "review")]
           + [f"ev_{c}{y}" for c in ("pos_zero_net", "pos_negative_net", "pos_high_discount", "pos_bills_no_customers", "pos_customers_no_bills", "pos_sales_high",
                                      "pos_spend_high", "pos_spend_low", "busy_low_sales") for y in ("", "_h")]
           + [f"rec_{x}" for x in ("seat_utilisation", "peak_window", "short_clip_caution", "review_discounts", "staff_busy_hour", "investigate_busy_low_sales")]
           + [f"e_{x}" for x in ("generic", "network", "consent_required", "bad_request", "bad_type", "too_large", "too_long", "too_many_rows", "pos_unreadable", "unreadable_file", "unsupported_video", "video_too_small",
                                  "queue_full", "storage_full", "not_accepting", "rate_limited", "rate_limited_soon", "offset_mismatch", "incomplete", "mapping_required", "mapping_invalid",
                                  "tables_required", "bad_table_label", "bad_polygon", "polygon_outside", "bad_datetime", "not_ready", "not_found", "server_restarted", "processing_failed")])
used |= set(DYNAMIC)
bad = 0
for lang in ("en", "th"):
    for k, v in D[lang].items():
        if v in ("", [], None):
            print("EMPTY", lang, k)
            bad += 1
for k in sorted(used):
    for lang in ("en", "th"):
        if k not in D[lang]:
            print("MISSING", lang, k)
            bad += 1
for k in D["en"]:
    if k not in D["th"]:
        print("MISSING th", k)
        bad += 1
for k in D["th"]:
    if k not in D["en"]:
        print("MISSING en", k)
        bad += 1
for k in D["en"]:
    if k not in used:
        print("UNUSED", k)
# placeholders must match between languages
for k, v in D["en"].items():
    if isinstance(v, str) and k in D["th"]:
        a, b = set(re.findall(r"\{(\w+)\}", v)), set(re.findall(r"\{(\w+)\}", D["th"][k]))
        if a != b:
            print("PLACEHOLDER MISMATCH", k, a, b)
            bad += 1
print(f"keys en={len(D['en'])} th={len(D['th'])} used={len(used)} problems={bad}")
sys.exit(1 if bad else 0)
