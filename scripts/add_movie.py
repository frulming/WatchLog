"""Append a movie from an "Add a movie" issue form to data/movies.csv.

Reads the issue body from the GitHub event file (never from the command line),
validates it, and appends one row. Exits non-zero with a readable message on
bad input; the workflow posts that message back on the issue.
"""
import csv
import datetime
import json
import os
import re
import sys

CSV_PATH = os.path.join(os.path.dirname(__file__), "..", "data", "movies.csv")
STATUSES = {"New", "Rewatch", "Unsure"}
NO_RESPONSE = "_No response_"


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


def fail(msg: str):
    print(msg, file=sys.stderr)
    with open(os.environ.get("RESULT_FILE", "/tmp/result.txt"), "w") as f:
        f.write(f"❌ Couldn't add this movie: {msg}\n\nEdit the issue to fix it and it will be retried.")
    sys.exit(1)


def main():
    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as f:
        body = json.load(f)["issue"].get("body") or ""
    form = parse_form(body)

    name = form.get("Movie Name", "")
    year_raw = form.get("Year", "")
    rating_raw = form.get("Rating", "")
    country = form.get("Country of Origin", "")
    status = form.get("Watch Status", "")

    if not name:
        fail("Movie Name is empty.")
    this_year = datetime.date.today().year
    if not re.fullmatch(r"\d{4}", year_raw) or not 1888 <= int(year_raw) <= this_year + 1:
        fail(f"Year must be a 4-digit year between 1888 and {this_year + 1} (got '{year_raw}').")
    try:
        rating = float(rating_raw)
    except ValueError:
        fail(f"Rating must be a number (got '{rating_raw}').")
    if not 0 <= rating <= 10:
        fail(f"Rating must be between 0 and 10 (got '{rating_raw}').")
    if status not in STATUSES:
        fail(f"Watch Status must be one of {sorted(STATUSES)} (got '{status}').")

    year = int(year_raw)
    decade = (year // 10 * 10) % 100  # same convention as the sheet: 2020s -> 20, 2000s -> 0
    rating_str = f"{rating:g}"

    with open(CSV_PATH, "rb") as f:
        data = f.read()
    needs_newline = len(data) > 0 and not data.endswith(b"\n")
    with open(CSV_PATH, "a", newline="", encoding="utf-8") as f:
        if needs_newline:
            f.write("\n")
        csv.writer(f, lineterminator="\n").writerow([name, year, decade, rating_str, country, status])

    with open(os.environ.get("RESULT_FILE", "/tmp/result.txt"), "w") as f:
        f.write(
            f"✅ Added **{name}** ({year}) — rating {rating_str}, {status}"
            + (f", {country}" if country else "")
            + ". The dashboard will update in a minute or two."
        )
    print(f"Added {name}")


if __name__ == "__main__":
    main()
