#!/usr/bin/env bash
set -euo pipefail
umask 077
stage=$1
[[ "$stage" =~ ^/var/lib/gzywl-tls-upload-[0-9]+$ ]]
config=/etc/nginx/conf.d/gzywl.conf
backup=/var/backups/gzywl-supplied-tls-$(date -u +%Y%m%d%H%M%S)
destination=/etc/nginx/ssl/gzywl.cn-supplied-20261221
install -d -m 700 "$backup"
cp -a "$config" "$backup/gzywl.conf"
cp -a /etc/nginx/ssl/gzywl.cn "$backup/previous-certificates"
if test -d "$destination"; then cp -a "$destination" "$backup/previous-supplied-certificates"; fi
rollback() {
 cp -a "$backup/gzywl.conf" "$config"
 if test -d "$backup/previous-supplied-certificates"; then
  cp -a "$backup/previous-supplied-certificates/." "$destination/"
 fi
 nginx -t && systemctl reload nginx
 echo TLS_INSTALL_ROLLED_BACK >&2
}
trap rollback ERR
openssl x509 -in "$stage/fullchain.pem" -checkend 86400 -noout
for host in gzywl.cn www.gzywl.cn; do openssl x509 -in "$stage/fullchain.pem" -checkhost "$host" -noout; done
certpub=$(openssl x509 -in "$stage/fullchain.pem" -pubkey -noout | openssl pkey -pubin -outform DER | sha256sum)
keypub=$(openssl pkey -in "$stage/privkey.pem" -pubout -outform DER | sha256sum)
test "$certpub" = "$keypub"
install -d -m 700 "$destination"
install -m 644 "$stage/fullchain.pem" "$destination/fullchain.pem"
install -m 600 "$stage/privkey.pem" "$destination/privkey.pem"
python3 - <<'PY'
from pathlib import Path
p=Path('/etc/nginx/conf.d/gzywl.conf')
s=p.read_text()
for name in ['fullchain.pem','privkey.pem']:
 old='/etc/nginx/ssl/gzywl.cn/'+name
 new='/etc/nginx/ssl/gzywl.cn-supplied-20261221/'+name
 assert s.count(old)+s.count(new)==1, 'Unexpected TLS configuration'
 s=s.replace(old,new)
p.write_text(s)
PY
nginx -t
systemctl reload nginx
sleep 2
for host in gzywl.cn www.gzywl.cn; do
 expected=$(openssl x509 -in "$destination/fullchain.pem" -noout -fingerprint -sha256)
 actual=$(openssl s_client -connect 127.0.0.1:443 -servername "$host" </dev/null 2>/dev/null | openssl x509 -noout -fingerprint -sha256)
 test "$expected" = "$actual"
 curl --noproxy '*' --fail --silent --show-error --resolve "$host:443:127.0.0.1" "https://$host/" -o /dev/null
 printf 'LOCAL_TLS_VERIFIED=%s\n' "$host"
done
openssl x509 -in "$destination/fullchain.pem" -noout -subject -issuer -dates -fingerprint -sha256
systemctl is-active nginx
rm -f -- "$stage/fullchain.pem" "$stage/privkey.pem"
rmdir -- "$stage"
trap - ERR
printf 'TLS_BACKUP=%s\n' "$backup"