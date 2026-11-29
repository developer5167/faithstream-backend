const os = require('os');
const redisClient = require('../config/redis');
const logger = require('../config/logger');

/**
 * The background worker writes this key every 30 s (expires after 90 s);
 * /api/health reports the worker as down when it's missing.
 */
const HEARTBEAT_KEY = 'worker:heartbeat';
const INTERVAL_MS = 30_000;

async function start() {
  const beat = () =>
    redisClient
      .set(HEARTBEAT_KEY, JSON.stringify({ instance: `${os.hostname()}:${process.pid}`, at: new Date().toISOString() }), { EX: 90 })
      .catch((err) => logger.warn('[Heartbeat] Could not write heartbeat', { error: err.message }));
  await beat();
  const timer = setInterval(beat, INTERVAL_MS);
  return async () => {
    clearInterval(timer);
    await redisClient.del(HEARTBEAT_KEY).catch(() => {});
  };
}

module.exports = { start, HEARTBEAT_KEY };
