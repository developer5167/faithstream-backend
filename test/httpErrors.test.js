const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { close } = require('./helpers/db');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const jwt = require('../src/utils/jwt.util');
const app = require('../src/app');

let server, base, token;
before(async () => {
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  token = jwt.sign({ id: '00000000-0000-0000-0000-000000000001', is_admin: false }, 'test-session');
});
after(async () => { server.close(); await close(); });

const get = (path) => fetch(base + path, { headers: { Authorization: `Bearer ${token}` } })
  .then(async (r) => ({ status: r.status, body: await r.json() }));

test('a malformed id does not leak the Postgres error', async () => {
  const r = await get('/api/songs/not-a-uuid');
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'Invalid identifier or value format');
  assert.doesNotMatch(JSON.stringify(r.body), /invalid input syntax|uuid/i);
});

test('a missing record returns the service message', async () => {
  const r = await get('/api/songs/00000000-0000-0000-0000-0000000000ff');
  assert.ok(r.status >= 400 && r.status < 500, `status ${r.status}`);
  assert.match(r.body.error, /not found/i);
});

test('requests without a token are rejected', async () => {
  const r = await fetch(base + '/api/songs/x');
  assert.equal(r.status, 401);
});
