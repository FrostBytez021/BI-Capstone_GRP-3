"""Refresh the SteamScope database with live data from Steam and SteamSpy.

    python refresh_data.py          run one refresh now (about 10 to 15 minutes)

api.py also runs this by itself in the background (every REFRESH_HOURS hours, default 6),
so normally you only start api.py.

What it updates for the 990 games in vw_dim_game:
  - owners (SteamSpy), and so estimated revenue      -> vw_fact_game_snapshot
  - review totals and Steam's review score (Steam)   -> vw_fact_game_snapshot
  - store prices in 6 regions (Steam)                -> vw_fact_price
  - players online right now (Steam Web API)         -> fact_player_snapshot, fact_competitor_metrics

The CSVs in tables/ only seed the database with the list of games and their details; the first
refresh replaces all of their numbers with live ones. Every refresh is also appended to fact_game_snapshot_history (for trends) and logged in refresh_log.
"""
import json
import os
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from sqlalchemy import text

COUNTRIES = {"us": "USD", "gb": "GBP", "de": "EUR", "jp": "JPY", "br": "BRL", "ph": "PHP"}
UNITS_PER_REVIEW = 40          # same review multiplier as the original scrape (Boxleiter method)
UA = {"User-Agent": "SteamScope-BI/1.0 (academic study)"}

# Shared with api.py for /api/refresh-status
status = {"running": False, "step": "", "done": 0, "total": 0,
          "last_success_at": None, "last_error": None, "started_at": None}
_lock = threading.Lock()


# ------------------------------------------------------------------ HTTP helpers
def get_json(url, params=None, timeout=30, tries=3):
    if params:
        url += "?" + urllib.parse.urlencode(params)
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as res:
                return json.loads(res.read().decode("utf-8"))
        except Exception:
            if attempt == tries - 1:
                raise
            time.sleep(3 * (attempt + 1))


class Throttle:
    """At most one request every `gap` seconds, across threads."""
    def __init__(self, gap):
        self.gap, self.next, self.lock = gap, 0.0, threading.Lock()

    def wait(self):
        with self.lock:
            now = time.time()
            if now < self.next:
                time.sleep(self.next - now)
            self.next = max(now, self.next) + self.gap


# ------------------------------------------------------------------ sources
def fetch_steamspy(ids, log):
    """Owners, SteamSpy price and positive/negative counts. 'all' pages are sorted by owners and
    allow one request a minute; games not found there are looked up one by one.
    If SteamSpy does not answer, the refresh carries on without it: games keep their last known
    owners, and prices, reviews and players online are still updated."""
    want, found = set(ids), {}
    for page in range(0, 8):
        _step(f"SteamSpy owners, page {page + 1}", len(found), len(want))
        try:
            data = get_json("https://steamspy.com/api.php", {"request": "all", "page": page}, timeout=90)
        except Exception as exc:
            log(f"SteamSpy page {page + 1} unavailable ({exc}); keeping the last known owners")
            if not found:
                return found          # SteamSpy is down: skip the one-by-one lookups too
            break
        if not data:
            break
        for k, v in data.items():
            if int(k) in want:
                found[int(k)] = v
        if want <= set(found):
            break
        time.sleep(61)
    missing = [i for i in ids if i not in found][:300]
    failures = 0
    for n, app_id in enumerate(missing):
        _step("SteamSpy owners, single games", n, len(missing))
        try:
            found[app_id] = get_json("https://steamspy.com/api.php", {"request": "appdetails", "appid": app_id})
            failures = 0
        except Exception as exc:
            log(f"SteamSpy {app_id}: {exc}")
            failures += 1
            if failures >= 5:         # five misses in a row: SteamSpy is not answering, stop asking
                log("SteamSpy is not answering; skipping the remaining one-by-one lookups")
                break
        time.sleep(1.1)
    return found


def fetch_prices(paid_ids, log):
    """Steam store prices per region, 50 games per request."""
    out = {cc: {} for cc in COUNTRIES}
    batches = [paid_ids[i:i + 50] for i in range(0, len(paid_ids), 50)]
    total, n = len(batches) * len(COUNTRIES), 0
    for cc in COUNTRIES:
        for batch in batches:
            _step("Steam store prices", n, total)
            n += 1
            try:
                data = get_json("https://store.steampowered.com/api/appdetails",
                                {"appids": ",".join(map(str, batch)), "cc": cc, "filters": "price_overview"})
                for k, entry in data.items():
                    po = (entry.get("data") or {}).get("price_overview") if entry.get("success") else None
                    if isinstance(po, dict):
                        out[cc][int(k)] = (po.get("initial", 0) / 100, po.get("final", 0) / 100,
                                           po.get("discount_percent", 0), po.get("currency") or COUNTRIES[cc])
            except Exception as exc:
                log(f"prices {cc}: {exc}")
            time.sleep(1.5)
    return out


def _parallel(label, ids, fn, gap, workers=4):
    throttle, results, done = Throttle(gap), {}, [0]

    def run(app_id):
        throttle.wait()
        try:
            results[app_id] = fn(app_id)
        except Exception:
            pass
        done[0] += 1
        if done[0] % 25 == 0:
            _step(label, done[0], len(ids))

    _step(label, 0, len(ids))
    with ThreadPoolExecutor(workers) as pool:
        list(pool.map(run, ids))
    return results


def fetch_reviews(ids):
    def one(app_id):
        d = get_json(f"https://store.steampowered.com/appreviews/{app_id}",
                     {"json": 1, "language": "all", "purchase_type": "all", "num_per_page": 0})
        q = d.get("query_summary") or {}
        if not d.get("success") or "total_reviews" not in q:
            return None
        return (q.get("total_positive", 0), q.get("total_negative", 0), q.get("total_reviews", 0),
                q.get("review_score_desc"))
    return _parallel("Steam reviews", ids, one, gap=0.3)


def fetch_players(ids):
    def one(app_id):
        d = get_json("https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/",
                     {"appid": app_id})
        r = d.get("response") or {}
        return r.get("player_count") if r.get("result") == 1 else None
    return _parallel("Players online", ids, one, gap=0.15)


# ------------------------------------------------------------------ database
def _step(step, done, total):
    with _lock:
        status.update(step=step, done=done, total=total)


def _exists(conn, table):
    return conn.execute(text("SELECT to_regclass(:t) IS NOT NULL"), {"t": f"public.{table}"}).scalar()


def prepare(conn):
    """The history and log tables."""
    if not _exists(conn, "fact_game_snapshot_history"):
        conn.execute(text("CREATE TABLE fact_game_snapshot_history AS "
                          "SELECT *, now()::timestamptz AS refreshed_at FROM vw_fact_game_snapshot WHERE false"))
    conn.execute(text("""CREATE TABLE IF NOT EXISTS refresh_log (
        id serial PRIMARY KEY, started_at timestamptz, finished_at timestamptz,
        status text, games_updated int, message text)"""))


def last_success(engine):
    with engine.begin() as conn:
        if not _exists(conn, "refresh_log"):
            return None
        return conn.execute(text("SELECT max(finished_at) FROM refresh_log WHERE status = 'ok'")).scalar()


def _owners(s):
    try:
        lo, hi = [int(x.strip().replace(",", "")) for x in str(s).split("..")]
        return lo, hi
    except Exception:
        return None


def refresh(engine, log=print):
    """Run one full refresh. Returns the number of games updated."""
    with _lock:
        if status["running"]:
            raise RuntimeError("A refresh is already running")
        status.update(running=True, last_error=None, started_at=datetime.now(timezone.utc).isoformat(),
                      step="Starting", done=0, total=0)
    started = datetime.now(timezone.utc)
    try:
        with engine.begin() as conn:
            prepare(conn)
            games = conn.execute(text("SELECT app_id, is_paid FROM vw_dim_game ORDER BY app_id")).all()
            old = {r.app_id: r for r in conn.execute(text("SELECT * FROM vw_fact_game_snapshot")).all()}
        ids = [g.app_id for g in games]
        paid_ids = [g.app_id for g in games if int(g.is_paid) == 1]

        spy = fetch_steamspy(ids, log)
        prices = fetch_prices(paid_ids, log)
        reviews = fetch_reviews(ids)
        players = fetch_players(ids)

        _step("Saving to the database", 0, len(ids))
        now = datetime.now(timezone.utc)
        date_key = now.strftime("%Y-%m-%d")
        snap_rows = []
        for g in games:
            o = old.get(g.app_id)
            sp = spy.get(g.app_id) or {}
            own = _owners(sp.get("owners")) or ((o.owners_min, o.owners_max) if o else (None, None))
            us = prices["us"].get(g.app_id)
            spy_price = (int(sp["initialprice"]) / 100) if str(sp.get("initialprice", "")).isdigit() else None
            price = us[0] if us else (spy_price if spy_price is not None else (o.list_price_usd if o else 0))
            if int(g.is_paid) != 1:
                price = 0.0
            rv = reviews.get(g.app_id)
            if rv:
                pos, neg, tot, desc = rv
            elif sp.get("positive") is not None:
                pos, neg = int(sp.get("positive") or 0), int(sp.get("negative") or 0)
                tot, desc = pos + neg, (o.review_score_desc if o else None)
            else:
                pos, neg, tot, desc = ((o.total_positive, o.total_negative, o.total_reviews, o.review_score_desc)
                                       if o else (0, 0, 0, None))
            mid = (own[0] + own[1]) / 2 if own[0] is not None else None
            units = (tot or 0) * UNITS_PER_REVIEW
            snap_rows.append({
                "app_id": g.app_id, "date_key": date_key, "list_price_usd": price,
                "owners_min": own[0], "owners_max": own[1], "owners_mid": mid,
                "est_revenue_owners_usd": (mid * price) if mid is not None else None,
                "est_revenue_reviews_usd": units * price if price else None,
                "est_units_from_reviews": units,
                "total_reviews": tot, "total_positive": pos, "total_negative": neg,
                "pct_positive_rated": (pos / tot) if tot else None, "review_score_desc": desc,
            })

        with engine.begin() as conn:
            conn.execute(text("""
                UPDATE vw_fact_game_snapshot SET date_key = :date_key, list_price_usd = :list_price_usd,
                  owners_min = :owners_min, owners_max = :owners_max, owners_mid = :owners_mid,
                  est_revenue_owners_usd = :est_revenue_owners_usd, est_revenue_reviews_usd = :est_revenue_reviews_usd,
                  est_units_from_reviews = :est_units_from_reviews, total_reviews = :total_reviews,
                  total_positive = :total_positive, total_negative = :total_negative,
                  pct_positive_rated = :pct_positive_rated, review_score_desc = :review_score_desc
                WHERE app_id = :app_id"""), snap_rows)
            conn.execute(text("INSERT INTO fact_game_snapshot_history SELECT *, :ts FROM vw_fact_game_snapshot"),
                         {"ts": now})

            price_rows = [{"app_id": a, "cc": cc, "cur": p[3], "ini": p[0], "fin": p[1], "disc": p[2], "dk": date_key}
                          for cc, by in prices.items() for a, p in by.items()]
            if price_rows:
                conn.execute(text("""UPDATE vw_fact_price SET currency = :cur, initial_price = :ini, final_price = :fin,
                    discount_percent = :disc, date_key = :dk WHERE app_id = :app_id AND country_code = :cc"""), price_rows)
                conn.execute(text("""INSERT INTO vw_fact_price (app_id, country_code, currency, initial_price,
                    final_price, discount_percent, date_key)
                    SELECT :app_id, :cc, :cur, :ini, :fin, :disc, :dk WHERE NOT EXISTS (
                      SELECT 1 FROM vw_fact_price WHERE app_id = :app_id AND country_code = :cc)"""), price_rows)

            ccu = [{"app_id": a, "n": n} for a, n in players.items() if n is not None]
            if ccu:
                # date_key is text 'YYYY-MM-DD' after steamscope_setup.sql, a YYYYMMDD number before it
                dtype = conn.execute(text("""SELECT data_type FROM information_schema.columns
                    WHERE table_name = 'fact_player_snapshot' AND column_name = 'date_key'""")).scalar()
                dk = date_key if dtype == "text" else int(now.strftime("%Y%m%d"))
                stamp = now.strftime("%Y-%m-%dT%H:%MZ")
                conn.execute(text("""INSERT INTO fact_player_snapshot (app_id, date_key, snapshot_utc, player_count)
                    SELECT :app_id, :dk, :ts, :n WHERE NOT EXISTS (
                      SELECT 1 FROM fact_player_snapshot WHERE app_id = :app_id AND snapshot_utc = :ts)"""),
                    [dict(r, dk=dk, ts=stamp) for r in ccu])
                conn.execute(text("""UPDATE fact_competitor_metrics c SET steam_ccu_now = :n,
                    ccu_per_1m_owners = CASE WHEN s.owners_mid > 0 THEN round((:n / s.owners_mid * 1e6)::numeric, 1) END
                    FROM vw_fact_game_snapshot s WHERE s.app_id = c.app_id AND c.app_id = :app_id"""), ccu)

            msg = f"SteamSpy {len(spy)}, reviews {len(reviews)}, prices {sum(len(v) for v in prices.values())}, players {len(ccu)}"
            conn.execute(text("""INSERT INTO refresh_log (started_at, finished_at, status, games_updated, message)
                VALUES (:s, :f, 'ok', :n, :m)"""), {"s": started, "f": datetime.now(timezone.utc), "n": len(snap_rows), "m": msg})
        log("Refresh finished: " + msg)
        with _lock:
            status.update(last_success_at=datetime.now(timezone.utc).isoformat(), step="Done")
        return len(snap_rows)
    except Exception as exc:
        with _lock:
            status.update(last_error=f"{exc.__class__.__name__}: {exc}", step="Failed")
        try:
            with engine.begin() as conn:
                conn.execute(text("""CREATE TABLE IF NOT EXISTS refresh_log (id serial PRIMARY KEY,
                    started_at timestamptz, finished_at timestamptz, status text, games_updated int, message text)"""))
                conn.execute(text("""INSERT INTO refresh_log (started_at, finished_at, status, games_updated, message)
                    VALUES (:s, :f, 'error', 0, :m)"""), {"s": started, "f": datetime.now(timezone.utc), "m": str(exc)[:500]})
        except Exception:
            pass
        raise
    finally:
        with _lock:
            status["running"] = False


if __name__ == "__main__":
    from getpass import getpass
    from dotenv import load_dotenv
    from sqlalchemy import create_engine
    from sqlalchemy.engine import URL

    load_dotenv()
    eng = create_engine(URL.create(
        "postgresql+psycopg2", username=os.getenv("DB_USER", "postgres"),
        password=os.getenv("DB_PASSWORD") or getpass("Postgres password: "),
        host=os.getenv("DB_HOST", "localhost"), port=int(os.getenv("DB_PORT", "5432")),
        database=os.getenv("DB_NAME", "steamscope")))

    def progress():
        while status["running"] or not status["started_at"]:
            time.sleep(10)
            if status["running"]:
                print(f"  {status['step']}: {status['done']}/{status['total']}", flush=True)

    threading.Thread(target=progress, daemon=True).start()
    n = refresh(eng)
    print(f"Updated {n} games.")
