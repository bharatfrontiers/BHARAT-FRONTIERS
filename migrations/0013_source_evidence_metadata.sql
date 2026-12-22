-- The generation and publication endpoints persist the retrieved evidence text
-- and final publisher host for each source. These columns were referenced by
-- application code but were missing from the original sources table schema.
ALTER TABLE sources ADD COLUMN excerpt TEXT NOT NULL DEFAULT '';
ALTER TABLE sources ADD COLUMN source_host TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_sources_url ON sources(url);
