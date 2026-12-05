"""Load every CSV in tables/ into the steamscope Postgres database.

    python steamscope_db.py
    then run steamscope_setup.sql (keys and indexes)

Settings come from .env (see .env.example). If DB_PASSWORD is not set you are asked for it.
"""
import os
from getpass import getpass
from pathlib import Path

import pandas as pd
from dotenv import load_dotenv
from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL

load_dotenv()
TABLES_DIR = Path(__file__).parent / "tables"

engine = create_engine(URL.create(
    "postgresql+psycopg2",
    username=os.getenv("DB_USER", "postgres"),
    password=os.getenv("DB_PASSWORD") or getpass("Postgres password: "),
    host=os.getenv("DB_HOST", "localhost"),
    port=int(os.getenv("DB_PORT", "5432")),
    database=os.getenv("DB_NAME", "steamscope"),
))

files = [f for f in sorted(TABLES_DIR.glob("*.csv")) if not f.name.startswith("_")]

# Drop the old tables first (CASCADE also removes the keys from an earlier steamscope_setup.sql run),
# so this script can be run again whenever the data changes.
with engine.begin() as conn:
    for f in files:
        conn.execute(text(f'DROP TABLE IF EXISTS "{f.stem}" CASCADE'))

for f in files:
    # utf-8-sig strips the byte-order mark at the start of the exported CSVs,
    # so the first column is named app_id and not "﻿app_id"
    df = pd.read_csv(f, encoding="utf-8-sig")
    df.to_sql(f.stem, engine, if_exists="replace", index=False, chunksize=5000)
    print(f"{f.stem}: {len(df)} rows loaded")
