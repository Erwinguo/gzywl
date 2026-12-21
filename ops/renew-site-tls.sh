#!/usr/bin/env bash
# Renew the website/leads TLS certificate without replacing existing proxy routes.
set -euo pipefail
umask 077
config=/etc/nginx/conf.d/gzywl.conf
cert=/etc/nginx/ssl/gzywl.cn/fullchain.pem
key=/etc/nginx/ssl/gzywl.cn/privkey.pem
acme=/root/.acme.sh/acme.sh
test -x "$acme"
stamp=$(date -u +%Y%m%d%H%M%S)
backup="/var/backups/gzywl-tls-$stamp"
install -d -m 700 "$backup"
cp -a "$config" "$backup/gzywl.conf"
cp -a "$cert" "$backup/fullchain.pem"
cp -a "$key" "$backup/privkey.pem"
rollback() {
    cp -a "$backup/gzywl.conf" "$config"
    cp -a "$backup/fullchain.pem" "$cert"
    cp -a "$backup/privkey.pem" "$key"
    nginx -t && systemctl reload nginx
    echo TLS_REPAIR_ROLLED_BACK >&2
}
trap rollback ERR
install -d -m 755 /var/www/acme/.well-known/acme-challenge
python3 - <<'PY'
from pathlib import Path
p = Path('/etc/nginx/conf.d/gzywl.conf')
s = p.read_text()
old = '''server {
    listen 80;
    server_name gzywl.cn www.gzywl.cn;
    return 301 https://$host$request_uri;
}'''
new = '''server {
    listen 80;
    server_name gzywl.cn www.gzywl.cn;
    location ^~ /.well-known/acme-challenge/ {
        root /var/www/acme;
        default_type text/plain;
        try_files $uri =404;
    }
    location / {
        return 301 https://$host$request_uri;
    }
}'''
if old in s:
    assert s.count(old) == 1
    p.write_text(s.replace(old, new))
elif new not in s:
    raise RuntimeError('Unexpected HTTP configuration; inspect before changing')
PY
nginx -t
systemctl reload nginx
challenge="renewal-check-$stamp"
printf '%s' "$challenge" > "/var/www/acme/.well-known/acme-challenge/$challenge"
chmod 644 "/var/www/acme/.well-known/acme-challenge/$challenge"
for host in gzywl.cn www.gzywl.cn; do
    result=''
    for attempt in $(seq 1 10); do
        result=$(curl --fail --silent --show-error --max-time 20 "http://$host/.well-known/acme-challenge/$challenge" || true)
        if [ "$result" = "$challenge" ]; then break; fi
        sleep 1
    done
    test "$result" = "$challenge"
done
rm -f "/var/www/acme/.well-known/acme-challenge/$challenge"
if openssl x509 -in "$cert" -checkend 2592000 -noout >/dev/null 2>&1 && test -f /root/.acme.sh/gzywl.cn_ecc/gzywl.cn.conf; then
    echo SITE_CERTIFICATE_ALREADY_VALID
else
    if ! "$acme" --issue --server letsencrypt --keylength ec-256 -d gzywl.cn -d www.gzywl.cn -w /var/www/acme > "$backup/issue.log" 2>&1; then
        tail -n 12 "$backup/issue.log"
        false
    fi
    echo SITE_CERTIFICATE_ISSUED
fi
"$acme" --install-cert --ecc -d gzywl.cn --key-file "$key" --fullchain-file "$cert" --reloadcmd 'nginx -t && systemctl reload nginx' > "$backup/install.log" 2>&1
chmod 600 "$key"
chmod 644 "$cert"
openssl x509 -in "$cert" -noout -subject -issuer -dates -ext subjectAltName
openssl x509 -in "$cert" -checkend 2592000 -noout
for host in gzywl.cn www.gzywl.cn; do
    curl --fail --silent --show-error --max-time 20 "https://$host/leads/health"
    printf '\nTLS_AND_LEADS_OK=%s\n' "$host"
done
crontab -l | grep -q 'acme.sh.*--cron'
systemctl is-active --quiet crond
grep -q "Le_RealFullChainPath='/etc/nginx/ssl/gzywl.cn/fullchain.pem'" /root/.acme.sh/gzywl.cn_ecc/gzywl.cn.conf
grep -q '^Le_ReloadCmd=' /root/.acme.sh/gzywl.cn_ecc/gzywl.cn.conf
echo CERTIFICATE_AUTO_RENEW_AND_RELOAD_CONFIGURED
echo "TLS_REPAIR_BACKUP=$backup"
trap - ERR
