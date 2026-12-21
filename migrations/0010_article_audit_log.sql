CREATE TABLE IF NOT EXISTS article_audit_log (
  id TEXT PRIMARY KEY,
  article_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  action TEXT NOT NULL,
  before_json TEXT NOT NULL,
  after_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(article_id) REFERENCES articles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_article_audit_article_created
  ON article_audit_log(article_id, created_at DESC);
