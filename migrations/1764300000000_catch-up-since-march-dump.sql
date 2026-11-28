-- Up Migration
-- Objects the code started using after the 2026-03-23 dump (force-update
-- config, account deletion). Written with IF NOT EXISTS so it is safe on
-- production, where some or all of these may already exist.

CREATE TABLE IF NOT EXISTS app_configs (
  key        varchar(100) PRIMARY KEY,
  value      jsonb        NOT NULL,
  updated_at timestamp    DEFAULT now()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_deleted boolean DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at timestamp;

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS updated_at timestamp DEFAULT now();

-- Down Migration
ALTER TABLE subscriptions DROP COLUMN IF EXISTS updated_at;
ALTER TABLE users DROP COLUMN IF EXISTS deleted_at;
ALTER TABLE users DROP COLUMN IF EXISTS is_deleted;
DROP TABLE IF EXISTS app_configs;
