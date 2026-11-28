const songRepo = require('../repositories/song.repo');
const streamRepo = require('../repositories/stream.repo');
const recentlyPlayedRepo = require('../repositories/recentlyPlayed.repo');
const s3Util = require('../utils/s3.util');
const redisClient = require('../config/redis');
const jwtUtil = require('../utils/jwt.util');
const { AppError } = require('../utils/errors');

const DEDUP_WINDOW_MS = 5000; // 5 seconds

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

  // Check subscription and enforce daily free limit
  const subscriptionRepo = require('../repositories/subscription.repo');
  const hasPremium = await subscriptionRepo.hasActiveSubscription(userId);
  
  if (!hasPremium) {
     const todayStr = new Date().toISOString().split('T')[0];
     const cacheKey = `daily_plays:${userId}:${songId}:${todayStr}`;
     
     let currentPlays = await redisClient.get(cacheKey);
     if (currentPlays && parseInt(currentPlays, 10) >= 2) {
       throw new AppError('DAILY_LIMIT_REACHED');
     }
  }

  await exports.issuePlayTicket(userId, song.id);

  if (song.audio_processed_url && song.audio_processed_url.endsWith('.m3u8')) {
     // Scoped to this song and session: it travels in a URL, so it must not work as an API key.
     const token = jwtUtil.signHls({ userId, songId: song.id, sessionId });
     const appUrl = process.env.APP_URL || process.env.VITE_API_URL || 'http://localhost:9000';
     return `${appUrl}/api/stream/${song.id}/hls.m3u8?token=${token}`;
  }

  let targetKey = song.audio_processed_url || song.audio_original_url;
  if (!targetKey) throw new AppError('Song audio not found');
  
  // Extract key if it's a full URL
  const bucketUrlBase = `https://${process.env.AWS_BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com/`;
  if (targetKey.startsWith(bucketUrlBase)) {
     targetKey = targetKey.replace(bucketUrlBase, '');
  } else if (targetKey.includes('amazonaws.com/')) {
     targetKey = targetKey.substring(targetKey.indexOf('amazonaws.com/') + 14);
  }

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

  const signedLines = lines.map(line => {
    if (line.trim().endsWith('.ts')) {
       return s3Util.getSignedUrl(basePath + line.trim());
    }
    return line;
  });

  return signedLines.join('\n');
};

exports.logStream = async (songId, userId, duration) => {
  // Only count streams that meet the 30-second threshold
  if (!duration || duration < 30) return;

  // Server-side deduplication: use Redis lock with PX (milliseconds expiration)
  const dedupKey = `stream_dedup:${userId}:${songId}`;
  
  // SET NX ensures it only sets the key if it doesn't already exist. Returns null if exists.
  const acquired = await redisClient.set(dedupKey, '1', {
    NX: true,
    PX: DEDUP_WINDOW_MS
  });

  if (!acquired) {
    console.log(`[stream] Deduplicated (Redis target): user=${userId} song=${songId}`);
    return;
  }

  await streamRepo.create(songId, userId, duration);
  
  // Increment Daily Limit Counter in Redis natively
  const todayStr = new Date().toISOString().split('T')[0];
  const dailyKey = `daily_plays:${userId}:${songId}:${todayStr}`;
  await redisClient.incr(dailyKey);
  
  // Set to expire at midnight to save RAM
  const now = new Date();
  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  await redisClient.expireAt(dailyKey, Math.floor(nextMidnight.getTime() / 1000));

  console.log(`[stream] Counted: user=${userId} song=${songId} duration=${duration}s`);
};

// Separate endpoint: update recently-played only, no stream count
exports.logRecentlyPlayed = async (songId, userId) => {
  await recentlyPlayedRepo.upsert(userId, songId);
};
