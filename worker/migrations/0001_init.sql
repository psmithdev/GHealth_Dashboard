-- One number per day, metric and source. A missing row means "no reading", never zero.
CREATE TABLE daily_metrics (
  date       TEXT    NOT NULL, -- local calendar day, YYYY-MM-DD
  metric     TEXT    NOT NULL, -- unit is part of the name, e.g. weight_kg
  source     TEXT    NOT NULL, -- 'google-health' is written only by the sync
  value      REAL    NOT NULL,
  updated_at INTEGER NOT NULL, -- epoch ms
  PRIMARY KEY (date, metric, source)
) WITHOUT ROWID;

-- Everything that isn't one number a day: sleep sessions, workouts, check-ins, labs, settings.
CREATE TABLE records (
  kind       TEXT    NOT NULL,
  id         TEXT    NOT NULL,
  date       TEXT,             -- local calendar day, or NULL for settings
  source     TEXT    NOT NULL,
  updated_at INTEGER NOT NULL, -- epoch ms; the newest edit wins
  data       TEXT    NOT NULL, -- JSON
  PRIMARY KEY (kind, id)
);
CREATE INDEX records_by_date ON records (kind, date);

-- The sync's own bookkeeping, including the encrypted Google key.
CREATE TABLE sync_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
