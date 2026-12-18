#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

REMOTE_HOST="${REEL_DEPLOY_HOST:-}"
REMOTE_DIR="${REEL_DEPLOY_DIR:-/data/reellog}"

if [ -z "$REMOTE_HOST" ]; then
  echo "Error: REEL_DEPLOY_HOST is not set (configure in .env or environment)." >&2
  exit 1
fi

REMOTE_USER="${REEL_DEPLOY_USER:-$(ssh "$REMOTE_HOST" 'id -un')}"

echo "==> 1. 本地编译（core / server / web / cli）"
pnpm build
chmod +x apps/cli/dist/index.js

echo "==> 2. 同步编译产物到 ${REMOTE_HOST}:${REMOTE_DIR}（保留远端 data/ 与 .env）"
ssh "$REMOTE_HOST" "mkdir -p '${REMOTE_DIR}/packages/core' '${REMOTE_DIR}/apps/server' '${REMOTE_DIR}/apps/web' '${REMOTE_DIR}/apps/cli' '${REMOTE_DIR}/data'"

rsync -az \
  package.json \
  pnpm-workspace.yaml \
  pnpm-lock.yaml \
  mise.toml \
  "${REMOTE_HOST}:${REMOTE_DIR}/"

rsync -az --delete --exclude 'node_modules' \
  packages/core/package.json \
  packages/core/dist \
  packages/core/drizzle \
  "${REMOTE_HOST}:${REMOTE_DIR}/packages/core/"

rsync -az --delete --exclude 'node_modules' \
  apps/server/package.json \
  apps/server/dist \
  "${REMOTE_HOST}:${REMOTE_DIR}/apps/server/"

rsync -az --delete --exclude 'node_modules' \
  apps/web/package.json \
  apps/web/dist \
  "${REMOTE_HOST}:${REMOTE_DIR}/apps/web/"

rsync -az --delete --exclude 'node_modules' \
  apps/cli/package.json \
  apps/cli/dist \
  "${REMOTE_HOST}:${REMOTE_DIR}/apps/cli/"

echo "==> 3. 远端安装生产依赖、执行数据库迁移并重启服务"
ssh "$REMOTE_HOST" "set -euo pipefail
export PATH=\"\$HOME/.local/bin:\$HOME/.local/share/mise/shims:\$PATH\"
cd '${REMOTE_DIR}'
mise trust
mise install
mise exec -- pnpm install --prod --frozen-lockfile --filter @reellog/server... --filter @reellog/cli
NODE_BIN=\"\$(mise which node)\"
\"\$NODE_BIN\" packages/core/dist/db/migrate.js
chmod +x apps/cli/dist/index.js
mkdir -p \"\$HOME/.local/bin\"
ln -sf '${REMOTE_DIR}/apps/cli/dist/index.js' \"\$HOME/.local/bin/reellog\"

sudo tee /etc/systemd/system/reellog.service >/dev/null <<EOF
[Unit]
Description=ReelLog Personal Media Hub
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${REMOTE_USER}
Group=${REMOTE_USER}
WorkingDirectory=${REMOTE_DIR}
ExecStart=\${NODE_BIN} --env-file=${REMOTE_DIR}/.env ${REMOTE_DIR}/apps/server/dist/index.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now reellog
sudo systemctl restart reellog
sleep 1
sudo systemctl is-active reellog
curl -sf http://127.0.0.1:4310/api/v1/health
echo
"
