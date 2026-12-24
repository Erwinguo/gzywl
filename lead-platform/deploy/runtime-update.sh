#!/usr/bin/env bash
# Update only the lead container; preserve current proxy, certificates, env and Docker runtime.
set -euo pipefail
umask 077
stamp=$(date +%Y%m%d%H%M%S)
release="/opt/gzywl-leads/releases/$stamp-direct"
backup="/var/backups/gzywl-leads/direct-$stamp"
install -d -m 700 "$backup" "$release"
docker inspect gzywl-leads > "$backup/container.json"
python3 - "$backup/container.json" <<'PY'
import json,sys
old=json.load(open(sys.argv[1]))[0]
h=old['HostConfig']
assert old['State']['Running'] and h['NetworkMode']=='host'
assert h['ReadonlyRootfs'] and h['RestartPolicy']['Name']=='unless-stopped'
assert h['Memory']==536870912 and h['NanoCpus']==1000000000 and h['PidsLimit']==128
assert old['Config']['WorkingDir']=='/app'
assert any(m['Destination']=='/data' and m['Source']=='/var/lib/gzywl-leads' for m in old['Mounts'])
PY
# Recheck the previously reviewed live source immediately before the update.
docker exec -i gzywl-leads python - <<'PY' > "$backup/source.json"
import json,pathlib,hashlib
root=pathlib.Path('/app')
print(json.dumps({str(p.relative_to(root)):hashlib.sha256(p.read_bytes()).hexdigest() for folder in ('backend','web') for p in (root/folder).rglob('*') if p.is_file() and '__pycache__' not in p.parts and p.suffix!='.pyc'}))
PY
python3 - "$backup/source.json" /opt/gzywl-leads/direct-baseline.json <<'PY'
import json,sys
assert json.load(open(sys.argv[1]))==json.load(open(sys.argv[2])), 'Live source changed after review'
PY
# Online SQLite backup; no website files, credentials or proxy configuration are written.
snapshot="direct-backup-$stamp.sqlite3"
docker exec -i gzywl-leads python - "$snapshot" <<'PY'
import sqlite3,sys
with sqlite3.connect('/data/leads.sqlite3') as source:
    with sqlite3.connect('/data/'+sys.argv[1]) as destination:
        source.backup(destination)
PY
tar -czf "$backup/data.tar.gz" -C /var/lib/gzywl-leads "$snapshot" media
# This temporary backup file is private and can be retained alongside the consistent archive.
tar -xzf /opt/gzywl-leads/direct-release.tar.gz -C "$release"
old_image=$(docker inspect gzywl-leads --format '{{.Image}}')
docker tag "$old_image" "gzywl-leads:$stamp-base"
printf 'FROM %s\nCOPY backend /app/backend\nCOPY web /app/web\n' "gzywl-leads:$stamp-base" > "$release/Dockerfile"
docker build --network=none --pull=false -t "gzywl-leads:$stamp-direct" "$release" > "$backup/build.log" 2>&1
previous="gzywl-leads-before-$stamp-direct"
rollback() {
    trap - ERR
    docker rm -f gzywl-leads >/dev/null 2>&1 || true
    docker rename "$previous" gzywl-leads
    docker start gzywl-leads >/dev/null
    echo DIRECT_RELEASE_ROLLED_BACK >&2
}
docker stop gzywl-leads >/dev/null
docker rename gzywl-leads "$previous"
trap rollback ERR
docker run -d --name gzywl-leads --restart unless-stopped \
    --network host --read-only --cap-drop ALL --security-opt no-new-privileges \
    --memory 512m --cpus 1 --pids-limit 128 \
    --log-opt max-size=10m --log-opt max-file=3 \
    --tmpfs /tmp:rw,noexec,nosuid,size=64m \
    --env-file /etc/gzywl-leads/runtime.env \
    -v /var/lib/gzywl-leads:/data:Z "gzywl-leads:$stamp-direct" > "$backup/new-container-id"
healthy=false
for attempt in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:8770/leads/health >/dev/null; then healthy=true; break; fi
    sleep 1
done
test "$healthy" = true
docker exec -i gzywl-leads python - <<'PY'
import sqlite3
with sqlite3.connect('/data/leads.sqlite3') as db:
    assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
    assert db.execute("SELECT 1 FROM sqlite_master WHERE name='tenant_pages'").fetchone()
print('DATABASE_INTEGRITY_OK')
PY
curl -fsS https://gzywl.cn/leads/health
curl -fsS -o /dev/null https://gzywl.cn/leads/admin/
curl -fsS -o /dev/null https://gzywl.cn/
curl -fsS -o /dev/null https://www.gzywl.cn/
trap - ERR
printf '\nDIRECT_RUNTIME_DEPLOY_OK RELEASE=%s BACKUP=%s\n' "$stamp-direct" "$backup"
