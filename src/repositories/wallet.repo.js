const db = require('../config/db');

/** Advertiser ad wallet: balance on advertisers, history in wallet_transactions. */

/**
 * Record a Razorpay deposit once per payment id. Returns false if this
 * payment was already recorded (unique index on reference_id for deposits).
 */
exports.insertDeposit = async (client, { advertiserId, amountInr, paymentId }) => {
  const { rowCount } = await client.query(
    `INSERT INTO wallet_transactions (advertiser_id, amount, type, reference_id)
     VALUES ($1, $2, 'DEPOSIT', $3)
     ON CONFLICT (reference_id) WHERE type = 'DEPOSIT' DO NOTHING
     RETURNING id`,
    [advertiserId, amountInr, paymentId]
  );
  return rowCount === 1;
};

exports.credit = async (client, advertiserId, amountInr) => {
  const { rows } = await client.query(
    `UPDATE advertisers SET wallet_balance = wallet_balance + $2 WHERE id = $1 RETURNING wallet_balance`,
    [advertiserId, amountInr]
  );
  return rows[0];
};

exports.getBalance = async (advertiserId, client = db) => {
  const { rows } = await client.query('SELECT wallet_balance FROM advertisers WHERE id = $1', [advertiserId]);
  return rows[0];
};

exports.getRecentTransactions = async (advertiserId, limit = 50) => {
  const { rows } = await db.query(
    'SELECT * FROM wallet_transactions WHERE advertiser_id = $1 ORDER BY created_at DESC LIMIT $2',
    [advertiserId, limit]
  );
  return rows;
};
