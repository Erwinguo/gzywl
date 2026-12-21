#!/usr/bin/env bash
set -euo pipefail
umask 077
stage=/var/lib/gzywl-security-repair
backup=$(cat "$stage/backup-path")
test -d "$backup"
target=/opt/node-v22.24.0-linux-x64
test "$($target/bin/node --version)" = v22.24.0
if [ "$(readlink -f /usr/local/bin/node)" = "$target/bin/node" ] && [ "$(readlink -f /opt/node22/bin/node)" = "$target/bin/node" ]; then
 echo NODE_RUNTIME_ALREADY_UPDATED
 exit 0
fi
tar -czf "$backup/node-runtime-links-and-executables.tgz" /usr/local/bin/node /usr/local/bin/npm /usr/local/bin/npx /opt/node22 /opt/node-v22.23.1-linux-x64/bin/node 2>/dev/null
cp -a /root/.pm2/dump.pm2 "$backup/pm2-dump.pm2"
rollback() {
    tar -xzf "$backup/node-runtime-links-and-executables.tgz" -C /
    pm2 update > "$backup/pm2-rollback.log" 2>&1 || true
    systemctl restart tangdou-api.service || true
    echo NODE_SECURITY_UPDATE_ROLLED_BACK >&2
}
trap rollback ERR
ln -sfn "$target" /opt/node22
ln -sfn /opt/node22/bin/node /usr/local/bin/node
ln -sfn /opt/node22/bin/npm /usr/local/bin/npm
ln -sfn /opt/node22/bin/npx /usr/local/bin/npx
# Keep the legacy absolute path compatible, but remove the vulnerable executable.
ln -sfn /opt/node22/bin/node /opt/node-v22.23.1-linux-x64/bin/node
node --version
npm --version
pm2 update > "$backup/pm2-update.log" 2>&1
pm2 save --force > "$backup/pm2-save.log" 2>&1
systemctl restart tangdou-api.service
sleep 2
systemctl is-active --quiet tangdou-api.service
healthy=false
for attempt in $(seq 1 20); do
 if curl -fsS http://127.0.0.1:3000/api/admin/session >/dev/null; then healthy=true; break; fi
 sleep 1
done
test "$healthy" = true
for pid in $(pgrep -x node); do
    path=$(readlink -f "/proc/$pid/exe")
    test "$path" = "$target/bin/node"
done
pm2 jlist | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{for(const p of JSON.parse(s))console.log(JSON.stringify({name:p.name,status:p.pm2_env.status,node:p.pm2_env.node_version}))})"
curl -fsS --max-time 20 https://gzywl.cn/leads/health
echo NODE_RUNTIME_SECURITY_UPGRADE_VERIFIED
trap - ERR
