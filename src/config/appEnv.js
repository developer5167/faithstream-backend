/**
 * Which deployment this process is: production, staging or development.
 *
 * NODE_ENV says how the code runs (staging runs with NODE_ENV=production:
 * secure cookies, strict config checks). APP_ENV says which deployment it
 * is, for everything that must not leak between them: push topics shared
 * through the one Firebase project, S3 folders, browser origins.
 *
 * Read lazily (functions, not constants) so tests can change the env.
 */

const APP_ENVS = ['production', 'staging', 'development'];

const appEnv = () => process.env.APP_ENV || (process.env.NODE_ENV === 'development' ? 'development' : 'production');

/** Top folder for this deployment's files in S3. */
const mediaPrefix = () => ({ development: 'development', staging: 'staging' })[appEnv()] || 'live';

/**
 * FCM topic for this deployment. Staging and production apps share a
 * Firebase project, so a staging broadcast must not reach store users.
 * The app subscribes with the same prefix (lib/config/app_config.dart).
 */
const topic = (name) => (({ development: 'dev_', staging: 'staging_' })[appEnv()] || '') + name;

/** Public origin of this API (no trailing slash), e.g. https://api.faithstream.sotersystems.in */
const publicApiUrl = () =>
  (process.env.APP_BASE_URL || `http://localhost:${process.env.PORT || 9000}`).replace(/\/$/, '');

const PRODUCTION_ORIGINS = [
  'https://faithstream.sotersystems.in',
  'https://faithstream.admin.sotersystems.in',
  'https://faithstream.ads.sotersystems.in',
];
const DEV_ORIGINS = [
  'http://localhost:8080',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://192.168.15.165:5173',
];

/**
 * Browser origins allowed to call the API with cookies (CORS + CSRF).
 * CORS_ORIGINS (comma-separated) replaces the defaults; staging sets it to
 * its own sites. Local dev origins are never allowed in production.
 */
const allowedOrigins = () => {
  if (process.env.CORS_ORIGINS) {
    return process.env.CORS_ORIGINS.split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean);
  }
  return process.env.NODE_ENV === 'production' ? PRODUCTION_ORIGINS : [...PRODUCTION_ORIGINS, ...DEV_ORIGINS];
};

module.exports = { APP_ENVS, appEnv, mediaPrefix, topic, publicApiUrl, allowedOrigins };
