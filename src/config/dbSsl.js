const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * TLS settings for every Postgres connection (API pool, pg_dump backups).
 *
 *   DB_SSL=disable      local/CI databases without TLS (refused in production)
 *   DB_SSL_CA_FILE      path to the server CA (Supabase: prod-ca-2021.crt)
 *   DB_SSL_CA           the same CA, base64-encoded (handy for hosting dashboards)
 *
 * With a CA the certificate and hostname are verified. Without one the
 * connection is still encrypted but unverified; validateEnv refuses that in
 * production.
 */
function caPem() {
  if (process.env.DB_SSL_CA_FILE) return fs.readFileSync(process.env.DB_SSL_CA_FILE, 'utf8');
  if (process.env.DB_SSL_CA) return Buffer.from(process.env.DB_SSL_CA, 'base64').toString('utf8');
  return null;
}

exports.isDisabled = () => process.env.DB_SSL === 'disable';

/** `ssl` option for node-postgres. */
exports.pgSsl = () => {
  if (exports.isDisabled()) return false;
  const ca = caPem();
  return ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: false };
};

let caFile;
/** Environment for libpq tools (pg_dump): sslmode + root cert file. */
exports.libpqEnv = () => {
  if (exports.isDisabled()) return { PGSSLMODE: 'disable' };
  const ca = caPem();
  if (!ca) return { PGSSLMODE: 'require' };
  if (!process.env.DB_SSL_CA_FILE && !caFile) {
    caFile = path.join(os.tmpdir(), `faithstream-db-ca-${process.pid}.crt`);
    fs.writeFileSync(caFile, ca, { mode: 0o600 });
  }
  return { PGSSLMODE: 'verify-full', PGSSLROOTCERT: process.env.DB_SSL_CA_FILE || caFile };
};
