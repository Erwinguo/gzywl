#!/usr/bin/env bash
set -euo pipefail
umask 077
config=/etc/nginx/snippets/gzywl-leads.conf
backup="/var/backups/gzywl-leads-proxy-$(date -u +%Y%m%d%H%M%S).conf"
test -f "$config"
grep -q 'proxy_pass http://127.0.0.1:8770;' "$config"
cp -a "$config" "$backup"
restore() { cp -a "$backup" "$config"; nginx -t && systemctl reload nginx; }
trap restore ERR
printf '%s' '@@LEADS_PROXY_BASE64@@' | base64 -d > "$config.next"
chmod 644 "$config.next"
mv "$config.next" "$config"
nginx -t
systemctl reload nginx
sleep 1
python3 - <<'PY'
from urllib.request import Request, build_opener, HTTPRedirectHandler, urlopen
from urllib.error import HTTPError
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None
client = build_opener(NoRedirect)
for path in ('/leads', '/leads/branches', '/leads/admin/', '/leads/client/'):
    try:
        client.open('https://www.gzywl.cn' + path, timeout=20)
        raise AssertionError('Expected canonical redirect')
    except HTTPError as response:
        assert response.code == 308
        expected = 'https://gzywl.cn' + ('/leads/' if path == '/leads' else path)
        assert response.headers['Location'] == expected
        print('CANONICAL_REDIRECT_OK ' + path)
with urlopen('https://gzywl.cn/leads/health', timeout=20) as response:
    assert response.status == 200
PY
trap - ERR
echo "LEADS_HOST_REPAIR_BACKUP=$backup"
