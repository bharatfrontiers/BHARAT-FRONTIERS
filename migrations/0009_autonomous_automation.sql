CREATE TABLE IF NOT EXISTS automation_locks (
  lock_key TEXT PRIMARY KEY,
  lease_until TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS editorial_reports (
  id TEXT PRIMARY KEY,
  generated_at TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  summary_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_editorial_reports_generated_at
  ON editorial_reports(generated_at DESC);
