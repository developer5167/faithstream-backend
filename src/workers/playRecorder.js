const os = require('os');
const redisClient = require('../config/redis');
const pool = require('../config/db');
const logger = require('../config/logger');
const { PLAYS_STREAM, PLAYS_GROUP } = require('../queues/plays');

/**
 * Moves counted plays from the Redis Stream into the streams table.
 *
 * Delivery is at-least-once: entries are acknowledged (and deleted) only
 * after the insert commits. Entries left pending by a recorder that died,
 * or by a failed insert, are claimed again after CLAIM_IDLE_MS. Inserts are
 * keyed by the stream entry id, so a re-delivered play is not counted twice.
 */

const BATCH_SIZE = 500;
const BLOCK_MS = 5_000;
const CLAIM_IDLE_MS = 60_000;
const ERROR_BACKOFF_MS = 5_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Bad rows that won't succeed on retry: unknown song/user, bad value.
const PERMANENT_PG_ERRORS = new Set(['23503', '22P02', '22003', '23502']);

const INSERT_SQL = `
  INSERT INTO streams (event_id, song_id, user_id, duration_seconds, played_at)
  SELECT e, s, u, d, to_timestamp(t / 1000.0) AT TIME ZONE 'UTC'
  FROM unnest($1::text[], $2::uuid[], $3::uuid[], $4::int[], $5::bigint[]) AS x(e, s, u, d, t)
  ON CONFLICT (event_id) DO NOTHING`;

function parseEntry({ id, message }) {
  const duration = Number(message.duration);
  const at = Number(message.at);
  if (!UUID.test(message.songId) || !UUID.test(message.userId)) return null;
  if (!Number.isInteger(duration) || duration < 0 || duration > 86_400) return null;
  if (!Number.isFinite(at) || at <= 0) return null;
  return { id, songId: message.songId, userId: message.userId, duration, at };
}

async function insertRows(rows) {
  if (rows.length === 0) return 0;
  const cols = [[], [], [], [], []];
  for (const r of rows) {
    cols[0].push(r.id);
    cols[1].push(r.songId);
    cols[2].push(r.userId);
    cols[3].push(r.duration);
    cols[4].push(r.at);
  }
  const { rowCount } = await pool.query(INSERT_SQL, cols);
  return rowCount;
}

/**
 * Insert one batch of stream entries. Returns the entry ids that are done
 * (inserted, duplicate, or permanently invalid) and may be acknowledged.
 * Throws on transient errors (database down), leaving the batch pending.
 */
async function recordBatch(entries) {
  const rows = [];
  let invalid = 0;
  for (const entry of entries) {
    const row = parseEntry(entry);
    if (row) rows.push(row);
    else invalid++;
  }
  if (invalid) logger.warn(`[PlayRecorder] Dropped ${invalid} malformed play event(s)`);

  try {
    await insertRows(rows);
  } catch (err) {
    if (!PERMANENT_PG_ERRORS.has(err.code)) throw err;
    // One bad row (e.g. the song was deleted) fails the whole statement:
    // retry one by one and drop only the rows that can never succeed.
    for (const row of rows) {
      try {
        await insertRows([row]);
      } catch (rowErr) {
        if (!PERMANENT_PG_ERRORS.has(rowErr.code)) throw rowErr;
        logger.warn('[PlayRecorder] Dropped play that cannot be stored', {
          eventId: row.id, songId: row.songId, code: rowErr.code,
        });
      }
    }
  }
  return entries.map((e) => e.id);
}

async function ack(conn, ids) {
  if (ids.length === 0) return;
  await conn.multi().xAck(PLAYS_STREAM, PLAYS_GROUP, ids).xDel(PLAYS_STREAM, ids).exec();
}

async function ensureGroup(conn) {
  try {
    await conn.xGroupCreate(PLAYS_STREAM, PLAYS_GROUP, '0', { MKSTREAM: true });
  } catch (err) {
    if (!/BUSYGROUP/.test(err.message)) throw err;
  }
}

/**
 * One cycle: reclaim stale pending entries (when due), otherwise read new
 * ones. Exported for tests. Returns the number of entries handled.
 */
async function pollOnce(conn, consumer, state = { claimCursor: '0-0', nextClaimAt: 0 }, { block = BLOCK_MS } = {}) {
  let entries = [];

  if (Date.now() >= state.nextClaimAt) {
    const claimed = await conn.xAutoClaim(PLAYS_STREAM, PLAYS_GROUP, consumer, CLAIM_IDLE_MS, state.claimCursor, {
      COUNT: BATCH_SIZE,
    });
    entries = claimed.messages.filter(Boolean);
    state.claimCursor = claimed.nextId;
    // Keep claiming while there is a backlog; otherwise check again in a minute.
    if (claimed.nextId === '0-0') state.nextClaimAt = Date.now() + CLAIM_IDLE_MS;
    const gone = claimed.deletedMessages || [];
    if (gone.length) await ack(conn, gone);
  }

  if (entries.length === 0) {
    const reply = await conn.xReadGroup(PLAYS_GROUP, consumer, { key: PLAYS_STREAM, id: '>' }, {
      COUNT: BATCH_SIZE,
      BLOCK: block,
    });
    entries = reply?.[0]?.messages ?? [];
  }

  if (entries.length === 0) return 0;
  const done = await recordBatch(entries);
  await ack(conn, done);
  return entries.length;
}

/** Start the recorder loop. Returns an async stop(). */
async function start({ consumer = `${os.hostname()}-${process.pid}` } = {}) {
  // Blocking reads need their own connection, or they'd stall every other Redis call.
  const conn = redisClient.duplicate();
  conn.on('error', (err) => logger.error('[PlayRecorder] Redis error', { error: err.message }));
  await conn.connect();
  await ensureGroup(conn);

  let running = true;
  const state = { claimCursor: '0-0', nextClaimAt: 0 };
  const loop = (async () => {
    while (running) {
      try {
        const n = await pollOnce(conn, consumer, state);
        if (n) logger.info(`[PlayRecorder] Recorded ${n} play event(s)`);
      } catch (err) {
        if (!running) break;
        logger.error('[PlayRecorder] Batch failed; will retry', { error: err.message });
        await new Promise((r) => setTimeout(r, ERROR_BACKOFF_MS));
      }
    }
  })();
  logger.info(`[PlayRecorder] Started as ${consumer}`);

  return async function stop() {
    running = false;
    await loop; // finishes the current batch; a pending blocking read ends within BLOCK_MS
    await conn.close();
  };
}

module.exports = { start, pollOnce, recordBatch, ensureGroup, parseEntry };
