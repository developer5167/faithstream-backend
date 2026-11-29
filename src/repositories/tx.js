const pool = require('../config/db');

/**
 * Run fn(client) as one transaction on one connection, so services can
 * group repository calls without touching the pool or writing SQL.
 * (pool.query() may run each statement on a different connection, which
 * silently breaks BEGIN/COMMIT.) Commits if fn resolves, rolls back if it
 * throws.
 *
 *   await withTransaction(async (client) => {
 *     await walletRepo.insertDeposit(client, ...);
 *     await walletRepo.credit(client, ...);
 *   });
 */
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Transaction-scoped advisory lock; false if another transaction holds it.
 * Released automatically at commit/rollback.
 */
async function tryLock(client, name) {
  const { rows } = await client.query('SELECT pg_try_advisory_xact_lock(hashtext($1)) AS locked', [name]);
  return rows[0].locked;
}

module.exports = { withTransaction, tryLock };
