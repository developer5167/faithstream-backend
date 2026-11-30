/**
 * Prometheus metrics (prom-client), served at GET /metrics with
 * METRICS_TOKEN (routes/metrics.routes.js). Labels are kept low-cardinality:
 * routes by template (/songs/:id), never ids or user values.
 */
const client = require('prom-client');
const { appEnv } = require('./appEnv');

const registry = new client.Registry();
registry.setDefaultLabels({ environment: appEnv() });
client.collectDefaultMetrics({ register: registry }); // CPU, memory, event loop lag, GC

const httpDuration = new client.Histogram({
  name: 'faithstream_http_request_duration_seconds',
  help: 'API requests by route template, method and status',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

const counters = {
  plays: new client.Counter({
    name: 'faithstream_play_logs_total',
    help: 'Play logs by verdict (counted, too_fast, short, day_cap, hour_cap, no_ticket)',
    labelNames: ['verdict'],
    registers: [registry],
  }),
  payments: new client.Counter({
    name: 'faithstream_payments_total',
    help: 'Payments credited (subscription, ad_wallet) and repeats ignored',
    labelNames: ['kind', 'result'],
    registers: [registry],
  }),
  payouts: new client.Counter({
    name: 'faithstream_payouts_total',
    help: 'Artist withdrawal payouts by result (completed, failed)',
    labelNames: ['result'],
    registers: [registry],
  }),
  unexpectedErrors: new client.Counter({
    name: 'faithstream_unexpected_errors_total',
    help: 'Errors that became a 500 (also sent to Sentry)',
    registers: [registry],
  }),
};

/** Route template for a finished request: /songs/:id, or 'unmatched' (404s, scanners). */
function routeLabel(req) {
  if (!req.route) return 'unmatched';
  const base = (req.baseUrl || '').replace(/^\/api(\/v1)?/, '');
  return `${base}${req.route.path === '/' ? '' : req.route.path}` || '/';
}

function observeRequest(req, status, seconds) {
  httpDuration.observe({ method: req.method, route: routeLabel(req), status: String(status) }, seconds);
}

module.exports = { client, registry, counters, observeRequest, routeLabel };
