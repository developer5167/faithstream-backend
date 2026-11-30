const { test } = require('node:test');
const assert = require('node:assert/strict');

// validateEnv reads NODE_ENV when loaded, so load a fresh copy per mode.
function load(nodeEnv) {
  const p = require.resolve('../src/config/validateEnv');
  delete require.cache[p];
  const prev = process.env.NODE_ENV;
  process.env.NODE_ENV = nodeEnv;
  try { return require(p).validateEnv; } finally { process.env.NODE_ENV = prev; }
}

const devMinimal = { NODE_ENV: 'development', PORT: '9000', JWT_SECRET: 'x', REDIS_URL: 'redis://r', DB_HOST: 'h', DB_NAME: 'n' };
const prodFull = {
  ...devMinimal, NODE_ENV: 'production', JWT_SECRET: 'a'.repeat(32),
  AWS_REGION: 'r', AWS_BUCKET: 'b', AWS_ACCESS_KEY: 'k', AWS_SECRET_KEY: 's',
  RAZORPAY_KEY_ID: 'i', RAZORPAY_KEY_SECRET: 's', RAZORPAY_WEBHOOK_SECRET: 'w',
  SMTP_HOST: 'h', SMTP_PORT: '587', SMTP_USER: 'u', SMTP_PASS: 'p',
  FIREBASE_SERVICE_ACCOUNT_PATH: '/f.json', TRUSTED_PROXY_IP: '10.0.0.1', DB_SSL_CA: 'LS0tLS1CRUdJTg==', BANK_DETAILS_KEY: Buffer.alloc(32, 7).toString('base64'),
  RAZORPAY_X_KEY_ID: 'x', RAZORPAY_X_KEY_SECRET: 'x', RAZORPAY_X_ACCOUNT_NUMBER: 'x',
  APP_BASE_URL: 'https://api.example.com', ADMIN_HUB_URL: 'https://admin.example.com', SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1',
};

test('development needs only the core settings', () => {
  assert.doesNotThrow(() => load('development')(devMinimal));
});

test('missing database settings are rejected', () => {
  const { DB_HOST, ...env } = devMinimal;
  assert.throws(() => load('development')(env), /DATABASE_URL/);
});

test('production rejects a short JWT secret', () => {
  assert.throws(() => load('production')({ ...prodFull, JWT_SECRET: 'short' }), /JWT_SECRET/);
});

test('production requires payment and storage keys', () => {
  const { RAZORPAY_WEBHOOK_SECRET, AWS_BUCKET, ...env } = prodFull;
  const err = assert.throws(() => load('production')(env), (e) =>
    /RAZORPAY_WEBHOOK_SECRET/.test(e.message) && /AWS_BUCKET/.test(e.message));
});

test('production warns, but starts, without the proxy IP', () => {
  const { TRUSTED_PROXY_IP, ...env } = prodFull;
  const { warnings } = load('production')(env);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /TRUSTED_PROXY_IP/);
});

test('production requires a verifiable database TLS setup', () => {
  const { DB_SSL_CA, ...noCa } = prodFull;
  assert.throws(() => load('production')(noCa), /DB_SSL_CA/);
  assert.throws(() => load('production')({ ...prodFull, DB_SSL: 'disable' }), /not allowed in production/);
});

test('production needs the public https origin of the API', () => {
  const { APP_BASE_URL, ...env } = prodFull;
  assert.throws(() => load('production')(env), /APP_BASE_URL/);
  assert.throws(() => load('production')({ ...prodFull, APP_BASE_URL: 'http://api.example.com' }), /APP_BASE_URL/);
  assert.throws(() => load('production')({ ...prodFull, APP_BASE_URL: 'https://api.example.com/api' }), /APP_BASE_URL/);
});

test('staging refuses live Razorpay keys', () => {
  const staging = { ...prodFull, APP_ENV: 'staging', RAZORPAY_KEY_ID: 'rzp_test_abc', RAZORPAY_X_KEY_ID: 'rzp_test_def' };
  assert.doesNotThrow(() => load('production')(staging));
  assert.throws(() => load('production')({ ...staging, RAZORPAY_KEY_ID: 'rzp_live_abc' }), /test keys/);
  assert.throws(() => load('production')({ ...staging, RAZORPAY_X_KEY_ID: 'rzp_live_def' }), /test keys/);
});

test('production warns when it is on Razorpay test keys', () => {
  const { warnings } = load('production')({ ...prodFull, RAZORPAY_KEY_ID: 'rzp_test_abc' });
  assert.match(warnings.join('\n'), /test key/);
});

test('CORS_ORIGINS must be a list of origins', () => {
  assert.doesNotThrow(() => load('production')({ ...prodFull, CORS_ORIGINS: 'https://a.example.com, https://b.example.com' }));
  assert.throws(() => load('production')({ ...prodFull, CORS_ORIGINS: 'https://a.example.com/admin' }), /CORS_ORIGINS/);
});

test('empty values count as unset (VAR= in a dashboard or compose file)', () => {
  assert.doesNotThrow(() => load('production')({ ...prodFull, METRICS_TOKEN: '', APP_ENV: '', CORS_ORIGINS: '' }));
  assert.throws(() => load('production')({ ...prodFull, JWT_SECRET: '' }), /JWT_SECRET/);
  assert.throws(() => load('production')({ ...prodFull, METRICS_TOKEN: 'short' }), /METRICS_TOKEN/);
});
