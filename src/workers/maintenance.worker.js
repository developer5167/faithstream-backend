const { Worker } = require('bullmq');
const logger = require('../config/logger');
const { QUEUES, getQueue, createConnection, finalAttempt } = require('../queues');
const sentry = require('../config/sentry');
const defaultSchedule = require('../jobs/schedule');

/**
 * Make Redis hold exactly the schedules in src/jobs/schedule.js: upsert
 * each one, and remove schedulers that are no longer listed (a renamed or
 * deleted job would otherwise keep firing).
 */
async function registerSchedules(schedule = defaultSchedule) {
  const queue = getQueue(QUEUES.MAINTENANCE);
  for (const job of schedule) {
    await queue.upsertJobScheduler(
      job.name,
      { pattern: job.pattern, tz: job.tz },
      { name: job.name, opts: job.attempts ? { attempts: job.attempts } : {} }
    );
  }
  const wanted = new Set(schedule.map((j) => j.name));
  for (const existing of await queue.getJobSchedulers()) {
    if (!wanted.has(existing.key)) {
      await queue.removeJobScheduler(existing.key);
      logger.info(`[Maintenance] Removed stale schedule ${existing.key}`);
    }
  }
}

/** Runs a maintenance job by name. Throwing makes BullMQ retry it. */
function processorFor(schedule = defaultSchedule) {
  const byName = new Map(schedule.map((j) => [j.name, j]));
  return async (job) => {
    const def = byName.get(job.name);
    if (!def) throw new Error(`Unknown maintenance job: ${job.name}`);
    logger.info(`[Maintenance] Running ${job.name} (attempt ${job.attemptsMade + 1})`);
    return def.run(job.data);
  };
}

/** Start the maintenance worker. Returns an async stop(). */
async function start({ schedule = defaultSchedule } = {}) {
  await registerSchedules(schedule);

  const worker = new Worker(QUEUES.MAINTENANCE, processorFor(schedule), {
    connection: createConnection(),
    concurrency: 1, // jobs touch the same tables; one at a time is plenty
    lockDuration: 5 * 60_000, // backups and payouts can run for minutes
  });
  worker.on('completed', (job, result) => logger.info(`[Maintenance] ${job.name} done`, { result }));
  worker.on('failed', (job, err) => {
    logger.error(`[Maintenance] ${job?.name} failed`, { attempt: job?.attemptsMade, err });
    if (finalAttempt(job)) sentry.capture(err, { job: job?.name });
  });
  worker.on('error', (err) => logger.error('[Maintenance] Worker error', { err }));

  logger.info(`[Maintenance] Worker started; ${schedule.length} schedule(s) registered`);
  return async function stop() {
    await worker.close(); // waits for the running job
  };
}

module.exports = { start, registerSchedules, processorFor };
