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
             BullMQ queues + Redis Stream "plays" (in Redis)
                 ┌─────────────┴──────────────┐
                 ▼                            ▼
   worker (src/worker.js)          transcoder (src/workers/ffmpegWorker.js)
   scheduled jobs, play recorder   S3 original ─► HLS segments ─► S3
```

### Processes

| Process | Entry | Runs | Scale |
|---|---|---|---|
| API | `npm start` (`src/server.js`) | HTTP only | any number of instances |
| Worker | `npm run worker` (`src/worker.js`) | scheduled jobs, play recorder, heartbeat | 1+ (jobs run once per slot regardless) |
| Transcoder | `npm run transcoder` (`Dockerfile.ffmpeg`) | HLS transcoding | 1+ (needs ffmpeg) |

On a single small instance, `RUN_WORKER_IN_API=true` makes the API process
run the worker too. Every process shuts down gracefully on SIGTERM
(`src/utils/shutdown.js`): stop taking work, finish what's running, close
connections, exit within `SHUTDOWN_TIMEOUT_MS` (25 s).

Health: `/api/health/live` (process up), `/api/health/ready` (database and
Redis reachable, not shutting down; use for load balancer checks) and
`/api/health` (full report; `"status": "degraded"` means no worker
heartbeat in the last 90 s).

| Client | Repo | Auth |
|---|---|---|
| Mobile app (listeners, artists) | faith_stream_music_app (Flutter) | Bearer JWT + refresh token |
| Admin hub | faithstream-admin-hub (React) | HttpOnly cookie |
| Advertiser portal | faithstream-advertiser-web (React) | HttpOnly cookie |
| Marketing / checkout | faithstream-marketing (static) | Bearer JWT |

## Code layout

```
src/
  server.js          API entry: validates config, starts HTTP, graceful shutdown
  worker.js          worker entry: scheduled jobs + play recorder
  app.js             middleware order, route mounting, error handler
  config/            env loading + validation, db pool, redis, logger
  routes/            URL → middleware → controller; index.js = every mount
  middlewares/       auth, admin, artist, subscription, rate limits, logging
  controllers/       HTTP in/out only
  services/          business rules, transactions
  repositories/      SQL only
  queues/            BullMQ queues (transcode, maintenance), plays stream producer
  jobs/              scheduled job bodies + schedule.js (when they run)
  workers/           maintenance worker, play recorder, transcoder, heartbeat
  utils/             jwt, s3, razorpay, shutdown, ...
migrations/          schema history (node-pg-migrate, SQL)
test/                node:test against a real Postgres
```

Rule: routes/controllers → services → repositories → database, enforced
by `test/layering.test.js`:
- only repositories run SQL; services group calls into a transaction with
  `withTransaction` from `repositories/tx.js`
- routes and controllers call services, never the pool, Redis, queues or
  repositories
- middlewares may read through repositories (auth checks) but run no SQL
- no layer imports a layer above it

## API versions and contract
The API is served at `/api/v1`. The same routes also answer at `/api`
(no version) because installed app builds call that; keep it until no
supported app build uses it, and keep `/api/share/*` even then: links people
shared from older builds point there. Paths in this document are written without
the version. A breaking change goes in a new `/api/v2` router; v1 stays as
it is.

`docs/openapi.json` (OpenAPI 3.1) is generated from the routes and the zod
request schemas in `src/validators/requests.js` by `npm run openapi`, so
parameters, bodies and who may call each route match the code. Responses
are documented as status codes only, not schemas yet. `test/openapi.test.js`
fails when the committed file is out of date.

## Key flows

### Playback
1. App calls `GET /api/stream/:songId/url` (auth + subscription check).
2. API returns a URL to `/api/stream/:songId/hls.m3u8?token=…` with a 6-hour,
   purpose-scoped playback token.
3. The playlist endpoint rewrites each segment to a signed S3 URL.

### Play counting (drives artist pay)
1. Fetching the stream URL issues a play ticket (when playback started).
2. App posts `POST /api/stream/log` with the listened duration. The API
   checks it against the ticket (no faster than real time, per-song and
   per-hour caps) and, if it counts, adds it to the Redis Stream `plays`.
   No database write on the request.
3. The worker's play recorder reads the stream with a consumer group,
   inserts up to 500 plays per statement, then acknowledges and deletes
   them. Unacknowledged entries (crash, database down) are claimed again
   after 60 s; `streams.event_id` (the stream entry id) is unique, so a
   re-delivered play is stored once. Plays that can never be stored
   (song deleted) are logged and dropped.

### Subscriptions
1. App/marketing site creates a Razorpay order or payment link.
2. Payment is confirmed by the client callback (`verifyPayment`, HMAC
   checked) and/or the webhook `/api/subscriptions/webhook` (raw body, HMAC
   checked, mounted before the JSON parser).
3. `subscriptions` has one row per user. Activation upserts it with
   `expires_at = now + 30 days`. The daily expiry job marks overdue rows `EXPIRED`.

### Monthly payouts
Scheduled at 02:00 UTC on the 1st (or admin `POST /api/admin/payouts/trigger`):
1. Revenue for the month = captured Premium payments in the `payments`
   ledger with `paid_at` in that UTC month.
2. Artist pool = 70% of revenue, split by each artist's share of `streams`.
3. `payoutService.calculateMonthlyPayouts` writes `artist_earnings` and moves
   `artist_wallets` **by the difference** from any earlier run, in one
   transaction under a per-month advisory lock. Safe to re-run.
4. Artists request withdrawals; admins pay out via RazorpayX.


### Uploads
1. Client asks the API for a presigned S3 POST (5 min). S3 enforces the
   size limit, content type and key; the key is recorded as issued to
   that user (`media_uploads`), and records may only reference their own.
2. Client uploads directly to S3, then saves the record with the key.
3. For song audio the API queues a `transcode` job (job id = song + key,
   so a duplicate request makes one job). The transcoder reads the current
   key from the database, runs ffmpeg (argument list, no shell), uploads
   segments then the playlist, and sets `audio_processed_url` only if the
   audio hasn't been replaced meanwhile. Failures retry 3 times with
   backoff; until HLS exists, playback uses the original file.

## Scheduled jobs

| Job | Schedule | Notes |
|---|---|---|
| monthly-payout | 02:00 UTC, 1st of month | previous UTC month; re-run safe |
| subscription-expiry | 02:00 UTC daily | sends push on expiry |
| draft-cleanup | 03:00 UTC daily | deletes draft albums older than 7 days |
| db-backup | 03:00 IST daily | pg_dump → S3 `backups/<APP_ENV>/`, emails the result (no download link). Restore: `npm run restore` (docs/RUNBOOKS.md) |
| ad-cleanup | hourly | deletes expired ads + S3 files |

Defined in `src/jobs/schedule.js` and run by the worker through the BullMQ
`maintenance` queue. BullMQ creates one job per slot in Redis, so each runs
once however many workers there are, and a slot that falls due while no
worker is running runs when one starts (instead of being skipped). A job
that throws is retried with exponential backoff; failed jobs are kept for
30 days. Every job must be safe to run twice.

## Logs
Everything logs through `src/config/logger.js` to stdout (a test forbids
`console.*` in `src/`). Production writes one JSON object per line;
development prints readable text (`LOG_FORMAT=json|pretty`, `LOG_LEVEL`).
- Each line has `service` (api, worker, transcoder); inside a request also
  `requestId` and `userId`. The request id comes from a valid incoming
  `X-Request-Id` or is generated, and is returned in the `X-Request-Id`
  response header and in the body of 500 responses. Search the logs for it
  when a user reports an error.
- One line per request (`requestLogger`): method, URL, status, duration.
  Query values under secret-looking names (`?token=`) are redacted.
- Values under secret-looking keys (password, token, otp, account_number,
  upi_id, …) are written as `[redacted]`; errors as name, message, code and
  stack. Pass details as fields (`logger.error('Payout failed', { err })`)
  and keep emails and tokens out of message text.

## Error reports
Set `SENTRY_DSN` to send unexpected errors to Sentry (`src/config/sentry.js`;
off without it). Reported: 500s (from `sendError`, the one place they are
produced), jobs that fail their last attempt, play-recorder batch failures,
crashes. Not reported: errors the user caused (AppError, 4xx). Events are
tagged with `environment` (APP_ENV), `service` and `request_id`; they carry
the user id but no cookies, auth headers, request bodies or IPs, and query
secrets are redacted. `SENTRY_TRACES_SAMPLE_RATE` (default 0) turns on
performance tracing; `SENTRY_RELEASE` (or Render's `RENDER_GIT_COMMIT`)
names the release.

## Metrics
`GET /metrics` (Prometheus format, outside `/api`) with
`Authorization: Bearer $METRICS_TOKEN`; without `METRICS_TOKEN` it doesn't
exist. Point a scraper at it (Grafana Cloud, Better Stack, …).
- `faithstream_http_request_duration_seconds{method,route,status}`, route
  as a template (`/songs/:id`), `unmatched` for unknown paths.
- `faithstream_play_logs_total{verdict}`, `faithstream_payments_total{kind,result}`,
  `faithstream_payouts_total{result}`, `faithstream_unexpected_errors_total`.
- Read from Redis at scrape time (the worker has no HTTP port):
  `faithstream_plays_backlog`, `faithstream_queue_jobs{queue,state}`,
  `faithstream_worker_up`, `faithstream_worker_heartbeat_age_seconds`.
- Process: CPU, memory, event-loop lag, GC (prom-client defaults).

Suggested alerts: `faithstream_worker_up == 0` for 5m;
`faithstream_plays_backlog > 5000`; `faithstream_queue_jobs{state="failed"}`
rising; 5xx rate over 1% for 5m; p95 latency over 1s;
`faithstream_payouts_total{result="failed"}` increasing.

## Audit log
Table `admin_actions`, append-only (a trigger refuses UPDATE and DELETE).
Each entry: actor (admin, user or system), action, target type and id,
description, metadata (route params and request body, secrets redacted),
IP and request id. Admins read it at `GET /admin/audit-logs`.
- Routes record with `audit('ACTION', { target, id })`
  (`src/middlewares/audit.middleware.js`), after the response succeeds.
  `test/audit.test.js` fails if an admin write route has none. Users'
  bank-detail changes, withdrawal requests and account deletion are recorded
  too.
- Services add what only they know (the title of a song they deleted) with
  `auditService.describe()`; jobs call `auditService.record()`.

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
  Hosted deployments set variables in the dashboard instead.
- `APP_ENV` (production, staging, development; `src/config/appEnv.js`)
  says which deployment it is. Staging runs with `NODE_ENV=production` and
  `APP_ENV=staging`: its push broadcasts, S3 folders and backups are kept
  apart from production's, and it refuses live Razorpay keys.
- Config is validated at startup (`src/config/validateEnv.js`).
- Local stack: `docker compose up` (docs/DEVELOPMENT.md).
- Staging: docs/STAGING.md, settings template `.env.staging.example`.
