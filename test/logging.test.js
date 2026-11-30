/**
 * Logs: request ids on every line, secrets never written.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Writable } = require('node:stream');
const winston = require('winston');
const { redis, close } = require('./helpers/db');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const logger = require('../src/config/logger');
const app = require('../src/app');

// Capture what the logger writes, as JSON.
const lines = [];
const capture = new winston.transports.Stream({
  stream: new Writable({ write(chunk, _, cb) { lines.push(chunk.toString()); cb(); } }),
  format: winston.format.json(),
});

let server, base;
before(async () => {
  if (!redis.isReady) await new Promise((r) => redis.once('ready', r));
  logger.add(capture);
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { logger.remove(capture); server?.close(); await close(); });

const logged = () => lines.map((l) => JSON.parse(l));

test('secret fields and errors are cleaned before they are written', () => {
  lines.length = 0;
  logger.warn('check', {
    password: 'hunter2', refreshToken: 'r.t.x', nested: { account_number: '1234567890', ok: 1 },
    err: Object.assign(new Error('boom'), { code: 'E1' }),
  });
  const [entry] = logged();
  assert.equal(entry.password, '[redacted]');
  assert.equal(entry.refreshToken, '[redacted]');
  assert.deepEqual(entry.nested, { account_number: '[redacted]', ok: 1 });
  assert.equal(entry.err.message, 'boom');
  assert.equal(entry.err.code, 'E1');
  assert.ok(entry.err.stack);
  assert.ok(!JSON.stringify(entry).includes('hunter2'));
});

test('query tokens are redacted from URLs', () => {
  assert.equal(logger.redactUrl('/api/v1/stream/x/hls.m3u8?token=eyJabc&q=1'), '/api/v1/stream/x/hls.m3u8?token=[redacted]&q=1');
  assert.equal(logger.redactUrl('/api/v1/search?q=grace'), '/api/v1/search?q=grace');
});

test('each request gets an id: returned to the caller and on its log line', async () => {
  lines.length = 0;
  const r = await fetch(`${base}/api/v1/stream/00000000-0000-4000-8000-000000000001/hls.m3u8?token=secret.jwt.value`);
  const id = r.headers.get('x-request-id');
  assert.match(id, /^[0-9a-f-]{36}$/);
  const line = logged().find((l) => l.url?.includes('hls.m3u8'));
  assert.equal(line.requestId, id);
  assert.ok(!JSON.stringify(logged()).includes('secret.jwt.value'), 'the HLS token never reaches the log');

  const mine = await fetch(`${base}/api/v1/health/live`, { headers: { 'X-Request-Id': 'lb-req-12345' } });
  assert.equal(mine.headers.get('x-request-id'), 'lb-req-12345', 'a well-formed incoming id is kept');
  const evil = await fetch(`${base}/api/v1/health/live`, { headers: { 'X-Request-Id': 'x\ninjected' } }).catch(() => null);
  if (evil) assert.notEqual(evil.headers.get('x-request-id'), 'x\ninjected');
});
