const db = require('../config/db');
const fieldCrypto = require('../utils/fieldCrypto');

// Bank account, UPI and PAN are encrypted at rest. Lists for admins get
// masked values; only the payout itself (getPayoutRequestById) and the
// artist's own view (getBankDetails / saveBankDetails) decrypt.
const SECRET_FIELDS = ['upi_id', 'account_number', 'pan_number'];
const maskRow = (row) => {
  if (!row) return row;
  for (const f of SECRET_FIELDS) if (f in row) row[f] = fieldCrypto.mask(row[f]);
  return row;
};
const decryptRow = (row) => {
  if (!row) return row;
  for (const f of SECRET_FIELDS) if (f in row) row[f] = fieldCrypto.decrypt(row[f]);
  return row;
};
const { AppError } = require('../utils/errors');

// ─── Earnings (existing, extended) ───────────────────────────────────────────

/**
 * Records an artist's earnings for a month and moves their wallet by the
 * DIFFERENCE from what was recorded before, so re-running a month never
 * pays twice. Must be called with a client inside an open transaction.
 *
 * @returns {{ previousAmount: number, delta: number }}
 */
exports.recordMonthlyEarning = async (client, { artist_user_id, month, total_streams, amount }) => {
  const prev = await client.query(
    `SELECT amount FROM artist_earnings
     WHERE artist_user_id = $1 AND month = $2
     FOR UPDATE`,
    [artist_user_id, month]
  );
  const previousAmount = prev.rows[0] ? Number(prev.rows[0].amount) : 0;

  await client.query(
    `INSERT INTO artist_earnings
       (artist_user_id, month, total_streams, amount)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (artist_user_id, month)
     DO UPDATE SET total_streams = $3, amount = $4`,
    [artist_user_id, month, total_streams, amount]
  );

  // Work in paise to avoid floating-point drift.
  const delta = (Math.round(amount * 100) - Math.round(previousAmount * 100)) / 100;

  if (delta !== 0) {
    await client.query(
      `INSERT INTO artist_wallets (artist_user_id, balance, total_earned, updated_at)
       VALUES ($1, $2, $2, NOW())
       ON CONFLICT (artist_user_id)
       DO UPDATE SET
         balance      = artist_wallets.balance + $2,
         total_earned = artist_wallets.total_earned + $2,
         updated_at   = NOW()`,
      [artist_user_id, delta]
    );
  }

  return { previousAmount, delta };
};

exports.getAll = async () => {
  const res = await db.query(
    `SELECT
        ae.*,
        ap.artist_name,
        u.email,
        abd.payment_type,
        abd.upi_id,
        abd.account_number,
        abd.ifsc_code,
        abd.account_name
     FROM artist_earnings ae
     LEFT JOIN artist_profiles ap ON ae.artist_user_id = ap.user_id
     LEFT JOIN users u ON u.id = ae.artist_user_id
     LEFT JOIN artist_bank_details abd ON abd.artist_user_id = ae.artist_user_id
     ORDER BY ae.created_at DESC`
  );
  return res.rows.map(maskRow);
};

exports.getByArtist = async (artistUserId) => {
  const res = await db.query(
    `SELECT *
     FROM artist_earnings
     WHERE artist_user_id = $1
     ORDER BY month DESC`,
    [artistUserId]
  );
  return res.rows;
};

exports.markPaid = async (id, razorpayPayoutId = null) => {
  await db.query(
    `UPDATE artist_earnings
     SET status = 'PAID', paid_at = NOW(), razorpay_payout_id = $2
     WHERE id = $1`,
    [id, razorpayPayoutId]
  );
};

// ─── Artist Wallets ───────────────────────────────────────────────────────────

exports.getWallet = async (artistUserId) => {
  const res = await db.query(
    `SELECT * FROM artist_wallets WHERE artist_user_id = $1`,
    [artistUserId]
  );
  return res.rows[0] || null;
};

exports.upsertWallet = async (artistUserId) => {
  await db.query(
    `INSERT INTO artist_wallets (artist_user_id)
     VALUES ($1)
     ON CONFLICT (artist_user_id) DO NOTHING`,
    [artistUserId]
  );
};

exports.debitWallet = async (artistUserId, amount, client = db) => {
  const res = await client.query(
    `UPDATE artist_wallets
     SET
       balance      = balance - $2,
       total_paid_out = total_paid_out + $2,
       updated_at   = NOW()
     WHERE artist_user_id = $1 AND balance >= $2
     RETURNING balance`,
    [artistUserId, amount]
  );
  if (res.rowCount === 0) throw new AppError('Insufficient wallet balance');
  return res.rows[0];
};

/** Puts back a debit whose payout failed. */
exports.refundWallet = async (client, artistUserId, amount) => {
  await client.query(
    `UPDATE artist_wallets
     SET balance = balance + $2, total_paid_out = total_paid_out - $2, updated_at = NOW()
     WHERE artist_user_id = $1`,
    [artistUserId, amount]
  );
};

/**
 * Moves a PENDING request to PROCESSING. Only one caller can win, so two
 * approvals of the same request (double click, two admins) can't both pay.
 * @returns {Promise<boolean>} false if it was not PENDING
 */
exports.claimPayoutRequest = async (client, requestId, adminId) => {
  const { rowCount } = await client.query(
    `UPDATE artist_payout_requests SET status = 'PROCESSING', approved_by = $2
     WHERE id = $1 AND status = 'PENDING'`,
    [requestId, adminId]
  );
  return rowCount === 1;
};

exports.getAllWallets = async () => {
  const res = await db.query(
    `SELECT
       aw.*,
       ap.artist_name,
       u.email,
       abd.payment_type,
       abd.upi_id,
       abd.account_number,
       abd.ifsc_code,
       abd.account_name
     FROM artist_wallets aw
     LEFT JOIN artist_profiles ap ON aw.artist_user_id = ap.user_id
     LEFT JOIN users u ON u.id = aw.artist_user_id
     LEFT JOIN artist_bank_details abd ON abd.artist_user_id = aw.artist_user_id
     ORDER BY aw.balance DESC`
  );
  return res.rows.map(maskRow);
};

// ─── Bank Details ─────────────────────────────────────────────────────────────

exports.saveBankDetails = async (artistUserId, data) => {
  const { payment_type, upi_id, account_number, ifsc_code, account_name, pan_number } = data;
  const res = await db.query(
    `INSERT INTO artist_bank_details
       (artist_user_id, payment_type, upi_id, account_number, ifsc_code, account_name, pan_number, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
     ON CONFLICT (artist_user_id)
     DO UPDATE SET
       payment_type   = $2,
       upi_id         = $3,
       account_number = $4,
       ifsc_code      = $5,
       account_name   = $6,
       pan_number     = $7,
       is_verified    = FALSE,
       updated_at     = NOW()
     RETURNING *`,
    [artistUserId, payment_type, fieldCrypto.encrypt(upi_id), fieldCrypto.encrypt(account_number), ifsc_code, account_name, fieldCrypto.encrypt(pan_number)]
  );
  return decryptRow(res.rows[0]);
};

exports.getBankDetails = async (artistUserId) => {
  const res = await db.query(
    `SELECT * FROM artist_bank_details WHERE artist_user_id = $1`,
    [artistUserId]
  );
  return decryptRow(res.rows[0] || null);
};

// ─── Payout Requests ──────────────────────────────────────────────────────────

exports.createPayoutRequest = async (artistUserId, amount) => {
  const res = await db.query(
    `INSERT INTO artist_payout_requests (artist_user_id, amount)
     VALUES ($1, $2)
     RETURNING *`,
    [artistUserId, amount]
  );
  return res.rows[0];
};

exports.getPayoutRequests = async (filters = {}) => {
  let where = '1=1';
  const params = [];
  let i = 1;

  if (filters.artistUserId) {
    where += ` AND apr.artist_user_id = $${i++}`;
    params.push(filters.artistUserId);
  }

  if (filters.status) {
    where += ` AND apr.status = $${i++}`;
    params.push(filters.status);
  }

  const res = await db.query(
    `SELECT
       apr.*,
       ap.artist_name,
       u.email,
       abd.payment_type,
       abd.upi_id,
       abd.account_number,
       abd.ifsc_code,
       abd.account_name
     FROM artist_payout_requests apr
     LEFT JOIN artist_profiles ap ON apr.artist_user_id = ap.user_id
     LEFT JOIN users u ON u.id = apr.artist_user_id
     LEFT JOIN artist_bank_details abd ON abd.artist_user_id = apr.artist_user_id
     WHERE ${where}
     ORDER BY apr.requested_at DESC`,
    params
  );
  return res.rows.map(maskRow);
};

exports.updatePayoutRequest = async (requestId, updates, client = db) => {
  const { status, razorpay_payout_id, failure_reason, approved_by } = updates;
  const res = await client.query(
    `UPDATE artist_payout_requests
     SET
       status             = COALESCE($2, status),
       razorpay_payout_id = COALESCE($3, razorpay_payout_id),
       failure_reason     = COALESCE($4, failure_reason),
       approved_by        = COALESCE($5, approved_by),
       processed_at       = CASE WHEN $2 IN ('COMPLETED', 'FAILED') THEN NOW() ELSE processed_at END
     WHERE id = $1
     RETURNING *`,
    [requestId, status, razorpay_payout_id, failure_reason, approved_by]
  );
  return res.rows[0];
};

exports.getPayoutRequestById = async (requestId) => {
  const res = await db.query(
    `SELECT
       apr.*,
       abd.payment_type,
       abd.upi_id,
       abd.account_number,
       abd.ifsc_code,
       abd.account_name,
       abd.pan_number
     FROM artist_payout_requests apr
     LEFT JOIN artist_bank_details abd ON abd.artist_user_id = apr.artist_user_id
     WHERE apr.id = $1`,
    [requestId]
  );
  return decryptRow(res.rows[0] || null);
};

// ─── Admin Dashboard ──────────────────────────────────────────────────────────

exports.getPayoutStats = async () => {
  const res = await db.query(
    `SELECT
       (SELECT COALESCE(SUM(balance), 0)         FROM artist_wallets)        AS total_wallet_balance,
       (SELECT COALESCE(SUM(total_earned), 0)    FROM artist_wallets)        AS total_ever_earned,
       (SELECT COALESCE(SUM(total_paid_out), 0)  FROM artist_wallets)        AS total_ever_paid,
       (SELECT COUNT(*) FROM artist_payout_requests WHERE status = 'PENDING') AS pending_requests,
       (SELECT COALESCE(SUM(amount), 0) FROM artist_payout_requests WHERE status = 'PENDING') AS pending_amount
    `
  );
  return res.rows[0];
};
