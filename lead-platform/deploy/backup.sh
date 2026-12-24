#!/usr/bin/env bash
set -euo pipefail
umask 077
stamp=$(date +%Y%m%d%H%M%S)
target=/var/backups/gzywl-leads
snapshot="backup-$stamp.sqlite3"
install -d -m 700 "$target"
trap 'rm -f "/var/lib/gzywl-leads/$snapshot"' EXIT
# SQLite online backup is consistent even when WAL is in use.
docker exec -i gzywl-leads python - "$snapshot" <<'PY'
import sqlite3,sys
from contextlib import closing
with closing(sqlite3.connect('/data/leads.sqlite3')) as source:
    with closing(sqlite3.connect('/data/' + sys.argv[1])) as destination:
        source.backup(destination)
PY
tar -czf "$target/$stamp.tar.gz" -C /var/lib/gzywl-leads "$snapshot" media
chmod 600 "$target/$stamp.tar.gz"
printf 'BACKUP_OK %s\n' "$stamp"
