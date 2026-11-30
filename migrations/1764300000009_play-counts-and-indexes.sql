-- Up Migration
-- Reads that showed play counts aggregated the whole streams table on every
-- request (and had no index to help), so pages slowed down as plays grew
-- and the connection pool ran dry under load. Keep a per-song total instead,
-- maintained by the play recorder, and index the lookups.

ALTER TABLE songs ADD COLUMN play_count bigint NOT NULL DEFAULT 0;
UPDATE songs s SET play_count = c.n
FROM (SELECT song_id, count(*) AS n FROM streams GROUP BY song_id) c
WHERE c.song_id = s.id;

-- Plays: per song (detail, trending window), per month (payouts, stats)
CREATE INDEX streams_song_played_idx ON streams (song_id, played_at);
CREATE INDEX streams_played_at_idx ON streams (played_at);

-- Catalogue lookups by artist / album, and "most played"
CREATE INDEX songs_artist_status_idx ON songs (artist_user_id, status);
CREATE INDEX songs_album_idx ON songs (album_id) WHERE album_id IS NOT NULL;
CREATE INDEX songs_approved_plays_idx ON songs (play_count DESC, created_at DESC) WHERE status = 'APPROVED';
CREATE INDEX albums_artist_status_idx ON albums (artist_user_id, status);

-- Search uses ILIKE '%term%': trigram indexes make that indexable
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX songs_title_trgm_idx ON songs USING gin (title gin_trgm_ops);
CREATE INDEX albums_title_trgm_idx ON albums USING gin (title gin_trgm_ops);
CREATE INDEX users_name_trgm_idx ON users USING gin (name gin_trgm_ops);
CREATE INDEX artist_profiles_name_trgm_idx ON artist_profiles USING gin (artist_name gin_trgm_ops);

-- Down Migration
DROP INDEX artist_profiles_name_trgm_idx;
DROP INDEX users_name_trgm_idx;
DROP INDEX albums_title_trgm_idx;
DROP INDEX songs_title_trgm_idx;
DROP INDEX albums_artist_status_idx;
DROP INDEX songs_approved_plays_idx;
DROP INDEX songs_album_idx;
DROP INDEX songs_artist_status_idx;
DROP INDEX streams_played_at_idx;
DROP INDEX streams_song_played_idx;
ALTER TABLE songs DROP COLUMN play_count;
-- pg_trgm is left installed (other objects may use it).
