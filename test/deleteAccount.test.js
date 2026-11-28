const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, truncate, createUser, close } = require('./helpers/db');
const userService = require('../src/services/user.service');

beforeEach(() => truncate('subscriptions', 'users'));
after(close);

test('deleting an account anonymises the user and cancels their subscription', async () => {
  const userId = await createUser('Real Name');
  await db.query(`UPDATE users SET email = 'real@example.com', phone = '999' WHERE id = $1`, [userId]);
  await db.query(
    `INSERT INTO subscriptions (user_id, provider, plan, amount, status, started_at, expires_at)
     VALUES ($1, 'RAZORPAY', 'PREMIUM', 99, 'ACTIVE', now(), now() + interval '30 days')`, [userId]);

  await userService.deleteUserAccount(userId);

  const { rows: [u] } = await db.query(`SELECT name, email, phone, is_deleted FROM users WHERE id = $1`, [userId]);
  assert.equal(u.is_deleted, true);
  assert.equal(u.phone, null);
  assert.doesNotMatch(u.email, /real@example\.com/);
  const { rows: [s] } = await db.query(`SELECT status FROM subscriptions WHERE user_id = $1`, [userId]);
  assert.equal(s.status, 'CANCELLED');
});

test('approved artists cannot delete their own account', async () => {
  const userId = await createUser('Artist');
  await db.query(`UPDATE users SET artist_status = 'APPROVED' WHERE id = $1`, [userId]);

  await assert.rejects(userService.deleteUserAccount(userId), /Artists cannot delete/);
  const { rows: [u] } = await db.query(`SELECT is_deleted FROM users WHERE id = $1`, [userId]);
  assert.equal(u.is_deleted, false);
});
