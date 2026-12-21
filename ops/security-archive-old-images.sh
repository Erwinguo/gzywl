#!/usr/bin/env bash
set -euo pipefail
umask 077
backup=$(cat /var/lib/gzywl-security-repair/backup-path)
oldimages=()
while IFS= read -r id; do
    version=$(docker inspect "$id" --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^NGINX_VERSION=//p')
    if [ "$version" = 1.27.5 ]; then
        references=$(docker ps -aq --filter ancestor="$id")
        if [ -z "$references" ]; then oldimages+=("$id"); fi
    fi
done < <(docker images --format '{{.ID}}' | sort -u)
if [ "${#oldimages[@]}" -gt 0 ]; then
    archive="$backup/obsolete-nginx-images-$(date -u +%Y%m%d%H%M%S).tar.gz"
    docker save "${oldimages[@]}" | gzip > "$archive"
    gzip -t "$archive"
    for id in "${oldimages[@]}"; do
        mapfile -t tags < <(docker image inspect "$id" --format '{{range .RepoTags}}{{println .}}{{end}}' | sed '/^$/d')
        if [ "${#tags[@]}" -gt 0 ]; then docker image rm "${tags[@]}"; else docker image rm "$id"; fi
    done
    echo "UNUSED_VULNERABLE_IMAGES_ARCHIVED=${#oldimages[@]}"
fi
docker exec tangdou-web nginx -v 2>&1
