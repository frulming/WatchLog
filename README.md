# WatchLog

A log of the movies and TV seasons you watch, with a dashboard on GitHub Pages: posters, stats by year, a To Watch list
that shows where each title is streaming, suggestions, what's new on your services, and a monthly recap by email.
Everything lives in your own GitHub repo; nobody else's data is mixed in.

Your dashboard is at **https://YOUR-GITHUB-NAME.github.io/WatchLog/** (the repo name at the end, if you called it something else).

## Set up your own WatchLog (about 15 minutes, once)

1. **Make a free GitHub account** at [github.com](https://github.com) if you don't have one.
2. **Copy WatchLog:** open the [WatchLog template](https://github.com/frulming/watchlog-template) → green **Use this template** →
   **Create a new repository**. Name it `WatchLog`, keep it **Public**, and click **Create repository**.
   (Public is required for the free dashboard; it means anyone with the link can see your list.)
3. **Get two free movie-data keys:**
   - **OMDb** (posters, IMDb ratings, cast): [omdbapi.com/apikey.aspx](https://www.omdbapi.com/apikey.aspx) → FREE → you'll get an email; click its activation link.
   - **TMDB** (streaming services, suggestions, plots): sign up at [themoviedb.org](https://www.themoviedb.org/signup) → your avatar → **Settings → API** →
     request a **Developer** key. For "Application URL" use your dashboard address from above. Copy the **API Key** (or the long "Read Access Token"; either works).
4. **Add the keys to your repo:** your repo → **Settings → Secrets and variables → Actions → New repository secret**.
   Add one named `OMDB_API_KEY` and one named `TMDB_API_KEY`, each with its key as the value.
5. **Turn on the dashboard:** **Settings → Pages** → under "Build and deployment", Source: **GitHub Actions**.
   Then the **Actions** tab (if it asks, click **I understand my workflows, go ahead and enable them**) → **Deploy dashboard** → **Run workflow**.
   After about a minute your dashboard is live at the address above.
6. **Unlock the dashboard:** the dashboard is private. A browser without your GitHub token sees only the "magic word" screen
   and a box for the token, never your log. Make a fine-grained token (GitHub → your picture → **Settings → Developer settings →
   Personal access tokens → Fine-grained tokens → Generate new token**; repository access **Only select repositories → WatchLog**;
   permissions **Issues: Read and write**) and paste it in. It only unlocks for an account that can change this repository.
   It's kept in that browser only; on another device or the installed phone app, it asks once more. The same token lets the
   dashboard save for you.
   (This hides the dashboard; the data files themselves are still in a public repository.)
7. **Pick your streaming services:** dashboard → **To Watch → My services**.

Optional:
- **Leaving soon** (what's about to leave your services, and when things arrive on them): get a free key for the
  [Streaming Availability API](https://rapidapi.com/movie-of-the-night-movie-of-the-night-default/api/streaming-availability):
  sign up for RapidAPI → **Subscribe to Test** → pick the free **Basic** plan (no card needed) → copy the **X-RapidAPI-Key** shown on the API's page.
  Add it as a repository secret named `STREAMING_AVAILABILITY_KEY`, then run **Actions → Refresh streaming info** once. The free plan allows
  1,000 requests a month (a hard limit, so it never charges). WatchLog checks every 5 days, about 75 requests each time
  (around 450 a month), stops at 900, and if the API says the quota is used up it stops right away and tries again in 3 days.
- **Not in US Central time?** **Settings → Secrets and variables → Actions → Variables → New repository variable**:
  `WATCHLOG_TZ` = your time zone, e.g. `America/New_York` or `America/Los_Angeles`. ("Today" for new entries and email dates use it.)
- **On your phone:** open the dashboard in Safari and tap **Install** (Share → Add to Home Screen).
- **A Jellyfin server at home:** see [Jellyfin](#jellyfin) below.

### Staying up to date
Every Sunday, **Actions → Update WatchLog** copies the newest version of the dashboard and scripts from the
[original WatchLog](https://github.com/frulming/WatchLog). It never touches your `data/` folder. You can also run it any time.
GitHub doesn't let it update the automatic jobs themselves without permission; to allow that, make one more fine-grained token
(WatchLog only; **Contents** and **Workflows**: Read and write) and add it as a repository secret named `WATCHLOG_UPDATE_TOKEN`.
Without it, everything else still updates and you'll get an email when the jobs have changed.

## Data
- [`data/movies.csv`](data/movies.csv): one row per movie. Columns: Movie Name, Year (released), Decade, Rating, Country of Origin, Notes (New / Rewatch / Unsure), IMDb ID, Poster, Date Watched, then details looked up from OMDb, then Start Date and State (`Watching` while you're partway through; blank once finished).
  Movies with no Date Watched count toward 2026 (from before dates were tracked).
- [`data/towatch.csv`](data/towatch.csv): your To Watch list. Columns: Title, Type (Movie / TV), Year, Notes, Added, IMDb ID, TMDB ID, Poster, Streaming, Watch Link, Checked.
  **Streaming** lists the US subscription and free services a title is on (blank = not streaming anywhere). It's refreshed daily by **Actions → Refresh streaming info**.
- [`data/tv.csv`](data/tv.csv): one row per season. Columns: Show, Season, Start Date, Finish Date, State (Watching / Finished / Dropped), Rating, Country of Origin, Notes, Years Aired, IMDb ID, Poster.
  A season counts toward the year it was **finished or dropped**. Seasons still being watched appear under *Watching now*.

Dates are `YYYY-MM-DD`. Both files can be downloaded, edited in a spreadsheet, and uploaded back (keep the names lowercase and the columns as they are).

## Day to day
| I want to… | Do this |
|---|---|
| Log a movie | Dashboard → the **VHS tape** (top right) → Movie. Only name and rating are needed; the date defaults to today |
| See what I've started | **Still watching** at the top of the All tab, with **Movies** and **TV Shows** tabs (the Movies and TV tabs show their own) |
| Start a movie I'll finish later | The tape → Movie → Progress: **Still watching**. It shows under *Watching now* (and *Still watching* on the Movies tab) and isn't counted until you **Finish** it, with a rating; it then counts toward the day you finished. **Stop** removes it |
| Start a TV season | the **VHS tape** (top right) → **TV Show** → Progress: Watching. If two shows share a name, add the **Year** it first aired so the right one is matched |
| Finish or drop a season | **Finish** / **Drop** under *Watching now* on the dashboard |
| Log a season I already finished | the **VHS tape** (top right) → **TV Show** → Progress: Finished, with start and finish dates |
| See another year | Year menu at the top right |
| Add something to watch later | The tape → **To Watch** |
| Mark what I can actually watch | **To Watch → My services** (titles on them go to the top; you get an email when one arrives) |
| Keep something at the top of To Watch | ☆ on its row (★ = Next up) |
| Find something short | To Watch → **Under 100 min** / **Under 2 hrs** |
| Filter by genre, decade or rating | **⚙ Filters** next to the search box on All, Movies, TV and To Watch: genre, decade, your rating (3★ and up, 4★ and up, 5★, unrated) and, on To Watch, which of your services it's on. Filters stack, show as chips you can remove with ×, and are remembered on that device |
| See what's leaving my services | **Leaving soon** tab: titles about to leave your services in the next 30 days, in a section per service (soonest first; on **On my To Watch**, services with something leaving this week start open; on **Everything** they all start closed). **On my To Watch** (the number on the tab counts those leaving within a week) or **Everything**, as a list or **▦ Posters** with the leaving date under each. To Watch titles that are leaving also get a **⏳ Leaves Netflix Dec 10** badge. Needs the `STREAMING_AVAILABILITY_KEY` secret (see Optional under Setup) |
| See upcoming dates for my To Watch list | To Watch → **📅 Calendar** (next to List / Posters): theater openings, rent/buy dates, premieres of To Watch shows, when a title comes to or leaves one of your services, and new seasons of shows you watch, by date |
| Share my year | **Overview → year in review → 📤 Share**: makes a tall (Stories) or square image with your totals, top rated posters and highlights. On iPhone **Share…** opens the share sheet; anywhere else, **Download** |
| See the year's highlights | **Overview** → year in review (top rated, favourite genre/director, you vs. IMDb) |
| Install it as an app | Tap **Install** on the banner (phones) or **📲 Install app** at the bottom of the page. On iPhone it shows the steps: **Share → Add to Home Screen**. Chrome and Android install with one tap; Mac Safari uses **File → Add to Dock**. The installed app works offline with the last data it loaded, refreshes itself when you come back to it, and has a **↻** button. It keeps its own storage, so it asks for the GitHub token once more |
| Log something from my To Watch list | **To Watch** tab → **Watched it** (it's then removed from the list) |
| Log or add something fast | Press **/** or **⌘K** anywhere: type a title from your log, To Watch, Suggested, New this week or Leaving soon. **↵** logs it (a rewatch if it's already in your log), **⇧↵** adds it to To Watch, or pick **Add "…" as new** for anything else |
| Tidy up an old To Watch list | **To Watch**, near the bottom: **Been on your list a while** shows titles added over 6 months ago, five at a time: **★ Next up**, **Keep** (hidden from this for 6 months on that device) or **Remove** |
| Change several To Watch titles at once | **To Watch → ☑ Select**, click titles (list or posters), then **★ Next up**, **Seen it** or **Remove** in the bar at the bottom. It's one save for all of them |
| Clear out Suggested, New this week or Leaving soon | **☑ Select** (on Leaving soon: under **Everything**) next to All / Movies / TV shows, click posters (or **Select all** for what's showing, e.g. after picking one service), then **＋ To Watch**, **Seen it** or **Not interested**. One save for all of them |
| Take back a click | One-click changes (Seen it, Not interested, Ignore, Next up, Remove…) wait 5 seconds with **Undo** before they're sent. Closing the page sends them right away |
| See how far into a season I am | **Still watching** shows *6 of 10 episodes* with a bar, from your Mac's nightly Jellyfin check (seasons with an episode played in the last 45 days) |
| Finish a film series | **Lists → Franchises**: a poster wall of the series you've started (fanned posters, progress bar), closest to done first. Click one to open all its films right under it, with **＋ Next**; hover a film (or tap ⋯) for **＋ To Watch**, **Seen it** or **Not interested**. Finished series are grouped at the bottom |
| See how a movie did at the box office | Its details show **Box office**: budget and worldwide gross (TMDB) and US & Canada gross (OMDb), filled in by the daily refresh a batch at a time. Movies from the last 6 months are updated weekly |
| Keep up with the Oscars | **Overview → Awards season**: Academy Award nominees (from Wikidata, refreshed daily) with which you've seen, how many Best Picture nominees you've watched, and where each streams. Shows the last ceremony until the next nominations are out |
| See what's coming from people I like | **Lists → Coming soon**: announced and upcoming titles from directors, writers and actors whose work you rate 7.5+ on average |
| See how much of a director's work I've seen | **Lists → Directors**: a photo card for each director you've seen 2+ films by, with *6 of 11 films* and a progress bar (sort by most seen, closest to done, most left, A–Z). Click one for their films |
| Find something to rewatch | **Lists → Rewatch**: movies you rated 4.5★+ and haven't watched in 3+ years (or logged without a date), streaming on your services today |
| Fill in missing info | **Overview → Fix-ups**: entries with no rating, no IMDb match, no cover or no watch date, each with ✎ to fix it |
| Rank my favorites of the year | **Overview → Top 10 of 2026**: only titles marked **New** (not rewatches); starts from your highest-rated titles; drag (or ↑ ↓) to reorder, × to drop, ＋ to add, then **Save** (kept in `data/top10.json`). Movies and TV are separate. **Share image** makes a card like Year in review |
| See how much I watched | **Overview → Hours watched**: total, movies vs. TV, per week, and per month for logs with a watch date |
| Catch up on someone's work | Open a person (click a name anywhere): **✓ Seen it** or **Not interested** on any title, or **☑ Select** several (or **Select all not seen**) and do it in one save. Not interested titles drop out of their count |
| Rate something I saw before this log | Any single **Seen it** asks *Rate it?* (optional). The rating is kept with the title and shows in its details as *You (seen before)*; it doesn't count toward any year |
| Back up my data | **⬇ Backup** at the bottom of the page downloads a .zip of your logs, lists and settings (the `data` files). Upload them back to `data/` to restore |
| See how my taste changes | **Overview → Taste over time**: your average rating per year (or per month, for logs with a watch date) with the genre you watched most each time, and which genres went up or down |
| Decide what to watch tonight | **To Watch → 🎲 Pick for me**. Choose **From To Watch** or **Rewatch a favorite** (movies you rated 4.5★+ and haven't seen in 3+ years, on your services), a length (Under 90 min, Under 2 hrs, **One episode**), a mood and *With others*. You get a pick plus two more ideas; titles leaving your services within two weeks, Next up titles and well-rated ones come up more often |
| Record where I watched something | **Watched on** in the add, edit and finish forms: one of your services, Jellyfin, Theater or Other. Filled in for you when the title is on one of your services. Counted from Dec 2026 on |
| See which services I actually use | **Lists → Your services**: per service, what you watched on it this year, how many To Watch titles it has (click to see them) and what's leaving, with its monthly price and a verdict (Keep / $ per title / Not used). Add prices in **To Watch → My services**; tick **Shared login** for a friend's account (counts as $0) |
| Pay for one service at a time | **Lists → Your services → Rotation plan**: one paid service a month for the next few months, picked for the most To Watch titles you can't already watch for free (titles leaving soon count double), with what it would save |
| Look back day by day | **Movies** or **TV → Calendar** (next to List and Posters): a month calendar with the poster of your best-rated title each day (+N when there's more), longest streak and busiest weekday. Uses the same search and filters; tap a day to see everything from it |
| Compare with friends | **Overview → Friends**: add a friend's GitHub username (or user/repo) if they have their own WatchLog. Shows how closely your ratings match, which genres you agree on, and what they rated highly that you haven't seen (**+ To Watch**). Reads their log from their public repo, and they can read yours the same way |
| Get phone notifications | Footer → **🔔 Notifications → Turn on** (on iPhone, in the installed app). A week before a To Watch title leaves your services, and when a new season comes out. Needs a one-time setup: see **Phone notifications** below |
| See what's new on my services | **Suggested → New this week**: titles that newly showed up on your services (and what was added to Jellyfin), most popular first. Filter by service; **+ To Watch**, **Seen it** or **Not interested** |
| See what I've marked Seen it or Not interested | **Overview → Seen it** and **Overview → Not interested**: poster walls of those titles, newest first (both start closed). On Seen it, click the stars to rate (sort by rating or Unrated first). **⋯** on a poster: *Log it* / *Clear rating* / *Undo Seen it*, or *+ To Watch* / *Undo Not interested*. Undo lets a title be suggested again |
| Get ideas for what to add | **Suggested** tab: picks on your services, based on what you rated 8+. **+ To Watch** adds one; **Seen it** hides one you've already watched; **Not interested** hides it for good |
| Find anything | The **search box** at the top (or press **/**): searches every year, TV, To Watch and suggestions, by title, director, cast, genre, country, notes or service |
| See more about a title | Click its **poster or title** anywhere: plot, cast, trailer, your ratings and every time you watched it, plus where it streams |
| Fix a wrong IMDb match | Edit the `tt…` ID in the CSV, then run **Actions → Backfill IMDb details** |
| Know when a show I watch has a new season | It's automatic, for seasons **still to come**: when one is announced or gets a premiere date, it appears under **New seasons** at the top of the All and TV tabs and you get an email. When it comes out you get another email, and it shows as *out* (with **Start S…** to log it) until you start it, hide it, or 60 days pass. Seasons that were already out when you started a show, and shows that have ended, never trigger it. **Hide** removes an alert on that device. Shows whose latest season you **dropped** are skipped |
| Add a note to a movie or season | Type it in the **Note** box when you add it, finish it, or edit it (✎). Notes show under the title in the list (📝) and in the title's details, and the list search finds them. They're saved in the **My Notes** column of `movies.csv` / `tv.csv` |
| Like a title, or pick my Four Favorites | Open its details: **♡ Like** and **☆ Favorite** (up to four, a favorite is liked too). Favorites sit at the top of **Overview**, with a link to everything you've liked; ❤️ also shows next to liked titles in the lists. Saved in `data/likes.json` |
| See everything by a director or actor | Click their name in any title's details. For people you've seen at least 2 titles by (3 for actors), you get their best-known films and shows with ✓ on the ones you've seen ("you've seen 14 of 32") and **+ To Watch** on the rest. Filmographies are fetched by the daily refresh (`data/people.json`) |
| Find something like a title I liked | **More like this** at the bottom of its details (from TMDB), with ✓ on what you've seen and **+ To Watch** |
| Move to or from Letterboxd | **⇄ Letterboxd import / export** at the bottom of the page. *Export* downloads your movie log (dates, half-star ratings, rewatches, notes as reviews) and your To Watch movies as files Letterboxd imports. *Import* reads the CSVs from a Letterboxd data export (diary, watched, ratings, reviews, watchlist) and adds anything not already in WatchLog |
| Import your Netflix history | **⇪ Import watch history** at the bottom of the page. On netflix.com: Account → your profile → Viewing activity → **Download all**, then pick that file. Episodes are grouped into seasons. It shows what it'll do first: add dates to log entries that have none (only dates in the year they already count toward) and put everything you haven't logged on **Seen it**, matched on TMDB. Nothing is added to your 2026 log |
| Rate what you've seen | **Overview → Unrated**: Seen it titles with no rating yet, as posters. Click the stars (left half for ½) and the title leaves the list; *Not now* skips it there (it stays on Seen it) |
| Make lots of changes fast | Each save runs on GitHub, and a run picks up **every change waiting**, oldest first, then commits and publishes once. A burst of 20 ratings or Seen its is live in a couple of minutes. Lookups (plot, cast, theaters) only run when the batch has a new or edited entry |
| New year | On January 1 the dashboard switches to the new year. Until you log something, a banner links to last year's **Year in review** and **Top 10** (still editable). The January 1 recap includes a summary of the whole year |
| Your year at a glance | The header on All, Movies, TV and Overview: a backdrop from your top-rated title of the year, with movies, seasons, hours, your current streak and what you're still watching. Click a number to jump there |
| Accent color | The colored dots in the header: blue, red, green, purple, amber or pink for tabs, buttons and highlights. Syncs to your other devices |
| Continue watching | Top of All, Movies and TV: backdrop cards for what you've started, with Jellyfin episode progress (E6 next, 5 of 8) and Finish / Drop |
| Quick actions on any poster | **⋯** on a poster (or press and hold on a phone) in Movies/TV posters, To Watch, Suggested, New this week and Leaving soon: log it, rate or edit, log a rewatch, + To Watch, Seen it, Not interested, Next up, trailer, change poster |
| Change a poster | **⋯ → Change poster** on a log or To Watch title: pick from TMDB's other posters; it's used everywhere. Choices fill in with Refresh streaming info, or click *Get poster choices* for one title now |
| Light on your browser | Data files are reused until your data changes (the site publishes a tiny `data/version.txt`), and all the "Saving…" notices share one check instead of each re-downloading everything |
| Rate from any details window | The stars next to **Trivia** in every details window. A logged movie or season: changes its rating. On Seen it: rates it (*clear* removes it). Not seen yet: marks it Seen it with that rating. On your To Watch: opens Log it with the rating filled in |
| Overview at a glance | Overview is a set of tiles in three groups (Your year · To do · Your lists), each with its key number and a small preview. Click one and the full section opens under its row; one at a time, and the link keeps it open on refresh. There's no All tab any more: Movies opens first |
| Play your year | **Overview → Year in review → ▶ Play your 2026** (and the New-year banner on Jan 1): a tap-through slideshow of your year: totals, hours, top-rated, most-watched director, go-to genre, Top 10. Tap right/left or use the arrow keys; **Save image** makes a phone-sized picture of a slide |
| Famous lists | **Lists → Milestones**: Best Picture, Palme d'Or and Golden Lion winners and TMDB's Top 250, with how many you've seen. Click one for its posters (orange outline = on your services); ✓ Seen it / Not interested / ＋ To Watch on each. Updated monthly by Refresh streaming info |
| Poster size | **S / M / L** next to the view switch on any poster wall (Movies, TV, To Watch, Suggested, New this week, Leaving soon, Seen it). Small hides titles (hover for them). Remembered on each device |
| Didn't watch it | For Seen it titles someone else watched (e.g. from a Netflix import): **Didn't watch it** under a poster in Unrated, or in the ⋯ menu on Unrated / Seen it, takes it off Seen it. **☑ Select** in either picks many at once: *Didn't watch them* or *Not interested* |
| Seasons seen | TV shows on Seen it show how far you got (*S1–2 of 5*, *All 5*, *Seasons ?*). Click the season chips in the details window to change it. Shows with seasons left appear on the TV tab under **Pick up where you left off** with a ▶ Start button for the next season. Re-running ⇪ Import watch history fills in seasons for shows already on Seen it. Season counts come from TMDB (re-checked every 2 months) |
| Details for Seen it titles | Plot, cast, trailer and IMDb link for titles on Seen it / Unrated, kept in `data/details-seen.json` and loaded only when you open one. Filled by the daily refresh (Names and posters step), 400 a day, most recently marked first |
| Streaming on Unrated / Seen it | Posters show which of your services a title is on now (Jellyfin included); chips above filter to *On my services* or one service. The daily refresh (Names and posters step) checks about 450 titles a day, so each is re-checked every ~5 days |
| More filters | To Watch length tabs add *Over 2 hrs* and *Short series* (one season or 10 episodes or fewer). The ⚙ Filters panel (To Watch, Movies, TV) adds Language, Country and *Hide docs and shorts* (documentaries and anything under 40 min). Unrated and Seen it get a length / language / country / hide-docs row. Language comes from TMDB; older details are filled in by the daily refresh, about 900 a day |
| To Watch: Movies / TV shows | On *All*, To Watch is grouped into Movies then TV shows, each with a count and a header you can fold (remembered on this device). Works in the list and posters views |
| To Watch: seasons seen | For a show on To Watch, the details window has *Seasons seen* chips for seasons you watched before (no date, nothing logged). Saved in the new `Seen Seasons` column of `towatch.csv`; the list shows “S1 seen of 3” and the show appears under TV → Pick up where you left off |
| Recent changes | 🕘 in the header (or the footer link) lists what you changed from the site in the last 30 days, read from the GitHub issues, with **Undo** for To Watch adds/removes, Seen it / Not interested, Didn't watch, ratings and seasons on Seen it, and To Watch seasons. Log entries are changed from the log |
| Log it from any details window | **✓ Log it** next to ＋ List (or **Log again** for something already in your log) opens the log form filled in: title, year, IMDb, today's date, Watched on (Theater if it's in theaters, otherwise a service you have it on), your Seen it rating, and for TV the next season |
| Settings | *⚙ Settings* at the bottom of the page holds My services, Recent changes, Import watch history, Letterboxd import / export, Backup, accent color, Notifications, Install app and GitHub access |
| Leaving soon: ✓ Noted | Next to *Watched it* on Leaving soon. A noted title stays listed (dimmed) but drops out of the tab count; it's saved in `settings.json`, so it counts again if its leaving date changes, and the note clears once the date passes |
| Swipe | 🃏 *Swipe* on To Watch, Suggested and Overview → Unrated: one card at a time. Drag or use ← → ↑ (and 1–5 to rate on Unrated); ↶ / Backspace goes back and cancels the last change if it hasn't been sent yet |
| Ends at / bedtime | To Watch shows when each movie would end if you started now, or how many episodes fit before bed. Set your bedtime there (kept on this device); *Hide what runs past bedtime* and the picker's 🌙 *Before bed* chip use it |
| On the big screen | The daily refresh (step *Chicago rep theaters*) reads the Music Box, Gene Siskel Film Center and Doc Films calendars and writes `data/rep-theaters.json`: screenings of titles on your To Watch, favorites you rated 4.5★+, films by directors you average 4★+ on, and unseen parts of franchises you started. They show at the top of To Watch, as 🎬 badges, in the details window, and Log it picks *Theater* for a screening in the last few days. A theater whose page can't be read is skipped and noted on the card |
| Big imports go slowly on purpose | Letterboxd and watch-history imports send one batch, wait 20 seconds, then the next, with a progress bar and *Stop after this*. Keep the page open until it's done. A burst of saves in a few seconds (especially from a brand-new GitHub account) can look like spam to GitHub and get the account suspended. If you stop early, import the same files again later: what's already saved is skipped |
| See where anything streams | Every details window ends with **Where to watch**: your services first (✓), then the others, or *Not streaming right now*, with a JustWatch link. For titles not on To Watch or Suggested, the daily refresh keeps `data/where.json` (about 900 titles a day, each re-checked weekly) |
| Find your way around | Tabs: Movies, TV, To Watch, **Discover** (Suggested, New this week and Leaving soon, with their counts), Lists, Overview. Scroll down and the tabs stick to the top in a slim bar with 🔍. On a phone (and in the installed app) they move to a bar at the bottom; ⋯ More has Lists, Search and Settings |
| To Watch controls | One row: All / Movies / TV, search, **⚙ Filters** (length, my services, one service, Next up, in theaters, bedtime, genre, decade, language, country, docs and shorts) and **⋯** (Select, Swipe, List / Posters / Calendar, poster size, sort). Filters that are on show as chips you can tap to remove |
| Browse details without closing them | The details window opens as a panel on the right (a sheet from the bottom on a phone: drag it down to close). **↑ ↓** or the arrows at the top go to the previous / next title in the list you opened it from |
| Skip titles from the details panel | **🚫 Not interested** in the details panel (for anything you haven't logged or marked) marks it and opens the next title in the list, or closes the panel if it was the last one. On a To Watch title it also takes it off To Watch. 5-second Undo, and it's in Recent changes |
| Cleaner details panel | One **Where to watch** section near the top (your services first, ✓), then two button rows: links and your rating, a line, then the actions. |
| Richer search | Results show the poster, what the title is to you (logged, To Watch, Suggested, New, Seen it) and where it streams on your services. People show up too. **↑↓** to pick, **↵** opens details, **⇥** runs the quick action (Log again, Log it or ＋ To Watch). |
| Poster quick actions | Hover a poster on a computer (long-press on a phone) for ＋ To Watch, ✓ Log it / ↻ Log again and 🚫 Not interested. Works on Movies/TV/To Watch posters, Suggested, New this week, Leaving soon, More like this, people and Milestones. The ⋯ menu still has the rest. |
| Loading placeholders and empty states | Gray rows/posters while lists load. Empty lists say why and give you a button for the next step. |
| Phone-sized buttons | On phones every button and field is at least 44px tall, with a little more space between rows. |
| Skip a season | In a show's details, tap a season chip to cycle **seen ✓ → skipped → clear**. A skipped season (one you're not finishing) counts as done with: the show stops showing up under *Pick up where you left off*, and labels read e.g. "S1 of 2 · skipped S2". Works on Seen it shows and To Watch shows. |
| Tidier Movies / TV tabs | No title row (the tabs and the year banner already say where you are). Season badges sit on the poster, captions are just your stars and date, and the poster wall is grouped by month: only the current month starts open (tap a month to open or fold it; searching opens them all). Search, Filters, sort and a ▦ menu (list / posters / calendar and poster size) share one row. Unrated and Seen it moved to a **Library** row of chips under the list; tap one to open it there. They're still tiles on Overview. **Not interested** lives in Settings → Your data. |
| Less clutter | To Watch shows your services first and folds the rest into **+N more** (tap to show). Discover sections (Suggested, New this week, Leaving soon) start open when they're short, under 12 titles. Overview's Favorites is a one-line prompt until you pick some, then a slim row of four posters. |
| Coming soon quick actions | On a computer, hover a Coming soon poster for ＋ To Watch and 🚫 Not interested (no buttons under the poster). On a phone, ＋ To Watch and 🚫 sit under each poster. Not interested hides the title right away and adds it to your Not interested list. |
| Directors on Coming soon | Under each Coming soon poster: the director ("Dir. …"; TV: "Created by …"). The daily refresh looks them up on TMDB into `data/coming-crew.json`; until a director is announced it shows the actor you like instead. |
| Coming soon → To Watch | ＋ To Watch on a Coming soon poster moves it to To Watch and takes it off Coming soon (with Undo). Anything already on To Watch doesn't show on Coming soon. |
| Coming soon trailers | Coming soon is split into **Trailer out** (▶ Trailer on the poster plays it) and **No trailer yet** (folded). The daily refresh checks TMDB for trailers along with directors (same request, `data/coming-crew.json`): every 5 days while there's none, weekly after. |
| Poster colors and tilt | The details panel picks up the poster's main color (a glow, the poster's shadow and the main button), worked out in your browser. On a computer, posters tilt slightly toward the pointer. |
| Ticket stub | Logging a movie or a season with a date prints a ticket stub at the bottom for 8.5 seconds: title, date, seat (where you watched it), your stars and its number for the year. Theater logs get a red one with a punched hole. To Watch adds still get the VHS GIF. |
| Your year, Wrapped | From December (or any past year), **▶ 2026 Wrapped** in the year banner opens tap-through cards: hours, movies and seasons, biggest month, director of the year, top genre, the one you loved more than IMDb did, your go-to service, and your year in four posters. Tap right/left (or ←/→), hold to pause. |
| CRT TV mode | Settings → 📺 CRT TV mode (off by default): the whole site on an old curved TV, with scanlines, a dark rounded rim, a faint red/blue color fringe and the shrinking-line power-on flash each time the page loads. Purely a look. |
| Time machine | Movies or TV → ⏪ next to Filters: a slider through the year. Drag it back and the list, walls and calendar show only what you'd logged by that date, with the movie (or season) count and hours as of then. ◀◀ jumps to the start, NOW ▶ comes back. To Watch isn't affected. |
| Infomercial | Top of To Watch: a late-night ad for your 3 oldest unwatched titles ("Tired of scrolling for something to watch?"), each with how long it's been waiting. CALL NOW opens one of them at random; ✕ hides it for a week. |
| Year trailer | Overview → 🎬 Your year as a movie trailer: about 25 seconds full screen with letterbox bars and film grain: your movie and season counts, a poster montage, hours and top service, genre of the year, theater trips, your top-rated titles as critic quotes, and a WATCHLOG {year} finish. 🔇/🔊 Voice reads each card in a deep, slow trailer voice (your device's built-in speech; off until you turn it on). |
| Video store | Overview → 🏪 Walk the video store: a little top-down pixel store built from your library. Each aisle is one of your top 6 genres (sign + count, spines colored from the posters), your latest logs hang on the NEW ARRIVALS wall, and the clerk at the counter tells you your stats. Walk with arrow keys / WASD (or tap where to go, or the on-screen pad on a phone); walk up to a shelf and press Enter (or tap it) to browse its tapes, best rated first; click a tape for its details. |
| Service logos | A small streaming-service logo in the bottom-left corner of posters: on To Watch, Discover, New this week, Leaving soon and the infomercial it's where the title streams (your services first, "+1" if it's on more than one, faded if it's only on services you don't have); on the Movies and TV walls it's where you watched it (🎟 for theaters, nothing if you didn't record it). On those walls the logo replaces the written service chips: tap the logo or "+N" for the full list, where each service opens the title there (via JustWatch) and Jellyfin plays it. Logos come from TMDB's list of services, saved to data/providers.json by the refresh once a month. |
| Trailer feed | To Watch → 📱 Trailer feed: your list (with its current filters) as a vertical feed of trailers, one per screen. Swipe up/down (↑ ↓, J/K or the mouse wheel on a computer); trailers autoplay muted (🔇/🔊 or M). Double-tap or ☆ for Next up, ✓ to log it, ⓘ for details. |
| Fits tonight | Top of To Watch in the evening: how long until bedtime (midnight unless you change it there) and which movies finish before then, plus shows with an episode that fits, each with its "done by" time. |
| Weather picks | Top of To Watch: Chicago's current weather (Open-Meteo, free, no key, checked at most every 30 minutes) picks from your list: cozy titles when it rains, long ones when it snows, light and short when it's hot, mysteries in fog, crowd-pleasers on clear nights. A second row, "Something new on your services", does the same with your Discover picks and New this week arrivals on your services (＋ To Watch on each). Their genres come from data/genres.json, which the suggestions and New this week refreshes save. Settings → 🌧 Weather on the page (off by default) makes rain or snow fall over the site when it's really happening. |
| To Watch sections | To Watch (list and poster wall) is split into 📺 On your services, 🎟 In or coming to theaters (with its Now playing / date pill) and 🚫 Not on your services (folded at first; its header splits it into streaming elsewhere, rent or buy and not streaming). Each title appears once; Next up titles lead their section; the Movies / TV tabs, filters and sort still apply. Fold any section with its ▾ (remembered on this device). |
| Hover previews | On a computer, rest on a poster on To Watch, Discover, New this week or Leaving soon for a second and its trailer plays muted inside the poster (cropped to fit), one at a time; move away and it's a poster again. Uses trailers already on file. Settings → 🎞 Hover previews turns it off. |
| Backlog boss | To Watch → ⚔ Boss: your list as a pixel-art boss whose HP is everything left to watch (movie runtimes; for shows, the episodes in seasons you haven't seen). It remembers its HP between visits: titles that left your list since last time hit it ("It's super effective!"), new ones heal it. It gets angry below half HP and shows VICTORY if you ever clear the list. |
| TMDB link | When TMDB can't match a movie's or show's IMDb link (no poster, no details, "No poster choices"), find it on themoviedb.org and paste its TMDB link (themoviedb.org/movie/123…) in the IMDb link box under Edit. The IMDb ID stays; the site uses that TMDB entry from then on: the poster comes in right away, details and poster choices with the next refresh. Saved in settings as tmdb_links. |
| Your own poster | Change poster → Paste an image link: any https picture link (right-click an image → Copy Image Address) for titles TMDB doesn't have. It's checked by loading it, previewed, and then used everywhere like a TMDB pick; Reset to default removes it. The image stays hosted where it came from, so it can break if that site removes it. |
| Genre chips | To Watch → a row of genre chips under the search (Anime, Comedy, Action, Drama…, with counts). Tap one to filter; tap more to combine (titles in any of them); All clears. TV's combined genres are split to match movies ("Sci-Fi & Fantasy" counts as Sci-Fi and Fantasy); Anime = animated and Japanese, or tagged anime. Works with the sections, filters and every view; remembered on this device. |
| Rate them all | Movies/TV → Unrated → ⚡ Rate them all: full screen, one poster at a time. Keys 1–5 (Shift or the left half of a star for ½), I (or click the poster) flips it for the plot, director, cast, runtime and a trailer, S skip, D don't remember (off Unrated without a rating), W didn't watch it, ← back. Ratings wait on your device and save to GitHub as ONE change every 50 and when you close, so hundreds of ratings don't hit GitHub's limit on making issues. If GitHub says no, they stay queued and retry automatically (2, 5, 15, 30, 60 min, and on your next visit). |
| Ticket chest | Overview → Ticket chest: a pixel-art treasure chest with your stub count for the year. Click it (or Tab + Enter) and the lid swings open with light beams and sparkles, stubs fly out, then all your tickets appear by month. The chest closes again when you close the window. |
| Coming soon countdowns | Each upcoming title shows "in 6 days" (red in release week) and a 📅 button that saves the release day to your calendar (.ics). Titles stay a week after release as **Out now 🎉**. |
| Theater mode | When a trailer plays, the page goes dark and your posters drift slowly behind it. |
| Pick for me reel | The 🎲 picker spins like a slot machine and the winner pops in a gold frame. |
| Seasonal touches | Snow on the year banner in December, a pumpkin-orange glow on posters in October, and a warmer, dimmer look after your bedtime. Turn off in Settings. |
| VHS loading | While the lists load, a VHS tape rewinds. |
| Release dates | Movie details show **Released** (TMDB's date) and the US theater date when it's different. The daily refresh fills them in for movies saved earlier, 500 a day, your logged movies first. |
| This or that | Overview → Top 10 → **⚖️ Rank by picking**: pick the better of two to settle ties between titles with the same stars (about log₂ of the tie size per title, usually 10–20 picks). The result is a Top 10 draft; Save keeps it. Wrapped's "year in four" follows your saved Top 10. |
| Double-tap to like | Double-tap (or double-click) a poster for a heart burst; it's added to your liked titles. Again to unlike. One tap still opens the details, a quarter second later. |
| Quieter To Watch rows | On a computer, ☆ / Watched it / ✎ only show when you hover a row (a ★ Next up star always shows). |
| Watched on breakdown | Overview → Breakdown has a **Watched on** chart (All / Movies / TV) of the titles where you recorded Watched on when logging; titles without it aren't counted. Hover a bar for hours; click it for the titles. |
| Where you watched it | Each line in a title's **Your history** ends with where you watched it ("on Hulu", "🎟 in theaters") when you recorded Watched on. |
| Shelf view | ▦ menu → 📚 Shelf on Movies / TV: titles as DVD spines (colored by poster, taller = longer) on a shelf per month. Hover pulls a spine out and shows the cover. |
| Couch mode | To Watch → ⋯ → 📺 Couch mode: full screen, big posters, rows for Next up, To Watch, Suggested and New this week. Arrow keys move, ↵ plays the trailer, i opens details, Esc exits. |
| Person pages | Your average for them, your favorite of theirs, what to watch next, and a timeline of their work (filled = seen, gold = your favorite). |
| VHS covers | Settings → 📼 VHS covers (on by default): poster walls on Movies, TV, To Watch, Leaving soon and Discover look like VHS boxes: a black side band, light scanlines and worn edges. On the Movies and TV walls (things you've logged), hover a poster (long-press on a phone) and the tape slides out of the box: upright, with the poster as its label, the title on the spine and a spinning reel in the window. On the Movies and TV walls your rating sits on the bottom of the tape ("Not rated" if none) and under the poster it just says "Watched <date>"; with VHS covers off the stars go back under the poster. The last poster in a row slides it out to the left. |
| VCR log | Logging something you watched at home drops its tape (poster label) into a VCR at the bottom of the screen: LOAD → ▶ PLAY, with the title, date, where, stars and its number for the year underneath. Theater logs keep the red ticket stub. Click to dismiss. |
| Be Kind, Rewind | Logging a rewatch plays a quick rewind over the page (◀◀ REW) and the VCR counts back before PLAY. With VHS covers on, movies you've seen more than once get a blue "Rewound ×N" sticker on the Movies wall. |
| Video store aisle | To Watch → ⋯ → Show as → 🏪 Aisle: your list as video store shelves, one per service (your services first) with a hanging sign and count. Same filters and search; click a box for its details. |
| Channel surf | Discover → 📺 Channel surf: every pick full screen, one per "channel" with static between them. ← → or swipe to change channel, Enter (or ＋ To Watch) adds it, Details opens it, Esc closes. |
| Rental case details | Settings → 📼 Rental case details (off by default): the details panel looks like a 90s video store rental case: black plastic case, a cream sleeve with a green "WATCHLOG VIDEO" store label on the poster, a heavy uppercase title, credits between two rules and a BE KIND · REWIND sticker at the bottom. Everything in the panel still works the same. |
| Drive-in trailers | Settings → 🚗 Drive-in trailers (on by default): ▶ Trailer on Coming soon plays at a drive-in: night sky with twinkling stars, the trailer on a big outdoor screen on two posts, and a row of parked cars in front. Other trailers keep the regular theater mode. |
| Easter egg | Type ↑ ↑ ↓ ↓ ← → ← → B A anywhere (not in a text box) and the site flashes into 8-bit mode: pixel fonts, a purple game palette, hard shadows, square corners, blocky posters and a PLAYER 1 counter. Type it again or reload to go back. Needs a keyboard. |
| Poster wall: all of the year | Under the last month on the Overview poster wall, **All of 2026** opens the whole year on one wall: dated titles in the order you watched them, then the ones with no date. Follows the All / Movies / TV filter |
| Find duplicates | **Fix-ups → Duplicates**: the same movie logged twice (not marked Rewatch, or on the same date) or the same season logged twice. Edit, delete, or mark *Not a duplicate* |
| Better suggestions | Titles you rate **4★ or more on your Seen it list** are used for Suggested, alongside your log |
| See my year as posters | **Overview → Poster wall**: everything you watched that year in order, grouped by month, with All / Movies / TV. Click a poster for its details |
| Make a list (Bond marathon, Comedy specials…) | **Lists** tab → **＋ New list**. Add titles with the box on the list (it suggests everything WatchLog knows, or type anything) or with **＋ List** on any title's details. Each list shows how many you've watched, with ✓ on the watched ones and filters for *To watch* / *Watched*. **Remove titles** and **✎** (rename or delete) are on the list |
| Log from the IMDb or Letterboxd app on my iPhone | Set up the **WatchLog** Shortcut once (below), then **Share → WatchLog** in the app: the dashboard opens with the Add form filled in (Movie or TV Show, picked for you; switch to **To Watch** if you haven't seen it yet) |

The GitHub issue forms (**Issues → New issue**) do the same as the dashboard buttons and work as a backup.

### The iPhone Share shortcut (once, about 2 minutes)
1. Open the **Shortcuts** app → **＋** (new shortcut) → name it **WatchLog**.
2. Tap **ⓘ** (or the name at the top → **Details**) → turn on **Show in Share Sheet**. Under *Receives*, keep **URLs** and **Text** (turn the rest off).
3. Add the action **URL Encode** (it uses *Shortcut Input*).
4. Add the action **URL** and type `https://YOURNAME.github.io/WatchLog/?add=`, then insert the variable **URL Encoded Text** right after the `=`.
5. Add the action **Open URLs**. Done.

Now in IMDb, Letterboxd, TMDB, or anywhere with a link or a title, tap **Share → WatchLog**. It reads the title, the year, whether it's a movie or a series, and the IMDb ID when there is one. Letterboxd's short `boxd.it` links don't include the name, so it uses the title from the shared text instead.
The shortcut opens WatchLog in **Safari**, not the Home Screen app (iPhone doesn't let shortcuts open those), so save your GitHub token in Safari once as well. On Android, the installed app shows up in the share sheet by itself.

## Extra details
- Movies also store **Genre, Director, Actors, Runtime and IMDb Rating** from OMDb (filled in when you add a movie, or by **Actions → Backfill IMDb details** for older ones). TV seasons store Genre and IMDb Rating.
- [`data/details.json`](data/details.json) holds the **plot, tagline, cast, director/creator and trailer** for each title, from TMDB (OMDb as a fallback). New titles get theirs when you add them; anything missing is filled in by the daily refresh and by **Backfill IMDb details**.
- [`data/new-arrivals.csv`](data/new-arrivals.csv) is **New this week**. Streaming services don't publish what they add, so once a week the job takes a snapshot of each of your services' catalogue (the 400 most popular movies and 400 shows on each, from TMDB/JustWatch) and lists what wasn't there the week before. `data/arrivals-seen.json` is that snapshot. The very first run only takes the snapshot. Now and then a title that was already there but just became popular enough to make the top 400 shows up too.
- [`data/details.json`](data/details.json): for each title, the plot, tagline, cast, director or creator and trailer (TMDB), plus the age rating, writers, keywords, collection, original title, awards and Rotten Tomatoes / Metacritic scores (OMDb, from IMDb), and for TV the number of seasons and episodes (used for **hours of TV** in the year in review). New titles get all of it when they're saved; older ones are brought up to date 250 a day by the daily refresh (or run **Actions → Backfill IMDb details** to speed it up).
- [`data/theaters.json`](data/theaters.json): To Watch movies that are **in US theaters** (🎬, linking to Fandango for showtimes), **coming to theaters** (with the date), or **just out to rent or buy** (shown only if it isn't on one of your services). From TMDB's US release dates; checked by the daily refresh and when you add a movie to To Watch. The **🎬 In theaters** chip on To Watch filters to those.
- [`data/leaving.json`](data/leaving.json): what's **leaving** your services in the next 30 days and what's **arriving** on them, from the [Streaming Availability API](https://www.movieofthenight.com/about/api) (only dates the services have announced). Checked by the daily refresh when the `STREAMING_AVAILABILITY_KEY` secret is set. `data/theaters.json` also has premiere dates for the shows on your To Watch list (`shows`), used by the calendar.
- `data/details-similar.json` (the "More like this" lists), `data/details-seen-similar.json` and `data/details-extra-similar.json` (the same for Seen it and Leaving soon titles), `data/leaving-posters.json` and `data/play-posters.json`: split out of the bigger files so the page opens faster, especially on a phone. They load after the page is up or when something needs them; a details window only fetches the "More like this" file for its own kind of title.
- `data/details-extra.json`: plot, cast, genre, length, age rating and IMDb / Rotten Tomatoes ratings for the **Leaving soon** titles that aren't anywhere else in WatchLog. Kept apart so the page only loads it when you open one of those titles. Filled by the daily refresh (about 400 titles a day, so a new batch is complete within a few days); titles drop out once they leave the list.
- [`data/collections.json`](data/collections.json): every film in each collection you've watched from (James Bond, Fast & Furious…), so a title's details can show *you've seen 7 of 25* and make the whole collection into a List.
- [`data/new-seasons.json`](data/new-seasons.json): upcoming seasons of shows you've logged (and not dropped): *announced*, *premieres on a date*, then *out* once it airs. Seasons already out when first seen are ignored. Checked by the daily refresh; the first run only takes stock, so emails start from the next change.
- [`data/lists.json`](data/lists.json): your lists. Saved from the dashboard (each change is a **Save list** issue); titles without an IMDb ID or poster are looked up when the list is saved.
- [`data/settings.json`](data/settings.json) holds the streaming services you use (set from the dashboard's **My services**).
- **Refresh streaming info** runs daily. When a To Watch title becomes available on one of your services, it gets a **NEW** badge for a week and the workflow opens (and closes) an issue that mentions you, so GitHub emails you.

## Phone notifications

Once, on your Mac: open **Terminal** and run

```
openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt | pbcopy
```

That makes a private key and copies it (nothing is shown). On GitHub: **Settings → Secrets and variables → Actions → New repository secret**,
name `VAPID_PRIVATE_KEY`, paste, save. Then **Actions → Refresh streaming info → Run workflow** once, so the page gets the matching public key.

Then on each device: footer → **🔔 Notifications → Turn on notifications**. On iPhone this only works in the installed app
(Safari → Share → Add to Home Screen, then open WatchLog from the Home Screen). You get a test notification right away.
The daily refresh sends: a week's warning before a To Watch title leaves one of your services (unless it's on another one of yours too),
and new seasons the day they come out. Each is sent once; more than four at a time are rolled into one. Devices are kept in
`data/push-subs.json`; **Turn off** removes one.

## Jellyfin
The Jellyfin server is only reachable on the home Wi-Fi, so GitHub can't see it. Instead, a small script on the Mac
checks it **once a week** and uploads `data/jellyfin.json`: the titles from the **To Watch** list and **Suggested** picks
that are on the server, plus what was added to the server that week. Neither the server's address nor its full library goes to GitHub. The dashboard then:
- shows a **▶ Jellyfin** badge on those titles (To Watch, Suggested, the detail panel and the picker), which opens the title on the server.
  The first click asks for the server address and saves it in that browser only.
- counts Jellyfin as one of **My services**, for sorting, **On my services** and **🎲 Pick for me**.
- emails you (**Actions → Jellyfin update**) when something on your To Watch list newly shows up on the server.
- lists what was added to the server that week under **Suggested → New this week** (this part does publish those titles).
- **every evening**, sends what you finished watching on the server in the last 30 days (movies, and seasons with every episode played) to
  `data/jellyfin-plays.json`. They show at the top of Overview, Movies and TV as **Watched on Jellyfin**: **Log it…** opens the usual form with
  the date and **Watched on: Jellyfin** filled in (finishing it if you'd started it, marking a rewatch), **Ignore** hides ones you only watched part of, and **Not me** hides plays by someone else.
  It also sends how far you are into seasons you're partway through, for *6 of 10 episodes* under **Still watching**.
  Already-installed Macs need `bash mac/install.sh` once more to get this (press Return to keep each answer, and N to keep the saved password and token).

**Setup (once, on the Mac):**
1. Make a GitHub token for uploading: GitHub → your picture → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
   Repository access: **Only select repositories → WatchLog**. Permissions: **Contents → Read and write**. Copy the token.
2. Open **Terminal**, type `bash ` (with a space), drag `mac/install.sh` into the window, press Return, and answer the questions
   (Jellyfin address, username, password, the token). The password and token go into the Mac's **Keychain**.
3. It runs the first sync right away (be on the home Wi-Fi).

After that it tries every evening at 7:30 and syncs if it's been a week. If the Mac is asleep or away, it tries again the next evening.
Sync by hand any time: `bash ~/Library/Application\ Support/WatchLog/watchlog-jellyfin.sh --now`.
The log is `~/Library/Application Support/WatchLog/jellyfin.log`. The weekly **Health check** emails you if it hasn't synced in 3 weeks.
To remove it: `bash mac/uninstall.sh`.

## Automatic jobs
| Workflow | When | What it does |
|---|---|---|
| **Refresh streaming info** | Daily (~4 AM US Central) | Updates where each To Watch title streams; emails you when one lands on your services; checks for **new seasons** of your shows (and emails you about any); fills in missing plots, cast and trailers. Once a week it also refreshes **Suggested** picks and **New this week** |
| **Monthly recap** | 1st of each month (~7 AM) | Emails last month's highlights: what you watched, top rated, still watching, what's on your services, suggestions |
| **Jellyfin update** | When the Mac uploads (weekly) | Emails you when a To Watch title is newly on Jellyfin |
| **Update WatchLog** | Sundays | Copies the newest dashboard and scripts from the original WatchLog (copies only; never your data) |
| **Health check** | Mondays (~8 AM) | Checks the OMDb and TMDB keys, that streaming info is fresh, the data files, failed runs and that the dashboard loads. **Emails only if something is wrong** |

Every job can also be run by hand from the **Actions** tab. Suggestions come from TMDB's recommendations for movies you rated 8 or higher and shows you finished with an 8+ or are watching now, limited to your services: up to 12 movies and 8 TV shows, shown in separate sections on the **Suggested** tab; **Seen it** and **Not interested** both hide one for good (stored as `seen` and `dismissed` in `data/settings.json`). Neither changes what the picks are based on, which is only your ratings.

## How it works
- **Speed.** Rarely opened features (Wrapped, This or that, Couch mode, the year trailer, the video store, the trailer feed, the boss fight, Channel surf) live in `extras.js`, which loads the first time you open one (or quietly, once the page has been idle a while). On a first visit `details.json` and `hidden.json`, the two biggest startup files, arrive just after the page is up. Poster walls use smaller poster images (the details window keeps the big ones), only new posters get their buttons and logos, off-screen Overview cards aren't drawn until you scroll near them, and the service and Seen it lookups the walls make thousands of times are worked out once. Upload `extras.js` next to `index.html` whenever either changes.
- The dashboard creates a GitHub issue; **Save entry from issue** (`.github/workflows/add-movie.yml`) runs `scripts/watchlog.py`, which checks it, looks the title up on OMDb, updates the CSV, comments, closes the issue, and redeploys the dashboard.
- Only issues opened by the repo owner are processed.
- GitHub keeps only one save waiting at a time, so when you save several things quickly one can be skipped. Each save therefore finishes by looking for any WatchLog issue that's still open with no reply and starting it (these runs are named **Picked up #…**). Nothing gets lost; it can just take an extra minute.
- The OMDb key is the `OMDB_API_KEY` repository secret. Streaming availability uses the `TMDB_API_KEY` secret: the data is **JustWatch's**, provided through TMDB's watch-providers API (JustWatch must be credited, which the dashboard does). This product uses the TMDB API but is not endorsed or certified by TMDB. The dashboard's GitHub token is a fine-grained token (this repo only, Issues: read and write) saved in each browser.
