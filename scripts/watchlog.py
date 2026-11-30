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
                "IMDb ID", "Poster", "Date Watched", "Genre", "Director", "Actors", "Runtime", "IMDb Rating"]
MOVIE_BASE = 9          # columns you fill in; the rest come from OMDb
TV_HEADER = ["Show", "Season", "Start Date", "Finish Date", "State", "Rating",
             "Country of Origin", "Notes", "Years Aired", "IMDb ID", "Poster", "Genre", "IMDb Rating"]
TV_BASE = 11
STATUSES = {"New", "Rewatch", "Unsure"}
STATES = {"Watching", "Finished", "Dropped"}
NO_RESPONSE = "_No response_"
OMDB_KEY = os.environ.get("OMDB_API_KEY", "").strip()
TMDB_KEY = os.environ.get("TMDB_API_KEY", "").strip()
WATCH_REGION = os.environ.get("WATCH_REGION", "US")
TOWATCH_CSV = os.path.join(DATA, "towatch.csv")
TOWATCH_HEADER = ["Title", "Type", "Year", "Notes", "Added", "IMDb ID", "TMDB ID", "Poster",
                  "Streaming", "Watch Link", "Checked", "Runtime", "Priority", "New On", "New Since"]
SETTINGS_JSON = os.path.join(DATA, "settings.json")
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


def parse_imdb(raw):
    raw = (raw or "").strip()
    if not raw:
        return ""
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
                         ("delete to watch:", "delete-towatch"), ("update settings:", "settings")):
        if title.startswith(prefix):
            return kind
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
    rating = parse_rating(form.get("Rating", ""))
    status = parse_status(form.get("Watch Status", ""))
    watched = parse_date(form.get("Date Watched", ""), "Date Watched", default=today())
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
                 watched.isoformat()] + movie_extras(match))
    write_csv(MOVIES_CSV, MOVIE_HEADER, rows)

    msg = (f"✅ Added **{name}** ({year}), watched {watched:%b %-d, %Y} — rating {rating}, {status}"
           + (f", {country}" if country else "") + ".")
    return msg + matched_note(match, "data/movies.csv")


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

    rows = read_csv(TV_CSV, TV_HEADER)
    for r in rows:
        if same_show(r[0], show) and r[1] == str(season) and r[4] == "Watching":
            raise Problem(f"You're already watching {r[0]} season {season}. Use Finish on the dashboard instead.")

    # Reuse what we already know about this show from earlier seasons.
    known = next((r for r in reversed(rows) if same_show(r[0], show) and r[9]), None)
    if known and not imdb_id:
        match = {"imdb": known[9], "title": "", "year": None, "years": known[8], "country": known[6], "poster": known[10],
                 "genre": known[11].strip("-"), "rating": known[12].strip("-")}
        show = known[0]  # keep one spelling per show
    else:
        match = lookup(show, None, imdb_id, "series")
        if imdb_id and not match:
            match = {"imdb": imdb_id, "title": "", "year": None, "years": "", "country": "", "poster": ""}
    if not country and match:
        country = match["country"]

    rows.append([show, season, start.isoformat(), finish.isoformat() if finish else "", state, rating,
                 country, status, match["years"] if match else "", match["imdb"] if match else "",
                 (match["poster"] or "-") if match and match["imdb"] else ""] + tv_extras(match))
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
               watched.isoformat() if watched else ""] + (movie_extras(match) if match else (movie_extras(None, old) if imdb else ["", "", "", "", ""]))
    write_csv(MOVIES_CSV, MOVIE_HEADER, rows)
    changes = [MOVIE_HEADER[j] for j in range(MOVIE_BASE) if norm(old[j]) != norm(rows[i][j]) and MOVIE_HEADER[j] != "Decade"]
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
               country, status, aired, imdb, poster] + (tv_extras(match) if match else (tv_extras(None, old) if imdb else ["", ""]))
    write_csv(TV_CSV, TV_HEADER, rows)
    changes = [TV_HEADER[j] for j in range(TV_BASE) if norm(old[j]) != norm(rows[i][j])]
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
    url = f"https://api.themoviedb.org/3{path}?" + urllib.parse.urlencode(params)
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=15) as r:
            return json.load(r)
    except Exception as e:
        print(f"TMDB request failed ({path}): {e}", file=sys.stderr)
        return None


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
    }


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
    services = [canon_service(x) for x in re.split(r"[;\n]", form.get("Services", "")) if x.strip()]
    settings["services"] = list(dict.fromkeys(services))
    with open(SETTINGS_JSON, "w", encoding="utf-8") as f:
        json.dump(settings, f, indent=2)
        f.write("\n")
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
    r = [title, typ, year, form.get("Notes", ""), today().isoformat(), imdb_id, "", "", "", "", "",
         "", parse_priority(form.get("Priority", "")), "", ""]
    info = refresh_row(r)
    rows.append(r)
    write_csv(TOWATCH_CSV, TOWATCH_HEADER, rows)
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
         old[11], parse_priority(form.get("Priority", old[12])), old[13], old[14]]
    # A different title, type, year or IMDb link means a different match: look it up from scratch.
    if (norm(title) != norm(old[0]) or typ != old[1] or year != old[2] or imdb_id != old[5]):
        r[6] = r[7] = r[8] = r[9] = r[11] = r[13] = r[14] = ""
        info = refresh_row(r)
        note = towatch_note(r, info)
    else:
        note = ""
    rows[i] = r
    write_csv(TOWATCH_CSV, TOWATCH_HEADER, rows)
    return f"✅ Updated **{title}** on To Watch." + note


def delete_towatch(form):
    rows = read_csv(TOWATCH_CSV, TOWATCH_HEADER)
    i = find_row(rows, form, TOWATCH_KEYS, "To Watch title")
    gone = rows.pop(i)
    write_csv(TOWATCH_CSV, TOWATCH_HEADER, rows)
    return f"✅ Removed **{gone[0]}** from To Watch."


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


# ---------- Entry point for issues ----------
def result(text):
    with open(os.environ.get("RESULT_FILE", "/tmp/result.txt"), "w", encoding="utf-8") as f:
        f.write(text)


def from_issue():
    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as f:
        issue = json.load(f)["issue"]
    kind = kind_of(issue)
    form = parse_form(issue.get("body") or "")
    handler = {"add-movie": add_movie, "add-tv": add_tv, "finish-tv": finish_tv,
               "edit-movie": edit_movie, "delete-movie": delete_movie,
               "edit-tv": edit_tv, "delete-tv": delete_tv,
               "add-towatch": add_towatch, "edit-towatch": edit_towatch, "delete-towatch": delete_towatch,
               "settings": update_settings}.get(kind)
    try:
        if not handler:
            raise Problem("This issue isn't a WatchLog form (Add, Finish, Edit or Delete).")
        msg = handler(form)
        if kind in ("add-movie", "add-tv"):
            msg += clear_from_towatch(form)
    except Problem as e:
        print(e, file=sys.stderr)
        result(f"❌ Couldn't save this: {e}\n\nEdit the issue to fix it and it will be retried.")
        sys.exit(1)
    result(msg)
    print(msg.split("\n")[0])


# ---------- Backfill ----------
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


if __name__ == "__main__":
    if "--backfill" in sys.argv:
        backfill()
    elif "--refresh-streaming" in sys.argv:
        refresh_streaming()
    else:
        from_issue()
