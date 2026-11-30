const crypto = require('crypto');
const IORedis = require('ioredis');
const { Queue } = require('bullmq');
const redisUrl = require('../config/redisUrl');
const logger = require('../config/logger');

/**
 * BullMQ queues. Jobs live in Redis until a worker finishes them, so a
 * crash or deploy mid-job means a retry, not a lost job (the old Redis
 * lists were popped before the work was done).
 *
 *   transcode    one job per uploaded song audio; run by the ffmpeg worker
 *   maintenance  scheduled jobs (payouts, expiry, cleanup, backup); run by
 *                src/worker.js. Schedules are in src/jobs/schedule.js.
 *
 * BullMQ talks to Redis through ioredis (its long-standing default driver);
 * the rest of the app uses node-redis.
 */

const QUEUES = { TRANSCODE: 'transcode', MAINTENANCE: 'maintenance' };

const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 30_000 },
  removeOnComplete: { age: 7 * 24 * 3600, count: 1000 },
  removeOnFail: { age: 30 * 24 * 3600 }, // kept for a month so failures can be inspected and retried
};

/** A new ioredis connection configured the way BullMQ needs. */
function createConnection() {
  const conn = new IORedis(redisUrl(), { maxRetriesPerRequest: null });
  conn.on('error', (err) => logger.error('[Queue] Redis error', { error: err.message }));
  return conn;
}

let sharedConnection;
const queues = new Map();

/** Producer-side queue; opened on first use so processes that never enqueue never connect. */
function getQueue(name) {
  if (!queues.has(name)) {
    sharedConnection ??= createConnection();
    queues.set(name, new Queue(name, { connection: sharedConnection, defaultJobOptions: DEFAULT_JOB_OPTIONS }));
  }
  return queues.get(name);
}

async function closeQueues() {
  await Promise.all([...queues.values()].map((q) => q.close()));
  queues.clear();
  if (sharedConnection) {
    await sharedConnection.quit().catch(() => {});
    sharedConnection = undefined;
  }
}

/**
 * Queue HLS transcoding for a song's current audio. The job id is derived
 * from the song and the audio key, so enqueueing the same upload twice
 * makes one job, while a re-upload (new key) makes a new one.
 */
function enqueueTranscode(songId, audioKey) {
  const digest = crypto.createHash('sha1').update(String(audioKey)).digest('hex').slice(0, 16);
  return getQueue(QUEUES.TRANSCODE).add(
    'transcode',
    { songId },
    { jobId: `song-${songId}-${digest}`, backoff: { type: 'exponential', delay: 60_000 } }
  );
}

/** True when a failed job won't be retried (worth reporting, not just logging). */
const finalAttempt = (job) => !!job && job.attemptsMade >= (job.opts?.attempts ?? 1);

module.exports = { QUEUES, DEFAULT_JOB_OPTIONS, createConnection, getQueue, closeQueues, enqueueTranscode, finalAttempt };
