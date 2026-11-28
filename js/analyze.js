/* Analyze Your Restaurant: real uploads to the FINCH processing backend, real status, real results. No simulated progress. */
const Backend = {
  url: null, resolved: 0,
  async resolve(force) {
    if (this.url && !force && Date.now() - this.resolved < 60000) return this.url;
    const q = new URLSearchParams(location.search).get("backend");
    if (q && ["localhost", "127.0.0.1"].includes(location.hostname)) { this.url = q.replace(/\/$/, ""); this.resolved = Date.now(); return this.url; }
    const r = await fetch("backend.json?t=" + Date.now(), { cache: "no-store" });
    const j = await r.json();
    if (!j.url) { const e = new Error("no backend"); e.kind = "offline"; throw e; }          /* the operator published "offline": a confirmed state, not a guess */
    this.url = String(j.url).replace(/\/$/, "");
    this.resolved = Date.now();
    return this.url;
  },
  async call(path, o = {}) {
    const run = async (base) => {
      const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), o.timeout || 20000);
      try {
        const h = Object.assign({}, o.token ? { "X-Job-Token": o.token } : {}, o.json ? { "Content-Type": "application/json" } : {});
        return await fetch(base + path, { method: o.method || "GET", headers: h, body: o.json ? JSON.stringify(o.json) : o.body, signal: ctl.signal, cache: "no-store" });
      } finally { clearTimeout(to); }
    };
    let base = await this.resolve(false), r;
    try { r = await run(base); } catch (e) { base = await this.resolve(true); r = await run(base); }   /* the tunnel address may have changed after a restart */
    return r;
  },
  /* Failure kinds: "offline" = confirmed (operator published no address); "blocked" = the server or the network answered 401/403/429 (access restriction);
     "unreachable" = no answer, timeout or a gateway error (it may be off, or something between the visitor and the server may be failing). */
  async health() {
    let r;
    try { r = await this.call("/api/health", { timeout: 6000 }); }
    catch (e) { if (e && e.kind === "offline") throw e; const x = new Error("unreachable"); x.kind = "unreachable"; throw x; }
    if (!r.ok) { const x = new Error("health " + r.status); x.status = r.status; x.kind = [401, 403, 429].includes(r.status) ? "blocked" : "unreachable"; throw x; }
    try { return await r.json(); } catch (e) { const x = new Error("not json"); x.kind = "blocked"; x.status = r.status + ", unexpected page"; throw x; }    /* an HTML "request blocked" page */
  }
};

const Analyze = (() => {
  const LS = "finch_job";
  const S = {
    step: 1, mode: "cctv", name: "", consent: false, cctv: null, pos: null, err: null, busy: false,
    up: { cctv: 0, pos: 0, total: 0, speed: 0, started: 0 },
    job: null, info: { cctv: null, pos: null },
    cfg: { date: "", time: "", tables: [], draft: [], tool: "rect", frameT: 0, frame: null, posMap: null, posInfo: null, check: null, saving: false },
    st: null, results: null, tab: "overview", lost: 0, cancelled: false
  };
  let pollTimer = null, lastDraw = 0;
  const lim = () => (SRV.health && SRV.health.limits) || null;
  const errText = (e) => {
    if (!e) return "";
    let c = e.error || e.code || "network", p = Object.assign({}, e.params || {});
    if (c === "rate_limited") {                                  /* show minutes, never thousands of seconds */
      const s = +p.retry_s || 60;
      if (s <= 60) c = "rate_limited_soon"; else p.minutes = Math.ceil(s / 60);
    }
    return t("e_" + c, p) !== "e_" + c ? t("e_" + c, p) : t("e_generic") + " (" + c + ")";
  };
  const mb = n => (n / 1048576).toFixed(n > 10485760 ? 0 : 1);
  const hms = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? h + ":" : "") + String(m).padStart(h ? 2 : 1, "0") + ":" + String(x).padStart(2, "0"); };
  const clockAt = (iso, s) => { if (!iso) return null; const d = new Date(iso + (iso.length === 16 ? ":00" : "")); d.setSeconds(d.getSeconds() + s); return d.toTimeString().slice(0, 8); };
  const tick = (force) => { const n = Date.now(); if (force || n - lastDraw > 250) { lastDraw = n; if (PAGE === "analyze") draw(true); } };
  const stateName = s => t("st_" + s.replace(/ /g, "_"));

  function save() { try { S.job ? localStorage.setItem(LS, JSON.stringify({ id: S.job.id, token: S.job.token, mode: S.mode, name: S.name })) : localStorage.removeItem(LS); } catch (e) { /* ignore */ } }
  function reset() {
    clearTimeout(pollTimer);
    Object.assign(S, { step: 1, cctv: null, pos: null, err: null, busy: false, job: null, info: { cctv: null, pos: null }, st: null, results: null, tab: "overview", lost: 0, cancelled: false, consent: false,
      up: { cctv: 0, pos: 0, total: 0, speed: 0, started: 0 }, cfg: { date: "", time: "", tables: [], draft: [], tool: "rect", frameT: 0, frame: null, posMap: null, posInfo: null, check: null, saving: false } });
    save();
  }
  function api(path, o) { return Backend.call(path, Object.assign({ token: S.job && S.job.token }, o)); }
  async function jerr(r) { try { return await r.json(); } catch (e) { return { error: "network" }; } }

  /* ---------------- offline gate ---------------- */
  function offline() { return SRV.state !== "online" && SRV.state !== "checking"; }       /* offline, unreachable or blocked: submissions are disabled in all three */
  function downNote() {
    if (SRV.state === "offline") return `<div class="note bad"><strong>${esc(t("offline_msg"))}</strong></div>`;
    if (SRV.state === "unreachable" || SRV.state === "blocked") {
      const msg = SRV.state === "blocked" ? t("msg_blocked", { code: SRV.code || "?" }) : t("msg_unreachable");
      return `<div class="note warn"><strong>${esc(msg)}</strong><p class="small">${esc(t("msg_explore"))} <button class="btn sec small" id="recheck">${esc(t("btn_recheck"))}</button></p></div>`;
    }
    return "";
  }

  /* ---------------- step 1: choose + upload ---------------- */
  function validateChoice() {
    const L = lim(), out = [];
    if (!S.name.trim()) out.push(t("v_name"));
    if (S.mode !== "pos") {
      if (!S.cctv) out.push(t("v_cctv"));
      else if (L) {
        const ext = "." + S.cctv.name.split(".").pop().toLowerCase();
        if (!L.video_exts.includes(ext)) out.push(t("e_bad_type", { allowed: L.video_exts.join(", ") }));
        if (S.cctv.size > L.max_video_mb * 1048576) out.push(t("e_too_large", { max_mb: L.max_video_mb }));
      }
    }
    if (S.mode !== "cctv") {
      if (!S.pos) out.push(t("v_pos"));
      else if (L) {
        const ext = "." + S.pos.name.split(".").pop().toLowerCase();
        if (!L.pos_exts.includes(ext)) out.push(t("e_bad_type", { allowed: L.pos_exts.join(", ") }));
        if (S.pos.size > L.max_pos_mb * 1048576) out.push(t("e_too_large", { max_mb: L.max_pos_mb }));
      }
    }
    if (!S.consent) out.push(t("v_consent"));
    return out;
  }
  async function putChunks(kind, file, chunkBytes) {
    let off = 0, tries = 0;
    while (off < file.size) {
      if (S.cancelled) return;
      const end = Math.min(file.size, off + chunkBytes);
      let r;
      try { r = await api(`/api/jobs/${S.job.id}/upload/${kind}?offset=${off}`, { method: "PUT", body: file.slice(off, end), timeout: 120000 }); }
      catch (e) { r = null; }
      if (r && r.ok) { off = (await r.json()).received; tries = 0; S.up[kind] = off; S.up.speed = (S.up.cctv + S.up.pos) / Math.max(1, (Date.now() - S.up.started) / 1000); tick(); continue; }
      const j = r ? await jerr(r) : { error: "network" };
      if (j.error === "offset_mismatch") { off = j.params.received; continue; }              /* resume exactly where the server stopped */
      if (j.error === "rate_limited" && j.params && j.params.retry_s <= 60 && tries++ < 6) { await new Promise(res => setTimeout(res, (j.params.retry_s + 1) * 1000)); continue; }   /* a short pause: wait, do not fail the upload */
      if (j.error === "network" || (r && r.status >= 500)) {
        if (++tries > 6) throw j;
        await new Promise(res => setTimeout(res, 1500 * tries));
        try { const q = await api(`/api/jobs/${S.job.id}/upload/${kind}`); if (q.ok) off = (await q.json()).received; } catch (e) { /* retry */ }
        continue;
      }
      throw j;
    }
    const c = await api(`/api/jobs/${S.job.id}/upload/${kind}/complete`, { method: "POST" });
    const cj = await jerr(c);
    if (!c.ok) throw cj;
    S.info[kind] = cj.info;
  }
  function videoDuration(file) {
    return new Promise(res => {
      const v = document.createElement("video"), url = URL.createObjectURL(file);
      const done = d => { URL.revokeObjectURL(url); v.removeAttribute("src"); res(d); };
      const timer = setTimeout(() => done(null), 5000);
      v.preload = "metadata"; v.muted = true;
      v.onloadedmetadata = () => { clearTimeout(timer); done(isFinite(v.duration) ? v.duration : null); };
      v.onerror = () => { clearTimeout(timer); done(null); };
      v.src = url;
    });
  }
  async function startUpload() {
    S.err = null;
    const v = validateChoice();
    if (v.length) { S.err = v; tick(true); return; }
    /* Check the length in the browser first so nobody uploads a gigabyte only to be refused. Some codecs (e.g. HEVC) cannot be read by every browser: then the server checks. */
    const L = lim();
    if (S.mode !== "pos" && L) {
      const d = await videoDuration(S.cctv);
      if (d && d > L.max_video_minutes * 60 + 5) { S.err = [t("e_too_long", { minutes: Math.round(d / 60 * 10) / 10, max_minutes: L.max_video_minutes })]; tick(true); return; }
    }
    S.busy = true; S.cancelled = false; S.up = { cctv: 0, pos: 0, total: (S.cctv ? S.cctv.size : 0) + (S.pos ? S.pos.size : 0), speed: 0, started: Date.now() };
    tick(true);
    try {
      const body = { mode: S.mode, name: S.name.trim(), consent: true };
      if (S.mode !== "pos") body.cctv = { filename: S.cctv.name, size: S.cctv.size };
      if (S.mode !== "cctv") body.pos = { filename: S.pos.name, size: S.pos.size };
      const r = await Backend.call("/api/jobs", { method: "POST", json: body });
      const j = await jerr(r);
      if (!r.ok) throw j;
      S.job = { id: j.id, token: j.token };
      const chunk = j.chunk_mb * 1048576;
      if (S.mode !== "pos") await putChunks("cctv", S.cctv, chunk);
      if (S.mode !== "cctv") await putChunks("pos", S.pos, chunk);
      if (S.cancelled) return;
      await enterConfigure();
    } catch (e) {
      S.err = [errText(e && e.error ? e : { error: "network" })];
      if (S.job) { api(`/api/jobs/${S.job.id}`, { method: "DELETE" }).catch(() => { }); S.job = null; }
    }
    S.busy = false; tick(true);
  }
  function abortUpload() { S.cancelled = true; S.busy = false; if (S.job) api(`/api/jobs/${S.job.id}/cancel`, { method: "POST" }).catch(() => { }); S.job = null; tick(true); }

  /* ---------------- step 2: configure ---------------- */
  async function enterConfigure() {
    S.step = 2;
    const now = new Date();
    S.cfg.date = S.cfg.date || now.toISOString().slice(0, 10);
    S.cfg.time = S.cfg.time || "10:00";
    if (S.mode !== "pos") await loadFrame(0);
    if (S.mode !== "cctv") {
      const r = await api(`/api/jobs/${S.job.id}/pos`), j = await jerr(r);
      if (!r.ok) throw j;
      S.cfg.posInfo = j;
      const sug = j.suggestion || {};
      S.cfg.posMap = { h: j.header_row, cols: Object.assign({}, sug.columns || {}), pay: Object.values(sug.payments || {}), dayfirst: true, rowsBills: false };
    }
    tick(true);
  }
  async function loadFrame(sec) {
    const r = await api(`/api/jobs/${S.job.id}/frame?t=${sec}`);
    if (!r.ok) throw await jerr(r);
    const w = +r.headers.get("X-Frame-Width"), h = +r.headers.get("X-Frame-Height");
    const url = URL.createObjectURL(await r.blob());
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    S.cfg.frame = { img, w, h, sec };
  }
  function polyArea(p) { let a = 0; p.forEach((q, i) => { const n = p[(i + 1) % p.length]; a += q[0] * n[1] - n[0] * q[1]; }); return Math.abs(a) / 2; }
  function nextLabel() { let n = 1; const used = new Set(S.cfg.tables.map(x => x.label)); while (used.has(String(n))) n++; return String(n); }
  function drawZones() {
    const cv = $("#zcanvas"), f = S.cfg.frame;
    if (!cv || !f) return;
    const k = cv.width / f.w, g = cv.getContext("2d");
    /* Sizes are in screen pixels, converted to canvas pixels, so lines and labels stay readable on a phone as well as on a desktop. */
    const u = cv.width / Math.max(260, cv.clientWidth || 600);
    g.drawImage(f.img, 0, 0, cv.width, cv.height);
    const shape = (pts, col, label, fill) => {
      if (!pts.length) return;
      g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0] * k, p[1] * k) : g.moveTo(p[0] * k, p[1] * k))); if (fill) g.closePath();
      if (fill) { g.fillStyle = col + "55"; g.fill(); }
      g.strokeStyle = col; g.lineWidth = 2.5 * u; g.stroke();
      if (label) { const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length * k, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length * k; const fs = 16 * u, bw = Math.max(26 * u, (String(label).length * 11 + 14) * u); g.font = `bold ${fs}px sans-serif`; g.fillStyle = "#000"; g.fillRect(cx - bw / 2, cy - fs, bw, fs * 1.4); g.fillStyle = "#fff"; g.textAlign = "center"; g.fillText(label, cx, cy + fs * 0.1); }
    };
    S.cfg.tables.forEach(tb => shape(tb.polygon, "#4682B4", tb.label, true));
    shape(S.cfg.draft, "#F0A202", null, false);
    S.cfg.draft.forEach(p => { g.fillStyle = "#F0A202"; g.beginPath(); g.arc(p[0] * k, p[1] * k, 5 * u, 0, 7); g.fill(); });
    if (S.cfg.rubber) shape(S.cfg.rubber, "#F0A202", null, true);
  }
  function bindZones() {
    const cv = $("#zcanvas"), f = S.cfg.frame;
    if (!cv || !f) return;
    cv.width = f.img.naturalWidth; cv.height = f.img.naturalHeight;
    const pt = e => { const r = cv.getBoundingClientRect(); return [Math.round(((e.clientX - r.left) / r.width) * f.w), Math.round(((e.clientY - r.top) / r.height) * f.h)]; };
    let start = null;
    cv.onpointerdown = e => {
      const p = pt(e);
      if (S.cfg.tool === "rect") { start = p; cv.setPointerCapture(e.pointerId); }
      else {
        S.cfg.draft.push(p); drawZones();
        const cp = $("#closepoly"), up = $("#undopt");                                  /* enable the buttons as soon as they can be used, without redrawing the page */
        if (cp) cp.disabled = S.cfg.draft.length < 3;
        if (up) up.disabled = false;
      }
    };
    cv.onpointermove = e => {
      if (S.cfg.tool === "rect" && start) { const p = pt(e); S.cfg.rubber = [[start[0], start[1]], [p[0], start[1]], [p[0], p[1]], [start[0], p[1]]]; drawZones(); }
    };
    cv.onpointerup = e => {
      if (S.cfg.tool === "rect" && start) {
        const p = pt(e), poly = [[start[0], start[1]], [p[0], start[1]], [p[0], p[1]], [start[0], p[1]]];
        S.cfg.rubber = null; start = null;
        if (polyArea(poly) > 600) { S.cfg.tables.push({ label: nextLabel(), polygon: poly }); S.cfg.check = null; tick(true); } else drawZones();
      }
    };
    cv.ondblclick = () => closePoly();
    drawZones();
  }
  function closePoly() {
    if (S.cfg.draft.length >= 3 && polyArea(S.cfg.draft) > 600) { S.cfg.tables.push({ label: nextLabel(), polygon: S.cfg.draft }); S.cfg.check = null; }
    S.cfg.draft = []; tick(true);
  }
  function posPayload() {
    const m = S.cfg.posMap, hdr = S.cfg.posInfo.preview, header = S.cfg.posInfo.header;
    const payments = {};
    (m.pay || []).forEach(i => { payments[String(header[i] || "col" + (i + 1)).trim()] = i; });
    const columns = {};
    Object.entries(m.cols).forEach(([k, v]) => { if (v !== "" && v != null && v >= 0) columns[k] = +v; });
    return { header_row: m.h, columns, payments, dayfirst: m.dayfirst, bills_from_rows: m.rowsBills };
  }
  async function saveAndStart() {
    S.err = null; S.cfg.saving = true; tick(true);
    try {
      const body = {};
      if (S.mode !== "pos") {
        if (!S.cfg.tables.length) throw { error: "tables_required", params: { max_tables: (lim() || {}).max_tables || 30 } };
        body.cctv = { tables: S.cfg.tables, date: S.cfg.date, start_time: S.cfg.time };
      }
      if (S.mode !== "cctv") body.pos = { mapping: posPayload() };
      const r = await api(`/api/jobs/${S.job.id}/config`, { method: "POST", json: body }), j = await jerr(r);
      if (!r.ok) throw j;
      S.cfg.check = j;
      if (S.mode === "both" && j.overlap === false && !S.cfg.okNoOverlap) { S.cfg.saving = false; S.err = [t("cmb_no_overlap_warn")]; S.cfg.needOk = true; tick(true); return; }
      const s = await api(`/api/jobs/${S.job.id}/start`, { method: "POST" }), sj = await jerr(s);
      if (!s.ok) throw sj;
      S.st = sj; S.step = 3; S.lost = 0; save(); poll();
    } catch (e) { S.err = [errText(e)]; }
    S.cfg.saving = false; tick(true);
  }

  /* ---------------- step 3: process ---------------- */
  async function poll() {
    clearTimeout(pollTimer);
    if (!S.job || S.step !== 3) return;
    try {
      const r = await api(`/api/jobs/${S.job.id}`, { timeout: 8000 });
      if (r.status === 404) { S.err = [t("e_not_found")]; S.step = 1; S.job = null; save(); tick(true); return; }
      S.st = await r.json(); S.lost = 0;
      if (S.st.status === "finished") { await loadResults(); return; }
      if (["failed", "cancelled", "expired"].includes(S.st.status)) { tick(true); save(); return; }
    } catch (e) { S.lost++; }
    tick(true);
    pollTimer = setTimeout(poll, Math.min(10000, 1500 + S.lost * 1500));
  }
  async function loadResults() {
    const r = await api(`/api/jobs/${S.job.id}/results`), j = await jerr(r);
    if (!r.ok) { S.err = [errText(j)]; tick(true); return; }
    S.results = j; S.step = 4; S.tab = "overview"; save(); tick(true);
  }
  async function cancelJob() { try { await api(`/api/jobs/${S.job.id}/cancel`, { method: "POST" }); } catch (e) { /* ignore */ } reset(); tick(true); }
  async function deleteData() { try { await api(`/api/jobs/${S.job.id}`, { method: "DELETE" }); } catch (e) { /* ignore */ } reset(); tick(true); }
  async function resume() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(LS) || "null"); } catch (e) { /* ignore */ }
    if (!saved || S.job) return;
    try {
      S.job = { id: saved.id, token: saved.token }; S.mode = saved.mode; S.name = saved.name;
      const r = await api(`/api/jobs/${saved.id}`), j = await jerr(r);
      if (!r.ok) { S.job = null; save(); return; }
      S.st = j;
      if (["queued", "running"].includes(j.status)) { S.step = 3; poll(); }
      else if (j.status === "finished") { await loadResults(); }
      else { S.job = null; save(); }
    } catch (e) { S.job = null; }
    tick(true);
  }
  async function download(kind) {
    const r = await api(`/api/jobs/${S.job.id}/export?kind=${kind}`);
    if (!r.ok) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await r.blob()); a.download = `finch_${kind}.csv`; a.click();
  }

  /* ---------------- rendering ---------------- */
  const stepsBar = () => `<div class="steps">${["s_upload", "s_config", "s_process", "s_results"].map((k, i) => `<div class="${i + 1 === S.step ? "on" : i + 1 < S.step ? "done" : ""}">${i + 1}. ${esc(t(k))}</div>`).join("")}</div>`;
  const errBox = () => (S.err && S.err.length ? `<div class="note bad">${S.err.map(x => `<div class="err">${esc(x)}</div>`).join("")}</div>` : "");

  // The limits come from the live server. Until the server has answered (or while it is offline) show "checking", never "?".
  function limHtml() {
    const L = lim();
    if (!L) return `<strong>${esc(t("lim_title"))}</strong><ul><li>${esc(t(offline() ? "lim_unknown_off" : "lim_unknown"))}</li></ul>`;
    const size = L.max_video_mb >= 1024 ? (L.max_video_mb / 1024) + " GB" : L.max_video_mb + " MB";
    return `<strong>${esc(t("lim_title"))}</strong><ul><li>${esc(t("lim_cctv", { min: L.max_video_minutes, size }))}</li><li>${esc(t("lim_pos", { mb: L.max_pos_mb }))}</li><li>${esc(t("lim_rec"))}</li><li>${esc(t("lim_queue", { n: L.max_waiting_jobs }))}</li><li>${esc(t("lim_keep", { h: L.retention_hours }))}</li></ul>`;
  }

  function viewUpload() {
    const off = offline(); S.shownState = SRV.state + ":" + SRV.code;
    const fileRow = (kind, file, accept) => `<label class="f">${esc(t("f_" + kind))}</label>${file ? `<div class="row"><strong>${esc(file.name)}</strong><span class="muted small">${mb(file.size)} MB</span><button class="btn sec small" data-clear="${kind}" ${S.busy ? "disabled" : ""}>${esc(t("change"))}</button></div>`
      : `<input type="file" data-file="${kind}" accept="${accept}">`}`;
    const prog = S.busy ? `<div class="card"><strong>${esc(t("up_progress"))}</strong>${["cctv", "pos"].filter(k => S[k]).map(k => `<div class="small">${esc(t("f_" + k))}: ${mb(S.up[k])} / ${mb(S[k].size)} MB</div><div class="bar"><i style="width:${(100 * S.up[k] / S[k].size).toFixed(1)}%"></i></div>`).join("")}
      <p class="muted small">${esc(t("up_speed", { v: (S.up.speed / 1048576).toFixed(1) }))}</p><button class="btn sec small" id="abort">${esc(t("cancel"))}</button></div>` : "";
    return `<h1>${esc(t("nav_analyze"))}</h1><p>${badge("new", "b_new")}<span class="srvchip"></span></p>${stepsBar()}
    ${off ? downNote() : SRV.health && !SRV.health.accepting ? `<div class="note warn">${esc(t("full_msg"))}</div>` : ""}
    <div class="card"><label class="f" for="rname">${esc(t("f_name"))}</label><input type="text" id="rname" maxlength="60" value="${esc(S.name)}" placeholder="${esc(t("f_name_ph"))}" ${S.busy ? "disabled" : ""}>
      <label class="f">${esc(t("f_mode"))}</label><div class="grid g3">${["cctv", "pos", "both"].map(m => `<label class="opt ${S.mode === m ? "on" : ""}"><input type="radio" name="mode" value="${m}" ${S.mode === m ? "checked" : ""} ${S.busy ? "disabled" : ""}><span><strong>${esc(t("mode_" + m))}</strong><br><span class="muted small">${esc(t("mode_" + m + "_d"))}</span></span></label>`).join("")}</div>
      ${S.mode !== "pos" ? fileRow("cctv", S.cctv, "video/*,.mp4,.mov,.avi,.mkv,.m4v") : ""}${S.mode !== "cctv" ? fileRow("pos", S.pos, ".csv,.xlsx") : ""}
      <div class="note" id="limbox">${limHtml()}</div>
      <label class="opt"><input type="checkbox" id="consent" ${S.consent ? "checked" : ""} ${S.busy ? "disabled" : ""}><span>${esc(t("consent"))}</span></label>
      <p class="muted small">${esc(t("privacy_note"))}</p>${errBox()}
      <button class="btn" id="go" ${S.busy || off || (SRV.health && !SRV.health.accepting) ? "disabled" : ""}>${esc(t("btn_upload"))}</button></div>${prog}
    <p class="muted small">${esc(t("soba_still"))} <a href="#/example">${esc(t("nav_example"))}</a></p>`;
  }

  function viewConfigure() {
    const c = S.cfg, f = c.frame, L = lim();
    let cctv = "";
    if (S.mode !== "pos") {
      const dur = (S.info.cctv && S.info.cctv.duration_s) || 0;
      cctv = `<div class="card"><h3>${esc(t("cfg_cctv"))}</h3>
        <div class="grid g3"><div><label class="f">${esc(t("cfg_date"))}</label><input type="date" id="cdate" value="${esc(c.date)}"></div><div><label class="f">${esc(t("cfg_time"))}</label><input type="time" step="1" id="ctime" value="${esc(c.time)}"></div>
        <div><label class="f">${esc(t("cfg_ntables"))}</label><div class="metric"><div class="v">${c.tables.length}</div></div></div></div>
        <p class="muted small">${esc(t("cfg_video", { d: hms(dur), w: S.info.cctv ? S.info.cctv.width : "?", h: S.info.cctv ? S.info.cctv.height : "?" }))}</p>
        <div class="note">${esc(t("cfg_zone_help"))}</div>
        <div class="row"><label class="opt ${c.tool === "rect" ? "on" : ""}"><input type="radio" name="tool" value="rect" ${c.tool === "rect" ? "checked" : ""}>${esc(t("tool_rect"))}</label><label class="opt ${c.tool === "poly" ? "on" : ""}"><input type="radio" name="tool" value="poly" ${c.tool === "poly" ? "checked" : ""}>${esc(t("tool_poly"))}</label>
          ${c.tool === "poly" ? `<button class="btn sec small" id="closepoly" ${c.draft.length < 3 ? "disabled" : ""}>${esc(t("close_shape"))}</button><button class="btn sec small" id="undopt" ${c.draft.length ? "" : "disabled"}>${esc(t("undo_point"))}</button>` : ""}
          <button class="btn sec small" id="undotbl" ${c.tables.length ? "" : "disabled"}>${esc(t("undo_table"))}</button><button class="btn sec small" id="cleartbl" ${c.tables.length ? "" : "disabled"}>${esc(t("clear_tables"))}</button></div>
        <p class="hint"><strong>${esc(t(c.tool === "rect" ? "cfg_hint_rect" : "cfg_hint_poly", { n: nextLabel() }))}</strong>${c.tables.length ? " " + esc(t("cfg_hint_done", { n: c.tables.length })) : ""}</p>
        <div class="zone-wrap" style="margin-top:8px">${f ? `<canvas id="zcanvas"></canvas>` : `<p style="color:#fff;padding:20px">${esc(t("loading"))}</p>`}</div>
        <label class="f">${esc(t("cfg_frame"))} (${hms(c.frameT)})</label><input type="range" id="fslider" min="0" max="${Math.max(0, Math.floor(dur - 1))}" value="${c.frameT}" style="width:100%">
        ${c.tables.length ? `<div class="scroll"><table class="t"><tr><th>${esc(t("cfg_label"))}</th><th></th></tr>${c.tables.map((tb, i) => `<tr><td><input type="text" maxlength="8" data-lbl="${i}" value="${esc(tb.label)}" style="max-width:120px"></td><td><button class="btn sec small" data-del="${i}">${esc(t("remove"))}</button></td></tr>`).join("")}</table></div>` : ""}</div>`;
    }
    let pos = "";
    if (S.mode !== "cctv" && c.posInfo) {
      const m = c.posMap, info = c.posInfo, header = info.header, nHead = header.length;
      const opts = (sel) => `<option value="">${esc(t("pos_none"))}</option>` + header.map((h, i) => h === "" ? "" : `<option value="${i}" ${String(sel) === String(i) ? "selected" : ""}>${esc(t("pos_col", { n: i + 1 }))}: ${esc(h)}</option>`).join("");
      pos = `<div class="card"><h3>${esc(t("cfg_pos"))}</h3><p class="muted small">${esc(t("pos_help"))}</p>
        <label class="f">${esc(t("pos_header_row"))}</label><input type="number" id="phead" min="1" max="30" value="${m.h + 1}" style="max-width:120px">
        <div class="scroll"><table class="t">${info.preview.slice(0, 8).map((r, i) => `<tr class="${i === m.h ? "hl" : ""}">${r.slice(0, 10).map(x => `<td>${esc(x)}</td>`).join("")}</tr>`).join("")}</table></div>
        <div class="grid g3">${["date_hour", "net", "gross", "discount", "bills", "customers"].map(k => `<div><label class="f">${esc(t("pf_" + k))}${k === "date_hour" ? " *" : ""}</label><select data-pf="${k}">${opts(m.cols[k])}</select></div>`).join("")}</div>
        <label class="opt"><input type="checkbox" id="pdf" ${m.dayfirst ? "checked" : ""}><span>${esc(t("pos_dayfirst"))}</span></label>
        <label class="opt"><input type="checkbox" id="prb" ${m.rowsBills ? "checked" : ""}><span>${esc(t("pos_rowsbills"))}</span></label><p class="muted small">${esc(t("pos_missing_note"))}</p></div>`;
    }
    const chk = c.check;
    const overlap = S.mode === "both" && chk ? `<div class="note ${chk.overlap ? "ok" : "warn"}">${esc(chk.overlap ? t("cmb_overlap_ok") : t("cmb_no_overlap"))}</div>` : "";
    return `<h1>${esc(t("nav_analyze"))}</h1><p>${badge("new", "b_new")}<span class="srvchip"></span></p>${stepsBar()}${cctv}${pos}${overlap}${errBox()}
      <div class="row">${c.needOk ? `<button class="btn" id="startanyway">${esc(t("btn_continue_anyway"))}</button>` : `<button class="btn" id="startbtn" ${c.saving || offline() ? "disabled" : ""}>${esc(t("btn_start"))}</button>`}<button class="btn sec" id="discard">${esc(t("btn_discard"))}</button></div>`;
  }

  function stageList() {
    const m = S.mode, all = { cctv: ["queued", "validate", "detect", "occupancy", "preview", "finalize"], pos: ["validate", "pos", "finalize"], both: ["queued", "validate", "pos", "detect", "occupancy", "preview", "combine", "finalize"] }[m];
    const cur = S.st ? S.st.stage : "queued", idx = all.indexOf(cur), fin = S.st && S.st.status === "finished";
    return all.map((k, i) => {
      const done = fin || (idx >= 0 && i < idx), on = !fin && i === idx;
      const icon = done ? "&#10003;" : on ? "&#9679;" : "&#9675;";
      const extra = on && k === "detect" && S.st.progress != null ? ` - ${Math.round(S.st.progress * 100)}%` : "";
      return `<div class="stage"><span class="i" style="color:${done ? "var(--ok)" : on ? "var(--brand)" : "var(--muted)"}">${icon}</span><span ${on ? 'style="font-weight:700"' : ""}>${esc(t("stg_" + k))}${extra}</span></div>`;
    }).join("");
  }
  function viewProcess() {
    const s = S.st || {}, failed = s.status === "failed", cancelled = s.status === "cancelled";
    const eta = s.eta && s.eta.seconds != null ? `<p>${esc(t("eta", { t: hms(s.eta.seconds) }))} <span class="muted small">(${esc(t("eta_" + s.eta.basis, { n: s.eta.jobs_measured }))})</span></p>` : "";
    const q = s.queue_position != null ? (s.queue_position === 0 && s.status === "running" ? `<p>${esc(t("q_running"))}</p>` : `<p>${esc(t("q_pos", { n: s.queue_position }))}</p>`) : "";
    const prog = s.stage === "detect" && s.progress != null ? `<div class="bar"><i style="width:${(s.progress * 100).toFixed(0)}%"></i></div>` : "";
    return `<h1>${esc(t("nav_analyze"))}</h1><p>${badge("new", "b_new")}<span class="srvchip"></span></p>${stepsBar()}
    <div class="card"><h3>${esc(S.name)}</h3>${failed ? `<div class="note bad"><strong>${esc(t("proc_failed"))}</strong> ${esc(errText(s.error || {}))}</div>` : cancelled ? `<div class="note warn">${esc(t("proc_cancelled"))}</div>` : ""}
      ${S.lost > 2 ? `<div class="note warn">${esc(t("reconnecting"))}</div>` : ""}${stageList()}${prog}${q}${eta}
      <p class="muted small">${esc(t("proc_note"))}</p>
      <div class="row">${failed || cancelled ? `<button class="btn" id="again">${esc(t("btn_again"))}</button>` : `<button class="btn danger" id="cancelj">${esc(t("btn_cancel_analysis"))}</button>`}</div></div>`;
  }

  /* ---------------- results ---------------- */
  const TABS = ["overview", "cctv", "occupancy", "pos", "combined", "events", "recs", "export"];
  function tabAvail(k) { const R = S.results; return { cctv: !!R.cctv, occupancy: !!R.cctv, pos: !!R.pos, combined: !!(R.cctv && R.pos) }[k] !== false; }
  function evText(e) {
    const p = e.params || {}, c = e.code, base = (x) => t("ev_" + x, Object.assign({}, p, { hour: (p.hour || "").slice(-5), share: p.share != null ? Math.round(p.share * 100) : "", ratio: p.ratio != null ? fmt(p.ratio, 1) : "" }));
    if (e.source === "cctv") return { head: t("tbl", { n: p.table }) + " - " + hms(p.start_s) + " - " + t("about_s", { s: Math.round(p.duration_s || 0) }), body: t("evc_" + (c.replace("cctv_", "")), {}) };
    return { head: base(c + "_h"), body: base(c) };
  }
  function recText(r) { const p = r.params || {}; return t("rec_" + r.code, Object.assign({}, p, { hour: (p.hour || "").slice(-5), avg: p.avg != null ? fmt(p.avg, 1) : "", peak: p.peak != null ? fmt(p.peak, 1) : "", pk: p.peak_at_s != null ? hms(p.peak_at_s) : "", qt: p.quiet_at_s != null ? hms(p.quiet_at_s) : "", minutes: p.minutes })); }
  function viewResults() {
    const R = S.results, C = R.cctv, P = R.pos, tabs = TABS.filter(k => k === "overview" || k === "events" || k === "recs" || k === "export" || tabAvail(k));
    let body = "";
    const m = C && C.metrics, ps = P && P.summary;
    const clock = s => (C && C.start_iso ? clockAt(C.start_iso, s) + " (" + hms(s) + ")" : hms(s));
    const posMetrics = () => { const salesLabel = ps.sales_basis === "net" ? t("m_net") : t("m_gross"); return `${metric(salesLabel, fmt(ps.sales_total))}${metric(t("m_customers"), fmt(ps.customers_total))}${metric(t("m_bills"), fmt(ps.bills_total))}${metric(t("m_disc"), ps.discount_total == null ? null : fmt(Math.abs(ps.discount_total)))}${metric(t("m_perbill"), ps.net_per_bill == null ? null : fmt(ps.net_per_bill, 1))}${metric(t("m_peak"), ps.peak_sales_hour)}`; };
    if (S.tab === "overview") {
      body = `<div class="note">${esc(t("res_notice"))}</div>${C ? `<h3>${esc(t("sec_cctv"))}</h3><div class="grid g4">${metric(t("m_avg_occ"), fmt(m.avg_occupied_tables, 1), t("of_tables", { n: C.tables }))}${metric(t("m_peak_occ"), fmt(m.peak_occupied_tables, 1), t("at", { x: clock(m.peak_at_s) }))}${metric(t("m_quiet"), fmt(m.quietest_occupied_tables, 1), t("at", { x: clock(m.quietest_at_s) }))}${metric(t("m_tables"), C.tables)}${metric(t("m_window"), hms(C.window_s))}${metric(t("m_people"), fmt(m.avg_people_detected, 1), t("people_note"))}</div>` : `<p class="muted">${esc(t("no_cctv"))}</p>`}
        ${P ? `<h3>${esc(t("sec_pos"))}</h3><div class="grid g4">${posMetrics()}</div>` : `<p class="muted">${esc(t("no_pos"))}</p>`}
        <div class="note warn"><strong>${esc(t("limits"))}</strong><ul>${tl("res_limits").filter((x, i) => R.cctv || i > 1).map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>`;
    } else if (S.tab === "cctv") {
      body = C.has_preview ? `<video controls preload="metadata" playsinline src="${Backend.url}/api/jobs/${S.job.id}/preview.mp4?token=${encodeURIComponent(S.job.token)}"></video><p>${esc(t("cctv_cap"))}</p><div class="legend">${["Occupied", "Empty", "Needs Review", "Cannot Determine"].map(s => `<span><i style="background:${COL[s]}"></i>${esc(stateName(s))}</span>`).join("")}</div>` : `<div class="note warn">${esc(t("no_preview"))}</div>`;
    } else if (S.tab === "occupancy") {
      const s = C.series, tabsL = Object.keys(s.per_table);
      body = `<h3>${esc(t("c_occ_time"))}</h3>${lineArea(s.t, s.occupied, { max: Math.max(C.tables, 1), xlabel: x => hms(x), label: t("c_occ_time") })}<p class="muted small">${esc(t("c_occ_time_n", { bin: C.bin_s }))}</p>
        <h3>${esc(t("c_per_table"))}</h3>${heat(tabsL.map(k => ({ label: t("tbl", { n: k }), vals: s.per_table[k] })))}<p class="muted small">${esc(t("c_heat_n"))}</p>
        <h3>${esc(t("c_minutes"))}</h3><div class="legend">${["Occupied", "Empty", "Needs Review", "Cannot Determine"].map(x => `<span><i style="background:${COL[x]}"></i>${esc(stateName(x))}</span>`).join("")}</div>${barsStacked(C.per_table.map(x => ({ label: t("tbl", { n: x.label }), values: Object.fromEntries(Object.entries(x.seconds).map(([k, v]) => [k, v / 60])) })), { stateName })}
        <div class="scroll"><table class="t"><tr><th>${esc(t("tbl_h"))}</th><th>${esc(t("occ_share"))}</th><th>${esc(t("occ_periods"))}</th><th>${esc(t("rev_periods"))}</th></tr>${C.per_table.map(x => `<tr><td>${esc(x.label)}</td><td>${fmt(100 * (x.occupied_share || 0), 0)}%</td><td>${x.occupied_periods}</td><td>${x.review_periods}</td></tr>`).join("")}</table></div>
        <p class="muted small">${esc(t("occ_vs_customers"))}</p>`;
    } else if (S.tab === "pos") {
      const hrs = P.hours, lab = hrs.map(h => h.hour.slice(P.summary.days > 1 ? 5 : 11));
      body = `<div class="grid g4">${posMetrics()}</div><div class="grid g2"><div><h3>${esc(t("c_net"))}</h3>${barsSimple(lab, hrs.map(h => h.net != null ? h.net : h.gross), { color: "#7B8FA3" })}</div>
        ${ps.customers_total != null ? `<div><h3>${esc(t("c_cust"))}</h3>${barsSimple(lab, hrs.map(h => h.customers), { color: "#9AA5B1" })}</div>` : ""}${ps.bills_total != null ? `<div><h3>${esc(t("c_bills"))}</h3>${barsSimple(lab, hrs.map(h => h.bills), { color: "#A89F8F" })}</div>` : ""}
        ${ps.discount_total != null ? `<div><h3>${esc(t("c_disc"))}</h3>${barsSimple(lab, hrs.map(h => h.discount == null ? null : Math.abs(h.discount)), { color: "#8FA3A0" })}</div>` : ""}</div>
        ${ps.missing && ps.missing.length ? `<div class="note">${esc(t("pos_unavailable", { x: ps.missing.map(k => t("pf_" + k)).join(", ") }))}</div>` : ""}
        <h3>${esc(t("file_checks"))}</h3>${P.checks.map(c => `<div>${c.ok === true ? "&#9989;" : c.ok === false ? "&#9888;&#65039;" : "&#10134;"} <strong>${esc(c.name)}</strong>: ${esc(c.detail)}</div>`).join("")}${P.notes.map(n => `<div>&#8505;&#65039; ${esc(n)}</div>`).join("")}`;
    } else if (S.tab === "combined") {
      const cb = R.combined;
      if (!cb || cb.status !== "ok") body = `<div class="note warn">${esc(t(cb && cb.status === "no_cctv_clock" ? "cmb_noclock" : "cmb_no_overlap"))}</div>`;
      else {
        const hrs = cb.hours, lab = hrs.map(h => h.hour.slice(11));
        body = `<div class="note">${esc(t("cmb_note2", { a: cb.cctv_window[0].replace("T", " "), b: cb.cctv_window[1].replace("T", " ") }))}</div>
          <div class="scroll"><table class="t"><tr><th>${esc(t("hour"))}</th><th>${esc(t("cmb_cov"))}</th><th>${esc(t("cmb_occ"))}</th><th>${esc(t("m_net"))}</th><th>${esc(t("m_customers"))}</th><th>${esc(t("m_bills"))}</th></tr>${hrs.map(h => `<tr><td>${h.hour.replace("T", " ")}</td><td>${fmt(h.coverage_min, 1)} / 60</td><td>${fmt(h.avg_occupied_tables, 1) || esc(t("na"))}</td><td>${fmt(h.net != null ? h.net : h.gross) || esc(t("na"))}</td><td>${fmt(h.customers) || esc(t("na"))}</td><td>${fmt(h.bills) || esc(t("na"))}</td></tr>`).join("")}</table></div>
          <div class="grid g2"><div><h3>${esc(t("cmb_occ"))}</h3>${barsSimple(lab, hrs.map(h => h.avg_occupied_tables), { color: "#4682B4", dec: 1 })}</div><div><h3>${esc(t("m_net"))}</h3>${barsSimple(lab, hrs.map(h => h.net != null ? h.net : h.gross), { color: "#7B8FA3" })}</div></div>
          ${hrs.some(h => h.coverage_share < 0.8) ? `<div class="note warn">${esc(t("cmb_partial"))}</div>` : ""}<p class="muted small">${esc(t("cmb_caveat2"))}</p>`;
      }
    } else if (S.tab === "events") {
      const ev = R.events || [];
      body = `<div class="note">${esc(t("ev_notproof"))}</div>${ev.length ? ev.map(e => { const x = evText(e); return `<details open><summary>${badge(e.source === "cctv" ? "new" : e.source === "pos" ? "real" : "plan", "src_" + e.source)} ${esc(x.head)}</summary><p>${esc(x.body)}</p></details>`; }).join("") : `<p>${esc(t(R.pos || R.cctv ? "ev_none" : "ev_insufficient"))}</p>`}
        ${C && C.window_s < 120 ? `<p class="muted small">${esc(t("ev_short"))}</p>` : ""}`;
    } else if (S.tab === "recs") {
      const rc = R.recommendations || [];
      body = `<p class="muted small">${esc(t("rec_intro"))}</p>${rc.length ? `<ul>${rc.map(r => `<li>${esc(recText(r))}</li>`).join("")}</ul>` : `<p>${esc(t("rec_none"))}</p>`}<p class="muted small">${esc(t("rec_caveat"))}</p>`;
    } else if (S.tab === "export") {
      body = `<p>${esc(t("exp_intro"))}</p><div class="row">${C ? `<button class="btn sec" data-dl="occupancy">${esc(t("exp_occ"))}</button>` : ""}${P ? `<button class="btn sec" data-dl="pos">${esc(t("exp_pos"))}</button>` : ""}${R.combined && R.combined.status === "ok" ? `<button class="btn sec" data-dl="combined">${esc(t("exp_cmb"))}</button>` : ""}</div>
        <div class="note warn">${esc(t("exp_expire", { h: (lim() || {}).retention_hours || 24 }))}</div><button class="btn danger" id="deldata">${esc(t("btn_delete_data"))}</button>`;
    }
    return `<h1>${esc(S.name || R.restaurant)}</h1><p>${badge("new", "b_new")}<span class="srvchip"></span></p>${stepsBar()}
      <nav class="tabs">${tabs.map(k => `<button data-tab="${k}" class="${S.tab === k ? "on" : ""}">${esc(t("tab_" + k))}</button>`).join("")}</nav>${body}
      <p><button class="btn sec" id="newone">${esc(t("btn_new"))}</button></p>`;
  }

  function render() {
    if (offline() && S.step === 1 && !S.busy) { /* shown inside viewUpload as the bilingual offline message; Home and Example are unaffected */ }
    if (S.step === 1) return viewUpload();
    if (S.step === 2) return viewConfigure();
    if (S.step === 3) return viewProcess();
    return viewResults();
  }
  function bind() {
    $$("[data-file]").forEach(i => i.onchange = () => { S[i.dataset.file] = i.files[0] || null; S.err = null; tick(true); });
    $$("[data-clear]").forEach(b => b.onclick = () => { S[b.dataset.clear] = null; tick(true); });
    $$("input[name=mode]").forEach(r => r.onchange = () => { S.mode = r.value; S.err = null; tick(true); });
    const nm = $("#rname"); if (nm) nm.oninput = () => { S.name = nm.value; };
    const cs = $("#consent"); if (cs) cs.onchange = () => { S.consent = cs.checked; };
    const go = $("#go"); if (go) go.onclick = startUpload;
    const rc = $("#recheck"); if (rc) rc.onclick = async () => { rc.disabled = true; await pollHealth(); };
    const ab = $("#abort"); if (ab) ab.onclick = abortUpload;
    if (S.step === 2) {
      const set = (id, fn) => { const e = $("#" + id); if (e) e.onclick = fn; };
      const d = $("#cdate"); if (d) d.onchange = () => { S.cfg.date = d.value; };
      const tm = $("#ctime"); if (tm) tm.onchange = () => { S.cfg.time = tm.value; };
      $$("input[name=tool]").forEach(r => r.onchange = () => { S.cfg.tool = r.value; S.cfg.draft = []; tick(true); });
      set("closepoly", closePoly); set("undopt", () => { S.cfg.draft.pop(); tick(true); }); set("undotbl", () => { S.cfg.tables.pop(); S.cfg.check = null; tick(true); });
      set("cleartbl", () => { S.cfg.tables = []; S.cfg.check = null; tick(true); });
      $$("[data-del]").forEach(b => b.onclick = () => { S.cfg.tables.splice(+b.dataset.del, 1); tick(true); });
      $$("[data-lbl]").forEach(i => i.onchange = () => { const v = i.value.trim(); if (/^[A-Za-z0-9]{1,8}$/.test(v) && !S.cfg.tables.some((x, k) => k !== +i.dataset.lbl && x.label === v)) S.cfg.tables[+i.dataset.lbl].label = v; tick(true); });
      const fs = $("#fslider"); if (fs) fs.onchange = async () => { S.cfg.frameT = +fs.value; try { await loadFrame(S.cfg.frameT); } catch (e) { S.err = [errText(e)]; } tick(true); };
      bindZones();
      if (S.cfg.posMap) {
        const m = S.cfg.posMap;
        $$("[data-pf]").forEach(s => s.onchange = () => { m.cols[s.dataset.pf] = s.value === "" ? null : +s.value; S.cfg.check = null; });
        const ph = $("#phead"); if (ph) ph.onchange = () => { m.h = Math.max(0, +ph.value - 1); m.cols = {}; tick(true); };
        const pd = $("#pdf"); if (pd) pd.onchange = () => { m.dayfirst = pd.checked; };
        const pb = $("#prb"); if (pb) pb.onchange = () => { m.rowsBills = pb.checked; };
      }
      set("startbtn", () => { S.cfg.okNoOverlap = false; saveAndStart(); });
      set("startanyway", () => { S.cfg.okNoOverlap = true; S.cfg.needOk = false; saveAndStart(); });
      set("discard", deleteData);
    }
    const cj = $("#cancelj"); if (cj) cj.onclick = cancelJob;
    const ag = $("#again"); if (ag) ag.onclick = () => { deleteData(); };
    $$("[data-tab]").forEach(b => b.onclick = () => { S.tab = b.dataset.tab; tick(true); });
    $$("[data-dl]").forEach(b => b.onclick = () => download(b.dataset.dl));
    const dd = $("#deldata"); if (dd) dd.onclick = deleteData;
    const nn = $("#newone"); if (nn) nn.onclick = () => { reset(); tick(true); };
  }
  function onHealth() { if (PAGE === "analyze" && S.step === 1) { const lb = $("#limbox"); if (lb) lb.innerHTML = limHtml(); }
    if (PAGE === "analyze" && S.step === 1 && !S.busy && S.shownState && S.shownState !== SRV.state + ":" + SRV.code && SRV.state !== "checking") { tick(true); return; }   /* the kind of message changed: redraw */
    if (PAGE === "analyze" && S.step === 1 && !S.busy) { const was = $("#go"); if (was) was.disabled = offline() || (SRV.health && !SRV.health.accepting); } }
  setTimeout(resume, 800);
  return { render, bind, onHealth };
})();
