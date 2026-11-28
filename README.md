# Movie Log 2026

Tracks every movie I watch this year, with a dashboard on GitHub Pages.

- **Data:** [`data/movies.csv`](data/movies.csv). It has the same columns as my spreadsheet: Movie Name, Year, Decade, Rating, Country of Origin, Notes.
- **Add a movie:** open a new issue with the **Add a movie** form. A GitHub Action checks it, adds a row to the CSV, comments, and closes the issue.
- **Dashboard:** `index.html`, published to GitHub Pages. It shows counts by watch status, decade, rating and country, plus a searchable list.

## One-time setup

1. Create a new repository on GitHub, for example `movie-tracker`. It can be public or private (Pages on a private repo needs a paid plan).
2. Upload everything in this folder, including the hidden `.github` folder. You can drag and drop it on the repo's **Add file → Upload files** page, or use `git push`.
3. **Settings → Pages → Build and deployment → Source:** choose **GitHub Actions**.
4. **Settings → Actions → General → Workflow permissions:** choose **Read and write permissions**, then click Save.
5. Go to **Actions → Deploy dashboard → Run workflow** once. The dashboard will be at
   `https://<your-username>.github.io/movie-tracker/`.

## Day to day

| I want to… | Do this |
|---|---|
| Log a movie | Click **+ Add a movie** on the dashboard, or go to **Issues → New issue → Add a movie** |
| Fix a typo or a bad entry | Edit `data/movies.csv` on GitHub (pencil icon) and commit. The dashboard redeploys on its own |
| Fill in countries in bulk | Edit `data/movies.csv` on GitHub, or edit it in your spreadsheet, export as CSV and upload over the old file |
| A submission was rejected | The bot comments why. Edit the issue to fix it, and the movie is retried |

Notes
- Only issues opened by the repo owner are processed, so strangers can't add movies to a public repo.
- The dashboard works out the decade from **Year**, so a wrong Decade cell can't skew the counts. The Action also fills in Decade using the spreadsheet's convention (2020s → `20`, 2000s → `0`).
- Watch Status values are `New`, `Rewatch` and `New ?` (not sure whether I've seen it before).
