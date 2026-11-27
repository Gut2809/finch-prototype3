# FINCH Prototype 3 (public website)

A non-commercial student prototype (educational demonstration): restaurant CCTV and POS analytics, in English and Thai.

- **Home, Example Restaurant - Soba House, About FINCH** are static pages. They work at all times.
- **Analyze Your Restaurant** sends uploads to a separate processing computer (a university student's PC) through a temporary Cloudflare quick tunnel. The address of that tunnel is published in `backend.json`. When the computer is off, the page shows that new analysis is unavailable and disables submission.
- No accounts or access codes. Each analysis has a private random job token held only in the visitor's browser.
- This repository contains no visitor uploads, no raw POS data, no credentials and no private CCTV. `assets/` holds the authorised Soba House aggregates and one 40-second annotated clip.

Run locally: `python -m http.server 8000` then open `http://localhost:8000/?backend=http://127.0.0.1:8765` (the `?backend=` override works on localhost only).
Check translations: `python tests/check_i18n.py`.
