const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const dbSsl = require('../src/config/dbSsl');

const saved = { ...process.env };
afterEach(() => { for (const k of ['DB_SSL', 'DB_SSL_CA', 'DB_SSL_CA_FILE']) { if (k in saved) process.env[k] = saved[k]; else delete process.env[k]; } });
const PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n';

test('with a CA the certificate is verified', () => {
  delete process.env.DB_SSL; process.env.DB_SSL_CA = Buffer.from(PEM).toString('base64');
  assert.deepEqual(dbSsl.pgSsl(), { ca: PEM, rejectUnauthorized: true });
  const env = dbSsl.libpqEnv();
  assert.equal(env.PGSSLMODE, 'verify-full');
  assert.equal(fs.readFileSync(env.PGSSLROOTCERT, 'utf8'), PEM);
});

test('without a CA the connection is still encrypted', () => {
  delete process.env.DB_SSL; delete process.env.DB_SSL_CA; delete process.env.DB_SSL_CA_FILE;
  assert.deepEqual(dbSsl.pgSsl(), { rejectUnauthorized: false });
  assert.equal(dbSsl.libpqEnv().PGSSLMODE, 'require');
});

test('DB_SSL=disable turns TLS off (local and CI only)', () => {
  process.env.DB_SSL = 'disable';
  assert.equal(dbSsl.pgSsl(), false);
  assert.equal(dbSsl.libpqEnv().PGSSLMODE, 'disable');
});

test('backup/restore tools get the connection from DATABASE_URL or DB_* (never the command line)', () => {
  process.env.DB_SSL = 'disable';
  assert.deepEqual(dbSsl.pgToolEnv('postgres://u%40x:p%23ss@db.example.com:6543/fs_prod'), {
    PGHOST: 'db.example.com', PGPORT: '6543', PGUSER: 'u@x', PGPASSWORD: 'p#ss', PGDATABASE: 'fs_prod', PGSSLMODE: 'disable',
  });
  const prev = { ...process.env };
  try {
    delete process.env.DATABASE_URL;
    Object.assign(process.env, { DB_HOST: 'h', DB_USER: 'u', DB_PASSWORD: 'p', DB_NAME: 'n' });
    delete process.env.DB_PORT;
    assert.deepEqual(dbSsl.pgToolEnv(), { PGHOST: 'h', PGPORT: '5432', PGUSER: 'u', PGPASSWORD: 'p', PGDATABASE: 'n', PGSSLMODE: 'disable' });
  } finally { process.env = prev; }
});
