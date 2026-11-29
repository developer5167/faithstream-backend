const mediaUploadRepo = require('../repositories/mediaUpload.repo');
const s3Util = require('../utils/s3.util');
const { AppError, sendError } = require('../utils/errors');

/**
 * Only lets a request store file URLs that were issued (via
 * /api/upload/presigned-url) to the same account. Admins may reference any
 * issued file. A URL equal to the record's current value is allowed, so
 * records created before the upload ledger existed can still be edited.
 *
 * Without this, an account could save another account's file URL on its own
 * draft album or ad, and the automatic cleanup would delete the victim's file.
 *
 * @param {string[]} fields   body fields holding file URLs
 * @param {object}   [opts]
 * @param {(req) => Promise<object|null>} [opts.loadCurrent]  current record, for updates
 * @param {string}   [opts.keyField]  body field to overwrite with the S3 key derived
 *                                     from the first URL field (ads store both)
 */
function requireOwnedMedia(fields, { loadCurrent, keyField } = {}) {
  return async (req, res, next) => {
    try {
      const body = req.body || {};
      const current = (loadCurrent && (await loadCurrent(req))) || {};
      const wanted = [];

      for (const field of fields) {
        const url = body[field];
        if (url === undefined || url === null || url === '') continue;
        if (url === current[field]) continue; // unchanged
        if (typeof url !== 'string') throw new AppError(`${field} must be a URL`);
        const key = s3Util.keyFromUrl(url);
        if (!key || !s3Util.isMediaKey(key)) {
          throw new AppError(`${field} must be a file uploaded through FaithStream`);
        }
        wanted.push({ field, key });
      }

      if (wanted.length) {
        const rows = await mediaUploadRepo.findByKeys(wanted.map((w) => w.key));
        const byKey = new Map(rows.map((r) => [r.s3_key, r]));
        for (const { field, key } of wanted) {
          const row = byKey.get(key);
          if (!row) throw new AppError(`${field} was not uploaded through FaithStream`);
          if (!req.user?.is_admin && row.uploader_id !== req.user?.id) {
            throw new AppError(`${field} belongs to another account`, 403);
          }
        }
      }

      if (keyField) {
        // Never trust a client-sent key: derive it from the verified URL.
        req.body[keyField] = s3Util.keyFromUrl(body[fields[0]]) || null;
      }

      next();
    } catch (err) {
      sendError(res, err, req);
    }
  };
}

/** loadCurrent functions for the routes that use requireOwnedMedia. */
const current = {
  song: (req) => require('../repositories/song.repo').getSongById(req.params.id),
  album: (req) => require('../repositories/album.repo').findById(req.params.id),
  artistProfile: (req) => require('../repositories/artist.repo').findByUserId(req.user.id),
  user: (req) => require('../repositories/user.repo').findById(req.user.id),
};

module.exports = { requireOwnedMedia, current };
