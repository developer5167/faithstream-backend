/**
 * Audit log: who did what, to what, from where.
 *
 * Routes declare what they record with the audit() middleware
 * (middlewares/audit.middleware.js); test/audit.test.js fails if an admin
 * write route doesn't. Services add detail the route can't know (the title
 * of a song they deleted) with describe(). record() writes directly, for
 * work that isn't a request (jobs).
 */
const adminActionRepo = require('../repositories/adminAction.repo');
const requestContext = require('../config/requestContext');
const logger = require('../config/logger');

const MAX_METADATA_BYTES = 8 * 1024;

function boundedMetadata(metadata) {
  const cleaned = logger.clean(metadata || {}); // secrets → [redacted]
  const json = JSON.stringify(cleaned);
  return json.length <= MAX_METADATA_BYTES ? cleaned : { truncated: true, preview: json.slice(0, MAX_METADATA_BYTES) };
}

/**
 * @param {{ action: string, actorId?: string, actorType?: 'admin'|'user'|'advertiser'|'system',
 *   targetType?: string, targetId?: string|number, description?: string, metadata?: object }} entry
 */
exports.record = async (entry) => {
  const ctx = requestContext.current();
  await adminActionRepo.insert({
    actorType: 'system',
    ...entry,
    actorId: entry.actorId ?? ctx?.userId,
    metadata: boundedMetadata(entry.metadata),
    ip: ctx?.ip,
    requestId: ctx?.requestId,
  });
};

/** Adds detail to the current request's audit record (no-op outside a request). */
exports.describe = ({ description, targetId, targetType, metadata } = {}) => {
  const ctx = requestContext.current();
  if (!ctx) return;
  const note = (ctx.audit ||= {});
  if (description) note.description = note.description ? `${note.description}; ${description}` : description;
  if (targetId != null) note.targetId = targetId;
  if (targetType) note.targetType = targetType;
  if (metadata) note.metadata = { ...note.metadata, ...metadata };
};

exports.list = (filters) => adminActionRepo.getAuditLogs(filters);
