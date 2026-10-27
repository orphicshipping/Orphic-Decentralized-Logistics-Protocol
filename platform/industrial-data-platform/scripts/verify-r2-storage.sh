#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
docker compose -f "${repo_root}/deploy/pilot/compose.yml" --profile verify-r2 run --rm --no-deps r2-verify
