# Security

## Reporting a vulnerability
Email the maintainers privately; do not open a public issue. Include steps
to reproduce. We aim to acknowledge within 2 working days.

## Rules for contributors
- **No secrets or data in git.** `.env*` (except `.env.example`), database
  dumps, backups, logs and service-account files are ignored; CI runs a
  secret scanner on every pull request. If something slips in, tell the team
  straight away: the secret must be rotated, and deleting the file is not enough.
- **Schema changes only via migrations** (see docs/DEVELOPMENT.md).
- **Transactions on one connection.** Use `const client = await db.connect()`
  and `client.query('BEGIN')`. Never `pool.query('BEGIN')`: the pool can run
  each statement on a different connection.
- **Money must be safe to re-run.** Any job or endpoint that moves balances
  must give the same result when run twice. See
  `payoutService.calculateMonthlyPayouts` for the pattern.
- **Scheduled jobs** are wrapped in `runOncePerSlot` (src/utils/cronLock.js)
  so multiple server instances don't run them twice.
- **Never send `err.message` to clients** in new code. Log it, and return a generic
  message. (Existing code is being migrated.)

## Current hardening work
Tracked in the phase plan: separate token signing keys, CSRF protection for
cookie sessions, request validation on every route, upload size limits,
verified database TLS, encrypted bank details, payment ledger.
