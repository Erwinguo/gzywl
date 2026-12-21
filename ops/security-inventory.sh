#!/usr/bin/env bash
set -u
printf 'OS_RELEASE\n'
cat /etc/os-release
printf 'RPM_PACKAGES\n'
rpm -q nginx nginx-core nginx-mod-http-perl polkit polkit-libs nodejs brotli 2>/dev/null || true
printf 'ACTIVE_NGINX\n'
pid=$(cat /run/nginx.pid)
readlink -f "/proc/$pid/exe"
nginx -v 2>&1
nginx -V 2>&1
printf 'HTTP2_LISTENERS\n'
nginx -T 2>/dev/null | grep -E 'listen.*http2|http2[[:space:]]+on' || true
printf 'INSTALLED_SERVER_BINARIES\n'
for file in /usr/sbin/nginx /usr/local/nginx/sbin/nginx /www/server/nginx/sbin/nginx; do
 if test -x "$file"; then printf '%s: ' "$file"; "$file" -v 2>&1; rpm -qf "$file" 2>/dev/null || true; fi
done
for file in /usr/bin/node /usr/local/bin/node /root/.nvm/versions/node/*/bin/node /www/server/nodejs/*/bin/node; do
 if test -x "$file"; then printf '%s: ' "$file"; "$file" -p 'JSON.stringify({node:process.version,brotli:process.versions.brotli})'; rpm -qf "$file" 2>/dev/null || true; fi
done
printf 'RUNNING_NODE_EXECUTABLES\n'
for pid in $(pgrep -x node); do readlink -f "/proc/$pid/exe"; done | sort -u
printf 'PM2_SERVICES\n'
pm2 jlist | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{for(const p of JSON.parse(s))console.log(JSON.stringify({name:p.name,status:p.pm2_env.status,interpreter:p.pm2_env.exec_interpreter,node:p.pm2_env.node_version,script:p.pm2_env.pm_exec_path}))})"
printf 'PKEXEC_METADATA\n'
if test -f /usr/bin/pkexec; then stat -c '%a %U:%G %n' /usr/bin/pkexec; rpm -qf /usr/bin/pkexec; fi
rpm -q --changelog polkit 2>/dev/null | grep -m 2 -B2 -A2 'CVE-2021-4034' || true
printf 'PACKAGE_REPO_FILES\n'
ls /etc/yum.repos.d/
printf 'CONTAINERS\n'
docker ps --format '{{.Names}} {{.Image}}'
printf 'DISK_SPACE\n'
df -h / /var
