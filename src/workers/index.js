const logger = require('../config/logger');

/**
 * Background work that must not run in the HTTP process by default:
 * scheduled jobs (maintenance queue) and the play recorder.
 * Transcoding runs separately (src/workers/ffmpegWorker.js, needs ffmpeg).
 *
 * Returns an async stop() that shuts each part down in reverse order.
 */
async function startBackgroundWorkers() {
  const stops = [];
  try {
    stops.push(await require('./maintenance.worker').start());
    stops.push(await require('./playRecorder').start());
    stops.push(await require('./heartbeat').start());
  } catch (err) {
    for (const stop of stops.reverse()) await stop().catch(() => {});
    throw err;
  }
  logger.info('[Workers] Background workers running');
  return async function stopBackgroundWorkers() {
    for (const stop of [...stops].reverse()) await stop();
  };
}

module.exports = { startBackgroundWorkers };
