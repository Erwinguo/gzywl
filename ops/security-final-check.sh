#!/usr/bin/env bash
set -euo pipefail
printf 'INSTALLED_FIXED_VERSIONS\n'
rpm -q nginx polkit polkit-libs
nginx -v 2>&1
docker exec tangdou-web nginx -v 2>&1
for binary in /usr/local/bin/node /opt/node22/bin/node /opt/node-v22.23.1-linux-x64/bin/node; do "$binary" -p 'process.version'; done
printf 'RUNNING_EXECUTABLES\n'
python3 - <<'PY'
from pathlib import Path
import os
for p in Path('/proc').iterdir():
    if not p.name.isdigit():continue
    try:
        target=os.readlink(str(p/'exe'))
        if target.endswith('/node') or target.endswith('/node (deleted)'):
            assert target == '/opt/node-v22.24.0-linux-x64/bin/node',target
            print(target)
    except OSError:pass
PY
pid=$(cat /run/nginx.pid)
readlink -f "/proc/$pid/exe"
nginx -t
printf 'SERVICE_HEALTH\n'
systemctl is-active nginx tangdou-api.service gpu-edge-gateway.service
docker ps --format '{{.Names}} {{.Status}}'
pm2 jlist | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{for(const p of JSON.parse(s))console.log(JSON.stringify({name:p.name,status:p.pm2_env.status,node:p.pm2_env.node_version}))})"
printf 'TLS_AND_PUBLIC_ROUTES\n'
for host in gzywl.cn www.gzywl.cn; do
 for path in / /admin.html /leads/health /leads/branches /tangdou/; do
  curl -fsS --max-time 20 -o /dev/null -w "$host$path=%{http_code}\n" "https://$host$path"
 done
done
curl -fsS --max-time 20 -o /dev/null -w 'TANGDOU_API_HEALTH=%{http_code}\n' http://127.0.0.1:8787/health
curl -sS --max-time 20 -o /dev/null -w 'GPU_GATEWAY_HTTPS=%{http_code}\n' https://gpu.gzywl.cn/
printf 'PKEXEC_PACKAGE_VERIFICATION\n'
rpm -V polkit polkit-libs
stat -c '%a %U:%G %n' /usr/bin/pkexec
printf 'TANGDOU_DEPENDENCY_LAYOUT\n'
test ! -d /var/www/tangdou/current/server/node_modules/.bin || echo SERVER_DEPENDENCIES_PRESENT
printf 'OBSOLETE_CONTAINER_REFERENCES\n'
docker ps -a --format '{{.Names}} {{.Status}} {{.Image}}'
