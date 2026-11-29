/**
 * Monthly payout: pro-rata earnings for every artist, credited to wallets.
 * Scheduled in src/jobs/schedule.js; can also be triggered by an admin via
 * POST /api/admin/payouts/trigger. calculateMonthlyPayouts is safe to
 * re-run for the same month (it credits only the difference).
 */
const payoutService = require('../services/payout.service');
const logger = require('../config/logger');

/** The calendar month before `now`, in UTC (revenue is bucketed by UTC month). */
function previousMonth(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** @param {string} [month] YYYY-MM; defaults to last month */
async function runMonthlyPayout(month = previousMonth()) {
  logger.info(`[MonthlyPayoutJob] Starting calculation for ${month}`);
  const result = await payoutService.calculateMonthlyPayouts(month);
  logger.info(`[MonthlyPayoutJob] Finished for ${month}`, result);
  return result;
}

module.exports = { runMonthlyPayout, previousMonth };
