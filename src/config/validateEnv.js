const { z } = require('zod');
const { APP_ENVS } = require('./appEnv');

/**
 * Checks environment variables before the API starts, so a missing or weak
 * setting stops the deploy with a clear message instead of failing later
 * on the first request that needs it.
 *
 * Called from server.js and worker.js. The ffmpeg worker and scripts load
 * src/config/env.js but don't need every variable.
 *
 * Run without starting the server:  npm run check-env
 */

const isProd = process.env.NODE_ENV === 'production';

const nonEmpty = z.string().trim().min(1, 'is required');
// Required in production, optional in development.
const prodOnly = isProd ? nonEmpty : nonEmpty.optional();

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    // Which deployment (config/appEnv.js). Staging runs with NODE_ENV=production.
    APP_ENV: z.enum(APP_ENVS).optional(),
    // Public https origin of this API: HLS playlist and payment callback URLs.
    APP_BASE_URL: isProd
      ? z.string().regex(/^https:\/\/[^/]+$/, 'must be the https origin of this API, e.g. https://api.example.com')
      : nonEmpty.optional(),
    // Comma-separated https origins of the web apps (replaces the production defaults).
    CORS_ORIGINS: z.string().optional().refine(
      (v) => !v || v.split(',').every((o) => /^https?:\/\/[^/]+\/?$/.test(o.trim())),
      'must be comma-separated origins like https://admin.example.com'),
    PORT: z.coerce.number().int().positive().optional(), // required for the API (see validateEnv)

    JWT_SECRET: isProd
      ? z.string().min(32, 'must be at least 32 characters in production')
      : nonEmpty,

    DATABASE_URL: nonEmpty.optional(),
    DB_HOST: nonEmpty.optional(),
    DB_NAME: nonEmpty.optional(),
    DB_SSL: z.enum(['disable', 'require']).optional(),
    DB_SSL_CA_FILE: nonEmpty.optional(),
    DB_SSL_CA: nonEmpty.optional(),
    REDIS_URL: nonEmpty,

    AWS_REGION: prodOnly,
    AWS_BUCKET: prodOnly,
    AWS_ACCESS_KEY: prodOnly,
    AWS_SECRET_KEY: prodOnly,

    RAZORPAY_KEY_ID: prodOnly,
    RAZORPAY_KEY_SECRET: prodOnly,
    RAZORPAY_WEBHOOK_SECRET: prodOnly,
    RAZORPAY_X_KEY_ID: nonEmpty.optional(), // payouts; recommended in production (below)
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).optional(),
    // Bearer token for GET /metrics (openssl rand -hex 32); unset = no metrics endpoint
    METRICS_TOKEN: z.string().min(24, 'must be at least 24 characters').optional(),

    SMTP_HOST: prodOnly,
    SMTP_PORT: isProd ? z.coerce.number().int().positive() : z.coerce.number().int().positive().optional(),
    SMTP_USER: prodOnly,
    SMTP_PASS: prodOnly,

    FIREBASE_SERVICE_ACCOUNT_PATH: prodOnly,

    // 32 random bytes, base64 (openssl rand -base64 32): encrypts bank details
    BANK_DETAILS_KEY: isProd
      ? z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64-encoded')
      : z.string().optional(),
  })
  .refine((env) => env.DATABASE_URL || (env.DB_HOST && env.DB_NAME), {
    message: 'set DATABASE_URL, or DB_HOST and DB_NAME',
    path: ['DATABASE_URL'],
  })
  // Staging must never take real money or pay out real money.
  .refine((env) => env.APP_ENV !== 'staging' ||
    [env.RAZORPAY_KEY_ID, env.RAZORPAY_X_KEY_ID].every((k) => !k || k.startsWith('rzp_test_')), {
    message: 'staging must use Razorpay test keys (rzp_test_...)',
    path: ['RAZORPAY_KEY_ID'],
  })
  .refine((env) => !isProd || env.DB_SSL !== 'disable', {
    message: 'DB_SSL=disable is not allowed in production',
    path: ['DB_SSL'],
  })
  .refine((env) => !isProd || env.DB_SSL_CA_FILE || env.DB_SSL_CA, {
    message: 'set DB_SSL_CA_FILE (path) or DB_SSL_CA (base64) to the database CA certificate so TLS can be verified',
    path: ['DB_SSL_CA'],
  });

// Not fatal, but worth knowing about at startup.
const RECOMMENDED_IN_PROD = {
  ADMIN_HUB_URL: 'emails to new artists have no login link',
  SENTRY_DSN: 'unexpected errors are only in the logs, nobody is alerted',
  TRUSTED_PROXY_IP: 'falls back to trusting the first proxy hop; rate limits can be bypassed with a spoofed X-Forwarded-For',
  RAZORPAY_X_KEY_ID: 'artist payouts via RazorpayX will fail',
  RAZORPAY_X_KEY_SECRET: 'artist payouts via RazorpayX will fail',
  RAZORPAY_X_ACCOUNT_NUMBER: 'artist payouts via RazorpayX will fail',
};

/** @param {{ service?: 'api' | 'worker' }} [opts] the worker doesn't listen, so needs no PORT */
function validateEnv(env = process.env, { service = 'api' } = {}) {
  // Empty means unset: dashboards and compose files often pass VAR= (empty).
  const set = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const result = schema
    .refine((e) => service !== 'api' || e.PORT, { message: 'is required', path: ['PORT'] })
    .safeParse(set);

  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join('.') || 'env'}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }

  const warnings = isProd
    ? Object.entries(RECOMMENDED_IN_PROD)
        .filter(([key]) => !env[key])
        .map(([key, why]) => `${key} is not set: ${why}`)
    : [];
  if (isProd && (env.APP_ENV || 'production') === 'production' && env.RAZORPAY_KEY_ID?.startsWith('rzp_test_')) {
    warnings.push('RAZORPAY_KEY_ID is a test key: production payments will not be real');
  }

  return { env: result.data, warnings };
}

module.exports = { validateEnv };
