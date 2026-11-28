const db = require('../config/db');

const SUBSCRIPTION_DAYS = 30;

/**
 * Applies a captured subscription payment exactly once: records it in the
 * ledger and extends the subscription from whichever is later, now or the
 * current expiry (an early renewal keeps the remaining days).
 *
 * @returns {Promise<{ applied: boolean, periodEnd?: Date }>}
 *   applied=false when this provider payment was already recorded.
 */
exports.applySubscriptionPayment = async ({ userId, paymentId, orderId, amount, plan = 'PREMIUM', paidAt = new Date() }) => {
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    const inserted = await client.query(
      `INSERT INTO payments (user_id, provider, provider_payment_id, provider_order_id, purpose, plan, amount, paid_at)
       VALUES ($1, 'RAZORPAY', $2, $3, 'SUBSCRIPTION', $4, $5, $6)
       ON CONFLICT (provider, provider_payment_id) DO NOTHING
       RETURNING id`,
      [userId, paymentId, orderId || null, plan, amount, paidAt]
    );
    if (inserted.rowCount === 0) {
      await client.query('ROLLBACK');
      return { applied: false };
    }

    // Serialise concurrent payments for the same user
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`subscription:${userId}`]);
    const cur = await client.query(
      `SELECT status, expires_at FROM subscriptions WHERE user_id = $1`,
      [userId]
    );
    const now = new Date();
    const curRow = cur.rows[0];
    const stillActive = curRow && curRow.status === 'ACTIVE' && new Date(curRow.expires_at) > now;
    const periodStart = stillActive ? new Date(curRow.expires_at) : now;
    const periodEnd = new Date(periodStart.getTime() + SUBSCRIPTION_DAYS * 24 * 60 * 60 * 1000);

    await client.query(
      `INSERT INTO subscriptions (user_id, provider, plan, amount, status, razorpay_payment_id, started_at, expires_at)
       VALUES ($1, 'RAZORPAY', $2, $3, 'ACTIVE', $4, $5, $6)
       ON CONFLICT (user_id) DO UPDATE SET
         provider = 'RAZORPAY', plan = $2, amount = $3, status = 'ACTIVE',
         razorpay_payment_id = $4,
         started_at = CASE WHEN $7 THEN subscriptions.started_at ELSE $5 END,
         expires_at = $6,
         updated_at = now()`,
      [userId, plan, amount, paymentId, periodStart, periodEnd, stillActive]
    );
    await client.query(
      `UPDATE payments SET period_start = $2, period_end = $3 WHERE id = $1`,
      [inserted.rows[0].id, periodStart, periodEnd]
    );

    await client.query('COMMIT');
    return { applied: true, periodEnd };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

/** Subscription revenue actually received in a month (YYYY-MM, UTC). */
exports.getSubscriptionRevenue = async (month) => {
  const res = await db.query(
    `SELECT COALESCE(SUM(amount), 0) AS total
     FROM payments
     WHERE purpose = 'SUBSCRIPTION'
       AND to_char(paid_at AT TIME ZONE 'UTC', 'YYYY-MM') = $1`,
    [month]
  );
  return parseFloat(res.rows[0].total);
};

/** Records a webhook event id; false if it was seen before. */
exports.recordWebhookEvent = async (provider, eventId, eventType) => {
  const res = await db.query(
    `INSERT INTO webhook_events (provider, event_id, event_type) VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING`,
    [provider, eventId, eventType]
  );
  return res.rowCount === 1;
};
