#!/usr/bin/env bash
set -euo pipefail
umask 077
stage=/var/lib/gzywl-security-repair
if docker exec tangdou-web nginx -v 2>&1 | grep -q 'nginx/1.30.9'; then
 echo TANGDOU_CONTAINER_NGINX_ALREADY_UPDATED
 exit 0
fi
backup=$(cat "$stage/backup-path")
build="$stage/tangdou-web-build"
install -d -m 700 "$build"
install -d -m 700 "$build/html" "$build/conf.d"
docker inspect tangdou-web > "$backup/tangdou-container.json"
oldimage=$(docker inspect tangdou-web --format '{{.Image}}')
originaltag=$(docker inspect tangdou-web --format '{{.Config.Image}}')
docker save "$oldimage" | gzip > "$backup/tangdou-original-image.tar.gz"
docker exec tangdou-web sh -c 'cd /usr/share/nginx/html && find . -type f -exec sha256sum {} \;' | sort > "$backup/tangdou-assets.sha256"
docker cp tangdou-web:/usr/share/nginx/html/. "$build/html/"
docker cp tangdou-web:/etc/nginx/nginx.conf "$build/nginx.conf"
docker cp tangdou-web:/etc/nginx/mime.types "$build/mime.types"
docker cp tangdou-web:/etc/nginx/conf.d/. "$build/conf.d/"
python3 - "$backup/tangdou-container.json" "$build/runtime.env" <<'PY'
import json,sys,re
from pathlib import Path
item=json.loads(Path(sys.argv[1]).read_text())[0]
assert not item['Mounts'], 'Unexpected mounts; inspect before replacing container'
assert re.fullmatch(r'[A-Za-z0-9_.-]+',item['HostConfig']['NetworkMode'])
assert not item['HostConfig'].get('ExtraHosts')
assert item['Config']['Cmd'] == ['nginx','-g','daemon off;']
skip={'PATH','NGINX_VERSION','NJS_VERSION','NJS_RELEASE','PKG_RELEASE','DYNPKG_RELEASE'}
values=[x for x in item['Config']['Env'] if x.split('=',1)[0] not in skip]
assert all('\n' not in x for x in values)
Path(sys.argv[2]).write_text('\n'.join(values)+'\n')
PY
network=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))[0]["HostConfig"]["NetworkMode"])' "$backup/tangdou-container.json")
network_aliases=()
while IFS= read -r alias; do network_aliases+=(--network-alias "$alias"); done < <(python3 -c 'import json,sys;d=json.load(open(sys.argv[1]))[0];n=d["HostConfig"]["NetworkMode"];print("\n".join(d["NetworkSettings"]["Networks"][n].get("Aliases") or []))' "$backup/tangdou-container.json" | sed '/^$/d')
cat > "$build/Dockerfile" <<'DOCKER'
FROM docker.m.daocloud.io/library/nginx@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce
COPY html/ /usr/share/nginx/html/
COPY nginx.conf /etc/nginx/nginx.conf
COPY mime.types /etc/nginx/mime.types
COPY conf.d/ /etc/nginx/conf.d/
DOCKER
image=gzywl-tangdou-web:nginx-1.30.9-security
docker build -t "$image" "$build" > "$backup/tangdou-build.log" 2>&1
docker run --rm --entrypoint nginx "$image" -t
docker run -d --name tangdou-web-security-check --network "$network" --env-file "$build/runtime.env" -p 127.0.0.1:18081:80 "$image" >/dev/null
sleep 1
curl -fsS --max-time 20 http://127.0.0.1:18081/ > "$backup/tangdou-canary-home.html"
docker exec tangdou-web-security-check sh -c 'cd /usr/share/nginx/html && find . -type f -exec sha256sum {} \;' | sort > "$backup/tangdou-new-assets.sha256"
cmp "$backup/tangdou-assets.sha256" "$backup/tangdou-new-assets.sha256"
docker rm -f tangdou-web-security-check >/dev/null
previous=tangdou-web-before-security-$(date -u +%Y%m%d%H%M%S)
rollback() {
 docker rm -f tangdou-web >/dev/null 2>&1 || true
 docker rename "$previous" tangdou-web
 docker start tangdou-web >/dev/null
 echo TANGDOU_CONTAINER_SECURITY_UPDATE_ROLLED_BACK >&2
}
docker stop tangdou-web >/dev/null
docker rename tangdou-web "$previous"
trap rollback ERR
docker run -d --name tangdou-web --network "$network" "${network_aliases[@]}" --restart unless-stopped --env-file "$build/runtime.env" -p 127.0.0.1:18080:80 "$image" >/dev/null
healthy=false
for attempt in $(seq 1 20); do
 if curl -fsS http://127.0.0.1:18080/ > "$backup/tangdou-installed-home.html"; then healthy=true; break; fi
 sleep 1
done
test "$healthy" = true
cmp "$backup/tangdou-canary-home.html" "$backup/tangdou-installed-home.html"
docker exec tangdou-web nginx -v 2>&1
curl -fsS https://gzywl.cn/tangdou/ > "$backup/tangdou-public-home.html"
cmp "$backup/tangdou-installed-home.html" "$backup/tangdou-public-home.html"
trap - ERR
docker tag "$image" "$originaltag"
docker rm "$previous" >/dev/null
docker image rm "$oldimage" >/dev/null
echo TANGDOU_CONTAINER_FIXED_AND_ALL_FRONTEND_FILES_UNCHANGED
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}'
