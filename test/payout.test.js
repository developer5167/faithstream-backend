const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, truncate, createUser, close } = require('./helpers/db');
const payoutService = require('../src/services/payout.service');

const MONTH = '2026-10';
let artistA, artistB, listener;

async function addSong(artistId) {
  const { rows } = await db.query(
    `INSERT INTO songs (title, lyrics, audio_original_url, artist_user_id)
     VALUES ('Song', '-', 's3://x', $1) RETURNING id`, [artistId]);
  return rows[0].id;
}
async function addStreams(songId, count, month = MONTH) {
  await db.query(
    `INSERT INTO streams (song_id, user_id, duration_seconds, played_at)
     SELECT $1, $2, 60, ($3 || '-15')::timestamp FROM generate_series(1, $4)`,
    [songId, listener, month, count]);
}
async function addRevenue(amount, month = MONTH) {
  const user = await createUser('Subscriber');
  // Revenue comes from the payments ledger
  await db.query(
    `INSERT INTO payments (user_id, provider_payment_id, purpose, amount, paid_at)
     VALUES ($1, 'pay_' || gen_random_uuid(), 'SUBSCRIPTION', $2, ($3 || '-10T12:00:00Z')::timestamptz)`,
    [user, amount, month]);
}
async function wallet(artistId) {
  const { rows } = await db.query(
    `SELECT balance::float AS balance, total_earned::float AS total_earned
     FROM artist_wallets WHERE artist_user_id = $1`, [artistId]);
  return rows[0];
}

before(async () => { await db.query('SELECT 1'); });

beforeEach(async () => {
  await truncate('artist_payout_requests', 'artist_earnings', 'artist_wallets', 'streams', 'songs', 'payments', 'subscriptions', 'users');
  artistA = await createUser('Artist A');
  artistB = await createUser('Artist B');
  listener = await createUser('Listener');
  await addStreams(await addSong(artistA), 60);
  await addStreams(await addSong(artistB), 40);
  await addRevenue(1000); // artist pool = 70% = 700
});

after(close);

test('credits each artist their share of 70% of revenue', async () => {
  const result = await payoutService.calculateMonthlyPayouts(MONTH);

  assert.equal(result.artistPool, 700);
  assert.deepEqual(await wallet(artistA), { balance: 420, total_earned: 420 });
  assert.deepEqual(await wallet(artistB), { balance: 280, total_earned: 280 });
});

test('running the same month twice does not pay twice', async () => {
  await payoutService.calculateMonthlyPayouts(MONTH);
  const second = await payoutService.calculateMonthlyPayouts(MONTH);

  assert.equal(second.walletAdjustments, 0);
  assert.equal(second.amountCreditedThisRun, 0);
  assert.deepEqual(await wallet(artistA), { balance: 420, total_earned: 420 });
});

test('a recalculation credits only the difference', async () => {
  await payoutService.calculateMonthlyPayouts(MONTH);
  await addRevenue(1000); // pool now 1400
  const rerun = await payoutService.calculateMonthlyPayouts(MONTH);

  assert.equal(rerun.amountCreditedThisRun, 700);
  assert.deepEqual(await wallet(artistA), { balance: 840, total_earned: 840 });
  assert.deepEqual(await wallet(artistB), { balance: 560, total_earned: 560 });
});

test('concurrent runs for the same month credit once', async () => {
  const results = await Promise.all([
    payoutService.calculateMonthlyPayouts(MONTH),
    payoutService.calculateMonthlyPayouts(MONTH),
  ]);

  assert.equal(results.filter((r) => r.skipped).length, 1);
  assert.deepEqual(await wallet(artistA), { balance: 420, total_earned: 420 });
});

test('withdrawals are kept when a month is re-run', async () => {
  await payoutService.calculateMonthlyPayouts(MONTH);
  await db.query(
    `UPDATE artist_wallets SET balance = balance - 400, total_paid_out = 400 WHERE artist_user_id = $1`,
    [artistA]);
  await payoutService.calculateMonthlyPayouts(MONTH);

  assert.deepEqual(await wallet(artistA), { balance: 20, total_earned: 420 });
});

test('months are independent', async () => {
  await addStreams(await addSong(artistA), 10, '2026-11');
  await addRevenue(100, '2026-11');

  await payoutService.calculateMonthlyPayouts(MONTH);
  await payoutService.calculateMonthlyPayouts('2026-11');

  assert.deepEqual(await wallet(artistA), { balance: 490, total_earned: 490 });
});

// ── Withdrawals ─────────────────────────────────────────────────────────────
async function withdrawal(artistId, amount, balance = 500) {
  await db.query(
    `INSERT INTO artist_wallets (artist_user_id, balance, total_earned) VALUES ($1, $2, $2)
     ON CONFLICT (artist_user_id) DO UPDATE SET balance = $2`, [artistId, balance]);
  const { rows } = await db.query(
    `INSERT INTO artist_payout_requests (artist_user_id, amount) VALUES ($1, $2) RETURNING id`, [artistId, amount]);
  return rows[0].id;
}
const requestStatus = async (id) =>
  (await db.query('SELECT status FROM artist_payout_requests WHERE id = $1', [id])).rows[0].status;

test('approving a withdrawal debits the wallet once and completes it', async () => {
  const id = await withdrawal(artistA, 200);
  await payoutService.approvePayoutRequest(id, listener);
  assert.equal(await requestStatus(id), 'COMPLETED');
  assert.equal((await wallet(artistA)).balance, 300);
});

test('two approvals at the same moment pay once', async () => {
  const id = await withdrawal(artistA, 200);
  const results = await Promise.allSettled([
    payoutService.approvePayoutRequest(id, listener),
    payoutService.approvePayoutRequest(id, listener),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await wallet(artistA)).balance, 300);
});

test('production without RazorpayX keys refuses to pay and refunds', async () => {
  const id = await withdrawal(artistA, 200);
  const prev = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(payoutService.approvePayoutRequest(id, listener), /not configured/);
  } finally { process.env.NODE_ENV = prev; }
  assert.equal(await requestStatus(id), 'FAILED');
  assert.equal((await wallet(artistA)).balance, 500, 'nothing debited');
});
