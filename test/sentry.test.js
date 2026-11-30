/**
 * Error reports: only unexpected errors, tagged with the request id, and
 * nothing personal or secret in them. Sentry is pointed at a local fake
 * ingest server so the test sees exactly what would be sent.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');

const received = [];
const ingest = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    let body = Buffer.concat(chunks);
    if (req.headers['content-encoding'] === 'gzip') body = zlib.gunzipSync(body);
    received.push(body.toString());
    res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
  });
});

let server, base;
before(async () => {
  await new Promise((r) => ingest.listen(0, '127.0.0.1', r));
  process.env.SENTRY_DSN = `http://publickey@127.0.0.1:${ingest.address().port}/1`;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
  const { redis } = require('./helpers/db');
  if (!redis.isReady) await new Promise((r) => redis.once('ready', r));
  assert.equal(require('../src/config/sentry').init('api'), true);

  // A route that fails unexpectedly, and one that fails the user's fault.
  const app = require('../src/app');
  const { AppError } = require('../src/utils/errors');
  const express = require('express');
  const probe = express();
  probe.use(require('../src/config/requestContext').middleware);
  probe.get('/boom', () => { throw new Error('database exploded'); });
  probe.get('/user-error', () => { throw new AppError('Album not found', 404); });
  probe.use(app); // real error handler is in app; mount ours first, then fall through to it
  probe.use((err, req, res, next) => require('../src/utils/errors').sendError(res, err, req));
  server = probe.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.close(); ingest.close();
  await require('./helpers/db').close();
});

const events = () => received.flatMap((env) => env.split('\n').filter((l) => l.startsWith('{"') && l.includes('"exception"')).map((l) => JSON.parse(l)));

test('an unexpected error is reported once, with request id and no secrets', async () => {
  const r = await fetch(`${base}/boom?token=secret.jwt.value`, {
    headers: { Authorization: 'Bearer abc.def.ghi', Cookie: 'token=xyz; refresh_token=zzz' },
  });
  assert.equal(r.status, 500);
  const requestId = r.headers.get('x-request-id');
  const body = await r.json();
  assert.equal(body.requestId, requestId);
  await require('../src/config/sentry').flush(3000);

  const [event, ...more] = events();
  assert.equal(more.length, 0);
  assert.equal(event.exception.values[0].value, 'database exploded');
  assert.equal(event.tags.request_id, requestId);
  assert.equal(event.tags.service, 'api');
  const raw = JSON.stringify(received);
  for (const secret of ['secret.jwt.value', 'abc.def.ghi', 'xyz', 'zzz']) assert.ok(!raw.includes(secret), `${secret} not sent`);
});

test('errors the user caused are not reported', async () => {
  received.length = 0;
  assert.equal((await fetch(`${base}/user-error`)).status, 404);
  await require('../src/config/sentry').flush(3000);
  assert.deepEqual(events(), []);
});
