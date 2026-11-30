const songRepo = require('../repositories/song.repo');
const streamRepo = require('../repositories/stream.repo');
const recentlyPlayedRepo = require('../repositories/recentlyPlayed.repo');
const subscriptionRepo = require('../repositories/subscription.repo');
const { recordCountedPlay } = require('../queues/plays');
const s3Util = require('../utils/s3.util');
const redisClient = require('../config/redis');
const jwtUtil = require('../utils/jwt.util');
const { AppError } = require('../utils/errors');
const { publicApiUrl } = require('../config/appEnv');
const { counters } = require('../config/metrics');
const logger = require('../config/logger');

// ── Play counting (artists are paid per counted play) ──────────────────────
//
// A play only counts if playback really started and enough real time has
// passed: fetching a stream URL issues a "play ticket" (start time); a
// logged play counts if (now - ticket) covers the claimed listening time,
// then the ticket moves to now. Plus caps per user. Without this, posting
// to /stream/log in a loop produced paid plays at ~12/min per song.
const PLAY_TICKET_TTL_SECONDS = 24 * 60 * 60;
const MIN_COUNTED_SECONDS = 30;
const CLOCK_TOLERANCE_MS = 5000;
const MAX_COUNTED_PER_HOUR = 40;        // across all songs, per user
const MAX_COUNTED_PER_SONG_PER_DAY = 10; // per user and song
exports.PLAY_LIMITS = { MIN_COUNTED_SECONDS, MAX_COUNTED_PER_HOUR, MAX_COUNTED_PER_SONG_PER_DAY };

exports.issuePlayTicket = async (userId, songId) => {
  // NX: re-fetching the URL (queue rebuilds) must not reset the clock forward
  await redisClient.set(`play_ticket:${userId}:${songId}`, String(Date.now()), { NX: true, EX: PLAY_TICKET_TTL_SECONDS });
};

const COUNT_PLAY = `
local from = redis.call('GET', KEYS[1])
if not from then return 'no_ticket' end
local now = tonumber(ARGV[1])
if now - tonumber(from) + tonumber(ARGV[3]) < tonumber(ARGV[2]) then return 'too_fast' end
if tonumber(redis.call('GET', KEYS[2]) or '0') >= tonumber(ARGV[4]) then return 'hour_cap' end
if tonumber(redis.call('GET', KEYS[3]) or '0') >= tonumber(ARGV[5]) then return 'day_cap' end
redis.call('SET', KEYS[1], ARGV[1], 'KEEPTTL')
if redis.call('INCR', KEYS[2]) == 1 then redis.call('EXPIRE', KEYS[2], 3600) end
if redis.call('INCR', KEYS[3]) == 1 then redis.call('EXPIRE', KEYS[3], 86400) end
return 'counted'
`;

/** @returns {Promise<'counted'|'short'|'no_ticket'|'too_fast'|'hour_cap'|'day_cap'>} */
exports.checkPlay = async (userId, songId, durationSeconds) => {
  if (!(durationSeconds >= MIN_COUNTED_SECONDS)) return 'short';
  const now = Date.now();
  const hour = Math.floor(now / 3_600_000);
  const day = new Date(now).toISOString().slice(0, 10);
  return redisClient.eval(COUNT_PLAY, {
    keys: [`play_ticket:${userId}:${songId}`, `plays_hour:${userId}:${hour}`, `plays_day:${userId}:${songId}:${day}`],
    arguments: [String(now), String(durationSeconds * 1000), String(CLOCK_TOLERANCE_MS),
      String(MAX_COUNTED_PER_HOUR), String(MAX_COUNTED_PER_SONG_PER_DAY)],
  });
};

exports.getStreamUrl = async (songId, userId, sessionId) => {
  const song = await songRepo.findApprovedById(songId);

  if (!song) {
    throw new AppError('Song not available');
  }

  // Premium: unlimited. Free: FREE_PLAYS_PER_SONG_PER_DAY per song.
  if (!(await subscriptionRepo.hasActiveSubscription(userId))) {
    const plays = Number(await redisClient.get(dailyPlaysKey(userId, songId))) || 0;
    if (plays >= FREE_PLAYS_PER_SONG_PER_DAY) throw new AppError('DAILY_LIMIT_REACHED', 403);
  }

  await exports.issuePlayTicket(userId, song.id);

  if (song.audio_processed_url && song.audio_processed_url.endsWith('.m3u8')) {
     // Scoped to this song and session: it travels in a URL, so it must not work as an API key.
     const token = jwtUtil.signHls({ userId, songId: song.id, sessionId });
     return `${publicApiUrl()}/api/v1/stream/${song.id}/hls.m3u8?token=${token}`;
  }

  const targetKey = s3Util.toKey(song.audio_processed_url || song.audio_original_url);
  if (!targetKey) throw new AppError('Song audio not found');

  return s3Util.getSignedUrl(targetKey);
};

exports.getHlsPlaylist = async (songId, userId) => {
  const song = await songRepo.findApprovedById(songId);
  if (!song || !song.audio_processed_url) throw new AppError('Song unavailable');

  const m3u8Raw = await s3Util.getObjectAsString(song.audio_processed_url);
  
  // The M3U8 has lines like "segment_000.ts"
  // We need to replace each .ts with a fully signed S3 url.
  const lines = m3u8Raw.split('\n');
  const basePath = song.audio_processed_url.substring(0, song.audio_processed_url.lastIndexOf('/') + 1);

  const signedLines = await Promise.all(lines.map((line) =>
    line.trim().endsWith('.ts') ? s3Util.getSignedUrl(basePath + line.trim()) : line
  ));

  return signedLines.join('\n');
};

// Separate endpoint: update recently-played only, no stream count
exports.logRecentlyPlayed = async (songId, userId) => {
  await recentlyPlayedRepo.upsert(userId, songId);
};

/**
 * Short-lived link to a released song's original audio, for offline
 * downloads (subscribers only; the route checks the subscription).
 */
exports.getDownloadUrl = async (songId) => {
  const song = await songRepo.findApprovedById(songId);
  if (!song) throw new AppError('Song not available', 404);
  const key = s3Util.toKey(song.audio_original_url);
  if (!key || !s3Util.isMediaKey(key)) throw new AppError('Song audio not found', 404);
  return s3Util.getSignedUrl(key, 10 * 60);
};

const FREE_PLAYS_PER_SONG_PER_DAY = 2;
const dailyPlaysKey = (userId, songId) =>
  `daily_plays:${userId}:${songId}:${new Date().toISOString().slice(0, 10)}`; // UTC day

/**
 * Handle a play report from the app. Counted plays go to the plays stream
 * (no database write on the request; the worker stores them). Any listen
 * of 30 s+ uses up one of the free tier's daily plays for that song.
 * @returns {Promise<string>} checkPlay's verdict
 */
exports.logPlay = async (userId, songId, durationSeconds) => {
  const verdict = await exports.checkPlay(userId, songId, durationSeconds);
  counters.plays.inc({ verdict });
  if (verdict === 'counted') {
    await recordCountedPlay({ songId, userId, duration: durationSeconds });
  }
  if (durationSeconds >= MIN_COUNTED_SECONDS) {
    try {
      const key = dailyPlaysKey(userId, songId);
      await redisClient.multi().incr(key).expire(key, 26 * 3600).exec(); // outlives the UTC day
    } catch (err) {
      logger.error('Daily play counter error', { err: err });
    }
  }
  return verdict;
};

/** Free tier: at most 2 plays per song per (UTC) day; Premium is unlimited. */
exports.checkFreePlayLimit = async (userId, songId) => {
  if (await subscriptionRepo.hasActiveSubscription(userId)) return { canPlay: true };
  const plays = parseInt((await redisClient.get(dailyPlaysKey(userId, songId))) || '0', 10);
  return plays >= FREE_PLAYS_PER_SONG_PER_DAY
    ? { canPlay: false, reason: 'DAILY_LIMIT_REACHED' }
    : { canPlay: true };
};
