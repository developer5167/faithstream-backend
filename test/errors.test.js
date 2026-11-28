const { test } = require('node:test');
const assert = require('node:assert/strict');
const { AppError, publicMessage, statusOf, sendError } = require('../src/utils/errors');

function fakeRes() {
  return { statusCode: 200, body: null, req: { method: 'GET', originalUrl: '/x' },
    status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}
const pgError = (code, message) => Object.assign(new Error(message), { code, severity: 'ERROR' });

test('AppError messages and status reach the client', () => {
  const res = fakeRes();
  sendError(res, new AppError('Insufficient wallet balance', 400));
  assert.deepEqual([res.statusCode, res.body], [400, { error: 'Insufficient wallet balance' }]);
});

test('unknown errors become a generic 500', () => {
  const res = fakeRes();
  sendError(res, new Error('connect ECONNREFUSED 10.0.0.5:5432'));
  assert.deepEqual([res.statusCode, res.body], [500, { error: 'Internal server error' }]);
});

test('Postgres errors are mapped without leaking SQL details', () => {
  const dup = pgError('23505', 'duplicate key value violates unique constraint "users_email_key"');
  assert.equal(statusOf(dup), 409);
  assert.doesNotMatch(publicMessage(dup), /users_email_key|constraint/);
  assert.equal(statusOf(pgError('22P02', 'invalid input syntax for type uuid: "abc"')), 400);
  // an unmapped pg error is internal
  assert.equal(statusOf(pgError('42703', 'column "foo" does not exist')), 500);
  assert.equal(publicMessage(pgError('42703', 'column "foo" does not exist')), 'Internal server error');
});

test('JWT failures become a 401 without library wording', () => {
  const e = Object.assign(new Error('jwt expired'), { name: 'TokenExpiredError' });
  assert.equal(statusOf(e), 401);
  assert.equal(publicMessage(e), 'Invalid or expired token');
});

test('statusOf never downgrades an unknown error to a 4xx', () => {
  assert.equal(statusOf(new Error('boom'), 400), 500);
  assert.equal(statusOf(new AppError('Forbidden', 403), 500), 403);
});

test('publicMessage uses the caller fallback for unknown errors', () => {
  assert.equal(publicMessage(new TypeError("Cannot read properties of undefined (reading 'id')"), 'Failed to add favorite'), 'Failed to add favorite');
});
