/**
 * Per-request context (request id, user id) that follows the request through
 * async calls, so every log line written while handling it can name it
 * without passing `req` around.
 */
const { AsyncLocalStorage } = require('node:async_hooks');
const { randomUUID } = require('node:crypto');

const storage = new AsyncLocalStorage();

/** The current request's context object, or undefined outside a request. */
const current = () => storage.getStore();

// Accept a caller's X-Request-Id (load balancer, client) only if it's tame.
const SAFE_ID = /^[A-Za-z0-9._-]{8,64}$/;

/** Express middleware: assigns req.id, echoes it as X-Request-Id, opens the context. */
function middleware(req, res, next) {
  const incoming = req.get('x-request-id');
  req.id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.set('X-Request-Id', req.id);
  storage.run({ requestId: req.id, ip: req.ip }, next);
}

/** Record who is signed in on the current context (called by auth middlewares). */
function setUser(userId) {
  const ctx = current();
  if (ctx && userId) ctx.userId = userId;
}

module.exports = { current, middleware, setUser, run: (ctx, fn) => storage.run(ctx, fn) };
