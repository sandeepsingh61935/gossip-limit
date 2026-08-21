#!/usr/bin/env bash
# Fallback Redis starter when `docker compose` is unavailable.
# Preferred: docker compose up -d
set -euo pipefail
NAME="${REDIS_CONTAINER_NAME:-gossip-limit-redis}"
IMAGE="${REDIS_IMAGE:-docker.io/redis:7-alpine}"
PORT="${REDIS_PORT:-6379}"

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  if docker info >/dev/null 2>&1; then
    echo "tip: prefer  docker compose up -d  (Compose detected)"
  fi
fi

run() {
  # Prefer docker engine when the daemon is reachable; else podman.
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    echo "using docker"
    docker "$@"
  elif command -v podman >/dev/null 2>&1; then
    echo "using podman"
    podman "$@"
  elif command -v docker >/dev/null 2>&1; then
    echo "docker CLI present but daemon not reachable; try: sudo systemctl start docker" >&2
    echo "or: sudo usermod -aG docker \\$USER && newgrp docker" >&2
    exit 1
  else
    echo "need docker or podman" >&2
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
