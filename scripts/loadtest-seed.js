#!/usr/bin/env node
/**
 * Seeds a NON-production database with load-test data and writes signed-in
 * sessions for the k6 scripts (loadtest/).
 *
 *   APP_ENV=staging node scripts/loadtest-seed.js --yes            # seed
 *   APP_ENV=staging node scripts/loadtest-seed.js --yes --clean    # remove it again
 *
 * Uses the target's DATABASE_URL, REDIS_URL and JWT_SECRET (tokens must be
 * signed with the API's key). Everything it creates is marked: users have
 * @loadtest.invalid emails, so --clean removes exactly that (songs, albums
 * and plays go with their users).
 *
 * Sizes: LOADTEST_ARTISTS (200), LOADTEST_SONGS (4000), LOADTEST_LISTENERS
 * (500, each gets a session), LOADTEST_PLAYS (1000000).
 * Output: loadtest/tokens.json (git-ignored).
 */
require('../src/config/env');
const fs = require('fs');
const path = require('path');
const { appEnv } = require('../src/config/appEnv');

if (appEnv() === 'production') {
  console.error('Refusing to run: APP_ENV is production. Use staging or a local database.');
  process.exit(1);
}
if (!process.argv.includes('--yes')) {
  console.error(`This writes load-test data to ${appEnv()} (${(process.env.DATABASE_URL || process.env.DB_HOST || '').replace(/\/\/[^@]*@/, '//***@')}). Re-run with --yes.`);
  process.exit(1);
}

const db = require('../src/config/db');
const redis = require('../src/config/redis');
const sessions = require('../src/services/session.service');

const n = (name, dflt) => Number(process.env[name] || dflt);
const ARTISTS = n('LOADTEST_ARTISTS', 200);
const SONGS = n('LOADTEST_SONGS', 4000);
const LISTENERS = n('LOADTEST_LISTENERS', 500);
const PLAYS = n('LOADTEST_PLAYS', 1_000_000);
const OUT = path.join(__dirname, '..', 'loadtest', 'tokens.json');
const WORDS = ['grace', 'glory', 'hallelujah', 'mercy', 'shepherd', 'zion', 'praise', 'river', 'light', 'hope', 'faith', 'cross'];

async function clean() {
  const { rowCount } = await db.query(`DELETE FROM users WHERE email LIKE '%@loadtest.invalid'`);
  console.log(`Removed ${rowCount} load-test users and everything they owned.`);
}

async function seed() {
  await clean();
  const t0 = Date.now();
  await db.query(
    `INSERT INTO users (name, email, role, artist_status)
     SELECT 'LT Artist ' || i, 'lt-artist-' || i || '@loadtest.invalid', 'ARTIST', 'APPROVED' FROM generate_series(1, $1) i`, [ARTISTS]);
  await db.query(
    `INSERT INTO artist_profiles (user_id, artist_name, verification_status, govt_id_url, selfie_video_url)
     SELECT id, name, 'APPROVED', 'loadtest', 'loadtest' FROM users WHERE email LIKE 'lt-artist-%@loadtest.invalid'`);
  await db.query(
    `INSERT INTO albums (title, artist_user_id, status)
     SELECT 'LT Album ' || n || ' of ' || u.name, u.id, 'APPROVED'
     FROM users u CROSS JOIN generate_series(1, 2) n WHERE u.email LIKE 'lt-artist-%@loadtest.invalid'`);
  await db.query(
    `WITH artists AS (SELECT id, row_number() OVER () AS rn FROM users WHERE email LIKE 'lt-artist-%@loadtest.invalid')
     INSERT INTO songs (title, lyrics, audio_original_url, artist_user_id, status, genre, language)
     SELECT initcap(($2::text[])[1 + i % array_length($2, 1)]) || ' Song ' || i, 'Lyrics ' || i,
            'live/songs/loadtest/' || i || '/audio.mp3', a.id, 'APPROVED', 'Worship', 'English'
     FROM generate_series(1, $1) i JOIN artists a ON a.rn = 1 + i % (SELECT count(*) FROM artists)`, [SONGS, WORDS]);
  await db.query(
    `INSERT INTO users (name, email) SELECT 'LT Listener ' || i, 'lt-listener-' || i || '@loadtest.invalid' FROM generate_series(1, $1) i`, [LISTENERS]);
  await db.query(
    `WITH s AS (SELECT array_agg(id) AS ids FROM songs WHERE audio_original_url LIKE 'live/songs/loadtest/%'),
          l AS (SELECT array_agg(id) AS ids FROM users WHERE email LIKE 'lt-listener-%@loadtest.invalid')
     INSERT INTO streams (song_id, user_id, duration_seconds, played_at)
     SELECT s.ids[1 + floor(random() * array_length(s.ids, 1))::int], l.ids[1 + floor(random() * array_length(l.ids, 1))::int],
            30 + floor(random() * 200)::int, now() - random() * interval '60 days'
     FROM generate_series(1, $1), s, l`, [PLAYS]);
  await db.query('ANALYZE users, songs, albums, streams, artist_profiles');

  const { rows: listeners } = await db.query(`SELECT id FROM users WHERE email LIKE 'lt-listener-%@loadtest.invalid'`);
  const { rows: songs } = await db.query(`SELECT id FROM songs WHERE audio_original_url LIKE 'live/songs/loadtest/%' LIMIT 500`);
  const tokens = [];
  for (const u of listeners) tokens.push((await sessions.createSession(u)).token);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ tokens, songIds: songs.map((s) => s.id), words: WORDS }));
  console.log(`Seeded ${ARTISTS} artists, ${SONGS} songs, ${LISTENERS} listeners, ${PLAYS} plays in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
  console.log(`Sessions for k6: ${path.relative(process.cwd(), OUT)}`);
}

(process.argv.includes('--clean') ? clean() : seed())
  .then(() => process.exit(0))
  .catch((err) => { console.error(err); process.exit(1); });
