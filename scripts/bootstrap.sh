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

FORCE=false
if [[ "${1:-}" == "--force" ]]; then
  FORCE=true
fi

if [[ -f .env && "$FORCE" != "true" ]]; then
  echo "kept existing .env"
  exit 0
fi

gen_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  else
    od -An -tx1 -N32 /dev/urandom | tr -d ' \n'
  fi
}

pg_password="$(gen_secret)"
webhook_secret="$(gen_secret)"
provider_key="$(gen_secret)"
test_token="$(gen_secret)"

umask 077
tmp_env="$(mktemp .env.tmp.XXXXXX)"
trap 'rm -f "$tmp_env"' EXIT

# Replace each __GENERATE__ sequentially with an independent secret
secrets=("$pg_password" "$webhook_secret" "$provider_key" "$test_token")
idx=0
while IFS= read -r line || [[ -n "$line" ]]; do
  if [[ "$line" == *"__GENERATE__"* ]]; then
    secret="${secrets[$idx]}"
    idx=$((idx + 1))
    line="${line/__GENERATE__/$secret}"
  fi
  if [[ "$line" == *"__POSTGRES_PASSWORD__"* ]]; then
    line="${line/__POSTGRES_PASSWORD__/$pg_password}"
  fi
  printf '%s\n' "$line" >> "$tmp_env"
done < .env.example

chmod 600 "$tmp_env"
mv "$tmp_env" .env

echo "Created .env. Next: docker compose up --build"
