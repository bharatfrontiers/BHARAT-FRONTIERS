ALTER TABLE article_evidence ADD COLUMN source_number INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_article_evidence_article_paragraph_source_number
  ON article_evidence(article_id, paragraph_no, source_number);
