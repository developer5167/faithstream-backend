#!/usr/bin/env node
/**
 * Restores a database backup into an EMPTY database, then checks it.
 *
 *   npm run restore -- --file backups/faithstream_backup_X.backup --target <database URL> --yes
 *   npm run restore -- --s3 latest --target <database URL> --yes            # backups/<APP_ENV>/ in S3
 *   npm run restore -- --s3 list                                           # list S3 backups
 *
 * It never overwrites data: the target must have no tables. Disaster
 * recovery is restore into a new database, check it, then point the API
 * and worker at it (docs/RUNBOOKS.md), so a bad or partial backup can't
 * destroy what is still there.
 *
 * TLS to the target follows DB_SSL / DB_SSL_CA(_FILE) like the API.
 * S3 access uses the AWS_* settings of the environment you run it in.
 */
require('../src/config/env');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pgToolEnv } = require('../src/config/dbSsl');

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const fail = (msg) => { console.error(`✖ ${msg}`); process.exit(1); };
const redact = (url) => url.replace(/\/\/[^@]*@/, '//***@');

function run(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...env } });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}: ${err.trim()}`))));
  });
}
const sql = (env, query) => run('psql', ['-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', query], env).then((o) => o.trim());

/**
 * pg_restore → SQL → psql, in one transaction (all or nothing). Roles differ
 * between hosts, so no owners/grants. Dumps from pg_dump 17+ set
 * transaction_timeout, which servers before 17 reject: that line is dropped
 * for them, so a backup restores into any supported server version.
 */
async function restoreInto(env, file) {
  const serverMajor = Math.floor(Number(await sql(env, 'SHOW server_version_num')) / 10000);
  const dropLine = serverMajor < 17 ? /^SET transaction_timeout = /m : null;
  await new Promise((resolve, reject) => {
    const dump = spawn('pg_restore', ['--no-owner', '--no-privileges', '-f', '-', file], { env: { ...process.env, ...env } });
    const load = spawn('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-f', '-'], { env: { ...process.env, ...env } });
    let err = '';
    dump.stderr.on('data', (d) => { err += d; });
    load.stderr.on('data', (d) => { err += d; });
    load.stdout.resume();
    let rest = '';
    dump.stdout.on('data', (chunk) => {
      const text = rest + chunk;
      const cut = text.lastIndexOf('\n') + 1;
      rest = text.slice(cut);
      const lines = text.slice(0, cut);
      load.stdin.write(dropLine ? lines.split('\n').filter((l) => !dropLine.test(l)).join('\n') : lines);
    });
    dump.on('close', (code) => {
      if (code !== 0) { load.stdin.destroy(); return reject(new Error(`pg_restore exited ${code}: ${err.trim()}`)); }
      load.stdin.end(rest);
    });
    load.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`psql exited ${code}: ${err.trim().slice(-2000)}`))));
    dump.on('error', reject);
    load.on('error', reject);
  });
}

async function fromS3(which) {
  const s3 = require('../src/utils/s3.util');
  const backups = await s3.listDatabaseBackups();
  if (which === 'list') {
    for (const b of backups.slice(0, 20)) console.log(`${b.Key}  ${(b.Size / 1048576).toFixed(1)} MB  ${b.LastModified.toISOString()}`);
    process.exit(0);
  }
  const chosen = which === 'latest' ? backups[0] : backups.find((b) => b.Key.endsWith(`/${which}`));
  if (!chosen) fail(`No backup "${which}" (try --s3 list)`);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fs-restore-')), path.basename(chosen.Key));
  console.log(`Downloading ${chosen.Key} (${(chosen.Size / 1048576).toFixed(1)} MB, ${chosen.LastModified.toISOString()})…`);
  await s3.downloadDatabaseBackup(chosen.Key, file);
  return { file, cleanup: () => fs.rmSync(path.dirname(file), { recursive: true, force: true }) };
}

async function main() {
  const s3 = arg('s3');
  const target = arg('target');
  if (s3 === 'list') return fromS3('list');
  if (!target) fail('--target <database URL> is required (an empty database to restore into)');
  if (!arg('file') && !s3) fail('Give --file <path> or --s3 <name|latest|list>');
  if (!process.argv.includes('--yes')) fail(`Would restore into ${redact(target)}. Re-run with --yes.`);

  const env = pgToolEnv(target);
  const tables = Number(await sql(env, `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'`));
  if (tables > 0) fail(`Target has ${tables} tables. Restore only into an empty database (create a new one), then switch to it.`);

  const t0 = Date.now();
  const source = s3 ? await fromS3(s3) : { file: arg('file'), cleanup: () => {} };
  if (!fs.existsSync(source.file)) fail(`No such file: ${source.file}`);
  try {
    console.log(`Restoring ${path.basename(source.file)} into ${redact(target)}…`);
    await restoreInto(env, source.file);
  } finally {
    source.cleanup();
  }

  // Checks
  const counts = await sql(env, `SELECT string_agg(t || '=' || n, '  ') FROM (
      SELECT 'users' t, count(*) n FROM users UNION ALL SELECT 'songs', count(*) FROM songs
      UNION ALL SELECT 'streams', count(*) FROM streams UNION ALL SELECT 'payments', count(*) FROM payments
      UNION ALL SELECT 'artist_wallets', count(*) FROM artist_wallets) x`);
  const lastMigration = await sql(env, `SELECT name FROM pgmigrations ORDER BY run_on DESC, id DESC LIMIT 1`).catch(() => '(no pgmigrations table)');
  console.log(`✔ Restored in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(`  rows: ${counts}`);
  console.log(`  latest migration: ${lastMigration}`);
  console.log('Next: run `npm run migrate -- up` against it if the code is newer, check /api/health, then switch DATABASE_URL (docs/RUNBOOKS.md).');
}

main().then(() => process.exit(0)).catch((err) => fail(err.message));
