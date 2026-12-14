// WatchLog ↔ Jellyfin helper. Runs on macOS with: osascript -l JavaScript jellyfin-match.js <mode> ...
// Modes:
//   authbody                      -> login JSON for Jellyfin (reads JF_USER / JF_PW from the environment)
//   get <file.json> <a.b.c>       -> prints one value from a JSON file ("" if missing)
//   match <items.json> <towatch.csv> <suggestions.csv> <out.json> <YYYY-MM-DD> [since ISO time]
//                                 -> writes the titles from YOUR lists that are on the server, plus what was
//                                    added to the server since the last sync (never the whole library)
//   putbody <b64file> <message> [sha] -> GitHub "update file" JSON
//   seriesids <seasons.json>      -> comma-separated show IDs of the played seasons (to look up their IMDb IDs)
//   plays <movies.json> <seasons.json> <series.json> <current.json> <out.json> <YYYY-MM-DD>
//                                 -> what you finished on Jellyfin lately (movies, and seasons with every episode played),
//                                    merged with the plays already uploaded; kept 60 days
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

// ---- Plays: what you finished watching on the server (for "Watched on Jellyfin" in the dashboard) ----
var PLAYS_DAYS = 30, PLAYS_KEEP = 60;
// Seasons you're partway through: episodes played of the episodes on the server, and the last one you watched.
// From recently played episodes (last PROGRESS_DAYS) plus those seasons' counts. Replaced every run, not kept.
var PROGRESS_DAYS = 45;
function progress(episodesJSON, progSeasonsJSON, series, today) {
  var parse = function (t) { try { return JSON.parse(t || "{}"); } catch (e) { return {}; } };
  var seasons = {};
  (parse(progSeasonsJSON).Items || []).forEach(function (s) { seasons[s.Id] = s; });
  var out = {}, from = today - PROGRESS_DAYS * 86400000;
  (parse(episodesJSON).Items || []).forEach(function (ep) {
    var u = ep.UserData || {}, t = Date.parse(u.LastPlayedDate || "");
    if (!u.Played || !ep.SeriesId || !ep.ParentIndexNumber || (t && t < from)) return;
    var k = "p:" + ep.SeriesId + ":" + ep.ParentIndexNumber;
    var p = out[k];
    if (!p) {
      var show = series[ep.SeriesId] || {}, pr = show.ProviderIds || {}, sn = seasons[ep.SeasonId] || {}, su = sn.UserData || {};
      var have = sn.ChildCount || 0, left = su.UnplayedItemCount;
      p = out[k] = { k: k, title: ep.SeriesName || show.Name || "", year: String(show.ProductionYear || ""), season: ep.ParentIndexNumber,
                     imdb: String(pr.Imdb || pr.IMDB || "").toLowerCase(), tmdb: String(pr.Tmdb || pr.TMDB || ""),
                     played: have && typeof left === "number" ? Math.max(0, have - left) : 0, have: have, last: 0, date: "", full: !!su.Played };
    }
    if ((ep.IndexNumber || 0) > p.last) p.last = ep.IndexNumber || 0;
    var d = t ? new Date(t).toISOString().slice(0, 10) : "";
    if (d > p.date) p.date = d;
  });
  return Object.keys(out).map(function (k) { return out[k]; })
    .filter(function (p) { return !p.full && !(p.have && p.played >= p.have); })     // finished seasons are in "plays"
    .map(function (p) { if (!p.played) p.played = p.last; delete p.full; return p; })
    .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; }).slice(0, 40);
}

function plays(moviesJSON, seasonsJSON, seriesJSON, currentJSON, date, episodesJSON, progSeasonsJSON) {
  var parse = function (t) { try { return JSON.parse(t || "{}"); } catch (e) { return {}; } };
  var today = Date.parse(date + "T12:00:00Z"), from = today - PLAYS_DAYS * 86400000, keepFrom = today - PLAYS_KEEP * 86400000;
  var day = function (it) { var u = it.UserData || {}; var t = Date.parse(u.LastPlayedDate || ""); return t ? new Date(t).toISOString().slice(0, 10) : ""; };
  var series = {};
  (parse(seriesJSON).Items || []).forEach(function (s) { series[s.Id] = s; });
  var out = {};
  (parse(currentJSON).plays || []).forEach(function (p) { if (Date.parse(p.date + "T12:00:00Z") >= keepFrom) out[p.k] = p; });
  (parse(moviesJSON).Items || []).forEach(function (it) {
    var d = day(it), pr = it.ProviderIds || {};
    if (!d || Date.parse(d + "T12:00:00Z") < from || !(it.UserData || {}).Played) return;
    var k = "m:" + it.Id + ":" + d;
    out[k] = { k: k, type: "Movie", title: it.Name, year: String(it.ProductionYear || ""), imdb: String(pr.Imdb || pr.IMDB || "").toLowerCase(),
               tmdb: String(pr.Tmdb || pr.TMDB || ""), date: d, jf: it.Id };
  });
  (parse(seasonsJSON).Items || []).forEach(function (it) {
    var d = day(it), u = it.UserData || {};
    if (!u.Played || !it.IndexNumber) return;           // every episode watched; season 0 = specials
    if (!d) d = date;                                    // some servers don't date seasons: count it today
    if (Date.parse(d + "T12:00:00Z") < from) return;
    var show = series[it.SeriesId] || {}, pr = show.ProviderIds || {};
    var k = "s:" + it.SeriesId + ":" + it.IndexNumber;
    if (out[k]) return;                                  // already reported this season
    out[k] = { k: k, type: "TV", title: it.SeriesName || show.Name || "", year: String(show.ProductionYear || ""), season: it.IndexNumber,
               imdb: String(pr.Imdb || pr.IMDB || "").toLowerCase(), tmdb: String(pr.Tmdb || pr.TMDB || ""), date: d, jf: it.SeriesId };
  });
  var list = Object.keys(out).map(function (k) { return out[k]; }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  var prog = episodesJSON ? progress(episodesJSON, progSeasonsJSON, series, today) : [];
  return { json: JSON.stringify({ checked: date, plays: list, progress: prog }, null, 1) + "\n",
           summary: list.filter(function (p) { return Date.parse(p.date + "T12:00:00Z") >= from; }).length + " finished on Jellyfin in the last " + PLAYS_DAYS + " days" };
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
  if (mode === "seasonids") {      // seasons with an episode played lately (for their episode counts)
    var eps = []; try { eps = JSON.parse(io.read(argv[1]) || "{}").Items || []; } catch (e) {}
    var from = Date.parse(argv[2] + "T12:00:00Z") - PROGRESS_DAYS * 86400000, got = {};
    return eps.filter(function (e) { var t = Date.parse((e.UserData || {}).LastPlayedDate || ""); return e.SeasonId && (!t || t >= from) && !got[e.SeasonId] && (got[e.SeasonId] = 1); })
      .map(function (e) { return e.SeasonId; }).slice(0, 40).join(",");
  }
  if (mode === "seriesids") {
    var its = []; try { its = JSON.parse(io.read(argv[1]) || "{}").Items || []; } catch (e) {}
    if (argv[2]) try { its = its.concat(JSON.parse(io.read(argv[2]) || "{}").Items || []); } catch (e) {}
    var seen = {};
    return its.filter(function (it) { return it.SeriesId && (it.UserData || {}).Played && !seen[it.SeriesId] && (seen[it.SeriesId] = 1); }).map(function (it) { return it.SeriesId; }).slice(0, 80).join(",");
  }
  if (mode === "sameplays") {      // "1" when two plays files list the same plays (ignoring the date checked)
    var pl = function (f) { try { var j = JSON.parse(io.read(f) || "{}"); return JSON.stringify([j.plays || [], j.progress || []]); } catch (e) { return "?" + f; } };
    return pl(argv[1]) === pl(argv[2]) ? "1" : "0";
  }
  if (mode === "plays") {
    var p = plays(io.read(argv[1]), io.read(argv[2]), io.read(argv[3]), io.read(argv[4]), argv[6], argv[7] ? io.read(argv[7]) : "", argv[8] ? io.read(argv[8]) : "");
    io.write(argv[5], p.json);
    return p.summary;
  }
  if (mode === "putbody") {
    var body = { message: argv[2], content: io.read(argv[1]).replace(/\s+/g, "") };
    if (argv[3]) body.sha = argv[3];
    return JSON.stringify(body);
  }
  throw new Error("unknown mode " + mode);
}

function run(argv) { return main(argv, IO); }
if (typeof module !== "undefined") module.exports = { main: main, match: match, plays: plays, progress: progress, parseCSV: parseCSV, keyOf: keyOf, normTitle: normTitle };
