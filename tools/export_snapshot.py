"""Write the dashboards' data as static JSON files, so the website can be hosted without api.py.

    python tools/export_snapshot.py                  -> deploy/site/data/
    python tools/export_snapshot.py --out some/dir   -> somewhere else
    python tools/export_snapshot.py --skip-steam     -> games and status only (no Steam price calls)

Run it from the project folder, with Postgres running and .env filled in (the same setup as api.py).
It reuses the queries in api.py, so the files hold exactly what the API would have returned:

    games.json        every game with its numbers (what /api/games returns)
    status.json       when the data was last refreshed
    prices-<cc>.json  Steam prices for every paid game in each of the 6 regions
    specials-<cc>.json  Steam's featured specials in each region

The GitHub workflow .github/workflows/refresh-data.yml runs this every 12 hours.
If something fails, the old file is kept: a file is only replaced once its new version is complete.
"""
import argparse
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from fastapi.encoders import jsonable_encoder  # noqa: E402

import api  # noqa: E402  (the same module the website's API runs)

HOURS = float(os.getenv("SNAPSHOT_HOURS", "12"))


def write(out, name, obj):
    tmp = out / (name + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(jsonable_encoder(obj), f, separators=(",", ":"), ensure_ascii=False)
    os.replace(tmp, out / name)
    print(f"wrote {name} ({(out / name).stat().st_size / 1024:.0f} KB)", flush=True)


def with_retries(fn, tries=3, wait=5):
    for attempt in range(tries):
        try:
            return fn()
        except Exception as exc:
            if attempt == tries - 1:
                raise
            print(f"  retry after error: {exc}", flush=True)
            time.sleep(wait * (attempt + 1))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "deploy" / "site" / "data"))
    ap.add_argument("--skip-steam", action="store_true")
    ap.add_argument("--gap", type=float, default=1.5, help="seconds between Steam requests")
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    # 1. games + status (must succeed, otherwise nothing is replaced)
    data = api.games()
    if not data["games"]:
        sys.exit("No games came back from the database, so nothing was written.")
    data.update(source="snapshot", refresh_running=False, refresh_hours=HOURS,
                exported_at=datetime.now(timezone.utc).isoformat())
    write(out, "games.json", data)
    write(out, "status.json", {"refreshed_at": data["refreshed_at"], "data_to": data["data_to"], "refresh_hours": HOURS,
                               "exported_at": data["exported_at"], "games": len(data["games"])})
    if args.skip_steam:
        return

    # 2. Steam prices for every paid game, per region
    paid = [g["app_id"] for g in data["games"] if g.get("is_paid") in (1, True)]
    problems = []
    for cc in sorted(api.COUNTRIES):
        prices = {}
        try:
            for i in range(0, len(paid), 50):
                prices.update(with_retries(lambda: api._price_batch(paid[i:i + 50], cc)))
                time.sleep(args.gap)
            write(out, f"prices-{cc}.json", {"cc": cc, "fetched_at": int(time.time()), "prices": prices})
        except Exception as exc:
            problems.append(f"prices-{cc}")
            print(f"! prices-{cc} not updated, keeping the old file: {exc}", flush=True)

        # 3. Steam's featured specials
        try:
            write(out, f"specials-{cc}.json", with_retries(lambda: api.steam_specials(cc)))
        except Exception as exc:
            problems.append(f"specials-{cc}")
            print(f"! specials-{cc} not updated, keeping the old file: {exc}", flush=True)
        time.sleep(args.gap)

    if problems:
        print("Finished with problems:", ", ".join(problems))
    else:
        print("Done.")


if __name__ == "__main__":
    main()
