#!/usr/bin/env bash
set -euo pipefail
umask 077
stamp=$(date +%Y%m%d%H%M%S)
release="/opt/gzywl-leads/releases/$stamp"
config=/etc/nginx/conf.d/gzywl.conf
snippet=/etc/nginx/snippets/gzywl-leads.conf
backup="/opt/gzywl-leads/nginx-before-$stamp.conf"
test -f "$config"
test -f /opt/gzywl-leads/release.tar.gz
mkdir -p "$release"
tar -xzf /opt/gzywl-leads/release.tar.gz -C "$release"
cd "$release"
# Use the official Python image and keep the old system Python untouched.
if ! docker image inspect python:3.12-slim >/dev/null 2>&1; then
    if ! timeout 120 docker pull python:3.12-slim; then
        timeout 180 docker pull docker.m.daocloud.io/library/python:3.12-slim
        docker tag docker.m.daocloud.io/library/python:3.12-slim python:3.12-slim
    fi
fi
docker build -t "gzywl-leads:$stamp" .
cp -a "$config" "$backup"
had_old=false
if docker inspect gzywl-leads >/dev/null 2>&1; then
    had_old=true
    docker stop gzywl-leads >/dev/null
    docker rename gzywl-leads "gzywl-leads-before-$stamp"
fi
if test -f /etc/gzywl-leads/runtime.env; then
    cp -a /etc/gzywl-leads/runtime.env "/etc/gzywl-leads/runtime.env.before-$stamp"
fi
mv /etc/gzywl-leads/runtime.env.next /etc/gzywl-leads/runtime.env
chmod 600 /etc/gzywl-leads/runtime.env
rollback() {
    docker rm -f gzywl-leads >/dev/null 2>&1 || true
    cp -a "$backup" "$config"
    nginx -t && systemctl reload nginx || true
    if test "$had_old" = true; then
        docker rename "gzywl-leads-before-$stamp" gzywl-leads
        docker start gzywl-leads >/dev/null
    fi
    echo LEADS_DEPLOY_ROLLED_BACK >&2
}
trap rollback ERR
docker run -d --name gzywl-leads --restart unless-stopped \
    --network host --read-only --cap-drop ALL --security-opt no-new-privileges \
    --memory 512m --cpus 1 --pids-limit 128 \
    --log-opt max-size=10m --log-opt max-file=3 \
    --tmpfs /tmp:rw,noexec,nosuid,size=64m \
    --env-file /etc/gzywl-leads/runtime.env \
    -v /var/lib/gzywl-leads:/data:Z "gzywl-leads:$stamp" >/dev/null
healthy=false
for attempt in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:8770/leads/health >/dev/null; then healthy=true; break; fi
    sleep 1
done
test "$healthy" = true
install -d -m 755 /etc/nginx/snippets
install -m 644 gzywl-leads.nginx.conf "$snippet"
# Insert the include once inside the existing HTTPS block without changing other routes.
python3 - "$config" <<'PY'
import sys
path = sys.argv[1]
with open(path) as handle:
    source = handle.read()
line = '    include /etc/nginx/snippets/gzywl-leads.conf;'
if line not in source:
    marker = '    include /etc/nginx/snippets/gzywl-api-routes.conf;'
    if source.count(marker) != 1:
        raise RuntimeError('Existing HTTPS route marker is ambiguous; configuration not modified')
    source = source.replace(marker, line + '\n\n' + marker, 1)
    with open(path, 'w') as handle:
        handle.write(source)
PY
nginx -t
systemctl reload nginx
curl -fsS https://gzywl.cn/leads/health
curl -fsS -o /dev/null https://gzywl.cn/
trap - ERR
printf '\nLEADS_DEPLOY_OK\nRELEASE=%s\n' "$stamp"
