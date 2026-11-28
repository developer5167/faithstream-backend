/**
 * CSRF protection for cookie-authenticated requests.
 *
 * A browser attaches cookies automatically, so a state-changing request that
 * is authenticated *only* by a cookie must come from one of our own origins.
 * Requests with an Authorization header (the mobile app) can't be forged by
 * another site and are not affected; neither are GET/HEAD/OPTIONS.
 */
const AUTH_COOKIES = ['advertiser_token', 'token', 'refresh_token'];
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

module.exports = (allowedOrigins) => (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();
  if (req.headers.authorization) return next();
  if (!AUTH_COOKIES.some((c) => req.cookies?.[c])) return next();

  let origin = req.get('origin');
  if (!origin && req.get('referer')) {
    try { origin = new URL(req.get('referer')).origin; } catch { origin = null; }
  }
  if (origin && allowedOrigins.includes(origin)) return next();

  return res.status(403).json({ error: 'Cross-site request blocked' });
};
