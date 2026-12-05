-- SteamScope: verification queries + primary/foreign keys
-- Run AFTER steamscope_db.py has loaded the tables
BEGIN;

-- Fix date format so the fact_player_snapshot can link to dim_date
ALTER TABLE fact_player_snapshot
  ALTER COLUMN date_key TYPE text
  USING to_char(to_date(date_key::text, 'YYYYMMDD'), 'YYYY-MM-DD');

-- vw_bridge_game_category has 199 exact duplicate rows (controller-support
-- categories listed twice by the Store API). Remove them so the primary key can be added.
CREATE TEMP TABLE _cat AS SELECT DISTINCT app_id, category FROM vw_bridge_game_category;
TRUNCATE vw_bridge_game_category;
INSERT INTO vw_bridge_game_category SELECT app_id, category FROM _cat;
DROP TABLE _cat;

-- Primary Keys
ALTER TABLE dim_date                          ADD PRIMARY KEY (date_key);
ALTER TABLE dim_store                         ADD PRIMARY KEY (store_id);
ALTER TABLE vw_dim_game                       ADD PRIMARY KEY (app_id);
ALTER TABLE vw_fact_game_snapshot             ADD PRIMARY KEY (app_id);
ALTER TABLE vw_fact_price                     ADD PRIMARY KEY (app_id, country_code);
ALTER TABLE vw_fact_review                    ADD PRIMARY KEY (recommendation_id);
ALTER TABLE vw_fact_achievement               ADD PRIMARY KEY (app_id, name);
ALTER TABLE vw_fact_age_rating                ADD PRIMARY KEY (app_id, board);
ALTER TABLE fact_player_snapshot              ADD PRIMARY KEY (app_id, snapshot_utc);
ALTER TABLE fact_competitor_metrics           ADD PRIMARY KEY (app_id);
ALTER TABLE map_wikidata_game                 ADD PRIMARY KEY (app_id);
ALTER TABLE bridge_game_store                 ADD PRIMARY KEY (app_id, store_id);
ALTER TABLE vw_bridge_game_genre              ADD PRIMARY KEY (app_id, genre);
ALTER TABLE vw_bridge_game_category           ADD PRIMARY KEY (app_id, category);
ALTER TABLE vw_bridge_game_tag                ADD PRIMARY KEY (app_id, tag);
ALTER TABLE vw_bridge_game_language           ADD PRIMARY KEY (app_id, language);
ALTER TABLE vw_bridge_game_developer          ADD PRIMARY KEY (app_id, developer);
ALTER TABLE vw_bridge_game_publisher          ADD PRIMARY KEY (app_id, publisher);
ALTER TABLE vw_bridge_game_content_descriptor ADD PRIMARY KEY (app_id, descriptor_id);
ALTER TABLE vw_bridge_game_dlc                ADD PRIMARY KEY (app_id, dlc_app_id);
ALTER TABLE agg_genre_overlap                 ADD PRIMARY KEY (genre);
ALTER TABLE agg_publisher_overlap             ADD PRIMARY KEY (publisher);

-- Foreign Keys
ALTER TABLE vw_fact_game_snapshot             ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE vw_fact_price                     ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE vw_fact_review                    ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE vw_fact_achievement               ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE vw_fact_age_rating                ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE fact_player_snapshot              ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE fact_competitor_metrics           ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE map_wikidata_game                 ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE bridge_game_store                 ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE vw_bridge_game_genre              ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE vw_bridge_game_category           ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE vw_bridge_game_tag                ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE vw_bridge_game_language           ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE vw_bridge_game_developer          ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE vw_bridge_game_publisher          ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE vw_bridge_game_content_descriptor ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);
ALTER TABLE vw_bridge_game_dlc                ADD FOREIGN KEY (app_id) REFERENCES vw_dim_game (app_id);

-- Foreign key to the store dimension
ALTER TABLE bridge_game_store                 ADD FOREIGN KEY (store_id) REFERENCES dim_store (store_id);

-- Foreign keys to the date dimension
ALTER TABLE vw_fact_game_snapshot             ADD FOREIGN KEY (date_key) REFERENCES dim_date (date_key);
ALTER TABLE vw_fact_price                     ADD FOREIGN KEY (date_key) REFERENCES dim_date (date_key);
ALTER TABLE vw_fact_review                    ADD FOREIGN KEY (date_key) REFERENCES dim_date (date_key);
ALTER TABLE fact_player_snapshot              ADD FOREIGN KEY (date_key) REFERENCES dim_date (date_key);

-- Indexes for the website's queries (api.py)
CREATE INDEX IF NOT EXISTS ix_game_name_lower ON vw_dim_game (lower(name));
CREATE INDEX IF NOT EXISTS ix_snapshot_revenue ON vw_fact_game_snapshot (est_revenue_owners_usd DESC, total_reviews DESC);
CREATE INDEX IF NOT EXISTS ix_price_country ON vw_fact_price (country_code);

COMMIT;