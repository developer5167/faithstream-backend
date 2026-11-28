# Development

## Requirements
- Docker (for Postgres 16 and Redis 7)
- Node.js 22 (`engines` allows >= 20.11)

## Run the stack
```sh
cp .env.example .env.dev        # optional for local; fill in AWS/Razorpay to test those flows
docker compose up -d            # db, redis, api; the api applies migrations on start
docker compose logs -f api
```
Host ports default to API 9000, Postgres 55432, Redis 56379. Override with
`FS_API_PORT`, `FS_DB_PORT`, `FS_REDIS_PORT`.

To also run the HLS transcoder: `docker compose --profile ffmpeg up -d` (needs AWS vars).

To run the API outside Docker against the compose database:
```sh
DATABASE_URL=postgres://faithstream:faithstream@localhost:55432/faithstream_dev DB_SSL=disable \
REDIS_URL=redis://localhost:56379 PORT=9000 JWT_SECRET=dev npm run dev
```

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

## Tests
```sh
npm run test:db                                                    # create + migrate faithstream_test
TEST_DATABASE_URL=postgres://faithstream:faithstream@localhost:55432/faithstream_test npm test
```
Tests use Node's built-in runner (`node:test`) against a real, migrated
Postgres. They truncate tables, so `TEST_DATABASE_URL` must never point at a
real database (the helper refuses obvious production URLs).

CI (`.github/workflows/ci.yml`) runs on every pull request: syntax check,
migrations up/down/up on an empty database, tests, `npm audit` for
high/critical issues, a gitleaks secret scan, and both Docker image builds.
