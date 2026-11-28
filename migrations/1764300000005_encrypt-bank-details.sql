-- Up Migration
-- Bank account, UPI id and PAN are now stored encrypted by the API
-- (AES-256-GCM, "v1:..." values), which are longer than the old columns.
ALTER TABLE artist_bank_details
  ALTER COLUMN upi_id TYPE text,
  ALTER COLUMN account_number TYPE text,
  ALTER COLUMN pan_number TYPE text;

-- Down Migration
-- Not reversible without decrypting the values first; widening is harmless.
