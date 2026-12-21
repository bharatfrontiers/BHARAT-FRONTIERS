ALTER TABLE sources ADD COLUMN excerpt TEXT NOT NULL DEFAULT '';
ALTER TABLE sources ADD COLUMN source_host TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_sources_article_verified
ON sources(article_id, verified, source_host);

CREATE INDEX IF NOT EXISTS idx_article_evidence_article_paragraph
ON article_evidence(article_id, paragraph_no);
