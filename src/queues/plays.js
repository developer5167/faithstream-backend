const redisClient = require('../config/redis');

/**
 * Counted plays go through a Redis Stream (not a list) so they are only
 * removed after they are in Postgres: the recorder reads with a consumer
 * group and acknowledges after the insert commits. A recorder that dies
 * mid-batch leaves its entries pending, and they are claimed again.
 *
 * Producer: stream.controller (via recordCountedPlay). Consumer:
 * src/workers/playRecorder.js.
 */
const PLAYS_STREAM = 'plays';
const PLAYS_GROUP = 'recorders';

/** @returns the stream entry id, which becomes streams.event_id (idempotent inserts) */
function recordCountedPlay({ songId, userId, duration, at = Date.now() }) {
  return redisClient.xAdd(PLAYS_STREAM, '*', {
    songId: String(songId),
    userId: String(userId),
    duration: String(duration),
    at: String(at),
  });
}

module.exports = { PLAYS_STREAM, PLAYS_GROUP, recordCountedPlay };
