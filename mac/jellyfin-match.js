// WatchLog ↔ Jellyfin helper. Runs on macOS with: osascript -l JavaScript jellyfin-match.js <mode> ...
// Modes:
//   authbody                      -> login JSON for Jellyfin (reads JF_USER / JF_PW from the environment)
//   get <file.json> <a.b.c>       -> prints one value from a JSON file ("" if missing)
//   match <items.json> <towatch.csv> <suggestions.csv> <out.json> <YYYY-MM-DD> [since ISO time]
//                                 -> writes the titles from YOUR lists that are on the server, plus what was
//                                    added to the server since the last sync (never the whole library)
//   putbody <b64file> <message> [sha] -> GitHub "update file" JSON
"use strict";
var IO = (typeof ObjC !== "undefined") ? (function () {
  ObjC.import("Foundation");
  return {
    read: function (p) { var s = $.NSString.stringWithContentsOfFileEncodingError($(p), $.NSUTF8StringEncoding, null); return s.isNil() ? "" : s.js; },
    write: function (p, text) { $(text).writeToFileAtomicallyEncodingError($(p), true, $.NSUTF8StringEncoding, null); },
    env: function (k) { var v = $.NSProcessInfo.processInfo.environment.objectForKey(k); return v.isNil() ? "" : v.js; },
  };
})() : null;   // tests supply their own IO

function normTitle(t) { return String(t || "").toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]/g, ""); }

function parseCSV(text) {
  var rows = [], row = [], cell = "", q = false;
  text = String(text || "").replace(/^﻿/, "");
  for (var i = 0; i < text.length; i++) {
    var c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = ""; if (row.some(function (x) { return x.trim(); })) rows.push(row); row = [];
    } else cell += c;
  }
  row.push(cell); if (row.some(function (x) { return x.trim(); })) rows.push(row);
  if (!rows.length) return [];
  var head = rows[0].map(function (h) { return h.trim().toLowerCase(); });
  return rows.slice(1).map(function (r) { var o = {}; head.forEach(function (h, n) { o[h] = (r[n] || "").trim(); }); return o; });
}

// The key the dashboard uses for a title: its IMDb ID, or title + year when there isn't one.
function keyOf(imdb, title, year) { return /^tt\d+$/.test(imdb || "") ? imdb : "t:" + normTitle(title) + ":" + (year || ""); }

var RECENT_MAX = 60;
function match(itemsJSON, towatchCSV, suggestCSV, date, since) {
  var data = JSON.parse(itemsJSON || "{}"), items = data.Items || [];
  var byImdb = {}, byTmdb = {}, byTitle = {};
  items.forEach(function (it) {
    var kind = it.Type === "Series" ? "TV" : "Movie", p = it.ProviderIds || {};
    var imdb = String(p.Imdb || p.IMDB || p.imdb || "").toLowerCase(), tmdb = String(p.Tmdb || p.TMDB || p.tmdb || "");
    if (/^tt\d+$/.test(imdb)) byImdb[imdb] = it;
    if (tmdb) byTmdb[kind + ":" + tmdb] = it;
    var t = kind + "|" + normTitle(it.Name);
    (byTitle[t] = byTitle[t] || []).push(it);
  });
  var out = {}, matched = 0;
  function look(r) {
    var kind = r.type === "TV" ? "TV" : "Movie", imdb = (r["imdb id"] || "").toLowerCase(), tmdb = r["tmdb id"] || "", year = parseInt(r.year, 10);
    var hit = (imdb && byImdb[imdb]) || (tmdb && byTmdb[kind + ":" + tmdb]) || null;
    if (!hit) {
      var same = byTitle[kind + "|" + normTitle(r.title)] || [];
      hit = same.filter(function (it) { return !year || !it.ProductionYear || Math.abs(it.ProductionYear - year) <= 1; })[0] || null;
    }
    if (!hit) return;
    var k = keyOf(r["imdb id"], r.title, r.year);
    if (!out[k]) { out[k] = { id: hit.Id, title: r.title, type: kind }; matched++; }
  }
  parseCSV(towatchCSV).forEach(look);
  parseCSV(suggestCSV).forEach(look);
  // Added to the server since the last sync (or the last 7 days), newest first.
  var from = Date.parse(since || "") || (Date.parse(date + "T00:00:00Z") - 7 * 86400000);
  var recent = items.filter(function (it) { var t = Date.parse(it.DateCreated || ""); return t && t >= from; })
    .sort(function (a, b) { return Date.parse(b.DateCreated) - Date.parse(a.DateCreated); })
    .slice(0, RECENT_MAX)
    .map(function (it) {
      var p = it.ProviderIds || {};
      return { id: it.Id, title: it.Name, year: it.ProductionYear || "", type: it.Type === "Series" ? "TV" : "Movie",
               imdb: String(p.Imdb || p.IMDB || "").toLowerCase(), tmdb: String(p.Tmdb || p.TMDB || ""), added: it.DateCreated };
    });
  return { json: JSON.stringify({ checked: date, items: out, recent: recent }, null, 1) + "\n",
           summary: matched + " of your titles are on Jellyfin, " + recent.length + " newly added (library: " + items.length + ")" };
}

function getPath(obj, path) {
  return path.split(".").reduce(function (o, k) { return o == null ? undefined : o[k]; }, obj);
}

function main(argv, io) {
  var mode = argv[0];
  if (mode === "authbody") return JSON.stringify({ Username: io.env("JF_USER"), Pw: io.env("JF_PW") });
  if (mode === "get") {
    var v; try { v = getPath(JSON.parse(io.read(argv[1]) || "{}"), argv[2]); } catch (e) { v = undefined; }
    return v == null ? "" : String(v);
  }
  if (mode === "match") {
    var r = match(io.read(argv[1]), io.read(argv[2]), io.read(argv[3]), argv[5], argv[6]);
    io.write(argv[4], r.json);
    return r.summary;
  }
  if (mode === "putbody") {
    var body = { message: argv[2], content: io.read(argv[1]).replace(/\s+/g, "") };
    if (argv[3]) body.sha = argv[3];
    return JSON.stringify(body);
  }
  throw new Error("unknown mode " + mode);
}

function run(argv) { return main(argv, IO); }
if (typeof module !== "undefined") module.exports = { main: main, match: match, parseCSV: parseCSV, keyOf: keyOf, normTitle: normTitle };
