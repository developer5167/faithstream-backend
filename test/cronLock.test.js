const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// Swap the real Redis client for an in-memory fake before cronLock loads it.
const redisPath = require.resolve('../src/config/redis');
const store = new Map();
let hang = false;
require.cache[redisPath] = {
  id: redisPath, filename: redisPath, loaded: true,
  exports: {
    set: async (key, value, opts) => {
      if (hang) return new Promise(() => {});
      if (opts.NX && store.has(key)) return null;
      store.set(key, value);
      return 'OK';
    },
  },
};
const { runOncePerSlot } = require('../src/utils/cronLock');

beforeEach(() => { store.clear(); hang = false; });

test('only one of several instances runs a scheduled slot', async () => {
  let runs = 0;
  const job = runOncePerSlot('test-job', async () => { runs++; });
  await Promise.all([job(), job(), job()]);
  assert.equal(runs, 1);
});

test('different jobs in the same minute do not block each other', async () => {
  let runs = 0;
  await runOncePerSlot('job-a', async () => { runs++; })();
  await runOncePerSlot('job-b', async () => { runs++; })();
  assert.equal(runs, 2);
});

test('job still runs if Redis does not answer', { timeout: 10000 }, async () => {
  hang = true;
  let ran = false;
  await runOncePerSlot('test-job', async () => { ran = true; })();
  assert.equal(ran, true);
});
