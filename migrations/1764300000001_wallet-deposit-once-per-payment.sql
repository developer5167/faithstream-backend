-- Up Migration
-- A Razorpay payment may be credited to an advertiser wallet only once.
CREATE UNIQUE INDEX IF NOT EXISTS wallet_tx_deposit_reference_uniq
  ON wallet_transactions (reference_id)
  WHERE type = 'DEPOSIT';

-- Down Migration
DROP INDEX IF EXISTS wallet_tx_deposit_reference_uniq;
