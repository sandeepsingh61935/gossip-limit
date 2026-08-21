#!/usr/bin/env bash
# Start Redis without requiring `docker compose` plugin.
set -euo pipefail
NAME="${REDIS_CONTAINER_NAME:-gossip-limit-redis}"
IMAGE="${REDIS_IMAGE:-docker.io/redis:7-alpine}"
PORT="${REDIS_PORT:-6379}"

run() {
  if command -v podman >/dev/null 2>&1; then
    echo "using podman"
    podman "$@"
  elif command -v docker >/dev/null 2>&1; then
    echo "using docker"
    docker "$@"
  else
    echo "need podman or docker" >&2
    exit 1
  fi
}

if run ps -a --format '{{.Names}}' 2>/dev/null | grep -qx "$NAME"; then
  run start "$NAME" >/dev/null
  echo "started existing container $NAME"
else
  run run -d --name "$NAME" -p "${PORT}:6379" "$IMAGE" \
    redis-server --save "" --appendonly no >/dev/null
  echo "created $NAME on localhost:${PORT}"
fi

echo "REDIS_URL=redis://127.0.0.1:${PORT}"
echo "try: npm run compare:redis   or   npm run dev:redis"
