const db = require('../config/db');
const redisClient = require('../config/redis');
const logger = require('../config/logger');

// ── Activate on payment ───────────────────────────────────────────────────────

// ── Legacy activate (keep for compatibility) ──────────────────────────────────

exports.activate = async (userId, start, end) => {
  await db.query(
    `INSERT INTO subscriptions (user_id, provider, plan, status, started_at, expires_at)
     VALUES ($1, 'RAZORPAY', 'PREMIUM', 'ACTIVE', to_timestamp($2/1000), to_timestamp($3/1000))
     ON CONFLICT (user_id)
     DO UPDATE SET status='ACTIVE', started_at=to_timestamp($2/1000), expires_at=to_timestamp($3/1000)`,
    [userId, start, end]
  );
  
  // Invalidate Redis cache instantly
  await redisClient.del(`sub_status:${userId}`).catch((err) => logger.error('Redis cache invalidation failed', { err }));
};

// ── Query helpers ─────────────────────────────────────────────────────────────

exports.hasActiveSubscription = async (userId) => {
  const cacheKey = `sub_status:${userId}`;

  // 1. Check Redis Cache
  try {
    const cached = await redisClient.get(cacheKey);
    if (cached !== null) return cached === 'true';
  } catch (err) {
    logger.error('[Redis] Sub status cache read error', { err: err });
  }

  // 2. Cache Miss - Query DB
  const res = await db.query(
    `SELECT 1 FROM subscriptions
     WHERE user_id=$1 AND status='ACTIVE' AND expires_at > now()`,
    [userId]
  );
  
  const isActive = res.rowCount > 0;

  // 3. Set Redis Cache (Expires in 1 hour)
  try {
    await redisClient.set(cacheKey, isActive ? 'true' : 'false', { EX: 3600 });
  } catch (err) {
    logger.error('[Redis] Sub status cache write error', { err: err });
  }

  return isActive;
};

exports.findActiveByUser = async (userId) => {
  const res = await db.query(
    `SELECT *,
       EXTRACT(EPOCH FROM (expires_at - NOW())) / 86400 AS days_remaining
     FROM subscriptions
     WHERE user_id=$1 AND status='ACTIVE' AND expires_at > now()`,
    [userId]
  );
  return res.rows[0] || null;
};

exports.cancel = async (userId) => {
  await db.query(
    `UPDATE subscriptions SET status='CANCELLED' WHERE user_id=$1`,
    [userId]
  );

  // Invalidate Redis cache instantly
  await redisClient.del(`sub_status:${userId}`).catch((err) => logger.error('Redis cache invalidation failed', { err }));
};

// ── Expiry ────────────────────────────────────────────────────────────────────

exports.expireOverdue = async () => {
  const res = await db.query(
    `UPDATE subscriptions
     SET status = 'EXPIRED'
     WHERE status = 'ACTIVE' AND expires_at < NOW()
     RETURNING user_id`
  );
  return res.rows; // array of { user_id }
};

// ── Admin queries ─────────────────────────────────────────────────────────────

exports.findAllForAdmin = async ({ page = 1, limit = 20, status } = {}) => {
  const offset = (page - 1) * limit;

  if (status) {
    const countRes = await db.query(
      `SELECT COUNT(*) AS total FROM subscriptions s WHERE s.status = $1`,
      [status]
    );

    const res = await db.query(
      `SELECT s.*, u.name, u.email
       FROM subscriptions s
       JOIN users u ON u.id = s.user_id
       WHERE s.status = $1
       ORDER BY s.started_at DESC
       LIMIT $2 OFFSET $3`,
      [status, limit, offset]
    );

    return {
      data: res.rows,
      pagination: {
        page,
        limit,
        total: parseInt(countRes.rows[0].total),
        totalPages: Math.ceil(countRes.rows[0].total / limit),
      },
    };
  }

  const countRes = await db.query(
    `SELECT COUNT(*) AS total FROM subscriptions s`
  );

  const res = await db.query(
    `SELECT s.*, u.name, u.email
     FROM subscriptions s
     JOIN users u ON u.id = s.user_id
     ORDER BY s.started_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );

  return {
    data: res.rows,
    pagination: {
      page,
      limit,
      total: parseInt(countRes.rows[0].total),
      totalPages: Math.ceil(countRes.rows[0].total / limit),
    },
  };
};

exports.getRevenueSummary = async (month) => {
  // month 'YYYY-MM' (UTC); defaults to the current month.
  const m = month || new Date().toISOString().slice(0, 7);
  const res = await db.query(
    `SELECT
       (SELECT COUNT(DISTINCT user_id) FROM payments
         WHERE purpose = 'SUBSCRIPTION' AND to_char(paid_at AT TIME ZONE 'UTC', 'YYYY-MM') = $1) AS total_subscribers,
       (SELECT COUNT(*) FROM subscriptions WHERE status = 'ACTIVE' AND expires_at > now())     AS active_subscribers,
       (SELECT COALESCE(SUM(amount), 0) FROM payments
         WHERE purpose = 'SUBSCRIPTION' AND to_char(paid_at AT TIME ZONE 'UTC', 'YYYY-MM') = $1) AS total_revenue`,
    [m]
  );
  return res.rows[0];
};

exports.grantPremium = async (userId, adminGranted = true) => {
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await db.query(
    `INSERT INTO subscriptions
       (user_id, provider, plan, amount, status, razorpay_payment_id, started_at, expires_at)
     VALUES ($1, 'ADMIN', 'PREMIUM', 0, 'ACTIVE', 'admin-grant', NOW(), $2)
     ON CONFLICT (user_id)
     DO UPDATE
       SET status = 'ACTIVE', plan = 'PREMIUM', amount = 0,
           razorpay_payment_id = 'admin-grant',
           started_at = NOW(), expires_at = $2`,
    [userId, expiresAt]
  );
};

exports.revokePremium = async (userId) => {
  await db.query(
    `UPDATE subscriptions SET status='CANCELLED' WHERE user_id=$1`,
    [userId]
  );
};

exports.cancelActive = async (client, userId) => {
  await client.query(
    `UPDATE subscriptions SET status = 'CANCELLED', updated_at = NOW() WHERE user_id = $1 AND status = 'ACTIVE'`,
    [userId]
  );
};

exports.findCurrentPeriod = async (userId) => {
  const { rows } = await db.query(
    `SELECT plan as plan_name, status, started_at as current_period_start, expires_at as current_period_end
     FROM subscriptions
     WHERE user_id = $1 AND status = 'ACTIVE'
     ORDER BY started_at DESC LIMIT 1`,
    [userId]
  );
  return rows[0] || null;
};
