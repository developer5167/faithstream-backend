const crypto = require('crypto');

/**
 * Application-level encryption for sensitive columns (bank account, UPI,
 * PAN). AES-256-GCM, stored as "v1:" + base64(iv | tag | ciphertext).
 *
 * Key: BANK_DETAILS_KEY, 32 random bytes base64-encoded
 * (`openssl rand -base64 32`). Required in production; elsewhere a key is
 * derived from JWT_SECRET so development works without setup.
 * Values without the "v1:" prefix are legacy plain text and read as-is.
 */
const PREFIX = 'v1:';

function key() {
  if (process.env.BANK_DETAILS_KEY) {
    const k = Buffer.from(process.env.BANK_DETAILS_KEY, 'base64');
    if (k.length !== 32) throw new Error('BANK_DETAILS_KEY must be 32 bytes, base64-encoded');
    return k;
  }
  if (process.env.NODE_ENV === 'production') throw new Error('BANK_DETAILS_KEY is not set');
  return crypto.createHmac('sha256', process.env.JWT_SECRET || 'dev').update('faithstream-bank-details').digest();
}

exports.encrypt = (plain) => {
  if (plain === null || plain === undefined || plain === '') return plain ?? null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64');
};

exports.decrypt = (value) => {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value ?? null; // legacy / empty
  const raw = Buffer.from(value.slice(PREFIX.length), 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
};

/** "••••1234" style, for display. UPI ids keep the handle: "ab••••@okhdfc". */
exports.mask = (value) => {
  const v = exports.decrypt(value);
  if (!v) return v;
  if (v.includes('@')) {
    const [name, handle] = v.split('@');
    return `${name.slice(0, 2)}••••@${handle}`;
  }
  return `••••${v.slice(-4)}`;
};
