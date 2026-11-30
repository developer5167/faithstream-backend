const logger = require('../config/logger');
const { observeRequest } = require('../config/metrics');

/**
 * One log line per request: method, path (secret query values redacted, e.g.
 * HLS ?token=), status, duration, client IP, user. 5xx → error, 4xx and
 * requests slower than 1s → warn, health checks → debug, the rest → info.
 */
const HEALTH = /^\/api(\/v1)?\/health\b/;

module.exports = (req, res, next) => {
  const start = process.hrtime.bigint();

  res.on('finish', () => {
    const durationNs = Number(process.hrtime.bigint() - start);
    const durationMs = Math.round(durationNs / 1e6);
    observeRequest(req, res.statusCode, durationNs / 1e9);
    const url = logger.redactUrl(req.originalUrl);
    const { statusCode: status } = res;
    const meta = { method: req.method, url, status, durationMs, ip: req.ip };
    if (req.user?.id) meta.userId = req.user.id;

    const line = `${req.method} ${url} ${status} ${durationMs}ms`;
    if (status >= 500) logger.error(line, meta);
    else if (status >= 400) logger.warn(line, meta);
    else if (durationMs > 1000) logger.warn(`SLOW ${line}`, meta);
    else if (HEALTH.test(req.originalUrl)) logger.debug(line, meta); // polled every few seconds
    else logger.info(line, meta);
  });

  next();
};
