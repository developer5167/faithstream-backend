# Staging

A full copy of FaithStream for testing releases before they reach users:
same code and settings style as production, its own data, test payments.

| Part | Production | Staging |
|---|---|---|
| API | `https://api.faithstream.sotersystems.in` | `https://api-staging.faithstream.sotersystems.in` |
| Admin hub | `https://faithstream.admin.sotersystems.in` | `https://faithstream-staging.admin.sotersystems.in` |
| Advertiser portal | `https://faithstream.ads.sotersystems.in` | `https://faithstream-staging.ads.sotersystems.in` |
| App | store build, `config/prod.json` | tester build, `config/staging.json` (shows a STAGING banner) |
| Database | Supabase project (prod) | separate Supabase project |
| Redis | Upstash database (prod) | separate Upstash database |
| S3 | `live/`, `backups/production/` | separate bucket, or `staging/`, `backups/staging/` in the same one |
| Razorpay | live keys | test keys only (live keys are refused at startup) |
| Push | Firebase project, topics `android_app_update`… | same Firebase project, topics `staging_android_app_update`… |

What keeps staging from touching production is `APP_ENV=staging`
(`src/config/appEnv.js`): push broadcasts go to `staging_*` topics, files go
under `staging/`, backups under `backups/staging/`, and startup fails on a
live Razorpay key. Everything else is kept apart by giving staging its own
database, Redis and keys. **Never point staging at production's database or
Redis**: the staging worker would take production's jobs and plays.

## One-time setup

1. **Database.** Create a second Supabase project. From it, copy the session
   pooler connection string (`DATABASE_URL`) and download its CA
   certificate (`DB_SSL_CA`, see docs/DEVELOPMENT.md, Database TLS).
2. **Redis.** Create a second Upstash database; copy its `rediss://` URL.
3. **S3.** Preferably a second bucket (same CORS rules as production:
   `POST` from the staging web origins). An IAM user that can only reach it.
4. **Razorpay test mode.** In the Razorpay dashboard switch to Test mode,
   generate API keys, and add a webhook to
   `https://api-staging.faithstream.sotersystems.in/api/v1/subscriptions/webhook`
   with events `payment.captured` and `payment_link.paid`. Its secret is
   `RAZORPAY_WEBHOOK_SECRET`. RazorpayX test keys for payouts, if you test them.
5. **Render.** Create an environment group `faithstream-staging` from
   `.env.staging.example` (fill every empty value; generate new
   `JWT_SECRET` and `BANK_DETAILS_KEY`, never reuse production's). Upload the
   Firebase service account as a secret file. Then:
   - Web service `faithstream-api-staging`: this repo, branch to test,
     start command `npm start`, health check path `/api/health/ready`,
     custom domain `api-staging.faithstream.sotersystems.in`.
   - Background worker `faithstream-worker-staging`: same repo and branch,
     `npm run worker`. (To save cost: skip it and set
     `RUN_WORKER_IN_API=true` on the API.)
   - Transcoder, only if you test HLS: `Dockerfile.ffmpeg`.
6. **DNS.** CNAME `api-staging.faithstream`, `faithstream-staging.admin` and
   `faithstream-staging.ads` (under `sotersystems.in`) to the services above.
7. **Schema.** With the staging `DATABASE_URL` in your shell (never
   production's):
   ```sh
   DATABASE_URL='<staging url>' npm run migrate -- up
   ```
   A new database needs no `--fake` step.
8. **First admin.** `DATABASE_URL='<staging url>' npm run createadmin`. Always
   pass the URL: the script also reads `.env`, which may hold production's.
9. **Web apps.** Deploy each site a second time, built with
   `VITE_API_URL=https://api-staging.faithstream.sotersystems.in`, on the
   staging domains.

Check: `https://api-staging.faithstream.sotersystems.in/api/health` returns
`"status": "healthy"` (database, Redis and the worker all up).

## Releasing through staging

1. Deploy the release branch to the staging services (Render: switch the
   branch, or auto-deploy a `staging` branch).
2. Migrations: `DATABASE_URL='<staging url>' npm run migrate -- up`. A
   migration that fails or is slow here would fail or be slow in production.
3. Testers install the staging app:
   `flutter build apk --release --dart-define-from-file=config/staging.json`.
   It replaces the store app on that phone (same app id).
4. Test the release: sign-up/OTP, playback (counted plays reach
   `/api/health` backlog 0), a test-card subscription (Razorpay test card
   `4111 1111 1111 1111`), uploads, admin approval, an ad.
5. Promote the same commit to production, run its migrations, watch
   `/api/health`.

## Staging data

Test data only. Never copy the production database into staging: it holds
users' personal and (encrypted) bank details, and staging is less guarded.
To reset staging, drop and recreate its schema, then run the migrations.
