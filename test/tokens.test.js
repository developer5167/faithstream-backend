const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const jsonwebtoken = require('jsonwebtoken');
const { redis, truncate, createUser, close } = require('./helpers/db');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const jwt = require('../src/utils/jwt.util');
const sessions = require('../src/services/session.service');
const userRepo = require('../src/repositories/user.repo');
const app = require('../src/app');

const SONG_A = '00000000-0000-4000-8000-00000000000a';
const SONG_B = '00000000-0000-4000-8000-00000000000b';
let server, base, user;
before(async () => {
  if (!redis.isReady) await new Promise((r) => redis.once('ready', r));
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(async () => {
  await redis.flushDb();
  await truncate('users');
  user = await userRepo.findById(await createUser('Listener'));
});
after(async () => { server.close(); await close(); });

const me = (headers) => fetch(base + '/api/auth/me', { headers }).then((r) => r.status);
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const loadUser = (id) => userRepo.findById(id);

// ── token kinds can't stand in for each other ─────────────────────────────
test('only access tokens open the API', async () => {
  const { token, refreshToken } = await sessions.createSession(user);
  assert.equal(await me(bearer(token)), 200);
  for (const t of [
    refreshToken,
    jwt.signHls({ userId: user.id, songId: SONG_A, sessionId: 's' }),
    jwt.signPurposeToken({ email: 'x@y.z', id: user.id }, 'password_reset'),
    jwt.signAdvertiser(user.id),
    // old format: signed directly with JWT_SECRET
    jsonwebtoken.sign({ id: user.id, sessionId: 's', tokenType: 'access' }, process.env.JWT_SECRET),
    // unsigned
    jsonwebtoken.sign({ id: user.id, sessionId: 's' }, null, { algorithm: 'none' }),
  ]) {
    assert.equal(await me(bearer(t)), 401, t.slice(0, 20));
  }
});

test('access tokens must belong to a session', () => {
  assert.throws(() => jwt.signAccess(user));
  const noSession = jsonwebtoken.sign({ id: user.id }, require('crypto').createHmac('sha256', process.env.JWT_SECRET).update('faithstream-jwt:access').digest(),
    { issuer: 'faithstream', audience: 'access' });
  assert.throws(() => jwt.verifyAccess(noSession));
});

test('HLS tokens are scoped to one song', () => {
  const t = jwt.signHls({ userId: user.id, songId: SONG_A, sessionId: 's' });
  assert.equal(jwt.verifyHls(t, SONG_A).id, user.id);
  assert.throws(() => jwt.verifyHls(t, SONG_B));
});

test('purpose tokens are scoped to their purpose', () => {
  const t = jwt.signPurposeToken({ email: 'x@y.z' }, 'registration_verification');
  assert.throws(() => jwt.verifyPurposeToken(t, 'password_reset'), /expired or is invalid/);
  assert.equal(jwt.verifyPurposeToken(t, 'registration_verification').email, 'x@y.z');
});

// ── refresh rotation ──────────────────────────────────────────────────────
test('refresh rotates the token', async () => {
  const s = await sessions.createSession(user);
  const r1 = await sessions.refresh(s.refreshToken, loadUser);
  assert.notEqual(r1.refreshToken, s.refreshToken);
  const r2 = await sessions.refresh(r1.refreshToken, loadUser);
  assert.equal(await me(bearer(r2.token)), 200);
});

test('two parallel refreshes with the same token both succeed (grace window)', async () => {
  const s = await sessions.createSession(user);
  const [a, b] = await Promise.all([sessions.refresh(s.refreshToken, loadUser), sessions.refresh(s.refreshToken, loadUser)]);
  assert.ok(a.token && b.token);
});

test('reusing an old refresh token ends the session (stolen token)', async () => {
  const s = await sessions.createSession(user);
  const r1 = await sessions.refresh(s.refreshToken, loadUser);
  const r2 = await sessions.refresh(r1.refreshToken, loadUser);
  // the original token comes back: neither current nor just-rotated
  await assert.rejects(sessions.refresh(s.refreshToken, loadUser), /log in again/);
  // ...and the legitimate holder is logged out too
  await assert.rejects(sessions.refresh(r2.refreshToken, loadUser));
  assert.equal(await me(bearer(r2.token)), 401);
});

test('logout ends the session for access and refresh tokens', async () => {
  const s = await sessions.createSession(user);
  const r = await fetch(base + '/api/auth/logout', { method: 'POST', headers: bearer(s.token) });
  assert.equal(r.status, 200);
  assert.equal(await me(bearer(s.token)), 401);
  await assert.rejects(sessions.refresh(s.refreshToken, loadUser));
});

test('a fourth device logs out the oldest', async () => {
  const first = await sessions.createSession(user);
  for (let i = 0; i < 3; i++) await sessions.createSession(user);
  assert.equal(await me(bearer(first.token)), 401);
});

test('blocked users cannot refresh', async () => {
  const s = await sessions.createSession(user);
  await require('./helpers/db').db.query('UPDATE users SET is_blocked = true WHERE id = $1', [user.id]);
  await assert.rejects(sessions.refresh(s.refreshToken, loadUser), /not active/);
});

// ── CSRF ──────────────────────────────────────────────────────────────────
test('cookie-authenticated writes from other sites are blocked', async () => {
  const cookie = { Cookie: `advertiser_token=${jwt.signAdvertiser('00000000-0000-4000-8000-000000000001')}` };
  const post = (headers) => fetch(base + '/api/advertiser-auth/logout', { method: 'POST', headers: { ...cookie, ...headers } }).then((r) => r.status);
  assert.equal(await post({ Origin: 'https://evil.example' }), 403);
  assert.equal(await post({}), 403); // no origin at all
  assert.notEqual(await post({ Origin: 'https://faithstream.ads.sotersystems.in' }), 403);
});
