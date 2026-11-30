const { withTransaction, tryLock } = require('../repositories/tx');
const payoutRepo = require('../repositories/payout.repo');
const notificationService = require('./notification.service');

const streamRepo = require('../repositories/stream.repo');
const subRepo    = require('../repositories/subscription.repo');
const { AppError } = require('../utils/errors');
const logger = require('../config/logger');
const { counters } = require('../config/metrics');

const MIN_WITHDRAWAL_AMOUNT = 100; // ₹100 minimum
const PLATFORM_CUT = 0.30;
const ARTIST_CUT   = 0.70;

// ─── Monthly Calculation ──────────────────────────────────────────────────────

/**
 * Run monthly payout calculation for a given month (YYYY-MM).
 * Calculates each artist's pro-rata share and credits their wallet.
 *
 * Safe to run more than once for the same month (cron + admin trigger, or
 * several server instances): wallets only move by the difference from the
 * previous run, the whole month is one transaction, and a per-month
 * Postgres advisory lock stops two runs from overlapping.
 */
exports.calculateMonthlyPayouts = (month) => withTransaction(async (client) => {
  // Nothing is written before these early returns, so committing them is a no-op.
  if (!(await tryLock(client, `monthly_payout:${month}`))) {
    return { month, skipped: true, message: 'A payout run for this month is already in progress' };
  }

  const totalRevenue = await streamRepo.getMonthlyRevenue(month);
  if (totalRevenue === 0) {
    return { month, totalRevenue: 0, artists: 0, message: 'No revenue for this month' };
  }

  const artistPool   = totalRevenue * ARTIST_CUT;
  const totalStreams = await streamRepo.getTotalStreamsForMonth(month);
  if (totalStreams === 0) {
    return { month, totalRevenue, artists: 0, message: 'No streams for this month' };
  }

  const artistStreams = await streamRepo.getMonthlyArtistStreams(month);

  let credited = 0;
  let walletAdjustments = 0;
  let amountCreditedThisRun = 0;

  for (const row of artistStreams) {
    const share  = parseInt(row.streams) / totalStreams;
    const amount = parseFloat((artistPool * share).toFixed(2));

    if (amount <= 0) continue;

    const { delta } = await payoutRepo.recordMonthlyEarning(client, {
      artist_user_id: row.artist_user_id,
      month,
      total_streams:  parseInt(row.streams),
      amount,
    });

    credited++;
    if (delta !== 0) {
      walletAdjustments++;
      amountCreditedThisRun += delta;
    }
  }

  return {
    month,
    totalRevenue,
    artistPool,
    totalStreams,
    artistsProcessed: artistStreams.length,
    artistsCredited: credited,
    walletAdjustments,
    amountCreditedThisRun: Math.round(amountCreditedThisRun * 100) / 100,
  };
});

// ─── Artist Earnings ──────────────────────────────────────────────────────────

exports.getArtistEarnings = async (artistUserId) => {
  const [wallet, earnings, requests] = await Promise.all([
    payoutRepo.getWallet(artistUserId),
    payoutRepo.getByArtist(artistUserId),
    payoutRepo.getPayoutRequests({ artistUserId }),
  ]);

  return {
    wallet: wallet || { balance: 0, total_earned: 0, total_paid_out: 0 },
    monthly_earnings: earnings,
    payout_requests:  requests,
  };
};

// ─── Bank Details ─────────────────────────────────────────────────────────────

exports.saveBankDetails = async (artistUserId, data) => {
  const { payment_type } = data;

  if (payment_type === 'UPI' && !data.upi_id) {
    throw new AppError('UPI ID is required for UPI payment type');
  }
  if (payment_type === 'BANK' && (!data.account_number || !data.ifsc_code || !data.account_name)) {
    throw new AppError('Account number, IFSC code, and account name are required for BANK payment type');
  }

  return payoutRepo.saveBankDetails(artistUserId, data);
};

exports.getBankDetails = async (artistUserId) => {
  return payoutRepo.getBankDetails(artistUserId);
};

// ─── Withdrawal Request ───────────────────────────────────────────────────────

exports.requestWithdrawal = async (artistUserId, amount) => {
  if (amount < MIN_WITHDRAWAL_AMOUNT) {
    throw new AppError(`Minimum withdrawal amount is ₹${MIN_WITHDRAWAL_AMOUNT}`);
  }

  // Check bank details exist
  const bankDetails = await payoutRepo.getBankDetails(artistUserId);
  if (!bankDetails) {
    throw new AppError('Please add your bank / UPI details before requesting a withdrawal');
  }

  // Check wallet balance
  const wallet = await payoutRepo.getWallet(artistUserId);
  if (!wallet || wallet.balance < amount) {
    throw new AppError(`Insufficient wallet balance. Available: ₹${wallet ? wallet.balance : 0}`);
  }

  // Check no pending request
  const pending = await payoutRepo.getPayoutRequests({ artistUserId, status: 'PENDING' });
  if (pending.length > 0) {
    throw new AppError('You already have a pending withdrawal request. Please wait for it to be processed.');
  }

  const request = await payoutRepo.createPayoutRequest(artistUserId, amount);
  return request;
};

// ─── Admin: Process Payout ────────────────────────────────────────────────────

/**
 * Pays out a withdrawal request.
 *
 * The request is claimed (PENDING -> PROCESSING) and the wallet debited in
 * one transaction before any money moves, so a second approval finds it
 * already claimed and a failure after the bank transfer can't leave it
 * retryable. If the transfer fails, the debit is refunded and the request
 * is marked FAILED. RazorpayX also gets an idempotency key per request.
 */
exports.approvePayoutRequest = async (requestId, adminId) => {
  const request = await payoutRepo.getPayoutRequestById(requestId);
  if (!request) throw new AppError('Payout request not found');
  if (request.status !== 'PENDING') throw new AppError(`Request is already ${request.status}`);

  await withTransaction(async (client) => {
    if (!(await payoutRepo.claimPayoutRequest(client, requestId, adminId))) {
      throw new AppError('Request is already being processed');
    }
    await payoutRepo.debitWallet(request.artist_user_id, request.amount, client);
  });

  let razorpayPayoutId;
  try {
    razorpayPayoutId = await _sendRazorpayPayout(request);
  } catch (err) {
    counters.payouts.inc({ result: 'failed' });
    await withTransaction(async (client) => {
      await payoutRepo.refundWallet(client, request.artist_user_id, request.amount);
      await payoutRepo.updatePayoutRequest(requestId, { status: 'FAILED', failure_reason: err.message }, client);
    });
    throw err;
  }

  await payoutRepo.updatePayoutRequest(requestId, { status: 'COMPLETED', razorpay_payout_id: razorpayPayoutId });
  counters.payouts.inc({ result: 'completed' });

  notificationService.sendToUser(
    request.artist_user_id,
    '💰 Payout Processed',
    `Your payout of ₹${request.amount} has been successfully processed.`,
    { type: 'payout_processed', payout_id: requestId }
  );

  return { success: true, razorpay_payout_id: razorpayPayoutId };
};

// ─── Razorpay X Payout (internal) ────────────────────────────────────────────

async function _sendRazorpayPayout(request) {
  // Razorpay X Payouts API
  // Requires RAZORPAY_X_KEY_ID and RAZORPAY_X_KEY_SECRET in .env
  // and an activated Razorpay X account.
  const keyId     = process.env.RAZORPAY_X_KEY_ID;
  const keySecret = process.env.RAZORPAY_X_KEY_SECRET;

  if (!keyId || !keySecret) {
    // Never pretend money was sent in production: the wallet would be
    // debited and the request marked paid with nothing transferred.
    if (process.env.NODE_ENV === 'production') {
      throw new AppError('Payouts are not configured (RazorpayX keys missing)', 503);
    }
    logger.warn('RazorpayX keys not set: simulating payout success (development only)');
    return `sim_payout_${request.id}`;
  }

  const axios  = require('axios');
  const amountPaise = Math.round(request.amount * 100);

  let fundAccount;
  if (request.payment_type === 'UPI') {
    fundAccount = { account_type: 'vpa', vpa: { address: request.upi_id } };
  } else {
    fundAccount = {
      account_type: 'bank_account',
      bank_account: {
        name:           request.account_name,
        ifsc:           request.ifsc_code,
        account_number: request.account_number,
      },
    };
  }

  const response = await axios.post(
    'https://api.razorpay.com/v1/payouts',
    {
      account_number: process.env.RAZORPAY_X_ACCOUNT_NUMBER,
      amount:         amountPaise,
      currency:       'INR',
      mode:           request.payment_type === 'UPI' ? 'UPI' : 'NEFT',
      purpose:        'payout',
      fund_account:   fundAccount,
      queue_if_low_balance: true,
      reference_id:   `faithstream_payout_${request.id}`,
      narration:      'FaithStream Artist Payout',
    },
    {
      auth: { username: keyId, password: keySecret },
      // Same key for the same request: a retried call can't pay twice.
      headers: { 'X-Payout-Idempotency': `faithstream_payout_${request.id}` },
    }
  );

  return response.data.id; // razorpay payout ID
}
