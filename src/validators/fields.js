/**
 * Building blocks for request schemas (see src/middlewares/validate.js).
 * Messages are written to be shown to users after "field: ".
 */
const { z } = require('zod');

const id = z.guid({ message: 'must be a valid id' });
const intId = z.coerce.number({ message: 'must be a number' }).int().positive('must be a valid id');

/** Required trimmed text. */
const text = (max) => z.string({ message: 'is required' }).trim().min(1, 'is required').max(max, `must be ${max} characters or less`);
/** Optional trimmed text; null and '' are allowed. */
const optText = (max) => z.string().trim().max(max, `must be ${max} characters or less`).nullish();

const email = z.string({ message: 'is required' }).trim().max(254).email('must be a valid email');
// Passwords are never trimmed.
const newPassword = z.string({ message: 'is required' }).min(8, 'must be at least 8 characters').max(128, 'must be 128 characters or less');
const password = z.string({ message: 'is required' }).min(1, 'is required').max(128, 'must be 128 characters or less');
const otp = z.coerce.string().trim().regex(/^\d{6}$/, 'must be a 6-digit code');
const token = z.string({ message: 'is required' }).min(1, 'is required').max(4096);

const httpUrl = z.string().trim().max(2048).url('must be a valid URL')
  .refine((u) => /^https?:\/\//i.test(u), 'must start with http:// or https://');
/** URL of an uploaded file (ownership is checked separately by requireOwnedMedia). */
// '' is allowed: some flows create the record first and attach the file after upload.
const fileUrl = z.union([z.literal(''), httpUrl]).nullish();

/** true/false, also accepting the strings "true"/"false" from form posts. */
const bool = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]);

/** Rupee amount: positive, at most 2 decimals, bounded. */
const rupees = (max = 1_000_000) => z.coerce.number({ message: 'must be a number' })
  .positive('must be greater than 0')
  .max(max, `must be at most ${max}`)
  .refine((n) => Math.round(n * 100) === n * 100, 'must have at most 2 decimal places');

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'must be in YYYY-MM format');

// Pagination: optional, bounded so one request can't ask for the whole table.
const page = z.coerce.number().int().min(1).max(10_000).optional();
const limit = z.coerce.number().int().min(1).max(100, 'must be at most 100').optional();
const search = z.string().trim().max(100, 'must be 100 characters or less').optional();

const releaseType = z.enum(['SINGLE', 'EP', 'ALBUM']);
const adType = z.enum(['COVER_OVERLAY', 'POWER_VIDEO', 'APP_OPEN']);
const ticketStatus = z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']);

module.exports = {
  z, id, intId, text, optText, email, newPassword, password, otp, token,
  httpUrl, fileUrl, bool, rupees, month, page, limit, search,
  releaseType, adType, ticketStatus,
};
