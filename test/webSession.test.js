const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, redis, truncate, close } = require('./helpers/db');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const bcrypt = require('../src/utils/password.util');
const app = require('../src/app');

const ORIGIN = 'https://faithstream.admin.sotersystems.in';
let server, base;
before(async () => {
  if (!redis.isReady) await new Promise((r) => redis.once('ready', r));
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(async () => {
  await redis.flushDb();
  await truncate('users');
  await db.query(`INSERT INTO users (name, email, password_hash, is_admin) VALUES ('Admin', 'admin@example.com', $1, true)`,
    [await bcrypt.hash('correct horse battery')]);
});
after(async () => { server.close(); await close(); });

// Minimal cookie jar
const jarFrom = (res, jar = {}) => {
  for (const c of res.headers.getSetCookie()) {
    const [pair, ...attrs] = c.split(';');
    const [name, value] = pair.split('=');
    jar[name] = { value, attrs: attrs.map((a) => a.trim().toLowerCase()) };
  }
  return jar;
};
const cookieHeader = (jar, names) => names.filter((n) => jar[n]?.value).map((n) => `${n}=${jar[n].value}`).join('; ');
const req = (method, path, jar, names, body) => fetch(base + path, {
  method, headers: { Origin: ORIGIN, 'content-type': 'application/json', Cookie: cookieHeader(jar, names) },
  body: body && JSON.stringify(body),
});

async function login() {
  const r = await req('POST', '/api/auth/web/login', {}, [], { email: 'admin@example.com', password: 'correct horse battery' });
  assert.equal(r.status, 200);
  const body = await r.json();
  return { jar: jarFrom(r), body };
}

test('web login sets HttpOnly cookies and returns no tokens in the body', async () => {
  const { jar, body } = await login();
  assert.equal(body.token, undefined);
  assert.equal(body.refreshToken, undefined);
  assert.ok(body.user.is_admin);
  assert.ok(jar.token.attrs.includes('httponly'));
  assert.ok(jar.refresh_token.attrs.includes('httponly'));
  assert.ok(jar.refresh_token.attrs.includes('path=/api/auth/web'), 'refresh cookie only goes to the refresh endpoint');
  assert.ok(jar.token.attrs.includes('samesite=lax'));
});

test('the access cookie authenticates API calls', async () => {
  const { jar } = await login();
  assert.equal((await req('GET', '/api/auth/me', jar, ['token'])).status, 200);
});

test('refresh rotates the cookies; the old refresh cookie then ends the session', async () => {
  const { jar } = await login();
  const old = jar.refresh_token.value;
  const r = await req('POST', '/api/auth/web/refresh', jar, ['refresh_token']);
  assert.equal(r.status, 200);
  jarFrom(r, jar);
  assert.notEqual(jar.refresh_token.value, old);
  // a second rotation, then the original comes back (stolen copy)
  jarFrom(await req('POST', '/api/auth/web/refresh', jar, ['refresh_token']), jar);
  const replay = await req('POST', '/api/auth/web/refresh', { refresh_token: { value: old } }, ['refresh_token']);
  assert.equal(replay.status, 401);
  assert.equal((await req('GET', '/api/auth/me', jar, ['token'])).status, 401);
});

test('logout revokes the session and clears both cookies', async () => {
  const { jar } = await login();
  const r = await req('POST', '/api/auth/web/logout', jar, ['token']);
  const cleared = jarFrom(r);
  assert.equal(cleared.token.value, '');
  assert.equal(cleared.refresh_token.value, '');
  assert.equal((await req('GET', '/api/auth/me', jar, ['token'])).status, 401);
});

test('another website cannot use the cookies (CSRF)', async () => {
  const { jar } = await login();
  const r = await fetch(base + '/api/auth/web/refresh', { method: 'POST', headers: { Origin: 'https://evil.example', Cookie: cookieHeader(jar, ['refresh_token']) } });
  assert.equal(r.status, 403);
});

test('under /api/v1 the refresh cookie is scoped to /api/v1/auth/web and works there', async () => {
  const r = await req('POST', '/api/v1/auth/web/login', {}, [], { email: 'admin@example.com', password: 'correct horse battery' });
  assert.equal(r.status, 200);
  const jar = jarFrom(r);
  assert.ok(jar.refresh_token.attrs.includes('path=/api/v1/auth/web'));
  assert.equal((await req('GET', '/api/v1/auth/me', jar, ['token'])).status, 200);
  assert.equal((await req('POST', '/api/v1/auth/web/refresh', jar, ['refresh_token'])).status, 200);
});

test('logout clears the refresh cookie under both prefixes', async () => {
  const { jar } = await login();
  const r = await req('POST', '/api/auth/web/logout', jar, ['token', 'refresh_token']);
  const cleared = r.headers.getSetCookie().filter((c) => c.startsWith('refresh_token=;'));
  assert.deepEqual(cleared.map((c) => /path=([^;]+)/i.exec(c)[1]).sort(), ['/api/auth/web', '/api/v1/auth/web']);
});
