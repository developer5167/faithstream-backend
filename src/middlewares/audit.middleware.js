const auditService = require('../services/audit.service');
const requestContext = require('../config/requestContext');
const logger = require('../config/logger');

/**
 * Records the request in the audit log once it has succeeded (status < 400).
 *
 *   router.post('/admin/approve', auth, admin, validate(...), audit('SONG_APPROVED', { target: 'song', id: (req) => req.body.songId }), controller.approve)
 *
 * Stored: actor (req.user), action, target, route params and the validated
 * body (secrets redacted), IP and request id, plus anything the service
 * added with auditService.describe(). Recording failures are logged loudly
 * but don't fail the response: the action has already happened.
 *
 * @param {string} action e.g. 'PAYOUT_APPROVED'
 * @param {{ target?: string, id?: (req) => any, actor?: 'admin'|'user'|'advertiser' }} [opts]
 */
function audit(action, { target, id, actor = 'admin' } = {}) {
  const middleware = (req, res, next) => {
    const ctx = requestContext.current();
    // Read now: Express may reset req.params once the router is done.
    const params = { ...req.params };
    const routeTargetId = id ? id(req) : params.id;
    const path = req.originalUrl.split('?')[0];
    res.on('finish', () => {
      if (res.statusCode >= 400) return;
      const note = ctx?.audit || {};
      requestContext.run(ctx || {}, () => auditService.record({
        action,
        actorId: req.user?.id,
        actorType: actor,
        targetType: note.targetType || target,
        targetId: note.targetId ?? routeTargetId,
        description: note.description,
        metadata: { method: req.method, path, params, body: req.body, ...note.metadata },
      })).catch((err) => logger.error('AUDIT RECORD FAILED', { err, action, actorId: req.user?.id }));
    });
    next();
  };
  middleware.audit = action; // test/audit.test.js checks admin write routes have one
  return middleware;
}

module.exports = { audit };
