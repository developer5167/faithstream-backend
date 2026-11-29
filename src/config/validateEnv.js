const { z } = require('zod');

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
  TRUSTED_PROXY_IP: 'falls back to trusting the first proxy hop; rate limits can be bypassed with a spoofed X-Forwarded-For',
  RAZORPAY_X_KEY_ID: 'artist payouts via RazorpayX will fail',
  RAZORPAY_X_KEY_SECRET: 'artist payouts via RazorpayX will fail',
  RAZORPAY_X_ACCOUNT_NUMBER: 'artist payouts via RazorpayX will fail',
};

/** @param {{ service?: 'api' | 'worker' }} [opts] the worker doesn't listen, so needs no PORT */
function validateEnv(env = process.env, { service = 'api' } = {}) {
  const result = schema
    .refine((e) => service !== 'api' || e.PORT, { message: 'is required', path: ['PORT'] })
    .safeParse(env);

  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join('.') || 'env'}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }

  const warnings = isProd
    ? Object.entries(RECOMMENDED_IN_PROD)
        .filter(([key]) => !env[key])
        .map(([key, why]) => `${key} is not set: ${why}`)
    : [];

  return { env: result.data, warnings };
}

module.exports = { validateEnv };
