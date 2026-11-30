/**
 * Error tracking (Sentry). Off unless SENTRY_DSN is set.
 *
 * Reported: unexpected errors (the ones that become a 500), failed jobs,
 * crashes. Not reported: AppErrors and other errors the user caused.
 *
 * Privacy: no cookies, auth headers, request bodies or IPs are sent; query
 * strings are redacted like the logs; the user is identified by id only.
 * Events carry the environment (APP_ENV), service and request id, so an
 * event can be matched to its log lines.
 */
const Sentry = require('@sentry/node');
const { appEnv } = require('./appEnv');
const requestContext = require('./requestContext');
const logger = require('./logger');

let enabled = false;

function scrub(event) {
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    if (event.request.headers) {
      for (const h of Object.keys(event.request.headers)) {
        if (/authorization|cookie|token|signature/i.test(h)) delete event.request.headers[h];
      }
    }
    if (event.request.url) event.request.url = logger.redactUrl(event.request.url);
    if (typeof event.request.query_string === 'string') event.request.query_string = logger.redactUrl(`?${event.request.query_string}`).slice(1);
  }
  if (event.user) event.user = event.user.id ? { id: event.user.id } : undefined;
  if (event.extra) event.extra = logger.clean(event.extra);
  return event;
}

/** Call once, first thing in an entry point. */
function init(service) {
  if (enabled || !process.env.SENTRY_DSN) return false;
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: appEnv(),
    // Render sets RENDER_GIT_COMMIT; elsewhere set SENTRY_RELEASE.
    release: process.env.SENTRY_RELEASE || process.env.RENDER_GIT_COMMIT,
    // SDK 11 collects user info, cookies, headers, query strings and bodies
    // by default (sendDefaultPii no longer exists). None of it is sent;
    // scrub() below also removes them, belt and braces.
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE || 0),
    initialScope: { tags: { service } },
    // Errors from routes are reported by utils/errors.js sendError (with the
    // request id, and only the unexpected ones). Sentry's own Express hook
    // would report them first without either, and ours would be dropped
    // as a duplicate.
    integrations: (defaults) => defaults.filter((i) => i.name !== 'Express'),
    beforeSend: scrub,
  });
  enabled = true;
  logger.info('[Sentry] Error reporting on', { environment: appEnv() });
  return true;
}

/**
 * Report an unexpected error with the current request's id and user.
 * @param {unknown} err
 * @param {Record<string, unknown>} [extra] e.g. { job: 'monthly-payout' }
 */
function capture(err, extra) {
  if (!enabled) return;
  const ctx = requestContext.current();
  Sentry.withScope((scope) => {
    if (ctx?.requestId) scope.setTag('request_id', ctx.requestId);
    if (ctx?.userId) scope.setUser({ id: ctx.userId });
    if (extra) scope.setExtras(extra);
    Sentry.captureException(err);
  });
}

/** Send queued events before the process exits. */
const flush = (ms = 2000) => (enabled ? Sentry.flush(ms) : Promise.resolve(true));

module.exports = { init, capture, flush, scrub, isEnabled: () => enabled };
