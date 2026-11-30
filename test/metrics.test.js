const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { redis, close } = require('./helpers/db');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const app = require('../src/app');
const stream = require('../src/services/stream.service');

const TOKEN = 'metrics-test-token-0123456789abcdef';
let server, base;
before(async () => {
  if (!redis.isReady) await new Promise((r) => redis.once('ready', r));
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(async () => { await redis.flushDb(); process.env.METRICS_TOKEN = TOKEN; });
after(async () => { server?.close(); await close(); });

const scrape = (token = TOKEN) => fetch(`${base}/metrics`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

test('the endpoint is hidden without the right token, or without one configured', async () => {
  assert.equal((await scrape(null)).status, 404);
  assert.equal((await scrape('wrong-token-wrong-token-wrong')).status, 404);
  delete process.env.METRICS_TOKEN;
  assert.equal((await scrape()).status, 404);
});

test('requests are counted by route template, not by id', async () => {
  await fetch(`${base}/api/v1/songs/00000000-0000-4000-8000-000000000001`); // 401, but the route matched
  await fetch(`${base}/api/v1/no-such-thing/123`);
  const body = await (await scrape()).text();
  assert.match(body, /faithstream_http_request_duration_seconds_count\{[^}]*route="\/songs\/:id"[^}]*status="401"[^}]*\} 1/);
  assert.match(body, /route="unmatched"/);
  assert.doesNotMatch(body, /00000000-0000-4000-8000-000000000001/);
});

test('queue backlog and worker heartbeat come from Redis at scrape time', async () => {
  await redis.xAdd('plays', '*', { songId: 's', userId: 'u', duration: '30', at: String(Date.now()) });
  let body = await (await scrape()).text();
  assert.match(body, /faithstream_plays_backlog\{[^}]*\} 1/);
  assert.match(body, /faithstream_queue_jobs\{[^}]*queue="transcode"[^}]*state="waiting"[^}]*\} 0/);
  assert.doesNotMatch(body, /^faithstream_worker_heartbeat_age_seconds\{/m, 'no worker, no age');
  assert.match(body, /^faithstream_worker_up\{[^}]*\} 0$/m);

  await redis.set('worker:heartbeat', JSON.stringify({ instance: 't', at: new Date(Date.now() - 5000).toISOString() }));
  body = await (await scrape()).text();
  const age = Number(/^faithstream_worker_heartbeat_age_seconds\{[^}]*\} ([\d.]+)/m.exec(body)?.[1]);
  assert.ok(age >= 5 && age < 30, `heartbeat age ${age}`);
  assert.match(body, /^faithstream_worker_up\{[^}]*\} 1$/m);
});

test('play verdicts are counted', async () => {
  await stream.logPlay('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000d1', 30); // no ticket
  const body = await (await scrape()).text();
  assert.match(body, /faithstream_play_logs_total\{[^}]*verdict="no_ticket"[^}]*\} 1/);
});
