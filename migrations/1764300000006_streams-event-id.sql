-- Up Migration
-- Plays are recorded from a Redis Stream with at-least-once delivery; the
-- stream entry id makes a re-delivered play a no-op instead of a double count.
ALTER TABLE streams ADD COLUMN event_id text;
CREATE UNIQUE INDEX streams_event_id_key ON streams (event_id);

-- Down Migration
DROP INDEX IF EXISTS streams_event_id_key;
ALTER TABLE streams DROP COLUMN IF EXISTS event_id;
