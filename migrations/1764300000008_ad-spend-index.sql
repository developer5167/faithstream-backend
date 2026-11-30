-- Up Migration
-- Today's spend per ad is computed from the ledger (daily budgets).
CREATE INDEX wallet_transactions_ad_day_idx ON wallet_transactions (ad_id, created_at) WHERE ad_id IS NOT NULL;

-- Down Migration
DROP INDEX wallet_transactions_ad_day_idx;
