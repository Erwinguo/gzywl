#!/usr/bin/env bash
set -euo pipefail
umask 077
stage=/var/lib/gzywl-security-repair
if [ "$(rpm -q --qf '%{VERSION}-%{RELEASE}' polkit)" = '0.115-15.el8_10.3' ] && nginx -v 2>&1 | grep -q 'nginx/1.30.9'; then
 echo POLKIT_AND_HOST_NGINX_ALREADY_UPDATED
 exit 0
fi
backup="/var/backups/gzywl-security-$(date -u +%Y%m%d%H%M%S)"
install -d -m 700 "$backup"
printf '%s' "$backup" > "$stage/backup-path"
tar -czf "$backup/nginx-config-and-binary.tgz" /etc/nginx /usr/sbin/nginx 2>/dev/null
rpm -q nginx polkit polkit-libs > "$backup/previous-packages.txt"
stat -c '%a' /usr/bin/pkexec > "$backup/pkexec-previous-mode"
# Disable the vulnerable privilege helper while installing the signed vendor fix.
chmod u-s /usr/bin/pkexec
keyfingerprint=$(gpg --show-keys --with-colons "$stage/almalinux-signing-key" 2>/dev/null | awk -F: '$1=="fpr"{print $10}')
echo "$keyfingerprint" | grep -q 'BC5EDDCADF502C077F1582882AE81E8ACED7258B'
rpm --import "$stage/almalinux-signing-key"
rpmkeys --checksig "$stage/polkit.rpm" "$stage/polkit-libs.rpm"
rpm -Uvh --test "$stage/polkit.rpm" "$stage/polkit-libs.rpm"
rpm -Uvh "$stage/polkit.rpm" "$stage/polkit-libs.rpm"
rpm -q --changelog polkit | grep -m 1 -B2 -A2 'CVE-2021-4034'
systemctl try-restart polkit.service
echo POLKIT_SIGNED_SECURITY_UPDATE_INSTALLED
cp -a /etc/yum.repos.d/nginx.repo "$backup/nginx.repo"
python3 - <<'PY'
from pathlib import Path
p=Path('/etc/yum.repos.d/nginx.repo')
s=p.read_text()
s=s.replace('baseurl=http://nginx.org/packages/centos/8/', 'baseurl=https://nginx.org/packages/centos/8/')
p.write_text(s)
PY
dnf -y --disablerepo='*' --enablerepo=nginx-stable upgrade nginx
nginx -t
systemctl restart nginx
nginx -v 2>&1
curl -fsS --max-time 20 https://gzywl.cn/leads/health
echo HOST_NGINX_SECURITY_UPDATE_INSTALLED
docker pull docker.m.daocloud.io/library/nginx:1.30.9-alpine
docker image inspect docker.m.daocloud.io/library/nginx:1.30.9-alpine --format '{{json .RepoDigests}}'
echo SECURITY_BACKUP=$backup
