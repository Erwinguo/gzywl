#!/usr/bin/env bash
set -euo pipefail
umask 077
stage=/var/lib/gzywl-security-repair
install -d -m 700 "$stage"
printf 'EL8_POLKIT_SECURITY_PACKAGES\n'
for name in polkit polkit-libs; do
 curl -fsSL --retry 2 --max-time 90 "https://repo.almalinux.org/almalinux/8/BaseOS/x86_64/os/Packages/$name-0.115-15.el8_10.3.x86_64.rpm" -o "$stage/$name.rpm"
 rpm -qp --qf '%{NAME} %{VERSION}-%{RELEASE} %{VENDOR}\n' "$stage/$name.rpm"
done
rpm -qp --changelog "$stage/polkit.rpm" | grep -m 1 -B2 -A2 'CVE-2021-4034'
printf 'POLKIT_TRANSACTION_TEST\n'
rpm -Uvh --test "$stage/polkit.rpm" "$stage/polkit-libs.rpm" 2>&1 || true
printf 'ALMALINUX_SIGNING_KEY\n'
curl -fsSL --max-time 30 https://repo.almalinux.org/almalinux/RPM-GPG-KEY-AlmaLinux -o "$stage/almalinux-signing-key"
gpg --show-keys --with-fingerprint "$stage/almalinux-signing-key" 2>/dev/null
printf 'NODE_BUNDLE_AND_INTEGRITY\n'
curl -fsSL --retry 2 --max-time 180 https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-x64.tar.xz -o "$stage/node-v22.24.0-linux-x64.tar.xz"
printf '%s  %s\n' 'd97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2' "$stage/node-v22.24.0-linux-x64.tar.xz" | sha256sum -c -
if ! test -d /opt/node-v22.24.0-linux-x64; then tar -xJf "$stage/node-v22.24.0-linux-x64.tar.xz" -C /opt; fi
/opt/node-v22.24.0-linux-x64/bin/node -p 'JSON.stringify({node:process.version,brotli:process.versions.brotli})'
printf 'DOCKER_FIXED_NGINX_IMAGE\n'
image=nginx:1.30.9-alpine
if ! docker pull "$image"; then
 image=docker.m.daocloud.io/library/nginx:1.30.9-alpine
 docker pull "$image"
fi
docker image inspect "$image" --format '{{json .RepoDigests}}' | grep -q 'sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce'
docker run --rm --entrypoint nginx "$image" -v 2>&1
