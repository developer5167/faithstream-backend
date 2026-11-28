const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { AppError } = require('./errors');
require('../config/env');

/**
 * Every kind of token is signed with its own key and audience, so one kind
 * can never be accepted as another (e.g. a refresh, password-reset or HLS
 * playback token used as an API access token). Keys are derived from
 * JWT_SECRET, so no extra configuration is needed.
 */
const ISSUER = 'faithstream';
const ALGORITHMS = ['HS256'];

const keyCache = new Map();
function keyFor(kind) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not set');
  const cacheKey = `${kind}:${secret}`;
  if (!keyCache.has(cacheKey)) {
    keyCache.set(cacheKey, crypto.createHmac('sha256', secret).update(`faithstream-jwt:${kind}`).digest());
  }
  return keyCache.get(cacheKey);
}

const sign = (kind, payload, expiresIn, extra = {}) =>
  jwt.sign(payload, keyFor(kind), { algorithm: 'HS256', expiresIn, issuer: ISSUER, audience: kind, ...extra });

const verify = (kind, token, extra = {}) =>
  jwt.verify(token, keyFor(kind), { algorithms: ALGORITHMS, issuer: ISSUER, audience: kind, ...extra });

exports.ACCESS_TTL = '1h';
exports.REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;

exports.generateSessionId = () => crypto.randomBytes(16).toString('hex');
exports.generateTokenId = () => crypto.randomBytes(16).toString('hex');

// ── User access / refresh ───────────────────────────────────────────────────

/** Short-lived API access token. Always bound to a session so it can be revoked. */
exports.signAccess = (user, sessionId) => {
  if (!sessionId) throw new Error('signAccess requires a sessionId');
  return sign('access', {
    id: user.id,
    is_admin: user.is_admin || false,
    artist_status: user.artist_status,
    sessionId,
  }, exports.ACCESS_TTL);
};

exports.verifyAccess = (token, { ignoreExpiration = false } = {}) => {
  const decoded = verify('access', token, { ignoreExpiration });
  if (!decoded.sessionId) throw new jwt.JsonWebTokenError('access token has no session');
  return decoded;
};

/** Refresh token; `jti` must match the session's current one (see auth.service.refresh). */
exports.signRefresh = (user, sessionId, jti) =>
  sign('refresh', { id: user.id, sessionId }, exports.REFRESH_TTL_SECONDS, { jwtid: jti });

exports.verifyRefresh = (token) => verify('refresh', token);

// ── Short-lived purpose tokens (email verification, password reset) ─────────

exports.signPurposeToken = (payload, purpose, expiresIn = '15m') =>
  sign(`purpose:${purpose}`, { ...payload, purpose }, expiresIn);

exports.verifyPurposeToken = (token, purpose) => {
  try {
    return verify(`purpose:${purpose}`, token);
  } catch {
    throw new AppError('This link or code has expired or is invalid. Please request a new one.', 400);
  }
};

// ── HLS playback (goes in URLs, so: scoped to one song and one session) ─────

exports.signHls = ({ userId, songId, sessionId }) =>
  sign('hls', { id: userId, songId, sessionId }, '6h');

exports.verifyHls = (token, songId) => {
  const decoded = verify('hls', token);
  if (decoded.songId !== songId) throw new jwt.JsonWebTokenError('playback token is for another song');
  return decoded;
};

// ── Advertisers ─────────────────────────────────────────────────────────────

exports.ADVERTISER_TTL_SECONDS = 24 * 60 * 60;

exports.signAdvertiser = (advertiserId) =>
  sign('advertiser', { id: advertiserId, type: 'advertiser' }, exports.ADVERTISER_TTL_SECONDS);

exports.verifyAdvertiser = (token) => verify('advertiser', token);
