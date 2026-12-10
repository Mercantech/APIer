#!/bin/sh
set -eu

IFS= read -r reader_password < /run/dmr-bootstrap/dmr_reader.password
IFS= read -r import_password < /run/dmr-bootstrap/dmr.password
export reader_password import_password
psql -X --set ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv reader_password reader_password
\getenv import_password import_password
BEGIN;
SELECT 'CREATE ROLE dmr_reader' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dmr_reader') \gexec
ALTER ROLE dmr_reader LOGIN PASSWORD :'reader_password';
ALTER ROLE dmr PASSWORD :'import_password';
REVOKE TEMPORARY ON DATABASE motorregister FROM PUBLIC;
GRANT CONNECT ON DATABASE motorregister TO dmr_reader;
GRANT USAGE ON SCHEMA dmr TO dmr_reader;
GRANT SELECT ON dmr.dataset, dmr.active_dataset, dmr.kind, dmr.make, dmr.model, dmr.variant,
                dmr.kind_make, dmr.kind_model, dmr.kind_variant TO dmr_reader;
COMMIT;
SQL
unset reader_password import_password
for role in dmr dmr_reader; do
    install -m 0400 "/run/dmr-bootstrap/$role.password" "$PGDATA/$role.password.tmp"
    mv -f "$PGDATA/$role.password.tmp" "$PGDATA/$role.password"
done
