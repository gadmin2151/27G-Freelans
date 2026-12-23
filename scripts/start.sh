#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077
mkdir -p .secrets
chmod 700 .secrets
# Permanent owner credentials are optional. Preserve digest-only installations.
if [ "${1:-}" = --provision ] && [ ! -e .secrets/worktask.token ] && [ ! -e .secrets/token.env ]; then
  openssl rand -hex 32 > .secrets/worktask.token
fi
if [ -e .secrets/worktask.token ]; then
  chmod 600 .secrets/worktask.token
  grep -Eq '^[a-f0-9]{64}$' .secrets/worktask.token || { echo "Invalid .secrets/worktask.token" >&2; exit 1; }
  digest=$(tr -d '\r\n' < .secrets/worktask.token | openssl dgst -sha256 | awk '{print $NF}')
  printf 'WORKTASK_TOKEN_SHA256=%s\n' "$digest" > .secrets/token.env
fi
if [ -e .secrets/token.env ]; then
  grep -Eq '^WORKTASK_TOKEN_SHA256=[a-f0-9]{64}$' .secrets/token.env || { echo "Invalid .secrets/token.env" >&2; exit 1; }
  chmod 600 .secrets/token.env
fi
if [ "${1:-}" != --provision ]; then
  if docker buildx version >/dev/null 2>&1; then
    docker compose up -d --build --wait
  else
    DOCKER_BUILDKIT=0 docker build -t worktask-crm:latest .
    docker compose up -d --no-build --wait
  fi
  echo "27G Freelance http://127.0.0.1:${WORKTASK_PORT:-8765}/"
  echo "First login only: docker compose exec crm python -m app.activation"
fi
