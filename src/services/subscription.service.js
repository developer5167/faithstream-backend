const axios = require('axios');
const crypto = require('crypto');
require('../config/env');
const subRepo = require('../repositories/subscription.repo');
const paymentRepo = require('../repositories/payment.repo');
const redisClient = require('../config/redis');
const notificationService = require('./notification.service');
const { AppError } = require('../utils/errors');
const { publicApiUrl } = require('../config/appEnv');
const { counters } = require('../config/metrics');
const logger = require('../config/logger');

const RAZORPAY_KEY_ID     = process.env.RAZORPAY_KEY_ID;
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET;
const WEBHOOK_SECRET      = process.env.RAZORPAY_WEBHOOK_SECRET;
const PREMIUM_AMOUNT      = parseInt(process.env.RAZORPAY_PREMIUM_AMOUNT || '9900'); // paise

const razorpayAuth = () => ({ Authorization: `Basic ${Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString('base64')}` });
const razorpayGet = async (path) => (await axios.get(`https://api.razorpay.com/v1/${path}`, { headers: razorpayAuth() })).data;
exports._razorpayGet = (path) => razorpayGet(path); // replaced in tests

const safeEqualHex = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length &&
  crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));

/**
 * Applies a verified, captured Premium payment once and notifies the user.
 * Everything that matters (amount, owner, status) comes from Razorpay.
 */
async function applyPremiumPayment({ userId, payment, orderId }) {
  if (payment.status !== 'captured') throw new AppError(`Payment is not captured (status: ${payment.status})`);
  if (payment.currency !== 'INR') throw new AppError('Unexpected payment currency');
  if (Number(payment.amount) < PREMIUM_AMOUNT) throw new AppError('Payment amount is lower than the Premium price');

  const result = await paymentRepo.applySubscriptionPayment({
    userId,
    paymentId: payment.id,
    orderId: orderId || payment.order_id,
    amount: Number(payment.amount) / 100,
    paidAt: payment.created_at ? new Date(payment.created_at * 1000) : new Date(),
  });
  await redisClient.del(`sub_status:${userId}`).catch(() => {});
  counters.payments.inc({ kind: 'subscription', result: result.applied ? 'credited' : 'repeat' });

  if (result.applied) {
    Promise.resolve(notificationService.sendToUser(
      userId,
      '🎉 Premium Activated!',
      'Your FaithStream Premium subscription is now active. Enjoy ad-free listening!',
      { type: 'subscription_activated' }
    )).catch(() => {});
  }
  return result;
}

// ── Create a Razorpay Order (for razorpay_flutter plugin) ───────────────────

exports.createOrder = async (userId) => {
  const auth = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString('base64');

  try {
    const response = await axios.post(
      'https://api.razorpay.com/v1/orders',
      {
        amount: PREMIUM_AMOUNT,
        currency: 'INR',
        receipt: `sub_${userId.slice(0, 8)}_${Date.now()}`,
        notes: { user_id: userId, plan: 'PREMIUM' },
        // checkout_config_id: 'config_SVPtkJbUplR7sZ',
      },
      { headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' } }
    );
    return {
      order_id: response.data.id,
      amount: PREMIUM_AMOUNT,
      currency: 'INR',
      key_id: RAZORPAY_KEY_ID,
    };
  } catch (err) {
    logger.error('[Subscription] createOrder failed', { err: err });
    throw new AppError('Failed to create payment order');
  }
};

// ── Verify payment & activate subscription ────────────────────────────────────

exports.verifyPayment = async (userId, { razorpay_order_id, razorpay_payment_id, razorpay_signature }) => {
  // 1. The (order, payment) pair came from Razorpay checkout
  const expected = crypto.createHmac('sha256', RAZORPAY_KEY_SECRET)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`).digest('hex');
  if (!safeEqualHex(expected, razorpay_signature)) {
    throw new AppError('Payment verification failed — invalid signature');
  }

  // 2. ...for this user's Premium order, and was actually paid
  let order, payment;
  try {
    [order, payment] = await Promise.all([
      exports._razorpayGet(`orders/${encodeURIComponent(razorpay_order_id)}`),
      exports._razorpayGet(`payments/${encodeURIComponent(razorpay_payment_id)}`),
    ]);
  } catch (err) {
    logger.error('[Subscription] Razorpay lookup failed', { err: err });
    throw new AppError('Could not confirm the payment with Razorpay. Please try again.', 502);
  }
  if (order?.notes?.user_id !== userId || order?.notes?.plan !== 'PREMIUM') {
    throw new AppError('This payment does not belong to your account', 403);
  }
  if (payment?.order_id !== razorpay_order_id) throw new AppError('Payment does not match the order');

  // 3. Apply once: re-sending the same payment does not extend Premium again
  const { applied } = await applyPremiumPayment({ userId, payment, orderId: razorpay_order_id });
  return {
    success: true,
    message: applied ? 'Subscription activated!' : 'This payment was already applied.',
  };
};

// ── Create a Razorpay Payment Link (legacy, kept for admin use) ───────────────

exports.createPaymentLink = async (userId) => {
  const auth = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString('base64');

  const payload = {
    amount: PREMIUM_AMOUNT,          // e.g. 9900 paise = ₹99
    currency: 'INR',
    description: 'FaithStream Premium — 1 Month',
    expire_by: Math.floor(Date.now() / 1000) + 3 * 24 * 3600, // 3 days to pay
    reminder_enable: true,
    notes: {
      user_id: userId,
      plan: 'PREMIUM',
    },
    notify: { sms: true, email: true },
    callback_url: `${publicApiUrl()}/api/v1/subscriptions/payment/success`,
    callback_method: 'get',
    // checkout_config_id: 'config_SVPtkJbUplR7sZ',
  };

  try {
    const response = await axios.post(
      'https://api.razorpay.com/v1/payment_links',
      payload,
      { headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' } }
    );
    return {
      payment_link_id: response.data.id,
      payment_url: response.data.short_url,
      amount: PREMIUM_AMOUNT / 100,
      expires_at: new Date((Math.floor(Date.now() / 1000) + 3 * 24 * 3600) * 1000),
    };
  } catch (err) {
    // Never hand users a fake payment link outside development
    if (process.env.NODE_ENV !== 'development') {
      logger.error('[Subscription] createPaymentLink failed', { err: err });
      throw new AppError('Payments are temporarily unavailable. Please try again later.', 502);
    }
    logger.warn('[Subscription] Razorpay not configured — returning mock payment link (development only)');
    return {
      payment_link_id: `mock_${Date.now()}`,
      payment_url: `https://rzp.io/l/mock-faithstream`,
      amount: PREMIUM_AMOUNT / 100,
      expires_at: new Date(Date.now() + 3 * 24 * 3600 * 1000),
    };
  }
};

// ── Get subscription status for a user ────────────────────────────────────────

exports.getUserSubscription = async (userId) => {
  const sub = await subRepo.findActiveByUser(userId);
  if (!sub) {
    return {
      is_active: false,
      plan: 'FREE',
      status: 'INACTIVE',
    };
  }
  return {
    ...sub,
    is_active: true,
    plan: sub.plan || 'PREMIUM',
    days_remaining: Math.max(0, Math.ceil(parseFloat(sub.days_remaining))),
  };
};

// ── Webhook: payment_link.paid ─────────────────────────────────────────────────

exports.handleWebhook = async (req) => {
  const body      = req.body; // raw Buffer from express.raw()
  const signature = req.headers['x-razorpay-signature'];
  const eventId   = req.headers['x-razorpay-event-id'];

  if (!WEBHOOK_SECRET) throw new Error('RAZORPAY_WEBHOOK_SECRET is not set');
  if (!Buffer.isBuffer(body) || typeof signature !== 'string') {
    throw new AppError('Invalid webhook signature', 400);
  }
  const expected = crypto.createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex');
  if (!safeEqualHex(expected, signature)) {
    throw new AppError('Invalid webhook signature', 400);
  }

  const event   = JSON.parse(body);
  const evtName = event.event;
  const payload = event.payload || {};

  // Razorpay retries deliveries: handle each event id once. (Applying a
  // payment is idempotent anyway; this just avoids repeat work.)
  if (eventId && !(await paymentRepo.recordWebhookEvent('RAZORPAY', String(eventId), String(evtName)))) {
    return { duplicate: true };
  }

  if (evtName !== 'payment_link.paid' && evtName !== 'payment.captured') return { ignored: evtName };

  const payment = payload.payment?.entity;
  // Notes were set by us when creating the order / payment link
  const notes = (evtName === 'payment_link.paid' ? payload.payment_link?.entity?.notes : null) || payment?.notes || {};
  if (!payment || !notes.user_id || notes.plan !== 'PREMIUM') return { ignored: evtName };

  const result = await applyPremiumPayment({ userId: notes.user_id, payment });
  logger.info(`[Subscription Webhook] ${evtName} for user ${notes.user_id}: ${result.applied ? 'applied' : 'already applied'}`);
  return result;
};

// ── Admin: stats ──────────────────────────────────────────────────────────────

exports.getAdminStats = async (month) => {
  return subRepo.getRevenueSummary(month);
};

// ── Admin: list ───────────────────────────────────────────────────────────────

exports.getAdminList = async (options) => {
  return subRepo.findAllForAdmin(options);
};

// ── Admin: grant / revoke ─────────────────────────────────────────────────────

exports.grantPremium = async (userId) => {
  await subRepo.grantPremium(userId);
};

exports.revokePremium = async (userId) => {
  await subRepo.revokePremium(userId);
};

// ── Expiry sweep (called by cron) ─────────────────────────────────────────────

exports.expireSubscriptions = async () => {
  const expired = await subRepo.expireOverdue();
  logger.info(`[Subscription Expiry] Expired ${expired.length} subscription(s)`);
  // TODO: send push notifications to expired.map(r => r.user_id)
  return expired;
};
