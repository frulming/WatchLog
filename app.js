// WatchLog: the page's code (loaded by index.html as app.js). Upload it together with index.html.
// Rarely used features live in extras.js and load on first use.
// ---------- Config ----------
const REPO_OVERRIDE = "";      // e.g. "frulming/WatchLog" if the Add button can't find your repo
const LEGACY_YEAR = 2026;      // movies logged before dates were tracked count toward this year

// ---------- Extras: rarely used features live in extras.js and load the first time you open one ----------
// (This or that, the trailer feed, Channel surf, Import watch history, Letterboxd import/export.)
// It's a plain script, so once it loads its functions replace the stand-ins below.
const EXTRAS_V = "5";
let extrasP = null, extrasFails = 0;
function needExtras() {
  return extrasP || (extrasP = new Promise((ok, no) => {
    // After a failed try, ask for a fresh copy (a "not found" from just before an upload can be cached for minutes).
    const sc = document.createElement("script"); sc.src = `extras.js?v=${EXTRAS_V}${extrasFails ? `&r=${Date.now()}` : ""}`;
    sc.onload = ok; sc.onerror = () => { extrasP = null; extrasFails++; sc.remove(); no(new Error("extras.js")); };
    document.head.append(sc);
  }));
}
function lazyExtra(name) {
  const stand = function (...a) {
    const run = () => { const f = window[name]; if (f && f !== stand) return f(...a); };
    return needExtras().then(run, () => needExtras().then(run))          // one quick retry with a fresh copy
      .catch(() => alertBox("Couldn't load that feature. Check your connection and try again."));
  };
  return stand;
}
var startDuel = lazyExtra("startDuel"),
  openFeed = lazyExtra("openFeed"), openImport = lazyExtra("openImport"), openLetterboxd = lazyExtra("openLetterboxd"),
  openSurf = lazyExtra("openSurf");
// ---------- Small helpers ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = n => n.toLocaleString();
const plural = (n, w) => `${fmt(n)} ${w}${n === 1 ? "" : "s"}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const pad = n => String(n).padStart(2, "0");
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
function parseISO(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((s || "").trim());
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
const fmtDate = (d, withYear) => d ? `${MONTHS[d.getMonth()]} ${d.getDate()}${withYear ? ", " + d.getFullYear() : ""}` : "";
const daysBetween = (a, b) => Math.round((b - a) / 86400000) + 1;
function countBy(items, key) {
  const m = new Map();
  for (const it of items) {
    const k = key(it); if (k === null || k === undefined) continue;
    for (const v of Array.isArray(k) ? k : [k]) m.set(v, (m.get(v) || 0) + 1);   // e.g. a movie counts once per genre
  }
  return m;
}

// ---------- CSV ----------
function parseCSV(text) {
  const rows = []; let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim() !== ""));
}
function table(text) {
  const [hdr = [], ...body] = parseCSV(text.replace(/^﻿/, ""));
  const ix = {}; hdr.forEach((h, i) => ix[h.trim().toLowerCase()] = i);
  return body.map(r => name => ix[name] === undefined ? "" : (r[ix[name]] || "").trim());
}
const normStatus = s => { s = (s || "").replace(/\s+/g, " ").trim(); return !s ? "New" : s === "New ?" ? "Unsure" : s; };
const posterOk = p => /^https:\/\//.test(p || "");

function toMovies(text) {
  return table(text).map((get, row) => {
    const year = parseInt(get("year"), 10), date = parseISO(get("date watched"));
    return {
      kind: "movie", title: get("movie name"), year, decade: Number.isFinite(year) ? Math.floor(year / 10) * 10 : null,
      rating: parseFloat(get("rating")), country: get("country of origin"), status: normStatus(get("notes")),
      imdb: get("imdb id"), poster: get("poster"), date,
      genres: get("genre").split(";").map(x => x.trim()).filter(x => x && x !== "-"), directors: get("director").split(";").map(x => x.trim()).filter(x => x && x !== "-"),
      actors: get("actors").split(";").map(x => x.trim()).filter(x => x && x !== "-"), runtime: parseInt(get("runtime"), 10) || null, imdbRating: parseFloat(get("imdb rating")),
      countYear: date ? date.getFullYear() : LEGACY_YEAR,
      state: get("state") === "Watching" ? "Watching" : "", start: parseISO(get("start date")), note: get("my notes"), on: get("watched on"),
      row, orig: { "Movie Name": get("movie name"), "Year": get("year"), "Rating": get("rating"), "Notes": get("notes"), "Date Watched": get("date watched") },
    };
  });
}
// Fold "Shudder Amazon Channel", "Shudder Apple TV channel", etc. into "Shudder" (same rules as watchlog.py).
const SERVICE_ALIASES = {
  "amc plus": "AMC+", "amc+": "AMC+", "mgm plus": "MGM+", "mgm+": "MGM+",
  "paramount plus": "Paramount+", "paramount+": "Paramount+", "paramount plus essential": "Paramount+",
  "paramount plus premium": "Paramount+", "paramount plus with showtime": "Paramount+", "paramount+ with showtime": "Paramount+",
  "disney plus": "Disney+", "apple tv plus": "Apple TV+", "apple tv+": "Apple TV+",
  "max": "HBO Max", "hbo max": "HBO Max", "netflix basic with ads": "Netflix", "netflix standard with ads": "Netflix",
  "amazon prime video with ads": "Amazon Prime Video", "peacock premium": "Peacock", "peacock premium plus": "Peacock",
  "shout! factory": "Shout! Factory TV", "fubotv": "fuboTV", "tubi tv": "Tubi",
  "prime video": "Amazon Prime Video", "amazon prime": "Amazon Prime Video", "amazon video": "Amazon Prime Video", "prime": "Amazon Prime Video",
  "hbo": "HBO Max", "disney": "Disney+", "paramount": "Paramount+", "apple tv": "Apple TV+", "peacock tv": "Peacock",
  "the criterion channel": "Criterion Channel", "roku channel": "The Roku Channel",
};
const canonCache = new Map();   // the same few dozen service names come through thousands of times per render
function canonService(name) {
  const hit = canonCache.get(name); if (hit !== undefined) return hit;
  const out = canonService0(name); if (canonCache.size < 5000) canonCache.set(name, out); return out;
}
function canonService0(name) {
  let n = String(name).replace(/\s+/g, " ").trim()
    .replace(/\s+(amazon channel|apple tv channel|roku premium channel)$/i, "")
    .replace(/\s+(standard |basic )?with ads$/i, "");
  return SERVICE_ALIASES[n.toLowerCase()] || n;
}
function toToWatch(text) {
  return table(text).map((get, row) => ({
    kind: "towatch", title: get("title"), type: get("type") === "TV" ? "TV" : "Movie", year: get("year"), notes: get("notes"),
    added: parseISO(get("added")), imdb: get("imdb id"), tmdb: get("tmdb id"), poster: get("poster"), link: get("watch link"),
    streaming: [...new Set(get("streaming").split(";").map(x => canonService(x)).filter(Boolean))], checked: parseISO(get("checked")),
    runtime: parseInt(get("runtime"), 10) || null, next: /next up/i.test(get("priority")),
    newOn: get("new on").split(";").map(x => canonService(x)).filter(Boolean), newSince: parseISO(get("new since")),
    seenSeasons: [...new Set(get("seen seasons").split(/[\s,;]+/).filter(t => /^\d+$/.test(t)).map(Number).filter(n => n > 0 && n < 100))].sort((a, b) => a - b),
    skipSeasons: [...new Set(get("seen seasons").split(/[\s,;]+/).filter(t => /^x\d+$/i.test(t)).map(t => +t.slice(1)).filter(n => n > 0 && n < 100))].sort((a, b) => a - b),
    row, orig: { "Title": get("title"), "Type": get("type"), "Year": get("year") },
  }));
}
function toSeasons(text) {
  return table(text).map((get, row) => {
    const start = parseISO(get("start date")), finish = parseISO(get("finish date")), state = get("state") || "Watching";
    return {
      kind: "season", title: get("show"), season: parseInt(get("season"), 10) || 1, start, finish, date: finish, state,
      rating: parseFloat(get("rating")), country: get("country of origin"), status: normStatus(get("notes")),
      aired: get("years aired"), imdb: get("imdb id"), poster: get("poster"), note: get("my notes"), on: get("watched on"),
      genres: get("genre").split(";").map(x => x.trim()).filter(x => x && x !== "-"), imdbRating: parseFloat(get("imdb rating")),
      days: start && finish ? daysBetween(start, finish) : null,
      countYear: state !== "Watching" && finish ? finish.getFullYear() : null,
      row, orig: { "Show": get("show"), "Season": get("season"), "Start Date": get("start date"), "Finish Date": get("finish date"), "State": get("state") },
    };
  });
}

// ---------- State ----------
let collectionsData = {};
let theaterData = {}, theaterShows = {};   // theaters.json "shows": To Watch shows whose series or next season premieres soon
let leavingData = {}, leavingItems = [], arrivingSoon = [];   // data/leaving.json: leaving / arriving on your services          // data/theaters.json: To Watch movies in (or coming to) US theaters      // data/collections.json: every film in a collection (Bond, Fast & Furious…)
let movies = [], moviesWatching = [], seasons = [], towatch = [], suggestions = [], settings = { services: [] }, details = {}, jellyfin = {}, arrivals = [], lastText = "";
const handledSuggestions = new Set();   // added or dismissed on this page, hidden until the data catches up
// Jellyfin: data/jellyfin.json (uploaded weekly by the Mac) lists which of YOUR titles are on the server.
// It's treated as one of your services. The server address is kept in this browser only, never in the repo.
const JF = "Jellyfin";
let jfHasK = null, jfHasV = false;   // cached per jellyfin.json load (Object.keys on thousands of items each call was slow)
const hasJellyfin = () => { const it = jellyfin.items; if (it !== jfHasK) { jfHasK = it; jfHasV = !!(it && Object.keys(it).length); } return jfHasV; };
const jfKey = i => /^tt\d+$/.test(i.imdb || "") ? i.imdb : `t:${(i.title || "").toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]/g, "")}:${i.year || ""}`;
function addJellyfin(i) {
  const hit = (jellyfin.items || {})[jfKey(i)];
  i.jf = hit ? hit.id : "";
  i.streaming = i.streaming.filter(sv => sv !== JF);
  if (i.jf) i.streaming.unshift(JF);
}
// Cached until Settings' service list or the Jellyfin data changes. Callers only read it (never add to it).
let mySvcArr = null, mySvcLen = -1, mySvcJf = null, mySvcSet = new Set();   // services are only ever replaced as a whole list
const myServices = () => {
  const a = settings.services || [], jf = hasJellyfin();
  if (a !== mySvcArr || a.length !== mySvcLen || jf !== mySvcJf) { mySvcArr = a; mySvcLen = a.length; mySvcJf = jf; mySvcSet = new Set([...(settings.services || []).map(s => canonService(s).toLowerCase()), ...(hasJellyfin() ? ["jellyfin"] : [])]); }
  return mySvcSet;
};
// One service badge. Jellyfin opens the title on the server; everything else goes to JustWatch.
function svcBadge(i, sv, cls = "", extra = "", linkOk = true) {
  if (sv === JF && i.jf && linkOk) return `<a class="svc${cls} jf" href="#" data-jf="${esc(i.jf)}" title="Open in Jellyfin (home Wi-Fi only)">▶ ${esc(sv)}${extra}</a>`;
  if (sv === JF) return `<span class="svc${cls} jf">▶ ${esc(sv)}${extra}</span>`;
  return i.link && linkOk ? `<a class="svc${cls}" href="${esc(i.link)}" target="_blank" rel="noopener" title="Where to watch (JustWatch)">${esc(sv)}${extra}</a>`
    : `<span class="svc${cls}">${esc(sv)}${extra}</span>`;
}
document.addEventListener("click", e => {
  const a = e.target.closest("[data-jf]"); if (!a) return;
  e.preventDefault();
  let base = "";
  try { base = localStorage.getItem("watchlog-jellyfin-url") || ""; } catch {}
  if (!base) {
    base = (prompt("What's the Jellyfin address you use at home? (for example https://jf.example.com)\nIt's saved in this browser only.") || "").trim();
    if (!base) return;
    if (!/^https?:\/\//.test(base)) base = "https://" + base;
    base = base.replace(/\/+$/, "").replace(/\/web.*$/, "");
    try { localStorage.setItem("watchlog-jellyfin-url", base); } catch {}
  }
  window.open(`${base}/web/#/details?id=${encodeURIComponent(a.dataset.jf)}`, "_blank", "noopener");
});
const NEW_DAYS = 7;
let openListId = null;   // the list open on the Lists tab
// No "All" tab any more (Overview covers it): Movies opens first. "all" is still a list view for Breakdown's "Show in list".
const state = { year: new Date().getFullYear(), view: "movies", chartScope: "all" };
const LIST_VIEWS = ["all", "movies", "tv"];
// The data a tab is about: a list tab's own type, or the Overview breakdown's All/Movies/TV switch.
const curScope = () => LIST_VIEWS.includes(state.view) ? state.view : state.chartScope;
const filters = { all: new Map(), movies: new Map(), tv: new Map() };
const sortState = { all: {}, movies: {}, tv: {} };
let ovOpenFromUrl = "";
try {
  const h = new URLSearchParams(location.hash.slice(1));
  if ([...LIST_VIEWS, "overview", "towatch", "suggested", "newweek", "leaving", "lists"].includes(h.get("view"))) state.view = h.get("view");
  if (h.get("list")) openListId = h.get("list");
  if (h.get("ov")) ovOpenFromUrl = h.get("ov");
  if (h.get("view") === "breakdown") state.view = "overview";      // old links: Breakdown now lives inside Overview
  if (h.get("view") === "all") state.view = "movies";              // old links: the All tab is gone
  if (LIST_VIEWS.includes(h.get("scope"))) state.chartScope = h.get("scope");
  if (+h.get("year")) state.year = +h.get("year");
} catch {}

// ---------- Dimensions (what a chart counts by) ----------
const DIMS = {
  type:    { name: "Type",    get: i => i.kind === "movie" ? "Movie" : "TV season", order: ["Movie", "TV season"] },
  status:  { name: "Status",  get: i => i.status, order: ["New", "Unsure", "Rewatch"] },
  outcome: { name: "Outcome", get: i => i.state, order: ["Finished", "Dropped"] },
  decade:  { name: "Decade",  get: i => i.decade, label: v => `${v}s`, sort: (a, b) => a - b },
  // In half-star steps (a 7.3 counts as 3.5★), so the Ratings chart has one column per half star.
  rating:  { name: "Rating",  get: i => Number.isFinite(i.rating) ? Math.round(i.rating) : null, label: v => `${v / 2}★`, sort: (a, b) => b - a },
  country: { name: "Country", get: i => i.country || "Not set yet", byCount: true, last: "Not set yet" },
  month:   { name: "Month",   get: i => i.date ? i.date.getMonth() : null, label: v => MONTHS[v], fill: () => monthsFor(state.year) },
  genre:    { name: "Genre",    get: i => i.genres && i.genres.length ? i.genres : null, byCount: true },
  director: { name: "Director", get: i => i.directors && i.directors.length ? i.directors : null, byCount: true, limit: 12, min: 2 },
  actor:    { name: "Actor",    get: i => i.actors && i.actors.length ? i.actors : null, byCount: true, limit: 12, min: 2 },
  length:   { name: "Length",   get: i => !i.runtime ? null : i.runtime < 90 ? "Under 90 min" : i.runtime < 120 ? "90–119 min" : i.runtime <= 150 ? "2–2½ hours" : "Over 2½ hours",
              order: ["Under 90 min", "90–119 min", "2–2½ hours", "Over 2½ hours"] },
  weekday: { name: "Day",     get: i => i.date ? (i.date.getDay() + 6) % 7 : null, label: v => WEEKDAYS[v], fill: () => [0, 1, 2, 3, 4, 5, 6] },
  on:      { name: "Watched on", get: i => onOf(i), byCount: true },
};
// Watched on: only what you recorded ("Watched on" in the log form); titles without it aren't counted.
function onOf(i) {
  const rec = (i.on || "").trim();
  if (!rec || /^(unsure|other)$/i.test(rec)) return null;
  return /theat|cinema/i.test(rec) ? "Theater" : canonService(rec);
}
function monthsFor(year) {
  const now = new Date(), last = year === now.getFullYear() ? now.getMonth() : 11;
  return Array.from({ length: last + 1 }, (_, i) => i);
}
const hasValue = (v, want) => Array.isArray(v) ? v.includes(want) : v === want;
const matches = view => i => [...filters[view]].every(([d, f]) => hasValue(DIMS[d].get(i), f.value));

function entriesFor(dimKey, items) {
  const d = DIMS[dimKey], counts = countBy(items, d.get);
  let values = [...counts.keys()];
  if (d.fill) values = [...new Set([...d.fill(), ...values])];
  let list = values.map(v => ({ value: v, count: counts.get(v) || 0, label: d.label ? d.label(v) : String(v) }));
  if (d.order) list.sort((a, b) => (d.order.indexOf(a.value) + 1 || 99) - (d.order.indexOf(b.value) + 1 || 99));
  else if (d.byCount) list.sort((a, b) => (a.value === d.last) - (b.value === d.last) || b.count - a.count || a.label.localeCompare(b.label));
  else list.sort((a, b) => (d.sort || ((x, y) => x - y))(a.value, b.value));
  if (d.limit) list = list.filter(e => e.count >= (d.min || 1)).slice(0, d.limit);
  return list;
}

// ---------- Views ----------
const VIEWS = {
  all: {
    title: "Everything",
    items: () => [...movies, ...seasons].filter(i => i.countYear === state.year),
    listItems: () => [...movies.filter(i => i.countYear === state.year), ...seasons.filter(i => i.countYear === state.year && i.state === "Finished")],   // watched only
    panels: items => [
      { dim: "type", title: "Movies vs TV seasons" },
      ...(items.some(i => i.date) ? [{ dim: "month", title: "By month", note: undatedNote(items) }] : []),
      { dim: "rating", title: "Ratings", note: "Highest first" },
      ...(items.some(i => i.genres && i.genres.length) ? [{ dim: "genre", title: "Genres", note: "A title counts once for each of its genres" }] : []),
      { dim: "country", title: "Country of origin" },
      ...(items.some(onOf) ? [{ dim: "on", title: "Watched on", note: `Titles where you recorded it: ${items.filter(onOf).length} of ${items.length}` }] : []),
    ],
    cols: [
      { k: "kind", h: "Type", w: 7, v: i => i.kind === "movie" ? "Movie" : "TV", html: i => `<span class="pill">${i.kind === "movie" ? "Movie" : "TV"}</span>` },
      { k: "title", h: "Title", w: 34, v: i => i.title, html: titleCell },
      { k: "date", h: "Date", w: 10, v: i => i.state === "Watching" ? Infinity : i.date ? +i.date : 0, html: i => i.state === "Watching" ? watchingPill : i.date ? fmtDate(i.date) : "—" },
      { k: "rating", h: "Rating", num: true, w: 12, v: i => Number.isFinite(i.rating) ? i.rating : -1, html: i => starsHTML(i.rating) },
      { k: "country", h: "Country", w: 15, v: i => i.country, html: i => i.country ? `<span class="cell-clip"><button class="who" type="button" data-ctry="${esc(i.country)}" title="Everything you've watched from ${esc(i.country)}">${esc(i.country)}</button></span>` : `<span class="cell-dim">—</span>` },
      { k: "status", h: "Status", w: 9, v: i => i.status, html: i => esc(i.status) },
    ],
    search: i => [i.title, i.country, i.status, i.state, i.note || ""],
  },
  movies: {
    title: "Movies",
    items: () => movies.filter(i => i.countYear === state.year),
    panels: items => {
      const dated = items.some(i => i.date);
      return [
        { dim: "status", title: "Watch status", note: "Unsure = not sure if seen before" },
        ...(dated ? [{ dim: "month", title: "By month watched", note: undatedNote(items) }] : []),
        { dim: "decade", title: "Release decade" },
        { dim: "rating", title: "Ratings", note: "Highest first" },
        { dim: "country", title: "Country of origin" },
        ...(dated ? [{ dim: "weekday", title: "Day of the week" }] : []),
        ...(items.some(i => i.genres.length) ? [{ dim: "genre", title: "Genres", note: "A movie counts once for each of its genres" }] : []),
        ...(items.some(i => i.runtime) ? [{ dim: "length", title: "Length" }] : []),
        ...(items.some(i => i.directors.length) ? [{ dim: "director", title: "Directors", note: "Watched 2 or more of their movies" }] : []),
        ...(items.some(i => i.actors.length) ? [{ dim: "actor", title: "Actors", note: "In 2 or more movies you watched (top-billed cast)" }] : []),
        ...(items.some(onOf) ? [{ dim: "on", title: "Watched on", note: `Titles where you recorded it: ${items.filter(onOf).length} of ${items.length}` }] : []),
      ];
    },
    cols: [
      { k: "order", h: "#", num: true, w: 5, v: i => i.order, html: i => i.order },
      { k: "title", h: "Movie", w: 26, v: i => i.title, html: titleCell },
      { k: "director", h: "Director", w: 16, v: i => (i.directors || [])[0] || "~", html: i => (i.directors || []).length
        ? `<span class="cell-clip" title="${esc(i.directors.join(", "))}">${i.directors.map(d => `<button class="who" type="button" data-who="${esc(d)}" title="More by ${esc(d)}">${esc(d)}</button>`).join(", ")}</span>` : `<span class="cell-dim">—</span>` },
      { k: "year", h: "Released", num: true, w: 8, v: i => i.year || 0, html: i => i.year || "" },
      { k: "date", h: "Watched", w: 8, v: i => i.date ? +i.date : 0, html: i => i.date ? fmtDate(i.date) : "—" },
      { k: "rating", h: "Rating", num: true, w: 11, v: i => Number.isFinite(i.rating) ? i.rating : -1, html: i => starsHTML(i.rating) },
      { k: "country", h: "Country", w: 14, v: i => i.country, html: i => i.country ? `<span class="cell-clip"><button class="who" type="button" data-ctry="${esc(i.country)}" title="Everything you've watched from ${esc(i.country)}">${esc(i.country)}</button></span>` : `<span class="cell-dim">—</span>` },
      { k: "status", h: "Status", w: 9, v: i => i.status, html: i => esc(i.status) },
    ],
    search: i => [i.title, i.country, i.status, i.year, i.note || "", (i.directors || []).join(" ")],
  },
  tv: {
    title: "TV seasons",
    items: () => seasons.filter(i => i.countYear === state.year),
    // Seasons in progress at the top; dropped seasons aren't listed.
    listItems: () => seasons.filter(i => i.countYear === state.year && i.state === "Finished"),   // watching stays under Still watching
    panels: items => [
      { dim: "outcome", title: "Finished vs dropped" },
      { dim: "month", title: "By month finished" },
      { dim: "rating", title: "Season ratings", note: "Highest first" },
      { dim: "status", title: "Watch status", note: "Unsure = not sure if seen before" },
      ...(items.some(i => i.genres.length) ? [{ dim: "genre", title: "Genres" }] : []),
      { dim: "country", title: "Country of origin" },
      ...(items.some(onOf) ? [{ dim: "on", title: "Watched on", note: `Titles where you recorded it: ${items.filter(onOf).length} of ${items.length}` }] : []),
    ],
    cols: [
      { k: "title", h: "Show", w: 28, v: i => i.title, html: titleCell },
      { k: "season", h: "Season", num: true, w: 7, v: i => i.season, html: i => i.season },
      { k: "start", h: "Started", w: 9, v: i => i.start ? +i.start : 0, html: i => i.start ? fmtDate(i.start, i.start.getFullYear() !== state.year) : "—" },
      { k: "date", h: "Finished", w: 9, v: i => i.state === "Watching" ? Infinity : i.date ? +i.date : 0, html: i => i.state === "Watching" ? watchingPill : i.date ? fmtDate(i.date) : "—" },
      { k: "days", h: "Days", num: true, w: 7, v: i => i.state === "Watching" ? daySoFar(i) || 0 : i.days || 0,
        html: i => i.state === "Watching" ? (daySoFar(i) ? `<span class="dim-year">day ${daySoFar(i)}</span>` : "") : i.days || "" },
      { k: "rating", h: "Rating", num: true, w: 12, v: i => Number.isFinite(i.rating) ? i.rating : -1, html: i => starsHTML(i.rating) },
      { k: "country", h: "Country", w: 15, v: i => i.country, html: i => i.country ? `<span class="cell-clip"><button class="who" type="button" data-ctry="${esc(i.country)}" title="Everything you've watched from ${esc(i.country)}">${esc(i.country)}</button></span>` : `<span class="cell-dim">—</span>` },
      { k: "status", h: "Status", w: 9, v: i => i.status, html: i => esc(i.status) },
    ],
    search: i => [i.title, i.country, i.status, i.state, "season " + i.season, i.note || ""],
  },
};
// Seasons you're in the middle of. They belong to the current year until you finish them.
const watchingPill = `<span class="pill watching-pill">Watching</span>`;
const daySoFar = i => i.start ? daysBetween(i.start, parseISO(todayISO())) : null;
function undatedNote(items) {
  const n = items.filter(i => i.kind === "movie" && !i.date).length;
  return n ? `${plural(n, "movie")} logged before dates were tracked ${n === 1 ? "isn't" : "aren't"} shown here` : "";
}
// Every time you've logged the same movie: same IMDb ID, or the same title (and year, when both have one).
// Called a lot (every title match), so remember results.
const _nt = new Map();
const normTitle = t => { t = t || ""; let v = _nt.get(t); if (v === undefined) { v = t.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]/g, ""); if (_nt.size > 50000) _nt.clear(); _nt.set(t, v); } return v; };
function sameMovie(m, q) {
  const a = /^tt\d+$/.test(m.imdb) ? m.imdb : "", b = /^tt\d+$/.test(q.imdb || "") ? q.imdb : "";
  if (a && b) return a === b;
  return normTitle(m.title) === normTitle(q.title) && (!m.year || !q.year || String(m.year) === String(q.year));
}
const pastOf = q => movies.filter(m => !(q.kind === "movie" && m.row === q.row) && sameMovie(m, q))
  .sort((a, b) => (a.date || new Date(a.countYear, 0, 1)) - (b.date || new Date(b.countYear, 0, 1)));
function buildHistory() {}
const movieByRow = r => movies.find(m => m.row === r) || moviesWatching.find(m => m.row === r);   // kept for compatibility; lookups are done on demand
const whenSeen = m => (m.date ? `${MONTHS[m.date.getMonth()]} ${m.date.getFullYear()}` : String(m.countYear)) + (Number.isFinite(m.rating) ? ` (${m.rating})` : "");
function seenNote(i) {
  if (i.kind !== "movie") return "";
  const others = pastOf(i);
  return others.length ? `<br><small class="seen" title="Other times you logged it">↻ also ${others.map(whenSeen).map(esc).join(", ")}</small>` : "";
}
function titleCell(i) {
  const img = posterOk(i.poster)
    ? `<img class="thumb" src="${esc(i.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'thumb'}))">`
    : `<span class="thumb"></span>`;
  const open = openAttrs(i);
  const name = `<button class="tlink" type="button" ${open}>${esc(i.title)}</button>`;
  const extra = i.kind === "season" && curScope() === "all" ? ` <small>· Season ${i.season}</small>`
    : i.kind === "towatch" ? (i.year ? ` <small>(${esc(i.year)})</small>` : "") + (i.next ? `<br><span class="nextup" style="margin-left:0">★ Next up</span>` : "") : "";
  const note = i.note ? `<br><small class="lnote" title="${esc(i.note)}">📝 ${esc(i.note.length > 90 ? i.note.slice(0, 88) + "…" : i.note)}</small>` : "";
  const heart = isLiked(i) ? ` <span class="lheart" title="Liked">❤️</span>` : "";
  return `<div class="mv"><button class="pbtn" type="button" ${open} tabindex="-1" aria-hidden="true">${img}</button><span>${name}${heart}${extra}${seenNote(i)}${note}${mobileMeta(i)}</span></div>`;
}

// ---------- Stars ----------
// Ratings are stored out of 10 and shown as 5 stars with halves (8 = ★★★★, 7 = ★★★½). The exact number shows on hover.
const halves = r => Math.max(0, Math.min(10, Math.round(r)));
function starsHTML(r, cls = "") {
  if (!Number.isFinite(r)) return "";
  return `<span class="stars ${cls}" role="img" aria-label="${r} out of 10" title="${r}/10"><i style="width:${halves(r) * 10}%"></i></span>`;
}
function starsText(r) {
  if (!Number.isFinite(r)) return "";
  const h = halves(r);
  return "★".repeat(Math.floor(h / 2)) + (h % 2 ? "½" : "");
}

// One line under the title on phones, standing in for the columns that don't fit.
function mobileMeta(i) {
  const star = Number.isFinite(i.rating) ? "\u0001" : "";        // swapped for the stars after escaping
  let bits = [];
  if (i.kind === "movie") bits = [star, i.date ? `watched ${fmtDate(i.date, i.date.getFullYear() !== state.year)}` : "", i.status && i.status !== "New" ? i.status : "", i.year ? `${i.year} film` : ""];
  else if (i.kind === "season") bits = [curScope() === "all" ? "" : `Season ${i.season}`,
    i.state === "Watching" ? `Watching${daySoFar(i) ? ` · day ${daySoFar(i)}` : ""}` : `${i.state === "Dropped" ? "Dropped" : "Finished"} ${fmtDate(i.date)}`, star];
  else return "";
  return `<small class="m-meta">${bits.filter(Boolean).map(esc).join(" · ").replace("\u0001", starsHTML(i.rating))}</small>`;
}

// ---------- Tooltip ----------
const tip = $("#tooltip");
function showTip(el, html) {
  tip.innerHTML = html; tip.style.opacity = 1;
  const r = el.getBoundingClientRect();
  tip.style.left = Math.max(8, Math.min(window.innerWidth - tip.offsetWidth - 8, r.left + 8)) + "px";
  tip.style.top = Math.max(8, r.top - tip.offsetHeight - 6) + "px";
}
const hideTip = () => { tip.style.opacity = 0; };

// ---------- Discover (Suggested, New this week, Leaving soon) and the phone bottom bar ----------
const DISC_VIEWS = ["suggested", "newweek", "leaving"];
let lastDisc = (() => { try { return localStorage.getItem("watchlog-disc") || "suggested"; } catch { return "suggested"; } })();
function syncMoreTab() {          // Discover's count = the three sub-tabs' counts; red when something on To Watch leaves this week
  const on = DISC_VIEWS.includes(state.view);
  if (on && lastDisc !== state.view) { lastDisc = state.view; try { localStorage.setItem("watchlog-disc", lastDisc); } catch {} }
  $("#disc-tab").setAttribute("aria-selected", String(on));
  $("#disc-sub").hidden = !on;
  const n = ["#sg-count", "#nw-count", "#go-count"].reduce((t, id) => t + (parseInt($(id).textContent, 10) || 0), 0), urgent = $("#go-count").classList.contains("urgent");
  $("#disc-count").textContent = n ? String(n) : ""; $("#disc-count").classList.toggle("urgent", urgent);
  $("#bn-disc").textContent = n ? (n > 99 ? "99+" : String(n)) : ""; $("#bn-disc").classList.toggle("urgent", urgent);
  const ns = $("#ns-count").textContent; $("#bn-tv").textContent = ns || "";
  document.querySelectorAll("#bnav [data-bv]").forEach(b => b.setAttribute("aria-current", String(b.dataset.bv === state.view || (b.dataset.bv === "disc" && on) || (b.dataset.bv === "more" && state.view === "lists"))));
}
function goView(v) { const t = document.querySelector(`.tab[data-view="${v}"]`); if (t) t.click(); }
$("#disc-tab").onclick = () => goView(DISC_VIEWS.includes(state.view) ? state.view : lastDisc);
const bnClose = () => { $("#bn-sheet").hidden = true; document.querySelector('#bnav [data-bv="more"]').setAttribute("aria-expanded", "false"); };
document.querySelectorAll("#bnav [data-bv]").forEach(b => b.onclick = e => {
  const v = b.dataset.bv;
  if (v === "more") { e.stopPropagation(); const sh = $("#bn-sheet"); sh.hidden = !sh.hidden; b.setAttribute("aria-expanded", String(!sh.hidden)); return; }
  bnClose(); if (v === "disc") $("#disc-tab").click(); else goView(v);
  window.scrollTo({ top: 0, behavior: "smooth" });
});
document.querySelectorAll("#bn-sheet [data-bm]").forEach(b => b.onclick = () => {
  bnClose(); const v = b.dataset.bm;
  if (v === "lists") { goView("lists"); window.scrollTo({ top: 0 }); }
  else if (v === "search") { window.scrollTo({ top: 0 }); setTimeout(() => $("#gsearch").focus(), 50); }
  else openSettings();
});
document.addEventListener("click", e => { if (!e.target.closest("#bn-sheet, #bnav")) bnClose(); });
["#sg-count", "#nw-count", "#go-count", "#ns-count"].forEach(id => new MutationObserver(() => { try { syncMoreTab(); } catch {} }).observe($(id), { childList: true, characterData: true, subtree: true, attributes: true }));
// Sticky bar: once the header scrolls away, the tabs stick to the top in a slim bar with a search button.
const stuckObs = new IntersectionObserver(([en]) => document.body.classList.toggle("stuck", !en.isIntersecting), { rootMargin: "-1px 0px 0px 0px" });
stuckObs.observe(document.querySelector(".wrap > header"));
$("#stuck-search").onclick = () => { window.scrollTo({ top: 0, behavior: "smooth" }); setTimeout(() => $("#gsearch").focus(), 300); };

// ---------- Rendering ----------
function render() {
  if (state.view !== "movies" && state.view !== "tv") { $("#libbar").hidden = true; libOpen = ""; }
  try { renderMosaic(); } catch {}
  const scope = curScope(), view = VIEWS[scope], all = view.items(), items = all.filter(matches(scope));
  const isList = LIST_VIEWS.includes(state.view);
  try { history.replaceState(null, "", `#view=${state.view}&year=${state.year}${state.view === "overview" ? "&scope=" + scope : ""}${state.view === "lists" && openListId ? "&list=" + encodeURIComponent(openListId) : ""}${state.view === "overview" && ovOpen ? "&ov=" + ovOpen : ""}`); } catch {}
  document.querySelectorAll(".tab[data-view]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.view === state.view)));
  try { syncMoreTab(); } catch {}
  // Keep the chosen tab in view on narrow screens (only when the tab changes: measuring forces a layout).
  const bar = $("#viewtabs"), act = render.lastView !== state.view ? [...bar.querySelectorAll('[aria-selected="true"]')].find(t => t.offsetParent) : null;
  render.lastView = state.view;
  if (act && bar.scrollWidth > bar.clientWidth) {
    const left = act.offsetLeft - (bar.clientWidth - act.offsetWidth) / 2;
    if (act.offsetLeft < bar.scrollLeft || act.offsetLeft + act.offsetWidth > bar.scrollLeft + bar.clientWidth) bar.scrollTo({ left, behavior: "smooth" });
  }
  document.querySelectorAll(".tab[data-scope]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.scope === state.chartScope)));
  $("#summary").hidden = true;          // the header has these numbers; Continue watching has what you're watching
  $("#ov-tiles").hidden = state.view !== "overview";
  renderNewYear();
  renderHero();
  if (typeof renderHsBulk === "function") renderHsBulk();
  animateView();
  setTimeout(() => { addPosterMenus(); applyPosterSize(pzGet()); }, 0);
  renderFavs();
  renderMvm();
  $("#review").hidden = state.view !== "overview";
  $("#vsimdb").hidden = state.view !== "overview";
  $("#diary").hidden = true;                 // the diary is now the Calendar view on Movies and TV
  ["#taste", "#friends", "#awards", "#fixups", "#top10", "#hours"].forEach(id => { $(id).hidden = state.view !== "overview"; });
  if (state.view !== libView) { libView = state.view; libOpen = ""; ["unrated", "seenit"].forEach(k => { if (!ovOpen || ovOpen !== k) secOpen[k] = false; }); }
  if (state.view === "overview") renderLibBar(); else ["#unrated", "#seenit"].forEach(id => { if (state.view !== "movies" && state.view !== "tv") $(id).hidden = true; });
  renderJfQueue();
  $("#charts").hidden = state.view !== "overview";
  $("#listcard").hidden = !isList;
  $("#towatch").hidden = state.view !== "towatch";
  $("#suggested").hidden = state.view !== "suggested";
  $("#newweek").hidden = state.view !== "newweek";
  $("#leaving").hidden = state.view !== "leaving";
  $("#lists").hidden = state.view !== "lists";
  $("#wall").hidden = state.view !== "overview";
  $("#year").hidden = ["towatch", "suggested", "newweek", "leaving", "lists"].includes(state.view);     // these lists aren't tied to a year
  renderSuggestCount(); renderNewSeasons(); renderLeavingCount();
  if (state.view === "lists") { renderLists(); return; }
  if (state.view === "towatch") { renderToWatch(); return; }
  if (state.view === "suggested") { renderSuggestions(); return; }
  if (state.view === "newweek") { renderNew(); return; }
  if (state.view === "leaving") { renderLeaving(); return; }
  renderYears();

  if (state.view === "overview" && ovOpenFromUrl) { const k = ovOpenFromUrl; ovOpenFromUrl = ""; if (OV_TILES.some(t => t.k === k)) ovSetOpen(k, true); }
  if (state.view === "movies" || state.view === "tv") { renderUnrated(); renderHidSecs(); }
  if (state.view === "overview") { renderReview(); renderVs(); renderTaste(); renderTop10(); renderHours(); renderAwards(); renderFixups(); renderUnrated(); renderHidSecs(); renderFriends(); renderWall(); renderOvTiles(); }
  if (state.view === "overview" && ovOpen === "charts") {        // Breakdown charts: only built while that tile is open
    const panels = $("#panels");
    if (!all.length) {
      panels.innerHTML = `<div class="empty">Nothing ${scope === "tv" ? "finished" : "logged"} for ${state.year} yet.${slug ? " Click the tape at the top right to log something." : ""}</div>`;
    } else {
      panels.innerHTML = "";
      for (const p of view.panels(all)) {
        const el = document.createElement("div"); el.className = "chart"; panels.appendChild(el);
        el._panel = p; el._items = all;
        renderPanel(el, p, all);
      }
    }
  }
  renderTmBar(isList ? (view.listItems ? view.listItems() : all) : []);
  if (isList) {
    const listAll0 = view.listItems ? view.listItems() : all;
    const listAll = tmCut && (state.view === "movies" || state.view === "tv") ? listAll0.filter(i => i.date && i.date <= tmCut) : listAll0;   // time machine
    renderList(view, listAll, listAll.filter(matches(scope)));
  }
}

// ---------- Overview tiles ----------
// Each section shows as a tile (title, key number, a small preview); click one and the full section opens right
// under its row. One open at a time, all closed on a new visit; the URL keeps the open one (refresh / back).
const OV_TILES = [
  { k: "review", el: "#review", g: "year", t: "Year in review" }, { k: "top10", el: "#top10", g: "year", t: "Top 10" },
  { k: "hours", el: "#hours", g: "year", t: "Hours watched" }, { k: "imdb", el: "#vsimdb", g: "year", t: "You vs. IMDb" },
  { k: "taste", el: "#taste", g: "year", t: "Taste over time" }, { k: "charts", el: "#charts", g: "year", t: "Breakdown" },
  { k: "wall", el: "#wall", g: "year", t: "Poster wall" }, { k: "friends", el: "#friends", g: "year", t: "Friends" },
  { k: "fixups", el: "#fixups", g: "todo", t: "Fix-ups" }, { k: "unrated", el: "#unrated", g: "todo", t: "Unrated" },
  { k: "awards", el: "#awards", g: "todo", t: "Awards season" },
  { k: "seenit", el: "#seenit", g: "lists", t: "Seen it" },
];
const OV_GROUPS = [["year", y => `Your ${y}`], ["todo", () => "To do"], ["lists", () => "Your lists"]];
let ovOpen = "";
const ovInfo = {};            // last title / summary each section showed while closed
function ovSetOpen(k, quiet) {
  const prev = ovOpen;
  for (const tl of OV_TILES) {
    const on = tl.k === k;
    if (tl.k === "charts" || tl.k === "wall") $(tl.el).classList.toggle("collapsed", !on);
    else { secOpen[tl.k] = on; on ? SEC_FLAT.add(tl.k) : SEC_FLAT.delete(tl.k); }
  }
  ovOpen = k;
  if (prev !== k && !quiet) render();
}
function ovTileHTML(tl, info) {
  const sum = info.sum || "", y = state.year;
  let big = "", sub = sum, extra = "", pill = "";
  const m = sum.match(/^(.*?)(\+?\d[\d,]*(?:\.\d+)?★?)(.*)$/);
  if (tl.g === "todo" && tl.k !== "awards") { const n = sum.match(/^([\d,]+)/); if (n) { pill = n[1]; sub = sum.slice(n[1].length).trim(); } }
  else if (tl.k === "awards") {
    const a = sum.match(/seen (\d+) of (\d+)/);
    if (a) extra = `<div class="ov-prog"><i style="width:${(+a[1] / +a[2] * 100).toFixed(0)}%"></i></div>`;
  } else if (tl.k === "top10") {
    const ps = (() => { try { return topPool("movies", y).filter(i => posterOk(i.poster)).slice(0, 5).map(i => i.poster); } catch { return []; } })();
    if (ps.length) extra = `<div class="ov-minis">${ps.map(p => `<img src="${esc(tmdbSize(p, "w92"))}" alt="" loading="lazy" referrerpolicy="no-referrer">`).join("")}</div>`;
  } else if (m && !/^(nothing|no )/i.test(sum)) { big = m[2]; sub = (m[1] + m[3]).replace(/\s+/g, " ").trim(); }
  if (tl.k === "hours") {
    const h = hoursFor(y), last = y === new Date().getFullYear() ? new Date().getMonth() : 11, ms = h.months.slice(0, last + 1).map(x => x.m + x.s), mx = Math.max(1, ...ms);
    if (ms.some(Boolean)) extra = `<div class="ov-spark">${ms.map(v => `<i style="height:${Math.max(6, v / mx * 100).toFixed(0)}%"></i>`).join("")}</div>`;
  } else if (tl.k === "charts") {
    const b = Array(11).fill(0); movies.filter(i => i.countYear === y && Number.isFinite(i.rating)).forEach(i => b[Math.round(i.rating)]++);
    const lo = b.findIndex(Boolean), hi = 10 - [...b].reverse().findIndex(Boolean), mx = Math.max(1, ...b);
    if (lo >= 0) extra = `<div class="ov-spark">${b.slice(lo, hi + 1).map(v => `<i style="height:${Math.max(6, v / mx * 100).toFixed(0)}%"></i>`).join("")}</div>`;
  }
  return `<button class="ov-t${ovOpen === tl.k ? " on" : ""}" type="button" data-ov="${tl.k}" aria-expanded="${ovOpen === tl.k}">
      <h4><span>${esc(info.title || tl.t)}</span>${pill ? `<span class="ov-pill">${esc(pill)}</span>` : ""}</h4>
      <div>${big ? `<div class="ov-big">${esc(big)}</div>` : ""}${extra}${sub ? `<div class="ov-sub">${esc(sub.charAt(0).toUpperCase() + sub.slice(1))}</div>` : ""}</div></button>`;
}
function renderOvTiles() {
  const box = $("#ov-tiles"), hold = $("#ov-hold");
  // Read each section's title and summary from its (closed) header, then keep it out of sight.
  for (const tl of OV_TILES) {
    const el = $(tl.el);
    if (!el) continue;
    if (tl.k === ovOpen && !ovInfo[tl.k]) ovInfo[tl.k] = { title: tl.t, sum: "", has: true };   // opened from a link
    if (tl.k !== ovOpen) {
      const h = el.querySelector("h2"), sm = el.querySelector(".still-sum");
      ovInfo[tl.k] = { title: h ? h.textContent.trim() : tl.t, sum: sm ? sm.textContent.trim() : "", has: !el.hidden || tl.k === "charts" };
      if (tl.k === "wall") ovInfo.wall.has = movies.some(m => m.countYear === state.year) || seasons.some(s => s.countYear === state.year);
    }
    if (el.parentElement !== hold) hold.appendChild(el);          // (the open one goes back under its tile below)
  }
  if (ovInfo.charts) ovInfo.charts.sum = "ratings, genres, countries, people";
  box.innerHTML = OV_GROUPS.map(([g, name]) => {
    const tiles = OV_TILES.filter(tl => tl.g === g && ovInfo[tl.k] && (ovInfo[tl.k].has || tl.k === ovOpen));
    if (!tiles.length) return "";
    return `<h3 class="ov-g">${esc(name(state.year))}</h3><div class="ov-grid" data-ovg="${g}">${tiles.map(tl => ovTileHTML(tl, ovInfo[tl.k])).join("")}</div>`;
  }).join("") || `<p class="tiny">Nothing here for ${state.year} yet.</p>`;
  box.querySelectorAll("[data-ov]").forEach(b => b.onclick = () => ovSetOpen(ovOpen === b.dataset.ov ? "" : b.dataset.ov));
  placeOv();
  for (const t of OV_TILES) if (t.k !== ovOpen) { const el = $(t.el); el && el.classList.remove("ov-open"); }
}
// The open section goes under its tile's row (moved again if the window gets narrower or wider).
function placeOv() {
  const tl = OV_TILES.find(t => t.k === ovOpen), tile = tl && $("#ov-tiles").querySelector(`[data-ov="${ovOpen}"]`);
  if (!tile) return;
  const el = $(tl.el); el.hidden = false; el.classList.add("ov-open");
  if (el.parentElement === tile.parentElement) tile.parentElement.appendChild(el);       // out of the way while measuring rows
  let last = tile;
  for (let n = tile.nextElementSibling; n && n.classList.contains("ov-t") && n.offsetTop === tile.offsetTop; n = n.nextElementSibling) last = n;
  if (last.nextElementSibling !== el) last.after(el);
}
let ovW = innerWidth;
addEventListener("resize", () => { if (Math.abs(innerWidth - ovW) < 40) return; ovW = innerWidth; if (state.view === "overview" && ovOpen) placeOv(); });

// ---------- Year in review ----------
function topOf(items, get, min = 1) {
  const c = countBy(items, get);
  const best = [...c].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0];
  return best && best[1] >= min ? best : null;
}
function renderReview() {
  const el = $("#review"), y = state.year, now = new Date();
  const sc = rvScope;
  const ms = sc === "tv" ? [] : movies.filter(i => i.countYear === y), done = sc === "movies" ? [] : seasons.filter(i => i.countYear === y && i.state === "Finished");
  const all = [...ms, ...done];
  const soFar = y === now.getFullYear() && now.getMonth() < 11 ? " so far" : "";
  const tabs = `<div class="tabs mini" role="tablist" aria-label="Year in review for">${[["all", "All"], ["movies", "Movies"], ["tv", "TV Shows"]]
    .map(([k, n]) => `<button class="tab" role="tab" data-rv="${k}" aria-selected="${sc === k}">${n}</button>`).join("")}</div>`;
  const sumTxt = [ms.length ? plural(ms.length, "movie") : "", done.length ? plural(done.length, "TV season") : ""].filter(Boolean).join(" · ") || "nothing yet";
  const head = secHead("review", `${y} in review${soFar}`, sumTxt)
    + (secOpen.review ? `<div class="card-head sec-sub"><p class="note">${sc === "movies" ? `Movies you watched in ${y}.` : sc === "tv" ? `TV seasons you finished in ${y}.` : `Movies you watched in ${y} and TV seasons you finished.`}</p><div class="rv-subacts">${tabs}${all.length ? `<button class="btn primary" type="button" id="rv-play" title="Your year as a tap-through slideshow">▶ Play your ${y}</button><button class="btn ghost" type="button" id="rv-share" title="Make an image of your year to share">📤 Share</button>` : ""}</div></div>` : "");
  const wire = () => { el.querySelectorAll("[data-rv]").forEach(b => b.onclick = () => { rvScope = b.dataset.rv; renderReview(); }); wireSec(el, "review", renderReview);
    const sb = el.querySelector("#rv-share"); if (sb) sb.onclick = openShare;
    const pb = el.querySelector("#rv-play"); if (pb) pb.onclick = () => openStory(y); };
  if (!secOpen.review) { el.innerHTML = head; wire(); return; }
  if (!all.length) {
    el.innerHTML = head + `<div class="empty">${sc === "tv" ? `No TV seasons finished in ${y} yet. A season counts once you finish it.` : sc === "movies" ? `No movies watched in ${y} yet.` : `Nothing logged for ${y} yet.`}</div>`;
    wire(); return;
  }
  const mins = ms.reduce((t, i) => t + (i.runtime || 0), 0), noRt = ms.filter(i => !i.runtime).length;
  const rewatches = ms.filter(i => i.status === "Rewatch").length;
  const countries = new Set(all.map(i => i.country).filter(Boolean)).size;
  const seasonRewatches = done.filter(i => i.status === "Rewatch").length;
  const timedAll = done.filter(i => i.days);
  const tvMins = done.reduce((t, i) => t + (seasonMins(i) || 0), 0), tvNo = done.filter(i => !seasonMins(i)).length;
  const tiles = sc === "tv" ? [
    [fmt(done.length), done.length === 1 ? "TV season finished" : "TV seasons finished"],
    [tvMins ? fmt(Math.round(tvMins / 60)) : "–", "hours of TV" + (tvMins && tvNo ? ` (${tvNo} without episode info)` : "")],
    [timedAll.length ? fmt(Math.round(timedAll.reduce((t, i) => t + i.days, 0) / timedAll.length)) : "–", "days per season, on average"],
    [`${Math.round(100 * (done.length - seasonRewatches) / done.length)}%`, `new to you (${plural(seasonRewatches, "rewatch").replace(/hs$/, "hes")})`],
  ] : [
    [fmt(ms.length) + (done.length ? ` + ${fmt(done.length)}` : ""), done.length ? "movies + TV seasons" : "movies"],
    sc === "all" && tvMins ? [fmt(Math.round((mins + tvMins) / 60)), `hours (${fmt(Math.round(mins / 60))} of movies, ${fmt(Math.round(tvMins / 60))} of TV)`]
      : [mins ? fmt(Math.round(mins / 60)) : "–", "hours of movies" + (mins && noRt ? ` (${noRt} without a runtime)` : "")],
    [ms.length ? `${Math.round(100 * (ms.length - rewatches) / ms.length)}%` : "–", `new to you (${fmt(rewatches)} rewatches)`],
    [fmt(countries), countries === 1 ? "country" : "countries"],
  ];

  const facts = [];
  // Each highlight: [label, value text, title to open (optional), list of matching titles (optional)]
  const has = (arr, v) => (arr || []).includes(v);
  const castOf = i => i.kind === "season" ? detailOf(i).cast || [] : i.actors;
  const byRating = (p, q) => (Number.isFinite(q.rating) ? q.rating : -1) - (Number.isFinite(p.rating) ? p.rating : -1) || (q.date || 0) - (p.date || 0);
  const g = topOf(all, i => i.genres && i.genres.length ? i.genres : null);
  const unit = sc === "tv" ? "season" : sc === "movies" ? "movie" : "title";
  if (g) facts.push(["Favourite genre", `${g[0]} · ${plural(g[1], unit)}`, null, { title: `${g[0]} in ${y}`, items: all.filter(i => has(i.genres, g[0])).sort(byRating) }]);
  const d = topOf(ms, i => i.directors.length ? i.directors : null, 2);
  if (d) facts.push(["Most-watched director", `${d[0]} · ${plural(d[1], "movie")}`, null, { title: `Directed by ${d[0]}`, items: ms.filter(i => has(i.directors, d[0])).sort(byRating),
    tvNote: "TV seasons aren't tracked by director." }]);
  const a = sc === "tv" ? topOf(done, i => castOf(i).length ? [...new Set(castOf(i))] : null, 2) : topOf(ms, i => i.actors.length ? i.actors : null, 2);
  if (a) facts.push(["Most-watched actor", `${a[0]} · ${plural(a[1], sc === "tv" ? "season" : "movie")}`, null, { title: `With ${a[0]}`, items: all.filter(i => has(castOf(i), a[0])).sort(byRating) }]);
  const dec = topOf(ms, i => i.decade);
  if (dec) facts.push(["Favourite decade", `${dec[0]}s · ${plural(dec[1], "movie")}`, null, { title: `Movies from the ${dec[0]}s`, items: ms.filter(i => i.decade === dec[0]).sort(byRating),
    tvNote: "Decade is counted for movies only." }]);
  const ctry = topOf(all.filter(i => i.country && i.country !== "United States"), i => i.country);
  if (ctry) facts.push(["Top country after the US", `${ctry[0]} · ${plural(ctry[1], unit)}`, null, { title: `From ${ctry[0]}`, items: all.filter(i => i.country === ctry[0]).sort(byRating) }]);
  const mon = topOf(all.filter(i => i.date), i => i.date.getMonth());
  if (mon && mon[1] > 1) facts.push(["Busiest month", `${MONTHS[mon[0]]} · ${plural(mon[1], unit)}`, null, { title: `Watched in ${MONTHS[mon[0]]} ${y}`,
    items: all.filter(i => i.date && i.date.getMonth() === mon[0]).sort((p, q) => p.date - q.date) }]);
  const byLength = ms.filter(i => i.runtime).sort((p, q) => q.runtime - p.runtime), longest = byLength[0];
  if (longest) facts.push(["Longest movie", `${Math.floor(longest.runtime / 60)}h ${pad(longest.runtime % 60)}m`, longest, { title: `Longest movies of ${y}`, items: byLength,
    tvNote: "Runtime is tracked for movies only." }]);
  const timed = done.filter(i => i.days).sort((p, q) => p.days - q.days);
  if (timed.length) facts.push(["Fastest season", `S${timed[0].season} · ${plural(timed[0].days, "day")}`, timed[0], { title: `Seasons of ${y}, fastest first`, items: timed, tab: "tv",
    movieNote: "Watch time is tracked for TV seasons only." }]);
  if (timed.length > 1) { const t = timed[timed.length - 1]; facts.push(["Slowest season", `S${t.season} · ${plural(t.days, "day")}`, t, { title: `Seasons of ${y}, slowest first`, items: [...timed].reverse(), tab: "tv",
    movieNote: "Watch time is tracked for TV seasons only." }]); }
  hlLists = facts.map(f => f[3]);

  // Top five: highest rating among titles marked New (a rewatch or "unsure" you most likely saw in an earlier year);
  // ties go to what you added most recently (newest watch date, then latest added row).
  const added = i => (i.date ? i.date.getTime() : 0);
  const rated = all.filter(i => Number.isFinite(i.rating) && i.status === "New")
    .sort((p, q) => q.rating - p.rating || added(q) - added(p) || q.row - p.row);
  const top = rated.slice(0, 5);
  const poster = i => `<button class="pbtn" type="button" ${openAttrs(i)} tabindex="-1" aria-hidden="true">${posterOk(i.poster) ? `<img class="thumb" src="${esc(i.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>`;
  const label = i => `<button class="tlink" type="button" ${openAttrs(i)}>${esc(i.title)}</button>` + (i.kind === "season" ? ` <small>S${i.season}</small>` : "");

  const avg = rated.length ? rated.reduce((t, i) => t + i.rating, 0) / rated.length : NaN;
  const avgTxt = Number.isFinite(avg) ? `${(Math.round(avg) / 2).toFixed(1).replace(/\.0$/, "")}★` : "–";
  const hrs = m => fmt(Math.round(m / 60)) + "h";
  reviewShare = { y, sc, soFar: !!soFar, top: top.map(i => ({ kind: i.kind, title: i.title, season: i.season, rating: i.rating, poster: i.poster })),
    stats: sc === "tv" ? [[fmt(done.length), done.length === 1 ? "TV season" : "TV seasons"], [tvMins ? hrs(tvMins) : "–", "of TV"], [avgTxt, "average rating"],
        [timedAll.length ? fmt(Math.round(timedAll.reduce((t, i) => t + i.days, 0) / timedAll.length)) : "–", "days per season"]]
      : sc === "movies" ? [[fmt(ms.length), ms.length === 1 ? "movie" : "movies"], [mins ? hrs(mins) : "–", "of movies"], [avgTxt, "average rating"], [fmt(countries), countries === 1 ? "country" : "countries"]]
      : [[fmt(ms.length), ms.length === 1 ? "movie" : "movies"], [fmt(done.length), done.length === 1 ? "TV season" : "TV seasons"],
        [mins + tvMins ? hrs(mins + tvMins) : "–", "watched"], [avgTxt, "average rating"]],
    facts: facts.filter(f => !f[2]).map(f => [f[0].replace("Favourite", "Favorite"), f[1]]) };
  el.innerHTML = head + `
    <div class="rv-tiles">${tiles.map(([v, l]) => `<div class="rv-tile"><div class="value">${v}</div><div class="label">${esc(l)}</div></div>`).join("")}</div>
    <div class="rv-cols">
      <div><h3>Highlights</h3>${facts.length ? `<dl class="rv-facts">${facts.map(([k, v, i, list], n) => `<dt>${esc(k)}</dt><dd>${i ? `<button class="tlink" type="button" ${openAttrs(i)}>${esc(i.title)}</button> · ` : ""}${list
        ? `<button class="hl-link" type="button" data-hl="${n}" title="See them all">${esc(v)}</button>` : esc(v)}</dd>`).join("")}</dl>`
        : `<p class="tiny">Genres, directors and runtimes appear once the IMDb details are filled in.</p>`}</div>
      <div><h3>Your top rated <small class="tiny">new to you</small></h3><ol class="rv-top">${top.map(i => `<li>${poster(i)}<span>${label(i)}</span>${starsHTML(i.rating)}</li>`).join("")}</ol></div>
    </div>
    `;
  el.querySelectorAll("[data-hl]").forEach(b => b.onclick = () => openHighlight(hlLists[+b.dataset.hl]));
  wire();
}
let rvScope = "all";     // Year in review: All / Movies / TV Shows

// Overview sections fold up; all start closed each time the page loads.
const secOpen = { unrated: false, seenit: false, notint: false, review: false, imdb: false, wall: false, diary: false, svcrep: false, friends: false, taste: false, top10: false, hours: false, franch: false, awards: false, coming: false, directors: false, rewatch: false, fixups: false };
// Sections shown on the Lists tab are always open, with no fold-up heading (Lists has its own switch).
const SEC_FLAT = new Set(["coming", "directors", "rewatch", "svcrep"]);
function secHead(key, title, summary, id = "") {
  if (SEC_FLAT.has(key)) { secOpen[key] = true; return summary && /\d/.test(summary) ? `<p class="note ls-sum">${esc(summary.charAt(0).toUpperCase() + summary.slice(1))}.</p>` : ""; }
  return `<button class="still-toggle sec-toggle" type="button" data-sec="${key}" aria-expanded="${secOpen[key]}">
    <h2${id ? ` id="${id}"` : ""}>${esc(title)}</h2><span class="still-sum">${esc(summary)}</span><span class="chev" aria-hidden="true">▸</span></button>`;
}
function wireSec(el, key, rerender) {
  el.querySelectorAll(`[data-sec="${key}"]`).forEach(b => b.onclick = () => { secOpen[key] = !secOpen[key]; rerender(); });
}

// ---------- You vs. IMDb (Overview) ----------
let vsScope = "all";
function renderVs() {
  const el = $("#vsimdb"), y = state.year;
  const ms = vsScope === "tv" ? [] : movies.filter(i => i.countYear === y), done = vsScope === "movies" ? [] : seasons.filter(i => i.countYear === y && i.state === "Finished");
  const both = [...ms, ...done].filter(i => Number.isFinite(i.rating) && Number.isFinite(i.imdbRating));
  const avgDiff = both.length ? both.reduce((t, i) => t + (i.rating - i.imdbRating) / both.length, 0) : 0;
  const verdict = !both.length ? "nothing to compare yet" : Math.abs(avgDiff) < 0.15 ? "about the same as IMDb on average"
    : `${Math.abs(avgDiff).toFixed(1)} ${avgDiff > 0 ? "higher" : "lower"} than IMDb on average`;
  const head = secHead("imdb", "You vs. IMDb", verdict);
  if (!secOpen.imdb) { el.innerHTML = head; wireSec(el, "imdb", renderVs); return; }
  const versus = both.map(i => ({ i, diff: i.rating - i.imdbRating })).sort((p, q) => Math.abs(q.diff) - Math.abs(p.diff)).slice(0, 8);
  const poster = i => `<button class="pbtn" type="button" ${openAttrs(i)} tabindex="-1" aria-hidden="true">${posterOk(i.poster) ? `<img class="thumb" src="${esc(i.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>`;
  const label = i => `<button class="tlink" type="button" ${openAttrs(i)}>${esc(i.title)}</button>` + (i.kind === "season" ? ` <small>S${i.season}</small>` : "");
  const higher = both.filter(i => i.rating > i.imdbRating).length, lower = both.filter(i => i.rating < i.imdbRating).length;
  el.innerHTML = head + `<div class="card-head sec-sub"><p class="note">Your ratings against IMDb's for ${y}. Positive means you liked it more.</p>
      <div class="tabs mini" role="tablist" aria-label="You vs. IMDb for">${[["all", "All"], ["movies", "Movies"], ["tv", "TV Shows"]]
        .map(([k, n]) => `<button class="tab" role="tab" data-vs="${k}" aria-selected="${vsScope === k}">${n}</button>`).join("")}</div></div>
    ${both.length ? `<p class="tiny" style="margin-bottom:10px">You rated ${plural(higher, "title")} higher than IMDb and ${fmt(lower)} lower. Biggest disagreements:</p>
      <div class="rv-vs">${versus.map(({ i, diff }) => `<div class="rv-v">${poster(i)}<div><div>${label(i)}</div>
        <div class="tiny">You ${i.rating} · IMDb ${i.imdbRating.toFixed(1)} · <b class="${diff > 0 ? "up" : "down"}">${diff > 0 ? "+" : ""}${diff.toFixed(1)}</b></div></div></div>`).join("")}</div>`
      : `<div class="empty">${vsScope === "tv" ? "No finished TV seasons with an IMDb rating yet." : "Nothing rated with an IMDb rating yet."}</div>`}`;
  wireSec(el, "imdb", renderVs);
  el.querySelectorAll("[data-vs]").forEach(b => b.onclick = () => { vsScope = b.dataset.vs; renderVs(); });
}

// ---------- Your services: report and rotation plan (Overview) ----------
// Counts what you've logged with "Watched on" (from Dec 2026 on), what's on your To Watch list, what's leaving,
// and what each costs (My services → Monthly price; "Shared login" counts as $0).
const FREE_SERVICES = new Set(["tubi", "plex", "pluto tv", "the roku channel", "youtube free", "freevee", "kanopy", "hoopla", "crackle", "fawesome", "jellyfin"]);
function renderSvcReport() {
  const el = $("#svcrep"), y = state.year, prices = settings.prices || {};
  if (!el) return;                                   // lives on Lists; not on screen
  const svcs = [...(settings.services || []).map(canonService), ...(hasJellyfin() ? [JF] : [])];
  if (!svcs.length) { el.innerHTML = secHead("svcrep", "Your services", "pick your services in To Watch → My services"); wireSec(el, "svcrep", renderSvcReport); return; }
  const logged = [...movies, ...seasons.filter(s => s.state === "Finished")].filter(i => i.on && i.countYear === y);
  const firstOn = logged.reduce((m, i) => (i.date && (!m || i.date < m) ? i.date : m), null);
  const months = firstOn ? Math.max(1, (Date.now() - firstOn) / (30.4 * 86400000)) : 0;
  const cost = sv => sv === JF ? 0 : prices[sv] && !prices[sv].shared ? prices[sv].price || 0 : 0;
  const rows = svcs.map(sv => {
    const lc = sv.toLowerCase();
    const watched = logged.filter(i => i.on === sv).length;
    const tw = towatch.filter(i => i.streaming.some(x => x.toLowerCase() === lc));
    const leaving = tw.filter(i => liveLeaving().some(x => x.service === sv && sameTitle(x, i))).length;
    const shared = !!(prices[sv] && prices[sv].shared), price = cost(sv);
    const free = !!(prices[sv] && prices[sv].free) || (!(sv in prices) && FREE_SERVICES.has(lc));
    return { sv, watched, tw: tw.length, leaving, price: free ? 0 : price, shared, free, unknown: !price && !shared && !free };
  }).sort((a, b) => b.watched - a.watched || b.tw - a.tw || a.sv.localeCompare(b.sv));
  const total = rows.reduce((t, r) => t + r.price, 0), shared = rows.filter(r => r.shared).length;
  const money = n => `$${n % 1 ? n.toFixed(2) : n}`;
  const summary = [total ? `${money(Math.round(total * 100) / 100)}/mo across ${rows.filter(r => r.price).length} paid` : `${rows.length} services`,
    shared ? `${shared} shared` : "", logged.length ? `${plural(logged.length, "title")} logged with a service` : "starts counting as you log"].filter(Boolean).join(" · ");
  const head = secHead("svcrep", "Your services", summary);
  if (!secOpen.svcrep) { el.innerHTML = head; wireSec(el, "svcrep", renderSvcReport); return; }
  const maxW = Math.max(1, ...rows.map(r => r.watched));
  const verdict = r => {
    if (r.sv === JF) return `<span class="sr-pill keep">Yours</span>`;
    if (r.shared) return `<span class="sr-pill keep">Shared</span>`;
    if (r.free) return `<span class="sr-pill free">Free</span>`;
    if (r.unknown) return `<span class="sr-pill wait" title="Add its monthly price in To Watch → My services">No price</span>`;
    if (months < 1) return `<span class="sr-pill wait" title="Needs a month of logging with Watched on">Too early</span>`;
    if (!r.watched) return `<span class="sr-pill cut">Not used</span>`;
    const per = r.price * months / r.watched;
    return per > 8 ? `<span class="sr-pill low">${money(Math.round(per * 100) / 100)}/title</span>` : `<span class="sr-pill keep">Keep</span>`;
  };
  // Rotation: one paid service a month, picked for the most To Watch titles not yet covered (leaving ones count double).
  const paid = rows.filter(r => r.price > 0);
  let plan = "";
  if (paid.length >= 2) {
    const left = new Set(towatch), now = new Date(), MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const freeSet = new Set(rows.filter(r => r.free || r.shared || r.sv === JF).map(r => r.sv.toLowerCase()));
    [...left].forEach(i => { if (i.streaming.some(x => freeSet.has(x.toLowerCase()))) left.delete(i); });   // already free to you
    const picks = [];
    for (let m = 0; m < 4; m++) {
      let best = null;
      for (const r of paid) {
        const lc = r.sv.toLowerCase(), its = [...left].filter(i => i.streaming.some(x => x.toLowerCase() === lc));
        const lv = its.filter(i => liveLeaving().some(x => x.service === r.sv && sameTitle(x, i))).length;
        const score = its.length + lv;
        if (its.length && (!best || score > best.score || (score === best.score && r.price < best.r.price))) best = { r, its, lv, score };
      }
      if (!best) break;
      best.its.forEach(i => left.delete(i));
      const d = new Date(now.getFullYear(), now.getMonth() + m, 1);
      picks.push({ label: `${MON[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? " " + d.getFullYear() : ""}`, ...best });
    }
    const avg = picks.length ? picks.reduce((t, p) => t + p.r.price, 0) / picks.length : 0;
    plan = picks.length ? `<h3 class="sr-h">Rotation plan <small>· one paid service a month</small></h3>
      <div class="sr-plan">${picks.map((p, n) => `<div class="sr-mo${n ? "" : " now"}"><b>${esc(p.label)} · ${esc(p.r.sv)}</b>
        <span>${plural(p.its.length, "To Watch title")}</span>${p.lv ? `<span class="sr-lv">${p.lv} leaving soon</span>` : ""}<span>${money(p.r.price)}/mo</span></div>`).join("")}</div>
      <p class="tiny">Free, shared and Jellyfin stay on; services without a price are left out. Rotating like this costs about ${money(Math.round(avg * 100) / 100)}/mo instead of ${money(Math.round(total * 100) / 100)}${total > avg ? `, saving about ${money(Math.round((total - avg) * 100) / 100)} a month` : ""}.
        Titles on a free service are left out, since you can already watch them.</p>`
      : "";
  } else {
    plan = `<p class="tiny" style="margin-top:12px">Add monthly prices in <b>To Watch → My services</b> (at least two paid services) to get a rotation plan.</p>`;
  }
  el.innerHTML = head + `<div class="card-head sec-sub"><p class="note">What you watched on each service in ${y} (from the <b>Watched on</b> field, counted from Dec 9, 2026), what's on your To Watch list, and what it costs.</p></div>
    <div class="sr-wrap"><table class="sr-table"><thead><tr><th>Service</th><th>Watched on it</th><th>To Watch</th><th>Leaving</th><th>$/mo</th><th></th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${esc(r.sv)}</td><td><div class="sr-bar"><span style="width:${Math.round(r.watched / maxW * 100)}%"></span></div><small>${r.watched}</small></td>
      <td>${r.tw ? `<button class="link" type="button" data-srtw="${esc(r.sv)}">${r.tw}</button>` : "0"}</td><td>${r.leaving || "0"}</td>
      <td>${r.sv === JF ? "—" : r.shared ? "shared" : r.price ? money(r.price) : r.free ? "free" : "—"}</td><td>${verdict(r)}</td></tr>`).join("")}</tbody></table></div>${plan}`;
  wireSec(el, "svcrep", renderSvcReport);
  el.querySelectorAll("[data-srtw]").forEach(b => b.onclick = () => {      // jump to To Watch filtered to that service
    const f = fOf("towatch"); f.svc = [b.dataset.srtw]; f.avail = ""; saveFilters();
    document.querySelector('.tab[data-view="towatch"]').click();
  });
}

// ---------- Diary calendar (Overview) ----------
const emptyListText = () => {
  const sc = curScope(), none = !VIEWS[sc].items().length;
  return none ? emptyState("🎬", `Nothing logged in ${state.year}${sc === "movies" ? " (movies)" : sc === "tv" ? " (TV)" : ""} yet`, "Log the last thing you watched and it shows up here.", [["log", "＋ Log something"]])
    : emptyState("🔍", "Nothing matches", "Try a different search or fewer filters.", []);
};
// Friendly empty list: an icon, a line, and the button(s) for the obvious next step. Buttons need a token (slug) unless noted.
function emptyState(icon, title, text, btns = []) {
  const b = btns.filter(([a]) => slug || ["goview-suggested", "goview-newweek", "goview-movies", "goview-tv", "goview-towatch", "unr-all"].includes(a));
  return `<div class="es"><span class="es-ic" aria-hidden="true">${icon}</span><b>${title}</b>${text ? `<p>${text}</p>` : ""}${b.length ? `<div class="es-btns">${b.map(([a, l], n) =>
    `<button class="btn${n ? " ghost" : ""}" type="button" data-es="${esc(a)}">${l}</button>`).join("")}</div>` : ""}</div>`;
}
document.addEventListener("click", e => {
  const b = e.target.closest("[data-es]"); if (!b) return;
  const a = b.dataset.es;
  if (a.startsWith("goview-")) { goView(a.slice(7)); window.scrollTo({ top: 0, behavior: "smooth" }); }
  else if (a === "log" || a === "add") { const t = $("#add-btn"); if (t && !t.hidden) t.click(); else openDlg(addForm); }
  else if (a === "services") { const m = $("#my-services-btn"); if (m && m.onclick) m.onclick(); }
  else if (a === "newlist") { const n = $("#ls-new"); if (n) n.click(); }
  else if (a === "unr-all") { unrSvc = ""; Object.assign(hsF.unrated, { len: "", lang: "", country: "" }); renderUnrated(); }
  else if (a === "goleaving") goView("leaving");
});
// ---------- Poster size (S / M / L), per device ----------
const pzGet = () => { try { return localStorage.getItem("watchlog-poster-size") || "M"; } catch { return "M"; } };
function applyPosterSize(v) {
  v = ["S", "M", "L"].includes(v) ? v : "M";
  document.body.classList.remove("pz-S", "pz-M", "pz-L"); document.body.classList.add(`pz-${v}`);
  document.querySelectorAll("[data-pz]").forEach(b => b.setAttribute("aria-checked", String(b.dataset.pz === v)));
}
document.addEventListener("click", e => {
  const b = e.target.closest("[data-pz]"); if (!b) return;
  try { localStorage.setItem("watchlog-poster-size", b.dataset.pz); } catch {}
  applyPosterSize(b.dataset.pz);
});
applyPosterSize(pzGet());

// ---------- Accent color ----------
// Saved in settings (so it follows you between devices) and on this device (so it's there before the data loads).
const ACCENTS = [["", "Blue (default)", "#257de0"], ["#e5484d", "Red"], ["#2f9e6e", "Green"], ["#7c6cf0", "Purple"], ["#e8a020", "Amber"], ["#e0518a", "Pink"]];
function applyAccent(hex, fromData) {
  let v = hex;
  try {
    if (fromData) { const pend = localStorage.getItem("watchlog-accent-pending"); if (pend !== null) v = pend; }
    if (v === undefined || v === null) v = localStorage.getItem("watchlog-accent") || "";
    localStorage.setItem("watchlog-accent", v || "");
  } catch {}
  const r = document.documentElement.style;
  if (!/^#[0-9a-f]{6}$/i.test(v || "")) { ["--series-1", "--series-1-hover", "--accent-ink"].forEach(k => r.removeProperty(k)); return; }
  r.setProperty("--series-1", v);
  r.setProperty("--series-1-hover", `color-mix(in srgb, ${v} 80%, #000)`);
  r.setProperty("--accent-ink", v.toLowerCase() === "#e8a020" ? "#1a1205" : "#ffffff");
}
try { applyAccent(localStorage.getItem("watchlog-accent") || ""); } catch {}
async function setAccent(v) {
  try { localStorage.setItem("watchlog-accent-pending", v); } catch {}
  applyAccent(v); renderHero();
  if (!getToken()) return;
  try { await submitIssue("Update settings: Accent", null, [["Accent", v]], "accent color", { undo: true }); settings.accent = v; }
  catch (ex) { try { localStorage.removeItem("watchlog-accent-pending"); } catch {} applyAccent(settings.accent || ""); renderHero(); if (!ex.undone) alertBox(esc(ex.message)); }
}

// ---------- Header: your year at a glance ----------
function currentStreak() {
  const days = new Set([...movies, ...seasons].filter(i => i.date && (i.kind !== "season" || i.state === "Finished")).map(i => isoOf(i.date)));
  const d = parseISO(todayISO());
  if (!days.has(isoOf(d))) d.setDate(d.getDate() - 1);               // a streak still counts if you watched yesterday
  let n = 0;
  while (days.has(isoOf(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function renderHero() {
  const el = $("#hero");
  const show = ["all", "movies", "tv", "overview"].includes(state.view) && (movies.length || seasons.length);
  el.hidden = !show;
  if (!show) return;
  const y = state.year, ym = movies.filter(i => i.countYear === y && i.state !== "Watching"), ys = seasons.filter(i => i.countYear === y && i.state === "Finished");
  const top = [...ym, ...ys].filter(i => Number.isFinite(i.rating) && i.status === "New").sort((a, b) => b.rating - a.rating || (b.date || 0) - (a.date || 0))
    .find(i => detailOf(i).backdrop) || null;
  const bd = top ? detailOf(top).backdrop : "", hrs = Math.round(hoursFor(y).total / 60), streak = y === new Date().getFullYear() ? currentStreak() : 0;
  const still = moviesWatching.length + seasons.filter(i => i.state === "Watching").length;
  const cur = (() => { try { return localStorage.getItem("watchlog-accent") || ""; } catch { return ""; } })();
  const chip = (k, n, label) => `<button class="hero-stat" type="button" data-hero="${k}"><b>${fmt(n)}</b>${label}</button>`;
  el.style.setProperty("--hero-bd", bd ? `url("${bd.replace(/"/g, "")}")` : "none");
  el.classList.toggle("has-bd", !!bd);
  el.innerHTML = `<div class="hero-in">
      <div class="hero-txt"><h2>Your ${y}</h2>
        ${top ? `<p>Backdrop: <button class="lnk" type="button" ${openAttrs(top)}>${esc(top.title)}</button>, your top-rated this year</p>` : ""}</div>
      <div class="hero-stats">${chip("movies", ym.length, ym.length === 1 ? "movie" : "movies")}${chip("tv", ys.length, ys.length === 1 ? "season" : "seasons")}
        ${chip("hours", hrs, "hours")}${streak > 1 ? chip("streak", streak, "day streak") : ""}${still ? chip("still", still, "still watching") : ""}
        </div>
    </div>${seasonalOn() && new Date().getMonth() === 11 && !reduceMotion() ? `<div class="snow" aria-hidden="true"></div>` : ""}
`;
  el.querySelectorAll("[data-hero]").forEach(b => b.onclick = () => {
    const k = b.dataset.hero;
    if (k === "movies" || k === "tv") { state.view = k; render(); $("#listcard").scrollIntoView({ behavior: "smooth", block: "start" }); }
    else if (k === "hours") { state.view = "overview"; secOpen.hours = true; render(); setTimeout(() => $("#hours").scrollIntoView({ behavior: "smooth", block: "start" }), 60); }
    else if (k === "streak") { state.view = "movies"; try { const l = listLook(); l.movies = "calendar"; localStorage.setItem("watchlog-list-look", JSON.stringify(l)); } catch {} render(); $("#listcard").scrollIntoView({ behavior: "smooth", block: "start" }); }
    else if (k === "still") { if (!["movies", "tv"].includes(state.view)) state.view = moviesWatching.length ? "movies" : "tv"; stillOpen = true; render(); setTimeout(() => $("#watching-movies").scrollIntoView({ behavior: "smooth", block: "start" }), 60); }
  });
}




// ---------- Seasonal touches ----------
const seasonalOn = () => { try { return localStorage.getItem("watchlog-seasonal") !== "0"; } catch { return true; } };
function applySeasonal() {
  const on = seasonalOn(), now = new Date(), h = now.getHours() + now.getMinutes() / 60;
  let bed = 0; try { const b = localStorage.getItem(BED_KEY) || ""; const m = b.match(/^(\d{1,2}):(\d{2})$/); if (m) bed = +m[1] + +m[2] / 60; } catch {}
  const late = on && (bed ? (h >= bed || (bed > 18 && h < 5)) : (h < 5));
  document.body.classList.toggle("oct", on && now.getMonth() === 9);
  document.body.classList.toggle("late", !!late);
  const cb = $("#set-seasonal"); if (cb) cb.checked = on;
}
$("#set-seasonal").onchange = e => { try { localStorage.setItem("watchlog-seasonal", e.target.checked ? "1" : "0"); } catch {} applySeasonal(); renderHero(); };
applySeasonal(); setInterval(applySeasonal, 10 * 60 * 1000);



// ---------- Double-tap (double-click) a poster to like it ----------
// One tap still opens the details, a quarter second later so a second tap can count.
(() => {
  const POSTER = ".pbtn[data-dk]";
  let pend = null, timer = null;
  document.addEventListener("click", e => {
    const el = e.target.closest && e.target.closest(POSTER);
    if (!el || el._dtPass || e.target.closest(".qa, .pm-dots, .dz-trl, [data-ics], .sb-more, .sb-ic") || el.closest(".selecting, .picking, .top-list")) return;
    e.stopPropagation(); e.preventDefault();
    if (pend === el) {                                       // second tap: like / unlike
      clearTimeout(timer); pend = null;
      const i = itemFrom(el.dataset.dk, el.dataset.dr); if (!i) return;
      if (!getToken()) { openDlg(addForm); return; }
      const was = isLiked(i); heartBurst(el, !was);
      toggleLike(i).catch(ex => alertBox(esc(ex.message)));
      return;
    }
    pend = el; clearTimeout(timer);
    timer = setTimeout(() => { pend = null; el._dtPass = true; try { el.click(); } finally { el._dtPass = false; } }, 250);
  }, true);
  document.addEventListener("dblclick", e => { if (e.target.closest && e.target.closest(POSTER)) e.preventDefault(); }, true);
})();
function heartBurst(el, on) {
  const r = el.getBoundingClientRect(), h = document.createElement("span");
  h.className = `heart-burst${on ? "" : " off"}`; h.textContent = on ? "❤️" : "💔"; h.setAttribute("aria-hidden", "true");
  h.style.left = `${r.left + r.width / 2}px`; h.style.top = `${r.top + r.height * 0.45}px`;
  document.body.append(h); setTimeout(() => h.remove(), 1000);
}




// ---------- Colors from a title (stable hue) ----------
const hueOf = t => { let h = 0; for (const ch of String(t)) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };



// Person page extras: your average, your favorite of theirs, what to watch next, and a timeline of their work.
function personExtras(credits) {
  const loc = credits.map((c, n) => ({ c, n, i: loggedCredit(c) ? itemForCredit(c) : null }));
  const rated = loc.filter(x => x.i && Number.isFinite(x.i.rating));
  const avg = rated.length >= 2 ? rated.reduce((t, x) => t + x.i.rating, 0) / rated.length : null;
  const fav = rated.slice().sort((a, b) => b.i.rating - a.i.rating)[0];
  const yr = new Date().getFullYear();
  const next = loc.filter(x => !seenCredit(x.c) && !skipCredit(x.c) && x.c.y && +x.c.y <= yr).sort((a, b) => (b.c.pop || b.c.v || 0) - (a.c.pop || a.c.v || 0) || (+b.c.y || 0) - (+a.c.y || 0))[0];
  const tl = loc.filter(x => x.c.y).sort((a, b) => (+a.c.y) - (+b.c.y) || a.c.t.localeCompare(b.c.t));
  let out = "";
  if (avg != null || fav || next) out += `<div class="ps-facts">${avg != null ? `<span>Your average: <b>${esc(starsText(avg))}</b></span>` : ""}
    ${fav ? `<span>❤️ Your favorite: <button class="who" type="button" data-pc="${fav.n}">${esc(fav.c.t)}</button></span>` : ""}
    ${next ? `<span>▶ Next to watch: <button class="who" type="button" data-pc="${next.n}">${esc(next.c.t)}</button></span>` : ""}</div>`;
  if (tl.length >= 3) {
    let lastY = null;
    out += `<div class="ps-tl" role="list">${tl.map(x => { const seen = seenCredit(x.c), y = x.c.y, showY = y !== lastY; lastY = y;
      return `<button type="button" class="ps-tli${seen ? " seen" : ""}${fav && fav.n === x.n ? " fav" : ""}" data-pc="${x.n}" role="listitem" title="${esc(`${x.c.t} (${y})${x.i && Number.isFinite(x.i.rating) ? " · you: " + starsText(x.i.rating) : seen ? " · seen" : ""}`)}">
        <span class="tl-y">${showY ? esc(y) : ""}</span><i></i><span class="tl-t">${esc(x.c.t)}</span>${x.i && Number.isFinite(x.i.rating) ? `<span class="tl-r">${esc(starsText(x.i.rating))}</span>` : ""}</button>`; }).join("")}</div>`;
  }
  return out;
}


// ---------- VHS covers: poster walls dressed as 90s rental boxes (Settings → VHS covers) ----------
const vhsOn = () => { try { return localStorage.getItem("watchlog-vhs") !== "0"; } catch { return true; } };
function applyVhs() {
  document.body.classList.toggle("vhs-covers", vhsOn());
  const cb = $("#set-vhs"); if (cb) cb.checked = vhsOn();
}
$("#set-vhs").onchange = e => { try { localStorage.setItem("watchlog-vhs", e.target.checked ? "1" : "0"); } catch {} applyVhs(); };
document.body.classList.toggle("vhs-covers", vhsOn()); $("#set-vhs").checked = vhsOn();   // stickers are added as poster walls render

// ---------- Tab switch: a quick fade-in (skipped with "reduce motion") ----------
function animateView() {
  if (animateView.last === state.view) return;
  const first = animateView.last === undefined;
  animateView.last = state.view;
  if (first || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  document.querySelectorAll(".wrap > section.card:not([hidden]), #hero:not([hidden])").forEach(el => {
    el.classList.remove("v-in"); void el.offsetWidth; el.classList.add("v-in");
  });
}
// A poster glows briefly after something you did to it is saved.
function glowPoster(i) {
  const k = detailKey(i) || i.title;
  requestAnimationFrame(() => document.querySelectorAll(".pbtn[data-dk]").forEach(b => {
    const it = itemFrom(b.dataset.dk, b.dataset.dr);
    if (it && (detailKey(it) || it.title) === k) { const t = b.closest(".ltile, .sg, .pk-tile") || b; t.classList.remove("glow"); void t.offsetWidth; t.classList.add("glow"); }
  }));
}

// ---------- ⋯ menu on every poster ----------
// Uses the buttons the tile already has (so it does exactly what they do), plus Trailer, Change poster and Copy link.
const PM_ACTS = [
  ["[data-watched], [data-gowatched]", "✓", "Log it"], ["[data-aradd], [data-sgadd], [data-goadd]", "＋", "Add to To Watch"],
  ["[data-star]", "★", b => b.getAttribute("aria-pressed") === "true" ? "Remove from Next up" : "Mark as Next up"],
  ["[data-arseen], [data-sgseen], [data-goseen]", "👁", "Seen it"], ["[data-arno], [data-sgno], [data-gono]", "🚫", "Not interested"],
  ["[data-twedit]", "✎", "Edit or remove"],
];
let pmFor = null;
function closePosterMenu() { const m = $("#pmenu"); if (!m.hidden) { m.hidden = true; pmFor && pmFor.classList.remove("pm-open"); pmFor = null; } }
function openPosterMenu(tile, anchor) {
  const pb = tile.querySelector(".pbtn[data-dk]"), i = pb && itemFrom(pb.dataset.dk, pb.dataset.dr);
  if (!i) return;
  closePosterMenu();
  const items = [];
  for (const [sel, ic, label] of PM_ACTS) { const b = tile.querySelector(sel); if (b && !b.disabled) items.push([ic, typeof label === "function" ? label(b) : label, () => { b.click(); glowPoster(i); }]); }
  const logged = i.kind === "movie" || i.kind === "season";
  if (logged && slug) {
    items.push(["☆", Number.isFinite(i.rating) ? "Change rating or edit" : "Rate or edit", () => openEdit(i)]);
    if (i.kind === "movie" && i.state !== "Watching") items.push(["↻", "Log a rewatch", () => openRewatch(i)]);
  }
  const d = detailOf(i);
  if (d.trailer) items.push(["▶", "Trailer", () => { if (!playTrailer(d.trailer, i.title)) window.open(d.trailer, "_blank", "noopener"); }]);
  if (slug && (logged || i.kind === "towatch")) items.push(["🖼", "Change poster", () => openChangePoster(i)]);
  items.push(["ⓘ", "Details", () => openDetail(i)]);
  const m = $("#pmenu");
  m.innerHTML = items.map(([ic, label], n) => `<button type="button" role="menuitem" data-pmi="${n}"><span aria-hidden="true">${ic}</span>${esc(label)}</button>`).join("");
  m.querySelectorAll("[data-pmi]").forEach(b => b.onclick = e => { e.stopPropagation(); const f = items[+b.dataset.pmi][2]; closePosterMenu(); f(); });
  m.hidden = false; pmFor = tile; tile.classList.add("pm-open");
  const r = anchor.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w))}px`;
  m.style.top = `${r.bottom + 6 + h > window.innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`;
  m.querySelector("button").focus({ preventScroll: true });
}
function openRewatch(i) {
  openWatched({ ...i, kind: "rewatch", type: "Movie", notes: "rewatch" });
  $("#add-title").textContent = `Log a rewatch of “${i.title}”`;
}
// Add the ⋯ button to poster tiles after each render (Movies/TV posters, To Watch, Suggested, New this week, Leaving soon).
// ---------- VHS tape slide-out (VHS covers on): the tape is built the first time a poster is hovered or touched
const VT_TILES = "#list-grid .ltile";   // logged titles only (Movies / TV walls)
let vtCur = null;
function vtBuild(t) {
  if (t._vt) return t._vt;
  const pb = t.querySelector(".pbtn[data-dk]"); if (!pb) return null;
  const img = pb.querySelector("img"), host = pb.parentElement;
  const v = document.createElement("div"); v.className = "vt"; v.setAttribute("aria-hidden", "true");
  const sp = document.createElement("div"); sp.className = "vt-sp"; sp.textContent = (pb.title || pb.getAttribute("aria-label") || "").replace(/^Details for /, "");
  const art = document.createElement("div"); art.className = "vt-art"; if (img && img.src) art.style.backgroundImage = `url("${img.src.replace(/"/g, "%22")}")`;
  v.append(sp, art); v.insertAdjacentHTML("beforeend", '<div class="vt-win"><span class="vt-reel"></span></div>');
  const st = t.closest("#list-grid") && t.querySelector(".lt-st");      // Movies / TV wall: the rating on the bottom of the tape
  if (st) { const rt = document.createElement("div"); rt.className = "vt-rt"; const sv = st.querySelector(".stars");
    sv ? rt.append(sv.cloneNode(true)) : rt.textContent = "Not rated"; v.classList.add("rated"); v.append(rt); }
  host.classList.add("vt-host"); host.prepend(v); t._vt = v; return v;
}
function vtSide(t) {
  const r = t.getBoundingClientRect(), box = t.closest("#sg-grid, #nw-grid, .lgrid-items, #tw-grid, #go-body");
  const edge = Math.min(window.innerWidth, box ? box.getBoundingClientRect().right : window.innerWidth);
  t.classList.toggle("vt-left", r.right + r.width * .85 > edge + 4);
}
function vtOut(t) {
  if (vtCur && vtCur !== t) vtCur.classList.remove("vt-out");
  vtCur = t; if (!t) return;
  const fresh = !t._vt; if (!vtBuild(t)) return; vtSide(t);
  fresh ? requestAnimationFrame(() => requestAnimationFrame(() => vtCur === t && t.classList.add("vt-out"))) : t.classList.add("vt-out");
}
document.addEventListener("pointerover", e => {
  if (!document.body.classList.contains("vhs-covers")) return;
  const t = e.target.closest && e.target.closest(VT_TILES);
  if (e.pointerType === "touch") { if (t && !t._vt) { vtBuild(t); vtSide(t); } return; }   // phone: long-press (.qa-on) slides it out
  if (t !== vtCur) vtOut(t);
});
document.addEventListener("pointerleave", () => vtOut(null));
// ---------- Service logo badge on posters (logos: data/providers.json, TMDB's list, refreshed monthly) ----------
let provLogos = null, provState = "";
function loadProvLogos() {
  if (provState) return; provState = "loading";
  fetchText("data/providers.json").then(t => { try { provLogos = (JSON.parse(t || "{}") || {}).logos || {}; } catch { provLogos = {}; } provState = "done"; addSvcBadges(true); })
    .catch(() => { provLogos = {}; provState = "done"; });
}
function svcBadgeHTML(names, other, tap) {
  if (!names.length) return "";
  const n = names[0];
  if (n === "Theater") return `<span class="svc-b" title="In theaters"><span class="sb-l" style="background:#C62F2A">🎟</span></span>`;
  const path = provLogos && (provLogos[n] || provLogos[canonService(n)]);
  const icon = path ? `<img src="https://image.tmdb.org/t/p/w92${esc(path)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : `<span class="sb-l" style="background:hsl(${hueOf(n)} 45% 36%)">${esc(n.replace(/^the\s+/i, "")[0] || "?")}</span>`;
  const ic = tap ? `<span class="sb-ic" role="button" tabindex="0" aria-label="Where to watch: ${esc(names.join(", "))}" data-sbmore="${esc(JSON.stringify(names))}">${icon}</span>` : icon;
  return `<span class="svc-b${other ? " other" : ""}" title="${esc(names.join(", "))}">${ic}${names.length > 1 ? `<span class="sb-more" role="button" tabindex="0" aria-label="All ${names.length} services" data-sbmore="${esc(JSON.stringify(names))}">+${names.length - 1}</span>` : ""}</span>`;
}
function svcNamesFor(i, logged) {
  if (logged) { const o = onOf(i); return o ? { names: [o], other: false } : { names: [], other: false }; }
  const all = [...new Set([...(i.streaming || []), ...(i.service ? [i.service] : [])].map(canonService).filter(Boolean))], mine = myServices();
  const on = all.filter(x => mine.has(x.toLowerCase()));
  return on.length ? { names: on, other: false } : { names: all.slice(0, 1), other: true };
}
// "+N" opens a small list of every service (it sits on the poster, so it must not also open the details or a quick action)
function sbIcon(n) {
  const path = provLogos && (provLogos[n] || provLogos[canonService(n)]);
  return path ? `<img src="https://image.tmdb.org/t/p/w92${esc(path)}" alt="" referrerpolicy="no-referrer">` : `<span class="sb-l" style="background:hsl(${hueOf(n)} 45% 36%)">${esc(n.replace(/^the\s+/i, "")[0] || "?")}</span>`;
}
function sbClose() { document.querySelector(".sb-pop")?.remove(); document.querySelectorAll(".sb-more.on, .sb-ic.on").forEach(b => b.classList.remove("on")); }
function sbOpen(b) {
  const was = b.classList.contains("on"); sbClose(); if (was) return;
  let names = []; try { names = JSON.parse(b.dataset.sbmore || "[]"); } catch {}
  const i = (() => { const pb = b.closest("[data-dk]"); return pb ? itemFrom(pb.dataset.dk, pb.dataset.dr) : null; })();
  const mine = myServices(), all = i ? [...new Set([...(i.streaming || []), ...(i.service ? [i.service] : [])].map(canonService).filter(Boolean))] : names;
  const list = [...all.filter(x => mine.has(x.toLowerCase())), ...all.filter(x => !mine.has(x.toLowerCase()))];
  const pop = document.createElement("div"); pop.className = "sb-pop"; pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Where it streams");
  const tid = i && /^\d+$/.test(String(i.tmdb || "")) ? String(i.tmdb) : "";
  const link = i && (i.link || (tid ? `https://www.themoviedb.org/${isTVItem(i) ? "tv" : "movie"}/${tid}/watch?locale=US` : ""));
  const row = n => { const m = mine.has(n.toLowerCase()) ? " mine" : "";
    if (n === JF && i && i.jf) return `<a class="jfp${m}" href="#" data-jf="${esc(i.jf)}" title="Play in Jellyfin (home Wi-Fi only)">${sbIcon(n)}<span>${esc(n)}</span></a>`;
    return link ? `<a class="${m.trim()}" href="${esc(link)}" target="_blank" rel="noopener" title="Watch on ${esc(n)} (via JustWatch)">${sbIcon(n)}<span>${esc(n)}</span></a>` : `<div class="${m.trim()}">${sbIcon(n)}<span>${esc(n)}</span></div>`; };
  pop.innerHTML = list.map(row).join("") + `<small>${link || (i && i.jf) ? "Tap one to watch it there" : mine.size ? "Your services first" : ""}</small>`;
  pop.dataset.t = Date.now(); document.body.append(pop); b.classList.add("on");
  const r = b.getBoundingClientRect(), pr = pop.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(innerWidth - pr.width - 8, r.left)) + "px";
  pop.style.top = (r.top - pr.height - 6 > 8 ? r.top - pr.height - 6 : r.bottom + 6) + "px";
}
document.addEventListener("click", e => {
  const b = e.target.closest && e.target.closest(".sb-more, .sb-ic");
  if (b) { e.preventDefault(); e.stopPropagation(); sbOpen(b); return; }
  if (!e.target.closest(".sb-pop")) sbClose();
}, true);
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && document.querySelector(".sb-pop")) { e.stopPropagation(); sbClose(); return; }
  const b = (e.key === "Enter" || e.key === " ") && e.target.closest && e.target.closest(".sb-more, .sb-ic");
  if (b) { e.preventDefault(); e.stopPropagation(); sbOpen(b); }
}, true);
addEventListener("scroll", () => { const p = document.querySelector(".sb-pop"); if (p && Date.now() - (+p.dataset.t || 0) > 400) sbClose(); }, { passive: true });   // page scroll closes it (not the scroll that brought it into view)
const SVC_TILES = "#list-grid .ltile, #tw-grid .ltile, #go-body .ltile, #sg-grid .sg, #nw-grid .sg, #tw-inf .inf-prod, #tw-fits .ft-t, #tw-wx .ft-t";
function addSvcBadges(redo) {
  if (provState !== "done") { loadProvLogos(); if (provState !== "done") return; }
  document.querySelectorAll(SVC_TILES).forEach(t => {
    if (!redo && t._sb) return; t._sb = 1;
    const ft = t.matches(".ft-t");                       // Fits tonight / Weather picks: small posters with the title under them
    const pb = t.matches(".inf-prod") || (ft && t.dataset.dk) ? t : t.querySelector(ft ? "[data-dk]" : ".pbtn[data-dk]");
    if (!pb || (!redo && pb.querySelector(".svc-b"))) return;
    const i = itemFrom(pb.dataset.dk, pb.dataset.dr); if (!i) return;
    const { names, other } = svcNamesFor(i, !!t.closest("#list-grid"));
    pb.querySelector(".svc-b")?.remove();
    const html = svcBadgeHTML(names, other, !t.closest("#list-grid")); if (!html) return;
    if (ft) {                                            // wrap the poster so the logo sits on it, not under the title
      const im = pb.querySelector(":scope > img, :scope > .ph"); if (!im) return;
      let w = im.parentElement.classList.contains("ft-pw") ? im.parentElement : null;
      if (!w) { w = document.createElement("span"); w.className = "ft-pw"; im.before(w); w.append(im); }
      w.insertAdjacentHTML("beforeend", html);
    } else t.matches(".inf-prod") ? pb.querySelector("img, .ph")?.insertAdjacentHTML("afterend", html) : pb.insertAdjacentHTML("beforeend", html);
  });
}
function addPosterMenus() {
  addSvcBadges();
  document.querySelectorAll("#list-grid .ltile, #tw-grid .ltile, #go-body .ltile, #sg-grid .sg, #nw-grid .sg").forEach(t => {
    if (t._pm) return;                                        // done already (tiles are rebuilt when their list re-renders)
    const pb0 = t.querySelector(".pbtn[data-dk]");
    if (pb0 && !pb0.title) pb0.title = (pb0.getAttribute("aria-label") || "").replace(/^Details for /, "");
    if (pb0 && slug && !t.closest(".selecting, .picking") && !pb0.parentElement.classList.contains("qa-wrap")) addQuickActions(t, pb0);
    if (pb0 && (pb0.parentElement.classList.contains("qa-wrap") || !slug || t.closest(".selecting, .picking"))) t._pm = !t.closest(".selecting, .picking");
    if (t.querySelector(":scope > .pm-dots") || !pb0) return;
    const b = document.createElement("button");
    b.type = "button"; b.className = "pm-dots"; b.textContent = "⋯"; b.setAttribute("aria-label", "More actions"); b.setAttribute("aria-haspopup", "menu");
    b.onclick = e => { e.stopPropagation(); pmFor === t ? closePosterMenu() : openPosterMenu(t, b); };
    t.prepend(b);
  });
  if (slug) document.querySelectorAll(".dz-tile, .ps-tile").forEach(t => {
    if (t._pm) return; t._pm = !t.closest(".picking");
    const pb = t.querySelector(":scope > .pick-tile");
    if (pb && !t.closest(".picking")) addQuickActions(t, pb, true);
  });
}
// Quick actions on the poster itself (hover on a computer, long-press on a phone): the tile's own main buttons.
function addQuickActions(t, pb, pick) {
  const i = pick ? { title: pb.title } : itemFrom(pb.dataset.dk, pb.dataset.dr); if (!i) return;
  const acts = [], q = sel => t.querySelector(sel);
  if (pick) {                                     // Milestones / people / More like this tiles: use the tile's own buttons
    const add = q("[data-dzadd], [data-padd], [data-dsimadd]"), seen = q("[data-pseen], [data-dzhide][data-why=seen]"), no = q("[data-pno], [data-dzhide][data-why=dismissed]");
    if (add) acts.push(["＋ To Watch", () => add.click()]);
    if (t.dataset.soon) { /* not released yet: nothing to log */ }
    else if (!t.matches(".seen, .dz-seen, .skip, .dz-skip")) acts.push(["✓ Log it", () => { pb.click(); setTimeout(() => { const b = $("#detail [data-dlog]"); if (b) b.click(); }, 60); }]);
    else if (seen) acts.push(["👁 Seen it", () => seen.click()]);
    if (no) acts.push(["🚫 Not interested", () => no.click()]);
  } else {
  const add = q("[data-aradd], [data-sgadd], [data-goadd]"), log = q("[data-watched], [data-gowatched]"), no = q("[data-arno], [data-sgno], [data-gono]"), star = q("[data-star]");
  if (add && !add.disabled) acts.push(["＋ To Watch", () => add.click()]);
  if (log && !log.disabled) acts.push(["✓ Log it", () => log.click()]);
  else if (i.kind === "movie" && i.state !== "Watching") acts.push(["↻ Log again", () => openRewatch(i)]);
  else if (i.kind === "towatch") acts.push(["✓ Log it", () => openWatched(i)]);
  else if (i.kind !== "season" && i.kind !== "movie") acts.push(["✓ Log it", () => { openDetail(i); const b = $("#detail [data-dlog]"); if (b) b.click(); }]);
  if (star && !star.disabled) acts.push([star.getAttribute("aria-pressed") === "true" ? "★ Next up ✓" : "☆ Next up", () => star.click()]);
  if (no && !no.disabled) acts.push(["🚫 Not interested", () => no.click()]);
  }
  if (!acts.length) return;
  const w = document.createElement("div"); w.className = "qa-wrap";
  pb.before(w); w.append(pb);
  const box = document.createElement("div"); box.className = "qa";
  acts.slice(0, 3).forEach(([label, f]) => { const b = document.createElement("button"); b.type = "button"; b.textContent = label;
    b.onclick = e => { e.stopPropagation(); e.preventDefault(); t.classList.remove("qa-on"); f(); if (!pick) glowPoster(i); }; box.append(b); });
  w.append(box);
  let timer = null;
  pb.addEventListener("touchstart", () => { timer = setTimeout(() => { t._lp = true; document.querySelectorAll(".qa-on").forEach(x => x.classList.remove("qa-on")); t.classList.add("qa-on"); }, 450); }, { passive: true });
  ["touchend", "touchmove", "touchcancel"].forEach(ev => pb.addEventListener(ev, () => clearTimeout(timer), { passive: true }));
  pb.addEventListener("click", e => { if (t._lp) { t._lp = false; e.preventDefault(); e.stopPropagation(); } }, true);
  pb.addEventListener("contextmenu", e => { if (t.classList.contains("qa-on")) e.preventDefault(); });
}
document.addEventListener("click", e => { if (!e.target.closest(".qa")) document.querySelectorAll(".qa-on").forEach(x => x.classList.remove("qa-on")); });
// Re-add after any redraw of those grids (sorting, filters, Select mode…), not just a full render.
let pmQueued = false;
// Only new poster tiles need menus and badges: skip changes that add none (popovers, previews, timers…), once per frame.
const PM_TILES = "#list-grid .ltile, #tw-grid .ltile, #go-body .ltile, #sg-grid .sg, #nw-grid .sg, .dz-tile, .ps-tile, #tw-inf .inf-prod, .ltile, .sg, .ft-t";
const pmObs = new MutationObserver(muts => {
  if (pmQueued) return;
  const hit = muts.some(m => [...m.addedNodes].some(n => n.nodeType === 1 && !n.closest?.(".hp, .vt, .sb-pop, .qa, .svc-b, dialog#ticket, #vcr") &&
    (n.matches(PM_TILES) || n.querySelector?.(".ltile, .sg, .dz-tile, .ps-tile, .inf-prod, .ft-t"))));
  if (!hit) return;
  pmQueued = true; requestAnimationFrame(() => { pmQueued = false; addPosterMenus(); });
});
["#list-grid", "#tw-grid", "#go-body", "#sg-grid", "#nw-grid"].forEach(sel => { const el = $(sel); if (el) pmObs.observe(el, { childList: true, subtree: true }); });
pmObs.observe(document.body, { childList: true, subtree: true });   // details panel (More like this), people, Milestones
document.addEventListener("click", e => { if (!e.target.closest("#pmenu")) closePosterMenu(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closePosterMenu(); });
window.addEventListener("scroll", closePosterMenu, { passive: true });
// Press and hold a poster (phones) for the same menu.
let pmHold = null;
document.addEventListener("touchstart", e => {
  const t = e.target.closest(".ltile, .sg"); if (!t || !t.querySelector(":scope > .pm-dots")) return;
  pmHold = setTimeout(() => { pmHold = null; openPosterMenu(t, t.querySelector(":scope > .pm-dots")); t.dataset.held = "1"; }, 500);
}, { passive: true });
["touchend", "touchmove", "touchcancel"].forEach(ev => document.addEventListener(ev, () => { clearTimeout(pmHold); pmHold = null; }, { passive: true }));
document.addEventListener("click", e => { const t = e.target.closest("[data-held]"); if (t) { delete t.dataset.held; e.preventDefault(); e.stopPropagation(); } }, true);
document.addEventListener("contextmenu", e => { if (e.target.closest(".ltile .pbtn, .sg .pbtn") && matchMedia("(hover: none)").matches) e.preventDefault(); });

// ---------- Change poster ----------
// Choices come from data/posters-alt.json (filled by Refresh streaming info); your pick is saved in settings.posters.
const TMDB_POSTER = "https://image.tmdb.org/t/p/w342";
let altPosters = null, cpItem = null, cpPick = null;
const posterPend = () => { try { return JSON.parse(localStorage.getItem("watchlog-poster-pending") || "{}"); } catch { return {}; } };
// Poster sizes: walls show posters ~100-160px wide, so they load TMDB's 185px version (342px for the L size);
// list thumbnails and the blurred background use smaller ones still. Details and full-screen views keep the big ones.
const tmdbSize = (u, w) => {
  if (typeof u !== "string") return u;
  if (/image\.tmdb\.org\/t\/p\/(w\d+|original)\//.test(u)) return u.replace(/\/t\/p\/(w\d+|original)\//, `/t/p/${w}/`);
  // IMDb (Amazon) posters: same picture, resized by the image server ("…_V1_QL75_UX190_.jpg")
  if (/^https:\/\/m\.media-amazon\.com\/images\/M\/[^/]+\._V1_[^/]*\.jpg$/.test(u)) return u.replace(/\._V1_[^/]*\.jpg$/, `._V1_QL75_UX${{ w92: 92, w154: 154, w185: 190, w342: 342 }[w] || 190}_.jpg`);
  return u;
};
const wallImg = u => tmdbSize(u, document.body.classList.contains("pz-L") ? "w342" : "w185");
function posterOverride(k) { const p = posterPend(); return k in p ? p[k] : ((settings.posters || {})[k] || ""); }
function applyPosterOverrides() {
  const all = [...movies, ...moviesWatching, ...seasons, ...towatch];
  for (const i of all) {
    if (i._poster0 === undefined) i._poster0 = i.poster;
    const k = detailKey(i), o = k ? posterOverride(k) : "";
    i.poster = o ? (/^https:\/\//.test(o) ? o : TMDB_POSTER + o) : i._poster0;      // a TMDB poster path, or your own image link
  }
}
const tmdbRef = i => { const d = detailOf(i); if (d.tmdb && /^(movie|tv)\/\d+$/.test(d.tmdb)) return d.tmdb; return /^\d+$/.test(String(i.tmdb || "")) ? `${isTVItem(i) ? "tv" : "movie"}/${i.tmdb}` : ""; };
async function openChangePoster(i) {
  cpItem = i; cpPick = null;
  { const cur0 = posterOverride(detailKey(i)), mine = /^https:\/\//.test(cur0); $("#cp-url-in").value = mine ? cur0 : ""; $("#cp-pv").style.backgroundImage = mine ? `url("${cur0.replace(/"/g, "%22")}")` : "";
    $("#cp-url-msg").className = "tiny"; $("#cp-url-msg").textContent = mine ? "This is your own image link. Paste another to change it, or Reset to default." : "Right-click any poster online → \"Copy Image Address\", then paste it here."; }
  const k = detailKey(i), dlg = $("#cposter");
  $("#cp-title").textContent = `Change poster · ${i.title}`;
  $("#cp-use").disabled = true;
  $("#cp-reset").disabled = !posterOverride(k);
  $("#cp-body").innerHTML = `<div class="skel-row"></div>`;
  dlg.showModal();
  if (!altPosters) { try { altPosters = JSON.parse(await fetchText("data/posters-alt.json") || "{}") || {}; } catch { altPosters = {}; } }
  const list = altPosters[k] || [], cur = posterOverride(k);
  $("#cp-or").hidden = !list.length;
  $("#cp-sub").textContent = list.length ? `${plural(list.length, "poster")} from TMDB. Your pick is used everywhere on the site.` : "";
  if (!list.length) {
    const ref = tmdbRef(i);
    $("#cp-body").innerHTML = `<p class="tiny">No poster choices for this one yet. ${ref ? "Get them now (takes a minute or two), or they'll come with the next Refresh streaming info." : (/^tt\d+$/.test(i.imdb || "") ? "TMDB couldn't match its IMDb link. Find it on themoviedb.org, then paste its TMDB link (like themoviedb.org/movie/123) in the IMDb link box under Edit, and come back here." : "It needs a TMDB match first: add an IMDb link to it under Edit.")}</p>
      ${ref ? `<div class="actions" style="justify-content:flex-start"><button class="btn ghost" type="button" id="cp-fetch">Get poster choices</button></div>` : ""}`;
    const f = $("#cp-fetch");
    if (f) f.onclick = async () => {
      f.disabled = true; f.textContent = "Asking…";
      try { await submitIssue("Update settings: Poster options", null, [["Poster Options Key", k], ["TMDB", ref]], `poster choices for ${i.title}`); altPosters = null;
        $("#cp-body").innerHTML = `<p class="tiny">Getting them. Open Change poster again in a couple of minutes.</p>`; }
      catch (ex) { f.disabled = false; f.textContent = "Get poster choices"; alertBox(esc(ex.message)); }
    };
    return;
  }
  $("#cp-body").innerHTML = `<div class="cp-grid">${list.map((p, n) => `<button type="button" class="cp-opt${p === cur ? " on" : ""}" data-cpo="${n}" aria-label="Poster ${n + 1}"><img src="${TMDB_POSTER}${esc(p)}" alt="" loading="lazy" referrerpolicy="no-referrer"></button>`).join("")}</div>`;
  $("#cp-body").querySelectorAll("[data-cpo]").forEach(b => b.onclick = () => {
    cpPick = list[+b.dataset.cpo]; $("#cp-url-in").value = ""; $("#cp-pv").style.backgroundImage = "";
    $("#cp-body").querySelectorAll(".cp-opt").forEach(x => x.classList.toggle("on", x === b));
    $("#cp-use").disabled = cpPick === cur;
  });
}
async function savePoster(i, path) {
  const k = detailKey(i), p = posterPend(), before = JSON.stringify(p);
  p[k] = path; try { localStorage.setItem("watchlog-poster-pending", JSON.stringify(p)); } catch {}
  applyPosterOverrides(); render(); glowPoster(i);
  try { await submitIssue("Update settings: Poster", null, [["Poster Key", k], ["Poster Path", path]], path ? `new poster for ${i.title}` : `default poster for ${i.title}`); }
  catch (ex) { try { localStorage.setItem("watchlog-poster-pending", before); } catch {} applyPosterOverrides(); render(); alertBox(`Couldn't change the poster: ${esc(ex.message)}`); }
}
// Your own image link: checked by loading it, then saved like a TMDB pick (settings.posters)
let cpUrlT = null;
$("#cp-url-in").addEventListener("input", () => {
  const v = $("#cp-url-in").value.trim(), msg = $("#cp-url-msg"), pv = $("#cp-pv");
  clearTimeout(cpUrlT); pv.style.backgroundImage = "";
  if (!v) { msg.className = "tiny"; msg.textContent = "Right-click any poster online → \"Copy Image Address\", then paste it here."; if (cpPick && /^https:/.test(cpPick)) { cpPick = null; $("#cp-use").disabled = true; } return; }
  if (!/^https:\/\/[^\s"'<>]{4,600}$/.test(v)) { msg.className = "tiny cp-bad"; msg.textContent = "✗ Paste a full link starting with https://"; cpPick = null; $("#cp-use").disabled = true; return; }
  msg.className = "tiny"; msg.textContent = "Checking…";
  cpUrlT = setTimeout(() => {
    const img = new Image(); img.referrerPolicy = "no-referrer";
    img.onload = () => { if ($("#cp-url-in").value.trim() !== v) return;
      pv.style.backgroundImage = `url("${v.replace(/"/g, "%22")}")`; msg.className = "tiny cp-ok";
      msg.textContent = `✓ Image found · ${img.naturalWidth}×${img.naturalHeight}${img.naturalWidth > img.naturalHeight ? " (wide: cropped to fit, centered)" : ""}`;
      cpPick = v; $("#cp-use").disabled = false; document.querySelectorAll("#cp-body .cp-opt.on").forEach(b => b.classList.remove("on")); };
    img.onerror = () => { if ($("#cp-url-in").value.trim() !== v) return; msg.className = "tiny cp-bad"; msg.textContent = "✗ That link didn't load as a picture. Try \"Copy Image Address\" on the image itself."; cpPick = null; $("#cp-use").disabled = true; };
    img.src = v;
  }, 350);
});
$("#cp-use").onclick = () => { if (!cpItem || !cpPick) return; $("#cposter").close(); savePoster(cpItem, cpPick); };
$("#cp-reset").onclick = () => { if (!cpItem) return; $("#cposter").close(); savePoster(cpItem, ""); };
$("#cposter").addEventListener("click", e => { if (e.target === $("#cposter")) $("#cposter").close(); });

// ---------- Play your year (slideshow) ----------
// Tap the right side (or →) for the next slide, left (←) to go back; slides move on by themselves every 7 seconds
// unless you hold or hover. "Save image" makes a 1080×1920 picture of the slide you're on.
const stDlg = $("#story");
let st = { slides: [], i: 0, timer: null, y: 0 };
function storySlides(y) {
  const ym = movies.filter(i => i.countYear === y && i.state !== "Watching"), ys = seasons.filter(i => i.countYear === y && i.state === "Finished");
  const all = [...ym, ...ys], bd = i => (i && detailOf(i).backdrop) || "";
  const P = i => posterOk(i.poster) ? i.poster : "";
  const S = [];
  const topAll = [...all].filter(i => Number.isFinite(i.rating)).sort((a, b) => b.rating - a.rating || (b.date || 0) - (a.date || 0));
  const cover = topAll.find(i => bd(i));
  S.push({ c: "#1d3d6b", bg: bd(cover), kick: "WatchLog", title: `Your ${y}`, sub: "in movies and TV", big: "", note: "Tap to start" });
  const firsts = ym.filter(i => i.status === "New").length;
  S.push({ c: "#5a2b2b", kick: "You watched", big: fmt(ym.length), title: ym.length === 1 ? "movie" : "movies",
    sub: [firsts ? `${fmt(firsts)} for the first time` : "", ys.length ? `plus ${plural(ys.length, "TV season")}` : ""].filter(Boolean).join(" · "),
    posters: ym.filter(P).slice(-5).map(P) });
  const hrs = Math.round(hoursFor(y).total / 60);
  if (hrs) S.push({ c: "#2b5a4a", kick: "That's", big: fmt(hrs), title: "hours", sub: hrs >= 24 ? `about ${fmt(Math.round(hrs / 24))} full days` : "" });
  const best = topAll.find(i => i.status === "New");
  if (best) S.push({ c: "#6b2b2b", bg: bd(best) || P(best), kick: "Your top-rated", title: best.title + (best.kind === "season" ? ` · S${best.season}` : ""),
    sub: `${Math.round(best.rating) / 2}★${best.date ? ` · watched ${fmtDate(best.date, true)}` : ""}`, poster: P(best) });
  const dirs = [...countBy(ym.filter(i => i.directors && i.directors.length), i => i.directors)].sort((a, b) => b[1] - a[1]);
  if (dirs.length && dirs[0][1] >= 2) {
    const [name, n] = dirs[0], films = ym.filter(i => (i.directors || []).includes(name));
    S.push({ c: "#4a2b6b", kick: "Most-watched director", title: name, sub: `${plural(n, "film")} this year`, posters: films.filter(P).slice(0, 5).map(P) });
  }
  const gen = [...countBy(ym.filter(i => i.genres && i.genres.length), i => i.genres)].sort((a, b) => b[1] - a[1]);
  if (gen.length) {
    const [g, n] = gen[0], r = ym.filter(i => (i.genres || []).includes(g) && Number.isFinite(i.rating)).map(i => i.rating);
    S.push({ c: "#1f5a6b", kick: "Your go-to genre", title: g, sub: `${plural(n, "movie")}${r.length ? ` · you gave them ${(r.reduce((t, x) => t + x, 0) / r.length / 2).toFixed(1)}★ on average` : ""}` });
  }
  const dated = all.filter(i => i.date);
  if (dated.length >= all.length / 2 && dated.length >= 10) {
    const byM = [...countBy(dated, i => i.date.getMonth())].sort((a, b) => b[1] - a[1]);
    S.push({ c: "#6b5a1d", kick: "Busiest month", title: MONTH_NAMES[byM[0][0]], sub: plural(byM[0][1], "title") });
  }
  const top = (() => { try { const t = topData && topData[y] && topData[y].movies; if (t && t.length) { const r = t.map(e => ym.find(i => topKey(i) === e.k)).filter(Boolean); if (r.length) return r; } } catch {} return null; })()
    || (() => { try { return topPool("movies", y); } catch { return []; } })();
  if (top && top.length) S.push({ c: "#1d3d6b", kick: "Your Top 10", list: top.slice(0, 10).map((i, n) => `${n + 1}. ${i.title}`), posters: top.slice(0, 5).filter(P).map(P) });
  S.push({ c: "#2b2b3a", bg: bd(cover), kick: "That's a wrap", title: `See you in ${y + 1}`, sub: `${plural(ym.length, "movie")} · ${plural(ys.length, "season")} · ${fmt(hrs)} hours` });
  return S;
}
function storyHTML(sl) {
  return `<div class="st-bg" style="--st-c:${sl.c};${sl.bg ? `--st-img:url('${esc(sl.bg).replace(/'/g, "%27")}')` : ""}"></div>
    <div class="st-body">
      ${sl.poster ? `<img class="st-poster" src="${esc(sl.poster)}" alt="" referrerpolicy="no-referrer">` : ""}
      <p class="st-kick">${esc(sl.kick || "")}</p>
      ${sl.big ? `<p class="st-big">${esc(sl.big)}</p>` : ""}
      ${sl.title ? `<p class="st-title">${esc(sl.title)}</p>` : ""}
      ${sl.list ? `<ol class="st-list">${sl.list.map(t => `<li>${esc(t.replace(/^\d+\.\s/, ""))}</li>`).join("")}</ol>` : ""}
      ${sl.sub ? `<p class="st-sub">${esc(sl.sub)}</p>` : ""}
      ${sl.posters && sl.posters.length ? `<div class="st-posters">${sl.posters.map(p => `<img src="${esc(p)}" alt="" referrerpolicy="no-referrer">`).join("")}</div>` : ""}
      ${sl.note ? `<p class="st-note">${esc(sl.note)}</p>` : ""}
    </div>`;
}
function storyShow(n) {
  st.i = Math.max(0, Math.min(st.slides.length - 1, n));
  $("#st-slide").innerHTML = storyHTML(st.slides[st.i]);
  $("#st-seg").innerHTML = st.slides.map((_, k) => `<i class="${k < st.i ? "done" : k === st.i ? "now" : ""}"><b></b></i>`).join("");
  $("#st-prev").disabled = st.i === 0; $("#st-next").disabled = st.i === st.slides.length - 1;
  storyTimer();
}
function storyTimer() {
  clearTimeout(st.timer);
  if (st.paused || st.i >= st.slides.length - 1 || matchMedia("(prefers-reduced-motion: reduce)").matches) { $("#st-seg").classList.add("still"); return; }
  $("#st-seg").classList.remove("still");
  st.timer = setTimeout(() => storyShow(st.i + 1), 7000);
}
function openStory(y) {
  st = { slides: storySlides(y), i: 0, timer: null, y, paused: false };
  stDlg.showModal(); storyShow(0);
}
$("#st-phone").addEventListener("click", e => {
  if (e.target.closest("[data-close]")) return;
  const r = e.currentTarget.getBoundingClientRect();
  storyShow(e.clientX - r.left < r.width / 3 ? st.i - 1 : st.i + 1);
});
["mouseenter", "touchstart"].forEach(ev => $("#st-phone").addEventListener(ev, () => { st.paused = true; storyTimer(); }, { passive: true }));
["mouseleave", "touchend"].forEach(ev => $("#st-phone").addEventListener(ev, () => { st.paused = false; storyTimer(); }, { passive: true }));
$("#st-prev").onclick = () => storyShow(st.i - 1);
$("#st-next").onclick = () => storyShow(st.i + 1);
stDlg.querySelector("[data-close]").onclick = () => stDlg.close();
stDlg.addEventListener("close", () => clearTimeout(st.timer));
stDlg.addEventListener("keydown", e => { if (e.key === "ArrowRight") storyShow(st.i + 1); if (e.key === "ArrowLeft") storyShow(st.i - 1); });
stDlg.addEventListener("click", e => { if (e.target === stDlg) stDlg.close(); });
async function storyImage(sl, noImages) {
  const W = 1080, H = 1920, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const c = cv.getContext("2d"), font = getComputedStyle(document.body).fontFamily, F = (w, px) => `${w} ${px}px ${font}`;
  const g = c.createLinearGradient(0, 0, W * .6, H); g.addColorStop(0, sl.c); g.addColorStop(.7, "#101114"); c.fillStyle = g; c.fillRect(0, 0, W, H);
  const bg = !noImages && sl.bg ? await loadImg(sl.bg) : null;
  if (bg) { const sc = Math.max(W / bg.width, H / bg.height), w = bg.width * sc, h = bg.height * sc; c.globalAlpha = .55; c.drawImage(bg, (W - w) / 2, (H - h) / 2, w, h); c.globalAlpha = 1;
    const sh = c.createLinearGradient(0, H * .3, 0, H); sh.addColorStop(0, "rgba(16,17,20,0)"); sh.addColorStop(1, "rgba(16,17,20,.95)"); c.fillStyle = sh; c.fillRect(0, 0, W, H); }
  c.fillStyle = "#fff"; c.textBaseline = "alphabetic";
  let y = H - 150;
  const posters = !noImages && sl.posters && sl.posters.length ? (await Promise.all(sl.posters.slice(0, 5).map(loadImg))).filter(Boolean) : [];
  if (posters.length) { const pw = 170, ph = 255, gap = 18, x0 = 90; posters.forEach((im, k) => { c.save(); roundRect(c, x0 + k * (pw + gap), y - ph, pw, ph, 14); c.clip(); c.drawImage(im, x0 + k * (pw + gap), y - ph, pw, ph); c.restore(); }); y -= ph + 60; }
  if (sl.sub) { c.font = F(500, 40); c.globalAlpha = .8; wrapText(c, sl.sub, W - 180, 3).reverse().forEach(l => { c.fillText(l, 90, y); y -= 54; }); c.globalAlpha = 1; y -= 10; }
  if (sl.list) { c.font = F(600, 50); [...sl.list].reverse().forEach(l => { c.fillText(fitText(c, l, W - 180), 90, y); y -= 70; }); y -= 10; }
  if (sl.title) { c.font = F(700, sl.big ? 64 : 96); wrapText(c, sl.title, W - 180, 3).reverse().forEach(l => { c.fillText(l, 90, y); y -= sl.big ? 80 : 112; }); }
  if (sl.big) { c.font = F(800, 240); c.fillText(sl.big, 82, y + 10); y -= 250; }
  if (sl.kick) { c.font = F(500, 44); c.globalAlpha = .75; c.fillText(sl.kick, 90, y); c.globalAlpha = 1; }
  c.font = F(600, 34); c.globalAlpha = .6; c.fillText(`WatchLog · ${st.y}`, 90, 110); c.globalAlpha = 1;
  return cv;
}
$("#st-save").onclick = async () => {
  const b = $("#st-save"), sl = st.slides[st.i]; b.disabled = true; b.textContent = "Making…";
  let cv = await storyImage(sl), blob = await new Promise(r => { try { cv.toBlob(r, "image/png"); } catch { r(null); } });
  if (!blob) { cv = await storyImage(sl, true); blob = await new Promise(r => { try { cv.toBlob(r, "image/png"); } catch { r(null); } }); }   // a picture without CORS: text only
  b.disabled = false; b.textContent = "⤓ Save image";
  if (!blob) return alertBox("Couldn't make the image.");
  const file = new File([blob], `watchlog-${st.y}-${st.i + 1}.png`, { type: "image/png" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch {} }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};

// ---------- New year ----------
// Early in a year with nothing logged yet: say so, and link to last year (its Top 10 and Year in review stay editable).
function renderNewYear() {
  const el = $("#ny-banner"), y = state.year, now = new Date(), prev = y - 1;
  const has = yr => movies.some(i => i.countYear === yr) || seasons.some(i => i.countYear === yr && i.state === "Finished");
  const show = ["all", "movies", "tv", "overview"].includes(state.view) && y === now.getFullYear() && !has(y) && has(prev);
  el.hidden = !show;
  if (!show) return;
  el.innerHTML = `<div><b>Happy new year! Nothing logged in ${y} yet.</b>
      <span>Your ${prev} is all still here: its Top 10 can still be ranked, and Year in review has the full picture.</span></div>
    <div class="ny-acts"><button class="btn primary" type="button" data-ny="play">▶ Play your ${prev}</button><button class="btn ghost" type="button" data-ny="review">${prev} Year in review</button><button class="btn ghost" type="button" data-ny="top">Rank your ${prev} Top 10</button></div>`;
  el.querySelectorAll("[data-ny]").forEach(b => b.onclick = () => {
    if (b.dataset.ny === "play") { openStory(prev); return; }
    const sec = b.dataset.ny === "top" ? "top10" : "review";
    state.year = prev; state.view = "overview"; secOpen[sec] = true;
    Object.values(filters).forEach(f => f.clear()); renderYears(); render();
    setTimeout(() => { const t = $(`#${sec}`); if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60);
  });
}

// ---------- Calendar view (Movies / TV) ----------
// What you watched, day by day: the poster of the best-rated title each day. Same search and filters as the list.
const lcalMonth = {};          // scope → first day of the month shown
function renderListCal(rows, scope) {
  const el = $("#list-cal"), tv = scope === "tv";
  const all = rows.filter(i => i.date && (tv ? i.kind === "season" && i.state === "Finished" : i.kind !== "season" && i.state !== "Watching"));
  const undated = rows.filter(i => !i.date && (tv ? i.state === "Finished" : i.state !== "Watching")).length;
  const inYear = all.filter(i => i.date.getFullYear() === state.year);
  let mo = lcalMonth[scope];
  const sig = `${all.length}|${inYear.length}|${rows.length}`;      // search or filters changed: go to the latest month that has a match
  if (lcalMonth[scope + ":sig"] !== sig) { lcalMonth[scope + ":sig"] = sig; mo = null; }
  if (!mo || mo.getFullYear() !== state.year) {
    const last = inYear.reduce((m, i) => (!m || i.date > m ? i.date : m), null), now = new Date();
    mo = lcalMonth[scope] = new Date(state.year, last ? last.getMonth() : (state.year === now.getFullYear() ? now.getMonth() : 0), 1);
  }
  const y = mo.getFullYear(), m = mo.getMonth(), byDay = new Map();
  for (const i of all) if (i.date.getFullYear() === y && i.date.getMonth() === m) { const d = i.date.getDate(); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(i); }
  const days = [...new Set(inYear.map(i => isoOf(i.date)))].sort();
  let streak = 0, run = 0, prev = null;
  for (const d of days) { const t = parseISO(d); run = prev && Math.round((t - prev) / 86400000) === 1 ? run + 1 : 1; streak = Math.max(streak, run); prev = t; }
  const WD = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
  const wd = inYear.length > 2 ? [...countBy(inYear, i => WD[i.date.getDay()])].sort((a, b) => b[1] - a[1])[0] : null;
  const monthCount = [...byDay.values()].reduce((t, l) => t + l.length, 0), noun = tv ? "season" : "movie";
  const first = new Date(y, m, 1).getDay(), n = new Date(y, m + 1, 0).getDate(), today = todayISO(), cells = [];
  for (let k = 0; k < first; k++) cells.push(`<div class="dy blank"></div>`);
  for (let d = 1; d <= n; d++) {
    const list = (byDay.get(d) || []).sort((a, b) => (b.rating || 0) - (a.rating || 0)), top = list[0], iso = `${y}-${pad(m + 1)}-${pad(d)}`;
    cells.push(top ? `<button class="dy has${iso === today ? " today" : ""}" type="button" data-lcd="${d}" title="${esc(list.map(i => i.title + (i.kind === "season" ? ` S${i.season}` : "")).join(", "))}">
        ${posterOk(top.poster) ? `<img src="${esc(top.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="dt">${esc(top.title)}</span>`}<span class="dn">${d}</span>${list.length > 1 ? `<span class="dm">+${list.length - 1}</span>` : ""}</button>`
      : `<div class="dy${iso === today ? " today" : ""}"><span class="dn">${d}</span></div>`);
  }
  const prevOk = new Date(y, m - 1, 1).getFullYear() === state.year, nm = new Date(y, m + 1, 1), nextOk = nm.getFullYear() === state.year && nm <= new Date();
  const stats = [monthCount ? `${plural(monthCount, noun)} this month` : `No ${noun}s this month`, streak > 1 ? `longest streak ${streak} days` : "", wd ? `busiest on ${wd[0]}` : ""].filter(Boolean).join(" · ");
  el.innerHTML = `<div class="lcal-head"><div class="dy-nav">
      <button class="btn ghost" type="button" data-lcmove="-1" ${prevOk ? "" : "disabled"} aria-label="Previous month">‹</button>
      <b>${MONTH_NAMES[m]} ${y}</b>
      <button class="btn ghost" type="button" data-lcmove="1" ${nextOk ? "" : "disabled"} aria-label="Next month">›</button></div>
      <p class="note">${esc(stats)}</p></div>
    <div class="dy-grid lcal-grid">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(w => `<div class="dy-w">${w}</div>`).join("")}${cells.join("")}</div>
    ${undated ? `<p class="note lcal-undated">${plural(undated, noun)} without a ${tv ? "finish " : ""}date ${undated === 1 ? "isn't" : "aren't"} on the calendar. Switch to List to see ${undated === 1 ? "it" : "them"}.</p>` : ""}`;
  el.querySelectorAll("[data-lcmove]").forEach(b => b.onclick = () => { lcalMonth[scope] = new Date(y, m + +b.dataset.lcmove, 1); renderListCal(rows, scope); });
  el.querySelectorAll("[data-lcd]").forEach(b => b.onclick = () => {
    const list = byDay.get(+b.dataset.lcd), d = new Date(y, m, +b.dataset.lcd);
    list.length === 1 ? openDetail(list[0]) : openHighlight({ title: `${fmtDate(d, true)} · ${plural(list.length, noun)}`, items: list });
  });
}

let diaryMonth = null;          // first day of the month shown
function renderDiary() {
  const el = $("#diary"), all = [...movies.filter(i => i.date), ...seasons.filter(s => s.state === "Finished" && s.date)];
  const inYear = all.filter(i => i.date.getFullYear() === state.year);
  if (!diaryMonth || diaryMonth.getFullYear() !== state.year) {
    const last = inYear.reduce((m, i) => (!m || i.date > m ? i.date : m), null);
    const now = new Date();
    diaryMonth = new Date(state.year, last ? last.getMonth() : (state.year === now.getFullYear() ? now.getMonth() : 0), 1);
  }
  const y = diaryMonth.getFullYear(), m = diaryMonth.getMonth(), MONTHS = MONTH_NAMES;
  const byDay = new Map();
  for (const i of all) if (i.date.getFullYear() === y && i.date.getMonth() === m) {
    const d = i.date.getDate(); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(i);
  }
  // Longest run of days in a row with something watched, this year; busiest day of the week.
  const days = [...new Set(inYear.map(i => isoOf(i.date)))].sort();
  let streak = 0, run = 0, prev = null;
  for (const d of days) { const t = parseISO(d); run = prev && (t - prev) / 86400000 === 1 ? run + 1 : 1; streak = Math.max(streak, run); prev = t; }
  const WD = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
  const wd = [...countBy(inYear, i => WD[i.date.getDay()])].sort((a, b) => b[1] - a[1])[0];
  const monthCount = [...byDay.values()].reduce((t, l) => t + l.length, 0);
  const head = secHead("diary", "Diary", inYear.length ? `${plural(inYear.length, "title")} in ${state.year}${streak > 1 ? ` · longest streak ${streak} days` : ""}${wd ? ` · busiest on ${wd[0]}` : ""}` : `nothing dated in ${state.year} yet`);
  if (!secOpen.diary) { el.innerHTML = head; wireSec(el, "diary", renderDiary); return; }
  const first = new Date(y, m, 1).getDay(), n = new Date(y, m + 1, 0).getDate(), today = todayISO();
  const cells = [];
  for (let k = 0; k < first; k++) cells.push(`<div class="dy blank"></div>`);
  for (let d = 1; d <= n; d++) {
    const list = (byDay.get(d) || []).sort((a, b) => (b.rating || 0) - (a.rating || 0)), top = list[0];
    const iso = `${y}-${pad(m + 1)}-${pad(d)}`;
    cells.push(top ? `<button class="dy has" type="button" data-dy="${d}" title="${esc(list.map(i => i.title + (i.kind === "season" ? ` S${i.season}` : "")).join(", "))}">
        ${posterOk(top.poster) ? `<img src="${esc(top.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}<span class="dn">${d}</span>${list.length > 1 ? `<span class="dm">+${list.length - 1}</span>` : ""}</button>`
      : `<div class="dy${iso === today ? " today" : ""}"><span class="dn">${d}</span></div>`);
  }
  const prevOk = new Date(y, m - 1, 1).getFullYear() === state.year, nextOk = new Date(y, m + 1, 1).getFullYear() === state.year && new Date(y, m + 1, 1) <= new Date();
  el.innerHTML = head + `<div class="card-head sec-sub"><div class="dy-nav">
      <button class="btn ghost" type="button" data-dymove="-1" ${prevOk ? "" : "disabled"} aria-label="Previous month">‹</button>
      <b>${MONTHS[m]} ${y}</b>
      <button class="btn ghost" type="button" data-dymove="1" ${nextOk ? "" : "disabled"} aria-label="Next month">›</button></div>
      <p class="note">${monthCount ? `${plural(monthCount, "title")} this month · tap a day to see them` : "Nothing logged this month"}</p></div>
    <div class="dy-grid">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(w => `<div class="dy-w">${w}</div>`).join("")}${cells.join("")}</div>`;
  wireSec(el, "diary", renderDiary);
  el.querySelectorAll("[data-dymove]").forEach(b => b.onclick = () => { diaryMonth = new Date(y, m + +b.dataset.dymove, 1); renderDiary(); });
  el.querySelectorAll("[data-dy]").forEach(b => b.onclick = () => {
    const list = byDay.get(+b.dataset.dy), d = new Date(y, m, +b.dataset.dy);
    list.length === 1 ? openDetail(list[0]) : openHighlight({ title: `${fmtDate(d, true)} · ${plural(list.length, "title")}`, items: list });
  });
}

// ---------- Friends (Overview) ----------
// Friends with their own WatchLog: add their GitHub username (or user/repo). Their log is read from their public repo.
const friendCache = new Map();          // name → Promise of { movies, seasons } or { error }
const friendSlug = f => (f.includes("/") ? f : `${f}/WatchLog`);
function loadFriend(f) {
  if (!friendCache.has(f)) {
    const base = `https://raw.githubusercontent.com/${friendSlug(f)}/HEAD/data/`;
    friendCache.set(f, Promise.all(["movies.csv", "tv.csv"].map(n => fetch(base + n, { cache: "no-store" }).then(r => r.ok ? r.text() : Promise.reject(new Error(r.status === 404 ? "no WatchLog found" : `GitHub said ${r.status}`)))))
      .then(([mt, tt]) => ({ movies: toMovies(mt).filter(i => i.state !== "Watching"), seasons: toSeasons(tt).filter(s => s.state === "Finished") }))
      .catch(e => ({ error: e.message || "couldn't load" })));
  }
  return friendCache.get(f);
}
let friendsLocal = null;        // friends list just saved here (the repo copy catches up after the save runs)
const friendList = () => friendsLocal || settings.friends || [];
let friendOpen = null;
async function renderFriends() {
  const el = $("#friends"), list = friendList();
  const head = secHead("friends", "Friends", list.length ? `${plural(list.length, "friend")}` : "compare with friends who have a WatchLog");
  if (!secOpen.friends) { el.innerHTML = head; wireSec(el, "friends", renderFriends); return; }
  const form = slug ? `<form class="fr-add" id="fr-add"><input id="fr-name" placeholder="Friend's GitHub username (or user/repo)" maxlength="140" autocomplete="off" aria-label="Friend's GitHub username">
      <button class="btn ghost" type="submit">Add friend</button></form><p class="msg" id="fr-msg" hidden></p>` : "";
  el.innerHTML = head + `<div class="card-head sec-sub"><p class="note">How your ratings compare with friends who use WatchLog, and what they loved that you haven't seen. Reads their log from their public repo.</p></div>
    ${form}<div id="fr-list">${list.length ? list.map(f => `<div class="fr" data-fr="${esc(f)}"><div class="fr-row"><span class="fr-av">${esc(f.slice(0, 2).toUpperCase())}</span><div class="fr-main"><b>${esc(f)}</b><small>Loading…</small></div></div></div>`).join("") : `<p class="tiny">No friends added yet.</p>`}</div>`;
  wireSec(el, "friends", renderFriends);
  const addF = el.querySelector("#fr-add");
  if (addF) addF.onsubmit = async e => {
    e.preventDefault();
    const name = $("#fr-name").value.trim().replace(/^@/, "").replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, ""), msg = $("#fr-msg");
    if (!/^[A-Za-z0-9-]{1,39}(\/[\w.-]{1,100})?$/.test(name)) return err(msg, "Enter a GitHub username like <b>octocat</b>, or <b>octocat/WatchLog</b>.");
    if (friendList().includes(name)) return err(msg, "Already added.");
    if (!getToken()) { magicWord(() => openDlg(tokenForm)); return; }
    err(msg, "");
    const r = await loadFriend(name);
    if (r.error) { friendCache.delete(name); return err(msg, `Couldn't find a WatchLog at github.com/${esc(friendSlug(name))} (${esc(r.error)}).`); }
    const next = [...friendList(), name];
    try { await submitIssue(`Update settings: friends`, null, [["Friends", next.join("; ")]], `adding ${name}`); friendsLocal = next; renderFriends(); }
    catch (ex) { err(msg, `Couldn't save: ${esc(ex.message)}`); }
  };
  const mine = [...movies, ...seasons];
  for (const f of list) {
    const box = el.querySelector(`.fr[data-fr="${CSS.escape(f)}"]`);
    loadFriend(f).then(r => {
      if (!box.isConnected) return;
      const rm = slug ? `<button class="link fr-rm" type="button" data-frrm="${esc(f)}">Remove</button>` : "";
      if (r.error) { box.innerHTML = `<div class="fr-row"><span class="fr-av">${esc(f.slice(0, 2).toUpperCase())}</span><div class="fr-main"><b>${esc(f)}</b><small>Couldn't load their log (${esc(r.error)}).</small></div>${rm}</div>`; wireRm(box); return; }
      // Match: movies you both rated (by IMDb ID, else title + year); 100% = identical ratings, −10 points per star-step apart on average.
      const keyOf = i => (/^tt\d+$/.test(i.imdb || "") ? i.imdb : `${i.title.toLowerCase()}|${i.year || ""}`) + (i.kind === "season" ? `|S${i.season}` : "");
      const mineBy = new Map(mine.filter(i => Number.isFinite(i.rating)).map(i => [keyOf(i), i]));
      const pairs = [...r.movies, ...r.seasons].filter(i => Number.isFinite(i.rating) && mineBy.has(keyOf(i))).map(i => ({ me: mineBy.get(keyOf(i)), them: i }));
      const diff = pairs.length ? pairs.reduce((t, p) => t + Math.abs(p.me.rating - p.them.rating), 0) / pairs.length : null;
      const match = diff === null ? null : Math.max(0, Math.round(100 - diff * 10));
      const byG = new Map();
      for (const p of pairs) for (const g of (p.me.genres || [])) { const a = byG.get(g) || []; a.push(Math.abs(p.me.rating - p.them.rating)); byG.set(g, a); }
      const gs = [...byG].filter(([, a]) => a.length >= 3).map(([g, a]) => [g, a.reduce((t, x) => t + x, 0) / a.length]).sort((a, b) => a[1] - b[1]);
      const agree = gs.length >= 2 ? ` · you agree most on ${gs[0][0].toLowerCase()}, least on ${gs[gs.length - 1][0].toLowerCase()}` : "";
      // They loved (8+), you haven't logged or listed.
      const seenKeys = new Set(mine.map(i => (/^tt\d+$/.test(i.imdb || "") ? i.imdb : i.title.toLowerCase())));
      const tw = new Set(towatch.map(i => (/^tt\d+$/.test(i.imdb || "") ? i.imdb : i.title.toLowerCase())));
      const loved = [];
      const shows = new Set();
      for (const i of [...r.movies, ...r.seasons].filter(i => i.rating >= 8).sort((a, b) => b.rating - a.rating || (b.date || 0) - (a.date || 0))) {
        const k = /^tt\d+$/.test(i.imdb || "") ? i.imdb : i.title.toLowerCase();
        if (seenKeys.has(k) || seenKeys.has(i.title.toLowerCase()) || shows.has(k)) continue;
        shows.add(k);
        loved.push({ kind: "listitem", type: i.kind === "season" ? "TV" : "Movie", title: i.title, year: i.kind === "season" ? String(i.aired || "").slice(0, 4) : String(i.year || ""), imdb: i.imdb, poster: i.poster, theirs: i.rating, onList: tw.has(k) });
        if (loved.length >= 12) break;
      }
      const open = friendOpen === f;
      box.innerHTML = `<div class="fr-row"><span class="fr-av">${esc(f.slice(0, 2).toUpperCase())}</span>
        <div class="fr-main"><b>${esc(f)}${match !== null ? ` · ${match}% match` : ""}</b>
          <small>${pairs.length ? `${plural(pairs.length, "title")} you both rated${agree}` : "Nothing you've both rated yet"} · ${plural(r.movies.length + r.seasons.length, "title")} in their log</small></div>
        ${loved.length ? `<button class="btn ghost" type="button" data-fropen="${esc(f)}">${open ? "Hide" : `They loved · ${loved.length}`}</button>` : ""}${rm}</div>
        ${open ? `<div class="fr-loved">${loved.map((i, n) => `<div class="fr-tile"><button class="pbtn" type="button" data-frdet="${n}">${posterOk(i.poster) ? `<img src="${esc(i.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="wph">${esc(i.title)}</span>`}</button>
            <div class="fr-t"><button class="tlink" type="button" data-frdet="${n}">${esc(i.title)}</button><small>${esc([i.year, i.type === "TV" ? "TV" : ""].filter(Boolean).join(" · "))} · they gave ${stars5(i.theirs) || i.theirs}</small></div>
            ${slug ? (i.onList ? `<span class="tiny">On your To Watch</span>` : `<button class="btn ghost" type="button" data-fradd="${n}">+ To Watch</button>`) : ""}</div>`).join("")}</div>` : ""}`;
      box.querySelectorAll("[data-fropen]").forEach(b => b.onclick = () => { friendOpen = open ? null : f; renderFriends(); });
      box.querySelectorAll("[data-frdet]").forEach(b => b.onclick = () => openDetail(loved[+b.dataset.frdet]));
      box.querySelectorAll("[data-fradd]").forEach(b => b.onclick = async () => {
        if (!getToken()) { magicWord(() => openDlg(tokenForm)); return; }
        b.disabled = true;
        try { await addToWatchQuick(loved[+b.dataset.fradd]); b.textContent = "Added ✓"; } catch (ex) { b.disabled = false; alertBox(esc(ex.message)); }
      });
      wireRm(box);
    });
  }
  function wireRm(box) {
    box.querySelectorAll("[data-frrm]").forEach(b => b.onclick = async () => {
      if (!getToken()) { magicWord(() => openDlg(tokenForm)); return; }
      const name = b.dataset.frrm, next = friendList().filter(x => x !== name);
      b.disabled = true;
      try { await submitIssue(`Update settings: friends`, null, [["Friends", next.join("; ")]], `removing ${name}`); friendsLocal = next; renderFriends(); }
      catch (ex) { b.disabled = false; alertBox(esc(ex.message)); }
    });
  }
}

// ---------- Watched on Jellyfin (queue to log) ----------
// data/jellyfin-plays.json comes from the Mac every evening: movies you finished on the server, and seasons with
// every episode played. Each shows here until you log it (Log it… opens the usual form, filled in), Ignore, or Not me.
let jfPlays = [], jfProgress = [];
// How far into a season you are, from Jellyfin: { played, of, last, date } or null. "of" is TMDB's episode count when known
// (the server may not have every episode yet), else the number on the server.
function seasonProgress(s) {
  const p = jfProgress.find(x => x.season === s.season && ((/^tt\d+$/.test(s.imdb || "") && x.imdb === s.imdb) || normTitle(x.title) === normTitle(s.title)));
  if (!p) return null;
  const tmdbN = (detailOf(s).episodes || {})[String(s.season)] || 0;
  return { played: p.played, of: Math.max(tmdbN, p.have || 0) || null, last: p.last, date: p.date };
}
const JF_IGN = "watchlog-jf-ignore";
const jfIgnored = () => { const s = new Set((settings.jfIgnore || []).map(String)); try { (JSON.parse(localStorage.getItem(JF_IGN) || "[]") || []).forEach(k => s.add(k)); } catch {} return s; };
function jfQueue() {
  const ign = jfIgnored();
  return jfPlays.filter(p => !ign.has(p.k)).map(p => {
    const item = { kind: "jfplay", jk: p.k, type: p.type, title: p.title, year: p.year, imdb: /^tt\d+$/.test(p.imdb || "") ? p.imdb : "", tmdb: p.tmdb, poster: "" };
    const playDay = parseISO(p.date);
    item.poster = detailOf(item).poster || "";                     // titles not in your log or lists: TMDB's poster
    if (p.type === "Movie") {
      const logs = movies.filter(m => sameMovie(m, item));
      if (logs.some(m => m.date && m.date >= new Date(playDay - 86400000))) return null;     // already logged
      const watching = moviesWatching.find(m => sameMovie(m, item));
      const listed = towatch.find(t => t.type === "Movie" && sameMovie(t, item));
      const poster = (logs[0] || listed || watching || {}).poster || item.poster;
      return { p, item: { ...item, poster }, rewatch: logs.length > 0, watching, listed, sub: watching ? "you're watching it" : listed ? "on your To Watch" : logs.length ? `rewatch (in your log${logs[0].date ? ` from ${logs[0].date.getFullYear()}` : ""})` : "" };
    }
    const same = seasons.filter(s => s.title.toLowerCase() === p.title.toLowerCase() || (item.imdb && s.imdb === item.imdb));
    if (same.some(s => s.season === p.season && s.state === "Finished")) return null;
    const watching = same.find(s => s.season === p.season && s.state === "Watching");
    const poster = (same[0] || towatch.find(t => t.type === "TV" && sameShow(t, item)) || {}).poster || item.poster;
    return { p, item: { ...item, poster, title: (same[0] && same[0].title) || p.title }, watching, sub: watching ? `you're watching season ${p.season}` : same.length ? `you've logged season ${Math.max(...same.map(s => s.season))}` : "" };
  }).filter(Boolean);
}
function renderJfQueue() {
  const el = $("#jfq"), show = ["overview", "all", "movies", "tv"].includes(state.view);
  const q = show ? jfQueue().filter(x => state.view === "movies" ? x.p.type === "Movie" : state.view === "tv" ? x.p.type === "TV" : true) : [];
  el.hidden = !q.length || !slug;
  if (el.hidden) return;
  q.forEach(x => { if (!posterOk(x.item.poster)) x.item.poster = playPosters[detailKey(x.item)] || x.item.poster; });
  if (!ppState && q.some(x => !posterOk(x.item.poster))) loadPlayPosters().then(renderJfQueue);
  const when = d => { const n = daysUntil(parseISO(d)); return n === 0 ? "today" : n === -1 ? "yesterday" : fmtDate(parseISO(d)); };
  el.innerHTML = `<div class="card-head"><div><h2>Watched on Jellyfin · ${q.length} to log</h2><p class="note">From your Mac's nightly check. Log it to add a rating. Ignore if you only watched part of it; Not me if someone else watched it.</p></div></div>
    ${q.map((x, n) => `<div class="go-row">
      <button class="pbtn" type="button" ${openAttrs(x.item)} tabindex="-1" aria-hidden="true">${posterOk(x.item.poster) ? `<img src="${esc(x.item.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>
      <div class="go-main"><button class="tlink" type="button" ${openAttrs(x.item)}>${esc(x.item.title)}${x.p.type === "TV" ? ` · Season ${x.p.season}` : ""}</button>
        <small>${esc([x.p.type === "Movie" && x.p.year ? x.p.year : "", `${x.p.type === "TV" ? "Finished the season" : "Finished"} ${when(x.p.date)}`, x.sub].filter(Boolean).join(" · "))}</small></div>
      <div class="go-acts"><button class="btn" type="button" data-jflog="${n}">Log it…</button><button class="btn ghost" type="button" data-jfno="${n}" data-why="ignore" title="Only watched part of it">Ignore</button><button class="btn ghost" type="button" data-jfno="${n}" data-why="not me" title="Someone else watched it">Not me</button></div>
    </div>`).join("")}`;
  el.querySelectorAll("[data-jflog]").forEach(b => b.onclick = () => logJfPlay(q[+b.dataset.jflog]));
  el.querySelectorAll("[data-jfno]").forEach(b => b.onclick = async () => {
    const x = q[+b.dataset.jfno];
    const mark = on => { try { const l = (JSON.parse(localStorage.getItem(JF_IGN) || "[]") || []).filter(k => k !== x.p.k); if (on) l.push(x.p.k); localStorage.setItem(JF_IGN, JSON.stringify(l.slice(-200))); } catch {} renderJfQueue(); };
    mark(true);
    try { await submitIssue(`Update settings: Jellyfin ${b.dataset.why}`, null, [["Jellyfin Ignore", x.p.k]], `hiding ${x.p.title}`, { undo: true }); }
    catch (ex) { mark(false); alertBox(esc(ex.message)); }
  });
}
function logJfPlay(x) {
  const p = x.p, d = p.date;
  if (p.type === "Movie") {
    if (x.watching) { openFinishMovie(x.watching, "Finished"); $("#f-date").value = d; fillOn("#f-on", JF); return; }
    openWatched(x.listed || { ...x.item, notes: x.rewatch ? "Rewatch" : "" });
    $("#m-date").value = d; fillOn("#m-on", JF);
    $("#m-status").value = x.rewatch ? "Rewatch" : "New";
    return;
  }
  if (x.watching) { openFinish(x.watching.title, p.season, "Finished"); $("#f-date").value = d; fillOn("#f-on", JF); return; }
  openWatched({ ...x.item, type: "TV" });
  $("#t-season").value = p.season; $("#t-progress").value = "Finished";
  $("#t-start").value = d; $("#t-finish").value = d; fillOn("#t-on", JF);
  syncAdd();
  setTimeout(() => $("#t-rating").focus(), 40);
}

// ---------- Been on your list a while (bottom of To Watch) ----------
// Titles added over 6 months ago, five at a time: ★ Next up, Keep (snooze 6 months on this device) or Remove.
const STALE_KEY = "watchlog-stale-snooze";
const staleSnoozed = () => { try { return JSON.parse(localStorage.getItem(STALE_KEY) || "{}") || {}; } catch { return {}; } };
let staleOpen = false;
function renderStale() {
  const el = $("#stale"), cut = new Date(Date.now() - 182 * 86400000), sn = staleSnoozed(), now = Date.now();
  const keyOf = i => (/^tt\d+$/.test(i.imdb || "") ? i.imdb : `${i.type}:${i.title.toLowerCase()}`);
  const list = towatch.filter(i => i.added && i.added < cut && !i.next && !(sn[keyOf(i)] > now)).sort((a, b) => a.added - b.added);
  el.hidden = !list.length || !slug;
  if (el.hidden) return;
  const mine = myServices();
  const top = list.slice(0, 5);
  el.innerHTML = `<button class="still-toggle" type="button" id="stale-toggle" aria-expanded="${staleOpen}"><h3>Been on your list a while <small>· ${list.length}</small></h3>
      <span class="still-sum">added over 6 months ago · keep, remove or make it Next up</span><span class="chev" aria-hidden="true">▸</span></button>
    ${staleOpen ? top.map(i => {
      const onMine = i.streaming.filter(sv => mine.has(sv.toLowerCase()));
      return `<div class="go-row">
        <button class="pbtn" type="button" ${openAttrs(i)} tabindex="-1" aria-hidden="true">${posterOk(i.poster) ? `<img src="${esc(wallImg(i.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>
        <div class="go-main"><button class="tlink" type="button" ${openAttrs(i)}>${esc(i.title)}</button>
          <small>${esc([i.year, `added ${fmtDate(i.added, true)}`, onMine.length ? `on ${onMine.slice(0, 2).join(", ")}` : "not on your services"].filter(Boolean).join(" · "))}</small></div>
        <div class="go-acts"><button class="btn ghost" type="button" data-stnext="${i.row}">★ Next up</button><button class="btn ghost" type="button" data-stkeep="${esc(keyOf(i))}">Keep</button><button class="btn ghost" type="button" data-strm="${i.row}">Remove</button></div>
      </div>`; }).join("") + (list.length > 5 ? `<p class="tiny" style="margin-top:6px">${list.length - 5} more after these.</p>` : "") : ""}`;
  el.querySelector("#stale-toggle").onclick = () => { staleOpen = !staleOpen; renderStale(); };
  el.querySelectorAll("[data-stnext]").forEach(b => b.onclick = () => toggleNext(towatch[+b.dataset.stnext], b));
  el.querySelectorAll("[data-stkeep]").forEach(b => b.onclick = () => {
    const s = staleSnoozed(); s[b.dataset.stkeep] = Date.now() + 182 * 86400000;
    try { localStorage.setItem(STALE_KEY, JSON.stringify(s)); } catch {}
    renderStale();
  });
  el.querySelectorAll("[data-strm]").forEach(b => b.onclick = async () => {
    const i = towatch[+b.dataset.strm];
    b.disabled = true;
    try {
      await submitIssue(`Delete to watch: ${i.title}`, null, [["Row", String(i.row)], ["Original", JSON.stringify(i.orig)]], `removing ${i.title}`, { undo: true });
      const s = staleSnoozed(); s[keyOf(i)] = Date.now() + 3 * 86400000; try { localStorage.setItem(STALE_KEY, JSON.stringify(s)); } catch {}   // hide while it saves
      renderStale();
    } catch (ex) { b.disabled = false; alertBox(esc(ex.message)); }
  });
}

// ---------- Taste over time (Overview) ----------
// Average rating and the most-watched genre per year (all your logs) or per month (logs with a watch date).
let tasteBy = "";
function renderTaste() {
  const el = $("#taste"), all = [...movies, ...seasons.filter(s => s.state === "Finished")];
  if (!tasteBy) {      // by year once there are 2+ years; until then by month if there are dated logs
    const years = new Set(all.map(i => (i.date ? i.date.getFullYear() : i.countYear)));
    tasteBy = years.size >= 2 || all.filter(i => i.date).length < 6 ? "year" : "month";
  }
  const groups = new Map();
  for (const i of all) {
    const k = tasteBy === "year" ? (i.date ? i.date.getFullYear() : i.countYear) : (i.date ? `${i.date.getFullYear()}-${pad(i.date.getMonth() + 1)}` : null);
    if (k == null || (tasteBy === "month" && !k)) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  }
  let keys = [...groups.keys()].sort();
  if (tasteBy === "month") keys = keys.slice(-18);
  const pts = keys.map(k => {
    const its = groups.get(k), rated = its.filter(i => Number.isFinite(i.rating));
    const g = [...countBy(its, i => (i.genres && i.genres.length ? i.genres : null))].sort((a, b) => b[1] - a[1])[0];
    return { k, n: its.length, avg: rated.length ? rated.reduce((t, i) => t + i.rating, 0) / rated.length / 2 : null, genre: g ? g[0] : "" };
  }).filter(p => p.avg !== null);
  const head = secHead("taste", "Taste over time", pts.length >= 2 ? `average ${pts[pts.length - 1].avg.toFixed(1)}★ in ${tasteBy === "year" ? pts[pts.length - 1].k : "the latest month"}` : "needs a little more history");
  if (!secOpen.taste) { el.innerHTML = head; wireSec(el, "taste", renderTaste); return; }
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const label = k => tasteBy === "year" ? String(k) : `${MON[+String(k).slice(5) - 1]}${String(k).slice(5) === "01" || k === pts[0].k ? ` '${String(k).slice(2, 4)}` : ""}`;
  const W = 640, H = 210, L = 44, R = 40, T = 14, B = 52, lo = 2, hi = 5;
  const x = n => pts.length === 1 ? (L + W - R) / 2 : L + n * (W - L - R) / (pts.length - 1), y = v => T + (hi - Math.max(lo, Math.min(hi, v))) / (hi - lo) * (H - T - B);
  const grid = [2, 3, 4, 5].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="tg"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="tl">${v}★</text>`).join("");
  const line = pts.map((p, n) => `${x(n)},${y(p.avg)}`).join(" ");
  const step = Math.ceil(pts.length / 12);
  const svg = pts.length >= 2 ? `<svg viewBox="0 0 ${W} ${H}" class="taste-svg" role="img" aria-label="Average rating ${tasteBy === "year" ? "per year" : "per month"}">
      ${grid}<polyline points="${line}" class="tline"/>
      ${pts.map((p, n) => `<g class="tpt"><circle cx="${x(n)}" cy="${y(p.avg)}" r="5"/><title>${label(p.k)}: ${p.avg.toFixed(2)}★ average · ${plural(p.n, "title")}${p.genre ? ` · mostly ${p.genre}` : ""}</title></g>`).join("")}
      ${pts.map((p, n) => n % step ? "" : `<text x="${x(n)}" y="${H - B + 18}" text-anchor="middle" class="tl">${esc(label(p.k))}</text><text x="${x(n)}" y="${H - B + 34}" text-anchor="middle" class="tg2">${esc(p.genre)}</text>`).join("")}
    </svg>` : pts.length === 1 ? (() => {       // one period so far: a summary instead of a one-dot chart
      const its = groups.get(pts[0].k), top = [...countBy(its, i => (i.genres && i.genres.length ? i.genres : null))].sort((a, b) => b[1] - a[1]).slice(0, 4).map(g => g[0]);
      return `<div class="empty">${esc(label(pts[0].k))}: ${pts[0].avg.toFixed(1)}★ average across ${plural(its.length, "title")}${top.length ? `; mostly ${esc(top.join(", "))}` : ""}.
        The chart starts once there's a second ${tasteBy === "year" ? "year" : "month with watch dates"}.</div>`; })()
    : `<div class="empty">Not enough ${tasteBy === "month" ? "logs with a watch date" : "rated logs"} yet.</div>`;
  // Genres rising / falling: latest period vs the one before (share of titles).
  let shifts = "";
  if (pts.length >= 2) {
    const a = groups.get(pts[pts.length - 2].k), b = groups.get(pts[pts.length - 1].k);
    const share = its => { const m = new Map(); its.forEach(i => (i.genres || []).forEach(g => m.set(g, (m.get(g) || 0) + 1 / its.length))); return m; };
    const sa = share(a), sb = share(b), all = new Set([...sa.keys(), ...sb.keys()]);
    const d = [...all].map(g => [g, Math.round(((sb.get(g) || 0) - (sa.get(g) || 0)) * 100)]).filter(([, v]) => Math.abs(v) >= 3).sort((p, q) => q[1] - p[1]);
    const up = d.filter(([, v]) => v > 0).slice(0, 3), down = d.filter(([, v]) => v < 0).slice(-3).reverse();
    if (up.length || down.length) shifts = `<p class="tiny" style="margin-top:6px">Compared with ${esc(label(pts[pts.length - 2].k))}: ${[...up.map(([g, v]) => `${g} ↑ ${v} pts`), ...down.map(([g, v]) => `${g} ↓ ${-v} pts`)].map(esc).join(" · ")} (share of what you watched)</p>`;
  }
  el.innerHTML = head + `<div class="card-head sec-sub"><p class="note">Your average rating ${tasteBy === "year" ? "per year" : "per month"}, with the genre you watched most under each. Hover a dot for details.</p>
      <div class="tabs mini" role="tablist" aria-label="Group by">${[["year", "By year"], ["month", "By month"]].map(([k, n]) => `<button class="tab" role="tab" data-taste="${k}" aria-selected="${tasteBy === k}">${n}</button>`).join("")}</div></div>
    ${svg}${shifts}`;
  wireSec(el, "taste", renderTaste);
  el.querySelectorAll("[data-taste]").forEach(b => b.onclick = () => { tasteBy = b.dataset.taste; renderTaste(); });
}

// ---------- Franchises (Overview) ----------
// Series of films you've started (from data/collections.json): seen 4 of 7, closest to finished first, with the next one to add.
function franchiseRows() {
  const yNow = new Date().getFullYear(), hl = hiddenLists();
  const hiddenSeen = new Set(hl.seen.map(e => String(e.tmdb))), hiddenNo = new Set(hl.dismissed.map(e => String(e.tmdb)));
  const rows = Object.entries(collectionsData).map(([cid, c]) => {
    const parts = (c.parts || []).map((p, n) => {
      const logged = seenPart(p), marked = !logged && hiddenSeen.has(String(p.tmdb));
      return { p, n, logged, marked, seen: logged || marked, skip: !logged && !marked && hiddenNo.has(String(p.tmdb)), out: !!p.year && +p.year <= yNow };
    });
    const released = parts.filter(x => x.out && !x.skip), seen = released.filter(x => x.seen).length;
    const next = released.find(x => !x.seen);
    return { cid, name: c.name.replace(/\s+Collection$/, ""), parts, total: released.length, seen, next };
  }).filter(r => r.parts.some(x => x.logged) && r.total >= 2).sort((a, b) => (a.seen === a.total) - (b.seen === b.total) || b.seen / b.total - a.seen / a.total || b.total - a.total);
  return rows;
}
// Lists → Franchises (renders into #franch inside the Lists tab). Each series folds; all closed when the page loads.
let frOpenCid = null, frDoneOpen = false, frDoneAuto = null;          // which series is open (none when the page loads)
let frW = innerWidth;
addEventListener("resize", () => { if (frOpenCid && Math.abs(innerWidth - frW) > 40 && $("#franch")) { frW = innerWidth; renderFranchises(); } });
function renderFranchises() {
  const el = $("#franch");
  if (!el) return;
  const rows = franchiseRows();
  if (!rows.length) { el.innerHTML = `<div class="sg-empty">Film series show up here once you've logged a movie that's part of one (Bond, Fast &amp; Furious…).</div>`; return; }
  const done = rows.filter(r => r.seen >= r.total), shown = rows.filter(r => r.seen < r.total);
  if (frOpenCid && !rows.some(r => r.cid === frOpenCid)) frOpenCid = null;
  // Just finished the open series: open Finished once so it stays in view (after that, Finished stays as you leave it).
  if (frOpenCid && frDoneAuto !== frOpenCid && done.some(r => r.cid === frOpenCid)) { frDoneOpen = true; frDoneAuto = frOpenCid; }
  const listed = x => towatch.some(t => t.type === "Movie" && (String(t.tmdb || "") === x.p.tmdb || (normTitle(t.title) === normTitle(x.p.title) && String(t.year) === x.p.year)));
  // One card per series: a fanned stack of its posters, the name and a progress bar. Click → every film, in a panel under that row.
  const card = r => {
    const stack = r.parts.filter(x => posterOk(x.p.poster)).slice(0, 3), open = frOpenCid === r.cid;
    return `<button class="frc${open ? " open" : ""}${r.seen >= r.total ? " done" : ""}" type="button" data-frc="${esc(r.cid)}" aria-expanded="${open}" title="${esc(r.name)}: ${r.seen} of ${r.total} seen">
      <span class="frc-stack n${stack.length}">${stack.length ? stack.map(x => `<img src="${esc(x.p.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">`).join("") : `<span class="wph">${esc(r.name)}</span>`}
        ${r.seen >= r.total ? `<span class="lcheck" title="All seen">✓</span>` : ""}</span>
      <b>${esc(r.name)}</b><span class="frc-prog"><span class="eprog-bar"><span style="width:${(r.seen / r.total * 100).toFixed(1)}%"></span></span><small>${r.seen}/${r.total}</small></span></button>`;
  };
  const panel = r => {
    const nx = r.next, nxOn = nx && listed(nx);
    return `<div class="frp" id="frp" role="region" aria-label="${esc(r.name)}">
      <div class="frp-head"><b>${esc(r.name)}</b><span class="fr-n">${r.seen} of ${r.total} seen</span><span style="flex:1"></span>
        ${!nx ? `<span class="pill ok-pill">All seen ✓</span>` : nxOn ? `<span class="tiny">★ ${esc(nx.p.title)} is on To Watch</span>`
          : slug ? `<button class="btn ghost fr-add" type="button" data-fradd2="${esc(r.cid)}|${nx.n}" title="Add ${esc(nx.p.title)} to To Watch">＋ Next: ${esc(nx.p.title)}</button>` : `<span class="tiny">Next: ${esc(nx.p.title)}</span>`}
        <button class="x" type="button" data-frclose aria-label="Close">×</button></div>
      <div class="fr-strip">${r.parts.map(x => {
          const ref = `${r.cid}|${x.n}`, onList = listed(x);
          // Hover (or ⋯ on touch) for anything not logged: + To Watch, Seen it, Not interested, or undo those.
          const menu = !slug || x.logged ? "" : `<div class="fr-menu" role="menu">
            ${x.marked || x.skip ? `<button type="button" role="menuitem" data-frundo="${esc(ref)}">${x.marked ? "Not seen after all" : "Interested after all"}</button>`
              : `${onList ? `<span class="fr-mi">On To Watch</span>` : `<button type="button" role="menuitem" data-fradd2="${esc(ref)}">＋ To Watch</button>`}
                 ${x.p.tmdb ? `<button type="button" role="menuitem" data-frhide="${esc(ref)}" data-why="seen">✓ Seen it</button>
                 <button type="button" role="menuitem" data-frhide="${esc(ref)}" data-why="dismissed">Not interested</button>` : ""}`}</div>
            <button class="fr-dots" type="button" aria-label="Options for ${esc(x.p.title)}" data-frdots>⋯</button>`;
          return `<div class="fr-part${x.skip ? " skip" : ""}">
          <button class="pick-tile${x.seen ? " seen" : ""}${x.out ? "" : " soon"}" type="button" data-dk="colpart" data-dr="${esc(ref)}" title="${esc(x.p.title)}${x.p.year ? ` (${x.p.year})` : " (coming)"}${x.marked ? " · marked as seen" : x.skip ? " · not interested" : ""}">
          ${posterOk(x.p.poster) ? `<img src="${esc(x.p.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="wph">${esc(x.p.title)}</span>`}
          ${x.logged ? `<span class="lcheck" title="Watched">✓</span>` : x.marked ? `<span class="lcheck marked" title="Marked as seen">✓</span>` : x.skip ? `<span class="lcheck skipx" title="Not interested">✕</span>` : ""}</button>
          <span class="frp-t">${esc(x.p.title)}${x.p.year ? ` <small>${esc(x.p.year)}</small>` : ` <small>coming</small>`}</span>${menu}</div>`; }).join("")}</div></div>`;
  };
  el.innerHTML = `<p class="note">${shown.length} in progress, closest to finished first. Click a series to see its films; hover a film (or tap ⋯) for To Watch, Seen it or Not interested.</p>
    <div class="frc-grid" data-grid="go">${shown.map(card).join("") || `<p class="tiny">Every series you've started is finished.</p>`}</div>
    ${done.length ? `<div class="fr-done${frDoneOpen ? " open" : ""}"><button class="fr-done-head" type="button" id="fr-done" aria-expanded="${frDoneOpen}"><span class="chev" aria-hidden="true">▸</span><h3>Finished</h3><span class="pill">${done.length}</span><span class="fr-done-act">${frDoneOpen ? "Hide" : "Show"}</span></button>
      ${frDoneOpen ? `<div class="frc-grid" data-grid="done">${done.map(card).join("")}</div>` : ""}</div>` : ""}`;
  // The open series' panel goes after the last card in its row, so it opens right under it.
  const openCard = frOpenCid && el.querySelector(`[data-frc="${CSS.escape(frOpenCid)}"]`);
  if (openCard) {
    const r = rows.find(x => x.cid === frOpenCid), cards = [...openCard.parentElement.querySelectorAll(".frc")];
    const top = openCard.offsetTop, last = cards.filter(c => c.offsetTop === top).pop();
    last.insertAdjacentHTML("afterend", panel(r));
  }
  el.querySelector("#fr-done") && (el.querySelector("#fr-done").onclick = () => {
    frDoneOpen = !frDoneOpen;
    if (!frDoneOpen && done.some(r => r.cid === frOpenCid)) frOpenCid = null;      // closing Finished closes its open series too
    renderFranchises();
  });
  el.querySelectorAll("[data-frc]").forEach(c => c.onclick = () => {
    frOpenCid = frOpenCid === c.dataset.frc ? null : c.dataset.frc; renderFranchises();
    const p = $("#frp"); if (p) { const r = p.getBoundingClientRect(); if (r.bottom > innerHeight) p.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
  });
  const cl = el.querySelector("[data-frclose]"); if (cl) cl.onclick = () => { frOpenCid = null; renderFranchises(); };
  el.querySelectorAll("[data-fradd2]").forEach(b => b.onclick = async () => {
    if (!getToken()) { openDlg(addForm); return; }
    b.disabled = true;
    try { await addToWatchQuick(colPartAt(b.dataset.fradd2)); b.textContent = "Added ✓"; } catch (ex) { b.disabled = false; alertBox(esc(ex.message)); }
  });
  el.querySelectorAll("[data-frdots]").forEach(b => b.onclick = e => {
    e.stopPropagation();
    const part = b.closest(".fr-part"), was = part.classList.contains("menu-open");
    el.querySelectorAll(".fr-part.menu-open").forEach(x => x.classList.remove("menu-open"));
    part.classList.toggle("menu-open", !was);
  });
  // Seen it / Not interested: the same lists as on Suggested (bottom of To Watch), with Undo for 5 seconds.
  el.querySelectorAll("[data-frhide]").forEach(b => b.onclick = async () => {
    if (!getToken()) { openDlg(addForm); return; }
    const x = colPartAt(b.dataset.frhide), why = b.dataset.why;
    noteHidden(x, why); renderFranchises(); renderHiddenButtons();
    try {
      await submitIssue(`Dismiss suggestion: ${x.title}`, null, [["Title", x.title], ["TMDB ID", String(x.tmdb)], ["Reason", why === "seen" ? "seen" : "not interested"],
        ["Type", "Movie"], ["Year", String(x.year || "")], ["Poster", posterOk(x.poster) ? x.poster : ""]],
        why === "seen" ? `${x.title} (seen it)` : `${x.title} (not interested)`, { undo: true });
    } catch (ex) { unNoteHidden(x.tmdb); renderFranchises(); renderHiddenButtons(); alertBox(`Couldn't update ${esc(x.title)}: ${esc(ex.message)}`); }
  });
  el.querySelectorAll("[data-frundo]").forEach(b => b.onclick = async () => {
    if (!getToken()) { openDlg(addForm); return; }
    const x = colPartAt(b.dataset.frundo), t = String(x.tmdb), mark = () => {
      const p = hidPending(); p.add = p.add.filter(a => a.tmdb !== t); p.undo = p.undo.filter(u => u.tmdb !== t); p.undo.push({ tmdb: t, t: Date.now() }); saveHidPending(p); };
    const before = JSON.stringify(hidPending());
    mark(); renderFranchises(); renderHiddenButtons();
    try { await submitIssue(`Unhide suggestion: ${x.title}`, null, [["Title", x.title], ["TMDB ID", t]], `${x.title} (back in the series)`, { undo: true }); }
    catch (ex) { try { saveHidPending(JSON.parse(before)); } catch {} renderFranchises(); renderHiddenButtons(); alertBox(`Couldn't update ${esc(x.title)}: ${esc(ex.message)}`); }
  });
}

// ---------- Backup ----------
// Everything you've entered (logs, To Watch, lists, likes, settings, what you've hidden) in one .zip, the same files
// as the repo's data folder. Lookups that rebuild themselves (details, people, leaving dates…) are left out.
const BACKUP_SKIP = /^(details|details-extra|people|leaving|collections|theaters|jellyfin|new-arrivals|arrivals-seen|new-seasons|suggestions|push-subs|push-sent|push-key)\.(json|csv)$/;
const BACKUP_FALLBACK = ["movies.csv", "tv.csv", "towatch.csv", "settings.json", "hidden.json", "lists.json", "likes.json", "jellyfin-plays.json", "top10.json"];
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function makeZip(files) {           // [{ name, text }] → Blob (stored, no compression: tiny files, no library needed)
  const enc = new TextEncoder(), parts = [], dir = [];
  const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)), dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, dt, 2], [12, dd, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2], [28, 0, 2]]
      .forEach(([o, v, n]) => n === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true));
    const c = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, dt, 2], [14, dd, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4],
     [28, name.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]]
      .forEach(([o, v, n]) => n === 4 ? c.setUint32(o, v, true) : c.setUint16(o, v, true));
    parts.push(h, name, data); dir.push(c, name);
    off += 30 + name.length + data.length;
  }
  const size = dir.reduce((t, x) => t + x.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, off, 4], [20, 0, 2]]
    .forEach(([o, v, n]) => n === 4 ? e.setUint32(o, v, true) : e.setUint16(o, v, true));
  return new Blob([...parts, ...dir, e], { type: "application/zip" });
}
async function backup(btn) {
  btn.disabled = true; const label = btn.innerHTML; const st = btn.querySelector(".st") || btn; const was = st.innerHTML; st.textContent = "Preparing backup…";
  try {
    let names;
    try { names = (await gh("/contents/data")).filter(f => f.type === "file").map(f => f.name); } catch { names = []; }
    if (!names.length) names = BACKUP_FALLBACK;
    names = names.filter(n => /\.(csv|json)$/.test(n) && !BACKUP_SKIP.test(n));
    const files = (await Promise.all(names.map(async n => ({ name: `data/${n}`, text: await fetchText(`data/${n}`).catch(() => "") })))).filter(f => f.text);
    files.push({ name: "README.txt", text: `WatchLog backup of ${slug}, ${new Date().toLocaleString()}.\n\nTo restore, upload the files in data/ to the data folder of your WatchLog repository on GitHub (Add file → Upload files).\nDetails, posters and streaming info aren't included; they rebuild on their own within a day.\n` });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(makeZip(files)); a.download = `watchlog-backup-${todayISO()}.zip`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    alertBox(`Backup downloaded: ${plural(files.length - 1, "file")} (${files.filter(f => /\.csv$/.test(f.name)).map(f => f.name.slice(5)).join(", ")} and the rest).`, true);
  } catch (ex) { alertBox(`Couldn't make the backup: ${esc(ex.message)}`); }
  finally { btn.disabled = false; st.innerHTML = was; btn.innerHTML = label; }
}
$("#backup-link").onclick = e => backup(e.currentTarget);

// ---------- Recent changes (undo any time) ----------
// Every change made on the site is a GitHub issue, so the last 30 days of them are the history (on any device).
// Undo sends the opposite change. Log entries aren't undone here: edit or delete them from the log.
const chDlg = $("#changes"), CH_DONE = "watchlog-undone";
const chUndone = () => { try { return JSON.parse(localStorage.getItem(CH_DONE) || "{}") || {}; } catch { return {}; } };
const parseBody = body => { const out = {}; let k = null; (body || "").replace(/\r\n/g, "\n").split("\n").forEach(line => {
  const m = line.match(/^###\s+(.*)$/); if (m) { k = m[1].trim(); out[k] = ""; } else if (k) out[k] += (out[k] ? "\n" : "") + line; });
  Object.keys(out).forEach(x => { out[x] = out[x].trim(); if (out[x] === "_No response_") out[x] = ""; }); return out; };
const CH_SKIP = /^(Import history|Save top|Update settings)/;
function chDescribe(t, f) {
  const name = t.replace(/^[^:]+:\s*/, "");
  const m = [[/^Add to watch:/, `Added ${name} to To Watch`], [/^Delete to watch:/, `Removed ${name} from To Watch`],
    [/^Dismiss suggestion:/, f.Reason === "seen" ? `Marked ${name} Seen it${f.Rating ? ` · ${starsText(+f.Rating)}` : ""}` : `Marked ${name} Not interested`],
    [/^Unhide suggestion:/, `Took ${name} off Seen it / Not interested`],
    [/^Rate seen batch:/, `Rated ${f.Count || "several"} Seen it titles in one save (Rate them all)`],
    [/^Rate seen:/, "Seasons" in f && !("Rating" in f) ? `${name.replace(/ \(seasons\)$/, "")}: seasons seen ${f.Seasons ? `S${f.Seasons.replace(/,/g, ", S")}` : "cleared"}` : f.Rating ? `Rated ${name} ${starsText(+f.Rating)}` : `Cleared the rating on ${name}`],
    [/^Edit to watch:/, "Seen Seasons" in f ? `${name}: seasons seen ${f["Seen Seasons"] ? `S${f["Seen Seasons"].replace(/,/g, ", S")}` : "cleared"}` : `Changed ${name} on To Watch`],
    [/^Bulk suggestions:/, ({ unhide: "Didn't watch", seen: "Marked Seen it", dismissed: "Not interested", towatch: "Added to To Watch" }[f.Action] || "Changed") + `: ${(() => { try { const it = JSON.parse(f.Items || "[]"); return it.length === 1 ? it[0].title : plural(it.length, "title"); } catch { return name; } })()}`],
    [/^Bulk to watch:/, `To Watch: ${name}`], [/^Add movie:/, `Logged ${name}`], [/^Add TV:/, `Logged ${name}`],
    [/^Edit (movie|TV):/, `Edited ${name} in your log`], [/^Delete (movie|TV):/, `Deleted ${name} from your log`], [/^Finish (movie|TV):/, `Finished ${name}`],
    [/^Rate entry:/, `Rated ${name}${f.Rating ? ` ${starsText(+f.Rating)}` : ""}`]].find(([re]) => re.test(t));
  return m ? m[1] : t;
}
// What would undo it: { title, fields, describe } or a note why not.
function chUndo(iss, f, older) {
  const t = iss.title, name = t.replace(/^[^:]+:\s*/, ""), prev = (re, key, match) => { const o = older.find(x => re.test(x.title) && match(x.f) && key in x.f); return o ? o.f[key] : ""; };
  if (/^Add to watch:/.test(t)) {
    const i = towatch.find(x => normTitle(x.title) === normTitle(f.Title || name) && (!f.Type || x.type === (f.Type === "TV" ? "TV" : "Movie")));
    return i ? { title: `Delete to watch: ${i.title}`, fields: [["Row", String(i.row)], ["Original", JSON.stringify(i.orig)]], describe: `removing ${i.title}` } : { note: "No longer on To Watch" };
  }
  if (/^Delete to watch:/.test(t)) {
    let o = {}; try { o = JSON.parse(f.Original || "{}"); } catch {}
    if (!o.Title) return { note: "" };
    if (towatch.some(x => normTitle(x.title) === normTitle(o.Title))) return { note: "Back on To Watch" };
    return { title: `Add to watch: ${o.Title}`, fields: [["Title", o.Title], ["Type", o.Type || "Movie"], ["Year", o.Year || ""], ["Notes", ""], ["IMDb Link", ""], ["Priority", "none"]], describe: `${o.Title} (back on To Watch)` };
  }
  if (/^Dismiss suggestion:/.test(t)) {
    const tm = String(f["TMDB ID"] || ""), h = hiddenLists(), on = [...h.seen, ...h.dismissed].some(e => String(e.tmdb) === tm);
    return on ? { title: `Unhide suggestion: ${f.Title || name}`, fields: [["Title", f.Title || name], ["TMDB ID", tm]], describe: `${f.Title || name} (put back)` } : { note: "Already taken off" };
  }
  if (/^Unhide suggestion:/.test(t)) {
    const tm = String(f["TMDB ID"] || ""), reason = prev(/^Dismiss suggestion:/, "Reason", g => String(g["TMDB ID"]) === tm) || "seen";
    const h = hiddenLists(); if ([...h.seen, ...h.dismissed].some(e => String(e.tmdb) === tm)) return { note: "Already back" };
    return { title: `Bulk suggestions: ${f.Title || name}`, fields: [["Action", reason === "seen" ? "seen" : "dismissed"], ["Items", JSON.stringify([{ title: f.Title || name, tmdb: tm }])]], describe: `${f.Title || name} (back on ${reason === "seen" ? "Seen it" : "Not interested"})` };
  }
  if (/^Bulk suggestions:/.test(t) && ["unhide", "seen", "dismissed"].includes(f.Action)) {
    let items = []; try { items = JSON.parse(f.Items || "[]"); } catch {}
    const back = f.Action === "unhide" ? "seen" : "unhide";
    return { title: `Bulk suggestions: ${plural(items.length, "title")}`, fields: [["Action", back], ["Items", JSON.stringify(items)]], describe: back === "seen" ? `${plural(items.length, "title")} back on Seen it` : `${plural(items.length, "title")} taken off` };
  }
  if (/^Rate seen:/.test(t)) {
    const tm = String(f["TMDB ID"] || ""), base = [["Title", f.Title || name], ["TMDB ID", tm], ["Type", f.Type || ""]], same = g => String(g["TMDB ID"]) === tm;
    if ("Seasons" in f && !("Rating" in f)) { const p = prev(/^Rate seen:/, "Seasons", same); return { title: `Rate seen: ${f.Title || name} (seasons)`, fields: [...base, ["Seasons", p]], describe: `${f.Title || name}: seasons ${p ? `back to S${p}` : "cleared"}` }; }
    const p = prev(/^Rate seen:/, "Rating", same);
    return { title: `Rate seen: ${f.Title || name}`, fields: [...base, ["Rating", p]], describe: `${f.Title || name}: ${p ? `back to ${starsText(+p)}` : "rating cleared"}` };
  }
  if (/^Edit to watch:/.test(t) && "Seen Seasons" in f) {
    const i = towatch.find(x => normTitle(x.title) === normTitle(f.Title || name)); if (!i) return { note: "No longer on To Watch" };
    const p = prev(/^Edit to watch:/, "Seen Seasons", g => normTitle(g.Title || "") === normTitle(i.title));
    return { title: `Edit to watch: ${i.title}`, fields: [["Title", i.title], ["Type", i.type], ["Year", i.year], ["Notes", i.notes], ["IMDb Link", /^tt\d+$/.test(i.imdb) ? i.imdb : ""],
      ["Priority", i.next ? "Next up" : "none"], ["Seen Seasons", p], ["Row", String(i.row)], ["Original", JSON.stringify(i.orig)]], describe: `${i.title}: seasons ${p ? `back to S${p}` : "cleared"}` };
  }
  if (/^(Add|Edit|Finish|Delete) (movie|TV):|^Rate entry:/.test(t)) return { note: "Change it from your log" };
  if (/^Edit to watch:|^Bulk/.test(t)) return { note: "Change it from To Watch" };
  return { note: "" };
}
async function openChanges() {
  if (!getToken()) { openDlg(addForm); return; }
  const body = $("#ch-body");
  body.innerHTML = `<p class="tiny">Loading…</p>`;
  if (!chDlg.open) chDlg.showModal();
  try {
    const since = new Date(Date.now() - 30 * 86400000).toISOString(), all = [];
    for (let page = 1; page <= 3; page++) {
      const got = await gh(`/issues?state=all&since=${since}&per_page=100&sort=created&direction=desc&page=${page}`);
      all.push(...got.filter(x => !x.pull_request && new Date(x.created_at) >= new Date(since)));
      if (got.length < 100) break;
    }
    const list = all.filter(x => !CH_SKIP.test(x.title)).map(x => ({ num: x.number, title: x.title, at: new Date(x.created_at), f: parseBody(x.body) }));
    const done = chUndone();
    const rows = list.map((x, k) => ({ ...x, what: chDescribe(x.title, x.f), undo: done[x.num] ? { note: "Undone" } : chUndo(x, x.f, list.slice(k + 1)) }));
    body.innerHTML = rows.length ? `<ul class="ch-list">${rows.map((x, k) => `<li><div class="ch-t"><b>${esc(x.what)}</b><small>${esc(fmtDate(x.at, x.at.getFullYear() !== new Date().getFullYear()))} · ${esc(x.at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))}</small></div>
      ${x.undo.title ? `<button class="btn ghost" type="button" data-chundo="${k}">Undo</button>` : `<span class="tiny">${esc(x.undo.note || "")}</span>`}</li>`).join("")}</ul>`
      : `<p class="tiny">No changes in the last 30 days.</p>`;
    body.querySelectorAll("[data-chundo]").forEach(b => b.onclick = async () => {
      const x = rows[+b.dataset.chundo]; b.disabled = true; b.textContent = "Undoing…";
      try {
        await submitIssue(x.undo.title, null, x.undo.fields, `undo: ${x.undo.describe}`);
        const d = chUndone(); d[x.num] = Date.now(); try { localStorage.setItem(CH_DONE, JSON.stringify(d)); } catch {}
        b.replaceWith(Object.assign(document.createElement("span"), { className: "tiny", textContent: "Undone" }));
      } catch (ex) { b.disabled = false; b.textContent = "Undo"; alertBox(`Couldn't undo: ${esc(ex.message)}`); }
    });
  } catch (ex) { body.innerHTML = `<p class="tiny">Couldn't load your changes: ${esc(ex.message)}</p>`; }
}
$("#changes-link").onclick = openChanges;
chDlg.querySelector("[data-chclose]").onclick = () => chDlg.close();

// ---------- Swipe: go through To Watch, Suggested or Unrated one card at a time ----------
// Touch: drag the card. Keyboard: ← → ↑, 1–5 to rate (Unrated), Backspace to go back. ↶ cancels the last change if it's
// still in its 5-second Undo window (otherwise it's saved: Settings → Recent changes can undo it).
const swDlg = $("#swipe");
const SW = {
  towatch: { name: "To Watch", left: ["🗑", "Remove"], right: ["★", "Next up"], up: "Skip", rows: () => twShown.slice() },
  suggested: { name: "Suggested", left: ["🚫", "Not interested"], right: ["＋", "To Watch"], up: "Skip", extra: ["👁", "Seen it"], rows: () => visibleSuggestions() },
  unrated: { name: "Unrated", left: ["✕", "Didn't watch it"], right: ["★", "Rate"], up: "Not now", rows: () => unratedRows() },
};
let sw = null;
function openSwipe(src) {
  if (!getToken()) { openDlg(addForm); return; }
  sw = { src, deck: SW[src].rows(), at: 0, history: [], stars: 0 };
  renderSwipe(); if (!swDlg.open) swDlg.showModal();
}
function swCard(x) {
  const mine = myServices(), svcs = (x.svc || (x.streaming || []).filter(sv => mine.has(sv.toLowerCase()))).slice(0, 3);
  const mins = movieMins(x), meta = [String(x.year || "").slice(0, 4), x.type === "TV" ? "TV" : "Movie", mins ? fmtRuntime({ runtime: mins, type: "Movie" }) : "", svcs.join(", ")].filter(Boolean);
  const poster = posterOk(x.poster) ? x.poster : (detailOf(x).poster || "");
  return `<div class="sw-card" id="sw-card"><div class="sw-post">${posterOk(poster) ? `<img src="${esc(poster)}" alt="" referrerpolicy="no-referrer" draggable="false">` : `<span>${esc(x.title)}</span>`}
      <span class="sw-stamp l" id="sw-sl"></span><span class="sw-stamp r" id="sw-sr"></span><span class="sw-stamp u" id="sw-su"></span></div>
    <b class="sw-t">${esc(x.title)}</b><small>${esc(meta.join(" · "))}</small>
    ${sw.src === "unrated" ? `<div class="sw-stars" role="radiogroup" aria-label="Your rating">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-swstar="${n}" aria-label="${n} star${n > 1 ? "s" : ""}" class="${sw.stars >= n * 2 ? "on" : ""}">★</button>`).join("")}</div>` : ""}
    ${sw.src === "suggested" && x.because && x.because.length ? `<small>Because you liked ${esc(x.because.slice(0, 2).join(", "))}</small>` : ""}</div>`;
}
function renderSwipe() {
  const cfg = SW[sw.src], x = sw.deck[sw.at], left = sw.deck.length - sw.at;
  $("#sw-title").textContent = `${cfg.name} · swipe`;
  $("#sw-sub").textContent = x ? `${fmt(sw.at + 1)} of ${fmt(sw.deck.length)} · ${sw.src === "unrated" ? "tap the stars, then swipe right" : "drag the card or use the buttons"} · arrow keys work too` : "";
  if (!x) { $("#sw-body").innerHTML = `<div class="sw-done"><p>All done${sw.history.length ? ` · ${plural(sw.history.filter(h => h.act !== "up").length, "change")}` : ""}.</p>
      ${sw.history.length ? `<button class="btn ghost" type="button" data-swback>↶ Back one</button>` : ""}<button class="btn" type="button" data-swclose2>Close</button></div>`;
    const bk = $("#sw-body [data-swback]"); if (bk) bk.onclick = swBack;
    $("#sw-body [data-swclose2]").onclick = () => swDlg.close(); return; }
  sw.stars = sw.src === "unrated" ? sw.stars : 0;
  $("#sw-body").innerHTML = swCard(x) + `<div class="sw-btns">
      <button type="button" class="sw-b" data-swact="left" title="${cfg.left[1]} (←)"><span>${cfg.left[0]}</span><small>${cfg.left[1]}</small></button>
      <button type="button" class="sw-b" data-swback title="Back one (Backspace)"${sw.history.length ? "" : " disabled"}><span>↶</span><small>Back</small></button>
      <button type="button" class="sw-b" data-swact="up" title="${cfg.up} (↑)"><span>↑</span><small>${cfg.up}</small></button>
      ${cfg.extra ? `<button type="button" class="sw-b" data-swact="extra" title="${cfg.extra[1]}"><span>${cfg.extra[0]}</span><small>${cfg.extra[1]}</small></button>` : ""}
      <button type="button" class="sw-b go" data-swact="right" title="${cfg.right[1]} (→)"><span>${cfg.right[0]}</span><small>${cfg.right[1]}</small></button></div>`;
  $("#sw-body").querySelectorAll("[data-swact]").forEach(b => b.onclick = () => swDo(b.dataset.swact));
  $("#sw-body [data-swback]").onclick = swBack;
  $("#sw-body").querySelectorAll("[data-swstar]").forEach(b => b.onclick = () => { sw.stars = +b.dataset.swstar * 2; renderSwipe(); });
  const card = $("#sw-card"), post = card.querySelector(".sw-post"), x0 = {};
  card.querySelector(".sw-t").onclick = () => openDetail({ ...x, kind: x.kind === "towatch" ? "towatch" : "listitem" });
  post.onpointerdown = e => { x0.x = e.clientX; x0.y = e.clientY; x0.on = true; post.setPointerCapture(e.pointerId); card.style.transition = "none"; };
  post.onpointermove = e => {
    if (!x0.on) return;
    const dx = e.clientX - x0.x, dy = e.clientY - x0.y;
    card.style.transform = `translate(${dx}px, ${Math.min(dy, 0)}px) rotate(${dx / 18}deg)`;
    $("#sw-sl").style.opacity = Math.max(0, -dx / 110); $("#sw-sr").style.opacity = Math.max(0, dx / 110); $("#sw-su").style.opacity = Math.max(0, -dy / 110 - Math.abs(dx) / 220);
    $("#sw-sl").textContent = cfg.left[1]; $("#sw-sr").textContent = sw.src === "unrated" && sw.stars ? `${sw.stars / 2}★` : cfg.right[1]; $("#sw-su").textContent = cfg.up;
  };
  post.onpointerup = e => {
    if (!x0.on) return; x0.on = false;
    const dx = e.clientX - x0.x, dy = e.clientY - x0.y;
    card.style.transition = "transform .2s"; card.style.transform = "";
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) { openDetail({ ...x, kind: x.kind === "towatch" ? "towatch" : "listitem" }); return; }
    if (dx > 100) swDo("right"); else if (dx < -100) swDo("left"); else if (dy < -100) swDo("up");
    else ["#sw-sl", "#sw-sr", "#sw-su"].forEach(id => $(id).style.opacity = 0);
  };
}
async function swDo(act) {
  const x = sw.deck[sw.at]; if (!x) return;
  if (sw.src === "unrated" && act === "right" && !sw.stars) { const st = $("#sw-body .sw-stars"); if (st) { st.classList.remove("shake"); void st.offsetWidth; st.classList.add("shake"); } return; }
  const stars = sw.stars; sw.history.push({ at: sw.at, act }); sw.at++; sw.stars = 0; renderSwipe();
  const fake = { disabled: false, textContent: "" };
  try {
    if (act === "up") {
      if (sw.src === "unrated") {
        const key = "watchlog-unrated-skip"; let before = []; try { before = JSON.parse(localStorage.getItem(key) || "[]"); } catch {}
        try { localStorage.setItem(key, JSON.stringify([...before, x.tmdb].slice(-1000))); } catch {}
        submitIssue("Update settings: Unrated skip", null, [["Unrated Skip", x.tmdb]], `${x.title} (not now)`, { undo: true }).catch(() => {});
      }
      return;
    }
    if (sw.src === "towatch") {
      if (act === "left") await submitIssue(`Delete to watch: ${x.title}`, null, [["Row", String(x.row)], ["Original", JSON.stringify(x.orig)]], `removing ${x.title}`, { undo: true }).then(() => { twGone.add(twKey(x)); renderToWatch(); });
      else if (!x.next) { x.next = true; await submitIssue(`Edit to watch: ${x.title}`, null, [["Title", x.title], ["Type", x.type], ["Year", x.year], ["Notes", x.notes], ["IMDb Link", /^tt\d+$/.test(x.imdb) ? x.imdb : ""],
        ["Priority", "Next up"], ["Row", String(x.row)], ["Original", JSON.stringify(x.orig)]], `${x.title} as Next up`, { undo: true }).catch(ex => { x.next = false; throw ex; }); renderToWatch(); }
    } else if (sw.src === "suggested") {
      await actOnSuggestion(x.tmdb, act === "right" ? "add" : act === "extra" ? "seen" : "no", fake);
    } else if (sw.src === "unrated") {
      if (act === "left") await hsApply([x], "unhide"); else await rateUnrated(x, stars);
    }
  } catch (ex) { if (!ex.undone) alertBox(`Couldn't update ${esc(x.title)}: ${esc(ex.message)}`); }
}
function swBack() {
  const h = sw.history.pop(); if (!h) return;
  const hold = $("#activity .hold .lnk"); if (hold && h.act !== "up") hold.click();      // still waiting to send: cancel it
  else if (h.act !== "up") alertBox("That change was already saved. Undo it from Settings → Recent changes.", true);
  if (h.act === "up" && sw.src === "unrated") {
    try { const key = "watchlog-unrated-skip", l = JSON.parse(localStorage.getItem(key) || "[]"); localStorage.setItem(key, JSON.stringify(l.filter(t => t !== sw.deck[h.at].tmdb))); } catch {}
    const hl = $("#activity .hold .lnk"); if (hl) hl.click();
  }
  sw.at = h.at; renderSwipe();
}
swDlg.querySelector("[data-swclose]").onclick = () => swDlg.close();
swDlg.addEventListener("click", e => { if (e.target === swDlg) swDlg.close(); });
swDlg.addEventListener("close", () => { if (!sw) return; const s = sw.src; sw = null; if (s === "towatch") renderToWatch(); else if (s === "suggested") renderSuggestions(); else renderUnrated(); });
swDlg.addEventListener("keydown", e => {
  if (!sw || e.target.closest("input, select, textarea")) return;
  const k = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up" }[e.key];
  if (k) { e.preventDefault(); swDo(k); }
  else if (e.key === "Backspace") { e.preventDefault(); swBack(); }
  else if (sw.src === "unrated" && /^[1-5]$/.test(e.key)) { sw.stars = +e.key * 2; renderSwipe(); }
});
document.querySelectorAll("[data-swopen]").forEach(b => b.onclick = () => openSwipe(b.dataset.swopen));

// ---------- Settings (⚙ Settings at the bottom of the page) ----------
// Everything that used to be a footer link, plus My services, accent color and GitHub access. Each row opens the same
// window as before; rows hide when they don't apply (and a section with nothing in it hides too).
const setDlg = $("#settings");
function renderSettings() {
  const signed = !!getToken() && !!slug;
  $("#set-services").hidden = !slug;
  const n = (settings.services || []).length;
  $("#set-services-sub").textContent = `${n ? plural(n, "service") + " picked" : "None picked yet"}${hasJellyfin() ? " · Jellyfin connected" : ""}`;
  $("#set-accent").hidden = !slug;
  const ni = slug ? hiddenLists().dismissed.length : 0;
  $("#set-notint").hidden = !slug;
  $("#set-notint-sub").textContent = ni ? `${plural(ni, "title")} you skipped · put any back` : "Nothing skipped yet";
  let cur = ""; try { cur = localStorage.getItem("watchlog-accent") || ""; } catch {}
  const acc = $("#set-accent .set-acc");
  acc.innerHTML = ACCENTS.map(([v, name, sw]) => `<button type="button" role="radio" aria-checked="${cur === v}" aria-label="${name}" title="${name}" data-acc="${v}" style="background:${sw || v}"></button>`).join("");
  acc.querySelectorAll("[data-acc]").forEach(b => b.onclick = async () => { await setAccent(b.dataset.acc); renderSettings(); });
  $("#set-token").hidden = !slug;
  $("#set-token-sub").textContent = signed ? "Signed in on this device · change the token" : "Not signed in on this device · sign in to add and change things";
  setDlg.querySelectorAll("[data-sec]").forEach(sec => sec.hidden = ![...sec.querySelectorAll(".set-row")].some(r => !r.hidden));
}
function openSettings() { if (typeof syncInstallUI === "function") syncInstallUI(); renderSettings(); if (!setDlg.open) setDlg.showModal(); }
$("#settings-link").onclick = openSettings;
setDlg.querySelector("[data-setclose]").onclick = () => setDlg.close();
setDlg.addEventListener("click", e => { if (e.target === setDlg) setDlg.close(); });
// Rows that open another window close Settings first (the backup row stays: it just downloads).
["#changes-link", "#imp-link", "#lbx-link", "#notif-link", "#install-link"].forEach(id => $(id).addEventListener("click", () => { if (setDlg.open) setDlg.close(); }, true));
$("#set-services").onclick = () => { setDlg.close(); $("#my-services-btn").onclick(); };
$("#set-notint").onclick = () => { setDlg.close(); const d = $("#notint-dlg"); d.showModal(); renderHidSec("notint"); d.scrollTop = 0; };
$("#notint-dlg").querySelector("[data-niclose]").onclick = () => $("#notint-dlg").close();
$("#notint-dlg").addEventListener("click", e => { if (e.target === $("#notint-dlg")) $("#notint-dlg").close(); });
$("#set-token").onclick = () => { setDlg.close(); openDlg(tokenForm); };
chDlg.addEventListener("click", e => { if (e.target === chDlg) chDlg.close(); });

// ---------- Top 10 of the year (Overview) ----------
// Starts as your 10 highest-rated titles of the year; drag (or ↑ ↓) to rank, × to drop one, ＋ to add. Save keeps it in
// data/top10.json, movies and TV apart. Share image makes a card like Year in review.
let topData = {}, topKind = "movies", topDraft = null;          // topDraft: { y, kind, keys } while editing
const topKey = i => i.kind === "season" ? `${/^tt\d+$/.test(i.imdb || "") ? i.imdb : normTitle(i.title)}|S${i.season}`
  : (/^tt\d+$/.test(i.imdb || "") ? i.imdb : `m:${normTitle(i.title)}|${i.year || ""}`);
function topPool(kind, y) {
  // Only first-time watches (Status "New"): rewatches and unsure ones don't go in the Top 10.
  const src = (kind === "tv" ? seasons.filter(s => s.state === "Finished" && s.countYear === y) : movies.filter(m => m.countYear === y && m.state !== "Watching")).filter(i => i.status === "New");
  const best = new Map();
  for (const i of src) { const k = topKey(i), b = best.get(k); if (!b || (i.rating || 0) > (b.rating || 0)) best.set(k, i); }
  return [...best.values()].sort((a, b) => (b.rating || 0) - (a.rating || 0) || (b.date || 0) - (a.date || 0));
}
function topCurrent(kind, y) {
  const pool = topPool(kind, y), byKey = new Map(pool.map(i => [topKey(i), i]));
  const saved = ((topData[y] || {})[kind] || []).map(e => byKey.get(e.k)).filter(Boolean);
  const keys = topDraft && topDraft.y === y && topDraft.kind === kind ? topDraft.keys
    : saved.length ? saved.map(topKey) : pool.slice(0, 10).map(topKey);
  return { pool, list: keys.map(k => byKey.get(k)).filter(Boolean), saved: saved.length > 0, dirty: !!(topDraft && topDraft.y === y && topDraft.kind === kind) };
}
function renderTop10() {
  const el = $("#top10"), y = state.year;
  const mv = topCurrent("movies", y), tv = topCurrent("tv", y);
  el.hidden = !mv.pool.length && !tv.pool.length;
  if (el.hidden) return;
  if (!(topKind === "tv" ? tv : mv).pool.length) topKind = topKind === "tv" ? "movies" : "tv";
  const cur = topKind === "tv" ? tv : mv;
  const head = secHead("top10", `Top 10 of ${y}`, [mv.saved ? "movies ranked" : "", tv.saved ? "TV ranked" : ""].filter(Boolean).join(" · ") || "not ranked yet");
  if (!secOpen.top10) { el.innerHTML = head; wireSec(el, "top10", renderTop10); return; }
  const setDraft = keys => { topDraft = { y, kind: topKind, keys }; renderTop10(); };
  const keys = cur.list.map(topKey), rest = cur.pool.filter(i => !keys.includes(topKey(i)));
  const label = i => i.kind === "season" ? `${i.title} · Season ${i.season}` : i.title;
  el.innerHTML = head + `<div class="card-head sec-sub"><p class="note">Only titles marked New. ${cur.saved || cur.dirty ? "Drag to reorder, or use ↑ ↓." : `Starting from your highest-rated ${topKind === "tv" ? "seasons" : "movies"} of ${y}. Drag to reorder, then Save.`}</p>
      <div class="tw-acts" style="gap:8px;flex-wrap:wrap"><div class="tabs mini" role="tablist" aria-label="Top 10 of">
        <button class="tab" role="tab" data-topk="movies" aria-selected="${topKind === "movies"}"${mv.pool.length ? "" : " disabled"}>Movies</button>
        <button class="tab" role="tab" data-topk="tv" aria-selected="${topKind === "tv"}"${tv.pool.length ? "" : " disabled"}>TV</button></div>
        ${slug && cur.pool.length > 2 ? `<button class="btn ghost" type="button" id="top-duel" title="Settle ties: pick the better of two, a few times">⚖️ Rank by picking</button>` : ""}
        <button class="btn ghost" type="button" id="top-share"${cur.list.length ? "" : " disabled"}>Share image</button></div></div>
    <ol class="top-list">${cur.list.map((i, n) => `<li class="top-row" draggable="${!!slug}" data-topi="${n}">
      <b class="top-n${n < 3 ? " podium" : ""}">${n + 1}</b>
      <button class="pbtn" type="button" ${openAttrs(i)} tabindex="-1" aria-hidden="true">${posterOk(i.poster) ? `<img src="${esc(wallImg(i.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>
      <span class="top-t"><button class="tlink" type="button" ${openAttrs(i)}>${esc(label(i))}</button><small>${starsHTML(i.rating)}${i.year && i.kind === "movie" ? ` · ${esc(i.year)}` : ""}</small></span>
      ${slug ? `<span class="top-acts"><button class="ib" type="button" data-topup="${n}" aria-label="Move up"${n ? "" : " disabled"}>↑</button><button class="ib" type="button" data-topdn="${n}" aria-label="Move down"${n < cur.list.length - 1 ? "" : " disabled"}>↓</button><button class="ib" type="button" data-toprm="${n}" aria-label="Remove">×</button><span class="top-grip" aria-hidden="true">⋮⋮</span></span>` : ""}
    </li>`).join("")}</ol>
    ${slug ? `<div class="top-foot">${cur.list.length < 10 && rest.length ? `<select id="top-add" aria-label="Add a title"><option value="">＋ Add a title…</option>${rest.map(i => `<option value="${esc(topKey(i))}">${esc(label(i))} (${i.rating ?? "–"})</option>`).join("")}</select>` : ""}
      <span style="flex:1"></span>${cur.dirty ? `<button class="btn ghost" type="button" id="top-reset">Discard changes</button>` : ""}
      ${cur.dirty || !cur.saved ? `<button class="btn" type="button" id="top-save"${cur.list.length ? "" : " disabled"}>Save</button>` : `<span class="tiny">Saved ✓</span>`}</div>` : ""}`;
  wireSec(el, "top10", renderTop10);
  el.querySelectorAll("[data-topk]").forEach(b => b.onclick = () => { topKind = b.dataset.topk; renderTop10(); });
  const du = el.querySelector("#top-duel"); if (du) du.onclick = () => startDuel(topKind, y);
  const move = (from, to) => { const k = [...keys]; const [x] = k.splice(from, 1); k.splice(to, 0, x); setDraft(k); };
  el.querySelectorAll("[data-topup]").forEach(b => b.onclick = () => move(+b.dataset.topup, +b.dataset.topup - 1));
  el.querySelectorAll("[data-topdn]").forEach(b => b.onclick = () => move(+b.dataset.topdn, +b.dataset.topdn + 1));
  el.querySelectorAll("[data-toprm]").forEach(b => b.onclick = () => setDraft(keys.filter((_, n) => n !== +b.dataset.toprm)));
  let dragFrom = null;
  el.querySelectorAll(".top-row[draggable=true]").forEach(r => {
    r.ondragstart = e => { dragFrom = +r.dataset.topi; r.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", r.dataset.topi); } catch {} };
    r.ondragend = () => r.classList.remove("dragging");
    r.ondragover = e => { e.preventDefault(); r.classList.add("over"); };
    r.ondragleave = () => r.classList.remove("over");
    r.ondrop = e => { e.preventDefault(); r.classList.remove("over"); if (dragFrom !== null && dragFrom !== +r.dataset.topi) move(dragFrom, +r.dataset.topi); dragFrom = null; };
  });
  const add = el.querySelector("#top-add"); if (add) add.onchange = () => { if (add.value) setDraft([...keys, add.value]); };
  const reset = el.querySelector("#top-reset"); if (reset) reset.onclick = () => { topDraft = null; renderTop10(); };
  const save = el.querySelector("#top-save");
  if (save) save.onclick = async () => {
    if (!getToken()) { openDlg(addForm); return; }
    const kind = topKind, items = cur.list.map(i => ({ k: topKey(i), t: label(i) })), before = (topData[y] || {})[kind];
    topData[y] = { ...(topData[y] || {}), [kind]: items }; topDraft = null; renderTop10();
    try { await submitIssue(`Save top: ${y} ${kind === "tv" ? "TV" : "movies"}`, null, [["Year", String(y)], ["Kind", kind], ["Items", JSON.stringify(items)]], `your ${y} top 10 (${kind === "tv" ? "TV" : "movies"})`, { undo: true }); }
    catch (ex) { topData[y][kind] = before; if (!before) delete topData[y][kind]; topDraft = { y, kind, keys: items.map(x => x.k) }; renderTop10(); alertBox(`Couldn't save your top 10: ${esc(ex.message)}`); }
  };
  el.querySelector("#top-share").onclick = () => {
    topShare = { y, kind: topKind, items: cur.list.map(i => ({ title: label(i), poster: i.poster, rating: i.rating })) };
    shareMode = "top"; $("#sh-title").textContent = `Share your top 10`;
    shDlg.showModal(); renderShare();
  };
}
async function drawTopShare(size) {
  const t = topShare, W = 1080, H = size === "story" ? 1920 : 1080, M = 64, story = size === "story";
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const c = cv.getContext("2d"), font = getComputedStyle(document.body).fontFamily, F = (w, px) => `${w} ${px}px ${font}`;
  const imgs = await Promise.all(t.items.map(i => loadImg(i.poster)));
  c.fillStyle = "#121212"; c.fillRect(0, 0, W, H);
  if (imgs[0]) { c.save(); c.globalAlpha = .2; c.filter = "blur(30px)"; c.drawImage(imgs[0], -60, -60, W + 120, H * .6); c.restore(); }
  const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "rgba(18,18,18,.3)"); g.addColorStop(.5, "rgba(18,18,18,.85)"); g.addColorStop(1, "#121212");
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  let y = story ? 140 : 84;
  c.fillStyle = "#8fb8ff"; c.font = F(700, story ? 30 : 24); c.fillText("WATCHLOG", M, y);
  y += story ? 84 : 62; c.fillStyle = "#fff"; c.font = F(800, story ? 78 : 56);
  c.fillText(`My top 10 of ${t.y}`, M, y);
  y += story ? 56 : 44; c.fillStyle = "#b4b2a9"; c.font = F(500, story ? 34 : 28); c.fillText(t.kind === "tv" ? "TV" : "Movies", M, y);
  const cols = 5, rows = 2, gap = story ? 22 : 18, top = y + (story ? 60 : 36);
  const tw = (W - 2 * M - gap * (cols - 1)) / cols, th = tw * 1.5, labelH = story ? 100 : 64;
  t.items.slice(0, 10).forEach((it, n) => {
    const col = n % cols, row = Math.floor(n / cols), x = M + col * (tw + gap), yy = top + row * (th + labelH + gap);
    c.save(); roundRect(c, x, yy, tw, th, 12); c.clip();
    if (imgs[n]) c.drawImage(imgs[n], x, yy, tw, th);
    else { c.fillStyle = "#2a2a2a"; c.fillRect(x, yy, tw, th); c.fillStyle = "#ddd"; c.font = F(600, 22); wrapText(c, it.title, tw - 24, 4).forEach((l, k) => c.fillText(l, x + 12, yy + 40 + k * 28)); }
    c.restore();
    c.fillStyle = n < 3 ? "#e0a030" : "rgba(0,0,0,.7)"; c.beginPath(); c.arc(x + 26, yy + 26, 22, 0, Math.PI * 2); c.fill();
    c.fillStyle = n < 3 ? "#111" : "#fff"; c.font = F(800, 22); c.textAlign = "center"; c.fillText(String(n + 1), x + 26, yy + 34); c.textAlign = "left";
    c.fillStyle = "#eee"; c.font = F(600, story ? 24 : 19);
    wrapText(c, it.title, tw, story ? 3 : 2).forEach((l, k) => c.fillText(l, x, yy + th + (story ? 32 : 26) + k * (story ? 29 : 23)));
  });
  return cv;
}

// ---------- Hours watched (Overview) ----------
// Movie runtimes plus finished seasons (episodes × episode length), for the year; by month where there's a date.
function titleMins(i) {
  if (i.kind === "season") return seasonMins(i);
  return i.runtime || detailOf(i).runtime || null;
}
function hoursFor(y) {
  const ms = movies.filter(m => m.countYear === y && m.state !== "Watching"), ss = seasons.filter(s => s.state === "Finished" && s.countYear === y);
  let mMin = 0, sMin = 0, unknown = 0;
  const months = Array.from({ length: 12 }, () => ({ m: 0, s: 0 }));
  for (const i of [...ms, ...ss]) {
    const min = titleMins(i);
    if (!min) { unknown++; continue; }
    if (i.kind === "season") sMin += min; else mMin += min;
    if (i.date && i.date.getFullYear() === y) months[i.date.getMonth()][i.kind === "season" ? "s" : "m"] += min;
  }
  return { mMin, sMin, total: mMin + sMin, unknown, months, n: ms.length + ss.length };
}
function renderHours() {
  const el = $("#hours"), y = state.year, h = hoursFor(y);
  el.hidden = !h.total;
  if (el.hidden) return;
  const hrs = m => Math.round(m / 60), prev = hoursFor(y - 1);
  const head = secHead("hours", "Hours watched", `${fmt(hrs(h.total))} hours in ${y}`);
  if (!secOpen.hours) { el.innerHTML = head; wireSec(el, "hours", renderHours); return; }
  const now = new Date(), weeks = y === now.getFullYear() ? Math.max(1, (now - new Date(y, 0, 1)) / (7 * 86400000)) : 52.14;
  const dated = h.months.reduce((t, x) => t + x.m + x.s, 0), max = Math.max(1, ...h.months.map(x => x.m + x.s));
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const lastMonth = y === now.getFullYear() ? now.getMonth() : 11;
  el.innerHTML = head + `<div class="hr-top sec-sub">
      <div class="kpi"><div class="label">Total</div><div class="value">${fmt(hrs(h.total))}<small> hrs</small></div></div>
      <div class="kpi"><div class="label">Movies</div><div class="value">${fmt(hrs(h.mMin))}<small> hrs</small></div></div>
      <div class="kpi"><div class="label">TV</div><div class="value">${fmt(hrs(h.sMin))}<small> hrs</small></div></div>
      <div class="kpi"><div class="label">Per week</div><div class="value">${(h.total / 60 / weeks).toFixed(1)}<small> hrs</small></div></div></div>
    ${prev.total ? `<p class="tiny">${y - 1}: ${fmt(hrs(prev.total))} hours${y === now.getFullYear() ? " in the whole year" : ""}.</p>` : ""}
    ${dated ? `<div class="hr-chart" role="img" aria-label="Hours watched per month in ${y}">${MON.slice(0, lastMonth + 1).map((m, n) => { const x = h.months[n];
        return `<div class="hr-col" title="${m}: ${hrs(x.m)} hrs of movies, ${hrs(x.s)} hrs of TV"><div class="hr-bars"><span class="hr-s" style="height:${(x.s / max * 100).toFixed(1)}%"></span><span class="hr-m" style="height:${(x.m / max * 100).toFixed(1)}%"></span></div>
          <small>${m}</small><small class="hr-v">${hrs(x.m + x.s) || ""}</small></div>`; }).join("")}</div>
      <p class="tiny"><span class="hr-key hr-m"></span> Movies <span class="hr-key hr-s"></span> TV · ${dated < h.total ? `${fmt(hrs(h.total - dated))} hours come from logs without a watch date, so they're in the total but not the months.` : ""}</p>`
      : `<p class="tiny">The month-by-month chart needs watch dates; your logs so far don't have them, so only the total is shown.</p>`}
    ${h.unknown ? `<p class="tiny">${plural(h.unknown, "title")} without a known length ${h.unknown === 1 ? "isn't" : "aren't"} counted.</p>` : ""}`;
  wireSec(el, "hours", renderHours);
}

// ---------- Shared bits for the Overview discovery sections ----------
let awardsData = {}, rewatchData = {};
const loggedImdb = id => /^tt\d+$/.test(id || "") && movies.some(m => m.imdb === id);
const onToWatch = x => towatch.some(t => (/^tt\d+$/.test(x.imdb || "") && t.imdb === x.imdb) || (x.tmdb && String(t.tmdb || "") === String(x.tmdb))
  || (normTitle(t.title) === normTitle(x.title) && (!x.year || !t.year || String(t.year) === String(x.year))));
const tmdbPoster = p => !p ? "" : /^https?:/.test(p) ? p : `https://image.tmdb.org/t/p/w342${p}`;
function discoTile(x, { seen = false, skip = false, badge = "", sub = "", svcs = "", add = true, ref = "", extra = "" } = {}) {
  const listed = !seen && !skip && onToWatch(x);
  return `<div class="dz-tile${seen ? " dz-seen" : ""}${skip ? " dz-skip" : ""}">
    <button class="pick-tile" type="button" data-dz="${esc(ref)}" title="${esc(x.title)}${x.year ? ` (${x.year})` : ""}">
      ${posterOk(x.poster) ? `<img src="${esc(wallImg(x.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="wph">${esc(x.title)}</span>`}
      ${seen ? `<span class="lcheck" title="You've seen it">✓</span>` : skip ? `<span class="lcheck skipx" title="Not interested">✕</span>` : ""}${badge}</button>
    <div class="dz-t">${esc(x.title)}${x.year ? ` <small>${esc(x.year)}</small>` : ""}</div>
    ${sub ? `<div class="dz-sub">${sub}</div>` : ""}${svcs ? `<div class="dz-svcs">${svcs}</div>` : ""}
    ${seen || skip ? "" : listed ? `<span class="tiny">On To Watch</span>` : add && slug ? `<button class="btn ghost dz-add" type="button" data-dzadd="${esc(ref)}">＋ To Watch</button>` : ""}${extra}</div>`;
}
// Wires a section's tiles: click → details, ＋ To Watch → add. items: Map ref → item.
function wireDisco(el, items, rerender) {
  el.querySelectorAll("[data-dz]").forEach(b => b.onclick = () => { const x = items.get(b.dataset.dz); if (x) openDetail(x); });
  // ✓ Seen it / Not interested (and putting one back): the shared lists at the bottom of To Watch, with Undo.
  if (rerender) {
    el.querySelectorAll("[data-dzhide]").forEach(b => b.onclick = async () => {
      const x = items.get(b.dataset.dzhide), why = b.dataset.why; if (!x || !x.tmdb) return;
      if (!getToken()) { openDlg(addForm); return; }
      noteHidden(x, why); rerender(); renderHiddenButtons();
      try {
        await submitIssue(`Dismiss suggestion: ${x.title}`, null, [["Title", x.title], ["TMDB ID", String(x.tmdb)], ["Reason", why === "seen" ? "seen" : "not interested"],
          ["Type", x.type === "TV" ? "TV" : "Movie"], ["Year", String(x.year || "")], ["Poster", posterOk(x.poster) ? x.poster : ""]], why === "seen" ? `${x.title} (seen it)` : `${x.title} (not interested)`, { undo: true });
      } catch (ex) { unNoteHidden(x.tmdb); rerender(); renderHiddenButtons(); alertBox(`Couldn't update ${esc(x.title)}: ${esc(ex.message)}`); }
    });
    el.querySelectorAll("[data-dzundo]").forEach(b => b.onclick = async () => {
      const x = items.get(b.dataset.dzundo); if (!x || !x.tmdb) return;
      if (!getToken()) { openDlg(addForm); return; }
      const t = String(x.tmdb), before = JSON.stringify(hidPending());
      const p = hidPending(); p.add = p.add.filter(a => a.tmdb !== t); p.undo = p.undo.filter(u => u.tmdb !== t); p.undo.push({ tmdb: t, t: Date.now() }); saveHidPending(p);
      rerender(); renderHiddenButtons();
      try { await submitIssue(`Unhide suggestion: ${x.title}`, null, [["Title", x.title], ["TMDB ID", t]], `${x.title} (put back)`, { undo: true }); }
      catch (ex) { try { saveHidPending(JSON.parse(before)); } catch {} rerender(); renderHiddenButtons(); alertBox(`Couldn't update ${esc(x.title)}: ${esc(ex.message)}`); }
    });
  }
  el.querySelectorAll("[data-dzadd]").forEach(b => b.onclick = async () => {
    const x = items.get(b.dataset.dzadd); if (!x) return;
    if (!getToken()) { openDlg(addForm); return; }
    if (el.id === "coming") {                        // Coming soon: it moves to To Watch, so it leaves this row (Undo puts it back)
      const k = b.dataset.dzadd; comingAdded(k, true); renderComing();
      try { await addToWatchQuick(x, { undo: true }); }
      catch (ex) { comingAdded(k, false); renderComing(); if (!ex.undone) alertBox(esc(ex.message)); }
      return;
    }
    b.disabled = true;
    try { await addToWatchQuick(x); b.textContent = "Added ✓"; } catch (ex) { b.disabled = false; alertBox(esc(ex.message)); }
  });
}
const svcLine = x => { const mine = myServices(); return (x.streaming || []).filter(sv => !mine.size || mine.has(sv.toLowerCase())).slice(0, 3).map(sv => svcBadge(x, sv, " mine")).join(""); };

// ---------- Milestones (Lists) ----------
// Famous lists (data/milestones.json, monthly): Best Picture, Palme d'Or and Golden Lion winners, TMDB Top 250.
// Seen = in your log or on Seen it. Click a card for its posters; ✓ Seen it / Not interested / ＋ To Watch like Awards.
let milesData = null, milesState = "", milesOpen = "", milesMine = false;
async function renderMilestones() {
  const el = $("#miles");
  if (!el) return;
  if (!milesState) {
    milesState = "loading"; el.innerHTML = skeletonGrid(6);
    try { milesData = JSON.parse(await fetchText("data/milestones.json") || "{}") || {}; } catch { milesData = {}; }
    milesState = "done";
    if (lsTab === "miles" && state.view === "lists") renderMilestones();
    return;
  }
  if (milesState !== "done") return;
  const lists = (milesData.lists || []).filter(l => (l.items || []).length);
  if (!lists.length) { el.innerHTML = ""; el.hidden = true; return; }
  el.hidden = false;
  const hl = hiddenLists(), hSeen = new Set(hl.seen.map(e => String(e.tmdb))), hNo = new Set(hl.dismissed.map(e => String(e.tmdb)));
  const loggedT = new Set(movies.map(m => `${normTitle(m.title)}|${m.year}`));
  const item = x => ({ kind: "listitem", type: "Movie", title: x.t, year: x.y, imdb: x.imdb, tmdb: x.tmdb, poster: x.p, streaming: x.s || [] });
  const logged = x => loggedImdb(x.imdb) || loggedT.has(`${normTitle(x.t)}|${x.y}`);
  const seen = x => logged(x) || (!!x.tmdb && hSeen.has(String(x.tmdb))), skip = x => !seen(x) && !!x.tmdb && hNo.has(String(x.tmdb));
  const mine = myServices(), onMine = x => (x.s || []).some(sv => mine.has(String(sv).toLowerCase()));
  const card = l => {
    const n = l.items.length, k = l.items.filter(seen).length, avail = l.items.filter(x => !seen(x) && !skip(x) && onMine(x)).length;
    return `<button class="ms-card${milesOpen === l.id ? " on" : ""}" type="button" data-msopen="${esc(l.id)}" aria-expanded="${milesOpen === l.id}">
      <b>${esc(l.name)}</b><span class="ms-n">${fmt(k)} <small>/ ${fmt(n)}</small></span>
      <span class="ms-bar"><i style="width:${(k / n * 100).toFixed(1)}%"></i></span>
      <small>${k === n ? "All seen 🎉" : mine.size ? `${plural(avail, "unseen title")} on your services` : `${fmt(n - k)} to go`}</small></button>`;
  };
  const open = lists.find(l => l.id === milesOpen);
  let panel = "";
  if (open) {
    const items = new Map(open.items.map((x, n) => [String(n), item(x)]));
    const shown = open.items.map((x, n) => ({ x, n })).filter(({ x }) => !milesMine || (onMine(x) && !seen(x)));
    panel = `<div class="ms-panel"><div class="ms-head"><b>${esc(open.name)}</b>
        <span class="tiny">${open.id === "tmdb250" ? "in rank order" : "newest first"} · ✓ seen · grey not seen${mine.size ? " · orange outline = on your services" : ""}</span>
        ${mine.size ? `<label class="chip ${milesMine ? "on" : "off"}"><input type="checkbox" id="ms-mine" ${milesMine ? "checked" : ""} hidden>On my services, not seen</label>` : ""}</div>
      <div class="pick-grid ms-grid">${shown.map(({ x, n }) => {
        const it = items.get(String(n)), sn = seen(x), sk = skip(x), av = !sn && !sk && onMine(x);
        return `<div class="ms-tile${sn ? " seen" : sk ? " skip" : " unseen"}${av ? " avail" : ""}">${discoTile(it, { seen: sn, skip: sk, ref: String(n), add: !sn && !sk,
          badge: open.id === "tmdb250" ? `<span class="ms-rank">#${n + 1}</span>` : x.w ? `<span class="ms-rank">${esc(x.w)}</span>` : "",
          extra: !slug || !x.tmdb || logged(x) ? "" : (hSeen.has(String(x.tmdb)) || sk) ? `<span class="dz-more"><button class="lnk" type="button" data-dzundo="${n}">${sk ? "Interested after all" : "Not seen after all"}</button></span>`
            : `<span class="dz-more"><button class="lnk" type="button" data-dzhide="${n}" data-why="seen">✓ Seen it</button><button class="lnk" type="button" data-dzhide="${n}" data-why="dismissed">Not interested</button></span>` })}</div>`;
      }).join("") || `<p class="tiny">Nothing here: everything on your services from this list is seen.</p>`}</div></div>`;
    setTimeout(() => {
      const pe = el.querySelector(".ms-panel"); if (!pe) return;
      wireDisco(pe, items, renderMilestones);
      const mm = $("#ms-mine"); if (mm) mm.closest("label").onclick = e => { e.preventDefault(); milesMine = !milesMine; renderMilestones(); };
    }, 0);
  }
  el.innerHTML = `<p class="note ls-sum">Famous lists, checked against your log and Seen it. Updated monthly${milesData.updated ? ` (last ${fmtDate(parseISO(milesData.updated), true)})` : ""}.</p>
    <div class="ms-cards">${lists.map(card).join("")}</div>${panel}`;
  el.querySelectorAll("[data-msopen]").forEach(b => b.onclick = () => { milesOpen = milesOpen === b.dataset.msopen ? "" : b.dataset.msopen; milesMine = false; renderMilestones(); });
}

// ---------- Awards season ----------
// Oscar nominees (data/awards.json, from Wikidata): which you've seen, which stream on your services.
let awardsMine = false;
function renderAwards() {
  const el = $("#awards"), a = awardsData;
  el.hidden = !a.checked;
  if (el.hidden) return;
  if (!a.films || !a.films.length) {          // the refresh couldn't find nominees: say what it tried
    el.innerHTML = secHead("awards", "Awards season", "nominees not found yet");
    if (secOpen.awards) el.insertAdjacentHTML("beforeend", `<p class="tiny sec-sub">Checked ${fmtDate(parseISO(a.checked), true)}; it tries again with each daily refresh.</p>
      <ul class="tiny">${(a.notes || []).map(n => `<li>${esc(n)}</li>`).join("")}</ul>`);
    wireSec(el, "awards", renderAwards); return;
  }
  const films = a.films.map(f => ({ ...f, kind: "listitem", type: "Movie" }));
  // Seen it / Not interested (same lists as everywhere else): marked-seen counts as seen; not interested leaves the count.
  const loggedF = f => loggedImdb(f.imdb) || related(f).logs.length > 0;
  const hl = hiddenLists(), hSeen = new Set(hl.seen.map(e => String(e.tmdb))), hNo = new Set(hl.dismissed.map(e => String(e.tmdb)));
  const marked = f => !loggedF(f) && !!f.tmdb && hSeen.has(String(f.tmdb));
  const isSeen = f => loggedF(f) || marked(f), skip = f => !isSeen(f) && !!f.tmdb && hNo.has(String(f.tmdb));
  const bpAll = films.filter(f => f.cats.some(c => c.c === "Best Picture")), bp = bpAll.filter(f => !skip(f)), seenBP = bp.filter(isSeen).length;
  const upcoming = a.year > new Date().getFullYear() || (a.year === new Date().getFullYear() && new Date().getMonth() < 3);
  const head = secHead("awards", `Awards season · ${a.ceremony}`, bp.length ? `seen ${seenBP} of ${bp.length} Best Picture nominees` : `${films.length} nominated films`);
  if (!secOpen.awards) { el.innerHTML = head; wireSec(el, "awards", renderAwards); return; }
  const mine = myServices(), onMine = f => (f.streaming || []).some(sv => mine.has(sv.toLowerCase()));
  const shown = f => !awardsMine || onMine(f) || isSeen(f);
  const items = new Map(films.map(f => [f.imdb, f]));
  const catLine = f => f.cats.map(c => `${c.won ? "🏆 " : ""}${esc(c.c)}${c.who ? ` <small>(${esc(c.who)})</small>` : ""}`).join(" · ");
  const tile = f => discoTile(f, { seen: isSeen(f), skip: skip(f), ref: f.imdb, sub: catLine(f), svcs: svcLine(f),
    badge: f.cats.some(c => c.c === "Best Picture" && c.won) ? `<span class="dz-win" title="Won Best Picture">🏆</span>` : "",
    extra: !slug || !f.tmdb || loggedF(f) ? "" : marked(f) || skip(f) ? `<span class="dz-more"><button class="lnk" type="button" data-dzundo="${esc(f.imdb)}">${marked(f) ? "Not seen after all" : "Interested after all"}</button></span>`
      : `<span class="dz-more"><button class="lnk" type="button" data-dzhide="${esc(f.imdb)}" data-why="seen">✓ Seen it</button><button class="lnk" type="button" data-dzhide="${esc(f.imdb)}" data-why="dismissed">Not interested</button></span>` });
  const other = films.filter(f => !bpAll.includes(f));
  el.innerHTML = head + `<div class="card-head sec-sub"><p class="note">${upcoming ? "" : `The ${ordinalOf(a.year - 1927)} nominations come out in late January; this switches over on its own. `}Click a poster for details. From Wikidata, checked ${fmtDate(parseISO(a.checked), true)}.</p>
      <button class="chip ${awardsMine ? "on" : "off"}" type="button" id="aw-mine" aria-pressed="${awardsMine}">On my services</button></div>
    <div class="aw-bar"><span class="eprog-bar"><span style="width:${bp.length ? seenBP / bp.length * 100 : 0}%"></span></span><span class="tiny">Best Picture: ${seenBP} of ${bp.length} seen</span></div>
    <h3 class="dz-h">Best Picture</h3><div class="dz-grid">${bpAll.filter(shown).map(tile).join("") || `<p class="tiny">None on your services.</p>`}</div>
    ${other.length ? `<h3 class="dz-h">Other nominees <small>· ${other.length}</small></h3><div class="dz-grid">${other.filter(shown).map(tile).join("") || `<p class="tiny">None on your services.</p>`}</div>` : ""}`;
  wireSec(el, "awards", renderAwards); wireDisco(el, items, renderAwards);
  el.querySelector("#aw-mine").onclick = () => { awardsMine = !awardsMine; renderAwards(); };
}
const ordinalOf = n => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" })[n % 10] || "th"}`;

// ---------- People you rate highly: what they've got coming, and how much of each director you've seen ----------
// Both use data/people.json (filmographies, loaded when one of these sections is opened).
function likedPeople() {
  const out = [];
  for (const [name, p] of Object.entries(peopleData || {})) {
    const rated = localTitlesWith(name).filter(i => Number.isFinite(i.rating));
    if (rated.length < 2) continue;
    const avg = rated.reduce((t, i) => t + i.rating, 0) / rated.length;
    out.push({ name, p, avg, n: rated.length });
  }
  return out;
}
// Gray poster shapes while something loads, instead of "Loading…".
const skeletonGrid = n => `<div class="skel-grid" aria-label="Loading" role="status">${Array.from({ length: n }, () => `<span class="skel"><i></i><b></b><b></b></span>`).join("")}</div>`;
function needPeople(el, render) {
  if (peopleData) return false;
  el.insertAdjacentHTML("beforeend", skeletonGrid(8));
  loadPeople().then(render);
  return true;
}
function renderComing() {
  const el = $("#coming");
  if (!el) return;                                   // lives on Lists; not on screen
  el.hidden = false;
  const head = secHead("coming", "Coming from people you like", "new and announced titles from directors and actors you rate highly");
  if (!secOpen.coming) { el.innerHTML = head; wireSec(el, "coming", renderComing); return; }
  el.innerHTML = head;
  wireSec(el, "coming", renderComing);
  if (needPeople(el, renderComing)) return;
  if (!crewData) { loadCrew().then(() => { if ($("#coming") && secOpen.coming) renderComing(); }); }
  const today = todayISO(), byId = new Map();
  for (const { name, p, avg } of likedPeople().filter(x => x.avg >= 7.5)) {
    for (const c of p.soon || []) {
      if (c.d && c.d.length > 4 && c.d < today && daysUntil(parseISO(c.d)) < -7) continue;   // out for over a week: gone
      if (c.d && c.d.length === 4 && c.d < today.slice(0, 4)) continue;
      const k = `${c.k}:${c.id}`, who = `${name}${p.dept === "Directing" ? " (director)" : p.dept === "Writing" ? " (writer)" : ""}`;
      if (!byId.has(k)) byId.set(k, { c, who: [], dirs: [], score: 0 });
      const e = byId.get(k); e.who.push(who); e.score = Math.max(e.score, avg);
      if (p.dept === "Directing") e.dirs.push(name);
    }
  }
  const list = [...byId.values()].map(e => ({ ...e, x: { kind: "listitem", type: e.c.k === "tv" ? "TV" : "Movie", title: e.c.t, year: e.c.y, tmdb: e.c.id, poster: tmdbPoster(e.c.p) } }))
    .filter(e => !seenCredit(e.c) && !skipCredit(e.c) && !onToWatch(e.x) && !comingAdded(`${e.c.k}:${e.c.id}`)).sort((a, b) => (a.c.d || "9999").localeCompare(b.c.d || "9999") || b.score - a.score);
  if (!list.length) { el.insertAdjacentHTML("beforeend", `<p class="tiny">Nothing announced yet. This fills in as the daily refresh updates filmographies (about a third each week).</p>`); return; }
  const items = new Map(list.map(e => [`${e.c.k}:${e.c.id}`, e.x]));
  const when = d => !d ? "Date not set" : d.length === 4 ? d : fmtDate(parseISO(d), parseISO(d).getFullYear() !== new Date().getFullYear());
  const trl = e => (crewData && crewData[`${e.c.k}/${e.c.id}`] || {}).t || "";
  const cd = e => {                                 // countdown badge (top right); 📅 in it saves a calendar event
    const d = e.c.d; if (!d || d.length === 4) return "";
    const n = daysUntil(parseISO(d));
    if (n <= 0) return `<span class="dz-cd out">Out now 🎉</span>`;
    return `<span class="dz-cd${n <= 7 ? " soon" : ""}">${n === 1 ? "tomorrow" : `in ${n} days`}</span><button type="button" class="dz-ics" data-ics="${esc(e.c.k)}:${esc(e.c.id)}" title="Add the release day to your calendar" aria-label="Add ${esc(e.c.t)} to your calendar">📅</button>`;
  };
  const tile = e => discoTile(e.x, { ref: `${e.c.k}:${e.c.id}`, sub: `${esc(when(e.c.d))}${e.c.k === "tv" ? " · TV" : ""}${cd(e) ? `<span class="dz-cdrow">${cd(e)}</span>` : "<br>"}${esc(comingCredit(e))}`,
      badge: trl(e) ? `<span class="dz-trl" role="button" tabindex="0" data-trl="${esc(trl(e))}" title="Play the trailer">▶ Trailer</span>` : "",
      extra: slug ? `<button class="btn ghost dz-no" type="button" data-dzhide="${e.c.k}:${e.c.id}" data-why="dismissed" title="Not interested" aria-label="Not interested in ${esc(e.x.title)}">🚫</button>` : "" });
  const withT = list.filter(trl).slice(0, 30), noT = list.filter(e => !trl(e)).slice(0, 30);
  const nNoT = list.filter(e => !trl(e)).length, nT = list.filter(trl).length;
  el.insertAdjacentHTML("beforeend", `<p class="note sec-sub">Upcoming titles from people whose work you rate 7.5+ on average, soonest first.</p>
    ${withT.length ? `<h3 class="cs-h">Trailer out <small>· ${nT}</small></h3><div class="dz-grid">${withT.map(tile).join("")}</div>` : ""}
    ${noT.length ? `<button class="still-toggle cs-h cs-tog" type="button" data-csnot aria-expanded="${comingNoTOpen || !withT.length}">No trailer yet <small>· ${nNoT}</small> <span aria-hidden="true">${comingNoTOpen || !withT.length ? "▾" : "▸"}</span></button>
      ${comingNoTOpen || !withT.length ? `<div class="dz-grid">${noT.map(tile).join("")}</div>` : ""}` : ""}`);
  const tog = el.querySelector("[data-csnot]"); if (tog && withT.length) tog.onclick = () => { comingNoTOpen = !comingNoTOpen; renderComing(); };
  el.querySelectorAll(".dz-grid > .dz-tile").forEach(t => { if (!t.querySelector(".dz-cd.out")) t.dataset.soon = "1"; });   // not out yet: no "Log it"
  comingIcs = new Map(list.map(e => [`${e.c.k}:${e.c.id}`, e]));
  if (!el._trl) {                                  // ▶ Trailer on a poster plays it instead of opening the details
    el._trl = true;
    const play = ev => {
      const ic = ev.target.closest("[data-ics]");
      if (ic) { ev.preventDefault(); ev.stopPropagation(); if (ev.type === "keydown" && ev.key !== "Enter" && ev.key !== " ") return; const e = comingIcs.get(ic.dataset.ics); if (e) downloadIcs(e); return; }
      const b = ev.target.closest("[data-trl]"); if (!b) return; ev.preventDefault(); ev.stopPropagation();
      if (ev.type === "keydown" && ev.key !== "Enter" && ev.key !== " ") return;
      const t = b.closest(".dz-tile"), name = t ? t.querySelector(".dz-t").childNodes[0].textContent.trim() : "";
      const url = `https://www.youtube.com/watch?v=${b.dataset.trl}`; if (!playTrailer(url, name)) window.open(url, "_blank", "noopener"); };
    el.addEventListener("click", play, true); el.addEventListener("keydown", e => { if (e.target.closest && e.target.closest("[data-trl], [data-ics]")) play(e); }, true);
  }
  wireDisco(el, items, renderComing);
}
// Titles just added from Coming soon: hidden there until To Watch's data catches up (kept 3 days).
function comingAdded(k, on) {
  let m = {}; try { m = JSON.parse(localStorage.getItem("watchlog-coming-added") || "{}") || {}; } catch {}
  const now = Date.now(); for (const [x, t] of Object.entries(m)) if (now - t > 3 * 864e5) delete m[x];
  if (on === true) m[k] = now; else if (on === false) delete m[k];
  if (on !== undefined) try { localStorage.setItem("watchlog-coming-added", JSON.stringify(m)); } catch {}
  return k in m;
}
// Under a Coming soon poster: the director (TV: creator); the actor(s) you like only until a director is announced.
function comingCredit(e) {
  const c = crewData && crewData[`${e.c.k}/${e.c.id}`], names = (c && c.n && c.n.length ? c.n : e.dirs).slice(0, 2);
  if (names.length) return `${e.c.k === "tv" ? "Created by" : "Dir."} ${names.join(", ")}`;
  return e.who.slice(0, 2).join(", ");
}
function renderDirectors() {
  const el = $("#directors");
  if (!el) return;                                   // lives on Lists; not on screen
  el.hidden = false;
  secHead("directors", "Directors", "");
  el.innerHTML = "";
  if (needPeople(el, renderDirectors)) return;
  const yNow = new Date().getFullYear();
  const rows = Object.entries(peopleData).filter(([, p]) => p.dept === "Directing").map(([name, p]) => {
    const films = (p.credits || []).filter(c => c.k === "movie" && c.y && +c.y <= yNow && !skipCredit(c));
    return { name, p, total: films.length, seen: films.filter(seenCredit).length };
  }).filter(r => r.seen >= 2 && r.total >= 3);
  if (!rows.length) { el.innerHTML = `<div class="sg-empty">This fills in once you've seen 2 or more films by the same director.</div>`; return; }
  const sorts = { seen: (a, b) => b.seen - a.seen || b.seen / b.total - a.seen / a.total, left: (a, b) => (b.total - b.seen) - (a.total - a.seen) || b.seen - a.seen,
    pct: (a, b) => b.seen / b.total - a.seen / a.total || b.seen - a.seen, name: (a, b) => a.name.localeCompare(b.name) };
  rows.sort(sorts[dirSort] || sorts.seen);
  el.innerHTML = `<div class="fold-head"><p class="note">${plural(rows.length, "director")} you've seen 2+ films by. Click one for their films, with ✓ Seen it, Not interested and Select.</p>
      <select id="dir-sort" aria-label="Sort directors">${[["seen", "Most seen"], ["pct", "Closest to all seen"], ["left", "Most left to see"], ["name", "A–Z"]].map(([k, l]) => `<option value="${k}"${k === dirSort ? " selected" : ""}>${l}</option>`).join("")}</select></div>
    <div class="dir-grid">${rows.map(r => `<button class="dir-card" type="button" data-dir="${esc(r.name)}" title="${esc(r.name)}: ${r.seen} of ${r.total} films">
      <span class="dir-pic">${r.p.photo ? `<img src="${esc(r.p.photo.replace("/w185/", "/w342/"))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="wph">${esc(r.name)}</span>`}
        <span class="dir-prog"><span style="width:${(r.seen / r.total * 100).toFixed(1)}%"></span></span>${r.seen === r.total ? `<span class="lcheck" title="All seen">✓</span>` : ""}</span>
      <b>${esc(r.name)}</b><small>${r.seen} of ${r.total} films</small></button>`).join("")}</div>`;
  el.querySelectorAll("[data-dir]").forEach(b => b.onclick = () => openPerson(b.dataset.dir));
  el.querySelector("#dir-sort").onchange = e => { dirSort = e.target.value; try { localStorage.setItem("watchlog-dir-sort", dirSort); } catch {} renderDirectors(); };
}
let dirSort = (() => { try { return localStorage.getItem("watchlog-dir-sort") || "seen"; } catch { return "seen"; } })();

// ---------- Rewatch picks ----------
// Movies you rated 9+ (4.5★) that you haven't watched in 3+ years (or have no date for), streaming on your services now.
// Favorites (4.5★+) not seen in 3+ years, streaming on your services today, longest ago first: Lists → Rewatch and the
// weekly Rewatch pick on To Watch.
function rewatchRows() {
  const mine = myServices(), cutoff = new Date(); cutoff.setFullYear(cutoff.getFullYear() - 3);
  const best = new Map();                  // one entry per movie: best rating, latest watch
  for (const m of movies) {
    if (!/^tt\d+$/.test(m.imdb || "") || !Number.isFinite(m.rating)) continue;
    const b = best.get(m.imdb) || { m, rating: 0, last: null, year: 0 };
    if (!posterOk(b.m.poster) && posterOk(m.poster)) b.m = m;
    b.rating = Math.max(b.rating, m.rating);
    if (m.date && (!b.last || m.date > b.last)) b.last = m.date;
    b.year = Math.max(b.year, m.countYear || 0);
    best.set(m.imdb, b);
  }
  const list = [...best.entries()].map(([id, b]) => ({ id, ...b, r: rewatchData[id] }))
    .filter(e => e.rating >= 9 && e.r && (!e.last || e.last <= cutoff) && !onToWatch(e.m))
    .map(e => ({ ...e, on: (e.r.streaming || []).filter(sv => !mine.size || mine.has(sv.toLowerCase())) }))
    .filter(e => e.on.length)
    .sort((a, b) => (a.last || new Date(a.year, 0, 1)) - (b.last || new Date(b.year, 0, 1)) || b.rating - a.rating);
  return list;
}
function renderRewatch() {
  const el = $("#rewatch");
  if (!el) return;                                   // lives on Lists; not on screen
  const list = rewatchRows();
  el.hidden = !list.length;
  if (el.hidden) return;
  const head = secHead("rewatch", "Rewatch picks", `${plural(list.length, "favorite")} streaming on your services`);
  if (!secOpen.rewatch) { el.innerHTML = head; wireSec(el, "rewatch", renderRewatch); return; }
  const items = new Map(list.map(e => [e.id, e.m]));
  el.innerHTML = head + `<p class="note sec-sub">Movies you rated 4.5★ or higher and haven't watched in 3+ years (or logged without a date), on your services today. Longest ago first.</p>
    <div class="dz-grid">${list.slice(0, 30).map(e => discoTile({ ...e.m, streaming: e.on, link: e.r.link }, { seen: true, ref: e.id, add: false,
      sub: `${starsHTML(e.rating)}<br><small>${e.last ? `last watched ${fmtDate(e.last, true)}` : `logged in ${e.year}`}</small>`, svcs: e.on.slice(0, 3).map(sv => svcBadge({ link: e.r.link }, sv, " mine")).join("") })).join("")}</div>`;
  wireSec(el, "rewatch", renderRewatch); wireDisco(el, items);
}

// ---------- Fix-ups → Duplicates ----------
// The same movie logged twice (not a marked Rewatch on another date), or a season both Watching and Finished / logged twice.
const dupIgnored = () => new Set([...(settings.dupIgnore || []), ...(() => { try { return JSON.parse(localStorage.getItem("watchlog-dup-ignore") || "[]"); } catch { return []; } })()]);
function findDuplicates() {
  const ign = dupIgnored(), groups = new Map();
  for (const m of movies) {
    const k = `m:${/^tt\d+$/.test(m.imdb || "") ? m.imdb : normTitle(m.title) + "|" + (m.year || "")}`;
    (groups.get(k) || groups.set(k, []).get(k)).push(m);
  }
  for (const s of seasons) {
    const k = `s:${/^tt\d+$/.test(s.imdb || "") ? s.imdb : normTitle(s.title)}|${s.season}`;
    (groups.get(k) || groups.set(k, []).get(k)).push(s);
  }
  const out = [];
  for (const [key, list] of groups) {
    if (list.length < 2 || ign.has(key)) continue;
    if (key.startsWith("m:")) {
      // Rewatches on different dates are fine; flag if two share a date (or both have none) or neither is marked Rewatch.
      const dates = list.map(m => m.date ? isoOf(m.date) : ""), same = new Set(dates).size < dates.length;
      if (!same && list.some(m => m.status === "Rewatch")) continue;
      out.push({ key, title: list[0].title, year: list[0].year, why: same ? "logged twice on the same date" : "logged twice", items: list });
    } else {
      const states = list.map(s => s.state);
      const why = states.includes("Watching") && states.includes("Finished") ? "both Watching and Finished" : "logged twice";
      if (why === "logged twice" && new Set(list.map(s => s.finish ? isoOf(s.finish) : "")).size === list.length && list.every(s => s.finish)) continue;   // a real rewatch
      out.push({ key, title: `${list[0].title} · Season ${list[0].season}`, year: "", why, items: list });
    }
  }
  return out;
}
function dupListHTML(list) {
  if (!list.length) return `<p class="tiny">No duplicates found.</p>`;
  const line = i => i.kind === "season"
    ? `${esc(i.state || "")}${i.start ? ` since ${fmtDate(i.start, true)}` : ""}${i.finish ? ` · finished ${fmtDate(i.finish, true)}` : ""}`
    : `Movie${i.status ? ` · ${esc(i.status)}` : ""} · ${i.date ? fmtDate(i.date, true) : "no date"}`;
  return `<p class="tiny">Real rewatches (marked Rewatch, on different dates) aren't flagged.</p><div class="dup-list">${list.map((g, gi) => `<div class="dup-g">
      <div class="dup-h"><b>${esc(g.title)}</b>${g.year ? ` <small>(${esc(g.year)})</small>` : ""} <small>· ${esc(g.why)}</small></div>
      ${g.items.map((i, ii) => `<div class="dup-i"><button class="pbtn" type="button" ${openAttrs(i)} tabindex="-1" aria-hidden="true">${posterOk(i.poster) ? `<img src="${esc(i.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>
        <span class="dup-l">${line(i)}${Number.isFinite(i.rating) ? ` · ${starsHTML(i.rating)}` : ""}</span>
        ${slug ? `<button class="edit-btn" type="button" data-dupedit="${gi}|${ii}" aria-label="Edit" title="Edit">✎</button><button class="btn ghost dup-del" type="button" data-dupdel="${gi}|${ii}">Delete</button>` : ""}</div>`).join("")}
      ${slug ? `<button class="lnk" type="button" data-dupok="${gi}">Not a duplicate</button>` : ""}</div>`).join("")}</div>`;
}
function wireDups(el, list) {
  const at = v => { const [g, i] = v.split("|").map(Number); return list[g].items[i]; };
  el.querySelectorAll("[data-dupedit]").forEach(b => b.onclick = () => openEdit(at(b.dataset.dupedit)));
  el.querySelectorAll("[data-dupdel]").forEach(b => b.onclick = async () => {
    const i = at(b.dataset.dupdel), what = i.kind === "season" ? `${i.title} season ${i.season}` : i.title;
    if (!getToken()) { openDlg(addForm); return; }
    if (!confirm(`Delete this ${i.kind === "season" ? "season" : "movie"} entry for ${what}? The other one stays. (GitHub keeps the file's history if you ever need it back.)`)) return;
    b.disabled = true;
    try { await submitIssue(`Delete ${i.kind === "movie" ? "movie" : "TV"}: ${what}`, null, [["Row", String(i.row)], ["Original", JSON.stringify(i.orig)]], `deleting a duplicate of ${what}`); b.textContent = "Deleting…"; }
    catch (ex) { b.disabled = false; alertBox(`Couldn't delete ${esc(what)}: ${esc(ex.message)}`); }
  });
  el.querySelectorAll("[data-dupok]").forEach(b => b.onclick = async () => {
    const g = list[+b.dataset.dupok];
    try { const l = JSON.parse(localStorage.getItem("watchlog-dup-ignore") || "[]"); l.push(g.key); localStorage.setItem("watchlog-dup-ignore", JSON.stringify(l.slice(-300))); } catch {}
    renderFixups();
    if (getToken()) submitIssue("Update settings: Duplicate ignore", null, [["Duplicate Ignore", g.key]], `${g.title} (not a duplicate)`, { undo: true }).catch(ex => { if (!ex.undone) alertBox(esc(ex.message)); });
  });
}

// ---------- Fix-ups ----------
// Log entries with something missing; ✎ opens the usual edit form.
let fixKind = "";
function renderFixups() {
  const el = $("#fixups");
  const done = [...movies, ...seasons.filter(s => s.state === "Finished")];
  const kinds = [
    ["rating", "No rating", i => !Number.isFinite(i.rating)],
    ["imdb", "No IMDb match", i => !/^tt\d+$/.test(i.imdb || "")],
    ["cover", "No cover", i => !posterOk(i.poster)],
    ["date", "No watch date", i => i.kind === "movie" ? !i.date : !i.finish],
  ].map(([k, label, test]) => ({ k, label, list: done.filter(test) }));
  const dups = findDuplicates();
  kinds.splice(3, 0, { k: "dup", label: "Duplicates", list: dups });
  const total = new Set(kinds.filter(x => x.k !== "date" && x.k !== "dup").flatMap(x => x.list)).size + dups.length;
  el.hidden = !kinds.some(x => x.list.length);
  if (el.hidden) return;
  const head = secHead("fixups", "Fix-ups", total ? [dups.length ? plural(dups.length, "possible duplicate") : "", total - dups.length ? `${fmt(total - dups.length)} missing a rating, match or cover` : ""].filter(Boolean).join(" · ") : "nothing missing but watch dates");
  if (!secOpen.fixups) { el.innerHTML = head; wireSec(el, "fixups", renderFixups); return; }
  if (!fixKind || !kinds.find(x => x.k === fixKind).list.length) fixKind = (kinds.find(x => x.list.length && x.k !== "date") || kinds[3]).k;
  const cur = kinds.find(x => x.k === fixKind);
  el.innerHTML = head + `<div class="chips sec-sub">${kinds.map(x => `<button class="chip ${x.k === fixKind ? "on" : "off"}" type="button" data-fix="${x.k}" aria-pressed="${x.k === fixKind}"${x.list.length ? "" : " disabled"}>${esc(x.label)} · ${x.list.length}</button>`).join("")}</div>
    ${fixKind === "date" ? `<p class="tiny">Entries from before you tracked dates count toward the year they're logged in, so these are optional.</p>` : ""}
    ${fixKind === "cover" ? `<p class="tiny">Covers are filled in from TMDB by the daily refresh when it has one; ✎ lets you paste an IMDb link to rematch.</p>` : ""}
    ${fixKind === "dup" ? dupListHTML(cur.list) : `<div class="fix-list">${cur.list.slice(0, 60).map((i, n) => `<div class="fix-row">
      <button class="pbtn" type="button" ${openAttrs(i)} tabindex="-1" aria-hidden="true">${posterOk(i.poster) ? `<img src="${esc(wallImg(i.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>
      <button class="tlink" type="button" ${openAttrs(i)}>${esc(i.title)}</button><small>${esc([i.kind === "season" ? `Season ${i.season}` : i.year, i.kind === "movie" ? "Movie" : "TV"].filter(Boolean).join(" · "))}</small>
      ${slug ? `<button class="edit-btn" type="button" data-fixed="${n}" aria-label="Edit ${esc(i.title)}" title="Edit">✎</button>` : ""}</div>`).join("")}</div>
    ${cur.list.length > 60 ? `<p class="tiny">${cur.list.length - 60} more after these.</p>` : ""}`}`;
  wireSec(el, "fixups", renderFixups);
  if (fixKind === "dup") wireDups(el, cur.list);
  el.querySelectorAll("[data-fix]").forEach(b => b.onclick = () => { fixKind = b.dataset.fix; renderFixups(); });
  el.querySelectorAll("[data-fixed]").forEach(b => b.onclick = () => openEdit(cur.list[+b.dataset.fixed]));
}

// ---------- Where Seen it titles stream (Unrated / Seen it) ----------
// hidden.json: "s" = services it streams on now, "s_d" = when the daily refresh last checked.
const hsSvcMemo = new WeakMap();   // per Seen it entry; redone when your services or the Jellyfin list change
function hsSvc(e) {
  const mine = myServices(), m = hsSvcMemo.get(e);
  if (m && m.mine === mine && m.jf === jellyfin.items && m.s === e.s) return m.v;
  const v = hsSvc0(e, mine); hsSvcMemo.set(e, { mine, jf: jellyfin.items, s: e.s, v }); return v;
}
function hsSvc0(e, mine) {
  const out = (e.s || []).map(canonService).filter(sv => mine.has(sv.toLowerCase()));
  if (hasJellyfin() && (jellyfin.items || {})[jfKey({ imdb: e.imdb, title: e.title, year: e.year })]) out.unshift(JF);
  return [...new Set(out)];
}
function svcFilterRows(rows, f) { return !f ? rows : f === "mine" ? rows.filter(x => x.svc.length) : rows.filter(x => x.svc.includes(f)); }
const svcPosterBadge = x => x.svc && x.svc.length ? `<span class="sv-badge" title="On ${esc(x.svc.join(", "))}">${esc(x.svc[0])}${x.svc.length > 1 ? ` +${x.svc.length - 1}` : ""}</span>` : "";
// Filter chips: All / On my services / each service. Counts come from the full (unfiltered) list.
function svcChipsHTML(all, cur, id) {
  if (!all.some(x => x.checked)) return `<p class="tiny svc-wait">Which of your services each title is on fills in over the next few daily refreshes.</p>`;
  const counts = new Map(); all.forEach(x => x.svc.forEach(sv => counts.set(sv, (counts.get(sv) || 0) + 1)));
  const on = all.filter(x => x.svc.length).length;
  const chip = (v, label, n) => `<button class="chip ${cur === v ? "on" : "off"}" type="button" data-svcf="${esc(v)}" aria-pressed="${cur === v}">${esc(label)} <span class="n">${fmt(n)}</span></button>`;
  return `<div class="svc-chips" id="${id}" role="group" aria-label="Filter by streaming service">${chip("", "All", all.length)}${chip("mine", "On my services", on)}${[...counts].sort((a, b) => b[1] - a[1]).map(([sv, n]) => chip(sv, sv, n)).join("")}</div>`;
}

// Length / language / country / docs-and-shorts filters for Unrated and Seen it. The details for these titles are in
// data/details-seen.json, loaded the first time either list is opened. "Hide docs and shorts" is remembered.
const HS_NODOC = "watchlog-hs-nodoc";
const hsF = { unrated: { len: "", lang: "", country: "" }, seenit: { len: "", lang: "", country: "" } };
const hsNodoc = which => { try { return (JSON.parse(localStorage.getItem(HS_NODOC) || "{}") || {})[which] === true; } catch { return false; } };
function setHsNodoc(which, on) { try { const o = JSON.parse(localStorage.getItem(HS_NODOC) || "{}") || {}; o[which] = on; localStorage.setItem(HS_NODOC, JSON.stringify(o)); } catch {} }
function hsFilterRows(rows, which) {
  const f = hsF[which], nodoc = hsNodoc(which);
  if (!f.len && !f.lang && !f.country && !nodoc) return rows;
  return rows.filter(x => lenOk(x, f.len) && (!f.lang || langOf(x) === f.lang) && (!f.country || countryOf(x) === f.country) && !(nodoc && isDocOrShort(x)));
}
const HS_LENS = [["", "Any length"], ["90", "Under 90 min"], ["90-120", "90–120"], ["over", "Over 2 hrs"], ["short", "Short series"]];
function hsFilterHTML(all, which) {
  if (seenDState !== "done") { if (seenDState !== "loading") loadSeenDetails().then(() => { which === "unrated" ? renderUnrated() : renderHidSecs(); }); return `<p class="tiny svc-wait">Loading length and language filters…</p>`; }
  const f = hsF[which], nodoc = hsNodoc(which), has = all.filter(x => detailOf(x).tmdb).length;
  if (!has) return `<p class="tiny svc-wait">Length, language and country filters fill in over the next few daily refreshes.</p>`;
  const langs = [...countBy(all, x => langOf(x) || null)].sort((a, b) => b[1] - a[1]), ctry = [...countBy(all, x => countryOf(x) || null)].sort((a, b) => b[1] - a[1]);
  const opt = (v, t, cur) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(t)}</option>`;
  return `<div class="hsf-row" data-hsfrow="${which}">
    <div class="hsf-lens" role="group" aria-label="Length">${HS_LENS.map(([v, t]) => `<button class="chip ${f.len === v ? "on" : "off"}" type="button" data-hsflen="${v}" aria-pressed="${f.len === v}">${t}${v ? ` <span class="n">${fmt(all.filter(x => lenOk(x, v)).length)}</span>` : ""}</button>`).join("")}</div>
    <select data-hsflang aria-label="Language">${opt("", "Any language", f.lang)}${langs.map(([c, n]) => opt(c, `${langName(c)} (${fmt(n)})`, f.lang)).join("")}</select>
    <select data-hsfctry aria-label="Country">${opt("", "Any country", f.country)}${ctry.map(([c, n]) => opt(c, `${c} (${fmt(n)})`, f.country)).join("")}</select>
    <label class="hsf-tg"><input type="checkbox" data-hsfdoc${nodoc ? " checked" : ""}> Hide docs and shorts</label>
    ${f.len || f.lang || f.country || nodoc ? `<button class="link" type="button" data-hsfclear>Clear filters</button>` : ""}
    ${has < all.length ? `<span class="tiny">Details for ${fmt(has)} of ${fmt(all.length)} so far</span>` : ""}</div>`;
}
function wireHsFilters(el, which, rr) {
  const row = el.querySelector(`[data-hsfrow="${which}"]`); if (!row) return;
  const f = hsF[which];
  row.querySelectorAll("[data-hsflen]").forEach(b => b.onclick = () => { f.len = f.len === b.dataset.hsflen ? "" : b.dataset.hsflen; rr(); });
  row.querySelector("[data-hsflang]").onchange = e => { f.lang = e.target.value; rr(); };
  row.querySelector("[data-hsfctry]").onchange = e => { f.country = e.target.value; rr(); };
  row.querySelector("[data-hsfdoc]").onchange = e => { setHsNodoc(which, e.target.checked); rr(); };
  const c = row.querySelector("[data-hsfclear]"); if (c) c.onclick = () => { f.len = f.lang = f.country = ""; setHsNodoc(which, false); rr(); };
}

// ---------- Unrated (Overview) ----------
// Seen it titles with no rating yet. Rate one on its poster and it leaves the list; "Not now" skips it here only.
let unrSort = "recent", unrShow = 24, unrSvc = "";
const unrSkipped = () => new Set([...(settings.unratedSkip || []), ...(() => { try { return JSON.parse(localStorage.getItem("watchlog-unrated-skip") || "[]"); } catch { return []; } })()].map(String));
function unratedRows(noFilter) {
  const skip = unrSkipped();
  let rows = hiddenLists().seen.filter(e => !(Number.isFinite(+e.rating) && +e.rating > 0) && !e.nr && !skip.has(String(e.tmdb)))
    .map(e => ({ kind: "hidden", type: e.type === "TV" ? "TV" : "Movie", title: e.title, year: e.year, tmdb: String(e.tmdb), poster: e.poster, date: e.date, rating: null, seasons: e.seasons, skip: e.skip, of: e.of, svc: hsSvc(e), checked: !!e.s_d }));
  if (!noFilter) rows = hsFilterRows(svcFilterRows(rows, unrSvc), "unrated");
  const by = { title: (a, b) => (a.title || "").localeCompare(b.title || ""), movies: (a, b) => (a.type === "TV") - (b.type === "TV"), tv: (a, b) => (b.type === "TV") - (a.type === "TV") }[unrSort];
  if (by) rows = rows.map((x, i) => [x, i]).sort((p, q) => by(p[0], q[0]) || p[1] - q[1]).map(p => p[0]);
  return rows;
}
// Movies / TV: Unrated, Seen it and Not interested live as chips under the list (the Library row) and open one at a
// time right under it. On Overview they're tiles, as before.
let libOpen = "", libView = "";
const lgOpen = new Map();   // poster wall: open month groups per "tab|year"
document.addEventListener("click", e => {
  const b = e.target.closest && e.target.closest("#list-grid [data-lgm]"); if (!b) return;
  const gk = `${curScope()}|${state.year}`, set = lgOpen.get(gk) || new Set(), m = b.dataset.lgm;
  set.has(m) ? set.delete(m) : set.add(m); lgOpen.set(gk, set); render();
});
const LIB = [["unrated", "Unrated"], ["seenit", "Seen it"]];   // Not interested lives in Settings
const libCounts = {};
const onLibView = () => state.view === "movies" || state.view === "tv";
function libShow(which, el, count) {
  if (el.closest("dialog")) { SEC_FLAT.add(which); secOpen[which] = true; el.hidden = false; return true; }   // Settings → Not interested
  libCounts[which] = count;
  if (!onLibView()) { el.hidden = !count || state.view !== "overview"; renderLibBar(); return !el.hidden; }
  if (libOpen === which && !secOpen[which]) libOpen = "";          // folded from its own heading
  el.hidden = !count || libOpen !== which;
  renderLibBar();
  return !el.hidden;
}
function renderLibBar() {
  const bar = $("#libbar"), items = LIB.filter(([k]) => libCounts[k]);
  bar.hidden = !onLibView() || !items.length;
  if (bar.hidden) return;
  bar.innerHTML = `<span class="lib-l">Library</span>` + items.map(([k, t]) => `<button class="chip ${libOpen === k ? "on" : "off"}" type="button" data-lib="${k}" aria-expanded="${libOpen === k}">${t} <b>${fmt(libCounts[k])}</b></button>`).join("");
  bar.querySelectorAll("[data-lib]").forEach(b => b.onclick = () => libToggle(b.dataset.lib));
}
function libToggle(k) {
  const was = libOpen;
  for (const [x] of LIB) { secOpen[x] = false; if (x !== k) $("#" + x).hidden = true; }
  libOpen = was === k ? "" : k;
  const el = $("#" + k);
  if (libOpen) { secOpen[k] = true; $("#libbar").after(el); }
  k === "unrated" ? renderUnrated() : renderHidSec(k);
  renderLibBar();
  if (libOpen) el.scrollIntoView({ behavior: "smooth", block: "start" });
}
function renderUnrated() {
  const el = $("#unrated");
  const rows = slug ? unratedRows() : [];
  const unf = slug ? unratedRows(true) : [];
  if (!libShow("unrated", el, unf.length)) return;
  const head = secHead("unrated", "Unrated", `${plural(unf.length, "Seen it title")} without a rating`);
  if (!secOpen.unrated) { el.innerHTML = head; wireSec(el, "unrated", renderUnrated); return; }
  const shown = rows.slice(0, unrShow);
  el.innerHTML = head + `<div class="unr-bar sec-sub"><p class="tiny">Marked Seen it without a rating. Rate one and it leaves this list (4★ and up help Suggested). Left half of a star for ½.</p>
      <button class="chip ${hsSelOn("unrated") ? "on" : "off"}" type="button" data-hssel="unrated" aria-pressed="${hsSelOn("unrated")}" title="Pick several to change at once">☑ Select</button>
      <button class="chip off" type="button" data-swopen="unrated" title="Rate them one card at a time">🃏 Swipe</button>
      <button class="chip" type="button" id="unr-rateall" title="Full screen, one at a time with keys 1–5, saved in batches">⚡ Rate them all</button>
      <select id="unr-sort" aria-label="Sort unrated"><option value="recent">Recently marked</option><option value="title">Title</option><option value="movies">Movies first</option><option value="tv">TV first</option></select></div>
    ${svcChipsHTML(unf, unrSvc, "unr-svc")}${hsFilterHTML(unf, "unrated")}
    ${rows.length ? "" : emptyState("🔍", "Nothing unrated matches those filters", "", [["unr-all", "Show all unrated"]])}
    <div class="unr-grid">${shown.map((x, n) => `<div class="unr-tile">
      <div class="hs-pwrap">${svcPosterBadge(x)}${seasonsBadge(x)}${hsSelOn("unrated") ? `<span class="hs-ck${hsPicked(x) ? " on" : ""}" aria-hidden="true">${hsPicked(x) ? "✓" : ""}</span>` : ""}<button class="unr-post" type="button" data-unropen="${n}" aria-label="Details for ${esc(x.title)}">${posterOk(x.poster) ? `<img src="${esc(x.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span>${esc(x.title)}</span>`}</button>
        ${hsSelOn("unrated") ? "" : `<button class="hs-dots" type="button" data-hsdots aria-label="More for ${esc(x.title)}" aria-haspopup="true">⋯</button>
        <div class="fr-menu hs-menu"><button type="button" data-hsnot="${n}">Didn't watch it</button><button type="button" data-hsno="${n}">Not interested</button><button type="button" data-hslog="${n}">Log it</button></div>`}</div>
      <b title="${esc(x.title)}">${esc(x.title || "Untitled")}</b><small>${esc([x.year, x.type === "TV" ? "TV" : "Movie"].filter(Boolean).join(" · "))}</small>
      <span class="hs-stars" role="slider" tabindex="0" aria-label="Your rating for ${esc(x.title)}" aria-valuemin="0" aria-valuemax="10" aria-valuenow="0" data-unrr="${n}" title="Click to rate: left half of a star for ½"><i style="width:0%"></i></span>
      <span class="unr-links"><button class="lnk unr-skip" type="button" data-unrskip="${n}">Not now</button><button class="lnk unr-skip" type="button" data-hsnot="${n}" title="Someone else watched it: take it off Seen it">Didn't watch it</button></span></div>`).join("")}</div>
    ${rows.length > unrShow ? `<div class="actions"><button class="btn ghost" type="button" id="unr-more">Show more (${fmt(rows.length - unrShow)} left)</button></div>` : ""}`;
  wireSec(el, "unrated", renderUnrated);
  $("#unr-sort").value = unrSort;
  $("#unr-sort").onchange = e => { unrSort = e.target.value; renderUnrated(); };
  el.querySelectorAll("#unr-svc [data-svcf]").forEach(b => b.onclick = () => { unrSvc = b.dataset.svcf; unrShow = 24; renderUnrated(); });
  wireHsFilters(el, "unrated", () => { unrShow = 24; renderUnrated(); });
  el.querySelectorAll("[data-swopen]").forEach(b => b.onclick = () => openSwipe(b.dataset.swopen));
  if ($("#unr-rateall")) $("#unr-rateall").onclick = openRateAll;
  if ($("#unr-more")) $("#unr-more").onclick = () => { unrShow += 48; renderUnrated(); };
  el.querySelectorAll("[data-unropen]").forEach(b => b.onclick = () => hsSelOn("unrated") ? hsToggle(shown[+b.dataset.unropen]) : openDetail({ ...shown[+b.dataset.unropen], kind: "listitem" }));
  wireHsActs(el, shown, "unrated");
  el.querySelectorAll("[data-unrr]").forEach(st => {
    const x = shown[+st.dataset.unrr], fill = st.querySelector("i");
    const at = e => { const r = st.getBoundingClientRect(), px = Math.min(Math.max(e.clientX - r.left, 0), r.width - 1); return Math.min(10, Math.max(1, Math.ceil(px / r.width * 10))); };
    st.onmousemove = e => { fill.style.width = `${at(e) * 10}%`; };
    st.onmouseleave = () => { fill.style.width = "0%"; };
    st.onclick = e => rateUnrated(x, at(e));
    st.onkeydown = e => { if (/^[1-5]$/.test(e.key)) { e.preventDefault(); rateUnrated(x, +e.key * 2); } };
  });
  el.querySelectorAll("[data-unrskip]").forEach(b => b.onclick = () => {
    const x = shown[+b.dataset.unrskip], key = "watchlog-unrated-skip";
    const set = l => { try { localStorage.setItem(key, JSON.stringify(l.slice(-1000))); } catch {} };
    let before = []; try { before = JSON.parse(localStorage.getItem(key) || "[]"); } catch {}
    set([...before, x.tmdb]); renderUnrated();
    if (getToken()) submitIssue("Update settings: Unrated skip", null, [["Unrated Skip", x.tmdb]], `${x.title} (not now)`, { undo: true })
      .catch(ex => { set(before); renderUnrated(); if (!ex.undone) alertBox(esc(ex.message)); });
  });
}
async function rateUnrated(x, r) {
  if (!getToken()) { openDlg(addForm); return; }
  const p = hidPending(), before = JSON.stringify(p);
  p.rate = (p.rate || []).filter(e => e.tmdb !== String(x.tmdb)); p.rate.push({ tmdb: String(x.tmdb), r: r || 0, t: Date.now() }); saveHidPending(p);
  renderUnrated(); renderHidSecs();
  try { await submitIssue(`Rate seen: ${x.title}`, null, [["Title", x.title], ["TMDB ID", String(x.tmdb)], ["Type", x.type], ["Rating", r ? String(r) : ""]], r ? `${x.title} · ${starsText(r)}` : `${x.title} (rating cleared)`, { undo: true }); }
  catch (ex) { try { saveHidPending(JSON.parse(before)); } catch {} renderUnrated(); renderHidSecs(); if (!ex.undone) alertBox(`Couldn't rate ${esc(x.title)}: ${esc(ex.message)}`); }
}

// ---------- Rate them all: Unrated, one poster at a time, saved in batches ----------
// Ratings wait on this device and go to GitHub as ONE "Rate seen batch" issue every 50 (or when you press Save or
// close), instead of one issue per title, so a long session doesn't hit GitHub's limit on making issues. If GitHub
// says no (rate limit, offline), the batch stays queued and is retried later, here or on the next visit.
const RA_Q = "watchlog-rateall-queue", RA_EVERY = 50;
const raDlg = $("#rateall");
let ra = { list: [], i: 0, hist: [], saving: false, retry: 0, retryT: null };
const raQueue = () => { try { const q = JSON.parse(localStorage.getItem(RA_Q) || "[]"); return Array.isArray(q) ? q : []; } catch { return []; } };
const raSetQueue = q => { try { localStorage.setItem(RA_Q, JSON.stringify(q)); } catch {} };
function raPending(x, how) {                    // show it right away on the page (the existing "waiting to save" overlay)
  const p = hidPending(), id = String(x.tmdb);
  p.rate = (p.rate || []).filter(e => e.tmdb !== id); p.undo = p.undo.filter(e => e.tmdb !== id);
  if (how === "x") p.undo.push({ tmdb: id, t: Date.now() });
  else if (how) p.rate.push({ tmdb: id, r: how === "nr" ? 0 : how, nr: how === "nr" ? 1 : undefined, t: Date.now() });
  saveHidPending(p);
}
function raQueueAdd(x, how) {
  const q = raQueue().filter(e => !(e.id === String(x.tmdb) && e.t === x.type));
  q.push({ id: String(x.tmdb), t: x.type, title: x.title, ...(how === "nr" ? { nr: 1 } : how === "x" ? { x: 1 } : { r: how }) });
  raSetQueue(q); raPending(x, how);
}
function raQueueDrop(x) { raSetQueue(raQueue().filter(e => !(e.id === String(x.tmdb) && e.t === x.type))); raPending(x, null); }
async function raFlush(why) {
  const q = raQueue(); if (!q.length || ra.saving || !getToken()) return;
  ra.saving = true; raFoot();
  const items = q.map(({ title, ...e }) => e), n = q.length;
  try {
    await submitIssue(`Rate seen batch: ${n} title${n > 1 ? "s" : ""}`, null, [["Ratings", JSON.stringify(items)], ["Count", String(n)]], `${n} rating${n > 1 ? "s" : ""} from Rate them all`);
    const sent = new Set(q.map(e => e.id + "|" + e.t));
    raSetQueue(raQueue().filter(e => !sent.has(e.id + "|" + e.t)));          // anything rated while it was sending stays
    ra.retry = 0; clearTimeout(ra.retryT);
  } catch (ex) {
    // GitHub said no (often its limit on making issues): keep them and try again later, waiting longer each time
    const waits = [2, 5, 15, 30, 60]; const m = waits[Math.min(ra.retry, waits.length - 1)]; ra.retry++;
    clearTimeout(ra.retryT); ra.retryT = setTimeout(() => raFlush("retry"), m * 60000);
    ra.saving = false;
    raFoot(`Couldn't save yet (${esc(String(ex.message || ex).slice(0, 80))}). Kept on this device; trying again in ${m} min.`);
    return;
  }
  ra.saving = false; raFoot(why === "close" ? "" : "Saved ✓");
  renderUnrated(); renderHidSecs();
}
function raFoot(msg) {
  const q = raQueue(), f = raDlg.querySelector(".ra-q"), b = raDlg.querySelector(".ra-save");
  f.textContent = ra.saving ? `Saving ${q.length}…` : q.length ? `${q.length} waiting to save` : "All saved";
  f.classList.toggle("on", !!q.length);
  b.disabled = !q.length || ra.saving; b.textContent = q.length ? `Save ${q.length} now` : "Saved";
  if (msg !== undefined) raDlg.querySelector(".ra-msg").innerHTML = msg;
}
function raShow() {
  const x = ra.list[ra.i], total = ra.list.length;
  raDlg.querySelector(".ra-count").textContent = x ? `${fmt(ra.i + 1)} of ${fmt(total)} · ${fmt(total - ra.i - 1)} left` : `Done · ${fmt(total)} gone through`;
  raDlg.querySelector(".ra-bar i").style.width = `${total ? ra.i / total * 100 : 100}%`;
  const card = raDlg.querySelector(".ra-card"), done = raDlg.querySelector(".ra-done");
  card.hidden = !x; done.hidden = !!x;
  if (!x) { raFoot(); return; }
  raFlip(false); raInfo(x);
  const post = raDlg.querySelector(".ra-post");
  post.style.backgroundImage = posterOk(x.poster) ? `url("${String(x.poster).replace(/"/g, "%22")}")` : "none";
  post.textContent = posterOk(x.poster) ? "" : x.title;
  raDlg.querySelector(".ra-t").textContent = x.title || "Untitled";
  raDlg.querySelector(".ra-m").textContent = [x.type === "TV" ? "TV" : "Movie", x.year, x.type === "TV" && (x.seasons || []).length ? seasonsLabel(x) : "", x.date ? `marked ${fmtDate(parseISO(x.date))}` : ""].filter(Boolean).join(" · ");
  raStars(0);
  raDlg.querySelector(".ra-next").innerHTML = ra.list.slice(ra.i + 1, ra.i + 6).map(n => posterOk(n.poster) ? `<i style="background-image:url('${esc(n.poster).replace(/'/g, "%27")}')"></i>` : `<i></i>`).join("");
  const nx = ra.list[ra.i + 1]; if (nx && posterOk(nx.poster)) new Image().src = nx.poster;
  raFoot();
}
// Flip the poster for the plot, director, cast, runtime and a trailer (from data the site already has).
function raFlip(on) { const f = raDlg.querySelector(".ra-flip"); f.classList.toggle("on", on); f.setAttribute("aria-pressed", String(on)); }
function raInfo(x) {
  const el = raDlg.querySelector(".ra-info"), d = detailOf(x);
  if (seenDState !== "done") { el.innerHTML = `<b>${esc(x.title)}</b><span class="tiny">Loading…</span>`; loadSeenDetails().then(() => { if (ra.list[ra.i] === x) raInfo(x); }); return; }
  const mins = +d.runtime || +d.ep_runtime || 0, len = mins ? `${mins >= 60 ? Math.floor(mins / 60) + "h " : ""}${mins % 60 ? mins % 60 + "m" : ""}${!+d.runtime && d.ep_runtime ? " an episode" : ""}` : "";
  const facts = [[x.type === "TV" ? "Created by" : "Director", (d.crew || []).slice(0, 2).join(", ")], ["Starring", (d.cast || []).slice(0, 4).join(", ")],
    ["Runtime", len], ["Genre", (d.genres || d.g || []).slice(0, 3).join(", ")], ["Seasons", x.type === "TV" && d.seasons ? String(d.seasons) : ""], ["Country", d.country || ""]].filter(f => f[1]);
  el.innerHTML = `<b>${esc(x.title)}${x.year ? ` <span style="color:#999;font-weight:400">(${esc(String(x.year).slice(0, 4))})</span>` : ""}</b>
    ${d.tagline ? `<div class="ri-tag">${esc(d.tagline)}</div>` : ""}${d.plot && d.plot.length > 2 ? `<div>${esc(d.plot)}</div>` : `<div class="tiny">No plot on file for this one.</div>`}
    ${facts.map(([k, v]) => `<div class="ri-l">${esc(k)}</div><div>${esc(v)}</div>`).join("")}
    ${d.trailer ? `<span class="ri-tr" role="button" tabindex="0" data-ratr>▶ Trailer</span>` : ""}`;
  const tr = el.querySelector("[data-ratr]");
  if (tr) tr.onclick = e => { e.stopPropagation(); if (!playTrailer(d.trailer, x.title)) window.open(d.trailer, "_blank", "noopener"); };
}
raDlg.querySelector(".ra-flip").onclick = () => raFlip(!raDlg.querySelector(".ra-flip").classList.contains("on"));
function raStars(v) { raDlg.querySelectorAll(".ra-stars button").forEach((b, k) => { const n = k + 1; b.className = v >= n * 2 ? "on" : v === n * 2 - 1 ? "half" : ""; }); }
function raAct(how) {
  const x = ra.list[ra.i]; if (!x) return;
  if (how !== "skip") raQueueAdd(x, how);
  ra.hist.push({ i: ra.i, how }); ra.i++;
  raShow();
  if (raQueue().length >= RA_EVERY) raFlush();
}
function raBack() {
  const h = ra.hist.pop(); if (!h) return;
  const x = ra.list[h.i];
  if (h.how !== "skip" && raQueue().some(e => e.id === String(x.tmdb) && e.t === x.type)) raQueueDrop(x);   // not sent yet: take it back
  ra.i = h.i; raShow();
}
function openRateAll() {
  if (!getToken()) { openDlg(addForm); return; }
  const queued = new Set(raQueue().map(e => e.id + "|" + e.t));
  ra.list = unratedRows().filter(x => !queued.has(String(x.tmdb) + "|" + x.type)); ra.i = 0; ra.hist = [];
  loadSeenDetails();
  raDlg.querySelector(".ra-msg").innerHTML = "";
  raDlg.showModal(); raShow();
}
raDlg.querySelector(".ra-x").onclick = () => raDlg.close();
raDlg.addEventListener("close", () => { raFlush("close"); renderUnrated(); renderHidSecs(); });
raDlg.querySelector(".ra-save").onclick = () => raFlush();
raDlg.querySelector(".ra-skip").onclick = () => raAct("skip");
raDlg.querySelector(".ra-nr").onclick = () => raAct("nr");
raDlg.querySelector(".ra-gone").onclick = () => raAct("x");
raDlg.querySelector(".ra-back").onclick = raBack;
raDlg.querySelectorAll(".ra-stars button").forEach((b, k) => {
  const val = e => { const r = b.getBoundingClientRect(); return (k + 1) * 2 - (e.clientX - r.left < r.width / 2 ? 1 : 0); };   // left half = ½
  b.onmousemove = e => raStars(val(e));
  b.onclick = e => raAct(val(e));
});
raDlg.querySelector(".ra-stars").onmouseleave = () => raStars(0);
document.addEventListener("keydown", e => {   // on the document: clicking Save (it turns disabled) can drop focus out of the dialog
  if (!raDlg.open || e.metaKey || e.ctrlKey || e.altKey) return;
  if ([...document.querySelectorAll("dialog[open]")].some(d => d !== raDlg)) return;     // a trailer or details window is on top
  if (e.key === "i" || e.key === "I") { e.preventDefault(); raFlip(!raDlg.querySelector(".ra-flip").classList.contains("on")); return; }
  const d = e.code && /^Digit[1-5]$/.test(e.code) ? +e.code.slice(5) : /^[1-5]$/.test(e.key) ? +e.key : 0;
  if (d) { e.preventDefault(); raAct(d * 2 - (e.shiftKey ? 1 : 0)); }
  else if (e.key === "s" || e.key === "S" || e.key === "ArrowRight") { e.preventDefault(); raAct("skip"); }
  else if (e.key === "d" || e.key === "D") { e.preventDefault(); raAct("nr"); }
  else if (e.key === "w" || e.key === "W") { e.preventDefault(); raAct("x"); }
  else if (e.key === "ArrowLeft" || e.key === "Backspace") { e.preventDefault(); raBack(); }
});
// Anything left from last time (closed the tab mid-save, or GitHub said no): send it once the page is up.
setTimeout(() => { if (raQueue().length && getToken()) raFlush("load"); }, 8000);

// ---------- CRT TV mode (Settings): a body class, plus the power-on line each time the page loads ----------
const crtOn = () => { try { return localStorage.getItem("watchlog-crt") === "1"; } catch { return false; } };
function crtPowerOn() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const el = document.createElement("div"); el.className = "crt-on"; el.innerHTML = "<i></i>";
  document.body.append(el); setTimeout(() => el.remove(), 1200);
}
document.body.classList.toggle("crt", crtOn()); $("#set-crt").checked = crtOn();
if (crtOn()) crtPowerOn();
$("#set-crt").onchange = e => { try { localStorage.setItem("watchlog-crt", e.target.checked ? "1" : "0"); } catch {} document.body.classList.toggle("crt", e.target.checked); if (e.target.checked) crtPowerOn(); };

// ---------- Time machine (Movies / TV): drag back through the year; the list shows only what you'd logged by then ----------
let tmCut = null, tmShown = false, tmKey = "";
const tmDay = 86400000, tmFmt = d => `${MONTHS[d.getMonth()].toUpperCase()} ${d.getDate()}`;
function tmRange(items) {
  const ds = items.map(i => i.date).filter(d => d instanceof Date && !isNaN(d));
  if (!ds.length) return null;
  const today = new Date(); today.setHours(23, 59, 59, 999);
  const y = Number(state.year), lo = Number.isFinite(y) ? new Date(y, 0, 1) : new Date(Math.min(...ds));
  const end = Math.max(today.getTime(), Math.max(...ds));                 // today, or the latest log if it's later
  const hi = Number.isFinite(y) ? new Date(Math.min(new Date(y, 11, 31, 23, 59, 59).getTime(), end)) : new Date(end);
  return hi > lo ? { lo, hi, days: Math.round((hi - lo) / tmDay) } : null;
}
function renderTmBar(items) {
  const bar = $("#tmbar"), btn = $("#tm-btn"), onList = state.view === "movies" || state.view === "tv";
  btn.hidden = !onList;
  const key = state.view + "|" + state.year;
  if (key !== tmKey) { tmKey = key; tmCut = null; }               // a new tab or year starts at today
  bar.hidden = !(onList && tmShown);
  btn.classList.toggle("on", tmShown); btn.setAttribute("aria-expanded", String(tmShown));
  document.body.classList.toggle("tm-rewound", !!(onList && tmCut));
  if (bar.hidden) return;
  const r = tmRange(items);
  if (!r) { bar.innerHTML = `<span class="tiny">Nothing with a date to rewind through yet.</span>`; return; }
  const cut = tmCut || r.hi, upto = items.filter(i => i.date && i.date <= cut);
  const mv = upto.filter(i => i.kind !== "season").length, ss = upto.filter(i => i.kind === "season").length;
  const hrs = Math.round(upto.reduce((t, i) => t + (+titleMins(i) || 0), 0) / 60);
  const val = Math.round((cut - r.lo) / tmDay);
  bar.innerHTML = `<div class="tm-top">${state.view === "tv" ? `<span><b>${fmt(ss)}</b>seasons</span>` : `<span><b>${fmt(mv)}</b>movies</span>`}<span><b>${fmt(hrs)}</b>hours</span>
      <span class="tm-date">${tmCut ? "◀◀ " : "▶ "}${tmFmt(cut)}${tmCut ? "" : " · NOW"}</span></div>
    <input type="range" min="0" max="${r.days}" value="${Math.min(val, r.days)}" aria-label="Rewind to a date">
    <div class="tm-ends"><button type="button" data-tmend="lo">◀◀ ${tmFmt(r.lo)}</button><button type="button" data-tmend="hi">NOW ▶</button></div>`;
  const inp = bar.querySelector("input");
  let t = null;
  inp.oninput = () => {
    const v = +inp.value, d = new Date(r.lo.getTime() + v * tmDay); d.setHours(23, 59, 59, 999);
    bar.querySelector(".tm-date").textContent = (v >= r.days ? "▶ " : "◀◀ ") + tmFmt(v >= r.days ? r.hi : d) + (v >= r.days ? " · NOW" : "");
    clearTimeout(t); t = setTimeout(() => { tmCut = v >= r.days ? null : d; render(); }, 60);      // redraw once dragging settles
  };
  bar.querySelectorAll("[data-tmend]").forEach(b => b.onclick = () => { tmCut = b.dataset.tmend === "lo" ? new Date(r.lo.getTime() + tmDay - 1) : null; render(); });
}
$("#tm-btn").onclick = () => { tmShown = !tmShown; if (!tmShown) tmCut = null; render(); };

// ---------- Infomercial (To Watch): your 3 oldest unwatched titles; ✕ hides it for a week ----------
const INF_KEY = "watchlog-inf-hide";
function renderInfomercial(rows) {
  const el = $("#tw-inf");
  let hideTill = 0; try { hideTill = +localStorage.getItem(INF_KEY) || 0; } catch {}
  const old = towatch.filter(i => i.added && !i.next).sort((a, b) => a.added - b.added).slice(0, 3);
  el.hidden = old.length < 2 || Date.now() < hideTill || !!$("#tw-search").value.trim();
  if (el.hidden) return;
  const since = old[0].added, mo = Math.max(1, Math.round((Date.now() - since) / (30.4 * 86400000)));
  el.innerHTML = `<div class="inf-card"><button type="button" class="inf-x" aria-label="Hide for a week" title="Hide for a week">✕</button>
    <div class="inf-burst">BUT<br>WAIT!</div>
    <div class="inf-h">Tired of scrolling<br>for something to watch?</div>
    <div class="inf-prods">${old.map(i => `<button type="button" class="inf-prod" ${openAttrs(i)}>${posterOk(i.poster) ? `<img src="${esc(wallImg(i.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="ph"></span>`}${esc(i.title)}<em>waiting ${esc(ageText(i.added))}</em></button>`).join("")}</div>
    <div style="font-size:12px">Your ${old.length} oldest unwatched titles${mo > 1 ? `, one waiting <b>${mo} months</b>` : ""}!</div>
    <div style="margin-top:10px"><button type="button" class="inf-call">CALL NOW · PRESS PLAY</button></div>
    <span class="inf-fine">Operators are standing by. Runtime not included. Snacks sold separately.</span></div>`;
  el.querySelector(".inf-x").onclick = () => { try { localStorage.setItem(INF_KEY, String(Date.now() + 7 * 86400000)); } catch {} el.hidden = true; };
  el.querySelector(".inf-call").onclick = () => { const pick = old[Math.floor(Math.random() * old.length)]; openDetail(pick); };
}
function ageText(d) {
  const days = Math.round((Date.now() - d) / 86400000);
  return days < 14 ? `${days} day${days === 1 ? "" : "s"}` : days < 60 ? `${Math.round(days / 7)} weeks` : days < 730 ? `${Math.round(days / 30.4)} months` : `${Math.round(days / 365)} years`;
}



// ---------- Trailer feed (To Watch): your list as a vertical, swipe-up feed of trailers ----------
const ytIdOf = url => { const m = String(url || "").match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/); return m ? m[1] : ""; };
let twRowsNow = [];
// ---------- Rewatch pick (To Watch): one favorite a week from Lists → Rewatch ----------
// The pick changes each week; "Not now" skips that one for 4 weeks. Adding it puts it on To Watch like any title.
const RW_SKIP = "watchlog-rwpick-skip";
function renderRwPick() {
  const el = $("#tw-rw");
  if (!el) return;
  let skip = {}; try { skip = JSON.parse(localStorage.getItem(RW_SKIP) || "{}") || {}; } catch {}
  const now = Date.now(), list = rewatchRows().filter(e => !(skip[e.id] > now));
  el.hidden = !list.length || !!$("#tw-search").value.trim();
  if (el.hidden) return;
  const wk = Math.floor((now / 864e5 + 4) / 7), e = list[wk % list.length], m = e.m;
  const ago = e.last ? Math.max(1, Math.floor((now - e.last) / (365.25 * 864e5))) : 0;
  el.innerHTML = `<div class="rw-card"><button type="button" class="rw-p" ${openAttrs(m)}>${posterOk(m.poster) ? `<img src="${esc(wallImg(m.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}</button>
    <div><h3>Time for another look at ${esc(m.title)}?</h3>
      <p>You gave it ${esc(starsText(e.rating))} · ${e.last ? `last seen ${plural(ago, "year")} ago` : "no watch date logged"} · on ${esc(e.on.slice(0, 2).join(" and "))}</p>
      <div class="rw-acts">${slug ? `<button class="btn" type="button" id="rw-add">＋ To Watch</button>` : ""}<button class="btn ghost" type="button" id="rw-skip">Not now</button></div></div></div>`;
  const add = $("#rw-add");
  if (add) add.onclick = async () => { add.disabled = true; try { await addToWatchQuick(m, { undo: true }); add.textContent = "Added ✓"; } catch (ex) { add.disabled = false; alertBox(esc(ex.message)); } };
  $("#rw-skip").onclick = () => { skip[e.id] = now + 28 * 864e5; Object.keys(skip).forEach(k => { if (skip[k] < now) delete skip[k]; });
    try { localStorage.setItem(RW_SKIP, JSON.stringify(skip)); } catch {} renderRwPick(); };
}

// ---------- Tonight's TV guide (To Watch → Show as → Guide) ----------
// A channel per service you have (then Jellyfin), each playing its To Watch titles back to back (Next up first) from
// the current half hour until bedtime: movies take their runtime, shows one episode. Tap a block for its details.
function renderTwGuide(rows, info) {
  const el = $("#tw-guide"), PPM = 4;
  const now = new Date(), start = new Date(now); start.setMinutes(now.getMinutes() < 30 ? 0 : 30, 0, 0);
  let { bed } = minsLeftTonight(); let span = Math.round((bed - start) / 60000);
  if (span < 120 || span > 8 * 60) span = 240;                          // daytime or bedtime very near: show four hours
  span = Math.ceil(span / 30) * 30;
  const ch = new Map();
  rows.filter(i => !i.hdr).forEach(i => {
    const { onMine } = info.get(i) || { onMine: [] }; if (!onMine.length) return;
    const k = onMine[0]; if (!ch.has(k)) ch.set(k, []); ch.get(k).push(i);
  });
  const chans = [...ch].sort((a, b) => (a[0] === "Jellyfin") - (b[0] === "Jellyfin") || b[1].length - a[1].length).slice(0, 10);
  if (!chans.length) { el.innerHTML = emptyState("📺", "Nothing on tonight", "None of these titles are on your services. Try fewer filters, or pick your services in Filters → My services.", []); return; }
  const tf = d => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const W = span * PPM, logo = n => { const pth = provLogos && (provLogos[n] || provLogos[canonService(n)]); return pth ? `<img src="https://image.tmdb.org/t/p/w92${esc(pth)}" alt="">` : ""; };
  const ticks = []; for (let t = 0; t < span; t += 30) ticks.push(`<span style="left:${t * PPM}px">${tf(new Date(+start + t * 60000))}</span>`);
  const nowX = Math.max(0, (now - start) / 60000) * PPM;
  const lanes = chans.map(([name, list]) => {
    const q = [...list].sort((a, b) => (b.next - a.next));
    let t = 0; const blocks = [];
    for (const i of q) {
      if (t >= span) break;
      const len = i.type === "TV" ? (+detailOf(i).ep_runtime || +i.runtime || 30) : (+i.runtime || 100);
      const end = Math.min(span, t + len), cut = t + len > span;
      blocks.push(`<button type="button" class="gd-b${i.next ? " next" : ""}" style="left:${t * PPM + 2}px;width:${Math.max(28, (end - t) * PPM - 4)}px" ${openAttrs(i)} title="${esc(i.title)} · ${tf(new Date(+start + t * 60000))}">
        <b>${esc(i.title)}</b><small>${esc([i.type === "TV" ? "1 episode" : "", fmtRuntimeMins(len), cut ? "continues ▸" : ""].filter(Boolean).join(" · "))}</small></button>`);
      t += len;
    }
    return `<div class="gd-row"><div class="gd-ch" title="${esc(name)}">${logo(name)}<span>${esc(name.replace(/^Amazon\s+/i, "").replace(/\s+Free$/i, ""))}</span></div><div class="gd-lane" style="width:${W}px">${blocks.join("")}</div></div>`;
  }).join("");
  el.innerHTML = `<div class="gd"><div class="gd-top"><b>Tonight on your services</b><span>${esc(tf(start))} – ${esc(tf(new Date(+start + span * 60000)))}</span></div>
    <div class="gd-scroll"><div class="gd-grid" style="width:${W + 108}px"><div class="gd-times"><div class="gd-ch">Time</div><div class="gd-tl" style="width:${W}px">${ticks.join("")}</div></div>
    ${lanes}<div class="gd-now" style="left:${108 + nowX}px" title="Now"></div></div></div>
    <div class="gd-foot">Next up titles (gold) go first. Uses the same filters and search as the list; ends at your bedtime (${esc(tf(bed))}).</div></div>`;
}
const fmtRuntimeMins = m => m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`;

// ---------- Departures board (Lists → Departures): what's leaving your services, as split-flap rows ----------
let dpAll = false, dpShowN = 40;
function renderDepartures() {
  const el = $("#depart"); if (!el) return;
  const today = parseISO(todayISO());
  const all = leavingItems.filter(i => i.date && i.date >= today).sort((a, b) => a.date - b.date || (onToWatch(b) - onToWatch(a)) || (b.tmdbRating || 0) - (a.tmdbRating || 0));
  const worth = all.filter(i => onToWatch(i) || (i.tmdbRating || 0) >= 70);
  const list = dpAll ? all : worth;
  el.hidden = false;
  if (!all.length) { el.innerHTML = `<div class="sg-empty">Nothing on your services is leaving in the next few weeks.</div>`; return; }
  const status = i => { const d = Math.round((i.date - today) / 864e5);
    return d <= 0 ? ["final", "Last day"] : d <= 2 ? ["final", "Final call"] : d <= 7 ? ["board", "Boarding"] : ["ok", "On time"]; };
  const md = d => d.toLocaleDateString("en-US", { month: "short", day: "2-digit" }).toUpperCase();
  const shown = list.slice(0, dpShowN);
  el.innerHTML = `<div class="dp-tools"><div class="tabs mini" role="tablist" aria-label="Show">
      <button class="tab" role="tab" data-dpall="0" aria-selected="${!dpAll}">Worth catching<span class="tab-n">${worth.length}</span></button>
      <button class="tab" role="tab" data-dpall="1" aria-selected="${dpAll}">Everything<span class="tab-n">${all.length}</span></button></div>
      <span class="note">Worth catching: on your To Watch list or rated 7+ on TMDB. Tap a row for details.</span></div>
    <div class="dp-board" role="table" aria-label="Leaving your services">
      <div class="dp-row dp-h" role="row"><span>Leaves</span><span aria-hidden="true"></span><span>Title</span><span class="dp-svc">Service</span><span>Status</span></div>
      ${shown.map(i => { const [cls, txt] = status(i); return `<button type="button" class="dp-row" role="row" ${openAttrs(i)}>
        <span class="dp-flap" data-flap="${esc(md(i.date))}">${esc(md(i.date))}</span>
        <span class="dp-ty" title="${i.type === "TV" ? "TV show" : "Movie"}" aria-label="${i.type === "TV" ? "TV show" : "Movie"}">${i.type === "TV" ? "📺" : "🎬"}</span>
        <span class="dp-flap" data-flap="${esc(i.title)}">${esc(i.title)}</span>
        <span class="dp-svc">${esc(i.service)}${onToWatch(i) ? `<span class="dp-mine">ON YOUR LIST</span>` : ""}</span>
        <span class="dp-st ${cls}">${txt}</span></button>`; }).join("")}
    </div>
    ${list.length > shown.length ? `<p style="margin:10px 0 0"><button class="btn ghost" type="button" id="dp-more">Show ${Math.min(40, list.length - shown.length)} more</button></p>` : ""}`;
  el.querySelectorAll("[data-dpall]").forEach(b => b.onclick = () => { dpAll = b.dataset.dpall === "1"; dpShowN = 40; renderDepartures(); });
  const more = $("#dp-more"); if (more) more.onclick = () => { dpShowN += 40; renderDepartures(); };
  flapIn(el);
}
// Split-flap effect: letters cycle, then settle left to right (first rows only; none with reduced motion).
function flapIn(root) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const CH = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const cells = [...root.querySelectorAll("[data-flap]")].slice(0, 24);
  const start = performance.now();
  const tick = t => {
    let busy = false;
    cells.forEach((c, n) => {
      const txt = c.dataset.flap.toUpperCase().slice(0, 26), el = t - start - (n >> 1) * 40, settle = Math.floor(el / 28);
      if (settle >= txt.length) { if (!c._done) { c._done = 1; c.textContent = c.dataset.flap; } return; }
      busy = true;
      c.innerHTML = [...txt].map((ch, k) => `<span>${esc(k < settle || ch === " " || el < 0 ? (el < 0 ? " " : ch) : CH[(Math.random() * CH.length) | 0])}</span>`).join("");
    });
    if (busy) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ---------- This month vs last month (Overview); this year vs last once there's a full last year to compare ----------
function renderMvm() {
  const el = $("#mvm"); if (!el) return;
  el.hidden = state.view !== "overview";
  if (el.hidden) return;
  const logs = [...movies.filter(m => m.date && !m.rewatchOf), ...seasons.filter(x => x.state === "Finished" && x.date)];
  const now = new Date(), cy = state.year && +state.year < now.getFullYear() ? +state.year : now.getFullYear();
  const prevYear = logs.filter(i => i.date.getFullYear() === cy - 1);
  let A, B, la, lb;
  if (prevYear.length >= 20 && cy === now.getFullYear() ? true : false) {
    A = logs.filter(i => i.date.getFullYear() === cy && i.date <= now); B = prevYear.filter(i => (i.date.getMonth() < now.getMonth()) || (i.date.getMonth() === now.getMonth() && i.date.getDate() <= now.getDate()));
    la = `${cy} so far`; lb = `${cy - 1} by this date`;
  } else {
    const m = cy === now.getFullYear() ? now.getMonth() : 11, a0 = new Date(cy, m, 1), b0 = new Date(cy, m - 1, 1);
    A = logs.filter(i => i.date >= a0 && i.date < new Date(cy, m + 1, 1)); B = logs.filter(i => i.date >= b0 && i.date < a0);
    const mn = d => d.toLocaleDateString("en-US", { month: "long" });
    la = `${mn(a0)}${cy === now.getFullYear() ? " so far" : ""}`; lb = mn(b0);
  }
  if (!A.length && !B.length) { el.hidden = true; return; }
  const hrs = l => Math.round(l.reduce((s2, i) => s2 + (titleMins(i) || 0), 0) / 60);
  const rated = l => l.filter(i => Number.isFinite(i.rating) && i.rating > 0), avg = l => { const r = rated(l); return r.length ? r.reduce((s2, i) => s2 + i.rating, 0) / r.length / 2 : 0; };
  const topG = l => { const c = new Map(); l.forEach(i => genresOf(i).slice(0, 2).forEach(g => c.set(g, (c.get(g) || 0) + 1))); return [...c].sort((a, b) => b[1] - a[1])[0]?.[0] || "—"; };
  const delta = (a, b, dec) => { const d = a - b; if (!b && !a) return ""; const v = dec ? Math.abs(d).toFixed(1) : Math.abs(Math.round(d));
    return +v === 0 ? `<i>same</i>` : `<i class="${d > 0 ? "up" : "down"}">${d > 0 ? "+" : "−"}${v}</i>`; };
  const ha = hrs(A), hb = hrs(B), aa = avg(A), ab = avg(B), ga = topG(A), gb = topG(B);
  el.innerHTML = `<div class="card-head"><div><h2>${esc(la)} vs ${esc(lb)}</h2><p class="note">Movies and finished seasons${la.includes("so far") ? "; the comparison fills in as the month goes" : ""}.</p></div></div>
    <div class="mvm-grid">
      <div class="mvm-c"><small>Hours</small><b>${ha}</b>${delta(ha, hb)}<div class="mvm-was">${esc(lb)}: ${hb}</div></div>
      <div class="mvm-c"><small>Titles</small><b>${A.length}</b>${delta(A.length, B.length)}<div class="mvm-was">${esc(lb)}: ${B.length}</div></div>
      <div class="mvm-c"><small>Average stars</small><b>${aa ? aa.toFixed(1) : "—"}</b>${aa && ab ? delta(aa, ab, true) : ""}<div class="mvm-was">${esc(lb)}: ${ab ? ab.toFixed(1) : "—"}</div></div>
      <div class="mvm-c"><small>Top genre</small><b style="font-size:16px">${esc(ga)}</b><div class="mvm-was">${ga === gb ? "same as" : "was"} ${esc(gb)}${ga === gb ? ` in ${esc(lb)}` : ""}</div></div>
    </div>`;
}

// ---------- Fits tonight (To Watch, evenings): what finishes before your bedtime ----------
const bedtimeGet = () => { try { return localStorage.getItem("watchlog-bedtime") || "00:00"; } catch { return "00:00"; } };
function minsLeftTonight() {
  const now = new Date(), [h, m] = bedtimeGet().split(":").map(Number), bed = new Date(now);
  bed.setHours(h, m, 0, 0); if (bed <= now) bed.setDate(bed.getDate() + 1);
  return { left: Math.round((bed - now) / 60000), bed };
}
function renderFitsTonight(rows) {
  const el = $("#tw-fits"), hr = new Date().getHours(), { left, bed } = minsLeftTonight();
  el.hidden = !(hr >= 17 || hr < 3) || left < 25 || left > 7 * 60 || !!$("#tw-search").value.trim();
  if (el.hidden) return;
  const epMins = i => +detailOf(i).ep_runtime || +i.runtime || 0;
  const mv = rows.filter(i => !i.hdr && i.type === "Movie" && +i.runtime && +i.runtime <= left).sort((a, b) => (b.next - a.next) || (b.runtime - a.runtime));
  const tv = rows.filter(i => !i.hdr && i.type === "TV" && epMins(i) && epMins(i) <= left).sort((a, b) => (b.next - a.next) || epMins(b) - epMins(a));
  if (!mv.length && !tv.length) { el.hidden = true; return; }
  const done = m => new Date(Date.now() + m * 60000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const hm = m => `${m >= 60 ? Math.floor(m / 60) + "h " : ""}${m % 60}m`, bedT = bed.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const pick = [...mv.slice(0, 6), ...tv.slice(0, 4)];
  el.innerHTML = `<div class="ft-card"><div class="ft-h"><b>⏰ ${hm(left)} until ${bedT}</b><span>${fmt(mv.length)} movie${mv.length === 1 ? "" : "s"} and ${fmt(tv.length)} show${tv.length === 1 ? "" : "s"} fit tonight</span>
      <button type="button" class="link ft-bed" title="Change your bedtime">Bedtime ${bedT}</button></div>
    <div class="ft-row">${pick.map(i => { const m = i.type === "TV" ? epMins(i) : +i.runtime;
      return `<button type="button" class="ft-t" ${openAttrs(i)}>${posterOk(i.poster) ? `<img src="${esc(wallImg(i.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="ph">${esc(i.title)}</span>`}
        <span class="ft-n">${esc(i.title)}</span><small>${i.type === "TV" ? `1 ep · ${hm(m)}` : `${hm(m)} · done ${done(m)}`}</small></button>`; }).join("")}</div></div>`;
  el.querySelector(".ft-bed").onclick = () => { const v = prompt("What time is bedtime? (like 23:30 or 00:00)", bedtimeGet()); if (v && /^\d{1,2}:\d{2}$/.test(v.trim())) { try { localStorage.setItem("watchlog-bedtime", v.trim().padStart(5, "0")); } catch {} renderToWatch(); } };
}

// ---------- Weather picks (To Watch): Chicago's weather from Open-Meteo (free, no key), cached 30 minutes ----------
const WX_KEY = "watchlog-wx", WX_LAT = 41.88, WX_LON = -87.63, WX_PLACE = "Chicago";
let wxNow = null, wxState = "";
function wxKind(c) { return [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(c) ? "rain" : [71, 73, 75, 77, 85, 86].includes(c) ? "snow" : [45, 48].includes(c) ? "fog" : c <= 1 ? "clear" : "cloudy"; }
async function wxLoad() {
  if (wxState) return; wxState = "loading";
  loadXGenres().then(() => { if (wxNow && state.view === "towatch") renderWxPicks(twRowsNow); });
  try { const c = JSON.parse(localStorage.getItem(WX_KEY) || "null"); if (c && Date.now() - c.t < 30 * 60000) { wxNow = c.w; wxState = "done"; return wxAfter(); } } catch {}
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${WX_LAT}&longitude=${WX_LON}&current=temperature_2m,weather_code,is_day&temperature_unit=fahrenheit`);
    const j = await r.json(), cur = j.current || {};
    wxNow = { temp: Math.round(cur.temperature_2m), code: cur.weather_code, day: !!cur.is_day };
    try { localStorage.setItem(WX_KEY, JSON.stringify({ t: Date.now(), w: wxNow })); } catch {}
  } catch { wxNow = null; }
  wxState = "done"; wxAfter();
}
let xGenres = null;
function loadXGenres() {
  if (xGenres) return Promise.resolve();
  return fetchText("data/genres.json").then(t => { try { xGenres = JSON.parse(t || "{}") || {}; } catch { xGenres = {}; } }).catch(() => { xGenres = {}; });
}
function wxGenresOf(i) {
  const d = detailOf(i), own = d.genres || d.g || i.genres;
  if (own && own.length) return own;
  const k = `${isTVItem(i) ? "tv" : "movie"}:${i.tmdb}`;
  if (xGenres && xGenres[k]) return xGenres[k];
  if (i.because && i.because.length) {                 // Discover: borrow from the titles it was suggested because of
    const seeds = i.because.map(t => [...movies, ...seasons].find(m => normTitle(m.title) === normTitle(t))).filter(Boolean);
    return [...new Set(seeds.flatMap(m => { const dd = detailOf(m); return dd.genres || dd.g || m.genres || []; }))];
  }
  return [];
}
function wxAfter() { applyWxFx(); if (state.view === "towatch") renderWxPicks(twRowsNow); }
function renderWxPicks(rows) {
  const el = $("#tw-wx");
  if (!wxNow) { el.hidden = true; if (!wxState) wxLoad(); return; }
  const k = wxKind(wxNow.code), hot = wxNow.temp >= 80 && !["rain", "snow"].includes(k), night = !wxNow.day;
  const g = i => wxGenresOf(i).join(" ");
  const COZY = /Drama|Mystery|Romance|Animation|Family|Crime|Fantasy|History/, LIGHT = /Comedy|Action|Adventure|Music|Animation/;
  let line, fit;
  if (k === "snow") { line = "Snowed in? Settle into a long one"; fit = i => COZY.test(g(i)) || +i.runtime >= 120; }
  else if (k === "rain") { line = `Cozy picks for a rainy ${night ? "night" : "day"}`; fit = i => COZY.test(g(i)); }
  else if (hot) { line = "Too hot to think: light and short"; fit = i => LIGHT.test(g(i)) && (!+i.runtime || +i.runtime <= 110); }
  else if (k === "fog") { line = "Foggy out: something mysterious"; fit = i => /Mystery|Thriller|Horror|Crime/.test(g(i)); }
  else { line = night ? "Clear night: crowd-pleasers" : "Nice out: save these for tonight"; fit = i => { const d = detailOf(i); return i.next || parseFloat(d.rt) >= 85 || +d.mc >= 75 || +i.tmdbRating >= 7.5 || (i.kind === "suggest" && i.because.length >= 2); }; }
  const pick = rows.filter(i => !i.hdr && fit(i)).sort((a, b) => (b.next - a.next) || Math.random() - .5).slice(0, 8);
  // Something new: Discover picks and New this week arrivals on your services that fit the weather (whether or not they're on To Watch)
  const mine = myServices(), onMine = i => (i.streaming || []).some(sv => mine.has(String(sv).toLowerCase())) || (i.newOn || []).some(sv => mine.has(String(sv).toLowerCase()));
  const seenK = new Set(pick.map(i => normTitle(i.title)));
  const fresh = [...visibleSuggestions(), ...visibleArrivals()].filter(i => (!mine.size || onMine(i)) && fit(i) && !seenK.has(normTitle(i.title)) && (seenK.add(normTitle(i.title)), true))
    .sort(() => Math.random() - .5).slice(0, 8);
  el.hidden = pick.length + fresh.length < 2 || !!$("#tw-search").value.trim();
  if (el.hidden) return;
  const ic = { rain: "🌧", snow: "❄️", fog: "🌫", clear: night ? "🌙" : "☀️", cloudy: "☁️" }[k];
  el.innerHTML = `<div class="wx-card wx-${k}"><div class="wx-h"><span class="wx-ic">${ic}</span><b>${wxNow.temp}°</b><span>${esc(WX_PLACE)}</span><span class="wx-l">${esc(line)}</span></div>
    ${pick.length ? `<div class="wx-sub">From your To Watch</div><div class="ft-row">${pick.map(i => `<button type="button" class="ft-t" ${openAttrs(i)}>${posterOk(i.poster) ? `<img src="${esc(wallImg(i.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="ph">${esc(i.title)}</span>`}<span class="ft-n">${esc(i.title)}</span></button>`).join("")}</div>` : ""}
    ${fresh.length ? `<div class="wx-sub">Something new on your services</div><div class="ft-row">${fresh.map(i => `<div class="ft-t wx-new"><button type="button" class="ft-p" ${openAttrs(i)}>${posterOk(i.poster) ? `<img src="${esc(wallImg(i.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="ph">${esc(i.title)}</span>`}<span class="ft-n">${esc(i.title)}</span></button>
        ${slug ? `<button type="button" class="wx-add" ${i.kind === "suggest" ? `data-wxsg="${esc(i.tmdb)}"` : `data-wxar="${esc(i.key)}"`}>＋ To Watch</button>` : ""}</div>`).join("")}</div>` : ""}</div>`;
  el.querySelectorAll("[data-wxsg]").forEach(b => b.onclick = () => actOnSuggestion(b.dataset.wxsg, "add", b));
  el.querySelectorAll("[data-wxar]").forEach(b => b.onclick = () => actOnArrival(b.dataset.wxar, "add", b));
}
const wxFxOn = () => { try { return localStorage.getItem("watchlog-wxfx") === "1"; } catch { return false; } };
function applyWxFx() {
  document.querySelector(".wx-fx")?.remove();
  if (!wxFxOn() || !wxNow || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const k = wxKind(wxNow.code); if (k !== "rain" && k !== "snow") return;
  const fx = document.createElement("div"); fx.className = `wx-fx ${k}`; fx.setAttribute("aria-hidden", "true");
  fx.innerHTML = Array.from({ length: k === "snow" ? 45 : 70 }, () => `<i style="left:${(Math.random() * 100).toFixed(1)}%;animation-duration:${(k === "snow" ? 6 + Math.random() * 6 : .7 + Math.random() * .6).toFixed(2)}s;animation-delay:-${(Math.random() * 8).toFixed(2)}s"></i>`).join("");
  document.body.append(fx);
}
$("#set-wxfx").checked = wxFxOn();
$("#set-wxfx").onchange = e => { try { localStorage.setItem("watchlog-wxfx", e.target.checked ? "1" : "0"); } catch {} if (e.target.checked && !wxNow) wxLoad(); else applyWxFx(); };
if (wxFxOn()) setTimeout(wxLoad, 3000);


$("#feed-btn").onclick = openFeed;
// ---------- Hover previews (To Watch, Discover, New this week, Leaving soon walls; computer only) ----------
const hpOn = () => { try { return localStorage.getItem("watchlog-hp") !== "0"; } catch { return true; } };
const HP_TILES = "#tw-grid .ltile, #sg-grid .sg, #nw-grid .sg, #go-body .ltile";
let hpTile = null, hpT = null;
function hpStop() {
  clearTimeout(hpT); hpT = null;
  if (hpTile) { hpTile.querySelectorAll(".hp, .hp-m").forEach(x => x.remove()); hpTile = null; }
}
function hpStart(t) {
  const pb = t.querySelector(".pbtn[data-dk]"); if (!pb) return;
  const i = itemFrom(pb.dataset.dk, pb.dataset.dr), id = i && ytIdOf(detailOf(i).trailer); if (!id) return;
  hpTile = t;
  const box = document.createElement("span"); box.className = "hp"; box.setAttribute("aria-hidden", "true");
  box.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&controls=0&playsinline=1&rel=0&modestbranding=1&iv_load_policy=3&disablekb=1&loop=1&playlist=${id}" allow="autoplay; encrypted-media" tabindex="-1" title=""></iframe>`;
  const m = document.createElement("span"); m.className = "hp-m"; m.textContent = "🔇"; m.setAttribute("aria-hidden", "true");
  pb.append(box, m);
  setTimeout(() => { if (hpTile === t) box.classList.add("on"); }, 700);          // fade in once it has started (hides the loading flash)
}
document.addEventListener("mouseover", e => {
  if (!hpOn() || !matchMedia("(hover: hover) and (pointer: fine)").matches || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const t = e.target.closest && e.target.closest(HP_TILES);
  if (t === hpTile || (t && hpT && t._hpWait)) return;
  hpStop(); document.querySelectorAll("._hpw").forEach(x => { x._hpWait = false; x.classList.remove("_hpw"); });
  if (!t || t.closest(".selecting, .picking") || document.querySelector("dialog[open]")) return;
  t._hpWait = true; t.classList.add("_hpw");
  hpT = setTimeout(() => { t._hpWait = false; t.classList.remove("_hpw"); hpT = null; if (t.matches(":hover")) hpStart(t); }, 1000);
});
document.addEventListener("visibilitychange", () => { if (document.hidden) hpStop(); });
document.addEventListener("click", e => { if (hpTile && e.target.closest && e.target.closest(HP_TILES) === hpTile) hpStop(); }, true);   // opening the details stops it
$("#set-hp").checked = hpOn();
$("#set-hp").onchange = e => { try { localStorage.setItem("watchlog-hp", e.target.checked ? "1" : "0"); } catch {} if (!e.target.checked) hpStop(); };
$("#cs-open").onclick = () => openSurf();
// Warm the extras up once the browser is idle, well after load, so the first tap is instant.
setTimeout(() => (window.requestIdleCallback || setTimeout)(() => needExtras().catch(() => {})), 15000);
// ---------- Genre chips (To Watch): filter by genre; several combine; Anime = animated + Japanese (or tagged anime) ----------
const TW_G_KEY = "watchlog-tw-genres";
let twGenreSel = new Set((() => { try { return JSON.parse(localStorage.getItem(TW_G_KEY) || "[]"); } catch { return []; } })());
const TW_G_SPLIT = { "Action & Adventure": ["Action", "Adventure"], "Sci-Fi & Fantasy": ["Sci-Fi", "Fantasy"], "War & Politics": ["War", "Politics"], "Science Fiction": ["Sci-Fi"], "TV Movie": [] };
const TW_G_ICON = { Anime: "🎌", Comedy: "😂", Action: "💥", Animation: "🎨", Drama: "🎭", Mystery: "🔍", Horror: "😱", Thriller: "🔪", Crime: "🕵", Adventure: "🗺", Fantasy: "🧙",
  "Sci-Fi": "🚀", Documentary: "📽", Family: "👨‍👩‍👧", Romance: "💘", History: "📜", War: "🎖", Music: "🎵", Western: "🤠", Kids: "🧸", Reality: "📺", Politics: "🏛", Soap: "🧼", Talk: "🎙", News: "📰" };
function twGenres(i) {
  if (i._g) return i._g;
  const d = detailOf(i), raw = d.g || d.genres || i.genres || [], out = new Set();
  raw.forEach(g => (TW_G_SPLIT[g] || [g]).forEach(x => out.add(x)));
  const kw = (d.keywords || []).join(" ").toLowerCase();
  if (out.has("Animation") && (d.lang === "ja" || /\banime\b/.test(kw))) out.add("Anime");
  return (i._g = [...out]);
}
function renderTwGenres(rows) {
  const el = $("#tw-genres"), cnt = new Map();
  rows.forEach(i => twGenres(i).forEach(g => cnt.set(g, (cnt.get(g) || 0) + 1)));
  [...twGenreSel].forEach(g => { if (!cnt.has(g)) cnt.set(g, 0); });
  const order = [...cnt].sort((a, b) => (b[0] === "Anime") - (a[0] === "Anime") || b[1] - a[1] || a[0].localeCompare(b[0]));
  el.hidden = order.length < 2;
  if (el.hidden) return;
  el.innerHTML = `<button type="button" class="chip${twGenreSel.size ? " off" : ""}" data-twg="">All</button>` + order.map(([g, n]) =>
    `<button type="button" class="chip${twGenreSel.has(g) ? "" : " off"}" data-twg="${esc(g)}" aria-pressed="${twGenreSel.has(g)}">${TW_G_ICON[g] ? TW_G_ICON[g] + " " : ""}${esc(g)} <small>${n}</small></button>`).join("");
  el.querySelectorAll("[data-twg]").forEach(b => b.onclick = () => {
    const g = b.dataset.twg;
    if (!g) twGenreSel.clear(); else twGenreSel.has(g) ? twGenreSel.delete(g) : twGenreSel.add(g);
    try { localStorage.setItem(TW_G_KEY, JSON.stringify([...twGenreSel])); } catch {}
    renderToWatch();
  });
}
// ---------- Seasons seen (Seen it TV shows) ----------
// hidden.json keeps which seasons you saw ("seasons") and how many the show has ("of", from TMDB).
const ssRange = ss => { const a = [...ss].sort((x, y) => x - y), out = []; for (let i = 0; i < a.length; i++) { let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; out.push(i === j ? `${a[i]}` : `${a[i]}–${a[j]}`); i = j; } return out.join(", "); };
function seasonsLabel(x) {
  const ss = x.seasons || [], sk = x.skip || [], of = +x.of || 0;
  if (!ss.length) return sk.length ? `Skipped S${ssRange(sk)}` : "Seasons ?";
  if (of && ss.length >= of && ss.includes(of)) return of === 1 ? "All" : `All ${of}`;
  return `S${ssRange(ss)}${of ? ` of ${of}` : ""}${sk.length ? ` · skipped S${ssRange(sk)}` : ""}`;
}
const seasonsBadge = x => x.type === "TV" ? `<span class="ss-badge" title="Seasons you've seen">${esc(seasonsLabel(x))}</span>` : "";
// Next season to watch: past the last one seen or skipped (a skipped season counts as done with).
const nextSeason = x => { const ss = x.seasons || [], sk = x.skip || [], of = +x.of || 0; if (!ss.length || !of) return 0;
  const done = new Set([...ss, ...sk]); let n = Math.max(...done) + 1; while (done.has(n)) n++; return n <= of ? n : 0; };
// Season chips cycle: not seen → seen ✓ → skipped → not seen.
function ssChip(k, ss, sk, attr) {
  const st = ss.has(k) ? "on" : sk.has(k) ? "skip" : "";
  return `<button type="button" class="ss-chip${st ? " " + st : ""}" ${attr}="${k}" aria-pressed="${!!st}" title="${st === "on" ? `S${k} seen · tap to mark skipped` : st === "skip" ? `S${k} skipped (not finishing it) · tap to clear` : `Tap if you've seen S${k}`}">S${k}${st === "on" ? " ✓" : ""}</button>`;
}
const ssCycle = (k, ss, sk) => { if (ss.has(k)) { ss.delete(k); sk.add(k); } else if (sk.has(k)) sk.delete(k); else ss.add(k); };
const ssSorted = set => [...set].sort((a, b) => a - b);
async function saveSeenSeasons(t, list, skip = t.skip || []) {
  if (!getToken()) { openDlg(addForm); return; }
  const p = hidPending(), before = JSON.stringify(p);
  p.seasons = (p.seasons || []).filter(e => e.tmdb !== t.tmdb); p.seasons.push({ tmdb: t.tmdb, s: list, k: skip, t: Date.now() }); saveHidPending(p);
  t.seasons = list; t.skip = skip;
  if (detailDlg.open && lastDetail) openDetail(lastDetail);
  renderUnrated(); renderHidSecs(); if (["tv", "movies"].includes(state.view)) renderWatchingMovies();
  try { await submitIssue(`Rate seen: ${t.title} (seasons)`, null, [["Title", t.title], ["TMDB ID", t.tmdb], ["Type", "TV"], ["Seasons", list.join(",")], ["Skipped", skip.join(",")]],
    (list.length ? `${t.title}: seen S${ssRange(list)}` : `${t.title}: seasons cleared`) + (skip.length ? ` · skipped S${ssRange(skip)}` : "")); }
  catch (ex) { try { saveHidPending(JSON.parse(before)); } catch {} if (detailDlg.open && lastDetail) openDetail(lastDetail); alertBox(`Couldn't save the seasons for ${esc(t.title)}: ${esc(ex.message)}`); }
}
// Shows on Seen it you didn't finish: shown on the TV tab under Continue watching.
function pickupShows() {
  const fromSeen = hiddenLists().seen.filter(e => e.type === "TV" && nextSeason(e))
    .map(e => ({ kind: "hidden", type: "TV", title: e.title, year: e.year, tmdb: String(e.tmdb), poster: e.poster, seasons: e.seasons, skip: e.skip, of: e.of, date: e.date }));
  const have = new Set(fromSeen.map(x => normTitle(x.title)));
  const fromTw = towatch.filter(i => i.type === "TV" && i.seenSeasons.length && !have.has(normTitle(i.title)))      // To Watch shows with seasons marked seen
    .map(i => ({ ...i, seasons: i.seenSeasons, skip: i.skipSeasons, of: +detailOf(i).seasons || 0, date: i.added ? isoOf(i.added) : "" })).filter(nextSeason);
  return [...fromSeen, ...fromTw].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
}
let pickupAll = false;
function pickupHTML(list) {
  if (!list.length) return "";
  const shown = pickupAll ? list : list.slice(0, 8);
  return `<div class="pu"><h3 class="pu-h">Pick up where you left off <small>${plural(list.length, "show")} on Seen it with seasons left</small></h3>
    <div class="pu-grid">${shown.map((x, n) => `<div class="pu-t"><button class="pu-p" type="button" data-puopen="${n}" aria-label="Details for ${esc(x.title)}">${posterOk(x.poster) ? `<img src="${esc(x.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span>${esc(x.title)}</span>`}</button>
      <div class="pu-m"><b title="${esc(x.title)}">${esc(x.title)}</b><small>Seen S${esc(ssRange(x.seasons))} of ${x.of} · <span class="pu-next">S${nextSeason(x)} next</span></small>
      ${slug ? `<button class="btn ghost" type="button" data-pustart="${n}" title="Log season ${nextSeason(x)} as started">▶ Start S${nextSeason(x)}</button>` : ""}</div></div>`).join("")}</div>
    ${list.length > 8 ? `<button class="lnk" type="button" data-puall>${pickupAll ? "Show fewer" : `Show all ${list.length}`}</button>` : ""}</div>`;
}
function wirePickup(el, list) {
  const shown = pickupAll ? list : list.slice(0, 8);
  el.querySelectorAll("[data-puopen]").forEach(b => b.onclick = () => { const x = shown[+b.dataset.puopen]; openDetail(x.kind === "towatch" ? towatch.find(t => t.row === x.row) || x : { ...x, kind: "listitem" }); });
  el.querySelectorAll("[data-pustart]").forEach(b => b.onclick = () => {
    const x = shown[+b.dataset.pustart];
    openWatched({ ...x, type: "TV" });
    $("#t-season").value = nextSeason(x); $("#t-progress").value = "Watching"; if (typeof syncAdd === "function") syncAdd();
  });
  const all = el.querySelector("[data-puall]"); if (all) all.onclick = () => { pickupAll = !pickupAll; renderWatchingMovies(); };
}

// ---------- "Didn't watch it" (Unrated / Seen it) ----------
// For titles on Seen it that someone else in the house watched (a Netflix history import brings those in): take them
// off Seen it so they count for nothing and can be suggested again; or move them to Not interested. One at a time
// (with Undo) or several at once (Select).
let hsSel = null;                  // { which: "unrated" | "seenit", picked: Map tmdb → item }
const hsSelOn = w => !!hsSel && hsSel.which === w;
const hsPicked = x => !!hsSel && hsSel.picked.has(String(x.tmdb));
function hsRerender() { renderUnrated(); renderHidSecs(); renderHsBulk(); }
function hsToggle(x) { const k = String(x.tmdb); hsSel.picked.has(k) ? hsSel.picked.delete(k) : hsSel.picked.set(k, x); hsRerender(); }
function renderHsBulk() {
  const bar = $("#hs-bulk"); bar.hidden = !hsSel || state.view !== "overview";
  if (bar.hidden) return;
  $("#hsb-n").textContent = `${fmt(hsSel.picked.size)} selected`;
  bar.querySelectorAll("[data-hsb]").forEach(b => b.disabled = !hsSel.picked.size);
}
document.addEventListener("click", e => {
  const b = e.target.closest("[data-hssel]"); if (!b) return;
  hsSel = hsSel && hsSel.which === b.dataset.hssel ? null : { which: b.dataset.hssel, picked: new Map() };
  hsRerender();
});
$("#hsb-done").onclick = () => { hsSel = null; hsRerender(); };
$("#hsb-all").onclick = () => {
  if (!hsSel) return;
  const sec = $(hsSel.which === "unrated" ? "#unrated" : "#seenit");
  (sec._shown || []).forEach(x => hsSel.picked.set(String(x.tmdb), x)); hsRerender();
};
async function hsApply(items, action) {        // action: "unhide" (didn't watch it) or "dismissed" (not interested)
  if (!items.length) return;
  if (!getToken()) { openDlg(addForm); return; }
  const before = JSON.stringify(hidPending()), p = hidPending();
  for (const x of items) {
    const t = String(x.tmdb);
    if (action === "unhide") { p.add = p.add.filter(a => a.tmdb !== t); p.undo = p.undo.filter(u => u.tmdb !== t); p.undo.push({ tmdb: t, t: Date.now() }); }
    else { p.undo = p.undo.filter(u => u.tmdb !== t); p.add = p.add.filter(a => a.tmdb !== t);
      p.add.push({ tmdb: t, list: "dismissed", title: x.title, type: x.type, year: String(x.year || "").slice(0, 4), poster: x.poster || "", date: todayISO(), t: Date.now() }); }
  }
  saveHidPending(p); hsRerender(); renderSuggestCount();
  const what = items.length === 1 ? items[0].title : plural(items.length, "title");
  try {
    if (items.length === 1 && action === "unhide")
      await submitIssue(`Unhide suggestion: ${items[0].title}`, null, [["Title", items[0].title], ["TMDB ID", String(items[0].tmdb)]], `${what} (didn't watch it)`, { undo: true });
    else
      for (let i = 0; i < items.length; i += 150) {
        if (i) await new Promise(r => setTimeout(r, IMPORT_GAP));          // more than 150: space the saves out
        await submitIssue(`Bulk suggestions: ${action === "unhide" ? "didn't watch" : "not interested"} (${Math.min(150, items.length - i)})`, null,
          [["Action", action], ["Items", JSON.stringify(items.slice(i, i + 150).map(x => ({ title: x.title, tmdb: String(x.tmdb), type: x.type, year: String(x.year || ""), poster: posterOk(x.poster) ? x.poster : "" })))]],
          action === "unhide" ? `${what} (didn't watch)` : `${what} (not interested)`, i === 0 ? { undo: true } : {}); }
  } catch (ex) { try { saveHidPending(JSON.parse(before)); } catch {} hsRerender(); renderSuggestCount(); if (!ex.undone) alertBox(`Couldn't update ${esc(what)}: ${esc(ex.message)}`); }
}
document.querySelectorAll("[data-hsb]").forEach(b => b.onclick = () => {
  if (!hsSel || !hsSel.picked.size) return;
  const items = [...hsSel.picked.values()]; hsSel = null; hsApply(items, b.dataset.hsb);
});
function wireHsActs(el, shown, which) {
  el._shown = shown;
  el.querySelectorAll("[data-hsnot]").forEach(b => b.onclick = e => { e.stopPropagation(); hsApply([shown[+b.dataset.hsnot]], "unhide"); });
  el.querySelectorAll("[data-hsno]").forEach(b => b.onclick = e => { e.stopPropagation(); hsApply([shown[+b.dataset.hsno]], "dismissed"); });
  if (which === "unrated") {
    el.querySelectorAll("[data-hslog]").forEach(b => b.onclick = () => openWatched(shown[+b.dataset.hslog]));
    el.querySelectorAll("[data-hsdots]").forEach(b => b.onclick = e => {
      e.stopPropagation(); const w = b.parentElement, open = !w.classList.contains("menu-open");
      document.querySelectorAll(".hs-pwrap.menu-open").forEach(x => x.classList.remove("menu-open")); w.classList.toggle("menu-open", open);
    });
  }
}

// ---------- Seen it / Not interested (Overview) ----------
// Poster walls of the titles you've hidden from Suggested. Seen it: rate on the poster; ⋯ for Log it / Undo.
// Not interested: ⋯ for + To Watch / Undo. Both start closed.
const hidSec = { seenit: { show: 24, sort: "recent", svc: "" }, notint: { show: 24 } };
function hidSecRows(which, noFilter) {
  const h = hiddenLists();
  let rows = (which === "seenit" ? h.seen : h.dismissed).map(e => ({ kind: "hidden", type: e.type === "TV" ? "TV" : "Movie", title: e.title, year: e.year,
    tmdb: String(e.tmdb), poster: e.poster, date: e.date, rating: Number.isFinite(+e.rating) && +e.rating > 0 ? +e.rating : null, seasons: e.seasons, skip: e.skip, of: e.of, svc: hsSvc(e), checked: !!e.s_d }));
  if (which === "seenit") {
    if (!noFilter) rows = hsFilterRows(svcFilterRows(rows, hidSec.seenit.svc), "seenit");
    const by = { unrated: (a, b) => (a.rating != null) - (b.rating != null), rating: (a, b) => (b.rating || 0) - (a.rating || 0), title: (a, b) => (a.title || "").localeCompare(b.title || "") }[hidSec.seenit.sort];
    if (by) rows = rows.map((x, i) => [x, i]).sort((p, q) => by(p[0], q[0]) || p[1] - q[1]).map(p => p[0]);
  }
  return rows;
}
function renderHidSecs() { renderHidSec("seenit"); if ($("#notint-dlg").open) renderHidSec("notint"); }
function renderHidSec(which) {
  const el = $(`#${which}`), seen = which === "seenit", cfg = hidSec[which];
  const rows = hidSecRows(which);
  const unf = seen ? hidSecRows(which, true) : rows;
  if (!libShow(which, el, unf.length)) return;
  const rated = seen ? unf.filter(x => x.rating).length : 0;
  const head = secHead(which, seen ? "Seen it" : "Not interested", seen ? `${plural(unf.length, "title")} · ${fmt(rated)} rated` : plural(rows.length, "title"));
  const rr = () => renderHidSec(which);
  if (!secOpen[which]) { el.innerHTML = head; wireSec(el, which, rr); return; }
  const shown = rows.slice(0, cfg.show), editable = !!slug;
  const when = x => x.date ? `marked ${fmtDate(parseISO(x.date), parseISO(x.date).getFullYear() !== new Date().getFullYear())}` : "";
  el.innerHTML = head + `<div class="unr-bar sec-sub"><p class="tiny">${seen ? "Titles you've already watched, kept out of Suggested and New this week. Ratings here don't count toward any year; 4★ and up help Suggested."
      : "Titles you said you're not interested in, kept out of Suggested and New this week."}</p>
      <div class="tabs mini pz-seg" role="radiogroup" aria-label="Poster size"><button class="tab" type="button" data-pz="S" title="Small posters">S</button><button class="tab" type="button" data-pz="M" title="Medium posters">M</button><button class="tab" type="button" data-pz="L" title="Large posters">L</button></div>
      ${seen && editable ? `<button class="chip ${hsSelOn("seenit") ? "on" : "off"}" type="button" data-hssel="seenit" aria-pressed="${hsSelOn("seenit")}" title="Pick several to change at once">☑ Select</button>` : ""}
      ${seen ? `<select id="seenit-sort" aria-label="Sort Seen it"><option value="recent">Recently marked</option><option value="unrated">Unrated first</option><option value="rating">Rating</option><option value="title">Title</option></select>` : ""}</div>
    ${seen ? svcChipsHTML(unf, cfg.svc, "seenit-svc") + hsFilterHTML(unf, "seenit") : ""}
    ${rows.length ? "" : `<p class="tiny">Nothing on Seen it matches those filters.</p>`}
    <div class="unr-grid">${shown.map((x, n) => `<div class="unr-tile hs-tile">
      <div class="hs-pwrap">${seen ? svcPosterBadge(x) : ""}${seasonsBadge(x)}<button class="unr-post" type="button" data-hsopen="${n}" aria-label="Details for ${esc(x.title)}">${posterOk(x.poster) ? `<img src="${esc(x.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span>${esc(x.title)}</span>`}</button>
        ${editable ? `<button class="hs-dots" type="button" data-hsdots aria-label="More for ${esc(x.title)}" aria-haspopup="true">⋯</button>
        <div class="fr-menu hs-menu">${seen ? `<button type="button" data-hslog="${n}">Log it</button>` : `<button type="button" data-hstw="${n}">+ To Watch</button>`}
          ${seen && x.rating ? `<button type="button" data-hsclr="${n}">Clear rating</button>` : ""}
          ${seen ? `<button type="button" data-hsnot="${n}">Didn't watch it</button><button type="button" data-hsno="${n}">Not interested</button>` : `<button type="button" data-hsundo="${n}">Undo Not interested</button>`}</div>` : ""}
        ${seen && hsSelOn("seenit") ? `<span class="hs-ck${hsPicked(x) ? " on" : ""}" aria-hidden="true">${hsPicked(x) ? "✓" : ""}</span>` : ""}</div>
      <b title="${esc(x.title)}">${esc(x.title || "Untitled")}</b><small>${esc([x.year, x.type === "TV" ? "TV" : "Movie"].filter(Boolean).join(" · "))}</small>
      ${seen ? (editable ? `<span class="hs-stars" role="slider" tabindex="0" aria-label="Your rating for ${esc(x.title)}" aria-valuemin="0" aria-valuemax="10" aria-valuenow="${x.rating || 0}" data-hsr="${n}" title="${x.rating ? `${x.rating}/10 · click to change` : "Click to rate: left half of a star for ½"}"><i style="width:${(x.rating || 0) * 10}%"></i></span>`
        : x.rating ? starsHTML(x.rating) : "") : `<small>${esc(when(x))}</small>`}
    </div>`).join("")}</div>
    ${rows.length > cfg.show ? `<div class="actions"><button class="btn ghost" type="button" data-hsmore>Show more (${fmt(rows.length - cfg.show)} left)</button></div>` : ""}`;
  wireSec(el, which, rr);
  if (seen) { $("#seenit-sort").value = cfg.sort; $("#seenit-sort").onchange = e => { cfg.sort = e.target.value; rr(); };
    el.querySelectorAll("#seenit-svc [data-svcf]").forEach(b => b.onclick = () => { cfg.svc = b.dataset.svcf; cfg.show = 24; rr(); });
    wireHsFilters(el, "seenit", () => { cfg.show = 24; rr(); }); }
  const more = el.querySelector("[data-hsmore]"); if (more) more.onclick = () => { cfg.show += 48; rr(); };
  el.querySelectorAll("[data-hsopen]").forEach(b => b.onclick = () => seen && hsSelOn("seenit") ? hsToggle(shown[+b.dataset.hsopen]) : openDetail({ ...shown[+b.dataset.hsopen], kind: "listitem" }));
  if (seen) wireHsActs(el, shown, "seenit");
  el.querySelectorAll("[data-hsdots]").forEach(b => b.onclick = e => {
    e.stopPropagation(); const w = b.parentElement, open = !w.classList.contains("menu-open");
    el.querySelectorAll(".hs-pwrap.menu-open").forEach(x => x.classList.remove("menu-open"));
    w.classList.toggle("menu-open", open);
  });
  el.querySelectorAll("[data-hsr]").forEach(st => {
    const x = shown[+st.dataset.hsr], fill = st.querySelector("i");
    const at = e => { const r = st.getBoundingClientRect(), px = Math.min(Math.max(e.clientX - r.left, 0), r.width - 1); return Math.min(10, Math.max(1, Math.ceil(px / r.width * 10))); };
    st.onmousemove = e => { fill.style.width = `${at(e) * 10}%`; };
    st.onmouseleave = () => { fill.style.width = `${(x.rating || 0) * 10}%`; };
    st.onclick = e => { const v = at(e); if (v !== x.rating) rateUnrated(x, v); };
    st.onkeydown = e => {
      const cur = Math.round(x.rating || 0);
      if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); rateUnrated(x, Math.min(10, cur + 1)); }
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); if (cur > 1) rateUnrated(x, cur - 1); }
    };
  });
  el.querySelectorAll("[data-hsclr]").forEach(b => b.onclick = () => rateUnrated(shown[+b.dataset.hsclr], null));
  el.querySelectorAll("[data-hslog]").forEach(b => b.onclick = () => openWatched(shown[+b.dataset.hslog]));
  el.querySelectorAll("[data-hstw]").forEach(b => b.onclick = async () => {
    if (!getToken()) { openDlg(addForm); return; }
    b.disabled = true;
    try { await addToWatchQuick(shown[+b.dataset.hstw]); rr(); } catch (ex) { b.disabled = false; alertBox(esc(ex.message)); }
  });
  el.querySelectorAll("[data-hsundo]").forEach(b => b.onclick = async () => {
    const x = shown[+b.dataset.hsundo];
    if (!getToken()) { openDlg(addForm); return; }
    const p = hidPending(), before = JSON.stringify(p);
    p.add = p.add.filter(a => a.tmdb !== x.tmdb); p.undo.push({ tmdb: x.tmdb, t: Date.now() }); saveHidPending(p);
    renderUnrated(); renderHidSecs(); renderSuggestCount();
    try { await submitIssue(`Unhide suggestion: ${x.title}`, null, [["Title", x.title], ["TMDB ID", x.tmdb]], `${x.title} (can be suggested again)`, { undo: true }); }
    catch (ex) { try { saveHidPending(JSON.parse(before)); } catch {} renderUnrated(); renderHidSecs(); renderSuggestCount(); if (!ex.undone) alertBox(`Couldn't undo ${esc(x.title)}: ${esc(ex.message)}`); }
  });
}
document.addEventListener("click", e => { if (!e.target.closest(".hs-pwrap")) document.querySelectorAll(".hs-pwrap.menu-open").forEach(x => x.classList.remove("menu-open")); });

// ---------- Quick add: press / or ⌘K anywhere ----------
// Searches what WatchLog knows (your log, To Watch, Suggested, New this week, Leaving soon). ↵ logs it, ⇧↵ adds to To Watch.
const qa = { list: [], at: 0 };
function qaPool() {
  const seen = new Set(), out = [];
  const push = (i, where) => {
    const k = `${i.type || (i.kind === "season" ? "TV" : "Movie")}|${(/^tt\d+$/.test(i.imdb || "") ? i.imdb : i.title.toLowerCase() + (i.year || ""))}`;
    if (seen.has(k)) return; seen.add(k);
    out.push({ i, where, type: i.type || (i.kind === "season" || i.kind === "show" ? "TV" : "Movie") });
  };
  towatch.forEach(i => push(i, "on your To Watch"));
  movies.forEach(i => push({ ...i, type: "Movie" }, "in your log"));
  seasons.forEach(i => push({ ...i, type: "TV" }, "in your log"));
  visibleSuggestions().forEach(i => push(i, "suggested"));
  (typeof arrivals !== "undefined" ? arrivals : []).forEach(i => push(i, "new this week"));
  leavingItems.forEach(i => push(i, `leaving ${i.service}`));
  return out;
}
function openQuickAdd() {
  if (!slug || $("#qa").open || document.querySelector("dialog[open]")) return;
  $("#qa-in").value = ""; qa.at = 0; renderQA(); $("#qa").showModal(); setTimeout(() => $("#qa-in").focus(), 20);
}
function renderQA() {
  const q = $("#qa-in").value.trim().toLowerCase(), box = $("#qa-list");
  const norm = s => s.toLowerCase().replace(/[^a-z0-9 ]/g, "");
  qa.list = q ? qaPool().filter(r => norm(r.i.title).includes(norm(q))).sort((a, b) => (norm(b.i.title).startsWith(norm(q)) - norm(a.i.title).startsWith(norm(q))) || a.i.title.length - b.i.title.length).slice(0, 8) : [];
  qa.at = Math.min(qa.at, Math.max(0, qa.list.length));
  const row = (r, n) => `<div class="qa-row${n === qa.at ? " hl" : ""}" data-qai="${n}">
      ${posterOk(r.i.poster) ? `<img src="${esc(r.i.poster)}" alt="" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'thumb'}))">` : `<span class="thumb"></span>`}
      <div class="qa-main"><b>${esc(r.i.title)}</b><small>${esc([r.i.kind === "season" ? `Season ${r.i.season}` : r.i.year, r.type === "TV" ? "TV" : "Movie", r.where].filter(Boolean).join(" · "))}</small></div>
      <button class="btn ghost" type="button" data-qalog="${n}">Log it</button>${r.where === "on your To Watch" || r.where === "in your log" ? "" : `<button class="btn ghost" type="button" data-qatw="${n}">+ To Watch</button>`}</div>`;
  box.innerHTML = qa.list.map(row).join("")
    + (q ? `<div class="qa-row${qa.at === qa.list.length ? " hl" : ""}" data-qai="${qa.list.length}"><span class="thumb qa-plus">+</span><div class="qa-main"><b>Add “${esc($("#qa-in").value.trim())}” as new…</b><small>opens the add form</small></div></div>`
      : `<p class="tiny" style="padding:10px">Type a title. ↑ ↓ to move, ↵ to log it, ⇧↵ to add to To Watch.</p>`);
  box.querySelectorAll("[data-qai]").forEach(el => el.onclick = e => { if (e.target.closest("button")) return; qa.at = +el.dataset.qai; qaGo(false); });
  box.querySelectorAll("[data-qalog]").forEach(b => b.onclick = () => { qa.at = +b.dataset.qalog; qaGo(false); });
  box.querySelectorAll("[data-qatw]").forEach(b => b.onclick = () => { qa.at = +b.dataset.qatw; qaGo(true); });
}
async function qaGo(toWatch) {
  const r = qa.list[qa.at], d = $("#qa");
  if (!r) {          // "Add … as new"
    const t = $("#qa-in").value.trim(); if (!t) return;
    d.close(); $("#add-btn").click();
    setTimeout(() => { if (toWatch) { addForm.querySelector("input[name=kind][value=towatch]").checked = true; syncAdd(); $("#w-title").value = t; } else { $("#m-name").value = t; } }, 30);
    return;
  }
  if (toWatch) {
    if (r.where === "on your To Watch") return;
    d.close();
    try { await addToWatchQuick(r.i); } catch (ex) { alertBox(esc(ex.message)); }
    return;
  }
  d.close();
  if (r.i.kind === "season") { openWatched({ ...r.i, type: "TV" }); $("#t-season").value = r.i.season + 1; return; }
  const logged = r.where === "in your log";
  openWatched(r.where === "on your To Watch" ? r.i : { ...r.i, notes: logged ? "Rewatch" : "" });
}
{
  const d = $("#qa"), inp = $("#qa-in");
  inp.addEventListener("input", () => { qa.at = 0; renderQA(); });
  inp.addEventListener("keydown", e => {
    if (e.key === "ArrowDown") { e.preventDefault(); qa.at = Math.min(qa.at + 1, qa.list.length); renderQA(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); qa.at = Math.max(0, qa.at - 1); renderQA(); }
    else if (e.key === "Enter") { e.preventDefault(); qaGo(e.shiftKey); }
  });
  d.addEventListener("click", e => { if (e.target === d) d.close(); });
  document.addEventListener("keydown", e => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName) || (document.activeElement && document.activeElement.isContentEditable);
    if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey)) {
      if (document.documentElement.classList.contains("locked")) return;
      e.preventDefault(); openQuickAdd();
    }
  });
}

// ---------- Phone notifications ----------
// The daily refresh sends them (Web Push); this turns them on for this device. On iPhone they only work in the
// installed app (Home Screen). The public key comes from data/push-key.json once the VAPID_PRIVATE_KEY secret is set.
const ntDlg = $("#notif");
const b64ToBytes = s => { const p = "=".repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, c => c.charCodeAt(0)); };
async function pushKey() { try { return (JSON.parse(await fetchText("data/push-key.json")) || {}).key || ""; } catch { return ""; } }
async function renderNotif() {
  const body = $("#nt-body"), msg = $("#nt-msg"); msg.hidden = true;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    body.innerHTML = ios && !isStandalone()
      ? `<p>On iPhone, notifications only work in the <b>installed app</b>. In Safari tap <b>Share → Add to Home Screen</b>, open WatchLog from your Home Screen, and turn them on there.</p>`
      : `<p>This browser can't show notifications from websites.</p>`;
    return;
  }
  const key = await pushKey();
  if (!key) {
    body.innerHTML = `<p>Not set up yet. Add the <code>VAPID_PRIVATE_KEY</code> repository secret (README → <b>Phone notifications</b>), then run <b>Actions → Refresh streaming info</b> once.</p>`;
    return;
  }
  const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
  if (Notification.permission === "denied") {
    body.innerHTML = `<p>Notifications are blocked for WatchLog. ${ios ? "Turn them on in <b>Settings → Notifications → WatchLog</b>" : "Allow them in your browser's site settings"}, then come back here.</p>`;
    return;
  }
  body.innerHTML = sub
    ? `<p>✅ <b>On for this device.</b></p><div class="dlg-actions"><span></span><button class="btn ghost" type="button" id="nt-off">Turn off</button></div>`
    : `<div class="dlg-actions"><span class="tiny">${ios ? "" : "Works best in the installed app."}</span><button class="btn" type="button" id="nt-on">🔔 Turn on notifications</button></div>`;
  const on = $("#nt-on"), off = $("#nt-off");
  if (on) on.onclick = async () => {
    on.disabled = true;
    try {
      if (await Notification.requestPermission() !== "granted") { renderNotif(); return; }
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
      const device = ios ? (isStandalone() ? "iPhone app" : "iPhone") : /Android/.test(navigator.userAgent) ? "Android" : /Mac/.test(navigator.platform) ? "Mac" : "Computer";
      await submitIssue("Save push: this device", null, [["Subscription", JSON.stringify(s.toJSON())], ["Device", device]], "notifications for this device");
      renderNotif();
    } catch (ex) { on.disabled = false; err(msg, `Couldn't turn them on: ${esc(ex.message)}`); }
  };
  if (off) off.onclick = async () => {
    off.disabled = true;
    try {
      const ep = sub.endpoint; await sub.unsubscribe();
      await submitIssue("Save push: remove device", null, [["Remove", ep]], "turning notifications off");
      renderNotif();
    } catch (ex) { off.disabled = false; err(msg, `Couldn't turn them off: ${esc(ex.message)}`); }
  };
}
$("#notif-link").onclick = () => { ntDlg.showModal(); $("#nt-body").innerHTML = `<p class="tiny">Checking…</p>`; renderNotif(); };
ntDlg.querySelector("[data-close]").onclick = () => ntDlg.close();
ntDlg.addEventListener("click", e => { if (e.target === ntDlg) ntDlg.close(); });

// ---------- To Watch ----------
const tw = { type: "all", len: "any", mine: false, next: false };
// To Watch's other filters (length, my services, Next up, in theaters, bedtime) live in the Filters panel; the ones that
// are on show as chips under the row and count toward "Filters · n".
const TW_LEN_LABEL = { 100: "Under 100 min", 120: "Under 2 hrs", over: "Over 2 hrs", short: "Short series" };
const twExtraCount = () => (tw.len !== "any" ? 1 : 0) + (tw.mine ? 1 : 0) + (tw.next ? 1 : 0) + (tw.theaters ? 1 : 0) + (bedHide() ? 1 : 0);
function renderTwXChips() {
  const el = $("#tw-xchips"); if (!el) return;
  const c = [];
  if (tw.len !== "any") c.push(["len", TW_LEN_LABEL[tw.len] || tw.len]);
  if (tw.mine) c.push(["mine", "On my services"]);
  if (tw.next) c.push(["next", "★ Next up only"]);
  if (tw.theaters) c.push(["theaters", "🎬 In theaters"]);
  if (bedHide()) c.push(["bed", `🌙 Ends by ${clockText((() => { const [h, m] = bedtime().split(":").map(Number), d = new Date(); d.setHours(h, m, 0, 0); return d; })())}`]);
  el.hidden = !c.length;
  el.innerHTML = c.map(([k, t]) => `<button class="chip on" type="button" data-twx="${k}" aria-label="Remove filter ${esc(t)}">${esc(t)} <span aria-hidden="true">×</span></button>`).join("");
  el.querySelectorAll("[data-twx]").forEach(b => b.onclick = () => {
    const k = b.dataset.twx;
    if (k === "len") tw.len = "any"; else if (k === "bed") { try { localStorage.setItem(BED_HIDE, "0"); } catch {} } else tw[k] = false;
    renderToWatch();
  });
}
const fmtRuntime = (i) => !i.runtime ? "" : i.type === "TV" ? `${i.runtime}m episodes`
  : i.runtime >= 60 ? `${Math.floor(i.runtime / 60)}h ${pad(i.runtime % 60)}m` : `${i.runtime}m`;
function twInfo(i, mine) {
  const onMine = i.streaming.filter(s => mine.has(s.toLowerCase()));
  const fresh = i.newSince && (parseISO(todayISO()) - i.newSince) / 86400000 < NEW_DAYS ? i.newOn : [];
  return { onMine, fresh, rank: i.next ? 0 : onMine.length ? 1 : i.streaming.length ? (mine.size ? 3 : 2) : 4 };
}
const sgf = { type: "all" };
const SEC_SMALL = 12;   // Discover sections with fewer titles than this start open (bigger ones start folded)
const sgOpen = { Movie: null, TV: null };   // Suggested: Movies / TV shows sections; null = decide by size each time the tab is opened
const mineSvc = sv => myServices().has(String(sv).toLowerCase());
// Only services you have: show just those badges, and skip anything that's on none of them or already on your list.
function visibleSuggestions() {
  const mine = myServices();
  return suggestions.map(x => ({ ...x, streaming: mine.size ? x.streaming.filter(sv => mine.has(sv.toLowerCase())) : x.streaming }))
    .filter(x => x.streaming.length && !handledSuggestions.has(x.tmdb)
      && !towatch.some(t => (x.imdb && t.imdb === x.imdb) || t.title.toLowerCase() === x.title.toLowerCase()));
}
// "New this week": titles that newly showed up on your services (weekly), plus what was added to Jellyfin.
const NEW_SHOW = 12, NEW_MAX_AGE = 14;           // show 12 at first; hide a week's list once it's 2 weeks old
const handledArrivals = new Set();
const arf = { svc: "all", all: false };
function visibleArrivals() {
  const today = parseISO(todayISO()), mine = myServices();
  const twIds = new Set(towatch.map(t => t.imdb).filter(Boolean)), twT = new Set(towatch.map(t => normTitle(t.title)));
  const logIds = new Set(), logT = new Map();
  for (const m of [...movies, ...seasons]) { if (m.imdb) logIds.add(m.imdb); const k = normTitle(m.title); if (!logT.has(k)) logT.set(k, []); logT.get(k).push(m); }
  const known = x => (x.imdb && twIds.has(x.imdb)) || twT.has(normTitle(x.title)) || (x.imdb && logIds.has(x.imdb))
    || (logT.get(normTitle(x.title)) || []).some(m => !x.year || !m.year || String(m.year) === String(x.year));
  return arrivals
    .map(x => ({ ...x, streaming: mine.size ? x.streaming.filter(sv => mine.has(sv.toLowerCase())) : x.streaming }))
    .filter(x => x.week && (today - x.week) / 86400000 <= NEW_MAX_AGE && !handledArrivals.has(x.key) && !known(x))
    .sort((a, b) => b.popularity - a.popularity);
}
const nwf = { type: "all" };
const nwOpen = { Movie: null, TV: null };   // Movies / TV shows sections; null = decide by size each time the tab is opened
function renderNew() {
  renderSuggestCount();
  if (state.view !== "newweek") return;
  const mine = myServices(), every = visibleArrivals();
  document.querySelectorAll(".tab[data-nwtype]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.nwtype === nwf.type)));
  const counts = new Map();
  every.forEach(x => x.newOn.forEach(sv => counts.set(sv, (counts.get(sv) || 0) + 1)));
  if (arf.svc !== "all" && !counts.has(arf.svc)) arf.svc = "all";
  const bySvc = every.filter(x => arf.svc === "all" || x.newOn.includes(arf.svc));
  const weeks = arrivals.filter(x => !x.newOn.includes(JF)).map(x => x.week).filter(Boolean).sort((a, b) => b - a);
  $("#nw-title").textContent = `New this week · ${plural(every.length, "title")}`;
  $("#nw-note").textContent = `Newly on your services, most popular first${weeks[0] ? ` · checked ${fmtDate(weeks[0], true)}` : ""} · refreshed weekly`;
  const card = x => `<div class="sg${pkOn("nw", x.key) ? " picked" : ""}" data-pk="${esc(x.key)}">${pkMark("nw", x.key)}
      <button class="pbtn" type="button" ${openAttrs(x)} tabindex="-1" aria-hidden="true">${posterOk(x.poster) ? `<img src="${esc(wallImg(x.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>
      <div class="sg-t"><button class="tlink" type="button" ${openAttrs(x)}>${esc(x.title)}</button>
        <small>${[x.year, x.type === "Movie" && x.runtime ? fmtRuntime(x) : "", x.votes && Number.isFinite(x.tmdbRating) ? `★ ${x.tmdbRating.toFixed(1)}` : ""].filter(Boolean).map(esc).join(" · ")}</small></div>
      <div class="sg-b nw">New on ${x.newOn.map(esc).join(", ")}${x.newOn.includes(JF) && x.week ? ` · added ${fmtDate(x.week)}` : ""}</div>
      ${slug ? `<div class="sg-a"><button class="btn ghost" type="button" data-aradd="${esc(x.key)}">+ To Watch</button>
        ${x.tmdb ? `<span class="sg-links"><button class="link" type="button" data-arseen="${esc(x.key)}" title="Hide it without marking it Not interested">Seen it</button>
          <button class="link" type="button" data-arno="${esc(x.key)}">Not interested</button></span>` : ""}</div>` : ""}
    </div>`;
  const section = (type, name) => {
    const items = bySvc.filter(x => x.type === type);
    const limited = nwf.type === "all" && !arf.all, shown = limited ? items.slice(0, NEW_SHOW) : items;
    const more = nwf.type === "all" && items.length > NEW_SHOW;
    if (nwOpen[type] == null) nwOpen[type] = items.length > 0 && items.length < SEC_SMALL;
    const open = nwOpen[type], top = [...countBy(items, x => x.newOn)].sort((a, b) => b[1] - a[1]).slice(0, 3);
    const sum = top.map(([sv, n]) => `${sv} ${n}`).join(" · ");
    const head = `<button class="still-toggle nw-toggle" type="button" data-nwsec="${type}" aria-expanded="${open}">
      <h3>${name} <small>· ${items.length}</small></h3>${items.length && arf.svc === "all" ? `<span class="still-sum">${esc(sum)}</span>` : ""}<span class="chev" aria-hidden="true">▸</span></button>`;
    if (!open) return `<section class="sg-sec nw-sec">${head}</section>`;
    return `<section class="sg-sec nw-sec">${head}
      ${items.length ? `<div class="suggest-grid">${shown.map(card).join("")}</div>
        ${more ? `<button class="link nw-more" type="button" data-armore>${arf.all ? "Show fewer" : `Show all ${items.length}`}</button>` : ""}`
        : emptyState("📭", `No new ${type === "TV" ? "TV shows" : "movies"}${arf.svc !== "all" ? ` on ${esc(arf.svc)}` : ""} this week`, "", [["goview-suggested", "See Suggested"]])}</section>`;
  };
  const chips = [["all", `All · ${every.length}`], ...[...counts].sort((a, b) => b[1] - a[1]).map(([sv, n]) => [sv, `${sv} · ${n}`])];
  $("#nw-grid").innerHTML = !arrivals.length || !every.length
    ? emptyState("📭", "Nothing new on your services yet", "This is checked once a week; the first check only takes a snapshot of each service, so new arrivals start showing the week after.", [["services", "Check my services"], ["goview-suggested", "See Suggested"]])
    : `<div class="chips nw-chips">${chips.map(([v, label]) => `<button class="chip ${arf.svc === v ? "on" : "off"}" type="button" data-arsvc="${esc(v)}" aria-pressed="${arf.svc === v}">${esc(label)}</button>`).join("")}</div>`
      + (nwf.type === "all" ? section("Movie", "Movies") + section("TV", "TV shows") : nwf.type === "Movie" ? section("Movie", "Movies") : section("TV", "TV shows"));
  const g = $("#nw-grid");
  g.querySelectorAll("[data-aradd]").forEach(b => b.onclick = () => actOnArrival(b.dataset.aradd, "add", b));
  g.querySelectorAll("[data-arno]").forEach(b => b.onclick = () => actOnArrival(b.dataset.arno, "no", b));
  g.querySelectorAll("[data-arseen]").forEach(b => b.onclick = () => actOnArrival(b.dataset.arseen, "seen", b));
  g.querySelectorAll("[data-arsvc]").forEach(b => b.onclick = () => { arf.svc = b.dataset.arsvc; arf.all = false; renderNew(); });
  g.querySelectorAll("[data-armore]").forEach(b => b.onclick = () => { arf.all = !arf.all; renderNew(); });
  g.querySelectorAll("[data-nwsec]").forEach(b => b.onclick = () => { nwOpen[b.dataset.nwsec] = !nwOpen[b.dataset.nwsec]; renderNew(); });
  renderPkBar();
}
// Picking Movies or TV shows opens that section; All leaves them as they are.
document.querySelectorAll(".tab[data-nwtype]").forEach(b => b.onclick = () => { nwf.type = b.dataset.nwtype; if (nwf.type !== "all") nwOpen[nwf.type] = true; renderNew(); });
async function actOnArrival(key, action, btn) {
  const x = arrivals.find(a => a.key === key); if (!x) return;
  if (!getToken()) { openDlg(addForm); return; }
  btn.disabled = true;
  try {
    if (action === "add") {
      await submitIssue(`Add to watch: ${x.title}`, null,
        [["Title", x.title], ["Type", x.type], ["Year", x.year], ["Notes", `New on ${x.newOn.join(", ")}`],
         ["IMDb Link", /^tt\d+$/.test(x.imdb) ? x.imdb : ""], ["TMDB ID", x.tmdb], ["Priority", "none"]], `${x.title} (to your list)`);
    } else {
      await submitIssue(`Dismiss suggestion: ${x.title}`, null, [["Title", x.title], ["TMDB ID", x.tmdb], ["Reason", action === "seen" ? "seen" : "not interested"],
        ["Type", x.type], ["Year", String(x.year || "")], ["Poster", posterOk(x.poster) ? x.poster : ""]],
        action === "seen" ? `${x.title} (seen it)` : `hiding ${x.title}`, { undo: true });
    }
    if (action !== "add") noteHidden(x, action === "seen" ? "seen" : "dismissed");
    handledArrivals.add(key); renderSuggestCount(); renderNew();
  } catch (ex) { btn.disabled = false; alertBox(`Couldn't update ${esc(x.title)}: ${esc(ex.message)}`); }
}
// ---------- Select several (Suggested / New this week) ----------
// Same idea as To Watch: ☑ Select, click posters, then one save for all of them from the bar at the bottom.
let msel = null;                                          // { tab: "sg" | "nw", set: Set of keys }
const pkOn = (tab, k) => !!msel && msel.tab === tab && msel.set.has(String(k));
const pkMark = (tab, k) => msel && msel.tab === tab ? `<span class="lsel" aria-hidden="true">${pkOn(tab, k) ? "✓" : ""}</span>` : "";
const pkGrid = tab => $(tab === "sg" ? "#sg-grid" : tab === "nw" ? "#nw-grid" : "#go-body");
const pkRender = tab => tab === "sg" ? renderSuggestions() : tab === "nw" ? renderNew() : renderLeaving();
const pkFind = (tab, k) => tab === "sg" ? suggestions.find(s => String(s.tmdb) === k) : tab === "nw" ? arrivals.find(a => a.key === k)
  : liveLeaving().find(x => goKey(x) === k);
const PK_VIEW = { sg: "suggested", nw: "newweek", go: "leaving" };
const pkListed = (tab, x) => tab === "go" && towatch.some(t => sameTitle(t, x));     // already on To Watch: nothing to do
function renderPkBar() {
  ["sg", "nw", "go"].forEach(tab => {
    const b = $(`#${tab}-select`), on = !!msel && msel.tab === tab;
    b.hidden = !slug || !(tab === "sg" ? visibleSuggestions() : tab === "nw" ? visibleArrivals() : (go.scope === "all" ? liveLeaving() : [])).length;
    b.className = `chip ${on ? "on" : "off"} pk-sel`; b.setAttribute("aria-pressed", String(on));
    pkGrid(tab).classList.toggle("picking", on);
  });
  const bar = $("#pk-bulk");
  bar.hidden = !msel || state.view !== PK_VIEW[msel.tab];
  if (bar.hidden) return;
  const shown = [...pkGrid(msel.tab).querySelectorAll("[data-pk]")].map(e => e.dataset.pk), n = msel.set.size;
  $("#pkb-n").textContent = n ? `${n} selected` : "Pick titles";
  const allOn = shown.length && shown.every(k => msel.set.has(k));
  $("#pkb-all").textContent = allOn ? "Clear" : `Select all ${shown.length}`;
  const picks = [...msel.set].map(k => pkFind(msel.tab, k)).filter(x => x && !pkListed(msel.tab, x));
  const hideable = picks.filter(x => x.tmdb).length;                                  // Jellyfin-only additions can't be hidden
  bar.querySelectorAll("[data-pkb]").forEach(x => x.disabled = !picks.length || (x.dataset.pkb !== "towatch" && !hideable));
}
document.querySelectorAll(".pk-sel").forEach(b => b.onclick = () => {
  const tab = b.dataset.pktab;
  msel = msel && msel.tab === tab ? null : { tab, set: new Set() };
  if (msel && tab !== "go") (tab === "sg" ? sgOpen : nwOpen).Movie = (tab === "sg" ? sgOpen : nwOpen).Movie || !(tab === "sg" ? sgOpen : nwOpen).TV;   // something to pick from
  pkRender(tab);
});
$("#pkb-done").onclick = () => { const t = msel && msel.tab; msel = null; if (t) pkRender(t); renderPkBar(); };
$("#pkb-all").onclick = () => {
  const shown = [...pkGrid(msel.tab).querySelectorAll("[data-pk]")].map(e => e.dataset.pk);
  const allOn = shown.every(k => msel.set.has(k));
  shown.forEach(k => allOn ? msel.set.delete(k) : msel.set.add(k));
  pkRender(msel.tab);
};
["sg", "nw", "go"].forEach(tab => pkGrid(tab).addEventListener("click", e => {
  if (!msel || msel.tab !== tab) return;
  const el = e.target.closest("[data-pk]");
  if (!el || e.target.closest(".still-toggle, .chip, .nw-more, .go-svc-head")) return;
  e.preventDefault(); e.stopPropagation();
  const k = el.dataset.pk;
  msel.set.has(k) ? msel.set.delete(k) : msel.set.add(k);
  pkRender(tab);
}, true));
function unNoteHidden(tmdb) { const p = hidPending(); p.add = p.add.filter(a => a.tmdb !== String(tmdb)); saveHidPending(p); }
document.querySelectorAll("[data-pkb]").forEach(btn => btn.onclick = async () => {
  if (!getToken()) { openDlg(addForm); return; }
  const tab = msel.tab, action = btn.dataset.pkb;
  let picks = [...msel.set].map(k => pkFind(tab, k)).filter(x => x && !pkListed(tab, x));
  if (action !== "towatch") picks = picks.filter(x => x.tmdb);
  if (!picks.length) return;
  const handled = tab === "sg" ? handledSuggestions : tab === "nw" ? handledArrivals : goHandled, hk = x => tab === "sg" ? x.tmdb : tab === "nw" ? x.key : goKey(x);
  const n = picks.length, what = { towatch: `adding ${plural(n, "title")} to To Watch`, seen: `marking ${plural(n, "title")} as seen`,
    dismissed: `hiding ${plural(n, "title")} (not interested)` }[action];
  const items = picks.map(x => ({ title: x.title, type: x.type, year: String(x.year || "").slice(0, 4), tmdb: String(x.tmdb || ""),
    imdb: /^tt\d+$/.test(x.imdb || "") ? x.imdb : "", poster: posterOk(x.poster) ? x.poster : "",
    notes: tab === "sg" ? (x.because && x.because.length ? `Suggested (you liked ${x.because[0]})` : "Suggested")
      : tab === "nw" ? `New on ${(x.newOn || []).join(", ")}` : `Leaving ${x.service} ${whenLeaving(x.date)}` }));
  picks.forEach(x => { handled.add(hk(x)); if (action !== "towatch") noteHidden(x, action); });
  msel.set = new Set(); pkRender(tab); renderSuggestCount(); renderHiddenButtons();
  try {
    await submitIssue(`Bulk suggestions: ${action} ${plural(n, "title")}`, null, [["Action", action], ["Items", JSON.stringify(items)]], what, { undo: true });
  } catch (ex) {
    picks.forEach(x => { handled.delete(hk(x)); if (action !== "towatch") unNoteHidden(x.tmdb); });
    pkRender(tab); renderSuggestCount(); renderHiddenButtons();
    alertBox(`Couldn't update ${plural(n, "title")}: ${esc(ex.message)}`);
  }
});

function renderSuggestCount() {
  const swb = $('[data-swopen="suggested"]'); if (swb) swb.hidden = !slug || !visibleSuggestions().length;
  const n = visibleSuggestions().length, a = visibleArrivals().length;
  $("#sg-count").textContent = n ? String(n) : ""; $("#nw-count").textContent = a ? String(a) : "";
}
function renderSuggestions() {
  renderSuggestCount();
  if (state.view !== "suggested") return;
  const mine = myServices(), all = visibleSuggestions();
  const list = all.filter(x => sgf.type === "all" || x.type === sgf.type);
  document.querySelectorAll(".tab[data-sgtype]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.sgtype === sgf.type)));
  const gen = suggestions.map(x => x.generated).filter(Boolean).sort((a, b) => b - a)[0];
  $("#sg-title").textContent = `Suggested for you · ${plural(all.length, "title")}`;
  $("#sg-note").textContent = `Picks on your services, based on titles you rated highly${gen ? ` · updated ${fmtDate(gen, true)}` : ""} · refreshed weekly`;
  const grid = $("#sg-grid");
  const card = x => `<div class="sg${pkOn("sg", x.tmdb) ? " picked" : ""}" data-pk="${esc(x.tmdb)}">${pkMark("sg", x.tmdb)}
      <button class="pbtn" type="button" ${openAttrs(x)} tabindex="-1" aria-hidden="true">${posterOk(x.poster) ? `<img src="${esc(wallImg(x.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>
      <div class="sg-t"><button class="tlink" type="button" ${openAttrs(x)}>${esc(x.title)}</button>
        <small>${esc(x.year)}${x.runtime && x.type === "Movie" ? ` · ${fmtRuntime(x)}` : ""}</small></div>
      ${x.because.length ? `<div class="sg-b">Because you liked ${x.because.map(esc).join(", ")}</div>` : ""}
      ${slug ? `<div class="sg-a"><button class="btn ghost" type="button" data-sgadd="${esc(x.tmdb)}">+ To Watch</button>
        <span class="sg-links"><button class="link" type="button" data-sgseen="${esc(x.tmdb)}" title="Hide it without marking it Not interested">Seen it</button>
        <button class="link" type="button" data-sgno="${esc(x.tmdb)}">Not interested</button></span></div>` : ""}
    </div>`;
  const EMPTY = {
    Movie: "No movie picks right now. They come from movies you rate 8 or higher, refreshed weekly.",
    TV: "No TV picks yet. They come from shows you finish and rate 8 or higher, and shows you're watching now. Refreshed weekly.",
  };
  const section = (type, name) => {
    const items = list.filter(x => x.type === type);
    if (sgOpen[type] == null) sgOpen[type] = items.length > 0 && items.length < SEC_SMALL;
    const open = sgOpen[type];
    const top = [...countBy(items, x => x.streaming.filter(sv => mineSvc(sv)))].sort((a, b) => b[1] - a[1]).slice(0, 3);
    const head = `<button class="still-toggle nw-toggle" type="button" data-sgsec="${type}" aria-expanded="${open}">
      <h3>${name} <small>· ${items.length}</small></h3>${top.length ? `<span class="still-sum">${esc(top.map(([sv, n]) => `${sv} ${n}`).join(" · "))}</span>` : ""}<span class="chev" aria-hidden="true">▸</span></button>`;
    if (!open) return `<section class="sg-sec nw-sec">${head}</section>`;
    return `<section class="sg-sec nw-sec">${head}
      ${items.length ? `<div class="suggest-grid">${items.map(card).join("")}</div>` : emptyState("✨", type === "TV" ? "No TV picks yet" : "No movie picks right now", EMPTY[type], [["goview-" + (type === "TV" ? "tv" : "movies"), type === "TV" ? "Rate your shows" : "Rate your movies"]])}</section>`;
  };
  grid.innerHTML = sgf.type === "all" ? section("Movie", "Movies") + section("TV", "TV shows")
    : sgf.type === "Movie" ? section("Movie", "Movies") : section("TV", "TV shows");
  grid.querySelectorAll("[data-sgadd]").forEach(b => b.onclick = () => actOnSuggestion(b.dataset.sgadd, "add", b));
  grid.querySelectorAll("[data-sgno]").forEach(b => b.onclick = () => actOnSuggestion(b.dataset.sgno, "no", b));
  grid.querySelectorAll("[data-sgseen]").forEach(b => b.onclick = () => actOnSuggestion(b.dataset.sgseen, "seen", b));
  grid.querySelectorAll("[data-sgsec]").forEach(b => b.onclick = () => { sgOpen[b.dataset.sgsec] = !sgOpen[b.dataset.sgsec]; renderSuggestions(); });
  $("#cs-open").hidden = !list.length;
  renderPkBar();
}
// Picking Movies or TV shows opens that section; All leaves them as they are.
document.querySelectorAll(".tab[data-sgtype]").forEach(b => b.onclick = () => { sgf.type = b.dataset.sgtype; if (sgf.type !== "all") sgOpen[sgf.type] = true; renderSuggestions(); });
async function actOnSuggestion(tmdbId, action, btn) {
  const x = suggestions.find(s => s.tmdb === tmdbId); if (!x) return;
  if (!getToken()) { openDlg(addForm); return; }
  btn.disabled = true;
  try {
    if (action === "add") {
      await submitIssue(`Add to watch: ${x.title}`, null,
        [["Title", x.title], ["Type", x.type], ["Year", x.year], ["Notes", x.because.length ? `Suggested (you liked ${x.because[0]})` : "Suggested"],
         ["IMDb Link", /^tt\d+$/.test(x.imdb) ? x.imdb : ""], ["Priority", "none"]], `${x.title} (to your list)`);
    } else {
      await submitIssue(`Dismiss suggestion: ${x.title}`, null, [["Title", x.title], ["TMDB ID", x.tmdb], ["Reason", action === "seen" ? "seen" : "not interested"],
        ["Type", x.type], ["Year", String(x.year || "")], ["Poster", posterOk(x.poster) ? x.poster : ""]],
        action === "seen" ? `${x.title} (seen it)` : `hiding ${x.title}`, { undo: true });
    }
    if (action !== "add") noteHidden(x, action === "seen" ? "seen" : "dismissed");
    handledSuggestions.add(tmdbId); renderSuggestions();
  } catch (ex) { btn.disabled = false; alertBox(`Couldn't update ${esc(x.title)}: ${esc(ex.message)}`); }
}
// To Watch column sorting: click Title / Type / Streaming on / Length; again to reverse; a third time for the usual order.
const twSort = { key: "", asc: true };
const TW_SORTS = [["", "Usual order"], ["title:1", "Title: A–Z"], ["title:0", "Title: Z–A"], ["type:1", "Type: movies first"], ["type:0", "Type: TV first"],
  ["stream:1", "Streaming: A–Z"], ["stream:0", "Streaming: Z–A"], ["length:1", "Length: shortest"], ["length:0", "Length: longest"],
  ["added:0", "Added: newest first"], ["added:1", "Added: oldest first"]];
function twCompare(info) {
  const firstSvc = i => { const { onMine } = info.get(i); return [...i.streaming].sort((a, b) => onMine.includes(b) - onMine.includes(a))[0] || ""; };
  const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
  const usual = (a, b) => info.get(a).rank - info.get(b).rank || byTitle(a, b);
  if (!twSort.key) return usual;
  const dir = twSort.asc ? 1 : -1;
  const last = (va, vb) => (va === null) - (vb === null);          // blanks always go to the bottom
  return (a, b) => {
    let va, vb;
    if (twSort.key === "title") return dir * byTitle(a, b);
    if (twSort.key === "type") { va = a.type; vb = b.type; }
    if (twSort.key === "stream") { va = firstSvc(a) || null; vb = firstSvc(b) || null; }
    if (twSort.key === "length") { va = a.type === "Movie" && a.runtime ? a.runtime : null; vb = b.type === "Movie" && b.runtime ? b.runtime : null; }
    if (twSort.key === "added") { va = a.added ? +a.added + (a.row || 0) : null; vb = b.added ? +b.added + (b.row || 0) : null; }   // same day: later rows were added later
    if (va === null || vb === null) return last(va, vb) || byTitle(a, b);
    const c = typeof va === "number" ? va - vb : va.localeCompare(vb, undefined, { sensitivity: "base" });
    return dir * c || byTitle(a, b);
  };
}
// ---------- Select several (To Watch) ----------
// ☑ Select turns clicks into picks; the bar at the bottom changes them all in one save (one GitHub issue).
let twSel = null, twShown = [];
const twGone = new Set();                   // removed here, waiting for the save to show up
const twKey = i => `${normTitle(i.title)}|${i.type}|${i.year || ""}`;
function setTwSelect(on) { twSel = on ? new Set() : null; renderToWatch(); }
function renderTwBulk() {
  const b = $("#tw-select"), bar = $("#tw-bulk");
  b.hidden = !slug || !towatch.length;
  $('[data-swopen="towatch"]').hidden = !slug || !towatch.length;
  b.setAttribute("aria-pressed", String(!!twSel));
  b.className = `chip ${twSel ? "on" : "off"}`;
  $("#towatch").classList.toggle("selecting", !!twSel);
  bar.hidden = !twSel || state.view !== "towatch";
  if (bar.hidden) return;
  const n = twSel.size, picks = towatch.filter(i => twSel.has(i.row));
  $("#twb-n").textContent = n ? `${n} selected` : "Pick titles";
  const allOn = twShown.length && twShown.every(i => twSel.has(i.row));
  $("#twb-all").textContent = allOn ? "Clear" : `Select all ${twShown.length}`;
  const nb = bar.querySelector('[data-twb="next"]');
  nb.textContent = picks.length && picks.every(i => i.next) ? "☆ Not Next up" : "★ Next up";
  bar.querySelectorAll("[data-twb]").forEach(x => x.disabled = !n);
}
$("#tw-select").onclick = () => setTwSelect(!twSel);
$("#twb-done").onclick = () => setTwSelect(false);
$("#twb-all").onclick = () => {
  const allOn = twShown.every(i => twSel.has(i.row));
  twShown.forEach(i => allOn ? twSel.delete(i.row) : twSel.add(i.row));
  renderToWatch();
};
["#tw-table", "#tw-grid"].forEach(id => $(id).addEventListener("click", e => {
  if (!twSel) return;
  const el = e.target.closest("[data-twrow]");
  if (!el || e.target.closest("th")) return;
  e.preventDefault(); e.stopPropagation();
  const r = +el.dataset.twrow;
  twSel.has(r) ? twSel.delete(r) : twSel.add(r);
  renderToWatch();
}, true));
document.querySelectorAll("[data-twb]").forEach(btn => btn.onclick = async () => {
  if (!getToken()) { openDlg(addForm); return; }
  const picks = towatch.filter(i => twSel && twSel.has(i.row));
  if (!picks.length) return;
  let action = btn.dataset.twb;
  if (action === "next" && picks.every(i => i.next)) action = "unnext";
  const n = picks.length, what = { next: `${plural(n, "title")} as Next up`, unnext: `taking ${plural(n, "title")} off Next up`,
    seen: `marking ${plural(n, "title")} as seen`, remove: `removing ${plural(n, "title")}` }[action];
  const items = picks.map(i => ({ row: i.row, orig: i.orig }));
  // Show the change right away; put it back if it's undone or fails.
  const before = picks.map(i => i.next);
  if (action === "next" || action === "unnext") picks.forEach(i => i.next = action === "next");
  else picks.forEach(i => twGone.add(twKey(i)));
  twSel = new Set(); renderToWatch(); renderLeavingCount && renderLeavingCount();
  const undo = () => { picks.forEach((i, k) => { i.next = before[k]; twGone.delete(twKey(i)); }); renderToWatch(); };
  try {
    await submitIssue(`Bulk to watch: ${action} ${plural(n, "title")}`, null, [["Action", action], ["Items", JSON.stringify(items)]], what, { undo: true });
  } catch (ex) { undo(); alertBox(`Couldn't update ${plural(n, "title")}: ${esc(ex.message)}`); }
});

const TW_GRP = "watchlog-tw-groups";
const twGrpShut = () => { try { return JSON.parse(localStorage.getItem(TW_GRP) || "{}") || {}; } catch { return {}; } };
const TW_SEC_NAMES = { mine: ["📺", "On your services"], theater: ["🎟", "In or coming to theaters"], other: ["🚫", "Not on your services"] };
const twIsShut = k => { const o = twGrpShut(); return k in o ? !!o[k] : k === "other"; };
function twGrpRow(h, table, cols) {
  const [ic, name] = TW_SEC_NAMES[h.hdr] || ["", h.hdr], label = h.hdr === "other" && !h.mine ? "Not streaming yet" : name;
  const inner = `<button class="tw-grp-btn" type="button" data-twgrp="${h.hdr}" aria-expanded="${!h.shut}"><span class="chev" aria-hidden="true">${h.shut ? "▸" : "▾"}</span><span aria-hidden="true">${ic}</span><b>${esc(label)}</b> <small>${fmt(h.n)}</small>${h.sub ? `<small class="tw-grp-sub">${esc(h.sub)}</small>` : ""}</button>`;
  return table ? `<tr class="tw-grp"><td colspan="${cols}">${inner}</td></tr>` : `<div class="tw-grp">${inner}</div>`;
}
function wireTwGrp(el) {
  el.querySelectorAll("[data-twgrp]").forEach(b => b.onclick = e => {
    e.stopPropagation();
    const o = twGrpShut(); o[b.dataset.twgrp] = !twIsShut(b.dataset.twgrp);
    try { localStorage.setItem(TW_GRP, JSON.stringify(o)); } catch {}
    renderToWatch();
  });
}
// ---------- Ends at / bedtime ----------
// "Start now": when each movie would end, or how many episodes fit before your bedtime (kept on this device).
const BED_KEY = "watchlog-bedtime", BED_HIDE = "watchlog-bed-hide";
const bedtime = () => { try { return localStorage.getItem(BED_KEY) || "00:00"; } catch { return "00:00"; } };
const bedHide = () => { try { return localStorage.getItem(BED_HIDE) === "1"; } catch { return false; } };
const clockText = d => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function minsToBed(now = new Date()) {
  const [h, m] = bedtime().split(":").map(Number), bed = new Date(now); bed.setHours(h, m, 0, 0);
  if (bed - now < -6 * 3600000) bed.setDate(bed.getDate() + 1);          // e.g. 10 PM now, midnight bedtime: tomorrow's 12:00 AM
  return Math.round((bed - now) / 60000);
}
const epMins = i => (i.type === "TV" || i.kind === "season") ? (+i.runtime || +detailOf(i).ep_runtime || 0) : 0;
// { text, late } for one title, or null when its length isn't known.
function endInfo(i) {
  const left = minsToBed(), now = new Date();
  const m = movieMins(i);
  if (m) { const end = new Date(now.getTime() + m * 60000); return { text: `ends ${clockText(end)}`, late: m > left }; }
  const ep = epMins(i);
  if (ep) { const n = Math.max(0, Math.floor(left / ep)); return { text: n ? `${plural(n, "episode")} before bed` : "past bedtime", late: !n }; }
  return null;
}
const endHTML = i => { const e = endInfo(i); return e ? `<span class="tw-end${e.late ? " late" : ""}">${esc(e.text)}</span>` : ""; };
const bedOk = i => !bedHide() || !(endInfo(i) || {}).late;
function renderBedBar() {
  const el = $("#bed-bar"); if (!el) return;
  const cur = bedtime(), opts = []; for (let h = 20; h <= 26; h++) for (const mm of [0, 30]) { const hh = h % 24, v = `${String(hh).padStart(2, "0")}:${mm ? "30" : "00"}`;
    const d = new Date(); d.setHours(hh, mm, 0, 0); opts.push(`<option value="${v}"${v === cur ? " selected" : ""}>${clockText(d)}</option>`); }
  el.innerHTML = `<span>Start now (${esc(clockText(new Date()))}) · bedtime</span><select id="bed-time" aria-label="Bedtime">${opts.join("")}</select>
    <label><input type="checkbox" id="bed-hide"${bedHide() ? " checked" : ""}> Hide what runs past bedtime</label>`;
  $("#bed-time").onchange = e => { try { localStorage.setItem(BED_KEY, e.target.value); } catch {} renderToWatch(); };
  $("#bed-hide").onchange = e => { try { localStorage.setItem(BED_HIDE, e.target.checked ? "1" : "0"); } catch {} renderToWatch(); };
}
setInterval(() => { if (state.view === "towatch" && !document.hidden) renderToWatch(); }, 5 * 60000);
function renderToWatch() {
  renderHiddenButtons(); renderStale(); renderInfomercial();
  const q = $("#tw-search").value.trim().toLowerCase(), mine = myServices(), hasMine = mine.size > 0;
  const ofType = towatch.filter(i => tw.type === "all" || i.type === tw.type);
  const info = new Map(ofType.map(i => [i, twInfo(i, mine)]));
  let rows = ofType
    .filter(i => lenOk(i, tw.len) && bedOk(i))
    .filter(i => !tw.mine || info.get(i).onMine.length)
    .filter(i => !tw.next || i.next)
    .filter(i => !tw.theaters || (theaterOf(i) || {}).status === "now")
    .filter(i => !q || [i.title, i.notes, i.year, i.streaming.join(" ")].join(" ").toLowerCase().includes(q))
    .filter(i => passFilters("towatch", i))
    .filter(i => !twGone.has(twKey(i)))
    .sort(twCompare(info));
  renderTwGenres(rows);                                   // chips count what the other filters leave; then the genre filter
  if (twGenreSel.size) rows = rows.filter(i => twGenres(i).some(g => twGenreSel.has(g)));
  // Sections: On your services · In or coming to theaters · Not on your services. Each folds (remembered on this device);
  // the last one starts folded. Next up titles lead their section; otherwise the chosen sort holds.
  const secOf = i => info.get(i).onMine.length ? "mine" : ["now", "soon"].includes((theaterOf(i) || {}).status) ? "theater" : "other";
  const SECS = ["mine", "theater", "other"];
  const grouping = twSort.key !== "type" && twSort.key !== "added" && new Set(rows.map(secOf)).size > 1;
  if (grouping) rows = SECS.flatMap(k => rows.filter(i => secOf(i) === k).sort((a, b) => b.next - a.next));
  const visible = grouping ? rows.filter(i => !twIsShut(secOf(i))) : rows;
  const otherSplit = list => { const el = list.filter(i => i.streaming.length).length, rb = list.filter(i => !i.streaming.length && (theaterOf(i) || {}).status === "digital").length, ns = list.length - el - rb;
    return [el && `streaming elsewhere ${fmt(el)}`, rb && `rent or buy ${fmt(rb)}`, ns && `not streaming ${fmt(ns)}`].filter(Boolean).join(" · "); };
  const seq = !grouping ? rows : SECS.flatMap(k => { const all = rows.filter(i => secOf(i) === k); if (!all.length) return [];
    return [{ hdr: k, n: all.length, shut: twIsShut(k), sub: k === "other" ? otherSplit(all) : "", mine: hasMine }, ...visible.filter(i => secOf(i) === k)]; });
  twShown = visible;
  renderBedBar(); renderRepCard(); renderTwXChips();
  renderFilterUI("towatch", "towatch", ofType, rows.length);
  renderTwBulk();
  renderSvcMenu(ofType);

  document.querySelectorAll(".tab[data-twtype]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.twtype === tw.type)));
  document.querySelectorAll(".tab[data-twlen]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.twlen === tw.len)));
  $("#tw-theaters").hidden = !towatch.some(i => (theaterOf(i) || {}).status === "now");
  [["#tw-mine", tw.mine], ["#tw-next", tw.next], ["#tw-theaters", !!tw.theaters]].forEach(([id, on]) => { $(id).className = `chip ${on ? "on" : "off"}`; $(id).setAttribute("aria-pressed", String(on)); });
  $("#tw-mine").hidden = !hasMine;
  $("#my-services-btn").hidden = true;        // in Settings now
  $("#tw-title").textContent = `To Watch · ${plural(towatch.length, "title")}`;
  const onMineN = ofType.filter(i => info.get(i).onMine.length).length, streamingN = ofType.filter(i => i.streaming.length).length;
  const freshN = ofType.filter(i => info.get(i).fresh.length).length;
  const last = towatch.map(i => i.checked).filter(Boolean).sort((a, b) => b - a)[0];
  $("#tw-note").textContent = (hasMine ? `${fmt(onMineN)} on your services · ${fmt(streamingN - onMineN)} streaming elsewhere`
      : `${fmt(streamingN)} of ${fmt(ofType.length)} streaming now`)
    + (freshN ? ` · ${fmt(freshN)} newly available` : "")
    + (last ? ` · checked ${fmtDate(last, true)}` : " · streaming info not checked yet")
    + (jellyfin.checked ? ` · Jellyfin ${fmtDate(parseISO(jellyfin.checked), true)}` : "")
    + (rows.length !== ofType.length ? ` · ${rows.length} shown` : "");

  const t = $("#tw-table"), editable = !!slug;
  $("#tw-sort").innerHTML = TW_SORTS.map(([v, l]) => `<option value="${v}"${v === (twSort.key ? `${twSort.key}:${twSort.asc ? 1 : 0}` : "") ? " selected" : ""}>⇅ ${esc(l)}</option>`).join("");
  const th = (k, label, cls = "") => `<th data-twk="${k}" class="${cls}" title="Sort by ${label.toLowerCase()}"${twSort.key === k ? ` aria-sort="${twSort.asc ? "ascending" : "descending"}"` : ""}>${label}</th>`;
  const sel = twSel, picked = i => !!sel && sel.has(i.row);
  t.innerHTML = `<thead><tr>${sel ? `<th class="noclick sel-cell"><span class="sr">Selected</span></th>` : ""}${th("title", "Title")}${th("type", "Type", "col-type")}${th("stream", "Streaming on", "col-stream")}${th("length", "Length", "col-notes")}<th class="noclick col-notes">Notes</th>${editable && !sel ? `<th class="noclick"><span class="sr">Actions</span></th>` : ""}</tr></thead>
    <tbody>${seq.map(i => {
      if (i.hdr) return twGrpRow(i, true, sel ? 7 : 6);
      const { onMine, fresh } = info.get(i);
      const dim = hasMine && i.streaming.length && !onMine.length && !i.next && !grouping;
      const badge = s => {
        const cls = !hasMine ? "" : onMine.includes(s) ? " mine" : " other";
        const isNew = fresh.includes(s) ? `<span class="new" title="Newly available">NEW</span>` : "";
        return svcBadge(i, s, cls, isNew);
      };
      const ordered = [...i.streaming].sort((a, b) => onMine.includes(b) - onMine.includes(a));
      // Your services up front; everything else folds into "+N more" (tap to show). Not on yours: first 3, then fold.
      const keep = hasMine && onMine.length ? onMine.length : 3;
      const svcHTML = ordered.length > keep + 1
        ? `${ordered.slice(0, keep).map(badge).join("")}<span class="svc-rest" hidden>${ordered.slice(keep).map(badge).join("")}</span><button class="svc-more" type="button" data-svcmore aria-expanded="false">+${ordered.length - keep} more</button>`
        : ordered.map(badge).join("");
      return `<tr class="${dim && !sel ? "dimmed" : ""}${picked(i) ? " picked" : ""}" data-twrow="${i.row}">
      ${sel ? `<td class="sel-cell"><input type="checkbox" tabindex="-1" aria-label="Select ${esc(i.title)}"${picked(i) ? " checked" : ""}></td>` : ""}
      <td>${titleCell(i)}${twSort.key === "added" && i.added ? `<div class="tw-added">Added ${esc(fmtDate(i.added))}</div>` : ""}${ordered.length || i.runtime || theaterOf(i) || leavingFor(i) ? `<div class="m-only m-badges">${theaterBadge(i)}${leavingBadge(i)}${svcHTML}${i.runtime ? `<small>${esc(fmtRuntime(i))}</small>` : ""}</div>` : ""}</td>
      <td class="col-type"><span class="pill">${i.type === "TV" ? "TV" : "Movie"}</span></td>
      <td class="col-stream">${theaterBadge(i)}${leavingBadge(i)}${svcHTML}</td>
      <td class="col-notes rt">${fmtRuntime(i)}${endHTML(i) ? `<div>${endHTML(i)}</div>` : ""}${twSeenLabel(i) ? `<div class="tw-ssl">${esc(twSeenLabel(i))}</div>` : ""}</td>
      <td class="col-notes" style="color:var(--text-secondary)">${esc(i.notes)}</td>
      ${editable && !sel ? `<td class="act-cell"><div class="tw-acts">
        <button class="star${i.next ? " on" : ""}" type="button" data-star="${i.row}" aria-pressed="${i.next}" title="${i.next ? "Remove from Next up" : "Mark as Next up"}" aria-label="${i.next ? "Remove" : "Mark"} ${esc(i.title)} ${i.next ? "from" : "as"} Next up">${i.next ? "★" : "☆"}</button>
        <button class="btn ghost" type="button" data-watched="${i.row}" title="Log it in your watch log and take it off this list">Watched<span class="hide-sm"> it</span></button>
        <button class="edit-btn" type="button" data-twedit="${i.row}" aria-label="Edit ${esc(i.title)}" title="Edit or delete">✎</button></div></td>` : ""}
    </tr>`; }).join("") || `<tr><td colspan="7" style="color:var(--text-secondary);padding:16px 8px">${towatch.length ? "Nothing matches." : "Your To Watch list is empty. Click the tape to add something."}</td></tr>`}</tbody>`;
  t.querySelectorAll("th[data-twk]").forEach(h => h.onclick = () => {
    const k = h.dataset.twk;
    if (twSort.key !== k) { twSort.key = k; twSort.asc = true; }      // first click: A–Z / shortest first
    else if (twSort.asc) twSort.asc = false;                           // second: reversed
    else twSort.key = "";                                              // third: back to the usual order
    renderToWatch();
  });
  wireTwGrp(t);
  t.querySelectorAll("[data-twedit]").forEach(b => b.onclick = () => openEdit(towatch[+b.dataset.twedit]));
  t.querySelectorAll("[data-watched]").forEach(b => b.onclick = () => openWatched(towatch[+b.dataset.watched]));
  t.querySelectorAll("[data-star]").forEach(b => b.onclick = () => toggleNext(towatch[+b.dataset.star], b));

  // Posters view: same filters, search and sort as the list.
  const look = ["posters", "calendar", "guide"].includes(listLook().towatch) ? listLook().towatch : "list";   // a retired view (aisle) falls back to the list
  const wall = look === "posters", cal = look === "calendar", guide = look === "guide", g = $("#tw-grid");
  $("#towatch").classList.toggle("guide", guide); $("#tw-guide").hidden = !guide;
  $("#pz-tw").hidden = !wall;
  $("#towatch").classList.toggle("posters", wall); $("#towatch").classList.toggle("cal", cal); g.hidden = !wall; $("#tw-cal").hidden = !cal;
  document.querySelectorAll("[data-twlook]").forEach(b => b.setAttribute("aria-selected", String(look === b.dataset.twlook)));
  twRowsNow = rows.filter(i => !i.hdr); renderFitsTonight(twRowsNow); renderWxPicks(twRowsNow); renderRwPick();
  if (cal) { renderTwCal(rows, q); return; }
  if (guide) { renderTwGuide(rows, info); return; }
  if (!wall) return;
  g.innerHTML = rows.length ? seq.map(i => {
    if (i.hdr) return twGrpRow(i, false);
    const { onMine, fresh } = info.get(i);
    // Faded when it isn't on any of your services (Jellyfin counts), with the reason underneath.
    const off = hasMine && !onMine.length, dim = off && !grouping, th = off ? theaterOf(i) : null;   // with sections, the header says it: no dimming
    const why = !off ? "" : grouping && th && ["now", "soon"].includes(th.status) ? "" : th && th.status === "now" ? "In theaters" : th && th.status === "soon" ? "Coming to theaters"
      : th && th.status === "digital" ? "Rent or buy" : i.streaming.length ? "Not on your services" : "Not streaming";
    const shown = [...i.streaming].sort((a, b) => onMine.includes(b) - onMine.includes(a)).slice(0, 3);
    const badge = sv => svcBadge(i, sv, !hasMine ? "" : onMine.includes(sv) ? " mine" : " other", fresh.includes(sv) ? `<span class="new" title="Newly available">NEW</span>` : "");
    return `<div class="ltile${dim ? " dimmed" : ""}${picked(i) ? " picked" : ""}" data-twrow="${i.row}">
      ${sel ? `<span class="lsel" aria-hidden="true">${picked(i) ? "✓" : ""}</span>` : ""}
      <button class="pbtn" type="button" ${openAttrs(i)}>${posterOk(i.poster) ? `<img src="${esc(wallImg(i.poster))}" alt="${esc(i.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'wph',textContent:this.alt}))">` : `<span class="wph">${esc(i.title)}</span>`}</button>
      ${i.next ? `<span class="lcheck next" title="Next up">★</span>` : ""}
      <div class="sg-t"><button class="tlink" type="button" ${openAttrs(i)}>${esc(i.title)}</button>
        <small>${[i.year, i.type === "TV" ? "TV" : "", i.type === "Movie" && i.runtime ? fmtRuntime(i) : "", twSeenLabel(i)].filter(Boolean).map(esc).join(" · ")}</small>${endHTML(i) ? `<small>${endHTML(i)}</small>` : ""}
        ${twSort.key === "added" && i.added ? `<small class="tw-added">Added ${esc(fmtDate(i.added))}</small>` : ""}
        ${why ? `<small class="tw-why">${esc(why)}</small>` : ""}</div>
      ${theaterOf(i) || leavingFor(i) || fresh.length ? `<div class="tw-badges">${theaterBadge(i)}${leavingBadge(i)}${fresh.map(sv => `<span class="svc mine">NEW on ${esc(sv)}</span>`).join("")}</div>` : ""}
      ${editable && !sel ? `<div class="tw-tacts">
        <button class="star${i.next ? " on" : ""}" type="button" data-star="${i.row}" aria-pressed="${i.next}" title="${i.next ? "Remove from Next up" : "Mark as Next up"}" aria-label="${i.next ? "Remove" : "Mark"} ${esc(i.title)} ${i.next ? "from" : "as"} Next up">${i.next ? "★" : "☆"}</button>
        <button class="btn ghost" type="button" data-watched="${i.row}" title="Log it in your watch log and take it off this list">Watched</button>
        <button class="edit-btn" type="button" data-twedit="${i.row}" aria-label="Edit ${esc(i.title)}" title="Edit or delete">✎</button></div>` : ""}
    </div>`; }).join("") : (towatch.length ? emptyState("🔍", "Nothing matches", "Try fewer filters or a different search.", []) : emptyState("🍿", "Your To Watch list is empty", "Add titles from Discover, from any details panel, or with the tape.", [["goview-suggested", "Browse Discover"], ["add", "＋ Add a title"]]));
  wireTwGrp(g);
  g.querySelectorAll("[data-twedit]").forEach(b => b.onclick = () => openEdit(towatch[+b.dataset.twedit]));
  g.querySelectorAll("[data-watched]").forEach(b => b.onclick = () => openWatched(towatch[+b.dataset.watched]));
  g.querySelectorAll("[data-star]").forEach(b => b.onclick = () => toggleNext(towatch[+b.dataset.star], b));
}
document.querySelectorAll("[data-twlook]").forEach(b => b.onclick = () => {
  const v = listLook(); v.towatch = b.dataset.twlook;
  try { localStorage.setItem(LOOK_KEY, JSON.stringify(v)); } catch {}
  renderToWatch();
});
document.querySelectorAll(".tab[data-twtype]").forEach(b => b.onclick = () => { tw.type = b.dataset.twtype; renderToWatch(); });
document.querySelectorAll(".tab[data-twlen]").forEach(b => b.onclick = () => { tw.len = b.dataset.twlen; renderToWatch(); });
$("#tw-mine").onclick = () => { tw.mine = !tw.mine; renderToWatch(); };
// ⋯ on To Watch: Select, Swipe, Show as, poster size, sort
document.addEventListener("click", e => {          // To Watch: "+N more" services
  const b = e.target.closest("[data-svcmore]"); if (!b) return;
  e.stopPropagation(); const r = b.previousElementSibling; r.hidden = !r.hidden;
  b.setAttribute("aria-expanded", String(!r.hidden)); b.textContent = r.hidden ? `+${r.children.length} more` : "less";
});
$("#lv-btn").onclick = e => { e.stopPropagation(); const m = $("#lv-menu"); m.hidden = !m.hidden; $("#lv-btn").setAttribute("aria-expanded", String(!m.hidden)); };
document.addEventListener("click", e => { if (!e.target.closest("#lv-dd")) { $("#lv-menu").hidden = true; $("#lv-btn").setAttribute("aria-expanded", "false"); } });
const twMoreClose = () => { $("#tw-more-menu").hidden = true; $("#tw-more").setAttribute("aria-expanded", "false"); };
$("#tw-more").onclick = e => { e.stopPropagation(); const m = $("#tw-more-menu"); m.hidden = !m.hidden; $("#tw-more").setAttribute("aria-expanded", String(!m.hidden)); };
document.addEventListener("click", e => { if (!e.target.closest(".tw-more-dd")) twMoreClose(); });
$("#tw-more-menu").addEventListener("click", e => { if (e.target.closest("[data-swopen], #tw-select")) twMoreClose(); });
$("#tw-next").onclick = () => { tw.next = !tw.next; renderToWatch(); };
$("#tw-theaters").onclick = () => { tw.theaters = !tw.theaters; renderToWatch(); };
$("#tw-search").oninput = () => renderToWatch();

// ---------- Leaving soon ----------
// data/leaving.json (Streaming Availability API, checked daily): what's leaving your services, and what's arriving.
const go = { scope: "", type: "all" };
const goOpen = {};      // Leaving soon: which service sections are open ("scope|service")
const daysUntil = d => Math.round((d - parseISO(todayISO())) / 86400000);
const sameTitle = (a, b) => isTVItem(a) === isTVItem(b) && (isTVItem(a) ? sameShow(a, b) : sameMovie(a, b));
// Leaving soon titles still to come, indexed by IMDb ID and title so each lookup is quick (worked out once per day/data).
let _lv = null;
function leavingIndex() {
  const day = todayISO();
  if (_lv && _lv.day === day && _lv.src === leavingItems && _lv.n === leavingItems.length) return _lv;
  const t = parseISO(day), live = leavingItems.filter(x => x.date && x.date >= t), by = new Map();
  const add = (k, x) => { if (!by.has(k)) by.set(k, []); by.get(k).push(x); };
  for (const x of live) { if (/^tt\d+$/.test(x.imdb || "")) add(x.imdb, x); add("t:" + normTitle(x.title), x); }
  return (_lv = { day, src: leavingItems, n: leavingItems.length, live, by });
}
const liveLeaving = () => leavingIndex().live;
const leavingFor = i => {
  const ix = leavingIndex(), cand = new Set([...(ix.by.get(i.imdb) || []), ...(ix.by.get("t:" + normTitle(i.title)) || [])]);
  return [...cand].filter(x => sameTitle(x, i)).sort((a, b) => a.date - b.date)[0] || null;
};
const whenLeaving = d => { const n = daysUntil(d); return n <= 0 ? "today" : n === 1 ? "tomorrow" : fmtDate(d, d.getFullYear() !== new Date().getFullYear()); };
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function leavingBadge(i) {
  const x = leavingFor(i);
  if (!x) return "";
  const n = daysUntil(x.date);
  return `<span class="svc leaving" title="Leaves ${esc(x.service)} ${esc(whenLeaving(x.date))}${n > 1 ? ` (${n} days)` : ""}">⏳ Leaves ${esc(x.service)} ${esc(whenLeaving(x.date))}</span>`;
}
// Seen it / Not interested from Leaving soon: same as on Suggested (hides it there too, and lists it at the bottom of To Watch).
async function hideLeaving(x, action, btn) {
  if (!x) return;
  if (!getToken()) { openDlg(addForm); return; }
  btn.disabled = true;
  try {
    await submitIssue(`Dismiss suggestion: ${x.title}`, null, [["Title", x.title], ["TMDB ID", String(x.tmdb)], ["Reason", action === "seen" ? "seen" : "not interested"],
      ["Type", x.type], ["Year", String(x.year || "")], ["Poster", posterOk(x.poster) ? x.poster : ""]],
      action === "seen" ? `${x.title} (seen it)` : `hiding ${x.title}`, { undo: true });
    noteHidden(x, action === "seen" ? "seen" : "dismissed");
    renderLeaving();
  } catch (ex) { btn.disabled = false; alertBox(`Couldn't update ${esc(x.title)}: ${esc(ex.message)}`); }
}
// "✓ Noted": you've seen that a To Watch title is leaving. It stays listed (dimmed) but leaves the tab count. Saved in
// settings.json (key → the leaving date you saw), so a new leaving date brings it back; pending clicks wait here.
const LV_NOTED = "watchlog-leaving-noted";
function notedMap() {
  const m = { ...(settings.leavingNoted || {}) };
  let p = {}; try { p = JSON.parse(localStorage.getItem(LV_NOTED) || "{}") || {}; } catch {}
  for (const [k, v] of Object.entries(p)) { if (Date.now() - v.t > 2 * 86400000) continue; if (v.date) m[k] = v.date; else delete m[k]; }
  return m;
}
const isNoted = x => !!x && notedMap()[goKey(x)] === isoOf(x.date);
async function setNoted(x, on) {
  if (!getToken()) { openDlg(addForm); return; }
  const k = goKey(x), date = isoOf(x.date);
  let p = {}; try { p = JSON.parse(localStorage.getItem(LV_NOTED) || "{}") || {}; } catch {}
  const before = JSON.stringify(p);
  p[k] = { date: on ? date : null, t: Date.now() };
  try { localStorage.setItem(LV_NOTED, JSON.stringify(p)); } catch {}
  renderLeaving(); renderLeavingCount();
  try { await submitIssue("Update settings: Leaving noted", null, [["Leaving Noted", JSON.stringify([on ? { key: k, date } : { key: k, off: true }])]], on ? `${x.title} (noted)` : `${x.title} (back in the count)`, { undo: true }); }
  catch (ex) { try { localStorage.setItem(LV_NOTED, before); } catch {} renderLeaving(); renderLeavingCount(); if (!ex.undone) alertBox(esc(ex.message)); }
}
// Tab number: your To Watch titles leaving one of your services in the next 30 days (minus the ones you've noted);
// red when one leaves this week.
function renderLeavingCount() {
  const leaving = towatch.filter(i => !twGone.has(twKey(i))).map(leavingFor).filter(x => x && !isNoted(x));
  const week = leaving.filter(x => daysUntil(x.date) <= 7).length, el = $("#go-count");
  el.textContent = leaving.length ? String(leaving.length) : "";
  el.classList.toggle("urgent", week > 0);
  el.title = leaving.length ? `${plural(leaving.length, "To Watch title")} leaving in the next 30 days${week ? ` (${week} this week)` : ""}` : "";
}
// Selection key for a Leaving soon title (the same title leaving two services is one pick).
const goKey = x => `${x.type}:${/^tt\d+$/.test(x.imdb || "") ? x.imdb : normTitle(x.title) + x.year}`;
const goHandled = new Set();          // added or hidden with Select, until the data catches up
function renderLeaving() {
  try { renderPkBar(); } catch {}
  const live = liveLeaving(), listedOf = x => towatch.find(t => sameTitle(t, x));
  const hl = hiddenLists();
  const hidden = new Set([...(settings.dismissed || []), ...(settings.seen || []), ...hl.seen.map(e => e.tmdb), ...hl.dismissed.map(e => e.tmdb)].map(String));
  hidPending().undo.forEach(u => { if (!hl.seen.some(e => e.tmdb === u.tmdb) && !hl.dismissed.some(e => e.tmdb === u.tmdb)) hidden.delete(u.tmdb); });
  const onList = live.filter(listedOf);
  if (!go.scope) go.scope = onList.length || !live.length ? "mine" : "all";
  document.querySelectorAll(".tab[data-goscope]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.goscope === go.scope)));
  document.querySelectorAll(".tab[data-gotype]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.gotype === go.type)));
  // Everything: skips movies you've already seen and titles you've said you're not interested in (unless they're on your list).
  const pool = (go.scope === "mine" ? onList : live.filter(x => listedOf(x) || (!(x.tmdb && hidden.has(String(x.tmdb))) && (isTVItem(x) || !related(x).logs.length))))
    .filter(x => go.type === "all" || x.type === go.type)
    .filter(x => !goHandled.has(goKey(x)));
  const groups = new Map();         // one row per title, with a pill per service it's leaving
  for (const x of pool) {
    const k = `${x.type}:${/^tt\d+$/.test(x.imdb || "") ? x.imdb : normTitle(x.title) + x.year}`;
    if (!groups.has(k)) groups.set(k, { x, leaves: [] });
    groups.get(k).leaves.push(x);
  }
  const rows = [...groups.values()].sort((a, b) => a.leaves[0].date - b.leaves[0].date || a.x.title.localeCompare(b.x.title));
  const checked = leavingData.checked ? parseISO(leavingData.checked) : null;
  $("#go-title").textContent = `Leaving soon${rows.length ? ` · ${plural(rows.length, "title")}` : ""}`;
  $("#go-note").textContent = checked ? `Leaving your services in the next ${leavingData.days || 30} days · checked ${fmtDate(checked, true)}`
    : "Titles about to leave your streaming services";
  const body = $("#go-body");
  if (!checked) {
    body.innerHTML = `<div class="go-empty">Leaving dates aren't set up yet. They need a free <b>Streaming Availability API</b> key, saved as a repository secret named
      <code>STREAMING_AVAILABILITY_KEY</code> (the README has the steps). Then run <b>Actions → Refresh streaming info</b> once, and this fills in.</div>`;
    return;
  }
  if (!rows.length) {
    body.innerHTML = go.scope === "mine"
      ? `<div class="es"><span class="es-ic" aria-hidden="true">🎉</span><b>Nothing on your To Watch is leaving soon</b><p>None of it leaves your services in the next ${leavingData.days || 30} days.</p>
          <div class="es-btns">${live.length ? `<button class="btn" type="button" data-goall>See everything that's leaving</button>` : ""}<button class="btn ghost" type="button" data-es="goview-towatch">Open To Watch</button></div></div>`
      : emptyState("🎉", "Nothing leaving your services right now", "Nothing's been announced as leaving.", [["goview-towatch", "Open To Watch"]]);
    const b = body.querySelector("[data-goall]"); if (b) b.onclick = () => { go.scope = "all"; renderLeaving(); };
    return;
  }
  const mine = myServices();
  const row = ({ x, leaves }, svc) => {
    const listed = listedOf(x), open = listed || x, logs = related(x).logs;
    const also = listed ? listed.streaming.filter(sv => mine.has(sv.toLowerCase()) && !leaves.some(l => l.service === sv)) : [];
    const sub = [x.year, x.type === "TV" ? "TV" : "Movie",
      listed ? `On your To Watch${listed.next ? " · ★ Next up" : ""}` : "",
      isTVItem(x) && logs.length ? `You've watched ${logs.length === 1 ? `season ${logs[0].season}` : `${logs.length} seasons`}` : "",
      also.length ? `Still on ${also.join(", ")}` : ""].filter(Boolean);
    const poster = posterOk(open.poster) ? open.poster : x.poster;
    const pills = leaves.filter(l => l.service === svc).map(l => { const n = daysUntil(l.date);
      return `<span class="go-pill ${n <= 7 ? "urgent" : "later"}">Leaves ${esc(whenLeaving(l.date))}${n > 1 && n <= 7 ? ` · ${n} days` : ""}</span>`; }).join("");
    const lvx = listed ? leavingFor(listed) || leaves[0] : null, noted = !!lvx && isNoted(lvx);
    const acts = !slug ? "" : listed ? `<button class="btn ghost" type="button" data-gowatched="${listed.row}">Watched it</button><button class="btn ghost${noted ? " on" : ""}" type="button" data-gonote="${lvx.row}" aria-pressed="${noted}" title="${noted ? "Noted: not counted in the tab. Click to count it again" : "You've seen it's leaving: take it out of the tab count"}">✓ Noted</button>`
      : `<button class="btn ghost" type="button" data-goadd="${x.row}">+ To Watch</button>${/^\d+$/.test(String(x.tmdb || "")) ? `<span class="sg-links">
        <button class="link" type="button" data-goseen="${x.row}" title="Hide it; it goes on your Seen it list">Seen it</button>
        <button class="link" type="button" data-gono="${x.row}">Not interested</button></span>` : ""}`;
    const pkk = goKey(x);
    return `<div class="go-row${!listed && logs.length && !isTVItem(x) ? " seen" : ""}${noted ? " noted" : ""}${pkOn("go", pkk) ? " picked" : ""}" data-pk="${esc(pkk)}">${pkMark("go", pkk)}
      <button class="pbtn" type="button" ${openAttrs(open)} tabindex="-1" aria-hidden="true">${posterOk(poster) ? `<img src="${esc(poster)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'thumb'}))">` : `<span class="thumb"></span>`}</button>
      <div class="go-main"><button class="tlink" type="button" ${openAttrs(open)}>${esc(x.title)}</button><small>${sub.map(esc).join(" · ")}</small></div>
      <div class="cal-events">${pills}</div>${acts ? `<div class="go-acts">${acts}</div>` : ""}
    </div>`;
  };
  // One section per service, the one with the soonest departure first. Sections with something leaving within a
  // week start open; the rest start closed.
  const bySvc = new Map();
  for (const r of rows) for (const l of r.leaves) {
    if (!bySvc.has(l.service)) bySvc.set(l.service, []);
    if (!bySvc.get(l.service).some(e => e.r === r)) bySvc.get(l.service).push({ r, date: l.date });
  }
  const svcs = [...bySvc.entries()].map(([svc, list]) => ({ svc, list: list.sort((a, b) => a.date - b.date || a.r.x.title.localeCompare(b.r.x.title)) }))
    .sort((a, b) => a.list[0].date - b.list[0].date || a.svc.localeCompare(b.svc));
  const wall = listLook().leaving === "posters";
  document.querySelectorAll("[data-golook]").forEach(b => b.setAttribute("aria-selected", String((wall ? "posters" : "list") === b.dataset.golook)));
  $("#pz-go").hidden = !wall;
  const tile = ({ x, leaves }, svc) => {
    const listed = listedOf(x), open = listed || x, poster = posterOk(open.poster) ? open.poster : x.poster;
    const l = leaves.find(z => z.service === svc), n = daysUntil(l.date);
    const lvx = listed ? leavingFor(listed) || leaves[0] : null, noted = !!lvx && isNoted(lvx);
    const acts = !slug ? "" : listed ? `<button class="btn ghost" type="button" data-gowatched="${listed.row}">Watched it</button><button class="btn ghost${noted ? " on" : ""}" type="button" data-gonote="${lvx.row}" aria-pressed="${noted}" title="${noted ? "Noted: not counted in the tab. Click to count it again" : "You've seen it's leaving: take it out of the tab count"}">✓ Noted</button>`
      : `<button class="btn ghost" type="button" data-goadd="${x.row}">+ To Watch</button>${/^\d+$/.test(String(x.tmdb || "")) ? `<span class="sg-links">
        <button class="link" type="button" data-goseen="${x.row}" title="Hide it; it goes on your Seen it list">Seen it</button>
        <button class="link" type="button" data-gono="${x.row}">Not interested</button></span>` : ""}`;
    const pkk = goKey(x);
    return `<div class="ltile go-tile${pkOn("go", pkk) ? " picked" : ""}${noted ? " noted" : ""}" data-pk="${esc(pkk)}">${pkMark("go", pkk)}
      <button class="pbtn" type="button" ${openAttrs(open)}>${posterOk(poster) ? `<img src="${esc(poster)}" alt="${esc(x.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'wph',textContent:this.alt}))">` : `<span class="wph">${esc(x.title)}</span>`}</button>
      ${listed ? `<span class="lcheck next" title="On your To Watch">★</span>` : ""}
      <div class="sg-t"><button class="tlink" type="button" ${openAttrs(open)}>${esc(x.title)}</button><small>${esc([x.year, x.type === "TV" ? "TV" : "Movie"].filter(Boolean).join(" · "))}</small></div>
      <span class="go-pill ${n <= 7 ? "urgent" : "later"}"><span class="hide-sm">Leaves </span>${esc(whenLeaving(l.date))}${n > 1 && n <= 7 ? ` · ${n}<span class="hide-sm"> days</span><span class="show-sm">d</span>` : ""}</span>
      ${acts ? `<div class="go-tacts">${acts}</div>` : ""}</div>`;
  };
  const goTotal = svcs.reduce((n, v) => n + v.list.length, 0);
  body.innerHTML = svcs.map(({ svc, list }) => {
    const k = `${go.scope}|${svc}`, next = list[0].date, soon = list.filter(e => daysUntil(e.date) <= 7).length;
    if (!(k in goOpen)) goOpen[k] = (go.scope === "mine" && daysUntil(next) <= 7) || goTotal < SEC_SMALL;   // Everything is long: closed at first unless it's short
    const open = goOpen[k];
    return `<section class="go-svc"><button class="still-toggle go-svc-head" type="button" data-gosvc="${esc(k)}" aria-expanded="${open}">
        <h3>${esc(svc)} <small>· ${list.length}</small></h3>
        <span class="go-next">${soon ? `<span class="go-soon">${soon} this week</span> · ` : ""}next ${esc(whenLeaving(next))}</span><span class="chev" aria-hidden="true">▸</span></button>
      ${!open ? "" : wall ? `<div class="lgrid-items go-grid">${list.map(e => tile(e.r, svc)).join("")}</div>` : list.map(e => row(e.r, svc)).join("")}</section>`;
  }).join("");
  body.querySelectorAll("[data-gosvc]").forEach(b => b.onclick = () => { goOpen[b.dataset.gosvc] = !goOpen[b.dataset.gosvc]; renderLeaving(); });
  body.querySelectorAll("[data-goadd]").forEach(b => b.onclick = async () => {
    if (!getToken()) { openDlg(addForm); return; }
    b.disabled = true;
    try { await addToWatchQuick(leavingItems[+b.dataset.goadd]); b.textContent = "Added ✓"; } catch (ex) { b.disabled = false; alertBox(esc(ex.message)); }
  });
  body.querySelectorAll("[data-gowatched]").forEach(b => b.onclick = () => openWatched(towatch[+b.dataset.gowatched]));
  body.querySelectorAll("[data-gonote]").forEach(b => b.onclick = () => { const x = leavingItems[+b.dataset.gonote]; setNoted(x, !isNoted(x)); });
  body.querySelectorAll("[data-goseen]").forEach(b => b.onclick = () => hideLeaving(leavingItems[+b.dataset.goseen], "seen", b));
  body.querySelectorAll("[data-gono]").forEach(b => b.onclick = () => hideLeaving(leavingItems[+b.dataset.gono], "no", b));
  renderPkBar();
}
document.querySelectorAll(".tab[data-goscope]").forEach(b => b.onclick = () => { go.scope = b.dataset.goscope; renderLeaving(); });
document.querySelectorAll(".tab[data-gotype]").forEach(b => b.onclick = () => { go.type = b.dataset.gotype; renderLeaving(); });
document.querySelectorAll("[data-golook]").forEach(b => b.onclick = () => {
  const v = listLook(); v.leaving = b.dataset.golook;
  try { localStorage.setItem(LOOK_KEY, JSON.stringify(v)); } catch {}
  renderLeaving();
});

// ---------- To Watch calendar ----------
// Upcoming dates for what's on your list: theaters, rent/buy, arriving on a service, leaving a service, show premieres;
// plus the next season of shows you're already watching (from the new-seasons check).
function calEvents(i) {
  const ev = [], today = todayISO(), key = /^tt\d+$/.test(i.imdb || "") ? i.imdb : `tmdb:${i.tmdb}`;
  if (!isTVItem(i)) {
    const t = theaterData[key];
    if (t && t.theatrical && t.theatrical >= today) ev.push({ date: t.theatrical, cls: "ev-theater", label: "Opens in theaters", href: fandango(i) });
    if (t && t.digital && t.digital >= today) ev.push({ date: t.digital, cls: "ev-rent", label: "Rent or buy" });
  } else {
    const t = theaterShows[key];
    if (t && t.date >= today) ev.push({ date: t.date, cls: "ev-tv", label: t.what === "premiere" ? "Series premiere" : `Season ${t.season} premiere` });
  }
  arrivingSoon.filter(a => a.date >= today && sameTitle(a, i)).forEach(a => ev.push({ date: a.date, cls: "ev-stream", label: `Comes to ${a.service}` }));
  liveLeaving().filter(x => sameTitle(x, i)).forEach(x => ev.push({ date: isoOf(x.date), cls: "urgent", label: `Leaves ${x.service}` }));
  return ev;
}
function renderTwCal(rows, q) {
  const box = $("#tw-cal"), byDay = new Map();
  const add = (date, item, ev, sub) => { const k = `${date}|${item.title}`; if (!byDay.has(k)) byDay.set(k, { date, item, evs: [], sub }); byDay.get(k).evs.push(ev); };
  let undated = 0;
  for (const i of rows) {
    const evs = calEvents(i);
    if (!evs.length) undated++;
    evs.forEach(e => add(e.date, i, e, `On your To Watch${i.next ? " · ★ Next up" : ""}`));
  }
  // Seasons coming for shows you watch (not already on the list), when the filters allow TV.
  if (tw.type !== "Movie" && !tw.mine && !tw.next && !tw.theaters && tw.len === "any") {
    for (const e of newSeasonList()) {
      if (e.status !== "dated" || !e.date || e.date < todayISO()) continue;
      if (q && !e.show.toLowerCase().includes(q)) continue;
      const it = nsItem(e);
      if (towatch.some(t => isTVItem(t) && sameShow(t, it))) continue;
      add(e.date, it, { date: e.date, cls: "ev-tv", label: `Season ${e.season} premiere` }, "A show you watch");
    }
  }
  const list = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date) || a.item.title.localeCompare(b.item.title));
  if (!list.length) {
    box.innerHTML = `<div class="go-empty">No upcoming dates for ${rows.length === towatch.length ? "anything on your list" : "these titles"} yet.
      Theater and premiere dates are checked daily; streaming arrivals and departures need the Leaving soon setup.</div>`;
    return;
  }
  const now = new Date(), WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], today = todayISO();
  let month = "";
  box.innerHTML = list.map(({ date, item, evs, sub }) => {
    const d = parseISO(date), m = `${MONTH_NAMES[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? " " + d.getFullYear() : ""}`;
    const head = m !== month ? `<h3 class="go-sec">${m}</h3>` : ""; month = m;
    return `${head}<div class="go-row cal">
      <div class="cal-day${date === today ? " today" : ""}"><b>${d.getDate()}</b><span>${date === today ? "Today" : WD[d.getDay()]}</span></div>
      <button class="pbtn" type="button" ${openAttrs(item)} tabindex="-1" aria-hidden="true">${posterOk(item.poster) ? `<img src="${esc(item.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>
      <div class="go-main"><button class="tlink" type="button" ${openAttrs(item)}>${esc(item.title)}</button>
        <small>${[item.year && !isTVItem(item) ? item.year : "", isTVItem(item) ? "TV" : "Movie", sub].filter(Boolean).map(esc).join(" · ")}</small></div>
      <div class="cal-events">${evs.map(e => e.href ? `<a class="go-pill ${e.cls}" href="${esc(e.href)}" target="_blank" rel="noopener" title="Showtimes on Fandango">${esc(e.label)}</a>` : `<span class="go-pill ${e.cls}">${esc(e.label)}</span>`).join("")}</div>
    </div>`;
  }).join("") + (undated ? `<p class="note" style="margin-top:14px">${plural(undated, "title")} on your list ${undated === 1 ? "has" : "have"} no upcoming dates.</p>` : "");
}

// ---------- Share your year (an image made in the browser) ----------
// Story (1080×1920) or square (1080×1080) PNG of the Year in review: totals, top rated posters, highlights.
// Posters come from TMDB/Amazon; any that can't be drawn (no CORS) become plain tiles with the title.
let reviewShare = null, shareSize = "story";
const shDlg = $("#share");
function loadImg(src) {
  return new Promise(res => {
    if (!posterOk(src)) return res(null);
    const im = new Image(); im.crossOrigin = "anonymous"; im.referrerPolicy = "no-referrer";
    const t = setTimeout(() => res(null), 6000);
    im.onload = () => { clearTimeout(t); res(im); }; im.onerror = () => { clearTimeout(t); res(null); };
    im.src = src;
  });
}
function roundRect(c, x, y, w, h, r) { c.beginPath(); c.roundRect ? c.roundRect(x, y, w, h, r) : c.rect(x, y, w, h); }
function fitText(c, text, max) {
  if (c.measureText(text).width <= max) return text;
  let t = text; while (t.length > 1 && c.measureText(t + "…").width > max) t = t.slice(0, -1);
  return t + "…";
}
function wrapText(c, text, max, lines) {
  const words = String(text).split(/\s+/), out = [];
  let cur = "";
  for (const w of words) { const t = cur ? cur + " " + w : w; if (c.measureText(t).width > max && cur) { out.push(cur); cur = w; } else cur = t; }
  if (cur) out.push(cur);
  if (out.length > lines) { out.length = lines; out[lines - 1] = fitText(c, out[lines - 1] + "…", max); }
  return out;
}
async function drawShare(size) {
  const r = reviewShare, W = 1080, H = size === "story" ? 1920 : 1080, M = 72;
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const c = cv.getContext("2d"), font = getComputedStyle(document.body).fontFamily;
  const F = (w, px) => `${w} ${px}px ${font}`;
  const imgs = await Promise.all(r.top.map(i => loadImg(i.poster)));
  // Background: dark, with the top posters blown up and dimmed behind everything.
  c.fillStyle = "#121212"; c.fillRect(0, 0, W, H);
  const bg = imgs.filter(Boolean);
  if (bg.length) {
    c.save(); c.globalAlpha = .22; c.filter = "blur(28px)";
    const cw = W / Math.min(bg.length, 3);
    bg.slice(0, 3).forEach((im, n) => c.drawImage(im, n * cw - 40, -60, cw + 80, H * .62));
    c.restore();
  }
  const grad = c.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, "rgba(18,18,18,.35)"); grad.addColorStop(.45, "rgba(18,18,18,.82)"); grad.addColorStop(1, "#121212");
  c.fillStyle = grad; c.fillRect(0, 0, W, H);

  const story = size === "story";
  let y = story ? 150 : 92;
  c.fillStyle = "#8fb8ff"; c.font = F(700, story ? 30 : 26); c.textBaseline = "alphabetic";
  c.fillText("WATCHLOG", M, y);
  y += story ? 88 : 70;
  c.fillStyle = "#fff"; c.font = F(800, story ? 86 : 64);
  c.fillText(`My ${r.y} ${r.sc === "movies" ? "in movies" : r.sc === "tv" ? "in TV" : "on screen"}`, M, y);
  if (r.soFar) { y += story ? 50 : 40; c.fillStyle = "#b4b2a9"; c.font = F(500, story ? 32 : 26); c.fillText("so far", M, y); }

  // Stat tiles
  const stats = r.stats.slice(0, story ? 4 : 3), cols = story ? 2 : 3, gap = 22;
  const tw = (W - 2 * M - gap * (cols - 1)) / cols, th = story ? 190 : 150;
  y += story ? 60 : 44;
  stats.forEach(([v, l], n) => {
    const x = M + (n % cols) * (tw + gap), yy = y + Math.floor(n / cols) * (th + gap);
    c.fillStyle = "rgba(255,255,255,.08)"; roundRect(c, x, yy, tw, th, 22); c.fill();
    c.fillStyle = "#fff"; c.font = F(800, story ? 76 : 60); c.fillText(fitText(c, v, tw - 56), x + 28, yy + (story ? 100 : 80));
    c.fillStyle = "#b4b2a9"; c.font = F(500, story ? 30 : 25); c.fillText(fitText(c, l, tw - 56), x + 28, yy + (story ? 150 : 122));
  });
  y += Math.ceil(stats.length / cols) * (th + gap) + (story ? 44 : 22);

  // Top rated posters
  if (r.top.length) {
    c.fillStyle = "#b4b2a9"; c.font = F(600, story ? 32 : 26); c.fillText("Top rated", M, y + 6); y += story ? 34 : 26;
    const n = r.top.length, pg = 18, pw = Math.min((W - 2 * M - pg * 4) / 5, 260), ph = pw * 1.5;
    r.top.forEach((it, k) => {
      const x = M + k * (pw + pg), im = imgs[k];
      c.save(); roundRect(c, x, y, pw, ph, 12); c.clip();
      if (im) {
        const s = Math.max(pw / im.width, ph / im.height), dw = im.width * s, dh = im.height * s;
        c.drawImage(im, x + (pw - dw) / 2, y + (ph - dh) / 2, dw, dh);
      } else {
        c.fillStyle = "#2c2c2a"; c.fillRect(x, y, pw, ph);
        c.fillStyle = "#d3d1c7"; c.font = F(600, 22);
        wrapText(c, it.title, pw - 24, 5).forEach((ln, j) => c.fillText(ln, x + 12, y + 40 + j * 28));
      }
      c.restore();
      c.fillStyle = "rgba(0,0,0,.6)"; roundRect(c, x + 8, y + 8, 44, 44, 22); c.fill();
      c.fillStyle = "#fff"; c.font = F(700, 24); c.textAlign = "center"; c.fillText(String(k + 1), x + 30, y + 39); c.textAlign = "left";
      if (story) {
        c.fillStyle = "#fff"; c.font = F(600, 22);
        wrapText(c, it.title + (it.kind === "season" ? ` S${it.season}` : ""), pw, 2).forEach((ln, j) => c.fillText(ln, x, y + ph + 34 + j * 27));
        c.fillStyle = "#f5c451"; c.font = F(600, 22); c.fillText(stars5(it.rating), x, y + ph + 98);
      }
    });
    void n;
    y += ph + (story ? 200 : 70);
  }

  // Highlights, as many as fit above the footer
  if (r.facts.length) {
    const fs = story ? 32 : 27, row = story ? 84 : 62;
    if (story) { c.fillStyle = "#b4b2a9"; c.font = F(600, 32); c.fillText("Highlights", M, y); y += 26; } else y -= 40;
    for (const [k, v] of r.facts.slice(0, 5)) {
      if (y + row > H - (story ? 170 : 140)) break;
      c.fillStyle = "rgba(255,255,255,.12)"; c.fillRect(M, y + 18, W - 2 * M, 2);
      y += row;
      c.fillStyle = "#b4b2a9"; c.font = F(500, fs - 2); c.fillText(k, M, y);
      c.fillStyle = "#fff"; c.font = F(700, fs); c.textAlign = "right"; c.fillText(fitText(c, v, W - 2 * M - (story ? 360 : 330)), W - M, y); c.textAlign = "left";
    }
  }
  // Footer
  c.fillStyle = "#888780"; c.font = F(500, story ? 28 : 24);
  c.fillText((location.host + location.pathname).replace(/\/$/, ""), M, H - (story ? 90 : 56));
  return cv;
}
const stars5 = r => { if (!Number.isFinite(r)) return ""; const h = Math.round(r) / 2; return "★".repeat(Math.floor(h)) + (h % 1 ? "½" : ""); };
async function renderShare() {
  const prev = $("#sh-preview"), st = $("#sh-status");
  shDlg.querySelectorAll("[data-shsize]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.shsize === shareSize)));
  prev.className = `sh-preview ${shareSize}`; st.textContent = "Making the image…"; prev.removeAttribute("src");
  const cv = await (shareMode === "top" ? drawTopShare(shareSize) : drawShare(shareSize));
  const blob = await new Promise(res => { try { cv.toBlob(res, "image/png"); } catch { res(null); } });
  if (!blob) {            // a poster without CORS "taints" the canvas; redraw with title tiles instead
    if (shareMode === "top") topShare.items = topShare.items.map(i => ({ ...i, poster: "" }));
    else reviewShare.top = reviewShare.top.map(i => ({ ...i, poster: "" }));
    return renderShare();
  }
  if (shDlg._url) URL.revokeObjectURL(shDlg._url);
  shDlg._blob = blob; shDlg._url = URL.createObjectURL(blob); prev.src = shDlg._url;
  const file = new File([blob], shareName(), { type: "image/png" });
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
  $("#sh-share").hidden = !canShare;
  st.textContent = canShare ? "" : "Download it, then post it anywhere.";
}
let shareMode = "review", topShare = null;
const shareName = () => shareMode === "top" ? `watchlog-top10-${topShare.y}-${topShare.kind}-${shareSize}.png` : `watchlog-${reviewShare.y}-${shareSize}.png`;
function openShare() {
  if (!reviewShare) return;
  shareMode = "review"; $("#sh-title").textContent = "Share your year";
  shDlg.showModal(); renderShare();
}
shDlg.querySelectorAll("[data-shsize]").forEach(b => b.onclick = () => { shareSize = b.dataset.shsize; renderShare(); });
shDlg.querySelector("[data-close]").onclick = () => shDlg.close();
shDlg.addEventListener("click", e => { if (e.target === shDlg) shDlg.close(); });
$("#sh-download").onclick = () => {
  if (!shDlg._url) return;
  const a = Object.assign(document.createElement("a"), { href: shDlg._url, download: shareName() });
  document.body.appendChild(a); a.click(); a.remove();
};
$("#sh-share").onclick = async () => {
  const file = new File([shDlg._blob], shareName(), { type: "image/png" });
  try { await navigator.share({ files: [file], title: shareMode === "top" ? `My top 10 of ${topShare.y}` : `My ${reviewShare.y} on WatchLog` }); } catch {}
};

// ---------- To Watch: Streaming dropdown ----------
// Your services (and Jellyfin) with how many To Watch titles each has; picking one shows just those.
// Shares its setting with Filters → Streaming on.
function renderSvcMenu(pool) {
  const f = fOf("towatch"), btn = $("#tw-svc-btn"), menu = $("#tw-svc-menu"), mine = myServices();
  const names = new Map();
  for (const i of pool) for (const sv of i.streaming) if (mine.has(sv.toLowerCase())) names.set(sv, (names.get(sv) || 0) + 1);
  const list = [...names].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const sel = f.svc, av = f.avail;
  btn.classList.toggle("sel", sel.length > 0 || !!av);
  btn.innerHTML = av ? `${esc(AVAIL[av])}<span class="x" aria-hidden="true">✕</span>` : sel.length === 1 ? `${esc(sel[0])}<span class="x" aria-hidden="true">✕</span>` : sel.length ? `${sel.length} services<span class="x" aria-hidden="true">✕</span>` : "Streaming ▾";
  btn.setAttribute("aria-label", av ? `Streaming: ${AVAIL[av]}. Click to clear` : sel.length ? `Streaming: ${sel.join(", ")}. Click to clear` : "Streaming: pick a service");
  const nNot = pool.filter(i => availOk({ avail: "notmine" }, i)).length, nNone = pool.filter(i => !i.streaming.length).length;
  menu.innerHTML = `<button type="button" role="menuitemradio" data-svcpick="" aria-checked="${!sel.length && !av}">All services <small>${fmt(pool.length)}</small></button><hr>`
    + (list.length ? list.map(([sv, n]) => `<button type="button" role="menuitemradio" data-svcpick="${esc(sv)}" aria-checked="${sel.length === 1 && sel[0] === sv}">${esc(sv)} <small>${n}</small></button>`).join("")
      : `<button type="button" class="dim" disabled>${mine.size ? "Nothing on your services" : "Pick your services first (My services)"}</button>`)
    + `<hr><button type="button" role="menuitemradio" data-availpick="notmine" aria-checked="${av === "notmine"}" title="Titles you can't watch with your services: in theaters, rent or buy, or on other services">Not on my services <small>${nNot}</small></button>`
    + `<button type="button" role="menuitemradio" data-availpick="none" aria-checked="${av === "none"}" title="Titles with no streaming service at all">Not streaming anywhere <small>${nNone}</small></button>`;
  menu.querySelectorAll("[data-svcpick]").forEach(b => b.onclick = () => {
    f.svc = b.dataset.svcpick ? [b.dataset.svcpick] : []; f.avail = ""; saveFilters(); closeSvcMenu(); renderToWatch();
  });
  menu.querySelectorAll("[data-availpick]").forEach(b => b.onclick = () => {
    f.avail = b.dataset.availpick; f.svc = []; saveFilters(); closeSvcMenu(); renderToWatch();
  });
}
function openSvcMenu() {      // fixed to the button's spot, so the scrolling tab row can't clip it
  const m = $("#tw-svc-menu"), r = $("#tw-svc-btn").getBoundingClientRect();
  m.hidden = false;
  const w = m.offsetWidth;
  m.style.top = `${Math.round(r.bottom + 6)}px`;
  m.style.left = `${Math.round(Math.max(8, Math.min(r.left, innerWidth - w - 8)))}px`;
  $("#tw-svc-btn").setAttribute("aria-expanded", "true");
}
function closeSvcMenu() { $("#tw-svc-menu").hidden = true; $("#tw-svc-btn").setAttribute("aria-expanded", "false"); }
{
  const dd = $("#tw-svc-dd"), btn = $("#tw-svc-btn"), menu = $("#tw-svc-menu");
  document.body.appendChild(menu);       // out of the card (its blur effect would shift a fixed menu)
  let t;
  const canHover = matchMedia("(hover: hover)").matches;
  if (canHover) {
    [dd, menu].forEach(el => {
      el.addEventListener("mouseenter", () => { clearTimeout(t); if (el === dd) openSvcMenu(); });
      el.addEventListener("mouseleave", () => { t = setTimeout(closeSvcMenu, 250); });
    });
  }
  btn.onclick = e => {
    const f = fOf("towatch");
    if ((f.svc.length || f.avail) && e.target.closest(".x")) { f.svc = []; f.avail = ""; saveFilters(); closeSvcMenu(); renderToWatch(); return; }   // ✕ clears
    if (canHover) openSvcMenu(); else $("#tw-svc-menu").hidden ? openSvcMenu() : closeSvcMenu();
  };
  document.addEventListener("click", e => { if (!dd.contains(e.target) && !menu.contains(e.target)) closeSvcMenu(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeSvcMenu(); });
  addEventListener("scroll", e => { if (!$("#tw-svc-menu").contains(e.target)) closeSvcMenu(); }, true);
  addEventListener("resize", closeSvcMenu);
}

// ---------- Filters (Movies, TV, All and To Watch) ----------
// Genre, decade, your rating and (To Watch) streaming service. Filters stack; picks within a group are "any of".
// Remembered per tab on this device.
const FKEY = "watchlog-filters";
const filt = (() => { try { return JSON.parse(localStorage.getItem(FKEY) || "{}") || {}; } catch { return {}; } })();
const fOf = sc => { const f = filt[sc] || (filt[sc] = {}); f.genre = f.genre || []; f.decade = f.decade || []; f.rating = f.rating || ""; f.svc = f.svc || []; f.avail = f.avail || ""; f.lang = f.lang || []; f.country = f.country || []; f.nodoc = !!f.nodoc; f.added = f.added || ""; return f; };
// To Watch → Filters → Added: when you put a title on the list.
const ADDED_OPTS = [["week", "This week"], ["month", "Last 30 days"], ["older", "Over a month ago"]];
function addedOk(v, i) {
  if (!v) return true; if (!i.added) return v === "older";
  const days = (parseISO(todayISO()) - i.added) / 864e5;
  return v === "week" ? days < 7 : v === "month" ? days < 30 : days >= 30;
}
// To Watch availability picks in the Streaming menu: titles you can't watch on your services, or that stream nowhere.
const AVAIL = { notmine: "Not on my services", none: "Not streaming anywhere" };
const availOk = (f, i) => !f.avail || (f.avail === "none" ? !i.streaming.length : !i.streaming.some(sv => myServices().has(sv.toLowerCase())));
const saveFilters = () => { try { localStorage.setItem(FKEY, JSON.stringify(filt)); } catch {} };
const fPanelOpen = { list: false, towatch: false };
const yearOfItem = i => parseInt(String(i.kind === "season" ? (i.aired || i.year || "") : (i.year || "")).match(/\d{4}/) || "", 10) || null;
const decadeOf = i => { const y = yearOfItem(i); return y ? String(Math.floor(y / 10) * 10) : ""; };
const genresOf = i => (i.genres && i.genres.length ? i.genres : detailOf(i).genres || []);
// Language, country, length and "docs and shorts" come from the saved TMDB details (lang is an ISO code).
const langOf = i => detailOf(i).lang || "";
const countryOf = i => i.country || detailOf(i).country || "";
const LANG_NAMES = (() => { try { return new Intl.DisplayNames(["en"], { type: "language" }); } catch { return null; } })();
const langName = c => { if (!c) return ""; try { return (LANG_NAMES && LANG_NAMES.of(c)) || c; } catch { return c; } };
const movieMins = i => (i.type === "TV" || i.kind === "season") ? 0 : (+i.runtime || +detailOf(i).runtime || 0);
function shortSeries(i) {
  if (!(i.type === "TV" || i.kind === "season")) return false;
  const d = detailOf(i), eps = Object.values(d.episodes || {}).reduce((a, b) => a + (+b || 0), 0), ss = +d.seasons || +i.of || 0;
  return (eps > 0 && eps <= 10) || ss === 1;
}
const isDocOrShort = i => genresOf(i).includes("Documentary") || (movieMins(i) > 0 && movieMins(i) < 40);
// Length picks: under N minutes ("90", "100", "120"), "90-120", "over" (over 2 hrs) and "short" (a short series).
function lenOk(i, v) {
  if (!v || v === "any") return true;
  if (v === "short") return shortSeries(i);
  const m = movieMins(i);
  if (!m) return false;
  return v === "over" ? m > 120 : v === "90-120" ? m >= 90 && m <= 120 : m < +v;
}
const RATING_OPTS = [["", "Any"], ["6", "3★ and up"], ["8", "4★ and up"], ["10", "5★"], ["none", "Unrated"]];
function passFilters(sc, i) {
  const f = fOf(sc);
  if (f.genre.length && !genresOf(i).some(g => f.genre.includes(g))) return false;
  if (f.decade.length && !f.decade.includes(decadeOf(i))) return false;
  if (f.rating && sc !== "towatch") {
    const r = i.rating;
    if (f.rating === "none" ? Number.isFinite(r) : !(Number.isFinite(r) && r >= +f.rating)) return false;
  }
  if (f.svc.length && !(i.streaming || []).some(s => f.svc.includes(s))) return false;
  if (f.lang.length && !f.lang.includes(langOf(i))) return false;
  if (f.country.length && !f.country.includes(countryOf(i))) return false;
  if (f.nodoc && isDocOrShort(i)) return false;
  if (sc === "towatch" && f.added && !addedOk(f.added, i)) return false;
  if (sc === "towatch" && i.streaming && !availOk(f, i)) return false;
  return true;
}
const filterCount = sc => { const f = fOf(sc); return f.genre.length + f.decade.length + (f.rating && sc !== "towatch" ? 1 : 0) + f.svc.length + (sc === "towatch" && f.avail ? 1 : 0) + (sc === "towatch" && f.added ? 1 : 0) + f.lang.length + f.country.length + (f.nodoc ? 1 : 0); };
// pool: the tab's items before filters (to offer only genres/decades that exist); shown: how many pass everything.
function renderFilterUI(which, sc, pool, shown) {
  const f = fOf(sc), btn = $(which === "towatch" ? "#twf-btn" : "#f-btn"), panel = $(which === "towatch" ? "#twf-panel" : "#f-panel"),
    chips = $(which === "towatch" ? "#twf-chips" : "#f-chips"), n = filterCount(sc) + (which === "towatch" ? twExtraCount() : 0);
  btn.className = `chip ${n ? "on" : "off"} f-btn`;
  btn.innerHTML = `<span aria-hidden="true">⚙</span> Filters${n ? ` · ${n}` : ""}`;
  btn.setAttribute("aria-expanded", String(fPanelOpen[which]));
  const label = (k, v) => k === "rating" ? (RATING_OPTS.find(o => o[0] === v) || [, v])[1] : k === "decade" ? `${v}s` : k === "avail" ? AVAIL[v] : k === "lang" ? langName(v) : k === "nodoc" ? "No docs or shorts" : k === "added" ? `Added ${(ADDED_OPTS.find(o => o[0] === v) || [, v])[1].toLowerCase()}` : v;
  const active = [...f.genre.map(v => ["genre", v]), ...f.decade.map(v => ["decade", v]), ...(f.rating && sc !== "towatch" ? [["rating", f.rating]] : []), ...f.svc.map(v => ["svc", v]),
    ...(sc === "towatch" && f.avail ? [["avail", f.avail]] : []), ...(sc === "towatch" && f.added ? [["added", f.added]] : []), ...f.lang.map(v => ["lang", v]), ...f.country.map(v => ["country", v]), ...(f.nodoc ? [["nodoc", "1"]] : [])];
  chips.hidden = !active.length;
  chips.innerHTML = active.map(([k, v]) => `<button class="chip on" type="button" data-fx="${k}|${esc(v)}" aria-label="Remove filter ${esc(label(k, v))}">${esc(label(k, v))} <span aria-hidden="true">×</span></button>`).join("")
    + (active.length ? `<button class="link" type="button" data-fclear>Clear all</button><span class="f-count"${fPanelOpen[which] ? " hidden" : ""}>${`${fmt(shown)} ${shown === 1 ? "match" : "matches"}`}</span>` : "");
  panel.hidden = !fPanelOpen[which];
  if (which === "towatch") $("#tw-extra").hidden = !fPanelOpen[which];
  if (fPanelOpen[which]) {
    const genres = [...countBy(pool, i => genresOf(i).length ? genresOf(i) : null)].sort((a, b) => b[1] - a[1]).map(x => x[0]);
    const decades = [...new Set(pool.map(decadeOf).filter(Boolean))].sort((a, b) => b - a);
    const mine = sc === "towatch" ? [...new Set(towatch.flatMap(i => i.streaming))].filter(s => myServices().has(s.toLowerCase())).sort() : [];
    const chip = (k, v, on, text) => `<button class="chip ${on ? "on" : "off"}" type="button" data-fk="${k}" data-fv="${esc(v)}" aria-pressed="${on}">${esc(text || v)}</button>`;
    const group = (title, html) => html ? `<div class="f-group"><div class="f-label">${title}</div><div class="f-chips">${html}</div></div>` : "";
    panel.innerHTML = group("Genre", genres.slice(0, 24).map(g => chip("genre", g, f.genre.includes(g))).join(""))
      + group("Decade", decades.map(d => chip("decade", d, f.decade.includes(d), `${d}s`)).join(""))
      + (sc !== "towatch" ? group("My rating", RATING_OPTS.map(([v, t]) => chip("rating", v, f.rating === v, t)).join("")) : "")
      + (sc === "towatch" ? group("Streaming on", mine.map(s => chip("svc", s, f.svc.includes(s))).join("")) : "")
      + (sc === "towatch" ? group("Added", ADDED_OPTS.map(([v, t]) => { const n = pool.filter(i => addedOk(v, i)).length; return n || f.added === v ? chip("added", v, f.added === v, `${t} ${n}`) : ""; }).join("")) : "")
      + group("Language", [...countBy(pool, i => langOf(i) || null)].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([c, k]) => chip("lang", c, f.lang.includes(c), `${langName(c)} ${k}`)).join(""))
      + group("Country", [...countBy(pool, i => countryOf(i) || null)].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([c, k]) => chip("country", c, f.country.includes(c), `${c} ${k}`)).join(""))
      + group("Show", chip("nodoc", "1", f.nodoc, "Hide docs and shorts"))
      + `<div class="f-foot">${`${fmt(shown)} ${shown === 1 ? "match" : "matches"}`}${n ? ` · <button class="link" type="button" data-fclear>Clear all</button>` : ""}</div>`;
  }
  const rerender = () => { saveFilters(); which === "towatch" ? renderToWatch() : render(); };
  btn.onclick = () => { fPanelOpen[which] = !fPanelOpen[which]; rerender(); };
  [panel, chips].forEach(box => {
    box.querySelectorAll("[data-fk]").forEach(b => b.onclick = () => {
      const k = b.dataset.fk, v = b.dataset.fv;
      if (k === "rating") f.rating = f.rating === v ? "" : v;
      else if (k === "nodoc") f.nodoc = !f.nodoc;
      else if (k === "added") f.added = f.added === v ? "" : v;
      else { const a = f[k], at = a.indexOf(v); at >= 0 ? a.splice(at, 1) : a.push(v); if (k === "svc") f.avail = ""; }
      rerender();
    });
    box.querySelectorAll("[data-fx]").forEach(b => b.onclick = () => {
      const [k, v] = b.dataset.fx.split("|");
      if (k === "rating") f.rating = ""; else if (k === "avail") f.avail = ""; else if (k === "nodoc") f.nodoc = false; else if (k === "added") f.added = ""; else f[k] = f[k].filter(x => x !== v);
      rerender();
    });
    box.querySelectorAll("[data-fclear]").forEach(b => b.onclick = () => { f.genre = []; f.decade = []; f.rating = ""; f.svc = []; f.avail = ""; f.lang = []; f.country = []; f.nodoc = false; f.added = ""; rerender(); });
  });
}

// ---------- Seen it / Not interested lists (To Watch → bottom buttons) ----------
// data/hidden.json keeps what you've hidden from Suggested / New this week, with titles and posters.
// Clicks show up right away (kept on this device until the data catches up, at most 2 days).
let hiddenData = { seen: [], dismissed: [] };
const HID_PENDING = "watchlog-hidden-pending";
const hidPending = () => { try { const p = JSON.parse(localStorage.getItem(HID_PENDING) || "{}") || {}; return { add: p.add || [], undo: p.undo || [], rate: p.rate || [], seasons: p.seasons || [] }; } catch { return { add: [], undo: [], rate: [], seasons: [] }; } };
function saveHidPending(p) {
  const fresh = Date.now() - 2 * 86400000;
  p.add = p.add.filter(x => x.t > fresh); p.undo = p.undo.filter(x => x.t > fresh); p.rate = (p.rate || []).filter(x => x.t > fresh); p.seasons = (p.seasons || []).filter(x => x.t > fresh);
  try { localStorage.setItem(HID_PENDING, JSON.stringify(p)); } catch {}
}
function noteHidden(x, list) {        // after a Seen it / Not interested click
  const p = hidPending();
  p.undo = p.undo.filter(u => u.tmdb !== String(x.tmdb));
  p.add = p.add.filter(a => a.tmdb !== String(x.tmdb));
  p.add.push({ tmdb: String(x.tmdb), list, title: x.title, type: x.type, year: String(x.year || "").slice(0, 4), poster: x.poster || "", date: todayISO(), t: Date.now() });
  saveHidPending(p);
}
// With thousands of Seen it titles (a history import) this is slow-ish, and a lot of things ask for it: keep the answer
// until the lists, your log, To Watch or a pending click change.
let hidCache = null;
function hiddenLists() {
  let raw = ""; try { raw = localStorage.getItem(HID_PENDING) || ""; } catch {}
  const c = hidCache;
  if (c && c.raw === raw && c.hd === hiddenData && c.mv === movies && c.ml === movies.length && c.sv === seasons && c.sl === seasons.length && c.tw === towatch && c.tl === towatch.length)
    return { seen: c.out.seen.slice(), dismissed: c.out.dismissed.slice() };
  const out = hiddenListsCalc();
  hidCache = { raw, hd: hiddenData, mv: movies, ml: movies.length, sv: seasons, sl: seasons.length, tw: towatch, tl: towatch.length, out };
  return { seen: out.seen.slice(), dismissed: out.dismissed.slice() };
}
// Lookup by TMDB ID for the Seen it / Not interested lists (person pages and Directors check every credit).
function hiddenIndex() {
  hiddenLists();
  const c = hidCache;
  if (!c.ix) {
    const mk = arr => { const m = new Map(); for (const e of arr) { const k = String(e.tmdb); if (!m.has(k)) m.set(k, []); m.get(k).push(e); } return m; };
    c.ix = { seen: mk(c.out.seen), dismissed: mk(c.out.dismissed) };
  }
  return c.ix;
}
const hiddenFind = (list, id, type) => (hiddenIndex()[list].get(String(id)) || []).find(e => !e.type || e.type === type);
function hiddenListsCalc() {
  const p = hidPending(), undone = new Set(p.undo.map(u => u.tmdb));
  const out = { seen: [], dismissed: [] }, placed = new Set();
  // A pending click is newer than the data: it decides which list a title is on.
  for (const a of [...p.add].sort((x, y) => y.t - x.t)) if (!placed.has(a.tmdb)) { out[a.list].push(a); placed.add(a.tmdb); }
  for (const k of ["seen", "dismissed"]) for (const e of hiddenData[k] || []) {
    const id = String(e.tmdb);
    if (!placed.has(id) && !undone.has(id)) { out[k].push({ ...e, tmdb: id }); placed.add(id); }
  }
  // Ratings you just changed (Seen it list) win over the saved ones until the save comes back.
  for (const r of p.rate || []) { const e = out.seen.find(x => String(x.tmdb) === r.tmdb); if (e) { const i = out.seen.indexOf(e); out.seen[i] = { ...e, rating: r.r || undefined, ...(r.nr ? { nr: 1 } : {}) }; } }
  for (const r of p.seasons || []) { const i = out.seen.findIndex(x => String(x.tmdb) === r.tmdb); if (i >= 0) out.seen[i] = { ...out.seen[i], seasons: r.s, ...(r.k ? { skip: r.k } : {}) }; }
  // Seen it: drops off once you log it. Not interested: drops off if it's on your To Watch list.
  const item = e => ({ kind: "hidden", type: e.type === "TV" ? "TV" : "Movie", title: e.title, year: e.year, tmdb: e.tmdb, poster: e.poster });
  // Quick first check by title, then the full match (so an import of thousands stays fast)
  const loggedM = new Set(movies.map(m => normTitle(m.title))), loggedS = new Set(seasons.map(x => normTitle(x.title)));
  const loggedIds = new Set([...movies, ...seasons].map(x => x.imdb).filter(Boolean));
  out.seen = out.seen.filter(e => {
    const it = item(e), tv = it.type === "TV";
    if (!(tv ? loggedS : loggedM).has(normTitle(e.title)) && !(e.imdb && loggedIds.has(e.imdb))) return true;
    return !(tv ? seasons.some(x => sameShow(x, it)) : movies.some(m => sameMovie(m, it)));
  });
  out.dismissed = out.dismissed.filter(e => !towatch.some(t => sameTitle(t, item(e))));
  for (const k of ["seen", "dismissed"]) out[k].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  return out;
}
let hidTab = "seen", hidRows = [], hidSort = "recent";
$("#hid-sort").onchange = e => { hidSort = e.target.value; renderHidden(); };
function renderHiddenButtons() {
  $("#hid-btns").hidden = true;                       // Seen it / Not interested live in Overview now
  if (state.view === "overview") { renderUnrated(); renderHidSecs(); }
  return;
  const h = hiddenLists();
  $("#hid-btns").innerHTML = `<button class="btn ghost" type="button" data-hidopen="seen">👁 Seen it · ${fmt(h.seen.length)}</button>
    <button class="btn ghost" type="button" data-hidopen="dismissed">🚫 Not interested · ${fmt(h.dismissed.length)}</button>`;
  $("#hid-btns").querySelectorAll("[data-hidopen]").forEach(b => b.onclick = () => { hidTab = b.dataset.hidopen; $("#hidden").showModal(); renderHidden(); });
}
function renderHidden() {
  const h = hiddenLists(), rows = h[hidTab], d = $("#hidden");
  hidRows = rows.map(e => ({ kind: "hidden", type: e.type === "TV" ? "TV" : "Movie", title: e.title, year: e.year, tmdb: e.tmdb, poster: e.poster, date: e.date,
    rating: Number.isFinite(+e.rating) && +e.rating > 0 ? +e.rating : null }));
  const seenTab = hidTab === "seen";
  $("#hid-tools").hidden = !seenTab || !hidRows.length;
  if (seenTab) {
    $("#hid-sort").value = hidSort;
    const by = { unrated: (a, b) => (a.rating != null) - (b.rating != null), rating: (a, b) => (b.rating || 0) - (a.rating || 0), title: (a, b) => (a.title || "").localeCompare(b.title || "") }[hidSort];
    if (by) hidRows = hidRows.map((x, i) => [x, i]).sort((p, q) => by(p[0], q[0]) || p[1] - q[1]).map(p => p[0]);
    const rated = hidRows.filter(x => x.rating).length;
    $("#hid-rated").textContent = `${rated} of ${hidRows.length} rated · ratings here don't count toward any year`;
  }
  d.querySelectorAll("[data-hidtab]").forEach(b => { b.setAttribute("aria-selected", String(b.dataset.hidtab === hidTab)); b.querySelector("small").textContent = `· ${h[b.dataset.hidtab].length}`; });
  $("#hid-title").textContent = hidTab === "seen" ? "Seen it" : "Not interested";
  $("#hid-note").textContent = hidTab === "seen" ? "Titles you've already watched, hidden from Suggested and New this week. Log one to add it to your history."
    : "Titles you said you're not interested in, hidden from Suggested and New this week.";
  const editable = !!slug;
  $("#hid-body").innerHTML = hidRows.length ? hidRows.map((x, n) => `<div class="go-row">
      <button class="pbtn" type="button" data-hidopen-detail="${n}" tabindex="-1" aria-hidden="true">${posterOk(x.poster) ? `<img src="${esc(wallImg(x.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>
      <div class="go-main"><button class="tlink" type="button" data-hidopen-detail="${n}">${esc(x.title || "Untitled")}</button>
        <small>${[x.year, x.type === "TV" ? "TV" : "Movie", x.date ? `marked ${fmtDate(parseISO(x.date), parseISO(x.date).getFullYear() !== new Date().getFullYear())}` : ""].filter(Boolean).map(esc).join(" · ")}</small></div>
      ${seenTab ? `<div class="hs-rate">${editable ? `<span class="hs-stars" role="slider" tabindex="0" aria-label="Your rating for ${esc(x.title)}" aria-valuemin="0" aria-valuemax="10" aria-valuenow="${x.rating || 0}" data-hsr="${n}" title="Click to rate: left half of a star for ½"><i style="width:${(x.rating || 0) * 10}%"></i></span>`
          : x.rating ? starsHTML(x.rating) : ""}
        <small class="hs-val">${x.rating ? `${x.rating}/10` : "no rating"}</small>${editable && x.rating ? `<button class="lnk" type="button" data-hsclear="${n}" aria-label="Clear rating">×</button>` : ""}</div>` : ""}
      ${editable ? `<div class="go-acts">${hidTab === "seen" ? `<button class="btn ghost" type="button" data-hidlog="${n}" title="Add it to your watch log, with a rating">Log it</button>`
        : `<button class="btn ghost" type="button" data-hidtw="${n}">+ To Watch</button>`}
        <button class="btn ghost" type="button" data-hidundo="${n}" title="Let it be suggested again">Undo</button></div>` : ""}
    </div>`).join("")
    : `<div class="go-empty">${hidTab === "seen" ? "Nothing here yet. Tap <b>Seen it</b> on a suggestion you've already watched and it shows up here." : "Nothing here yet. Titles you mark <b>Not interested</b> show up here."}</div>`;
  const body = $("#hid-body");
  // Rate a Seen it title: click the stars (left half of a star for ½). Saves right away; × clears it.
  const setRating = async (x, r) => {
    if (!getToken()) { d.close(); openDlg(addForm); return; }
    const p = hidPending(), before = JSON.stringify(p);
    p.rate = (p.rate || []).filter(e => e.tmdb !== String(x.tmdb)); p.rate.push({ tmdb: String(x.tmdb), r: r || 0, t: Date.now() }); saveHidPending(p);
    renderHidden(); renderUnrated(); renderHidSecs();
    try { await submitIssue(`Rate seen: ${x.title}`, null, [["Title", x.title], ["TMDB ID", String(x.tmdb)], ["Type", x.type], ["Rating", r ? String(r) : ""]], r ? `${x.title} · ${starsText(r)}` : `${x.title} (rating cleared)`); }
    catch (ex) { try { saveHidPending(JSON.parse(before)); } catch {} renderHidden(); alertBox(`Couldn't rate ${esc(x.title)}: ${esc(ex.message)}`); }
  };
  body.querySelectorAll("[data-hsr]").forEach(st => {
    const x = hidRows[+st.dataset.hsr], fill = st.querySelector("i");
    const at = e => { const r = st.getBoundingClientRect(), px = Math.min(Math.max(e.clientX - r.left, 0), r.width - 1); return Math.min(10, Math.max(1, Math.ceil(px / r.width * 10))); };
    st.onmousemove = e => { fill.style.width = `${at(e) * 10}%`; };
    st.onmouseleave = () => { fill.style.width = `${(x.rating || 0) * 10}%`; };
    st.onclick = e => { const v = at(e); if (v !== x.rating) setRating(x, v); };
    st.onkeydown = e => {
      const cur = Math.round(x.rating || 0);
      if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); setRating(x, Math.min(10, cur + 1)); }
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); if (cur > 1) setRating(x, cur - 1); }
    };
  });
  body.querySelectorAll("[data-hsclear]").forEach(b => b.onclick = () => setRating(hidRows[+b.dataset.hsclear], null));
  body.querySelectorAll("[data-hidopen-detail]").forEach(b => b.onclick = () => { const x = hidRows[+b.dataset.hidopenDetail]; openDetail({ ...x, kind: "listitem" }); });
  body.querySelectorAll("[data-hidlog]").forEach(b => b.onclick = () => { d.close(); openWatched(hidRows[+b.dataset.hidlog]); });
  body.querySelectorAll("[data-hidtw]").forEach(b => b.onclick = async () => {
    if (!getToken()) { d.close(); openDlg(addForm); return; }
    b.disabled = true;
    try { await addToWatchQuick(hidRows[+b.dataset.hidtw]); b.textContent = "Added ✓"; } catch (ex) { b.disabled = false; alertBox(esc(ex.message)); }
  });
  body.querySelectorAll("[data-hidundo]").forEach(b => b.onclick = async () => {
    const x = hidRows[+b.dataset.hidundo];
    if (!getToken()) { d.close(); openDlg(addForm); return; }
    b.disabled = true;
    try {
      await submitIssue(`Unhide suggestion: ${x.title}`, null, [["Title", x.title], ["TMDB ID", String(x.tmdb)]], `${x.title} (can be suggested again)`);
      const p = hidPending();
      p.add = p.add.filter(a => a.tmdb !== String(x.tmdb)); p.undo.push({ tmdb: String(x.tmdb), t: Date.now() });
      saveHidPending(p);
      renderHidden(); renderHiddenButtons();
    } catch (ex) { b.disabled = false; alertBox(`Couldn't undo ${esc(x.title)}: ${esc(ex.message)}`); }
  });
}
{
  const d = $("#hidden");
  d.querySelectorAll("[data-hidtab]").forEach(b => b.onclick = () => { hidTab = b.dataset.hidtab; renderHidden(); });
  d.querySelector("[data-close]").onclick = () => d.close();
  d.addEventListener("click", e => { if (e.target === d) d.close(); });
}

// Seasons seen on a To Watch show: for seasons you watched some time ago (no date, nothing logged). Saved on the
// To Watch row ("Seen Seasons"); the list shows "S1 seen of 3" and the show stays on To Watch for the rest.
function twSeasonsHTML(t, d) {
  const ss = new Set(t.seenSeasons || []), sk = new Set(t.skipSeasons || []), of = +d.seasons || 0, n = Math.max(of, ...ss, ...sk, 1) + (of ? 0 : 1);
  return `<div class="dt-seasons tw-ss"><span class="tiny">Seasons</span>${Array.from({ length: n }, (_, k) => k + 1).map(k => ssChip(k, ss, sk, "data-twss")).join("")}
    <span class="tiny">tap: seen ✓ → skipped → clear · no date needed</span></div>`;
}
const twSeenLabel = i => i.type === "TV" && i.seenSeasons && i.seenSeasons.length ? `S${ssRange(i.seenSeasons)} seen${+detailOf(i).seasons ? ` of ${+detailOf(i).seasons}` : ""}${i.skipSeasons && i.skipSeasons.length ? ` · skipped S${ssRange(i.skipSeasons)}` : ""}` : "";
async function saveTwSeasons(i, list, skip = i.skipSeasons || []) {
  if (!getToken()) { openDlg(addForm); return; }
  const before = i.seenSeasons || [], beforeSk = i.skipSeasons || [];
  i.seenSeasons = list; i.skipSeasons = skip;
  if (detailDlg.open && lastDetail) openDetail(lastDetail);
  renderToWatch();
  try {
    await submitIssue(`Edit to watch: ${i.title}`, null,
      [["Title", i.title], ["Type", i.type], ["Year", i.year], ["Notes", i.notes], ["IMDb Link", /^tt\d+$/.test(i.imdb) ? i.imdb : ""],
       ["Priority", i.next ? "Next up" : "none"], ["Seen Seasons", [...list, ...skip.map(k => "x" + k)].join(",")], ["Row", String(i.row)], ["Original", JSON.stringify(i.orig)]],
      (list.length ? `${i.title}: seen S${ssRange(list)}` : `${i.title}: seasons cleared`) + (skip.length ? ` · skipped S${ssRange(skip)}` : ""));
  } catch (ex) {
    i.seenSeasons = before; i.skipSeasons = beforeSk; if (detailDlg.open && lastDetail) openDetail(lastDetail); renderToWatch();
    alertBox(`Couldn't save the seasons for ${esc(i.title)}: ${esc(ex.message)}`);
  }
}
// Star = Next up. Saved like any edit; the star flips right away so it feels instant.
async function toggleNext(i, btn) {
  if (!getToken()) { openDlg(addForm); return; }
  const want = !i.next;
  btn.disabled = true; btn.textContent = want ? "★" : "☆"; btn.classList.toggle("on", want);
  try {
    await submitIssue(`Edit to watch: ${i.title}`, null,
      [["Title", i.title], ["Type", i.type], ["Year", i.year], ["Notes", i.notes], ["IMDb Link", /^tt\d+$/.test(i.imdb) ? i.imdb : ""],
       ["Priority", want ? "Next up" : "none"], ["Row", String(i.row)], ["Original", JSON.stringify(i.orig)]],
      `${i.title} ${want ? "as Next up" : "(no longer Next up)"}`, { undo: true });
  } catch (ex) {
    btn.textContent = i.next ? "★" : "☆"; btn.classList.toggle("on", i.next);
    alertBox(`Couldn't update ${esc(i.title)}: ${esc(ex.message)}`);
  } finally { btn.disabled = false; }
}
// Trailer plays in a pop-up over the page; falls back to opening YouTube if the link isn't a YouTube video.
// Theater mode: while a trailer plays the page goes dark and a few of your posters drift slowly behind it.
const rentalOn = () => { try { return localStorage.getItem("watchlog-rental") === "1"; } catch { return false; } };
document.body.classList.toggle("rental-case", rentalOn()); $("#set-rental").checked = rentalOn();
$("#set-rental").onchange = e => { try { localStorage.setItem("watchlog-rental", e.target.checked ? "1" : "0"); } catch {} document.body.classList.toggle("rental-case", e.target.checked); };
function theaterOn() {
  if (reduceMotion() || $("#theater-bg")) return;
  const bg = document.createElement("div"); bg.id = "theater-bg"; bg.setAttribute("aria-hidden", "true");
  const ps = [...new Set([...movies, ...seasons].map(i => i.poster).filter(posterOk))].slice(0, 16);
  bg.innerHTML = `<div class="th-strip">${[...ps, ...ps].map(src => `<img src="${esc(src)}" alt="" decoding="async" referrerpolicy="no-referrer">`).join("")}</div>`;
  document.body.append(bg); document.body.classList.add("theater");
  requestAnimationFrame(() => bg.classList.add("on"));
  $("#trailer").addEventListener("close", theaterOff, { once: true });
}
function theaterOff() {
  const bg = $("#theater-bg"); document.body.classList.remove("theater"); if (!bg) return;
  bg.classList.remove("on"); setTimeout(() => bg.remove(), 900);
}
function playTrailer(url, title, o = {}) {
  const m = String(url).match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/);
  if (!m) return false;
  const d = $("#trailer"), f = $("#tr-iframe");
  f.src = `https://www.youtube-nocookie.com/embed/${m[1]}?autoplay=1&playsinline=1&rel=0&modestbranding=1`;
  f.title = `Trailer: ${title || ""}`; $("#tr-yt").href = url;
  d.showModal(); theaterOn(); return true;
}
{
  const d = $("#trailer");
  d.querySelector("[data-trclose]").onclick = () => d.close();
  d.addEventListener("click", e => { if (e.target === d) d.close(); });
  d.addEventListener("close", () => { $("#tr-iframe").src = "about:blank"; });  // stops playback
}
// ---------- Easter egg: ↑↑↓↓←→←→BA flips the site into 8-bit mode (again, or a reload, to go back) ----------
{
  const code = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"];
  let pos = 0, mo = null;
  const small = img => { const u = img.getAttribute("src") || ""; if (/image\.tmdb\.org\/t\/p\/w(?!92\/)\d+\//.test(u)) img.src = u.replace(/\/t\/p\/w\d+\//, "/t/p/w92/"); };
  const on = () => {
    if (!document.getElementById("b8-fonts")) document.head.insertAdjacentHTML("beforeend", `<link id="b8-fonts" rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Press+Start+2P&family=VT323&display=swap">`);
    if (!document.getElementById("px8-svg")) document.body.insertAdjacentHTML("beforeend", `<svg id="px8-svg" width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="px8" x="0" y="0">
      <feFlood x="2" y="2" height="1" width="1"/><feComposite width="6" height="6"/><feTile result="a"/><feComposite in="SourceGraphic" in2="a" operator="in"/><feMorphology operator="dilate" radius="3"/></filter></svg>`);
    document.body.classList.add("bit8");
    document.querySelectorAll("img").forEach(small);
    mo = new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType !== 1) return; if (n.tagName === "IMG") small(n); else n.querySelectorAll && n.querySelectorAll("img").forEach(small); })));
    mo.observe(document.body, { childList: true, subtree: true });
    const hud = document.createElement("div"); hud.className = "bit8-hud"; hud.id = "bit8-hud"; hud.textContent = `PLAYER 1 · LOGS ${movies.length + seasons.length}`; document.body.append(hud);
  };
  const off = () => { document.body.classList.remove("bit8"); if (mo) mo.disconnect(); mo = null; const h = $("#bit8-hud"); if (h) h.remove(); };
  document.addEventListener("keydown", e => {
    if (e.target.closest && e.target.closest("input, textarea, select, [contenteditable]")) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    pos = k === code[pos] ? pos + 1 : k === code[0] ? 1 : 0;
    if (pos < code.length) return;
    pos = 0;
    const fl = document.createElement("div"); fl.className = "bit8-flash"; document.body.append(fl); setTimeout(() => fl.remove(), 600);
    document.body.classList.contains("bit8") ? off() : on();
  });
}
function alertBox(html, ok) {
  if (!ok && /\bUndone$/.test(html)) return;           // the person pressed Undo: nothing went wrong
  const box = document.createElement("div"); box.className = "act " + (ok ? "ok" : "err");
  box.innerHTML = `<div class="txt">${html}</div><button class="x" type="button" aria-label="Dismiss">×</button>`;
  box.querySelector(".x").onclick = () => box.remove(); $("#activity").prepend(box);
  if (ok) autoHide(box);
}
// Two or more notices at once fold into one bar at the bottom: "Saving 7 changes… · 2 saved", with Show to open the list.
// Errors never fold, so they can't be missed.
{
  const feed = $("#activity"), sum = $("#act-sum"), more = $("#act-more");
  const update = () => {
    const boxes = [...feed.querySelectorAll(":scope > .act")].filter(b => !b.classList.contains("fading"));
    const quiet = boxes.filter(b => !b.classList.contains("err") && !b.classList.contains("hold"));
    const saving = quiet.filter(b => !b.classList.contains("ok")).length, saved = quiet.length - saving;
    const fold = quiet.length > 1;
    boxes.forEach(b => { const f = fold && quiet.includes(b); if (b.classList.contains("folded") !== f) b.classList.toggle("folded", f); });
    sum.hidden = !fold;
    if (!fold) { if (feed.classList.contains("open")) feed.classList.remove("open"); more.textContent = "Show"; return; }   // (an unchanged class still counts as a change: no loop)
    const n = k => `${k} change${k === 1 ? "" : "s"}`;
    sum.className = "act act-sum" + (saving ? "" : " ok");
    sum.querySelector(".txt").innerHTML = saving
      ? `Saving <b>${n(saving)}</b>… <span class="dim">about a minute${saved ? ` · ${saved} saved` : ""}</span>`
      : `✅ <b>${n(saved)} saved</b>`;
  };
  new MutationObserver(update).observe(feed, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  more.onclick = () => { const o = feed.classList.toggle("open"); more.textContent = o ? "Hide" : "Show"; };
  sum.querySelector(".x").onclick = () => { feed.querySelectorAll(":scope > .act:not(.err):not(.hold)").forEach(b => b.remove()); };
}
// Success messages clear themselves after 10 seconds (the timer pauses while the pointer is on one).
// Errors stay until dismissed so they aren't missed.
function autoHide(box, ms = 10000) {
  let t;
  const start = () => { clearTimeout(t); t = setTimeout(() => { box.classList.add("fading"); setTimeout(() => box.remove(), 400); }, ms); };
  box.addEventListener("mouseenter", () => clearTimeout(t));
  box.addEventListener("mouseleave", start);
  start();
}

function renderYears() {
  const years = new Set([new Date().getFullYear(), state.year]);
  for (const i of [...movies, ...seasons]) if (i.countYear) years.add(i.countYear);
  $("#year").innerHTML = [...years].sort((a, b) => b - a).map(y => `<option${y === state.year ? " selected" : ""}>${y}</option>`).join("");
}


function progressBar(i) {
  const p = i.kind === "season" ? seasonProgress(i) : null;
  if (!p) return "";
  const pct = p.of ? Math.min(100, p.played / p.of * 100) : 0;
  const ago = p.date ? (n => n === 0 ? "today" : n === -1 ? "yesterday" : fmtDate(parseISO(p.date)))(daysUntil(parseISO(p.date))) : "";
  return `<div class="eprog" title="From Jellyfin${p.last ? `: last watched episode ${p.last}` : ""}${ago ? `, ${ago}` : ""}">
    ${p.of ? `<div class="eprog-bar"><span style="width:${pct.toFixed(1)}%"></span></div>` : ""}
    <small>${p.of ? `${p.played} of ${p.of} episodes` : `${plural(p.played, "episode")} watched`}${p.last && p.last !== p.played ? ` · up to E${p.last}` : ""}${ago ? ` · ${ago}` : ""}</small></div>`;
}
function watchingRows(list) {
  const today = parseISO(todayISO());
  const since = d => d ? `started ${fmtDate(d, d.getFullYear() !== today.getFullYear())} · day ${daysBetween(d, today)}` : "started";
  return `<div class="wrows">${list.map(i => `<div class="wrow">
      <button class="pbtn" type="button" ${openAttrs(i)} tabindex="-1" aria-hidden="true">${posterOk(i.poster) ? `<img class="thumb" src="${esc(i.poster)}" alt="" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>
      <div class="meta"><div class="t"><button class="tlink" type="button" ${openAttrs(i)}>${esc(i.title)}</button></div>
        <div class="s">${i.kind === "movie" ? `Movie${i.year ? ` (${i.year})` : ""}` : `Season ${i.season}`} · ${since(i.start)}</div>${progressBar(i)}</div>
      ${slug ? (i.kind === "movie"
        ? `<div class="acts"><button class="btn ghost" type="button" data-mfinish="${i.row}">Finish</button>
            <button class="btn ghost" type="button" data-mstop="${i.row}">Stop</button></div>`
        : `<div class="acts"><button class="btn ghost" type="button" data-finish="${esc(i.title)}" data-season="${i.season}">Finish</button>
            <button class="btn ghost" type="button" data-drop="${esc(i.title)}" data-season="${i.season}">Drop</button></div>
          <button class="edit-btn" type="button" data-row="${i.row}" aria-label="Edit ${esc(i.title)} season ${i.season}" title="Edit or delete">✎</button>`) : ""}
    </div>`).join("")}</div>`;
}
// "Worth finishing?" on Continue watching season cards: what's left (episodes, time, not out yet) and whether the rest
// of the season rates better or worse than what you've seen, from TMDB episode ratings (data/episodes.json, updated
// daily for seasons you're Watching).
let epData = {}, epState = "";
function loadEpisodes() {
  if (epState) return; epState = "loading";
  fetchText("data/episodes.json").then(t => { try { epData = JSON.parse(t || "{}") || {}; } catch { epData = {}; } })
    .catch(() => {}).finally(() => { epState = "done"; if (stillOpen) renderWatchingMovies(); });
}
function worthHTML(i, p) {
  const e = (epData[`${i.imdb}:${i.season}`] || {}).e; if (!e || !e.length) return "";
  const today = todayISO(), seen = Math.min(e.length, p ? (p.last || p.played || 0) : 0);
  const rest = e.slice(seen), aired = rest.filter(x => x[2] && x[2] <= today), unaired = rest.length - aired.length;
  if (!rest.length) return "";
  const rt = detailOf(i).ep_runtime || 0, mins = aired.reduce((a, x) => a + (x[1] || rt), 0);
  const rated = x => x[0] > 0 && (x[3] || 0) >= 3, avg = l => { const r = l.filter(rated); return r.length ? r.reduce((a, x) => a + x[0], 0) / r.length : 0; };
  const aSeen = avg(e.slice(0, seen)), aRest = avg(rest), vals = e.filter(rated).map(x => x[0]);
  const lo = vals.length ? Math.min(...vals) : 0, hi = vals.length ? Math.max(...vals) : 10;
  const bars = e.map((x, n) => { const h = rated(x) ? 30 + (hi > lo ? (x[0] - lo) / (hi - lo) : .5) * 70 : 12;
    return `<span class="wf-b${n < seen ? " seen" : ""}${x[2] && x[2] > today ? " soon" : ""}" style="height:${h.toFixed(0)}%" title="E${n + 1}${rated(x) ? ` · ${x[0].toFixed(1)}` : ""}${x[2] ? ` · ${fmtDate(parseISO(x[2]))}` : ""}"></span>`; }).join("");
  let verdict = "";
  if (aSeen && aRest) { const d = aRest - aSeen;
    verdict = d >= .2 ? `<span class="wf-v up">Gets better: the rest averages ${aRest.toFixed(1)} vs ${aSeen.toFixed(1)} so far</span>`
      : d <= -.2 ? `<span class="wf-v down">Dips a little: the rest averages ${aRest.toFixed(1)} vs ${aSeen.toFixed(1)} so far</span>`
      : `<span class="wf-v">Holds steady: about ${aRest.toFixed(1)} the rest of the way</span>`; }
  else if (aRest) verdict = `<span class="wf-v">The season averages ${aRest.toFixed(1)} on TMDB</span>`;
  const last = p && p.date ? parseISO(p.date) : i.start, stalled = last && (Date.now() - last) / 864e5 > 14;
  // Without episode progress (only Jellyfin reports it) this is the whole season, not what's left.
  const left = [aired.length ? `${plural(aired.length, "episode")}${p ? " left" : ""}` : "", mins ? `about ${titleMinsText(mins)}` : "", unaired ? `${unaired} not out yet` : ""].filter(Boolean).join(" · ");
  return `<div class="wf"><span class="wf-h">${stalled ? "Worth finishing?" : p ? "Rest of the season" : "This season"}</span><span>${esc(left)}</span><div class="wf-bars" aria-hidden="true">${bars}</div>${verdict}</div>`;
}
const titleMinsText = m => m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`;
// Continue watching: wide backdrop cards with where you are (Jellyfin shows get episode progress from your Mac).
function watchingCards(list) {
  if (list.some(i => i.kind === "season")) loadEpisodes();
  const today = parseISO(todayISO());
  return `<div class="cw-grid">${list.map(i => {
    const d = detailOf(i), bd = d.backdrop || (posterOk(i.poster) ? i.poster : "");
    const p = i.kind === "season" ? seasonProgress(i) : null, pct = p && p.of ? Math.min(100, p.played / p.of * 100) : 0;
    const next = p && p.last ? `E${p.last + 1} next` : "";
    const since = i.start ? `started ${fmtDate(i.start, i.start.getFullYear() !== today.getFullYear())}` : "";
    const line = i.kind === "movie" ? [`Movie${i.year ? ` (${i.year})` : ""}`, since]
      : [`Season ${i.season}`, next, p && p.of ? `${p.played} of ${p.of}` : p ? plural(p.played, "episode") : since];
    return `<div class="cw-card">
      <button class="cw-bd" type="button" ${openAttrs(i)} style="background-image:${bd ? `url('${esc(bd).replace(/'/g, "%27")}')` : "none"}">
        ${i.kind === "season" ? `<span class="cw-s">S${i.season}</span>` : ""}<b>${esc(i.title)}</b></button>
      <div class="cw-meta"><span>${line.filter(Boolean).map(esc).join(" · ")}</span>
        ${p && p.of ? `<div class="cw-bar" title="${esc(`${p.played} of ${p.of} episodes`)}"><span style="width:${pct.toFixed(1)}%"></span></div>` : ""}
        ${i.kind === "season" ? worthHTML(i, p) : ""}
        ${slug ? `<div class="cw-acts">${i.kind === "movie"
          ? `<button class="btn ghost" type="button" data-mfinish="${i.row}">Finish</button><button class="btn ghost" type="button" data-mstop="${i.row}">Stop</button>`
          : `<button class="btn ghost" type="button" data-finish="${esc(i.title)}" data-season="${i.season}">Finish</button><button class="btn ghost" type="button" data-drop="${esc(i.title)}" data-season="${i.season}">Drop</button>
             <button class="edit-btn" type="button" data-row="${i.row}" aria-label="Edit ${esc(i.title)} season ${i.season}" title="Edit or delete">✎</button>`}</div>` : ""}</div>
    </div>`; }).join("")}</div>`;
}
function wireWatching(el) {
  el.querySelectorAll("[data-finish]").forEach(b => b.onclick = () => openFinish(b.dataset.finish, +b.dataset.season, "Finished"));
  el.querySelectorAll("[data-drop]").forEach(b => b.onclick = () => openFinish(b.dataset.drop, +b.dataset.season, "Dropped"));
  el.querySelectorAll("[data-mfinish]").forEach(b => b.onclick = () => openFinishMovie(movieByRow(+b.dataset.mfinish), "Finished"));
  el.querySelectorAll("[data-mstop]").forEach(b => b.onclick = () => openFinishMovie(movieByRow(+b.dataset.mstop), "Dropped"));
  el.querySelectorAll(".edit-btn[data-row]").forEach(b => b.onclick = () => openEdit(seasons[+b.dataset.row]));
}
function renderWatching() {
  const el = $("#watching");
  const list = [...moviesWatching, ...seasons.filter(i => i.state === "Watching")].sort((a, b) => (a.start || 0) - (b.start || 0));
  el.hidden = !list.length;
  if (el.hidden) return;
  const nm = list.filter(i => i.kind === "movie").length, nt = list.length - nm;
  const sum = [nm ? plural(nm, "movie") : "", nt ? plural(nt, "TV show") : ""].filter(Boolean).join(" · ");
  el.innerHTML = `<div class="w-head"><button class="still-toggle" type="button" aria-expanded="${nowOpen}" aria-controls="now-body">
      <h2>Watching now</h2><span class="still-sum">${sum}</span><span class="chev" aria-hidden="true">▸</span></button>
      ${nowOpen ? `<span class="note">Finish a movie or season when you're done; it counts toward the day you finish it.</span>` : ""}</div>`
    + (nowOpen ? `<div id="now-body">${watchingRows(list)}</div>` : "");
  el.classList.toggle("collapsed", !nowOpen);
  el.querySelector(".still-toggle").onclick = () => { nowOpen = !nowOpen; renderWatching(); };
  if (nowOpen) wireWatching(el);
}
let nowOpen = false;     // collapsed every time the page loads
// "Still watching" at the top of the All, Movies and TV tabs: what you've started and not finished.
// On All there are Movies / TV Shows tabs; the Movies and TV tabs show just their own kind.
let stillTab = "", stillOpen = false;     // Continue watching starts folded on every load; click to open it
function renderWatchingMovies() {
  const el = $("#watching-movies");
  const lists = { movies: [...moviesWatching], tv: seasons.filter(i => i.state === "Watching") };
  Object.values(lists).forEach(l => l.sort((a, b) => (a.start || 0) - (b.start || 0)));
  const fixed = state.view === "movies" ? "movies" : state.view === "tv" ? "tv" : "";
  const pu = state.view === "tv" ? pickupShows() : [];
  if (fixed === "tv" && !lists.tv.length && !pu.length && slug && towatch.some(t => isTVItem(t))) {   // nothing in progress: point at To Watch shows
    el.hidden = false;
    el.innerHTML = `<div class="es es-row"><span class="es-ic" aria-hidden="true">📺</span><div><b>Not watching a show right now</b><p>Start one from your To Watch list and it shows up here with your progress.</p></div>
      <div class="es-btns"><button class="btn ghost" type="button" data-es="goview-towatch">Pick a show</button></div></div>`;
    return;
  }
  if (!["all", "movies", "tv"].includes(state.view) || (fixed ? !lists[fixed].length && !pu.length : !lists.movies.length && !lists.tv.length)) { el.hidden = true; return; }
  let tab = fixed || stillTab || (lists.movies.length ? "movies" : "tv");
  if (!fixed && !lists[tab].length) tab = tab === "movies" ? "tv" : "movies";   // nothing on this side: show the other
  el.hidden = false;
  const n = k => lists[k].length;
  const parts = (fixed ? [fixed] : ["movies", "tv"]).filter(k => n(k))
    .map(k => k === "movies" ? plural(n(k), "movie") : plural(n(k), "TV show"));
  if (pu.length) parts.push(`${plural(pu.length, "show")} to pick up`);
  const head = `<button class="still-toggle" type="button" aria-expanded="${stillOpen}" aria-controls="still-body">
      <h2>Continue watching</h2><span class="still-sum">${parts.join(" · ")}</span><span class="chev" aria-hidden="true">▸</span></button>`;
  if (!stillOpen) {
    el.innerHTML = `<div class="w-head">${head}</div>`;
    el.querySelector(".still-toggle").onclick = () => { stillOpen = true; renderWatchingMovies(); };
    return;
  }
  el.innerHTML = `<div class="w-head">${head}
      ${fixed ? "" : `<div class="tabs mini" role="tablist" aria-label="Still watching">
        <button class="tab" role="tab" data-still="movies" aria-selected="${tab === "movies"}">Movies<span class="tab-n">${n("movies") || ""}</span></button>
        <button class="tab" role="tab" data-still="tv" aria-selected="${tab === "tv"}">TV Shows<span class="tab-n">${n("tv") || ""}</span></button></div>`}
      <span class="note">${tab === "movies" ? `Not counted until you finish ${n("movies") === 1 ? "it" : "them"}.` : "Seasons count toward the year you finish them."}</span></div>`
    + `<div id="still-body">${lists[tab].length ? watchingCards(lists[tab]) : pu.length ? "" : `<p class="tiny">No ${tab === "movies" ? "movies" : "TV shows"} in progress.</p>`}${tab === "tv" ? pickupHTML(pu) : ""}</div>`;
  wireWatching(el);
  if (tab === "tv") wirePickup(el, pu);
  el.querySelector(".still-toggle").onclick = () => { stillOpen = false; renderWatchingMovies(); };
  el.querySelectorAll("[data-still]").forEach(b => b.onclick = () => { stillTab = b.dataset.still; renderWatchingMovies(); });
}

let chartPick = null;     // the bar whose titles are listed under its chart
function toggleFilter(dim, value, label) {
  const scope = curScope(), f = filters[scope], cur = f.get(dim);
  if (cur && cur.value === value) { f.delete(dim); render(); return; }   // clicking the selected bar clears it
  f.set(dim, { value, label });
  state.view = scope; $("#search").value = "";
  render();
  $("#listcard").scrollIntoView({ behavior: "smooth", block: "start" });
}

// Ratings as a column chart, lowest to highest (half-star steps), like Letterboxd's ratings spread.
function ratingHist(entries, total, word, isSel, sel) {
  const byV = new Map(entries.filter(e => e.value != null).map((e, i) => [e.value, { e, i: entries.indexOf(e) }]));
  const vals = [...byV.keys()];
  if (!vals.length) return "";
  const lo = Math.min(...vals), hi = Math.max(...vals), max = Math.max(1, ...vals.map(v => byV.get(v).e.count)), H = 120;
  const cols = [];
  for (let v = lo; v <= hi; v++) {
    const x = byV.get(v), c = x ? x.e.count : 0, stars = String(v / 2);
    cols.push(`<div class="rh-col${x && sel ? (isSel(x.e) ? " sel" : " dim") : ""}">
      <span class="rh-n">${c ? fmt(c) : ""}</span>
      ${x ? `<div class="bar-track rh-track" tabindex="0" role="button" aria-pressed="${isSel(x.e)}" data-i="${x.i}" aria-label="${esc(`${stars} stars: ${plural(c, word)}`)}"
        data-tip="<strong>${esc(stars)}★</strong><span>${plural(c, word)} · ${(total ? c / total * 100 : 0).toFixed(1)}%<br>${isSel(x.e) ? "Click to close" : "Click to see them"}</span>">`
        : `<div class="rh-track">`}<div class="rh-bar" style="height:${c ? Math.max(3, Math.round(c / max * H)) : 0}px"></div></div>
      <span class="rh-l">${stars}</span></div>`);
  }
  return `<div class="rhist">${cols.join("")}</div>`;
}
function renderPanel(el, { dim, title, note }, items) {
  const entries = entriesFor(dim, items), total = items.length;
  const max = Math.max(1, ...entries.map(e => e.count));
  // A clicked bar lists its titles right under this chart (click it again, or ✕, to close).
  const sel = chartPick && chartPick.scope === curScope() && chartPick.year === state.year && chartPick.dim === dim ? chartPick : null;
  const isSel = e => !!sel && sel.value === e.value;
  const word = curScope() === "movies" ? "movie" : curScope() === "tv" ? "season" : "title";
  const breakdown = e => {
    if (curScope() !== "all") return "";
    const m = items.filter(i => i.kind === "movie" && hasValue(DIMS[dim].get(i), e.value)).length;
    return e.count && dim !== "type" ? `<br>${plural(m, "movie")}, ${plural(e.count - m, "season")}` : "";
  };
  // How you rate each genre / decade / country / director / actor: your average, as stars, after the count.
  const AVG_DIMS = ["genre", "decade", "country", "director", "actor"];
  const avgOf = e => {
    if (!AVG_DIMS.includes(dim)) return null;
    const r = items.filter(i => Number.isFinite(i.rating) && hasValue(DIMS[dim].get(i), e.value)).map(i => i.rating);
    return r.length >= 2 ? r.reduce((t, x) => t + x, 0) / r.length : null;
  };
  const onHrs = e => Math.round(items.filter(i => onOf(i) === e.value).reduce((t, i) => t + (titleMins(i) || 0), 0) / 60);
  const bars = dim === "rating" ? ratingHist(entries, total, word, isSel, sel) : entries.map((e, i) => {
    const pct = total ? e.count / total * 100 : 0, avg = avgOf(e), hrs = dim === "on" ? onHrs(e) : 0;
    return `<div class="bar-row${sel ? (isSel(e) ? " sel" : " dim") : ""}">
      <div class="bar-label">${esc(e.label)}</div>
      <div class="bar-track" tabindex="0" role="button" aria-pressed="${isSel(e)}" data-i="${i}"
           aria-label="${esc(`${e.label}: ${plural(e.count, word)}. ${isSel(e) ? "Shown below, click to close" : "Click to see them"}`)}"
           data-tip="<strong>${esc(esc(e.label))}</strong><span>${plural(e.count, word)} · ${pct.toFixed(1)}%${breakdown(e)}${hrs ? `<br>about ${hrs} hours` : ""}<br>${isSel(e) ? "Click to close" : "Click to see them"}</span>">
        <div class="bar${e.count ? "" : " zero"}${dim === "on" && e.value === "Theater" ? " thr" : ""}" style="width:${(e.count / max * 85).toFixed(2)}%"></div>
        <span class="bar-val">${fmt(e.count)}${avg != null ? ` <span class="bar-avg" title="Your average rating">${(avg / 2).toFixed(1)}★</span>` : ""}</span>
      </div></div>`;
  }).join("");
  let picked = "";
  if (sel) {
    const hits = items.filter(i => hasValue(DIMS[dim].get(i), sel.value))
      .sort((a, b) => (b.date || 0) - (a.date || 0) || a.title.localeCompare(b.title));
    const tile = i => `<button class="pick-tile" type="button" ${openAttrs(i)} title="${esc(i.title)}${i.kind === "season" ? ` · Season ${i.season}` : ""}">
        ${posterOk(i.poster) ? `<img src="${esc(wallImg(i.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'wph'}))">` : `<span class="wph">${esc(i.title)}</span>`}
        <span class="pick-t">${esc(i.title)}${i.kind === "season" ? ` <small>S${i.season}</small>` : ""}</span>
        ${Number.isFinite(i.rating) ? `<span class="pick-r">${starsHTML(i.rating, "sm")}</span>` : ""}</button>`;
    picked = `<div class="pick-box" role="region" aria-label="${esc(sel.label)}">
      <div class="pick-head"><b>${esc(sel.label)}</b> <span class="note">· ${plural(hits.length, word)}</span>
        <span style="flex:1"></span>
        <button class="link" type="button" data-pick-list>Show in list</button>
        <button class="x" type="button" data-pick-close aria-label="Close">×</button></div>
      <div class="pick-grid">${hits.map(tile).join("")}</div></div>`;
  }
  const rated = dim === "rating" ? items.filter(i => Number.isFinite(i.rating)) : [];
  const nt = dim === "rating" && rated.length ? `Average ${(rated.reduce((t, i) => t + i.rating, 0) / rated.length / 2).toFixed(1)}★ · click a bar to see them`
    : AVG_DIMS.includes(dim) ? [note, "★ = your average"].filter(Boolean).join(" · ") : note;
  el.innerHTML = `<div class="card-head"><div><h2>${esc(title)}</h2>${nt ? `<p class="note">${esc(nt)}</p>` : ""}</div></div>
    <div class="bars${dim === "rating" ? " rh-wrap" : ""}" role="list">${bars}</div>${picked}`;
  const rerenderCharts = () => document.querySelectorAll("#panels .chart").forEach(c => c._panel && renderPanel(c, c._panel, c._items));
  const pick = n => {
    hideTip(); const e = entries[+n.dataset.i];
    chartPick = isSel(e) ? null : { scope: curScope(), year: state.year, dim, value: e.value, label: `${title}: ${e.label}` };
    rerenderCharts();
    const box = el.querySelector(".pick-box");
    if (box) box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };
  const pl = el.querySelector("[data-pick-list]");
  if (pl) pl.onclick = () => { const v = sel; chartPick = null; toggleFilter(dim, v.value, v.label.replace(/^[^:]+: /, "")); };
  const pc = el.querySelector("[data-pick-close]");
  if (pc) pc.onclick = () => { chartPick = null; rerenderCharts(); el.scrollIntoView({ behavior: "smooth", block: "nearest" }); };
  el.querySelectorAll(".bar-track").forEach(t => {
    t.addEventListener("click", () => pick(t));
    t.addEventListener("keydown", ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); pick(t); } });
  });
  el.querySelectorAll(".bar-track").forEach(t => {
    t.addEventListener("mouseenter", () => showTip(t, t.dataset.tip));
    t.addEventListener("focus", () => showTip(t, t.dataset.tip));
    t.addEventListener("mouseleave", hideTip); t.addEventListener("blur", hideTip);
  });
}

function renderList(view, all, items) {
  const ss = sortState[curScope()], q = $("#search").value.trim().toLowerCase();
  const pos = new Map(all.map((x, n) => [x, n + 1]));        // was all.indexOf per row: slow on big logs
  let rows = items.map(i => ({ ...i, order: pos.get(i) || 0 }))
    .filter(i => !q || view.search(i).join(" ").toLowerCase().includes(q))
    .filter(i => passFilters(curScope(), i));
  renderFilterUI("list", curScope(), items, rows.length);
  const col = view.cols.find(c => c.k === ss.key);
  if (col) rows.sort((a, b) => { const x = col.v(a), y = col.v(b); const r = typeof x === "number" ? x - y : String(x).localeCompare(String(y)); return ss.asc ? r : -r; });
  // Default: most recently watched first (anything you're still watching on top). Movies logged without a date
  // come after the dated ones, newest-logged first.
  else rows.sort((a, b) => (b.state === "Watching") - (a.state === "Watching") || (b.date || 0) - (a.date || 0) || b.order - a.order);
  const t = $("#list-table");
  const editable = !!slug;
  // Movies and TV always show posters or the calendar now, so the (hidden) table is only built where it can show.
  const tableShown = !(curScope() === "movies" || curScope() === "tv");
  // Fixed column shares on wider screens, so the title column doesn't soak up all the spare width.
  const fixedCols = !narrow.matches && view.cols.every(c => c.w);
  t.classList.toggle("fixed-cols", fixedCols);
  t.innerHTML = !tableShown ? "" : (fixedCols ? `<colgroup>${view.cols.map(c => `<col style="width:${c.w}%">`).join("")}${editable ? `<col style="width:4%">` : ""}</colgroup>` : "")
    + `<thead><tr>${view.cols.map(c => `<th data-k="${c.k}" class="c-${c.k}${c.num ? " num" : ""}"${ss.key === c.k ? ` aria-sort="${ss.asc ? "ascending" : "descending"}"` : ""}>${c.h}</th>`).join("")}${editable ? `<th class="noclick"><span class="sr">Edit</span></th>` : ""}</tr></thead>
    <tbody>${rows.map(i => `<tr>${view.cols.map(c => `<td class="c-${c.k}${c.num ? " num" : ""}">${c.html(i)}</td>`).join("")}${editable
        ? `<td class="act-cell"><div class="tw-acts">${i.state === "Watching" ? `
          <button class="btn ghost" type="button" data-lfinish="${i.row}">Finish</button>
          <button class="btn ghost" type="button" data-ldrop="${i.row}">Drop</button>` : ""}
          <button class="edit-btn" type="button" data-kind="${i.kind}" data-row="${i.row}" aria-label="Edit ${esc(i.title)}${i.kind === "season" ? " season " + i.season : ""}" title="Edit or delete">✎</button></div></td>` : ""}</tr>`).join("") ||
      `<tr><td colspan="${view.cols.length + (editable ? 1 : 0)}" style="color:var(--text-secondary);padding:16px 8px">${emptyListText()}</td></tr>`}</tbody>`;
  t.querySelectorAll(".edit-btn").forEach(b => b.onclick = () => openEdit(b.dataset.kind === "movie" ? movieByRow(+b.dataset.row) : seasons[+b.dataset.row]));
  t.querySelectorAll("[data-who]").forEach(b => b.onclick = () => openPerson(b.dataset.who));
  t.querySelectorAll("[data-ctry]").forEach(b => b.onclick = () => openCountry(b.dataset.ctry));
  // Movies and TV can also be shown as a poster wall (same search, filters and sort as the list).
  // Movies and TV: Posters (the default) or Calendar; the list and shelf views were retired (All keeps the list).
  const scope = curScope(), canWall = scope === "movies" || scope === "tv", look = canWall ? (listLook()[scope] === "calendar" ? "calendar" : "posters") : "";
  const wall = look === "posters", lcal = look === "calendar";
  $("#lv-toggle").hidden = !canWall;
  $("#lv-dd").hidden = !canWall;
  if ($("#lv-toggle").parentElement.id !== "lv-slot") { $("#lv-slot").append($("#lv-toggle")); $("#pz-slot").append($("#pz-list")); }
  $("#lv-btn").textContent = `${wall ? "▦" : lcal ? "▤" : "☰"} ▾`;
  document.querySelector(".lv-pz-l").hidden = !wall;
  document.querySelectorAll("#lv-toggle [data-lv]").forEach(b => b.setAttribute("aria-selected", String((wall ? "posters" : lcal ? "calendar" : "list") === b.dataset.lv)));
  $("#listcard").classList.toggle("posters", wall);
  $("#pz-list").hidden = !wall;
  $("#listcard").classList.toggle("lcal", lcal);
  $("#list-cal").hidden = !lcal;
  if (lcal) renderListCal(rows, scope);
  const grid = $("#list-grid"); grid.hidden = !wall;
  if (wall) {
    const byDate = !ss.key || ss.key === "date" || ss.key === "start";
    let lastM = null;
    const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const mMemo = new Map();                       // worked out once per title per render (it's asked for 3-4 times each)
    const mOf = i => { let m = mMemo.get(i); if (m === undefined) { m = i.state === "Watching" ? "Watching now" : i.date ? MONTHS[i.date.getMonth()] + (i.date.getFullYear() !== state.year ? ` ${i.date.getFullYear()}` : "") : "No date"; mMemo.set(i, m); } return m; };
    // Month groups fold: only the newest month (the current one, in the current year) starts open; searching or
    // filtering opens them all. Your opening / folding is kept per tab and year until you reload.
    const counts = byDate ? countBy(rows, mOf) : new Map(), gk = `${curScope()}|${state.year}`;
    const firstM = rows.map(mOf).find(m => m !== "Watching now");
    if (!lgOpen.has(gk)) lgOpen.set(gk, new Set(["Watching now", firstM]));
    const openSet = lgOpen.get(gk), searching = !!q || [...(filters[curScope()] || [])].length > 0;
    const isOpen = m => !byDate || searching || openSet.has(m);
    const monthHead = i => {                       // "December" dividers while the wall is in date order
      if (!byDate) return "";
      const m = mOf(i);
      if (m === lastM) return ""; lastM = m;
      return `<button type="button" class="lg-month" data-lgm="${esc(m)}" aria-expanded="${isOpen(m)}"><span class="chev" aria-hidden="true">${isOpen(m) ? "▾" : "▸"}</span>${esc(m)} <small>· ${counts.get(m) || 0}</small></button>`;
    };
    const seenN = new Map(); movies.forEach(m => { const k = normTitle(m.title) + "|" + (m.year || ""); seenN.set(k, (seenN.get(k) || 0) + 1); });
    grid.innerHTML = rows.length ? rows.map(i => {
      const src = posterOk(i.poster) ? i.poster : "";
      const rwN = i.kind === "movie" ? (seenN.get(normTitle(i.title) + "|" + (i.year || "")) || 1) - 1 : 0;
      const when = i.state === "Watching" ? "watching" : i.date ? fmtDate(i.date) : "";
      if (!isOpen(mOf(i))) return monthHead(i);       // folded month: just its heading
      return monthHead(i) + `<div class="ltile">
        <div class="lt-card"><button class="pbtn" type="button" ${openAttrs(i)}>${src ? `<img src="${esc(wallImg(src))}" alt="${esc(i.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'wph',textContent:this.alt}))">` : `<span class="wph">${esc(i.title)}</span>`}${i.kind === "season" ? `<span class="pb-s" title="Season ${i.season}">S${i.season}</span>` : ""}${rwN > 0 ? `<span class="vhs-rw" title="Seen ${rwN + 1} times">Rewound ×${rwN}</span>` : ""}</button></div>
        ${i.state === "Watching" ? `<span class="lcheck watching" title="Watching now">▶</span>` : ""}
        <div class="sg-t"><button class="tlink" type="button" ${openAttrs(i)}>${esc(i.title)}</button>
          <small>${(() => { const st = starsHTML(i.rating), w = esc(when || (i.kind === "movie" ? i.year || "" : ""));
            return `<span class="lt-st" data-r="${Number.isFinite(i.rating) ? i.rating : ""}">${st}${st && w ? " · " : ""}</span>${i.date && i.state !== "Watching" ? `<span class="lt-wp">Watched </span>` : ""}${w}`; })()}</small></div></div>`;
    }).join("") : `<div class="sg-empty">${emptyListText()}</div>`;
  }
  t.querySelectorAll("[data-lfinish]").forEach(b => b.onclick = () => { const i = seasons[+b.dataset.lfinish]; openFinish(i.title, i.season, "Finished"); });
  t.querySelectorAll("[data-ldrop]").forEach(b => b.onclick = () => { const i = seasons[+b.dataset.ldrop]; openFinish(i.title, i.season, "Dropped"); });
  t.querySelectorAll("th[data-k]").forEach(th => th.onclick = () => {
    if (ss.key === th.dataset.k) ss.asc = !ss.asc; else { ss.key = th.dataset.k; ss.asc = ["title", "country", "status", "kind", "order"].includes(ss.key); }
    render();
  });

  const f = filters[curScope()], chips = $("#chips");
  chips.innerHTML = [...f].map(([d, x]) => `<button class="chip" type="button" data-d="${d}" aria-label="Remove ${esc(DIMS[d].name)} filter">${esc(DIMS[d].name)}: <b>${esc(x.label)}</b> <span aria-hidden="true">×</span></button>`).join("")
    + (f.size > 1 ? `<button class="link" type="button" data-clear>Clear all</button>` : "");
  chips.hidden = !f.size;
  chips.querySelectorAll(".chip").forEach(c => c.onclick = () => { f.delete(c.dataset.d); render(); });
  const ca = chips.querySelector("[data-clear]"); if (ca) ca.onclick = () => { f.clear(); render(); };

  $("#list-title").textContent = `${f.size ? "Matching " + view.title.toLowerCase() : view.title} · ${state.year}`;
  const unit = curScope() === "tv" ? "season" : curScope() === "movies" ? "movie" : "title";
  $("#list-note").textContent = (q || f.size) ? `${rows.length} of ${plural(all.length, unit)} shown` : plural(all.length, unit);
  $("#search").placeholder = `Search ${view.title.toLowerCase()}…`;
  renderWatchingMovies();
  // Phones hide the column headers, so sorting moves into a menu.
  const dateKeys = ["date", "start"], textKeys = ["title", "country", "status", "kind"];
  const opts = [["", "Newest watched"]];
  view.cols.filter(c => !["title", "kind", "order"].includes(c.k)).forEach(c => {
    const [hi, lo] = dateKeys.includes(c.k) ? ["newest", "oldest"] : textKeys.includes(c.k) ? ["A–Z", "Z–A"] : ["high → low", "low → high"];
    const firstAsc = textKeys.includes(c.k);
    opts.push([`${c.k}:${firstAsc ? 1 : 0}`, `${c.h}: ${hi}`], [`${c.k}:${firstAsc ? 0 : 1}`, `${c.h}: ${lo}`]);
  });
  opts.push(["title:1", "Title: A–Z"]);
  const cur = ss.key ? `${ss.key}:${ss.asc ? 1 : 0}` : "";
  $("#m-sort").innerHTML = opts.map(([v, l]) => `<option value="${v}"${v === cur ? " selected" : ""}>⇅ ${esc(l)}</option>`).join("");
}

// ---------- Controls ----------
document.querySelectorAll(".tab[data-view]").forEach(t => t.onclick = () => { if (t.dataset.view === "newweek" && state.view !== "newweek") { nwOpen.Movie = nwOpen.TV = null; }
  if (t.dataset.view === "suggested" && state.view !== "suggested") { sgOpen.Movie = sgOpen.TV = null; }
  state.view = t.dataset.view; $("#search").value = ""; if (twSel && state.view !== "towatch") twSel = null; if (msel) msel = null; render(); renderTwBulk(); renderPkBar(); });
document.querySelectorAll(".tab[data-scope]").forEach(t => t.onclick = () => { state.chartScope = t.dataset.scope; render(); });
$("#year").onchange = e => { state.year = +e.target.value; Object.values(filters).forEach(f => f.clear()); render(); };
$("#search").oninput = () => render();
$("#tw-sort").onchange = e => { const [k, a] = e.target.value.split(":"); twSort.key = k || ""; twSort.asc = a === "1"; renderToWatch(); };
const LOOK_KEY = "watchlog-list-look";
const listLook = () => { try { return JSON.parse(localStorage.getItem(LOOK_KEY) || "{}") || {}; } catch { return {}; } };
document.querySelectorAll("#lv-toggle [data-lv]").forEach(b => b.onclick = () => {
  const v = listLook(); v[curScope()] = b.dataset.lv;
  try { localStorage.setItem(LOOK_KEY, JSON.stringify(v)); } catch {}
  render();
});
$("#m-sort").onchange = e => { const ss = sortState[curScope()], [k, a] = e.target.value.split(":"); ss.key = k || undefined; ss.asc = a === "1"; render(); };

// ---------- Data ----------
// data/version.txt (written when the site is published) changes only when your data does. Data files are fetched
// as file?v=<version>: the browser reuses its copy until the data changes, and never gets a stale one after a save.
let dataVersion = "";
async function checkVersion() {
  try { const r = await fetch(`data/version.txt?t=${Date.now()}`, { cache: "no-store" }); dataVersion = r.ok ? (await r.text()).trim().slice(0, 64) : ""; }
  catch { dataVersion = ""; }
  return dataVersion;
}
async function fetchText(path) {
  const r = await fetch(dataVersion ? `${path}?v=${encodeURIComponent(dataVersion)}` : `${path}?t=${Date.now()}`, dataVersion ? {} : { cache: "no-store" });
  if (r.status === 404) return "";
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.text();
}
// One load at a time (saves finishing together share it).
let loading = null;
function loadData() {
  if (!loading) loading = loadDataNow().finally(() => { loading = null; });
  return loading;
}
// First visit: details.json and hidden.json (most of the startup download) arrive after the page is up; the page
// shows everything else first, then fills in genres, Seen it, Unrated… a moment later, without fetching anything twice.
let dataPartial = false, lateTexts = null;
async function loadDataNow() {
  let arr, late = null;
  if (lateTexts) { arr = lateTexts; lateTexts = null; }
  else {
  await checkVersion();
  const first = !lastText && !movies.length;
  if (first) late = Promise.all([fetchText("data/details.json").catch(() => ""), fetchText("data/hidden.json").catch(() => "")]);
  const want = (path, on) => on ? fetchText(path).catch(() => "") : Promise.resolve("");
  arr = await Promise.all([fetchText("data/movies.csv"), fetchText("data/tv.csv"),
    fetchText("data/towatch.csv").catch(() => ""), fetchText("data/settings.json").catch(() => ""),
    fetchText("data/suggestions.csv").catch(() => ""), want("data/details.json", !first), fetchText("data/jellyfin.json").catch(() => ""), fetchText("data/new-arrivals.csv").catch(() => ""),
    fetchText("data/new-seasons.json").catch(() => ""), fetchText("data/lists.json").catch(() => ""), fetchText("data/collections.json").catch(() => ""),
    fetchText("data/theaters.json").catch(() => ""), fetchText("data/likes.json").catch(() => ""), fetchText("data/leaving.json").catch(() => ""), want("data/hidden.json", !first), fetchText("data/jellyfin-plays.json").catch(() => ""),
    fetchText("data/awards.json").catch(() => ""), fetchText("data/rewatch.json").catch(() => ""), fetchText("data/top10.json").catch(() => ""), fetchText("data/rep-theaters.json").catch(() => "")]);
  dataPartial = !!late;
  if (late) {
    const base = arr;
    late.then(([d, h]) => {
      if (!dataPartial) return;                       // a full load happened meanwhile
      const a = base.slice(); a[5] = d; a[14] = h; lateTexts = a;
      (loading || Promise.resolve()).catch(() => {}).then(() => loadData()).catch(() => {});
    });
  }
  }
  const fromLate = arr !== undefined && !late && dataPartial;
  if (fromLate) dataPartial = false;
  const [mt, tt, wt, st, gt, dt, jt, at, nt, lt, ct, th, lk, lv, hd, jp, aw, rw, tp, rp] = arr;
  // Nothing new (a reload, or a check while a save is still running): keep the page exactly as it is.
  const text = [mt, tt, wt, st, gt, dt, jt, at, nt, lt, ct, th, lk, lv, hd, jp, aw, rw, tp, rp].join("\u0000");
  if (text === lastText && (movies.length || seasons.length)) return lastText;
  // New data: the extra files loaded on demand (details for Franchise/Awards/Leaving titles, "More like this",
  // Jellyfin posters, Milestones) may be newer too, so fetch them again the next time they're needed.
  if (lastText && !fromLate) { shardCache.clear(); simAsked.clear(); peopleOne = {}; epState = ""; extraState = ""; seenDState = ""; whereState = ""; simState = ""; simMore = {}; ppState = ""; milesState = ""; altPosters = null; }
  arrivals = table(at).map(get => ({
    kind: "arrival", title: get("title"), type: get("type") === "TV" ? "TV" : "Movie", year: get("year"), imdb: get("imdb id"), tmdb: get("tmdb id"),
    poster: get("poster"), streaming: [...new Set(get("services").split(";").map(x => canonService(x)).filter(Boolean))],
    newOn: [...new Set(get("new on").split(";").map(x => canonService(x)).filter(Boolean))], link: get("watch link"),
    runtime: parseInt(get("runtime"), 10) || null, tmdbRating: parseFloat(get("tmdb rating")), votes: parseInt(get("votes"), 10) || 0,
    popularity: parseFloat(get("popularity")) || 0, week: parseISO(get("week")), jf: get("jellyfin id"), because: [],
  })).map(x => ({ ...x, key: x.tmdb ? `${x.type}:${x.tmdb}` : `jf:${x.jf}` }));
  try { jellyfin = JSON.parse(jt || "{}") || {}; } catch { jellyfin = {}; }
  try { newSeasons = JSON.parse(nt || "{}") || {}; if (!newSeasons.shows) newSeasons.shows = {}; } catch { newSeasons = { shows: {} }; }
  try { const lj = JSON.parse(lt || "{}"); lists = mergeLists(Array.isArray(lj.lists) ? lj.lists : []); } catch { lists = mergeLists([]); }
  try { details = JSON.parse(dt || "{}") || {}; } catch { details = {}; }
  try { collectionsData = JSON.parse(ct || "{}") || {}; } catch { collectionsData = {}; }
  try { const tj = JSON.parse(th || "{}") || {}; theaterData = tj.movies || {}; theaterShows = tj.shows || {}; } catch { theaterData = {}; theaterShows = {}; }
  try { leavingData = JSON.parse(lv || "{}") || {}; } catch { leavingData = {}; }
  try { const j = JSON.parse(jp || "{}") || {}; jfPlays = j.plays || []; jfProgress = j.progress || []; } catch { jfPlays = []; jfProgress = []; }
  try { awardsData = JSON.parse(aw || "{}") || {}; } catch { awardsData = {}; }
  try { rewatchData = JSON.parse(rw || "{}") || {}; } catch { rewatchData = {}; }
  try { topData = JSON.parse(tp || "{}") || {}; } catch { topData = {}; }
  try { repData = JSON.parse(rp || "{}") || {}; } catch { repData = {}; }
  try { const hj = JSON.parse(hd || "{}") || {}; hiddenData = { seen: hj.seen || [], dismissed: hj.dismissed || [] }; } catch { hiddenData = { seen: [], dismissed: [] }; }
  leavingItems = (leavingData.leaving || []).map((x, n) => ({ kind: "leaving", row: n, title: x.title, type: x.type === "TV" ? "TV" : "Movie", year: x.year,
    imdb: x.imdb, tmdb: x.tmdb, poster: x.poster, streaming: [canonService(x.service)], service: canonService(x.service), link: x.link, date: parseISO(x.date), tmdbRating: x.rating }));
  arrivingSoon = (leavingData.arriving || []).map(x => ({ ...x, type: x.type === "TV" ? "TV" : "Movie", service: canonService(x.service) }));
  try { likesData = mergeLikes(JSON.parse(lk || "{}") || {}); } catch { likesData = mergeLikes({}); }
  suggestions = table(gt).map(get => ({
    kind: "suggest", title: get("title"), type: get("type") === "TV" ? "TV" : "Movie", year: get("year"), imdb: get("imdb id"), tmdb: get("tmdb id"),
    poster: get("poster"), streaming: [...new Set(get("streaming").split(";").map(x => canonService(x)).filter(Boolean))],
    link: get("watch link"), runtime: parseInt(get("runtime"), 10) || null,
    because: get("because").split(";").map(x => x.trim()).filter(Boolean), generated: parseISO(get("generated")),
  }));
  try { settings = JSON.parse(st || "{}"); if (!Array.isArray(settings.services)) settings.services = []; } catch { settings = { services: [] }; }
  try {   // a change you made that the saved settings now have: stop holding it locally
    const pa = localStorage.getItem("watchlog-accent-pending");
    if (pa !== null && (settings.accent || "") === pa) localStorage.removeItem("watchlog-accent-pending");
    const pp = JSON.parse(localStorage.getItem("watchlog-poster-pending") || "{}");
    for (const k of Object.keys(pp)) if (((settings.posters || {})[k] || "") === pp[k]) delete pp[k];
    localStorage.setItem("watchlog-poster-pending", JSON.stringify(pp));
  } catch {}
  lastText = text;
  const allMovies = toMovies(mt);
  movies = allMovies.filter(m => m.state !== "Watching");          // only finished movies count anywhere
  moviesWatching = allMovies.filter(m => m.state === "Watching");
  seasons = toSeasons(tt); towatch = toToWatch(wt); buildHistory();
  if (twSel) twSel = new Set();                                          // row numbers may have moved
  for (const k of [...twGone]) if (!towatch.some(i => twKey(i) === k)) twGone.delete(k);
  towatch.forEach(addJellyfin); suggestions.forEach(addJellyfin);
  $("#updated").textContent = `Refreshed ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  const uniq = a => [...new Set(a.filter(Boolean))].sort();
  $("#country-list").innerHTML = uniq([...movies, ...seasons].map(i => i.country)).map(c => `<option value="${esc(c)}">`).join("");
  $("#show-list").innerHTML = uniq(seasons.map(i => i.title)).map(c => `<option value="${esc(c)}">`).join("");
  applyAccent(settings.accent, true);
  applyPosterOverrides();
  render();
  setTimeout(loadLeavingPosters, 400);   // after the first paint
  return lastText;
}

// ---------- GitHub (saving) ----------
function repoSlug() {
  if (REPO_OVERRIDE) return REPO_OVERRIDE;
  const h = location.hostname;
  if (!h.endsWith(".github.io")) return null;
  const seg = location.pathname.split("/").filter(Boolean)[0];
  return `${h.split(".")[0]}/${seg && !seg.includes(".") ? seg : h}`;
}
const slug = repoSlug();
const TOKEN_KEY = "watchlog-token";
function getToken() {
  try {
    let t = localStorage.getItem(TOKEN_KEY);
    if (!t) {   // carry over a token saved by the older MovieTracker page
      const old = Object.keys(localStorage).find(k => k.startsWith("movie-log-token:"));
      if (old) { t = localStorage.getItem(old); localStorage.setItem(TOKEN_KEY, t); }
    }
    return t || "";
  } catch { return ""; }
}
const setToken = t => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch {} syncManifest(); try { syncInstallUI(); } catch {} };
// Installing is only offered once this device has the GitHub token (visitors just browse).
// Without the manifest, browsers don't offer their own install button either.
function syncManifest() {
  const has = !!getToken(), link = document.querySelector('link[rel="manifest"]');
  if (has && !link) document.head.appendChild(Object.assign(document.createElement("link"), { rel: "manifest", href: "manifest.webmanifest" }));
  if (!has && link) link.remove();
}
syncManifest();

async function gh(path, opts = {}) {
  const r = await fetch(`https://api.github.com/repos/${slug}${path}`, {
    ...(opts.method === "POST" ? { keepalive: true } : {}),       // still goes through if the page is closing
    ...opts,
    headers: { "Accept": "application/vnd.github+json", "Authorization": `Bearer ${getToken()}`, "X-GitHub-Api-Version": "2022-11-28",
               ...(opts.body ? { "Content-Type": "application/json" } : {}) },
  });
  const data = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) { const e = new Error((data && data.message) || `GitHub error ${r.status}`); e.status = r.status; throw e; }
  return data;
}
const formBody = fields => fields.map(([k, v]) => `### ${k}\n\n${(v ?? "") === "" ? "_No response_" : v}`).join("\n\n");
const clean = v => String(v ?? "").replace(/[\r\n#]+/g, " ").replace(/\s+/g, " ").trim();

// "Rate it?" after Seen it. Resolves with a rating out of 10, or null (Skip / closed).
const rsDlg = $("#rate-seen");
function askSeenRating(x) {
  return new Promise(resolve => {
    $("#rs-title").textContent = `Rate ${x.title || "it"}?`;
    $("#rs-sub").textContent = [x.year, x.type === "TV" ? "TV" : "", "marked as seen"].filter(Boolean).join(" · ");
    $("#rs-poster").innerHTML = posterOk(x.poster) ? `<img src="${esc(x.poster)}" alt="" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`;
    $("#rs-rating").value = ""; syncStarPickers();
    let done = false;
    const end = v => { if (done) return; done = true; if (rsDlg.open) rsDlg.close(); resolve(v); };
    $("#rs-skip").onclick = () => end(null);
    $("#rs-save").onclick = () => { const v = parseFloat($("#rs-rating").value); end(Number.isFinite(v) && v > 0 ? v : null); };
    rsDlg.onclose = () => end(null);
    rsDlg.showModal();
    setTimeout(() => { const st = rsDlg.querySelector(".sp-stars"); st && st.focus(); }, 0);
  });
}
rsDlg.addEventListener("click", e => { if (e.target === rsDlg) rsDlg.close(); });
function ratePending(tmdb, r) {        // show the rating right away, before the save comes back
  const p = hidPending(), a = p.add.find(e => e.tmdb === String(tmdb));
  if (a) { a.rating = r; saveHidPending(p); }
}
// A rating you gave something you'd seen before this log (from Seen it), or null.
function seenBeforeRating(i) {
  const d = detailOf(i), id = String(i.tmdb || (d.tmdb ? String(d.tmdb).split("/")[1] : "") || "");
  if (!id) return null;
  const type = isTVItem(i) ? "TV" : "Movie";
  const e = hiddenFind("seen", id, type);
  return e && Number.isFinite(+e.rating) && +e.rating > 0 ? +e.rating : null;
}
// One-click changes wait 5 seconds with an Undo link before going to GitHub. Closing the page sends them right away.
const holds = new Set();
function holdForUndo(what, secs = 5) {
  return new Promise(resolve => {
    const box = document.createElement("div"); box.className = "act hold";
    box.innerHTML = `<div class="txt"><b>${esc(what.charAt(0).toUpperCase() + what.slice(1))}</b> <span class="dim">· sending in <span class="hs">${secs}</span>s</span></div><button class="lnk" type="button">Undo</button>`;
    let left = secs, t;
    const end = ok => { clearInterval(t); holds.delete(h); box.remove(); resolve(ok); };
    const h = () => end(true);
    holds.add(h);
    t = setInterval(() => { left--; if (left <= 0) end(true); else box.querySelector(".hs").textContent = left; }, 1000);
    box.querySelector(".lnk").onclick = () => end(false);
    $("#activity").prepend(box);
  });
}
window.addEventListener("pagehide", () => [...holds].forEach(h => h()));
const undoneError = () => Object.assign(new Error("Undone"), { undone: true });

async function submitIssue(title, label, fields, describe, opts = {}) {
  // Any single "Seen it": offer a rating first (optional; kept with the title, not counted toward a year).
  const fv = k => ((fields || []).find(f => f[0] === k) || [])[1];
  if (/^Dismiss suggestion: /.test(title) && fv("Reason") === "seen" && !fv("Rating")) {
    const r = await askSeenRating({ title: fv("Title"), year: fv("Year"), poster: fv("Poster"), type: fv("Type") });
    if (r) { fields = [...fields.filter(f => f[0] !== "Rating"), ["Rating", String(r)]]; ratePending(fv("TMDB ID"), r); describe = `${describe} · ${starsText(r)}`; }
  }
  if (opts.undo && !(await holdForUndo(describe))) throw undoneError();
  const field = k => ((fields || []).find(f => f[0] === k) || [])[1];
  const bye = /^Delete (movie|TV|to watch|list): /.test(title)
    || (/^Finish (movie|TV): /.test(title) && /^(Stopped|Dropped)$/.test(field("Outcome") || ""));
  const stub = !bye && !opts.undo && ticketFor(title, field);   // a log (with a date): the VCR instead of the GIF
  const celebrate = !stub && (bye || /^Add (movie|TV|to watch): /.test(title));   // not for finishing normally, or edits
  if (stub) { const rw = /^Rewatch$/i.test(field("Watch Status") || ""); if (rw) rewindFx(); showVcr(stub, rw); }
  else if (celebrate && !opts.undo) justAdded(bye);              // right away, while it saves
  let issue;
  try {
    issue = await gh("/issues", { method: "POST", body: JSON.stringify({ title, body: formBody(fields), ...(label ? { labels: [label] } : {}) }) });
  } catch (ex) {
    if (celebrate) hideJustAdded();                               // didn't save: get out of the way of the error
    if (stub) hideVcr();
    throw ex;
  }
  follow(issue.number, describe);
}

// Log details for the VCR: logging a movie or a season with a date shows its tape going into the VCR with the title,
// date, where you watched it, your stars and its number for the year.
function ticketFor(title, field) {
  const m = title.match(/^(Add|Finish) (movie|TV): /); if (!m) return null;
  const date = field("Date Watched") || field("Finish Date");
  if (!date || /^(Stopped|Dropped)$/.test(field("Outcome") || "")) return null;
  const show = field("Show"), season = field("Season");
  const name = field("Movie Name") || (show ? `${show}${season ? ` · Season ${season}` : ""}` : title.replace(/^[^:]+: /, ""));
  const on = field("Watched On") || "", d = parseISO(String(date).slice(0, 10));
  const yr = d && !isNaN(d) ? d.getFullYear() : new Date().getFullYear();
  const n = [...movies, ...seasons].filter(x => +(x.countYear || (x.date && x.date.getFullYear()) || 0) === yr).length + 1;
  return { name, on, d: d && !isNaN(d) ? d : new Date(), rating: +field("Rating") || 0, n, theater: /theat|cinema/i.test(on) };
}
// VCR: a log's tape drops into a VCR; the display goes LOAD → (◀◀ REW countdown for a rewatch) → ▶ PLAY.
function posterForName(name) {
  const n = normTitle(String(name).replace(/ · Season \d+$/, ""));
  const x = [...towatch, ...movies, ...seasons, ...moviesWatching].find(i => normTitle(i.title) === n && posterOk(i.poster));
  return x ? x.poster : "";
}
function showVcr(t, rewind) {
  hideVcr();
  const el = document.createElement("div"); el.className = "vcr-pop"; el.id = "vcr"; el.setAttribute("role", "status");
  const poster = posterForName(t.name), stars = t.rating ? starsText(t.rating) : "";
  el.innerHTML = `<div class="vcr-stage"><div class="vcr-tape"><i${poster ? ` style="background-image:url('${esc(poster).replace(/'/g, "%27")}')"` : ""}></i><span>${esc(t.name)}</span><b></b></div>
    <div class="vcr-box"><div class="vcr-slot"></div><span class="vcr-led"></span><div class="vcr-disp">LOAD</div><div class="vcr-btns"><i></i><i></i><i></i><i></i></div></div></div>
    <div class="vcr-cap"><b>${esc(t.name)}</b> <span class="dim">· ${esc(fmtDate(t.d))}${t.on ? ` · ${esc(t.on)}` : ""}${stars ? ` · ${esc(stars)}` : ""} · #${t.n}</span></div>`;
  el.onclick = hideVcr;
  document.body.append(el);
  const disp = el.querySelector(".vcr-disp"), steps = [];
  const at = (ms, f) => steps.push(setTimeout(f, ms));
  at(1650, () => { el.classList.add("on"); disp.textContent = rewind ? "◀◀ 2:12" : "▶ PLAY"; });
  if (rewind) {
    let c = 132;
    at(1700, () => { const iv = setInterval(() => { c = Math.max(0, c - 11); disp.textContent = `◀◀ ${Math.floor(c / 60)}:${String(c % 60).padStart(2, "0")}`; if (!c) clearInterval(iv); }, 90); steps.push(iv); });
    at(3100, () => { disp.textContent = "▶ PLAY"; });
  }
  showVcr.steps = steps; showVcr.t = setTimeout(hideVcr, 6000);
}
function hideVcr() { clearTimeout(showVcr.t); (showVcr.steps || []).forEach(x => { clearTimeout(x); clearInterval(x); }); const el = $("#vcr"); if (el) el.remove(); }
function rewindFx() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const fx = document.createElement("div"); fx.className = "rew-fx"; fx.innerHTML = "<span>◀◀ REW</span>";
  document.body.append(fx); document.body.classList.add("rewinding");
  setTimeout(() => { fx.remove(); document.body.classList.remove("rewinding"); }, 1300);
}
// "I have to return some videotapes." (GIF) Shown for 3 seconds after adding a movie, TV season or To Watch title.
// "Hasta la vista, baby." Played once (about 4 seconds) after deleting something, or dropping/stopping what you were watching.
// It's a small video rather than a GIF: the same clip is 5 MB as a GIF and 0.2 MB as a video.
const tapesImg = new Image();
function justAdded(bye) {
  const d = $("#just-added"), g = $("#tapes-gif"), v = $("#bye-vid");
  clearTimeout(justAdded.t); afterGif = null;
  g.hidden = !!bye; v.hidden = !bye; $("#magic-gif").hidden = true;
  if (bye) { try { v.currentTime = 0; } catch {} v.play().catch(() => {}); }
  else { v.pause(); g.src = "return-tapes.gif#" + Date.now(); }   // start the GIF from the beginning
  d.setAttribute("aria-label", bye ? "Deleted" : "Added");
  d.style.setProperty("--out-at", bye ? "3.9s" : "2.6s");
  if (!d.open) d.showModal();
  d.classList.remove("show"); void d.offsetWidth; d.classList.add("show");
  justAdded.t = setTimeout(() => d.close(), bye ? 4300 : 3000);
}
// Shown for 3 seconds when someone without the GitHub token tries to add or change something; then the token setup opens.
let afterGif = null;
function magicWord(then) {
  const d = $("#just-added"), m = $("#magic-gif");
  clearTimeout(justAdded.t);
  $("#tapes-gif").hidden = true; $("#bye-vid").hidden = true; $("#bye-vid").pause();
  m.hidden = false; m.src = "magic-word.gif#" + Date.now();
  d.setAttribute("aria-label", "You didn't say the magic word");
  d.style.setProperty("--out-at", "2.6s");
  afterGif = then;
  if (!d.open) d.showModal();
  d.classList.remove("show"); void d.offsetWidth; d.classList.add("show");
  justAdded.t = setTimeout(() => d.close(), 3000);
}
function hideJustAdded() { clearTimeout(justAdded.t); $("#bye-vid").pause(); if ($("#just-added").open) $("#just-added").close(); }
$("#just-added").addEventListener("close", () => { $("#bye-vid").pause(); const f = afterGif; afterGif = null; if (f) setTimeout(f, 0); });
$("#just-added").addEventListener("click", hideJustAdded);
$("#just-added").addEventListener("cancel", () => clearTimeout(justAdded.t));
// Load the picture ahead of time so it appears instantly.
(window.requestIdleCallback || (f => setTimeout(f, 1500)))(() => { tapesImg.src = "return-tapes.gif"; if (slug) $("#bye-vid").preload = "auto"; if (slug && !getToken()) new Image().src = "magic-word.gif"; });

// Activity feed: follow the automation's comment, then wait for the redeploy.
// Waiting on saves, shared by every "Saving…" box: one GitHub call every 5 seconds for all of them (not one each),
// then one tiny version check every 6 seconds until the published site has the new data.
const issueWaits = new Map();       // issue number → { resolve, since, tries }
let issueTimer = null;
function watchIssue(num) {
  return new Promise(resolve => {
    issueWaits.set(num, { resolve, since: Date.now(), tries: 0 });
    if (!issueTimer) issueTimer = setTimeout(pollIssues, 5000);
  });
}
async function pollIssues() {
  issueTimer = null;
  if (!issueWaits.size) return;
  try {
    const since = new Date(Math.min(...[...issueWaits.values()].map(w => w.since)) - 120000).toISOString();
    const list = await gh(`/issues?state=all&sort=updated&direction=desc&per_page=100&since=${encodeURIComponent(since)}`);
    const byNum = new Map((Array.isArray(list) ? list : []).map(x => [x.number, x]));
    await Promise.all([...issueWaits.entries()].map(async ([num, w]) => {
      w.tries++;
      const x = byNum.get(num);
      if (x && x.comments > 0) {
        const c = await gh(`/issues/${num}/comments`), last = c.length ? c[c.length - 1].body : "";
        if (last.startsWith("❌") || last.startsWith("✅")) { issueWaits.delete(num); w.resolve(last); return; }
      }
      if (w.tries >= 48) { issueWaits.delete(num); w.resolve(""); }      // about 4 minutes
    }));
  } catch {}
  if (issueWaits.size) issueTimer = setTimeout(pollIssues, document.hidden ? 15000 : 5000);    // slower in a background tab
}
let dataWait = null;
function waitForNewData(before) {
  if (lastText !== before) return Promise.resolve(true);
  if (!dataWait) dataWait = (async () => {
    let v0 = dataVersion;
    for (let i = 0; i < 50; i++) {             // about 5 minutes
      await new Promise(r => setTimeout(r, document.hidden ? 15000 : 6000));
      const v = await checkVersion();
      if (v && v === v0) continue;              // site not republished yet: nothing to download
      v0 = v;
      try { await loadData(); } catch {}
      if (lastText !== before) break;
    }
  })().finally(() => { dataWait = null; });
  return dataWait.then(() => lastText !== before);
}
function follow(num, what) {
  const box = document.createElement("div"); box.className = "act";
  const link = `https://github.com/${slug}/issues/${num}`;
  box.innerHTML = `<div class="txt">Saving <b>${esc(what)}</b>… <span class="dim">about a minute</span></div><button class="x" type="button" aria-label="Dismiss">×</button>`;
  box.querySelector(".x").onclick = () => box.remove();
  $("#activity").prepend(box);
  const set = (html, cls) => { box.className = "act" + (cls ? " " + cls : ""); box.querySelector(".txt").innerHTML = html; };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  (async () => {
    const last = await watchIssue(num);
    if (last.startsWith("❌")) {
      set(`<b>${esc(what)}</b> wasn't saved: ${esc(last.replace(/^❌\s*Couldn't save this:\s*/, "").split("\n")[0])} <a href="${link}" target="_blank" rel="noopener">Open on GitHub</a>`, "err");
      return;
    }
    const done = last.startsWith("✅") ? last : "";
    if (!done) { set(`Still working on <b>${esc(what)}</b>. <a href="${link}" target="_blank" rel="noopener">Check on GitHub</a>`); return; }
    const first = done.split("\n")[0].replace(/^✅\s*/, "").replace(/\*\*/g, "");
    const mt = done.match(/Matched on IMDb: \[(.*?)\]\((https:\/\/www\.imdb\.com\/title\/tt\d+\/)\)/);
    const pm = done.match(/<img src="(https:\/\/[^"]+)"/);
    if (pm) { const img = document.createElement("img"); img.src = pm[1]; img.alt = ""; img.referrerPolicy = "no-referrer"; box.prepend(img); }
    const detail = `✅ ${esc(first)}` + (mt ? `<br>Matched: <a href="${esc(mt[2])}" target="_blank" rel="noopener">${esc(mt[1])}</a>` : "");
    if (/Nothing changed\./.test(first)) { set(detail, "ok"); autoHide(box); return; }
    set(`${detail}<br><span class="dim">Updating the dashboard…</span>`, "ok");
    const before = lastText;
    if (await waitForNewData(before)) { set(`${detail}<br><span class="dim">It's on the dashboard.</span>`, "ok"); autoHide(box); return; }
    set(`${detail}<br><span class="dim">Saved. Refresh the page in a minute to see it.</span>`, "ok"); autoHide(box);
  })();
}

// ---------- Dialogs ----------
const dlg = $("#dlg"), tokenForm = $("#token-form"), addForm = $("#add-form"), finishForm = $("#finish-form"), servicesForm = $("#services-form");
let pending = null;  // which form to show once a token exists
function openDlg(which, afterMagic) {
  // No token on this device: "Ah ah ah, you didn't say the magic word!" first, then the token setup.
  if (!getToken() && !afterMagic && !dlg.open) { pending = which; magicWord(() => openDlg(which, true)); return; }
  pending = which;
  [tokenForm, addForm, finishForm, servicesForm].forEach(f => f.hidden = true);
  document.querySelectorAll(".msg").forEach(m => m.hidden = true);
  const form = getToken() ? which : tokenForm;
  form.hidden = false;
  if (!dlg.open) dlg.showModal();
  syncStarPickers();
  setTimeout(() => { syncStarPickers(); const f = form.querySelector("input:not([type=radio]):not([hidden]):not(.rating-num)"); f && f.focus(); }, 0);
}
dlg.querySelectorAll("[data-close]").forEach(b => b.onclick = () => dlg.close());
dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
dlg.querySelectorAll("[data-forget]").forEach(b => b.onclick = () => { setToken(""); openDlg(pending); });
const err = (el, text) => { el.hidden = !text; el.innerHTML = text || ""; return false; };
function handleGhError(e, el) {
  if (e.status === 401) { setToken(""); return err(el, "Your token expired or was revoked. Close this and set up a new one."); }
  return err(el, `Couldn't send it: ${esc(e.message)}`);
}

if (slug) { $("#add-btn").hidden = false; $("#repo-name").textContent = slug.split("/")[1]; }

// A token counts only if it can reach this repo's issues and belongs to someone who can change the repo
// (so a token for some other repo, or a visitor's own token, doesn't unlock it).
async function checkToken() {
  const repo = await gh("");
  if (repo && repo.permissions && !(repo.permissions.push || repo.permissions.admin || repo.permissions.maintain)) {
    const e = new Error(`this token's account can't change ${slug}`); e.status = 403; throw e;
  }
  await gh("/issues?per_page=1");
}
tokenForm.onsubmit = async e => {
  e.preventDefault();
  const t = $("#tok").value.trim(); if (!t) return;
  setToken(t);
  try { await checkToken(); $("#tok").value = ""; if (pending && pending !== tokenForm) openDlg(pending); else { dlg.close(); alertBox("Token saved. You can add and change things on this device now.", true); } }
  catch (ex) { setToken(""); err($("#tok-msg"), `That token didn't work: ${esc(ex.message)}. Check it's for <b>${esc(slug)}</b> with Issues: Read and write.`); }
};

// Add form
const kindRadios = addForm.querySelectorAll("input[name=kind]");
const addKind = () => addForm.querySelector("input[name=kind]:checked").value;
function syncAdd() {
  setTimeout(syncStarPickers, 0);
  const mw = $("#m-progress").value === "Watching" && !editing;
  $("#m-done").hidden = mw; $("#m-date-wrap").hidden = mw; $("#m-started").hidden = !mw; $("#m-started-tip").hidden = !mw;
  $("#m-progress-field").hidden = !!editing;
  $("#t-year-field").hidden = !!editing;
  $("#movie-fields").hidden = addKind() !== "movie"; $("#tv-fields").hidden = addKind() !== "tv"; $("#towatch-fields").hidden = addKind() !== "towatch";
  const p = $("#t-progress").value;
  $("#t-done").hidden = $("#t-finish-wrap").hidden = p === "Watching";
  $("#t-rating-hint").textContent = p === "Dropped" ? "optional" : "1–10";
}
kindRadios.forEach(r => r.onchange = syncAdd);
$("#t-progress").onchange = syncAdd;
$("#m-progress").onchange = syncAdd;
let seasonTouched = false;
$("#t-season").oninput = () => { seasonTouched = true; };
$("#t-show").oninput = () => {   // known show → suggest the next season
  if (seasonTouched) return;
  const s = $("#t-show").value.trim().toLowerCase();
  const nums = seasons.filter(i => i.title.toLowerCase() === s).map(i => i.season);
  $("#t-season").value = nums.length ? Math.max(...nums) + 1 : 1;
};
let editing = null;   // the item being edited, or null when adding
let fromWatch = null; // the To Watch title being logged with "Watched it"
function setMode(item, from) {
  editing = item; fromWatch = from || null;
  $("#add-title").textContent = from ? `Log “${from.title}” as watched`
    : !item ? "Add" : item.kind === "movie" ? "Edit movie" : item.kind === "towatch" ? "Edit To Watch" : "Edit TV season";
  $("#kind-field").hidden = !!item || !!from;
  $("#delete-btn").hidden = !item; $("#delete-confirm").hidden = true;
  $("#forget-link").hidden = !!item;
  $("#add-submit").textContent = item ? "Save changes" : "Save";
  $("#m-imdb-hint").textContent = item ? "fix the release year, clear it to search again, or paste a TMDB link if there's no poster" : "optional";
}
// Seen it before? Say when, and mark it as a rewatch (unless you've picked a status yourself).
let statusTouched = false;
$("#m-status").addEventListener("change", () => { statusTouched = true; });
function showHistory() {
  const box = $("#m-history"), name = clean($("#m-name").value), year = clean($("#m-year").value), imdb = clean($("#m-imdb").value);
  const key = (imdb.match(/tt\d{5,}/) || [""])[0];
  const past = name ? pastOf({ kind: editing ? "movie" : "new", row: editing ? editing.row : -1, title: name, year, imdb: key }) : [];
  if (!name || !past.length) { box.hidden = true; return; }
  box.hidden = false;
  box.textContent = `↻ You've logged this before: ${past.map(whenSeen).join(", ")}.` + (editing ? "" : " Marked as a rewatch.");
  if (!editing && !statusTouched) $("#m-status").value = "Rewatch";
}
["#m-name", "#m-year", "#m-imdb"].forEach(id => $(id).addEventListener("input", showHistory));
$("#add-btn").onclick = () => {
  addForm.reset(); seasonTouched = false; statusTouched = false; setMode(null); $("#m-history").hidden = true; fillOn("#m-on", ""); fillOn("#t-on", "");
  const t = todayISO();
  ["#m-date", "#m-start", "#t-start", "#t-finish"].forEach(s => { $(s).value = t; $(s).max = t; });
  addForm.querySelector(`input[name=kind][value=${["towatch", "suggested", "newweek", "leaving"].includes(state.view) ? "towatch" : curScope() === "tv" ? "tv" : "movie"}]`).checked = true;
  syncAdd(); openDlg(addForm);
};
function openWatched(item) {
  if (!item) return;
  addForm.reset(); seasonTouched = true; setMode(null, item); fillOn("#m-on", ""); fillOn("#t-on", "");
  const t = todayISO();
  ["#m-date", "#m-start", "#t-start", "#t-finish"].forEach(s => { $(s).value = t; $(s).max = t; });
  if (item.type === "TV") {
    addForm.querySelector("input[name=kind][value=tv]").checked = true;
    $("#t-show").value = item.title; $("#t-season").value = 1; $("#t-progress").value = "Watching";
    $("#t-imdb").value = /^tt\d+$/.test(item.imdb) ? item.imdb : "";
    $("#t-status").value = /rewatch/i.test(item.notes) ? "Rewatch" : "New";
  } else {
    addForm.querySelector("input[name=kind][value=movie]").checked = true;
    $("#m-name").value = item.title; $("#m-year").value = item.year || "";
    $("#m-imdb").value = /^tt\d+$/.test(item.imdb) ? item.imdb : "";
    $("#m-status").value = /rewatch/i.test(item.notes) ? "Rewatch" : "New";
  }
  fillOn(item.type === "TV" ? "#t-on" : "#m-on", guessOn(item));
  statusTouched = false; showHistory();
  syncAdd(); openDlg(addForm);
  setTimeout(() => (item.type === "TV" ? $("#t-season") : $("#m-rating")).focus(), 30);
}
// "Watched on": Theater first, then your services (and Jellyfin), then Other. Pre-filled with the service you have that it's on.
function onOptions(extra) {
  const mine = [...(settings.services || []).map(canonService), ...(hasJellyfin() ? [JF] : [])].sort((a, b) => a.localeCompare(b));
  return [...new Set([...mine, "Theater", "Other", ...(extra ? [extra] : [])])];
}
function fillOn(sel, value) {
  const el = $(sel); if (!el) return;
  const opt = o => `<option value="${esc(o)}">${esc(o)}</option>`, svcs = onOptions(value).filter(o => o !== "Theater" && o !== "Other");
  el.innerHTML = `<option value="">—</option>${opt("Theater")}<optgroup label="Your services">${svcs.map(opt).join("")}</optgroup>${opt("Other")}`;
  el.value = value || "";
}
function guessOn(i) {
  if (!i) return "";
  if (repFor(i, -3).some(x => x.date <= todayISO())) return "Theater";      // a rep screening in the last few days
  const listed = towatch.find(t => sameTitle(t, { ...i, type: i.type || (i.kind === "season" ? "TV" : "Movie") }));
  const streaming = (i.streaming && i.streaming.length ? i.streaming : listed ? listed.streaming : []);
  const mine = myServices();
  return streaming.find(sv => mine.has(sv.toLowerCase())) || "";
}
const badRating = (v, required) => v === "" ? required : (isNaN(+v) || +v < 0 || +v > 10);

addForm.onsubmit = async e => {
  e.preventDefault();
  const msg = $("#add-msg"), btn = $("#add-submit"), today = todayISO();
  let title, label, fields, what;
  if (addKind() === "movie") {
    const name = clean($("#m-name").value), rating = clean($("#m-rating").value), date = $("#m-date").value || (editing ? "" : today),
          year = clean($("#m-year").value), imdb = clean($("#m-imdb").value);
    const started = !editing && $("#m-progress").value === "Watching", start = $("#m-start").value || today;
    if (!name) return err(msg, "Enter a movie name.");
    if (started) {
      if (start > today) return err(msg, "The start date can't be in the future.");
      if (moviesWatching.some(m => m.title.toLowerCase() === name.toLowerCase())) return err(msg, `You're already watching ${esc(name)}. Use Finish under Watching now.`);
    } else {
      if (badRating(rating, true)) return err(msg, "Rating should be a number from 0 to 10.");
      if (date > today) return err(msg, "Date watched can't be in the future.");
    }
    if (year && !/^\d{4}$/.test(year)) return err(msg, "Release year should be 4 digits, or blank.");
    if (imdb && !/tt\d{5,}/.test(imdb) && !(editing && /themoviedb\.org\/(movie|tv)\/\d+/i.test(imdb))) return err(msg, editing ? "Paste an IMDb link (with an ID like tt0111161), or a TMDB link if TMDB can't match the IMDb one." : "That IMDb link should contain an ID like tt0111161.");
    title = `${editing ? "Edit" : "Add"} movie: ${name}`; label = editing ? null : "add-movie"; what = name;
    fields = [["Movie Name", name], ["Rating", started ? "" : rating], ["Date Watched", started ? "" : date], ["Year", year],
              ["Country of Origin", clean($("#m-country").value)], ["Watch Status", $("#m-status").value], ["IMDb Link", imdb],
              ["My Notes", clean($("#m-note").value)], ["Watched On", $("#m-on").value]];
    if (started) fields.push(["Progress", "Watching"], ["Start Date", start]);
  } else if (addKind() === "towatch") {
    const name = clean($("#w-title").value), type = $("#w-type").value, year = clean($("#w-year").value), imdb = clean($("#w-imdb").value);
    if (!name) return err(msg, "Enter a title.");
    if (year && !/^\d{4}$/.test(year)) return err(msg, "Year should be 4 digits, or blank.");
    if (imdb && !/tt\d{5,}/.test(imdb)) return err(msg, "That IMDb link should contain an ID like tt0111161.");
    if (!editing && towatch.some(i => i.title.toLowerCase() === name.toLowerCase() && i.type === type && (!year || !i.year || i.year === year)))
      return err(msg, `${esc(name)} is already on your To Watch list.`);
    title = `${editing ? "Edit" : "Add"} to watch: ${name}`; label = null; what = name;
    fields = [["Title", name], ["Type", type], ["Year", year], ["Notes", clean($("#w-notes").value)], ["IMDb Link", imdb],
              ["Priority", $("#w-next").checked ? "Next up" : "none"]];
  } else {
    const show = clean($("#t-show").value), season = clean($("#t-season").value), progress = $("#t-progress").value,
          start = $("#t-start").value || today, finish = $("#t-finish").value || today, rating = clean($("#t-rating").value), imdb = clean($("#t-imdb").value);
    const tYear = editing ? "" : clean($("#t-year").value);
    if (!show) return err(msg, "Enter the show's name.");
    if (tYear && !/^\d{4}$/.test(tYear)) return err(msg, "Year should be the 4-digit year the show first aired, or blank.");
    if (!/^\d{1,3}$/.test(season) || +season < 1) return err(msg, "Season should be a number like 1 or 2.");
    if (start > today) return err(msg, "Start date can't be in the future.");
    if (progress === "Watching" && seasons.some(i => i !== editing && i.state === "Watching" && i.title.toLowerCase() === show.toLowerCase() && i.season === +season))
      return err(msg, `You're already watching ${esc(show)} season ${season}. Use Finish under Watching now.`);
    if (progress !== "Watching") {
      if (finish > today) return err(msg, "Finish date can't be in the future.");
      if (finish < start) return err(msg, "Finish date is before the start date.");
      if (badRating(rating, progress === "Finished")) return err(msg, progress === "Finished" ? "Add a rating from 0 to 10." : "Rating should be a number from 0 to 10, or blank.");
    }
    if (imdb && !/tt\d{5,}/.test(imdb) && !(editing && /themoviedb\.org\/(movie|tv)\/\d+/i.test(imdb))) return err(msg, editing ? "Paste an IMDb link (with an ID like tt0111161), or a TMDB link if TMDB can't match the IMDb one." : "That IMDb link should contain an ID like tt0111161.");
    title = `${editing ? "Edit" : "Add"} TV: ${show} S${+season}`; label = editing ? null : "add-tv"; what = `${show} season ${+season}`;
    fields = [["Show", show], ["Season", String(+season)], ["Progress", progress], ["Start Date", start],
              ["Finish Date", progress === "Watching" ? "" : finish], ["Rating", progress === "Watching" ? "" : rating],
              ["Watch Status", $("#t-status").value], ["Country of Origin", clean($("#t-country").value)], ["IMDb Link", imdb],
              ["My Notes", clean($("#t-note").value)], ["Watched On", $("#t-on").value]];
    if (tYear) fields.push(["Year", tYear]);
  }
  if (editing) fields.push(["Row", String(editing.row)], ["Original", JSON.stringify(editing.orig)]);
  if (fromWatch && fromWatch.kind === "towatch") fields.push(["From To Watch", JSON.stringify(fromWatch.orig)], ["To Watch Row", String(fromWatch.row)]);
  btn.disabled = true; err(msg, "");
  try { await submitIssue(title, label, fields, what); dlg.close(); }
  catch (ex) { handleGhError(ex, msg); }
  finally { btn.disabled = false; }
};

// Edit / delete
const isoOf = d => d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : "";
function openEdit(item) {
  if (!item) return;
  addForm.reset(); seasonTouched = true; setMode(item); fillOn("#m-on", ""); fillOn("#t-on", "");
  const t = todayISO();
  ["#m-date", "#m-start", "#t-start", "#t-finish"].forEach(s => { $(s).max = t; });
  addForm.querySelector(`input[name=kind][value=${item.kind === "movie" ? "movie" : item.kind === "towatch" ? "towatch" : "tv"}]`).checked = true;
  const num = v => Number.isFinite(v) ? String(v) : "";
  if (item.kind === "towatch") {
    $("#w-title").value = item.title; $("#w-type").value = item.type; $("#w-year").value = item.year;
    $("#w-notes").value = item.notes; $("#w-imdb").value = /^tt\d+$/.test(item.imdb) ? item.imdb : ""; $("#w-next").checked = item.next;
  } else if (item.kind === "movie") {
    $("#m-name").value = item.title; $("#m-rating").value = num(item.rating); $("#m-date").value = isoOf(item.date);
    $("#m-year").value = item.year || ""; $("#m-status").value = item.status; $("#m-country").value = item.country;
    $("#m-imdb").value = /^tt\d+$/.test(item.imdb) ? item.imdb : ""; $("#m-note").value = item.note || ""; fillOn("#m-on", item.on);
    showHistory();
  } else {
    $("#t-show").value = item.title; $("#t-season").value = item.season; $("#t-progress").value = item.state;
    $("#t-start").value = isoOf(item.start) || t; $("#t-finish").value = isoOf(item.finish) || t;
    $("#t-rating").value = num(item.rating); $("#t-status").value = item.status; $("#t-country").value = item.country;
    $("#t-imdb").value = /^tt\d+$/.test(item.imdb) ? item.imdb : ""; $("#t-note").value = item.note || ""; fillOn("#t-on", item.on);
  }
  syncAdd(); openDlg(addForm);
}
$("#delete-btn").onclick = () => {
  const i = editing; if (!i) return;
  $("#delete-text").innerHTML = i.kind === "towatch"
    ? `Remove <b>${esc(i.title)}</b> from your To Watch list?`
    : `Delete <b>${esc(i.title)}${i.kind === "season" ? ` season ${i.season}` : ""}</b>? It's removed from the CSV. (GitHub keeps the file's history if you ever need it back.)`;
  $("#delete-confirm").hidden = false; $("#delete-yes").focus();
};
$("#delete-no").onclick = () => { $("#delete-confirm").hidden = true; };
$("#delete-yes").onclick = async () => {
  const i = editing, msg = $("#add-msg"), btn = $("#delete-yes");
  const what = i.kind === "season" ? `${i.title} season ${i.season}` : i.title;
  btn.disabled = true; err(msg, "");
  try {
    await submitIssue(`Delete ${i.kind === "movie" ? "movie" : i.kind === "towatch" ? "to watch" : "TV"}: ${what}`, null,
      [["Row", String(i.row)], ["Original", JSON.stringify(i.orig)]], `deleting ${what}`);
    dlg.close();
  } catch (ex) { handleGhError(ex, msg); }
  finally { btn.disabled = false; }
};

// My services
const COMMON_SERVICES = ["Netflix", "Hulu", "HBO Max", "Amazon Prime Video", "Disney+", "Apple TV+", "Paramount+", "Peacock",
  "AMC+", "Shudder", "Criterion Channel", "MUBI", "Starz", "MGM+", "Tubi", "Pluto TV", "The Roku Channel", "Plex", "Kanopy", "Hoopla", "YouTube Free"];
$("#my-services-btn").onclick = () => {
  const chosen = myServices();
  const all = [...new Set([...COMMON_SERVICES, ...towatch.flatMap(i => i.streaming), ...(settings.services || []).map(canonService)])].filter(sv => sv !== JF)
    .sort((a, b) => a.localeCompare(b));
  $("#svc-grid").innerHTML = all.map((s, n) => `<label><input type="checkbox" value="${esc(s)}" ${chosen.has(s.toLowerCase()) ? "checked" : ""}> ${esc(s)}</label>`).join("");
  $("#svc-other").value = "";
  renderPriceRows();
  $("#svc-grid").querySelectorAll("input").forEach(x => x.onchange = renderPriceRows);
  openDlg(servicesForm);
};
// One row per ticked service: monthly price, and "Shared login" (someone else pays: counts as $0 to you).
function renderPriceRows() {
  const box = $("#svc-prices"), prices = settings.prices || {};
  const cur = {};          // keep what's typed while ticking boxes
  box.querySelectorAll(".sp-row").forEach(r => { cur[r.dataset.svc] = { price: r.querySelector("input[type=number]").value, shared: r.querySelector(".sp-shared").checked, free: r.querySelector(".sp-free").checked }; });
  const picked = [...servicesForm.querySelectorAll("#svc-grid input:checked")].map(x => x.value);
  box.innerHTML = picked.length ? picked.map(sv => {
    const p = prices[sv] || {};
    const v = cur[sv] || { price: p.price ? p.price : "", shared: !!p.shared, free: !!p.free || (!(sv in prices) && FREE_SERVICES.has(sv.toLowerCase())) };
    return `<div class="sp-row${v.free ? " is-free" : ""}" data-svc="${esc(sv)}"><span>${esc(sv)}</span>
      <span class="sp-in">$<input type="number" min="0" max="500" step="0.01" inputmode="decimal" value="${esc(String(v.price))}" aria-label="${esc(sv)} monthly price" ${v.free ? "disabled" : ""}></span>
      <span class="sp-opts"><label><input type="checkbox" class="sp-free" ${v.free ? "checked" : ""}> Free</label>
      <label><input type="checkbox" class="sp-shared" ${v.shared ? "checked" : ""}> Shared login</label></span></div>`;
  }).join("") : `<p class="tiny">Tick a service to add its price.</p>`;
  box.querySelectorAll(".sp-free").forEach(c => c.onchange = () => {
    const row = c.closest(".sp-row"), inp = row.querySelector("input[type=number]");
    row.classList.toggle("is-free", c.checked); inp.disabled = c.checked; if (c.checked) inp.value = "";
  });
}
const pricesFromForm = () => {
  const out = {};
  $("#svc-prices").querySelectorAll(".sp-row").forEach(r => {
    const free = r.querySelector(".sp-free").checked, shared = r.querySelector(".sp-shared").checked;
    const price = free ? 0 : parseFloat(r.querySelector("input[type=number]").value) || 0;
    if (price || shared || free) out[r.dataset.svc] = { price: Math.round(price * 100) / 100, shared, free };
  });
  return out;
};
servicesForm.onsubmit = async e => {
  e.preventDefault();
  const picked = [...servicesForm.querySelectorAll("#svc-grid input:checked")].map(x => x.value)
    .concat($("#svc-other").value.split(",").map(x => clean(x)).filter(Boolean));
  const btn = servicesForm.querySelector("button[type=submit]"), msg = $("#svc-msg");
  btn.disabled = true; err(msg, "");
  try {
    const prices = pricesFromForm();
    await submitIssue("Update settings: my services", null, [["Services", picked.join("; ")], ["Prices", JSON.stringify(prices)]], "your services");
    settings.services = picked; settings.prices = prices; renderToWatch();          // show it right away; the saved copy arrives shortly
    dlg.close();
  } catch (ex) { handleGhError(ex, msg); }
  finally { btn.disabled = false; }
};

// Finish form
let finishing = null;
function syncFinish() {
  const o = finishForm.querySelector("input[name=outcome]:checked").value;
  if (finishing && finishing.movie) {        // a movie: Finish (rating + date) or Stop watching (removes it)
    const m = finishing.movie, stop = o === "Dropped", d = parseISO($("#f-date").value);
    finishForm.querySelector(".row2").hidden = stop; $("#f-mynote-field").hidden = stop; $("#f-on-field").hidden = stop;
    $("#f-rating-hint").textContent = "1–10";
    $("#f-note").textContent = stop ? `Removes ${m.title} from Watching now. Nothing is logged.`
      : m.start && d ? `Started ${fmtDate(m.start, true)}${daysBetween(m.start, d) > 1 ? ` · ${plural(daysBetween(m.start, d), "day")}` : ""}. Counts toward ${fmtDate(d, true)}.` : "";
    return;
  }
  finishForm.querySelector(".row2").hidden = false; $("#f-mynote-field").hidden = false; $("#f-on-field").hidden = false;
  $("#f-rating-hint").textContent = o === "Dropped" ? "optional" : "1–10";
  const s = finishing && seasons.find(i => i.state === "Watching" && i.title === finishing.show && i.season === finishing.season);
  const d = parseISO($("#f-date").value);
  $("#f-note").textContent = s && s.start && d ? `Started ${fmtDate(s.start, true)} · ${plural(Math.max(1, daysBetween(s.start, d)), "day")}. Counts toward ${d.getFullYear()}.` : "";
}
finishForm.querySelectorAll("input[name=outcome]").forEach(r => r.onchange = syncFinish);
$("#f-date").oninput = syncFinish;
function openFinishMovie(m, outcome) {
  if (!m) return;
  finishing = { movie: m };
  finishForm.reset();
  $("#f-title").textContent = `${m.title}${m.year ? ` (${m.year})` : ""}`;
  finishForm.querySelector("input[name=outcome][value=Dropped] + span").textContent = "Stop watching";
  finishForm.querySelector(`input[name=outcome][value=${outcome}]`).checked = true;
  const t = todayISO(); $("#f-date").value = t; $("#f-date").max = t;
  $("#f-date").min = m.start ? `${m.start.getFullYear()}-${pad(m.start.getMonth() + 1)}-${pad(m.start.getDate())}` : "";
  $("#f-mynote").value = m.note || ""; fillOn("#f-on", m.on || guessOn(m));
  syncFinish(); openDlg(finishForm);
}
function openFinish(show, season, outcome) {
  finishForm.querySelector("input[name=outcome][value=Dropped] + span").textContent = "Dropped";
  finishing = { show, season };
  finishForm.reset();
  $("#f-title").textContent = `${show} · Season ${season}`;
  finishForm.querySelector(`input[name=outcome][value=${outcome}]`).checked = true;
  const t = todayISO(); $("#f-date").value = t; $("#f-date").max = t;
  const s = seasons.find(i => i.state === "Watching" && i.title === show && i.season === season);
  if (s && s.start) $("#f-date").min = `${s.start.getFullYear()}-${pad(s.start.getMonth() + 1)}-${pad(s.start.getDate())}`;
  $("#f-mynote").value = (s && s.note) || "";
  { const prev = seasons.filter(x => x.title.toLowerCase() === String(show).toLowerCase() && x.on).sort((a, b) => b.season - a.season)[0];
    fillOn("#f-on", (s && s.on) || (prev && prev.on) || guessOn(s || { title: show, type: "TV" })); }
  syncFinish(); openDlg(finishForm);
}
finishForm.onsubmit = async e => {
  e.preventDefault();
  const msg = $("#finish-msg"), btn = finishForm.querySelector("button[type=submit]");
  const outcome = finishForm.querySelector("input[name=outcome]:checked").value, date = $("#f-date").value || todayISO(), rating = clean($("#f-rating").value);
  const stopping = finishing.movie && outcome === "Dropped";      // stopping a movie keeps no date
  if (!stopping && date > todayISO()) return err(msg, "The date can't be in the future.");
  if (!stopping && $("#f-date").min && date < $("#f-date").min) return err(msg, `That's before you started ${finishing.movie ? "it" : "this season"}.`);
  if (badRating(rating, outcome === "Finished")) return err(msg, outcome === "Finished" ? "Add a rating from 0 to 10." : "Rating should be a number from 0 to 10, or blank.");
  if (finishing.movie) {
    const m = finishing.movie, stop = outcome === "Dropped";
    if (!stop && badRating(rating, true)) return err(msg, "Add a rating from 0 to 10.");
    btn.disabled = true; err(msg, "");
    try {
      await submitIssue(`Finish movie: ${m.title}`, null,
        [["Movie Name", m.title], ["Outcome", stop ? "Stopped" : "Finished"], ["Finish Date", stop ? "" : date], ["Rating", stop ? "" : rating], ["Row", String(m.row)],
         ...(stop ? [] : [["My Notes", clean($("#f-mynote").value)], ["Watched On", $("#f-on").value]])],
        stop ? `stopping ${m.title}` : m.title);
      dlg.close();
    } catch (ex) { handleGhError(ex, msg); }
    finally { btn.disabled = false; }
    return;
  }
  const { show, season } = finishing;
  btn.disabled = true; err(msg, "");
  try {
    await submitIssue(`Finish TV: ${show} S${season}`, "finish-tv",
      [["Show", show], ["Season", String(season)], ["Outcome", outcome], ["Finish Date", date], ["Rating", rating], ["My Notes", clean($("#f-mynote").value)], ["Watched On", $("#f-on").value]],
      `${show} season ${season}`);
    dlg.close();
  } catch (ex) { handleGhError(ex, msg); }
  finally { btn.disabled = false; }
};

// ---------- Details panel ----------
const detailDlg = $("#detail");
const isTVItem = i => i.kind === "season" || i.type === "TV";
function detailKey(i) {
  if (/^tt\d+$/.test(i.imdb || "")) return i.imdb;
  return i.tmdb ? `tmdb:${isTVItem(i) ? "tv" : "movie"}:${i.tmdb}` : "";
}
const detailOf = i => { const k = detailKey(i); return details[k] || extraDetails[k] || seenDetails[k] || {}; };
// data/details-extra.json: plot, cast, ratings… for Leaving soon titles. Loaded the first time one is opened.
let extraDetails = {}, extraState = "", lastDetail = null;       // "" → not loaded, "loading", "done"
function needExtra(i) { const k = detailKey(i); return k && !details[k] && !extraDetails[k] && extraState !== "done"; }
let extraP = null;
function loadExtraDetails() {
  if (extraState === "done") return Promise.resolve();
  if (extraState === "loading" && extraP) return extraP;
  extraState = "loading";
  return extraP = (async () => {
    try { extraDetails = JSON.parse(await fetchText("data/details-extra.json") || "{}") || {}; } catch { extraDetails = {}; }
    extraState = "done";
  })();
}
// data/details-seen.json: plot, cast, trailer and IMDb link for titles on Seen it. Loaded the first time one is opened.
let seenDetails = {}, seenDState = "", seenDP = null;
function needSeenDetails(i) {
  const k = detailKey(i);
  if (!k || details[k] || extraDetails[k] || seenDetails[k] || seenDState === "done" || !i.tmdb) return false;
  return i.kind === "hidden" || !!hiddenFind("seen", i.tmdb, isTVItem(i) ? "TV" : "Movie");
}
function loadSeenDetails() {
  if (seenDState === "done") return Promise.resolve();
  if (seenDState === "loading" && seenDP) return seenDP;
  seenDState = "loading";
  return seenDP = (async () => {
    try { seenDetails = JSON.parse(await fetchText("data/details-seen.json") || "{}") || {}; } catch { seenDetails = {}; }
    seenDState = "done";
  })();
}
// data/details-similar.json: "More like this" for each title. Only the details window uses it, so it loads the first time one opens.
// Seen it and Leaving soon titles keep theirs in details-seen-similar.json / details-extra-similar.json, fetched
// only when one of those titles is opened (older data still has them inside the details, which works too).
let simData = {}, simState = "";
let simP = null, simMore = {};             // simMore: "seen" / "extra" → "loading" | "done"
function loadSimilar(src = "main") {
  if (src !== "main") {
    if (simMore[src]) return Promise.resolve();
    simMore[src] = "loading";
    return (async () => {
      let more = {};
      try { more = JSON.parse(await fetchText(`data/details-${src}-similar.json`) || "{}") || {}; } catch {}
      Object.assign(simData, more);            // after the await: simData may have been replaced meanwhile
      simMore[src] = "done";
    })();
  }
  if (simState === "done") return Promise.resolve();
  if (simState === "loading" && simP) return simP;
  simState = "loading";
  return simP = (async () => {
    let main = {};
    try { main = JSON.parse(await fetchText("data/details-similar.json") || "{}") || {}; } catch {}
    simData = Object.assign(main, simData);    // keep anything a Seen it / Leaving soon file already added
    simState = "done";
  })();
}
// Which similar file a title's "More like this" lives in.
// Split files: data/sim-00…63.json and data/people-00…15.json hold the same lists cut into small pieces by title or
// name (same hash as shard_of in watchlog.py), so a details or person window fetches ~20 KB instead of a whole file.
// Until the daily refresh has made them (a piece answers "not found"), the whole files are used as before.
const shardOf = (k, n) => { let h = 5381; for (const ch of String(k)) h = (Math.imul(h, 33) + ch.codePointAt(0)) >>> 0; return h % n; };
const shardCache = new Map();
function loadShard(prefix, n, key) {
  const u = `data/${prefix}-${String(shardOf(key, n)).padStart(2, "0")}.json`;
  if (!shardCache.has(u)) shardCache.set(u, fetchText(u).then(t => t ? JSON.parse(t) : null).catch(() => null));
  return shardCache.get(u);
}
const simAsked = new Set();
function simFor(i) {
  const again = () => { if (detailDlg.open && lastDetail === i) openDetail(i); };
  const { logs, listed, sugg } = related(i), keys = [...new Set([i, ...logs, listed, sugg].filter(Boolean).map(detailKey).filter(Boolean))];
  const todo = keys.filter(k => !simAsked.has(k) && !simData[k]);
  if (!todo.length || detailOf(i).similar) return;
  todo.forEach(k => simAsked.add(k));
  Promise.all(todo.map(k => loadShard("sim", 64, k))).then(parts => {
    let found = false, missing = false;
    parts.forEach((part, n) => { if (!part) missing = true; else if (part[todo[n]]) { simData[todo[n]] = simData[todo[n]] || part[todo[n]]; found = true; } });
    if (found) return again();
    if (missing) {                                     // no split files yet: the whole files, as before
      if (!simState) loadSimilar().then(again);
      const src = simSrc(i); if (src !== "main" && !simMore[src]) loadSimilar(src).then(again);
    }
  });
}
function simSrc(i) { const k = detailKey(i); return !k || details[k] ? "main" : extraDetails[k] ? "extra" : seenDetails[k] ? "seen" : "main"; }
// data/where.json: where each title with saved details streams ("movie/123" → services, JustWatch link, checked).
let whereData = {}, whereState = "", whereP = null;
// Coming soon: directors / creators of upcoming titles (data/coming-crew.json, from the daily refresh).
let crewData = null, crewP = null, comingNoTOpen = false, comingIcs = new Map();
// 📅 on a Coming soon countdown: an all-day calendar event (.ics) on the release day.
function downloadIcs(e) {
  const d = e.c.d.replace(/-/g, ""), nd = new Date(parseISO(e.c.d).getTime() + 864e5), d2 = `${nd.getFullYear()}${String(nd.getMonth() + 1).padStart(2, "0")}${String(nd.getDate()).padStart(2, "0")}`;
  const esc2 = t => String(t).replace(/[\\;,]/g, m => "\\" + m).replace(/\n/g, " ");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//WatchLog//EN", "BEGIN:VEVENT", `UID:watchlog-${e.c.k}-${e.c.id}@watchlog`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${d2}`,
    `SUMMARY:${esc2(e.c.t)} comes out`, `DESCRIPTION:${esc2(`${e.c.k === "tv" ? "TV" : "Movie"} · from WatchLog`)}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  a.download = `${e.c.t.replace(/[^\w\s-]/g, "").trim() || "release"}.ics`; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function loadCrew() { return crewP || (crewP = (async () => { try { crewData = JSON.parse(await fetchText("data/coming-crew.json") || "{}") || {}; } catch { crewData = {}; } })()); }
function loadWhere() {
  if (whereState === "done") return Promise.resolve();
  if (whereState === "loading" && whereP) return whereP;
  whereState = "loading";
  return whereP = (async () => { try { whereData = JSON.parse(await fetchText("data/where.json") || "{}") || {}; } catch { whereData = {}; } whereState = "done"; })();
}
// "Where to watch" in the details window: your services first (✓), then the rest; "not streaming" when nowhere.
function whereHTML(i, d, stream, tv) {
  const mine = myServices(), tm = String(d.tmdb || "").match(/^(movie|tv)\/(\d+)$/) ? d.tmdb : (/^\d+$/.test(String(i.tmdb || "")) ? `${tv ? "tv" : "movie"}/${i.tmdb}` : "");
  const w = tm ? whereData[tm] : null, seenE = /^\d+$/.test(String(i.tmdb || "")) ? hiddenFind("seen", String(i.tmdb), tv ? "TV" : "Movie") : null;
  let svcs = null, link = "", when = "";
  if (stream && stream.streaming) { svcs = stream.streaming; link = stream.link || ""; when = stream.checked ? isoOf(stream.checked) : ""; }
  if (w && (!svcs || (w.d || "") >= when)) { svcs = w.s || []; link = w.l || link; when = w.d || when; }
  if (!svcs && seenE && seenE.s_d) { svcs = seenE.s || []; when = seenE.s_d; }
  const jf = hasJellyfin() && (jellyfin.items || {})[jfKey({ imdb: pick0(i, d, "imdb"), title: i.title, year: String(i.year || "").slice(0, 4) })];
  const list = [...new Set([...(jf ? [JF] : []), ...(svcs || []).map(canonService)])];
  const yours = list.filter(sv => sv === JF || mine.has(sv.toLowerCase())), others = list.filter(sv => !yours.includes(sv));
  const jw = link || (tm ? `https://www.themoviedb.org/${tm}/watch` : "");
  const jwA = jw ? ` · <a href="${esc(jw)}" target="_blank" rel="noopener">${list.length ? "all options" : svcs === null ? "see" : "rent or buy"} on JustWatch</a>` : "";
  let body;
  if (svcs === null && !jf) body = `<p class="tiny">${whereState === "done" ? "Checking where it streams, ready after the next daily refresh." : "Loading…"}${jwA}</p>`;
  else if (!list.length) body = `<p class="dt-where-none">Not streaming right now${jwA}</p>`;
  else body = `<div class="dt-where-svcs">${yours.map(sv => stream && (sv === JF ? stream.jf : stream.link) ? svcBadge(stream, sv, " on", " ✓") : `<span class="svc on">${esc(sv)} ✓</span>`).join("")}${others.map(sv => `<span class="svc other">${esc(sv)}</span>`).join("")}</div>
    <p class="tiny">${yours.length ? "✓ = one of your services" : "Not on any of your services"}${when ? ` · checked ${esc(fmtDate(parseISO(when), true))}` : ""}${jwA}</p>`;
  return `<div class="dt-where"><h3>Where to watch</h3>${body}</div>`;
}
const pick0 = (i, d, k) => i[k] || d[k] || "";
const simOf = items => { for (const x of items) { const v = simData[detailKey(x)]; if (v && v.length) return v; } return []; };
// data/leaving-posters.json: posters for Leaving soon, fetched once the page is showing (they're big signed links).
// data/play-posters.json: posters for the Watched on Jellyfin queue (a small file; the full extra details load only when you open one).
let playPosters = {}, ppState = "";
let ppP = null;
function loadPlayPosters() {
  if (ppState === "done") return Promise.resolve();
  if (ppState === "loading" && ppP) return ppP;
  ppState = "loading";
  return ppP = (async () => {
    try { playPosters = JSON.parse(await fetchText("data/play-posters.json") || "{}") || {}; } catch { playPosters = {}; }
    ppState = "done";
  })();
}
let lvPostersFor = "";
async function loadLeavingPosters() {
  const want = leavingData.checked || "";
  if (!want || lvPostersFor === want || !leavingItems.length || leavingItems.every(x => x.poster)) return;
  lvPostersFor = want;
  let j = {};
  try { j = JSON.parse(await fetchText("data/leaving-posters.json") || "{}") || {}; } catch {}
  if (j.checked !== want || !Array.isArray(j.posters)) return;          // from another check: wait for the matching one
  leavingItems.forEach((x, n) => { if (!x.poster && j.posters[n]) x.poster = j.posters[n]; });
  render();
}
// Minutes of TV in a season: episodes × typical episode length (from the details), or null if unknown.
function seasonMins(s) {
  const d = detailOf(s), n = d.episodes && d.episodes[String(s.season)];
  return n && d.ep_runtime ? n * d.ep_runtime : null;
}
function colPartAt(ref) {
  const [cid, idx] = String(ref).split("|"), c = collectionsData[cid], p = c && c.parts[+idx];
  return p ? { kind: "listitem", type: "Movie", title: p.title, year: p.year, tmdb: p.tmdb, poster: p.poster } : null;
}
const seenPart = p => movies.some(m => { const t = detailOf(m).tmdb; return t ? t === `movie/${p.tmdb}` : normTitle(m.title) === normTitle(p.title) && String(m.year) === p.year; });
const CERT_HINT = { G: "General audiences", PG: "Parental guidance suggested", "PG-13": "Parents strongly cautioned (13+)", R: "Restricted (under 17 with a parent)", "NC-17": "Adults only",
  "TV-Y": "All children", "TV-Y7": "Ages 7+", "TV-G": "General audience", "TV-PG": "Parental guidance suggested", "TV-14": "Ages 14+", "TV-MA": "Mature audiences (17+)" };
function openAttrs(i) {
  const ref = i.kind === "suggest" ? i.tmdb : i.kind === "arrival" ? i.key : i.kind === "jfplay" ? i.jk : i.row;
  return `data-dk="${esc(i.kind)}" data-dr="${esc(ref)}" aria-label="Details for ${esc(i.title)}"`;
}
function itemFrom(kind, ref) {
  return kind === "movie" ? movieByRow(+ref) : kind === "season" ? seasons[+ref] : kind === "towatch" ? towatch[+ref]
    : kind === "suggest" ? suggestions.find(s => s.tmdb === ref) : kind === "arrival" ? arrivals.find(a => a.key === ref)
    : kind === "listitem" ? listItemAt(ref) : kind === "colpart" ? colPartAt(ref) : kind === "leaving" ? leavingItems[+ref]
    : kind === "jfplay" ? ((jfQueue().find(x => x.p.k === ref) || {}).item || null) : null;
}
function listItemAt(ref) {
  const [id, idx] = String(ref).split("|"), l = lists.find(x => x.id === id), x = l && l.items[+idx];
  return x ? { ...x, kind: "listitem", list: l.name } : null;
}
// The details panel remembers the list you opened it from (the titles around the one you clicked, in order on the page),
// so ↑ ↓ (or the arrows in its header) go to the previous / next title without closing it.
let detailCtx = null;
const ctxRef = i => i.kind === "suggest" ? i.tmdb : i.kind === "arrival" ? i.key : i.kind === "jfplay" ? i.jk : i.row;
document.addEventListener("click", e => {
  const b = e.target.closest("[data-dk]");
  if (!b) return;
  const i = itemFrom(b.dataset.dk, b.dataset.dr);
  if (!i) return;
  e.preventDefault();
  detailCtx = null;
  const box = b.closest("table, .lgrid-items, .unr-grid, .pick-grid, .go-body, .wall-grid, .rv-top, .top-list, .card, section");
  if (box && !b.closest("dialog")) {
    const refs = [], seen = new Set();
    box.querySelectorAll("[data-dk]").forEach(x => { const k = x.dataset.dk + "|" + x.dataset.dr; if (!seen.has(k) && x.offsetParent !== null) { seen.add(k); refs.push([x.dataset.dk, x.dataset.dr]); } });
    const at = refs.findIndex(([k, r]) => k === b.dataset.dk && r === b.dataset.dr);
    if (refs.length > 1 && at >= 0) detailCtx = { refs, at };
  }
  openDetail(i);
});
function detailStep(d) {
  if (!detailCtx) return;
  const at = detailCtx.at + d; if (at < 0 || at >= detailCtx.refs.length) return;
  const it = itemFrom(...detailCtx.refs[at]); if (!it) return;
  detailCtx.at = at; openDetail(it, true);
}
detailDlg.addEventListener("keydown", e => {
  if (!detailCtx || e.target.closest("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "ArrowDown") { e.preventDefault(); detailStep(1); } else if (e.key === "ArrowUp") { e.preventDefault(); detailStep(-1); }
});
detailDlg.addEventListener("close", () => { detailCtx = null; });
// Phone: the panel is a sheet from the bottom; drag its top edge down to close it.
(() => {
  let y0 = null, dy = 0;
  detailDlg.addEventListener("touchstart", e => { if (window.innerWidth > 760 || detailDlg.scrollTop > 0 || !e.target.closest(".dt-grab, .dlg-head, .dt-hero")) { y0 = null; return; } y0 = e.touches[0].clientY; dy = 0; }, { passive: true });
  detailDlg.addEventListener("touchmove", e => { if (y0 === null) return; dy = Math.max(0, e.touches[0].clientY - y0); detailDlg.style.transform = dy ? `translateY(${dy}px)` : ""; }, { passive: true });
  detailDlg.addEventListener("touchend", () => { if (y0 === null) return; detailDlg.style.transition = "transform .2s"; detailDlg.style.transform = ""; if (dy > 110) detailDlg.close(); setTimeout(() => { detailDlg.style.transition = ""; }, 220); y0 = null; });
})();
const sameShow = (a, b) => (/^tt\d+$/.test(a.imdb || "") && /^tt\d+$/.test(b.imdb || "")) ? a.imdb === b.imdb : normTitle(a.title) === normTitle(b.title);
// Everything you have on one title: every time you logged it, its To Watch entry, a suggestion.
function related(i) {
  const tv = isTVItem(i);
  const logs = tv ? seasons.filter(s => sameShow(s, i)).sort((a, b) => a.season - b.season)
    : movies.filter(m => sameMovie(m, i)).sort((a, b) => (a.date || new Date(a.countYear, 0, 1)) - (b.date || new Date(b.countYear, 0, 1)));
  const same = x => isTVItem(x) === tv && (tv ? sameShow(x, i) : sameMovie(x, i));
  const listed = i.kind === "towatch" ? i : towatch.find(same);
  const sugg = i.kind === "suggest" || i.kind === "arrival" ? i : suggestions.find(same);
  return { tv, logs, listed, sugg };
}
const imdbLink = id => `https://www.imdb.com/title/${id}/`;
const plainDate = d => fmtDate(d, true);
// Box office (movies): budget, US & Canada and worldwide gross, from the daily details refresh.
const boMoney = n => n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M` : `$${Math.round(n / 1e3)}K`;
function boxOfficeHTML(bo) {
  if (!bo || !(bo.b || bo.u || bo.w)) return "";
  const cell = (label, v, full) => v ? `<div class="bo-c"><small>${label}</small><b title="${full ? "$" + v.toLocaleString() : ""}">${boMoney(v)}</b></div>` : "";
  const ratio = bo.b && bo.w ? bo.w / bo.b : null;
  const at = bo.at ? parseISO(bo.at) : null;
  const recent = bo.r && daysUntil(parseISO(bo.r)) > -183;
  return `<dt>Box office</dt><dd><div class="bo">${cell("Budget", bo.b, true)}${cell("US &amp; Canada", bo.u, true)}${cell("Worldwide", bo.w, true)}</div>
    ${ratio || (recent && at) ? `<small class="bo-note${ratio ? (ratio >= 2.5 ? " up" : ratio < 1.5 ? " down" : "") : ""}">${[ratio ? `${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}× its budget worldwide` : "",
      recent && at ? `updated ${fmtDate(at)}` : ""].filter(Boolean).join(" · ")}</small>` : ""}</dd>`;
}
// ---------- Stars in the details window ----------
// What the stars change: a log entry (the one you opened, else your latest), a Seen it title, or (not seen yet)
// they mark it Seen it with that rating. A To Watch title opens Log it with the rating filled in instead.
function detailRateTarget(i, { tv, logs, listed, d }) {
  const done = x => x.kind === "movie" ? x.state !== "Watching" : x.state !== "Watching" || Number.isFinite(x.rating);
  if ((i.kind === "movie" || i.kind === "season") && logs.includes(i)) return { mode: "log", x: i, others: logs.filter(x => x !== i && Number.isFinite(x.rating)) };
  const ls = logs.filter(done);
  if (ls.length) {
    const latest = [...ls].sort((a, b) => ((tv ? a.finish : a.date) || 0) - ((tv ? b.finish : b.date) || 0) || a.row - b.row).pop();
    return { mode: "log", x: latest, others: ls.filter(x => x !== latest && Number.isFinite(x.rating)) };
  }
  if (logs.length) return null;                                    // only in progress: rate it when you finish
  if (listed) return { mode: "towatch", x: listed };
  const tm = /^\d+$/.test(String(i.tmdb || "")) ? String(i.tmdb) : d.tmdb && /^(movie|tv)\/\d+$/.test(d.tmdb) ? d.tmdb.split("/")[1] : "";
  if (!tm) return null;
  const type = tv ? "TV" : "Movie", e = hiddenFind("seen", tm, type);
  return { mode: "seen", tmdb: tm, type, title: i.title, year: String(i.year || d.year || "").slice(0, 4), poster: posterOk(i.poster) ? i.poster : (d.poster || ""),
    rating: e && Number.isFinite(+e.rating) && +e.rating > 0 ? +e.rating : null, onSeen: !!e, seasons: (e && e.seasons) || [], skip: (e && e.skip) || [], of: (e && +e.of) || +d.seasons || 0 };
}
function detailRateHTML(t) {
  if (!t) return "";
  const r = t.mode === "log" ? (Number.isFinite(t.x.rating) ? t.x.rating : null) : t.mode === "seen" ? t.rating : null;
  const who = t.mode === "log" && t.x.kind === "season" ? ` · S${t.x.season}` : "";
  const num = v => `${Math.round(v) / 2}★`;
  const label = r != null ? `<b>${num(r)}</b>${t.mode === "seen" ? " · seen before" : " · your rating"}${who}`
    : t.mode === "log" ? `Rate it${who}` : t.mode === "towatch" ? "Watched it? Rate it" : t.onSeen ? "Rate it · seen before" : "Seen it? Rate it";
  const prev = t.mode === "log" && t.others && t.others.length ? ` <small class="dr-prev">(${t.others.map(o => `${o.kind === "season" ? `S${o.season} ` : ""}${num(o.rating)}`).join(", ")} before)</small>` : "";
  return `<span class="dt-rate" data-drate>
      <span class="hs-stars" role="slider" tabindex="0" aria-label="Your rating" aria-valuemin="0" aria-valuemax="10" aria-valuenow="${r || 0}"
        title="Click to rate · left half of a star for ½"><i style="width:${(r || 0) * 10}%"></i></span>
      <small class="dr-l">${label}${prev}</small>
      ${r != null && t.mode === "seen" ? `<button class="lnk dr-clear" type="button" data-drclear>clear</button>` : ""}</span>
    ${t.mode === "seen" && t.onSeen && t.type === "TV" ? (() => {
      const ss = new Set(t.seasons || []), sk = new Set(t.skip || []), n = Math.max(t.of || 0, ...ss, ...sk, 1) + (t.of ? 0 : 1);
      return `<div class="dt-seasons" data-dseasons><span class="tiny">Seasons</span>${Array.from({ length: n }, (_, k) => k + 1).map(k => ssChip(k, ss, sk, "data-sschip")).join("")}
        <span class="tiny">${t.of ? "" : "season count not known yet · "}tap: seen ✓ → skipped → clear</span></div>`; })() : ""}`;
}
function wireDetailRate(box, t, opened) {
  const w = box.querySelector("[data-drate]");
  if (!w || !t) return;
  const st = w.querySelector(".hs-stars"), fill = st.querySelector("i");
  const cur = () => +st.getAttribute("aria-valuenow") || 0;
  const at = e => { const r = st.getBoundingClientRect(), px = Math.min(Math.max(e.clientX - r.left, 0), r.width - 1); return Math.min(10, Math.max(1, Math.ceil(px / r.width * 10))); };
  st.onmousemove = e => { fill.style.width = `${at(e) * 10}%`; };
  st.onmouseleave = () => { fill.style.width = `${cur() * 10}%`; };
  st.onclick = e => saveDetailRate(t, at(e), opened);
  st.onkeydown = e => {
    if (/^[1-5]$/.test(e.key)) { e.preventDefault(); saveDetailRate(t, +e.key * 2, opened); }
    if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); saveDetailRate(t, Math.min(10, Math.round(cur()) + 1), opened); }
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); if (cur() > 1) saveDetailRate(t, Math.round(cur()) - 1, opened); }
  };
  const c = w.querySelector("[data-drclear]");
  if (c) c.onclick = () => saveDetailRate(t, null, opened);
  box.querySelectorAll("[data-sschip]").forEach(b => b.onclick = () => {
    const k = +b.dataset.sschip, set = new Set(t.seasons || []), sk = new Set(t.skip || []);
    ssCycle(k, set, sk);
    saveSeenSeasons(t, ssSorted(set), ssSorted(sk));
  });
}
async function saveDetailRate(t, r, opened) {
  if (!getToken()) { detailDlg.close(); openDlg(addForm); return; }
  const again = () => { if (detailDlg.open && lastDetail === opened) openDetail(opened); };
  if (t.mode === "towatch") {                        // watched it: log it, rating filled in
    detailDlg.close(); openWatched(t.x);
    const f = t.x.type === "TV" ? $("#t-rating") : $("#m-rating");
    if (f) { f.value = String(r); syncStarPickers(); }
    return;
  }
  if (t.mode === "log") {
    const x = t.x, before = x.rating, what = x.kind === "season" ? `${x.title} season ${x.season}` : x.title;
    x.rating = r == null ? NaN : r; again(); render();
    try {
      await submitIssue(`Rate entry: ${what}`, null, [["Kind", x.kind === "season" ? "TV" : "Movie"], ["Row", String(x.row)], ["Original", JSON.stringify(x.orig)], ["Rating", r == null ? "" : String(r)]],
        r == null ? `${what} (rating cleared)` : `${what} · ${starsText(r)}`);
    } catch (ex) { x.rating = before; again(); render(); alertBox(`Couldn't rate ${esc(what)}: ${esc(ex.message)}`); }
    return;
  }
  // Seen it (already there: change the rating; not there yet: mark it Seen it with this rating)
  const p = hidPending(), snap = JSON.stringify(p);
  if (t.onSeen) {
    p.rate = (p.rate || []).filter(e => e.tmdb !== t.tmdb); p.rate.push({ tmdb: t.tmdb, r: r || 0, t: Date.now() }); saveHidPending(p);
  } else {
    noteHidden({ tmdb: t.tmdb, title: t.title, type: t.type, year: t.year, poster: t.poster }, "seen"); ratePending(t.tmdb, r);
  }
  again(); renderSuggestCount(); if (state.view === "overview") { renderUnrated(); renderHidSecs(); }
  try {
    if (t.onSeen) await submitIssue(`Rate seen: ${t.title}`, null, [["Title", t.title], ["TMDB ID", t.tmdb], ["Type", t.type], ["Rating", r ? String(r) : ""]], r ? `${t.title} · ${starsText(r)}` : `${t.title} (rating cleared)`);
    else await submitIssue(`Dismiss suggestion: ${t.title}`, null, [["Title", t.title], ["TMDB ID", t.tmdb], ["Reason", "seen"], ["Type", t.type], ["Year", t.year], ["Poster", posterOk(t.poster) ? t.poster : ""], ["Rating", String(r)]],
      `${t.title} (seen it) · ${starsText(r)}`);
  } catch (ex) { try { saveHidPending(JSON.parse(snap)); } catch {} again(); renderSuggestCount(); alertBox(`Couldn't rate ${esc(t.title)}: ${esc(ex.message)}`); }
}

// The details panel picks up the poster's main color: a glow behind it, the poster's shadow and the main button.
// Worked out in the browser from a small copy of the poster; posters that can't be read (no CORS) leave it plain.
const tintCache = new Map();
const PC_KEY = "watchlog-pcolors";
let pcStore = null, pcSaveT = null;
const pcGet = () => { if (!pcStore) { try { pcStore = JSON.parse(localStorage.getItem(PC_KEY) || "{}") || {}; } catch { pcStore = {}; } } return pcStore; };
const pcPut = (url, c) => { pcGet()[url] = c || ""; clearTimeout(pcSaveT); pcSaveT = setTimeout(() => {
  try { const k = Object.keys(pcStore); if (k.length > 4000) k.slice(0, k.length - 4000).forEach(x => delete pcStore[x]); localStorage.setItem(PC_KEY, JSON.stringify(pcStore)); } catch {} }, 800); };
// Known color right away ("r, g, b"), "" if the poster had none, undefined if not worked out yet.
const pcKnown = url => pcGet()[url];
function posterTint(url) {
  if (!url) return Promise.resolve(null);
  if (tintCache.has(url)) return tintCache.get(url);
  if (pcKnown(url) !== undefined) { const p0 = Promise.resolve(pcKnown(url) || null); tintCache.set(url, p0); return p0; }
  const p = new Promise(res => {
    const im = new Image(); im.crossOrigin = "anonymous"; im.referrerPolicy = "no-referrer";
    im.onload = () => {
      try {
        const W = 24, H = 36, c = document.createElement("canvas"); c.width = W; c.height = H;
        const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(im, 0, 0, W, H);
        const d = x.getImageData(0, 0, W, H).data;
        let r = 0, g = 0, b = 0, w = 0;
        for (let k = 0; k < d.length; k += 4) {          // favor colorful, mid-bright pixels over black, white and gray
          const R = d[k], G = d[k + 1], B = d[k + 2], mx = Math.max(R, G, B), mn = Math.min(R, G, B), sat = mx - mn;
          const wt = sat * sat * (mx > 30 && mn < 235 ? 1 : 0.05) + 1;
          r += R * wt; g += G * wt; b += B * wt; w += wt;
        }
        const tc = tintNorm(r / w, g / w, b / w); pcPut(url, tc); res(tc);
      } catch { res(null); }
    };
    im.onerror = () => { pcPut(url, ""); res(null); };
    im.src = url.replace(/\/w(342|500|780|original)\//, "/w92/");
  });
  tintCache.set(url, p); return p;
}
// Keep the color readable: enough saturation to be a color, light enough to glow, dark enough for white text on it.
function tintNorm(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, dd = mx - mn;
  let h = 0, sat = dd ? dd / (1 - Math.abs(2 * l - 1)) : 0;
  if (dd) h = mx === r ? ((g - b) / dd) % 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4;
  h = (h * 60 + 360) % 360;
  if (sat < 0.12) return null;                          // basically gray: leave the panel plain
  sat = Math.min(0.85, Math.max(0.5, sat));
  const L = 0.45, C = (1 - Math.abs(2 * L - 1)) * sat, X = C * (1 - Math.abs((h / 60) % 2 - 1)), m = L - C / 2;
  const [R, G, B] = h < 60 ? [C, X, 0] : h < 120 ? [X, C, 0] : h < 180 ? [0, C, X] : h < 240 ? [0, X, C] : h < 300 ? [X, 0, C] : [C, 0, X];
  return [R, G, B].map(v => Math.round((v + m) * 255)).join(", ");
}
function detailTint(poster) {
  const body = $("#detail-body"), tok = (detailTint.n = (detailTint.n || 0) + 1);
  detailDlg.classList.remove("tinted"); detailDlg.style.removeProperty("--tint");
  if (!poster) return;
  posterTint(poster).then(c => {
    if (tok !== detailTint.n || !c) return;
    detailDlg.style.setProperty("--tint", c); detailDlg.classList.add("tinted");
  });
}
if (matchMedia("(hover: hover) and (pointer: fine)").matches && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const TILT = ".pbtn img, .pick-tile img, .cw-mini img";
  let cur = null;
  const reset = el => { el.classList.remove("tilt-on"); el.classList.add("tilt-off"); el.style.transform = ""; };
  document.addEventListener("pointermove", e => {
    const el = e.target.closest && e.target.closest(".pbtn, .pick-tile, .cw-mini");
    const img = el && el.querySelector("img");
    if (cur && cur !== img) { reset(cur); cur = null; }
    if (!img || !img.matches(TILT)) return;
    const r = img.getBoundingClientRect(), px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
    img.classList.add("tilt-on"); img.classList.remove("tilt-off");
    img.style.transform = `perspective(700px) rotateY(${(px * 10).toFixed(2)}deg) rotateX(${(-py * 10).toFixed(2)}deg) scale(1.03)`;
    cur = img;
  }, { passive: true });
  document.addEventListener("pointerleave", () => { if (cur) { reset(cur); cur = null; } });
}
// "Sep 24, 2025" (future: "Dec 25, 2026 · in 7 days")
function relDate(iso) {
  const d = parseISO(String(iso).slice(0, 10)); if (!d || isNaN(d)) return String(iso);
  const s = d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), n = daysUntil(d);
  return n > 0 ? `${s} · in ${plural(n, "day")}` : s;
}
function openDetail(i, fromStep) {
  if (!fromStep && detailCtx) { const cur = detailCtx.refs[detailCtx.at]; if (!cur || cur[0] !== i.kind || String(cur[1]) !== String(ctxRef(i))) detailCtx = null; }
  lastDetail = i;
  if (needExtra(i) && extraState !== "loading") loadExtraDetails().then(() => { if (detailDlg.open && lastDetail === i) openDetail(i); });
  simFor(i);
  if (!whereState) loadWhere().then(() => { if (detailDlg.open && lastDetail === i) openDetail(i); });
  if (needSeenDetails(i) && seenDState !== "loading") loadSeenDetails().then(() => { if (detailDlg.open && lastDetail === i) openDetail(i); });
  const { tv, logs, listed, sugg } = related(i);
  const all = [i, ...logs, listed, sugg].filter(Boolean);
  const pick = f => { for (const x of all) { const v = f(x); if (v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length) && !Number.isNaN(v)) return v; } return null; };
  const d = Object.assign({}, ...all.map(detailOf).reverse());       // the clicked item's details win
  const imdb = pick(x => /^tt\d+$/.test(x.imdb || "") ? x.imdb : null) || (/^tt\d+$/.test(d.imdb || "") ? d.imdb : null);
  const poster = pick(x => posterOk(x.poster) ? x.poster : null);
  const year = tv ? pick(x => x.aired) || pick(x => x.year) : pick(x => x.year);
  const runtime = pick(x => x.runtime) || d.runtime || null, genres = pick(x => x.genres) || d.genres || null, country = pick(x => x.country) || d.country || null;
  const imdbRating = pick(x => Number.isFinite(x.imdbRating) ? x.imdbRating : null) ?? (parseFloat(d.imdbr) || null);
  const directors = d.crew && d.crew.length ? d.crew : pick(x => x.directors) || [];
  const cast = d.cast && d.cast.length ? d.cast : pick(x => x.actors) || [];
  const rated = logs.filter(x => Number.isFinite(x.rating));
  const mine = myServices();
  const stream = listed || sugg;
  const link = stream && stream.link;
  const editable = !!slug;
  const who = names => names.map(n => `<button class="who" type="button" data-who="${esc(n)}" title="Search everything for ${esc(n)}">${esc(n)}</button>`).join(", ");

  const meta = [tv ? (d.seasons ? `TV · ${plural(d.seasons, "season")}` : "TV") : "Movie",
    runtime ? (tv ? `${runtime}m episodes` : fmtRuntime({ runtime })) : tv && d.ep_runtime ? `${d.ep_runtime}m episodes` : "",
    genres && genres.length ? genres.join(", ") : "", country || ""].filter(Boolean).join(" · ");
  const writers = !tv && d.writers && d.writers.length ? d.writers : [];
  const col = !tv && d.collection ? collectionsData[String(d.collection.id)] : null;
  const colSeen = col ? col.parts.filter(seenPart).length : 0;
  const kws = d.keywords || [];
  const before = rated.length ? null : seenBeforeRating(i);

  const history = logs.map(x => {
    let line;
    if (tv) {
      const when = x.state === "Watching" ? `watching since ${plainDate(x.start) || "—"}` : x.state === "Dropped" ? `dropped ${plainDate(x.finish)}`.trim() : `finished ${plainDate(x.finish)}`.trim();
      line = `<b>Season ${x.season}</b>${d.seasons ? ` <small>of ${d.seasons}</small>` : ""} · ${esc(when)}${Number.isFinite(x.rating) ? ` · ${starsHTML(x.rating)}` : ""}`;
    } else {
      line = `${x.date ? `Watched ${esc(plainDate(x.date))}` : `Logged in ${x.countYear}`}${Number.isFinite(x.rating) ? ` · ${starsHTML(x.rating)}` : ""}${x.status && x.status !== "New" ? ` · ${esc(x.status)}` : ""}`;
    }
    const acts = editable ? (tv && x.state === "Watching"
        ? `<button class="btn ghost" type="button" data-dfinish="${x.row}">Finish</button><button class="btn ghost" type="button" data-ddrop="${x.row}">Drop</button>` : "")
      + `<button class="edit-btn" type="button" data-dedit="${x.kind}:${x.row}" aria-label="Edit" title="Edit or delete">✎</button>` : "";
    const on = (x.on || "").trim(), onTxt = !on || /^unsure$/i.test(on) ? "" : /theat|cinema/i.test(on) ? "🎟 in theaters" : `on ${canonService(on)}`;
    if (onTxt) line += ` · <span class="dt-on">${esc(onTxt)}</span>`;
    return `<li><span>${line}${x.note ? `<span class="dnote">📝 ${esc(x.note)}</span>` : ""}</span>${acts}</li>`;
  });
  if (listed) history.push(`<li><span>On your To Watch list${listed.added ? ` since ${esc(plainDate(listed.added))}` : ""}${listed.next ? ` · <span class="nextup" style="margin-left:0">★ Next up</span>` : ""}${listed.notes ? ` · ${esc(listed.notes)}` : ""}</span>
    ${editable ? `<button class="edit-btn" type="button" data-dedit="towatch:${listed.row}" aria-label="Edit To Watch entry" title="Edit or delete">✎</button>` : ""}</li>`);
  const ns = tv ? nsFor(i) : null;
  const lvx = leavingFor(i);
  if (lvx) history.push(`<li><span>⏳ Leaves <b>${esc(lvx.service)}</b> ${esc(whenLeaving(lvx.date))}</span></li>`);
  if (ns) history.push(`<li><span>🆕 <b>Season ${ns.season}</b> ${esc(nsWhen(ns))}</span>${editable && ns.status === "out" ? `<button class="btn ghost" type="button" data-dstart>Start S${ns.season}</button>` : ""}</li>`);
  const inLists = lists.filter(l => l.items.some(x => sameListItem(x, i)));
  if (inLists.length) history.push(`<li><span>On ${inLists.length === 1 ? "your list" : "your lists"} ${inLists.map(l => `<button class="who" type="button" data-dlist="${esc(l.id)}">${esc(l.name)}</button>`).join(", ")}</span></li>`);
  if (!logs.length && !listed && sugg) history.push(sugg.kind === "arrival"
    ? `<li><span>New on ${esc(sugg.newOn.join(", "))} ${sugg.newOn.includes(JF) ? "" : "this week"}${Number.isFinite(sugg.tmdbRating) && sugg.votes ? ` · TMDB ★ ${sugg.tmdbRating.toFixed(1)}` : ""}</span></li>`
    : `<li><span>Suggested for you${sugg.because.length ? ` because you liked ${esc(sugg.because.join(", "))}` : ""}</span></li>`);

  const services = !stream ? [] : stream === sugg && mine.size ? stream.streaming.filter(sv => mine.has(sv.toLowerCase())) : stream.streaming;
  const badges = services.length ? [...services].sort((a, b) => mine.has(b.toLowerCase()) - mine.has(a.toLowerCase()))
    .map(sv => { const cls = !mine.size ? "" : mine.has(sv.toLowerCase()) ? " mine" : " other";
      return svcBadge(stream, sv, cls); }).join("") : "";

  const acts = [];
  if (editable && listed) acts.push(`<button class="btn" type="button" data-dwatched="${listed.row}">Watched it</button>`);
  if (editable && !listed && sugg && !logs.length) acts.push(sugg.kind === "arrival"
    ? `<button class="btn" type="button" data-darr="${esc(sugg.key)}">+ To Watch</button>`
    : `<button class="btn" type="button" data-dsugg="${esc(sugg.tmdb)}">+ To Watch</button>`);
  if (editable && !listed && logs.length && !tv) acts.push(`<button class="btn ghost" type="button" data-dagain>+ To Watch (rewatch)</button>`);
  if (editable && !listed && !sugg && !logs.length) acts.push(`<button class="btn" type="button" data-dnew>+ To Watch</button>`);
  if (editable) acts.push(`<button class="btn ghost" type="button" data-dtolist>＋ List</button>`);
  if (editable && !listed) acts.push(`<button class="btn ghost dlog-btn" type="button" data-dlog>✓ ${logs.length ? "Log again" : "Log it"}</button>`);
  const niTm = /^\d+$/.test(String(i.tmdb || "")) ? String(i.tmdb) : (String(d.tmdb || "").match(/^(?:movie|tv)\/(\d+)$/) || [])[1] || "";
  if (editable && !logs.length && (niTm || listed) && !(niTm && (hiddenFind("seen", niTm, tv ? "TV" : "Movie") || hiddenFind("dismissed", niTm, tv ? "TV" : "Movie"))))
    acts.push(`<button class="btn ghost dni-btn" type="button" data-dnotint title="Not interested: it won't be suggested again${listed ? ", and it comes off To Watch" : ""}">🚫 Not interested</button>`);

  const liked = isLiked(i), sims = (d.similar || simOf(all)).slice(0, 10);
  const simSeen = c => seenCredit({ id: c.id, k: c.k, t: c.t, y: c.y });
  $("#detail-body").classList.toggle("has-bd", !!d.backdrop);
  $("#detail-body").style.setProperty("--bd", d.backdrop ? `url("${d.backdrop.replace(/"/g, "")}")` : "none");
  $("#detail-body").innerHTML = `<div class="dt">
    <div class="dt-poster">${poster ? `<img src="${esc(poster)}" alt="" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'thumb'}))">` : `<span class="thumb"></span>`}</div>
    <div class="dt-body">
      <div class="dlg-head"><h2 id="dt-title" tabindex="-1">${esc(i.title)}${year ? ` <small>(${esc(year)})</small>` : ""}</h2>
        <div class="dt-likes">${editable ? `<button class="likebtn${liked ? " on" : ""}" type="button" data-dlike aria-pressed="${liked}" title="${liked ? "Unlike" : "Like"}">${liked ? "❤️" : "♡"}<span class="hide-sm"> ${liked ? "Liked" : "Like"}</span></button>`
          : liked ? `<span class="likebtn on" title="Liked">❤️</span>` : ""}
        ${detailCtx ? `<span class="dt-nav"><button type="button" class="ib" data-dstep="-1" aria-label="Previous title (↑)" title="Previous (↑)"${detailCtx.at ? "" : " disabled"}>↑</button><small>${detailCtx.at + 1}/${detailCtx.refs.length}</small><button type="button" class="ib" data-dstep="1" aria-label="Next title (↓)" title="Next (↓)"${detailCtx.at < detailCtx.refs.length - 1 ? "" : " disabled"}>↓</button></span>` : ""}
        <button class="x" type="button" data-close aria-label="Close">×</button></div></div>
      ${d.original ? `<p class="dt-orig" lang="">${esc(d.original)}</p>` : ""}
      ${theaterLine(i) ? `<p class="dt-theater">${theaterLine(i)}</p>` : ""}
      <p class="dt-meta">${d.rated ? `<span class="rated" title="${esc(CERT_HINT[d.rated] || "Age rating")}">${esc(d.rated)}</span> ` : ""}${esc(meta)}</p>
      ${d.tagline ? `<p class="dt-tag">${esc(d.tagline)}</p>` : ""}
      ${d.plot ? `<p class="dt-plot">${esc(d.plot)}</p>` : `<p class="dt-plot none">No plot summary yet. It's added the next time the daily refresh runs${imdb || i.tmdb ? "" : " (this title needs an IMDb link first)"}.</p>`}
      <dl class="dt-facts">
        ${directors.length ? `<dt>${tv ? "Created by" : "Directed by"}</dt><dd>${who(directors)}</dd>` : ""}
        ${!tv && d.released ? `<dt>Released</dt><dd>${esc(relDate(d.released))}${d.us_rel ? ` <span class="dt-dim">· US ${esc(relDate(d.us_rel))}</span>` : ""}</dd>` : ""}
        ${writers.length ? `<dt>Written by</dt><dd>${who(writers)}</dd>` : ""}
        ${cast.length ? `<dt>Cast</dt><dd>${who(cast.slice(0, 8))}</dd>` : ""}
        ${rated.length || before || imdbRating || d.rt || d.mc ? `<dt>Ratings</dt><dd>${[rated.length ? `You: ${rated.map(x => starsHTML(x.rating)).join(" ")}` : before ? `<span title="Rated when you marked it Seen it; not counted toward a year">You (seen before): ${starsHTML(before)}</span>` : "", imdbRating ? `IMDb: ${(+imdbRating).toFixed(1)}` : "",
            d.rt ? `<span title="Rotten Tomatoes (critics)">🍅 ${esc(d.rt)}</span>` : "", d.mc ? `<span title="Metacritic">Metacritic: ${esc(d.mc)}</span>` : ""].filter(Boolean).join(" · ")}</dd>` : ""}
        ${d.awards ? `<dt>Awards</dt><dd>🏆 ${esc(d.awards)}</dd>` : ""}
        ${!tv ? boxOfficeHTML(d.bo) : ""}
        ${col ? `<dt>Collection</dt><dd><button class="who" type="button" data-dcol aria-expanded="false">${esc(col.name)}</button>
            <span class="tiny"> · you've seen ${colSeen} of ${col.parts.length}</span></dd>` : ""}
        ${kws.length ? `<dt>Keywords</dt><dd class="kw">${kws.map(k => `<button class="kwchip" type="button" data-kw="${esc(k)}" title="Your titles with this keyword">${esc(k)}</button>`).join("")}</dd>` : ""}
      </dl>
      ${col ? `<div class="dt-col" id="dt-col" hidden></div>` : ""}
      ${history.length ? `<div class="dt-sec"><h3>${logs.length || listed ? "Your history" : sugg ? "Why it's here" : "In WatchLog"}</h3><ul>${history.join("")}</ul></div>` : ""}
      ${whereHTML(i, d, stream, tv)}
      <div class="dt-links">
        ${d.trailer ? `<a class="btn ghost" href="${esc(d.trailer)}" target="_blank" rel="noopener" data-trailer>▶ Trailer</a>` : ""}
        ${imdb ? `<a class="btn ghost" href="${imdbLink(imdb)}" target="_blank" rel="noopener">IMDb</a>` : ""}
        ${/^tt\d+$/.test(imdb || "") ? `<a class="btn ghost" href="https://www.imdb.com/title/${imdb}/trivia/" target="_blank" rel="noopener" title="Trivia on IMDb">💡 Trivia</a>` : ""}
        ${editable ? detailRateHTML(detailRateTarget(i, { tv, logs, listed, d })) : ""}
      </div>
      ${editable && listed && tv && !logs.length ? twSeasonsHTML(listed, d) : ""}
      ${acts.length ? `<div class="dt-acts">${acts.join("")}</div>` : ""}
      <div class="rc-foot" aria-hidden="true"><div class="rc-rw">BE KIND · REWIND</div></div>
    </div></div>
    ${sims.length ? `<div class="dt-sim"><h3>More like this</h3><div class="pick-grid">${sims.map((c, n) => `<div class="ps-tile${simSeen(c) ? " seen" : ""}">
        <button class="pick-tile" type="button" data-dsim="${n}" title="${esc(c.t)}${c.y ? ` (${c.y})` : ""}">${c.p ? `<img src="${esc(c.p)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="wph">${esc(c.t)}</span>`}
        ${simSeen(c) ? `<span class="lcheck" title="Seen">✓</span>` : ""}<span class="pick-t">${esc(c.t)}${c.y ? ` <small>${esc(c.y)}</small>` : ""}</span></button>
        ${editable && !simSeen(c) && !towatch.some(t => (t.tmdb && t.tmdb === c.id) || normTitle(t.title) === normTitle(c.t)) ? `<button class="ps-add" type="button" data-dsimadd="${n}">+ To Watch</button>` : ""}</div>`).join("")}</div></div>` : ""}
    ${d.tmdb || d.plot ? `<p class="credit">Plot, cast and trailers from <a href="https://www.themoviedb.org/${esc(d.tmdb || "")}" target="_blank" rel="noopener">TMDB</a>.</p>` : ""}`;

  const box = $("#detail-body"), close = () => detailDlg.close();
  box.querySelector("[data-close]").onclick = close;
  box.querySelectorAll("[data-dstep]").forEach(b => b.onclick = () => detailStep(+b.dataset.dstep));
  box.querySelectorAll("[data-who]").forEach(b => b.onclick = () => openPerson(b.dataset.who));
  box.querySelectorAll("[data-trailer]").forEach(a => a.onclick = e => { if (playTrailer(a.href, i.title)) e.preventDefault(); });
  if (editable) wireDetailRate(box, detailRateTarget(i, { tv, logs, listed, d }), i);
  if (editable && listed && tv) box.querySelectorAll("[data-twss]").forEach(b => b.onclick = () => {
    const k = +b.dataset.twss, set = new Set(listed.seenSeasons || []), sk = new Set(listed.skipSeasons || []);
    ssCycle(k, set, sk);
    saveTwSeasons(listed, ssSorted(set), ssSorted(sk));
  });
  box.querySelectorAll("[data-dedit]").forEach(b => b.onclick = () => { const [k, r] = b.dataset.dedit.split(":"); close(); closeOverlays(); openEdit(itemFrom(k, r)); });
  box.querySelectorAll("[data-dfinish]").forEach(b => b.onclick = () => { const x = seasons[+b.dataset.dfinish]; close(); closeOverlays(); openFinish(x.title, x.season, "Finished"); });
  box.querySelectorAll("[data-ddrop]").forEach(b => b.onclick = () => { const x = seasons[+b.dataset.ddrop]; close(); closeOverlays(); openFinish(x.title, x.season, "Dropped"); });
  box.querySelectorAll("[data-dwatched]").forEach(b => b.onclick = () => { close(); closeOverlays(); openWatched(towatch[+b.dataset.dwatched]); });
  box.querySelectorAll("[data-dsugg]").forEach(b => b.onclick = async () => { await actOnSuggestion(b.dataset.dsugg, "add", b); b.textContent = "Added ✓"; });
  box.querySelectorAll("[data-darr]").forEach(b => b.onclick = async () => { await actOnArrival(b.dataset.darr, "add", b); b.textContent = "Added ✓"; });
  box.querySelectorAll("[data-dstart]").forEach(b => b.onclick = () => { close(); closeOverlays(); startSeason(ns); });
  box.querySelectorAll("[data-dtolist]").forEach(b => b.onclick = () => openToList(i));
  const likeAct = async (b, fn) => {
    if (!getToken()) { close(); openDlg(addForm); return; }
    b.disabled = true;
    try { await fn(i); openDetail(i); } catch (ex) { b.disabled = false; alertBox(esc(ex.message)); }
  };
  box.querySelectorAll("[data-dlike]").forEach(b => b.onclick = () => likeAct(b, toggleLike));
  const simItem = c => { const local = itemForCredit({ k: c.k, id: c.id, t: c.t, y: c.y });
    return local || { kind: "listitem", type: c.k === "tv" ? "TV" : "Movie", title: c.t, year: c.y, tmdb: c.id, poster: c.p.replace("/w185/", "/w342/") }; };
  box.querySelectorAll("[data-dsim]").forEach(b => b.onclick = () => openDetail(simItem(sims[+b.dataset.dsim])));
  box.querySelectorAll("[data-dsimadd]").forEach(b => b.onclick = async () => {
    if (!getToken()) { close(); openDlg(addForm); return; }
    b.disabled = true;
    try { await addToWatchQuick(simItem(sims[+b.dataset.dsimadd])); b.textContent = "Added ✓"; } catch (ex) { b.disabled = false; alertBox(esc(ex.message)); }
  });
  const cb = box.querySelector("[data-dcol]");
  if (cb) cb.onclick = () => {
    const panel = box.querySelector("#dt-col"), open = panel.hidden;
    panel.hidden = !open; cb.setAttribute("aria-expanded", String(open));
    if (!open) return;
    const cid = String(d.collection.id);
    panel.innerHTML = `<div class="pick-head"><b>${esc(col.name)}</b><span class="note">· seen ${colSeen} of ${col.parts.length}</span><span style="flex:1"></span>
        ${editable && !lists.some(l => l.name === col.name) ? `<button class="btn ghost" type="button" data-colist>＋ Make it a list</button>` : ""}</div>
      <div class="pick-grid">${col.parts.map((p, n) => `<button class="pick-tile" type="button" data-dk="colpart" data-dr="${esc(cid)}|${n}" title="${esc(p.title)}${p.year ? ` (${p.year})` : ""}">
        ${posterOk(p.poster) ? `<img src="${esc(p.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="wph">${esc(p.title)}</span>`}
        ${seenPart(p) ? `<span class="lcheck" title="Watched">✓</span>` : ""}
        <span class="pick-t">${esc(p.title)}${p.year ? ` <small>${esc(p.year)}</small>` : ""}</span></button>`).join("")}</div>`;
    const ml = panel.querySelector("[data-colist]");
    if (ml) ml.onclick = async () => {
      if (!getToken()) { close(); openDlg(addForm); return; }
      ml.disabled = true;
      const id = listSlugFor(col.name);
      try {
        await saveList(id, () => ({ id, name: col.name, note: "", created: todayISO(),
          items: col.parts.map(p => ({ title: p.title, type: "Movie", year: p.year, tmdb: p.tmdb, poster: p.poster, fresh: true })) }), `${col.name} (new list)`);
        ml.textContent = "List made ✓";
      } catch (ex) { ml.disabled = false; alertBox(`Couldn't make the list: ${esc(ex.message)}`); }
    };
  };
  box.querySelectorAll("[data-kw]").forEach(b => b.onclick = () => {
    const k = b.dataset.kw, has = x => (detailOf(x).keywords || []).includes(k);
    const items = [...movies, ...seasons].filter(has);
    openHighlight({ title: `Keyword: ${k}`, items, tab: items.some(x => x.kind === "movie") ? "movies" : "tv" });
  });
  box.querySelectorAll("[data-dlist]").forEach(b => b.onclick = () => { close(); closeOverlays(); openListId = b.dataset.dlist; listFilter = "all"; state.view = "lists"; render(); window.scrollTo({ top: 0 }); });
  // Log it from any details window: the usual log form, filled in from here (today's date, where you can watch it,
  // a rating you gave it on Seen it, the next season for a show you've logged before, Rewatch if it's in your log).
  // Not interested: mark it, then go to the next title in the list (or close if there's none).
  box.querySelectorAll("[data-dnotint]").forEach(b => b.onclick = async () => {
    if (!getToken()) { openDlg(addForm); return; }
    const x = { title: i.title || pick(z => z.title), type: tv ? "TV" : "Movie", year: String(year || "").slice(0, 4), tmdb: niTm, poster: poster || "" };
    if (detailCtx) {
      detailCtx.refs.splice(detailCtx.at, 1);
      if (detailCtx.refs.length) { detailCtx.at = Math.min(detailCtx.at, detailCtx.refs.length - 1); const nx = itemFrom(...detailCtx.refs[detailCtx.at]); if (nx) openDetail(nx, true); else close(); }
      else close();
    } else close();
    if (niTm) noteHidden(x, "dismissed");
    if (listed) twGone.add(twKey(listed));
    render(); renderSuggestCount(); renderHiddenButtons();
    try {
      if (niTm) await submitIssue(`Dismiss suggestion: ${x.title}`, null, [["Title", x.title], ["TMDB ID", niTm], ["Reason", "not interested"], ["Type", x.type], ["Year", x.year], ["Poster", posterOk(x.poster) ? x.poster : ""]],
        `${x.title} (not interested)`, { undo: true });
      if (listed) await submitIssue(`Delete to watch: ${listed.title}`, null, [["Row", String(listed.row)], ["Original", JSON.stringify(listed.orig)]], `removing ${listed.title} from To Watch`, niTm ? {} : { undo: true });
    } catch (ex) {
      if (niTm) unNoteHidden(niTm);
      if (listed) twGone.delete(twKey(listed));
      render(); renderSuggestCount(); renderHiddenButtons();
      if (!ex.undone) alertBox(`Couldn't update ${esc(x.title)}: ${esc(ex.message)}`);
    }
  });
  box.querySelectorAll("[data-dlog]").forEach(b => b.onclick = () => {
    const tm = /^\d+$/.test(String(i.tmdb || "")) ? String(i.tmdb) : d.tmdb && /^(movie|tv)\/\d+$/.test(d.tmdb) ? d.tmdb.split("/")[1] : "";
    const seenE = tm ? hiddenFind("seen", tm, tv ? "TV" : "Movie") : null, mineSet = myServices();
    const streaming = [...((stream && stream.streaming) || i.streaming || []), ...((seenE && seenE.s) || []).map(canonService)];
    const item = { title: i.title || pick(x => x.title), type: tv ? "TV" : "Movie", year: String(tv ? "" : year || "").slice(0, 4), imdb: imdb || "", poster: poster || "",
      streaming, notes: logs.length ? "rewatch" : "" };
    close(); closeOverlays(); openWatched(item);
    if (!(item.type === "TV" ? $("#t-on") : $("#m-on")).value) {
      const th = theaterOf(i);
      const jf = hasJellyfin() && (jellyfin.items || {})[jfKey({ imdb, title: item.title, year: item.year })] ? JF : "";
      const on = th && th.status === "now" ? "Theater" : jf || streaming.find(sv => mineSet.has(sv.toLowerCase())) || "";
      if (on) fillOn(item.type === "TV" ? "#t-on" : "#m-on", on);
    }
    if (tv) {
      const done = logs.filter(x => x.kind === "season").map(x => x.season), next = done.length ? Math.max(...done) + 1 : (seenE && seenE.seasons && seenE.seasons.length ? Math.max(...seenE.seasons) + 1 : 1);
      const sn = d.seasons ? Math.min(next, +d.seasons) : next;
      $("#t-season").value = sn;
      $("#t-status").value = done.includes(sn) ? "Rewatch" : "New";        // a new season of a show you've logged isn't a rewatch
    } else {
      const r = seenE && +seenE.rating > 0 ? +seenE.rating : null;
      if (r) { $("#m-rating").value = r; syncStarPickers(); }
    }
    if (typeof syncAdd === "function") syncAdd();
  });
  box.querySelectorAll("[data-dnew]").forEach(b => b.onclick = async () => {
    if (!getToken()) { close(); openDlg(addForm); return; }
    b.disabled = true;
    try {
      await submitIssue(`Add to watch: ${i.title}`, null, [["Title", i.title], ["Type", tv ? "TV" : "Movie"], ["Year", String(year || "").slice(0, 4)],
        ["Notes", ""], ["IMDb Link", imdb || ""], ["Priority", "none"], ...(i.tmdb ? [["TMDB ID", String(i.tmdb)]] : [])], `${i.title} (to your list)`);
      b.textContent = "Added ✓";
    } catch (ex) { b.disabled = false; alertBox(`Couldn't add ${esc(i.title)}: ${esc(ex.message)}`); }
  });
  box.querySelectorAll("[data-dagain]").forEach(b => b.onclick = async () => {
    if (!getToken()) { close(); openDlg(addForm); return; }
    b.disabled = true;
    try {
      await submitIssue(`Add to watch: ${i.title}`, null, [["Title", i.title], ["Type", "Movie"], ["Year", String(pick(x => x.year) || "")],
        ["Notes", "rewatch"], ["IMDb Link", imdb || ""], ["Priority", "none"]], `${i.title} (to your list)`);
      b.textContent = "Added ✓";
    } catch (ex) { b.disabled = false; alertBox(`Couldn't add ${esc(i.title)}: ${esc(ex.message)}`); }
  });
  detailTint(poster);
  if (!detailDlg.open) detailDlg.showModal();
  detailDlg.scrollTop = 0;
  $("#dt-title").focus({ preventScroll: true });
}
detailDlg.addEventListener("click", e => { if (e.target === detailDlg) detailDlg.close(); });

// ---------- New seasons (checked daily by the refresh workflow) ----------
let newSeasons = { shows: {} };
const NS_HIDE = "watchlog-ns-hide";
const nsHidden = () => { try { return new Set(JSON.parse(localStorage.getItem(NS_HIDE) || "[]")); } catch { return new Set(); } };
const nsId = e => `${e.imdb || e.show}:${e.season}`;
function newSeasonList() {
  const hide = nsHidden(), have = (e, n) => seasons.some(s => s.season >= n && sameShow(s, { imdb: e.imdb, title: e.show }));
  return Object.values(newSeasons.shows || {})
    .filter(e => e.upcoming && !hide.has(nsId(e)) && !have(e, e.season))   // only seasons seen coming; started since the last check: gone
    .sort((a, b) => (a.status !== "out") - (b.status !== "out") || (a.status === "out" ? (b.date || "").localeCompare(a.date || "") : (a.date || "9").localeCompare(b.date || "9")));
}
const nsFor = i => newSeasonList().find(e => sameShow({ imdb: e.imdb, title: e.show }, i));
function nsWhen(e) {
  const d = e.date ? parseISO(e.date) : null;
  if (e.status === "out") return `out ${d && (parseISO(todayISO()) - d) / 86400000 < 1 ? "today" : d ? `since ${fmtDate(d, d.getFullYear() !== new Date().getFullYear())}` : "now"}`;
  if (e.status === "dated") return `premieres ${fmtDate(d, d.getFullYear() !== new Date().getFullYear())}`;
  return "announced, no date yet";
}
function nsItem(e) {       // the show as an item the detail panel understands
  const logged = seasons.filter(s => sameShow(s, { imdb: e.imdb, title: e.show })).sort((a, b) => b.season - a.season);
  return logged[0] || { kind: "listitem", type: "TV", title: e.show, imdb: e.imdb, poster: e.poster };
}
function renderNewSeasons() {
  const el = $("#new-seasons"), list = newSeasonList(), out = list.filter(e => e.status === "out").length;
  $("#ns-count").textContent = out ? String(out) : "";
  if (!["all", "tv"].includes(state.view) || !list.length) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<div class="ns-head"><h2>New seasons</h2><span class="note">of shows you watch · checked daily</span></div>
    <div class="ns-row">${list.map(e => `<div class="ns ${e.status === "out" ? "is-out" : ""}">
      <button class="pbtn" type="button" data-ns="${esc(nsId(e))}" aria-label="Details for ${esc(e.show)}">${posterOk(e.poster) ? `<img src="${esc(e.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>
      <div class="ns-t"><button class="tlink" type="button" data-ns="${esc(nsId(e))}">${esc(e.show)}</button>
        <small><b>Season ${e.season}</b>${e.newer > 1 ? ` (+${e.newer - 1} more)` : ""} · ${esc(nsWhen(e))}</small>
        <span class="ns-a">${slug && e.status === "out" ? `<button class="btn ghost" type="button" data-nsstart="${esc(nsId(e))}">Start S${e.season}</button>` : ""}
          <button class="link" type="button" data-nshide="${esc(nsId(e))}" title="Hide this alert on this device">Hide</button></span></div>
    </div>`).join("")}</div>`;
  const byId = id => list.find(e => nsId(e) === id);
  el.querySelectorAll("[data-ns]").forEach(b => b.onclick = () => openDetail(nsItem(byId(b.dataset.ns))));
  el.querySelectorAll("[data-nsstart]").forEach(b => b.onclick = () => startSeason(byId(b.dataset.nsstart)));
  el.querySelectorAll("[data-nshide]").forEach(b => b.onclick = () => {
    const h = nsHidden(); h.add(b.dataset.nshide);
    try { localStorage.setItem(NS_HIDE, JSON.stringify([...h])); } catch {}
    renderNewSeasons();
  });
}
function startSeason(e) {
  if (!e) return;
  $("#add-btn").onclick();
  addForm.querySelector("input[name=kind][value=tv]").checked = true;
  $("#t-show").value = e.show; $("#t-season").value = e.season; seasonTouched = true;
  $("#t-progress").value = "Watching"; $("#t-imdb").value = e.imdb || "";
  syncAdd();
}

// ---------- Poster wall (Overview) ----------
let wallScope = "all";
function renderWall() {
  const y = state.year;
  const mv = wallScope !== "tv" ? movies.filter(m => m.countYear === y).map(m => ({ i: m, d: m.date })) : [];
  const tv = wallScope !== "movies" ? seasons.filter(s => s.countYear === y && s.state === "Finished").map(s => ({ i: s, d: s.finish })) : [];
  // Undated titles (logged before dates were kept) come first, in the order they were logged.
  const all = [...mv, ...tv].sort((a, b) => (a.d ? +a.d : -Infinity) - (b.d ? +b.d : -Infinity) || (a.d ? 0 : a.i.row - b.i.row) || a.i.title.localeCompare(b.i.title));
  document.querySelectorAll(".tab[data-wall]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.wall === wallScope)));
  $("#wall-title").textContent = `Poster wall · ${y}`;
  $("#wall-sum").textContent = all.length ? plural(all.length, wallScope === "tv" ? "season" : wallScope === "movies" ? "movie" : "title") : "nothing yet";
  $("#wall-note").textContent = all.length ? `${plural(all.length, wallScope === "tv" ? "season" : wallScope === "movies" ? "movie" : "title")}, in the order you watched them` : "";
  if (!all.length) { $("#wall-grid").innerHTML = `<div class="sg-empty">Nothing ${wallScope === "tv" ? "finished" : "watched"} in ${y} yet.</div>`; return; }
  const groups = new Map();
  all.forEach(x => { const k = x.d ? x.d.getMonth() : -1; groups.has(k) || groups.set(k, []); groups.get(k).push(x); });
  const tile = ({ i, d }) => {
    const label = `${i.title}${i.kind === "season" ? ` · S${i.season}` : ""}${d ? ` · ${fmtDate(d)}` : ""}${Number.isFinite(i.rating) ? ` · ${starsText(i.rating)} (${i.rating}/10)` : ""}`;
    return `<button class="wtile" type="button" ${openAttrs(i)} title="${esc(label)}">${posterOk(i.poster)
      ? `<img src="${esc(wallImg(i.poster))}" alt="${esc(label)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'wph',textContent:this.alt}))">`
      : `<span class="wph">${esc(i.title)}</span>`}${i.kind === "season" ? `<span class="wbadge">S${i.season}</span>` : ""}</button>`;
  };
  // Each month folds up. This month starts open (for past years, the last month); the rest start closed.
  const key = m => `${y}:${m}`, months = [...groups.keys()];
  if (!wallOpen.has(y)) wallOpen.set(y, new Set([key(y === new Date().getFullYear() ? new Date().getMonth() : months[months.length - 1])]));
  const open = wallOpen.get(y), allOpen = months.every(m => open.has(key(m)));
  $("#wall-grid").innerHTML = (months.length > 1 ? `<button class="link wall-all" type="button" data-wallall>${allOpen ? "Collapse all" : "Expand all"}</button>` : "")
    + [...groups].map(([m, xs]) => { const on = open.has(key(m));
      return `<div class="wmonth"><button class="still-toggle wm-toggle" type="button" aria-expanded="${on}" data-wm="${m}">
        <h3>${m < 0 ? "No date" : MONTHS_LONG[m]}</h3><span class="still-sum">${plural(xs.length, "title")}${m < 0 ? ", in the order you logged them" : ""}</span>
        <span class="chev" aria-hidden="true">▸</span></button>
      ${on ? `<div class="wgrid">${xs.map(tile).join("")}</div>` : ""}</div>`; }).join("")
    + (() => {   // the whole year on one wall: dated titles in watch order, then the ones with no date
      if (months.length < 2) return "";
      const whole = [...all.filter(x => x.d), ...all.filter(x => !x.d)], undated = all.length - all.filter(x => x.d).length, on = open.has(key("all"));
      return `<div class="wmonth wm-year"><button class="still-toggle wm-toggle" type="button" aria-expanded="${on}" data-wm="all">
        <h3>All of ${y}</h3><span class="still-sum">${plural(whole.length, "title")}${undated ? `: dated ones in the order you watched them, then the ${undated} with no date` : ""}</span>
        <span class="chev" aria-hidden="true">▸</span></button>
      ${on ? `<div class="wgrid">${whole.map(tile).join("")}</div>` : ""}</div>`; })();
  $("#wall-grid").querySelectorAll("[data-wm]").forEach(b => b.onclick = () => {
    const k = key(b.dataset.wm === "all" ? "all" : +b.dataset.wm); open.has(k) ? open.delete(k) : open.add(k); renderWall(); });
  const ab = $("#wall-grid [data-wallall]");
  if (ab) ab.onclick = () => { if (allOpen) open.clear(); else { months.forEach(m => open.add(key(m))); open.delete(key("all")); } renderWall(); };
}
const wallOpen = new Map();     // year -> open months
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
document.querySelectorAll(".tab[data-wall]").forEach(b => b.onclick = () => { wallScope = b.dataset.wall; renderWall(); });
$("#wall-toggle").onclick = () => {
  const open = $("#wall").classList.toggle("collapsed") === false;
  $("#wall-toggle").setAttribute("aria-expanded", String(open));
};
// Breakdown starts collapsed every time the page loads.
$("#charts-toggle").onclick = () => {
  const open = $("#charts").classList.toggle("collapsed") === false;
  $("#charts-toggle").setAttribute("aria-expanded", String(open));
};

// ---------- Lists ----------
// data/lists.json, changed through "Save list" issues. Each save sends the whole list with a timestamp ("rev");
// until the site redeploys, the page shows your change from what it kept in this browser.
let lists = [], listFilter = "all", listSort = "order", listEditing = false;
const LP_KEY = "watchlog-lists-pending";
const lpGet = () => { try { return JSON.parse(localStorage.getItem(LP_KEY) || "{}") || {}; } catch { return {}; } };
const lpSet = v => { try { localStorage.setItem(LP_KEY, JSON.stringify(v)); } catch {} };
function mergeLists(server) {
  const pend = lpGet(), out = server.map(l => ({ ...l, items: (l.items || []).map(x => ({ ...x })) }));
  for (const [id, p] of Object.entries(pend)) {
    const cur = out.find(l => l.id === id);
    if ((cur && +(cur.rev || 0) >= p.rev) || Date.now() - p.rev > 30 * 60000) { delete pend[id]; continue; }   // saved, or gave up
    if (p.deleted) { if (cur) out.splice(out.indexOf(cur), 1); else delete pend[id]; continue; }
    if (cur) Object.assign(cur, p.list); else out.push(p.list);
  }
  lpSet(pend);
  return out;
}
const listTV = x => x.type === "TV";
function itemState(x) {     // "done" | "watching" | ""
  if (listTV(x)) {
    const ss = seasons.filter(s => sameShow(s, x));
    return ss.some(s => s.state === "Watching") ? "watching" : ss.some(s => s.state === "Finished") ? "done" : "";
  }
  return movies.some(m => sameMovie(m, x)) ? "done" : moviesWatching.some(m => sameMovie(m, x)) ? "watching" : "";
}
const listProgress = l => { const n = l.items.length, d = l.items.filter(x => itemState(x) === "done").length; return { n, d, pct: n ? Math.round(d / n * 100) : 0 }; };
function listPoster(x) {
  if (posterOk(x.poster)) return x.poster;
  const { logs, listed, sugg } = related(x);
  const hit = [...logs, listed, sugg].find(y => y && posterOk(y.poster));
  return hit ? hit.poster : "";
}
function listSlugFor(name) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "list";
  let id = base, n = 2;
  while (lists.some(l => l.id === id)) id = `${base}-${n++}`;
  return id;
}
// Change a list: shown right away, sent as a "Save list" issue, undone if sending fails.
// `change` gets the list as it is now (so quick changes in a row build on each other) and returns the new version.
async function saveList(id, change, what) {
  const before = lists.find(x => x.id === id) || null, beforeLists = lists, pendBefore = lpGet();
  const next = change(before ? { ...before, items: before.items.map(x => ({ ...x })) } : null);
  const rev = Math.max(Date.now(), +(before && before.rev || 0) + 1);
  const list = { ...next, rev };
  lists = before ? lists.map(x => x === before ? list : x) : [...lists, list];
  const pend = lpGet(); pend[list.id] = { rev, list }; lpSet(pend);
  render();
  const payload = list.items.map(x => { const o = { title: x.title, type: x.type }; ["year", "imdb", "tmdb"].forEach(k => x[k] && (o[k] = x[k]));
    if (x.fresh && posterOk(x.poster)) o.poster = x.poster; return o; });
  try {
    await submitIssue(`Save list: ${list.name}`, null, [["List ID", list.id], ["Name", list.name], ["Note", clean(list.note || "")],
      ["Rev", String(rev)], ["Items", JSON.stringify(payload).replace(/#/g, "")]], what || `${list.name} (list)`);
  } catch (ex) {
    if (lists.find(x => x.id === id) === list || (!before && lists.includes(list))) { lists = beforeLists; lpSet(pendBefore); render(); }
    throw ex;
  }
}
async function deleteList(l) {
  await submitIssue(`Delete list: ${l.name}`, null, [["List ID", l.id]], `${l.name} (deleting list)`);
  const pend = lpGet(); pend[l.id] = { rev: Date.now(), deleted: true }; lpSet(pend);
  lists = lists.filter(x => x.id !== l.id);
  if (openListId === l.id) openListId = null;
  render();
}
const sameListItem = (x, i) => listTV(x) === isTVItem(i) && (listTV(x) ? sameShow(x, i) : sameMovie(x, i));
function asListItem(i) {
  const tv = isTVItem(i), { logs, listed, sugg } = related(i);
  const all = [i, ...logs, listed, sugg].filter(Boolean);
  const pick = f => { for (const x of all) { const v = f(x); if (v) return v; } return ""; };
  return { title: i.title, type: tv ? "TV" : "Movie", year: String(tv ? (pick(x => String(x.aired || x.year || "").slice(0, 4))) : pick(x => x.year) || ""),
    imdb: pick(x => /^tt\d+$/.test(x.imdb || "") ? x.imdb : ""), tmdb: pick(x => x.tmdb && /^\d+$/.test(x.tmdb) ? x.tmdb : ""),
    poster: pick(x => posterOk(x.poster) ? x.poster : ""), fresh: true };
}

// The switch on Lists: [key, label, heading, render, shown when there's nothing yet].
const LS_TABS = [
  ["mine", "My lists", "Lists"],
  ["franch", "Franchises", "Franchises", () => renderFranchises(), "Film series show up here once you've logged a movie that's part of one."],
  ["directors", "Directors", "Directors", () => renderDirectors(), "This fills in once you've seen 2 or more films by the same director."],
  ["coming", "Coming soon", "Coming from people you like", () => renderComing(), "Nothing announced yet."],
  ["depart", "Departures", "Departures", () => renderDepartures(), "Nothing on your services is leaving in the next few weeks."],
  ["rewatch", "Rewatch", "Rewatch picks", () => renderRewatch(), "No favorites (4.5★+) streaming on your services right now. This is checked daily."],
  ["svcrep", "Your services", "Your services", () => renderSvcReport(), "Pick your services in To Watch → My services."],
  ["miles", "Milestones", "Milestones", () => renderMilestones(), "The famous lists fill in with the next Refresh streaming info (they're updated monthly)."],
];
let lsTab = (() => { try { return localStorage.getItem("watchlog-lists-tab") || "mine"; } catch { return "mine"; } })();
function renderLists() {
  const box = $("#ls-body"), l = lists.find(x => x.id === openListId);
  if (!l) { openListId = null; renderListIndex(box); } else renderListPage(box, l);
}
function renderListIndex(box) {
  const card = l => {
    const p = listProgress(l), posters = l.items.map(listPoster).filter(Boolean).slice(0, 4);
    return `<button class="lcard" type="button" data-lopen="${esc(l.id)}">
      <span class="lstack">${posters.length ? posters.map(src => `<img src="${esc(tmdbSize(src, "w92"))}" alt="" loading="lazy" referrerpolicy="no-referrer">`).join("") : `<span class="thumb"></span>`}</span>
      <span class="lmeta"><b>${esc(l.name)}</b>${l.note ? `<small>${esc(l.note)}</small>` : ""}
        <span class="lbar" role="img" aria-label="${p.d} of ${p.n} watched"><span style="width:${p.pct}%"></span></span>
        <small>${p.n ? `${p.d} of ${plural(p.n, "title")} watched` : "Empty"}${p.n && p.d === p.n ? " · done 🎉" : ""}</small></span></button>`;
  };
  const tab = LS_TABS.find(t => t[0] === lsTab) || LS_TABS[0], mine = tab[0] === "mine";
  const counts = { mine: lists.length, franch: franchiseRows().length };
  const sw = `<div class="tabs mini ls-switch" role="tablist" aria-label="Show">${LS_TABS.map(([k, label]) =>
      `<button class="tab" role="tab" data-lstab="${k}" aria-selected="${k === tab[0]}">${label}${counts[k] ? `<span class="tab-n">${counts[k]}</span>` : ""}</button>`).join("")}</div>`;
  box.innerHTML = `<div class="card-head"><div><h2>${mine ? "Lists" : tab[2]}</h2><p class="note">${mine ? "Your own collections, like a marathon or a theme. Add titles from any title's details (＋ List) or here." : ""}</p></div>
      <div class="tw-acts" style="gap:8px;flex-wrap:wrap">${sw}${slug && mine ? `<button class="btn" type="button" id="ls-new">＋ New list</button>` : ""}</div></div>
    ${!mine ? `<div id="${tab[0]}"></div>` : lists.length ? `<div class="lgrid">${lists.map(card).join("")}</div>` : emptyState("🗂", "No lists yet", "Group titles for a marathon or a theme, e.g. <i>Bond marathon</i> or <i>Comedy specials</i>.", [["newlist", "＋ New list"]])}`;
  box.querySelectorAll("[data-lstab]").forEach(b => b.onclick = () => { lsTab = b.dataset.lstab; try { localStorage.setItem("watchlog-lists-tab", lsTab); } catch {} renderLists(); });
  if (!mine) {
    tab[3]();
    const el = $(`#${tab[0]}`);
    if (el && (el.hidden || !el.innerHTML.trim())) { el.hidden = false; el.innerHTML = `<div class="sg-empty">${tab[4]}</div>`; }
    const sw2 = box.querySelector(".ls-switch"), act = sw2 && sw2.querySelector("[aria-selected=true]");
    if (act && sw2.scrollWidth > sw2.clientWidth) sw2.scrollLeft = act.offsetLeft - sw2.offsetLeft - 8;   // keep the current one in view on a phone
  }
  box.querySelectorAll("[data-lopen]").forEach(b => b.onclick = () => { openListId = b.dataset.lopen; listFilter = "all"; listEditing = false; render(); window.scrollTo({ top: 0 }); });
  const nb = $("#ls-new"); if (nb) nb.onclick = () => openListDlg(null);
}
function renderListPage(box, l) {
  const p = listProgress(l);
  let items = l.items.map((x, idx) => ({ x, idx, st: itemState(x) }));
  const counts = { all: items.length, todo: items.filter(y => y.st !== "done").length, done: items.filter(y => y.st === "done").length };
  if (listFilter === "todo") items = items.filter(y => y.st !== "done");
  if (listFilter === "done") items = items.filter(y => y.st === "done");
  if (listSort === "year") items.sort((a, b) => (+a.x.year || 9999) - (+b.x.year || 9999));
  if (listSort === "title") items.sort((a, b) => normTitle(a.x.title).localeCompare(normTitle(b.x.title)));
  const tile = ({ x, idx, st }) => {
    const src = listPoster(x);
    return `<div class="ltile ${st ? "st-" + st : ""}">
      <button class="pbtn" type="button" data-dk="listitem" data-dr="${esc(l.id)}|${idx}" aria-label="Details for ${esc(x.title)}">${src ? `<img src="${esc(wallImg(src))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="wph">${esc(x.title)}</span>`}</button>
      ${st === "done" ? `<span class="lcheck" title="Watched" aria-label="Watched">✓</span>` : st === "watching" ? `<span class="lcheck watching" title="Watching now">▶</span>` : ""}
      ${listEditing ? `<button class="lrm" type="button" data-lrm="${idx}" aria-label="Remove ${esc(x.title)} from this list" title="Remove">×</button>` : ""}
      <div class="sg-t"><button class="tlink" type="button" data-dk="listitem" data-dr="${esc(l.id)}|${idx}">${esc(x.title)}</button>
        <small>${[x.year, x.type === "TV" ? "TV" : ""].filter(Boolean).map(esc).join(" · ")}</small></div></div>`;
  };
  box.innerHTML = `<button class="link ls-back" type="button" id="ls-back">← All lists</button>
    <div class="card-head ls-head"><div><h2>${esc(l.name)}</h2>${l.note ? `<p class="note">${esc(l.note)}</p>` : ""}
      <div class="lprog"><span class="lbar"><span style="width:${p.pct}%"></span></span><span>${p.n ? `${p.d} of ${plural(p.n, "title")} watched · ${p.pct}%` : "No titles yet"}</span></div></div>
      ${slug ? `<div class="tw-acts" style="gap:8px"><button class="btn ghost" type="button" id="ls-edit" aria-pressed="${listEditing}">${listEditing ? "Done" : "Remove titles"}</button>
        <button class="edit-btn" type="button" id="ls-rename" aria-label="Rename or delete list" title="Rename or delete">✎</button></div>` : ""}</div>
    ${slug ? `<form class="ls-add" id="ls-add" novalidate>
      <input id="ls-q" list="ls-known" placeholder="Add a title…" autocomplete="off" aria-label="Title to add">
      <select id="ls-type" aria-label="Type"><option>Movie</option><option value="TV">TV</option></select>
      <input id="ls-year" inputmode="numeric" maxlength="4" placeholder="Year" aria-label="Year (optional)">
      <button class="btn" type="submit">Add</button><datalist id="ls-known"></datalist></form><div class="msg" id="ls-msg" hidden></div>` : ""}
    <div class="tw-filters" style="margin-top:12px">
      <div class="tabs mini" role="tablist" aria-label="Show">
        ${[["all", "All"], ["todo", "To watch"], ["done", "Watched"]].map(([k, n]) => `<button class="tab" role="tab" data-lf="${k}" aria-selected="${listFilter === k}">${n}<span class="tab-n">${counts[k] || ""}</span></button>`).join("")}
      </div>
      <select id="ls-sort" aria-label="Sort"><option value="order">List order</option><option value="year">Release year</option><option value="title">Title</option></select>
    </div>
    ${items.length ? `<div class="lgrid-items">${items.map(tile).join("")}</div>`
      : `<div class="sg-empty">${l.items.length ? "Nothing here with this filter." : "Add titles with the box above, or with ＋ List on any title's details."}</div>`}`;
  $("#ls-back").onclick = () => { openListId = null; render(); };
  $("#ls-sort").value = listSort; $("#ls-sort").onchange = e => { listSort = e.target.value; renderLists(); };
  box.querySelectorAll("[data-lf]").forEach(b => b.onclick = () => { listFilter = b.dataset.lf; renderLists(); });
  if (!slug) return;
  $("#ls-edit").onclick = () => { listEditing = !listEditing; renderLists(); };
  $("#ls-rename").onclick = () => openListDlg(l);
  box.querySelectorAll("[data-lrm]").forEach(b => b.onclick = async () => {
    const x = l.items[+b.dataset.lrm]; b.disabled = true;
    try { await saveList(l.id, cur => ({ ...cur, items: cur.items.filter(y => !sameListItem(y, { ...x, kind: "listitem" })) }), `${x.title} (removing from ${l.name})`); }
    catch (ex) { alertBox(`Couldn't remove ${esc(x.title)}: ${esc(ex.message)}`); }
  });
  const known = knownTitles();
  $("#ls-known").innerHTML = known.map(k => `<option value="${esc(k.label)}">`).join("");
  $("#ls-q").oninput = () => { const k = known.find(k => k.label === $("#ls-q").value); if (k) { $("#ls-type").value = k.item.type; $("#ls-year").value = k.item.year || ""; } };
  $("#ls-add").onsubmit = async e => {
    e.preventDefault();
    const q = $("#ls-q").value.trim(), msg = $("#ls-msg"), k = known.find(k => k.label === q);
    if (!q) return;
    if (!getToken()) { openDlg(addForm); return; }
    const year = $("#ls-year").value.trim();
    if (year && !/^\d{4}$/.test(year)) return err(msg, "Year should be 4 digits, or blank.");
    const item = k ? { ...k.item } : { title: clean(q), type: $("#ls-type").value, year, fresh: true };
    const asI = { ...item, kind: "listitem" }, now = lists.find(x => x.id === l.id) || l;
    if (now.items.some(x => sameListItem(x, asI))) return err(msg, `${esc(item.title)} is already on this list.`);
    err(msg, "");
    try { await saveList(l.id, cur => cur.items.some(x => sameListItem(x, asI)) ? cur : { ...cur, items: [...cur.items, item] }, `${item.title} (to ${l.name})`); }
    catch (ex) { if ($("#ls-q")) { $("#ls-q").value = q; handleGhError(ex, $("#ls-msg")); } }
    setTimeout(() => $("#ls-q") && $("#ls-q").focus(), 0);
  };
}
function knownTitles() {    // everything WatchLog already knows, for the "Add a title" box
  const seen = new Set(), out = [];
  const add = i => {
    const it = asListItem(i), key = `${it.type}|${normTitle(it.title)}|${it.year}`;
    if (seen.has(key)) return; seen.add(key);
    out.push({ label: `${it.title}${it.year ? ` (${it.year})` : ""}${it.type === "TV" ? " · TV" : ""}`, item: it });
  };
  movies.forEach(add); moviesWatching.forEach(add);
  [...new Map(seasons.map(s => [s.imdb || normTitle(s.title), s])).values()].forEach(add);
  towatch.forEach(add); suggestions.forEach(add); arrivals.forEach(add);
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

// New / rename / delete a list
const listDlg = $("#listdlg");
let listDlgFor = null;
function openListDlg(l) {
  if (!getToken()) { openDlg(addForm); return; }
  listDlgFor = l;
  $("#ld-title").textContent = l ? "Rename list" : "New list";
  $("#ld-name").value = l ? l.name : ""; $("#ld-note").value = l ? l.note || "" : "";
  $("#ld-delete").hidden = !l; $("#ld-confirm").hidden = true; err($("#ld-msg"), "");
  listDlg.showModal(); setTimeout(() => $("#ld-name").focus(), 0);
}
listDlg.querySelectorAll("[data-close]").forEach(b => b.onclick = () => listDlg.close());
listDlg.addEventListener("click", e => { if (e.target === listDlg) listDlg.close(); });
$("#ld-delete").onclick = () => { $("#ld-confirm").hidden = false; $("#ld-delete-yes").focus(); };
$("#ld-delete-no").onclick = () => { $("#ld-confirm").hidden = true; };
$("#ld-delete-yes").onclick = async () => {
  const b = $("#ld-delete-yes"); b.disabled = true;
  try { await deleteList(listDlgFor); listDlg.close(); } catch (ex) { handleGhError(ex, $("#ld-msg")); } finally { b.disabled = false; }
};
$("#list-form").onsubmit = async e => {
  e.preventDefault();
  const name = clean($("#ld-name").value).slice(0, 60), note = clean($("#ld-note").value), msg = $("#ld-msg"), l = listDlgFor;
  if (!name) return err(msg, "Give the list a name.");
  if (lists.some(x => x !== l && x.name.toLowerCase() === name.toLowerCase())) return err(msg, `You already have a list called ${esc(name)}.`);
  const btn = $("#ld-save"); btn.disabled = true;
  try {
    const id = l ? l.id : listSlugFor(name);
    if (!l) { openListId = id; state.view = "lists"; }
    const p = saveList(id, cur => cur ? { ...cur, name, note } : { id, name, note, created: todayISO(), items: [] }, l ? `${name} (list)` : `${name} (new list)`);
    listDlg.close();
    await p;
  } catch (ex) { alertBox(`Couldn't save the list: ${esc(ex.message)}`); } finally { btn.disabled = false; }
};

// "＋ List" from a title's details
const tlDlg = $("#tolist");
let tlItem = null;
function openToList(i) {
  if (!getToken()) { openDlg(addForm); return; }
  tlItem = asListItem(i);
  $("#tl-what").textContent = `${tlItem.title}${tlItem.year ? ` (${tlItem.year})` : ""}`;
  $("#tl-lists").innerHTML = lists.length ? lists.map(l => `<label class="check"><input type="checkbox" value="${esc(l.id)}" ${l.items.some(x => sameListItem(x, i)) ? "checked data-was" : ""}>${esc(l.name)} <span class="hint">· ${l.items.length}</span></label>`).join("")
    : `<p class="tiny" style="margin-bottom:10px">No lists yet. Name one below.</p>`;
  $("#tl-name").value = ""; err($("#tl-msg"), "");
  tlDlg.showModal();
}
tlDlg.querySelectorAll("[data-close]").forEach(b => b.onclick = () => tlDlg.close());
tlDlg.addEventListener("click", e => { if (e.target === tlDlg) tlDlg.close(); });
$("#tolist-form").onsubmit = async e => {
  e.preventDefault();
  const msg = $("#tl-msg"), btn = $("#tl-save"), name = clean($("#tl-name").value).slice(0, 60), it = tlItem;
  const asI = { ...it, kind: "listitem" };
  const changes = [...$("#tl-lists").querySelectorAll("input")].filter(c => c.checked !== c.hasAttribute("data-was"));
  if (name && lists.some(x => x.name.toLowerCase() === name.toLowerCase())) return err(msg, `You already have a list called ${esc(name)}. Tick it above instead.`);
  if (!changes.length && !name) { tlDlg.close(); return; }
  btn.disabled = true; err(msg, "");
  try {
    const jobs = changes.map(c => { const l = lists.find(x => x.id === c.value);
      return saveList(l.id, cur => ({ ...cur, items: c.checked ? [...cur.items.filter(x => !sameListItem(x, asI)), { ...it }] : cur.items.filter(x => !sameListItem(x, asI)) }),
        `${it.title} (${c.checked ? "to" : "off"} ${l.name})`); });
    if (name) { const id = listSlugFor(name); jobs.push(saveList(id, () => ({ id, name, note: "", created: todayISO(), items: [{ ...it }] }), `${name} (new list)`)); }
    tlDlg.close();
    await Promise.all(jobs);
  } catch (ex) { alertBox(`Couldn't save to the list: ${esc(ex.message)}`); } finally { btn.disabled = false; }
};

// ---------- Share to WatchLog (iPhone Shortcut / Android share sheet) ----------
// Opens the Add form filled in from an IMDb, Letterboxd or TMDB link (or plain text): ?add=<whatever was shared>
function parseShared(raw) {
  const text = String(raw || "").trim();
  const out = { title: "", year: "", type: "", imdb: "", tmdb: "" };
  const imdb = text.match(/\btt\d{5,}\b/); if (imdb) out.imdb = imdb[0];
  const tm = text.match(/themoviedb\.org\/(movie|tv)\/(\d+)(?:-([a-z0-9-]+))?/i); if (tm) { out.type = tm[1].toLowerCase() === "tv" ? "TV" : "Movie"; out.tmdb = tm[2]; }
  const slugTitle = sl => sl.split("-").filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(" ");
  if (/imdb\.com\/title\/tt\d+\/episodes|\/tv\//i.test(text)) out.type = out.type || "TV";
  const words = text.replace(/https?:\/\/\S+/g, " ").replace(/\s+/g, " ").trim()
    .replace(/^(check out|watch|i'm watching|i watched)\s+/i, "").replace(/\s*[-–|]\s*(IMDb|Letterboxd|TMDB|The Movie Database).*$/i, "")
    .replace(/\s+on (Letterboxd|IMDb)\b.*$/i, "").replace(/^["“'‘]|["”'’]$/g, "").trim();
  const m = words.match(/^(.*?)\s*\((?:(TV (?:Mini )?Series|TV Movie|TV Special|Video|Podcast Series)\s*)?(\d{4})(?:\s*[–-]\s*\d{0,4})?\s*\)/i);
  if (m) { out.title = m[1].trim(); out.year = m[3]; if (m[2] && /series/i.test(m[2])) out.type = "TV"; }
  else if (words && words.length <= 120) out.title = words;
  if (/\(TV (Mini )?Series/i.test(text)) out.type = "TV";
  if (tm && tm[3] && !out.title) out.title = slugTitle(tm[3]);
  const lb = text.match(/letterboxd\.com\/(?:[\w.-]+\/)?film\/([a-z0-9-]+)/i);
  if (lb && !out.title) {
    let slugT = lb[1], y = slugT.match(/-(\d{4})$/);
    if (y && +y[1] > 1880) { out.year = out.year || y[1]; slugT = slugT.slice(0, -5); }
    out.title = slugTitle(slugT);
    out.type = out.type || "Movie";
  }
  // Already in WatchLog? Use what it knows (and the proper spelling).
  const pool = [...movies, ...moviesWatching, ...seasons, ...towatch, ...suggestions, ...arrivals, ...lists.flatMap(l => l.items)];
  const hit = out.imdb ? pool.find(i => i.imdb === out.imdb) : out.tmdb ? pool.find(i => i.tmdb === out.tmdb) : null;
  if (hit) { out.title = hit.title; out.type = isTVItem(hit) ? "TV" : "Movie"; out.year = out.year || String((isTVItem(hit) ? hit.aired || "" : hit.year || "")).slice(0, 4); }
  return out;
}
function openShared(raw) {
  const p = parseShared(raw);
  if (!p.title && !p.imdb) { alertBox(`Couldn't find a title in what was shared: “${esc(String(raw).slice(0, 140))}”.`); return; }
  if (!slug) return;
  $("#add-btn").onclick();
  const tv = p.type === "TV";
  addForm.querySelector(`input[name=kind][value=${tv ? "tv" : "movie"}]`).checked = true;
  $("#m-name").value = p.title; $("#m-year").value = tv ? "" : p.year; $("#m-imdb").value = tv ? "" : p.imdb;
  $("#t-show").value = p.title; $("#t-year").value = tv ? p.year : ""; $("#t-imdb").value = tv ? p.imdb : "";
  $("#t-show").dispatchEvent(new Event("input"));
  $("#w-title").value = p.title; $("#w-type").value = tv ? "TV" : "Movie"; $("#w-year").value = p.year; $("#w-imdb").value = p.imdb;
  syncAdd(); showHistory();
  setTimeout(() => { const f = tv ? $("#t-season") : p.title ? $("#m-rating") : $("#m-name"); f && f.focus(); }, 30);
}
const sharedText = (() => {
  try {
    const q = new URLSearchParams(location.search);
    const parts = ["add", "title", "text", "url"].map(k => q.get(k)).filter(Boolean);
    if (parts.length) history.replaceState(null, "", location.pathname + location.hash);
    return [...new Set(parts)].join(" ");
  } catch { return ""; }
})();

// ---------- Chicago rep theaters: data/rep-theaters.json (Music Box, Siskel, Doc Films; read daily) ----------
let repData = {};
const REP_SHORT = { "Gene Siskel Film Center": "Siskel" };
const repNorm = t => String(t || "").replace(/\s*[\(\[][^\)\]]*[\)\]]/g, " ").replace(/&/g, " and ").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/^(the|a|an) /, "");
// Upcoming screenings of this title (today on), soonest first.
function repFor(i, fromDays = 0) {
  if (!i || isTVItem(i) || !(repData.shows || []).length) return [];
  const from = isoOf(new Date(Date.now() + fromDays * 86400000)), k = repNorm(i.title), y = parseInt(String(i.year || "").slice(0, 4), 10);
  return repData.shows.filter(x => x.date >= from && ((i.tmdb && x.tmdb && String(i.tmdb) === String(x.tmdb))
    || (repNorm(x.title) === k && (!y || !x.year || Math.abs(+x.year - y) <= 1))));
}
const repWhen = x => { const d = parseISO(x.date), n = daysUntil(d);
  return `${n === 0 ? "Today" : n === 1 ? "Tomorrow" : d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}${x.time ? ` ${x.time.replace(":00", "").replace(" ", "").toLowerCase()}` : ""}`; };
function repBadge(i) {
  const x = repFor(i)[0]; if (!x) return "";
  return `<a class="svc theater rep" href="${esc(x.url)}" target="_blank" rel="noopener" title="${esc(x.theater)} · ${esc(repWhen(x))} · ${esc(x.why)}">🎬 ${esc(REP_SHORT[x.theater] || x.theater)} ${esc(repWhen(x))}</a>`;
}
let repAll = false;
function renderRepCard() {
  const el = $("#rep-card"); if (!el) return;
  const today = todayISO(), shows = (repData.shows || []).filter(x => x.date >= today);
  if (!shows.length) { el.hidden = true; return; }
  const byTitle = new Map(); for (const x of shows) { const k = repNorm(x.title) + "|" + x.theater; if (!byTitle.has(k)) byTitle.set(k, []); byTitle.get(k).push(x); }
  const groups = [...byTitle.values()], shown = repAll ? groups : groups.slice(0, 5);
  const bad = Object.entries(repData.theaters || {}).filter(([, v]) => !v.ok).map(([k]) => REP_SHORT[k] || k);
  const itemOf = x => towatch.find(t => t.type === "Movie" && repNorm(t.title) === repNorm(x.title)) || { kind: "listitem", type: "Movie", title: x.title, year: x.year, tmdb: x.tmdb || "", imdb: x.imdb || "", poster: x.poster || "" };
  el.hidden = false;
  el.innerHTML = `<button class="still-toggle rep-head" type="button" data-repfold aria-expanded="${!repFold()}"><h3>🎬 On the big screen soon <small>· ${plural(groups.length, "title")} for you</small></h3><span class="chev" aria-hidden="true">▸</span></button>
    ${repFold() ? "" : `<div class="rep-list">${shown.map((g, n) => { const x = g[0], it = itemOf(x), poster = posterOk(it.poster) ? it.poster : x.poster;
      return `<div class="rep-row"><button class="pbtn" type="button" data-repopen="${n}" tabindex="-1" aria-hidden="true">${posterOk(poster) ? `<img src="${esc(poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>
        <div class="rep-main"><button class="tlink" type="button" data-repopen="${n}">${esc(x.title)}${x.year ? ` <small>(${esc(x.year)})</small>` : ""}</button>
          <small>${esc(x.theater)} · ${g.slice(0, 3).map(repWhen).map(esc).join(", ")}${g.length > 3 ? ` +${g.length - 3} more` : ""} · ${esc(x.why)}</small></div>
        <a class="btn ghost" href="${esc(x.url)}" target="_blank" rel="noopener">Tickets</a></div>`; }).join("")}
      ${groups.length > 5 ? `<button class="link" type="button" data-repall>${repAll ? "Show fewer" : `Show all ${groups.length}`}</button>` : ""}
      <p class="tiny">From the Music Box, Siskel and Doc Films calendars, checked ${repData.checked ? esc(fmtDate(parseISO(repData.checked), true)) : "daily"}${bad.length ? ` · couldn't read ${esc(bad.join(", "))} this time` : ""}.</p></div>`}`;
  el.querySelector("[data-repfold]").onclick = () => { try { localStorage.setItem("watchlog-rep-fold", repFold() ? "0" : "1"); } catch {} renderRepCard(); };
  el.classList.toggle("folded", repFold());
  el.querySelectorAll("[data-repopen]").forEach(b => b.onclick = () => openDetail(itemOf(shown[+b.dataset.repopen][0])));
  const all = el.querySelector("[data-repall]"); if (all) all.onclick = () => { repAll = !repAll; renderRepCard(); };
}
const repFold = () => { try { return localStorage.getItem("watchlog-rep-fold") !== "0"; } catch { return true; } };     // folded unless you opened it

// ---------- In theaters ----------
function theaterOf(i) {
  if (!i || isTVItem(i)) return null;
  const t = theaterData[/^tt\d+$/.test(i.imdb || "") ? i.imdb : `tmdb:${i.tmdb}`];
  if (!t || !t.status) return null;
  if (t.status === "digital") {                 // not worth flagging if you can already stream it
    const mine = myServices(), str = i.streaming || (towatch.find(x => sameMovie(x, i)) || {}).streaming || [];
    if (str.some(sv => mine.has(sv.toLowerCase()))) return null;
  }
  return t;
}
const fandango = i => `https://www.fandango.com/search?q=${encodeURIComponent(i.title)}`;
function theaterBadge(i) { return repBadge(i) + theaterBadge0(i); }
function theaterBadge0(i) {
  const t = theaterOf(i);
  if (!t) return "";
  const d = x => x ? fmtDate(parseISO(x), parseISO(x).getFullYear() !== new Date().getFullYear()) : "";
  if (t.status === "now") return `<a class="svc theater" href="${fandango(i)}" target="_blank" rel="noopener" title="In theaters${t.theatrical ? ` since ${d(t.theatrical)}` : ""}${t.digital ? ` · rent or buy from ${d(t.digital)}` : ""} · find showtimes on Fandango">🎬 In theaters</a>`;
  if (t.status === "soon") return `<a class="svc theater soon" href="${fandango(i)}" target="_blank" rel="noopener" title="Opens in theaters ${d(t.theatrical)} · Fandango">🎬 Theaters ${d(t.theatrical)}</a>`;
  return `<span class="svc theater digital" title="Out to rent or buy since ${d(t.digital)}">💳 Rent/buy since ${d(t.digital)}</span>`;
}
function theaterLine(i) {
  const r = repFor(i), rl = r.length ? `🎬 ${esc(r[0].theater)} · ${r.slice(0, 3).map(repWhen).map(esc).join(", ")} · <a href="${esc(r[0].url)}" target="_blank" rel="noopener">tickets</a>` : "";
  const t0 = theaterLine0(i);
  return rl && t0 ? `${rl}<br>${t0}` : rl || t0;
}
function theaterLine0(i) {
  const t = theaterOf(i);
  if (!t) return "";
  const d = x => plainDate(parseISO(x));
  if (t.status === "now") return `🎬 In theaters${t.theatrical ? ` since ${d(t.theatrical)}` : ""}${t.digital ? ` · to rent or buy ${parseISO(t.digital) > new Date() ? "from" : "since"} ${d(t.digital)}` : ""} · <a href="${fandango(i)}" target="_blank" rel="noopener">showtimes</a>`;
  if (t.status === "soon") return `🎬 In theaters ${d(t.theatrical)} · <a href="${fandango(i)}" target="_blank" rel="noopener">Fandango</a>`;
  return `💳 Out to rent or buy since ${d(t.digital)}`;
}

// ---------- Likes ❤️ ----------
// data/likes.json, saved through "Save likes" issues (the whole set each time, with a timestamp "rev").
// Until the site redeploys, the page shows your change from what it kept in this browser.
let likesData = { liked: [], favorites: [], rev: 0 };
const LK_KEY = "watchlog-likes-pending";
function likeKey(i) {
  if (!i) return "";
  const tv = isTVItem(i), d = detailOf(i);
  if (/^tt\d+$/.test(i.imdb || "")) return i.imdb;
  const t = i.tmdb || ((d.tmdb || "").split("/")[1]);
  if (t) return `tmdb:${tv ? "tv" : "movie"}:${t}`;
  return `${tv ? "tv" : "m"}:${normTitle(i.title)}${tv ? "" : ":" + (i.year || "")}`;
}
function mergeLikes(server) {
  let p = null; try { p = JSON.parse(localStorage.getItem(LK_KEY) || "null"); } catch {}
  if (p && (+(server.rev || 0) >= p.rev || Date.now() - p.rev > 30 * 60000)) { p = null; try { localStorage.removeItem(LK_KEY); } catch {} }
  const base = p || server;
  return { liked: Array.isArray(base.liked) ? base.liked : [], favorites: Array.isArray(base.favorites) ? base.favorites.slice(0, 4) : [], rev: +base.rev || 0 };
}
const isLiked = i => likesData.liked.some(x => x.k === likeKey(i));
async function saveLikes(next, what) {
  const before = likesData, rev = Math.max(Date.now(), (before.rev || 0) + 1);
  likesData = { ...next, rev };
  try { localStorage.setItem(LK_KEY, JSON.stringify(likesData)); } catch {}
  render();
  try {
    await submitIssue(`Save likes: ${plural(likesData.liked.length, "title")}`, null,
      [["Rev", String(rev)], ["Liked", JSON.stringify(likesData.liked).replace(/#/g, "")], ["Favorites", JSON.stringify(likesData.favorites)]], what);
  } catch (ex) {
    likesData = before; try { localStorage.removeItem(LK_KEY); } catch {} render(); throw ex;
  }
}
const likeEntry = i => { const it = asListItem(i); return { k: likeKey(i), t: it.title, y: it.year || "", ty: it.type }; };
function toggleLike(i) {
  const k = likeKey(i), on = isLiked(i);
  return saveLikes({ liked: on ? likesData.liked.filter(x => x.k !== k) : [...likesData.liked, likeEntry(i)],
    favorites: on ? likesData.favorites.filter(f => f !== k) : likesData.favorites }, `${i.title} (${on ? "unliked" : "liked"})`);
}
// The item a liked key points at: something in WatchLog if possible, otherwise what was saved with the like.
function itemForKey(k) {
  const pools = [movies, moviesWatching, [...seasons].sort((a, b) => b.season - a.season), towatch, suggestions, arrivals];
  for (const p of pools) { const hit = p.find(x => likeKey(x) === k); if (hit) return hit; }
  const e = likesData.liked.find(x => x.k === k);
  if (!e) return null;
  const tm = k.match(/^tmdb:(movie|tv):(\d+)$/);
  return { kind: "listitem", title: e.t, year: e.y, type: e.ty === "TV" ? "TV" : "Movie", imdb: /^tt\d+$/.test(k) ? k : "", tmdb: tm ? tm[2] : "", poster: "" };
}
// Overview: a slim row linking to everything you've liked (hidden until you like something).
function renderFavs() {
  const el = $("#favs"), n = likesData.liked.length;
  el.hidden = state.view !== "overview" || !n;
  if (el.hidden) return;
  el.classList.add("favs-empty");
  el.innerHTML = `<div class="fav-prompt"><span>❤️ Titles you've liked (double-tap a poster or ♡ Like in its details)</span><button class="link" type="button" id="liked-all">${plural(n, "liked title")}</button></div>`;
  $("#liked-all").onclick = () => {
    const items = likesData.liked.map(x => itemForKey(x.k)).filter(Boolean);
    openHighlight({ title: "❤️ Liked", items, tab: items.some(x => !isTVItem(x)) ? "movies" : "tv" });
  };
}

// ---------- People pages ----------
// data/people.json (loaded the first time you open someone): filmographies for the people you watch most.
let peopleData = null, peopleOne = {};          // peopleOne: people loaded one at a time from data/people-NN.json
async function loadPeople() {
  if (peopleData) return peopleData;
  try { peopleData = JSON.parse(await fetchText("data/people.json")) || {}; } catch { peopleData = {}; }
  return peopleData;
}
const personDlg = $("#person");
let personState = { name: "", filter: "all" }, psSel = null;
// Marked "Seen it" (watched before you kept this log): on the Seen it list, by TMDB ID and type.
function markedSeen(c) {
  const type = c.k === "tv" ? "TV" : "Movie", id = String(c.id);
  return !!hiddenFind("seen", id, type);
}
function seenCredit(c) {
  return loggedCredit(c) || markedSeen(c);
}
// Marked "Not interested": left out of a person's count (unless you've logged it anyway).
function markedNo(c) {
  const type = c.k === "tv" ? "TV" : "Movie", id = String(c.id);
  return !!hiddenFind("dismissed", id, type);
}
const skipCredit = c => !loggedCredit(c) && !markedSeen(c) && markedNo(c);
function loggedCredit(c) {
  if (c.k === "tv") return seasons.some(s => detailOf(s).tmdb === `tv/${c.id}` || (!detailOf(s).tmdb && normTitle(s.title) === normTitle(c.t)));
  return movies.some(m => detailOf(m).tmdb === `movie/${c.id}` || (normTitle(m.title) === normTitle(c.t) && String(m.year) === c.y));
}
function localTitlesWith(name) {
  const has = i => { const d = detailOf(i); return [...(d.crew || []), ...(d.cast || []), ...(d.writers || []), ...(i.directors || []), ...(i.actors || [])].includes(name); };
  const seenK = new Set(), out = [];
  for (const i of [...movies, ...seasons]) { const k = likeKey(i); if (!seenK.has(k) && has(i)) { seenK.add(k); out.push(i); } }
  return out;
}
async function openPerson(name) {
  personState = { name, filter: "all" };
  $("#ps-body").innerHTML = skeletonGrid(12);
  $("#ps-name").textContent = name;
  if (!personDlg.open) personDlg.showModal();
  if (!peopleData && !peopleOne[name]) {
    const part = await loadShard("people", 16, name);
    if (part && part[name]) peopleOne[name] = part[name]; else if (!part) await loadPeople();   // no split files yet
  }
  renderPerson();
}
function renderPerson() {
  const { name, filter } = personState, p = (peopleData && peopleData[name]) || peopleOne[name], body = $("#ps-body");
  const role = p ? ({ Directing: "Director", Writing: "Writer", Acting: "Actor" })[p.dept] || "" : "";
  const mine = localTitlesWith(name);
  const credits = p && p.credits && p.credits.length ? p.credits : null;
  const sel = psSel && psSel.name === name ? psSel.set : null;
  const tile = (c, n) => {
    const logged = loggedCredit(c), marked = !logged && markedSeen(c), skip = !logged && !marked && markedNo(c), seen = logged || marked, src = c.p ? `https://image.tmdb.org/t/p/w185${c.p}` : "";
    const out = c.y && +c.y <= new Date().getFullYear(), picked = sel && sel.has(n);
    return `<div class="ps-tile${seen ? " seen" : ""}${skip ? " skip" : ""}${picked ? " picked" : ""}" data-psi="${n}">${sel && !logged ? `<span class="lsel" aria-hidden="true">${picked ? "✓" : ""}</span>` : ""}<button class="pick-tile" type="button" data-pc="${n}" title="${esc(c.t)}${c.y ? ` (${c.y})` : ""}">
      ${src ? `<img src="${esc(wallImg(src))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="wph">${esc(c.t)}</span>`}
      ${logged ? `<span class="lcheck" title="In your log">✓</span>` : marked ? `<span class="lcheck marked" title="Marked as seen">✓</span>` : skip ? `<span class="lcheck skipx" title="Not interested">✕</span>` : ""}
      <span class="pick-t">${esc(c.t)}${c.y ? ` <small>${esc(c.y)}</small>` : ""}${c.k === "tv" ? ` <small>· TV</small>` : ""}</span></button>
      ${!slug || logged || sel ? "" : marked || skip ? `<button class="ps-add ps-undo" type="button" data-punseen="${n}" title="Put it back">${marked ? "Not seen after all" : "Interested after all"}</button>`
        : `<div class="ps-acts">${!towatch.some(t => normTitle(t.title) === normTitle(c.t)) ? `<button class="ps-add" type="button" data-padd="${n}" title="Add to To Watch">+ To Watch</button>` : ""}
          ${out ? `<button class="ps-add" type="button" data-pseen="${n}" title="You've seen it, just not since you started this log">✓ Seen it</button>` : ""}
          <button class="ps-add" type="button" data-pno="${n}" title="Leave it out of their count; it won't be suggested">Not interested</button></div>`}</div>`;
  };
  let html = `<div class="ps-head">${p && p.photo ? `<img class="ps-photo" src="${esc(p.photo)}" alt="" referrerpolicy="no-referrer">` : ""}
    <div><p class="tiny">${esc(role)}</p>`;
  if (credits) {
    const skipped = credits.filter(skipCredit).length, total = credits.length - skipped;
    const n = credits.filter(seenCredit).length, pct = total ? Math.round(n / total * 100) : 0;
    html += `<div class="lprog"><span class="lbar"><span style="width:${pct}%"></span></span><span>You've seen ${n} of ${total}${credits.length >= 60 ? " best-known" : ""}${skipped ? ` <small class="tiny">(${skipped} not interested)</small>` : ""}</span></div></div></div>
      <div class="ps-bar"><div class="tabs mini" role="tablist" aria-label="Show">${[["all", "All"], ["seen", "Seen"], ["unseen", "Not seen"]].map(([k, l]) =>
        `<button class="tab" role="tab" data-pf="${k}" aria-selected="${filter === k}">${l}</button>`).join("")}</div>
        ${slug ? `<button class="chip ${sel ? "on" : "off"}" type="button" id="ps-select" aria-pressed="${!!sel}">☑ Select</button>` : ""}</div>`;
    html += personExtras(credits);
    const list = credits.map((c, i) => [c, i]).filter(([c]) => filter === "all" || (filter === "seen") === seenCredit(c));
    html += `<div class="pick-grid ps-grid${sel ? " picking" : ""}">${list.map(([c, i]) => tile(c, i)).join("") || `<p class="tiny">Nothing here.</p>`}</div>`;
    if (sel) {
      const notSeen = credits.map((c, i) => [c, i]).filter(([c]) => !seenCredit(c) && !skipCredit(c)).map(([, i]) => i);
      const allOn = notSeen.length && notSeen.every(i => sel.has(i));
      html += `<div class="ps-selbar"><b>${sel.size ? `${sel.size} selected` : "Pick titles"}</b><button class="lnk" type="button" id="ps-all">${allOn ? "Clear" : `Select all not seen (${notSeen.length})`}</button><span style="flex:1"></span>
        <button class="btn ghost" type="button" data-psb="towatch"${sel.size ? "" : " disabled"}>＋ To Watch</button><button class="btn ghost" type="button" data-psb="seen"${sel.size ? "" : " disabled"}>✓ Seen it</button>
        <button class="btn ghost" type="button" data-psb="dismissed"${sel.size ? "" : " disabled"}>Not interested</button><button class="btn" type="button" id="ps-done">Done</button></div>`;
    }
  } else {
    html += `<p class="tiny">${mine.length ? `In your log ${mine.length === 1 ? "once" : `${mine.length} times`}. Their full filmography appears here once you've seen ${role === "Actor" ? "3" : "2"} of their titles (it's fetched with the daily refresh).` : ""}</p></div></div>
      <div class="pick-grid ps-grid">${mine.map((i, n) => `<button class="pick-tile" type="button" data-pmine="${n}" title="${esc(i.title)}">${posterOk(i.poster) ? `<img src="${esc(i.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="wph">${esc(i.title)}</span>`}
        <span class="lcheck" title="Seen">✓</span><span class="pick-t">${esc(i.title)}</span></button>`).join("")}</div>`;
  }
  html += `<p class="tiny" style="margin-top:12px"><button class="link" type="button" id="ps-search">Search WatchLog for ${esc(name)}</button>${p && p.id ? ` · <a href="https://www.themoviedb.org/person/${p.id}" target="_blank" rel="noopener">TMDB</a>` : ""}</p>`;
  body.innerHTML = html;
  const asItem = c => ({ kind: "listitem", type: c.k === "tv" ? "TV" : "Movie", title: c.t, year: c.y, tmdb: c.id, poster: c.p ? `https://image.tmdb.org/t/p/w342${c.p}` : "" });
  const tlEl = body.querySelector(".ps-tl"), tlAt = tlEl && (tlEl.querySelector(".ps-tli.fav") || [...tlEl.querySelectorAll(".ps-tli.seen")].pop());
  if (tlAt) tlEl.scrollLeft = Math.max(0, tlAt.offsetLeft - tlEl.clientWidth / 2 + tlAt.offsetWidth / 2);
  body.querySelectorAll("[data-pf]").forEach(b => b.onclick = () => { personState.filter = b.dataset.pf; renderPerson(); });
  body.querySelectorAll("[data-pc]").forEach(b => b.onclick = () => { const c = credits[+b.dataset.pc], local = c && itemForCredit(c); openDetail(local || asItem(c)); });
  body.querySelectorAll("[data-pmine]").forEach(b => b.onclick = () => openDetail(mine[+b.dataset.pmine]));
  body.querySelectorAll("[data-padd]").forEach(b => b.onclick = async () => {
    const c = credits[+b.dataset.padd];
    if (!getToken()) { personDlg.close(); openDlg(addForm); return; }
    b.disabled = true;
    try { await addToWatchQuick(asItem(c)); b.textContent = "Added ✓"; } catch (ex) { b.disabled = false; alertBox(`Couldn't add ${esc(c.t)}: ${esc(ex.message)}`); }
  });
  // ✓ Seen it / Not interested: on your lists at the bottom of To Watch; they count here, on Directors and in Franchises.
  body.querySelectorAll("[data-pseen], [data-pno]").forEach(b => b.onclick = async () => {
    const why = b.dataset.pseen !== undefined ? "seen" : "dismissed", c = credits[+(b.dataset.pseen ?? b.dataset.pno)], x = asItem(c);
    if (!getToken()) { personDlg.close(); openDlg(addForm); return; }
    noteHidden(x, why); renderPerson(); renderHiddenButtons();
    try {
      await submitIssue(`Dismiss suggestion: ${x.title}`, null, [["Title", x.title], ["TMDB ID", String(c.id)], ["Reason", why === "seen" ? "seen" : "not interested"],
        ["Type", x.type], ["Year", String(x.year || "")], ["Poster", x.poster || ""]], why === "seen" ? `${x.title} (seen it)` : `${x.title} (not interested)`);
    } catch (ex) { unNoteHidden(c.id); renderPerson(); renderHiddenButtons(); alertBox(`Couldn't update ${esc(x.title)}: ${esc(ex.message)}`); }
  });
  // Select: pick several, then one save for all of them.
  const sb = body.querySelector("#ps-select");
  if (sb) sb.onclick = () => { psSel = psSel && psSel.name === name ? null : { name, set: new Set() }; renderPerson(); };
  if (sel) {
    body.querySelector(".ps-grid").addEventListener("click", e => {
      const t = e.target.closest("[data-psi]"); if (!t) return;
      e.preventDefault(); e.stopPropagation();
      const i = +t.dataset.psi; if (loggedCredit(credits[i])) return;
      sel.has(i) ? sel.delete(i) : sel.add(i); renderPerson();
    }, true);
    body.querySelector("#ps-done").onclick = () => { psSel = null; renderPerson(); };
    body.querySelector("#ps-all").onclick = () => {
      const notSeen = credits.map((c, i) => [c, i]).filter(([c]) => !seenCredit(c) && !skipCredit(c)).map(([, i]) => i);
      const allOn = notSeen.every(i => sel.has(i));
      notSeen.forEach(i => allOn ? sel.delete(i) : sel.add(i)); renderPerson();
    };
    body.querySelectorAll("[data-psb]").forEach(b => b.onclick = async () => {
      if (!getToken()) { personDlg.close(); openDlg(addForm); return; }
      const action = b.dataset.psb;
      let picks = [...sel].map(i => credits[i]).filter(c => c && !loggedCredit(c));
      if (action === "seen") picks = picks.filter(c => c.y && +c.y <= new Date().getFullYear());
      if (action === "towatch") picks = picks.filter(c => !towatch.some(t => normTitle(t.title) === normTitle(c.t)));
      if (!picks.length) return;
      const xs = picks.map(asItem), n = xs.length;
      const items = xs.map(x => ({ title: x.title, type: x.type, year: String(x.year || "").slice(0, 4), tmdb: String(x.tmdb), imdb: "", poster: x.poster || "", notes: `From ${name}'s filmography` }));
      if (action !== "towatch") xs.forEach(x => noteHidden(x, action));
      psSel = null; renderPerson(); renderHiddenButtons();
      try {
        await submitIssue(`Bulk suggestions: ${action} ${plural(n, "title")}`, null, [["Action", action], ["Items", JSON.stringify(items)]],
          { towatch: `adding ${plural(n, "title")} to To Watch`, seen: `marking ${plural(n, "title")} as seen`, dismissed: `${plural(n, "title")} (not interested)` }[action]);
      } catch (ex) { if (action !== "towatch") xs.forEach(x => unNoteHidden(x.tmdb)); renderPerson(); renderHiddenButtons(); alertBox(`Couldn't update ${plural(n, "title")}: ${esc(ex.message)}`); }
    });
  }
  body.querySelectorAll("[data-punseen]").forEach(b => b.onclick = async () => {
    const c = credits[+b.dataset.punseen], t = String(c.id);
    if (!getToken()) { personDlg.close(); openDlg(addForm); return; }
    const before = JSON.stringify(hidPending());
    const p = hidPending(); p.add = p.add.filter(a => a.tmdb !== t); p.undo = p.undo.filter(u => u.tmdb !== t); p.undo.push({ tmdb: t, t: Date.now() }); saveHidPending(p);
    renderPerson(); renderHiddenButtons();
    try { await submitIssue(`Unhide suggestion: ${c.t}`, null, [["Title", c.t], ["TMDB ID", t]], `${c.t} (not seen)`); }
    catch (ex) { try { saveHidPending(JSON.parse(before)); } catch {} renderPerson(); renderHiddenButtons(); alertBox(`Couldn't update ${esc(c.t)}: ${esc(ex.message)}`); }
  });
  $("#ps-search").onclick = () => { personDlg.close(); closeOverlays(); detailDlg.open && detailDlg.close(); searchFor(name); };
}
function itemForCredit(c) {
  const pool = c.k === "tv" ? [...seasons].sort((a, b) => b.season - a.season) : movies;
  return pool.find(x => detailOf(x).tmdb === `${c.k}/${c.id}`) || null;
}
personDlg.querySelectorAll("[data-close]").forEach(b => b.onclick = () => personDlg.close());
personDlg.addEventListener("click", e => { if (e.target === personDlg) personDlg.close(); });
personDlg.addEventListener("close", () => { if (state.view === "lists") renderLists(); });     // Directors counts follow Seen it
async function addToWatchQuick(i, opts) {
  await submitIssue(`Add to watch: ${i.title}`, null, [["Title", i.title], ["Type", i.type === "TV" ? "TV" : "Movie"], ["Year", String(i.year || "").slice(0, 4)],
    ["Notes", ""], ["IMDb Link", /^tt\d+$/.test(i.imdb || "") ? i.imdb : ""], ["Priority", "none"], ...(i.tmdb ? [["TMDB ID", String(i.tmdb)]] : [])], `${i.title} (to your list)`, opts);
}

// ---------- Import watch history (lives in extras.js) ----------
$("#imp-link").onclick = () => openImport();
// ---------- Paced saves for big imports ----------
// Each save is a GitHub issue. A burst of them in a few seconds (especially from a new account) can look like spam to
// GitHub's automatic checks, so imports send one batch, wait IMPORT_GAP, then the next, with a countdown and Cancel.
// Closing the page stops the rest (what was sent stays saved).
const IMPORT_GAP = 20000, IMPORT_SEEN_MAX = 150;      // the save script takes up to 150 Seen it titles per part
let pacing = null;
window.addEventListener("beforeunload", e => { if (pacing) { e.preventDefault(); e.returnValue = ""; } });
async function pacedIssues(jobs, msgEl, what) {
  if (pacing) throw new Error("Another import is still sending. Wait for it to finish first.");
  const me = pacing = { cancel: false };
  const show = html => { msgEl.hidden = false; msgEl.className = "msg info pace-msg"; msgEl.innerHTML = html; const c = msgEl.querySelector("[data-pacecancel]"); if (c) c.onclick = () => { me.cancel = true; }; };
  const bar = n => `<div class="pace-bar"><i style="width:${Math.round(n / jobs.length * 100)}%"></i></div>`;
  let sent = 0;
  try {
    for (const [n, j] of jobs.entries()) {
      if (me.cancel) break;
      show(`${bar(n)}Sending ${what} ${n + 1} of ${jobs.length}… <b>Keep this page open.</b>`);
      await submitIssue(j.title, null, j.fields, j.desc);
      sent++;
      if (n < jobs.length - 1) for (let t = IMPORT_GAP / 1000; t > 0 && !me.cancel; t--) {
        show(`${bar(n + 1)}Sent ${sent} of ${jobs.length}. Next in ${t}s · keep this page open (spacing the saves out keeps GitHub happy). <button class="link" type="button" data-pacecancel>Stop after this</button>`);
        await new Promise(r => setTimeout(r, 1000));
      }
    }
  } finally { pacing = null; }
  msgEl.hidden = true;
  return { sent, total: jobs.length, stopped: sent < jobs.length };
}
const sizeBatches = (items, maxN, maxChars = 50000) => { const out = []; let cur = [], size = 0;
  for (const x of items) { const n = JSON.stringify(x).length + 1; if (cur.length && (size + n > maxChars || cur.length >= maxN)) { out.push(cur); cur = []; size = 0; } cur.push(x); size += n; }
  if (cur.length) out.push(cur); return out; };

// ---------- Letterboxd import / export (the window lives in extras.js; these helpers are shared) ----------
function csvCell(v) { v = String(v == null ? "" : v); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }
function download(name, rows) {
  const blob = new Blob(["﻿" + rows.map(r => r.map(csvCell).join(",")).join("\n")], { type: "text/csv" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function batches(items) {        // GitHub issues hold up to 65,536 characters
  const out = []; let cur = [], size = 0;
  for (const x of items) { const n = JSON.stringify(x).length + 1;
    if (cur.length && (size + n > 50000 || cur.length >= 300)) { out.push(cur); cur = []; size = 0; }
    cur.push(x); size += n; }
  if (cur.length) out.push(cur);
  return out;
}
$("#lbx-link").onclick = () => openLetterboxd();
// ---------- Star picker (add / finish / edit forms) ----------
// Writes the rating (out of 10) into the hidden number field the forms already read. Tap the left half of a star for ½;
// tap the same rating again (or Clear) to remove it. Arrow keys work too.
function setupStarPicker(box) {
  const input = $("#" + box.dataset.for);
  box.innerHTML = `<span class="sp-stars" tabindex="0" role="slider" aria-label="Rating" aria-valuemin="0" aria-valuemax="10"><i></i></span>
    <span class="sp-val"></span><button class="link" type="button" data-spclear>Clear</button>`;
  const stars = box.querySelector(".sp-stars"), fill = stars.querySelector("i");
  const show = v => {
    const r = parseFloat(v), ok = Number.isFinite(r);
    fill.style.width = ok ? `${halves(r) * 10}%` : "0";
    box.querySelector(".sp-val").innerHTML = ok ? `<b>${halves(r) / 2}★</b><small>${r}/10</small>` : "No rating";
    box.querySelector("[data-spclear]").hidden = !ok;
    stars.setAttribute("aria-valuenow", ok ? String(r) : "0");
    stars.setAttribute("aria-valuetext", ok ? `${starsText(r) || "0"} (${r} out of 10)` : "No rating");
  };
  const set = v => { input.value = v === "" ? "" : String(v); input.dispatchEvent(new Event("input", { bubbles: true })); show(input.value); };
  const at = e => { const r = stars.getBoundingClientRect(), x = Math.min(Math.max(e.clientX - r.left, 0), r.width - 1);
    return Math.min(10, Math.max(1, Math.ceil(x / r.width * 10))); };
  stars.addEventListener("click", e => { const v = at(e); set(parseFloat(input.value) === v ? "" : v); });
  stars.addEventListener("mousemove", e => { fill.style.width = `${at(e) * 10}%`; });
  stars.addEventListener("mouseleave", () => show(input.value));
  stars.addEventListener("keydown", e => {
    const cur = Math.round(parseFloat(input.value) || 0);
    if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); set(Math.min(10, cur + 1)); }
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); set(cur <= 1 ? "" : cur - 1); }
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); set(""); }
  });
  box.querySelector("[data-spclear]").onclick = () => set("");
  box._sync = () => show(input.value);
  show(input.value);
}
document.querySelectorAll(".starpick").forEach(setupStarPicker);
const syncStarPickers = () => document.querySelectorAll(".starpick").forEach(b => b._sync && b._sync());

// ---------- Search everything ----------
const gInput = $("#gsearch"), gBox = $("#gresults");
let gHits = [], gActive = 0, gQuiet = false;
function searchIndex() {
  const out = [], seenMovie = new Map(), seenShow = new Map();
  const extra = i => { const d = detailOf(i); return { cast: d.cast || [], crew: d.crew || [], writers: d.writers || [], kw: d.keywords || [] }; };
  for (const m of movies) {                          // one result per film, pointing at the latest time you logged it
    const k = /^tt\d+$/.test(m.imdb) ? m.imdb : normTitle(m.title) + m.year;
    const prev = seenMovie.get(k);
    if (prev) { prev.times++; if ((m.date || 0) >= (prev.item.date || 0)) prev.item = m; continue; }
    const e = { item: m, label: "Movie", times: 1 }; seenMovie.set(k, e); out.push(e);
  }
  for (const s of seasons) {
    const k = /^tt\d+$/.test(s.imdb) ? s.imdb : normTitle(s.title);
    const prev = seenShow.get(k);
    if (prev) { prev.list.push(s); if (s.season > prev.item.season) prev.item = s; continue; }
    const e = { item: s, label: "TV", list: [s] }; seenShow.set(k, e); out.push(e);
  }
  for (const t of towatch) out.push({ item: t, label: "To Watch" });
  const mine = myServices();
  for (const g of suggestions) {
    if (towatch.some(t => (g.imdb && t.imdb === g.imdb) || normTitle(t.title) === normTitle(g.title))) continue;
    if (mine.size && !g.streaming.some(sv => mine.has(sv.toLowerCase()))) continue;
    out.push({ item: g, label: "Suggested" });
  }
  for (const x of visibleArrivals()) {
    if (out.some(e => e.item.kind === "suggest" && ((x.imdb && e.item.imdb === x.imdb) || normTitle(e.item.title) === normTitle(x.title)))) continue;
    out.push({ item: arrivals.find(a => a.key === x.key) || x, label: "New" });
  }
  const have = new Set(out.map(e => normTitle(e.item.title)));
  for (const h of hiddenLists().seen) {              // titles you marked Seen it (before this log)
    if (have.has(normTitle(h.title))) continue;
    out.push({ item: { kind: "hidden", type: h.type === "TV" ? "TV" : "Movie", title: h.title, year: h.year, tmdb: String(h.tmdb), poster: h.poster, rating: Number.isFinite(+h.rating) && +h.rating > 0 ? +h.rating : null, streaming: [] }, label: "Seen it" });
  }
  for (const e of out) {
    const i = e.item, x = extra(i);
    e.fields = [
      ["Director", [...(i.directors || []), ...(isTVItem(i) ? [] : x.crew)]], ["Created by", isTVItem(i) ? x.crew : []],
      ["Writer", isTVItem(i) ? [] : x.writers],
      ["Cast", [...(i.actors || []), ...x.cast]], ["Genre", i.genres || []], ["Country", i.country ? [i.country] : []], ["Keyword", x.kw],
      ["Notes", i.notes ? [i.notes] : []], ["On", i.streaming || []],
    ].map(([n, v]) => [n, [...new Set(v)]]).filter(([, v]) => v.length);
  }
  return out;
}
const fold = s => (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
function runSearch(q) {
  const words = fold(q).split(/\s+/).filter(Boolean), whole = fold(q).trim();
  if (!words.length) return [];
  const hits = [];
  for (const e of searchIndex()) {
    const t = fold(e.item.title), year = String(e.item.year || "");
    const hay = [t, year, ...e.fields.flatMap(([, v]) => v.map(fold))].join(" | ");
    if (!words.every(w => hay.includes(w))) continue;
    let score = t === whole ? 0 : t.startsWith(whole) ? 1 : new RegExp(`\\b${whole.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(t) ? 2 : t.includes(whole) ? 3 : 6;
    let why = "";
    if (score === 6) {
      for (const [n, v] of e.fields) {
        const hit = v.filter(x => words.some(w => fold(x).includes(w)));
        if (hit.length && n === "On") { score = 5; break; }          // the "on Netflix" line already says it
        if (hit.length) { why = `${n}: <b>${esc(hit.slice(0, 2).join(", "))}</b>`; score = n === "Director" || n === "Cast" || n === "Created by" ? 4 : 5; break; }
      }
    }
    hits.push({ ...e, score, why });
  }
  // People (from the filmographies the refresh keeps): name matches, with how many of their titles you've logged
  if (peopleData && whole.length >= 3) {
    const loggedT = new Set([...movies, ...seasons].map(i => normTitle(i.title)));
    for (const [name, pd] of Object.entries(peopleData)) {
      const f = fold(name); if (!words.every(w => f.includes(w))) continue;
      const n = new Set((pd.credits || []).filter(c => loggedT.has(normTitle(c.t))).map(c => normTitle(c.t))).size;
      hits.push({ item: { kind: "person", title: name, poster: pd.photo || pd.p || "" }, label: "Person", score: f.startsWith(whole) ? 1.5 : 3.5, why: "", seenN: n });
    }
  }
  const kindOrder = { Movie: 0, TV: 1, "To Watch": 2, Suggested: 3, New: 4, "Seen it": 5, Person: 6 };
  return hits.sort((a, b) => a.score - b.score || kindOrder[a.label] - kindOrder[b.label] || a.item.title.localeCompare(b.item.title));
}
// Where a logged / Seen it title streams now (data/where.json), your services only.
function hitWhere(i) {
  const mine = myServices(), tm = String(detailOf(i).tmdb || "").match(/^(movie|tv)\/\d+$/) ? detailOf(i).tmdb : (/^\d+$/.test(String(i.tmdb || "")) ? `${isTVItem(i) ? "tv" : "movie"}/${i.tmdb}` : "");
  const w = tm && whereData[tm]; if (!w) return "";
  const on = (w.s || []).map(canonService).filter(sv => mine.has(sv.toLowerCase()));
  return on.length ? `on ${on.slice(0, 2).join(", ")}` : "";
}
function hitLine(h) {
  const i = h.item;
  if (h.label === "Person") return [h.seenN ? `${plural(h.seenN, "title")} you've logged` : ""];
  if (h.label === "Seen it") return [i.type === "TV" ? "TV" : "Movie", Number.isFinite(i.rating) ? `${starsText(i.rating)} you` : "", hitWhere(i)];
  if (h.label === "Movie") return [i.date ? `Watched ${plainDate(i.date)}` : `Logged ${i.countYear}`, Number.isFinite(i.rating) ? starsText(i.rating) : "", h.times > 1 ? `${h.times} times` : "", hitWhere(i)];
  if (h.label === "TV") {
    const nums = h.list.map(s => s.season).sort((a, b) => a - b);
    const w = h.list.find(s => s.state === "Watching");
    return [nums.length > 1 ? `Seasons ${nums[0]}–${nums[nums.length - 1]}` : `Season ${nums[0]}`, w ? `watching S${w.season}` : "", hitWhere(i)];
  }
  const mine = myServices();
  const on = i.streaming.filter(sv => !mine.size || mine.has(sv.toLowerCase()));
  return [i.type === "TV" ? "TV" : "Movie", on.length ? `on ${on.slice(0, 2).join(", ")}` : "", i.next ? "★ Next up" : ""];
}
// ⇥ in search: the obvious next step for the highlighted result.
function hitAction(h) {
  const i = h.item, viaPanel = sel => () => { openDetail(i); const b = $(`#detail ${sel}`); if (b) b.click(); };
  if (!slug || h.label === "Person") return null;
  if (h.label === "Movie" || h.label === "TV") return ["Log again", viaPanel("[data-dlog]")];
  if (h.label === "To Watch") return ["Log it", () => openWatched(i)];
  if (h.label === "Seen it") return ["Log it", viaPanel("[data-dlog]")];
  if (h.label === "Suggested") return ["＋ To Watch", viaPanel("[data-dsugg]")];
  if (h.label === "New") return ["＋ To Watch", viaPanel("[data-darr], [data-dnew]")];
  return null;
}
function runHitAction(n) {
  const h = gHits[n], a = h && hitAction(h); if (!a) return false;
  gBox.hidden = true; gInput.setAttribute("aria-expanded", "false"); gQuiet = true;
  a[1](); return true;
}
function showResults() {
  const q = gInput.value.trim();
  if (!q) { gBox.hidden = true; gInput.setAttribute("aria-expanded", "false"); return; }
  gHits = runSearch(q); gActive = 0;
  const shown = gHits.slice(0, 12);
  gBox.innerHTML = shown.map((h, n) => `<button class="gr" type="button" role="option" id="gr-${n}" aria-selected="${n === 0}" data-gi="${n}">
      ${posterOk(h.item.poster) ? `<img class="thumb${h.label === "Person" ? " round" : ""}" src="${esc(h.item.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb${h.label === "Person" ? " round" : ""}"></span>`}
      <span><span class="gt">${esc(h.item.title)}${h.item.year && h.label !== "TV" ? ` <small class="dim-year">(${esc(h.item.year)})</small>` : ""}</span><br>
      <span class="gs">${[...hitLine(h).filter(Boolean).map(esc), h.why].filter(Boolean).join(" · ")}</span></span>
      <span class="gr-end"><span class="pill">${h.label}</span>${hitAction(h) ? `<span class="gk" aria-hidden="true" data-a="${esc(hitAction(h)[0])}">⇥ ${esc(hitAction(h)[0])}</span>` : ""}</span></button>`).join("")
    || `<div class="gempty">Nothing in your log or lists matches “${esc(q)}”.</div>`;
  if (gHits.length > shown.length) gBox.innerHTML += `<div class="gfoot">Showing 12 of ${gHits.length}. Keep typing to narrow it down.</div>`;
  gBox.hidden = false; gInput.setAttribute("aria-expanded", "true");
  gInput.setAttribute("aria-activedescendant", shown.length ? "gr-0" : "");
  gBox.querySelectorAll("[data-gi]").forEach(b => {
    b.onmousedown = ev => ev.preventDefault();           // keep focus in the box until the click lands
    b.onclick = () => { if (b._swiped) { b._swiped = false; return; } openHit(+b.dataset.gi); };
    // Phone: swipe a result left to run its quick action
    if (hitAction(gHits[+b.dataset.gi])) {
      let x0 = 0, y0 = 0, dx = 0, on = false;
      b.addEventListener("touchstart", e => { const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; dx = 0; on = true; b.style.transition = "none"; }, { passive: true });
      b.addEventListener("touchmove", e => { if (!on) return; const t = e.touches[0]; dx = t.clientX - x0;
        if (Math.abs(t.clientY - y0) > 24 && Math.abs(dx) < 24) { on = false; b.style.transform = ""; return; }
        if (dx < 0) { b.style.transform = `translateX(${Math.max(dx, -120)}px)`; b.classList.toggle("gr-go", dx < -70); } }, { passive: true });
      b.addEventListener("touchend", () => { b.style.transition = ""; b.style.transform = ""; b.classList.remove("gr-go");
        if (on && dx < -70) { b._swiped = true; runHitAction(+b.dataset.gi); } on = false; });
    }
  });
}
function openHit(n) {
  const h = gHits[n]; if (!h) return;
  gBox.hidden = true; gInput.setAttribute("aria-expanded", "false");
  gQuiet = true;                                // focus comes back here when the panel closes; don't pop the list open again
  if (h.label === "Person") openPerson(h.item.title); else openDetail(h.item);
}
function moveActive(step) {
  const opts = [...gBox.querySelectorAll(".gr")]; if (!opts.length) return;
  gActive = (gActive + step + opts.length) % opts.length;
  opts.forEach((o, n) => o.setAttribute("aria-selected", String(n === gActive)));
  opts[gActive].scrollIntoView({ block: "nearest" });
  gInput.setAttribute("aria-activedescendant", opts[gActive].id);
}
const narrow = window.matchMedia("(max-width: 760px)");
const setPlaceholder = () => { gInput.placeholder = narrow.matches ? "Search" : "Find any title or person"; };
setPlaceholder(); narrow.addEventListener("change", () => { setPlaceholder(); if (LIST_VIEWS.includes(state.view)) render(); });
function searchFor(text) { gInput.value = text; gInput.focus(); showResults(); }
gInput.addEventListener("input", showResults);
gInput.addEventListener("focus", () => {
  // people and "where it streams" are only needed once you start searching
  if (!peopleData) loadPeople().then(() => { if (document.activeElement === gInput && gInput.value.trim()) showResults(); });
  if (!whereState) loadWhere().then(() => { if (document.activeElement === gInput && gInput.value.trim()) showResults(); });
  if (gQuiet) { gQuiet = false; return; } if (gInput.value.trim()) showResults(); });
gInput.addEventListener("click", () => { if (gBox.hidden && gInput.value.trim()) showResults(); });
gInput.addEventListener("keydown", e => {
  if (e.key === "ArrowDown") { e.preventDefault(); moveActive(1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); moveActive(-1); }
  else if (e.key === "Enter") { e.preventDefault(); openHit(gActive); }
  else if (e.key === "Tab" && !e.shiftKey && !gBox.hidden && gHits.length) { if (runHitAction(gActive)) e.preventDefault(); }
  else if (e.key === "Escape") { if (gInput.value) { gInput.value = ""; showResults(); } else gInput.blur(); }
});
gInput.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== gInput) gBox.hidden = true; }, 150));
document.addEventListener("keydown", e => {
  if (e.key === "/" && !e.metaKey && !e.ctrlKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && !document.querySelector("dialog[open]")) {
    e.preventDefault(); gInput.focus(); gInput.select();
  }
});

// ---------- Highlight lists (Overview → Highlights) ----------
const closeOverlays = () => [$("#picker"), $("#hl")].forEach(d => d && d.open && d.close());
let hlLists = [], hlCur = null, hlTab = "movies";
const hlDlg = $("#hl");
function renderHighlight() {
  const L = hlCur, mv = L.items.filter(i => i.kind === "movie"), tv = L.items.filter(i => i.kind === "season");
  $("#hl-title").textContent = L.title;
  $("#hl-nm").textContent = String(mv.length); $("#hl-nt").textContent = String(tv.length);
  hlDlg.querySelectorAll("[data-hltab]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.hltab === hlTab)));
  const list = hlTab === "movies" ? mv : tv;
  const row = i => {
    const sub = i.kind === "movie"
      ? [i.year, i.date ? `watched ${fmtDate(i.date)}` : "", i.runtime ? fmtRuntime(i) : "", i.status === "Rewatch" ? "Rewatch" : ""]
      : [`Season ${i.season}`, i.finish ? `finished ${fmtDate(i.finish)}` : "", i.days ? plural(i.days, "day") : ""];
    return `<li><button class="pbtn" type="button" ${openAttrs(i)} tabindex="-1" aria-hidden="true">${posterOk(i.poster) ? `<img class="thumb" src="${esc(i.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}</button>
      <div><div class="t"><button class="tlink" type="button" ${openAttrs(i)}>${esc(i.title)}</button></div><div class="s">${sub.filter(Boolean).map(esc).join(" · ")}</div></div>
      <span class="r">${starsHTML(i.rating)}</span></li>`;
  };
  const note = hlTab === "movies" ? L.movieNote : L.tvNote;
  $("#hl-list").innerHTML = list.length ? list.map(row).join("")
    : `<li class="hl-empty">${note ? esc(note) : `No ${hlTab === "movies" ? "movies" : "TV shows"} match.`}</li>`;
  $("#hl-list").scrollTop = 0;
}
// Everything you've watched from one country, every year: movies and finished seasons, best rated first.
function openCountry(c) {
  const items = [...movies, ...seasons.filter(s => s.state === "Finished")].filter(i => i.country === c)
    .sort((a, b) => (Number.isFinite(b.rating) ? b.rating : -1) - (Number.isFinite(a.rating) ? a.rating : -1) || (b.date || 0) - (a.date || 0));
  const m = items.filter(i => i.kind === "movie").length, tv = items.length - m;
  openHighlight({ title: `From ${c} · ${[m ? plural(m, "movie") : "", tv ? plural(tv, "TV season") : ""].filter(Boolean).join(", ")}`, items,
    tab: curScope() === "tv" && tv ? "tv" : undefined });
}
function openHighlight(L) {
  if (!L) return;
  hlCur = L;
  const hasMovies = L.items.some(i => i.kind === "movie");
  hlTab = L.tab || (hasMovies ? "movies" : "tv");
  renderHighlight();
  hlDlg.showModal();
}
hlDlg.querySelectorAll("[data-hltab]").forEach(t => t.onclick = () => { hlTab = t.dataset.hltab; renderHighlight(); });
hlDlg.querySelector("[data-close]").onclick = () => hlDlg.close();
hlDlg.addEventListener("click", e => { if (e.target === hlDlg) hlDlg.close(); });

// ---------- What should I watch tonight? ----------
const picker = $("#picker");
const pk = { src: "list", alts: [], type: "all", len: "any", mine: false, next: false, mood: "", others: false, seen: new Set(), current: null, spinning: false };
// Moods come from genres (from TMDB, filled in by the daily refresh); "With others" keeps it to PG-13 / TV-14 or lower.
const MOODS = {
  light: ["Comedy", "Family", "Romance", "Animation", "Music", "Musical", "Kids"],
  funny: ["Comedy"],
  tense: ["Thriller", "Horror", "Crime", "Mystery"],
  epic: ["Adventure", "Fantasy", "Science Fiction", "Sci-Fi", "War", "Action", "Action & Adventure", "Sci-Fi & Fantasy", "War & Politics", "Western", "History"],
  thoughtful: ["Drama", "Documentary", "History"],
};
const FAMILY_OK = new Set(["G", "PG", "PG-13", "TV-Y", "TV-Y7", "TV-Y7-FV", "TV-G", "TV-PG", "TV-14"]);
const genresFor = i => { const d = detailOf(i); return (i.genres && i.genres.length ? i.genres : d.g || d.genres || []); };
const moodOk = i => { if (!pk.mood) return true; const g = genresFor(i); return g.some(x => MOODS[pk.mood].includes(x)) && (pk.mood !== "light" || !g.some(x => ["Horror", "Thriller", "War"].includes(x))); };
const othersOk = i => !pk.others || FAMILY_OK.has(String(detailOf(i).rated || "").toUpperCase());
const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
// Favorites to rewatch: movies you rated 9+ (4.5★), not watched in 3+ years, streaming on your services (same as Lists → Rewatch).
function rewatchPool() {
  const mine = myServices(), cutoff = new Date(); cutoff.setFullYear(cutoff.getFullYear() - 3);
  const best = new Map();
  for (const m of movies) {
    if (!/^tt\d+$/.test(m.imdb || "") || !Number.isFinite(m.rating)) continue;
    const b = best.get(m.imdb) || { m, rating: 0, last: null };
    if (!posterOk(b.m.poster) && posterOk(m.poster)) b.m = m;
    b.rating = Math.max(b.rating, m.rating);
    if (m.date && (!b.last || m.date > b.last)) b.last = m.date;
    best.set(m.imdb, b);
  }
  return [...best.entries()].filter(([id, b]) => b.rating >= 9 && rewatchData[id] && (!b.last || b.last <= cutoff))
    .map(([id, b]) => ({ ...b.m, type: "Movie", rewatch: true, rating: b.rating, lastSeen: b.last, link: rewatchData[id].link,
      streaming: (rewatchData[id].streaming || []).filter(sv => !mine.size || mine.has(sv.toLowerCase())) }))
    .filter(i => i.streaming.length);
}
const pickRuntime = i => i.runtime || detailOf(i).runtime || 0;
function pickPool() {
  const mine = myServices();
  if (pk.src === "rewatch")
    return rewatchPool().filter(i => (pk.len === "any" || pk.len === "ep" || (pickRuntime(i) && pickRuntime(i) < +pk.len)) && moodOk(i) && othersOk(i) && bedOk(i));
  return towatch.filter(i => (pk.len === "ep" ? i.type === "TV" && (!pickRuntime(i) || pickRuntime(i) <= 65) : pk.type === "all" || i.type === pk.type)
    && (pk.len === "any" || pk.len === "ep" || (i.type === "Movie" && pickRuntime(i) && pickRuntime(i) < +pk.len))
    && (!pk.mine || i.streaming.some(sv => mine.has(sv.toLowerCase())))
    && (!pk.next || i.next) && moodOk(i) && othersOk(i) && bedOk(i));
}
function syncPicker() {
  document.querySelectorAll(".tab[data-pktype]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.pktype === pk.type)));
  document.querySelectorAll(".tab[data-pkmood]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.pkmood === pk.mood)));
  $("#pk-others").className = `chip ${pk.others ? "on" : "off"}`; $("#pk-others").setAttribute("aria-pressed", String(pk.others));
  $("#pk-bed").className = `chip ${bedHide() ? "on" : "off"}`; $("#pk-bed").setAttribute("aria-pressed", String(bedHide())); $("#pk-bed").title = `Only what ends before your bedtime (${bedtime() === "00:00" ? "midnight" : bedtime()}; change it on To Watch)`;
  document.querySelectorAll(".tab[data-pklen]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.pklen === pk.len)));
  document.querySelectorAll(".tab[data-pksrc]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.pksrc === pk.src)));
  const rw = pk.src === "rewatch";
  $("#pk-type").hidden = rw || pk.len === "ep"; $("#pk-ep").hidden = rw;
  $("#pk-len").hidden = !rw && pk.type === "TV";
  [["#pk-mine", pk.mine], ["#pk-next", pk.next]].forEach(([id, on]) => { $(id).className = `chip ${on ? "on" : "off"}`; $(id).setAttribute("aria-pressed", String(on)); });
  $("#pk-mine").hidden = rw || !myServices().size;
  $("#pk-next").hidden = rw || !towatch.some(i => i.next);
  const n = pickPool().length;
  const noG = pk.mood ? towatch.filter(i => !genresFor(i).length).length : 0, noR = pk.others ? towatch.filter(i => !detailOf(i).rated).length : 0;
  $("#pk-count").textContent = (rw ? `${plural(n, "favorite")} on your services` : `${plural(n, "title")} to choose from`)
    + (rw ? "" : " · leaving soon and Next up come up more often")
    + (noG ? ` · ${noG} without genres yet` : "") + (noR ? ` · ${noR} without an age rating` : "");
}
function stageHTML(i, final) {
  const mine = myServices(), d = detailOf(i);
  const on = [...i.streaming].sort((a, b) => mine.has(b.toLowerCase()) - mine.has(a.toLowerCase()));
  const badge = sv => { const cls = !mine.size ? "" : mine.has(sv.toLowerCase()) ? " mine" : " other";
    return svcBadge(i, sv, cls, "", final); };
  return `${posterOk(i.poster) ? `<img src="${esc(tmdbSize(i.poster, "w92"))}" alt="" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}
    <div><h3>${esc(i.title)}${i.year ? ` <small>(${esc(i.year)})</small>` : ""}</h3>
      <p class="dt-meta">${[i.type === "TV" ? "TV" : "Movie", fmtRuntime({ ...i, runtime: pickRuntime(i) }), i.next ? "★ Next up" : "",
        i.rewatch ? `you gave it ${starsText(i.rating)}${i.lastSeen ? ` · last seen ${fmtDate(i.lastSeen, true)}` : ""}` : ""].filter(Boolean).map(esc).join(" · ")}${final && endHTML(i) ? ` · ${endHTML(i)}` : ""}
        ${final && !i.rewatch ? leavingBadge(i) : ""}</p>
      ${final ? `${on.length ? on.map(badge).join("") : `<span class="tiny">Not on a streaming service right now</span>`}
      ${d.plot ? `<p class="pk-plot">${esc(d.plot)}</p>` : i.notes ? `<p class="pk-plot">${esc(i.notes)}</p>` : ""}
      ${pk.alts.length ? `<div class="pk-alts"><span class="tiny">Or try</span>${pk.alts.map((a, n) => `<button type="button" class="pk-alt" data-pkalt="${n}" title="${esc(a.title)}">
        ${posterOk(a.poster) ? `<img src="${esc(a.poster)}" alt="" referrerpolicy="no-referrer">` : `<span class="thumb"></span>`}<small>${esc(a.title)}</small></button>`).join("")}</div>` : ""}` : ""}
    </div>`;
}
function choose(pool) {
  let fresh = pool.filter(i => !pk.seen.has(i));
  if (!fresh.length) { pk.seen = new Set(pk.current ? [pk.current] : []); fresh = pool.filter(i => !pk.seen.has(i)); if (!fresh.length) fresh = pool; }
  // Next up 3× as likely; leaving one of your services within two weeks 2.5×; well rated (IMDb 7.5+) 1.5×.
  const weight = i => (i.next && !pk.next ? 3 : 1) * (!i.rewatch && leavingSoonDays(i) <= 14 ? 2.5 : 1) * ((detailOf(i).imdbRating || i.imdbRating || 0) >= 7.5 ? 1.5 : 1);
  let r = Math.random() * fresh.reduce((s, i) => s + weight(i), 0);
  for (const i of fresh) { r -= weight(i); if (r <= 0) return i; }
  return fresh[fresh.length - 1];
}
const leavingSoonDays = i => { const x = leavingFor(i); return x ? daysUntil(x.date) : Infinity; };
function renderPickActs() {
  const i = pk.current, acts = $("#pk-acts");
  acts.innerHTML = (i ? `<button class="btn ghost" type="button" id="pk-details">Details</button>` : "")
    + (i && slug ? `<button class="btn ghost" type="button" id="pk-watched">Watched it</button>` : "")
    + `<button class="btn" type="button" id="pk-spin">🎲 ${i ? "Pick again" : "Pick one"}</button>`;
  $("#pk-spin").onclick = spin;
  if (i) $("#pk-details").onclick = () => openDetail(i);
  if (i && slug) $("#pk-watched").onclick = () => { picker.close(); openWatched(i); };
}
async function spin() {
  if (pk.spinning) return;
  const pool = pickPool(), stage = $("#pk-stage");
  if (!pool.length) {
    pk.current = null; pk.alts = [];
    stage.innerHTML = `<div class="pk-empty">${towatch.length ? "Nothing on your list matches those filters." : emptyState("🍿", "Your To Watch list is empty", "", [["goview-suggested", "Browse Discover"]])}</div>`;
    renderPickActs(); return;
  }
  const winner = choose(pool);
  pk.spinning = true;
  $("#pk-acts").querySelectorAll("button").forEach(b => b.disabled = true);
  if (pool.length > 1 && !reduceMotion()) {
    stage.classList.add("spinning");
    const others = pool.filter(i => i !== winner);
    for (let n = 0, delay = 45; n < 14; n++, delay *= 1.18) {
      stage.innerHTML = stageHTML(others[Math.floor(Math.random() * others.length)], false);
      await new Promise(r => setTimeout(r, delay));
    }
    stage.classList.remove("spinning");
  }
  pk.current = winner; pk.seen.add(winner); pk.spinning = false;
  pickAlts(pool);
  showPick(winner);
  if (!reduceMotion()) { stage.classList.remove("won"); void stage.offsetWidth; stage.classList.add("won"); }
}
// Two more ideas under the pick (weighted the same way); clicking one makes it the pick.
function pickAlts(pool) {
  const rest = pool.filter(i => i !== pk.current), keep = pk.seen;
  pk.alts = [];
  for (let n = 0; n < 2 && rest.length; n++) {
    pk.seen = new Set([...keep, ...pk.alts, pk.current]);
    const a = choose(rest.filter(i => !pk.alts.includes(i)));
    if (a && a !== pk.current && !pk.alts.includes(a)) pk.alts.push(a);
  }
  pk.seen = keep;
}
function showPick(i) {
  const stage = $("#pk-stage");
  stage.innerHTML = stageHTML(i, true);
  stage.querySelectorAll("[data-pkalt]").forEach(b => b.onclick = () => {
    const a = pk.alts[+b.dataset.pkalt]; pk.alts[+b.dataset.pkalt] = pk.current; pk.current = a; pk.seen.add(a); showPick(a);
  });
  renderPickActs();
}
function openPicker() {
  const hasMine = myServices().size > 0;
  pk.mine = hasMine && towatch.some(i => i.streaming.some(sv => myServices().has(sv.toLowerCase())));
  pk.current = null; pk.seen.clear();
  syncPicker();
  $("#pk-stage").innerHTML = "";
  renderPickActs();
  picker.showModal();
  spin();
}
const refilter = () => { syncPicker(); spin(); };
document.querySelectorAll(".tab[data-pktype]").forEach(b => b.onclick = () => { pk.type = b.dataset.pktype; if (pk.type === "TV") pk.len = "any"; refilter(); });
document.querySelectorAll(".tab[data-pklen]").forEach(b => b.onclick = () => { pk.len = b.dataset.pklen; refilter(); });
document.querySelectorAll(".tab[data-pksrc]").forEach(b => b.onclick = () => { pk.src = b.dataset.pksrc; if (pk.src === "rewatch" && pk.len === "ep") pk.len = "any"; pk.current = null; pk.seen.clear(); refilter(); });
$("#pk-mine").onclick = () => { pk.mine = !pk.mine; refilter(); };
$("#pk-bed").onclick = () => { try { localStorage.setItem(BED_HIDE, bedHide() ? "0" : "1"); } catch {} refilter(); if (state.view === "towatch") renderToWatch(); };
$("#pk-next").onclick = () => { pk.next = !pk.next; refilter(); };
document.querySelectorAll(".tab[data-pkmood]").forEach(b => b.onclick = () => { pk.mood = b.dataset.pkmood; refilter(); });
$("#pk-others").onclick = () => { pk.others = !pk.others; refilter(); };
$("#pick-btn").onclick = openPicker;
picker.querySelector("[data-close]").onclick = () => picker.close();
picker.addEventListener("click", e => { if (e.target === picker) picker.close(); });

// ---------- Install app / installed app ----------
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const iosKind = !isIOS ? "" : /FBAN|FBAV|Instagram|Line\/|Twitter|Snapchat|GSA\//.test(ua) ? "inapp" : /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua) ? "other" : "safari";
const isMacSafari = !isIOS && /Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|Edg\//.test(ua);
let deferredInstall = null;           // Chrome/Edge/Android: the browser's own install prompt
function installHow() { return deferredInstall ? "prompt" : isIOS ? "ios-" + iosKind : isMacSafari ? "mac-safari" : ""; }
function syncInstallUI() {
  const how = getToken() ? installHow() : "", standalone = isStandalone();
  $("#notif-link").hidden = !getToken() || !slug;
  $("#backup-link").hidden = !getToken() || !slug;
  $("#changes-link").hidden = !getToken() || !slug;
  $("#imp-link").hidden = !getToken() || !slug;
  document.body.classList.toggle("standalone", standalone);
  $("#refresh-btn").hidden = !standalone;
  $("#install-link").hidden = standalone || !how;
  let dismissed = false;
  try { dismissed = +localStorage.getItem("watchlog-install-dismissed") > Date.now() - 30 * 86400000; } catch {}
  const phone = isIOS || /Android/.test(ua);
  $("#install-banner").hidden = standalone || !how || dismissed || !(phone || how === "prompt");
  $("#install-banner-sub").textContent = how === "prompt" ? "Open it in its own window, like an app" : "Open it from your Home Screen like an app";
}
async function startInstall() {
  if (deferredInstall) {
    deferredInstall.prompt();
    const { outcome } = await deferredInstall.userChoice.catch(() => ({}));
    deferredInstall = null;
    if (outcome === "accepted") $("#install-banner").hidden = true;
    syncInstallUI(); return;
  }
  const tpl = { "ios-safari": "#ins-ios-safari", "ios-other": "#ins-ios-other", "ios-inapp": "#ins-ios-inapp", "mac-safari": "#ins-mac-safari" }[installHow()] || "#ins-other";
  $("#ins-body").innerHTML = $(tpl).innerHTML + (slug ? `<p class="tiny">The installed app keeps its own storage, so the first time you save something there it will ask for your GitHub token again${hasJellyfin() ? " (and the Jellyfin address the first time you open a Jellyfin link)" : ""}.</p>` : "");
  $("#install").showModal();
}
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferredInstall = e; syncInstallUI(); });
window.addEventListener("appinstalled", () => { deferredInstall = null; syncInstallUI(); });
$("#install-banner-btn").onclick = startInstall;
$("#install-link").onclick = startInstall;
$("#install-banner-x").onclick = () => { try { localStorage.setItem("watchlog-install-dismissed", String(Date.now())); } catch {} $("#install-banner").hidden = true; };
$("#install").querySelector("[data-close]").onclick = () => $("#install").close();
$("#install").addEventListener("click", e => { if (e.target === $("#install")) $("#install").close(); });
syncInstallUI();

// The installed app has no reload button or pull-to-refresh: offer ↻, and refresh by itself when you come back to it.
let lastLoad = Date.now();
async function refreshData(btn) {
  if (btn) btn.classList.add("spin");
  try { await loadData(); lastLoad = Date.now(); } catch {} finally { if (btn) btn.classList.remove("spin"); }
}
$("#refresh-btn").onclick = e => refreshData(e.currentTarget);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Date.now() - lastLoad > 60000 && !document.querySelector("dialog[open]")) refreshData();
});
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
  // The page opens from the cache; when the service worker finds a newer copy online it says so here.
  navigator.serviceWorker.onmessage = e => {
    if (!e.data || e.data.type !== "watchlog-updated" || $("#upd-bar")) return;
    document.body.insertAdjacentHTML("beforeend", `<div id="upd-bar" role="status">New version of WatchLog ready <button class="btn" type="button" id="upd-go">Reload</button><button class="x" type="button" id="upd-x" aria-label="Later">✕</button></div>`);
    $("#upd-go").onclick = () => location.reload();
    $("#upd-x").onclick = () => $("#upd-bar").remove();
  };
}

// ---------- Poster mosaic background ----------
// Posters from the year you're viewing (topped up with other years if it's a short list), in a fixed order
// so it doesn't reshuffle on every refresh. Rebuilt only when the year or the posters change.
let mosaicKey = "";
function renderMosaic() {
  const box = $("#mosaic");
  if (!box || !document.body.classList.contains("bg-mosaic")) return;
  const y = state.year, uniq = list => [...new Set(list.filter(posterOk))];
  let ps = uniq([...movies, ...seasons, ...moviesWatching].filter(i => i.countYear === y || (i.state === "Watching" && y === new Date().getFullYear())).map(i => i.poster));
  if (ps.length < 24) ps = uniq([...ps, ...movies.map(i => i.poster), ...seasons.map(i => i.poster), ...towatch.map(i => i.poster)]);
  const key = y + "|" + ps.join("|");
  if (key === mosaicKey) return;
  mosaicKey = key;
  if (!ps.length) { box.innerHTML = ""; return; }
  const n = narrow.matches ? 48 : 96, pick = [];
  for (let k = 0; k < n; k++) pick.push(ps[(k * 37 + Math.floor(k / ps.length)) % ps.length]);
  box.innerHTML = `<div class="mz">${pick.map(src => `<img src="${esc(tmdbSize(src, "w154"))}" alt="" decoding="async" referrerpolicy="no-referrer" onload="this.classList.add('in')" onerror="this.remove()">`).join("")}</div>`;
}

// ---------- Start ----------
const LOCKED = document.documentElement.classList.contains("locked");
if (LOCKED) {
  document.title = "WatchLog";
  $("#gate-form").onsubmit = async e => {
    e.preventDefault();
    const t = $("#gate-tok").value.trim(), msg = $("#gate-msg"), btn = e.target.querySelector("button");
    if (!t) return;
    btn.disabled = true; msg.hidden = true;
    setToken(t);
    try { await checkToken(); location.reload(); }
    catch (ex) { setToken(""); btn.disabled = false; msg.hidden = false; msg.textContent = `That token didn't work: ${ex.message}.`; }
  };
  setTimeout(() => $("#gate-tok").focus(), 50);
}
(LOCKED ? new Promise(() => {}) : loadData()).then(() => {
  if (sharedText) openShared(sharedText);
  // Visiting without the GitHub token: "Ah ah ah!", then a chance to enter it. Once per browser session.
  else if (slug && !getToken()) {
    let shown = false; try { shown = sessionStorage.getItem("watchlog-magic-shown") === "1"; sessionStorage.setItem("watchlog-magic-shown", "1"); } catch {}
    if (!shown) setTimeout(() => { if (!dlg.open && !getToken()) openDlg(tokenForm); }, 600);
  }
}).catch(e => {
  $("#updated").textContent = "";
  const box = $("#error"); box.hidden = false;
  box.innerHTML = `<strong>Couldn't load the data</strong> (${esc(e.message)}).<br>
    If you opened this file directly from your computer, browsers block that. View it on GitHub Pages,
    or run <code>python3 -m http.server</code> in this folder and open <code>http://localhost:8000</code>.`;
});
