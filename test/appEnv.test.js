const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const appEnv = require('../src/config/appEnv');

const saved = { ...process.env };
const set = (vars) => {
  for (const k of ['APP_ENV', 'NODE_ENV', 'CORS_ORIGINS', 'APP_BASE_URL']) delete process.env[k];
  Object.assign(process.env, vars);
};
afterEach(() => { process.env = { ...saved }; });

test('deployment comes from APP_ENV, else NODE_ENV', () => {
  set({ NODE_ENV: 'production' });
  assert.equal(appEnv.appEnv(), 'production');
  set({ NODE_ENV: 'production', APP_ENV: 'staging' });
  assert.equal(appEnv.appEnv(), 'staging');
  set({ NODE_ENV: 'development' });
  assert.equal(appEnv.appEnv(), 'development');
});

test('staging broadcasts and files never land in production\'s', () => {
  set({ NODE_ENV: 'production' });
  assert.equal(appEnv.topic('android_app_update'), 'android_app_update');
  assert.equal(appEnv.mediaPrefix(), 'live');
  set({ NODE_ENV: 'production', APP_ENV: 'staging' });
  assert.equal(appEnv.topic('android_app_update'), 'staging_android_app_update');
  assert.equal(appEnv.mediaPrefix(), 'staging');
});

test('production allows only its own sites; CORS_ORIGINS replaces them', () => {
  set({ NODE_ENV: 'production' });
  assert.ok(appEnv.allowedOrigins().includes('https://faithstream.admin.sotersystems.in'));
  assert.ok(!appEnv.allowedOrigins().some((o) => o.includes('localhost')), 'no local dev origins in production');
  set({ NODE_ENV: 'development' });
  assert.ok(appEnv.allowedOrigins().includes('http://localhost:5173'));
  set({ NODE_ENV: 'production', CORS_ORIGINS: 'https://a.example.com/, https://b.example.com' });
  assert.deepEqual(appEnv.allowedOrigins(), ['https://a.example.com', 'https://b.example.com']);
});

test('public API URL has no trailing slash', () => {
  set({ APP_BASE_URL: 'https://api.example.com/' });
  assert.equal(appEnv.publicApiUrl(), 'https://api.example.com');
});
