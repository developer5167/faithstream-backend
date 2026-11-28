const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { db, truncate, close } = require('./helpers/db');

process.env.RAZORPAY_KEY_SECRET = 'test_secret';
const paymentService = require('../src/services/payment.service');

const sign = (orderId, paymentId, secret = 'test_secret') =>
  crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');

let advertiserId, otherAdvertiserId, orders, payments;

async function createAdvertiser(email) {
  const { rows } = await db.query(
    `INSERT INTO advertisers (email, password_hash, company_name) VALUES ($1, 'x', 'Co') RETURNING id`, [email]);
  return rows[0].id;
}
async function balance(id) {
  const { rows } = await db.query(`SELECT wallet_balance::float AS b FROM advertisers WHERE id = $1`, [id]);
  return rows[0].b;
}

beforeEach(async () => {
  await truncate('wallet_transactions', 'advertisers');
  advertiserId = await createAdvertiser('a@test.local');
  otherAdvertiserId = await createAdvertiser('b@test.local');
  // Fake Razorpay: ₹100 order for advertiser A, paid and captured
  orders = { order_1: { id: 'order_1', amount: 10000, currency: 'INR', notes: { advertiser_id: advertiserId } } };
  payments = { pay_1: { id: 'pay_1', order_id: 'order_1', amount: 10000, currency: 'INR', status: 'captured' } };
  paymentService.razorpay = {
    orders: { fetch: async (id) => orders[id] },
    payments: { fetch: async (id) => payments[id] },
  };
});

after(close);

test('credits the amount Razorpay captured', async () => {
  const r = await paymentService.verifyAndRecordDeposit(advertiserId, 'pay_1', 'order_1', sign('order_1', 'pay_1'));
  assert.equal(r.credited, true);
  assert.equal(await balance(advertiserId), 100);
});

test('the same payment cannot be credited twice', async () => {
  const sig = sign('order_1', 'pay_1');
  await paymentService.verifyAndRecordDeposit(advertiserId, 'pay_1', 'order_1', sig);
  const again = await paymentService.verifyAndRecordDeposit(advertiserId, 'pay_1', 'order_1', sig);
  assert.equal(again.credited, false);
  assert.equal(await balance(advertiserId), 100);
});

test('concurrent duplicate submissions credit once', async () => {
  const sig = sign('order_1', 'pay_1');
  await Promise.all([1, 2, 3].map(() => paymentService.verifyAndRecordDeposit(advertiserId, 'pay_1', 'order_1', sig)));
  assert.equal(await balance(advertiserId), 100);
});

test('rejects a forged signature', async () => {
  await assert.rejects(
    paymentService.verifyAndRecordDeposit(advertiserId, 'pay_1', 'order_1', sign('order_1', 'pay_1', 'dummy_secret')),
    /Invalid payment signature/);
  assert.equal(await balance(advertiserId), 0);
});

test("rejects another advertiser's order", async () => {
  await assert.rejects(
    paymentService.verifyAndRecordDeposit(otherAdvertiserId, 'pay_1', 'order_1', sign('order_1', 'pay_1')),
    /does not belong to this advertiser/);
  assert.equal(await balance(otherAdvertiserId), 0);
});

test('rejects a payment that is not captured', async () => {
  payments.pay_1.status = 'failed';
  await assert.rejects(
    paymentService.verifyAndRecordDeposit(advertiserId, 'pay_1', 'order_1', sign('order_1', 'pay_1')),
    /not captured/);
});

test('refuses to run without a configured secret', async () => {
  delete process.env.RAZORPAY_KEY_SECRET;
  try {
    await assert.rejects(
      paymentService.verifyAndRecordDeposit(advertiserId, 'pay_1', 'order_1', sign('order_1', 'pay_1', 'dummy_secret')),
      /not configured/);
  } finally { process.env.RAZORPAY_KEY_SECRET = 'test_secret'; }
});
