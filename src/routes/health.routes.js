const router = require('express').Router();
const db = require('../config/db');
const redisClient = require('../config/redis');
const logger = require('../config/logger');
const { isShuttingDown } = require('../utils/shutdown');
const { HEARTBEAT_KEY } = require('../workers/heartbeat');
const { PLAYS_STREAM } = require('../queues/plays');
const { QUEUES, getQueue } = require('../queues');

const startTime = Date.now();
const CHECK_TIMEOUT_MS = 3000;

function withTimeout(promise) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timed out')), CHECK_TIMEOUT_MS).unref()),
  ]);
}

/** { status: 'up' | 'down', responseTime } — failures are logged, not returned (public endpoint). */
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const value = await withTimeout(fn());
    return { status: 'up', responseTime: `${Date.now() - t0}ms`, value };
  } catch (err) {
    logger.warn(`[Health] ${name} check failed`, { error: err.message });
    return { status: 'down' };
  }
}

const checkDatabase = () => check('database', () => db.query('SELECT 1'));
const checkRedis = () => check('redis', () => redisClient.ping());

/** GET /api/health/live — the process is running. Use for liveness/restart probes. */
router.get('/live', (req, res) => res.json({ status: 'ok' }));

/**
 * GET /api/health/ready — this instance can serve requests. Use for load
 * balancer / Render health checks. 503 while shutting down, so traffic
 * drains before the process exits.
 */
router.get('/ready', async (req, res) => {
  if (isShuttingDown()) return res.status(503).json({ status: 'shutting_down' });
  const [database, redis] = await Promise.all([checkDatabase(), checkRedis()]);
  const ok = database.status === 'up' && redis.status === 'up';
  res.status(ok ? 200 : 503).json({ status: ok ? 'ready' : 'unavailable', checks: { database: database.status, redis: redis.status } });
});

/**
 * GET /api/health — full report for uptime monitors. 503 when the database
 * or Redis is down. A missing background worker shows as status "degraded"
 * (still 200, so it never takes the API out of rotation); alert on that text.
 */
router.get('/', async (req, res) => {
  const [database, redis, worker, playsBacklog, transcode] = await Promise.all([
    checkDatabase(),
    checkRedis(),
    check('worker', async () => {
      const beat = await redisClient.get(HEARTBEAT_KEY);
      if (!beat) throw new Error('no heartbeat');
      return JSON.parse(beat).at;
    }),
    check('plays backlog', () => redisClient.xLen(PLAYS_STREAM)),
    check('transcode queue', () => getQueue(QUEUES.TRANSCODE).getJobCounts('waiting', 'active', 'failed')),
  ]);

  const coreUp = database.status === 'up' && redis.status === 'up';
  const status = !coreUp ? 'unhealthy' : worker.status === 'up' ? 'healthy' : 'degraded';
  const mem = process.memoryUsage();

  res.status(coreUp ? 200 : 503).json({
    status,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
    version: process.env.npm_package_version || '1.0.0',
    checks: {
      database: { status: database.status, responseTime: database.responseTime },
      redis: { status: redis.status, responseTime: redis.responseTime },
      worker: { status: worker.status, lastHeartbeat: worker.value },
    },
    queues: {
      playsPending: playsBacklog.value ?? null,
      transcode: transcode.value ?? null,
    },
    memory: { rssMB: Math.round(mem.rss / 1024 / 1024), heapUsedMB: Math.round(mem.heapUsed / 1024 / 1024) },
  });
});

module.exports = router;
