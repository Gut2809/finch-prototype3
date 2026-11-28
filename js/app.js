/* FINCH Prototype 3 - shell, router, Home and About pages. ASCII-only source (Thai text lives in i18n.js as \u escapes). */
const SITE = { url: "https://gut2809.github.io/finch-prototype3/", p1: "https://finch-prototype1-demo.streamlit.app/", p2: "https://finch-prototype2.streamlit.app/" };
let LANG = "en";
try { LANG = localStorage.getItem("finch_lang") || "en"; } catch (e) { /* storage blocked: stay English */ }
if (!I18N[LANG]) LANG = "en";

function t(k, p) {
  let s = (I18N[LANG] && I18N[LANG][k]);
  if (s === undefined) s = I18N.en[k];
  if (s === undefined) return k;
  if (p) s = s.replace(/\{(\w+)\}/g, (m, n) => (p[n] !== undefined ? p[n] : m));
  return s;
}
/* dates: Thai readers get "1 พ.ย. 2026"; English keeps the source format */
const TH_MON = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."], EN_MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function dateFmt(s) {
  if (LANG !== "th" || !s) return s;
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return +m[3] + " " + TH_MON[+m[2] - 1] + " " + m[1];
  m = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(s);
  if (m && EN_MON.includes(m[2].toLowerCase())) return +m[1] + " " + TH_MON[EN_MON.indexOf(m[2].toLowerCase())] + " " + m[3];
  return s;
}
/* jump links: the page has a sticky header and (on larger screens) a sticky section bar; scroll so the heading lands below both */
function jumpTo(id) {
  const el = document.getElementById(id);
  if (!el) return;
  let off = document.querySelector("header.top").getBoundingClientRect().height;
  const bar = document.querySelector(".tabs");
  if (bar && getComputedStyle(bar).position === "sticky") off += bar.getBoundingClientRect().height;
  window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - off - 10), behavior: "smooth" });
}
function setHeaderVar() { const h = document.querySelector("header.top"); if (h) document.documentElement.style.setProperty("--hdr", Math.round(h.getBoundingClientRect().height) + "px"); }
window.addEventListener("resize", setHeaderVar);
function tl(k) { const v = I18N[LANG][k] || I18N.en[k] || []; return v; }
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
function badge(kind, key) { return `<span class="badge b-${kind}">${esc(t(key))}</span>`; }
function metric(label, value, note) { return `<div class="metric"><div class="v">${value == null ? `<span class="muted">${esc(t("na"))}</span>` : esc(value)}</div><div class="l">${esc(label)}</div>${note ? `<div class="n">${esc(note)}</div>` : ""}</div>`; }

/* ---------------- server status (never blocks a page) ---------------- */
const SRV = { state: "checking", health: null };
function srvChip() {
  const s = SRV;
  if (s.state === "checking") return `<span class="status"><i class="dot wait"></i>${esc(t("srv_checking"))}</span>`;
  if (s.state === "offline") return `<span class="status"><i class="dot off"></i>${esc(t("srv_offline"))}</span>`;
  if (s.state === "unreachable") return `<span class="status"><i class="dot wait"></i>${esc(t("srv_unreachable"))}</span>`;
  if (s.state === "blocked") return `<span class="status"><i class="dot wait"></i>${esc(t("srv_blocked", { code: s.code || "?" }))}</span>`;
  const h = s.health;
  const busy = h.active || h.waiting ? " - " + t("srv_busy", { n: h.waiting + h.active }) : "";
  return `<span class="status"><i class="dot ${h.accepting ? "on" : "wait"}"></i>${esc(h.accepting ? t("srv_online") : t(h.reason === "queue" ? "srv_full" : "srv_paused"))}${esc(busy)}</span>`;
}
function refreshChips() { $$(".srvchip").forEach(e => (e.innerHTML = srvChip())); if (typeof Analyze !== "undefined") Analyze.onHealth(); }
async function pollHealth() {
  try { SRV.health = await Backend.health(); SRV.state = "online"; SRV.code = null; }
  catch (e) { SRV.state = (e && e.kind) || "unreachable"; SRV.code = e && e.status; SRV.health = null; }
  refreshChips();
}

/* ---------------- shell ---------------- */
const PAGES = { home: renderHome, analyze: () => Analyze.render(), example: () => Soba.render(), about: renderAbout };
const NAV = [["home", "nav_home"], ["analyze", "nav_analyze"], ["example", "nav_example"], ["about", "nav_about"]];
let PAGE = "home";

function shell() {
  $("#top").innerHTML = `<a class="skip" href="#/${PAGE}" id="skiplink">${esc(t("skip"))}</a><div class="wrap"><a class="brand" href="#/home"><svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="15" fill="#2f5f8a"/><path d="M8 19c2-5 6-8 11-8 2 0 3 1 3 2l3 1-3 1c-1 5-6 9-11 8l-3 2 1-3z" fill="#fff"/><circle cx="20" cy="13" r="1.1" fill="#2f5f8a"/></svg>FINCH <small>${esc(t("prototype3"))}</small></a>
    <button class="menu" id="menubtn" aria-expanded="false" aria-controls="mainnav">${esc(t("menu"))}</button>
    <nav class="main" id="mainnav" aria-label="${esc(t("aria_main"))}">${NAV.map(([id, k]) => `<a href="#/${id}" data-page="${id}" class="${id === PAGE ? "on" : ""}">${esc(t(k))}</a>`).join("")}</nav>
    <div class="lang" role="group" aria-label="${esc(t("aria_lang"))}"><button data-lang="en" lang="en" aria-label="English" aria-pressed="${LANG === "en"}" class="${LANG === "en" ? "on" : ""}">EN</button><button data-lang="th" lang="th" aria-label="ภาษาไทย" aria-pressed="${LANG === "th"}" class="${LANG === "th" ? "on" : ""}">ไทย</button></div></div>`;
  $$("#top [data-lang]").forEach(b => b.onclick = () => setLang(b.dataset.lang));
  $("#skiplink").onclick = e => { e.preventDefault(); const v = $("#view"); v.tabIndex = -1; v.focus(); v.scrollIntoView(); };
  $("#menubtn").onclick = () => { const n = $("#mainnav"), o = n.classList.toggle("open"); $("#menubtn").setAttribute("aria-expanded", o ? "true" : "false"); };
  $("#foot").innerHTML = `<div class="wrap"><p>${esc(t("foot_1"))}</p><p>${esc(t("foot_2"))}</p></div>`;
  document.documentElement.lang = LANG;
  setHeaderVar();
  document.title = "FINCH " + t("prototype3") + " - " + t("tagline");
}
function setLang(l) {
  if (l === LANG) return;
  LANG = l;
  try { localStorage.setItem("finch_lang", l); } catch (e) { /* ignore */ }
  shell();
  draw(true);                               /* re-render text only: uploads, jobs and results live in JS state and keep running */
}
function route() {
  const id = (location.hash.replace(/^#\/?/, "") || "home").split("?")[0];
  PAGE = PAGES[id] ? id : "home";
  shell();
  draw(false);
  window.scrollTo(0, 0);
}
function draw(keepScroll) {
  const y = window.scrollY;
  const view = PAGES[PAGE]();
  if (typeof view === "string") $("#view").innerHTML = view;
  if (PAGE === "analyze") Analyze.bind();
  if (PAGE === "example") Soba.bind();
  refreshChips();
  if (keepScroll) window.scrollTo(0, y);
}

/* ---------------- three ways to use FINCH (Home and Analyze) ---------------- */
function pathCards(live) {
  const off = typeof Analyze !== "undefined" && live ? Analyze.demoBlocked() : null;
  const down = typeof Analyze !== "undefined" && Analyze.unavailable();          /* processing unavailable: the saved Soba House study is the useful action */
  const a = live
    ? `<button class="btn ${down ? "sec" : ""}" id="demo" ${off ? "disabled" : ""}>${esc(t("path_a_go"))}</button>${off ? `<p class="muted small">${esc(t(off))}</p>` : ""}`
    : `<a class="btn" href="#/analyze">${esc(t("path_a_btn"))}</a>`;
  const b = live ? `<button class="btn sec" id="own">${esc(t("path_b_btn"))}</button>` : `<a class="btn sec" href="#/analyze">${esc(t("path_b_btn"))}</a>`;
  return `<div class="grid g3 paths">
    <div class="card"><span class="tag">A</span><h3>${esc(t("path_a_t"))}</h3><p>${esc(t("path_a_d"))}</p><p class="muted small">${esc(t("path_a_n"))}</p>${a}</div>
    <div class="card"><span class="tag">B</span><h3>${esc(t("path_b_t"))}</h3><p>${esc(t("path_b_d"))}</p><p class="muted small">${esc(t("path_b_n"))}</p>${b}</div>
    <div class="card"><span class="tag">C</span><h3>${esc(t("path_c_t"))}</h3><p>${esc(t("path_c_d"))}</p><p class="muted small">${esc(t("path_c_n"))}</p><a class="btn ${down ? "" : "sec"}" href="#/example">${esc(t("path_c_btn"))}</a></div></div>`;
}

/* ---------------- HOME ---------------- */
function renderHome() {
  const cap = (id) => `<div class="card"><h3>${esc(t("cap_" + id + "_t"))}</h3><ul>${tl("cap_" + id).map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>`;
  const stage = (i) => `<div class="card">${badge(i === 1 ? "real" : "plan", i === 1 ? "b_real_now" : "b_planned")}<h3>${esc(t("road" + i + "_t"))}</h3><p>${esc(t("road" + i + "_d"))}</p></div>`;
  return `<section class="hero"><h1>${esc(t("hero_h"))}</h1><p>${esc(t("hero_p"))}</p>
    <div class="row"><a class="btn" href="#/analyze">${esc(t("cta_analyze"))}</a><a class="btn sec" href="#/example">${esc(t("cta_example"))}</a><span class="srvchip"></span></div></section>
  <h2>${esc(t("paths_title"))}</h2>${pathCards(false)}
  <h2>${esc(t("value_title"))}</h2><div class="grid g2">${cap("value")}<div class="card"><h3>${esc(t("cap_owner_t"))}</h3><ul>${tl("cap_owner").map(x => `<li>${esc(x)}</li>`).join("")}</ul><p class="muted small">${esc(t("cap_owner_n"))}</p></div></div>
  <h2>${esc(t("cap_title"))}</h2><div class="grid g2">${cap("cctv")}${cap("pos")}${cap("comb")}${cap("rec")}</div>
  <p class="muted small">${esc(t("cap_note"))}</p>
  <h2>${esc(t("how_title"))}</h2><div class="grid g3">${[1, 2, 3].map(i => `<div class="card"><h3>${i}. ${esc(t("how" + i + "_t"))}</h3><p>${esc(t("how" + i + "_d"))}</p></div>`).join("")}</div>
  <h2>${esc(t("case_title"))}</h2><div class="card"><h3>${esc(t("case_name"))} ${badge("real", "b_real")}</h3><p>${esc(t("case_d"))}</p><a class="btn" href="#/example">${esc(t("case_cta"))}</a></div>
  <h2>${esc(t("road_title"))}</h2><div class="note warn"><strong>${esc(t("future_flag"))}</strong> ${esc(t("future_note"))}</div>
  <div class="grid g3 roadmap">${[1, 2, 3].map(stage).join("")}</div>
  <h3>${esc(t("future_list_h"))}</h3><div class="grid g3 roadmap">${tl("future_items").map(x => `<div class="card">${badge("plan", "b_planned")}<br>${esc(x)}</div>`).join("")}</div>`;
}
/* ---------------- ABOUT ---------------- */
function renderAbout() {
  const list = (k) => `<ul>${tl(k).map(x => `<li>${esc(x)}</li>`).join("")}</ul>`;
  const proto = [
    ["P1", "ab_p1_t", "ab_p1_d", SITE.p1, "ab_p1_link"],
    ["P2", "ab_p2_t", "ab_p2_d", SITE.p2, "ab_p2_link"],
    ["P3", "ab_p3_t", "ab_p3_d", SITE.url, "ab_p3_link"]];
  return `<h1>${esc(t("nav_about"))}</h1>
  <nav class="tabs" aria-label="${esc(t("aria_sections"))}">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(i => `<button onclick="jumpTo('ab${i}')">${esc(t("ab" + i + "_h"))}</button>`).join("")}</nav>
  <h2 id="ab1">1. ${esc(t("ab1_h"))}</h2><p>${esc(t("ab1_p"))}</p>
  <h2 id="ab2">2. ${esc(t("ab2_h"))}</h2><p>${esc(t("ab2_p"))}</p>
  <h2 id="ab3">3. ${esc(t("ab3_h"))}</h2><div class="note">${esc(t("ab3_note"))}</div>${list("ab3_items")}
  <h2 id="ab4">4. ${esc(t("ab4_h"))}</h2><p>${esc(t("ab4_p"))}</p>${list("ab4_items")}
  <h2 id="ab5">5. ${esc(t("ab5_h"))}</h2><div class="grid g3">${proto.map(([n, a, b, url, l]) => `<div class="card"><h3>${n} - ${esc(t(a))}</h3><p>${esc(t(b))}</p><a class="cardlink" href="${url}" target="_blank" rel="noopener">${esc(t(l))}</a></div>`).join("")}</div>
  <h2 id="ab6">6. ${esc(t("ab6_h"))}</h2><p>${esc(t("ab6_p"))}</p>${list("ab6_items")}<div class="note warn">${esc(t("ab6_note"))}</div>
  <h2 id="ab7">7. ${esc(t("ab7_h"))}</h2>${list("ab7_items")}
  <h2 id="ab8">8. ${esc(t("ab8_h"))}</h2><div class="note warn"><strong>${esc(t("future_flag"))}</strong> ${esc(t("ab8_note"))}</div>
  <p><strong>${esc(t("ab8_now"))}</strong> ${esc(t("ab8_now_d"))}<br><strong>${esc(t("ab8_next"))}</strong> ${esc(t("ab8_next_d"))}</p>
  <div class="grid g2 roadmap">${tl("ab8_items").map(x => { const i = x.indexOf("|"); return `<div class="card">${badge("plan", "b_planned")}<h3>${esc(x.slice(0, i))}</h3><p>${esc(x.slice(i + 1))}</p></div>`; }).join("")}</div>
  <div class="note">${esc(t("ab8_human"))}</div>
  <h2 id="ab9">9. ${esc(t("ab9_h"))}</h2>${list("ab9_items")}
  <h2 id="ab10">10. ${esc(t("ab10_h"))}</h2><p>${esc(t("ab10_p"))}</p><div class="scroll"><table class="t"><tr>${tl("ab10_cols").map(x => `<th>${esc(x)}</th>`).join("")}</tr><tr><td>${esc(t("bm_min", { n: 1 }))}</td><td>${esc(t("bm_s", { n: "29.8" }))}</td><td>2,236 MB</td></tr><tr><td>${esc(t("bm_min", { n: 5 }))}</td><td>${esc(t("bm_s", { n: "93.9" }))}</td><td>2,256 MB</td></tr><tr><td>${esc(t("bm_min", { n: 10 }))}</td><td>${esc(t("bm_s", { n: "179.4" }))}</td><td>2,260 MB</td></tr><tr><td>${esc(t("bm_runs", { n: 30 }))}</td><td>${esc("581, 700, 620 " + t("bm_s", { n: "" }).trim())}</td><td>4,233 to 5,164 MB</td></tr></table></div><div class="note warn">${esc(t("ab10_note"))}</div>
  <h2 id="ab11">11. ${esc(t("ab11_h"))}</h2><div class="note">${esc(t("ab11_p"))}</div>
  <p class="muted small">${esc(t("ab_concept_none"))}</p>`;
}

window.addEventListener("hashchange", route);
window.addEventListener("DOMContentLoaded", () => {
  route();
  pollHealth();
  setInterval(() => { if (!document.hidden) pollHealth(); }, 15000);
});
