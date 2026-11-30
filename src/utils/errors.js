const logger = require('../config/logger');
const sentry = require('../config/sentry');
const { counters } = require('../config/metrics');

/**
 * An error whose message is safe to show to the user ("Album not found",
 * "Insufficient wallet balance"). Anything else thrown is treated as
 * internal: logged in full, but the client only sees a generic message.
 */
class AppError extends Error {
  constructor(message, status = 400, code) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    if (code) this.code = code;
  }
}

// Postgres errors that are the client's fault, mapped to safe messages.
const PG_ERRORS = {
  '23505': [409, 'This record already exists'],
  '23503': [400, 'A related record does not exist'],
  '23502': [400, 'A required field is missing'],
  '23514': [400, 'A value is not allowed'],
  '22P02': [400, 'Invalid identifier or value format'],
  '22001': [400, 'A value is too long'],
};
const isPgError = (err) => typeof err?.code === 'string' && typeof err?.severity === 'string';
const JWT_ERRORS = new Set(['TokenExpiredError', 'JsonWebTokenError', 'NotBeforeError']);

/** @returns {{ status: number, message: string, expose: boolean }} */
function classify(err) {
  if (err instanceof AppError) return { status: err.status, message: err.message, expose: true };
  if (isPgError(err) && PG_ERRORS[err.code]) {
    const [status, message] = PG_ERRORS[err.code];
    return { status, message, expose: true };
  }
  if (JWT_ERRORS.has(err?.name)) return { status: 401, message: 'Invalid or expired token', expose: true };
  if (err?.type === 'entity.parse.failed') return { status: 400, message: 'Malformed JSON body', expose: true };
  if (err?.type === 'entity.too.large') return { status: 413, message: 'Request body too large', expose: true };
  return { status: 500, message: 'Internal server error', expose: false };
}

/** Message safe to put in a response body. */
function publicMessage(err, fallback = 'Internal server error') {
  const c = classify(err);
  return c.expose ? c.message : fallback;
}

/** HTTP status for a thrown value: its own if known, otherwise a 5xx. */
function statusOf(err, fallback = 500) {
  const c = classify(err);
  return c.expose ? c.status : Math.max(fallback, 500);
}

/**
 * Sends `{ error }` for any thrown value. Known errors keep their status;
 * unknown ones are logged and become a 500 with a generic message and the
 * request id.
 */
function sendError(res, err, req) {
  const c = classify(err);
  const r = req || res.req;
  if (!c.expose) {
    logger.error(`Unhandled error on ${r?.method} ${logger.redactUrl(r?.originalUrl)}`, { err });
    sentry.capture(err, { route: `${r?.method} ${r?.route?.path ?? ''}` });
    counters.unexpectedErrors.inc();
    // Lets support match a user's report to the log line.
    return res.status(c.status).json(r?.id ? { error: c.message, requestId: r.id } : { error: c.message });
  }
  return res.status(c.status).json({ error: c.message });
}

module.exports = { AppError, classify, publicMessage, statusOf, sendError };
