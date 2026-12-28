"""WatchLog helper: movies and TV seasons, stored as CSV in data/.

  python scripts/watchlog.py             Handle the issue that triggered the workflow:
                                         "Add movie", "Add TV" (start or log a season),
                                         "Finish TV" (finish/drop a season you're watching), or
                                         "Edit/Delete movie", "Edit/Delete TV" (from the dashboard).
  python scripts/watchlog.py --backfill  Look up IMDb ID, poster and missing countries for
                                         movies and TV shows that don't have them yet.
  python scripts/watchlog.py --refresh-streaming
                                         Re-check which streaming services each To Watch title
                                         is on (JustWatch data via TMDB; needs TMDB_API_KEY).

Lookups use OMDb (https://www.omdbapi.com) with the OMDB_API_KEY secret. If the key is
missing or OMDb is down, entries are still saved, just without the extra details.
"""
import csv
import datetime
import urllib.error
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

DATA = os.path.join(os.path.dirname(__file__), "..", "data")
MOVIES_CSV = os.path.join(DATA, "movies.csv")
TV_CSV = os.path.join(DATA, "tv.csv")
MOVIE_HEADER = ["Movie Name", "Year", "Decade", "Rating", "Country of Origin", "Notes",
                "IMDb ID", "Poster", "Date Watched", "Genre", "Director", "Actors", "Runtime", "IMDb Rating",
                "Start Date", "State", "My Notes", "Watched On"]
MOVIE_BASE = 9          # columns you fill in; the next 5 come from OMDb
# State: blank or "Finished" = watched (counts on Date Watched); "Watching" = started, not finished yet.
# "Notes" holds the watch status (New / Rewatch / Unsure); "My Notes" is your own free-text note.
TV_HEADER = ["Show", "Season", "Start Date", "Finish Date", "State", "Rating",
             "Country of Origin", "Notes", "Years Aired", "IMDb ID", "Poster", "Genre", "IMDb Rating", "My Notes", "Watched On"]
TV_BASE = 11
STATUSES = {"New", "Rewatch", "Unsure"}
M_NOTE, T_NOTE = 16, 13      # where "My Notes" sits in movies.csv / tv.csv
M_ON, T_ON = 17, 14          # "Watched On": the service (or Theater / Other) you watched it on, from Dec 2026 on


def my_note(form, old=""):
    """Your note from the form; keeps the old one when the form doesn't have the field (an older page)."""
    if "My Notes" not in form:
        return old
    n = " ".join(form.get("My Notes", "").split())
    if len(n) > 500:
        raise Problem("Keep the note under 500 characters.")
    return n
def my_on(form, old=""):
    """Where you watched it. Keeps the old value when the form doesn't have the field (an older page)."""
    if "Watched On" not in form:
        return old
    return " ".join(form.get("Watched On", "").split())[:60]


STATES = {"Watching", "Finished", "Dropped"}
NO_RESPONSE = "_No response_"
OMDB_KEY = os.environ.get("OMDB_API_KEY", "").strip()
TMDB_KEY = os.environ.get("TMDB_API_KEY", "").strip()
WATCH_REGION = os.environ.get("WATCH_REGION", "US")
TOWATCH_CSV = os.path.join(DATA, "towatch.csv")
TOWATCH_HEADER = ["Title", "Type", "Year", "Notes", "Added", "IMDb ID", "TMDB ID", "Poster",
                  "Streaming", "Watch Link", "Checked", "Runtime", "Priority", "New On", "New Since", "Seen Seasons"]
SETTINGS_JSON = os.path.join(DATA, "settings.json")
SUGGEST_CSV = os.path.join(DATA, "suggestions.csv")
SUGGEST_HEADER = ["Title", "Type", "Year", "IMDb ID", "TMDB ID", "Poster", "Streaming", "Watch Link", "Runtime",
                  "Because", "Score", "Generated"]
SUGGEST_COUNT = 12       # movies
SUGGEST_TV_COUNT = 8     # TV shows (separate slots, so movies don't crowd them out)
NEW_DAYS = 7            # how long a "New on …" badge stays
TZ = ZoneInfo(os.environ.get("WATCHLOG_TZ", "America/Chicago"))


class Problem(Exception):
    """Bad input; the message is shown on the issue."""


def today():
    return datetime.datetime.now(TZ).date()


# ---------- CSV ----------
def read_csv(path, header):
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8-sig", newline="") as f:
        rows = [r for r in csv.reader(f) if any(c.strip() for c in r)]
    # Older files have fewer columns; pad every row out to the full header.
    return [r[:len(header)] + [""] * (len(header) - len(r)) for r in rows[1:]]


def write_csv(path, header, rows):
    with open(path, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(header)
        w.writerows(rows)


def decade_of(year: int) -> int:
    return (year // 10 * 10) % 100  # sheet convention: 2020s -> 20, 2000s -> 0


# ---------- Parsing helpers ----------
def parse_date(raw, label, default=None):
    raw = (raw or "").strip()
    if not raw:
        return default
    d = None
    m = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", raw)
    if m:
        y, mo, dd = map(int, m.groups())
    else:
        m = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", raw)
        if m:
            mo, dd, y = map(int, m.groups())
    if m:
        try:
            d = datetime.date(y, mo, dd)
        except ValueError:
            d = None
    if d is None:
        raise Problem(f"{label} should look like 2027-01-31 (got '{raw}').")
    if d > today() + datetime.timedelta(days=1):
        raise Problem(f"{label} is in the future ({d}).")
    if d.year < 1950:
        raise Problem(f"{label} looks too early ({d}).")
    return d


def parse_rating(raw, required=True):
    raw = (raw or "").strip()
    if not raw:
        if required:
            raise Problem("Rating is required.")
        return ""
    try:
        r = float(raw)
    except ValueError:
        raise Problem(f"Rating must be a number (got '{raw}').")
    if not 0 <= r <= 10:
        raise Problem(f"Rating must be between 0 and 10 (got '{raw}').")
    return f"{r:g}"


def parse_status(raw):
    s = (raw or "New").strip()
    if s == "New ?":
        s = "Unsure"
    if s not in STATUSES:
        raise Problem(f"Watch Status must be one of {sorted(STATUSES)} (got '{s}').")
    return s


TMDB_LINK_RE = re.compile(r"themoviedb\.org/(movie|tv)/(\d+)|^\s*tmdb[:\s]*(movie|tv)[/:](\d+)\s*$", re.I)


def parse_tmdb_link(raw):
    """'https://www.themoviedb.org/movie/1235336-…' (or 'tmdb:movie:1235336') → 'movie/1235336', else ""."""
    m = TMDB_LINK_RE.search(raw or "")
    return f"{(m.group(1) or m.group(3)).lower()}/{m.group(2) or m.group(4)}" if m else ""


def parse_imdb(raw):
    raw = (raw or "").strip()
    if not raw:
        return ""
    if parse_tmdb_link(raw):
        raise Problem("A TMDB link works here only when the entry already has an IMDb link: edit the entry and paste it there.")
    m = re.search(r"tt\d{5,}", raw)
    if not m:
        raise Problem(f"That IMDb link doesn't look right (got '{raw}'). It should contain an ID like tt0111161.")
    return m.group()


def parse_season(raw):
    raw = (raw or "").strip() or "1"
    m = re.fullmatch(r"(?:s(?:eason)?\s*)?(\d{1,3})", raw, flags=re.I)
    if not m or int(m.group(1)) < 1:
        raise Problem(f"Season should be a number like 1 or 2 (got '{raw}').")
    return int(m.group(1))


# ---------- OMDb ----------
def omdb(params):
    if not OMDB_KEY:
        return None
    url = "https://www.omdbapi.com/?" + urllib.parse.urlencode({**params, "apikey": OMDB_KEY})
    try:
        with urllib.request.urlopen(url, timeout=15) as r:
            data = json.load(r)
    except Exception as e:  # network trouble shouldn't block saving an entry
        print(f"OMDb request failed: {e}", file=sys.stderr)
        return None
    if data.get("Response") == "False":
        if "limit" in (data.get("Error") or "").lower():
            print("OMDb daily limit reached.", file=sys.stderr)
        return None
    return data


ROMAN = {"1": "I", "2": "II", "3": "III", "4": "IV", "5": "V", "6": "VI", "7": "VII", "8": "VIII"}


def title_variants(title):
    """Spellings to try, most faithful first. The saved name is never changed."""
    t = " ".join(title.split())
    out = [t, re.sub(r"\s*:\s*", ": ", t)]
    out.append(re.sub(r"\bpart (\d)\b", lambda m: "Part " + ROMAN.get(m.group(1), m.group(1)), out[-1], flags=re.I))
    out.append(re.sub(r"\bvolume (\d)\b", r"Vol. \1", out[-1], flags=re.I))
    out.append(re.sub(r"\s*(?:vol\.?|volume|part)?\s*\b1$", "", out[-1], flags=re.I))
    out.append(re.sub(r"\s*:\s*", " ", t))
    words = t.split()
    if len(words) == 2 and all(len(w) <= 6 for w in words):
        out.append("".join(words))
    out.append(t.replace("7", "e"))
    out.append(re.sub(r"[^\w\s:'&-]", "", t))
    return [v for v in dict.fromkeys(x.strip() for x in out) if v]


def year_ok(omdb_year, year):
    m = re.match(r"\d{4}", omdb_year or "")
    return m and abs(int(m.group()) - year) <= 1


def tmdb_poster(imdb_id, kind="movie"):
    """TMDB's poster for an IMDb ID, or "" (for titles OMDb has no poster for)."""
    if not TMDB_KEY or not re.fullmatch(r"tt\d+", imdb_id or ""):
        return ""
    hit = tmdb(f"/find/{imdb_id}", external_source="imdb_id") or {}
    order = ("tv_results", "movie_results") if kind == "tv" else ("movie_results", "tv_results")
    for key in order:
        for r in hit.get(key) or []:
            if r.get("poster_path"):
                return f"https://image.tmdb.org/t/p/w342{r['poster_path']}"
    return ""


POSTER_FILLS_PER_RUN = 80


def fill_posters():
    """Log entries saved without a cover ("-": OMDb had none at the time) get TMDB's, once it has one."""
    n = 0
    for path, header, pcol, icol, kind in ((MOVIES_CSV, MOVIE_HEADER, 7, 6, "movie"), (TV_CSV, TV_HEADER, 10, 9, "tv")):
        rows, changed = read_csv(path, header), False
        found = {}
        for r in rows:
            if n >= POSTER_FILLS_PER_RUN:
                break
            if r[pcol].strip() not in ("", "-") or not re.fullmatch(r"tt\d+", r[icol].strip()):
                continue
            iid = r[icol].strip()
            if iid not in found:
                found[iid] = tmdb_poster(iid, kind)
                n += 1
                time.sleep(0.03)
            if found[iid]:
                r[pcol] = found[iid]
                changed = True
        if changed:
            write_csv(path, header, rows)
    return n


def lookup(title="", year=None, imdb_id="", kind="movie"):
    """Best match as {imdb, title, year, years, country, poster}, or None."""
    data = None
    if imdb_id:
        data = omdb({"i": imdb_id})
    else:
        variants = title_variants(title)
        for t in variants:
            for p in ([{"t": t, "y": year, "type": kind}, {"t": t, "y": year}] if year else [{"t": t, "type": kind}]):
                data = omdb(p)
                if data:
                    break
            if data:
                break
        if not data and year:
            for t in variants:
                d = omdb({"t": t})
                if d and year_ok(d.get("Year"), year):
                    data = d
                    break
        if not data:
            for t in variants:
                s = omdb({"s": t, "type": kind})
                hits = (s or {}).get("Search", [])
                hit = next((h for h in hits if not year or year_ok(h.get("Year"), year)), None)
                if hit:
                    data = omdb({"i": hit["imdbID"]})
                    break
    if not data:
        return None
    m = re.match(r"\d{4}", data.get("Year", ""))
    na = lambda v: "" if (v or "N/A") == "N/A" else v
    if not na(data.get("Poster", "")) and data.get("imdbID"):        # OMDb has none (often brand-new titles): try TMDB
        data = {**data, "Poster": tmdb_poster(data["imdbID"], "tv" if kind == "series" else "movie") or "N/A"}
    return {
        "imdb": data.get("imdbID", ""),
        "title": data.get("Title", ""),
        "year": int(m.group()) if m else None,
        "years": na(data.get("Year", "")).replace("–", "-").strip(),
        "country": na(data.get("Country", "")).split(",")[0].strip(),  # first-listed country
        "poster": na(data.get("Poster", "")),
        "genre": na(data.get("Genre", "")).replace(", ", "; "),
        "director": na(data.get("Director", "")).replace(", ", "; "),
        "actors": na(data.get("Actors", "")).replace(", ", "; "),
        "runtime": (re.match(r"\d+", na(data.get("Runtime", ""))) or [""])[0],
        "rating": na(data.get("imdbRating", "")),
    }


def movie_extras(match, old=None):
    """Genre, Director, Actors, Runtime, IMDb Rating for a movie row ("-" = looked up, nothing there)."""
    if match and match.get("imdb") and "genre" in match:
        return [match["genre"] or "-", match["director"] or "-", match["actors"] or "-", match["runtime"] or "-", match["rating"] or "-"]
    return list(old[MOVIE_BASE:MOVIE_BASE + 5]) if old else ["", "", "", "", ""]


def tv_extras(match, old=None):
    """Genre, IMDb Rating for a TV row."""
    if match and match.get("imdb") and "genre" in match:
        return [match["genre"] or "-", match["rating"] or "-"]
    return list(old[TV_BASE:TV_BASE + 2]) if old else ["", ""]


def matched_note(match, where):
    if match and match["imdb"]:
        shown = f"{match['title']} ({match['years'] or match['year']})" if match["title"] else match["imdb"]
        msg = f"\n\nMatched on IMDb: [{shown}](https://www.imdb.com/title/{match['imdb']}/)"
        msg += f"\n\nIf that's the wrong title, fix the IMDb ID in `{where}`."
        if match["poster"]:
            msg += f"\n\n<img src=\"{match['poster']}\" width=\"120\">"
        return msg
    return "\n\nNo IMDb match found, so there's no link or poster for this one." if OMDB_KEY else ""


# ---------- Issue form ----------
def parse_form(body: str) -> dict:
    """Issue forms render as '### Label' followed by the answer."""
    fields, label, lines = {}, None, []
    for line in body.replace("\r\n", "\n").split("\n"):
        m = re.match(r"^###\s+(.*)$", line)
        if m:
            if label is not None:
                fields[label] = "\n".join(lines).strip()
            label, lines = m.group(1).strip(), []
        elif label is not None:
            lines.append(line)
    if label is not None:
        fields[label] = "\n".join(lines).strip()
    return {k: ("" if v == NO_RESPONSE else " ".join(v.split())) for k, v in fields.items()}


def kind_of(issue):
    labels = {(l.get("name") if isinstance(l, dict) else l) for l in issue.get("labels", [])}
    title = (issue.get("title") or "").lower()
    for prefix, kind in (("edit movie:", "edit-movie"), ("delete movie:", "delete-movie"),
                         ("edit tv:", "edit-tv"), ("delete tv:", "delete-tv"),
                         ("add to watch:", "add-towatch"), ("edit to watch:", "edit-towatch"),
                         ("delete to watch:", "delete-towatch"), ("bulk to watch:", "bulk-towatch"), ("bulk suggestions:", "bulk-suggestions"), ("save top:", "save-top"), ("rate seen batch:", "rate-seen-batch"), ("rate seen:", "rate-seen"), ("rate entry:", "rate-entry"), ("import history:", "import-history"), ("update settings:", "settings"),
                         ("dismiss suggestion:", "dismiss-suggestion"), ("unhide suggestion:", "unhide-suggestion"), ("save push:", "save-push"), ("save list:", "save-list"),
                         ("delete list:", "delete-list"), ("save likes:", "save-likes"),
                         ("import letterboxd:", "import-letterboxd")):
        if title.startswith(prefix):
            return kind
    if title.startswith("finish movie:"):
        return "finish-movie"
    if "finish-tv" in labels or title.startswith("finish tv:"):
        return "finish-tv"
    if "add-tv" in labels or title.startswith("add tv:"):
        return "add-tv"
    if "add-movie" in labels or title.startswith("add movie:"):
        return "add-movie"
    return None


# ---------- Movies ----------
def add_movie(form):
    name = form.get("Movie Name", "")
    if not name:
        raise Problem("Movie Name is empty.")
    year_raw = form.get("Year", "")
    max_year = today().year + 1
    year = None
    if year_raw:
        if not re.fullmatch(r"\d{4}", year_raw) or not 1888 <= int(year_raw) <= max_year:
            raise Problem(f"Year must be a 4-digit year between 1888 and {max_year} (got '{year_raw}').")
        year = int(year_raw)
    watching = (form.get("Progress", "") or "Finished").strip() == "Watching"
    status = parse_status(form.get("Watch Status", ""))
    if watching:          # started, not finished: no rating or watched date yet
        rating, watched = "", None
        start = parse_date(form.get("Start Date", ""), "Start Date", default=today())
        if any(r[15] == "Watching" and norm(r[0]) == norm(name) for r in read_csv(MOVIES_CSV, MOVIE_HEADER)):
            raise Problem(f"You're already watching {name}. Use Finish under Watching now on the dashboard.")
    else:
        rating = parse_rating(form.get("Rating", ""))
        watched = parse_date(form.get("Date Watched", ""), "Date Watched", default=today())
        start = None
    country = form.get("Country of Origin", "")
    imdb_id = parse_imdb(form.get("IMDb Link", ""))

    match = lookup(name, year, imdb_id, "movie")
    if imdb_id and not match:
        match = {"imdb": imdb_id, "title": "", "year": None, "years": "", "country": "", "poster": ""}
    if year is None:
        if match and match["year"]:
            year = match["year"]
        else:
            why = "the OMDb key isn't set up" if not OMDB_KEY else f"I couldn't find “{name}” on OMDb"
            raise Problem(f"No release year was given and {why}. Add the release year (or an IMDb link).")
    if not country and match:
        country = match["country"]

    rows = read_csv(MOVIES_CSV, MOVIE_HEADER)
    rows.append([name, year, decade_of(year), rating, country, status,
                 match["imdb"] if match else "", (match["poster"] or "-") if match and match["imdb"] else "",
                 watched.isoformat() if watched else ""] + movie_extras(match)
                + ([start.isoformat(), "Watching"] if watching else ["", ""]) + [my_note(form), my_on(form)])
    write_csv(MOVIES_CSV, MOVIE_HEADER, rows)

    if watching:
        return (f"✅ Started **{name}** ({year}) on {start:%b %-d, %Y}. Use Finish under Watching now on the dashboard when you're done."
                + matched_note(match, "data/movies.csv"))
    msg = (f"✅ Added **{name}** ({year}), watched {watched:%b %-d, %Y} — rating {rating}, {status}"
           + (f", {country}" if country else "") + ".")
    return msg + matched_note(match, "data/movies.csv")


def finish_movie(form):
    """Finish a movie you started (it then counts toward the day you finished), or stop watching it (removes it)."""
    name = form.get("Movie Name", "")
    outcome = (form.get("Outcome", "") or "Finished").strip()
    if outcome not in ("Finished", "Stopped"):
        raise Problem(f"Outcome must be Finished or Stopped (got '{outcome}').")
    rows = read_csv(MOVIES_CSV, MOVIE_HEADER)
    hits = [i for i, r in enumerate(rows) if r[15] == "Watching" and norm(r[0]) == norm(name)]
    try:
        hint = int(form.get("Row", ""))
    except ValueError:
        hint = -1
    i = hint if hint in hits else (hits[0] if len(hits) == 1 else None)
    if i is None:
        watching = [r[0] for r in rows if r[15] == "Watching"]
        raise Problem(f"I couldn't find {name} in the movies you're watching."
                      + (f" Currently watching: {', '.join(watching)}." if watching else " No movies are marked as watching."))
    row = rows[i]
    if outcome == "Stopped":
        del rows[i]
        write_csv(MOVIES_CSV, MOVIE_HEADER, rows)
        return f"✅ Stopped watching **{row[0]}**. It's been removed from Watching now."
    finish = parse_date(form.get("Finish Date", ""), "Finish Date", default=today())
    start = datetime.date.fromisoformat(row[14]) if row[14] else finish
    if finish < start:
        raise Problem(f"Finish Date ({finish}) is before the Start Date ({start}).")
    row[3] = parse_rating(form.get("Rating", ""))
    row[8], row[15] = finish.isoformat(), "Finished"
    row[M_NOTE] = my_note(form, row[M_NOTE])
    row[M_ON] = my_on(form, row[M_ON])
    write_csv(MOVIES_CSV, MOVIE_HEADER, rows)
    days = (finish - start).days + 1
    return (f"✅ Finished **{row[0]}** on {finish:%b %-d, %Y} — rating {row[3]}."
            + (f" Took {days} days." if days > 1 else ""))


# ---------- TV ----------
def same_show(a, b):
    return " ".join(a.split()).casefold() == " ".join(b.split()).casefold()


def add_tv(form):
    show = form.get("Show", "")
    if not show:
        raise Problem("Show is empty.")
    season = parse_season(form.get("Season", ""))
    status = parse_status(form.get("Watch Status", ""))
    state = (form.get("Progress", "") or "Watching").strip()
    if state not in STATES:
        raise Problem(f"Progress must be Watching, Finished or Dropped (got '{state}').")
    start = parse_date(form.get("Start Date", ""), "Start Date", default=today())
    finish, rating = None, ""
    if state != "Watching":
        finish = parse_date(form.get("Finish Date", ""), "Finish Date", default=today())
        if finish < start:
            raise Problem(f"Finish Date ({finish}) is before Start Date ({start}).")
        rating = parse_rating(form.get("Rating", ""), required=(state == "Finished"))
    country = form.get("Country of Origin", "")
    imdb_id = parse_imdb(form.get("IMDb Link", ""))
    year_raw = form.get("Year", "")                      # optional: the year the show first aired, for a better match
    year = None
    if year_raw:
        if not re.fullmatch(r"\d{4}", year_raw) or not 1928 <= int(year_raw) <= today().year + 1:
            raise Problem(f"Year must be the 4-digit year the show first aired (got '{year_raw}').")
        year = int(year_raw)

    rows = read_csv(TV_CSV, TV_HEADER)
    for r in rows:
        if same_show(r[0], show) and r[1] == str(season) and r[4] == "Watching":
            raise Problem(f"You're already watching {r[0]} season {season}. Use Finish on the dashboard instead.")

    # Reuse what we already know about this show from earlier seasons.
    # With a year, only a logged show from around that year counts (two shows can share a name).
    known = next((r for r in reversed(rows) if same_show(r[0], show) and r[9] and (not year or year_ok(r[8], year))), None)
    if known and not imdb_id:
        match = {"imdb": known[9], "title": "", "year": None, "years": known[8], "country": known[6], "poster": known[10],
                 "genre": known[11].strip("-"), "rating": known[12].strip("-")}
        show = known[0]  # keep one spelling per show
    else:
        match = lookup(show, year, imdb_id, "series")
        if imdb_id and not match:
            match = {"imdb": imdb_id, "title": "", "year": None, "years": "", "country": "", "poster": ""}
    if not country and match:
        country = match["country"]

    rows.append([show, season, start.isoformat(), finish.isoformat() if finish else "", state, rating,
                 country, status, match["years"] if match else "", match["imdb"] if match else "",
                 (match["poster"] or "-") if match and match["imdb"] else ""] + tv_extras(match) + [my_note(form), my_on(form)])
    write_csv(TV_CSV, TV_HEADER, rows)

    if state == "Watching":
        msg = f"✅ Started **{show}** season {season} on {start:%b %-d, %Y}. Mark it finished from the dashboard when you're done."
    else:
        msg = (f"✅ Logged **{show}** season {season} — {state.lower()} {finish:%b %-d, %Y}"
               + (f", rating {rating}" if rating else "") + (f", {country}" if country else "") + ".")
    return msg + (matched_note(match, "data/tv.csv") if not known or imdb_id else "")


def finish_tv(form):
    show = form.get("Show", "")
    season = parse_season(form.get("Season", ""))
    outcome = (form.get("Outcome", "") or "Finished").strip()
    if outcome not in ("Finished", "Dropped"):
        raise Problem(f"Outcome must be Finished or Dropped (got '{outcome}').")
    finish = parse_date(form.get("Finish Date", ""), "Finish Date", default=today())
    rating = parse_rating(form.get("Rating", ""), required=(outcome == "Finished"))

    rows = read_csv(TV_CSV, TV_HEADER)
    row = next((r for r in rows if same_show(r[0], show) and r[1] == str(season) and r[4] == "Watching"), None)
    if not row:
        watching = [f"{r[0]} season {r[1]}" for r in rows if r[4] == "Watching"]
        raise Problem(f"I couldn't find {show} season {season} in what you're watching."
                      + (f" Currently watching: {', '.join(watching)}." if watching else " Nothing is marked as watching."))
    start = datetime.date.fromisoformat(row[2]) if row[2] else finish
    if finish < start:
        raise Problem(f"Finish Date ({finish}) is before the Start Date ({start}).")
    row[3], row[4], row[5] = finish.isoformat(), outcome, rating
    row[T_NOTE] = my_note(form, row[T_NOTE])
    row[T_ON] = my_on(form, row[T_ON])
    write_csv(TV_CSV, TV_HEADER, rows)

    days = (finish - start).days + 1
    return (f"✅ {'Finished' if outcome == 'Finished' else 'Dropped'} **{row[0]}** season {season} on {finish:%b %-d, %Y}"
            + (f" — rating {rating}" if rating else "") + f". Took {days} day{'s' if days != 1 else ''}.")


# ---------- Edit / delete ----------
# The dashboard sends the row number it saw plus a few of the row's original values.
# We only touch a row whose values still match, so a stale page can't edit the wrong entry.
MOVIE_KEYS = {"Movie Name": 0, "Year": 1, "Rating": 3, "Notes": 5, "Date Watched": 8}
TV_KEYS = {"Show": 0, "Season": 1, "Start Date": 2, "Finish Date": 3, "State": 4}
norm = lambda v: " ".join(str(v or "").split()).casefold()


def find_row(rows, form, keys, what):
    try:
        orig = json.loads(form.get("Original", "") or "{}")
    except ValueError:
        raise Problem("The edit request is missing the original entry. Refresh the dashboard and try again.")
    if not orig:
        raise Problem("The edit request is missing the original entry. Refresh the dashboard and try again.")
    same = lambda r: all(norm(r[i]) == norm(orig.get(k, "")) for k, i in keys.items())
    try:
        hint = int(form.get("Row", ""))
    except ValueError:
        hint = -1
    if 0 <= hint < len(rows) and same(rows[hint]):
        return hint
    hits = [i for i, r in enumerate(rows) if same(r)]
    if len(hits) == 1:
        return hits[0]
    if not hits:
        raise Problem(f"I couldn't find that {what}. It may have been changed since the page loaded. Refresh the dashboard and try again.")
    raise Problem(f"There are {len(hits)} identical {what} entries, so I can't tell which one you meant. Edit the CSV directly.")


def rate_entry(form):
    """Change just the rating of a movie or TV season in your log (the stars in a details window)."""
    tv = (form.get("Kind") or "").strip().lower() in ("tv", "season")
    path, header = (TV_CSV, TV_HEADER) if tv else (MOVIES_CSV, MOVIE_HEADER)
    keys = TV_KEYS if tv else {k: v for k, v in MOVIE_KEYS.items() if k != "Rating"}   # match without the old rating
    rows = read_csv(path, header)
    i = find_row(rows, form, keys, "TV season" if tv else "movie")
    r = rows[i]
    finished = tv and r[4] == "Finished"
    rating = parse_rating(form.get("Rating", ""), required=finished or not tv)
    r[5 if tv else 3] = rating
    write_csv(path, header, rows)
    what = f"{r[0]} season {r[1]}" if tv else r[0]
    return f"✅ Rated **{what}**: {rating}/10." if rating else f"✅ Cleared the rating for **{what}**."


def edit_movie(form):
    rows = read_csv(MOVIES_CSV, MOVIE_HEADER)
    i = find_row(rows, form, MOVIE_KEYS, "movie")
    old = rows[i]
    name = form.get("Movie Name", "")
    if not name:
        raise Problem("Movie Name is empty.")
    year_raw = form.get("Year", "")
    max_year = today().year + 1
    year = None
    if year_raw:
        if not re.fullmatch(r"\d{4}", year_raw) or not 1888 <= int(year_raw) <= max_year:
            raise Problem(f"Year must be a 4-digit year between 1888 and {max_year} (got '{year_raw}').")
        year = int(year_raw)
    rating = parse_rating(form.get("Rating", ""))
    status = parse_status(form.get("Watch Status", ""))
    watched = parse_date(form.get("Date Watched", ""), "Date Watched")   # blank stays blank (undated 2026 movies)
    country = form.get("Country of Origin", "")
    tlink = parse_tmdb_link(form.get("IMDb Link", ""))
    if tlink:                                             # TMDB link: keep the IMDb ID, point it at that TMDB entry
        if not re.fullmatch(r"tt\d+", old[6] or ""):
            raise Problem("This entry has no IMDb link yet, so a TMDB link has nothing to attach to. Paste the IMDb link first.")
        link_tmdb(old[6], tlink)
        poster = tmdb_poster(old[6]) or old[7] or "-"
        rows[i] = [name, year if year is not None else old[1], decade_of(year if year is not None else int(old[1])), rating, country or old[4], status, old[6], poster,
                   watched.isoformat() if watched else ""] + list(old[9:14]) + list(old[14:16]) + [my_note(form, old[M_NOTE]), my_on(form, old[M_ON])]
        write_csv(MOVIES_CSV, MOVIE_HEADER, rows)
        return (f"✅ Linked **{name}** to TMDB ({tlink}). " + ("Its poster is in. " if poster.startswith("http") else "TMDB has no poster for it yet. ")
                + "Details and poster choices come with the next Refresh streaming info.")
    imdb_id = parse_imdb(form.get("IMDb Link", ""))

    imdb, poster, match = old[6], old[7], None
    year_changed = year is not None and str(year) != old[1].strip()
    researched = False
    if imdb_id and imdb_id != old[6]:                     # new IMDb ID typed in
        match = lookup(imdb_id=imdb_id) or {"imdb": imdb_id, "title": "", "year": None, "years": "", "country": "", "poster": ""}
    elif not imdb_id and (old[6] or year is None):        # ID cleared (or year missing): look it up again
        match, researched = lookup(name, year, kind="movie"), True
    elif imdb_id and year_changed:                        # same ID but a corrected year: the match was likely wrong
        match, researched = lookup(name, year, kind="movie"), True
        if not match:
            imdb_id = ""                                  # old ID was for another year's movie; drop it
    if match:
        imdb, poster = match["imdb"], (match["poster"] or "-")
    elif not imdb_id:
        imdb, poster = "", ""
    if year is None:
        if match and match["year"]:
            year = match["year"]
        else:
            raise Problem("Release year is empty and I couldn't look it up. Add the release year.")
    if match and (not country or (researched and norm(country) == norm(old[4]))):
        country = match["country"] or country             # country you left as-is follows the new match

    rows[i] = [name, year, decade_of(year), rating, country, status, imdb, poster,
               watched.isoformat() if watched else ""] + (movie_extras(match) if match else (movie_extras(None, old) if imdb else ["", "", "", "", ""])) \
        + list(old[14:16]) + [my_note(form, old[M_NOTE]), my_on(form, old[M_ON])]  # keep Start Date / State
    write_csv(MOVIES_CSV, MOVIE_HEADER, rows)
    changes = [MOVIE_HEADER[j] for j in list(range(MOVIE_BASE)) + [M_NOTE, M_ON] if norm(old[j]) != norm(rows[i][j]) and MOVIE_HEADER[j] != "Decade"]
    msg = f"✅ Updated **{name}** ({year})" + (f": changed {', '.join(changes)}." if changes else ". Nothing changed.")
    if researched and not match:
        msg += f"\n\nI searched IMDb again for “{name}” ({year}) but found no match, so the old IMDb link was removed. Paste the right IMDb link to add one."
    return msg + (matched_note(match, "data/movies.csv") if match else "")


def delete_movie(form):
    rows = read_csv(MOVIES_CSV, MOVIE_HEADER)
    i = find_row(rows, form, MOVIE_KEYS, "movie")
    gone = rows.pop(i)
    write_csv(MOVIES_CSV, MOVIE_HEADER, rows)
    return f"✅ Deleted **{gone[0]}** ({gone[1]})" + (f", watched {gone[8]}" if gone[8] else "") + "."


def edit_tv(form):
    rows = read_csv(TV_CSV, TV_HEADER)
    i = find_row(rows, form, TV_KEYS, "TV season")
    old = rows[i]
    show = form.get("Show", "")
    if not show:
        raise Problem("Show is empty.")
    season = parse_season(form.get("Season", ""))
    status = parse_status(form.get("Watch Status", ""))
    state = (form.get("Progress", "") or "Watching").strip()
    if state not in STATES:
        raise Problem(f"Progress must be Watching, Finished or Dropped (got '{state}').")
    start = parse_date(form.get("Start Date", ""), "Start Date", default=today())
    finish, rating = None, ""
    if state != "Watching":
        finish = parse_date(form.get("Finish Date", ""), "Finish Date", default=today())
        if finish < start:
            raise Problem(f"Finish Date ({finish}) is before Start Date ({start}).")
        rating = parse_rating(form.get("Rating", ""), required=(state == "Finished"))
    country = form.get("Country of Origin", "")
    tlink = parse_tmdb_link(form.get("IMDb Link", ""))
    if tlink:                                             # TMDB link: keep the IMDb ID, point it at that TMDB entry (poster fills on refresh)
        if not re.fullmatch(r"tt\d+", old[9] or ""):
            raise Problem("This entry has no IMDb link yet, so a TMDB link has nothing to attach to. Paste the IMDb link first.")
        link_tmdb(old[9], tlink)
        form = {**form, "IMDb Link": old[9]}
    imdb_id = parse_imdb(form.get("IMDb Link", ""))
    if state == "Watching" and any(j != i and same_show(r[0], show) and r[1] == str(season) and r[4] == "Watching" for j, r in enumerate(rows)):
        raise Problem(f"You're already watching {show} season {season} in another entry.")

    aired, imdb, poster, match = old[8], old[9], old[10], None
    if imdb_id and imdb_id != old[9]:
        match = lookup(imdb_id=imdb_id) or {"imdb": imdb_id, "title": "", "year": None, "years": "", "country": "", "poster": ""}
    elif not imdb_id and old[9]:
        match = lookup(show, kind="series")
    if match:
        aired, imdb, poster = match["years"] or aired, match["imdb"], (match["poster"] or "-")
    elif not imdb_id:
        imdb, poster = "", ""
    if not country and match:
        country = match["country"]

    rows[i] = [show, season, start.isoformat(), finish.isoformat() if finish else "", state, rating,
               country, status, aired, imdb, poster] + (tv_extras(match) if match else (tv_extras(None, old) if imdb else ["", ""])) \
        + [my_note(form, old[T_NOTE]), my_on(form, old[T_ON])]
    write_csv(TV_CSV, TV_HEADER, rows)
    changes = [TV_HEADER[j] for j in list(range(TV_BASE)) + [T_NOTE, T_ON] if norm(old[j]) != norm(rows[i][j])]
    msg = f"✅ Updated **{show}** season {season}" + (f": changed {', '.join(changes)}." if changes else ". Nothing changed.")
    return msg + (matched_note(match, "data/tv.csv") if match else "")


def delete_tv(form):
    rows = read_csv(TV_CSV, TV_HEADER)
    i = find_row(rows, form, TV_KEYS, "TV season")
    gone = rows.pop(i)
    write_csv(TV_CSV, TV_HEADER, rows)
    return f"✅ Deleted **{gone[0]}** season {gone[1]}."


# ---------- To Watch + streaming availability ----------
# Streaming data is JustWatch's, read through TMDB's watch-providers API (the licensed route;
# JustWatch requires attribution, which the dashboard shows). Only subscription and free
# streaming count; rent/buy offers are ignored.
TOWATCH_KEYS = {"Title": 0, "Type": 1, "Year": 2}


def tmdb(path, **params):
    if not TMDB_KEY:
        return None
    headers = {"Accept": "application/json"}
    if TMDB_KEY.startswith("eyJ"):                      # v4 "read access token"
        headers["Authorization"] = f"Bearer {TMDB_KEY}"
    else:                                               # v3 "API key"
        params["api_key"] = TMDB_KEY
    m = re.fullmatch(r"/find/(tt\d+)", path)
    if m and params.get("external_source") == "imdb_id":
        ref = tmdb_links().get(m.group(1))
        if ref:                                           # you linked this IMDb ID to a TMDB entry by hand: answer with that entry
            kind, tid = ref.split("/")
            obj = tmdb(f"/{kind}/{tid}") or {}
            if obj.get("id"):
                obj.setdefault("media_type", kind)
                return {"movie_results": [obj] if kind == "movie" else [], "tv_results": [obj] if kind == "tv" else []}
    url = f"https://api.themoviedb.org/3{path}?" + urllib.parse.urlencode(params)
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=15) as r:
            return json.load(r)
    except Exception as e:
        print(f"TMDB request failed ({path}): {e}", file=sys.stderr)
        return None


_TMDB_LINKS = None


def tmdb_links():
    """IMDb ID → "movie/123" for titles TMDB doesn't connect to their IMDb ID (set by pasting a TMDB link in Edit)."""
    global _TMDB_LINKS
    if _TMDB_LINKS is None:
        try:
            _TMDB_LINKS = dict(load_settings().get("tmdb_links") or {})
        except Exception:
            _TMDB_LINKS = {}
    return _TMDB_LINKS


def link_tmdb(imdb_id, ref, details_key=None):
    """Remember that imdb_id is TMDB's `ref`, and queue its details for the next refresh (a stub with the TMDB ref,
    so Change poster can already ask for poster choices)."""
    global _TMDB_LINKS
    settings = load_settings()
    settings.setdefault("tmdb_links", {})[imdb_id] = ref
    save_settings(settings)
    _TMDB_LINKS = dict(settings["tmdb_links"])
    k = details_key or imdb_id
    store = load_json(DETAILS_JSON) or {}
    store[k] = {"tmdb": ref}
    with open(DETAILS_JSON, "w", encoding="utf-8") as f:
        json.dump(store, f, ensure_ascii=False, separators=(",", ":"))


def tmdb_find(title, typ, year=None, imdb_id="", tmdb_id=""):
    """Return (kind, tmdb id) for a title, or (kind, None)."""
    kind = "tv" if typ == "TV" else "movie"
    if tmdb_id:
        return kind, tmdb_id
    if imdb_id:
        hit = tmdb(f"/find/{imdb_id}", external_source="imdb_id") or {}
        for k, key in (("movie", "movie_results"), ("tv", "tv_results")):
            if hit.get(key):
                return k, str(hit[key][0]["id"])
    for t in title_variants(title):
        params = {"query": t, "include_adult": "false"}
        if year:
            params["year" if kind == "movie" else "first_air_date_year"] = year
        res = (tmdb(f"/search/{kind}", **params) or {}).get("results") or []
        if not res and year:                             # years differ between sources; retry without
            params.pop("year", None); params.pop("first_air_date_year", None)
            res = (tmdb(f"/search/{kind}", **params) or {}).get("results") or []
        if res:
            return kind, str(res[0]["id"])
    return kind, None


# The same service is often listed several ways ("Shudder", "Shudder Amazon Channel",
# "Shudder Apple TV channel", ...). Fold those into one name.
SERVICE_ALIASES = {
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
}


def canon_service(name):
    n = " ".join(name.split())
    n = re.sub(r"\s+(amazon channel|apple tv channel|roku premium channel)$", "", n, flags=re.I)
    n = re.sub(r"\s+(standard |basic )?with ads$", "", n, flags=re.I)
    return SERVICE_ALIASES.get(n.casefold(), n)


def tmdb_details(kind, tid):
    """Title, year, IMDb ID, poster and streaming services for one TMDB title."""
    d = tmdb(f"/{kind}/{tid}", append_to_response="external_ids,watch/providers") or {}
    if not d:
        return None
    date = d.get("release_date") or d.get("first_air_date") or ""
    region = ((d.get("watch/providers") or {}).get("results") or {}).get(WATCH_REGION) or {}
    services = []
    for group in ("flatrate", "free", "ads"):
        for p in sorted(region.get(group) or [], key=lambda p: p.get("display_priority", 99)):
            name = canon_service(p.get("provider_name", ""))
            if name and name not in services:
                services.append(name)
    return {
        "title": d.get("title") or d.get("name") or "",
        "year": date[:4],
        "imdb": d.get("imdb_id") or (d.get("external_ids") or {}).get("imdb_id") or "",
        "poster": f"https://image.tmdb.org/t/p/w342{d['poster_path']}" if d.get("poster_path") else "",
        "streaming": "; ".join(services),
        "link": region.get("link", ""),
        "runtime": str(d.get("runtime") or (d.get("episode_run_time") or [None])[0]
                       or (d.get("last_episode_to_air") or {}).get("runtime") or ""),
        "genres": [g.get("name") for g in d.get("genres") or [] if g.get("name")],
    }


GENRES_JSON = os.path.join(DATA, "genres.json")


def save_genres(found):
    """data/genres.json: genres for Discover and New this week titles ("movie:123": ["Drama", …]), which their CSVs don't
    carry. The dashboard's weather picks use them. Only titles still in either list are kept."""
    try:
        with open(GENRES_JSON, encoding="utf-8") as f:
            old = json.load(f)
    except (OSError, ValueError):
        old = {}
    old.update({k: v for k, v in found.items() if v})
    live = {f"{'tv' if r[1] == 'TV' else 'movie'}:{r[4]}" for r in read_csv(SUGGEST_CSV, SUGGEST_HEADER)} \
        | {f"{'tv' if r[1] == 'TV' else 'movie'}:{r[4]}" for r in read_csv(ARRIVALS_CSV, ARRIVALS_HEADER)}
    with open(GENRES_JSON, "w", encoding="utf-8") as f:
        json.dump({k: v for k, v in sorted(old.items()) if k in live}, f, ensure_ascii=False, separators=(",", ":"))


def refresh_row(r):
    """Fill in IDs/poster and today's streaming services for one To Watch row. Returns True if found."""
    kind, tid = tmdb_find(r[0], r[1], r[2] or None, r[5], r[6])
    info = tmdb_details(kind, tid) if tid else None
    if not info:
        return False
    r[2] = r[2] or info["year"]
    r[5] = r[5] or info["imdb"]
    r[6] = tid
    r[7] = info["poster"] or r[7]
    r[8], r[9] = info["streaming"], info["link"]
    r[10] = today().isoformat()
    r[11] = info["runtime"] or r[11]
    return info


def parse_priority(raw):
    return "Next up" if norm(raw) in ("next up", "yes", "true", "1", "★") else ""


def load_settings():
    try:
        with open(SETTINGS_JSON, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def update_settings(form):
    settings = load_settings()
    if "Jellyfin Ignore" in form and "Services" not in form:   # a Jellyfin play that wasn't you
        k = (form.get("Jellyfin Ignore") or "").strip()[:120]
        if k:
            settings["jfIgnore"] = (list(dict.fromkeys([*settings.get("jfIgnore", []), k])))[-300:]
            save_settings(settings)
        return "✅ Hidden from Watched on Jellyfin."
    if "Duplicate Ignore" in form and "Services" not in form:  # Fix-ups → Duplicates: "Not a duplicate"
        k = (form.get("Duplicate Ignore") or "").strip()[:200]
        if k:
            settings["dupIgnore"] = (list(dict.fromkeys([*settings.get("dupIgnore", []), k])))[-300:]
            save_settings(settings)
        return "✅ Won't flag that pair as a duplicate again."
    if "Accent" in form and "Services" not in form:            # accent color (blank = the default blue)
        v = (form.get("Accent") or "").strip().lower()
        if re.fullmatch(r"#[0-9a-f]{6}", v):
            settings["accent"] = v
        else:
            settings.pop("accent", None)
        save_settings(settings)
        return "✅ Accent color saved."
    if "Poster Key" in form and "Services" not in form:        # Change poster: a TMDB poster path, or blank to reset
        k, path = (form.get("Poster Key") or "").strip()[:80], (form.get("Poster Path") or "").strip()
        if not k:
            raise Problem("Which title? The poster change was missing its key.")
        posters = settings.get("posters") or {}
        if re.fullmatch(r"/[\w.-]+\.(jpg|jpeg|png|webp)", path):
            posters[k] = path
        elif re.fullmatch(r"https://[^\s\"'<>]{4,600}", path):          # your own image link (for titles TMDB doesn't have)
            posters[k] = path
        else:
            posters.pop(k, None)
        settings["posters"] = posters
        save_settings(settings)
        return "✅ Poster changed." if k in posters else "✅ Poster back to the default."
    if "Poster Options Key" in form and "Services" not in form:   # fetch the poster choices for one title now
        k, t = (form.get("Poster Options Key") or "").strip()[:80], (form.get("TMDB") or "").strip()
        m = re.fullmatch(r"(movie|tv)/(\d+)", t)
        if not k or not m:
            raise Problem("Couldn't tell which title to get posters for.")
        n = poster_options((k, m.group(1), m.group(2)))
        return f"✅ Found {n} poster{'s' if n != 1 else ''} to choose from. Reload the page and open Change poster again."
    if "Unrated Skip" in form and "Services" not in form:      # Overview → Unrated: "Not now"
        k = re.sub(r"\D", "", form.get("Unrated Skip") or "")[:12]
        if k:
            settings["unratedSkip"] = (list(dict.fromkeys([*settings.get("unratedSkip", []), k])))[-1000:]
            save_settings(settings)
        return "✅ Won't ask to rate that one in Unrated (you can still rate it on your Seen it list)."
    if "Leaving Noted" in form and "Services" not in form:    # Leaving soon: "✓ Noted" (key → the leaving date you saw)
        try:
            items = json.loads(form.get("Leaving Noted") or "[]")
        except ValueError:
            raise Problem("The noted titles couldn't be read. Refresh the dashboard and try again.")
        noted, today_s = dict(settings.get("leavingNoted") or {}), today().isoformat()
        for it in items if isinstance(items, list) else []:
            k, d = str(it.get("key") or "")[:120], str(it.get("date") or "")
            if not k:
                continue
            if it.get("off"):
                noted.pop(k, None)
            elif re.fullmatch(r"\d{4}-\d{2}-\d{2}", d):
                noted[k] = d
        settings["leavingNoted"] = {k: d for k, d in noted.items() if d >= today_s}      # gone once the date has passed
        save_settings(settings)
        return "✅ Noted." if any(not it.get("off") for it in items) else "✅ Back in the Leaving soon count."
    if "Friends" in form and "Services" not in form:          # just the friends list
        names = [x.strip().strip("@") for x in re.split(r"[;,\n]", form.get("Friends", "")) if x.strip()]
        names = [x for x in names if re.fullmatch(r"[A-Za-z0-9-]{1,39}(/[\w.-]{1,100})?", x)]
        settings["friends"] = list(dict.fromkeys(names))[:20]
        save_settings(settings)
        return f"✅ Saved your friends ({len(settings['friends'])}): {', '.join(settings['friends']) or 'none'}."
    services = [canon_service(x) for x in re.split(r"[;\n]", form.get("Services", "")) if x.strip()]
    settings["services"] = list(dict.fromkeys(services))
    if "Prices" in form:          # {service: {"price": 17.99, "shared": true}}; blank / 0 = free
        try:
            raw = json.loads(form.get("Prices") or "{}")
        except ValueError:
            raw = {}
        prices = {}
        for k, v in (raw.items() if isinstance(raw, dict) else []):
            k = canon_service(k)
            if not isinstance(v, dict) or k not in settings["services"]:
                continue
            try:
                price = round(max(0.0, min(500.0, float(v.get("price") or 0))), 2)
            except (TypeError, ValueError):
                price = 0.0
            if v.get("free"):
                prices[k] = {"price": 0.0, "shared": bool(v.get("shared")), "free": True}
            elif price or v.get("shared"):
                prices[k] = {"price": price, "shared": bool(v.get("shared"))}
        settings["prices"] = prices
    save_settings(settings)
    # Suggestions only ever show services you have: trim them to the new list right away.
    mine = {norm(x) for x in settings["services"]}
    rows = read_csv(SUGGEST_CSV, SUGGEST_HEADER)
    if rows and mine:
        kept = []
        for r in rows:
            r[6] = "; ".join(x for x in r[6].split("; ") if x and norm(x) in mine)
            if r[6]:
                kept.append(r)
        write_csv(SUGGEST_CSV, SUGGEST_HEADER, kept)
    n = len(settings["services"])
    return f"✅ Saved your services ({n}): {', '.join(settings['services']) or 'none'}."


def parse_type(raw):
    t = (raw or "Movie").strip()
    t = {"movie": "Movie", "tv": "TV", "tv show": "TV", "show": "TV", "series": "TV"}.get(t.casefold(), t)
    if t not in ("Movie", "TV"):
        raise Problem(f"Type must be Movie or TV (got '{raw}').")
    return t


def towatch_note(r, info):
    if not TMDB_KEY:
        return "\n\nStreaming lookup isn't set up yet (no TMDB key), so streaming services will be filled in once it is."
    if not info:
        return "\n\nI couldn't find this title on TMDB, so there's no streaming info. Add the year or an IMDb link with ✎."
    where = f"Streaming on: {r[8]}." if r[8] else "Not streaming on any service right now."
    shown = f"{info['title']} ({info['year']})" if info["title"] else r[0]
    return f"\n\nMatched: {shown}. {where}" + (f"\n\n<img src=\"{r[7]}\" width=\"120\">" if r[7] else "")


def add_towatch(form):
    title = form.get("Title", "")
    if not title:
        raise Problem("Title is empty.")
    typ = parse_type(form.get("Type", ""))
    year = form.get("Year", "")
    if year and not re.fullmatch(r"\d{4}", year):
        raise Problem(f"Year should be 4 digits (got '{year}').")
    imdb_id = parse_imdb(form.get("IMDb Link", ""))
    rows = read_csv(TOWATCH_CSV, TOWATCH_HEADER)
    if any(norm(r[0]) == norm(title) and r[1] == typ and (not year or not r[2] or r[2] == year) for r in rows):
        raise Problem(f"{title} is already on your To Watch list.")
    tmdb_id = form.get("TMDB ID", "").strip()
    r = [title, typ, year, form.get("Notes", ""), today().isoformat(), imdb_id, tmdb_id if tmdb_id.isdigit() else "", "", "", "", "",
         "", parse_priority(form.get("Priority", "")), "", "", seen_seasons_cell(form.get("Seen Seasons", ""))]
    info = refresh_row(r)
    rows.append(r)
    write_csv(TOWATCH_CSV, TOWATCH_HEADER, rows)
    drop_suggestion(tmdb_id=r[6], imdb_id=r[5], title=title)
    return f"✅ Added **{title}** to To Watch." + towatch_note(r, info)


def edit_towatch(form):
    rows = read_csv(TOWATCH_CSV, TOWATCH_HEADER)
    i = find_row(rows, form, TOWATCH_KEYS, "To Watch title")
    old = rows[i]
    title = form.get("Title", "")
    if not title:
        raise Problem("Title is empty.")
    typ = parse_type(form.get("Type", ""))
    year = form.get("Year", "")
    if year and not re.fullmatch(r"\d{4}", year):
        raise Problem(f"Year should be 4 digits (got '{year}').")
    imdb_id = parse_imdb(form.get("IMDb Link", ""))
    r = [title, typ, year, form.get("Notes", ""), old[4], imdb_id, old[6], old[7], old[8], old[9], old[10],
         old[11], parse_priority(form.get("Priority", old[12])), old[13], old[14],
         seen_seasons_cell(form["Seen Seasons"]) if "Seen Seasons" in form else old[15]]
    # A different title, type, year or IMDb link means a different match: look it up from scratch.
    if (norm(title) != norm(old[0]) or typ != old[1] or year != old[2] or imdb_id != old[5]):
        r[6] = r[7] = r[8] = r[9] = r[11] = r[13] = r[14] = ""
        info = refresh_row(r)
        note = towatch_note(r, info)
    else:
        note = ""
    rows[i] = r
    write_csv(TOWATCH_CSV, TOWATCH_HEADER, rows)
    if "Seen Seasons" in form and r[15] != old[15]:
        seen = [t for t in r[15].split(",") if t.isdigit()]
        skip = [t[1:] for t in r[15].split(",") if t.startswith("x")]
        return (f"✅ **{title}**: seasons seen " + (f"S{', S'.join(seen)}" if seen else "cleared")
                + (f"; skipped S{', S'.join(skip)}" if skip else "") + ".")
    return f"✅ Updated **{title}** on To Watch." + note


def delete_towatch(form):
    rows = read_csv(TOWATCH_CSV, TOWATCH_HEADER)
    i = find_row(rows, form, TOWATCH_KEYS, "To Watch title")
    gone = rows.pop(i)
    write_csv(TOWATCH_CSV, TOWATCH_HEADER, rows)
    return f"✅ Removed **{gone[0]}** from To Watch."


def bulk_towatch(form):
    """Several To Watch titles at once (Select on the To Watch tab): Next up on/off, Seen it, or Remove."""
    action = norm(form.get("Action", ""))
    if action not in ("next", "unnext", "seen", "remove"):
        raise Problem(f"Unknown bulk action '{form.get('Action', '')}'.")
    try:
        items = json.loads(form.get("Items", "") or "[]")
    except ValueError:
        raise Problem("The list of titles couldn't be read. Refresh the dashboard and try again.")
    if not isinstance(items, list) or not items:
        raise Problem("No titles were picked.")
    rows = read_csv(TOWATCH_CSV, TOWATCH_HEADER)
    hits, missing = [], []
    for it in items[:200]:
        try:
            i = find_row(rows, {"Row": str(it.get("row", "")), "Original": json.dumps(it.get("orig") or {})}, TOWATCH_KEYS, "To Watch title")
        except Problem:
            missing.append((it.get("orig") or {}).get("Title") or it.get("title") or "?")
            continue
        if i not in hits:
            hits.append(i)
    if not hits:
        raise Problem("None of those titles are on To Watch anymore. Refresh the dashboard.")
    names = [rows[i][0] for i in hits]
    if action in ("next", "unnext"):
        for i in hits:
            rows[i][12] = "Next up" if action == "next" else ""
    else:
        gone = [rows[i] for i in hits]
        for i in sorted(hits, reverse=True):
            rows.pop(i)
    write_csv(TOWATCH_CSV, TOWATCH_HEADER, rows)
    if action == "seen":           # also on the Seen it list, so it isn't suggested again
        for r in gone:
            if r[6].isdigit():
                dismiss_suggestion({"TMDB ID": r[6], "Title": r[0], "Reason": "seen", "Type": r[1], "Year": r[2], "Poster": r[7]})
    shown = ", ".join(f"**{n}**" for n in names[:8]) + (f" and {len(names) - 8} more" if len(names) > 8 else "")
    verb = {"next": "Marked as Next up", "unnext": "No longer Next up", "seen": "Marked as seen and took off To Watch",
            "remove": "Removed from To Watch"}[action]
    note = f"\n\nNot found (already changed?): {', '.join(missing)}" if missing else ""
    return f"✅ {verb}: {shown}.{note}"


def bulk_suggestions(form):
    """Several titles at once: + To Watch, Seen it or Not interested (Suggested / New this week), or "unhide":
    take them off Seen it / Not interested (Overview → Unrated / Seen it: "Didn't watch it")."""
    action = norm(form.get("Action", ""))
    if action not in ("towatch", "seen", "dismissed", "unhide"):
        raise Problem(f"Unknown bulk action '{form.get('Action', '')}'.")
    try:
        items = json.loads(form.get("Items", "") or "[]")
    except ValueError:
        raise Problem("The list of titles couldn't be read. Refresh the dashboard and try again.")
    if not isinstance(items, list) or not items:
        raise Problem("No titles were picked.")
    done, skipped = [], []
    for it in items[:200]:
        title = str(it.get("title") or "").strip()
        f = lambda k: str(it.get(k) or "").strip()
        try:
            if action == "unhide":
                unhide_suggestion({"TMDB ID": f("tmdb"), "Title": title})
            elif action == "towatch":
                add_towatch({"Title": title, "Type": f("type"), "Year": f("year")[:4], "Notes": f("notes"),
                             "IMDb Link": f("imdb"), "TMDB ID": f("tmdb"), "Priority": "none"})
            else:
                dismiss_suggestion({"TMDB ID": f("tmdb"), "Title": title, "Reason": "seen" if action == "seen" else "not interested",
                                    "Type": f("type"), "Year": f("year"), "Poster": f("poster")})
            done.append(title)
        except Problem as e:
            skipped.append(f"{title or '?'} ({e})")
    if not done:
        raise Problem("Nothing was changed: " + "; ".join(skipped))
    shown = ", ".join(f"**{n}**" for n in done[:8]) + (f" and {len(done) - 8} more" if len(done) > 8 else "")
    verb = {"towatch": "Added to To Watch", "seen": "Marked as seen", "dismissed": "Won't suggest again", "unhide": "Off your Seen it list (not watched by you)"}[action]
    note = f"\n\nSkipped: {'; '.join(skipped)}" if skipped else ""
    return f"✅ {verb}: {shown}.{note}"


TOP_JSON = os.path.join(DATA, "top10.json")


def save_top(form):
    """Your ranked top 10 for a year (Overview → Top 10), movies and TV kept apart: data/top10.json."""
    year = (form.get("Year", "") or "").strip()
    kind = norm(form.get("Kind", ""))
    if not re.fullmatch(r"\d{4}", year) or kind not in ("movies", "tv"):
        raise Problem("The top 10 needs a year and Movies or TV.")
    try:
        items = json.loads(form.get("Items", "") or "[]")
    except ValueError:
        raise Problem("The ranking couldn't be read. Refresh the dashboard and try again.")
    if not isinstance(items, list):
        raise Problem("The ranking couldn't be read. Refresh the dashboard and try again.")
    clean = []
    for it in items[:10]:
        k, t = str((it or {}).get("k") or "").strip()[:160], str((it or {}).get("t") or "").strip()[:200]
        if k and k not in [c["k"] for c in clean]:
            clean.append({"k": k, "t": t})
    data = load_json(TOP_JSON) or {}
    data.setdefault(year, {})[kind] = clean
    data[year][f"{kind}_saved"] = today().isoformat()
    with open(TOP_JSON, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")
    if not clean:
        return f"✅ Cleared your {year} top 10 ({'TV' if kind == 'tv' else 'movies'})."
    return f"✅ Saved your {year} top 10 ({'TV' if kind == 'tv' else 'movies'}): " + ", ".join(f"{n}. **{c['t']}**" for n, c in enumerate(clean, 1)) + "."


IMPORT_SEEN_PER_ISSUE = 150


def import_history(form):
    """A part of a watch-history import (Netflix and similar): add dates to log entries that have none, and put titles
    you haven't logged on Seen it (matched on TMDB)."""
    try:
        data = json.loads(form.get("Items", "") or "{}")
    except ValueError:
        raise Problem("The import couldn't be read. Try the import again.")
    dates, seen = list(data.get("dates") or [])[:300], list(data.get("seen") or [])[:IMPORT_SEEN_PER_ISSUE]
    upd = list(data.get("seasons") or [])[:500]          # shows already on Seen it: which seasons the history shows
    if upd:
        hidden, n_upd = load_hidden(), 0
        for u in upd:
            ss, t = parse_seasons(u.get("seasons") or []), str(u.get("tmdb") or "")
            hit = next((e for e in hidden["seen"] if (t and str(e.get("tmdb")) == t) or (not t and norm(e.get("title")) == norm(u.get("title")))), None)
            if hit and ss:
                hit["seasons"] = sorted(set(hit.get("seasons") or []) | set(ss))
                n_upd += 1
        save_hidden(hidden)
        if not dates and not seen:
            return f"✅ {form.get('Source', 'History')} import: noted the seasons you saw for {n_upd} show{'s' if n_upd != 1 else ''} on Seen it."
    if not dates and not seen:
        raise Problem("Nothing to import in this part.")
    iso = lambda v: v if re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(v or "")) else ""
    dated, notes = 0, []
    if dates:
        mrows, trows = read_csv(MOVIES_CSV, MOVIE_HEADER), read_csv(TV_CSV, TV_HEADER)
        for d in dates:
            t = norm(d.get("title", ""))
            if d.get("k") == "season":
                r = next((r for r in trows if norm(r[0]) == t and str(r[1]).strip() == str(d.get("season")) and not r[3].strip() and r[4] == "Finished"), None)
                if r and iso(d.get("end")):
                    r[3] = d["end"]
                    if not r[2].strip() and iso(d.get("start")):
                        r[2] = d["start"]
                    dated += 1
            else:
                r = next((r for r in mrows if norm(r[0]) == t and not r[8].strip()), None)
                if r and iso(d.get("date")):
                    r[8] = d["date"]
                    dated += 1
        write_csv(MOVIES_CSV, MOVIE_HEADER, mrows)
        write_csv(TV_CSV, TV_HEADER, trows)
    added, missed = 0, []
    for x in seen:
        title, typ = str(x.get("title") or "").strip(), "TV" if x.get("type") == "TV" else "Movie"
        if not title:
            continue
        try:
            kind, tid = tmdb_find(title, typ, None)
            if not tid and re.fullmatch(r"\d{4}", str(x.get("year") or "")):
                kind, tid = tmdb_find(title, typ, str(x["year"]))
            info = tmdb_details(kind, tid) if tid else None
            time.sleep(0.03)
            if not info:
                missed.append(title)
                continue
            dismiss_suggestion({"TMDB ID": str(tid), "Title": info.get("title") or title, "Reason": "seen", "Type": typ,
                                "Year": info.get("year", ""), "Poster": info.get("poster", ""),
                                "Seasons": ",".join(map(str, parse_seasons(x.get("seasons") or [])))})
            added += 1
        except Problem as e:
            missed.append(f"{title} ({e})")
    parts = []
    if dates:
        parts.append(f"added dates to {dated} of {len(dates)} log entries")
    if seen:
        parts.append(f"put {added} of {len(seen)} titles on Seen it")
    note = ("\n\nCouldn't match on TMDB: " + "; ".join(missed[:60]) + (f" and {len(missed) - 60} more" if len(missed) > 60 else "")) if missed else ""
    return f"✅ {form.get('Source', 'History')} import: " + ", ".join(parts) + "." + note


def clear_from_towatch(form):
    """After logging something you watched from the To Watch tab, take it off the list."""
    if not form.get("From To Watch"):
        return ""
    rows = read_csv(TOWATCH_CSV, TOWATCH_HEADER)
    try:
        i = find_row(rows, {"Original": form["From To Watch"], "Row": form.get("To Watch Row", "")},
                     TOWATCH_KEYS, "To Watch title")
    except Problem:
        return "\n\n(It wasn't on your To Watch list anymore, so nothing was removed there.)"
    gone = rows.pop(i)
    write_csv(TOWATCH_CSV, TOWATCH_HEADER, rows)
    return f"\n\nRemoved **{gone[0]}** from To Watch."


def refresh_streaming():
    if not TMDB_KEY:
        sys.exit("TMDB_API_KEY secret is not set.")
    mine = {norm(x) for x in load_settings().get("services", [])}
    split = lambda v: [x.strip() for x in v.split(";") if x.strip()]
    rows = read_csv(TOWATCH_CSV, TOWATCH_HEADER)
    found, missed, changed, arrivals = 0, [], [], []
    for r in rows:
        r[8] = "; ".join(dict.fromkeys(canon_service(x) for x in split(r[8])))
        before, first_check = set(split(r[8])), not r[10]
        if refresh_row(r):
            found += 1
            after = split(r[8])
            if after != list(before) and set(after) != before:
                changed.append(f"- {r[0]}: {', '.join(sorted(before)) or 'nothing'} → {', '.join(after) or 'nothing'}")
            added = [x for x in after if x not in before]
            if added and not first_check:          # newly available (not just looked up for the first time)
                r[13], r[14] = "; ".join(added), today().isoformat()
                arrivals.append((r[0], added))
            # keep only badges for services it's still on
            r[13] = "; ".join(x for x in split(r[13]) if x in after)
        else:
            missed.append(f"- {r[0]}" + (f" ({r[2]})" if r[2] else ""))
        if r[14]:
            try:
                stale = (today() - datetime.date.fromisoformat(r[14])).days >= NEW_DAYS
            except ValueError:
                stale = True
            if stale or not r[13]:
                r[13] = r[14] = ""
        time.sleep(0.05)
    write_csv(TOWATCH_CSV, TOWATCH_HEADER, rows)

    streaming = sum(1 for r in rows if r[8])
    report = [f"### To Watch: {found} of {len(rows)} found on TMDB, {streaming} streaming right now ({WATCH_REGION})"]
    if arrivals:
        report += ["", "Newly available:"] + [f"- {t}: {', '.join(a)}" for t, a in arrivals]
    if changed:
        report += ["", "All changes since the last check:"] + changed
    if missed:
        report += ["", "Not found (add the year or an IMDb link with ✎ on the dashboard):"] + missed
    text = "\n".join(report)
    print(text)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(text + "\n")

    # Email-worthy news: titles that just landed on one of your services (or any service, if none are set).
    news = [(t, [x for x in a if not mine or norm(x) in mine]) for t, a in arrivals]
    news = [(t, a) for t, a in news if a]
    if news and os.environ.get("NOTIFY_FILE"):
        with open(os.environ["NOTIFY_FILE"], "w", encoding="utf-8") as f:
            f.write("Now streaming from your To Watch list:\n\n")
            f.write("\n".join(f"- **{t}** on {', '.join(a)}" for t, a in news))
            f.write("\n\nSee the To Watch tab on your dashboard.\n")


# ---------- Suggested for you ----------
# Weekly: take your highest-rated movies and TV seasons, ask TMDB what it recommends for each,
# drop anything you've logged, listed or dismissed, and keep what's on your services.
def save_settings(settings):
    with open(SETTINGS_JSON, "w", encoding="utf-8") as f:
        json.dump(settings, f, indent=2)
        f.write("\n")


def suggest(force=False):
    if not TMDB_KEY:
        sys.exit("TMDB_API_KEY secret is not set.")
    old = read_csv(SUGGEST_CSV, SUGGEST_HEADER)
    if old and not force:
        try:
            age = (today() - datetime.date.fromisoformat(old[0][11])).days
        except ValueError:
            age = 99
        if age < 7:
            print(f"Suggestions are {age} days old; refreshing weekly. (Use --suggest --force to redo now.)")
            return
    settings = load_settings()
    mine = {norm(x) for x in settings.get("services", [])}
    dismissed = {str(x) for x in settings.get("dismissed", []) + settings.get("seen", [])}
    movies = read_csv(MOVIES_CSV, MOVIE_HEADER)
    tv = read_csv(TV_CSV, TV_HEADER)
    towatch = read_csv(TOWATCH_CSV, TOWATCH_HEADER)
    key = lambda t: re.sub(r"[^a-z0-9]", "", re.sub(r"^the\s+", "", (t or "").casefold()))
    known_imdb = {r[6] for r in movies if r[6].startswith("tt")} | {r[9] for r in tv if r[9].startswith("tt")} \
        | {r[5] for r in towatch if r[5].startswith("tt")}
    known_titles = {key(r[0]) for r in movies} | {key(r[0]) for r in tv} | {key(r[0]) for r in towatch}
    known_tmdb = {r[6] for r in towatch if r[6]} | dismissed

    def rating(v):
        try:
            return float(v)
        except ValueError:
            return 0.0
    # Seeds: your favourites, most recent first among equals.
    mseeds = sorted((r for r in movies if r[6].startswith("tt") and rating(r[3]) >= 8),
                    key=lambda r: (rating(r[3]), r[8] or "0"), reverse=True)[:12]
    # TV seeds: shows you finished and rated 8+, then shows you're watching now (not dropped ones).
    # Unrated "watching" seeds count as a 7.5 so they weigh a bit less than favourites.
    seen_shows, tseeds = set(), []
    finished = sorted((r for r in tv if r[9].startswith("tt") and r[4] == "Finished" and rating(r[5]) >= 8),
                      key=lambda r: (rating(r[5]), r[3]), reverse=True)
    watching = [r for r in tv if r[9].startswith("tt") and r[4] == "Watching"]
    dropped = {r[9] for r in tv if r[4] == "Dropped"}
    for r in finished + watching:
        if r[9] not in seen_shows and r[9] not in dropped:
            seen_shows.add(r[9])
            tseeds.append(r if r[5] else r[:5] + ["7.5"] + r[6:])
    tseeds = tseeds[:8]
    # Seeds as (title, imdb, tmdb, rating). Titles from your Seen it list that you rated 4★+ (8/10) count too.
    mseeds = [(r[0], r[6], "", rating(r[3])) for r in mseeds]
    tseeds = [(r[0], r[9], "", rating(r[5])) for r in tseeds]
    for e in load_hidden()["seen"]:
        rv = rating(str(e.get("rating", "")))
        if rv >= 8 and str(e.get("tmdb", "")).isdigit():
            (tseeds if e.get("type") == "TV" else mseeds).append((e.get("title", ""), "", str(e["tmdb"]), rv))
    mseeds = sorted(mseeds, key=lambda x: x[3], reverse=True)[:16]
    tseeds = sorted(tseeds, key=lambda x: x[3], reverse=True)[:10]

    scores, because, meta = {}, {}, {}
    for kind, seeds in (("movie", mseeds), ("tv", tseeds)):
        for s_title, s_imdb, s_tmdb, s_rating in seeds:
            sid = s_tmdb
            if not sid:
                hit = tmdb(f"/find/{s_imdb}", external_source="imdb_id") or {}
                res = hit.get("movie_results" if kind == "movie" else "tv_results") or []
                if not res:
                    continue
                sid = res[0]["id"]
            recs = (tmdb(f"/{kind}/{sid}/recommendations") or {}).get("results") or []
            weight = s_rating / 10
            for pos, c in enumerate(recs[:20]):
                tid = f"{kind}:{c.get('id')}"
                title = c.get("title") or c.get("name") or ""
                date = c.get("release_date") or c.get("first_air_date") or ""
                if (str(c.get("id")) in known_tmdb or key(title) in known_titles or (c.get("vote_count") or 0) < 100
                        or not date or date > today().isoformat()):
                    continue
                scores[tid] = scores.get(tid, 0) + weight * (20 - pos) / 20
                because.setdefault(tid, [])
                if s_title not in because[tid]:
                    because[tid].append(s_title)
                meta[tid] = (kind, c.get("id"), title, date[:4])
            time.sleep(0.05)

    out, quota, gen = [], {"movie": SUGGEST_COUNT, "tv": SUGGEST_TV_COUNT}, {}
    have = {"movie": 0, "tv": 0}
    for tid in sorted(scores, key=lambda t: (-scores[t], meta[t][2]))[:120]:
        kind, cid, title, year = meta[tid]
        if have[kind] >= quota[kind]:
            continue
        info = tmdb_details(kind, cid)
        time.sleep(0.05)
        if not info or (info["imdb"] and info["imdb"] in known_imdb):
            continue
        services = [x for x in info["streaming"].split("; ") if x]
        if mine:
            services = [x for x in services if norm(x) in mine]
        if not services:
            continue
        out.append([info["title"] or title, "TV" if kind == "tv" else "Movie", info["year"] or year, info["imdb"], str(cid),
                    info["poster"], "; ".join(services), info["link"], info["runtime"],
                    "; ".join(because[tid][:3]), f"{scores[tid]:.2f}", today().isoformat()])
        gen[f"{kind}:{cid}"] = info.get("genres") or []
        have[kind] += 1
        if have["movie"] >= quota["movie"] and have["tv"] >= quota["tv"]:
            break
    write_csv(SUGGEST_CSV, SUGGEST_HEADER, out)
    save_genres(gen)
    text = (f"### Suggestions: {have['movie']} movies and {have['tv']} TV shows on your services, "
            f"from {len(mseeds)} favourite movies and {len(tseeds)} shows\n"
            + "\n".join(f"- {r[0]} ({r[2]}) on {r[6].replace('; ', ', ')}, because you liked {r[9].replace('; ', ', ')}" for r in out))
    print(text)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(text + "\n")


def drop_suggestion(tmdb_id="", imdb_id="", title=""):
    rows = read_csv(SUGGEST_CSV, SUGGEST_HEADER)
    keep = [r for r in rows if not ((tmdb_id and r[4] == str(tmdb_id)) or (imdb_id and r[3] == imdb_id)
                                    or (title and norm(r[0]) == norm(title)))]
    if len(keep) != len(rows):
        write_csv(SUGGEST_CSV, SUGGEST_HEADER, keep)
    rows = read_csv(ARRIVALS_CSV, ARRIVALS_HEADER)          # and from "New this week"
    keep = [r for r in rows if not ((tmdb_id and r[4] == str(tmdb_id)) or (imdb_id and r[3] == imdb_id)
                                    or (title and norm(r[0]) == norm(title)))]
    if len(keep) != len(rows):
        write_csv(ARRIVALS_CSV, ARRIVALS_HEADER, keep)


def dismiss_suggestion(form):
    tid = (form.get("TMDB ID", "") or "").strip()
    title = form.get("Title", "")
    if not tid.isdigit():
        raise Problem("This suggestion is missing its TMDB ID. Refresh the dashboard and try again.")
    settings = load_settings()
    # "Seen it" goes in its own list: it only keeps the title out of Suggested / New this week. Neither list
    # changes which titles the suggestions are based on (those come from your ratings).
    seen = (form.get("Reason", "") or "").strip().lower() == "seen"
    field = "seen" if seen else "dismissed"
    other = "dismissed" if seen else "seen"
    settings[field] = list(dict.fromkeys([*map(str, settings.get(field, [])), tid]))
    if tid in map(str, settings.get(other, [])):
        settings[other] = [x for x in map(str, settings[other]) if x != tid]
    save_settings(settings)
    # Keep the title too, so the dashboard can list what you've hidden (To Watch → Seen it / Not interested).
    typ = "TV" if norm(form.get("Type", "")) in ("tv", "tv show", "series") else "Movie" if form.get("Type") else ""
    entry = {"tmdb": tid, "title": title, "type": typ, "year": (form.get("Year", "") or "")[:4],
             "poster": form.get("Poster", "") if (form.get("Poster", "") or "").startswith("https://") else "", "date": today().isoformat()}
    if seen and typ == "TV" and parse_seasons(form.get("Seasons", "")):
        entry["seasons"] = parse_seasons(form.get("Seasons", ""))
    if seen:            # a rating for something seen before this log: kept with it, not counted toward any year
        try:
            r = float(form.get("Rating", "") or "")
            if 0 < r <= 10:
                entry["rating"] = round(r * 2) / 2
        except ValueError:
            pass
    hidden = load_hidden()
    old = next((e for k in ("seen", "dismissed") for e in hidden[k] if str(e.get("tmdb")) == tid), None)
    if seen and old:                       # marked again: keep what was known (seasons, show length, rating)
        for k in ("seasons", "of", "rating"):
            if k in old and k not in entry:
                entry[k] = old[k]
    for k in ("seen", "dismissed"):
        hidden[k] = [e for e in hidden[k] if str(e.get("tmdb")) != tid]
    hidden[field].insert(0, entry)
    save_hidden(hidden)
    drop_suggestion(tmdb_id=tid)
    if seen and entry.get("rating"):
        return f"✅ Noted that you've seen **{title or tid}** ({entry['rating'] / 2:g}★); it won't be suggested again."
    return f"✅ Noted that you've seen **{title or tid}**; it won't be suggested again." if seen else f"✅ Won't suggest **{title or tid}** again."


HIDDEN_JSON = os.path.join(DATA, "hidden.json")


def load_hidden():
    h = load_json(HIDDEN_JSON) or {}
    return {"seen": list(h.get("seen") or []), "dismissed": list(h.get("dismissed") or [])}


def save_hidden(h):
    with open(HIDDEN_JSON, "w", encoding="utf-8") as f:
        json.dump(h, f, indent=1, ensure_ascii=False)
        f.write("\n")


def parse_seasons(raw):
    """'1,2, 4' or [1, 2] → [1, 2, 4] (season numbers 1–99, sorted, no repeats)."""
    vals = raw if isinstance(raw, list) else re.split(r"[^\d]+", str(raw or ""))
    out = sorted({int(v) for v in vals if str(v).strip().isdigit() and 0 < int(v) < 100})
    return out


def seen_seasons_cell(raw):
    """To Watch's Seen Seasons cell: '1, x2' → '1,x2' (plain = seen; x = skipped, i.e. not finishing it)."""
    toks = re.split(r"[\s,;]+", str(raw or ""))
    seen = parse_seasons([t for t in toks if t.isdigit()])
    skip = [k for k in parse_seasons([t[1:] for t in toks if re.fullmatch(r"[xX]\d+", t)]) if k not in seen]
    return ",".join([str(k) for k in seen] + [f"x{k}" for k in skip])


def rate_seen(form):
    """Set (or clear) the rating on a title in your Seen it list. Not counted toward any year."""
    tid = (form.get("TMDB ID", "") or "").strip()
    typ = "TV" if norm(form.get("Type", "")) in ("tv", "tv show", "series") else "Movie"
    raw = (form.get("Rating", "") or "").strip()
    rating = None
    if raw:
        try:
            rating = round(float(raw) * 2) / 2
        except ValueError:
            raise Problem(f"Rating should be a number from 0.5 to 10 (got '{raw}').")
        if not 0 < rating <= 10:
            raise Problem(f"Rating should be from 0.5 to 10 (got '{raw}').")
    hidden = load_hidden()
    hit = next((e for e in hidden["seen"] if str(e.get("tmdb")) == tid and (not e.get("type") or e.get("type") == typ)), None)
    if not hit:
        raise Problem("That title isn't on your Seen it list anymore. Refresh the dashboard.")
    title = hit.get("title") or tid
    if "Seasons" in form:                  # which seasons of a show you saw (the details window's season chips)
        ss = parse_seasons(form.get("Seasons"))
        if ss:
            hit["seasons"] = ss
        else:
            hit.pop("seasons", None)
        sk = []
        if "Skipped" in form:              # seasons you're not finishing: count as done with (no "pick up" nudge)
            sk = [k for k in parse_seasons(form.get("Skipped")) if k not in ss]
            if sk:
                hit["skip"] = sk
            else:
                hit.pop("skip", None)
        if "Rating" not in form:
            save_hidden(hidden)
            return (f"✅ **{title}**: seen " + (f"season{'s' if len(ss) > 1 else ''} {', '.join(map(str, ss))}" if ss else "(seasons cleared)")
                    + (f"; skipped {', '.join(map(str, sk))}" if sk else "") + ".")
    if rating:
        hit["rating"] = rating
    else:
        hit.pop("rating", None)
    save_hidden(hidden)
    return f"✅ Rated **{title}** {rating / 2:g}★ (seen before)." if rating else f"✅ Cleared the rating on **{title}**."


def rate_seen_batch(form):
    """Rate them all: many Seen it titles in one save. "Ratings" is a JSON list of
    {"id": TMDB ID, "t": "Movie"/"TV", "r": 0.5-10} or {"id", "t", "nr": 1} (don't remember: off Unrated, no rating)
    or {"id", "t", "x": 1} (didn't watch it: off Seen it). One issue instead of one per title, so a long rating
    session doesn't run into GitHub's limit on how fast issues can be made."""
    try:
        items = json.loads(form.get("Ratings", "") or "[]")
    except ValueError:
        raise Problem("The batch of ratings couldn't be read. Open Rate them all again and press Save.")
    if not isinstance(items, list) or not items:
        raise Problem("This batch has no ratings in it.")
    hidden, settings = load_hidden(), None
    rated = nr = gone = missing = 0
    for it in items[:1000]:
        if not isinstance(it, dict):
            continue
        tid = str(it.get("id", "")).strip()
        typ = "TV" if norm(str(it.get("t", ""))) in ("tv", "tv show", "series") else "Movie"
        hit = next((e for e in hidden["seen"] if str(e.get("tmdb")) == tid and (not e.get("type") or e.get("type") == typ)), None)
        if not hit:
            missing += 1
            continue
        if it.get("x"):                                     # didn't watch it: off Seen it (can be suggested again)
            hidden["seen"] = [e for e in hidden["seen"] if e is not hit]
            if settings is None:
                settings = load_settings()
            settings["seen"] = [x for x in map(str, settings.get("seen", [])) if x != tid]
            gone += 1
            continue
        if it.get("nr"):                                    # don't remember: stays on Seen it, leaves Unrated
            hit.pop("rating", None)
            hit["nr"] = 1
            nr += 1
            continue
        try:
            r = round(float(it.get("r")) * 2) / 2
        except (TypeError, ValueError):
            missing += 1
            continue
        if not 0 < r <= 10:
            missing += 1
            continue
        hit["rating"] = r
        hit.pop("nr", None)
        rated += 1
    if not (rated or nr or gone):
        raise Problem("None of the titles in this batch are on your Seen it list anymore. Refresh the dashboard.")
    save_hidden(hidden)
    if settings is not None:
        save_settings(settings)
    parts = [f"rated {rated}"] + ([f"{nr} marked don't remember"] if nr else []) + ([f"{gone} taken off Seen it"] if gone else [])
    return f"✅ Rate them all: {', '.join(parts)}." + (f" {missing} skipped (no longer on Seen it)." if missing else "")


def unhide_suggestion(form):
    """Undo "Seen it" / "Not interested": the title can be suggested again."""
    tid = (form.get("TMDB ID", "") or "").strip()
    title = form.get("Title", "") or tid
    if not tid.isdigit():
        raise Problem("This title is missing its TMDB ID.")
    settings = load_settings()
    found = False
    for k in ("seen", "dismissed"):
        if tid in map(str, settings.get(k, [])):
            settings[k] = [x for x in map(str, settings[k]) if x != tid]
            found = True
    hidden = load_hidden()
    for k in ("seen", "dismissed"):
        hidden[k] = [e for e in hidden[k] if str(e.get("tmdb")) != tid]
    save_settings(settings)
    save_hidden(hidden)
    return f"✅ **{title}** can be suggested again." if found else f"✅ **{title}** wasn't hidden. Nothing changed."


SEEN_SEASONS_PER_RUN = 250
SEEN_STREAM_PER_RUN = 450      # ~2,200 titles: each re-checked about every 5 days


def seen_streaming():
    """Where each title on Seen it streams now ("s": services, "s_d": when checked), so Unrated and
    Seen it can show and filter by your services. Oldest checks first."""
    if not TMDB_KEY:
        return
    hidden = load_hidden()
    todo = sorted([e for e in hidden["seen"] if str(e.get("tmdb", "")).isdigit()], key=lambda e: e.get("s_d") or "")[:SEEN_STREAM_PER_RUN]
    done = 0
    for e in todo:
        try:
            info = tmdb_details("tv" if e.get("type") == "TV" else "movie", e["tmdb"])
        except Exception as ex:
            print(f"Seen it streaming: {e.get('title')}: {ex}")
            continue
        e["s_d"] = today().isoformat()
        if info:
            e["s"] = [x for x in info["streaming"].split("; ") if x]
            if not e["s"]:
                e.pop("s", None)
            if info["imdb"] and not e.get("imdb"):
                e["imdb"] = info["imdb"]
        done += 1
        time.sleep(0.03)
    if todo:
        save_hidden(hidden)
        print(f"Seen it streaming: checked {done}.")


SEEN_DETAILS_JSON = os.path.join(DATA, "details-seen.json")


def similar_path(path):
    """details-seen.json → details-seen-similar.json (same for details-extra.json)."""
    return path[:-5] + "-similar.json"


def dump_details(path, store, **fmt):
    """Save a details file. For details-seen.json and details-extra.json, "More like this" lists (most of their size)
    go to a sibling *-similar.json, so the page's poster info loads a fraction of the bytes; the details window
    fetches the lists separately. Lists already saved are kept for titles still in the store."""
    if path in (SEEN_DETAILS_JSON, EXTRA_JSON):
        sims = {k: v for k, v in (load_json(similar_path(path)) or {}).items() if k in store}
        for k, v in store.items():
            if isinstance(v, dict) and "similar" in v:
                sim = v.pop("similar")
                if sim:
                    sims[k] = sim
                else:
                    sims.pop(k, None)
        with open(similar_path(path), "w", encoding="utf-8") as f:
            json.dump(sims, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
            f.write("\n")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(store, f, ensure_ascii=False, sort_keys=True, **fmt)
        f.write("\n")

SEEN_DETAILS_PER_RUN = 400


def details_seen():
    """Plot, cast, trailer and IMDb link for titles on Seen it, so their details windows aren't empty. Kept in
    data/details-seen.json (loaded only when you open one); a few hundred a day, newest first."""
    if not TMDB_KEY:
        return
    main, extra = load_json(DETAILS_JSON) or {}, load_json(EXTRA_JSON) or {}
    store = load_json(SEEN_DETAILS_JSON) or {}
    wanted = {}
    for e in sorted(load_hidden()["seen"], key=lambda e: e.get("date") or "", reverse=True):
        kind, tid = ("tv" if e.get("type") == "TV" else "movie"), str(e.get("tmdb") or "")
        k = detail_key("", kind, tid) if tid.isdigit() else ""
        if k and k not in main and k not in extra:
            wanted[k] = (kind, tid)
    retry = (today() - datetime.timedelta(days=DETAILS_RETRY_DAYS)).isoformat()
    todo = [k for k in wanted if k not in store or (not store[k].get("plot") and store[k].get("fetched", "") < retry)][:SEEN_DETAILS_PER_RUN]
    for k in todo:
        kind, tid = wanted[k]
        try:
            info = fetch_details(kind, "", tid, basics=True)
        except Exception as ex:
            print(f"Seen it details: {k}: {ex}")
            continue
        info["fetched"] = today().isoformat()
        store[k] = info
        time.sleep(0.03)
    store = {k: store[k] for k in sorted(store) if k in wanted}
    dump_details(SEEN_DETAILS_JSON, store, separators=(",", ":"))
    print(f"Seen it details: {len(todo)} fetched, {len(store)} of {len(wanted)} kept.")


def seen_show_lengths():
    """How many seasons each show on Seen it has ("of" — for "Seen S1–2 of 5"), a few hundred a day."""
    if not TMDB_KEY:
        return
    hidden = load_hidden()
    stale = (datetime.date.today() - datetime.timedelta(days=60)).isoformat()   # running shows add seasons: re-check every 2 months
    tv = [e for e in hidden["seen"] if e.get("type") == "TV" and str(e.get("tmdb", "")).isdigit()]
    todo = ([e for e in tv if "of" not in e] + sorted([e for e in tv if "of" in e and (e.get("of_d") or "") < stale], key=lambda e: e.get("of_d") or ""))[:SEEN_SEASONS_PER_RUN]
    for e in todo:
        try:
            d = tmdb(f"/tv/{e['tmdb']}") or {}
            n = d.get("number_of_seasons")
            e["of"] = int(n) if n else 0
            e["of_d"] = datetime.date.today().isoformat()
            time.sleep(0.03)
        except Exception as ex:
            print(f"Seen it seasons: {e.get('title')}: {ex}")
    if todo:
        save_hidden(hidden)
        print(f"Seen it: season counts for {len(todo)} show(s).")


def hidden_backfill():
    """Daily: fill in title, year, type and poster for hidden titles that only have their TMDB ID (hidden before
    titles were kept). The title comes from the old "Dismiss suggestion" issue; TMDB says whether it's a movie or a show."""
    settings, hidden = load_settings(), load_hidden()
    have = {str(e.get("tmdb")) for k in ("seen", "dismissed") for e in hidden[k]}
    missing = [(k, str(t)) for k in ("seen", "dismissed") for t in settings.get(k, []) if str(t) not in have]
    if not missing:
        print("Hidden titles: nothing to fill in.")
        return
    token, repo = os.environ.get("GITHUB_TOKEN", ""), os.environ.get("GITHUB_REPOSITORY", "")
    from_issues = {}                       # TMDB ID -> (title, date)
    if token and repo:
        for page in range(1, 31):
            req = urllib.request.Request(f"https://api.github.com/repos/{repo}/issues?state=all&per_page=100&page={page}",
                                         headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"})
            try:
                with urllib.request.urlopen(req, timeout=20) as r:
                    batch = json.load(r)
            except Exception as e:
                print(f"Couldn't read old issues: {e}", file=sys.stderr)
                break
            for it in batch:
                if (it.get("title") or "").lower().startswith("dismiss suggestion:"):
                    f = parse_form(it.get("body") or "")
                    tid = (f.get("TMDB ID") or "").strip()
                    if tid and tid not in from_issues:          # newest first, so the latest click wins
                        from_issues[tid] = (f.get("Title") or it["title"].split(":", 1)[1].strip(), (it.get("created_at") or "")[:10])
            if len(batch) < 100:
                break
    filled = 0
    for k, tid in missing:
        title, date = from_issues.get(tid, ("", ""))
        best = None
        for kind in ("movie", "tv"):
            d = tmdb(f"/{kind}/{tid}") if TMDB_KEY else None
            time.sleep(0.03)
            if not d:
                continue
            name = d.get("title") or d.get("name") or ""
            score = 2 if title and norm(name) == norm(title) else 1
            if not best or score > best[0]:
                best = (score, kind, d, name)
        if not best and not title:
            continue
        kind, d, name = (best[1], best[2], best[3]) if best else ("", {}, title)
        hidden[k].append({"tmdb": tid, "title": title or name, "type": "TV" if kind == "tv" else "Movie" if kind else "",
                          "year": (d.get("release_date") or d.get("first_air_date") or "")[:4],
                          "poster": f"https://image.tmdb.org/t/p/w342{d['poster_path']}" if d.get("poster_path") else "", "date": date})
        filled += 1
    for k in ("seen", "dismissed"):
        hidden[k].sort(key=lambda e: e.get("date") or "", reverse=True)
    save_hidden(hidden)
    print(f"Hidden titles: filled in {filled} of {len(missing)}.")


# ---------- Monthly recap ----------
def recap():
    first = today().replace(day=1)
    end = first - datetime.timedelta(days=1)
    start = end.replace(day=1)
    label = f"{start:%B %Y}"
    inside = lambda d: bool(d) and start.isoformat() <= d <= end.isoformat()
    movies = [r for r in read_csv(MOVIES_CSV, MOVIE_HEADER) if inside(r[8])]
    seasons = [r for r in read_csv(TV_CSV, TV_HEADER) if r[4] == "Finished" and inside(r[3])]
    watching = [r for r in read_csv(TV_CSV, TV_HEADER) if r[4] == "Watching"]
    towatch = read_csv(TOWATCH_CSV, TOWATCH_HEADER)
    mine = {norm(x) for x in load_settings().get("services", [])}
    rate = lambda v: float(v) if re.fullmatch(r"\d+(\.\d+)?", v or "") else -1

    lines = [f"## Your {label} on WatchLog", ""]
    if not movies and not seasons:
        lines += [f"Nothing logged in {label}."]
    else:
        mins = sum(int(r[12]) for r in movies if r[12].isdigit())
        lines += [f"**{len(movies)} movie{'s' if len(movies) != 1 else ''}**"
                  + (f" ({round(mins / 60)} hours)" if mins else "")
                  + (f" and **{len(seasons)} TV season{'s' if len(seasons) != 1 else ''}** finished" if seasons else "") + ".", ""]
        best = sorted(movies + seasons, key=lambda r: rate(r[3] if len(r) == len(MOVIE_HEADER) else r[5]), reverse=True)[:3]
        if best:
            lines += ["**Top rated**"]
            for r in best:
                if len(r) == len(MOVIE_HEADER):
                    lines.append(f"- {r[0]} ({r[1]}): {r[3]}")
                else:
                    lines.append(f"- {r[0]} season {r[1]}: {r[5]}")
            lines.append("")
        rewatches = sum(1 for r in movies if r[5] == "Rewatch")
        genres = {}
        for r in movies:
            for g in [x.strip() for x in r[9].split(";") if x.strip() and x.strip() != "-"]:
                genres[g] = genres.get(g, 0) + 1
        extras = []
        if genres:
            g = max(genres.items(), key=lambda kv: kv[1])
            extras.append(f"Most-watched genre: {g[0]} ({g[1]})")
        if movies:
            extras.append(f"New to you: {len(movies) - rewatches} of {len(movies)} movies")
        if extras:
            lines += ["- " + "\n- ".join(extras), ""]
    if start.month == 12:                                   # January 1st: the whole year too
        lines += year_summary(start.year)
    if watching:
        lines += ["**Still watching:** " + ", ".join(f"{r[0]} S{r[1]}" for r in watching), ""]
    on_mine = [r for r in towatch if any(norm(x) in mine for x in r[8].split(";") if x.strip())] if mine else []
    nxt = [r for r in on_mine if r[12] == "Next up"]
    if on_mine:
        pick = (nxt + [r for r in on_mine if r not in nxt])[:5]
        lines += [f"**On your services from your To Watch list ({len(on_mine)}):** "
                  + ", ".join(f"{r[0]} ({', '.join(x.strip() for x in r[8].split(';') if norm(x) in mine)})" for r in pick)
                  + (" …" if len(on_mine) > len(pick) else ""), ""]
    sugg = read_csv(SUGGEST_CSV, SUGGEST_HEADER)[:3]
    if sugg:
        lines += ["**Suggested for you:** " + ", ".join(f"{r[0]} ({r[6].split('; ')[0]})" for r in sugg), ""]
    lines += ["See your dashboard for the full picture."]
    text = "\n".join(lines)
    print(text)
    if os.environ.get("NOTIFY_FILE"):
        with open(os.environ["NOTIFY_FILE"], "w", encoding="utf-8") as f:
            f.write(text + "\n")
    if os.environ.get("NOTIFY_TITLE_FILE"):
        with open(os.environ["NOTIFY_TITLE_FILE"], "w", encoding="utf-8") as f:
            f.write(f"Your {label} recap")


def _poster_paths(kind, tid):
    j = tmdb(f"/{kind}/{tid}/images", include_image_language="en,null") or {}
    ps = sorted(j.get("posters") or [], key=lambda p: ({"en": 0, None: 1}.get(p.get("iso_639_1"), 2), -(p.get("vote_average") or 0), -(p.get("vote_count") or 0)))
    return [p["file_path"] for p in ps if p.get("file_path")][:12]


def poster_options(only=None):
    """Other posters for your titles (log and To Watch), for Change poster. Fills in a few hundred per run;
    `only` = (key, kind, tmdb id) fetches one right away (when you open Change poster on a title that has none yet)."""
    if not TMDB_KEY:
        print("Poster options: no TMDB key.")
        return 0
    store = load_json(POSTERS_ALT_JSON)
    if only:
        k, kind, tid = only
        store[k] = _poster_paths(kind, tid)
    else:
        main, extra = load_json(DETAILS_JSON), load_json(EXTRA_JSON)
        wanted = {}
        for r in read_csv(TOWATCH_CSV, TOWATCH_HEADER):
            kind = "tv" if r[1] == "TV" else "movie"
            if r[6].strip().isdigit():
                wanted.setdefault(r[5] if re.fullmatch(r"tt\d+", r[5] or "") else f"tmdb:{kind}:{r[6].strip()}", (kind, r[6].strip()))
        for imdb in [r[6] for r in reversed(read_csv(MOVIES_CSV, MOVIE_HEADER))] + [r[9] for r in reversed(read_csv(TV_CSV, TV_HEADER))]:
            t = ((main.get(imdb) or extra.get(imdb) or {}).get("tmdb") or "") if re.fullmatch(r"tt\d+", imdb or "") else ""
            if "/" in t:
                kind, tid = t.split("/", 1)
                wanted.setdefault(imdb, (kind, tid))
        todo = [(k, v) for k, v in wanted.items() if k not in store][:POSTER_OPTIONS_PER_RUN]
        for k, (kind, tid) in todo:
            try:
                store[k] = _poster_paths(kind, tid)
            except Exception as e:                          # one bad title never stops the rest
                print(f"Poster options: {k}: {e}")
            time.sleep(0.03)
        left = sum(1 for k in wanted if k not in store)
        print(f"Poster options: {len(todo)} fetched, {left} still to go." if todo else "Poster options: all up to date.")
    with open(POSTERS_ALT_JSON, "w", encoding="utf-8") as f:
        json.dump(store, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
        f.write("\n")
    return len(store.get(only[0], [])) if only else 0


def award_winners(qid):
    """[{imdb, tmdb, t, y, w}] films that won an award (Wikidata), w = the year it won."""
    q = """SELECT ?imdb ?tmdb ?filmLabel (MIN(YEAR(?rel)) AS ?y) (MIN(YEAR(?when)) AS ?w) WHERE {
      ?film p:P166 ?st . ?st ps:P166 wd:%s .
      OPTIONAL { ?st pq:P585 ?when } OPTIONAL { ?film wdt:P577 ?rel }
      ?film wdt:P345 ?imdb . FILTER(STRSTARTS(?imdb, "tt")) OPTIONAL { ?film wdt:P4947 ?tmdb }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    } GROUP BY ?imdb ?tmdb ?filmLabel""" % qid
    rows = (wikidata(q).get("results") or {}).get("bindings") or []
    val = lambda r, k: (r.get(k) or {}).get("value", "")
    out = {}
    for r in rows:
        k = val(r, "imdb")
        if k not in out:
            out[k] = {"imdb": k, "tmdb": val(r, "tmdb"), "t": val(r, "filmLabel"), "y": val(r, "y"), "w": val(r, "w") or val(r, "y")}
    return list(out.values())


def milestones(force=False):
    """Famous lists for Lists → Milestones: their films with posters and where they stream (refreshed monthly)."""
    if not TMDB_KEY:
        print("Milestones: no TMDB key.")
        return
    store = load_json(MILESTONES_JSON)
    try:
        age = (today() - datetime.date.fromisoformat(store.get("updated", ""))).days
    except ValueError:
        age = 999
    if not force and age < MILESTONES_EVERY_DAYS and store.get("lists"):
        print(f"Milestones: updated {age} day(s) ago; next update in {MILESTONES_EVERY_DAYS - age}.")
        return
    old = {x.get("imdb") or f"tmdb:{x.get('tmdb')}": x for l in store.get("lists") or [] for x in l.get("items") or []}
    lists = []
    for lid, name, src in MILESTONE_LISTS:
        try:
            if src.startswith("tmdb:"):
                items = []
                for page in range(1, 14):
                    for m in (tmdb("/movie/top_rated", page=page) or {}).get("results") or []:
                        items.append({"imdb": "", "tmdb": str(m.get("id", "")), "t": m.get("title", ""), "y": (m.get("release_date") or "")[:4],
                                      "p": f"https://image.tmdb.org/t/p/w342{m['poster_path']}" if m.get("poster_path") else ""})
                    time.sleep(0.05)
                items = items[:250]
            else:
                items = award_winners(src)
        except Exception as e:                              # one list failing keeps the rest (and its old copy)
            print(f"Milestones: {name}: {e}")
            prev = next((l for l in store.get("lists") or [] if l.get("id") == lid), None)
            if prev:
                lists.append(prev)
            continue
        for x in items:                                    # poster, IMDb ID and services, from TMDB
            info = None
            try:
                tid = x["tmdb"]
                if not tid and x["imdb"]:
                    f = (tmdb(f"/find/{x['imdb']}", external_source="imdb_id") or {}).get("movie_results") or []
                    tid = str(f[0]["id"]) if f else ""
                    x["tmdb"] = tid
                info = tmdb_details("movie", tid) if tid else None
                time.sleep(0.03)
            except Exception as e:
                print(f"Milestones: {x.get('t')}: {e}")
            if info:
                x["imdb"] = x["imdb"] or info.get("imdb", "")
                x["p"] = x.get("p") or info.get("poster", "")
                x["s"] = [v for v in (info.get("streaming") or "").split("; ") if v]
                x["y"] = x["y"] or info.get("year", "")
            else:
                prev = old.get(x["imdb"] or f"tmdb:{x['tmdb']}") or {}
                x.setdefault("p", prev.get("p", "")); x.setdefault("s", prev.get("s", []))
        if not src.startswith("tmdb:"):                    # award lists newest first; Top 250 stays in rank order
            items.sort(key=lambda x: (x.get("w") or x.get("y") or "0"), reverse=True)
        lists.append({"id": lid, "name": name, "items": items})
        print(f"Milestones: {name}: {len(items)} films.")
    with open(MILESTONES_JSON, "w", encoding="utf-8") as f:
        json.dump({"updated": today().isoformat(), "lists": lists}, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")


def year_summary(y):
    """The year in a few lines, for the January recap. Undated movies count toward 2026 (the year before dates were kept)."""
    in_year = lambda d: d[:4] == str(y)
    mv = [r for r in read_csv(MOVIES_CSV, MOVIE_HEADER) if r[15] != "Watching" and (in_year(r[8]) or (not r[8].strip() and y == 2026))]
    tv = [r for r in read_csv(TV_CSV, TV_HEADER) if r[4] == "Finished" and in_year(r[3])]
    if not mv and not tv:
        return []
    rate = lambda v: float(v) if re.fullmatch(r"\d+(\.\d+)?", v or "") else -1
    mins = sum(int(r[12]) for r in mv if r[12].isdigit())
    new = [r for r in mv if r[5] == "New"]
    out = [f"## Your {y} in WatchLog", "",
           f"**{len(mv)} movie{'s' if len(mv) != 1 else ''}**" + (f" ({round(mins / 60)} hours)" if mins else "")
           + f" and **{len(tv)} TV season{'s' if len(tv) != 1 else ''}**." + (f" {len(new)} of the movies were new to you." if mv else ""), ""]
    top = sorted(new or mv, key=lambda r: rate(r[3]), reverse=True)[:5]
    if top:
        out += ["**Top movies**"] + [f"- {r[0]} ({r[1]}): {r[3]}" for r in top] + [""]
    toptv = sorted(tv, key=lambda r: rate(r[5]), reverse=True)[:3]
    if toptv:
        out += ["**Top seasons**"] + [f"- {r[0]} season {r[1]}: {r[5]}" for r in toptv] + [""]
    out += [f"Your {y} Top 10 and Year in review are still on the dashboard: pick {y} in the year menu.", ""]
    return out


# ---------- Health check ----------
# Writes a problem report (and so triggers an email) only when something is wrong.
def health():
    problems = []

    def check(ok, msg):
        if not ok:
            problems.append(msg)

    if not OMDB_KEY:
        problems.append("The **OMDB_API_KEY** secret is missing, so new titles won't get posters, IMDb links or details. "
                        "Add it under Settings → Secrets and variables → Actions.")
    else:
        url = "https://www.omdbapi.com/?" + urllib.parse.urlencode({"i": "tt0111161", "apikey": OMDB_KEY})
        try:
            with urllib.request.urlopen(url, timeout=20) as r:
                d = json.load(r)
            err = (d.get("Error") or "").lower()
            check(d.get("Response") == "True" or "limit" in err,
                  f"The OMDb key isn't working (OMDb said: {d.get('Error') or 'no data'}). Get a new key at omdbapi.com and update the **OMDB_API_KEY** secret.")
        except urllib.error.HTTPError as e:
            check(e.code != 401, "The OMDb key was rejected (401). Get a new key at omdbapi.com and update the **OMDB_API_KEY** secret.")
            if e.code != 401:
                problems.append(f"OMDb couldn't be reached (HTTP {e.code}). If this keeps happening, OMDb may be down.")
        except Exception as e:
            problems.append(f"OMDb couldn't be reached ({e}). If this keeps happening, OMDb may be down.")

    if not TMDB_KEY:
        problems.append("The **TMDB_API_KEY** secret is missing, so streaming info and suggestions can't update.")
    else:
        d = tmdb("/movie/550")
        check(bool(d and d.get("id") == 550),
              "The TMDB key isn't working, so streaming info and suggestions aren't updating. Check the **TMDB_API_KEY** secret "
              "(themoviedb.org → Settings → API).")

    towatch = read_csv(TOWATCH_CSV, TOWATCH_HEADER)
    checked = sorted((r[10] for r in towatch if r[10]), reverse=True)
    if towatch:
        try:
            age = (today() - datetime.date.fromisoformat(checked[0])).days if checked else 999
        except ValueError:
            age = 999
        check(age <= 3, f"Streaming info hasn't updated in {'a while' if age == 999 else f'{age} days'}. "
                        "Check **Actions → Refresh streaming info** for errors.")

    lv = load_json(LEAVING_JSON)
    if lv and lv.get("services"):
        try:
            age = (today() - datetime.date.fromisoformat(lv.get("checked", ""))).days
        except ValueError:
            age = 999
        if age > SA_STALE_DAYS:
            why = (" The Streaming Availability API's monthly quota is used up; it'll pick up again after the quota resets "
                   "(rapidapi.com → your Streaming Availability subscription shows when).") if lv.get("blocked_until") else \
                  " Check **Actions → Refresh streaming info → What's leaving** for errors."
            problems.append(f"Leaving soon was last checked {lv.get('checked') or 'never'}.{why}")

    jf = load_json(JELLYFIN_JSON)
    if jf:
        try:
            age = (today() - datetime.date.fromisoformat(jf.get("checked", ""))).days
        except ValueError:
            age = 999
        check(age <= JELLYFIN_STALE_DAYS,
              f"The Jellyfin list hasn't synced in {'a while' if age == 999 else f'{age} days'}. It updates from your Mac when it's on your "
              "home Wi-Fi; check that the Mac has been home and awake in the evening, or run the sync by hand "
              "(see the README). The log is in ~/Library/Application Support/WatchLog/jellyfin.log.")

    for path, header, name in ((MOVIES_CSV, MOVIE_HEADER, "movies.csv"), (TV_CSV, TV_HEADER, "tv.csv"),
                               (TOWATCH_CSV, TOWATCH_HEADER, "towatch.csv")):
        if not os.path.exists(path):
            if name != "towatch.csv":
                problems.append(f"`data/{name}` is missing.")
            continue
        with open(path, encoding="utf-8-sig", newline="") as f:
            rows = list(csv.reader(f))
        check(rows and rows[0][:3] == header[:3],
              f"`data/{name}` doesn't start with the expected column names ({', '.join(header[:3])}…). It may have been saved from a spreadsheet with changed columns.")
        width = len(rows[0]) if rows else 0
        bad = [i + 1 for i, r in enumerate(rows[1:], 1) if any(c.strip() for c in r) and len(r) > width]
        check(not bad, f"`data/{name}` has rows with extra columns (lines {', '.join(map(str, bad[:5]))}), often a stray comma in a title.")

    # Recent failed runs of the automation (last 8 days).
    token, repo = os.environ.get("GITHUB_TOKEN", ""), os.environ.get("GITHUB_REPOSITORY", "")
    if token and repo:
        since = (today() - datetime.timedelta(days=7)).isoformat()   # since last week's check
        try:
            req = urllib.request.Request(f"https://api.github.com/repos/{repo}/actions/runs?status=completed&per_page=100&created=%3E%3D{since}",
                                         headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"})
            with urllib.request.urlopen(req, timeout=20) as r:
                runs = json.load(r).get("workflow_runs", [])
            by_name = {}
            for run in runs:                                  # newest first
                if run.get("name") != "Health check":
                    by_name.setdefault(run.get("name"), []).append(run)
            for n, rs in by_name.items():
                failed = [r for r in rs if r.get("conclusion") == "failure"]
                if not failed:
                    continue
                if n == "Save entry from issue":              # every save matters, even if later ones worked
                    issues = ", ".join(f"#{(r.get('display_title') or '').split('#')[-1]}" if "#" in (r.get("display_title") or "") else r.get("display_title", "")
                                       for r in failed[:5])
                    problems.append(f"**{n}** failed {len(failed)}× this week ({issues}). Latest: {failed[0].get('html_url')}")
                elif rs[0].get("conclusion") == "failure":    # others: only if it's still failing
                    problems.append(f"**{n}** is failing (latest run): {rs[0].get('html_url')}")
        except Exception as e:
            print(f"Couldn't read recent runs: {e}", file=sys.stderr)
        # Is the dashboard itself up?
        owner, name = repo.split("/", 1)
        site = f"https://{owner.lower()}.github.io/{name}/"
        try:
            with urllib.request.urlopen(urllib.request.Request(site, method="HEAD"), timeout=20) as r:
                check(r.status == 200, f"The dashboard at {site} returned HTTP {r.status}.")
        except urllib.error.HTTPError as e:
            problems.append(f"The dashboard at {site} isn't loading (HTTP {e.code}). Try **Actions → Deploy dashboard → Run workflow**.")
        except Exception as e:
            problems.append(f"The dashboard at {site} couldn't be reached ({e}).")

    if problems:
        text = "WatchLog's weekly check found something that needs attention:\n\n" + "\n".join(f"- {p}" for p in problems)
        print(text)
        if os.environ.get("NOTIFY_FILE"):
            with open(os.environ["NOTIFY_FILE"], "w", encoding="utf-8") as f:
                f.write(text + "\n")
    else:
        print("All good: keys work, streaming info is fresh, data files look right, no failed runs this week.")
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(("### Problems\n" + "\n".join(f"- {p}" for p in problems)) if problems else "### All good\n")


# ---------- Entry point for issues ----------
def result(text):
    with open(os.environ.get("RESULT_FILE", "/tmp/result.txt"), "w", encoding="utf-8") as f:
        f.write(text)


def from_issue():
    with open(os.environ.get("WATCHLOG_EVENT") or os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as f:
        issue = json.load(f)["issue"]
    kind = kind_of(issue)
    form = parse_form(issue.get("body") or "")
    if os.environ.get("GITHUB_OUTPUT"):          # the workflow uses it to skip lookups a change doesn't need
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
            f.write(f"kind={kind or ''}\n")
    handler = {"add-movie": add_movie, "add-tv": add_tv, "finish-tv": finish_tv, "finish-movie": finish_movie,
               "edit-movie": edit_movie, "delete-movie": delete_movie,
               "edit-tv": edit_tv, "delete-tv": delete_tv,
               "add-towatch": add_towatch, "edit-towatch": edit_towatch, "delete-towatch": delete_towatch, "bulk-towatch": bulk_towatch, "bulk-suggestions": bulk_suggestions, "save-top": save_top, "rate-seen": rate_seen, "rate-seen-batch": rate_seen_batch, "rate-entry": rate_entry, "import-history": import_history,
               "settings": update_settings, "dismiss-suggestion": dismiss_suggestion, "unhide-suggestion": unhide_suggestion, "save-push": save_push,
               "save-list": save_list, "delete-list": delete_list, "save-likes": save_likes,
               "import-letterboxd": import_letterboxd}.get(kind)
    try:
        if not handler:
            raise Problem("This issue isn't a WatchLog form (Add, Finish, Edit, Delete or a list).")
        msg = handler(form)
        if kind in ("add-movie", "add-tv"):
            msg += clear_from_towatch(form)
            drop_suggestion(title=form.get("Movie Name") or form.get("Show") or "")
    except Problem as e:
        # Not a breakdown: the entry itself needs fixing. Explain on the issue (the dashboard shows it) and leave it
        # open to edit and retry, but end the run normally so the weekly health check doesn't report it as broken.
        print(e, file=sys.stderr)
        result(f"❌ Couldn't save this: {e}\n\nEdit the issue to fix it and it will be retried.")
        if os.environ.get("GITHUB_OUTPUT"):
            with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
                f.write("status=rejected\n")
        return
    result(msg)
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
            f.write("status=saved\n")
    print(msg.split("\n")[0])


# ---------- Details (plot, cast, trailer) ----------
DETAILS_JSON = os.path.join(DATA, "details.json")
SIMILAR_JSON = os.path.join(DATA, "details-similar.json")   # "More like this" lists, split out so the page loads faster
LEAVING_POSTERS_JSON = os.path.join(DATA, "leaving-posters.json")
PLAY_POSTERS_JSON = os.path.join(DATA, "play-posters.json")
POSTERS_ALT_JSON = os.path.join(DATA, "posters-alt.json")
MILESTONES_JSON = os.path.join(DATA, "milestones.json")       # famous lists (Lists → Milestones)
MILESTONES_EVERY_DAYS = 30
# id, name, and where it comes from: an award's Wikidata item (its winners), or TMDB's top-rated list.
MILESTONE_LISTS = [("bestpic", "Best Picture winners", "Q102427"), ("palme", "Palme d'Or winners", "Q179808"),
                   ("goldenlion", "Golden Lion winners", "Q209459"), ("tmdb250", "TMDB Top 250", "tmdb:top_rated")]   # other posters TMDB has for a title (for "Change poster")
POSTER_OPTIONS_PER_RUN = 300
DETAILS_PER_RUN = 300           # new lookups per run; the rest are picked up next time
DETAILS_RETRY_DAYS = 30         # titles TMDB/OMDb didn't know are retried after this
UPGRADES_PER_RUN = 250          # older entries brought up to date per daily refresh (OMDb allows 1,000 lookups a day)
PATCHES_PER_RUN = 600           # entries given the TMDB-only v3 fields per daily refresh


def detail_key(imdb_id="", kind="movie", tmdb_id=""):
    imdb_id = (imdb_id or "").strip()
    if re.fullmatch(r"tt\d+", imdb_id):
        return imdb_id
    return f"tmdb:{kind}:{tmdb_id}" if tmdb_id else ""


DETAILS_VERSION = 4      # 2 = also awards, critic scores, age rating, writers, keywords, collection, seasons/episodes
                         # 3 = also the backdrop image and "More like this" (TMDB only)


def tmdb_extras(kind, d):
    """Backdrop and up to 10 recommended titles from a TMDB response fetched with recommendations."""
    out = {}
    if d.get("backdrop_path"):
        out["backdrop"] = f"https://image.tmdb.org/t/p/w780{d['backdrop_path']}"
    sim = []
    for r in ((d.get("recommendations") or {}).get("results") or [])[:10]:
        if not r.get("id"):
            continue
        sim.append({"id": str(r["id"]), "k": "tv" if kind == "tv" else "movie", "t": r.get("title") or r.get("name") or "",
                    "y": (r.get("release_date") or r.get("first_air_date") or "")[:4],
                    "p": f"https://image.tmdb.org/t/p/w185{r['poster_path']}" if r.get("poster_path") else ""})
    if sim:
        out["similar"] = sim
    g = [x["name"] for x in d.get("genres") or [] if x.get("name")]
    if g:
        out["g"] = g          # (v4) genres, for Pick for me's moods on To Watch titles
    return out


def patch_v3(entry):
    """Bring a v2 entry to v3 with one TMDB call (no OMDb)."""
    kind, _, tid = (entry.get("tmdb") or "").partition("/")
    if kind in ("movie", "tv") and tid:
        d = tmdb(f"/{kind}/{tid}", append_to_response="recommendations") or {}
        if not d:
            return entry
        entry.update(tmdb_extras(kind, d))
    entry["v"] = DETAILS_VERSION
    return entry


def us_certification(kind, d):
    """US age rating from TMDB (used when OMDb has none)."""
    if kind == "movie":
        for c in (d.get("release_dates") or {}).get("results") or []:
            if c.get("iso_3166_1") == "US":
                for r in sorted(c.get("release_dates") or [], key=lambda r: r.get("type") or 9):
                    if r.get("certification"):
                        return r["certification"]
    else:
        for c in (d.get("content_ratings") or {}).get("results") or []:
            if c.get("iso_3166_1") == "US" and c.get("rating"):
                return c["rating"]
    return ""


# ---------- Chicago rep theaters (To Watch → 🎬 On the big screen) ----------
# Reads the Music Box, Gene Siskel Film Center and Doc Films calendars once a day and keeps the screenings of titles you'd
# care about: on To Watch, a favorite (4.5★+), by a director you rate 4★+ on average, or the next part of a franchise you
# started. The sites aren't APIs: the pages are turned into lines of text and searched for those titles, with the nearest
# date and time after each. A theater whose page can't be read is skipped (and shown as such), never a failure.
REP_JSON = os.path.join(DATA, "rep-theaters.json")
REP_DAYS = 60
_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]
_MON_RE = r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?"
_DATE_RE = re.compile(r"\b" + _MON_RE + r"\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(20\d\d))?", re.I)
_NUMDATE_RE = re.compile(r"\b(1[0-2]|0?[1-9])/([12]\d|3[01]|0?[1-9])(?:/(20\d\d|\d\d))?\b")
_TIME_RE = re.compile(r"\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*([ap])\.?\s*m\.?(?![a-z])", re.I)


def rep_norm(t):
    t = re.sub(r"\s*[\(\[][^\)\]]*[\)\]]", " ", str(t or ""))                       # (1995), [35mm]
    t = re.sub(r"^.{0,60}?\bpresents?\s*:\s*", "", t, flags=re.I)                    # "Chicago Film Society Presents: ..."
    t = re.sub(r"\s*(?:[-–—|:/]|\bin\b)\s*(?:35|70|16)\s?mm\b.*$|\s*[-–—|:]\s*(?:new\s+)?(?:4k|restoration|director'?s cut).*$", "", t, flags=re.I)
    t = t.replace("&", " and ").casefold()
    t = re.sub(r"[^a-z0-9]+", " ", t).strip()
    return re.sub(r"^(the|a|an) ", "", t)


def html_lines(html):
    html = re.sub(r"(?is)<(script|style|noscript)\b.*?</\1>", " ", html)
    html = re.sub(r"(?i)<br\s*/?>|</(p|div|li|h[1-6]|tr|td|th|section|article|header|time|dt|dd|option)>", "\n", html)
    text = re.sub(r"<[^>]+>", " ", html)
    text = (text.replace("&amp;", "&").replace("&#39;", "'").replace("&rsquo;", "'").replace("&nbsp;", " ")
            .replace("&quot;", '"').replace("&#039;", "'").replace("&ndash;", "–").replace("&mdash;", "—"))
    return [l for l in (" ".join(x.split()) for x in text.split("\n")) if l]


def rep_links(html, base):
    out = {}
    for href, inner in re.findall(r'(?is)<a\b[^>]*href="([^"#]+)"[^>]*>(.*?)</a>', html):
        k = rep_norm(re.sub(r"<[^>]+>", " ", inner))
        if k and k not in out:
            out[k] = urllib.parse.urljoin(base, href)
    return out


def rep_when(lines, today_d, allow_today=False):
    """First date (and a time near it) in these lines → (date, "7:00 PM") or None."""
    for n, line in enumerate(lines):
        d = None
        m = _DATE_RE.search(line)
        if m:
            mon = next(i for i, x in enumerate(_MONTHS) if x.startswith(m.group(1).lower()[:3]))
            y = int(m.group(3)) if m.group(3) else today_d.year
            try:
                d = datetime.date(y, mon + 1, int(m.group(2)))
            except ValueError:
                d = None
            if d and not m.group(3) and d < today_d - datetime.timedelta(days=30):
                d = d.replace(year=d.year + 1)
        else:
            m = _NUMDATE_RE.search(line)
            if m:
                y = int(m.group(3)) if m.group(3) else today_d.year
                y = y + 2000 if y < 100 else y
                try:
                    d = datetime.date(y, int(m.group(1)), int(m.group(2)))
                except ValueError:
                    d = None
        t = None
        for l2 in (line, *lines[n + 1:n + 3]) if d else (line,):
            tm = _TIME_RE.search(l2)
            if tm:
                t = f"{int(tm.group(1))}:{tm.group(2) or '00'} {tm.group(3).upper()}M"
                break
        if d:
            return d, t
        if allow_today and _TIME_RE.search(line):
            tm = _TIME_RE.search(line)
            return today_d, f"{int(tm.group(1))}:{tm.group(2) or '00'} {tm.group(3).upper()}M"
    return None


def rep_wanted():
    """norm title → {title, year, why, tmdb, imdb, poster} for the titles worth flagging."""
    want = {}
    def add(title, year, why, rank, **kw):
        k = rep_norm(title)
        if not k or len(k) < 2 or k.startswith("untitled"):
            return
        if k not in want or rank < want[k]["rank"]:
            want[k] = {"title": title, "year": str(year or "")[:4], "why": why, "rank": rank, **{a: b for a, b in kw.items() if b}}
    movies = read_csv(MOVIES_CSV, MOVIE_HEADER)
    logged = {rep_norm(r[0]) for r in movies}
    seen_t = {str(e.get("tmdb")) for e in load_hidden().get("seen", [])}
    for r in read_csv(TOWATCH_CSV, TOWATCH_HEADER):
        if r[1] == "Movie":
            add(r[0], r[2], "on your To Watch" + (" · ★ Next up" if "next" in r[12].lower() else ""), 0, tmdb=r[6], imdb=r[5], poster=r[7])
    by_dir = {}
    for r in movies:
        try:
            rating = float(r[3])
        except ValueError:
            continue
        if rating >= 9:
            add(r[0], r[1], f"you gave it {rating / 2:g}★", 1, imdb=r[6], poster=r[7])
        for d in [x.strip() for x in re.split(r"[;,]", r[10]) if x.strip()]:
            by_dir.setdefault(d, []).append(rating)
    people = load_json(PEOPLE_JSON) or {}
    for name, rs in by_dir.items():
        if len(rs) >= 2 and sum(rs) / len(rs) >= 8 and name in people:
            for c in people[name].get("credits") or []:
                if c.get("k") == "movie" and c.get("t") and rep_norm(c["t"]) not in logged and str(c.get("id")) not in seen_t:
                    add(c["t"], c.get("y"), f"by {name} (you average {sum(rs) / len(rs) / 2:.1f}★)", 2, tmdb=str(c.get("id") or ""),
                        poster=f"https://image.tmdb.org/t/p/w342{c['p']}" if c.get("p") else "")
    for col in (load_json(COLLECTIONS_JSON) or {}).values():
        parts = col.get("parts") or []
        done = [p for p in parts if rep_norm(p.get("title")) in logged or str(p.get("tmdb")) in seen_t]
        if done and len(done) < len(parts):
            for p_ in parts:
                if p_ not in done:
                    add(p_.get("title"), p_.get("year"), f"you're working through {col.get('name') or 'this series'}", 3, tmdb=str(p_.get("tmdb") or ""), poster=p_.get("poster"))
    return want


def rep_fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (WatchLog personal watch log; github.com)", "Accept": "text/html"})
    with urllib.request.urlopen(req, timeout=25) as r:
        return r.read().decode("utf-8", "replace")


def rep_sources(today_d):
    nxt = (today_d.replace(day=1) + datetime.timedelta(days=32)).replace(day=1)
    mb = [f"https://www.musicboxtheatre.com/calendar/{_MONTHS[d.month - 1]}/{d.year}?view=list" for d in (today_d, nxt)]
    return [
        ("Music Box", "https://www.musicboxtheatre.com/", mb, None),
        ("Gene Siskel Film Center", "https://www.siskelfilmcenter.org/",
         ["https://www.siskelfilmcenter.org/playing-this-week", "https://www.siskelfilmcenter.org/playing-this-month", "https://www.siskelfilmcenter.org/"], None),
        ("Doc Films", "https://docfilms.org/", ["https://docfilms.org/calendar/", "https://docfilms.org/"], r"docfilms\.org/calendar/[^\s\"']+"),
    ]


def rep_scan(pages, want, theater, home, today_d):
    shows, seen_keys = [], set()
    for url, html, allow_today in pages:
        lines, links = html_lines(html), rep_links(html, url)
        for i, line in enumerate(lines):
            if len(line) > 140:
                continue
            k = rep_norm(line)
            w = want.get(k)
            if not w:
                continue
            near = " ".join(lines[i:i + 4])
            yrs = [int(y) for y in re.findall(r"\b(19\d\d|20[0-3]\d)\b", near)]
            if w["year"] and yrs and not any(abs(y - int(w["year"])) <= 1 for y in yrs[:2]):
                continue
            hit = rep_when(lines[i + 1:i + 14], today_d, allow_today) or rep_when(lines[max(0, i - 3):i], today_d)
            if not hit:
                continue
            d, t = hit
            if not (today_d <= d <= today_d + datetime.timedelta(days=REP_DAYS)):
                continue
            key = (k, d.isoformat(), t)
            if key in seen_keys:
                continue
            seen_keys.add(key)
            shows.append({"title": w["title"], "year": w["year"], "theater": theater, "date": d.isoformat(), "time": t or "",
                          "url": links.get(k) or url or home, "why": w["why"], **{a: w[a] for a in ("tmdb", "imdb", "poster") if w.get(a)}})
    return shows


def rep_theaters():
    today_d = today()
    want = rep_wanted()
    out = {"checked": today_d.isoformat(), "theaters": {}, "shows": []}
    for theater, home, urls, follow in rep_sources(today_d):
        pages, errs = [], []
        for u in urls:
            try:
                html = rep_fetch(u)
                pages.append((u, html, u.rstrip("/").endswith(("siskelfilmcenter.org", "playing-this-week"))))
                if follow:
                    for extra in list(dict.fromkeys(re.findall(follow, html)))[:12]:
                        extra = urllib.parse.urljoin(u, extra)
                        if extra not in urls and all(extra != p[0] for p in pages):
                            try:
                                pages.append((extra, rep_fetch(extra), False))
                            except Exception as ex:
                                errs.append(str(ex))
                            time.sleep(0.5)
            except Exception as ex:
                errs.append(f"{u}: {ex}")
            time.sleep(0.5)
        readable = [p for p in pages if any(_DATE_RE.search(l) or _NUMDATE_RE.search(l) for l in html_lines(p[1])[:4000])]
        shows = rep_scan(pages, want, theater, home, today_d)
        out["theaters"][theater] = {"url": home, "ok": bool(readable), "pages": len(pages), "found": len(shows)}
        out["shows"] += shows
        print(f"{theater}: {len(pages)} page(s), {'readable' if readable else 'NOT readable'}, {len(shows)} screening(s) for you." + (f" Errors: {'; '.join(errs[:3])}" if errs else ""))
    out["shows"].sort(key=lambda x: (x["date"], x["time"] or "", x["title"]))
    with open(REP_JSON, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
        f.write("\n")
    return out


# ---------- Where to watch (details window) ----------
# data/where.json: "movie/123" → {"s": [services], "l": JustWatch link, "d": checked}. Covers every title with saved
# details (log, Franchises, Awards, Seen it…), so the details window can say where anything streams. A few hundred a day:
# never-checked first, then anything older than a week.
WHERE_JSON = os.path.join(DATA, "where.json")
WHERE_PER_RUN, WHERE_DAYS = 900, 7


def where_to_watch():
    if not TMDB_KEY:
        return
    ids = set()
    for path in (DETAILS_JSON, EXTRA_JSON, SEEN_DETAILS_JSON):
        for v in (load_json(path) or {}).values():
            t = str((v or {}).get("tmdb") or "")
            if re.fullmatch(r"(movie|tv)/\d+", t):
                ids.add(t)
    store = {k: v for k, v in (load_json(WHERE_JSON) or {}).items() if k in ids}
    stale = (today() - datetime.timedelta(days=WHERE_DAYS)).isoformat()
    todo = sorted([k for k in ids if k not in store] , key=str) + sorted([k for k in store if store[k].get("d", "") < stale], key=lambda k: store[k].get("d", ""))
    done = 0
    for k in todo[:WHERE_PER_RUN]:
        kind, tid = k.split("/")
        try:
            res = ((tmdb(f"/{kind}/{tid}/watch/providers") or {}).get("results") or {}).get(WATCH_REGION) or {}
        except Exception as ex:
            print(f"Where to watch: {k}: {ex}")
            continue
        services = []
        for group in ("flatrate", "free", "ads"):
            for p_ in sorted(res.get(group) or [], key=lambda p_: p_.get("display_priority", 99)):
                name = canon_service(p_.get("provider_name", ""))
                if name and name not in services:
                    services.append(name)
        store[k] = {"s": services, "l": res.get("link", ""), "d": today().isoformat()}
        done += 1
        time.sleep(0.03)
    with open(WHERE_JSON, "w", encoding="utf-8") as f:
        json.dump(store, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
        f.write("\n")
    print(f"Where to watch: checked {done}; {len(store)} of {len(ids)} titles known.")


COMING_CREW_JSON = os.path.join(DATA, "coming-crew.json")
COMING_CREW_PER_RUN, COMING_CREW_DAYS, COMING_NO_TRAILER_DAYS = 200, 7, 5


def pick_trailer(videos):
    """Best YouTube trailer key from a TMDB videos list: official trailers first, then any trailer, then a teaser."""
    vs = [v for v in (videos or {}).get("results") or [] if v.get("site") == "YouTube" and v.get("key")]
    for want in (lambda v: v.get("type") == "Trailer" and v.get("official"), lambda v: v.get("type") == "Trailer", lambda v: v.get("type") == "Teaser"):
        hit = sorted((v for v in vs if want(v)), key=lambda v: v.get("published_at") or "", reverse=True)
        if hit:
            return hit[0]["key"]
    return ""


def coming_crew():
    """Directors (movies) / creators (TV) and trailers of the upcoming titles on Lists → Coming soon: data/coming-crew.json,
    "movie/123" → {"n": ["Name", …], "t": YouTube key or "", "d": checked}. One TMDB request per title; rechecked weekly,
    every 5 days while there's no trailer yet (directors and trailers get announced late)."""
    if not TMDB_KEY:
        return
    ids = set()
    for p_ in (load_json(PEOPLE_JSON) or {}).values():
        for c in (p_ or {}).get("soon") or []:
            if c.get("id") and c.get("k") in ("movie", "tv"):
                ids.add(f"{c['k']}/{c['id']}")
    store = {k: v for k, v in (load_json(COMING_CREW_JSON) or {}).items() if k in ids}
    stale = (today() - datetime.timedelta(days=COMING_CREW_DAYS)).isoformat()
    stale_nt = (today() - datetime.timedelta(days=COMING_NO_TRAILER_DAYS)).isoformat()
    due = lambda v: "t" not in v or v.get("d", "") < (stale if v.get("t") else stale_nt)
    todo = sorted(k for k in ids if k not in store) + sorted((k for k in store if due(store[k])), key=lambda k: store[k].get("d", ""))
    done = 0
    for k in todo[:COMING_CREW_PER_RUN]:
        kind, tid = k.split("/")
        res = tmdb(f"/{kind}/{tid}", append_to_response="credits,videos" if kind == "movie" else "videos")
        if res is None:
            continue
        if kind == "movie":
            names = [c.get("name") for c in (res.get("credits") or {}).get("crew") or [] if c.get("job") == "Director" and c.get("name")]
        else:
            names = [c.get("name") for c in res.get("created_by") or [] if c.get("name")]
        store[k] = {"n": list(dict.fromkeys(names))[:2], "t": pick_trailer(res.get("videos")), "d": today().isoformat()}
        done += 1
        time.sleep(0.03)
    with open(COMING_CREW_JSON, "w", encoding="utf-8") as f:
        json.dump(store, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
        f.write("\n")
    print(f"Coming soon: checked {done}; directors for {sum(1 for v in store.values() if v.get('n'))} and trailers for "
          f"{sum(1 for v in store.values() if v.get('t'))} of {len(ids)} titles.")


def lang_country(out, kind, d):
    """Original language (ISO code) and first country, for the Language / Country filters."""
    if d.get("original_language"):
        out["lang"] = d["original_language"]
    if not out.get("country"):
        pc = [c.get("name") for c in d.get("production_countries") or [] if c.get("name")]
        if pc:
            out["country"] = {"United States of America": "United States", "United Kingdom of Great Britain and Northern Ireland": "United Kingdom"}.get(pc[0], pc[0])
    if kind == "movie" and not out.get("runtime") and d.get("runtime"):
        out["runtime"] = d["runtime"]


LANG_PATCH_PER_RUN = 900


def patch_lang():
    """Older details were saved before language was: fill in language (and country/runtime if missing) from TMDB,
    a few hundred a day, without re-fetching everything."""
    if not TMDB_KEY:
        return
    left = LANG_PATCH_PER_RUN
    for path, fmt in ((DETAILS_JSON, {"indent": 0}), (EXTRA_JSON, {"separators": (",", ":")}), (SEEN_DETAILS_JSON, {"separators": (",", ":")})):
        store = load_json(path) or {}
        todo = [k for k, v in store.items() if "lang" not in v and re.fullmatch(r"(movie|tv)/\d+", str(v.get("tmdb") or ""))][:left]
        for k in todo:
            kind, tid = store[k]["tmdb"].split("/")
            try:
                d = tmdb(f"/{kind}/{tid}") or {}
            except Exception as ex:
                print(f"Language: {k}: {ex}")
                continue
            lang_country(store[k], kind, d)
            store[k].setdefault("lang", "")
            time.sleep(0.03)
        left -= len(todo)
        if todo:
            dump_details(path, store, **fmt)
            print(f"Language: {len(todo)} filled in {os.path.basename(path)}.")
        if left <= 0:
            break


def us_release(d):
    """Earliest US theatrical release date (YYYY-MM-DD) from TMDB's release_dates, or ""."""
    for c in (d.get("release_dates") or {}).get("results") or []:
        if c.get("iso_3166_1") == "US":
            ds = sorted((r.get("release_date") or "")[:10] for r in c.get("release_dates") or [] if r.get("type") in (2, 3) and r.get("release_date"))
            return ds[0] if ds else ""
    return ""


def movie_dates(out, d):
    """Movies: release date (TMDB's main one) and the US theater date when it's a different day."""
    rel = (d.get("release_date") or "")[:10]
    if rel:
        out["released"] = rel
    us = us_release(d)
    if us and us != rel:
        out["us_rel"] = us
    else:
        out.pop("us_rel", None)
    out["rel_v"] = 1


RELEASE_PATCH_PER_RUN = 500


PROVIDERS_JSON = "data/providers.json"
EPISODES_JSON = os.path.join(DATA, "episodes.json")


def episode_ratings():
    """data/episodes.json: TMDB's rating, length and air date for each episode of the seasons you're Watching, so the
    page can say how much is left and whether the rest gets better ("Worth finishing?"). One request per season,
    refreshed weekly; seasons you're no longer watching drop out."""
    if not TMDB_KEY:
        return
    det = load_json(DETAILS_JSON) or {}
    old = load_json(EPISODES_JSON) or {}
    week_ago = (datetime.date.today() - datetime.timedelta(days=7)).isoformat()
    out = {}
    for r in read_csv(TV_CSV, TV_HEADER):
        if r[4] != "Watching" or not r[9]:
            continue
        key = f"{r[9]}:{r[1]}"
        ref = str((det.get(r[9]) or {}).get("tmdb") or "")
        if not ref.startswith("tv/") or not r[1].isdigit():
            continue
        if key in old and (old[key].get("d") or "") >= week_ago:
            out[key] = old[key]
            continue
        try:
            j = tmdb(f"/{ref}/season/{int(r[1])}") or {}
            eps = [[round(float(e.get("vote_average") or 0), 1), int(e.get("runtime") or 0), e.get("air_date") or "", int(e.get("vote_count") or 0)]
                   for e in j.get("episodes") or []]
            if eps:
                out[key] = {"d": datetime.date.today().isoformat(), "e": eps}
            elif key in old:
                out[key] = old[key]
            time.sleep(0.03)
        except Exception as ex:
            print(f"Episode ratings: {r[0]} S{r[1]}: {ex}")
            if key in old:
                out[key] = old[key]
    if out != old:
        with open(EPISODES_JSON, "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
            f.write("\n")
    print(f"Episode ratings: {len(out)} season(s) you're watching")
PROVIDERS_EVERY_DAYS = 30


def provider_logos():
    """data/providers.json: each streaming service's logo (TMDB's list for the US), for the little logo badge on posters.
    Two small requests, once a month. Only the logo paths are stored; the images load from TMDB's image server."""
    try:
        with open(PROVIDERS_JSON, encoding="utf-8") as f:
            old = json.load(f)
        if (datetime.date.today() - datetime.date.fromisoformat(old.get("fetched", "2000-01-01"))).days < PROVIDERS_EVERY_DAYS:
            print("Service logos: fresh, skipped")
            return
    except (OSError, ValueError):
        old = {}
    logos = {}
    for kind in ("movie", "tv"):
        r = tmdb(f"/watch/providers/{kind}", watch_region="US", language="en-US") or {}
        for p in r.get("results", []) or []:
            name, path = (p.get("provider_name") or "").strip(), p.get("logo_path") or ""
            if name and path:
                logos.setdefault(name, path)
                logos.setdefault(canon_service(name), path)
    if not logos:
        print("Service logos: TMDB returned none; kept the old list", file=sys.stderr)
        return
    with open(PROVIDERS_JSON, "w", encoding="utf-8") as f:
        json.dump({"fetched": datetime.date.today().isoformat(), "logos": dict(sorted(logos.items()))}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Service logos: {len(logos)} saved")


def patch_release():
    """Movies' release dates (and US theater date) for details saved before they were kept: a few hundred a day,
    your logged movies first."""
    if not TMDB_KEY:
        return
    left = RELEASE_PATCH_PER_RUN
    for path, fmt in ((DETAILS_JSON, {"indent": 0}), (EXTRA_JSON, {"separators": (",", ":")}), (SEEN_DETAILS_JSON, {"separators": (",", ":")})):
        store = load_json(path) or {}
        todo = [k for k, v in store.items() if not v.get("rel_v") and re.fullmatch(r"movie/\d+", str(v.get("tmdb") or ""))][:left]
        done = 0
        for k in todo:
            tid = store[k]["tmdb"].split("/")[1]
            try:
                d = tmdb(f"/movie/{tid}", append_to_response="release_dates")
            except Exception as ex:
                print(f"Release dates: {k}: {ex}")
                continue
            if d is None:
                continue
            movie_dates(store[k], d)
            done += 1
            time.sleep(0.03)
        left -= len(todo)
        if done:
            dump_details(path, store, **fmt)
            print(f"Release dates: {done} filled in {os.path.basename(path)}.")
        if left <= 0:
            break


def fetch_details(kind, imdb_id="", tmdb_id="", basics=False):
    """Plot, tagline, cast, director/creator, trailer, plus (v2) awards, critic scores, age rating, writers,
    keywords, collection and, for TV, the number of seasons and episodes per season."""
    out = {"v": DETAILS_VERSION}
    if TMDB_KEY:
        if not tmdb_id and imdb_id:
            hit = tmdb(f"/find/{imdb_id}", external_source="imdb_id") or {}
            for k, key in (("movie", "movie_results"), ("tv", "tv_results")):
                if hit.get(key):
                    kind, tmdb_id = k, str(hit[key][0]["id"])
                    break
        if tmdb_id:
            credits = "aggregate_credits" if kind == "tv" else "credits"
            extra = "release_dates" if kind == "movie" else "content_ratings"
            d = tmdb(f"/{kind}/{tmdb_id}", append_to_response=f"videos,{credits},keywords,{extra},recommendations" + (",external_ids" if basics else "")) or {}
            if d:
                cast = (d.get(credits) or {}).get("cast") or []
                crew = (d.get("credits") or {}).get("crew") or []
                vids = [v for v in (d.get("videos") or {}).get("results") or [] if v.get("site") == "YouTube" and v.get("key")]
                vids.sort(key=lambda v: (v.get("type") != "Trailer", v.get("type") != "Teaser", not v.get("official")))
                kw = (d.get("keywords") or {}).get("keywords" if kind == "movie" else "results") or []
                writers = []
                for c in crew:
                    if c.get("department") == "Writing" and c.get("job") in ("Screenplay", "Writer", "Story", "Novel", "Author", "Book")\
                            and c.get("name") and c["name"] not in writers:
                        writers.append(c["name"])
                out.update({
                    "tmdb": f"{kind}/{tmdb_id}",
                    "plot": (d.get("overview") or "").strip(),
                    "tagline": (d.get("tagline") or "").strip(),
                    "cast": [c["name"] for c in cast[:8] if c.get("name")],
                    "crew": ([c["name"] for c in d.get("created_by") or []] if kind == "tv"
                             else [c["name"] for c in crew if c.get("job") == "Director"])[:3],
                    "writers": writers[:4],
                    "trailer": f"https://www.youtube.com/watch?v={vids[0]['key']}" if vids else "",
                    "keywords": [k["name"] for k in kw[:12] if k.get("name")],
                    "rated": us_certification(kind, d),
                })
                lang_country(out, kind, d)
                if kind == "movie":
                    movie_dates(out, d)
                orig = (d.get("original_title") or d.get("original_name") or "").strip()
                if orig and orig != (d.get("title") or d.get("name") or "").strip():
                    out["original"] = orig
                out.update(tmdb_extras(kind, d))
                col = d.get("belongs_to_collection") or {}
                if col.get("id"):
                    out["collection"] = {"id": col["id"], "name": col.get("name", "")}
                if basics:      # titles that aren't in your log or lists: genre, length, country and IMDb ID come from here too
                    iid = d.get("imdb_id") or (d.get("external_ids") or {}).get("imdb_id") or ""
                    if re.fullmatch(r"tt\d+", iid):
                        out["imdb"] = iid
                    if d.get("release_date") or d.get("first_air_date"):
                        out["released"] = d.get("release_date") or d.get("first_air_date")
                    out["genres"] = [g["name"] for g in d.get("genres") or [] if g.get("name")]
                    out["runtime"] = d.get("runtime") or 0
                    if d.get("poster_path"):
                        out["poster"] = f"https://image.tmdb.org/t/p/w342{d['poster_path']}"
                    pc = [c.get("name") for c in d.get("production_countries") or [] if c.get("name")]
                    out["country"] = {"United States of America": "United States", "United Kingdom of Great Britain and Northern Ireland": "United Kingdom"}.get(pc[0], pc[0]) if pc else ""
                if kind == "tv":
                    out["seasons"] = d.get("number_of_seasons") or 0
                    out["episodes"] = {str(x["season_number"]): x.get("episode_count") or 0
                                       for x in d.get("seasons") or [] if (x.get("season_number") or 0) > 0}
                    rts = [r for r in d.get("episode_run_time") or [] if r]
                    for e in (d.get("last_episode_to_air"), d.get("next_episode_to_air")):
                        if not rts and e and e.get("runtime"):
                            rts = [e["runtime"]]
                    if rts:
                        out["ep_runtime"] = sorted(rts)[len(rts) // 2]
    if re.fullmatch(r"tt\d+", imdb_id or ""):
        m = omdb({"i": imdb_id, "plot": "short"}) or {}
        ok = lambda v: v not in (None, "", "N/A")
        names = lambda v: [re.sub(r"\s*\(.*?\)", "", x).strip() for x in (v or "").split(",") if x.strip() and ok(v)]
        if m:
            if not out.get("plot") and ok(m.get("Plot")):
                out["plot"] = m["Plot"]
            if not out.get("cast"):
                out["cast"] = names(m.get("Actors"))
            if not out.get("crew"):
                out["crew"] = names(m.get("Director") if kind == "movie" else m.get("Writer"))[:3]
            if kind == "movie" and not out.get("writers") and ok(m.get("Writer")):
                out["writers"] = list(dict.fromkeys(names(m["Writer"])))[:4]
            if ok(m.get("Rated")) and m["Rated"] not in ("Not Rated", "Unrated", "Approved", "Passed"):
                out["rated"] = m["Rated"]
            if ok(m.get("Awards")):
                out["awards"] = m["Awards"]
            for r in m.get("Ratings") or []:
                if r.get("Source") == "Rotten Tomatoes" and ok(r.get("Value")):
                    out["rt"] = r["Value"]
            if ok(m.get("Metascore")):
                out["mc"] = m["Metascore"]
            if kind == "tv" and not out.get("seasons") and str(m.get("totalSeasons", "")).isdigit():
                out["seasons"] = int(m["totalSeasons"])
            if basics and ok(m.get("imdbRating")):
                out["imdbr"] = m["imdbRating"]
    return {k: v for k, v in out.items() if v}


# Every film in a collection (Bond, Fast & Furious…), for "seen 7 of 25". Kept in data/collections.json.
COLLECTIONS_JSON = os.path.join(DATA, "collections.json")


def collections(store, now):
    have = load_json(COLLECTIONS_JSON) or {}
    ids = {str(v["collection"]["id"]) for v in store.values() if isinstance(v.get("collection"), dict)}
    out, fetched = {}, 0
    for cid in sorted(ids):
        old = have.get(cid) or {}
        try:
            fresh = (now - datetime.date.fromisoformat(old.get("fetched", ""))).days < 30
        except ValueError:
            fresh = False
        if fresh or not TMDB_KEY:
            if old:
                out[cid] = old
            continue
        c = tmdb(f"/collection/{cid}") or {}
        fetched += 1
        time.sleep(0.05)
        parts = sorted((p for p in c.get("parts") or [] if p.get("id")), key=lambda p: p.get("release_date") or "9999")
        if not parts:
            if old:
                out[cid] = old
            continue
        out[cid] = {"name": c.get("name", ""), "fetched": now.isoformat(), "parts": [
            {"tmdb": str(p["id"]), "title": p.get("title", ""), "year": (p.get("release_date") or "")[:4],
             "poster": f"https://image.tmdb.org/t/p/w342{p['poster_path']}" if p.get("poster_path") else ""}
            for p in parts]}
    with open(COLLECTIONS_JSON, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=0, sort_keys=True)
        f.write("\n")
    return fetched


def details(limit=DETAILS_PER_RUN):
    """Fill data/details.json for every title in the log, To Watch, suggestions and lists that doesn't have it yet."""
    if not TMDB_KEY and not OMDB_KEY:
        sys.exit("Set TMDB_API_KEY (or OMDB_API_KEY) to look up plots, cast and trailers.")
    try:
        with open(DETAILS_JSON, encoding="utf-8") as f:
            store = json.load(f)
    except (FileNotFoundError, ValueError):
        store = {}
    for k, sim in (load_json(SIMILAR_JSON) or {}).items():        # put "More like this" back while working
        if k in store and "similar" not in store[k]:
            store[k]["similar"] = sim
    wanted = {}                                     # key -> (kind, imdb, tmdb)
    def want(kind, imdb_id="", tmdb_id=""):
        k = detail_key(imdb_id, kind, tmdb_id)
        if k and k not in wanted:
            wanted[k] = (kind, imdb_id.strip() if imdb_id else "", tmdb_id.strip() if tmdb_id else "")
    for r in read_csv(MOVIES_CSV, MOVIE_HEADER):
        want("movie", r[6])
    for r in read_csv(TV_CSV, TV_HEADER):
        want("tv", r[9])
    for r in read_csv(TOWATCH_CSV, TOWATCH_HEADER):
        want("tv" if r[1] == "TV" else "movie", r[5], r[6])
    for r in read_csv(SUGGEST_CSV, SUGGEST_HEADER):
        want("tv" if r[1] == "TV" else "movie", r[3], r[4])
    for r in read_csv(ARRIVALS_CSV, ARRIVALS_HEADER):
        want("tv" if r[1] == "TV" else "movie", r[3], r[4])
    for lst in (load_json(os.path.join(DATA, "lists.json")) or {}).get("lists") or []:
        for i in lst.get("items") or []:
            want("tv" if i.get("type") == "TV" else "movie", i.get("imdb", ""), i.get("tmdb", ""))

    now = today()
    def stale(entry):
        if entry.get("plot") or entry.get("cast"):
            return False
        try:
            return (now - datetime.date.fromisoformat(entry.get("fetched", ""))).days >= DETAILS_RETRY_DAYS
        except ValueError:
            return True
    todo = [k for k in wanted if k not in store or stale(store[k])]
    # Entries saved before the extra fields existed get them too, a batch per run (each uses one OMDb lookup).
    upgrade = [k for k in wanted if k in store and k not in todo and (store[k].get("v") or 1) < 2]
    todo += upgrade[:UPGRADES_PER_RUN if "--upgrade" in sys.argv else 0]
    # v2 → v3 needs only TMDB (backdrop, More like this), so these go quicker and use no OMDb lookups.
    patched = 0
    if "--upgrade" in sys.argv:
        for k in [k for k in wanted if k in store and store[k].get("v") in (2, 3)][:PATCHES_PER_RUN]:
            store[k] = patch_v3(store[k]); patched += 1
            time.sleep(0.03)
    added = missed = 0
    for k in todo[:limit]:
        kind, imdb_id, tmdb_id = wanted[k]
        info = fetch_details(kind, imdb_id, tmdb_id)
        info["fetched"] = now.isoformat()
        store[k] = info
        if info.get("plot") or info.get("cast"):
            added += 1
        else:
            missed += 1
        time.sleep(0.05)
    store = {k: store[k] for k in sorted(store) if k in wanted}      # drop titles no longer anywhere
    bo = box_office(store, now)
    sims = {k: v.pop("similar") for k, v in store.items() if "similar" in v}
    with open(DETAILS_JSON, "w", encoding="utf-8") as f:
        json.dump(store, f, ensure_ascii=False, indent=0, sort_keys=True)
        f.write("\n")
    with open(SIMILAR_JSON, "w", encoding="utf-8") as f:
        json.dump(sims, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
        f.write("\n")
    left = max(0, len(todo) - limit)
    cols = collections(store, now)
    print(f"Details: {added} added, {missed} not found, {left} left for next run, {len(store)} total"
          f" ({sum((v.get('v') or 1) < DETAILS_VERSION for v in store.values())} still to get the newer fields, {patched} given backdrops/More like this);"
          f" {cols} collections looked up; box office for {bo}.")
    try:
        print(f"Covers: {fill_posters()} missing ones looked up on TMDB.")
    except Exception as e:          # never let this stop the rest of the refresh
        print(f"Covers: skipped ({e})")


# Box office (budget and worldwide gross from TMDB, US & Canada gross from OMDb) for movies, kept in each details entry
# as "bo". Movies out in the last 6 months are refreshed weekly while the numbers still grow; older ones are fetched once.
BO_TMDB_PER_RUN, BO_OMDB_PER_RUN, BO_RECENT_DAYS, BO_REFRESH_DAYS = 250, 150, 183, 7


def box_office(store, now):
    def due(v, k):
        bo = v.get("bo")
        if not bo:
            return True
        if re.fullmatch(r"tt\d+", k) and not bo.get("o") and OMDB_KEY:      # US gross not checked yet
            return True
        try:
            rel = datetime.date.fromisoformat(bo.get("r", ""))
            at = datetime.date.fromisoformat(bo.get("at", ""))
        except ValueError:
            return False
        return (now - rel).days <= BO_RECENT_DAYS and (now - at).days >= BO_REFRESH_DAYS
    keys = [k for k, v in store.items() if str(v.get("tmdb", "")).startswith("movie/") and due(v, k)]
    # Movies you watched most recently first, then your To Watch list, then the rest; never-fetched before refreshes.
    rank = {}
    for r in sorted(read_csv(MOVIES_CSV, MOVIE_HEADER), key=lambda r: r[8] or "", reverse=True):
        rank.setdefault(r[6].strip(), len(rank))
    for r in read_csv(TOWATCH_CSV, TOWATCH_HEADER):
        if r[1] != "TV":
            rank.setdefault(r[5].strip() or f"tmdb:movie:{r[6]}", len(rank))
    keys.sort(key=lambda k: (bool(store[k].get("bo")), rank.get(k, len(rank))))
    done = omdb_used = 0
    for k in keys[:BO_TMDB_PER_RUN]:
        d = tmdb(f"/{store[k]['tmdb']}") or {}
        if not d:
            continue
        bo = {"at": now.isoformat(), "r": d.get("release_date") or ""}
        if d.get("budget"):
            bo["b"] = int(d["budget"])
        if d.get("revenue"):
            bo["w"] = int(d["revenue"])
        if re.fullmatch(r"tt\d+", k) and omdb_used < BO_OMDB_PER_RUN and OMDB_KEY:
            m = omdb({"i": k}) or {}
            omdb_used += 1
            if m:
                bo["o"] = 1
            us = re.sub(r"[^\d]", "", m.get("BoxOffice") or "")
            if us:
                bo["u"] = int(us)
            elif (store[k].get("bo") or {}).get("u"):
                bo["u"] = store[k]["bo"]["u"]
        elif (store[k].get("bo") or {}).get("u"):
            bo["u"] = store[k]["bo"]["u"]
        store[k]["bo"] = bo
        done += 1
        time.sleep(0.03)
    return done


# Details for Leaving soon titles (and ones arriving), kept apart in data/details-extra.json so the page only loads
# them when you open one. Titles that leave the list are dropped; ones already in details.json are skipped.
EXTRA_JSON = os.path.join(DATA, "details-extra.json")
EXTRA_PER_RUN = 400         # TMDB lookups per run
EXTRA_OMDB_PER_RUN = 250    # of those, how many also get IMDb / Rotten Tomatoes ratings from OMDb (1,000 a day in all)


COMING_MIN_AVG = 7.5         # same rule as the dashboard: people whose work you rate 7.5+ on average (2+ rated titles)


def coming_soon_titles():
    """[{k, id}] upcoming titles of people you rate highly (the dashboard's Lists → Coming soon)."""
    people_data = load_json(PEOPLE_JSON) or {}
    store = load_json(DETAILS_JSON) or {}
    ratings = {}
    for kind, path, header, idx, rcol in (("movie", MOVIES_CSV, MOVIE_HEADER, 6, 3), ("tv", TV_CSV, TV_HEADER, 9, 5)):
        for r in read_csv(path, header):
            try:
                rating = float(r[rcol])
            except ValueError:
                continue
            d = store.get(r[idx]) or {}
            for n in set((d.get("crew") or []) + (d.get("cast") or []) + (d.get("writers") or [])):
                ratings.setdefault(n, []).append(rating)
    today_iso = today().isoformat()
    out, seen = [], set()
    for name, p in people_data.items():
        rs = ratings.get(name) or []
        if len(rs) < 2 or sum(rs) / len(rs) < COMING_MIN_AVG:
            continue
        for c in p.get("soon") or []:
            if c.get("d") and c["d"] < today_iso:
                continue
            key = (c.get("k"), str(c.get("id")))
            if key[1] and key not in seen:
                seen.add(key)
                out.append({"k": "tv" if c.get("k") == "tv" else "movie", "id": key[1]})
    return out


def details_extra():
    if not TMDB_KEY:
        sys.exit("TMDB_API_KEY secret is not set.")
    lv = load_json(LEAVING_JSON) or {}
    main = load_json(DETAILS_JSON) or {}
    store = load_json(EXTRA_JSON) or {}
    wanted = {}
    plays = (load_json(os.path.join(DATA, "jellyfin-plays.json")) or {}).get("plays") or []   # Watched on Jellyfin, too
    for x in (lv.get("leaving") or []) + (lv.get("arriving") or []) + plays:
        kind = "tv" if x.get("type") == "TV" else "movie"
        k = detail_key(x.get("imdb", ""), kind, x.get("tmdb", ""))
        if k and k not in main and k not in wanted:
            wanted[k] = (kind, x.get("imdb", ""), x.get("tmdb", ""))
    # Lists → Coming soon: upcoming titles from people you rate highly (from data/people.json).
    soon_keys = []
    for x in coming_soon_titles():
        k = detail_key("", x["k"], x["id"])
        if k and k not in main and k not in wanted:
            wanted[k] = (x["k"], "", x["id"])
            soon_keys.append(k)
    # Lists → Franchises (every film in a series), Directors (their films) and Overview → Awards season: details for
    # the ones not in your log or lists, so they open with a plot, trailer and IMDb link too.
    more = [("movie", "", p.get("tmdb", "")) for c in (load_json(COLLECTIONS_JSON) or {}).values() for p in c.get("parts") or []]
    more += [("movie", f.get("imdb", ""), f.get("tmdb", "")) for f in (load_json(AWARDS_JSON) or {}).get("films") or []]
    more += [("tv" if c.get("k") == "tv" else "movie", "", str(c.get("id", ""))) for pp in (load_json(PEOPLE_JSON) or {}).values()
             if pp.get("dept") == "Directing" for c in pp.get("credits") or [] if c.get("k") == "movie"]
    more_keys, have_tmdb = set(), {str(v.get("tmdb", "")) for v in main.values() if v.get("tmdb")}
    for kind, iid, tid in more:
        k = detail_key(iid, kind, tid) if (iid or tid) else ""
        if k and k not in main and k not in wanted and f"{kind}/{tid}" not in have_tmdb:      # in your log already
            wanted[k] = (kind, iid, tid)
            more_keys.add(k)
    now = today()
    todo = [k for k in wanted if k not in store or (not store[k].get("plot") and store[k].get("fetched", "") < (now - datetime.timedelta(days=DETAILS_RETRY_DAYS)).isoformat())]
    # Ones fetched without IMDb ratings (OMDb's daily share ran out) get them on a later run.
    todo += [k for k in wanted if k in store and k not in todo and not store[k].get("o") and re.fullmatch(r"tt\d+", wanted[k][1] or "")]
    play_keys = {detail_key(x.get("imdb", ""), "tv" if x.get("type") == "TV" else "movie", x.get("tmdb", "")) for x in plays}
    todo = [k for k in todo if k in play_keys] + [k for k in todo if k not in play_keys]      # Jellyfin plays first
    todo += [k for k in play_keys if k in store and k not in todo and not store[k].get("poster")]
    # Coming soon: new ones first after Jellyfin; ones without a trailer (or IMDb page) yet are checked again weekly.
    week_ago = (now - datetime.timedelta(days=7)).isoformat()
    first = set(play_keys) | set(soon_keys) | more_keys      # what you'd open from your own pages before Leaving soon's long tail
    todo = [k for k in todo if k in play_keys] + [k for k in todo if k in soon_keys and k not in play_keys] \
        + [k for k in todo if k in more_keys and k not in play_keys and k not in soon_keys] + [k for k in todo if k not in first]
    todo += [k for k in soon_keys if k in store and k not in todo and (not store[k].get("trailer") or not store[k].get("imdb")) and store[k].get("fetched", "") < week_ago]
    added = with_omdb = 0
    for k in todo[:EXTRA_PER_RUN]:
        kind, imdb_id, tmdb_id = wanted[k]
        use_omdb = with_omdb < EXTRA_OMDB_PER_RUN and bool(OMDB_KEY)
        if k in store and not use_omdb:
            continue
        info = fetch_details(kind, imdb_id if use_omdb else "", tmdb_id, basics=True)
        if use_omdb and re.fullmatch(r"tt\d+", imdb_id or ""):
            with_omdb += 1
            info["o"] = 1
        info["fetched"] = now.isoformat()
        store[k] = info
        added += 1
        time.sleep(0.03)
    store = {k: store[k] for k in sorted(store) if k in wanted}
    dump_details(EXTRA_JSON, store, separators=(",", ":"))
    # Posters for the Watched on Jellyfin queue in a small file, so the page doesn't need all of the above for them.
    pp = {}
    for x in plays:
        k = detail_key(x.get("imdb", ""), "tv" if x.get("type") == "TV" else "movie", x.get("tmdb", ""))
        p = (main.get(k) or store.get(k) or {}).get("poster") if k else ""
        if p:
            pp[k] = p
    with open(PLAY_POSTERS_JSON, "w", encoding="utf-8") as f:
        json.dump(pp, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
        f.write("\n")
    print(f"Extra details (Jellyfin, Coming soon, Franchises, Directors, Awards, Leaving soon): {added} looked up ({with_omdb} with IMDb ratings), {max(0, len(todo) - EXTRA_PER_RUN)} left, {len(store)} kept.")


# ---------- New this week (titles newly showing up on your services) ----------
ARRIVALS_CSV = os.path.join(DATA, "new-arrivals.csv")
ARRIVALS_HEADER = ["Title", "Type", "Year", "IMDb ID", "TMDB ID", "Poster", "Services", "New On", "Watch Link",
                   "Runtime", "TMDB Rating", "Votes", "Popularity", "Week", "Jellyfin ID"]
SEEN_JSON = os.path.join(DATA, "arrivals-seen.json")
ARRIVAL_PAGES = 20          # 20 pages x 20 = the 400 most popular titles per service, movies and TV each
ARRIVAL_MAX = 80            # keep the 80 most popular new arrivals
ARRIVAL_MIN_VOTES = 20      # skip obscure filler
SEEN_FORGET_DAYS = 120      # a title gone from a service this long counts as new if it comes back


def provider_ids(mine):
    """TMDB watch-provider IDs for your services, e.g. {"Netflix": [8, 1796], ...} (ad tiers fold into one name)."""
    out = {}
    for kind in ("movie", "tv"):
        for p in (tmdb(f"/watch/providers/{kind}", watch_region=WATCH_REGION) or {}).get("results") or []:
            name = canon_service(p.get("provider_name", ""))
            if norm(name) in mine:
                out.setdefault(name, set()).add(p["provider_id"])
    return {k: sorted(v) for k, v in out.items()}


def new_arrivals(force=False):
    """Weekly: compare each service's catalogue with last week's snapshot; whatever appeared is 'new this week'.
    Streaming services don't publish what they added, so this works from TMDB/JustWatch's catalogue data:
    the first run only takes a snapshot, and after that each week lists what wasn't there before."""
    if not TMDB_KEY:
        sys.exit("TMDB_API_KEY secret is not set.")
    old = read_csv(ARRIVALS_CSV, ARRIVALS_HEADER)
    seen = load_json(SEEN_JSON)
    last = seen.get("_week", "")
    if last and not force:
        try:
            age = (today() - datetime.date.fromisoformat(last)).days
        except ValueError:
            age = 99
        if age < 7:
            print(f"New arrivals were checked {age} days ago; this runs weekly. (Use --new-arrivals --force to redo now.)")
            return
    settings = load_settings()
    mine = {norm(x) for x in settings.get("services", [])}
    providers = provider_ids(mine)
    if not providers:
        print("None of your services were found on TMDB; nothing to check.")
        return
    week = today().isoformat()
    key = lambda t: re.sub(r"[^a-z0-9]", "", re.sub(r"^the\s+", "", (t or "").casefold()))
    known_titles = {key(r[0]) for r in read_csv(MOVIES_CSV, MOVIE_HEADER)} | {key(r[0]) for r in read_csv(TV_CSV, TV_HEADER)} \
        | {key(r[0]) for r in read_csv(TOWATCH_CSV, TOWATCH_HEADER)}
    known_ids = {r[6] for r in read_csv(MOVIES_CSV, MOVIE_HEADER)} | {r[9] for r in read_csv(TV_CSV, TV_HEADER)} \
        | {r[5] for r in read_csv(TOWATCH_CSV, TOWATCH_HEADER)} | {r[6] for r in read_csv(TOWATCH_CSV, TOWATCH_HEADER)}
    dismissed = {str(x) for x in settings.get("dismissed", []) + settings.get("seen", [])}

    cands, newly = {}, {}
    for svc, ids in providers.items():
        prev = seen.get(svc) or {}
        baseline = not prev
        now_ids = set()
        for kind in ("movie", "tv"):
            for page in range(1, ARRIVAL_PAGES + 1):
                res = tmdb(f"/discover/{kind}", watch_region=WATCH_REGION, with_watch_providers="|".join(map(str, ids)),
                           with_watch_monetization_types="flatrate|free|ads", sort_by="popularity.desc", page=page,
                           include_adult="false") or {}
                for c in res.get("results") or []:
                    tid = f"{kind}:{c['id']}"
                    now_ids.add(tid)
                    cands[tid] = c
                    if not baseline and tid not in prev:
                        newly.setdefault(tid, []).append(svc)
                time.sleep(0.03)
                if page >= (res.get("total_pages") or 0):
                    break
        for tid in now_ids:
            prev[tid] = week                         # last seen on this service
        cutoff = (today() - datetime.timedelta(days=SEEN_FORGET_DAYS)).isoformat()
        seen[svc] = {t: d for t, d in prev.items() if d >= cutoff}
        print(f"{svc}: {len(now_ids)} titles checked" + (" (first snapshot; new arrivals start next week)" if baseline else
                                                       f", {sum(svc in v for v in newly.values())} new"))
    seen["_week"] = week
    with open(SEEN_JSON, "w", encoding="utf-8") as f:
        json.dump(seen, f, sort_keys=True, separators=(",", ":"))
        f.write("\n")

    picks = []
    for tid, svcs in newly.items():
        c = cands[tid]
        title = c.get("title") or c.get("name") or ""
        if (c.get("vote_count") or 0) < ARRIVAL_MIN_VOTES or key(title) in known_titles or str(c["id"]) in dismissed:
            continue
        picks.append((c.get("popularity") or 0, tid, svcs))
    picks.sort(reverse=True)
    rows, gen = [], {}
    for pop, tid, svcs in picks[:ARRIVAL_MAX]:
        kind, cid = tid.split(":")
        c = cands[tid]
        info = tmdb_details(kind, cid) or {}
        time.sleep(0.03)
        if info.get("imdb") and info["imdb"] in known_ids:
            continue
        on = [x for x in (info.get("streaming") or "").split("; ") if x and norm(x) in mine] or svcs
        date = c.get("release_date") or c.get("first_air_date") or ""
        rows.append([c.get("title") or c.get("name") or "", "TV" if kind == "tv" else "Movie", date[:4], info.get("imdb", ""), cid,
                     info.get("poster") or (f"https://image.tmdb.org/t/p/w342{c['poster_path']}" if c.get("poster_path") else ""),
                     "; ".join(on), "; ".join(sorted(set(svcs))), info.get("link", ""), info.get("runtime", ""),
                     f"{c.get('vote_average') or 0:.1f}", str(c.get("vote_count") or 0), f"{pop:.1f}", week, ""])
        gen[tid] = info.get("genres") or []
    # Jellyfin arrivals (from the Mac's weekly upload) are kept; streaming ones are replaced each week.
    rows += [r for r in old if r[7] == "Jellyfin"]
    write_csv(ARRIVALS_CSV, ARRIVALS_HEADER, rows)
    save_genres(gen)
    print(f"New this week: {len(rows)} titles on your services.")


def jellyfin_arrivals():
    """After the Mac uploads data/jellyfin.json: add what was added to the server this week to new-arrivals.csv,
    with posters and ratings from TMDB."""
    recent = load_json(JELLYFIN_JSON).get("recent") or []
    rows = [r for r in read_csv(ARRIVALS_CSV, ARRIVALS_HEADER) if r[7] != "Jellyfin"]
    old = {r[14]: r for r in read_csv(ARRIVALS_CSV, ARRIVALS_HEADER) if r[7] == "Jellyfin"}
    out = []
    for it in recent:
        jid = it.get("id", "")
        if jid in old:                                   # already looked up
            out.append(old[jid]); continue
        kind = "tv" if it.get("type") == "TV" else "movie"
        imdb_id = it.get("imdb") or ""
        info, cid = {}, it.get("tmdb") or ""
        if TMDB_KEY:
            k, cid = tmdb_find(it.get("title", ""), it.get("type", "Movie"), it.get("year") or None, imdb_id, cid)
            info = tmdb_details(k, cid) if cid else {}
            time.sleep(0.03)
        rating = votes = pop = ""
        if cid and TMDB_KEY:
            d = tmdb(f"/{kind}/{cid}") or {}
            rating, votes, pop = f"{d.get('vote_average') or 0:.1f}", str(d.get("vote_count") or 0), f"{d.get('popularity') or 0:.1f}"
        mine = {norm(x) for x in load_settings().get("services", [])}
        on = ["Jellyfin"] + [x for x in ((info or {}).get("streaming") or "").split("; ") if x and norm(x) in mine]
        out.append([it.get("title", ""), it.get("type", "Movie"), str(it.get("year") or ""), (info or {}).get("imdb") or imdb_id, cid or "",
                    (info or {}).get("poster", ""), "; ".join(on), "Jellyfin", (info or {}).get("link", ""), (info or {}).get("runtime", ""),
                    rating, votes, pop, (it.get("added") or "")[:10], jid])
    write_csv(ARRIVALS_CSV, ARRIVALS_HEADER, rows + out)
    print(f"Jellyfin: {len(out)} titles added to the server recently.")


# ---------- Jellyfin ----------
JELLYFIN_JSON = os.path.join(DATA, "jellyfin.json")
JELLYFIN_STALE_DAYS = 21   # the Mac syncs weekly; three missed weeks is worth an email


def load_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, ValueError):
        return {}


def jellyfin_news():
    """After the Mac uploads data/jellyfin.json: email anything on your To Watch list that's newly on Jellyfin."""
    now = load_json(JELLYFIN_JSON).get("items") or {}
    before = load_json(os.environ.get("PREV_JELLYFIN", "")).get("items") or {}
    if not before:
        print(f"First Jellyfin sync: {len(now)} of your titles are on the server. (No email the first time.)")
        return
    towatch = read_csv(TOWATCH_CSV, TOWATCH_HEADER)
    key = lambda r: r[5] if re.fullmatch(r"tt\d+", r[5]) else "t:" + re.sub(r"[^a-z0-9]", "", re.sub(r"^the\s+", "", r[0].lower())) + ":" + r[2]
    listed = {key(r): r for r in towatch}
    new = [(k, v) for k, v in now.items() if k not in before and k in listed]
    print(f"Jellyfin: {len(now)} of your titles on the server, {len(new)} newly added from your To Watch list.")
    if new and os.environ.get("NOTIFY_FILE"):
        lines = [f"Newly on **Jellyfin** from your To Watch list:", ""]
        for k, v in new:
            r = listed[k]
            lines.append(f"- **{r[0]}**{f' ({r[2]})' if r[2] else ''}{' · ★ Next up' if r[12] == 'Next up' else ''}")
        lines += ["", "Open the dashboard's To Watch tab to see them (they have a Jellyfin badge)."]
        with open(os.environ["NOTIFY_FILE"], "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")


# ---------- Backfill ----------
# ---------- In theaters ----------
# For To Watch movies: is it in US theaters, coming to theaters, or just out to rent/buy? From TMDB's US release
# dates (theatrical = type 3, or 2 for limited; digital = type 4). Saved to data/theaters.json for the dashboard.
THEATERS_JSON = os.path.join(DATA, "theaters.json")
THEATER_RUN_DAYS = 120      # a theatrical release counts as "in theaters" this long, unless it's out digitally sooner
DIGITAL_NEW_DAYS = 45       # "out to rent or buy" is shown this long after the digital release


def us_release_dates(tid):
    """(theatrical, digital) US dates: the wide release (or limited, if that's all there is) and the digital one."""
    d = tmdb(f"/movie/{tid}/release_dates") or {}
    days = {2: [], 3: [], 4: []}
    for c in d.get("results") or []:
        if c.get("iso_3166_1") == "US":
            for r in c.get("release_dates") or []:
                day = (r.get("release_date") or "")[:10]
                if r.get("type") in days and re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
                    days[r["type"]].append(day)
    th = min(days[3]) if days[3] else (min(days[2]) if days[2] else "")
    return th, min(days[4]) if days[4] else ""


def theater_status(th, dg, now):
    """'soon', 'now', 'digital' or '' from the theatrical and digital dates."""
    d = lambda x: datetime.date.fromisoformat(x) if x else None
    t, g = d(th), d(dg)
    if t and t > now:
        return "soon"
    if t and (now - t).days <= THEATER_RUN_DAYS and not (g and g <= now):
        return "now"
    recent = t and (now - t).days <= 365       # an old film's new 4K/digital release isn't news
    if recent and g and g <= now and (now - g).days <= DIGITAL_NEW_DAYS:
        return "digital"
    if recent and g and g > now:
        return "now"             # still waiting for the digital release
    return ""


def tv_premiere(r, old, out, now, only_missing):
    """For a To Watch show: when it (or its next season) premieres, for the To Watch calendar. Returns 1 if looked up."""
    tid = r[6].strip()
    key = r[5].strip() if re.fullmatch(r"tt\d+", r[5].strip()) else (f"tmdb:{tid}" if tid else "")
    if not key:
        return 0
    if only_missing and key in old:
        out[key] = old[key]
        return 0
    if not tid and key.startswith("tt"):
        hit = tmdb(f"/find/{key}", external_source="imdb_id") or {}
        tid = str(hit["tv_results"][0]["id"]) if hit.get("tv_results") else ""
    d = tmdb(f"/tv/{tid}") if tid else None
    time.sleep(0.05)
    if not d:
        return 1
    first, nxt = d.get("first_air_date") or "", d.get("next_episode_to_air") or {}
    if first and first > now.isoformat():
        out[key] = {"title": r[0], "date": first, "season": 1, "what": "premiere"}
    elif nxt.get("episode_number") == 1 and (nxt.get("air_date") or "") >= now.isoformat():
        out[key] = {"title": r[0], "date": nxt["air_date"], "season": nxt.get("season_number") or 0, "what": "season"}
    return 1


def theaters(only_missing=False):
    if not TMDB_KEY:
        sys.exit("TMDB_API_KEY secret is not set.")
    prev = load_json(THEATERS_JSON) or {}
    old, old_tv = prev.get("movies") or {}, prev.get("shows") or {}
    now, out, out_tv, looked = today(), {}, {}, 0
    for r in read_csv(TOWATCH_CSV, TOWATCH_HEADER):
        if r[1] == "TV" and r[0]:
            looked += tv_premiere(r, old_tv, out_tv, now, only_missing)
            continue
        if r[1] != "Movie" or not r[0]:
            continue
        tid = r[6].strip()
        key = r[5].strip() if re.fullmatch(r"tt\d+", r[5].strip()) else (f"tmdb:{tid}" if tid else "")
        if not key:
            continue
        if only_missing and key in old:
            out[key] = old[key]
            continue
        if not tid and key.startswith("tt"):
            hit = tmdb(f"/find/{key}", external_source="imdb_id") or {}
            tid = str(hit["movie_results"][0]["id"]) if hit.get("movie_results") else ""
        if not tid:
            continue
        th, dg = us_release_dates(tid)
        looked += 1
        time.sleep(0.05)
        st = theater_status(th, dg, now)
        out[key] = {"title": r[0], "status": st, "theatrical": th, "digital": dg}
    with open(THEATERS_JSON, "w", encoding="utf-8") as f:
        json.dump({"checked": now.isoformat(), "movies": out, "shows": out_tv}, f, indent=1, ensure_ascii=False, sort_keys=True)
        f.write("\n")
    n = lambda k: sum(v["status"] == k for v in out.values())
    print(f"Theaters: {n('now')} in theaters, {n('soon')} coming, {n('digital')} just out to rent/buy ({looked} looked up).")


# ---------- Leaving soon / arriving soon ----------
# Services don't tell TMDB when titles leave, so this uses the Streaming Availability API (free BASIC key on RapidAPI:
# 1,000 requests a month, hard limit; a full check is ~75 requests, every 5 days ≈ 450 a month). Saved to data/leaving.json: what's leaving your services in the next
# LEAVING_DAYS days, plus what's arriving (used by the To Watch calendar). Without the key it does nothing.
LEAVING_JSON = os.path.join(DATA, "leaving.json")
SA_KEY = os.environ.get("STREAMING_AVAILABILITY_KEY", "").strip()
SA_HOST = "streaming-availability.p.rapidapi.com"
LEAVING_DAYS = 30          # the API allows at most 31 days ahead
LEAVING_MAX_PAGES = 8       # per service and change type (25 titles a page)
SA_BUDGET = 80              # requests per check (a full check of your services is ~75)
LEAVING_EVERY_DAYS = 5      # check every 5 days (dates are known 30 days ahead), not on every run
SA_MONTH_CAP = 900          # safety cap per calendar month; the plan itself allows 1,000 (it resets on your subscription date)
SA_BLOCK_DAYS = 3           # when the API says the quota is used up, wait this long before trying again
SA_STALE_DAYS = 7           # mention it in the health check once Leaving soon is older than this
SA_SEED_USAGE = {"2026-12": 1000}   # December's quota was used up before the counter existed; don't try again before it resets


class SaQuota(Exception):
    """The API refused because the plan's quota (or rate limit) is used up."""
SA_OPTION_TYPES = {"subscription", "free"}


def sa(path, **params):
    url = f"https://{SA_HOST}{path}?" + urllib.parse.urlencode({k: v for k, v in params.items() if v not in (None, "")})
    req = urllib.request.Request(url, headers={"X-RapidAPI-Key": SA_KEY, "X-RapidAPI-Host": SA_HOST, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        if e.code == 429:
            raise SaQuota("HTTP 429: quota or rate limit used up") from e
        if e.code == 403:
            try:
                body = e.read().decode("utf-8", "replace")
            except Exception:
                body = ""
            if re.search(r"quota|exceeded|limit|upgrade", body, re.I):
                raise SaQuota(f"HTTP 403: {body[:160]}") from e
            raise urllib.error.HTTPError(e.url, e.code, body[:200] or e.reason, e.headers, None) from e
        raise


def sa_save_state(prev, **changes):
    """Write leaving.json's bookkeeping (usage, blocked-until) without touching the titles."""
    prev.update(changes)
    with open(LEAVING_JSON, "w", encoding="utf-8") as f:
        json.dump(prev, f, indent=1, ensure_ascii=False)
        f.write("\n")


def sa_usage(prev):
    """This calendar month's request count, starting from the seed for months before the counter existed."""
    usage = dict(SA_SEED_USAGE)
    for k, v in (prev.get("usage") or {}).items():
        usage[k] = max(int(v or 0), usage.get(k, 0))
    return usage


def sa_catalogs(mine):
    """{service id: your name for it} for the services you have, e.g. {"netflix": "Netflix", "hbo": "HBO Max"}."""
    country = sa(f"/countries/{WATCH_REGION.lower()}") or {}
    svcs = country.get("services") or []
    if isinstance(svcs, dict):
        svcs = list(svcs.values())
    out = {}
    for sv in svcs:
        name = canon_service(sv.get("name") or "")
        if norm(name) in mine and sv.get("id"):
            out[sv["id"]] = name
    return out


def sa_poster(show):
    vp = ((show.get("imageSet") or {}).get("verticalPoster") or {})
    return vp.get("w240") or vp.get("w360") or vp.get("w160") or ""


def split_leaving_posters(prev):
    """Older leaving.json files still carry the long poster links: move them to their own file (the page loads it later)."""
    rows = prev.get("leaving") or []
    if not any(x.get("poster") for x in rows):
        return
    posters = [x.pop("poster", "") for x in rows]
    with open(LEAVING_POSTERS_JSON, "w", encoding="utf-8") as f:
        json.dump({"checked": prev.get("checked", ""), "posters": posters}, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    with open(LEAVING_JSON, "w", encoding="utf-8") as f:
        json.dump(prev, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(f"Leaving soon: moved {sum(map(bool, posters))} poster links to {os.path.basename(LEAVING_POSTERS_JSON)}.")


def leaving():
    if not SA_KEY:
        print("STREAMING_AVAILABILITY_KEY isn't set; skipping Leaving soon. (Free key: rapidapi.com → Streaming Availability.)")
        return
    # Keep the API usage low: every few days, and never past the monthly cap (each request is counted in leaving.json).
    prev = load_json(LEAVING_JSON) or {}
    month = today().strftime("%Y-%m")
    usage = sa_usage(prev)
    month_used = usage.get(month, 0)
    try:
        age = (today() - datetime.date.fromisoformat(prev.get("checked", ""))).days
    except ValueError:
        age = 999
    blocked = prev.get("blocked_until", "")
    if blocked and blocked > today().isoformat() and "--force" not in sys.argv:
        print(f"Leaving soon: the API said the quota is used up; trying again on {blocked}. (Last checked {prev.get('checked') or 'never'}.)")
        return
    if "--force" not in sys.argv and age < LEAVING_EVERY_DAYS:
        split_leaving_posters(prev)
        print(f"Leaving soon: checked {age} day(s) ago; next check in {LEAVING_EVERY_DAYS - age} day(s). ({month_used} API requests this month.)")
        return
    if month_used + SA_BUDGET > SA_MONTH_CAP:
        print(f"Leaving soon: {month_used} API requests used this month (cap {SA_MONTH_CAP}); waiting for next month. (Last checked {prev.get('checked') or 'never'}.)")
        return
    keep_usage = {k: v for k, v in usage.items() if k >= (today() - datetime.timedelta(days=62)).strftime("%Y-%m")}

    def quota_hit(e, used):
        keep_usage[month] = month_used + used        # the plan resets on the subscription date, not the 1st: just retry in a few days
        until = (today() + datetime.timedelta(days=SA_BLOCK_DAYS)).isoformat()
        sa_save_state(prev, usage=keep_usage, blocked_until=until)
        print(f"Leaving soon: the Streaming Availability API says the quota is used up ({e}). Stopped; trying again on {until}. "
              f"(Last checked {prev.get('checked') or 'never'}.)")
    settings = load_settings()
    mine = {norm(x) for x in settings.get("services", [])}
    try:
        cats = sa_catalogs(mine)
    except SaQuota as e:
        quota_hit(e, 1)
        return
    except Exception as e:
        keep_usage[month] = month_used + 1
        sa_save_state(prev, usage=keep_usage)
        sys.exit(f"Streaming Availability API didn't answer: {e}")
    if not cats:
        print("None of your services are covered by the Streaming Availability API.")
        return
    now = datetime.datetime.now(datetime.timezone.utc)
    start, end = int(now.timestamp()), int((now + datetime.timedelta(days=LEAVING_DAYS)).timestamp())
    # One service at a time: the API refuses the whole request if any service in it doesn't support the change type
    # (dates aren't tracked for every service), so asking for them together could return nothing at all.
    out, used, notes, stop = {"leaving": [], "arriving": []}, 1, [], None
    for change, bucket in (("expiring", "leaving"), ("upcoming", "arriving")):
        if stop:
            break
        seen = set()
        for cat, svc_name in cats.items():
            if stop:
                break
            cursor = ""
            for _ in range(LEAVING_MAX_PAGES):
                if used >= SA_BUDGET:
                    notes.append(f"stopped at {SA_BUDGET} requests (daily budget)")
                    break
                try:
                    res = sa("/changes", country=WATCH_REGION.lower(), change_type=change, item_type="show",
                             catalogs=cat, **{"from": start}, to=end, order_direction="asc",
                             include_unknown_dates="false", cursor=cursor)
                except SaQuota as e:
                    used += 1
                    stop = e
                    break
                except urllib.error.HTTPError as e:
                    used += 1
                    msg = ""
                    try:
                        msg = e.read().decode("utf-8", "replace")[:200]
                    except Exception:
                        pass
                    notes.append(f"{change} {cat}: HTTP {e.code} {msg}".strip())
                    break
                except Exception as e:
                    notes.append(f"{change} {cat}: {e}")
                    break
                used += 1
                shows = res.get("shows") or {}
                for c in res.get("changes") or []:
                    if c.get("streamingOptionType") not in SA_OPTION_TYPES:
                        continue
                    show = shows.get(c.get("showId")) or {}
                    svc = cats.get((c.get("service") or {}).get("id")) or svc_name
                    ts = c.get("timestamp")
                    if not show or not ts:
                        continue
                    kind, _, tid = (show.get("tmdbId") or "").partition("/")
                    typ = "TV" if (show.get("showType") == "series" or kind == "tv") else "Movie"
                    k = (show.get("imdbId") or f"tmdb:{tid}", svc)
                    if k in seen:
                        continue
                    seen.add(k)
                    out[bucket].append({
                        "title": show.get("title") or "", "type": typ, "year": str(show.get("releaseYear") or show.get("firstAirYear") or ""),
                        "imdb": show.get("imdbId") or "", "tmdb": tid, "poster": sa_poster(show), "service": svc,
                        "date": datetime.datetime.fromtimestamp(ts, TZ).date().isoformat(), "link": c.get("link") or "",
                        "rating": show.get("rating") or 0,
                    })
                if not res.get("hasMore") or not res.get("nextCursor"):
                    break
                cursor = res["nextCursor"]
                time.sleep(0.3)
            time.sleep(0.2)
    if stop:
        # A half-finished check would make Leaving soon look emptier than it is: keep the last full list.
        quota_hit(stop, used)
        return
    for b in out.values():
        b.sort(key=lambda x: (x["date"], x["title"].casefold()))
    # The services' poster links are long signed URLs: they go in their own file, which the page loads after it's up.
    posters = [x.pop("poster", "") for x in out["leaving"]]
    with open(LEAVING_POSTERS_JSON, "w", encoding="utf-8") as f:
        json.dump({"checked": today().isoformat(), "posters": posters}, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    with open(LEAVING_JSON, "w", encoding="utf-8") as f:
        keep_usage[month] = month_used + used
        json.dump({"checked": today().isoformat(), "days": LEAVING_DAYS, "services": sorted(set(cats.values())), "requests": used, "usage": keep_usage,
                   "notes": list(dict.fromkeys(notes)), **out},
                  f, indent=1, ensure_ascii=False)
        f.write("\n")
    print(f"Leaving soon: {len(out['leaving'])} titles; arriving: {len(out['arriving'])} ({used} API requests; {month_used + used} this month).")
    for n in notes:
        print("  " + n)


# ---------- Phone notifications (Web Push) ----------
# The installed app can get notifications: a week before a To Watch title leaves one of your services, and when a new
# season you're waiting for comes out. Needs the VAPID_PRIVATE_KEY secret (made once on the Mac; see the README).
# Subscriptions (one per device) are in data/push-subs.json; what's been sent in data/push-sent.json.
PUSH_SUBS_JSON = os.path.join(DATA, "push-subs.json")
PUSH_SENT_JSON = os.path.join(DATA, "push-sent.json")
PUSH_KEY_JSON = os.path.join(DATA, "push-key.json")
PUSH_MAX_PER_RUN = 4


def b64u(b):
    import base64
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def unb64u(s):
    import base64
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def vapid_key():
    """The private key from the VAPID_PRIVATE_KEY secret, or None."""
    pem = os.environ.get("VAPID_PRIVATE_KEY", "").strip()
    if not pem:
        return None
    from cryptography.hazmat.primitives.serialization import load_pem_private_key
    if "BEGIN" not in pem:                       # pasted without the header lines
        pem = "-----BEGIN PRIVATE KEY-----\n" + pem + "\n-----END PRIVATE KEY-----"
    return load_pem_private_key(pem.encode(), password=None)


def vapid_public(key):
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
    return b64u(key.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint))


def push_setup():
    """Publish the public half of the key so the page can subscribe (data/push-key.json)."""
    key = vapid_key()
    if not key:
        print("VAPID_PRIVATE_KEY isn't set; phone notifications are off.")
        return None
    pub = vapid_public(key)
    if (load_json(PUSH_KEY_JSON) or {}).get("key") != pub:
        with open(PUSH_KEY_JSON, "w", encoding="utf-8") as f:
            json.dump({"key": pub}, f)
            f.write("\n")
        print("Saved the notifications key for the page.")
    return key


def push_encrypt(sub, payload):
    """RFC 8291 (aes128gcm) encryption of the payload for one subscription. Returns the request body."""
    import hmac, hashlib
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
    ua_pub = unb64u(sub["keys"]["p256dh"])
    auth = unb64u(sub["keys"]["auth"])
    ua_key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_pub)
    as_key = ec.generate_private_key(ec.SECP256R1())
    as_pub = as_key.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
    shared = as_key.exchange(ec.ECDH(), ua_key)
    salt = os.urandom(16)
    hm = lambda k, m: hmac.new(k, m, hashlib.sha256).digest()
    prk_key = hm(auth, shared)
    ikm = hm(prk_key, b"WebPush: info\x00" + ua_pub + as_pub + b"\x01")
    prk = hm(salt, ikm)
    cek = hm(prk, b"Content-Encoding: aes128gcm\x00\x01")[:16]
    nonce = hm(prk, b"Content-Encoding: nonce\x00\x01")[:12]
    body = AESGCM(cek).encrypt(nonce, payload + b"\x02", None)
    return salt + (4096).to_bytes(4, "big") + bytes([len(as_pub)]) + as_pub + body


def vapid_header(key, endpoint):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
    u = urllib.parse.urlparse(endpoint)
    owner = (os.environ.get("GITHUB_REPOSITORY", "") or "watchlog/x").split("/")[0]
    claims = {"aud": f"{u.scheme}://{u.netloc}", "exp": int(time.time()) + 12 * 3600, "sub": f"https://{owner}.github.io/"}
    head = b64u(json.dumps({"typ": "JWT", "alg": "ES256"}, separators=(",", ":")).encode())
    body = b64u(json.dumps(claims, separators=(",", ":")).encode())
    r, s_ = decode_dss_signature(key.sign(f"{head}.{body}".encode(), ec.ECDSA(hashes.SHA256())))
    sig = b64u(r.to_bytes(32, "big") + s_.to_bytes(32, "big"))
    return f"vapid t={head}.{body}.{sig}, k={vapid_public(key)}"


def push_send(key, sub, note):
    """Send one notification. Returns "ok", "gone" (the device unsubscribed) or an error."""
    data = push_encrypt(sub, json.dumps(note).encode())
    req = urllib.request.Request(sub["endpoint"], data=data, method="POST", headers={
        "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", "TTL": "86400", "Urgency": "normal",
        "Authorization": vapid_header(key, sub["endpoint"])})
    try:
        with urllib.request.urlopen(req, timeout=20):
            return "ok"
    except urllib.error.HTTPError as e:
        return "gone" if e.code in (404, 410) else f"HTTP {e.code}"
    except Exception as e:
        return str(e)


def save_push(form):
    """A device turned notifications on (or off)."""
    subs = (load_json(PUSH_SUBS_JSON) or {}).get("subs") or []
    if form.get("Remove", "").strip():
        ep = form["Remove"].strip()
        subs = [x for x in subs if x.get("endpoint") != ep]
        msg = "✅ Notifications turned off on that device."
    else:
        try:
            sub = json.loads(form.get("Subscription") or "")
            ep, keys = sub["endpoint"], sub["keys"]
            assert ep.startswith("https://") and keys.get("p256dh") and keys.get("auth")
        except (ValueError, KeyError, TypeError, AssertionError):
            raise Problem("That notification subscription didn't look right. Try turning notifications on again.")
        subs = [x for x in subs if x.get("endpoint") != ep]
        subs.append({"endpoint": ep, "keys": {"p256dh": keys["p256dh"], "auth": keys["auth"]},
                     "device": (form.get("Device") or "")[:60], "added": today().isoformat()})
        msg = "✅ Notifications are on for this device."
        try:
            key = vapid_key()
            if key:
                r = push_send(key, subs[-1], {"title": "WatchLog", "body": "Notifications are on. You'll hear about titles leaving and new seasons.", "url": "./", "tag": "welcome"})
                if r != "ok":
                    msg += f" (The test notification didn't go through: {r}.)"
            else:
                msg += " They start once the VAPID_PRIVATE_KEY secret is set."
        except Exception as e:          # saving the device matters more than the test notification
            msg += f" (Couldn't send a test notification: {e}.)"
    with open(PUSH_SUBS_JSON, "w", encoding="utf-8") as f:
        json.dump({"subs": subs}, f, indent=1)
        f.write("\n")
    return msg


def notify():
    """Daily: send what's new to every subscribed device, each thing once."""
    key = push_setup()
    subs = (load_json(PUSH_SUBS_JSON) or {}).get("subs") or []
    if not key or not subs:
        print("Notifications: nothing to do (no key or no devices).")
        return
    sent = load_json(PUSH_SENT_JSON) or {}
    now = today()
    sent = {k: v for k, v in sent.items() if v >= (now - datetime.timedelta(days=90)).isoformat()}
    settings = load_settings()
    mine = {norm(x) for x in settings.get("services", [])} | {"jellyfin"}
    notes = []
    # 1. To Watch titles leaving one of your services within a week (unless they're on another of yours too).
    lv = load_json(LEAVING_JSON) or {}
    tw = read_csv(TOWATCH_CSV, TOWATCH_HEADER)
    def on_list(x):
        for r in tw:
            if (x.get("imdb") and r[5] == x["imdb"]) or (x.get("tmdb") and r[6] == x["tmdb"]) or (norm(r[0]) == norm(x["title"]) and (not x.get("year") or not r[2] or r[2] == x["year"])):
                return r
        return None
    for x in lv.get("leaving") or []:
        try:
            days = (datetime.date.fromisoformat(x["date"]) - now).days
        except (KeyError, ValueError):
            continue
        r = on_list(x) if 0 <= days <= 7 else None
        if not r:
            continue
        others = [s_ for s_ in (r[8].split("; ") if len(r) > 8 else []) if s_ and norm(s_) in mine and s_ != x["service"]]
        if others:
            continue
        k = f"leave:{x.get('imdb') or x.get('tmdb') or x['title']}:{x['service']}:{x['date']}"
        if k in sent:
            continue
        when = "today" if days == 0 else "tomorrow" if days == 1 else datetime.date.fromisoformat(x["date"]).strftime("%a %b %-d")
        notes.append((k, {"title": "Leaving soon", "body": f"{x['title']} leaves {x['service']} {when}. It's on your To Watch list.", "url": "./#view=leaving", "tag": k[:60]}))
    # 2. New seasons that came out in the last few days.
    ns = (load_json(SEASONS_JSON) or {}).get("shows") or {}
    for e in ns.values():
        if e.get("status") != "out":
            continue
        try:
            if (now - datetime.date.fromisoformat(e.get("date") or e.get("since") or "")).days > 3:
                continue
        except ValueError:
            continue
        k = f"season:{e.get('tmdb') or e.get('show')}:{e.get('season')}"
        if k in sent:
            continue
        notes.append((k, {"title": "New season out", "body": f"{e.get('show')} season {e.get('season')} is out.", "url": "./#view=tv", "tag": k[:60]}))
    if not notes:
        print("Notifications: nothing new.")
        return
    if len(notes) > PUSH_MAX_PER_RUN:          # don't flood the phone: the rest go in one summary
        extra = notes[PUSH_MAX_PER_RUN - 1:]
        notes = notes[:PUSH_MAX_PER_RUN - 1] + [("|".join(k for k, _ in extra), {"title": "WatchLog", "body": f"{len(extra)} more: " + "; ".join(n["body"].split(" leaves ")[0].split(" season ")[0] for _, n in extra[:6]) + ("…" if len(extra) > 6 else ""), "url": "./#view=leaving", "tag": "more"})]
    keep, delivered = [], 0
    for sub in subs:
        gone = False
        for _, note in notes:
            r = push_send(key, sub, note)
            if r == "gone":
                gone = True
                break
            if r == "ok":
                delivered += 1
            else:
                print(f"Notification to {sub.get('device') or 'a device'} failed: {r}", file=sys.stderr)
        if not gone:
            keep.append(sub)
    for k, _ in notes:
        for part in k.split("|"):
            sent[part] = now.isoformat()
    with open(PUSH_SENT_JSON, "w", encoding="utf-8") as f:
        json.dump(sent, f, indent=1, sort_keys=True)
        f.write("\n")
    if len(keep) != len(subs):
        with open(PUSH_SUBS_JSON, "w", encoding="utf-8") as f:
            json.dump({"subs": keep}, f, indent=1)
            f.write("\n")
    print(f"Notifications: {len(notes)} sent to {len(keep)} device(s) ({delivered} delivered); {len(subs) - len(keep)} removed.")


# ---------- New seasons ----------
# Once a day: for each show you've logged (and haven't dropped), ask TMDB whether a season after the last one you
# logged is coming (announced or dated), and say when it comes out. Saved to data/new-seasons.json for the dashboard; emails only when something changes.
SEASONS_JSON = os.path.join(DATA, "new-seasons.json")


def show_groups():
    """{key: rows} for every logged show, keyed by IMDb ID (or the name when there's no ID)."""
    groups = {}
    for r in read_csv(TV_CSV, TV_HEADER):
        if not r[0]:
            continue
        key = r[9].strip() if re.fullmatch(r"tt\d+", r[9].strip()) else "name:" + norm(r[0])
        groups.setdefault(key, []).append(r)
    return groups


def new_seasons():
    if not TMDB_KEY:
        sys.exit("TMDB_API_KEY secret is not set.")
    old = load_json(SEASONS_JSON) or {}
    old_shows = old.get("shows") or {}
    details_ = load_json(DETAILS_JSON) or {}
    shows, news = {}, []
    for key, rows in show_groups().items():
        rows.sort(key=lambda r: (int(r[1]) if r[1].isdigit() else 0, r[2]))
        latest = rows[-1]
        if latest[4] == "Dropped":                      # you gave up on it: no alerts
            continue
        logged = max(int(r[1]) for r in rows if r[1].isdigit()) if any(r[1].isdigit() for r in rows) else 0
        imdb_id = key if key.startswith("tt") else ""
        tid = ""
        tm = (details_.get(imdb_id) or {}).get("tmdb", "") if imdb_id else ""
        if tm.startswith("tv/"):
            tid = tm[3:]
        if not tid:
            year = (re.match(r"\d{4}", latest[8] or "") or [None])[0]
            kind, tid = tmdb_find(latest[0], "TV", year, imdb_id)
            if kind != "tv":
                tid = None
        if not tid:
            continue
        d = tmdb(f"/tv/{tid}") or {}
        time.sleep(0.05)
        if not d:
            continue
        # Only seasons still to come count: one that's already out when it's first seen (a show you're catching
        # up on, or one that ended) is never an alert. A season seen coming that then premieres shows as "out"
        # (and emails you) until you start it, hide it, or 60 days pass.
        nxt = d.get("next_episode_to_air") or {}
        def air_of(s):
            a = s.get("air_date") or ""
            if not a and nxt.get("season_number") == s.get("season_number"):
                a = nxt.get("air_date") or ""
            try:
                return a, bool(a) and datetime.date.fromisoformat(a) <= today()
            except ValueError:
                return "", False
        later = [s for s in d.get("seasons") or [] if (s.get("season_number") or 0) > logged]
        before = old_shows.get(key) or {}
        watched_for = next((s for s in later if before.get("upcoming") and s["season_number"] == before.get("season")), None)
        future = [s for s in later if not air_of(s)[1]]
        if watched_for and air_of(watched_for)[1]:
            s, (air, _) = watched_for, air_of(watched_for)
            status = "out"
        elif future:
            s = min(future, key=lambda s: s["season_number"])
            air = air_of(s)[0]
            status = "dated" if air else "announced"
            if status == "announced" and d.get("status") in ("Ended", "Canceled"):
                continue                                # a placeholder season for a show that's over
        else:
            continue
        n = s["season_number"]
        same = before.get("season") == n and before.get("status") == status and before.get("date") == air
        entry = {
            "show": latest[0], "imdb": imdb_id, "tmdb": tid, "logged": logged, "season": n, "upcoming": True,
            "newer": len(future), "date": air, "status": status,
            "poster": f"https://image.tmdb.org/t/p/w342{d['poster_path']}" if d.get("poster_path") else (latest[10] if latest[10].startswith("http") else ""),
            "since": before.get("since") if same and before.get("since") else today().isoformat(),
        }
        if status == "out":
            try:
                if (today() - datetime.date.fromisoformat(entry["since"])).days > 60:
                    continue
            except ValueError:
                pass
        if not same:
            if status == "out":
                news.append(f"- **{entry['show']}** season {n} is out" + (f" (premiered {fmt_day(air)})" if air else ""))
            elif status == "dated":
                news.append(f"- **{entry['show']}** season {n} premieres {fmt_day(air)}")
            elif before.get("season") != n:
                news.append(f"- **{entry['show']}** season {n} has been announced (no date yet)")
        shows[key] = entry
    with open(SEASONS_JSON, "w", encoding="utf-8") as f:
        json.dump({"checked": today().isoformat(), "shows": shows}, f, indent=1, ensure_ascii=False, sort_keys=True)
        f.write("\n")
    text = f"### New seasons: {sum(e['status'] == 'out' for e in shows.values())} out, " \
           f"{sum(e['status'] != 'out' for e in shows.values())} coming" + ("\n\n" + "\n".join(news) if news else "")
    print(text)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(text + "\n")
    if news and old and os.environ.get("SEASONS_NOTIFY_FILE"):   # the very first check just takes stock: no email
        with open(os.environ["SEASONS_NOTIFY_FILE"], "w", encoding="utf-8") as f:
            f.write("New seasons of shows you watch:\n\n" + "\n".join(news) + "\n\nSee the TV tab on your dashboard.\n")


def fmt_day(iso):
    try:
        d = datetime.date.fromisoformat(iso)
    except ValueError:
        return iso
    return f"{d:%b} {d.day}, {d.year}"


# ---------- Likes and Four Favorites ----------
# data/likes.json: titles you've ❤️'d and up to four favorites. The dashboard sends both lists whole each time;
# "Rev" keeps an older save from overwriting a newer one.
LIKES_JSON = os.path.join(DATA, "likes.json")


def save_likes(form):
    old = load_json(LIKES_JSON) or {}
    try:
        rev = int(form.get("Rev", "") or 0)
    except ValueError:
        rev = 0
    if rev and rev < int(old.get("rev") or 0):
        return "↩︎ Skipped an older save of your likes (a newer one is already saved)."
    try:
        liked = json.loads(form.get("Liked", "") or "[]")
        favs = json.loads(form.get("Favorites", "") or "[]")
        assert isinstance(liked, list) and isinstance(favs, list)
    except (ValueError, AssertionError):
        raise Problem("Your likes didn't come through properly. Try again from the dashboard.")
    clean = []
    for x in liked[:2000]:
        if isinstance(x, dict) and str(x.get("k", "")).strip():
            clean.append({k: " ".join(str(x[k]).split())[:200] for k in ("k", "t", "y", "ty") if x.get(k)})
    keys = {x["k"] for x in clean}
    favs = [str(f) for f in favs if isinstance(f, str)][:4]
    with open(LIKES_JSON, "w", encoding="utf-8") as f:
        json.dump({"rev": rev, "liked": clean, "favorites": favs}, f, indent=1, ensure_ascii=False)
        f.write("\n")
    return f"❤️ Saved: {len(clean)} liked title{'s' if len(clean) != 1 else ''}, {len(favs)} favorite{'s' if len(favs) != 1 else ''}."


# ---------- People (filmographies for the directors, writers and actors you watch most) ----------
# data/people.json: for each person you've seen enough of, their films (and shows) from TMDB, so the dashboard
# can say "you've seen 14 of 32". Loaded by the page only when you open someone.
PEOPLE_JSON = os.path.join(DATA, "people.json")
PEOPLE_PER_RUN = 60
PEOPLE_V = 2                 # 2 = also ratings ("r") and what's coming next ("soon")
PEOPLE_MIN = {"Directing": 2, "Writing": 2, "Acting": 3}
SKIP_GENRES = {99, 10763, 10764, 10767}          # documentary, news, reality, talk


def frequent_people():
    """{name: department} for people with enough titles in your log."""
    store = load_json(DETAILS_JSON) or {}
    counts = {"Directing": {}, "Writing": {}, "Acting": {}}
    seen = set()
    for kind, path, header, idx in (("movie", MOVIES_CSV, MOVIE_HEADER, 6), ("tv", TV_CSV, TV_HEADER, 9)):
        for r in read_csv(path, header):
            key = r[idx] if re.fullmatch(r"tt\d+", r[idx] or "") else ""
            if not key or key in seen:
                continue
            seen.add(key)
            d = store.get(key) or {}
            for dept, names in (("Directing", d.get("crew") if kind == "movie" else []), ("Writing", d.get("writers")),
                                ("Acting", d.get("cast"))):
                for n in set(names or []):
                    counts[dept][n] = counts[dept].get(n, 0) + 1
    out = {}
    for dept in ("Acting", "Writing", "Directing"):          # directing wins when someone does both
        for n, c in counts[dept].items():
            if c >= PEOPLE_MIN[dept]:
                out[n] = dept
    return out


def people():
    if not TMDB_KEY:
        sys.exit("TMDB_API_KEY secret is not set.")
    now = today()
    have = load_json(PEOPLE_JSON) or {}
    want = frequent_people()
    def stale(p):
        try:
            return (now - datetime.date.fromisoformat(p.get("fetched", ""))).days > 21
        except ValueError:
            return True
    todo = [n for n in sorted(want) if n not in have or stale(have[n]) or have[n].get("dept") != want[n] or have[n].get("v") != PEOPLE_V]
    todo.sort(key=lambda n: n in have and have[n].get("v") == PEOPLE_V)      # new and old-format first
    out = {n: have[n] for n in want if n in have}
    done = 0
    for name in todo[:PEOPLE_PER_RUN]:
        dept = want[name]
        res = (tmdb("/search/person", query=name) or {}).get("results") or []
        res = [r for r in res if (r.get("name") or "").lower() == name.lower()] or res[:1]
        res.sort(key=lambda r: (r.get("known_for_department") != dept, -(r.get("popularity") or 0)))
        if not res:
            out[name] = {"fetched": now.isoformat(), "dept": dept, "credits": []}
            continue
        pid = res[0]["id"]
        cc = tmdb(f"/person/{pid}/combined_credits") or {}
        time.sleep(0.05)
        jobs = {"Directing": ("Director",), "Writing": ("Screenplay", "Writer", "Story", "Novel", "Creator", "Author")}
        rows = (cc.get("cast") or []) if dept == "Acting" else [c for c in cc.get("crew") or [] if c.get("job") in jobs[dept]]
        if dept == "Directing":   # directors who also created shows: count those too
            rows += [c for c in cc.get("crew") or [] if c.get("job") == "Creator"]
        credits, ids, soon = [], set(), []
        for c in rows:
            kind = c.get("media_type")
            if kind not in ("movie", "tv") or not c.get("id") or (kind, c["id"]) in ids:
                continue
            if set(c.get("genre_ids") or []) & SKIP_GENRES:
                continue
            ch = (c.get("character") or "").lower()
            if dept == "Acting" and (re.search(r"\b(self|himself|herself|themselves|narrator)\b", ch) or (kind == "tv" and (c.get("episode_count") or 0) < 3)):
                continue
            ids.add((kind, c["id"]))
            date = c.get("release_date") or c.get("first_air_date") or ""
            item = {"id": str(c["id"]), "k": kind, "t": c.get("title") or c.get("name") or "", "y": date[:4],
                    "p": c.get("poster_path") or "", "v": c.get("vote_count") or 0}
            if (c.get("vote_count") or 0) >= 20 and c.get("vote_average"):
                item["r"] = round(float(c["vote_average"]), 1)
            if not date or date > now.isoformat():          # announced, not out yet
                soon.append({**item, "d": date, "role": c.get("job") or ("acting" if dept == "Acting" else "")})
            credits.append(item)
        credits = sorted(credits, key=lambda c: -c["v"])[:60]          # their best-known 60
        credits.sort(key=lambda c: c["y"] or "9999", reverse=True)
        for c in credits:
            c.pop("v", None)
        p = res[0]
        soon.sort(key=lambda c: c["d"] or "9999")
        for c in soon:
            c.pop("v", None); c.pop("r", None)
        out[name] = {"id": pid, "dept": dept, "fetched": now.isoformat(), "credits": credits, "v": PEOPLE_V, "soon": soon[:6],
                     "photo": f"https://image.tmdb.org/t/p/w185{p['profile_path']}" if p.get("profile_path") else ""}
        done += 1
    with open(PEOPLE_JSON, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
        f.write("\n")
    print(f"People: {len(out)} saved, {done} looked up, {max(0, len(todo) - PEOPLE_PER_RUN)} left for next run.")


# ---------- Awards season (Overview) ----------
# Academy Award nominees from Wikidata (updated within a day or two of the announcement), with posters and where they
# stream from TMDB. Shows the coming ceremony once nominations are out, else the last one. data/awards.json.
AWARDS_JSON = os.path.join(DATA, "awards.json")
WIKIDATA_SPARQL = "https://query.wikidata.org/sparql"


def ordinal(n):
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def wikidata(query):
    url = WIKIDATA_SPARQL + "?" + urllib.parse.urlencode({"query": query, "format": "json"})
    req = urllib.request.Request(url, headers={"Accept": "application/sparql-results+json",
                                               "User-Agent": "WatchLog/1.0 (personal watch log; github.com)"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


# Academy Award categories on Wikidata (Best Picture, Director, the four acting awards, both screenplays, Animated,
# International and Documentary Feature). Starting from these keeps the query fast.
OSCAR_CATEGORIES = ["Q102427", "Q103360", "Q103916", "Q103618", "Q106291", "Q106301", "Q41417", "Q107258", "Q106800", "Q105304", "Q111332"]


def oscar_nominees(ceremony, year):
    """[{imdb, title, award, won, person}] for one ceremony, e.g. ('99th Academy Awards', 2027). A statement counts if
    it names the ceremony ("statement is subject of") or is dated in the ceremony's year."""
    q = """SELECT ?imdb ?filmLabel ?awardLabel ?won ?personLabel WHERE {
      VALUES ?award { %s }
      { ?film p:P1411 ?st . ?st ps:P1411 ?award . BIND(false AS ?won) }
      UNION { ?film p:P166 ?st . ?st ps:P166 ?award . BIND(true AS ?won) }
      UNION { ?person p:P1411 ?st . ?st ps:P1411 ?award ; pq:P1686 ?film . BIND(false AS ?won) }
      UNION { ?person p:P166 ?st . ?st ps:P166 ?award ; pq:P1686 ?film . BIND(true AS ?won) }
      { ?st pq:P805 ?cer . ?cer rdfs:label "%s"@en } UNION { ?st pq:P585 ?t . FILTER(YEAR(?t) = %d) }
      ?film wdt:P345 ?imdb . FILTER(STRSTARTS(?imdb, "tt"))
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    }""" % (" ".join("wd:" + c for c in OSCAR_CATEGORIES), ceremony, year)
    rows = (wikidata(q).get("results") or {}).get("bindings") or []
    val = lambda r, k: (r.get(k) or {}).get("value", "")
    return [{"imdb": val(r, "imdb"), "title": val(r, "filmLabel"), "award": val(r, "awardLabel"),
             "won": val(r, "won") == "true", "person": val(r, "personLabel")} for r in rows
            if val(r, "awardLabel").startswith("Academy Award for")]


def wikipedia_wikitext(page):
    url = "https://en.wikipedia.org/w/api.php?" + urllib.parse.urlencode({"action": "parse", "page": page, "prop": "wikitext", "format": "json", "redirects": 1})
    req = urllib.request.Request(url, headers={"User-Agent": "WatchLog/1.0 (personal watch log; github.com)"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return ((json.load(r).get("parse") or {}).get("wikitext") or {}).get("*", "")


def parse_oscar_wikitext(text):
    """[(category, won, film title, person)] from a ceremony article's nominee lists: the winner is the "*" line,
    the other nominees "**" lines, the film is the first italic link, a person the link before the dash."""
    out, cat = [], None
    link = r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]"
    for line in text.splitlines():
        m = re.search(r"\[\[Academy Award for ([^\]|]+)(?:\|[^\]]*)?\]\]", line)
        if m and "Award category" in line or (m and line.lstrip().startswith(("!", "|", "{{"))):
            cat = m.group(1).strip()
            continue
        st = re.match(r"^(\*+)\s*(.*)", line)
        if not cat or not st:
            continue
        body = st.group(2)
        film = re.search(r"(?<!')(?:'{2}|'{5})" + link, body)
        if not film:
            continue
        title = (film.group(2) or re.sub(r"\s*\((?:\d{4} )?film\)$", "", film.group(1))).strip()
        person = ""
        first = re.search(link, body)
        if first and first.start() < film.start() and "–" in body[first.end():film.start()] + "–":
            person = (first.group(2) or first.group(1)).strip()
        out.append((cat, len(st.group(1)) == 1, title, person))
    return out


def oscar_nominees_wikipedia(ceremony, year):
    """Same shape as oscar_nominees, from the Wikipedia article (IMDb IDs found through TMDB)."""
    rows = parse_oscar_wikitext(wikipedia_wikitext(ceremony))
    ids, out = {}, []
    for cat, won, title, person in rows:
        if title not in ids:
            kind, tid = tmdb_find(title, "Movie", str(year - 1))
            info = tmdb_details(kind, tid) if tid else None
            ids[title] = (info or {}).get("imdb", "")
            time.sleep(0.03)
        if re.fullmatch(r"tt\d+", ids[title] or ""):
            out.append({"imdb": ids[title], "title": title, "award": f"Academy Award for {cat}", "won": won, "person": person})
    return out


def awards():
    if not TMDB_KEY:
        sys.exit("TMDB_API_KEY secret is not set.")
    now = today()
    have = load_json(AWARDS_JSON) or {}
    # The ceremony is in late winter: until April, this year's; after that, next year's (nominations in January).
    year = now.year if now.month <= 4 else now.year + 1
    found, notes = None, []
    for y in (year, year - 1):
        name = f"{ordinal(y - 1928)} Academy Awards"
        for source, get in (("Wikidata", lambda: oscar_nominees(name, y)), ("Wikipedia", lambda: oscar_nominees_wikipedia(name, y))):
            try:
                noms = get()
            except Exception as e:
                notes.append(f"{name} on {source}: {type(e).__name__}: {e}")
                continue
            count = len({n["imdb"] for n in noms})
            notes.append(f"{name} on {source}: {count} films")
            if count >= 5:
                found = (name, y, noms)
                break
        if found:
            break
    print("Awards: " + "; ".join(notes))
    if not found:
        if not have.get("films"):              # nothing to show yet: say why, so the page can too
            with open(AWARDS_JSON, "w", encoding="utf-8") as fh:
                json.dump({"checked": now.isoformat(), "films": [], "notes": notes}, fh, ensure_ascii=False, indent=0)
                fh.write("\n")
        return
    name, y, noms = found
    old = {f["imdb"]: f for f in have.get("films") or []} if have.get("ceremony") == name else {}
    films = {}
    for n in noms:
        f = films.setdefault(n["imdb"], {"imdb": n["imdb"], "title": n["title"], "cats": []})
        cat = n["award"].replace("Academy Award for ", "")
        hit = next((c for c in f["cats"] if c["c"] == cat and c.get("who", "") == (n["person"] if n["person"] != n["title"] else "")), None)
        if hit:
            hit["won"] = hit["won"] or n["won"]
        else:
            f["cats"].append({"c": cat, "won": n["won"], **({"who": n["person"]} if n["person"] and n["person"] != n["title"] else {})})
    looked = 0
    for f in films.values():
        o = old.get(f["imdb"]) or {}
        f.update({k: o[k] for k in ("tmdb", "poster", "year", "streaming", "link", "runtime", "at") if k in o})
        try:
            fresh = (now - datetime.date.fromisoformat(f.get("at", ""))).days < 3
        except ValueError:
            fresh = False
        if fresh or looked >= 120:
            continue
        kind, tid = tmdb_find(f["title"], "Movie", None, f["imdb"], f.get("tmdb", ""))
        info = tmdb_details(kind, tid) if tid else None
        looked += 1
        if info:
            f.update({"tmdb": tid, "poster": info["poster"], "year": info["year"], "title": info["title"] or f["title"],
                      "streaming": [x for x in info["streaming"].split("; ") if x], "link": info["link"], "runtime": info["runtime"], "at": now.isoformat()})
        time.sleep(0.05)
    order = lambda f: (not any(c["c"] == "Best Picture" for c in f["cats"]), -len(f["cats"]), f["title"])
    out = {"ceremony": name, "year": y, "checked": now.isoformat(), "films": sorted(films.values(), key=order)}
    with open(AWARDS_JSON, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=0)
        fh.write("\n")
    print(f"Awards: {name}, {len(films)} nominated films, {looked} looked up on TMDB.")


# ---------- Rewatch picks ----------
# Movies you rated 9+ (4.5★) and haven't watched in 3+ years (or have no watch date): where they stream today. data/rewatch.json.
REWATCH_JSON = os.path.join(DATA, "rewatch.json")
REWATCH_MIN, REWATCH_YEARS, REWATCH_PER_RUN = 9.0, 3, 80


def rewatch():
    if not TMDB_KEY:
        sys.exit("TMDB_API_KEY secret is not set.")
    now = today()
    cutoff = now.replace(year=now.year - REWATCH_YEARS).isoformat()
    have = load_json(REWATCH_JSON) or {}
    best = {}                                     # imdb -> latest watch date ("" = unknown)
    for r in read_csv(MOVIES_CSV, MOVIE_HEADER):
        iid = r[6].strip()
        try:
            rating = float(r[3])
        except ValueError:
            continue
        if not re.fullmatch(r"tt\d+", iid) or r[15] == "Watching":
            continue
        last = max(best.get(iid, ("", 0))[0], r[8] or "")
        best[iid] = (last, max(rating, best.get(iid, ("", 0))[1]))
    # Undated logs (most of a spreadsheet-era log) count too: they're shown with the year they're logged in.
    want = [i for i, (last, rating) in best.items() if rating >= REWATCH_MIN and (not last or last <= cutoff)]
    out, looked = {}, 0
    for iid in want:
        o = have.get(iid) or {}
        try:
            fresh = (now - datetime.date.fromisoformat(o.get("at", ""))).days < 7
        except ValueError:
            fresh = False
        if fresh or looked >= REWATCH_PER_RUN:
            if o:
                out[iid] = o
            continue
        kind, tid = tmdb_find("", "Movie", None, iid)
        info = tmdb_details(kind, tid) if tid else None
        looked += 1
        out[iid] = {"streaming": [x for x in (info or {}).get("streaming", "").split("; ") if x], "link": (info or {}).get("link", ""), "at": now.isoformat()}
        time.sleep(0.05)
    with open(REWATCH_JSON, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
        fh.write("\n")
    print(f"Rewatch picks: {len(want)} favorites (9+, not watched in {REWATCH_YEARS}+ years or undated), {looked} looked up.")


# ---------- Letterboxd import ----------
# The dashboard reads your Letterboxd export (diary.csv / watched.csv / watchlist.csv) and sends it in batches as
# "Import Letterboxd" issues. Each batch adds what isn't in WatchLog yet; extra details are looked up for up to
# IMPORT_LOOKUPS titles per batch, and "Backfill IMDb details" fills in the rest.
IMPORT_LOOKUPS = 150


def import_letterboxd(form):
    kind = form.get("Kind", "").strip().lower()
    try:
        items = json.loads(form.get("Items", "") or "[]")
        assert isinstance(items, list)
    except (ValueError, AssertionError):
        raise Problem("The import didn't come through properly. Try again from the dashboard.")
    if kind not in ("diary", "watchlist"):
        raise Problem("Unknown import kind.")
    lookups, added, skipped = 0, 0, 0
    if kind == "watchlist":
        rows = read_csv(TOWATCH_CSV, TOWATCH_HEADER)
        logged = {(norm(r[0]), r[1]) for r in read_csv(MOVIES_CSV, MOVIE_HEADER)}
        for x in items[:400]:
            t, y = " ".join(str(x.get("t", "")).split())[:200], str(x.get("y", ""))
            y = y if re.fullmatch(r"\d{4}", y) else ""
            if not t or any(norm(r[0]) == norm(t) and r[1] == "Movie" and (not y or not r[2] or r[2] == y) for r in rows):
                skipped += 1
                continue
            r = [t, "Movie", y, "From Letterboxd", today().isoformat(), "", "", "", "", "", "", "", "", "", "", ""]
            if lookups < IMPORT_LOOKUPS:
                refresh_row(r); lookups += 1
            rows.append(r); added += 1
        write_csv(TOWATCH_CSV, TOWATCH_HEADER, rows)
        return f"📥 Letterboxd watchlist: added {added} to To Watch, skipped {skipped} already there."
    rows = read_csv(MOVIES_CSV, MOVIE_HEADER)
    have = {(norm(r[0]), r[1], r[8]) for r in rows}
    have_any = {(norm(r[0]), r[1]) for r in rows}
    for x in items[:400]:
        t = " ".join(str(x.get("t", "")).split())[:200]
        y = str(x.get("y", ""))
        d = str(x.get("d", ""))[:10]
        if not t or not re.fullmatch(r"\d{4}", y):
            skipped += 1
            continue
        d = d if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d) else ""
        if (norm(t), y, d) in have or (not d and (norm(t), y) in have_any):
            skipped += 1
            continue
        try:
            r10 = float(x.get("r") or 0) * 2
        except (TypeError, ValueError):
            r10 = 0
        rating = (str(int(r10)) if r10 == int(r10) else str(r10)) if r10 else ""
        match = None
        if lookups < IMPORT_LOOKUPS and OMDB_KEY:
            match = lookup(t, int(y), "", "movie"); lookups += 1
        status = "Rewatch" if str(x.get("rw", "")).lower() in ("yes", "true", "1") else "New"
        rows.append([t, int(y), decade_of(int(y)), rating, match["country"] if match else "", status,
                     match["imdb"] if match else "", (match["poster"] or "-") if match and match["imdb"] else "", d]
                    + movie_extras(match) + ["", "", " ".join(str(x.get("n", "")).split())[:500]])
        have.add((norm(t), y, d)); have_any.add((norm(t), y))
        added += 1
    write_csv(MOVIES_CSV, MOVIE_HEADER, rows)
    rest = added - lookups if added > lookups else 0
    return (f"📥 Letterboxd: added {added} movie{'s' if added != 1 else ''} to your log, skipped {skipped} already there."
            + (f" {rest} still need details: run **Actions → Backfill IMDb details**." if rest else ""))


# ---------- Lists ----------
# Your own lists (a Bond marathon, Comedy specials…). The dashboard sends the whole list each time;
# "Rev" (a timestamp) keeps an older save from overwriting a newer one if they run out of order.
LISTS_JSON = os.path.join(DATA, "lists.json")
LIST_MAX = 500
LIST_LOOKUPS = 40       # titles looked up on OMDb per save; the rest are tried on the next save


def list_slug(name, taken):
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40] or "list"
    slug_, n = base, 2
    while slug_ in taken:
        slug_, n = f"{base}-{n}", n + 1
    return slug_


def known_titles():
    """IMDb ID / poster for titles already in your data, keyed by (type, normalised title)."""
    known = {}
    for r in read_csv(MOVIES_CSV, MOVIE_HEADER):
        if r[6].startswith("tt"):
            known.setdefault(("Movie", norm(r[0]), r[1]), (r[6], r[7]))
            known.setdefault(("Movie", norm(r[0]), ""), (r[6], r[7]))
    for r in read_csv(TV_CSV, TV_HEADER):
        if r[9].startswith("tt"):
            known.setdefault(("TV", norm(r[0]), ""), (r[9], r[10]))
    for r in read_csv(TOWATCH_CSV, TOWATCH_HEADER):
        if r[5].startswith("tt"):
            known.setdefault((r[1], norm(r[0]), r[2]), (r[5], r[7]))
            known.setdefault((r[1], norm(r[0]), ""), (r[5], r[7]))
    return known


def save_list(form):
    data = load_json(LISTS_JSON) or {}
    lists = data.get("lists") or []
    name = form.get("Name", "").strip()
    if not name:
        raise Problem("The list needs a name.")
    if len(name) > 60:
        raise Problem("Keep the list name under 60 characters.")
    lid = form.get("List ID", "").strip()
    try:
        rev = int(form.get("Rev", "") or 0)
    except ValueError:
        rev = 0
    try:
        raw = json.loads(form.get("Items", "") or "[]")
        assert isinstance(raw, list)
    except (ValueError, AssertionError):
        raise Problem("The list's titles didn't come through properly. Try saving it again from the dashboard.")
    if len(raw) > LIST_MAX:
        raise Problem(f"A list can hold up to {LIST_MAX} titles.")
    cur = next((l for l in lists if l.get("id") == lid), None) if lid else None
    if cur and rev and rev < int(cur.get("rev") or 0):
        return f"↩︎ Skipped an older save of **{cur['name']}** (a newer one is already saved)."
    if not cur and any(norm(l.get("name", "")) == norm(name) for l in lists):
        raise Problem(f"You already have a list called {name}.")
    old_items = {(i.get("type"), norm(i.get("title", "")), i.get("year", "")): i for i in (cur or {}).get("items", [])}
    known, lookups, missed, items, seen = known_titles(), 0, [], [], set()
    for x in raw:
        if not isinstance(x, dict):
            continue
        title = " ".join(str(x.get("title", "")).split())[:200]
        if not title:
            continue
        typ = "TV" if str(x.get("type", "")).upper() == "TV" else "Movie"
        year = str(x.get("year", "")).strip()
        year = year if re.fullmatch(r"\d{4}", year) else ""
        imdb_id = (re.search(r"tt\d{5,}", str(x.get("imdb", ""))) or [""])[0]
        poster = str(x.get("poster", "")) if str(x.get("poster", "")).startswith("https://") else ""
        tid = str(x.get("tmdb", "")) if str(x.get("tmdb", "")).isdigit() else ""
        k = (typ, norm(title), year)
        if k in seen:
            continue
        seen.add(k)
        prev = old_items.get(k) or {}
        imdb_id = imdb_id or prev.get("imdb", "")
        poster = poster or prev.get("poster", "")
        if not imdb_id or not poster:
            hit = known.get(k) or known.get((typ, norm(title), ""))
            if hit:
                imdb_id, poster = imdb_id or hit[0], poster or (hit[1] if hit[1].startswith("http") else "")
        if (not imdb_id or not poster) and not prev.get("tried") and lookups < LIST_LOOKUPS and OMDB_KEY:
            lookups += 1
            m = lookup(title, int(year) if year else None, imdb_id, "series" if typ == "TV" else "movie")
            if m:
                imdb_id = imdb_id or m["imdb"]
                poster = poster or (m["poster"] if (m["poster"] or "").startswith("http") else "")
                year = year or (str(m["year"]) if m["year"] else "")
            else:
                missed.append(title)
        item = {"title": title, "type": typ}
        if year: item["year"] = year
        if imdb_id: item["imdb"] = imdb_id
        if poster: item["poster"] = poster
        if tid: item["tmdb"] = tid
        if title in missed or prev.get("tried"): item["tried"] = True
        items.append(item)
    if cur:
        cur.update({"name": name, "note": form.get("Note", "").strip()[:300], "items": items, "rev": rev or int(cur.get("rev") or 0)})
        what = f"✅ Saved **{name}** ({len(items)} title{'s' if len(items) != 1 else ''})."
    else:
        lists.append({"id": list_slug(name, {l.get("id") for l in lists}) if not lid or any(l.get("id") == lid for l in lists) else lid,
                      "name": name, "note": form.get("Note", "").strip()[:300], "created": today().isoformat(), "rev": rev, "items": items})
        what = f"✅ Created the list **{name}**" + (f" with {len(items)} title{'s' if len(items) != 1 else ''}." if items else ".")
    write_lists(lists)
    return what + (f"\n\nCouldn't find on OMDb (no poster): {', '.join(missed)}." if missed else "")


def delete_list(form):
    data = load_json(LISTS_JSON) or {}
    lists = data.get("lists") or []
    lid = form.get("List ID", "").strip()
    keep = [l for l in lists if l.get("id") != lid]
    if len(keep) == len(lists):
        return "That list was already deleted."
    write_lists(keep)
    gone = next(l for l in lists if l.get("id") == lid)
    return f"🗑️ Deleted the list **{gone.get('name', lid)}**."


def write_lists(lists):
    with open(LISTS_JSON, "w", encoding="utf-8") as f:
        json.dump({"lists": lists}, f, indent=1, ensure_ascii=False)
        f.write("\n")


def backfill():
    if not OMDB_KEY:
        sys.exit("OMDB_API_KEY secret is not set.")
    report = []

    rows = read_csv(MOVIES_CSV, MOVIE_HEADER)
    found, missed, countries = 0, [], 0
    for r in rows:
        has_id = bool(re.fullmatch(r"tt\d+", r[6].strip()))
        if has_id and r[7] and r[4] and r[MOVIE_BASE]:
            continue
        if has_id and r[7] == "-" and r[MOVIE_BASE]:
            continue
        try:
            year = int(r[1])
        except ValueError:
            year = None
        m = lookup(imdb_id=r[6].strip()) if has_id else lookup(r[0], year, kind="movie")
        time.sleep(0.15)
        if not m:
            if not has_id:
                missed.append(f"{r[0]} ({r[1]})")
            continue
        r[6] = m["imdb"]
        r[MOVIE_BASE:MOVIE_BASE + 5] = movie_extras(m)
        r[7] = m["poster"] or "-"
        if not r[4] and m["country"]:
            r[4] = m["country"]
            countries += 1
        found += 1
    write_csv(MOVIES_CSV, MOVIE_HEADER, rows)
    report.append(f"### Movies: matched {found}, filled {countries} countries, {len(missed)} not found")
    report += [f"- {t}" for t in missed]

    tv = read_csv(TV_CSV, TV_HEADER)
    tfound, tmissed = 0, []
    cache = {}
    for r in tv:
        has_id = bool(re.fullmatch(r"tt\d+", r[9].strip()))
        if has_id and r[10] and r[6] and r[TV_BASE]:
            continue
        key = r[9].strip() if has_id else r[0].casefold()
        if key not in cache:
            cache[key] = lookup(imdb_id=r[9].strip()) if has_id else lookup(r[0], kind="series")
            time.sleep(0.15)
        m = cache[key]
        if not m:
            if not has_id:
                tmissed.append(r[0])
            continue
        r[9], r[10] = m["imdb"], m["poster"] or "-"
        r[TV_BASE:TV_BASE + 2] = tv_extras(m)
        r[8] = r[8] or m["years"]
        r[6] = r[6] or m["country"]
        tfound += 1
    if tv:
        write_csv(TV_CSV, TV_HEADER, tv)
    report.append("")
    report.append(f"### TV seasons: matched {tfound}, {len(tmissed)} not found")
    report += [f"- {t}" for t in dict.fromkeys(tmissed)]
    if missed or tmissed:
        report += ["", "For anything not found, add the IMDb ID (tt…) to the CSV by hand and run this again."]

    text = "\n".join(report)
    print(text)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write(text + "\n")


SIM_SHARDS, PEOPLE_SHARDS = 64, 16


def shard_of(key, n):
    """Same little hash as shardOf() in index.html (djb2 over code points), so both sides pick the same file."""
    h = 5381
    for ch in key:
        h = (h * 33 + ord(ch)) & 0xFFFFFFFF
    return h % n


def write_shards():
    """data/sim-00.json … sim-63.json: every "More like this" list (main, Seen it and Leaving soon titles), split by
    title so a details window fetches ~20 KB instead of a whole file. data/people-00.json … people-15.json: the same
    for person pages. The whole files stay for the features that need all of them. Only changed pieces are rewritten."""
    def write_set(prefix, n, merged):
        parts = [{} for _ in range(n)]
        for k, v in merged.items():
            parts[shard_of(k, n)][k] = v
        changed = 0
        for i, part in enumerate(parts):
            path = os.path.join(DATA, f"{prefix}-{i:02d}.json")
            txt = json.dumps(part, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n"
            try:
                with open(path, encoding="utf-8") as f:
                    if f.read() == txt:
                        continue
            except OSError:
                pass
            with open(path, "w", encoding="utf-8") as f:
                f.write(txt)
            changed += 1
        return changed
    sims = {}
    for path in (similar_path(SEEN_DETAILS_JSON), similar_path(EXTRA_JSON), SIMILAR_JSON):   # main list wins
        sims.update(load_json(path) or {})
    a = write_set("sim", SIM_SHARDS, sims) if sims else 0
    ppl = load_json(PEOPLE_JSON) or {}
    b = write_set("people", PEOPLE_SHARDS, ppl) if ppl else 0
    if a or b:
        print(f"Split files: {a} similar and {b} people piece(s) updated")


if __name__ == "__main__":
    if "--backfill" in sys.argv:
        backfill()
    elif "--suggest" in sys.argv:
        suggest(force="--force" in sys.argv)
    elif "--recap" in sys.argv:
        recap()
    elif "--health" in sys.argv:
        health()
    elif "--jellyfin-news" in sys.argv:
        jellyfin_news()
        jellyfin_arrivals()
    elif "--new-arrivals" in sys.argv:
        new_arrivals(force="--force" in sys.argv)
    elif "--new-seasons" in sys.argv:
        new_seasons()
    elif "--awards" in sys.argv:
        awards()
    elif "--rep-theaters" in sys.argv:
        rep_theaters()
    elif "--milestones" in sys.argv:
        milestones(force="--force" in sys.argv)
    elif "--poster-options" in sys.argv:
        poster_options()
    elif "--rewatch" in sys.argv:
        rewatch()
    elif "--people" in sys.argv:
        people()
    elif "--notify" in sys.argv:
        notify()
    elif "--hidden" in sys.argv:
        hidden_backfill()
        seen_show_lengths()
        seen_streaming()
        details_seen()
        patch_lang()
        where_to_watch()
        coming_crew()
        patch_release()
        provider_logos()
        episode_ratings()
    elif "--details-extra" in sys.argv:
        details_extra()
    elif "--leaving" in sys.argv:
        leaving()
    elif "--theaters" in sys.argv:
        theaters(only_missing="--missing" in sys.argv)
    elif "--details" in sys.argv:
        details()
    elif "--refresh-streaming" in sys.argv:
        refresh_streaming()
    else:
        from_issue()
    try:
        write_shards()
    except Exception as ex:                     # never fail a save over this
        print(f"Split files skipped: {ex}")
