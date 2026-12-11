"""Write deploy/site/data/details.json: what the game detail view shows besides the live numbers
(description, cover picture, release date, tags, screenshots, languages, achievements, DLC, age).

    python tools/build_details.py

Reads only the CSVs in tables/, so it needs no database. These facts rarely change; the live
numbers (owners, players, price, reviews) come from games.json, which the refresh rewrites.
"""
import csv
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
T = ROOT / "tables"
OUT = ROOT / "deploy" / "site" / "data" / "details.json"


def rows(name):
    with open(T / name, encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f)


CDN = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/"


def short(url):
    """Steam picture URLs without the common prefix (the site adds it back) and the cache query."""
    url = (url or "").split("?")[0]
    return url[len(CDN):] if url.startswith(CDN) else url


def main():
    d = {}
    for r in rows("vw_dim_game_media.csv"):
        d[r["app_id"]] = {
            "desc": r["short_description"] or "",
            "img": short(r["header_image"]),
            "released": r["release_date"] or "",
            "age": int(float(r["required_age"] or 0)),
            "web": r["website"] or "",
            "tags": [], "shots": [], "multi": False,
            "languages": 0, "achievements": 0, "dlc": 0,
        }
    tags = defaultdict(list)
    for r in rows("vw_bridge_game_tag.csv"):
        tags[r["app_id"]].append((int(float(r["votes"] or 0)), r["tag"]))
    for k, v in tags.items():
        if k in d:
            d[k]["tags"] = [t for _, t in sorted(v, reverse=True)[:8]]
    for r in rows("vw_bridge_game_category.csv"):
        if r["app_id"] in d and r["category"] in ("Multi-player", "Online PvP", "Online Co-op", "MMO"):
            d[r["app_id"]]["multi"] = True
    for r in rows("vw_dim_game.csv"):
        if r["app_id"] in d:
            d[r["app_id"]]["languages"] = int(float(r["n_languages"] or 0))
            d[r["app_id"]]["achievements"] = int(float(r["achievements_total"] or 0))
    for r in rows("vw_bridge_game_dlc.csv"):
        if r["app_id"] in d:
            d[r["app_id"]]["dlc"] += 1
    for r in rows("vw_fact_screenshot.csv"):
        if r["app_id"] in d:
            d[r["app_id"]]["shots"].append(short(r["path_thumbnail"]))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    tmp.replace(OUT)
    print(f"{OUT.relative_to(ROOT)}: {len(d)} games")


if __name__ == "__main__":
    main()
