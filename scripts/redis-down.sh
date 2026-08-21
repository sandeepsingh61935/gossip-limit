#!/usr/bin/env bash
set -euo pipefail
NAME="${REDIS_CONTAINER_NAME:-gossip-limit-redis}"

run() {
  if command -v podman >/dev/null 2>&1; then
    podman "$@"
  elif command -v docker >/dev/null 2>&1; then
    docker "$@"
  else
    echo "need podman or docker" >&2
    exit 1
  fi
}

run rm -f "$NAME" >/dev/null 2>&1 || true
echo "removed $NAME (if it existed)"
