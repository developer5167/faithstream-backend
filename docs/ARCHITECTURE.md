# FaithStream Architecture

FaithStream streams Telugu Christian music. Listeners pay for Premium or
hear ads; artists earn a share of revenue by play count; advertisers buy
ad campaigns.

## System overview

```
 Flutter app ─┐                                    ┌─► PostgreSQL  (all persistent data)
 Admin hub ───┤                                    │
 Advertiser ──┼──HTTPS──► API (this repo) ─────────┼─► Redis       (rate limits, sessions,
 Marketing ───┘          Express 5, Node 22        │                caches, job queues)
                               │                   ├─► AWS S3      (audio, HLS, images, backups)
                               │                   ├─► Razorpay    (subscriptions, ad wallet)
                               │                   ├─► RazorpayX   (artist bank payouts)
                               │                   ├─► Firebase    (push notifications)
                               │                   └─► SMTP        (OTP and backup emails)
                               │
                  Redis list hls_transcoding_queue
                               ▼
                       ffmpeg worker (separate server)
                       S3 original ─► HLS segments ─► S3
```

| Client | Repo | Auth |
|---|---|---|
| Mobile app (listeners, artists) | faith_stream_music_app (Flutter) | Bearer JWT + refresh token |
| Admin hub | faithstream-admin-hub (React) | HttpOnly cookie |
| Advertiser portal | faithstream-advertiser-web (React) | HttpOnly cookie |
| Marketing / checkout | faithstream-marketing (static) | Bearer JWT |

## Code layout

```
src/
  server.js          entry: validates config, starts HTTP + cron jobs
  app.js             middleware order, route mounting, error handler
  config/            env loading + validation, db pool, redis, logger
  routes/            URL → middleware → controller
  middlewares/       auth, admin, artist, subscription, rate limits, logging
  controllers/       HTTP in/out only
  services/          business rules, transactions
  repositories/      SQL only
  jobs/              cron jobs (all wrapped in runOncePerSlot)
  workers/           streamBatchWorker (in API), ffmpegWorker (own server)
  utils/             jwt, s3, razorpay, cron lock, ...
migrations/          schema history (node-pg-migrate, SQL)
test/                node:test against a real Postgres
```

Rule: controllers → services → repositories. Only repositories should
touch the database. Some older files still break this. They're listed
in the phase plan and are being moved over.

## Key flows

### Playback
1. App calls `GET /api/stream/:songId/url` (auth + subscription check).
2. API returns a URL to `/api/stream/:songId/hls.m3u8?token=…` with a 6-hour,
   purpose-scoped playback token.
3. The playlist endpoint rewrites each segment to a signed S3 URL.

### Play counting (drives artist pay)
1. App posts `POST /api/stream/log` with the listened duration.
2. The API pushes the event to the Redis list `stream_analytics_queue` and
   updates a per-user, per-song daily counter. No database write on the request.
3. `streamBatchWorker` (every 10 s, inside the API process) pops up to 500
   events, drops plays under 30 s, deduplicates within 5 s, and inserts into
   `streams`.

Known gaps: events are popped before the database commit, so a crash can
lose them. Durations are reported by the client, so plays can be faked.

### Subscriptions
1. App/marketing site creates a Razorpay order or payment link.
2. Payment is confirmed by the client callback (`verifyPayment`, HMAC
   checked) and/or the webhook `/api/subscriptions/webhook` (raw body, HMAC
   checked, mounted before the JSON parser).
3. `subscriptions` has one row per user. Activation upserts it with
   `expires_at = now + 30 days`. The daily expiry job marks overdue rows `EXPIRED`.

### Monthly payouts
Cron at 02:00 on the 1st (or admin `POST /api/admin/payouts/trigger`):
1. Revenue for the month = sum of `subscriptions.amount` started that month
   and still `ACTIVE`.
2. Artist pool = 70% of revenue, split by each artist's share of `streams`.
3. `payoutService.calculateMonthlyPayouts` writes `artist_earnings` and moves
   `artist_wallets` **by the difference** from any earlier run, in one
   transaction under a per-month advisory lock. Safe to re-run.
4. Artists request withdrawals; admins pay out via RazorpayX.

Known gap: revenue is read from the current subscription state, not a
payments record. Renewals overwrite `started_at`, and subscriptions
that expired before the job runs drop out. A payments ledger is planned.

### Uploads
1. Client asks the API for a presigned S3 PUT URL (5 min).
2. Client uploads directly to S3, then tells the API.
3. API queues an HLS job; the ffmpeg worker transcodes and uploads segments.

## Scheduled jobs

| Job | Schedule | Notes |
|---|---|---|
| monthly-payout | 02:00, 1st of month | re-run safe |
| subscription-expiry | 02:00 daily | sends push on expiry |
| draft-cleanup | 03:00 daily | deletes draft albums older than 7 days |
| db-backup | 03:00 IST daily | pg_dump → S3, emails result |
| ad-cleanup | hourly | deletes expired ads + S3 files |

All are wrapped in `runOncePerSlot`, a Redis lock per job per scheduled
minute, so they run once even with several API instances. They still run
inside the API process. Moving them to a separate worker process is planned.

## Security model (summary)
- Access JWT 1 h + refresh JWT 30 d, a session id per device, and a Redis
  blocklist for revoked tokens and sessions. Admin rights are re-checked in
  the database on every admin request.
- Rate limits stored in Redis, per route group. `trust proxy` is pinned to
  `TRUSTED_PROXY_IP` in production.
- helmet headers, CORS limited to an allowlist with credentials.
- Razorpay signatures are verified with a constant-time comparison.

See SECURITY.md for contributor rules and the hardening backlog.

## Environments
- `NODE_ENV=production` loads `.env.production`, otherwise `.env.dev`.
- Config is validated at startup (`src/config/validateEnv.js`).
- Local stack: `docker compose up` (docs/DEVELOPMENT.md).
