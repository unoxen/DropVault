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

reset_clock_if_shifted() {
  local exit_code=$?
  if ! command -v curl >/dev/null 2>&1; then
    exit "$exit_code"
  fi
  local health
  health="$(curl -fsS --max-time 3 "$API_HEALTH_URL" 2>/dev/null || true)"
  if [[ -n "$health" && "$health" != *'"clockOffsetMs":0'* ]]; then
    local token="${TEST_CONTROL_TOKEN:-}"
    if [[ -z "$token" && -f .env ]]; then
      token="$(awk -F= '/^TEST_CONTROL_TOKEN=/{print substr($0, index($0, "=") + 1); exit}' .env)"
    fi
    if [[ -n "$token" ]]; then
      local api_base="${API_HEALTH_URL%/api/health}"
      curl -fsS --max-time 5 -X POST \
        -H "X-Test-Token: $token" \
        "${api_base}/__test/clock/reset" >/dev/null 2>&1 || true
    fi
  fi
  exit "$exit_code"
}

trap reset_clock_if_shifted EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

docker compose --profile test run --rm --no-deps \
  -e PROOF_REPEAT="${PROOF_REPEAT:-1}" \
  proof-tests
