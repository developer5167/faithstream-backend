# Load testing

## How to run (staging)

Never against production: the seed script refuses `APP_ENV=production`, and
the test creates load-test users and plays.

```sh
# 1. Seed the staging database (with staging's DATABASE_URL, REDIS_URL, JWT_SECRET)
APP_ENV=staging node scripts/loadtest-seed.js --yes
# 2. Run (k6: https://k6.io/docs/get-started/installation/)
k6 run -e BASE_URL=https://api-staging.faithstream.sotersystems.in -e VUS=200 loadtest/listen.js
# 3. Remove the load-test data
APP_ENV=staging node scripts/loadtest-seed.js --yes --clean
```

`loadtest/listen.js` plays a signed-in listener: open the app (bootstrap,
home), search, start a song, log the play, with 1–3 s pauses. It fails
(non-zero exit) when a target is missed:

| Request | p95 target |
|---|---|
| bootstrap, stream URL | 300 ms |
| home, search | 500 ms |
| play log | 200 ms |
| errors | under 1% |

Rate limits are per IP (200 requests/min for most routes), so one machine
running many virtual users will see 429s on staging. Run from several
machines, or raise the limits on staging for the test.

## Results (local, 2026-11-30)

Local Docker stack on a laptop (API, worker, Postgres 16, Redis), seeded with
200 artists, 4,000 songs, 500 listeners and 1,000,000 plays. Each simulated
user has its own IP and pauses 0.5–1.5 s between requests. Laptop numbers
show bottlenecks, not production capacity.

| | Before | After |
|---|---|---|
| 200 users: bootstrap p95 | 10,762 ms, 6% errors (pool timeouts) | 31 ms, no errors |
| 200 users: search p95 | 1,619 ms | 16 ms |
| 200 users: song page p95 | 360 ms | 17 ms |
| 800 users: throughput | 530 req/s, bootstrap p95 8.8 s | 724 req/s, no errors |
| 800 users: p95 (all but bootstrap) | up to 6.8 s | 8–11 ms |
| 800 users: bootstrap p95 | 8,812 ms | 585 ms |

What was wrong (fixed in migration 009 and the queries):
- Play counts were computed by aggregating the whole `streams` table on
  every song page, search, artist page and app start, with no index on
  `streams` at all. Now `songs.play_count` is kept by the play recorder
  and the lookups are indexed.
- Artist totals joined albums, songs and plays together, which multiplied
  plays by the number of albums (wrong numbers as well as slow).
- The home feed was cached per user, so every user's first visit re-ran
  the shared sections (including the 30-day trending aggregation). The
  shared part is now cached once for everyone.
- Monthly payout and stats queries filtered with `to_char(played_at)`,
  which can't use an index; they now use a date range.

Connection pool: `DB_POOL_MAX` (default 10) per process. Keep
instances × processes × `DB_POOL_MAX` under the database's connection limit
(Supabase: see the pooler settings for your plan).
