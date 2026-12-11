#!/bin/bash
# Runs once, when the data volume is first created (official postgres image behaviour).
# Creates the separate database used by automated tests so tests never touch dev data.
# If the volume already exists, create the test database yourself or let Prisma create it on first `migrate`.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
  SELECT 'CREATE DATABASE "${POSTGRES_TEST_DB}"'
  WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${POSTGRES_TEST_DB}')
  \gexec
EOSQL
