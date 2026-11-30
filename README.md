# WatchLog

Movies and TV seasons I watch, by year, with a dashboard on GitHub Pages:
**https://frulming.github.io/WatchLog/**

## Data
- [`data/movies.csv`](data/movies.csv): one row per movie. Columns: Movie Name, Year (released), Decade, Rating, Country of Origin, Notes (New / Rewatch / Unsure), IMDb ID, Poster, Date Watched.
  Movies with no Date Watched were logged in 2026, before dates were tracked, and count toward 2026.
- [`data/towatch.csv`](data/towatch.csv): your To Watch list. Columns: Title, Type (Movie / TV), Year, Notes, Added, IMDb ID, TMDB ID, Poster, Streaming, Watch Link, Checked.
  **Streaming** lists the US subscription and free services a title is on (blank = not streaming anywhere). It's refreshed daily by **Actions → Refresh streaming info**.
- [`data/tv.csv`](data/tv.csv): one row per season. Columns: Show, Season, Start Date, Finish Date, State (Watching / Finished / Dropped), Rating, Country of Origin, Notes, Years Aired, IMDb ID, Poster.
  A season counts toward the year it was **finished or dropped**. Seasons still being watched appear under *Watching now*.

Dates are `YYYY-MM-DD`. Both files can be downloaded, edited in a spreadsheet, and uploaded back (keep the names lowercase and the columns as they are).

## Day to day
| I want to… | Do this |
|---|---|
| Log a movie | Dashboard → the **VHS tape** (top right) → Movie. Only name and rating are needed; the date defaults to today |
| Start a TV season | the **VHS tape** (top right) → TV season → Progress: Watching |
| Finish or drop a season | **Finish** / **Drop** under *Watching now* on the dashboard |
| Log a season I already finished | the **VHS tape** (top right) → TV season → Progress: Finished, with start and finish dates |
| See another year | Year menu at the top right |
| Add something to watch later | The tape → **To Watch** |
| Mark what I can actually watch | **To Watch → My services** (titles on them go to the top; you get an email when one arrives) |
| Keep something at the top of To Watch | ☆ on its row (★ = Next up) |
| Find something short | To Watch → **Under 100 min** / **Under 2 hrs** |
| See the year's highlights | **Overview** → year in review (top rated, favourite genre/director, you vs. IMDb) |
| Put it on my phone's home screen | Open the dashboard in Safari → Share → **Add to Home Screen** (Chrome on Android: ⋮ → Add to Home screen) |
| Log something from my To Watch list | **To Watch** tab → **Watched it** (it's then removed from the list) |
| Fix a wrong IMDb match | Edit the `tt…` ID in the CSV, then run **Actions → Backfill IMDb details** |

The GitHub issue forms (**Issues → New issue**) do the same as the dashboard buttons and work as a backup.

## Extra details
- Movies also store **Genre, Director, Actors, Runtime and IMDb Rating** from OMDb (filled in when you add a movie, or by **Actions → Backfill IMDb details** for older ones). TV seasons store Genre and IMDb Rating.
- [`data/settings.json`](data/settings.json) holds the streaming services you use (set from the dashboard's **My services**).
- **Refresh streaming info** runs daily. When a To Watch title becomes available on one of your services, it gets a **NEW** badge for a week and the workflow opens (and closes) an issue that mentions you, so GitHub emails you.

## How it works
- The dashboard creates a GitHub issue; **Save entry from issue** (`.github/workflows/add-movie.yml`) runs `scripts/watchlog.py`, which checks it, looks the title up on OMDb, updates the CSV, comments, closes the issue, and redeploys the dashboard.
- Only issues opened by the repo owner are processed.
- The OMDb key is the `OMDB_API_KEY` repository secret. Streaming availability uses the `TMDB_API_KEY` secret: the data is **JustWatch's**, provided through TMDB's watch-providers API (JustWatch must be credited, which the dashboard does). This product uses the TMDB API but is not endorsed or certified by TMDB. The dashboard's GitHub token is a fine-grained token (this repo only, Issues: read and write) saved in each browser.
