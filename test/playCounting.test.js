const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { redis, truncate, createUser, close } = require('./helpers/db');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const stream = require('../src/services/stream.service');
const jwt = require('../src/utils/jwt.util');
const app = require('../src/app');

const USER = '00000000-0000-4000-8000-0000000000c1';
const song = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// Pretend playback started `seconds` ago
const startedAgo = (userId, songId, seconds) =>
  redis.set(`play_ticket:${userId}:${songId}`, String(Date.now() - seconds * 1000), { EX: 3600 });

before(async () => { if (!redis.isReady) await new Promise((r) => redis.once('ready', r)); });
beforeEach(() => redis.flushDb());
after(close);

test('a play without a stream URL fetch does not count', async () => {
  assert.equal(await stream.checkPlay(USER, song(1), 30), 'no_ticket');
});

test('claims faster than real time do not count', async () => {
  await stream.issuePlayTicket(USER, song(1));
  assert.equal(await stream.checkPlay(USER, song(1), 30), 'too_fast');
});

test('a real 30-second listen counts once; logging again right away does not', async () => {
  await startedAgo(USER, song(1), 31);
  assert.equal(await stream.checkPlay(USER, song(1), 30), 'counted');
  assert.equal(await stream.checkPlay(USER, song(1), 30), 'too_fast');
});

test('repeat listening counts, at most 10 times a day per song', async () => {
  const verdicts = [];
  for (let i = 0; i < 11; i++) {
    await startedAgo(USER, song(1), 31);
    verdicts.push(await stream.checkPlay(USER, song(1), 30));
  }
  assert.equal(verdicts.filter((v) => v === 'counted').length, 10);
  assert.equal(verdicts.at(-1), 'day_cap');
});

test('at most 40 counted plays an hour across songs', async () => {
  const verdicts = [];
  for (let i = 0; i < 41; i++) {
    await startedAgo(USER, song(i), 31);
    verdicts.push(await stream.checkPlay(USER, song(i), 30));
  }
  assert.equal(verdicts.filter((v) => v === 'counted').length, 40);
  assert.equal(verdicts.at(-1), 'hour_cap');
});

test('re-fetching the URL does not move the clock forward', async () => {
  await startedAgo(USER, song(1), 31);
  await stream.issuePlayTicket(USER, song(1)); // queue rebuilt
  assert.equal(await stream.checkPlay(USER, song(1), 30), 'counted');
});

test('short listens are not counted', async () => {
  await startedAgo(USER, song(1), 60);
  assert.equal(await stream.checkPlay(USER, song(1), 12), 'short');
});

test('the log endpoint only queues counted plays', async () => {
  await truncate('users');
  const userId = await createUser('L');
  const token = jwt.signAccess({ id: userId }, 'test-session');
  const server = app.listen(0);
  const post = () => fetch(`http://127.0.0.1:${server.address().port}/api/stream/log`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ song_id: song(7), duration_listened: 30 }),
  }).then((r) => r.json());
  try {
    assert.deepEqual(await post(), { ok: true, counted: false });          // no ticket
    await startedAgo(userId, song(7), 31);
    assert.deepEqual(await post(), { ok: true, counted: true });
    const [entry] = await redis.xRange('plays', '-', '+');
    assert.equal(entry.message.songId, song(7));
    assert.equal(entry.message.userId, userId);
    assert.equal(await redis.xLen('plays'), 1);
  } finally { server.close(); }
});
