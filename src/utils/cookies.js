const jwt = require('./jwt.util');

/**
 * Options for auth cookies. SameSite=Lax: the admin and advertiser sites
 * (*.sotersystems.in) are the same *site* as the API, so the cookie still
 * flows to it, but other websites can't make the browser send it on POSTs.
 * COOKIE_SAMESITE=none only for a frontend on a different site (needs HTTPS).
 */
exports.authCookieOptions = () => {
  const sameSite = process.env.COOKIE_SAMESITE || 'lax';
  return {
    httpOnly: true,
    sameSite,
    secure: process.env.NODE_ENV === 'production' || sameSite === 'none',
    maxAge: jwt.ADVERTISER_TTL_SECONDS * 1000,
    path: '/',
  };
};

exports.clearCookieOptions = () => {
  const { maxAge, ...rest } = exports.authCookieOptions();
  return rest;
};
