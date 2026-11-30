const { envFile } = require('./config/env');
const logger = require('./config/logger');
const { validateEnv } = require('./config/validateEnv');

logger.info(`[Config] Loaded environment from ${envFile}`);
// Before the app loads, so its modules are instrumented.
require('./config/sentry').init('api');

// Fail fast on bad config, before connecting to anything.
try {
  const { warnings } = validateEnv();
  warnings.forEach((w) => logger.warn(`[Config] WARNING: ${w}`));
} catch (err) {
  logger.error(`[Config] ${err.message}`);
  process.exit(1);
}

const app = require('./app');
const shutdown = require('./utils/shutdown');
const pool = require('./config/db');
const redisClient = require('./config/redis');
const { closeQueues } = require('./queues');

// HTTP only. Scheduled jobs and the play recorder run in src/worker.js,
// unless RUN_WORKER_IN_API=true (single-instance deployments).
const runWorkerHere = process.env.RUN_WORKER_IN_API === 'true';

shutdown.installSignalHandlers();
// Closed in reverse: HTTP first, connections last.
shutdown.onShutdown('database', () => pool.end());
shutdown.onShutdown('redis', () => redisClient.close());
shutdown.onShutdown('queues', closeQueues);

if (runWorkerHere) {
  // Registered now (not when started) so it closes after the HTTP server.
  let stopWorkers;
  shutdown.onShutdown('background workers', () => stopWorkers?.());
  require('./workers')
    .startBackgroundWorkers()
    .then((stop) => { stopWorkers = stop; })
    .catch((err) => logger.error('[Worker] In-process worker failed to start', { err }));
}

const server = app.listen(process.env.PORT, () => {
  logger.info(`🚀 FaithStream API on port ${process.env.PORT}${runWorkerHere ? ' (with background worker)' : ''}`);
});

// Longer than the load balancer's idle timeout (60 s on most), so the
// proxy never reuses a connection the server has just closed (random 502s).
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

shutdown.onShutdown('http server', () => new Promise((resolve) => {
  // Stop accepting; in-flight requests finish, idle keep-alive sockets close now.
  server.close(() => resolve());
  server.closeIdleConnections();
}));
