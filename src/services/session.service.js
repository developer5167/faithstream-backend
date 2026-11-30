const jwt = require('../utils/jwt.util');
const redisClient = require('../config/redis');
const { AppError } = require('../utils/errors');

/**
 * User sessions (Redis):
 *   user_sessions:{userId}   sorted set of session ids (score = last use), max 3
 *   refresh_jti:{sessionId}  id of the one refresh token currently valid
 *   refresh_prev:{sessionId} previous refresh token id, accepted for a few
 *                            seconds so two parallel refreshes don't log out
 *   bl_session:{sessionId}   revoked session (checked by auth middleware)
 *
 * Refresh tokens rotate: each use returns a new one and invalidates the old.
 * Presenting an old one again (outside the grace window) means it was copied,
 * so the whole session is revoked.
 */
const MAX_SESSIONS = 3;
// Sub-millisecond and increasing, so sessions made in the same millisecond
// still have a clear oldest (Date.now() ties were evicted at random).
const nowMs = () => performance.timeOrigin + performance.now();
const TTL = jwt.REFRESH_TTL_SECONDS;
const GRACE_SECONDS = 30;

const keys = (sessionId) => [`refresh_jti:${sessionId}`, `refresh_prev:${sessionId}`];

exports.isSessionRevoked = async (sessionId) =>
  !!(await redisClient.get(`bl_session:${sessionId}`));

exports.createSession = async (user) => {
  const sessionId = jwt.generateSessionId();
  const jti = jwt.generateTokenId();
  await redisClient.set(`refresh_jti:${sessionId}`, jti, { EX: TTL });
  await addToActiveSessions(user.id, sessionId);
  return {
    token: jwt.signAccess(user, sessionId),
    refreshToken: jwt.signRefresh(user, sessionId, jti),
  };
};

// Atomically: if the presented jti is current, rotate it; if it's the one we
// just rotated away from (within the grace window), hand back the current one.
const ROTATE = `
local cur = redis.call('GET', KEYS[1])
if not cur then return {'missing'} end
if cur == ARGV[1] then
  redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
  redis.call('SET', KEYS[2], ARGV[1], 'EX', ARGV[4])
  return {'rotated', ARGV[2]}
end
if redis.call('GET', KEYS[2]) == ARGV[1] then return {'grace', cur} end
return {'reuse'}
`;

/**
 * @param {string} refreshToken
 * @param {(id: string) => Promise<object|null>} loadUser
 */
exports.refresh = async (refreshToken, loadUser) => {
  let decoded;
  try {
    decoded = jwt.verifyRefresh(refreshToken);
  } catch {
    throw new AppError('Invalid or expired refresh token', 401);
  }
  const { id: userId, sessionId, jti } = decoded;

  if (await exports.isSessionRevoked(sessionId)) {
    throw new AppError('Session has been revoked', 401);
  }

  const [status, currentJti] = await redisClient.eval(ROTATE, {
    keys: keys(sessionId),
    arguments: [String(jti), jwt.generateTokenId(), String(TTL), String(GRACE_SECONDS)],
  });

  if (status === 'reuse' || status === 'missing') {
    // An old refresh token came back: someone else has a copy. End the session.
    await exports.revokeSession(userId, sessionId);
    throw new AppError('Session expired. Please log in again.', 401);
  }

  const user = await loadUser(userId);
  if (!user || user.is_blocked || user.is_deleted) {
    await exports.revokeSession(userId, sessionId);
    throw new AppError('Account is not active', 401);
  }

  await redisClient.zAdd(`user_sessions:${userId}`, { score: nowMs(), value: sessionId });
  return {
    token: jwt.signAccess(user, sessionId),
    refreshToken: jwt.signRefresh(user, sessionId, currentJti),
  };
};

exports.revokeSession = async (userId, sessionId) => {
  if (!sessionId) return;
  await redisClient.set(`bl_session:${sessionId}`, '1', { EX: TTL });
  await redisClient.del(keys(sessionId));
  if (userId) await redisClient.zRem(`user_sessions:${userId}`, sessionId);
};

/** Log out every device, e.g. after a password change or account deletion. */
exports.revokeAllSessions = async (userId) => {
  const sessionKey = `user_sessions:${userId}`;
  const all = await redisClient.zRange(sessionKey, 0, -1);
  for (const sessionId of all) await exports.revokeSession(null, sessionId);
  await redisClient.del(sessionKey);
};

async function addToActiveSessions(userId, sessionId) {
  const sessionKey = `user_sessions:${userId}`;
  await redisClient.zAdd(sessionKey, { score: nowMs(), value: sessionId });
  const count = await redisClient.zCard(sessionKey);
  if (count > MAX_SESSIONS) {
    const oldest = await redisClient.zRange(sessionKey, 0, count - MAX_SESSIONS - 1);
    for (const old of oldest) await exports.revokeSession(userId, old);
  }
}
