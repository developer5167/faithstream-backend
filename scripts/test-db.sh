#!/bin/sh
# Creates (or resets) the test database inside the docker compose Postgres
# and migrates it. Usage: npm run test:db
set -e
docker compose --env-file /dev/null up -d db redis >/dev/null
docker compose --env-file /dev/null exec -T db sh -c 'until pg_isready -U faithstream >/dev/null; do sleep 1; done'
docker compose --env-file /dev/null exec -T db psql -U faithstream -d postgres -qc 'DROP DATABASE IF EXISTS faithstream_test' -c 'CREATE DATABASE faithstream_test'
DATABASE_URL=postgres://faithstream:faithstream@localhost:${FS_DB_PORT:-55432}/faithstream_test DB_SSL=disable npm run -s migrate -- up >/dev/null
echo "Test database ready: postgres://faithstream:faithstream@localhost:${FS_DB_PORT:-55432}/faithstream_test"
docker compose --env-file /dev/null exec -T redis redis-cli -n 15 FLUSHDB >/dev/null
echo "Test Redis ready: redis://localhost:${FS_REDIS_PORT:-56379}/15 (flushed)"
