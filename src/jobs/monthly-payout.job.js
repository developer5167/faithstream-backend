/**
 * Monthly Payout Job
 * Calculates pro-rata earnings for all artists and credits their wallets.
 * Runs automatically on the 1st of every month via node-cron (see server.js).
 * Can also be triggered manually via POST /api/admin/payouts/trigger.
 *
 * Both paths use payoutService.calculateMonthlyPayouts, which is safe to
 * re-run for the same month.
 */

const payoutService = require('../services/payout.service');
const logger = require('../config/logger');

/**
 * @param {string} month - YYYY-MM format, e.g. "2026-02"
 */
exports.runMonthlyPayout = async (month) => {
  logger.info(`[MonthlyPayoutJob] Starting calculation for ${month}`);
  const result = await payoutService.calculateMonthlyPayouts(month);
  logger.info(`[MonthlyPayoutJob] Finished for ${month}`, result);
  return result;
};
