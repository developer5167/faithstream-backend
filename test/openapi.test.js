/**
 * The API is served at /api/v1 and /api, and docs/openapi.json matches the
 * routes and request schemas (regenerate with `npm run openapi`).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { redis, close } = require('./helpers/db');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const app = require('../src/app');
const { buildSpec, OUT } = require('../scripts/openapi');

let server, base;
before(async () => {
  if (!redis.isReady) await new Promise((r) => redis.once('ready', r));
  await redis.flushDb();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server?.close(); await close(); });

test('routes answer under /api/v1 and /api', async () => {
  for (const prefix of ['/api/v1', '/api']) {
    assert.equal((await fetch(`${base}${prefix}/health/live`)).status, 200, prefix);
    const bad = await fetch(`${base}${prefix}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(bad.status, 400, `${prefix}: validated`);
  }
  assert.equal((await fetch(`${base}/api/v1/v1/health/live`)).status, 404);
});

test('docs/openapi.json is up to date (run `npm run openapi`)', () => {
  const committed = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  assert.deepEqual(committed, buildSpec());
});

test('the spec carries request schemas and access rules', () => {
  const { paths } = buildSpec();
  const register = paths['/auth/register'].post;
  assert.deepEqual(register.security, []);
  assert.deepEqual(register.requestBody.content['application/json'].schema.required,
    ['name', 'email', 'password', 'verified_email_token']);

  const stats = paths['/admin/dashboard/stats'].get;
  assert.equal(stats.description, 'Admins only.');
  assert.ok(stats.responses[401] && stats.responses[403]);

  assert.deepEqual(paths['/home'].get.security[0], {}, 'optional sign-in');
  assert.deepEqual(paths['/wallet'].get.security, [{ advertiserCookie: [] }], 'router-level auth is picked up');

  const playlist = paths['/playlists/{id}/songs/{songId}'].delete;
  assert.deepEqual(playlist.parameters.map((p) => [p.name, p.in, p.schema.type ?? p.schema.format]),
    [['id', 'path', 'integer'], ['songId', 'path', 'string']]);
});
