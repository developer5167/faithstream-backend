const logger = require('../config/logger');
const sentry = require('../config/sentry');

/**
 * Graceful shutdown for every process (API, worker, transcoder).
 *
 * Register cleanup with onShutdown() in start-up order; on SIGTERM/SIGINT
 * the tasks run in reverse (stop taking work first, close connections
 * last). If they take longer than SHUTDOWN_TIMEOUT_MS the process exits
 * anyway, so a stuck connection can't block a deploy. Render and Docker
 * send SIGTERM and wait about 30 s before SIGKILL.
 */
const TIMEOUT_MS = Number(process.env.SHUTDOWN_TIMEOUT_MS) || 25_000;
const tasks = [];
let shuttingDown = false;

function onShutdown(name, fn) {
  tasks.push({ name, fn });
}

const isShuttingDown = () => shuttingDown;

/** Run the registered tasks newest-first; one failing doesn't skip the rest. */
async function runTasks() {
  for (const { name, fn } of [...tasks].reverse()) {
    try {
      await fn();
      logger.info(`[Shutdown] ${name} closed`);
    } catch (err) {
      logger.error(`[Shutdown] ${name} failed to close`, { error: err.message });
    }
  }
}

async function shutdown(reason, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`[Shutdown] ${reason}: shutting down`);
  setTimeout(() => {
    logger.error(`[Shutdown] Still running after ${TIMEOUT_MS} ms; forcing exit`);
    process.exit(1);
  }, TIMEOUT_MS).unref();
  await runTasks();
  await sentry.flush(); // send queued error reports before exiting
  process.exit(exitCode);
}

function installSignalHandlers() {
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.error('[Process] Unhandled promise rejection', { err: reason });
    sentry.capture(reason);
  });
  process.on('uncaughtException', (err) => {
    // State is unknown after an uncaught exception: log, clean up, exit non-zero.
    logger.error('[Process] Uncaught exception', { err });
    sentry.capture(err);
    shutdown('uncaughtException', 1);
  });
}

module.exports = { onShutdown, shutdown, installSignalHandlers, isShuttingDown, runTasks, _tasks: tasks };
