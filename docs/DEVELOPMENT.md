# Development

## Requirements
- Docker (for Postgres 16 and Redis 7)
- Node.js 22 (`engines` allows >= 20.11)

## Run the stack
```sh
cp .env.example .env.dev        # optional for local; fill in AWS/Razorpay to test those flows
docker compose up -d            # db, redis, api, worker; the api applies migrations on start
docker compose logs -f api worker
```
Host ports default to API 9000, Postgres 55432, Redis 56379. Override with
`FS_API_PORT`, `FS_DB_PORT`, `FS_REDIS_PORT`.

To also run the HLS transcoder: `docker compose --profile ffmpeg up -d` (needs AWS vars).

To run the API outside Docker against the compose database:
```sh
DATABASE_URL=postgres://faithstream:faithstream@localhost:55432/faithstream_dev DB_SSL=disable \
REDIS_URL=redis://localhost:56379 PORT=9000 JWT_SECRET=dev npm run dev
```
The same variables with `npm run worker:dev` run the background worker, or
add `RUN_WORKER_IN_API=true` to the API to run both in one process.

## Background work
Scheduled jobs and play recording run in the worker, not the API (see
docs/ARCHITECTURE.md, Processes). Without a worker, plays pile up in the
Redis stream `plays` and scheduled jobs wait in the `maintenance` queue;
nothing is lost, it runs when a worker starts. `/api/health` shows
`"status": "degraded"` and the backlog while no worker is running.

To add a scheduled job: write an idempotent async function in `src/jobs/`
and add it to `src/jobs/schedule.js`. Throw on failure so it is retried.

## Deploying (Render or similar)
- **API**: `npm start`. Health check path `/api/health/ready`.
- **Worker**: a background worker service running `npm run worker`, same
  environment as the API (no `PORT` needed). Or, on one instance, set
  `RUN_WORKER_IN_API=true` on the API instead.
- **Transcoder**: `Dockerfile.ffmpeg` (`npm run transcoder`).
- Point the uptime monitor at `/api/health` and alert when the body doesn't
  contain `"healthy"`.
- Production must set `APP_BASE_URL` (the API's https origin, used in HLS
  and payment links). Browser origins default to the production sites;
  `CORS_ORIGINS` overrides them. Local dev origins (`localhost`) are not
  allowed in production, so run the web apps locally against a local or
  staging API.
- Set `METRICS_TOKEN` (`openssl rand -hex 32`) and point a Prometheus
  scraper at `https://<api>/metrics` with that bearer token; alerts are
  listed in docs/ARCHITECTURE.md, Metrics.
- Set `SENTRY_DSN` (create a Node project at sentry.io) so someone is told
  about errors; without it they're only in the logs. Point the Sentry
  alert rules at the people on call.
- Staging: docs/STAGING.md.

## Configuration
`src/config/validateEnv.js` defines every setting the API needs. The server
refuses to start if one is missing; `npm run check-env` runs the same check
without starting. `.env.example` lists them all.

### Database TLS (production)
Production must verify the database certificate. Supabase signs with its own
CA: Dashboard → Database → SSL Configuration → *Download certificate*
(`prod-ca-2021.crt`). Then set **one** of:

```sh
DB_SSL_CA_FILE=/etc/secrets/prod-ca-2021.crt          # a path
DB_SSL_CA=$(base64 -i prod-ca-2021.crt | tr -d '\n')  # or the file, base64
```
Without it the server refuses to start in production. `DB_SSL=disable` is only
for local/CI databases and is refused in production.

### Bank details encryption (production)
Bank account numbers, UPI ids and PAN are encrypted by the API before they
reach the database. Set a 32-byte key once and keep it safe (losing it means
the stored values can't be read):

```sh
BANK_DETAILS_KEY=$(openssl rand -base64 32)
```
Required in production. Admin screens only receive masked values (`••••1234`).

## Database migrations
Schema changes go through `migrations/` only. Never change the schema by hand.

```sh
npm run migrate -- create add-payments-table   # new file in migrations/
npm run migrate -- up                          # apply pending
npm run migrate -- down                        # roll back the last one
```
Migrations are plain SQL with `-- Up Migration` and `-- Down Migration`
sections. Each runs in a transaction. Write the down section unless the
change truly can't be undone, and say why if so.

### Adopting migrations on an existing database (one time, production)
Production already has the tables from `1700000000000_baseline.sql`:
```sh
npm run migrate -- up 1 --fake   # record the baseline as applied, run nothing
npm run migrate -- up            # apply everything after it
```

## API spec
After changing a route or a request schema, regenerate the OpenAPI file and
commit it (the tests fail until you do):
```sh
npm run openapi        # writes docs/openapi.json; reads no data
```
Browse it with any OpenAPI viewer, e.g. paste it into editor.swagger.io.

## Tests
```sh
npm run test:db                                                    # create + migrate faithstream_test
TEST_DATABASE_URL=postgres://faithstream:faithstream@localhost:55432/faithstream_test npm test
```
`npm run test:coverage` runs the same tests and fails if line, branch or
function coverage of `src/` drops below the floors in `package.json` (CI runs
this). When coverage goes up, raise the floors; don't lower them. Set them
from CI's numbers (Node 22): newer Node versions measure a little higher.

Tests use Node's built-in runner (`node:test`) against a real, migrated
Postgres. They truncate tables, so `TEST_DATABASE_URL` must never point at a
real database (the helper refuses obvious production URLs).

CI (`.github/workflows/ci.yml`) runs on every pull request: syntax check,
migrations up/down/up on an empty database, tests, `npm audit` for
high/critical issues, a gitleaks secret scan, and both Docker image builds.
