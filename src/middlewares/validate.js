const { z } = require('zod');
const { AppError, sendError } = require('../utils/errors');

/**
 * Validates request parts against zod schemas before the controller runs.
 *
 *   router.post('/', validate({ body: s.createSong }), controller.createSong)
 *
 * - body:   parsed value replaces req.body (strings trimmed, numbers coerced).
 *           Objects are "loose": unknown keys pass through untouched, because
 *           controllers already pick their fields explicitly.
 * - params / query: checked only (Express 5 makes req.query read-only).
 *
 * The first problem is reported as a 400, e.g. "email: must be a valid email".
 */
function validate({ params, query, body } = {}) {
  const parts = [
    ['params', params],
    ['query', query],
    ['body', body],
  ].filter(([, schema]) => schema);

  const middleware = (req, res, next) => {
    try {
      for (const [part, schema] of parts) {
        const input = part === 'body' ? (req.body ?? {}) : req[part];
        const result = toSchema(schema).safeParse(input);
        if (!result.success) {
          const issue = result.error.issues[0];
          const where = issue.path.length ? issue.path.join('.') : part;
          throw new AppError(`${where}: ${issue.message}`, 400);
        }
        if (part === 'body') req.body = result.data;
      }
      next();
    } catch (err) {
      sendError(res, err, req);
    }
  };
  // Read by scripts/openapi.js to document the route.
  middleware.schemas = Object.fromEntries(parts.map(([part, schema]) => [part, toSchema(schema)]));
  return middleware;
}

// Allow plain objects of field schemas as shorthand for z.looseObject({...}).
const toSchema = (s) => (s instanceof z.ZodType ? s : z.looseObject(s));

module.exports = { validate };
