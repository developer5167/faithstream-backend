const db = require('../config/db');
const { withTransaction } = require('./tx');

exports.create = async (data) => {
  const query = `
    INSERT INTO advertisements 
    (advertiser_id, title, ad_type, media_url, landing_url, start_time, end_time, payment_amount_inr, s3_key, daily_budget_limit)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    RETURNING *`;
  
  const values = [
    data.advertiser_id, data.title, data.ad_type, data.media_url, data.landing_url,
    data.start_time, data.end_time, data.payment_amount_inr || 0, data.s3_key, data.daily_budget_limit || 500
  ];

  const res = await db.query(query, values);
  return res.rows[0];
};

exports.findForUser = async (userId) => {
  const res = await db.query(
    `SELECT * FROM advertisements WHERE advertiser_id = $1 AND status != 'DELETED' ORDER BY created_at DESC`,
    [userId]
  );
  return res.rows;
};

exports.findByIdAndUser = async (adId, userId) => {
  const res = await db.query(
    `SELECT * FROM advertisements WHERE id = $1 AND advertiser_id = $2`,
    [adId, userId]
  );
  return res.rows[0];
};

exports.getAdAnalyticsByDate = async (adId) => {
  // Returns views and clicks grouped by day for the last 7 days
  const res = await db.query(`
    WITH dates AS (
        SELECT current_date - i AS date
        FROM generate_series(0, 6) i
    )
    SELECT 
        d.date,
        COUNT(CASE WHEN a.event_type = 'VIEW' THEN 1 END) as views,
        COUNT(CASE WHEN a.event_type = 'CLICK' THEN 1 END) as clicks
    FROM dates d
    LEFT JOIN ad_analytics a ON DATE(a.created_at) = d.date AND a.ad_id = $1
    GROUP BY d.date
    ORDER BY d.date ASC
  `, [adId]);
  return res.rows;
};

exports.getPending = async () => {
  const res = await db.query(
    `SELECT a.*, adv.company_name as advertiser_name, adv.email as advertiser_email 
     FROM advertisements a
     JOIN advertisers adv ON adv.id = a.advertiser_id
     WHERE a.status = 'PENDING'
     ORDER BY a.created_at ASC`
  );
  return res.rows;
};

exports.updateStatus = async (adId, status) => {
  const res = await db.query(
    `UPDATE advertisements SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [adId, status]
  );
  return res.rows[0];
};

// What an ad has spent today (UTC), from the ledger: spend rows are negative.
const SPENT_TODAY = `COALESCE((SELECT -SUM(wt.amount) FROM wallet_transactions wt
  WHERE wt.ad_id = a.id AND wt.created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0)`;

/**
 * Next ad to show: approved, running now, advertiser has money, today's
 * budget not used up; least-shown first.
 */
exports.getNextAd = async (adType) => {
  const res = await db.query(
    `SELECT a.* FROM advertisements a
     JOIN advertisers adv ON a.advertiser_id = adv.id
     WHERE a.status = 'APPROVED'
       AND a.ad_type = $1
       AND a.start_time <= NOW()
       AND a.end_time >= NOW()
       AND adv.wallet_balance > 0
       AND ${SPENT_TODAY} < a.daily_budget_limit
     ORDER BY a.views_count ASC
     LIMIT 1`,
    [adType]
  );
  return res.rows[0];
};

// Billing model per ad type: impressions (CPM) or clicks (CPC).
const BILLED = { VIEW: ['POWER_VIDEO', 'APP_OPEN'], CLICK: ['COVER_OVERLAY'] };

/**
 * Records a VIEW or CLICK and charges the advertiser for it, in one
 * transaction. Only ads that are approved and running now are counted.
 * The charge is skipped (event still counted) when it would exceed the
 * ad's budget for today or the advertiser's balance: wallets never go
 * negative. Repeat events are filtered before this (ad.service).
 * @returns {Promise<{ counted: boolean, charged: number }>}
 */
exports.trackEvent = (adId, userId, eventType) => withTransaction(async (client) => {
  const { rows: [ad] } = await client.query(
    `SELECT a.id, a.advertiser_id, a.ad_type, a.cpc_rate, a.cpm_rate, a.daily_budget_limit, ${SPENT_TODAY} AS spent_today
     FROM advertisements a
     WHERE a.id = $1 AND a.status = 'APPROVED' AND a.start_time <= NOW() AND a.end_time >= NOW()
     FOR UPDATE`,
    [adId]
  );
  if (!ad) return { counted: false, charged: 0 };

  await client.query(`INSERT INTO ad_analytics (ad_id, user_id, event_type) VALUES ($1, $2, $3)`, [adId, userId, eventType]);
  const metric = eventType === 'VIEW' ? 'views_count' : 'clicks_count';
  await client.query(`UPDATE advertisements SET ${metric} = ${metric} + 1 WHERE id = $1`, [adId]);

  if (!BILLED[eventType]?.includes(ad.ad_type)) return { counted: true, charged: 0 };
  const cost = eventType === 'VIEW' ? Number(ad.cpm_rate) / 1000 : Number(ad.cpc_rate);
  if (!(cost > 0) || Number(ad.spent_today) + cost > Number(ad.daily_budget_limit)) return { counted: true, charged: 0 };

  const { rowCount } = await client.query(
    `UPDATE advertisers SET wallet_balance = wallet_balance - $2 WHERE id = $1 AND wallet_balance >= $2`,
    [ad.advertiser_id, cost]
  );
  if (rowCount === 0) return { counted: true, charged: 0 }; // not enough balance left

  await client.query(
    `INSERT INTO wallet_transactions (advertiser_id, amount, type, ad_id) VALUES ($1, $2, $3, $4)`,
    [ad.advertiser_id, -cost, eventType === 'VIEW' ? 'SPEND_CPM' : 'SPEND_CPC', adId]
  );
  await client.query(`UPDATE advertisements SET total_spend = total_spend + $2 WHERE id = $1`, [adId, cost]);
  return { counted: true, charged: cost };
});

exports.getExpiredWithS3Keys = async () => {
  const res = await db.query(
    `SELECT id, s3_key FROM advertisements
     WHERE end_time < NOW() AND status != 'EXPIRED'`
  );
  return res.rows;
};

exports.deleteAd = async (adId) => {
  await db.query(`DELETE FROM advertisements WHERE id = $1`, [adId]);
};

exports.getAdvertiserDashboard = async (userId) => {
    // get total spending, views, clicks for the advertiser
    const res = await db.query(`
      SELECT 
        COALESCE(SUM(total_spend), 0) AS total_spent,
        COALESCE(SUM(views_count), 0) AS total_views,
        COALESCE(SUM(clicks_count), 0) AS total_clicks,
        CASE 
          WHEN SUM(views_count) > 0 THEN ROUND((SUM(clicks_count)::numeric / SUM(views_count)::numeric) * 100, 2)
          ELSE 0
        END AS ctr_percent
      FROM advertisements
      WHERE advertiser_id = $1 AND status != 'DELETED'
    `, [userId]);
    return res.rows[0];
};
