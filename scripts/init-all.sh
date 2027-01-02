#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# init-all.sh — lay the engine's seeds in every fleet repository; --purge resets each to them.
# Usage: scripts/init-all.sh [--purge] repo-dir [repo-dir ...]
set -euo pipefail

COMMAND=(add engine)
REPOS=()
for arg in "$@"; do
  case "$arg" in
    --purge) COMMAND=(init --purge) ;;
    *) REPOS+=("$arg") ;;
  esac
done

if [ "${#REPOS[@]}" -eq 0 ]; then
  echo "usage: $0 [--purge] <repo-dir> [repo-dir ...]" >&2
  exit 1
fi

for repo in "${REPOS[@]}"; do
  echo "=== ${COMMAND[*]}: ${repo} ==="
  npx @polycode-public/agentic-lib "${COMMAND[@]}" --adopt --target "$repo"
done
