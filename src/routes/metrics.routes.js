/**
 * GET /metrics — Prometheus text format, for a scraper (Grafana Cloud,
 * Better Stack, …). Requires `Authorization: Bearer <METRICS_TOKEN>`;
 * without METRICS_TOKEN configured the endpoint doesn't exist (404).
 *
 * Besides the API process's own metrics it reports, read from Redis at
 * scrape time: the plays backlog, job counts per queue and state, and the
 * age of the background worker's heartbeat (the worker has no HTTP port).
 */
const crypto = require('crypto');
const router = require('express').Router();
const redisClient = require('../config/redis');
const { client, registry } = require('../config/metrics');
const { HEARTBEAT_KEY } = require('../workers/heartbeat');
const { PLAYS_STREAM } = require('../queues/plays');
const { QUEUES, getQueue } = require('../queues');
const logger = require('../config/logger');

const tokenOk = (header) => {
  const expected = process.env.METRICS_TOKEN;
  if (!expected) return false;
  const given = /^Bearer (.+)$/.exec(header || '')?.[1] || '';
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
};

const safe = async (what, fn) => {
  try { return await fn(); } catch (err) { logger.warn(`[Metrics] ${what} unavailable`, { err }); return null; }
};

new client.Gauge({
  name: 'faithstream_plays_backlog',
  help: 'Counted plays waiting in the Redis stream for the worker',
  registers: [registry],
  async collect() {
    const n = await safe('plays backlog', () => redisClient.xLen(PLAYS_STREAM));
    if (n !== null) this.set(n);
  },
});

new client.Gauge({
  name: 'faithstream_queue_jobs',
  help: 'Background jobs by queue and state',
  labelNames: ['queue', 'state'],
  registers: [registry],
  async collect() {
    for (const queue of Object.values(QUEUES)) {
      const counts = await safe(`${queue} queue`, () => getQueue(queue).getJobCounts('waiting', 'active', 'delayed', 'failed'));
      for (const [state, n] of Object.entries(counts || {})) this.set({ queue, state }, n);
    }
  },
});

// Labelled so that, with no heartbeat, the age is absent rather than 0
// ("just checked in"). Alert on faithstream_worker_up == 0.
// Labelled so that, with no heartbeat, the age is absent rather than 0
// ("just checked in"). Alert on faithstream_worker_up == 0. Each gauge reads
// the heartbeat itself: prom-client collects all metrics concurrently.
const readHeartbeat = () => safe('worker heartbeat', async () => {
  const beat = await redisClient.get(HEARTBEAT_KEY);
  return beat ? Date.parse(JSON.parse(beat).at) : null;
});
new client.Gauge({
  name: 'faithstream_worker_heartbeat_age_seconds',
  help: 'Seconds since the background worker last checked in (absent: no worker)',
  labelNames: ['worker'],
  registers: [registry],
  async collect() {
    this.reset();
    const at = await readHeartbeat();
    if (at) this.set({ worker: 'background' }, (Date.now() - at) / 1000);
  },
});
new client.Gauge({
  name: 'faithstream_worker_up',
  help: '1 if a background worker checked in within the last 90 seconds',
  registers: [registry],
  async collect() {
    this.set((await readHeartbeat()) ? 1 : 0);
  },
});

router.get('/', async (req, res) => {
  if (!tokenOk(req.get('authorization'))) return res.status(404).end();
  res.set('Content-Type', registry.contentType);
  res.send(await registry.metrics());
});

module.exports = router;
