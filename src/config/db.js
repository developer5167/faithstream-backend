const { Pool } = require('pg');
require('./env');

// TLS for both connection styles (see config/dbSsl.js). Before, the DB_*
// branch had no ssl option at all, so production connected unencrypted.
const ssl = require('./dbSsl').pgSsl();
const logger = require('./logger');

// Without a connect timeout a request waits forever when the database is
// unreachable. DB_POOL_MAX: connections per process (API and worker each);
// keep (instances x processes x DB_POOL_MAX) under the database's limit.
const timeouts = { connectionTimeoutMillis: 10_000, max: Number(process.env.DB_POOL_MAX) || 10 };

const poolConfig = process.env.DATABASE_URL
  ? { connectionString: process.env.DATABASE_URL, ssl, ...timeouts }
  : {
      ...timeouts,
      host: process.env.DB_HOST,
      port: process.env.DB_PORT,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      ssl,
    };

const pool = new Pool(poolConfig);
// An idle client erroring (e.g. the server restarting) must not crash the process.
pool.on('error', (err) => logger.error('[DB] Idle client error', { err: err }));

// Startup connectivity check; a failure is logged, not fatal (readiness reports it).
pool.query('SELECT 1')
  .then(() => logger.info('Database connected successfully'))
  .catch((err) => logger.error('Database connection error', { err: err }));
module.exports = pool;
