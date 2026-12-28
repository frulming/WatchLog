// WatchLog extras: features you open now and then, loaded the first time you use one (see needExtras in index.html).
// Uses the page's own helpers and data. Upload it next to index.html (both repos) whenever it changes.
// ===== This or that (moved from index.html) =====
// ---------- This or that: settle ties in your Top 10 by picking the better of two ----------
// Only titles that could make your top 10 are compared, and only against others with the same stars (your stars
// still decide everything else). Each tie group is sorted by binary insertion, so a group of n takes about log2(n!) picks.
// The result becomes a Top 10 draft: Save keeps it, the same as dragging.
function startDuel(kind, y) {
  const cur = topCurrent(kind, y), pool = cur.pool;
  const savedIdx = new Map(cur.saved ? cur.list.map((i, n) => [topKey(i), n]) : []);
  const base = [...pool].sort((a, b) => (b.rating || 0) - (a.rating || 0) || (savedIdx.has(topKey(a)) && savedIdx.has(topKey(b)) ? savedIdx.get(topKey(a)) - savedIdx.get(topKey(b)) : 0));
  const cut = base.length > 10 ? (base[9].rating || 0) : -1;
  const cands = base.filter(i => (i.rating || 0) >= cut);
  const groups = []; for (const i of cands) { const g = groups[groups.length - 1]; if (g && (g[0].rating || 0) === (i.rating || 0)) g.push(i); else groups.push([i]); }
  let est = 0, before = 0;
  for (const g of groups) { const need = Math.min(g.length, 10 - before), m = g.length > need ? need + 6 : g.length;
    for (let k = 1; k < m; k++) est += Math.ceil(Math.log2(Math.min(k, need) + 1)); before += need; if (before >= 10) break; }
  const d = $("#duel"), body = $("#du-body");
  d.querySelector("[data-duclose]").onclick = () => d.close();
  if (!groups.some(g => g.length > 1)) {
    $("#du-sub").textContent = "";
    body.innerHTML = emptyState("⚖️", "No ties to settle", `Your stars already put every title in your top 10 in order.`, []);
    d.showModal(); return;
  }
  let asked = 0, stop = false;
  const label = i => i.kind === "season" ? `${i.title} · Season ${i.season}` : i.title;
  const side = (i, k) => `<button class="du-pick" type="button" data-du="${k}">${posterOk(i.poster) ? `<img src="${esc(i.poster)}" alt="" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}
      <b>${esc(label(i))}</b><small>${[i.year && i.kind === "movie" ? i.year : "", i.date ? `watched ${fmtDate(i.date)}` : ""].filter(Boolean).map(esc).join(" · ")}</small></button>`;
  const ask = (a, b) => new Promise(res => {
    asked++;
    $("#du-sub").textContent = `${asked} of about ${Math.max(est, asked)} · both ${starsText(a.rating)}`;
    body.innerHTML = `<div class="du-row">${side(a, "a")}<span class="du-or">or</span>${side(b, "b")}</div>
      <div class="du-acts"><button class="btn ghost" type="button" data-du="tie">Can't decide</button><button class="btn ghost" type="button" data-du="done">Done for now</button></div>`;
    body.querySelectorAll("[data-du]").forEach(x => x.onclick = () => { const v = x.dataset.du; if (v === "done") stop = true;
      if (v === "a" || v === "b") { x.classList.add("won"); setTimeout(() => res(v), reduceMotion() ? 0 : 220); } else res("a"); });
    d.onkeydown = e => { if (e.key === "ArrowLeft") { e.preventDefault(); res("a"); } else if (e.key === "ArrowRight") { e.preventDefault(); res("b"); } };
  });
  const run = async () => {
    const out = [];
    for (let g of groups) {
      if (g.length === 1 || stop || out.length >= 10) { out.push(...g); continue; }
      // The group that straddles #10 only needs its best few: compare a handful (your saved order / most recent first).
      const need = Math.min(g.length, 10 - out.length), edge = g.length > need;
      if (edge) g = g.slice(0, need + 6);
      const sorted = [g[0]];
      for (let k = 1; k < g.length; k++) {
        if (stop) { sorted.push(...g.slice(k)); break; }
        let lo = 0, hi = sorted.length;                  // find where g[k] goes: earlier = better
        while (lo < hi && !stop) { const mid = (lo + hi) >> 1; const w = await ask(sorted[mid], g[k]); if (!d.open) return; if (w === "b") hi = mid; else lo = mid + 1; }
        sorted.splice(lo, 0, g[k]);
        if (edge && sorted.length > need) sorted.length = need;   // only the best `need` matter
      }
      out.push(...sorted);
    }
    const keys = out.slice(0, 10).map(topKey);
    topDraft = { y, kind, keys }; topKind = kind;
    body.innerHTML = `<div class="du-done"><b>Your top 10 is ready</b><div class="du-ten">${out.slice(0, 10).map((i, n) => `<figure>${posterOk(i.poster) ? `<img src="${esc(i.poster)}" alt="" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}<figcaption>${n + 1}</figcaption></figure>`).join("")}</div>
      <p class="tiny">It's a draft in Top 10: look it over and press Save to keep it.</p><div class="du-acts"><button class="btn" type="button" id="du-see">See it in Top 10</button></div></div>`;
    $("#du-sub").textContent = `${asked} picks`;
    $("#du-see").onclick = () => { d.close(); if (state.view !== "overview") goView("overview"); ovSetOpen("top10"); setTimeout(() => $("#top10").scrollIntoView({ behavior: "smooth", block: "start" }), 80); };
    if (state.view === "overview") renderTop10();
  };
  d.showModal(); run();
}
// ===== Trailer feed (moved from index.html) =====
const fdDlg = $("#tfeed"); let fd = { list: [], i: 0 };
// ===== Trailer feed (moved from index.html) =====
function fdShow(dir) {
  const x = fd.list[fd.i]; if (!x) return;
  const id = ytIdOf(detailOf(x).trailer), card = fdDlg.querySelector(".fd-card");
  card.classList.remove("in-up", "in-down"); void card.offsetWidth; if (dir) card.classList.add(dir > 0 ? "in-up" : "in-down");
  const muted = fd.muted !== false;
  card.querySelector(".fd-vid").innerHTML = id ? `<iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=${muted ? 1 : 0}&playsinline=1&rel=0&modestbranding=1&controls=0&loop=1&playlist=${id}" allow="autoplay; encrypted-media" title="Trailer: ${esc(x.title)}"></iframe>` : "";
  card.querySelector(".fd-bg").style.backgroundImage = posterOk(x.poster) ? `url("${String(x.poster).replace(/"/g, "%22")}")` : "none";
  const mine = myServices(), svcs = (x.streaming || []).filter(s => mine.has(s.toLowerCase()));
  card.querySelector(".fd-t").textContent = x.title;
  card.querySelector(".fd-m").textContent = [x.year, x.type === "TV" ? "TV" : x.runtime ? fmtRuntime(x) : "", (svcs.length ? svcs : x.streaming || []).slice(0, 2).join(", ")].filter(Boolean).join(" · ");
  const st = fdDlg.querySelector(".fd-star"); st.textContent = x.next ? "★" : "☆"; st.classList.toggle("on", !!x.next);
  fdDlg.querySelector(".fd-mute").textContent = muted ? "🔇" : "🔊";
  fdDlg.querySelector(".fd-n").textContent = `${fd.i + 1} / ${fd.list.length}`;
}
function fdGo(d) { if (fd.list.length < 2) return; fd.i = (fd.i + d + fd.list.length) % fd.list.length; fdShow(d); }
function openFeed() {
  fd.list = (twRowsNow.length ? twRowsNow : towatch).filter(i => !i.hdr && ytIdOf(detailOf(i).trailer)); fd.i = 0;
  if (!fd.list.length) { alertBox("None of the titles in this view have a trailer on file yet."); return; }
  fdDlg.showModal(); fdShow(0);
}
fdDlg.querySelector(".fd-x").onclick = () => fdDlg.close();
fdDlg.addEventListener("close", () => { fdDlg.querySelector(".fd-vid").innerHTML = ""; });
fdDlg.querySelector(".fd-up").onclick = () => fdGo(-1);
fdDlg.querySelector(".fd-down").onclick = () => fdGo(1);
fdDlg.querySelector(".fd-mute").onclick = () => { fd.muted = fd.muted === false; fdShow(0); };
fdDlg.querySelector(".fd-star").onclick = e => { const x = fd.list[fd.i]; if (x) toggleNext(x, e.currentTarget); };
fdDlg.querySelector(".fd-log").onclick = () => { const x = fd.list[fd.i]; if (!x) return; fdDlg.close(); openWatched(x); };
fdDlg.querySelector(".fd-info").onclick = () => { const x = fd.list[fd.i]; if (!x) return; fdDlg.close(); openDetail(x); };
document.addEventListener("keydown", e => {
  if (!fdDlg.open || [...document.querySelectorAll("dialog[open]")].some(d => d !== fdDlg)) return;
  if (e.key === "ArrowDown" || e.key === "j" || e.key === " ") { e.preventDefault(); fdGo(1); }
  else if (e.key === "ArrowUp" || e.key === "k") { e.preventDefault(); fdGo(-1); }
  else if (e.key === "m" || e.key === "M") fdDlg.querySelector(".fd-mute").click();
});
(() => {       // swipe up / down (the video itself can't take touches: a clear layer sits on top of it)
  let y0 = null;
  fdDlg.addEventListener("touchstart", e => { y0 = e.touches[0].clientY; }, { passive: true });
  fdDlg.addEventListener("touchend", e => { if (y0 == null) return; const dy = e.changedTouches[0].clientY - y0; y0 = null; if (Math.abs(dy) > 50) fdGo(dy < 0 ? 1 : -1); });
  fdDlg.addEventListener("wheel", e => { if (Math.abs(e.deltaY) < 30 || fd.wheelT > Date.now()) return; fd.wheelT = Date.now() + 600; fdGo(e.deltaY > 0 ? 1 : -1); }, { passive: true });
  let lastTap = 0;
  fdDlg.querySelector(".fd-touch").addEventListener("click", () => { const now = Date.now(); if (now - lastTap < 300) { fdDlg.querySelector(".fd-star").click(); lastTap = 0; } else lastTap = now; });
})();

// ===== Channel surf (moved from index.html) =====
// Channel surf: every pick (under the current All / Movies / TV choice) full screen, one per "channel".
const csDlg = $("#chsurf"); let cs = { list: [], i: 0 };
function csShow(dir) {
  const x = cs.list[cs.i]; if (!x) return;
  const st = csDlg.querySelector(".cs-static"); if (dir) { st.classList.remove("go"); void st.offsetWidth; st.classList.add("go"); }
  const paint = () => {
    const url = posterOk(x.poster) ? `url("${String(x.poster).replace(/"/g, "%22")}")` : "none";
    csDlg.querySelector(".cs-pic").style.backgroundImage = url; csDlg.querySelector(".cs-bg").style.backgroundImage = url;
    csDlg.querySelector(".cs-ch").textContent = "CH " + String(cs.i + 1).padStart(2, "0");
    csDlg.querySelector(".cs-t").textContent = x.title;
    csDlg.querySelector(".cs-m").textContent = [x.year, x.type === "TV" ? "TV" : "", x.type === "Movie" && x.runtime ? fmtRuntime(x) : "", (x.streaming || []).join(", ")].filter(Boolean).join(" · ");
    csDlg.querySelector(".cs-b").textContent = (x.because || []).length ? `Because you liked ${x.because.join(", ")}` : "";
    const add = csDlg.querySelector(".cs-add"); add.hidden = !slug; add.disabled = handledSuggestions.has(x.tmdb); add.textContent = add.disabled ? "Added ✓" : "＋ To Watch";
  };
  dir ? setTimeout(paint, 170) : paint();
  const nx = cs.list[(cs.i + 1) % cs.list.length]; if (nx && posterOk(nx.poster)) new Image().src = nx.poster;   // ready for the next channel
}
function csGo(d) { if (cs.list.length < 2) return; cs.i = (cs.i + d + cs.list.length) % cs.list.length; csShow(d); }
function openSurf() {
  cs.list = visibleSuggestions().filter(x => sgf.type === "all" || x.type === sgf.type); cs.i = 0;
  if (!cs.list.length) return;
  csDlg.showModal(); csShow(0);
};
csDlg.querySelector(".cs-x").onclick = () => csDlg.close();
csDlg.querySelector(".cs-prev").onclick = () => csGo(-1);
csDlg.querySelector(".cs-next").onclick = () => csGo(1);
csDlg.querySelector(".cs-det").onclick = () => { const x = cs.list[cs.i]; csDlg.close(); if (x) openDetail(x); };
csDlg.querySelector(".cs-add").onclick = async e => {
  const x = cs.list[cs.i], b = e.currentTarget; if (!x || b.disabled) return;
  await actOnSuggestion(x.tmdb, "add", b);
  if (handledSuggestions.has(x.tmdb)) { b.textContent = "Added ✓"; setTimeout(() => { if (csDlg.open && cs.list[cs.i] === x) csGo(1); }, 700); }
};
csDlg.addEventListener("keydown", e => {
  if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); csGo(1); }
  else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); csGo(-1); }
  else if (e.key === "Enter" && !e.target.closest("button")) { e.preventDefault(); csDlg.querySelector(".cs-add").click(); }
});
(() => {
  let x0 = null;
  csDlg.addEventListener("touchstart", e => { x0 = e.touches[0].clientX; }, { passive: true });
  csDlg.addEventListener("touchend", e => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 50) csGo(dx < 0 ? 1 : -1); });
})();
// ===== Import watch history (moved from index.html) =====
// Reads a "Title,Date" history file, groups episodes into seasons, and offers to (a) add dates to log entries that have
// none (only when the date is in the year the entry already counts toward, so your 2026 stays as you logged it) and
// (b) put everything you haven't logged on Seen it. Nothing is saved until Import.
const impDlg = $("#imp");
let impPlan = null;
function impDate(raw, dmy) {
  raw = (raw || "").trim();
  let m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = raw.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{2,4})$/);
  if (!m) return "";
  let [, a, b, y] = m; y = y.length === 2 ? `20${y}` : y;
  const [mo, d] = dmy ? [b, a] : [a, b];
  return +mo >= 1 && +mo <= 12 && +d >= 1 && +d <= 31 ? `${y}-${pad(+mo)}-${pad(+d)}` : "";
}
function readHistory(text) {
  const rows = table(text).map(r => ({ title: r("title") || r("name") || r("show") || r("movie"), date: r("date") || r("watched") || r("watched date") || r("start time") }))
    .filter(r => r.title && r.date && !/\b(trailer|teaser|clip|recap)\b/i.test(r.title));
  const dmy = rows.some(r => { const m = r.date.match(/^(\d{1,2})[\/.]/); return m && +m[1] > 12; });
  const prefix = new Map();
  rows.forEach(r => { const p = r.title.split(": "); if (p.length >= 2) prefix.set(p[0], (prefix.get(p[0]) || 0) + 1); });
  const loggedShows = new Set(seasons.map(s => normTitle(s.title)));
  const shows = new Map(), films = new Map();
  for (const r of rows) {
    const date = impDate(r.date, dmy); if (!date) continue;
    const parts = r.title.split(": ");
    const si = parts.findIndex((p, n) => n > 0 && /^(season|series|part|volume|vol\.|book|chapter)\s+\d+$/i.test(p.trim()) || n > 0 && /^(limited series|miniseries|collection)$/i.test(p.trim()));
    let show = null, season = 1;
    if (si > 0) { show = parts.slice(0, si).join(": "); season = parseInt((parts[si].match(/\d+/) || ["1"])[0], 10); }
    else if (parts.length >= 2 && (prefix.get(parts[0]) >= 3 || loggedShows.has(normTitle(parts[0])))) show = parts[0];   // episodes share the show's name ("Mission: Impossible" alone is a movie)
    if (show) {
      const k = `${normTitle(show)}|${season}`, e = shows.get(k) || { title: show, season, first: date, last: date, eps: 0 };
      e.eps++; if (date < e.first) e.first = date; if (date > e.last) e.last = date; shows.set(k, e);
    } else {
      const k = normTitle(r.title), e = films.get(k) || { title: r.title, dates: [] };
      e.dates.push(date); films.set(k, e);
    }
  }
  const hl = hiddenLists(), seenTitles = new Set([...hl.seen, ...hl.dismissed].map(e => `${e.type === "TV" ? "TV" : "Movie"}|${normTitle(e.title)}`));
  const plan = { dates: [], seen: [], already: 0, rows: rows.length, seasons: shows.size, films: films.size };
  for (const f of films.values()) {
    const logs = movies.filter(m => normTitle(m.title) === normTitle(f.title));
    if (logs.length) {
      const undated = logs.find(m => !m.date), inYear = undated && f.dates.filter(d => +d.slice(0, 4) === undated.countYear).sort().pop();
      if (inYear) plan.dates.push({ k: "movie", title: f.title, date: inYear, label: `${f.title} → ${fmtDate(parseISO(inYear), true)}` });
      else plan.already++;
    } else if (!seenTitles.has(`Movie|${normTitle(f.title)}`)) plan.seen.push({ title: f.title, type: "Movie", last: f.dates.sort().pop() });
    else plan.already++;
  }
  const seenShow = new Set(), showSeasons = new Map();
  for (const e of shows.values()) { const k = normTitle(e.title); if (!showSeasons.has(k)) showSeasons.set(k, new Set()); showSeasons.get(k).add(+e.season || 1); }
  plan.seasonUpd = [];
  for (const [k, set] of showSeasons) {          // shows already on Seen it: note which seasons the history has
    const h = hl.seen.find(x => x.type === "TV" && normTitle(x.title) === k);
    if (h) { const have = new Set(h.seasons || []), add = [...set].filter(n => !have.has(n)); if (add.length) plan.seasonUpd.push({ title: h.title, tmdb: String(h.tmdb), seasons: [...set].sort((a, b) => a - b) }); }
  }
  for (const e of shows.values()) {
    const logs = seasons.filter(s => normTitle(s.title) === normTitle(e.title));
    const same = logs.find(s => String(s.season) === String(e.season));
    if (same) {
      if (same.state === "Finished" && !same.finish) plan.dates.push({ k: "season", title: e.title, season: e.season, start: same.start ? "" : e.first, end: e.last, label: `${e.title} S${e.season} → finished ${fmtDate(parseISO(e.last), true)}` });
      else plan.already++;
    } else if (logs.length) plan.already++;                                  // you log this show; that season just isn't in it
    else if (!seenShow.has(normTitle(e.title)) && !seenTitles.has(`TV|${normTitle(e.title)}`)) { seenShow.add(normTitle(e.title)); plan.seen.push({ title: e.title, type: "TV", last: e.last, seasons: [...showSeasons.get(normTitle(e.title))].sort((a, b) => a - b) }); }
    else plan.already++;
  }
  return plan;
}
function renderImport() {
  const p = impPlan, box = $("#imp-preview");
  if (!p) { box.innerHTML = ""; return; }
  if (!p.rows) { box.innerHTML = `<p class="tiny">No rows with a title and a date were found in that file.</p>`; return; }
  const list = (arr, f) => `<details class="imp-more"><summary>Review</summary><ul>${arr.slice(0, 400).map(x => `<li>${f(x)}</li>`).join("")}${arr.length > 400 ? `<li>…and ${arr.length - 400} more</li>` : ""}</ul></details>`;
  box.innerHTML = `<p class="tiny">${fmt(p.rows)} rows · ${fmt(p.films)} movies and ${fmt(p.seasons)} seasons after grouping episodes.</p>
    <div class="imp-opts">
      <label class="imp-opt"><input type="checkbox" id="imp-dates"${p.dates.length ? " checked" : " disabled"}><span><b>Add dates to ${fmt(p.dates.length)} log ${p.dates.length === 1 ? "entry" : "entries"}</b>
        <small>They're in your log without a date. Only dates in the year each one already counts toward, so ${LEGACY_YEAR} stays as you logged it.</small></span></label>
      ${p.dates.length ? list(p.dates, x => esc(x.label)) : ""}
      <label class="imp-opt"><input type="checkbox" id="imp-seen"${p.seen.length ? " checked" : " disabled"}><span><b>Mark ${plural(p.seen.length, "title")} as Seen it</b>
        <small>Not in your log: watched before you kept it. Each is matched on TMDB when it saves; you can rate them on your Seen it list after.</small></span></label>
      ${p.seen.length ? list(p.seen, x => `${esc(x.title)} <small>${x.type === "TV" ? "TV · " : ""}${esc(x.last.slice(0, 4))}</small>`) : ""}
      ${p.seasonUpd.length ? `<label class="imp-opt"><input type="checkbox" id="imp-ss" checked><span><b>Note the seasons you saw for ${plural(p.seasonUpd.length, "show")} already on Seen it</b>
        <small>So they show "Seen S1–2 of 5" and come up under Pick up where you left off.</small></span></label>
      ${list(p.seasonUpd, x => `${esc(x.title)} <small>S${x.seasons.join(", S")}</small>`)}` : ""}
      <p class="tiny">${plural(p.already, "title")} already in your log or lists ${p.already === 1 ? "is" : "are"} left alone${p.seasonUpd.length ? " (apart from the seasons above)" : ""}.</p>
    </div>
    <div class="actions"><button class="btn ghost" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="imp-go"${p.dates.length || p.seen.length || p.seasonUpd.length ? "" : " disabled"}>Import</button></div>`;
  box.querySelector("[data-close]").onclick = () => impDlg.close();
  $("#imp-go").onclick = async () => {
    if (!getToken()) { impDlg.close(); openDlg(addForm); return; }
    const useDates = $("#imp-dates").checked && p.dates.length, useSeen = $("#imp-seen").checked && p.seen.length;
    const useSs = !!$("#imp-ss") && $("#imp-ss").checked && p.seasonUpd.length;
    if (!useDates && !useSeen && !useSs) return;
    const go = $("#imp-go"); go.disabled = true; go.textContent = "Sending…";
    // Big histories go in parts (GitHub issues have a size limit); each part saves on its own.
    const parts = [];
    if (useDates) for (const b of sizeBatches(p.dates.map(({ label, ...x }) => x), 300)) parts.push({ dates: b, seen: [] });
    if (useSeen) for (const b of sizeBatches(p.seen.map(x => ({ title: x.title, type: x.type, year: x.last.slice(0, 4), ...(x.seasons ? { seasons: x.seasons } : {}) })), IMPORT_SEEN_MAX)) parts.push({ dates: [], seen: b });
    if (useSs) for (const b of sizeBatches(p.seasonUpd, 500)) parts.push({ dates: [], seen: [], seasons: b });
    try {
      const jobs = parts.map((part, n) => ({ title: `Import history: part ${n + 1} of ${parts.length}`, fields: [["Source", "Netflix"], ["Items", JSON.stringify(part)]],
        desc: `importing history (${n + 1}/${parts.length}: ${part.dates.length ? plural(part.dates.length, "date") : part.seen.length ? plural(part.seen.length, "Seen it title") : `seasons for ${plural(part.seasons.length, "show")}`})` }));
      const r = await pacedIssues(jobs, $("#imp-msg"), "part");
      impDlg.close();
      alertBox(r.stopped ? `Stopped after ${r.sent} of ${r.total} parts. Import the same file again later: what's already saved is skipped.`
        : `Import sent in ${plural(parts.length, "part")}. Seen it titles are matched on TMDB as they save; anything that can't be matched is listed on its GitHub issue.`, true);
    } catch (ex) { go.disabled = false; go.textContent = "Import"; alertBox(`Couldn't send the import: ${esc(ex.message)}`); }
  };
}
function openImport() { impPlan = null; $("#imp-file").value = ""; renderImport(); impDlg.showModal(); }
$("#imp-file").onchange = async e => { const f = e.target.files[0]; if (!f) return; impPlan = readHistory(await f.text()); renderImport(); };
impDlg.addEventListener("click", e => { if (e.target === impDlg) impDlg.close(); });

// ===== Letterboxd import / export (moved from index.html; csvCell, download and batches stay there) =====
const lbxDlg = $("#lbx");
let lbxParsed = null;
function exportDiary() {
  const iso = d => d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : "";
  const rows = [["Title", "Year", "imdbID", "WatchedDate", "Rating", "Rewatch", "Review"]];
  [...movies].sort((a, b) => (a.date || 0) - (b.date || 0)).forEach(m => rows.push([m.title, m.year || "", /^tt\d+$/.test(m.imdb) ? m.imdb : "", iso(m.date),
    Number.isFinite(m.rating) ? halves(m.rating) / 2 : "", m.status === "Rewatch" ? "Yes" : "", m.note || ""]));
  download(`watchlog-letterboxd-diary-${todayISO()}.csv`, rows);
}
function exportWatchlist() {
  const rows = [["Title", "Year", "imdbID", "tmdbID"]];
  towatch.filter(t => t.type === "Movie").forEach(t => rows.push([t.title, t.year || "", /^tt\d+$/.test(t.imdb) ? t.imdb : "", t.tmdb || ""]));
  download(`watchlog-letterboxd-watchlist-${todayISO()}.csv`, rows);
}
async function readLetterboxd(files) {
  const out = { diary: [], watchlist: [], dupes: 0, skippedTv: 0 };
  const sheets = {};
  for (const f of files) {
    const text = await f.text(), rows = table(text);
    const name = f.name.toLowerCase().replace(/\.csv$/, "").replace(/.*[\/\\]/, "");
    const hdr = (text.split(/\r?\n/)[0] || "").toLowerCase();
    const kind = /watchlist/.test(name) ? "watchlist" : /review/.test(name) || hdr.includes(",review") ? "reviews" : /diary/.test(name) ? "diary"
      : /rating/.test(name) ? "ratings" : /watched/.test(name) ? "watched" : hdr.includes("watched date") ? "diary" : "";
    if (kind) sheets[kind] = (sheets[kind] || []).concat(rows);
  }
  const key = (t, y) => `${normTitle(t)}|${y}`;
  const rated = new Map((sheets.ratings || []).map(g => [key(g("name"), g("year")), g("rating")]));
  const reviews = new Map((sheets.reviews || []).map(g => [key(g("name"), g("year")) + "|" + (g("watched date") || g("date")), g("review")]));
  const inLog = new Set(movies.map(m => key(m.title, m.year) + "|" + (m.date ? `${m.date.getFullYear()}-${pad(m.date.getMonth() + 1)}-${pad(m.date.getDate())}` : "")));
  const inLogAny = new Set(movies.map(m => key(m.title, m.year)));
  const diaryKeys = new Set();
  for (const g of sheets.diary || []) {
    const t = g("name"), y = g("year"), d = g("watched date") || g("date");
    if (!t) continue;
    diaryKeys.add(key(t, y));
    if (inLog.has(key(t, y) + "|" + d)) { out.dupes++; continue; }
    inLog.add(key(t, y) + "|" + d);
    out.diary.push({ t, y, d, r: g("rating"), rw: g("rewatch"), n: (reviews.get(key(t, y) + "|" + d) || "").slice(0, 500) });
  }
  for (const g of sheets.watched || []) {
    const t = g("name"), y = g("year");
    if (!t || diaryKeys.has(key(t, y))) continue;
    if (inLogAny.has(key(t, y))) { out.dupes++; continue; }
    out.diary.push({ t, y, d: "", r: rated.get(key(t, y)) || "", rw: "", n: "" });
  }
  const onList = new Set(towatch.map(t => normTitle(t.title)));
  for (const g of sheets.watchlist || []) {
    const t = g("name"), y = g("year");
    if (!t) continue;
    if (onList.has(normTitle(t))) { out.dupes++; continue; }
    out.watchlist.push({ t, y });
  }
  return out;
}
function openLetterboxd() {
  lbxParsed = null;
  $("#lbx-files").value = ""; $("#lbx-preview").innerHTML = ""; $("#lbx-go").hidden = true; err($("#lbx-msg"), "");
  $("#lbx-import").hidden = !slug;
  lbxDlg.showModal();
}
lbxDlg.querySelectorAll("[data-close]").forEach(b => b.onclick = () => lbxDlg.close());
lbxDlg.addEventListener("click", e => { if (e.target === lbxDlg) lbxDlg.close(); });
$("#lbx-export-diary").onclick = exportDiary;
$("#lbx-export-watchlist").onclick = exportWatchlist;
$("#lbx-files").onchange = async e => {
  const files = [...e.target.files];
  if (!files.length) return;
  if (files.some(f => /\.zip$/i.test(f.name))) return err($("#lbx-msg"), "Unzip the Letterboxd export first (double-click it), then pick the CSV files inside.");
  err($("#lbx-msg"), "");
  lbxParsed = await readLetterboxd(files);
  const p = lbxParsed;
  $("#lbx-preview").innerHTML = `<ul class="lbx-sum">
      <li><b>${fmt(p.diary.length)}</b> movie${p.diary.length === 1 ? "" : "s"} to add to your log${p.diary.filter(x => !x.d).length ? ` (${fmt(p.diary.filter(x => !x.d).length)} without a watch date)` : ""}</li>
      <li><b>${fmt(p.watchlist.length)}</b> to add to To Watch</li>
      ${p.dupes ? `<li class="tiny">${fmt(p.dupes)} already in WatchLog, skipped</li>` : ""}</ul>
    ${!p.diary.length && !p.watchlist.length ? `<p class="tiny">Nothing new to import. Pick <b>diary.csv</b>, <b>watched.csv</b>, <b>ratings.csv</b>, <b>reviews.csv</b> and/or <b>watchlist.csv</b> from your export.</p>` : ""}`;
  $("#lbx-go").hidden = !(p.diary.length || p.watchlist.length);
};
$("#lbx-go").onclick = async () => {
  if (!getToken()) { lbxDlg.close(); openDlg(addForm); return; }
  const btn = $("#lbx-go"), p = lbxParsed; btn.disabled = true;
  try {
    const raw = [...batches(p.diary).map(b => ["diary", b]), ...batches(p.watchlist).map(b => ["watchlist", b])];
    const jobs = raw.map(([kind, items], n) => ({ title: `Import Letterboxd: ${kind} ${n + 1} of ${raw.length}`, fields: [["Kind", kind], ["Items", JSON.stringify(items).replace(/#/g, "")]],
      desc: `Letterboxd ${kind} (${plural(items.length, "title")})` }));
    const r = await pacedIssues(jobs, $("#lbx-msg"), "batch");
    lbxDlg.close();
    alertBox(r.stopped ? `Stopped after ${r.sent} of ${r.total} batches. Import the same files again later: what's already in WatchLog is skipped.`
      : `Importing from Letterboxd in ${jobs.length === 1 ? "1 batch" : `${jobs.length} batches`}. It takes a few minutes; details like posters and genres fill in over the next day.`, true);
  } catch (ex) { handleGhError(ex, $("#lbx-msg")); } finally { btn.disabled = false; }
};

