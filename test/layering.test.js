/**
 * Architecture rules, checked on every test run:
 *
 *   routes / controllers → services → repositories → database
 *
 * - Only repositories run SQL. Services group repository calls into a
 *   transaction with repositories/tx.js (withTransaction).
 * - Routes and controllers don't touch the database, Redis, queues or
 *   repositories directly; they call services.
 * - Middlewares may read through repositories (auth checks) but run no SQL.
 * - Nothing below a layer imports the layer above it.
 *
 * Entry points (server.js, worker.js, workers/*) and infrastructure
 * (config/, the health route) are exempt where noted.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : p.endsWith('.js') ? [p] : [];
  });
}

const all = files(SRC).map((file) => {
  const rel = path.relative(SRC, file).split(path.sep).join('/');
  const code = fs.readFileSync(file, 'utf8');
  const imports = [...code.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)]
    .map((m) => m[1])
    .filter((m) => m.startsWith('.'))
    .map((m) => path.relative(SRC, path.resolve(path.dirname(file), m)).split(path.sep).join('/').replace(/\.js$/, ''));
  return { rel, code, imports, layer: rel.split('/')[0] };
});

const inLayer = (...layers) => all.filter((f) => layers.includes(f.layer));
const runsSql = (code) => /\.query\(/.test(code);
const violations = (list, check) => list.flatMap((f) => check(f).map((why) => `${f.rel}: ${why}`));

test('only repositories run SQL', () => {
  const allowed = new Set(['routes/health.routes.js', 'resetDatabase.js']); // health: SELECT 1
  const bad = all.filter((f) => runsSql(f.code) && !['repositories', 'config'].includes(f.layer) && !allowed.has(f.rel));
  assert.deepEqual(bad.map((f) => f.rel), []);
});

test('routes and controllers go through services', () => {
  const forbidden = /^(config\/(db|redis)|repositories\/|queues\/)/;
  const exempt = new Set(['routes/health.routes.js', 'routes/metrics.routes.js']); // infrastructure: read Redis/queues
  const bad = violations(inLayer('routes', 'controllers').filter((f) => !exempt.has(f.rel)), (f) =>
    f.imports.filter((i) => forbidden.test(i)).map((i) => `imports ${i}`));
  assert.deepEqual(bad, []);
});

test('services use repositories/tx.js instead of the pool', () => {
  const bad = violations(inLayer('services'), (f) =>
    f.imports.filter((i) => i === 'config/db').map((i) => `imports ${i}`));
  assert.deepEqual(bad, []);
});

test('middlewares run no SQL and do not import the pool', () => {
  const bad = violations(inLayer('middlewares'), (f) => [
    ...(runsSql(f.code) ? ['runs SQL'] : []),
    ...f.imports.filter((i) => i === 'config/db').map((i) => `imports ${i}`),
  ]);
  assert.deepEqual(bad, []);
});

test('lower layers never import higher ones', () => {
  const above = {
    repositories: /^(services|controllers|routes|middlewares|workers)\//,
    services: /^(controllers|routes|middlewares)\//,
    controllers: /^routes\//,
  };
  const bad = violations(inLayer(...Object.keys(above)), (f) =>
    f.imports.filter((i) => above[f.layer].test(i)).map((i) => `imports ${i}`));
  assert.deepEqual(bad, []);
});

test('src logs through config/logger, not console', () => {
  // The logger adds request ids, redacts secrets and writes JSON in production.
  const allowed = new Set(['resetDatabase.js']); // CLI script
  const bad = all.filter((f) => /\bconsole\.(log|info|warn|error|debug)\(/.test(f.code) && !allowed.has(f.rel));
  assert.deepEqual(bad.map((f) => f.rel), []);
});
