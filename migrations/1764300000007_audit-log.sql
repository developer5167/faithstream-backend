-- Up Migration
-- Audit log: who did what, from where, for every admin action and the
-- user actions that move money or change payout details. Append-only.

ALTER TABLE admin_actions RENAME COLUMN admin_id TO actor_id;
-- Keep records after an account is deleted (users are anonymised, but
-- never let a delete erase who did something).
ALTER TABLE admin_actions DROP CONSTRAINT admin_actions_admin_id_fkey;
ALTER TABLE admin_actions
  ALTER COLUMN action_type SET NOT NULL,
  ALTER COLUMN target_id TYPE text USING target_id::text,   -- payout requests have integer ids
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN created_at SET NOT NULL,
  ADD COLUMN actor_type text NOT NULL DEFAULT 'admin' CHECK (actor_type IN ('admin', 'user', 'advertiser', 'system')),
  ADD COLUMN target_type text,
  ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN ip inet,
  ADD COLUMN request_id text;

CREATE INDEX admin_actions_created_at_idx ON admin_actions (created_at DESC);
CREATE INDEX admin_actions_actor_idx ON admin_actions (actor_id, created_at DESC);
CREATE INDEX admin_actions_target_idx ON admin_actions (target_type, target_id);

CREATE FUNCTION admin_actions_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'admin_actions is append-only';
END $$;

CREATE TRIGGER admin_actions_append_only
  BEFORE UPDATE OR DELETE ON admin_actions
  FOR EACH ROW EXECUTE FUNCTION admin_actions_append_only();

-- Down Migration
DROP TRIGGER admin_actions_append_only ON admin_actions;
DROP FUNCTION admin_actions_append_only();
DROP INDEX admin_actions_target_idx;
DROP INDEX admin_actions_actor_idx;
DROP INDEX admin_actions_created_at_idx;
ALTER TABLE admin_actions
  DROP COLUMN request_id,
  DROP COLUMN ip,
  DROP COLUMN metadata,
  DROP COLUMN target_type,
  DROP COLUMN actor_type,
  ALTER COLUMN created_at DROP NOT NULL,
  ALTER COLUMN created_at TYPE timestamp USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN target_id TYPE uuid USING (CASE WHEN target_id ~* '^[0-9a-f-]{36}$' THEN target_id::uuid END),
  ALTER COLUMN action_type DROP NOT NULL;
ALTER TABLE admin_actions RENAME COLUMN actor_id TO admin_id;
ALTER TABLE admin_actions ADD CONSTRAINT admin_actions_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES users(id) NOT VALID;
