const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { db, redis, truncate, createUser, close } = require('./helpers/db');

process.env.RAZORPAY_KEY_SECRET = 'rzp_test_secret';
process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test';
const sub = require('../src/services/subscription.service');
const streamRepo = require('../src/repositories/stream.repo');

const DAY = 24 * 3600 * 1000;
let alice, bob, orders, payments;
const sign = (o, p) => crypto.createHmac('sha256', 'rzp_test_secret').update(`${o}|${p}`).digest('hex');
const verify = (userId, o = 'order_1', p = 'pay_1') =>
  sub.verifyPayment(userId, { razorpay_order_id: o, razorpay_payment_id: p, razorpay_signature: sign(o, p) });
const subscription = async (userId) => (await db.query('SELECT status, expires_at FROM subscriptions WHERE user_id = $1', [userId])).rows[0];
const paymentCount = async () => (await db.query('SELECT count(*)::int n FROM payments')).rows[0].n;

before(async () => { if (!redis.isReady) await new Promise((r) => redis.once('ready', r)); });
beforeEach(async () => {
  await truncate('webhook_events', 'payments', 'subscriptions', 'users');
  alice = await createUser('Alice'); bob = await createUser('Bob');
  orders = { order_1: { id: 'order_1', notes: { user_id: alice, plan: 'PREMIUM' } },
             order_2: { id: 'order_2', notes: { user_id: alice, plan: 'PREMIUM' } } };
  const pay = (id, order) => ({ id, order_id: order, amount: 9900, currency: 'INR', status: 'captured', created_at: Math.floor(Date.now() / 1000) });
  payments = { pay_1: pay('pay_1', 'order_1'), pay_2: pay('pay_2', 'order_2') };
  sub._razorpayGet = async (path) => {
    const [kind, id] = path.split('/');
    return (kind === 'orders' ? orders : payments)[decodeURIComponent(id)];
  };
});
after(close);

test('a verified payment activates Premium for 30 days and is recorded', async () => {
  const r = await verify(alice);
  assert.equal(r.message, 'Subscription activated!');
  const s = await subscription(alice);
  assert.equal(s.status, 'ACTIVE');
  assert.ok(Math.abs(new Date(s.expires_at) - (Date.now() + 30 * DAY)) < 60_000);
  assert.equal(await paymentCount(), 1);
});

test('replaying the same payment does not extend Premium (was: free Premium forever)', async () => {
  await verify(alice);
  const first = await subscription(alice);
  const again = await verify(alice);
  assert.equal(again.message, 'This payment was already applied.');
  assert.equal(+new Date((await subscription(alice)).expires_at), +new Date(first.expires_at));
  assert.equal(await paymentCount(), 1);
});

test("one payment can't activate another account", async () => {
  await assert.rejects(verify(bob), /does not belong to your account/);
  assert.equal(await subscription(bob), undefined);
});

test('uncaptured or mismatched payments are rejected', async () => {
  payments.pay_1.status = 'authorized';
  await assert.rejects(verify(alice), /not captured/);
  payments.pay_1.status = 'captured';
  await assert.rejects(verify(alice, 'order_2', 'pay_1'), /does not match/);
  payments.pay_1.amount = 100;
  await assert.rejects(verify(alice), /lower than the Premium price/);
});

test('an early renewal keeps the remaining days', async () => {
  await verify(alice, 'order_1', 'pay_1');
  await verify(alice, 'order_2', 'pay_2');
  const s = await subscription(alice);
  assert.ok(Math.abs(new Date(s.expires_at) - (Date.now() + 60 * DAY)) < 60_000);
});

test('concurrent verifications of one payment apply it once', async () => {
  await Promise.all([verify(alice), verify(alice), verify(alice)]);
  assert.equal(await paymentCount(), 1);
});

// ── webhook ────────────────────────────────────────────────────────────────
function webhookReq(event, eventId) {
  const body = Buffer.from(JSON.stringify(event));
  return { body, headers: { 'x-razorpay-signature': crypto.createHmac('sha256', 'whsec_test').update(body).digest('hex'), 'x-razorpay-event-id': eventId } };
}
const captured = (userId, payId = 'pay_9') => ({
  event: 'payment.captured',
  payload: { payment: { entity: { id: payId, order_id: 'order_9', amount: 9900, currency: 'INR', status: 'captured', notes: { user_id: userId, plan: 'PREMIUM' } } } },
});

test('webhook: signature required, each event and payment applied once', async () => {
  const bad = webhookReq(captured(alice), 'evt_1'); bad.headers['x-razorpay-signature'] = 'ab'.repeat(32);
  await assert.rejects(sub.handleWebhook(bad), /Invalid webhook signature/);
  await assert.rejects(sub.handleWebhook({ body: Buffer.from('{}'), headers: {} }), /Invalid webhook signature/);

  assert.equal((await sub.handleWebhook(webhookReq(captured(alice), 'evt_1'))).applied, true);
  assert.equal((await sub.handleWebhook(webhookReq(captured(alice), 'evt_1'))).duplicate, true);
  // a different event for the same payment (payment_link.paid + payment.captured)
  assert.equal((await sub.handleWebhook(webhookReq(captured(alice), 'evt_2'))).applied, false);
  assert.equal(await paymentCount(), 1);
});

test('client verify + webhook for the same payment apply once', async () => {
  await verify(alice);
  const ev = captured(alice, 'pay_1');
  assert.equal((await sub.handleWebhook(webhookReq(ev, 'evt_3'))).applied, false);
  assert.equal(await paymentCount(), 1);
});

// ── revenue for payouts ────────────────────────────────────────────────────
test('monthly revenue comes from payments, so expiry and renewal no longer erase it', async () => {
  await verify(alice);
  const month = new Date().toISOString().slice(0, 7);
  assert.equal(await streamRepo.getMonthlyRevenue(month), 99);
  // the subscription expires (or is renewed) before the payout job runs
  await db.query(`UPDATE subscriptions SET status = 'EXPIRED', started_at = now() + interval '40 days' WHERE user_id = $1`, [alice]);
  assert.equal(await streamRepo.getMonthlyRevenue(month), 99);
});
