const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, truncate, createUser, close } = require('./helpers/db');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const jwt = require('../src/utils/jwt.util');
const app = require('../src/app');
const f = require('../src/validators/fields');
const schemas = require('../src/validators/requests');

let server, base, token, userId;
before(async () => {
  await truncate('playlists', 'users');
  userId = await createUser('Listener');
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  token = jwt.signAccess({ id: userId, is_admin: false }, 'test-session');
});
after(async () => { server.close(); await close(); });

const call = (method, path, body) => fetch(base + path, {
  method, headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

test('bad ids are rejected before reaching the database', async () => {
  const r = await call('GET', '/api/songs/not-a-uuid');
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'id: must be a valid id');
});

test('required fields and types are enforced', async () => {
  assert.equal((await call('POST', '/api/playlists', { name: '   ' })).body.error, 'name: is required');
  assert.match((await call('POST', '/api/playlists', { name: 'x', is_public: 'yes' })).body.error, /^is_public:/);
  assert.match((await call('POST', '/api/playlists', { name: 'x'.repeat(101) })).body.error, /100 characters/);
});

test('valid input reaches the controller, trimmed', async () => {
  const r = await call('POST', '/api/playlists', { name: '  Sunday worship  ', is_public: true });
  assert.ok(r.status < 300, JSON.stringify(r.body));
  const { rows } = await db.query('SELECT name FROM playlists WHERE user_id = $1', [userId]);
  assert.equal(rows[0].name, 'Sunday worship');
});

test('integer ids are enforced where tables use them', async () => {
  assert.equal((await call('GET', '/api/playlists/abc')).status, 400);
});

test('play logs reject impossible durations and bad song ids', async () => {
  assert.equal((await call('POST', '/api/stream/log', { song_id: 'x', duration_listened: 40 })).status, 400);
  const r = await call('POST', '/api/stream/log', { song_id: '00000000-0000-4000-8000-000000000001', duration_listened: -5 });
  assert.match(r.body.error, /^duration_listened:/);
});

test('upload requests cannot inject paths into S3 keys', async () => {
  const bad = [
    { fileName: '../../../db-backups/x.mp3', contentType: 'audio/mpeg', uploadType: 'song_audio', resourceId: '1' },
    { fileName: 'a.mp3', contentType: 'audio/mpeg', uploadType: 'song_audio', resourceId: '../albums/victim' },
    { fileName: 'a.mp3', contentType: 'audio/mpeg', uploadType: 'db_backup' },
  ];
  for (const body of bad) {
    const r = await call('POST', '/api/upload/presigned-url', body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
});

test('field rules', () => {
  assert.equal(f.rupees().safeParse(99.99).success, true);
  assert.equal(f.rupees().safeParse(10.001).success, false);
  assert.equal(f.rupees().safeParse(-1).success, false);
  assert.equal(f.rupees(500).safeParse(501).success, false);
  assert.equal(f.bool.parse('false'), false);
  assert.equal(f.otp.parse(123456), '123456');
  assert.equal(f.otp.safeParse('12345').success, false);
  assert.equal(f.fileUrl.safeParse('').success, true);
  assert.equal(f.fileUrl.safeParse('javascript:alert(1)').success, false);
  assert.equal(f.limit.safeParse(1000).success, false);
});

test('complaint actions accept the admin panel casing', () => {
  const s = require('zod').z.looseObject(schemas.complaint.resolve.body);
  assert.equal(s.parse({ complaint_id: '00000000-0000-4000-8000-000000000001', action: 'restore' }).action, 'RESTORE');
  assert.equal(s.safeParse({ complaint_id: '00000000-0000-4000-8000-000000000001', action: 'drop table' }).success, false);
});

test('bank details: IFSC and account formats', () => {
  const s = schemas.payout.bankDetails.body;
  assert.equal(s.safeParse({ payment_type: 'BANK', account_number: '123456789012', ifsc_code: 'hdfc0001234', account_name: 'A' }).success, true);
  assert.equal(s.safeParse({ payment_type: 'BANK', account_number: '12ab', ifsc_code: 'HDFC0001234' }).success, false);
  assert.equal(s.safeParse({ payment_type: 'UPI', upi_id: 'name@okhdfcbank' }).success, true);
  assert.equal(s.safeParse({ payment_type: 'CASH' }).success, false);
});

test('ads: end must be after start', () => {
  const s = schemas.ad.create.body;
  const base = { title: 'Ad', ad_type: 'APP_OPEN', media_url: 'https://x.test/a.png', landing_url: 'https://x.test' };
  assert.equal(s.safeParse({ ...base, start_time: '2026-12-02T00:00:00.000Z', end_time: '2026-12-01T00:00:00.000Z' }).success, false);
  assert.equal(s.safeParse({ ...base, start_time: '2026-12-01T00:00:00.000Z', end_time: '2026-12-02T00:00:00.000Z' }).success, true);
});
