#!/bin/sh
# Runs once, when the db volume is first created: adds the test database and
# enables pgvector in both databases.
set -e
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "CREATE DATABASE postula_test OWNER $POSTGRES_USER"
for db in "$POSTGRES_DB" postula_test; do
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$db" -c "CREATE EXTENSION IF NOT EXISTS vector"
done
