#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: docker is not installed or not in PATH." >&2
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "Error: docker compose (v2) is not available." >&2
  exit 1
fi

API_HEALTH_URL="${API_HEALTH_URL:-http://localhost:8080/api/health}"
if command -v curl >/dev/null 2>&1; then
  if ! curl -fsS --max-time 5 "$API_HEALTH_URL" >/dev/null; then
    echo "Error: DropVault API is not reachable at $API_HEALTH_URL." >&2
    echo "Start the stack first: ./scripts/bootstrap.sh && docker compose up --build" >&2
    exit 1
  fi
fi

docker compose --profile test run --rm --no-deps \
  -e PROOF_REPEAT="${PROOF_REPEAT:-1}" \
  proof-tests
