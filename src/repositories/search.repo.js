const db = require('../config/db');

/** Escape LIKE wildcards so a search for "100%" means the text, not "anything". */
const likePattern = (q) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

exports.searchArtists = async (q) => (await db.query(
  `SELECT u.id, u.name, u.profile_pic_url, ap.bio, u.role, u.created_at,
          COUNT(st.id) as total_streams
   FROM users u
   JOIN artist_profiles ap ON ap.user_id = u.id
   LEFT JOIN songs s ON s.artist_user_id = u.id AND s.status = 'APPROVED'
   LEFT JOIN streams st ON st.song_id = s.id
   WHERE u.role = 'ARTIST' AND (u.name ILIKE $1 OR ap.artist_name ILIKE $1)
   GROUP BY u.id, u.name, u.profile_pic_url, ap.bio, u.role, u.created_at
   LIMIT 20`,
  [likePattern(q)]
)).rows;

exports.searchAlbums = async (q) => (await db.query(
  `SELECT a.id, a.title, a.cover_image_url, a.created_at as release_date, a.status,
          u.name as display_artist, a.artist_user_id
   FROM albums a
   JOIN users u ON a.artist_user_id = u.id
   WHERE a.status = 'APPROVED'
     AND (a.title ILIKE $1 OR u.name ILIKE $1)
   LIMIT 20`,
  [likePattern(q)]
)).rows;

exports.searchSongs = async (q) => (await db.query(
  `SELECT s.id, s.title, s.audio_original_url, s.audio_processed_url,
          s.genre, s.language, s.status, s.lyrics, s.description,
          u.name as display_artist, s.artist_user_id,
          a.title as album_title, s.album_id,
          COALESCE(stream_counts.count, 0) as stream_count,
          COALESCE(s.cover_image_url, a.cover_image_url, ap.profile_image_url, u.profile_pic_url) as image
   FROM songs s
   JOIN users u ON s.artist_user_id = u.id
   LEFT JOIN albums a ON s.album_id = a.id
   LEFT JOIN artist_profiles ap ON ap.user_id = s.artist_user_id
   LEFT JOIN (
     SELECT song_id, COUNT(*) as count FROM streams GROUP BY song_id
   ) stream_counts ON stream_counts.song_id = s.id
   WHERE s.status = 'APPROVED'
     AND (s.title ILIKE $1 OR u.name ILIKE $1 OR s.genre ILIKE $1 OR a.title ILIKE $1)
   ORDER BY stream_counts.count DESC NULLS LAST, s.created_at DESC
   LIMIT 50`,
  [likePattern(q)]
)).rows;

/** Admin lookup when linking a complaint to a song (any status). */
exports.searchSongsForAdmin = async (q) => (await db.query(
  `SELECT s.id, s.title, s.status, s.artist_user_id,
          u.name AS artist_name,
          a.title AS album_title,
          COALESCE(s.cover_image_url, a.cover_image_url) AS cover_image_url
   FROM songs s
   JOIN users u ON u.id = s.artist_user_id
   LEFT JOIN albums a ON a.id = s.album_id
   WHERE s.title ILIKE $1 OR u.name ILIKE $1
   ORDER BY s.created_at DESC
   LIMIT 20`,
  [likePattern(q)]
)).rows;

exports.likePattern = likePattern;
