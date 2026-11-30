# Runbooks

What to do when something goes wrong. Each entry: how you notice, what to
check, what to do. Commands run from the backend repo with the affected
environment's settings loaded (on Render: the service's Shell tab).

## Where to look

| | |
|---|---|
| Is it up? | `GET /api/health` (database, Redis, worker, backlogs). `"degraded"` = no worker |
| Logs | Render → service → Logs. JSON lines; filter by `requestId`, `userId`, `level` |
| A user's error | They see `requestId` in 500 responses; search the logs for it |
| Errors | Sentry (tagged `environment`, `service`, `request_id`) |
| Trends | `/metrics` dashboards; alerts in docs/ARCHITECTURE.md (Metrics) |
| Who did what | Admin hub → Audit logs, or `admin_actions` |

## API down or erroring (5xx)

Notice: uptime monitor, 5xx alert, Sentry spike, `/api/health/ready` 503.

1. `/api/health`: which check is `down`? Database → *Database*, Redis →
   *Redis* below.
2. Right after a deploy? Roll back: Render → Deploys → previous deploy →
   Rollback. Migrations are not rolled back by this; new columns are
   additive, so old code runs on the new schema. Only run
   `npm run migrate -- down` if the release notes say a migration must be
   undone.
3. Otherwise read the errors in Sentry or the logs (`level:error`) and
   follow the request id.

## Database

Notice: health `database: down`, `timeout exceeded when trying to connect`
in logs, slow everything.

- Supabase status page and dashboard (CPU, connections).
- Pool exhausted (`timeout exceeded`) but database healthy: a slow query is
  holding connections. Supabase → Query performance; look for scans of
  `streams`. Short term: restart the API. Connections are
  `instances × processes × DB_POOL_MAX` (default 10); keep that under the
  plan's limit before raising `DB_POOL_MAX`.
- Database lost or corrupted: *Restore from backup*.

## Redis

Notice: health `redis: down`.

What breaks while it's down: logins and session checks (every signed-in
request), rate limits, the play queue and scheduled jobs, caches. Nothing
queued is lost if Upstash recovers. Check Upstash status; if the database
was deleted or emptied, everyone has to sign in again and queued plays and
jobs since the last write are lost (plays: artists' counts slightly low for
that window). Create a new one, set `REDIS_URL` on API and worker, redeploy.

## Worker down / plays backlog growing

Notice: `faithstream_worker_up == 0`, health `"degraded"`, backlog alert.

1. Render → worker service → Logs. Crash loop? Bad config prints the
   setting at startup.
2. Restart / redeploy the worker. Plays and jobs wait in Redis and are
   processed when it's back; nothing is lost.
3. If it runs but the backlog keeps growing: look for
   `[PlayRecorder] Batch failed` (Sentry too). A database error stops
   batches; rows that can never be inserted are dropped and logged.

## Scheduled job failed

Notice: Sentry event with `job`, `faithstream_queue_jobs{state="failed"}`.

Jobs retry with backoff; the alert means the last attempt failed. Fix the
cause, then run it again: monthly payout via Admin hub (Payouts → trigger
month) — it's safe to re-run, only differences are credited. Subscription
expiry, ad and draft cleanup run again on their next schedule. Database
backup: see *Backups*.

## User paid but isn't Premium

1. Razorpay dashboard: payment `captured`? If not, nothing to do (not
   charged).
2. Logs for `[Subscription Webhook]` with their user id, and Razorpay →
   Webhooks → delivery attempts (signature errors mean
   `RAZORPAY_WEBHOOK_SECRET` doesn't match).
3. Grant it: Admin hub → Subscriptions → grant (audited). The webhook,
   when it arrives, won't double-apply (payments are recorded once).

## Payout failed or stuck

- `FAILED`: the transfer was refused; the wallet was refunded
  automatically. Fix the cause (artist's bank details, RazorpayX balance),
  then the artist requests again.
- Stuck in `PROCESSING`: the wallet was debited and the process stopped
  around the transfer. Do not approve again. Check RazorpayX → Payouts for
  reference `faithstream_payout_<id>`: if it exists, mark the request
  completed with that id in the database; if not, refund: set the request
  `FAILED` and add the amount back to the artist's wallet, in one
  transaction, and note it in the audit log.
- Production refuses payouts (503 "Payouts are not configured") until the
  `RAZORPAY_X_*` keys are set.

## Compromised account or leaked token

```sh
npm run ops -- lock-user <user id or email> --yes     # block + log out every device now
npm run ops -- logout-user <user id or email> --yes   # just log out everywhere
npm run ops -- unlock-user <user id or email> --yes
```
Check the audit log for what the account did. For an admin account, also
review `admin_actions` for that actor since the suspected time.

## Leaked secret: rotate

| Secret | Do | Effect |
|---|---|---|
| `JWT_SECRET` | New value (`openssl rand -base64 48`) on API + worker, redeploy | Everyone is signed out |
| Database password | Supabase → Database → reset password; update `DB_PASSWORD`/`DATABASE_URL` on API + worker | Brief errors until redeployed |
| `RAZORPAY_KEY_SECRET`, webhook secret, RazorpayX keys | Regenerate in Razorpay; update; redeploy | Checkout/webhook fail until updated |
| AWS keys | New IAM key, update, then delete the old key | — |
| `BANK_DETAILS_KEY` | Can't simply rotate: stored bank details are encrypted with it. Keep it secret; if leaked, artists must re-enter details after a new key | — |
| `METRICS_TOKEN`, `SENTRY_DSN` | Replace, update the scraper | — |

After any rotation, check `/api/health` and the error rate.

## Backups

Daily at 03:00 IST to S3 `backups/<APP_ENV>/`, email on success or
failure. No email or a failure email: check the worker logs
(`[BackupService]`). Supabase also keeps its own daily backups (and
point-in-time recovery on paid plans), independent of ours.

## Restore from backup

Never restore over the live database. Restore into a new one, check it,
then switch.

1. Create an empty database (new Supabase project, or a new database on
   the same server).
2. Restore, with that database's URL as the target:
   ```sh
   npm run restore -- --s3 list                      # what's there
   npm run restore -- --s3 latest --target '<new database URL>' --yes
   ```
   It refuses a target with tables, restores in one transaction, and prints
   row counts and the latest migration.
3. If the code is newer than the backup:
   `DATABASE_URL='<new database URL>' npm run migrate -- up`.
4. Point the API and worker at it (`DATABASE_URL` or `DB_*`, plus its
   `DB_SSL_CA`), redeploy, check `/api/health` and a few screens.
5. Lost window: everything since the backup (up to 24 h). Payments are in
   Razorpay: re-apply missed Premium payments with *User paid but isn't
   Premium*. Plays since the backup are lost.

Drill (2026-11-30, local, 1M plays): backup 5 s, restore 4.3 s, identical
row counts in every table, API served from the restored database. Repeat
on staging each quarter and after big schema changes.
