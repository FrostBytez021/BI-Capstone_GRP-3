"""SteamScope API for the McReg Analytics website.

    python api.py            ->  http://127.0.0.1:8000  (docs at /docs)

Database settings come from .env (see .env.example). If DB_PASSWORD is not set
you are asked for it once at start-up.

The live-price endpoints call Steam's public store API and do not need the
database, so the live pricing dashboard works even before Postgres is set up.

Everything else is kept live too: while api.py runs it refreshes owners, revenue,
reviews, prices and players online from Steam and SteamSpy every REFRESH_HOURS
hours (default 6, set 0 to turn it off). See refresh_data.py.
"""
import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from getpass import getpass

import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL

import refresh_data

load_dotenv()

# ---------------------------------------------------------------- database
_engine = None
_engine_lock = threading.Lock()


def engine():
    global _engine
    with _engine_lock:
        if _engine is None:
            password = os.getenv("DB_PASSWORD") or getpass("Postgres password: ")
            _engine = create_engine(URL.create(
                "postgresql+psycopg2",
                username=os.getenv("DB_USER", "postgres"),
                password=password,
                host=os.getenv("DB_HOST", "localhost"),
                port=int(os.getenv("DB_PORT", "5432")),
                database=os.getenv("DB_NAME", "steamscope"),
            ), pool_pre_ping=True)
    return _engine


def query(sql, **params):
    try:
        with engine().connect() as conn:
            return [dict(r) for r in conn.execute(text(sql), params).mappings()]
    except Exception as exc:  # report a clear message instead of a stack trace
        raise HTTPException(503, f"Database unavailable: {exc.__class__.__name__}") from exc


app = FastAPI(title="SteamScope API")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST"])

# One row per game: the columns every dashboard reads.
GAMES_SQL = """
    SELECT g.app_id, g.name, g.is_paid, g.price_tier, g.release_year, g.metacritic_score,
           g.windows, g.mac, g.linux, g.developer, g.publisher,
           COALESCE(gen.genres, ARRAY[]::text[]) AS genres,
           COALESCE(p.initial_price, s.list_price_usd) AS price_usd,
           p.final_price AS us_final, p.discount_percent AS us_discount,
           s.owners_min, s.owners_max, s.owners_mid, s.est_revenue_owners_usd,
           s.total_reviews, s.pct_positive_rated, s.review_score_desc,
           c.on_epic, c.steam_ccu_now, c.publisher_on_epic, c.poach_risk_score, c.giveaway_profile,
           COALESCE(st.stores, ARRAY[]::bigint[]) AS stores
    FROM vw_dim_game g
    LEFT JOIN vw_fact_game_snapshot s USING (app_id)
    LEFT JOIN fact_competitor_metrics c USING (app_id)
    LEFT JOIN vw_fact_price p ON p.app_id = g.app_id AND p.country_code = 'us'
    LEFT JOIN (SELECT app_id, array_agg(DISTINCT genre ORDER BY genre) AS genres
               FROM vw_bridge_game_genre GROUP BY app_id) gen ON gen.app_id = g.app_id
    LEFT JOIN (SELECT app_id, array_agg(DISTINCT store_id ORDER BY store_id) AS stores
               FROM bridge_game_store GROUP BY app_id) st ON st.app_id = g.app_id
"""


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/games")
def games():
    rows = query(GAMES_SQL + " ORDER BY g.app_id")
    dates = query("SELECT MIN(date_key) AS d0, MAX(date_key) AS d1 FROM vw_fact_game_snapshot")[0]
    stores = query("SELECT store_id, store, role, owner FROM dim_store ORDER BY store_id")
    refreshed = _last_refresh()
    return {"source": "api", "data_from": str(dates["d0"]), "data_to": str(dates["d1"]),
            "refresh_running": refresh_data.status["running"],
            "refreshed_at": refreshed.isoformat() if refreshed else None,
            "refresh_hours": REFRESH_HOURS, "games": rows, "stores": stores}


@app.get("/api/top-games")
def top_games(limit: int = 10):
    # Owner brackets tie, so rank by estimated revenue and break ties on review count (KPI spec).
    return query(GAMES_SQL + """
        WHERE g.is_paid = 1
        ORDER BY s.est_revenue_owners_usd DESC NULLS LAST, s.total_reviews DESC NULLS LAST
        LIMIT :limit
    """, limit=max(1, min(limit, 100)))


@app.get("/api/search")
def search(q: str = Query(..., min_length=1, max_length=80)):
    return query("""
        SELECT app_id, name, publisher, release_year
        FROM vw_dim_game
        WHERE name ILIKE :pattern
        ORDER BY name
        LIMIT 20
    """, pattern=f"%{q}%")


# ---------------------------------------------------------------- live Steam prices
STORE = "https://store.steampowered.com/api"
COUNTRIES = {"us", "gb", "de", "jp", "br", "ph"}  # the regions in vw_fact_price
CACHE_SECONDS = 600                               # Steam rate-limits, so cache for 10 minutes
_cache = {}
_cache_lock = threading.Lock()


def _steam_get(path, params):
    url = f"{STORE}/{path}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"User-Agent": "SteamScope-BI/1.0"})
    with urllib.request.urlopen(req, timeout=20) as res:
        return json.loads(res.read().decode("utf-8"))


def _cached(key, fetch):
    now = time.time()
    with _cache_lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < CACHE_SECONDS:
            return hit[1]
    value = fetch()
    with _cache_lock:
        _cache[key] = (now, value)
    return value


def _price_batch(ids, cc):
    def fetch():
        data = _steam_get("appdetails", {"appids": ",".join(map(str, ids)), "cc": cc,
                                         "filters": "price_overview"})
        out = {}
        for app_id, entry in data.items():
            po = (entry.get("data") or {}).get("price_overview") if entry.get("success") else None
            if isinstance(po, dict):
                out[app_id] = {
                    "currency": po.get("currency"),
                    "initial": po.get("initial", 0) / 100,
                    "final": po.get("final", 0) / 100,
                    "discount_percent": po.get("discount_percent", 0),
                }
            else:  # free, delisted or region-locked
                out[app_id] = None
        return out
    return _cached(("prices", cc, tuple(ids)), fetch)


@app.get("/api/live-prices")
def live_prices(appids: str = Query(..., description="Comma-separated Steam app ids, at most 200"),
                cc: str = "us"):
    cc = cc.lower()
    if cc not in COUNTRIES:
        raise HTTPException(400, f"cc must be one of {sorted(COUNTRIES)}")
    try:
        ids = sorted({int(x) for x in appids.split(",") if x.strip()})[:200]
    except ValueError:
        raise HTTPException(400, "appids must be numbers")
    prices = {}
    try:
        for i in range(0, len(ids), 50):
            prices.update(_price_batch(ids[i:i + 50], cc))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise HTTPException(502, f"Steam store API unavailable: {exc}") from exc
    return {"cc": cc, "fetched_at": int(time.time()), "prices": prices}


@app.get("/api/steam-specials")
def steam_specials(cc: str = "us"):
    """Games Steam itself is featuring as specials right now (whole store, not only our 990)."""
    cc = cc.lower()
    if cc not in COUNTRIES:
        raise HTTPException(400, f"cc must be one of {sorted(COUNTRIES)}")
    try:
        data = _cached(("specials", cc), lambda: _steam_get("featuredcategories", {"cc": cc}))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise HTTPException(502, f"Steam store API unavailable: {exc}") from exc
    items = (data.get("specials") or {}).get("items", [])
    return {"cc": cc, "fetched_at": int(time.time()), "items": [{
        "app_id": it.get("id"), "name": it.get("name"),
        "discount_percent": it.get("discount_percent"),
        "original": (it.get("original_price") or 0) / 100,
        "final": (it.get("final_price") or 0) / 100,
        "currency": it.get("currency"),
        "discount_expiration": it.get("discount_expiration"),
    } for it in items]}


# ---------------------------------------------------------------- automatic refresh
REFRESH_HOURS = float(os.getenv("REFRESH_HOURS", "6") or 0)


def _last_refresh():
    try:
        return refresh_data.last_success(engine())
    except Exception:
        return None


def _run_refresh():
    try:
        refresh_data.refresh(engine(), log=lambda m: print("[refresh]", m, flush=True))
    except Exception as exc:
        print("[refresh] failed:", exc, flush=True)


def _scheduler():
    time.sleep(5)
    while True:
        last = _last_refresh()
        due = last is None or (time.time() - last.timestamp()) > REFRESH_HOURS * 3600
        if due and not refresh_data.status["running"]:
            print("[refresh] starting a live data refresh (takes about 10 to 15 minutes)", flush=True)
            _run_refresh()
        time.sleep(600)


@app.on_event("startup")
def _start_scheduler():
    if REFRESH_HOURS > 0:
        threading.Thread(target=_scheduler, daemon=True).start()


@app.get("/api/refresh-status")
def refresh_status():
    last = _last_refresh()
    return dict(refresh_data.status, refresh_hours=REFRESH_HOURS,
                last_success_at=last.isoformat() if last else refresh_data.status["last_success_at"])


@app.post("/api/refresh")
def refresh_now():
    """Start a refresh now, in the background. Poll /api/refresh-status to follow it."""
    if refresh_data.status["running"]:
        return {"started": False, "reason": "already running"}
    engine()  # ask for the password here, not inside the thread
    threading.Thread(target=_run_refresh, daemon=True).start()
    return {"started": True}


if __name__ == "__main__":
    engine()  # ask for the password before the server starts, if .env has none
    uvicorn.run(app, host="127.0.0.1", port=8000)
