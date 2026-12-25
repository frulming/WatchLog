// WatchLog extras: features you open now and then, loaded the first time you use one (see needExtras in index.html).
// Uses the page's own helpers and data. Upload it next to index.html (both repos) whenever it changes.
// ===== Your year, Wrapped (moved from index.html) =====
function wrapCards(y) {
  const ym = movies.filter(i => i.countYear === y && i.state !== "Watching"), ys = seasons.filter(i => i.countYear === y && i.state === "Finished");
  const all = [...ym, ...ys], h = hoursFor(y), hrs = Math.round(h.total / 60), cards = [];
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const posters = list => list.filter(i => posterOk(i.poster)).slice(0, 5).map(i => `<img src="${esc(i.poster)}" alt="" referrerpolicy="no-referrer">`).join("");
  cards.push({ bg: "#26215C", html: `<p>In ${y} you spent</p><h1>${fmt(hrs)} hours</h1><p>watching. That's ${Math.round(hrs / 24 * 10) / 10} full days${h.unknown ? `, not counting ${h.unknown} without a runtime` : ""}.</p>` });
  cards.push({ bg: "#04342C", html: `<p>You logged</p><h1>${plural(ym.length, "movie")}</h1><p>and ${plural(ys.length, "season")} of TV.</p><div class="wr-ps">${posters([...ym].sort((a, b) => (b.date || 0) - (a.date || 0)))}</div>` });
  const byM = Array.from({ length: 12 }, () => []);
  for (const i of all) if (i.date && i.date.getFullYear() === y) byM[i.date.getMonth()].push(i);
  const bm = byM.reduce((b, l, k) => l.length > byM[b].length ? k : b, 0);
  if (byM[bm].length) cards.push({ bg: "#4A1B0C", html: `<p>Your biggest month</p><h1>${MONTHS[bm]}</h1><p>${plural(byM[bm].length, "title")} · ${Math.round(h.months[bm].m / 60 + h.months[bm].s / 60)} hours</p><div class="wr-ps">${posters(byM[bm])}</div>` });
  const dc = countBy(ym.flatMap(i => i.directors || []), d => d), td = [...dc].sort((a, b) => b[1] - a[1])[0];
  if (td && td[1] >= 2) cards.push({ bg: "#042C53", html: `<p>Your director of the year</p><h1>${esc(td[0])}</h1><p>${plural(td[1], "movie")}: ${ym.filter(i => (i.directors || []).includes(td[0])).slice(0, 4).map(i => esc(i.title)).join(", ")}</p>` });
  const gc = countBy(all.flatMap(i => i.genres || []), g => g), tg = [...gc].sort((a, b) => b[1] - a[1])[0];
  if (tg) cards.push({ bg: "#3C3489", html: `<p>Your top genre</p><h1>${esc(tg[0])}</h1><p>${Math.round(tg[1] / all.length * 100)}% of everything you watched</p>` });
  const diff = ym.map(i => ({ i, im: +(detailOf(i).imdbRating || i.imdbRating || 0) })).filter(x => x.im && Number.isFinite(x.i.rating)).map(x => ({ ...x, d: x.i.rating - x.im })).sort((a, b) => b.d - a.d)[0];
  if (diff && diff.d >= 1) cards.push({ bg: "#72243E", html: `<p>You loved it more than everyone</p><h1>${esc(diff.i.title)}</h1><p>You: ${esc(starsText(diff.i.rating))} · IMDb: ${diff.im.toFixed(1)}</p><div class="wr-ps">${posters([diff.i])}</div>` });
  const sc = countBy(all.map(i => (i.on || "").trim()).filter(o => o && !/^unsure$/i.test(o)), o => o), ts = [...sc].sort((a, b) => b[1] - a[1])[0];
  if (ts) cards.push({ bg: "#173404", html: `<p>Your go-to</p><h1>${esc(ts[0])}</h1><p>${plural(ts[1], "title")} watched there</p>` });
  const tc = topCurrent("movies", y);
  const top = (tc.saved && tc.list.length >= 4 ? tc.list : all.filter(i => Number.isFinite(i.rating) && i.status !== "Rewatch").sort((a, b) => b.rating - a.rating || (b.date || 0) - (a.date || 0))).slice(0, 4);
  cards.push({ bg: "#2C2C2C", html: `<p>Your ${y} in four</p><div class="wr-top">${top.map(i => `<figure>${posterOk(i.poster) ? `<img src="${esc(i.poster)}" alt="" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}<figcaption>${esc(i.title)}</figcaption></figure>`).join("")}</div><p class="wr-foot">${fmt(hrs)} hours · ${plural(all.length, "title")} · WatchLog</p>` });
  return cards;
}
const WR_MS = 5500;
function openWrapped(y) {
  const d = $("#wrapped"), cards = wrapCards(y);
  let at = 0, t = null, held = false;
  $("#wr-bars").innerHTML = cards.map(() => `<span><i></i></span>`).join("");
  const show = n => {
    at = Math.max(0, Math.min(cards.length - 1, n)); clearTimeout(t);
    $("#wr-card").style.background = cards[at].bg; $("#wr-card").innerHTML = `<div class="wr-in">${cards[at].html}</div>`;
    [...$("#wr-bars").children].forEach((b, k) => { b.className = k < at ? "done" : k === at ? "now" : ""; });
    const bar = $("#wr-bars").children[at].firstElementChild; bar.style.animation = "none"; void bar.offsetWidth; bar.style.animation = "";
    if (at < cards.length - 1) t = setTimeout(() => { if (!held) show(at + 1); }, WR_MS);
  };
  d.querySelector(".wr-nav.next").onclick = () => at < cards.length - 1 ? show(at + 1) : d.close();
  d.querySelector(".wr-nav.prev").onclick = () => show(at - 1);
  d.querySelector("[data-wrclose]").onclick = () => d.close();
  d.onkeydown = e => { if (e.key === "ArrowRight") show(at + 1); else if (e.key === "ArrowLeft") show(at - 1); };
  d.onpointerdown = () => { held = true; d.classList.add("held"); clearTimeout(t); };
  d.onpointerup = d.onpointercancel = () => { if (!held) return; held = false; d.classList.remove("held"); if (at < cards.length - 1) t = setTimeout(() => show(at + 1), WR_MS / 2); };
  d.addEventListener("close", () => clearTimeout(t), { once: true });
  d.showModal(); show(0);
}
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
// ===== Couch mode (moved from index.html) =====
// ---------- Couch mode: big, full-screen, arrow keys, for picking on the TV ----------
function couchRows() {
  const nu = towatch.filter(i => i.next), rest = towatch.filter(i => !i.next);
  const rows = [["★ Next up", nu], ["To Watch", rest], ["Suggested", visibleSuggestions().slice(0, 40)], ["New this week", arrivals.slice(0, 40)]];
  return rows.filter(([, l]) => l.length).map(([t, l]) => [t, l.slice(0, 60)]);
}
function openCouch() {
  const d = $("#couch"), rows = couchRows();
  if (!rows.length) { alertBox("Nothing to show yet: add some titles to To Watch."); return; }
  let r = 0, c = 0;
  $("#cm-rows").innerHTML = rows.map(([t, l], ri) => `<section class="cm-row"><h3>${esc(t)} <small>${l.length}</small></h3><div class="cm-strip">${l.map((i, ci) =>
    `<button type="button" class="cm-t" data-r="${ri}" data-c="${ci}" tabindex="-1">${posterOk(i.poster) ? `<img src="${esc(wallImg(i.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="wph">${esc(i.title)}</span>`}</button>`).join("")}</div></section>`).join("");
  const item = () => rows[r][1][c];
  const show = () => {
    d.querySelectorAll(".cm-t.on").forEach(x => x.classList.remove("on"));
    const t = d.querySelector(`.cm-t[data-r="${r}"][data-c="${c}"]`); if (t) { t.classList.add("on"); t.focus({ preventScroll: true }); t.scrollIntoView({ block: "nearest", inline: "center", behavior: reduceMotion() ? "auto" : "smooth" }); }
    const i = item(), dd = detailOf(i), svc = (i.streaming || []).filter(sv => myServices().has(String(sv).toLowerCase())).slice(0, 3);
    $("#cm-hero").innerHTML = `${posterOk(i.poster) ? `<img class="cm-bg" src="${esc(i.poster)}" alt="" referrerpolicy="no-referrer">` : ""}
      <div class="cm-info"><h2>${esc(i.title)}</h2><p class="cm-meta">${[i.year, i.type === "TV" ? "TV" : "", i.runtime ? fmtRuntime(i) : "", svc.join(" · ")].filter(Boolean).map(esc).join(" · ")}</p>
      ${dd.plot ? `<p class="cm-plot">${esc(dd.plot)}</p>` : ""}
      <div class="cm-acts">${dd.trailer ? `<button class="btn" type="button" data-cmtr>▶ Trailer</button>` : ""}<button class="btn ghost" type="button" data-cmdet>Details</button></div></div>`;
    const tr = $("#cm-hero").querySelector("[data-cmtr]"); if (tr) tr.onclick = () => playTrailer(dd.trailer, i.title) || window.open(dd.trailer, "_blank", "noopener");
    $("#cm-hero").querySelector("[data-cmdet]").onclick = () => { d.close(); openDetail(i); };
  };
  d.onkeydown = e => {
    if (e.target.closest && e.target.closest("[data-cmtr], [data-cmdet]") && (e.key === "Enter" || e.key === " ")) return;
    const k = e.key;
    if (k === "ArrowRight") c = Math.min(rows[r][1].length - 1, c + 1);
    else if (k === "ArrowLeft") c = Math.max(0, c - 1);
    else if (k === "ArrowDown") { r = Math.min(rows.length - 1, r + 1); c = Math.min(c, rows[r][1].length - 1); }
    else if (k === "ArrowUp") { r = Math.max(0, r - 1); c = Math.min(c, rows[r][1].length - 1); }
    else if (k === "Enter") { const b = $("#cm-hero").querySelector("[data-cmtr]") || $("#cm-hero").querySelector("[data-cmdet]"); b.click(); e.preventDefault(); return; }
    else if (k === "i") { $("#cm-hero").querySelector("[data-cmdet]").click(); return; }
    else return;
    e.preventDefault(); show();
  };
  d.querySelectorAll(".cm-t").forEach(t => t.onclick = () => { r = +t.dataset.r; c = +t.dataset.c; show(); });
  d.querySelector("[data-cmclose]").onclick = () => d.close();
  d.showModal(); show();
  try { if (document.fullscreenEnabled && !document.fullscreenElement) d.requestFullscreen().catch(() => {}); } catch {}
  d.addEventListener("close", () => { try { if (document.fullscreenElement) document.exitFullscreen(); } catch {} }, { once: true });
}
// ===== Year trailer (moved from index.html) =====
// ---------- Your year as a trailer (Overview) ----------
const ytDlg = $("#ytrailer"); let ytTimers = [];
function ytScenes(y) {
  const yr = Number(y) || new Date().getFullYear();
  const ms = movies.filter(m => m.countYear === yr && m.state !== "Watching"), ss = seasons.filter(s => s.countYear === yr && s.state === "Finished");
  const all = [...ms, ...ss];
  if (all.length < 3) return null;
  const hrs = Math.round(all.reduce((t, i) => t + (+titleMins(i) || 0), 0) / 60);
  const by = (arr, f) => { const c = new Map(); arr.forEach(i => { const k = f(i); if (k) c.set(k, (c.get(k) || 0) + 1); }); return [...c].sort((a, b) => b[1] - a[1])[0]; };
  const svc = by(all, i => i.on && !/theat|cinema/i.test(i.on) ? i.on : ""), th = all.filter(i => /theat|cinema/i.test(i.on || "")).length;
  const genre = by(all, i => { const d = detailOf(i); return (d.genres || d.g || i.genres || [])[0]; });
  const top = all.filter(i => Number.isFinite(i.rating) && posterOk(i.poster)).sort((a, b) => b.rating - a.rating || (b.date || 0) - (a.date || 0))
    .filter((i, k, a) => a.findIndex(j => likeKey(j) === likeKey(i)) === k).slice(0, 3);
  const posters = [...new Set(all.map(i => i.poster).filter(posterOk))].sort(() => Math.random() - .5).slice(0, 14);
  const S = [];
  S.push({ dur: 2.8, say: "In a year…", html: `<div class="yt-big">In a year…</div>` });
  S.push({ dur: 3.4, say: `where one man… watched ${ms.length} movie${ms.length === 1 ? "" : "s"}…`, html: `<div class="yt-big">Where one man watched<br><em>${fmt(ms.length)} movie${ms.length === 1 ? "" : "s"}</em></div>` });
  if (ss.length) S.push({ dur: 3.4, say: `and ${ss.length} season${ss.length === 1 ? "" : "s"} of television…`, html: `${posters.map((p, k) => `<span class="yt-fly" style="--d:${(k * .16).toFixed(2)}s;top:${12 + (k * 37) % 62}%;background-image:url('${esc(p).replace(/'/g, "%27")}')"></span>`).join("")}
      <div class="yt-big" style="position:relative;z-index:1;text-shadow:0 2px 20px #000">And <em>${fmt(ss.length)} season${ss.length === 1 ? "" : "s"}</em> of TV</div>` });
  S.push({ dur: 3.2, say: `${hrs} hours… ${svc ? `most of them on ${svc[0]}.` : "of pure screen time."}`, html: `<div class="yt-big"><em>${fmt(hrs)}</em> hours</div><div class="yt-small">${svc ? `most of them on ${esc(svc[0])}` : "of pure screen time"}</div>` });
  if (genre) S.push({ dur: 3, say: `The genre of the year… ${genre[0]}.`, html: `<div class="yt-small">The genre of the year</div><div class="yt-big" style="margin-top:10px"><em>${esc(genre[0])}</em></div><div class="yt-small">${fmt(genre[1])} times</div>` });
  if (th) S.push({ dur: 3, say: `${th} trip${th === 1 ? "" : "s"} to the theater.`, html: `<div class="yt-big">🎟 <em>${fmt(th)}</em> trip${th === 1 ? "" : "s"}<br>to the theater</div>` });
  top.forEach(i => S.push({ dur: 3.4, say: `${starsWord(i.rating)} says you, on ${i.title}.`, html: `<div class="yt-quote"><span class="yt-p" style="background-image:url('${esc(i.poster).replace(/'/g, "%27")}')"></span>
      <div><div class="yt-stars">${esc(starsText(i.rating))}</div><div class="yt-by">“${esc(starsWord(i.rating))}”<br>— you, on <b>${esc(i.title)}</b></div></div></div>` }));
  S.push({ dur: 4, hold: true, say: `WatchLog presents… ${yr}. Now showing.`, html: `<div class="yt-small">Watchlog presents</div><div class="yt-fin" style="margin-top:12px">${yr}</div><div class="yt-small">Now showing</div>` });
  return S;
}
const starsWord = r => r >= 10 ? "A masterpiece." : r >= 9 ? "Unforgettable." : r >= 8 ? "A triumph." : r >= 7 ? "Thoroughly entertaining." : r >= 6 ? "Worth the watch." : "Something else.";
// Narration: the trailer's cards read in a deep, slow "trailer voice" (the device's own speech voices; muted by default)
const ytVoiceOn = () => { try { return localStorage.getItem("watchlog-ytvoice") === "1"; } catch { return false; } };
function ytVoice() {
  const vs = (window.speechSynthesis && speechSynthesis.getVoices()) || [], en = vs.filter(v => /^en(-|_|$)/i.test(v.lang));
  return en.find(v => /daniel|alex|aaron|fred|arthur|google uk english male|male/i.test(v.name)) || en.find(v => /en-us/i.test(v.lang)) || en[0] || null;
}
function ytSay(text) {
  if (!ytVoiceOn() || !window.speechSynthesis || !text) return;
  const u = new SpeechSynthesisUtterance(text), v = ytVoice(); if (v) u.voice = v;
  u.rate = .8; u.pitch = .5; u.volume = 1; speechSynthesis.speak(u);
}
function ytVoiceBtn() { const b = ytDlg.querySelector(".yt-voice"); b.hidden = !window.speechSynthesis; b.textContent = ytVoiceOn() ? "🔊 Voice on" : "🔇 Voice off"; b.setAttribute("aria-pressed", String(ytVoiceOn())); }
function playYearTrailer(y) {
  if (window.speechSynthesis) speechSynthesis.cancel();
  ytVoiceBtn();
  const S = ytScenes(y); if (!S) return;
  ytTimers.forEach(clearTimeout); ytTimers = [];
  const st = ytDlg.querySelector(".yt-stage");
  st.innerHTML = `<div class="yt-grain"></div>` + S.map(s => `<div class="yt-sc${s.hold ? " hold" : ""}" style="--dur:${s.dur}s">${s.html}</div>`).join("");
  ytDlg.classList.remove("done");
  if (!ytDlg.open) ytDlg.showModal();
  const els = [...st.querySelectorAll(".yt-sc")];
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { els[els.length - 1].style.opacity = 1; ytDlg.classList.add("done"); return; }
  let t = 300;
  const slow = ytVoiceOn() && window.speechSynthesis ? 1.35 : 1;          // a little more time per card when it's being read out
  els.forEach((el, k) => { if (slow > 1) { S[k].dur *= slow; el.style.setProperty("--dur", S[k].dur + "s"); }
    ytTimers.push(setTimeout(() => { el.classList.add("on"); ytSay(S[k].say); }, t)); t += S[k].dur * 1000 - (S[k].hold ? 0 : 250); });
  ytTimers.push(setTimeout(() => ytDlg.classList.add("done"), t - S[S.length - 1].dur * 1000 + 1500));
}
ytDlg.querySelector(".yt-x").onclick = () => ytDlg.close();
ytDlg.querySelector("[data-ytagain]").onclick = () => playYearTrailer(ytDlg.dataset.y);
ytDlg.addEventListener("close", () => { ytTimers.forEach(clearTimeout); ytTimers = []; ytDlg.querySelector(".yt-stage").innerHTML = ""; if (window.speechSynthesis) speechSynthesis.cancel(); });
ytDlg.querySelector(".yt-voice").onclick = () => { const on = !ytVoiceOn(); try { localStorage.setItem("watchlog-ytvoice", on ? "1" : "0"); } catch {} ytVoiceBtn(); if (on) playYearTrailer(ytDlg.dataset.y); else if (window.speechSynthesis) speechSynthesis.cancel(); };
if (window.speechSynthesis) speechSynthesis.getVoices();       // some browsers load the voice list lazily
// ===== Video store (moved from index.html) =====
// ---------- Walkable video store (Overview): aisles are your top genres, the clerk knows your stats ----------
const vsDlg = $("#vstore");
const VS_W = 640, VS_H = 420, VS_SPEED = 2.4;
let vs = null;                                         // built each time the store opens
function vsData() {
  const seenK = new Set(), titles = [];
  for (const i of [...movies, ...seasons]) { const k = likeKey(i); if (!seenK.has(k)) { seenK.add(k); titles.push(i); } }
  const by = new Map();
  titles.forEach(i => { const dd = detailOf(i), g = (dd.genres || dd.g || i.genres || [])[0]; if (!g) return; if (!by.has(g)) by.set(g, []); by.get(g).push(i); });
  const genres = [...by].sort((a, b) => b[1].length - a[1].length).slice(0, 6)
    .map(([g, list]) => ({ g, list: list.sort((a, b) => (Number.isFinite(b.rating) ? b.rating : -1) - (Number.isFinite(a.rating) ? a.rating : -1) || (b.date || 0) - (a.date || 0)) }));
  const recent = [...movies, ...seasons].filter(i => i.date && posterOk(i.poster)).sort((a, b) => b.date - a.date).slice(0, 8);
  return { titles, genres, recent };
}
function vsLines(d) {
  const yr = new Date().getFullYear(), ys = [...movies.filter(m => m.countYear === yr && m.state !== "Watching"), ...seasons.filter(s => s.countYear === yr && s.state === "Finished")];
  const hrs = Math.round(ys.reduce((t, i) => t + (+titleMins(i) || 0), 0) / 60);
  const cnt = (arr, f) => { const c = new Map(); arr.forEach(i => { const k = f(i); if (k) c.set(k, (c.get(k) || 0) + 1); }); return [...c].sort((a, b) => b[1] - a[1])[0]; };
  const svc = cnt(ys, i => i.on && !/theat|cinema/i.test(i.on) ? i.on : ""), th = ys.filter(i => /theat|cinema/i.test(i.on || "")).length;
  const best = ys.filter(i => Number.isFinite(i.rating)).sort((a, b) => b.rating - a.rating)[0];
  const old = towatch.filter(i => i.added).sort((a, b) => a.added - b.added)[0];
  const L = [`Welcome back! You've rented ${fmt(ys.length)} this year. That's ${fmt(hrs)} hours on the couch.`];
  if (d.genres[0]) L.push(`${d.genres[0].g} is your aisle. ${fmt(d.genres[0].list.length)} of them on the shelf.`);
  if (svc) L.push(`Most of your rentals came from ${svc[0]}. ${fmt(svc[1])} so far this year.`);
  if (th) L.push(`You went to the theater ${th} time${th === 1 ? "" : "s"} this year. We won't tell.`);
  if (best) L.push(`Staff pick? You gave ${best.title} ${starsText(best.rating)}.`);
  if (old) L.push(`${old.title} has been on your To Watch list since ${fmtDate(old.added, true)}. Just saying.`);
  L.push("Be kind, rewind!");
  return L;
}
function vsBuild() {
  const d = vsData();
  const slots = [[40, 120], [350, 120], [40, 210], [350, 210], [40, 300], [350, 300]];
  const aisles = d.genres.map((g, k) => ({ ...g, x: slots[k][0], y: slots[k][1], w: 250, h: 30 }));
  const counter = { x: VS_W - 26 - 120, y: VS_H - 30 - 40, w: 120, h: 40 };
  const solids = [{ x: 0, y: 0, w: VS_W, h: 60 }, ...aisles, counter];
  const map = vsDlg.querySelector(".vs-map");
  map.innerHTML = `<div class="vs-wall"><div class="vs-logo">WATCHLOG VIDEO<small>${fmt(d.titles.length)} TITLES · OPEN LATE</small></div>
      <div class="vs-new" style="font:700 9px ui-monospace,monospace;color:#FAC775">${d.recent.map(i => `<i style="background-image:url('${esc(i.poster).replace(/'/g, "%27")}')" title="${esc(i.title)}"></i>`).join("")}</div></div>
    ${aisles.map((a, k) => `<div class="vs-aisle" data-ai="${k}" style="left:${a.x}px;top:${a.y}px;width:${a.w}px">${a.list.slice(0, 30).map(i => {
      const c = posterOk(i.poster) ? pcKnown(i.poster) : ""; return `<i style="background:${c ? `rgb(${c})` : `hsl(${hueOf(i.title)} 40% 38%)`}"></i>`; }).join("")}</div>
      <div class="vs-sign" style="left:${a.x}px;top:${a.y}px">${esc(a.g.toUpperCase())} · ${a.list.length}</div>`).join("")}
    <div class="vs-counter"></div><div class="vs-ppl vs-clerk"></div><div class="vs-door"></div>
    <div class="vs-ppl vs-me"></div>`;
  if (!aisles.length) map.insertAdjacentHTML("beforeend", `<div class="vs-bub" style="left:200px;top:180px">The shelves are empty! Log a few things and come back.</div>`);
  vsDlg.querySelector(".vs-hint").textContent = matchMedia("(hover: none)").matches ? "Tap a shelf or the counter, or walk with the pad" : "Arrow keys or WASD to walk · walk up to a shelf or the counter";
  vs = { d, aisles, counter, solids, x: VS_W / 2 - 7, y: VS_H - 40, keys: new Set(), raf: 0, near: null, lines: vsLines(d), line: 0, target: null };
  vsFit(); vsDraw();
}
function vsFit() {
  const wrap = vsDlg.querySelector(".vs-wrap"), map = vsDlg.querySelector(".vs-map");
  const s = Math.min((wrap.clientWidth - 24) / VS_W, (wrap.clientHeight - 24) / VS_H, 2);
  map.style.transform = `scale(${Math.max(.4, s)})`;
}
const vsHit = (x, y, r, pad = 0) => x + 14 > r.x - pad && x < r.x + r.w + pad && y + 16 > r.y - pad && y < r.y + r.h + pad;
function vsDraw() {
  const me = vsDlg.querySelector(".vs-me"); me.style.left = vs.x + "px"; me.style.top = vs.y + "px";
  let near = null;
  vs.aisles.forEach((a, k) => { const n = vsHit(vs.x, vs.y, a, 14); vsDlg.querySelector(`.vs-aisle[data-ai="${k}"]`).classList.toggle("near", n); if (n) near = { kind: "aisle", k }; });
  const nc = vsHit(vs.x, vs.y, vs.counter, 16); vsDlg.querySelector(".vs-counter").classList.toggle("near", nc); if (nc) near = { kind: "clerk" };
  const was = vs.near && JSON.stringify(vs.near); vs.near = near;
  if (was !== (near && JSON.stringify(near))) {
    const h = vsDlg.querySelector(".vs-hint");
    const touch = matchMedia("(hover: none)").matches;
    h.textContent = !near ? (touch ? "Tap a shelf or the counter, or walk with the pad" : "Arrow keys or WASD to walk · walk up to a shelf or the counter")
      : near.kind === "clerk" ? `${touch ? "A" : "Enter"}: talk to the clerk` : `${touch ? "A" : "Enter"}: browse ${vs.aisles[near.k].g}`;
    if (!near || near.kind !== "clerk") vsDlg.querySelector(".vs-map .vs-bub.talk")?.remove();
  }
}
function vsStep() {
  if (!vsDlg.open) return;
  let dx = 0, dy = 0; const k = vs.keys;
  if (k.has("left")) dx -= 1; if (k.has("right")) dx += 1; if (k.has("up")) dy -= 1; if (k.has("down")) dy += 1;
  if (vs.target && vs.target0 && vs.near && vs.near.kind === vs.target0.kind && vs.near.k === vs.target0.k) {   // reached what was tapped
    const t = vs.target0; vs.target = vs.target0 = null; vs.path = []; vsUse(t);
  }
  if (vs.target && ++vs.tSteps > 900) { vs.target = vs.target0 = null; vs.path = []; }          // give up on a spot it can't reach
  if (!dx && !dy && vs.target) {                       // tap-to-walk: head for the spot, stop when close or blocked
    const tx = vs.target.x - vs.x, ty = vs.target.y - vs.y, dist = Math.hypot(tx, ty);
    if (dist < 3) {
      if (vs.path && vs.path.length) vs.target = vs.path.shift();       // next leg of the route
      else { vs.target = null; if (vs.target0) { const t = vs.target0; vs.target0 = null; vsUse(t); } }
    } else { dx = tx / dist; dy = ty / dist; }
  }
  const moving = !!(dx || dy);
  if (moving) {
    const n = Math.hypot(dx, dy) || 1, sx = dx / n * VS_SPEED, sy = dy / n * VS_SPEED;
    const nx = Math.max(4, Math.min(VS_W - 18, vs.x + sx)), ny = Math.max(4, Math.min(VS_H - 20, vs.y + sy));
    let moved = false;
    if (!vs.solids.some(r => vsHit(nx, vs.y, r))) { vs.x = nx; moved = true; }
    if (!vs.solids.some(r => vsHit(vs.x, ny, r))) { vs.y = ny; moved = true; }
    if (!moved && vs.target) { vs.target = null; if (vs.target0) { const t = vs.target0; vs.target0 = null; vsUse(t); } }
    vsDraw();
  }
  vsDlg.querySelector(".vs-me").classList.toggle("walk", moving);
  vs.raf = requestAnimationFrame(vsStep);
}
function vsUse(t) {
  const n = t || vs.near; if (!n) return;
  if (n.kind === "clerk") {
    const map = vsDlg.querySelector(".vs-map"); map.querySelector(".vs-bub.talk")?.remove();
    map.insertAdjacentHTML("beforeend", `<div class="vs-bub talk" style="right:24px;bottom:104px">${esc(vs.lines[vs.line % vs.lines.length])}</div>`);
    vs.line++;
  } else vsShelf(n.k);
}
function vsShelf(k) {
  const a = vs.aisles[k], sh = vsDlg.querySelector(".vs-shelf");
  sh.innerHTML = `<div class="vs-sh-h"><b>${esc(a.g.toUpperCase())}</b><span>${a.list.length} title${a.list.length === 1 ? "" : "s"} · best rated first</span><button type="button" data-vsback>← Back to the store</button></div>
    <div class="vs-sh-g">${a.list.map(i => `<button type="button" class="vs-tape" ${openAttrs(i)} title="${esc(i.title)}">${posterOk(i.poster) ? `<img src="${esc(wallImg(i.poster))}" alt="${esc(i.title)}" loading="lazy" referrerpolicy="no-referrer">` : `<span class="ph">${esc(i.title)}</span>`}${Number.isFinite(i.rating) ? `<span class="st">${esc(starsText(i.rating))}</span>` : ""}</button>`).join("")}</div>`;
  sh.hidden = false; vs.keys.clear();
  sh.querySelector("[data-vsback]").onclick = vsCloseShelf; sh.querySelector("[data-vsback]").focus();
}
function vsCloseShelf() { const sh = vsDlg.querySelector(".vs-shelf"); sh.hidden = true; sh.innerHTML = ""; vsDlg.querySelector(".vs-map").focus?.(); }
function openStore() {
  vsDlg.showModal(); vsDlg.querySelector(".vs-shelf").hidden = true;
  vsBuild();
  cancelAnimationFrame(vs.raf); vs.raf = requestAnimationFrame(vsStep);
}
const VS_KEYS = { ArrowLeft: "left", a: "left", A: "left", ArrowRight: "right", d: "right", D: "right", ArrowUp: "up", w: "up", W: "up", ArrowDown: "down", s: "down", S: "down" };
document.addEventListener("keydown", e => {
  if (!vsDlg.open || !vs || e.metaKey || e.ctrlKey || e.altKey) return;
  if ([...document.querySelectorAll("dialog[open]")].some(x => x !== vsDlg)) return;          // details open on top
  const shelf = !vsDlg.querySelector(".vs-shelf").hidden;
  if (e.key === "Escape" && shelf) { e.preventDefault(); vsCloseShelf(); return; }
  if (shelf) return;
  if (VS_KEYS[e.key]) { e.preventDefault(); vs.keys.add(VS_KEYS[e.key]); vs.target = vs.target0 = null; vs.path = []; }
  else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); vsUse(); }
});
document.addEventListener("keyup", e => { if (vs && VS_KEYS[e.key]) vs.keys.delete(VS_KEYS[e.key]); });
vsDlg.querySelector(".vs-map").addEventListener("click", e => {       // tap or click: walk there; tapping a shelf or the counter walks up and opens it
  const map = vsDlg.querySelector(".vs-map"), r = map.getBoundingClientRect(), s = r.width / VS_W;
  let x = (e.clientX - r.left) / s - 7, y = (e.clientY - r.top) / s - 8;
  const ai = e.target.closest(".vs-aisle, .vs-sign"), ct = e.target.closest(".vs-counter, .vs-clerk");
  if (ai) { const k = ai.classList.contains("vs-sign") ? [...map.querySelectorAll(".vs-sign")].indexOf(ai) : +ai.dataset.ai, a = vs.aisles[k];
    x = Math.max(a.x, Math.min(a.x + a.w - 14, x)); y = a.y + a.h + 6; vs.target0 = { kind: "aisle", k }; }
  else if (ct) { x = vs.counter.x - 4; y = vs.counter.y + 10; vs.target0 = { kind: "clerk" }; }
  else vs.target0 = null;
  const end = { x: Math.max(4, Math.min(VS_W - 18, x)), y: Math.max(62, Math.min(VS_H - 20, y)) }, mid = VS_W / 2 - 7;
  // route: out to the center aisle, along it to the right row, then across (the shelves sit either side of it)
  const legs = Math.abs(end.y - vs.y) < 6 ? [end] : [{ x: mid, y: vs.y }, { x: mid, y: end.y }, end];
  vs.target = legs.shift(); vs.path = legs; vs.tSteps = 0;
});
vsDlg.querySelectorAll(".vs-pad [data-dir]").forEach(b => {
  const d = b.dataset.dir, on = e => { e.preventDefault(); vs && vs.keys.add(d); if (vs) vs.target = null; }, off = () => vs && vs.keys.delete(d);
  b.addEventListener("pointerdown", on); ["pointerup", "pointerleave", "pointercancel"].forEach(ev => b.addEventListener(ev, off));
});
vsDlg.querySelector(".vs-pad .a").onclick = () => vsUse();
vsDlg.querySelector(".vs-x").onclick = () => vsDlg.close();
vsDlg.addEventListener("close", () => { if (vs) cancelAnimationFrame(vs.raf); vs = null; });
addEventListener("resize", () => { if (vsDlg.open && vs) vsFit(); });
vsDlg.addEventListener("cancel", e => { if (!vsDlg.querySelector(".vs-shelf").hidden) { e.preventDefault(); vsCloseShelf(); } });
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

// ===== Backlog boss (moved from index.html) =====
// ---------- Backlog boss fight (To Watch → ⚔ Boss): your list as a pixel boss, HP = what's left to watch ----------
const bossDlg = $("#bossfight"), BOSS_KEY = "watchlog-boss";
function bossMins(i) {
  const d = detailOf(i);
  if (i.type !== "TV") return +i.runtime || +d.runtime || 100;
  const ep = +d.ep_runtime || +i.runtime || 45, eps = d.episodes && typeof d.episodes === "object" ? d.episodes : null;
  const done = new Set([...(i.seenSeasons || []), ...(i.skipSeasons || [])]);
  if (eps) { const left = Object.entries(eps).filter(([s]) => !done.has(+s)).reduce((t, [, n]) => t + (+n || 0), 0); if (left) return left * ep; }
  return ep * 8 * Math.max(1, (+d.seasons || 1) - done.size);                 // a typical season, if TMDB didn't list episodes
}
const bossHM = m => { m = Math.max(0, Math.round(m)); return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`; };
function bossState() {
  const hp = towatch.reduce((t, i) => t + bossMins(i), 0), titles = new Map(towatch.map(i => [twKey(i), { t: i.title, m: bossMins(i) }]));
  let prev = null; try { prev = JSON.parse(localStorage.getItem(BOSS_KEY) || "null"); } catch {}
  const max = Math.max(hp, prev && prev.max || 0);
  return { hp, max, n: towatch.length, titles, prev };
}
function bossSave(st) { try { localStorage.setItem(BOSS_KEY, JSON.stringify({ hp: st.hp, max: st.hp > 0 ? st.max : 0, keys: [...st.titles.keys()].slice(0, 2000) })); } catch {} }
function openBoss() {
  const st = bossState(), ar = bossDlg.querySelector(".bf-arena");
  const prevKeys = new Set(st.prev ? st.prev.keys || [] : []), first = !st.prev;
  // What changed since last time: titles that left the list hit the boss (logged it or took it off), new ones healed it
  const gone = first ? [] : [...prevKeys].filter(k => !st.titles.has(k)), added = first ? [] : [...st.titles.keys()].filter(k => !prevKeys.has(k));
  const goneNames = gone.map(k => { const n = k.split("|")[0], m = [...movies, ...seasons].find(x => normTitle(x.title) === n); return m ? m.title : null; }).filter(Boolean);
  const startHp = first ? st.hp : Math.max(st.hp, +st.prev.hp || st.hp);
  const pct = h => Math.max(0, Math.min(100, h / (st.max || 1) * 100));
  const phase = st.hp <= 0 ? "dead" : st.hp / st.max < .5 ? "angry" : st.prev && st.hp > st.prev.hp ? "power" : "calm";
  ar.className = `bf-arena ${phase}`;
  bossDlg.querySelector(".bf-name").textContent = `THE BACKLOG · LV ${st.n}`;
  const bar = bossDlg.querySelector(".bf-hp i"), ghost = bossDlg.querySelector(".bf-hp b"), hpt = bossDlg.querySelector(".bf-hpt");
  bar.style.transition = ghost.style.transition = "none"; bar.style.width = ghost.style.width = pct(startHp) + "%"; hpt.textContent = `${bossHM(startHp)} / ${bossHM(st.max)}`;
  const log = bossDlg.querySelector(".bf-log"), lines = [];
  if (first) lines.push(`A wild BACKLOG appears! ${plural(st.n, "title")}, ${bossHM(st.hp)} to watch.`);
  else {
    if (goneNames.length) lines.push(goneNames.length === 1 ? `You watched ${goneNames[0]}! It's super effective!` : `You watched ${goneNames.length} titles! A critical hit!`);
    else if (gone.length) lines.push(`${plural(gone.length, "title")} left the list. The BACKLOG staggers!`);
    if (added.length) lines.push(`The BACKLOG ate ${plural(added.length, "new title")} and grew stronger!`);
    if (!gone.length && !added.length) lines.push(`The BACKLOG glares at you. ${bossHM(st.hp)} to go.`);
  }
  if (phase === "angry" && st.hp > 0) lines.push("It's getting desperate! Below half HP!");
  if (phase === "dead") lines.push("THE BACKLOG has been defeated! 🏆");
  log.textContent = lines[0] || "";
  bossDlg.showModal();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    bar.style.transition = "width .7s ease-out"; ghost.style.transition = "width 1.3s .5s ease-out";
    bar.style.width = ghost.style.width = pct(st.hp) + "%";
    const dmg = startHp - st.hp;
    if (dmg > 0) {
      const b = ar.querySelector(".bf-boss"), d = ar.querySelector(".bf-dmg");
      b.classList.remove("hit"); void b.offsetWidth; b.classList.add("hit");
      d.textContent = `-${bossHM(dmg)}`; d.classList.remove("go"); void d.offsetWidth; d.classList.add("go");
    }
    let n = startHp; const steps = 24, inc = (st.hp - startHp) / steps; let k = 0;
    const iv = setInterval(() => { n += inc; hpt.textContent = `${bossHM(++k >= steps ? st.hp : n)} / ${bossHM(st.max)}`; if (k >= steps) clearInterval(iv); }, 30);
    lines.slice(1).forEach((l, j) => setTimeout(() => { if (bossDlg.open) log.textContent = l; }, 1800 * (j + 1)));
  }));
  bossDlg.querySelector(".bf-stats").innerHTML = `<span>${plural(st.n, "title")}</span><span>${bossHM(st.hp)} left</span><span>biggest: ${esc((towatch.slice().sort((a, b) => bossMins(b) - bossMins(a))[0] || {}).title || "—")}</span>`;
  bossSave(st);
}
bossDlg.querySelector(".bf-x").onclick = () => bossDlg.close();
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
