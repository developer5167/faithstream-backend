/**
 * Scheduled jobs, run by the maintenance worker (src/workers/maintenance.worker.js).
 *
 * BullMQ creates one job per slot in Redis, so with several workers each
 * slot still runs once, and a slot that comes due while no worker is up
 * runs as soon as one starts (node-cron in the API skipped it). Failed
 * jobs are retried with backoff (src/queues DEFAULT_JOB_OPTIONS).
 *
 * Every job here must be safe to run twice.
 */
module.exports = [
  {
    name: 'monthly-payout',
    pattern: '0 2 1 * *', // 02:00 UTC on the 1st, for the previous month
    tz: 'UTC',
    run: () => require('./monthly-payout.job').runMonthlyPayout(),
  },
  {
    name: 'subscription-expiry',
    pattern: '0 2 * * *',
    tz: 'UTC',
    run: () => require('./subscription-expiry.job')(),
  },
  {
    name: 'ad-cleanup',
    pattern: '0 * * * *',
    tz: 'UTC',
    run: () => require('./ad_cleanup.job')(),
  },
  {
    name: 'draft-cleanup',
    pattern: '0 3 * * *',
    tz: 'UTC',
    run: () => require('./draft-cleanup.job')(),
  },
  {
    name: 'db-backup',
    pattern: '0 3 * * *', // 03:00 IST, off-peak for Indian users
    tz: 'Asia/Kolkata',
    attempts: 2,
    run: () => require('../services/backup.service').runBackup(),
  },
];
