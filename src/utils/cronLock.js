const os = require('os');
const redisClient = require('../config/redis');
const logger = require('../config/logger');

const INSTANCE_ID = `${os.hostname()}:${process.pid}`;
const REDIS_TIMEOUT_MS = 5000;

/**
 * Wraps a cron handler so that when several server instances run the same
 * schedule, only one of them executes each scheduled run.
 *
 * The lock key contains the minute the job fired in (UTC) and is left to
 * expire rather than released, so an instance whose clock is a few seconds
 * behind can't run the same slot again after the first one finishes.
 *
 * If Redis is unreachable the job still runs (logged as an error): skipping
 * a backup or expiry sweep silently is worse than an occasional duplicate,
 * and money jobs have their own database-level protection.
 */
function runOncePerSlot(jobName, handler, { ttlSeconds = 60 * 60 } = {}) {
  return async (...args) => {
    const slot = new Date().toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM
    const key = `cron_lock:${jobName}:${slot}`;

    let acquired = true;
    try {
      const result = await Promise.race([
        redisClient.set(key, INSTANCE_ID, { NX: true, EX: ttlSeconds }),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Redis lock timed out')), REDIS_TIMEOUT_MS)
        ),
      ]);
      acquired = result === 'OK';
    } catch (err) {
      logger.error(`[CronLock] Could not take lock for ${jobName}; running without it`, {
        error: err.message,
      });
    }

    if (!acquired) {
      logger.info(`[CronLock] ${jobName} (${slot}) is running on another instance, skipping`);
      return;
    }

    return handler(...args);
  };
}

module.exports = { runOncePerSlot };
