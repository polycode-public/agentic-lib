#!/bin/bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Polycode Limited
#
# The cloud watcher for a collab-loop Monitor: one line per new or moved claude/* tip in the work repositories of every
# pool, "<repository>-<codename> <branch> <sha9>". A repository whose read fails keeps its last snapshot, so a failed
# read reports nothing.
# It finds the pools by its own place, so it runs from any folder. The names are in repositories.toml.
# Usage: .claude/skills/collab-loop/watch-cloud.sh
set -u
# shellcheck source=/dev/null
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../../../lib/pools.sh" || exit 1
github=$(repository_value supervisor github) || exit 1
org=${github%%/*}
d=$(mktemp -d)
repos() {
  local pool workers cn
  for pool in $(pools); do
    workers=$(repository_value "$pool" workers)
    [ -f "$(pool_file "$pool")" ] || continue
    for cn in $(pool_names "$pool"); do echo "$pool $cn $workers-$cn"; done
  done
}
snap() {
  local out
  out=$(git ls-remote --exit-code "git@github.com:$org/$1.git" 'refs/heads/claude/*' 2>/dev/null) || return 1
  printf '%s\n' "$out" | sed 's|refs/heads/||' | sort
}
repos | while read -r pool cn repo; do snap "$repo" > "$d/$repo" || rm -f "$d/$repo"; done
while true; do
  sleep 90
  repos | while read -r pool cn repo; do
    if snap "$repo" > "$d/$repo.new"; then
      # A repository with no snapshot yet (its first read failed) is stored, not reported.
      [ -f "$d/$repo" ] && comm -13 "$d/$repo" "$d/$repo.new" | awk -v p="$pool-$cn" '{ print p, $2, substr($1, 1, 9); fflush() }'
      mv "$d/$repo.new" "$d/$repo"
    fi
  done
done
