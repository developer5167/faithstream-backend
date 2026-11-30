/**
 * Security regression tests: probes from the Phase 5 security test of the
 * running API, kept so the holes stay closed.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { db, redis, truncate, createUser, close } = require('./helpers/db');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const jwt = require('../src/utils/jwt.util');
const app = require('../src/app');

let server, base, listener, artistA, artistB, draftAlbum, approvedAlbum, songOfA, advertiser;
const tokenFor = (id) => jwt.signAccess({ id }, `session-${id}`);
const call = (path, { token, method = 'GET', body, headers = {} } = {}) => fetch(base + path, {
  method,
  headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
  body: body ? JSON.stringify(body) : undefined,
}).then(async (r) => ({ status: r.status, headers: r.headers, body: await r.json().catch(() => null) }));

before(async () => {
  if (!redis.isReady) await new Promise((r) => redis.once('ready', r));
  await redis.flushDb();
  await truncate('users', 'advertisers', 'artist_profiles');
  listener = await createUser('Listener');
  artistA = await createUser('Artist A');
  artistB = await createUser('Artist B');
  for (const [i, a] of [artistA, artistB].entries()) {
    await db.query(`UPDATE users SET role = 'ARTIST', artist_status = 'APPROVED', email = $2, phone = $3 WHERE id = $1`, [a, `${a}@artists.test`, `+91999999999${i}`]);
    await db.query(`INSERT INTO artist_profiles (user_id, artist_name, verification_status, govt_id_url, selfie_video_url) VALUES ($1, 'A', 'APPROVED', 'x', 'x')`, [a]);
  }
  ({ rows: [{ id: draftAlbum }] } = await db.query(`INSERT INTO albums (title, artist_user_id, status) VALUES ('Unreleased', $1, 'DRAFT') RETURNING id`, [artistA]));
  ({ rows: [{ id: approvedAlbum }] } = await db.query(`INSERT INTO albums (title, artist_user_id, status) VALUES ('Out now', $1, 'APPROVED') RETURNING id`, [artistA]));
  ({ rows: [{ id: songOfA }] } = await db.query(
    `INSERT INTO songs (title, lyrics, audio_original_url, artist_user_id, album_id, status) VALUES ('Secret demo', '-', 'live/songs/x/a.mp3', $1, $2, 'DRAFT') RETURNING id`, [artistA, approvedAlbum]));
  ({ rows: [{ id: advertiser }] } = await db.query(
    `INSERT INTO advertisers (email, password_hash, company_name) VALUES ('ads@x.test', 'x', 'Co') RETURNING id`));
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});
after(async () => { server?.close(); await close(); });

test('artist profiles do not expose email, phone or who verified them', async () => {
  for (const path of [`/artist/${artistA}`, `/artists/${artistA}`, `/artist/verified/${artistA}`]) {
    const r = await call(path, { token: tokenFor(listener) });
    assert.equal(r.status, 200, path);
    for (const k of ['email', 'phone', 'verified_by', 'verified_by_name']) assert.ok(!(k in r.body), `${path} leaks ${k}`);
  }
});

test('unreleased albums and tracks are not visible to listeners', async () => {
  assert.equal((await call(`/albums/tracks/${draftAlbum}`, { token: tokenFor(listener) })).status, 404);
  const released = await call(`/albums/tracks/${approvedAlbum}`, { token: tokenFor(listener) });
  assert.equal(released.status, 200);
  assert.deepEqual(released.body.songs, [], 'the draft track in a released album stays hidden');
});

test('forged, tampered and unsigned tokens are refused', async () => {
  const good = tokenFor(listener);
  const [h, p] = good.split('.');
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
  const forged = [
    `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.`,
    `${h}.${b64({ ...claims, id: artistA })}.${good.split('.')[2]}`, // payload swapped, old signature
    `${h}.${p}.${crypto.randomBytes(32).toString('base64url')}`,
    jwt.signAdvertiser(advertiser), // advertiser token on a user route
  ];
  for (const t of forged) assert.equal((await call('/auth/me', { token: t })).status, 401, t.slice(0, 30));
});

test('a profile update cannot make a user an admin or an artist', async () => {
  const r = await call('/users/profile', { token: tokenFor(listener), method: 'PUT', body: { name: 'Me', is_admin: true, role: 'ARTIST', artist_status: 'APPROVED' } });
  assert.equal(r.status, 200);
  const { rows: [u] } = await db.query('SELECT is_admin, role, artist_status FROM users WHERE id = $1', [listener]);
  assert.equal(u.is_admin, false);
  assert.notEqual(u.role, 'ARTIST');
  assert.notEqual(u.artist_status, 'APPROVED');
});

test("artists cannot edit each other's songs or albums", async () => {
  const t = tokenFor(artistB);
  assert.equal((await call(`/songs/${songOfA}`, { token: t, method: 'PATCH', body: { title: 'Mine now' } })).status, 403);
  assert.equal((await call(`/albums/${draftAlbum}`, { token: t, method: 'PATCH', body: { title: 'Mine now' } })).status, 403);
  const { rows: [s] } = await db.query('SELECT title FROM songs WHERE id = $1', [songOfA]);
  assert.equal(s.title, 'Secret demo');
});

test('search input is data, not SQL', async () => {
  const count = async () => (await db.query('SELECT count(*)::int AS n FROM songs')).rows[0].n;
  const before = await count();
  for (const q of ["' OR 1=1 --", "x'; DROP TABLE songs; --", '%_\\']) {
    const r = await call(`/search?q=${encodeURIComponent(q)}`);
    assert.equal(r.status, 200, q);
    assert.deepEqual(r.body.songs, []);
  }
  assert.equal(await count(), before, 'songs table intact');
});

test('security headers are set and the server does not identify itself', async () => {
  const r = await call('/health/live');
  assert.equal(r.headers.get('x-powered-by'), null);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(r.headers.get('strict-transport-security'));
  assert.ok(r.headers.get('content-security-policy'));
});

test('other websites get no CORS access', async () => {
  const r = await call('/health/live', { headers: { Origin: 'https://evil.example' } });
  assert.equal(r.headers.get('access-control-allow-origin'), null);
});

test('login is rate limited per IP', async () => {
  const statuses = [];
  for (let i = 0; i < 7; i++) {
    statuses.push((await call('/auth/login', { method: 'POST', body: { email: 'nobody@x.test', password: 'wrong-password' } })).status);
  }
  assert.ok(statuses.includes(429), `got ${statuses}`);
});
