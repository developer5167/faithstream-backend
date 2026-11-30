/**
 * Background worker process: scheduled jobs and the play recorder.
 *   npm run worker            (production)
 *   npm run worker:dev        (development, restarts on change)
 *
 * Run at least one alongside the API. On a single small instance you can
 * instead set RUN_WORKER_IN_API=true and the API process runs this too.
 */
const { envFile } = require('./config/env');
const logger = require('./config/logger');
const { validateEnv } = require('./config/validateEnv');

logger.setService('worker');
logger.info(`[Config] Loaded environment from ${envFile}`);
require('./config/sentry').init('worker');

try {
  const { warnings } = validateEnv(process.env, { service: 'worker' });
  warnings.forEach((w) => logger.warn(`[Config] WARNING: ${w}`));
} catch (err) {
  logger.error(`[Config] ${err.message}`);
  process.exit(1);
}

const shutdown = require('./utils/shutdown');
const pool = require('./config/db');
const redisClient = require('./config/redis');
const { closeQueues } = require('./queues');
const { startBackgroundWorkers } = require('./workers');

shutdown.installSignalHandlers();
shutdown.onShutdown('database', () => pool.end());
shutdown.onShutdown('redis', () => redisClient.close());
shutdown.onShutdown('queues', closeQueues);

startBackgroundWorkers()
  .then((stop) => shutdown.onShutdown('background workers', stop))
  .catch((err) => {
    logger.error('[Worker] Failed to start', { err });
    shutdown.shutdown('startup failure', 1);
  });
