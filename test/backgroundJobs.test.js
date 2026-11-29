const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { db, redis, truncate, createUser, close } = require('./helpers/db');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.AWS_BUCKET = 'fs-test-bucket';
process.env.AWS_REGION = 'ap-south-1';
const { PLAYS_STREAM, PLAYS_GROUP, recordCountedPlay } = require('../src/queues/plays');
const recorder = require('../src/workers/playRecorder');
const queues = require('../src/queues');
const maintenance = require('../src/workers/maintenance.worker');
const { previousMonth } = require('../src/jobs/monthly-payout.job');
const shutdown = require('../src/utils/shutdown');

let listener, artist, songId;

async function addSong(audio = 'live/songs/x/audio_1.mp3') {
  const { rows } = await db.query(
    `INSERT INTO songs (title, lyrics, audio_original_url, artist_user_id) VALUES ('Song', '-', $1, $2) RETURNING id`,
    [audio, artist]);
  return rows[0].id;
}
const streamRows = async () => (await db.query('SELECT song_id, user_id, duration_seconds, event_id FROM streams')).rows;

before(async () => {
  if (!redis.isReady) await new Promise((r) => redis.once('ready', r));
});
beforeEach(async () => {
  await redis.flushDb();
  await truncate('streams', 'songs', 'users');
  listener = await createUser('Listener');
  artist = await createUser('Artist');
  songId = await addSong();
  await recorder.ensureGroup(redis);
});
after(async () => {
  await queues.closeQueues();
  await close();
});

/* ---------------- play recorder ---------------- */

test('counted plays reach the streams table and leave the stream', async () => {
  await recordCountedPlay({ songId, userId: listener, duration: 45 });
  await recordCountedPlay({ songId, userId: listener, duration: 31 });

  const n = await recorder.pollOnce(redis, 'test-consumer', undefined, { block: 100 });
  assert.equal(n, 2);
  const rows = await streamRows();
  assert.deepEqual(rows.map((r) => r.duration_seconds).sort(), [31, 45]);
  assert.ok(rows.every((r) => r.song_id === songId && r.user_id === listener && r.event_id));
  assert.equal(await redis.xLen(PLAYS_STREAM), 0, 'acknowledged entries are deleted');
  const pending = await redis.xPending(PLAYS_STREAM, PLAYS_GROUP);
  assert.equal(Number(pending.pending), 0);
});

test('a play delivered twice is stored once', async () => {
  const id = await recordCountedPlay({ songId, userId: listener, duration: 40 });
  const entry = { id, message: { songId, userId: listener, duration: '40', at: String(Date.now()) } };
  await recorder.recordBatch([entry]);
  await recorder.recordBatch([entry]); // e.g. re-claimed after the first ack was lost
  assert.equal((await streamRows()).length, 1);
});

test('a play for a deleted song is dropped without blocking the others', async () => {
  const gone = await addSong('live/songs/y/audio_2.mp3');
  await recordCountedPlay({ songId: gone, userId: listener, duration: 40 });
  await recordCountedPlay({ songId, userId: listener, duration: 50 });
  await db.query('DELETE FROM songs WHERE id = $1', [gone]);

  await recorder.pollOnce(redis, 'test-consumer', undefined, { block: 100 });
  const rows = await streamRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].song_id, songId);
  assert.equal(await redis.xLen(PLAYS_STREAM), 0);
});

test('malformed entries are dropped, not retried forever', async () => {
  await redis.xAdd(PLAYS_STREAM, '*', { songId: 'not-a-uuid', userId: listener, duration: '40', at: '1' });
  await recordCountedPlay({ songId, userId: listener, duration: 40 });
  await recorder.pollOnce(redis, 'test-consumer', undefined, { block: 100 });
  assert.equal((await streamRows()).length, 1);
  assert.equal(await redis.xLen(PLAYS_STREAM), 0);
});

test('if the insert fails, the batch stays pending and is claimed again', async () => {
  await recordCountedPlay({ songId, userId: listener, duration: 40 });
  const realQuery = db.query.bind(db);
  db.query = async () => { throw Object.assign(new Error('connection lost'), { code: 'ECONNRESET' }); };
  try {
    await assert.rejects(recorder.pollOnce(redis, 'dead-consumer', undefined, { block: 100 }), /connection lost/);
  } finally {
    db.query = realQuery;
  }
  assert.equal(Number((await redis.xPending(PLAYS_STREAM, PLAYS_GROUP)).pending), 1);

  // Another recorder picks it up once it has been idle long enough (0 ms here).
  const claimed = await redis.xAutoClaim(PLAYS_STREAM, PLAYS_GROUP, 'live-consumer', 0, '0-0');
  assert.equal(claimed.messages.length, 1);
  await recorder.recordBatch(claimed.messages);
  assert.equal((await streamRows()).length, 1);
});

/* ---------------- scheduled jobs ---------------- */

test('schedules are registered once and stale ones removed', async () => {
  const noop = async () => 'ok';
  const schedule = [
    { name: 'job-a', pattern: '0 2 * * *', tz: 'UTC', run: noop },
    { name: 'job-b', pattern: '0 * * * *', tz: 'UTC', run: noop },
  ];
  await maintenance.registerSchedules(schedule);
  await maintenance.registerSchedules(schedule); // e.g. two workers starting
  const q = queues.getQueue(queues.QUEUES.MAINTENANCE);
  let keys = (await q.getJobSchedulers()).map((s) => s.key).sort();
  assert.deepEqual(keys, ['job-a', 'job-b']);
  assert.equal(await q.getDelayedCount(), 2, 'one pending run per schedule, not per registration');

  await maintenance.registerSchedules([schedule[0]]);
  keys = (await q.getJobSchedulers()).map((s) => s.key);
  assert.deepEqual(keys, ['job-a']);
});

test('the real schedule lists every maintenance job', () => {
  const names = require('../src/jobs/schedule').map((j) => j.name).sort();
  assert.deepEqual(names, ['ad-cleanup', 'db-backup', 'draft-cleanup', 'monthly-payout', 'subscription-expiry']);
});

test('the processor runs the named job and surfaces failures for retry', async () => {
  const run = maintenance.processorFor([
    { name: 'ok', run: async () => 'done' },
    { name: 'boom', run: async () => { throw new Error('db down'); } },
  ]);
  assert.equal(await run({ name: 'ok', attemptsMade: 0 }), 'done');
  await assert.rejects(run({ name: 'boom', attemptsMade: 0 }), /db down/);
  await assert.rejects(run({ name: 'nope', attemptsMade: 0 }), /Unknown maintenance job/);
});

test('payout month is the previous UTC month', () => {
  assert.equal(previousMonth(new Date('2026-12-01T02:00:00Z')), '2026-11');
  assert.equal(previousMonth(new Date('2026-01-01T02:00:00Z')), '2025-12');
  // 02:00 IST on the 1st is still the last day of the month in UTC
  assert.equal(previousMonth(new Date('2026-11-30T20:30:00Z')), '2026-10');
});

/* ---------------- transcoding ---------------- */

test('the same upload is queued once; a new upload gets its own job', async () => {
  const q = queues.getQueue(queues.QUEUES.TRANSCODE);
  await queues.enqueueTranscode(songId, 'live/songs/x/audio_1.mp3');
  await queues.enqueueTranscode(songId, 'live/songs/x/audio_1.mp3');
  assert.equal(await q.getWaitingCount(), 1);
  await queues.enqueueTranscode(songId, 'live/songs/x/audio_2.mp3');
  assert.equal(await q.getWaitingCount(), 2);
});

test('ffmpeg gets an argument list (no shell to inject into)', () => {
  const args = require('../src/workers/ffmpegWorker').ffmpegArgs('/tmp/in"; rm -rf ~; ".mp3', '/tmp/out');
  assert.ok(Array.isArray(args));
  assert.ok(args.includes('/tmp/in"; rm -rf ~; ".mp3'), 'path is passed as one argument, verbatim');
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

test('transcode: uploads segments then the playlist, and records it', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const s3Util = require('../src/utils/s3.util');
  const worker = require('../src/workers/ffmpegWorker');
  const uploads = [];
  const orig = { downloadToFile: s3Util.downloadToFile, uploadFile: s3Util.uploadFile };
  s3Util.downloadToFile = async (_key, local) => {
    // 12 s test tone instead of an S3 download
    spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12', local]);
  };
  s3Util.uploadFile = async (local, key) => { uploads.push(key); return key; };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-hls-'));
  process.env.HLS_TMP_DIR = tmp;
  try {
    const progress = [];
    const result = await worker.transcode({ data: { songId }, updateProgress: async (p) => progress.push(p) });
    assert.ok(result.playlistKey.endsWith('/index.m3u8'));
    assert.ok(result.segments >= 2);
    assert.equal(uploads.at(-1), result.playlistKey, 'playlist goes up last');
    const { rows } = await db.query('SELECT audio_processed_url FROM songs WHERE id = $1', [songId]);
    assert.equal(rows[0].audio_processed_url, result.playlistKey);
  } finally {
    Object.assign(s3Util, orig);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('transcode: a result for replaced audio is discarded', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const s3Util = require('../src/utils/s3.util');
  const worker = require('../src/workers/ffmpegWorker');
  const orig = { downloadToFile: s3Util.downloadToFile, uploadFile: s3Util.uploadFile };
  s3Util.downloadToFile = async (_key, local) => {
    spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=6', local]);
    // the artist re-uploads while this job is running
    await db.query(`UPDATE songs SET audio_original_url = 'live/songs/x/audio_9.mp3' WHERE id = $1`, [songId]);
  };
  s3Util.uploadFile = async (_l, key) => key;
  try {
    const result = await worker.transcode({ data: { songId }, updateProgress: async () => {} });
    assert.equal(result.discarded, true);
    const { rows } = await db.query('SELECT audio_processed_url FROM songs WHERE id = $1', [songId]);
    assert.equal(rows[0].audio_processed_url, null);
  } finally {
    Object.assign(s3Util, orig);
  }
});

test('transcode refuses audio outside our media folders', async () => {
  const worker = require('../src/workers/ffmpegWorker');
  const bad = await addSong('backups/production/db.backup');
  await assert.rejects(worker.transcode({ data: { songId: bad }, updateProgress: async () => {} }), /not a media key/);
});

/* ---------------- shutdown + health ---------------- */

test('shutdown tasks run newest-first and one failure does not stop the rest', async () => {
  const saved = shutdown._tasks.splice(0);
  const order = [];
  try {
    shutdown.onShutdown('db', async () => order.push('db'));
    shutdown.onShutdown('workers', async () => { order.push('workers'); throw new Error('stuck'); });
    shutdown.onShutdown('http', async () => order.push('http'));
    await shutdown.runTasks();
    assert.deepEqual(order, ['http', 'workers', 'db']);
  } finally {
    shutdown._tasks.splice(0, shutdown._tasks.length, ...saved);
  }
});

test('health: live, ready, and a full report that flags a missing worker', async () => {
  const app = require('../src/app');
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/health`;
  try {
    assert.equal((await fetch(`${base}/live`)).status, 200);
    const ready = await fetch(`${base}/ready`);
    assert.equal(ready.status, 200);

    let report = await (await fetch(base)).json();
    assert.equal(report.status, 'degraded', JSON.stringify(report));
    assert.equal(report.checks.worker.status, 'down');

    const stopBeat = await require('../src/workers/heartbeat').start();
    report = await (await fetch(base)).json();
    assert.equal(report.status, 'healthy', JSON.stringify(report));
    assert.equal(report.queues.playsPending, 0);
    assert.equal(report.activeUsers, undefined, 'no KEYS scan on a public endpoint');
    await stopBeat();
  } finally {
    server.close();
  }
});
