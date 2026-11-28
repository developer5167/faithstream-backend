#!/usr/bin/env node
/**
 * Runs node-pg-migrate with the same database settings the app uses
 * (.env.dev / .env.production via src/config/env.js).
 *
 *   npm run migrate -- up            apply pending migrations
 *   npm run migrate -- down          roll back the last migration
 *   npm run migrate -- create name   new migration file
 *   npm run migrate -- up 1 --fake   mark the baseline as applied (production adoption)
 */
const { spawnSync } = require('child_process');
const path = require('path');
require('../src/config/env');

if (!process.env.DATABASE_URL && process.env.DB_HOST) {
  const { DB_USER = '', DB_PASSWORD = '', DB_HOST, DB_PORT = 5432, DB_NAME } = process.env;
  const auth = DB_USER ? `${encodeURIComponent(DB_USER)}${DB_PASSWORD ? ':' + encodeURIComponent(DB_PASSWORD) : ''}@` : '';
  process.env.DATABASE_URL = `postgres://${auth}${DB_HOST}:${DB_PORT}/${DB_NAME}`;
}
if (!process.env.DATABASE_URL) {
  console.error('No database configured: set DATABASE_URL or DB_HOST/DB_NAME.');
  process.exit(1);
}

const bin = path.join(__dirname, '../node_modules/.bin/node-pg-migrate');
const args = [...process.argv.slice(2), '--migrations-dir', 'migrations', '--migration-file-language', 'sql', '--check-order'];
const result = spawnSync(bin, args, { stdio: 'inherit', cwd: path.join(__dirname, '..') });
if (result.error) console.error(`Could not run node-pg-migrate: ${result.error.message}`);
process.exit(result.status ?? 1);
