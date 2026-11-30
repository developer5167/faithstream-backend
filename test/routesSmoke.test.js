/**
 * HTTP smoke tests for endpoints whose logic moved out of controllers
 * (layering, Phase 3.3): each still answers, with the right access rules.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, redis, truncate, createUser, close } = require('./helpers/db');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.AWS_BUCKET = 'fs-test-bucket';
process.env.AWS_REGION = 'ap-south-1';
process.env.AWS_ACCESS_KEY = 'AKIAEXAMPLEEXAMPLE';
process.env.AWS_SECRET_KEY = 'test-secret';
const jwt = require('../src/utils/jwt.util');
const app = require('../src/app');

let server, base, user, admin, other, songOfOther, advertiser;
const tokenFor = (id) => jwt.signAccess({ id }, `session-${id}`);
const call = (path, { token, cookie, method = 'GET', body } = {}) =>
  fetch(base + path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

before(async () => {
  if (!redis.isReady) await new Promise((r) => redis.once('ready', r));
  await redis.flushDb();
  await truncate('users', 'advertisers', 'wallet_transactions', 'app_configs');
  user = await createUser('Listener One');
  other = await createUser('Other Artist');
  admin = await createUser('Admin');
  await db.query('UPDATE users SET is_admin = TRUE WHERE id = $1', [admin]);
  await db.query(`UPDATE users SET role = 'ARTIST', artist_status = 'APPROVED' WHERE id = $1`, [other]);
  ({ rows: [{ id: songOfOther }] } = await db.query(
    `INSERT INTO songs (title, lyrics, audio_original_url, artist_user_id, status)
     VALUES ('Hallelujah Song', '-', 'live/songs/x/a.mp3', $1, 'APPROVED') RETURNING id`, [other]));
  ({ rows: [{ id: advertiser }] } = await db.query(
    `INSERT INTO advertisers (email, password_hash, company_name, wallet_balance) VALUES ('ads@example.com', 'x', 'Co', 250) RETURNING id`));
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  server?.close();
  await close();
});

test('bootstrap works signed out and signed in (and now includes role)', async () => {
  const anon = await call('/app/bootstrap');
  assert.equal(anon.status, 200);
  assert.equal(anon.body.data.user, null);

  const me = await call('/app/bootstrap', { token: tokenFor(user) });
  assert.equal(me.status, 200);
  assert.equal(me.body.data.user.id, user);
  assert.ok('role' in me.body.data.user && me.body.data.user.role !== undefined);
  assert.equal(me.body.data.user.subscription, null);
});

test('search finds approved songs and caches the result', async () => {
  const r = await call('/search?q=hallelujah');
  assert.equal(r.status, 200);
  assert.equal(r.body.songs.length, 1);
  assert.ok(await redis.get('search:hallelujah'), 'result is cached');
  const wild = await call('/search?q=%25');
  assert.equal(wild.body.songs.length, 0, '% is matched literally, not as a wildcard');
});

test('free play limit: 2 plays per song per day', async () => {
  const t = tokenFor(user);
  assert.deepEqual((await call(`/stream/${songOfOther}/check-limit`, { token: t })).body, { canPlay: true });
  const key = `daily_plays:${user}:${songOfOther}:${new Date().toISOString().slice(0, 10)}`;
  await redis.set(key, '2');
  assert.deepEqual((await call(`/stream/${songOfOther}/check-limit`, { token: t })).body,
    { canPlay: false, reason: 'DAILY_LIMIT_REACHED' });
});

test('notifications list for the signed-in user', async () => {
  const r = await call('/notifications', { token: tokenFor(user) });
  assert.equal(r.status, 200);
});

test('admin routes: admins in, everyone else 403', async () => {
  assert.equal((await call('/admin/dashboard/stats', { token: tokenFor(user) })).status, 403);
  assert.equal((await call('/admin/dashboard/stats', { token: tokenFor(admin) })).status, 200);
  assert.equal((await call('/admin/app-configs', { token: tokenFor(admin) })).status, 200);
  assert.equal((await call('/song-suggestions', { token: tokenFor(admin) })).status, 200);
  const found = await call('/complaints/admin/search-songs?q=hallelujah', { token: tokenFor(admin) });
  assert.equal(found.status, 200);
  assert.equal(found.body[0].id, songOfOther);
});

test('upload: cannot get an upload URL for someone else\'s song', async () => {
  const r = await call('/upload/presigned-url', {
    token: tokenFor(user), method: 'POST',
    body: { fileName: 'a.mp3', contentType: 'audio/mpeg', uploadType: 'song_audio', resourceId: songOfOther },
  });
  assert.equal(r.status, 403);
  assert.match(r.body.error, /permission/);
});

test('advertiser wallet shows balance and history', async () => {
  const r = await call('/wallet', { cookie: `advertiser_token=${jwt.signAdvertiser(advertiser)}` });
  assert.equal(r.status, 200);
  assert.equal(Number(r.body.balance), 250);
  assert.deepEqual(r.body.transactions, []);
});

test('HLS playlist URLs use the public API origin (APP_BASE_URL), not localhost', async () => {
  const streamService = require('../src/services/stream.service');
  await db.query(`UPDATE songs SET audio_processed_url = 'live/songs/x/hls_1/playlist.m3u8' WHERE id = $1`, [songOfOther]);
  const prev = process.env.APP_BASE_URL;
  process.env.APP_BASE_URL = 'https://api.example.com/';
  try {
    const url = await streamService.getStreamUrl(songOfOther, admin, `session-${admin}`); // user is at the free limit
    assert.match(url, new RegExp(`^https://api\\.example\\.com/api/v1/stream/${songOfOther}/hls\\.m3u8\\?token=`));
  } finally {
    if (prev === undefined) delete process.env.APP_BASE_URL; else process.env.APP_BASE_URL = prev;
  }
});

test('free users get stream URLs up to the daily limit; downloads need a subscription', async () => {
  const listener = await createUser('Free Listener');
  const t = tokenFor(listener);
  const first = await call(`/stream/${songOfOther}/url`, { token: t });
  assert.equal(first.status, 200);
  assert.ok(first.body.url);
  await redis.set(`daily_plays:${listener}:${songOfOther}:${new Date().toISOString().slice(0, 10)}`, '2');
  const capped = await call(`/stream/${songOfOther}/url`, { token: t });
  assert.equal(capped.status, 403);
  assert.equal(capped.body.error, 'DAILY_LIMIT_REACHED');

  const dl = await call(`/stream/${songOfOther}/download-url`, { token: t });
  assert.equal(dl.status, 403);
  assert.match(dl.body.error, /Subscription required/);
});
