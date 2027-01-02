#!/bin/sh
# Runs once in the separate PostgreSQL image. Keep secrets out of arguments.
set -eu
test "${#WORKER_PASSWORD}" -ge 32
test "$WORKER_PASSWORD" != "$POSTGRES_PASSWORD"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv secret WORKER_PASSWORD
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON DATABASE mi_fixture FROM PUBLIC;
CREATE ROLE mi_runner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD :'secret';
GRANT CONNECT ON DATABASE mi_fixture TO mi_runner;
SQL
