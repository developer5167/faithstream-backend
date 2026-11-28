-- Up Migration
-- user.service.deleteAccount sets subscriptions.updated_at, but the column
-- is missing from the 2026-04-27 schema, so the UPDATE (and the whole
-- account-deletion transaction) fails. IF NOT EXISTS keeps this safe on
-- databases where it was added by hand.
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS updated_at timestamp DEFAULT now();

-- Down Migration
ALTER TABLE subscriptions DROP COLUMN IF EXISTS updated_at;
