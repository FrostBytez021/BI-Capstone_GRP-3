# McReg Analytics website · SteamScope

Company site plus the SteamScope dashboards (client: Steam; Epic is the competitor comparison).

## Run it

```bash
python -m venv .venv
.venv\Scripts\activate            # Windows  (macOS/Linux: source .venv/bin/activate)
pip install -r requirements.txt
copy .env.example .env            # then put your Postgres password in .env

python steamscope_db.py           # load tables/*.csv into Postgres (database: steamscope)
psql -U postgres -d steamscope -f steamscope_setup.sql   # keys + indexes
python api.py                     # http://127.0.0.1:8000  (API docs at /docs)
```

Then open `index.html`, or serve the folder: `python -m http.server 5500` and go to http://localhost:5500.

## Everything is live

Every dashboard reads live data from `api.py`, so keep it running while you use the site. If it is not
running, the dashboards show a notice saying so (there is no offline copy).

- **Owners, estimated revenue, reviews, prices in 6 regions and players online** are refreshed from
  SteamSpy, the Steam store and the Steam Web API by `refresh_data.py`. `api.py` runs it by itself when
  it starts and then every `REFRESH_HOURS` hours (in `.env`, default 6; `0` turns it off). One refresh
  takes about 10 to 15 minutes because SteamSpy allows one big request a minute.
- The sidebar shows when the data was last updated and has a **Refresh now** button
  (`POST /api/refresh`; progress at `GET /api/refresh-status`). The page reloads when it finishes.
- **Prices & sales** asks Steam directly through `api.py` every 10 minutes.
- Every refresh is kept in `fact_game_snapshot_history` (for trends) and logged in `refresh_log`.
- The CSVs in `tables/` only seed the database (the game list, genres, stores and so on). The first
  refresh replaces all their numbers with live ones. You can also run one by hand: `python refresh_data.py`.

## Pages

`index.html` holds two pages, switched by the URL hash (`site.js`):

- **Home** (`#home`, `#about-us` … `#steamscope`, `#contact`): the company site, one scrolling page.
- **SteamScope dashboard** (`#dashboard`, `#dash-*`): one dashboard at a time, picked from a left sidebar
  that can be collapsed to icons (on phones it is a drop-down menu). Long tables show 10 rows at a time.
  Each dashboard is titled with the question Steam (the client) asks, and opens with the answer.

| Tab | Question | Id | Script | Data |
|---|---|---|---|---|
| Game Explorer | Which games are people into? | `#dash-games` | `dash-games.js` | live + `data/details.json` |
| My games | Is my game on sale? | `#dash-favorites` | `dash-games.js` | live + sale calendar |
| Overview | What does Steam want to know? | `#dashboard` | `dash-start.js` | live + sale calendar |
| Revenue & KPIs | Where does Steam's revenue come from? | `#dash-kpi` | `dash-kpi.js` | live |
| Prices & sales | What is on sale right now? | `#dash-live` | `dash-live.js` | live Steam store API via `api.py` |
| Market & genres | Which genres and publishers lead the market? | `#dash-market` | `dash-market.js` | live |
| Steam vs rival stores | Where could rival stores take sales from Steam? | `#dash-rivals` | `dash-rivals.js` | live players + `bridge_game_store`, `fact_competitor_metrics` |
| Models & what-if | What drives purchases and ratings? | `#dash-models` | `dash-models.js` | live (models refit in the browser) |
| All games table | Every game, filterable, CSV export | `#dash-explorer` | `dash-explorer.js` | live |

**Game details:** clicking a game anywhere opens a pop-up (`SteamScope.openGame(id)`) with cover, description,
release date, developer/publisher, tags, owners, players online, ratings, price and sale status, platforms,
languages, achievements, DLC and screenshots. Description, cover, tags and screenshots come from
`data/details.json`, built by `python tools/build_details.py` from `tables/vw_dim_game_media.csv` and
`tables/vw_fact_screenshot.csv` (both from the October Steam scrape; the workflow rebuilds the file).

**Favorites and sale alerts:** the star on any game saves it in the visitor's browser (localStorage, no account).
*My games* sorts saved games into on sale now, sale soon (a Steam seasonal sale within 14 days) and later,
shows a pop-up note when a saved game goes on sale, and can send browser notifications if the visitor allows them.
Sale dates live in `SALES` in `dash-live.js`.

**Models:** (1) linear regression of log(owners) for paid games on price, rating, age, multiplayer, languages,
Mac/Linux, achievements and genres; (2) logistic regression of "80%+ positive reviews" on the same traits
(without rating). Both are fitted on the current data each time the page loads; the what-if form scores a
described game with both.

**Rival stores:** the store list comes from `dim_store` (Steam, Epic, GOG). Epic has data (274 games,
via Wikidata). GOG has none yet: run `epic_integration.py` locally (GOG catalogue + IsThereAnyDeal are
blocked from the cloud) and load its rows into `bridge_game_store` with `store_id = 3`; the dashboard
picks them up with no code change. To add another store (e.g. Microsoft Store, Humble), add a row to
`dim_store` with `role = competitor` and its games to `bridge_game_store`.

KPI definitions (one place: `assets/js/data.js`, `SteamScope.kpi`), matching the paper. The values are recomputed from live data:

- **Paid** = `is_free = 0` and SteamSpy initial price > 0 (`vw_dim_game.is_paid`): 747 paid, 243 other.
- **US price** = `vw_fact_price` US initial price, falling back to the SteamSpy list price.
- **Estimated revenue** = `est_revenue_owners_usd` (owner midpoint × US price, gross).
- **Top 10** ranked by revenue, ties broken by `total_reviews` (owner brackets tie).
- **Genre medians** only for genres with 10+ games.

## Adding a dashboard

1. Add a `<section id="dash-yourname" class="section dash">` inside `#view-dash` in `index.html`,
   copying the structure of `#dash-kpi` (`.dash-head`, `.findings`, `.kpi-row`,
   `.panel-grid`, `.panel`). Title it with the question it answers. Any id starting with `dash-`
   becomes its own page automatically.
2. Create `assets/js/dash-yourname.js` and add a `<script>` tag for it at the end of `index.html`.
3. In it, call `SteamScope.loadGames().then(function (data) { ... })`. `data.games` has one row per
   game (columns listed in `GAMES_SQL` in `api.py`). Draw bars with
   `SSCharts.hbar(element, rows, { title, valueLabel })`; format with `SteamScope.fmt`.
4. Need another table (e.g. Epic overlap, reviews)? Add an endpoint in `api.py`. To keep it live,
   update that table in `refresh()` in `refresh_data.py`.
5. Add a link in the sidebar (`.side-nav`), in the **SteamScope Dashboard** menu, and a card on the Overview.
   To open a game's details from your dashboard, call `SteamScope.openGame(appId)`.

## API endpoints (`api.py`)

| Endpoint | What it returns |
|---|---|
| `GET /api/games` | all 990 games, one row each (feeds every dashboard) |
| `GET /api/top-games?limit=10` | top paid games by revenue |
| `GET /api/search?q=` | name search |
| `GET /api/live-prices?appids=1,2&cc=us` | current Steam prices (cached 10 min, max 200 ids) |
| `GET /api/steam-specials?cc=us` | games Steam is featuring as specials now |
| `GET /api/refresh-status` | whether a data refresh is running, its progress, last update |
| `POST /api/refresh` | start a data refresh now |

Regions: us, gb, de, jp, br, ph. Steam sale dates are in `SALES` at the top of `dash-live.js`;
add new ones when Valve announces them.

## Folder layout

```
index.html               page structure only
assets/css/site.css      company site styles (unchanged look)
assets/css/dashboards.css dashboard styles
assets/js/               site.js (nav), data.js (data + KPIs), charts.js, dash-*.js
assets/img, assets/fonts images and the VT323 font (were inlined as base64 before)
tables/                  the 22 CSV tables (seed data)
api.py                   the API, plus the automatic refresh
refresh_data.py          pulls live data from Steam and SteamSpy into Postgres
steamscope_db.py, steamscope_setup.sql, steamscope_schema_pg.pgerd
```

## Changes in this revision

- Everything is live: owners, revenue, KPIs, reviews, prices and players online refresh automatically.
  The October snapshot and the offline copy (`data/snapshot.js`) are gone.

- Dashboards are a separate page from the company home page, with a collapsible sidebar, an Overview of client
  questions, and auto-written key findings.
- Split the 1.4 MB single file into page, styles, scripts and assets (the logo was embedded three times).
- `api.py` and `steamscope_db.py` read `.env` instead of always prompting; added `requirements.txt` and `.env.example`.
- `steamscope_setup.sql` failed on the `vw_bridge_game_category` primary key (199 exact duplicate rows);
  it now removes them first. Added indexes for the site's queries.
- CSVs are read with `utf-8-sig` so the byte-order mark never ends up in a column name.
- Top games are ranked by revenue (ties by reviews) instead of owner brackets, which tie.
- `.venv` and `.env` are no longer shipped in the zip (rebuild the venv with `requirements.txt`).
- The "Get in touch" button still has no real address: set it in `index.html` (search for TODO).
