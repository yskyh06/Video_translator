#!/usr/bin/env bash
# Runs on the self-hosted deploy runner. Inputs: IMAGE (repo without tag) and SHA (commit to deploy).
# Replaces the container, waits for /health to report SHA, and restores the previous image otherwise.
set -euo pipefail

NAME=vt-catalog
NEW="$IMAGE:$SHA"
PREV=$(docker inspect --format '{{.Config.Image}}' "$NAME" 2>/dev/null || true)

run() { docker run -d --name "$NAME" --restart unless-stopped -p 80:8080 "$1" >/dev/null; }

docker pull "$NEW"
docker rm -f "$NAME" >/dev/null 2>&1 || true
run "$NEW"

for _ in $(seq 1 20); do
  if curl -fsS http://localhost/health | grep -q "\"commit\":\"$SHA\""; then
    echo "deployed $NEW"
    exit 0
  fi
  sleep 3
done

echo "health check failed for $NEW; rolling back to ${PREV:-nothing}" >&2
docker logs "$NAME" 2>&1 | tail -20 >&2 || true
docker rm -f "$NAME" >/dev/null 2>&1 || true
if [ -n "$PREV" ]; then run "$PREV"; fi
exit 1
