"""Movie log helper.

  python scripts/add_movie.py             Add the movie from the "Add a movie" issue
                                          (reads the issue from GITHUB_EVENT_PATH).
  python scripts/add_movie.py --backfill  Look up IMDb ID, poster and missing countries
                                          for every movie that doesn't have them yet.

Lookups use OMDb (https://www.omdbapi.com) with the OMDB_API_KEY secret. If the key is
missing or OMDb is down, movies are still added, just without the extra details.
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

CSV_PATH = os.path.join(os.path.dirname(__file__), "..", "data", "movies.csv")
HEADER = ["Movie Name", "Year", "Decade", "Rating", "Country of Origin", "Notes", "IMDb ID", "Poster"]
STATUSES = {"New", "Rewatch", "Unsure"}
NO_RESPONSE = "_No response_"
OMDB_KEY = os.environ.get("OMDB_API_KEY", "").strip()


# ---------- CSV ----------
def read_rows():
    with open(CSV_PATH, encoding="utf-8-sig", newline="") as f:
        rows = [r for r in csv.reader(f) if any(c.strip() for c in r)]
    body = rows[1:]
    # Older files have 6 columns; pad every row out to the full header.
    return [r + [""] * (len(HEADER) - len(r)) for r in body]


def write_rows(rows):
    with open(CSV_PATH, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(HEADER)
        w.writerows(rows)


def decade_of(year: int) -> int:
    return (year // 10 * 10) % 100  # sheet convention: 2020s -> 20, 2000s -> 0


# ---------- OMDb ----------
def omdb(params):
    if not OMDB_KEY:
        return None
    url = "https://www.omdbapi.com/?" + urllib.parse.urlencode({**params, "apikey": OMDB_KEY})
    try:
        with urllib.request.urlopen(url, timeout=15) as r:
            data = json.load(r)
    except Exception as e:  # network trouble shouldn't block adding a movie
        print(f"OMDb request failed: {e}", file=sys.stderr)
        return None
    if data.get("Response") == "False":
        if "limit" in (data.get("Error") or "").lower():
            print("OMDb daily limit reached.", file=sys.stderr)
        return None
    return data


def lookup(title="", year=None, imdb_id=""):
    """Best match as {imdb, title, year, country, poster}, or None."""
    data = None
    if imdb_id:
        data = omdb({"i": imdb_id})
    else:
        clean = re.sub(r"\s*:\s*", ": ", title).strip()
        tries = []
        for t in dict.fromkeys([title.strip(), clean]):
            if year:
                tries += [{"t": t, "y": year, "type": "movie"}, {"t": t, "y": year}]
            tries += [{"t": t, "type": "movie"}] if not year else []
        for p in tries:
            data = omdb(p)
            if data:
                break
        if not data and year:
            # Fuzzy search, then take the first hit from the right year.
            for t in dict.fromkeys([title.strip(), clean]):
                s = omdb({"s": t, "y": year})
                if s and s.get("Search"):
                    data = omdb({"i": s["Search"][0]["imdbID"]})
                    break
    if not data:
        return None
    m = re.match(r"\d{4}", data.get("Year", ""))
    na = lambda v: "" if (v or "N/A") == "N/A" else v
    return {
        "imdb": data.get("imdbID", ""),
        "title": data.get("Title", ""),
        "year": int(m.group()) if m else None,
        "country": na(data.get("Country", "")).split(",")[0].strip(),  # first-listed country
        "poster": na(data.get("Poster", "")),
    }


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


def result(text):
    with open(os.environ.get("RESULT_FILE", "/tmp/result.txt"), "w", encoding="utf-8") as f:
        f.write(text)


def fail(msg: str):
    print(msg, file=sys.stderr)
    result(f"❌ Couldn't add this movie: {msg}\n\nEdit the issue to fix it and it will be retried.")
    sys.exit(1)


def add_from_issue():
    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as f:
        form = parse_form(json.load(f)["issue"].get("body") or "")

    name = form.get("Movie Name", "")
    year_raw = form.get("Year", "")
    rating_raw = form.get("Rating", "")
    country = form.get("Country of Origin", "")
    status = form.get("Watch Status", "")
    link = form.get("IMDb Link", "")

    if not name:
        fail("Movie Name is empty.")
    max_year = datetime.date.today().year + 1
    year = None
    if year_raw:
        if not re.fullmatch(r"\d{4}", year_raw) or not 1888 <= int(year_raw) <= max_year:
            fail(f"Year must be a 4-digit year between 1888 and {max_year} (got '{year_raw}').")
        year = int(year_raw)
    try:
        rating = float(rating_raw)
    except ValueError:
        fail(f"Rating must be a number (got '{rating_raw}').")
    if not 0 <= rating <= 10:
        fail(f"Rating must be between 0 and 10 (got '{rating_raw}').")
    if status == "New ?":
        status = "Unsure"
    if status not in STATUSES:
        fail(f"Watch Status must be one of {sorted(STATUSES)} (got '{status}').")
    imdb_id = ""
    if link:
        m = re.search(r"tt\d{5,}", link)
        if not m:
            fail(f"That IMDb link doesn't look right (got '{link}'). It should contain an ID like tt0111161.")
        imdb_id = m.group()

    match = lookup(name, year, imdb_id)
    if imdb_id and not match:
        match = {"imdb": imdb_id, "title": "", "year": None, "country": "", "poster": ""}
    if year is None:
        if match and match["year"]:
            year = match["year"]
        else:
            why = "the OMDb key isn't set up" if not OMDB_KEY else f"I couldn't find “{name}” on OMDb"
            fail(f"No year was given and {why}. Add the release year (or an IMDb link).")
    if not country and match:
        country = match["country"]

    rows = read_rows()
    rows.append([name, year, decade_of(year), f"{rating:g}", country, status,
                 match["imdb"] if match else "", match["poster"] if match else ""])
    write_rows(rows)

    msg = f"✅ Added **{name}** ({year}) — rating {rating:g}, {status}" + (f", {country}" if country else "") + "."
    if match and match["imdb"]:
        shown = f"{match['title']} ({match['year']})" if match["title"] else match["imdb"]
        msg += f"\n\nMatched on IMDb: [{shown}](https://www.imdb.com/title/{match['imdb']}/)"
        msg += "\n\nIf that's the wrong movie, fix the IMDb ID in `data/movies.csv`."
        if match["poster"]:
            msg += f"\n\n<img src=\"{match['poster']}\" width=\"120\">"
    elif OMDB_KEY:
        msg += "\n\nNo IMDb match found, so there's no link or poster for this one."
    result(msg)
    print(f"Added {name}")


# ---------- Backfill ----------
def backfill():
    if not OMDB_KEY:
        sys.exit("OMDB_API_KEY secret is not set.")
    rows = read_rows()
    found, missed, countries = 0, [], 0
    for r in rows:
        if r[6]:
            continue
        try:
            year = int(r[1])
        except ValueError:
            year = None
        m = lookup(r[0], year)
        time.sleep(0.15)
        if not m:
            missed.append(f"{r[0]} ({r[1]})")
            continue
        r[6], r[7] = m["imdb"], m["poster"]
        if not r[4] and m["country"]:
            r[4] = m["country"]
            countries += 1
        found += 1
    write_rows(rows)

    report = [f"### Backfill: matched {found} movies, filled {countries} countries, {len(missed)} not found", ""]
    if missed:
        report += ["Not found (add the IMDb ID to `data/movies.csv` by hand, or fix the title):", ""]
        report += [f"- {t}" for t in missed]
    text = "\n".join(report)
    print(text)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write(text + "\n")


if __name__ == "__main__":
    backfill() if "--backfill" in sys.argv else add_from_issue()
