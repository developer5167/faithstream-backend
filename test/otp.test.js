const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, redis, truncate, createUser, close } = require('./helpers/db');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
// Capture outgoing email instead of sending it
const sent = [];
const nodemailer = require('nodemailer');
nodemailer.createTransport = () => ({ sendMail: async (m) => { sent.push(m); return { messageId: 'x' }; } });

const otpService = require('../src/services/otp.service');
const advertiserAuth = require('../src/services/advertiser_auth.service');
const advertiserSessions = require('../src/services/advertiserSession.service');
const authService = require('../src/services/auth.service');
const jwt = require('../src/utils/jwt.util');

const lastCode = () => sent.at(-1).text.match(/\b(\d{6})\b/)[1];
const clearCooldown = (purpose, email) => redis.del(`otp_cooldown:${purpose}:${email}`);

before(async () => { if (!redis.isReady) await new Promise((r) => redis.once('ready', r)); });
beforeEach(async () => { sent.length = 0; await redis.flushDb(); await truncate('advertisers', 'users'); });
after(close);

test('codes are stored hashed, not in plain text', async () => {
  await otpService.generateAndSendGenericOTP('A@Example.com', 'register', 'T', 'D');
  const stored = await redis.get('otp:register:a@example.com');
  assert.match(stored, /^[0-9a-f]{64}$/);
  assert.notEqual(stored, lastCode());
});

test('a code works once, for its own purpose and email only', async () => {
  await otpService.generateAndSendGenericOTP('a@example.com', 'register', 'T', 'D');
  const code = lastCode();
  await assert.rejects(otpService.verifyGenericOTP('a@example.com', code, 'reset_password'));
  await assert.rejects(otpService.verifyGenericOTP('b@example.com', code, 'register'));
  assert.equal(await otpService.verifyGenericOTP(' A@example.com ', code, 'register'), true);
  await assert.rejects(otpService.verifyGenericOTP('a@example.com', code, 'register'), /expired or does not exist/);
});

test('five wrong guesses invalidate the code', async () => {
  await otpService.generateAndSendGenericOTP('a@example.com', 'register', 'T', 'D');
  const code = lastCode();
  const wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await assert.rejects(otpService.verifyGenericOTP('a@example.com', wrong, 'register'), /Invalid/);
  await assert.rejects(otpService.verifyGenericOTP('a@example.com', code, 'register'), /Too many/);
});

test('sending is limited: one a minute, five an hour', async () => {
  await otpService.generateAndSendGenericOTP('a@example.com', 'register', 'T', 'D');
  await assert.rejects(otpService.generateAndSendGenericOTP('a@example.com', 'register', 'T', 'D'), /wait a minute/);
  for (let i = 0; i < 4; i++) {
    await clearCooldown('register', 'a@example.com');
    await otpService.generateAndSendGenericOTP('a@example.com', 'register', 'T', 'D');
  }
  await clearCooldown('register', 'a@example.com');
  await assert.rejects(otpService.generateAndSendGenericOTP('a@example.com', 'register', 'T', 'D'), /Too many codes/);
  assert.equal(sent.length, 5);
});

test('advertiser signup needs proof that this email was just verified', async () => {
  const signup = (extra) => advertiserAuth.register({ companyName: 'Co', email: 'ads@example.com', password: 'password123', phone: null, ...extra });
  await assert.rejects(signup({}), /expired or is invalid/);
  await assert.rejects(signup({ verified_email_token: jwt.signPurposeToken({ email: 'other@example.com' }, 'advertiser_signup') }), /not been verified/);

  await advertiserAuth.initiateSignup('ads@example.com');
  const { verified_email_token } = await advertiserAuth.verifyEmail('ads@example.com', lastCode());
  const r = await signup({ verified_email_token });
  assert.ok(r.advertiser.id);
  const { rows } = await db.query('SELECT count(*)::int n FROM advertiser_tokens');
  assert.equal(rows[0].n, 0, 'tokens must not be stored in the database');
});

test('advertiser logout and password reset revoke tokens', async () => {
  const { rows: [a] } = await db.query(`INSERT INTO advertisers (email, password_hash, company_name) VALUES ('x@example.com', 'h', 'Co') RETURNING id`);
  const t1 = jwt.signAdvertiser(a.id);
  assert.equal(await advertiserSessions.isRevoked(t1, jwt.verifyAdvertiser(t1)), false);
  await advertiserSessions.revokeToken(t1);
  assert.equal(await advertiserSessions.isRevoked(t1, jwt.verifyAdvertiser(t1)), true);

  const t2 = jwt.signAdvertiser(a.id);
  await advertiserSessions.revokeAllBefore(a.id, Math.floor(Date.now() / 1000) + 1);
  assert.equal(await advertiserSessions.isRevoked(t2, jwt.verifyAdvertiser(t2)), true);
});

test('user password reset tokens are single-use', async () => {
  const id = await createUser('U');
  await db.query(`UPDATE users SET email = 'u@example.com' WHERE id = $1`, [id]);
  const reset = jwt.signPurposeToken({ email: 'u@example.com' }, 'password_reset');
  assert.equal(await authService.resetPassword(reset, 'new-password-1'), true);
  await assert.rejects(authService.resetPassword(reset, 'attacker-pass-2'), /already been used/);
});
