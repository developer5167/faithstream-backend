const crypto = require('crypto');
const redisClient = require('../config/redis');
const jwt = require('../utils/jwt.util');
const { AppError } = require('../utils/errors');

/**
 * Advertiser tokens are stateless JWTs (24 h). Revocation lives in Redis:
 *   bl_adv:{sha256(token)}       one logged-out token, until it would expire
 *   adv_tokens_after:{id}        tokens issued before this time are invalid
 *                                (password reset logs out every device)
 * Tokens are never stored in the database.
 */
const tokenHash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const TTL = jwt.ADVERTISER_TTL_SECONDS;

exports.revokeToken = async (token) => {
  await redisClient.set(`bl_adv:${tokenHash(token)}`, '1', { EX: TTL });
};

exports.revokeAllBefore = async (advertiserId, when = Math.floor(Date.now() / 1000)) => {
  await redisClient.set(`adv_tokens_after:${advertiserId}`, String(when), { EX: TTL });
};

/** @returns {Promise<boolean>} */
exports.isRevoked = async (token, decoded) => {
  if (await redisClient.get(`bl_adv:${tokenHash(token)}`)) return true;
  const after = await redisClient.get(`adv_tokens_after:${decoded.id}`);
  return !!after && decoded.iat <= Number(after);
};

/** Password reset tokens work once. */
exports.consumeResetToken = async (payload) => {
  const first = await redisClient.set(`used_adv_reset:${payload.iat}:${payload.email}`, '1', { NX: true, EX: 900 });
  if (!first) throw new AppError('This reset link has already been used. Please request a new one.');
};
