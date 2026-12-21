ALTER TABLE automation_locks ADD COLUMN owner_token TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_automation_locks_lease_until
  ON automation_locks(lease_until);
