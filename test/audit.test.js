/**
 * Audit log: every admin write and every payout-detail/money action by a
 * user is recorded, with who, from where, and the request id; records
 * can't be changed afterwards.
 */
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, redis, truncate, createUser, close } = require('./helpers/db');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.BANK_DETAILS_KEY = process.env.BANK_DETAILS_KEY || Buffer.alloc(32, 3).toString('base64');
const jwt = require('../src/utils/jwt.util');
const app = require('../src/app');
const { routeTable } = require('../src/routes');
const adminMw = require('../src/middlewares/admin.middleware');

// User actions that change where money goes or remove data.
const USER_ACTIONS = ['post /payouts/bank-details', 'post /payouts/withdraw', 'delete /users/profile'];

let server, base, admin, artist, listener;
const tokenFor = (id) => jwt.signAccess({ id }, `session-${id}`);
const call = (path, { token, method = 'GET', body, headers = {} } = {}) => fetch(base + path, {
  method,
  headers: { Authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
  body: body ? JSON.stringify(body) : undefined,
});
// Records are written when the response finishes.
async function auditRows(action, tries = 40) {
  for (let i = 0; i < tries; i++) {
    const { rows } = await db.query('SELECT *, host(ip) AS ip_text FROM admin_actions WHERE action_type = $1 ORDER BY created_at', [action]);
    if (rows.length) return rows;
    await new Promise((r) => setTimeout(r, 25));
  }
  return [];
}

before(async () => {
  if (!redis.isReady) await new Promise((r) => redis.once('ready', r));
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});
beforeEach(async () => {
  await redis.flushDb();
  await db.query('TRUNCATE admin_actions');
  await truncate('artist_payout_requests', 'artist_wallets', 'artist_bank_details', 'users');
  admin = await createUser('Admin');
  artist = await createUser('Artist');
  listener = await createUser('Listener');
  await db.query('UPDATE users SET is_admin = TRUE WHERE id = $1', [admin]);
  await db.query(`UPDATE users SET role = 'ARTIST', artist_status = 'APPROVED' WHERE id = $1`, [artist]);
});
after(async () => { server?.close(); await close(); });

test('every admin write route and money action records an audit entry', () => {
  const routes = routeTable();
  const missing = routes
    .filter((r) => r.method !== 'get' && (r.handles.includes(adminMw) || USER_ACTIONS.includes(`${r.method} ${r.path}`)))
    .filter((r) => !r.handles.some((h) => h.audit))
    .map((r) => `${r.method.toUpperCase()} ${r.path}`);
  assert.deepEqual(missing, []);
  for (const a of USER_ACTIONS) assert.ok(routes.some((r) => `${r.method} ${r.path}` === a), `${a} exists`);
});

test('an approved payout is recorded with actor, target, IP and request id', async () => {
  await db.query(`INSERT INTO artist_wallets (artist_user_id, balance, total_earned) VALUES ($1, 500, 500)`, [artist]);
  const { rows: [{ id }] } = await db.query(
    `INSERT INTO artist_payout_requests (artist_user_id, amount) VALUES ($1, 100) RETURNING id`, [artist]);

  const r = await call(`/admin/payouts/requests/${id}/approve`, { token: tokenFor(admin), method: 'POST' });
  assert.equal(r.status, 200);
  const [row] = await auditRows('PAYOUT_APPROVED');
  assert.equal(row.actor_id, admin);
  assert.equal(row.actor_type, 'admin');
  assert.equal(row.target_type, 'payout_request');
  assert.equal(row.target_id, String(id));
  assert.equal(row.request_id, r.headers.get('x-request-id'));
  assert.match(row.ip_text, /127\.0\.0\.1/);
});

test('refused requests are not recorded', async () => {
  const r = await call('/admin/payouts/trigger', { token: tokenFor(listener), method: 'POST', body: { month: '2026-10' } });
  assert.equal(r.status, 403);
  assert.deepEqual(await auditRows('PAYOUTS_CALCULATED', 8), []);
});

test('bank detail changes are recorded without the account details', async () => {
  const r = await call('/payouts/bank-details', {
    token: tokenFor(artist), method: 'POST',
    body: { payment_type: 'BANK', account_number: '123456789012', ifsc_code: 'HDFC0001234', account_name: 'A Artist' },
  });
  assert.equal(r.status, 200);
  const [row] = await auditRows('BANK_DETAILS_CHANGED');
  assert.equal(row.actor_type, 'user');
  assert.equal(row.target_id, artist);
  assert.equal(row.metadata.body.account_number, '[redacted]');
  assert.equal(row.metadata.body.ifsc_code, '[redacted]');
  assert.ok(!JSON.stringify(row).includes('123456789012'));
});

test('services add detail: a rejected song keeps its title in the record', async () => {
  const { rows: [{ id: songId }] } = await db.query(
    `INSERT INTO songs (title, lyrics, audio_original_url, artist_user_id) VALUES ('Old Rugged Cross', '-', 'x', $1) RETURNING id`, [artist]);
  const r = await call('/songs/admin/reject', { token: tokenFor(admin), method: 'POST', body: { songId, reason: 'duplicate' } });
  assert.equal(r.status, 200);
  const [row] = await auditRows('SONG_REJECTED');
  assert.equal(row.target_id, songId);
  assert.match(row.description, /Old Rugged Cross.*duplicate/);
});

test('audit records cannot be changed or deleted', async () => {
  const audit = require('../src/services/audit.service');
  await audit.record({ action: 'TEST_ENTRY', actorType: 'system' });
  await assert.rejects(db.query(`UPDATE admin_actions SET description = 'x'`), /append-only/);
  await assert.rejects(db.query(`DELETE FROM admin_actions`), /append-only/);
});

test('admins can list the log', async () => {
  const audit = require('../src/services/audit.service');
  await audit.record({ action: 'TEST_ENTRY', actorId: admin, actorType: 'admin' });
  const r = await call('/admin/audit-logs', { token: tokenFor(admin) });
  assert.equal(r.status, 200);
  const [entry] = await r.json();
  assert.equal(entry.action_type, 'TEST_ENTRY');
  assert.equal(entry.admin_name, 'Admin');
});
