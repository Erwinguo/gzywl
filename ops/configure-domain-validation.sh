#!/usr/bin/env bash
set -euo pipefail
config=/etc/nginx/conf.d/gzywl.conf
backup=/var/backups/gzywl-domain-validation-$(date -u +%Y%m%d%H%M%S)
install -d -m 700 "$backup"
cp -a "$config" "$backup/gzywl.conf"
install -d -m 755 /var/www/domain-verification/.well-known/pki-validation
file=/var/www/domain-verification/.well-known/pki-validation/fileauth.txt
if test -f "$file"; then cp -a "$file" "$backup/fileauth.txt"; fi
printf '%s' '20261221072321s7o97bwkzfrtsg3r1qku4u7tj7ttr54' > "$file"
chmod 644 "$file"
python3 - <<'PY'
from pathlib import Path
p=Path('/etc/nginx/conf.d/gzywl.conf')
s=p.read_text()
marker='    server_name gzywl.cn www.gzywl.cn;'
block='''
    # Public CA validation endpoint; all validation IPs may access this file.
    location = /.well-known/pki-validation/fileauth.txt {
        root /var/www/domain-verification;
        default_type text/plain;
        add_header Cache-Control "no-store" always;
        try_files $uri =404;
    }
'''
assert s.count(marker)==2, 'Expected HTTP and HTTPS domain blocks'
if 'location = /.well-known/pki-validation/fileauth.txt' not in s:
    p.write_text(s.replace(marker,marker+'\n'+block))
PY
if ! nginx -t; then cp -a "$backup/gzywl.conf" "$config"; exit 1; fi
systemctl reload nginx
sleep 1
for scheme in http https; do
 for host in gzywl.cn www.gzywl.cn; do
  result=$(curl --noproxy '*' --fail --silent --show-error --resolve "$host:80:127.0.0.1" --resolve "$host:443:127.0.0.1" "$scheme://$host/.well-known/pki-validation/fileauth.txt")
  test "$result" = '20261221072321s7o97bwkzfrtsg3r1qku4u7tj7ttr54'
  printf 'VERIFIED %s://%s/.well-known/pki-validation/fileauth.txt\n' "$scheme" "$host"
 done
done
printf 'BACKUP=%s\n' "$backup"