#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/var/www/gzywl}"
REPO_URL="${REPO_URL:-https://github.com/Erwinguo/gzywl.git}"
BRANCH="${BRANCH:-main}"

mkdir -p "$APP_DIR"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch origin "$BRANCH"
  git -C "$APP_DIR" reset --hard "origin/$BRANCH"
else
  staging_dir="$(mktemp -d)"
  trap 'rm -rf "$staging_dir"' EXIT
  git clone --branch "$BRANCH" --depth 1 "$REPO_URL" "$staging_dir/repo"
  if [ -d "$APP_DIR/data" ]; then
    cp -a "$APP_DIR/data" "$staging_dir/data"
  fi
  find "$APP_DIR" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
  cp -a "$staging_dir/repo/." "$APP_DIR/"
  if [ -d "$staging_dir/data" ]; then
    rm -rf "$APP_DIR/data"
    cp -a "$staging_dir/data" "$APP_DIR/data"
  fi
fi

mkdir -p "$APP_DIR/data"
test -f "$APP_DIR/data/messages.json" || echo '[]' > "$APP_DIR/data/messages.json"
pm2 delete gzywl >/dev/null 2>&1 || true
cd "$APP_DIR"
ADMIN_USER="${ADMIN_USER:-admin}" \
ADMIN_PASSWORD="${ADMIN_PASSWORD:?ADMIN_PASSWORD is required}" \
CAPTCHA_SECRET="${CAPTCHA_SECRET:?CAPTCHA_SECRET is required}" \
PORT="${PORT:-3000}" pm2 start server.js --name gzywl
pm2 save
systemctl restart nginx
echo "DEPLOY_FROM_GITHUB_OK"
