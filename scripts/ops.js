#!/usr/bin/env node
/**
 * Operator actions for incidents (docs/RUNBOOKS.md). Each one is recorded in
 * the audit log as a system action.
 *
 *   npm run ops -- lock-user <user id or email> --yes     block + log out every device
 *   npm run ops -- unlock-user <user id or email> --yes
 *   npm run ops -- logout-user <user id or email> --yes   log out every device only
 *
 * Runs against the database and Redis of the environment it's started in.
 */
require('../src/config/env');
const { appEnv } = require('../src/config/appEnv');

const ACTIONS = {
  'lock-user': { blocked: true, logout: true, audit: 'USER_LOCKED_BY_OPERATOR' },
  'unlock-user': { blocked: false, logout: false, audit: 'USER_UNLOCKED_BY_OPERATOR' },
  'logout-user': { blocked: undefined, logout: true, audit: 'USER_LOGGED_OUT_BY_OPERATOR' },
};

/** @returns {Promise<{ id: string, email: string }>} */
async function run(action, who) {
  const spec = ACTIONS[action];
  if (!spec) throw new Error(`Unknown action "${action}". One of: ${Object.keys(ACTIONS).join(', ')}`);
  const db = require('../src/config/db');
  const sessions = require('../src/services/session.service');
  const audit = require('../src/services/audit.service');
  const byId = /^[0-9a-f-]{36}$/i.test(who);
  const { rows: [user] } = await db.query(`SELECT id, email FROM users WHERE ${byId ? 'id = $1' : 'lower(email) = lower($1)'}`, [who]);
  if (!user) throw new Error(`No user ${who}`);
  if (spec.blocked !== undefined) await db.query('UPDATE users SET is_blocked = $2 WHERE id = $1', [user.id, spec.blocked]);
  if (spec.logout) await sessions.revokeAllSessions(user.id);
  await audit.record({ action: spec.audit, actorType: 'system', targetType: 'user', targetId: user.id, description: `ops: ${action}` });
  return user;
}

module.exports = { run };

if (require.main === module) {
  const [action, who] = process.argv.slice(2);
  if (!action || !who) { console.error('Usage: npm run ops -- <lock-user|unlock-user|logout-user> <user id or email> --yes'); process.exit(1); }
  if (!process.argv.includes('--yes')) { console.error(`Would ${action} ${who} on ${appEnv()}. Re-run with --yes.`); process.exit(1); }
  run(action, who)
    .then((u) => { console.log(`✔ ${action}: ${u.id} on ${appEnv()}`); process.exit(0); })
    .catch((err) => { console.error(`✖ ${err.message}`); process.exit(1); });
}
