#!/bin/sh
set -eu

if [ "${1:-}" != postgres ]; then
    exec /usr/local/bin/docker-entrypoint.sh "$@"
fi

umask 077
bootstrap=/run/dmr-bootstrap
install -d -m 0700 -o postgres -g postgres "$bootstrap"

prepare_password() {
    role=$1
    file="$bootstrap/$role.password"
    if [ -f "$PGDATA/$role.password" ]; then
        cp "$PGDATA/$role.password" "$file"
    elif [ "$role" = dmr ] && [ -n "${DMR_POSTGRES_PASSWORD:-}" ]; then
        if [ "$(printf '%s' "$DMR_POSTGRES_PASSWORD" | tr -d '\r\n')" != "$DMR_POSTGRES_PASSWORD" ]; then
            echo 'DMR_POSTGRES_PASSWORD must fit on one pgpass line.' >&2
            exit 1
        fi
        printf '%s\n' "$DMR_POSTGRES_PASSWORD" > "$file"
    else
        od -An -N32 -tx1 /dev/urandom | tr -d ' \n' > "$file"
        printf '\n' >> "$file"
    fi
    chown postgres:postgres "$file"
    chmod 0400 "$file"
}

write_passfile() {
    role=$1
    directory=$2
    install -d -m 0755 "$directory"
    temp=$(mktemp "$directory/pgpass.XXXXXX")
    printf '%s:5432:motorregister:%s:' "${DMR_DB_HOST:-opgaver-dmr-db}" "$role" > "$temp"
    sed 's/[\\:]/\\&/g' "$bootstrap/$role.password" >> "$temp"
    # The .NET app and import worker run as UID 1654 in separate containers.
    chown 1654:1654 "$temp"
    chmod 0400 "$temp"
    mv -f "$temp" "$directory/pgpass"
}

prepare_password dmr
prepare_password dmr_reader
unset DMR_POSTGRES_PASSWORD
export POSTGRES_PASSWORD_FILE="$bootstrap/dmr.password"

# An existing DMR volume may predate the reader role. Reconcile only missing
# bootstrap state through a private local socket before accepting TCP clients.
if [ -s "$PGDATA/PG_VERSION" ] && { [ ! -f "$PGDATA/dmr.password" ] || [ ! -f "$PGDATA/dmr_reader.password" ]; }; then
    printf 'local all dmr trust\n' > "$bootstrap/pg_hba.conf"
    chown postgres:postgres "$bootstrap/pg_hba.conf"
    gosu postgres pg_ctl -D "$PGDATA" -o "-c listen_addresses='' -c unix_socket_directories=$bootstrap -c hba_file=$bootstrap/pg_hba.conf" -w start
    trap 'gosu postgres pg_ctl -D "$PGDATA" -m fast -w stop' EXIT
    PGHOST="$bootstrap" gosu postgres psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /docker-entrypoint-initdb.d/10-dmr.sql
    PGHOST="$bootstrap" gosu postgres /docker-entrypoint-initdb.d/20-reader.sh
    gosu postgres pg_ctl -D "$PGDATA" -m fast -w stop
    trap - EXIT
fi

write_passfile dmr /run/dmr-import
write_passfile dmr_reader /run/dmr-reader
exec /usr/local/bin/docker-entrypoint.sh "$@"
