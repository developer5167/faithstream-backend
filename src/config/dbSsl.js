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

/**
 * Full libpq environment (connection + TLS) for pg_dump / pg_restore, from
 * DATABASE_URL or DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME. Credentials
 * go in the environment, never on the command line (visible in ps).
 * @param {string} [databaseUrl] overrides the configured database (restores)
 */
exports.pgToolEnv = (databaseUrl = process.env.DATABASE_URL) => {
  let conn;
  if (databaseUrl) {
    const u = new URL(databaseUrl);
    conn = {
      PGHOST: u.hostname,
      PGPORT: u.port || '5432',
      PGUSER: decodeURIComponent(u.username),
      PGPASSWORD: decodeURIComponent(u.password),
      PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
    };
  } else {
    conn = {
      PGHOST: process.env.DB_HOST,
      PGPORT: String(process.env.DB_PORT || 5432),
      PGUSER: process.env.DB_USER,
      PGPASSWORD: process.env.DB_PASSWORD,
      PGDATABASE: process.env.DB_NAME,
    };
  }
  for (const [k, v] of Object.entries(conn)) if (v === undefined || v === '') delete conn[k];
  return { ...conn, ...exports.libpqEnv() };
};
