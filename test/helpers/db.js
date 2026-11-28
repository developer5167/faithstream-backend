/**
 * Test database helpers. Tests run against TEST_DATABASE_URL, a database
 * that has been migrated with `npm run migrate -- up` (see npm run test:db).
 * Every test file truncates the tables it touches, so never point this at
 * a real database.
 */
if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL is not set. Run `npm run test:db` or see docs/DEVELOPMENT.md.');
}
if (/prod|supabase|amazonaws/i.test(process.env.TEST_DATABASE_URL)) {
  throw new Error('TEST_DATABASE_URL looks like a real database; refusing to run tests against it.');
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.DB_SSL = process.env.DB_SSL || 'disable';
// Separate Redis database so tests never share rate-limit or cache keys with a dev stack.
process.env.REDIS_URL = process.env.TEST_REDIS_URL || 'redis://localhost:56379/15';

const db = require('../../src/config/db');
const redis = require('../../src/config/redis');

async function truncate(...tables) {
  await db.query(`TRUNCATE ${tables.join(', ')} RESTART IDENTITY CASCADE`);
}

async function createUser(name = 'Test User') {
  const { rows } = await db.query(`INSERT INTO users (name) VALUES ($1) RETURNING id`, [name]);
  return rows[0].id;
}

async function close() {
  await db.end();
  if (redis.isOpen) await redis.quit();
}

module.exports = { db, redis, truncate, createUser, close };
