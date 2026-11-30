const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, redis, truncate, createUser, close } = require('./helpers/db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const app = require('../src/app');
const sessions = require('../src/services/session.service');
const ops = require('../scripts/ops');

let server, base;
before(async () => {
  if (!redis.isReady) await new Promise((r) => redis.once('ready', r));
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});
after(async () => { server?.close(); await close(); });

test('lock-user ends every session at once and blocks new ones; it is audited', async () => {
  await truncate('users');
  await db.query('TRUNCATE admin_actions');
  const id = await createUser('Compromised');
  await db.query(`UPDATE users SET email = 'victim@x.test' WHERE id = $1`, [id]);
  const s = await sessions.createSession({ id });
  const me = () => fetch(`${base}/auth/me`, { headers: { Authorization: `Bearer ${s.token}` } }).then((r) => r.status);
  assert.equal(await me(), 200);

  await ops.run('lock-user', 'VICTIM@x.test');
  assert.equal(await me(), 401, 'existing access token stops working immediately');
  await assert.rejects(sessions.refresh(s.refreshToken, async () => (await db.query('SELECT * FROM users WHERE id = $1', [id])).rows[0]));
  const { rows: [a] } = await db.query(`SELECT actor_type, target_id FROM admin_actions WHERE action_type = 'USER_LOCKED_BY_OPERATOR'`);
  assert.deepEqual(a, { actor_type: 'system', target_id: id });

  await ops.run('unlock-user', id);
  assert.equal((await db.query('SELECT is_blocked FROM users WHERE id = $1', [id])).rows[0].is_blocked, false);
});
