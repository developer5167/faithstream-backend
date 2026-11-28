const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { redis, close } = require('./helpers/db');
const { strictLimiter, looseLimiter } = require('../src/middlewares/rateLimiter');

let server, base;
before(async () => {
  if (!redis.isReady) await new Promise((r) => redis.once('ready', r));
  await redis.flushDb();
  const app = express();
  app.get('/browse', looseLimiter, (req, res) => res.json({ ok: true }));
  app.post('/login', strictLimiter, (req, res) => res.json({ ok: true }));
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await close(); });

test('browsing does not use up the login limit (limiters have separate counters)', async () => {
  for (let i = 0; i < 20; i++) assert.equal((await fetch(base + '/browse')).status, 200);
  assert.equal((await fetch(base + '/login', { method: 'POST' })).status, 200);
});

test('the login limit still applies to login attempts', async () => {
  const statuses = [];
  for (let i = 0; i < 6; i++) statuses.push((await fetch(base + '/login', { method: 'POST' })).status);
  assert.ok(statuses.includes(429), `expected a 429 in ${statuses}`);
});
