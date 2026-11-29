# WatchLog

Movies and TV seasons I watch, by year, with a dashboard on GitHub Pages:
**https://frulming.github.io/WatchLog/**

## Data
- [`data/movies.csv`](data/movies.csv): one row per movie. Columns: Movie Name, Year (released), Decade, Rating, Country of Origin, Notes (New / Rewatch / Unsure), IMDb ID, Poster, Date Watched.
  Movies with no Date Watched were logged in 2026, before dates were tracked, and count toward 2026.
- [`data/tv.csv`](data/tv.csv): one row per season. Columns: Show, Season, Start Date, Finish Date, State (Watching / Finished / Dropped), Rating, Country of Origin, Notes, Years Aired, IMDb ID, Poster.
  A season counts toward the year it was **finished or dropped**. Seasons still being watched appear under *Watching now*.

Dates are `YYYY-MM-DD`. Both files can be downloaded, edited in a spreadsheet, and uploaded back (keep the names lowercase and the columns as they are).

## Day to day
| I want to… | Do this |
|---|---|
| Log a movie | Dashboard → **+ Add** → Movie. Only name and rating are needed; the date defaults to today |
| Start a TV season | **+ Add** → TV season → Progress: Watching |
| Finish or drop a season | **Finish** / **Drop** under *Watching now* on the dashboard |
| Log a season I already finished | **+ Add** → TV season → Progress: Finished, with start and finish dates |
| See another year | Year menu at the top right |
| Fix a wrong IMDb match | Edit the `tt…` ID in the CSV, then run **Actions → Backfill IMDb details** |

The GitHub issue forms (**Issues → New issue**) do the same as the dashboard buttons and work as a backup.

## How it works
- The dashboard creates a GitHub issue; **Save entry from issue** (`.github/workflows/add-movie.yml`) runs `scripts/watchlog.py`, which checks it, looks the title up on OMDb, updates the CSV, comments, closes the issue, and redeploys the dashboard.
- Only issues opened by the repo owner are processed.
- The OMDb key is the `OMDB_API_KEY` repository secret. The dashboard's GitHub token is a fine-grained token (this repo only, Issues: read and write) saved in each browser.
