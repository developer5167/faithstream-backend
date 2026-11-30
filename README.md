# FaithStream Backend

REST API for the FaithStream music platform: the Flutter app, admin hub,
advertiser portal and marketing site all talk to it.

```sh
docker compose up -d      # Postgres + Redis + API on :9000 + worker, migrations applied
curl localhost:9000/api/health
```

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the system fits together
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md): local setup, migrations, tests
- [docs/RUNBOOKS.md](docs/RUNBOOKS.md): incidents, restores, rotating secrets
- [docs/STAGING.md](docs/STAGING.md): the staging environment
- [docs/LOADTEST.md](docs/LOADTEST.md): load tests and results
- [SECURITY.md](SECURITY.md): reporting issues and security rules for contributors
- [docs/archive/](docs/archive/): older implementation notes, kept for reference
