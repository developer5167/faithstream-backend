const jwt = require('./jwt.util');

/**
 * Options for auth cookies. SameSite=Lax: the admin and advertiser sites
 * (*.sotersystems.in) are the same *site* as the API, so cookies still flow
 * to it, but other websites can't make the browser send them on POSTs.
 * COOKIE_SAMESITE=none only for a frontend on a different site (needs HTTPS).
 */
function base() {
  const sameSite = process.env.COOKIE_SAMESITE || 'lax';
  return { httpOnly: true, sameSite, secure: process.env.NODE_ENV === 'production' || sameSite === 'none' };
}

exports.authCookieOptions = (maxAgeSeconds = jwt.ADVERTISER_TTL_SECONDS, path = '/') =>
  ({ ...base(), maxAge: maxAgeSeconds * 1000, path });

exports.clearCookieOptions = (path = '/') => ({ ...base(), path });

// ── Web sessions for users (admin hub) ──────────────────────────────────────
// Access token: sent with every API call. Refresh token: only to /api/auth/web.
const ACCESS_SECONDS = 60 * 60;
const WEB_REFRESH_PATH = '/api/auth/web';

exports.setWebSessionCookies = (res, { token, refreshToken }) => {
  res.cookie('token', token, exports.authCookieOptions(ACCESS_SECONDS, '/'));
  res.cookie('refresh_token', refreshToken, exports.authCookieOptions(jwt.REFRESH_TTL_SECONDS, WEB_REFRESH_PATH));
};

exports.clearWebSessionCookies = (res) => {
  res.clearCookie('token', exports.clearCookieOptions('/'));
  res.clearCookie('refresh_token', exports.clearCookieOptions(WEB_REFRESH_PATH));
};
