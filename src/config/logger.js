/**
 * Application logger (winston), written to stdout for the platform to collect.
 *
 * - Production: one JSON object per line (searchable by field). Elsewhere:
 *   readable text. LOG_FORMAT=json|pretty overrides.
 * - Every line carries `service` (api, worker, transcoder) and, inside a
 *   request, `requestId` and `userId` (config/requestContext.js).
 * - Values under secret-looking keys are replaced with "[redacted]", and
 *   Error objects become { name, message, code, stack }.
 *
 * Usage: logger.error('Payout failed', { err, requestId: id });
 * Don't put emails, tokens or bank details in the message text.
 */
const { createLogger, format, transports } = require('winston');
const requestContext = require('./requestContext');

const SECRET_KEY = /pass(word)?|secret|token|authorization|cookie|otp|signature|account_number|ifsc|pan_number|upi_id|api_?key/i;
const REDACTED = '[redacted]';

function serializeError(err) {
  const out = { name: err.name, message: err.message };
  if (err.code !== undefined) out.code = err.code;
  if (err.status !== undefined) out.status = err.status;
  if (err.response?.status) out.httpStatus = err.response.status; // axios: never the body
  if (err.stack) out.stack = err.stack;
  return out;
}

/** Copy of a log value with secrets removed (bounded depth). */
function clean(value, depth = 0) {
  if (value instanceof Error) return serializeError(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth > 4) return '[…]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => clean(v, depth + 1));
  if (Buffer.isBuffer(value)) return `[Buffer ${value.length} bytes]`;
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY.test(k) ? REDACTED : clean(v, depth + 1);
  return out;
}

/** URL with secret-looking query values removed: /hls.m3u8?token=… → ?token=[redacted] */
function redactUrl(url) {
  if (typeof url !== 'string' || !url.includes('?')) return url;
  const [path, query] = url.split('?', 2);
  const params = new URLSearchParams(query);
  for (const key of [...params.keys()]) if (SECRET_KEY.test(key)) params.set(key, REDACTED);
  return `${path}?${params.toString().replace(/%5Bredacted%5D/g, REDACTED)}`;
}

const RESERVED = new Set(['level', 'message', 'timestamp', 'service', 'requestId', 'userId']);

const enrich = format((info) => {
  const ctx = requestContext.current();
  if (ctx?.requestId && !info.requestId) info.requestId = ctx.requestId;
  if (ctx?.userId && !info.userId) info.userId = ctx.userId;
  if (info.message instanceof Error) Object.assign(info, { message: info.message.message, err: info.message });
  for (const key of Object.keys(info)) {
    if (RESERVED.has(key)) continue;
    info[key] = SECRET_KEY.test(key) ? REDACTED : clean(info[key]);
  }
  return info;
});

const pretty = format.printf(({ level, message, timestamp, service, err, ...meta }) => {
  const metaStr = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
  const errStr = err ? `\n  ${err.stack || `${err.name}: ${err.message}`}` : '';
  return `[${timestamp}] ${service} ${level}: ${message}${metaStr}${errStr}`;
});

const json = (process.env.LOG_FORMAT || (process.env.NODE_ENV === 'production' ? 'json' : 'pretty')) === 'json';

const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  defaultMeta: { service: 'api' },
  format: format.combine(
    enrich(),
    format.timestamp(json ? undefined : { format: 'YYYY-MM-DD HH:mm:ss' }),
    json ? format.json() : format.combine(format.colorize(), pretty)
  ),
  transports: [new transports.Console()],
});

/** Name the process in every line: 'api' (default), 'worker', 'transcoder'. */
logger.setService = (name) => { logger.defaultMeta = { ...logger.defaultMeta, service: name }; };
logger.redactUrl = redactUrl;
logger.clean = clean;

module.exports = logger;
