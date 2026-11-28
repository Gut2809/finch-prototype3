/* Example Restaurant: Soba House - Real Pilot. Renders ONLY precomputed, approved data from assets/pilot_data.json. ASCII-only source. */
const Soba = (() => {
  let D = null, loading = false, failed = false, period = null;
  const secs = h => { const [a, b, c] = String(h).split(":").map(Number); return a * 3600 + b * 60 + c; };
  const stateName = s => t("st_" + s.replace(/ /g, "_"));
  const OBS = {
    "A person stood still at the edge of the table area for 30 s or more.": "rv_edge",
    "Someone stayed at the table zone only briefly (6-20 s of detections).": "rv_brief",
    "The detector saw a possible person near the table, but with low confidence.": "rv_low",
    "The table was in use before and after this time, but nobody was visible in between.": "rv_gap",
    "FINCH could not decide whether this table was occupied.": "rv_unclear"
  };

  function load() {
    if (D || loading) return;
    loading = true;
    fetch("assets/pilot_data.json").then(r => r.json()).then(j => { D = j; period = [...j.periods].sort((a, b) => b.minutes - a.minutes)[0].id; })
      .catch(() => { failed = true; }).finally(() => { loading = false; if (PAGE === "example") draw(true); });
  }
  function overlaps(ps) {
    const out = [];
    ps.forEach((a, i) => ps.slice(i + 1).forEach(b => {
      if (a.recording_date !== b.recording_date) return;
      const lo = Math.max(secs(a.video_start), secs(b.video_start)), hi = Math.min(secs(a.video_end), secs(b.video_end));
      if (hi > lo) out.push([`${a.video_start}-${a.video_end}`, `${b.video_start}-${b.video_end}`, (hi - lo) / 60]);
    }));
    return out;
  }
  /* Each recorded second is counted once: where two analysed periods cover the same video, only the first listed period is used for that stretch.
     (The repeated minute was checked numerically: both runs gave identical table states for it.) The original numbers stay untouched in pilot_data.json. */
  function slices(d) {
    const cov = {}, out = [];
    d.periods.forEach(p => {
      const a0 = secs(p.video_start), b0 = secs(p.video_end), list = cov[p.recording_date] = cov[p.recording_date] || [];
      let free = [[a0, b0]];
      list.forEach(([c, e]) => { free = free.flatMap(([a, b]) => (e <= a || c >= b) ? [[a, b]] : [[a, Math.min(b, c)], [Math.max(a, e), b]].filter(([x, y]) => y > x)); });
      free.forEach(([a, b]) => { out.push({ p, a: a - a0, b: b - a0 }); list.push([a, b]); });          /* a, b are seconds from the start of that period */
    });
    return out;
  }
  function occSeconds(d, sl, r0, r1) {                       /* occupied table-seconds of a slice between two offsets (seconds from period start) */
    return (d.segments[sl.p.id] || []).filter(x => x.state === "Occupied").reduce((acc, x) => acc + Math.max(0, Math.min(x.end_min * 60, r1) - Math.max(x.start_min * 60, r0)), 0);
  }
  function uniqueTableMinutes(d) {
    const out = {};
    Object.keys(d.table_minutes).forEach(k => { out[k] = { Empty: 0, Occupied: 0, "Needs Review": 0, "Cannot Determine": 0 }; });
    slices(d).forEach(sl => (d.segments[sl.p.id] || []).forEach(x => {
      const v = Math.max(0, Math.min(x.end_min * 60, sl.b) - Math.max(x.start_min * 60, sl.a)) / 60;
      if (v > 0 && out[x.table]) out[x.table][x.state] += v;
    }));
    return out;
  }
  function posSummary(d) {
    const h = d.pos.hours, by = f => [...h].sort((a, b) => f(b) - f(a)), net = by(x => x.net), cu = by(x => x.customers), p = d.pos;
    return t("sb_sum_pos", { hp: net[0].hour, hv: fmt(net[0].net), lp: net[net.length - 1].hour, lv: fmt(net[net.length - 1].net), cp: cu[0].hour, cv: fmt(cu[0].customers),
      net: fmt(p.net_total), cust: fmt(p.customers_total), bills: fmt(p.bills_total), disc: fmt(Math.abs(p.discount_total)) });
  }
  function occSummary(d, tm) {
    const r = Object.entries(tm).map(([k, v]) => [k, v.Occupied]).sort((a, b) => b[1] - a[1]);
    return t("sb_sum_occ", { a: r[0][0], am: fmt(r[0][1], 1), b: r[r.length - 1][0], bm: fmt(r[r.length - 1][1], 1), dist: fmt(d.analysed_minutes) });
  }
  function section(n, key, body) { return `<h2 id="sb${n}">${n}. ${esc(t(key))}</h2>${body}`; }
  const stateLegend = () => `<div class="legend">${["Occupied", "Empty", "Needs Review", "Cannot Determine"].map(s => `<span><i style="background:${COL[s]}"></i>${esc(stateName(s))}</span>`).join("")}</div>`;

  function combined(d) {
    /* which POS hours overlap the analysed periods (camera clock) - coverage only, never links a sale to an event */
    const rows = d.pos.hours.map(h => {
      const hs = secs(h.hour + ":00"), he = hs + 3600;
      let mins = 0, occ = 0;
      slices(d).forEach(sl => {
        const c0 = secs(sl.p.clock_start), r0 = Math.max(sl.a, hs - c0), r1 = Math.min(sl.b, he - c0);      /* the slice's seconds that fall inside this POS hour */
        if (r1 <= r0) return;
        mins += (r1 - r0) / 60;
        occ += occSeconds(d, sl, r0, r1) / 60;
      });
      return { hour: h.hour, mins, avgOcc: mins ? occ / mins : null, net: h.net, customers: h.customers };
    });
    return rows;
  }

  function recs(d) {
    const out = [], p = d.pos, hrs = p.hours;
    out.push(t("sr_peak", { hour: p.peak_sales_hour }));
    const dh = hrs.filter(h => h.gross > 0).map(h => ({ hour: h.hour, share: Math.abs(h.discount) / h.gross })).sort((a, b) => b.share - a.share)[0];
    if (dh && dh.share >= 0.15) out.push(t("sr_disc", { hour: dh.hour, pct: Math.round(dh.share * 100) }));
    out.push(t("sr_cov", { min: Math.round(d.analysed_minutes) }));
    return out;
  }

  function render() {
    load();
    if (failed) return `<div class="note bad">${esc(t("sb_failed"))}</div>`;
    if (!D) return `<h1>${esc(t("sb_title"))}</h1><p class="muted">${esc(t("loading"))}</p>`;
    const d = D, p = d.pos, ov = overlaps(d.periods), listed = d.periods.reduce((a, x) => a + x.minutes, 0);
    const tm = uniqueTableMinutes(d), perTable = Object.values(tm).reduce((a, v) => a + Object.values(v).reduce((x, y) => x + y, 0), 0) / Math.max(1, Object.keys(d.table_minutes).length);
    const std = d.review_items.filter(r => r.category === "needs_review"), exp = d.review_items.filter(r => r.category === "experimental");
    const hours = p.hours.map(h => h.hour);
    const ev = d.evaluation, cr = ev.clip_review;
    const cmb = combined(d);
    const per = d.periods.find(x => x.id === period) || d.periods[0];
    const segs = d.segments[per.id] || [];
    const tabs = [...new Set(segs.map(s => s.table))].sort((a, b) => a - b);
    return `<h1>${esc(t("sb_title"))}</h1><p class="muted">${esc(t("sb_sub"))}</p>
    <p>${badge("real", "b_real")}${badge("real", "b_real_pos")}${badge("plan", "b_pre")}</p>
    <div class="note ok">${esc(t("sb_intro"))}</div>
    <p>${esc(t("sb_camera"))}</p>
    <nav class="tabs">${[1, 2, 3, 4, 5, 6, 7, 8].map(i => `<button onclick="jumpTo('sb${i}')">${i}. ${esc(t("sb" + i + "_h"))}</button>`).join("")}</nav>
    ${section(1, "sb1_h", `<div class="grid g4">${metric(t("m_periods"), d.periods.length)}${metric(t("m_minutes"), fmt(d.analysed_minutes))}${metric(t("m_share"), fmt(100 * d.analysed_minutes / (d.recording_hours * 60), 1) + "%")}${metric(t("m_tables"), Object.keys(d.table_minutes).length)}
      ${metric(t("m_net"), fmt(p.net_total))}${metric(t("m_customers"), fmt(p.customers_total))}${metric(t("m_bills"), fmt(p.bills_total), t("bills_note_short"))}${metric(t("m_disc"), fmt(Math.abs(p.discount_total)))}${metric(t("m_peak"), p.peak_sales_hour)}</div>
      <p class="muted small">${esc(t("sb1_note"))}</p>`)}
    ${section(2, "sb2_h", `<div class="vidwrap"><video controls preload="metadata" playsinline class="vidbox" id="pilotvid" src="assets/pilot_clip.mp4" aria-label="${esc(t("sb2_h"))}" aria-describedby="vdesc"></video><div class="vidload" id="vidload">${esc(t("vid_loading"))}</div></div><p id="vdesc">${esc(t("sb2_desc"))}</p><p>${esc(t("sb2_cap"))}</p>${stateLegend()}`)}
    ${section(3, "sb3_h", `<p>${esc(t("occ_cap", { n: d.periods.length, listed: fmt(listed), ov: ov.length, dist: fmt(d.analysed_minutes) }))}
      ${ov.length ? `<br><strong>${esc(t("occ_ov"))}</strong> ${ov.map(([a, b, m]) => esc(t("occ_ov_item", { a, b, m: fmt(m, 1) }))).join("; ")}.<br><span class="muted small">${esc(t("occ_ov2", { per: fmt(perTable, 1), dist: fmt(d.analysed_minutes) }))}</span>` : esc(t("occ_none"))}</p>
      <h3>${esc(t("occ_minutes_h"))}</h3><p>${esc(occSummary(d, tm))}</p>${stateLegend()}${barsStacked(Object.entries(tm).map(([k, v]) => ({ label: t("tbl", { n: k }), values: v })), { stateName })}
      <h3>${esc(t("occ_timeline_h"))}</h3><select id="sb-period" aria-label="${esc(t("occ_timeline_h"))}">${[...d.periods].sort((a, b) => b.minutes - a.minutes).map(x => `<option value="${esc(x.id)}" ${x.id === per.id ? "selected" : ""}>${esc(dateFmt(x.recording_date))} - ${esc(t("occ_video"))} ${x.video_start}-${x.video_end} - ${esc(t("occ_clock"))} ${x.clock_start}-${x.clock_end}</option>`).join("")}</select>
      ${stateLegend()}${gantt(tabs.map(k => ({ label: t("tbl", { n: k }), segs: segs.filter(s => s.table === k).map(s => ({ s: s.start_min, e: s.end_min, state: s.state })) })), per.minutes, { stateName, xlabel: x => fmt(x, 1) + " " + t("min") })}
      <div class="scroll"><table class="t"><tr><th>${esc(t("occ_date"))}</th><th>${esc(t("occ_video"))}</th><th>${esc(t("occ_clock"))}</th><th>${esc(t("m_minutes"))}</th></tr>${d.periods.map(x => `<tr><td>${esc(dateFmt(x.recording_date))}</td><td>${x.video_start}-${x.video_end}</td><td>${x.clock_start}-${x.clock_end}</td><td>${fmt(x.minutes, 1)}</td></tr>`).join("")}</table></div>`)}
    ${section(4, "sb4_h", `<div class="grid g4">${metric(t("m_net"), fmt(p.net_total))}${metric(t("m_customers"), fmt(p.customers_total))}${metric(t("m_bills"), fmt(p.bills_total), t("bills_note_short"))}${metric(t("m_disc"), fmt(Math.abs(p.discount_total)))}${metric(t("m_peak"), p.peak_sales_hour)}</div>
      <div class="grid g2"><div><h3>${esc(t("c_net"))}</h3>${barsSimple(hours, p.hours.map(h => h.net), { color: "#7B8FA3" })}</div><div><h3>${esc(t("c_cust"))}</h3>${barsSimple(hours, p.hours.map(h => h.customers), { color: "#9AA5B1" })}</div>
      <div><h3>${esc(t("c_bills"))}</h3>${barsSimple(hours, p.hours.map(h => h.bills), { color: "#A89F8F" })}</div><div><h3>${esc(t("c_disc"))}</h3>${barsSimple(hours, p.hours.map(h => Math.abs(h.discount)), { color: "#8FA3A0" })}</div></div>
      <p>${esc(posSummary(d))}</p><p class="muted small">${esc(t("pos_cap", { date: dateFmt(p.date) }))}</p><p class="muted small">${esc(t("pos_round_note"))}</p>
      <div class="row"><button class="btn sec small" id="sbcsv">${esc(t("sb_csv_pos"))}</button><button class="btn sec small" id="sbcsv2">${esc(t("sb_csv_occ"))}</button></div>`)}
    ${section(5, "sb5_h", `<div class="note">${esc(t("cmb_note"))}</div><div class="scroll"><table class="t"><tr><th>${esc(t("hour"))}</th><th>${esc(t("cmb_cov"))}</th><th>${esc(t("cmb_occ"))}</th><th>${esc(t("m_net"))}</th><th>${esc(t("m_customers"))}</th></tr>
      ${cmb.filter(r => r.mins > 0).map(r => `<tr><td>${r.hour}</td><td>${fmt(r.mins, 1)} / 60</td><td>${fmt(r.avgOcc, 1)}</td><td>${fmt(r.net)}</td><td>${fmt(r.customers)}</td></tr>`).join("") || `<tr><td colspan="5">${esc(t("cmb_none"))}</td></tr>`}</table></div>
      <p class="muted small">${esc(t("cmb_caveat"))}</p><div class="note warn">${esc(t("cmb_sample_note"))}</div>`)}
    ${section(6, "sb6_h", `<p>${esc(t("rv_intro", { std: std.length, exp: exp.length }))}</p><p><strong>${esc(t("rv_shown", { n: Math.min(5, std.length), total: std.length }))}</strong> <span class="muted small">${esc(t("rv_where"))}</span></p>
      ${[...std].sort((a, b) => b.duration_s - a.duration_s).slice(0, 5).map(r => { const k = OBS[r.observation]; return `<details><summary>${esc(t("tbl", { n: r.table }))} - ${esc(dateFmt(r.recording_date))} - ${esc(r.camera_clock ? t("occ_clock") + " " + r.camera_clock : t("cam_unavail"))} - ${esc(t("about_s", { s: r.duration_s }))}</summary><ul>
        <li><strong>${esc(t("rv_saw"))}</strong> ${esc(k ? t(k) : r.observation)}</li><li><strong>${esc(t("rv_why"))}</strong> ${esc(k ? t(k + "_why") : r.reason)}</li><li><strong>${esc(t("rv_unc"))}</strong> ${esc(k ? t(k + "_unc") : r.inference)}</li><li><strong>${esc(t("rv_do"))}</strong> ${esc(t("rv_do_d"))}</li></ul></details>`; }).join("")}
      ${exp.length ? `<div class="note warn">${esc(t("rv_exp"))}</div>` : ""}<p class="muted small">${esc(t("rv_not_proof"))}</p>`)}
    ${section(7, "sb7_h", `<p class="muted small">${esc(t("sr_intro"))}</p><ul>${recs(d).map(x => `<li>${esc(x)}</li>`).join("")}</ul><p class="muted small">${esc(t("sr_caveat"))}</p>`)}
    ${section(8, "sb8_h", `<p>${esc(t("ev_intro"))}</p><div class="scroll"><table class="t"><tr><th>${esc(t("ev_sample"))}</th><th>${esc(t("ev_frames"))}</th><th>${esc(t("ev_checks"))}</th><th>${esc(t("ev_firm"))}</th><th>${esc(t("ev_match"))}</th><th>${esc(t("ev_fo"))}</th><th>${esc(t("ev_mo"))}</th><th>${esc(t("ev_flag"))}</th></tr>
      ${ev.samples.map((x, i) => `<tr><td>${esc(t("ev_sample_n", { n: i + 1 }))}</td><td>${x.labelled_frames}</td><td>${x.table_checks}</td><td>${x.firm_answers}</td><td>${x.correct_firm}</td><td>${x.false_occupied}</td><td>${x.missed_occupied}</td><td>${x.flagged}</td></tr>`).join("")}</table></div>
      <div class="note warn"><strong>${esc(t("limits"))}</strong> ${esc(t("ev_limits"))}</div>
      ${cr ? `<p>${esc(t("ev_clip", { clips: cr.clips, events: cr.events, withev: cr.clips_with_events }))} ${cr.finch_departures != null ? esc(t("ev_clip2", { fd: cr.finch_departures, dc: cr.departures_confirmed })) : ""} ${cr.human_events_not_suggested != null ? esc(t("ev_clip3", { n: cr.human_events_not_suggested })) : ""} ${esc(t("ev_clip4"))}</p>` : ""}
      <h3>${esc(t("sum_h"))}</h3><div class="grid g2"><div class="card"><strong>${esc(t("sum_today_h"))}</strong><ul>${tl("sum_today").map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>
      <div class="card"><strong>${esc(t("sum_val_h"))}</strong><ul>${tl("sum_val").map(x => `<li>${esc(x)}</li>`).join("")}</ul><strong>${esc(t("sum_fut_h"))}</strong><ul>${tl("sum_fut").map(x => `<li>${esc(x)}</li>`).join("")}</ul></div></div>`)}`;
  }
  function bind() {
    const pv = $("#pilotvid"), vl = $("#vidload");
    if (pv && vl) { const hide = () => { vl.style.display = "none"; }; if (pv.readyState >= 2) hide(); pv.addEventListener("loadeddata", hide); pv.addEventListener("error", () => { vl.textContent = t("sb_failed"); }); }
    const s = $("#sb-period");
    if (s) s.onchange = () => { period = s.value; draw(true); };
    const dl = (name, rows) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(",")).join("\r\n")], { type: "text/csv" })); a.download = name; a.click(); };
    const c1 = $("#sbcsv"); if (c1 && D) c1.onclick = () => dl("soba_house_pos_hourly.csv", [["hour", "net_sales", "gross_sales", "discount", "bills", "customers"]].concat(D.pos.hours.map(h => [h.hour, h.net, h.gross, h.discount, h.bills, h.customers])));
    const c2 = $("#sbcsv2"); if (c2 && D) c2.onclick = () => { const u = uniqueTableMinutes(D); dl("soba_house_table_minutes_unique_footage.csv", [["table", "occupied_min", "empty_min", "needs_review_min", "cannot_determine_min"]].concat(Object.entries(u).map(([k, v]) => [k, v.Occupied.toFixed(2), v.Empty.toFixed(2), v["Needs Review"].toFixed(2), v["Cannot Determine"].toFixed(2)]))); };
  }
  return { render, bind };
})();
