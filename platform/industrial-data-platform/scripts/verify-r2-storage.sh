#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "${repo_root}/scripts/pilot-compose-common.sh"
pilot_compose --profile verify-r2 run --rm --no-deps r2-verify
